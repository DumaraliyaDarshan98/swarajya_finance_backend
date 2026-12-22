import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Request,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { InjectRepository } from '@nestjs/typeorm';
import { memoryStorage } from 'multer';
import { createReadStream } from 'fs';
import { Repository } from 'typeorm';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { Role } from '../../../common/enums/role.enum';
import { CallingPermission, CallingPermissionGuard, type CallingUser } from '../calling/calling-permissions';
import { CallingConfigurationService } from '../services/calling-configuration.service';
import { CallQuestionnaireService } from '../services/call-questionnaire.service';
import { CallPromptService, PROMPT_MAX_BYTES } from '../services/call-prompt.service';
import { CallingReportsService } from '../services/calling-reports.service';
import { CallOrchestratorService } from '../services/call-orchestrator.service';
import { CallingConsentService } from '../services/calling-consent.service';
import { ProviderSettingsService } from '../services/provider-settings.service';
import { PlivoWebhookService } from '../services/plivo-webhook.service';
import { CallRecordingStorageService } from '../services/call-recording-storage.service';
import { CaseStatusEventsService } from '../services/case-status-events.service';
import { CallingAccessService } from '../services/calling-access.service';
import { TelephonyService } from '../telephony.service';
import { TelephonyProviderRegistry } from '../providers/telephony-provider.registry';
import { CallSession } from '../entities/call-session.entity';
import {
  ListCallingConfigurationsQueryDto,
  SetActiveDto,
  UpsertCallingConfigurationDto,
} from '../dto/calling-configuration.dto';
import {
  ListQuestionnairesQueryDto,
  PreviewQuestionnaireDto,
  UpsertQuestionnaireDto,
} from '../dto/call-questionnaire.dto';
import {
  CallHistoryQueryDto,
  ConsentDto,
  DashboardQueryDto,
  LegalHoldDto,
  ManualCallDto,
  ProviderTestDto,
  RecallDto,
  RetryCallDto,
  SimulateCallDto,
} from '../dto/customer-calling.dto';
import { CALL_LANGUAGES, type CallLanguage, type ConsentStatus } from '../calling/calling.types';
import type { TelephonyCallType } from '../interfaces/telephony.interface';

type Req = { user: CallingUser };

const ok = <T>(data: T, message = 'OK') => ({ code: HttpStatus.OK, message, data });

/**
 * Customer calling administration (Super Admin console).
 * Every management route requires a customer-calling permission
 * (Super Admin always; internal users only with an explicit grant).
 * Case-level history / playback keep the existing case-visibility rules.
 */
@Controller('customer-calling')
@UseGuards(JwtAuthGuard, CallingPermissionGuard)
export class CustomerCallingController {
  constructor(
    private readonly configurations: CallingConfigurationService,
    private readonly questionnaires: CallQuestionnaireService,
    private readonly prompts: CallPromptService,
    private readonly reports: CallingReportsService,
    private readonly orchestrator: CallOrchestratorService,
    private readonly consents: CallingConsentService,
    private readonly providerSettings: ProviderSettingsService,
    private readonly webhooks: PlivoWebhookService,
    private readonly recordings: CallRecordingStorageService,
    private readonly statusEvents: CaseStatusEventsService,
    private readonly access: CallingAccessService,
    private readonly telephony: TelephonyService,
    private readonly registry: TelephonyProviderRegistry,
    @InjectRepository(CallSession)
    private readonly sessionRepo: Repository<CallSession>,
  ) {}

  // ---- meta ----------------------------------------------------------------

  @Get('meta')
  @CallingPermission('MANAGE_CALLING_CONFIGURATIONS', 'VIEW_QUESTIONNAIRES', 'VIEW_CALLING', 'INITIATE_MANUAL_CALL', 'RECALL_CUSTOMER', 'VIEW_CALL_HISTORY')
  async meta() {
    return ok(await this.configurations.meta());
  }

  // ---- configurations ------------------------------------------------------

  @Get('configurations')
  @CallingPermission('MANAGE_CALLING_CONFIGURATIONS')
  async listConfigurations(@Query() query: ListCallingConfigurationsQueryDto) {
    return ok(await this.configurations.list(query));
  }

