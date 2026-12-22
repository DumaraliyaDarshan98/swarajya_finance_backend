import type { TelephonyCallType } from '../interfaces/telephony.interface';
import type {
  CallLanguage,
  CallResponseStatus,
  QuestionInputType,
  QuestionnaireMessageKey,
  QuestionnaireSnapshot,
  QuestionnaireSnapshotQuestion,
} from './calling.types';
import { DEFAULT_MESSAGES, NOTIFICATION_MESSAGES, pickText } from './default-messages';

export interface Prompt {
  text: string;
  /** File inside CALL_PROMPTS_ROOT played instead of TTS. */
  audioFile: string | null;
  language: CallLanguage;
}

export type QuestionnaireStep =
  | {
      kind: 'ASK';
      startRecording: boolean;
      preamble: Prompt[];
      question: {
        key: string;
        tryNumber: number;
        prompt: Prompt;
        inputType: QuestionInputType;
        numDigits: number;
        timeoutSeconds: number;
      };
    }
  | {
      kind: 'END';
      startRecording: boolean;
      prompts: Prompt[];
      outcome: 'COMPLETED' | 'INCOMPLETE' | 'NOTIFICATION';
    };

export interface RecordedAnswer {
  questionId: string;
  questionKey: string;
  questionTitle: string;
  tryNumber: number;
  receivedDigit: string | null;
  answerValue: string | null;
  answerLabel: string | null;
  status: CallResponseStatus;
}

export interface EngineResult {
  step: QuestionnaireStep;
  answer?: RecordedAnswer;
  optOut?: boolean;
}

export interface EngineContext {
  snapshot: QuestionnaireSnapshot | null;
  language: CallLanguage;
  callType: TelephonyCallType;
  recordingEnabled: boolean;
}

export type EngineInput =
  | { kind: 'START' }
  | { kind: 'INPUT'; questionKey: string; tryNumber: number; digits: string | null };

const SKIP_KEY = '*';

function message(
  ctx: EngineContext,
  key: QuestionnaireMessageKey,
): Prompt | null {
  const fallback = ctx.snapshot?.defaultLanguage ?? 'en';
  const text =
    pickText(ctx.snapshot?.messages?.[key], ctx.language, fallback) ??
    pickText(DEFAULT_MESSAGES[key], ctx.language, 'en');
  const audioFile = ctx.snapshot?.messages?.audio?.[key]?.[ctx.language]?.trim() || null;
  return text || audioFile ? { text: text ?? '', audioFile, language: ctx.language } : null;
}

function questionPrompt(ctx: EngineContext, q: QuestionnaireSnapshotQuestion): Prompt {
  const fallback = ctx.snapshot?.defaultLanguage ?? 'en';
  const t = q.translations[ctx.language] ?? q.translations[fallback] ?? Object.values(q.translations)[0];
  return { text: t?.text?.trim() || q.title, audioFile: t?.audioFile ?? null, language: ctx.language };
}

function orderedQuestions(snapshot: QuestionnaireSnapshot): QuestionnaireSnapshotQuestion[] {
  return [...snapshot.questions].sort((a, b) => a.order - b.order);
}

function nextByOrder(
  snapshot: QuestionnaireSnapshot,
  current: QuestionnaireSnapshotQuestion,
): QuestionnaireSnapshotQuestion | null {
  return orderedQuestions(snapshot).find((q) => q.order > current.order) ?? null;
}

function ask(
  ctx: EngineContext,
  q: QuestionnaireSnapshotQuestion,
  tryNumber: number,
  preamble: (Prompt | null)[],
  startRecording = false,
): QuestionnaireStep {
  return {
    kind: 'ASK',
    startRecording,
    preamble: preamble.filter((p): p is Prompt => !!p),
    question: {
      key: q.key,
      tryNumber,
      prompt: questionPrompt(ctx, q),
      inputType: q.inputType,
      numDigits: Math.max(1, q.numDigits || 1),
      timeoutSeconds: Math.max(3, q.timeoutSeconds || 8),
    },
  };
}

function end(
  ctx: EngineContext,
  outcome: 'COMPLETED' | 'INCOMPLETE',
  extra: (Prompt | null)[] = [],
): QuestionnaireStep {
  return {
    kind: 'END',
    startRecording: false,
    prompts: [...extra, message(ctx, outcome === 'COMPLETED' ? 'closing' : 'incomplete')].filter(
      (p): p is Prompt => !!p,
    ),
    outcome,
  };
}

function answerRecord(
  q: QuestionnaireSnapshotQuestion,
  tryNumber: number,
  digits: string | null,
  status: CallResponseStatus,
  value: string | null = null,
  label: string | null = null,
): RecordedAnswer {
  return {
    questionId: q.id,
    questionKey: q.key,
    questionTitle: q.title,
    tryNumber,
    receivedDigit: digits,
    answerValue: value,
    answerLabel: label,
    status,
  };
}

/**
 * Decide what the caller hears next. Pure and deterministic: the same input
 * always yields the same step, so duplicate provider callbacks are harmless.
 */
