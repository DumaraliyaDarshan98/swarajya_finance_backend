import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { DataSource, In, Repository } from 'typeorm';
import { CallQuestionnaire } from '../entities/call-questionnaire.entity';
import { CallQuestion } from '../entities/call-question.entity';
import { CallQuestionTranslation } from '../entities/call-question-translation.entity';
import { CallQuestionOption } from '../entities/call-question-option.entity';
import { CallingConfiguration } from '../entities/calling-configuration.entity';
import { CallSession } from '../entities/call-session.entity';
import {
  CALL_LANGUAGES,
  CALL_LANGUAGE_LABELS,
  QUESTIONNAIRE_MESSAGE_KEYS,
  type CallLanguage,
  type QuestionnaireMessages,
  type QuestionnaireSnapshot,
} from '../calling/calling.types';
import { runQuestionnaire, validateSnapshot, type EngineInput } from '../calling/questionnaire-engine';
import { DEFAULT_MESSAGES } from '../calling/default-messages';
import type {
  ListQuestionnairesQueryDto,
  PreviewQuestionnaireDto,
  UpsertQuestionnaireDto,
} from '../dto/call-questionnaire.dto';
import { PROMPT_FILE_PATTERN, CallPromptService } from './call-prompt.service';
import { TelephonyProviderRegistry } from '../providers/telephony-provider.registry';

const MAX_MESSAGE_LENGTH = 1000;

@Injectable()
export class CallQuestionnaireService {
  constructor(
    @InjectRepository(CallQuestionnaire)
    private readonly repo: Repository<CallQuestionnaire>,
    @InjectRepository(CallingConfiguration)
    private readonly configRepo: Repository<CallingConfiguration>,
    @InjectRepository(CallSession)
    private readonly sessionRepo: Repository<CallSession>,
    private readonly dataSource: DataSource,
    private readonly prompts: CallPromptService,
    private readonly providers: TelephonyProviderRegistry,
    private readonly config: ConfigService,
  ) {}

  async list(query: ListQuestionnairesQueryDto) {
    const qb = this.repo
      .createQueryBuilder('q')
      .loadRelationCountAndMap('q.questionCount', 'q.questions')
      .orderBy('q.name', 'ASC')
      .addOrderBy('q.version', 'DESC');
    if (query.search?.trim()) qb.andWhere('q.name LIKE :s', { s: `%${query.search.trim()}%` });
    if (query.status) qb.andWhere('q.publication_status = :st', { st: query.status });
    if (query.callType) qb.andWhere('q.call_type = :ct', { ct: query.callType });
    const rows = await qb.getMany();
    const ids = rows.map((r) => r.id);
    const usage = ids.length
      ? await this.configRepo
          .createQueryBuilder('c')
          .select('c.questionnaire_id', 'id')
          .addSelect('COUNT(*)', 'n')
          .where('c.questionnaire_id IN (:...ids)', { ids })
          .groupBy('c.questionnaire_id')
          .getRawMany<{ id: string; n: string }>()
      : [];
    return rows.map((r) => ({ ...r, configurationCount: Number(usage.find((u) => u.id === r.id)?.n ?? 0) }));
  }

  async get(id: string): Promise<CallQuestionnaire> {
    const q = await this.repo.findOne({
      where: { id },
      relations: { questions: { translations: true, options: true } },
    });
    if (!q) throw new NotFoundException('Questionnaire not found');
    q.questions = (q.questions ?? []).sort((a, b) => a.questionOrder - b.questionOrder);
    for (const question of q.questions) {
      question.options = (question.options ?? []).sort((a, b) => a.digit.localeCompare(b.digit));
    }
    return q;
  }

  async versions(id: string) {
    const q = await this.repo.findOne({ where: { id } });
    if (!q) throw new NotFoundException('Questionnaire not found');
    return this.repo.find({ where: { familyId: q.familyId }, order: { version: 'DESC' } });
  }