  @Get('configurations/:id')
  @CallingPermission('MANAGE_CALLING_CONFIGURATIONS')
  async getConfiguration(@Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.configurations.get(id));
  }

  @Post('configurations')
  @CallingPermission('CREATE_CALLING_CONFIGURATION')
  async createConfiguration(@Body() dto: UpsertCallingConfigurationDto, @Request() req: Req) {
    return ok(await this.configurations.create(dto, req.user.sub ?? null), 'Calling configuration created');
  }

  @Put('configurations/:id')
  @CallingPermission('UPDATE_CALLING_CONFIGURATION')
  async updateConfiguration(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpsertCallingConfigurationDto, @Request() req: Req) {
    return ok(await this.configurations.update(id, dto, req.user.sub ?? null), 'Calling configuration updated');
  }

  @Patch('configurations/:id/active')
  @CallingPermission('UPDATE_CALLING_CONFIGURATION')
  async setConfigurationActive(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetActiveDto, @Request() req: Req) {
    return ok(
      await this.configurations.setActive(id, dto.isActive, req.user.sub ?? null),
      dto.isActive ? 'Configuration activated' : 'Configuration deactivated',
    );
  }

  @Post('configurations/:id/duplicate')
  @CallingPermission('CREATE_CALLING_CONFIGURATION')
  async duplicateConfiguration(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return ok(await this.configurations.duplicate(id, req.user.sub ?? null), 'Configuration duplicated (inactive)');
  }

  @Delete('configurations/:id')
  @CallingPermission('DELETE_CALLING_CONFIGURATION')
  async deleteConfiguration(@Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.configurations.remove(id), 'Configuration deleted');
  }

  // ---- questionnaires ------------------------------------------------------

  @Get('questionnaires')
  @CallingPermission('VIEW_QUESTIONNAIRES', 'MANAGE_CALLING_CONFIGURATIONS', 'INITIATE_MANUAL_CALL', 'RECALL_CUSTOMER')
  async listQuestionnaires(@Query() query: ListQuestionnairesQueryDto) {
    return ok(await this.questionnaires.list(query));
  }

  @Get('questionnaires/:id')
  @CallingPermission('VIEW_QUESTIONNAIRES')
  async getQuestionnaire(@Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.questionnaires.get(id));
  }

  @Get('questionnaires/:id/versions')
  @CallingPermission('VIEW_QUESTIONNAIRES')
  async questionnaireVersions(@Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.questionnaires.versions(id));
  }

  @Post('questionnaires')
  @CallingPermission('MANAGE_QUESTIONNAIRES')
  async createQuestionnaire(@Body() dto: UpsertQuestionnaireDto, @Request() req: Req) {
    return ok(await this.questionnaires.create(dto, req.user.sub ?? null), 'Questionnaire draft created');
  }

  @Put('questionnaires/:id')
  @CallingPermission('MANAGE_QUESTIONNAIRES')
  async updateQuestionnaire(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpsertQuestionnaireDto) {
    return ok(await this.questionnaires.update(id, dto), 'Questionnaire draft saved');
  }

  @Delete('questionnaires/:id')
  @CallingPermission('DELETE_QUESTIONNAIRES')
  async deleteQuestionnaire(@Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.questionnaires.remove(id), 'Draft deleted');
  }

  @Post('questionnaires/:id/new-version')
  @CallingPermission('MANAGE_QUESTIONNAIRES')
  async newQuestionnaireVersion(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return ok(await this.questionnaires.newVersion(id, req.user.sub ?? null), 'New draft version created');
  }

  @Get('questionnaires/:id/validate')
  @CallingPermission('VIEW_QUESTIONNAIRES')
  async validateQuestionnaire(@Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.questionnaires.validateForPublish(id));
  }

  @Post('questionnaires/:id/publish')
  @CallingPermission('PUBLISH_QUESTIONNAIRES')
  async publishQuestionnaire(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return ok(await this.questionnaires.publish(id, req.user.sub ?? null), 'Questionnaire published');
  }

  @Post('questionnaires/:id/archive')
  @CallingPermission('PUBLISH_QUESTIONNAIRES')
  async archiveQuestionnaire(@Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.questionnaires.archive(id), 'Questionnaire archived');
  }

  @Post('questionnaires/:id/preview')
  @CallingPermission('VIEW_QUESTIONNAIRES')
  async previewQuestionnaire(@Param('id', ParseUUIDPipe) id: string, @Body() dto: PreviewQuestionnaireDto) {
    return ok(await this.questionnaires.preview(id, dto));
  }

  @Get('questionnaires/:id/test-xml')
  @CallingPermission('VIEW_QUESTIONNAIRES')
  async questionnaireXml(@Param('id', ParseUUIDPipe) id: string, @Query('language') language: string) {
    const lang = (CALL_LANGUAGES as readonly string[]).includes(language) ? (language as CallLanguage) : 'en';
    return ok(await this.questionnaires.testXml(id, lang));
  }

  @Post('prompts')
  @CallingPermission('MANAGE_QUESTIONNAIRES')
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: PROMPT_MAX_BYTES } }))
  async uploadPrompt(@UploadedFile() file?: { buffer: Buffer }) {
    if (!file) throw new BadRequestException('Attach an MP3 or WAV file as "file"');
    return ok(await this.prompts.save(file.buffer), 'Audio prompt uploaded');
  }

  @Get('prompts/:file/audio')
  @CallingPermission('VIEW_QUESTIONNAIRES')
  promptAudio(@Param('file') file: string) {
    const full = this.prompts.resolve(file);
    return new StreamableFile(createReadStream(full), { type: file.endsWith('.wav') ? 'audio/wav' : 'audio/mpeg' });
  }

  // ---- dashboard / history -------------------------------------------------

  @Get('dashboard')
  @CallingPermission('VIEW_CALLING', 'VIEW_CALL_REPORTS')
  async dashboard(@Query() query: DashboardQueryDto, @Request() req: Req) {
    return ok(await this.reports.dashboard(query, req.user));
  }

  @Get('sessions')
  @CallingPermission('VIEW_CALL_HISTORY')
  async sessions(@Query() query: CallHistoryQueryDto, @Request() req: Req) {
    return ok(await this.reports.history(query, req.user));
  }

  @Get('sessions/export')
  @CallingPermission('EXPORT_CALL_REPORTS')
  async exportSessions(@Query() query: CallHistoryQueryDto, @Request() req: Req) {
    return new StreamableFile(Buffer.from(`\uFEFF${await this.reports.exportCsv(query, req.user)}`, 'utf8'), {
      type: 'text/csv; charset=utf-8',
      disposition: 'attachment; filename="customer-calls.csv"',
    });
  }

  @Get('sessions/:id')
  @CallingPermission('VIEW_CALL_HISTORY')
  async session(@Param('id', ParseUUIDPipe) id: string, @Request() req: Req) {
    return ok(await this.reports.sessionDetail(id, req.user));
  }

  @Post('sessions/:id/retry')
  @CallingPermission('RETRY_CALL')
  async retry(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RetryCallDto, @Request() req: Req) {
    const session = await this.sessionRepo.findOne({ where: { id } });
    if (!session) throw new NotFoundException('Call session not found');
    await this.access.assertCaseAccess(session.physicalVerificationId, req.user);
    const result = await this.orchestrator.retrySession(id, dto.reason.trim(), req.user.sub ?? null);
    return ok({ sessionId: result.session.id, status: result.session.sessionStatus, attemptId: result.attempt?.id ?? null }, 'Retry started');
  }

  @Patch('sessions/:id/legal-hold')
  @CallingPermission('MANAGE_TELEPHONY_PROVIDER')
  async legalHold(@Param('id', ParseUUIDPipe) id: string, @Body() dto: LegalHoldDto) {
    const session = await this.sessionRepo.findOne({ where: { id } });
    if (!session) throw new NotFoundException('Call session not found');
    await this.sessionRepo.update(id, { legalHold: dto.legalHold });
    return ok({ id, legalHold: dto.legalHold }, dto.legalHold ? 'Legal hold applied' : 'Legal hold released');
  }

  // ---- case panel ----------------------------------------------------------

  /** Case call panel: same visibility as the existing call history (no calling permission needed). */
  @Get('cases/:caseId/calls')
  @UseGuards(RolesGuard)
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.CLIENT_ADMIN, Role.CLIENT_USER)
  async caseCalls(@Param('caseId', ParseUUIDPipe) caseId: string, @Request() req: Req) {
    return ok(await this.reports.caseCalls(caseId, req.user));
  }

  @Get('cases/:caseId/status-events')
  @CallingPermission('VIEW_CALL_HISTORY')
  async caseStatusEvents(@Param('caseId', ParseUUIDPipe) caseId: string, @Request() req: Req) {
    await this.access.assertCaseAccess(caseId, req.user);
    return ok(await this.statusEvents.recentForCase(caseId));
  }

  @Post('cases/:caseId/call')
  @CallingPermission('INITIATE_MANUAL_CALL')
  manualCall(@Param('caseId', ParseUUIDPipe) caseId: string, @Body() dto: ManualCallDto, @Request() req: Req) {
    if (dto.callType === 'RECALL') {
      return this.telephony.recall(caseId, req.user, dto.visitId ?? null, {
        questionnaireId: dto.questionnaireId ?? null,
        language: (dto.language as CallLanguage) ?? null,
        remarks: dto.remarks ?? null,
      });
    }
    return this.telephony.makeCall(caseId, dto.callType as TelephonyCallType, req.user, dto.visitId ?? null, {
      questionnaireId: dto.questionnaireId ?? null,
      language: (dto.language as CallLanguage) ?? null,
      remarks: dto.remarks ?? null,
    });
  }

  @Post('cases/:caseId/recall')
  @CallingPermission('RECALL_CUSTOMER')
  recall(@Param('caseId', ParseUUIDPipe) caseId: string, @Body() dto: RecallDto, @Request() req: Req) {
    return this.telephony.recall(caseId, req.user, dto.visitId ?? null, {
      questionnaireId: dto.questionnaireId ?? null,
      language: (dto.language as CallLanguage) ?? null,
      remarks: dto.remarks.trim(),
    });
  }

  // ---- recordings ----------------------------------------------------------

  @Get('recordings/:callId/audio')
  @UseGuards(RolesGuard)
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.CLIENT_ADMIN, Role.CLIENT_USER)
  async recordingAudio(@Param('callId', ParseUUIDPipe) callId: string, @Request() req: Req) {
    const r = await this.telephony.getRecordingStream(callId, req.user);
    return new StreamableFile(r.stream, { type: r.contentType, disposition: 'inline', length: r.size ?? undefined });
  }

  @Get('recordings/:callId/download')
  @CallingPermission('DOWNLOAD_CALL_RECORDING')
  async recordingDownload(@Param('callId', ParseUUIDPipe) callId: string, @Request() req: Req) {
    const r = await this.telephony.getRecordingStream(callId, req.user, { download: true });
    return new StreamableFile(r.stream, {
      type: r.contentType,
      disposition: `attachment; filename="${r.fileName}"`,
      length: r.size ?? undefined,
    });
  }

  @Post('recordings/:recordingId/requeue')
  @CallingPermission('MANAGE_TELEPHONY_PROVIDER')
  async requeueRecording(@Param('recordingId', ParseUUIDPipe) recordingId: string) {
    await this.recordings.requeue(recordingId);
    return ok({ id: recordingId }, 'Recording download re-queued');
  }

  // ---- provider / compliance -----------------------------------------------

  @Get('provider')
  @CallingPermission('VIEW_TELEPHONY_PROVIDER', 'MANAGE_TELEPHONY_PROVIDER')
  async provider() {
    return ok(await this.providerSettings.status());
  }

  @Post('provider/test')
  @CallingPermission('MANAGE_TELEPHONY_PROVIDER')
  async testProvider(@Body() dto: ProviderTestDto, @Request() req: Req) {
    return ok(await this.providerSettings.test(dto.provider, req.user.sub ?? null));
  }

  @Get('consents')
  @CallingPermission('VIEW_TELEPHONY_PROVIDER', 'MANAGE_TELEPHONY_PROVIDER')
  async listConsents(@Query('search') search?: string) {
    return ok(await this.consents.list(search));
  }

  @Post('consents')
  @CallingPermission('MANAGE_TELEPHONY_PROVIDER')
  async addConsent(@Body() dto: ConsentDto, @Request() req: Req) {
    return ok(
      await this.consents.record(dto.mobile, dto.status as ConsentStatus, 'ADMIN', {
        reason: dto.reason ?? null,
        recordedBy: req.user.sub ?? null,
      }),
      'Consent entry saved',
    );
  }

  @Delete('consents/:id')
  @CallingPermission('MANAGE_TELEPHONY_PROVIDER')
  async removeConsent(@Param('id', ParseUUIDPipe) id: string) {
    return ok(await this.consents.remove(id), 'Consent entry removed');
  }

  /** Drives the Plivo callback flow for a mock-mode call. Refused when real calling is enabled. */
  @Post('calls/:attemptId/simulate')
  @CallingPermission('MANAGE_TELEPHONY_PROVIDER')
  async simulate(@Param('attemptId', ParseUUIDPipe) attemptId: string, @Body() dto: SimulateCallDto) {
    if (!this.registry.getPlivo().mockMode) {
      throw new BadRequestException('Simulation is only available when PLIVO_MOCK_MODE=true');
    }
    try {
      return ok(await this.webhooks.simulate(attemptId, dto), 'Simulation complete');
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : String(error));
    }
  }
}