export function runQuestionnaire(ctx: EngineContext, input: EngineInput): EngineResult {
  const snapshot = ctx.snapshot;
  const disclosure = ctx.recordingEnabled ? message(ctx, 'disclosure') : null;

  if (!snapshot || !snapshot.questions.length) {
    const text =
      pickText(NOTIFICATION_MESSAGES[ctx.callType], ctx.language, 'en') ??
      pickText(NOTIFICATION_MESSAGES.CUSTOM, 'en', 'en')!;
    return {
      step: {
        kind: 'END',
        startRecording: ctx.recordingEnabled,
        prompts: [disclosure, { text, audioFile: null, language: ctx.language }].filter(
          (p): p is Prompt => !!p,
        ),
        outcome: 'NOTIFICATION',
      },
    };
  }

  const questions = orderedQuestions(snapshot);

  if (input.kind === 'START') {
    return { step: ask(ctx, questions[0], 1, [disclosure, message(ctx, 'intro')], ctx.recordingEnabled) };
  }

  const q = questions.find((x) => x.key === input.questionKey);
  if (!q) {
    return { step: end(ctx, 'INCOMPLETE') };
  }
  const tryNumber = Math.max(1, input.tryNumber);
  const digits = (input.digits ?? '').trim() || null;

  const moveOn = (answer: RecordedAnswer, target: QuestionnaireSnapshotQuestion | null): EngineResult => ({
    answer,
    step: target ? ask(ctx, target, 1, []) : end(ctx, 'COMPLETED'),
  });

  const failTry = (status: 'INVALID' | 'NO_INPUT'): EngineResult => {
    const reprompt = message(ctx, status === 'INVALID' ? 'invalidInput' : 'noInput');
    if (tryNumber < Math.max(1, q.maxAttempts)) {
      return { answer: answerRecord(q, tryNumber, digits, status), step: ask(ctx, q, tryNumber + 1, [reprompt]) };
    }
    if (!q.isRequired) {
      return moveOn(answerRecord(q, tryNumber, digits, 'SKIPPED'), nextByOrder(snapshot, q));
    }
    return { answer: answerRecord(q, tryNumber, digits, 'FAILED'), step: end(ctx, 'INCOMPLETE', [reprompt]) };
  };

  if (!digits) return failTry('NO_INPUT');

  if (digits === SKIP_KEY && !q.isRequired) {
    return moveOn(answerRecord(q, tryNumber, digits, 'SKIPPED'), nextByOrder(snapshot, q));
  }

  if (q.options.length) {
    const option = q.options.find((o) => o.digit === digits);
    if (!option) return failTry('INVALID');
    const answer = answerRecord(q, tryNumber, digits, 'ANSWERED', option.value, option.label);
    if (option.isTerminal) {
      return { answer, optOut: option.marksOptOut, step: end(ctx, 'COMPLETED') };
    }
    let target = option.nextQuestionKey
      ? questions.find((x) => x.key === option.nextQuestionKey) ?? null
      : null;
    // Branches may only jump forward; anything else falls back to the next question.
    if (!target || target.order <= q.order) target = nextByOrder(snapshot, q);
    return { ...moveOn(answer, target), optOut: option.marksOptOut };
  }

  const maxLen = Math.max(1, q.numDigits || 1);
  const pattern = q.inputType === 'DTMF_MULTI' ? new RegExp(`^\\d{1,${maxLen}}$`) : /^\d$/;
  if (!pattern.test(digits)) return failTry('INVALID');
  return moveOn(answerRecord(q, tryNumber, digits, 'ANSWERED', digits, digits), nextByOrder(snapshot, q));
}

/** Static checks run before publishing; returns human-readable problems. */
export function validateSnapshot(snapshot: QuestionnaireSnapshot): string[] {
  const problems: string[] = [];
  const questions = orderedQuestions(snapshot);
  if (!questions.length) problems.push('Add at least one active question.');
  const keys = new Set<string>();
  for (const q of questions) {
    if (keys.has(q.key)) problems.push(`Duplicate question key "${q.key}".`);
    keys.add(q.key);
    for (const lang of snapshot.languages) {
      const t = q.translations[lang];
      if (!t || (!t.text?.trim() && !t.audioFile)) {
        problems.push(`Question "${q.title}" has no ${lang} text or audio.`);
      }
    }
    const digits = new Set<string>();
    for (const o of q.options) {
      // '#' ends input and '*' skips optional questions, so options use digits only.
      if (!/^[0-9]{1,10}$/.test(o.digit)) problems.push(`Question "${q.title}": invalid digit "${o.digit}" (use 0-9).`);
      else if (o.digit.length > Math.max(1, q.numDigits || 1)) {
        problems.push(`Question "${q.title}": option ${o.digit} is longer than the ${q.numDigits} digit(s) collected.`);
      }
      if (digits.has(o.digit)) problems.push(`Question "${q.title}": digit ${o.digit} is used twice.`);
      digits.add(o.digit);
      if (o.nextQuestionKey) {
        const target = questions.find((x) => x.key === o.nextQuestionKey);
        if (!target) problems.push(`Question "${q.title}": option ${o.digit} jumps to unknown question "${o.nextQuestionKey}".`);
        else if (target.order <= q.order) {
          problems.push(`Question "${q.title}": option ${o.digit} may only jump to a later question.`);
        }
      }
    }
    if (q.inputType === 'DTMF_SINGLE' && q.options.some((o) => o.digit.length > 1)) {
      problems.push(`Question "${q.title}" is single-digit but has multi-digit options.`);
    }
  }
  return problems;
}