  private sanitizeMessages(raw: Record<string, unknown> | null | undefined): QuestionnaireMessages {
    const out: QuestionnaireMessages = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const key of QUESTIONNAIRE_MESSAGE_KEYS) {
      const value = raw[key];
      if (!value || typeof value !== 'object') continue;
      const localized: Partial<Record<CallLanguage, string>> = {};
      for (const lang of CALL_LANGUAGES) {
        const text = (value as Record<string, unknown>)[lang];
        if (typeof text === 'string' && text.trim()) {
          if (text.length > MAX_MESSAGE_LENGTH) {
            throw new BadRequestException(`Message "${key}" (${lang}) is longer than ${MAX_MESSAGE_LENGTH} characters`);
          }
          localized[lang] = text.trim();
        }
      }
      if (Object.keys(localized).length) out[key] = localized;
    }
    const audio = raw.audio;
    if (audio && typeof audio === 'object') {
      const audioOut: NonNullable<QuestionnaireMessages['audio']> = {};
      for (const key of QUESTIONNAIRE_MESSAGE_KEYS) {
        const value = (audio as Record<string, unknown>)[key];
        if (!value || typeof value !== 'object') continue;
        const localized: Partial<Record<CallLanguage, string>> = {};
        for (const lang of CALL_LANGUAGES) {
          const file = (value as Record<string, unknown>)[lang];
          if (typeof file === 'string' && file.trim()) {
            if (!PROMPT_FILE_PATTERN.test(file.trim())) {
              throw new BadRequestException(`Message "${key}" (${lang}) audio must be an uploaded prompt`);
            }
            localized[lang] = file.trim();
          }
        }
        if (Object.keys(localized).length) audioOut[key] = localized;
      }
      if (Object.keys(audioOut).length) out.audio = audioOut;
    }
    return out;
  }

  private validateStructure(dto: UpsertQuestionnaireDto): void {
    if (!dto.languages.includes(dto.defaultLanguage)) {
      throw new BadRequestException('Default language must be one of the questionnaire languages');
    }
    const keys = new Set<string>();
    for (const q of dto.questions) {
      if (keys.has(q.key)) throw new BadRequestException(`Duplicate question key "${q.key}"`);
      keys.add(q.key);
      const langs = new Set<string>();
      for (const t of q.translations) {
        if (langs.has(t.languageCode)) {
          throw new BadRequestException(`Question "${q.key}" has two ${t.languageCode} translations`);
        }
        langs.add(t.languageCode);
      }
      const digits = new Set<string>();
      for (const o of q.options) {
        if (digits.has(o.digit)) throw new BadRequestException(`Question "${q.key}" uses digit ${o.digit} twice`);
        digits.add(o.digit);
      }
    }
  }

  private async writeQuestions(
    manager: DataSource['manager'],
    questionnaireId: string,
    dto: UpsertQuestionnaireDto,
  ): Promise<void> {
    await manager.delete(CallQuestion, { questionnaireId });
    let index = 0;
    for (const q of dto.questions) {
      index += 1;
      const question = await manager.save(
        manager.create(CallQuestion, {
          questionnaireId,
          questionKey: q.key,
          title: q.title.trim(),
          questionOrder: q.order ?? index * 10,
          inputType: q.inputType as never,
          numDigits: q.inputType === 'DTMF_SINGLE' ? 1 : q.numDigits,
          isRequired: q.isRequired,
          timeoutSeconds: q.timeoutSeconds,
          maxAttempts: q.maxAttempts,
          isActive: q.isActive ?? true,
        }),
      );
      for (const t of q.translations) {
        await manager.save(
          manager.create(CallQuestionTranslation, {
            questionId: question.id,
            languageCode: t.languageCode as CallLanguage,
            spokenText: t.spokenText.trim(),
            audioFilePath: t.audioFilePath?.trim() || null,
          }),
        );
      }
      for (const o of q.options) {
        await manager.save(
          manager.create(CallQuestionOption, {
            questionId: question.id,
            digit: o.digit,
            optionLabel: o.label.trim(),
            answerValue: o.value.trim(),
            nextQuestionKey: o.nextQuestionKey?.trim() || null,
            isTerminal: !!o.isTerminal,
            marksOptOut: !!o.marksOptOut,
          }),
        );
      }
    }
  }

  private headerValues(dto: UpsertQuestionnaireDto): Partial<CallQuestionnaire> {
    return {
      name: dto.name.trim(),
      verificationTypeId: dto.verificationTypeId?.trim() || null,
      verificationSubtypeId: dto.verificationSubtypeId?.trim() || null,
      callType: dto.callType as never,
      description: dto.description?.trim() || null,
      defaultLanguage: dto.defaultLanguage as CallLanguage,
      languages: dto.languages as CallLanguage[],
      messages: this.sanitizeMessages(dto.messages),
      isActive: dto.isActive ?? true,
    };
  }

  async create(dto: UpsertQuestionnaireDto, userId: string | null) {
    this.validateStructure(dto);
    const id = await this.dataSource.transaction(async (manager) => {
      const saved = await manager.save(
        manager.create(CallQuestionnaire, {
          ...this.headerValues(dto),
          familyId: randomUUID(),
          version: 1,
          publicationStatus: 'DRAFT',
          createdBy: userId,
        }),
      );
      await this.writeQuestions(manager, saved.id, dto);
      return saved.id;
    });
    return this.get(id);
  }

  private async requireDraft(id: string): Promise<CallQuestionnaire> {
    const q = await this.repo.findOne({ where: { id } });
    if (!q) throw new NotFoundException('Questionnaire not found');
    if (q.publicationStatus !== 'DRAFT') {
      throw new ConflictException('Published and archived versions are read-only. Create a new version to make changes.');
    }
    return q;
  }

  async update(id: string, dto: UpsertQuestionnaireDto) {
    await this.requireDraft(id);
    this.validateStructure(dto);
    await this.dataSource.transaction(async (manager) => {
      await manager.update(CallQuestionnaire, id, this.headerValues(dto));
      await this.writeQuestions(manager, id, dto);
    });
    return this.get(id);
  }

  async remove(id: string) {
    await this.requireDraft(id);
    const [configs, sessions] = await Promise.all([
      this.configRepo.count({ where: { questionnaireId: id } }),
      this.sessionRepo.count({ where: { questionnaireId: id } }),
    ]);
    if (configs || sessions) {
      throw new ConflictException('This draft is referenced by a calling configuration or call and cannot be deleted');
    }
    await this.repo.delete(id);
    return { deleted: true };
  }

  /** Copies a version (normally the published one) into a new DRAFT version of the same family. */
  async newVersion(id: string, userId: string | null) {
    const source = await this.get(id);
    const existingDraft = await this.repo.findOne({ where: { familyId: source.familyId, publicationStatus: 'DRAFT' } });
    if (existingDraft) {
      throw new ConflictException(`Version ${existingDraft.version} is already a draft — edit that instead`);
    }
    const max = await this.repo
      .createQueryBuilder('q')
      .select('MAX(q.version)', 'v')
      .where('q.family_id = :f', { f: source.familyId })
      .getRawOne<{ v: number }>();
    const dto = this.toDto(source);
    const newId = await this.dataSource.transaction(async (manager) => {
      const saved = await manager.save(
        manager.create(CallQuestionnaire, {
          ...this.headerValues(dto),
          familyId: source.familyId,
          version: Number(max?.v ?? source.version) + 1,
          publicationStatus: 'DRAFT',
          createdBy: userId,
        }),
      );
      await this.writeQuestions(manager, saved.id, dto);
      return saved.id;
    });
    return this.get(newId);
  }

  private toDto(q: CallQuestionnaire): UpsertQuestionnaireDto {
    return {
      name: q.name,
      verificationTypeId: q.verificationTypeId,
      verificationSubtypeId: q.verificationSubtypeId,
      callType: q.callType,
      description: q.description,
      defaultLanguage: q.defaultLanguage,
      languages: q.languages?.length ? q.languages : [q.defaultLanguage],
      messages: (q.messages ?? {}) as Record<string, unknown>,
      isActive: q.isActive,
      questions: (q.questions ?? []).map((x) => ({
        key: x.questionKey,
        title: x.title,
        order: x.questionOrder,
        inputType: x.inputType,
        numDigits: x.numDigits,
        isRequired: x.isRequired,
        timeoutSeconds: x.timeoutSeconds,
        maxAttempts: x.maxAttempts,
        isActive: x.isActive,
        translations: (x.translations ?? []).map((t) => ({
          languageCode: t.languageCode,
          spokenText: t.spokenText,
          audioFilePath: t.audioFilePath,
        })),
        options: (x.options ?? []).map((o) => ({
          digit: o.digit,
          label: o.optionLabel,
          value: o.answerValue,
          nextQuestionKey: o.nextQuestionKey,
          isTerminal: o.isTerminal,
          marksOptOut: o.marksOptOut,
        })),
      })),
    };
  }

  buildSnapshot(q: CallQuestionnaire): QuestionnaireSnapshot {
    const languages = (q.languages?.length ? q.languages : [q.defaultLanguage]) as CallLanguage[];
    return {
      questionnaireId: q.id,
      familyId: q.familyId,
      version: q.version,
      name: q.name,
      defaultLanguage: q.defaultLanguage,
      languages,
      messages: q.messages ?? {},
      questions: (q.questions ?? [])
        .filter((x) => x.isActive)
        .sort((a, b) => a.questionOrder - b.questionOrder)
        .map((x) => ({
          id: x.id,
          key: x.questionKey,
          title: x.title,
          order: x.questionOrder,
          inputType: x.inputType,
          numDigits: x.numDigits,
          isRequired: x.isRequired,
          timeoutSeconds: x.timeoutSeconds,
          maxAttempts: x.maxAttempts,
          translations: Object.fromEntries(
            (x.translations ?? []).map((t) => [
              t.languageCode,
              { text: t.spokenText, audioFile: t.audioFilePath ?? null },
            ]),
          ),
          options: (x.options ?? []).map((o) => ({
            digit: o.digit,
            label: o.optionLabel,
            value: o.answerValue,
            nextQuestionKey: o.nextQuestionKey,
            isTerminal: o.isTerminal,
            marksOptOut: o.marksOptOut,
          })),
        })),
    };
  }

  /**
   * Problems that block publishing: structure (engine checks), missing audio
   * files, and languages the questionnaire provider cannot speak with TTS
   * unless every prompt in that language has uploaded audio.
   */
  publishProblems(snapshot: QuestionnaireSnapshot): string[] {
    const problems = validateSnapshot(snapshot);
    const plivo = this.providers.getPlivo();
    const recordingEnabled = this.config.get<boolean>('calling.recordingEnabled') !== false;
    for (const lang of snapshot.languages) {
      const label = CALL_LANGUAGE_LABELS[lang];
      const tts = plivo.supportsTts(lang);
      for (const q of snapshot.questions) {
        const t = q.translations[lang];
        if (t?.audioFile && !this.prompts.exists(t.audioFile)) {
          problems.push(`Question "${q.title}" (${label}): audio file ${t.audioFile} is missing on the server.`);
        }
        if (!tts && !t?.audioFile) {
          problems.push(
            `Question "${q.title}": ${label} text-to-speech is not configured for Plivo, so an uploaded ${label} audio prompt is required.`,
          );
        }
      }
      for (const key of QUESTIONNAIRE_MESSAGE_KEYS) {
        if (key === 'disclosure' && !recordingEnabled) continue;
        const audio = snapshot.messages.audio?.[key]?.[lang];
        if (audio && !this.prompts.exists(audio)) {
          problems.push(`Message "${key}" (${label}): audio file ${audio} is missing on the server.`);
        }
        // The introduction is optional: the call simply skips it when empty.
        const hasText = !!snapshot.messages[key]?.[lang]?.trim() || !!DEFAULT_MESSAGES[key][lang];
        if (key === 'intro' && !hasText && !audio) continue;
        if (!tts && !audio) {
          problems.push(`Message "${key}": upload ${label} audio (no ${label} text-to-speech is configured).`);
        }
        if (tts && !hasText && !audio) {
          problems.push(`Message "${key}" has no ${label} text or audio.`);
        }
      }
    }
    return problems;
  }

  async validateForPublish(id: string) {
    const q = await this.get(id);
    return { problems: this.publishProblems(this.buildSnapshot(q)) };
  }

  async publish(id: string, userId: string | null) {
    await this.requireDraft(id);
    const q = await this.get(id);
    const problems = this.publishProblems(this.buildSnapshot(q));
    if (problems.length) {
      throw new BadRequestException({ message: 'Questionnaire cannot be published', problems });
    }
    await this.dataSource.transaction(async (manager) => {
      await manager.update(
        CallQuestionnaire,
        { familyId: q.familyId, publicationStatus: 'PUBLISHED' },
        { publicationStatus: 'ARCHIVED' },
      );
      await manager.update(CallQuestionnaire, id, {
        publicationStatus: 'PUBLISHED',
        publishedBy: userId,
        publishedAt: new Date(),
      });
    });
    return this.get(id);
  }

  async archive(id: string) {
    const q = await this.repo.findOne({ where: { id } });
    if (!q) throw new NotFoundException('Questionnaire not found');
    if (q.publicationStatus !== 'PUBLISHED') throw new ConflictException('Only the published version can be archived');
    const activeConfigs = await this.configRepo
      .createQueryBuilder('c')
      .innerJoin(CallQuestionnaire, 'q', 'q.id = c.questionnaire_id')
      .where('q.family_id = :f AND c.is_active = 1', { f: q.familyId })
      .getCount();
    if (activeConfigs) {
      throw new ConflictException(
        `${activeConfigs} active calling configuration(s) use this questionnaire. Deactivate or re-point them first.`,
      );
    }
    await this.repo.update(id, { publicationStatus: 'ARCHIVED' });
    return this.get(id);
  }

  /** Latest active PUBLISHED version in the family of `questionnaireId`, or null. */
  async resolvePublished(questionnaireId: string): Promise<CallQuestionnaire | null> {
    const ref = await this.repo.findOne({ where: { id: questionnaireId } });
    if (!ref) return null;
    const published = await this.repo.findOne({
      where: { familyId: ref.familyId, publicationStatus: 'PUBLISHED', isActive: true },
      order: { version: 'DESC' },
    });
    return published ? this.get(published.id) : null;
  }

  /** Runs the engine over simulated key presses and returns what the caller would hear. */
  async preview(id: string, dto: PreviewQuestionnaireDto) {
    const q = await this.get(id);
    const snapshot = this.buildSnapshot(q);
    const language = dto.language as CallLanguage;
    if (!snapshot.languages.includes(language)) {
      throw new BadRequestException(`This questionnaire has no ${CALL_LANGUAGE_LABELS[language]} version`);
    }
    const ctx = {
      snapshot,
      language,
      callType: q.callType,
      recordingEnabled: this.config.get<boolean>('calling.recordingEnabled') !== false,
    };
    const transcript: Array<Record<string, unknown>> = [];
    let result = runQuestionnaire(ctx, { kind: 'START' });
    const inputs = [...dto.inputs];
    for (let guard = 0; guard < 100; guard++) {
      const step = result.step;
      transcript.push({
        say: step.kind === 'ASK' ? [...step.preamble, step.question.prompt] : step.prompts,
        ...(step.kind === 'ASK'
          ? { waitingFor: { question: step.question.key, try: step.question.tryNumber, digits: step.question.numDigits } }
          : { outcome: step.outcome }),
        answer: result.answer ?? null,
        optOut: !!result.optOut,
      });
      if (step.kind === 'END' || !inputs.length) break;
      const next = inputs.shift() ?? '';
      const input: EngineInput = {
        kind: 'INPUT',
        questionKey: step.question.key,
        tryNumber: step.question.tryNumber,
        digits: next || null,
      };
      result = runQuestionnaire(ctx, input);
    }
    return { language, transcript, problems: this.publishProblems(snapshot) };
  }

  /** Plivo XML for the opening step (uses placeholder callback URLs; nothing is dialled). */
  async testXml(id: string, language: CallLanguage) {
    const q = await this.get(id);
    const snapshot = this.buildSnapshot(q);
    const result = runQuestionnaire(
      {
        snapshot,
        language,
        callType: q.callType,
        recordingEnabled: this.config.get<boolean>('calling.recordingEnabled') !== false,
      },
      { kind: 'START' },
    );
    return { xml: this.providers.getPlivo().generateCallXml({ attemptId: 'preview', step: result.step }) };
  }

  findByIds(ids: string[]) {
    return ids.length ? this.repo.find({ where: { id: In(ids) } }) : Promise.resolve([]);
  }
}
