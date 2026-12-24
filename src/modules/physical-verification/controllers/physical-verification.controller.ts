import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Request,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { PhysicalVerificationService } from '../services/physical-verification.service';
import { PhysicalVerificationVisitService } from '../services/physical-verification-visit.service';
import { TelephonyService } from '../../telephony/telephony.service';
import {
  CheckPhysicalDuplicateDto,
  CompletePhysicalVerificationDto,
  ReviewPhysicalDocumentDto,
  SetPhysicalFinalStatusDto,
  UpdatePhysicalCaseStatusDto,
  UpdatePhysicalPriorityDto,
  UpsertPhysicalVerificationDto,
} from '../dto/upsert-physical-verification.dto';
import { ListPhysicalVerificationQueryDto } from '../dto/list-physical-verification-query.dto';
import { ListAgentVisitsQueryDto } from '../dto/list-agent-visits-query.dto';
import { FieldAgentWorkMapQueryDto } from '../dto/field-agent-work-map-query.dto';
import { AssignFieldAgentDto } from '../dto/assign-field-agent.dto';
import { SaveFieldAgentSubmissionDto } from '../dto/save-field-agent-submission.dto';
import { SaveVisitFieldAgentSubmissionDto } from '../dto/save-visit-field-agent-submission.dto';
import { UpdateAgentTrackingDto } from '../dto/update-agent-tracking.dto';
import {
  AdminReviewNoteDto,
  RejectPhysicalVerificationDto,
  ReopenPhysicalVerificationDto,
  RescheduleVisitDto,
} from '../dto/admin-review.dto';
import {
  GenerateStatementDto,
  SaveDocumentFormDto,
  SaveStatementDto,
} from '../dto/physical-form-template.dto';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import {
  RequireAnyModulePermissions,
  RequirePermissions,
} from '../../../common/decorators/permissions.decorator';
import { Role } from '../../../common/enums/role.enum';
import { FieldAgentWorkMapService } from '../services/field-agent-work-map.service';

type AuthedReq = { user: { role: Role; clientId?: string; sub?: string } };
type UploadedFileLike = { buffer: Buffer; mimetype?: string; originalname?: string; size?: number };

const MAX_SIZE = 10 * 1024 * 1024;
const ALLOWED_MIMES = ['application/pdf', 'image/jpeg', 'image/png', 'image/jpg', 'image/webp'];

@Controller('physical-verifications')
@UseGuards(JwtAuthGuard, RolesGuard, PermissionsGuard)
@Roles(Role.SUPER_ADMIN, Role.CLIENT_ADMIN, Role.CLIENT_USER, Role.FIELD_AGENT, Role.INTERNAL_USER)
export class PhysicalVerificationController {
  constructor(
    private service: PhysicalVerificationService,
    private visitService: PhysicalVerificationVisitService,
    private telephonyService: TelephonyService,
    private workMapService: FieldAgentWorkMapService,
  ) {}

  @Post('extract-preview')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.CLIENT_ADMIN, Role.CLIENT_USER)
  @RequirePermissions('VERIFICATION', 'ADD')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_SIZE },
      fileFilter: (_req, file, cb) => {
        if (!file.mimetype || !ALLOWED_MIMES.includes(file.mimetype)) {
          return cb(new BadRequestException('Invalid file type') as any, false);
        }
        cb(null, true);
      },
    }),
  )
  extractPreview(
    @UploadedFile() file: UploadedFileLike | undefined,
    @Body('documentType') documentType: string | undefined,
    @Request() req: AuthedReq,
  ) {
    return this.service.extractPreview(file as any, documentType, req.user);
  }

  @Post('create-from-extract')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.CLIENT_ADMIN, Role.CLIENT_USER)
  @RequirePermissions('VERIFICATION', 'ADD')
  createFromExtract(
    @Body()
    body: UpsertPhysicalVerificationDto & { submitAndAssign?: boolean },
    @Request() req: AuthedReq,
  ) {
    const { submitAndAssign, ...dto } = body;
    return this.service.createFromExtract(dto, req.user, {
      submitAndAssign: !!submitAndAssign,
    });
  }

  @Get()
  @RequirePermissions('VERIFICATION', 'VIEW', 'LIST')
  list(@Query() query: ListPhysicalVerificationQueryDto, @Request() req: AuthedReq) {
    return this.service.list(query, req.user);
  }

  @Get('stats')
  @RequirePermissions('VERIFICATION', 'VIEW', 'LIST')
  stats(@Request() req: AuthedReq, @Query('clientId') clientId?: string) {
    return this.service.stats(req.user, clientId);
  }

  /** Team leader / sampler overview: client-, sampler- and agent-wise counts in the viewer's hierarchy. */
  @Get('team-overview')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('VERIFICATION', 'VIEW', 'LIST')
  teamOverview(@Request() req: AuthedReq) {
    return this.service.teamOverview(req.user);
  }

  @Get('admin/agent-visits')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequireAnyModulePermissions({ moduleCode: 'FIELD_AGENT' }, { moduleCode: 'VERIFICATION' })
  listAgentVisits(@Query() query: ListAgentVisitsQueryDto, @Request() req: AuthedReq) {
    return this.visitService.listAgentVisitsForAdmin(query, req.user);
  }

  @Get('admin/work-map')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('FIELD_AGENT', 'VIEW', 'LIST')
  getAgentWorkMap(@Query() query: FieldAgentWorkMapQueryDto, @Request() req: AuthedReq) {
    return this.workMapService.getWorkMap(query, req.user);
  }

  @Get('visits/assigned')
  @Roles(Role.FIELD_AGENT)
  listAssignedVisits(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('search') search?: string,
    @Request() req?: AuthedReq,
  ) {
    return this.visitService.listAssignedVisits(
      req!.user,
      page ? Number(page) : 1,
      limit ? Number(limit) : 10,
      search,
    );
  }

  @Get('visits/:visitId')
  getVisitById(@Param('visitId') visitId: string, @Request() req: AuthedReq) {
    return this.visitService.getVisitById(visitId, req.user);
  }

  @Post('visits/:visitId/assign-agent')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('PV_ASSIGNMENT', 'EDIT')
  assignVisitAgent(
    @Param('visitId') visitId: string,
    @Body() dto: AssignFieldAgentDto,
    @Request() req: AuthedReq,
  ) {
    return this.visitService.assignVisitAgent(visitId, dto, req.user);
  }

  @Patch('visits/:visitId/field-agent-submission')
  @Roles(Role.FIELD_AGENT)
  saveVisitFieldAgentSubmission(
    @Param('visitId') visitId: string,
    @Body() dto: SaveVisitFieldAgentSubmissionDto,
    @Request() req: AuthedReq,
  ) {
    return this.visitService.saveVisitSubmission(visitId, dto, req.user);
  }

  @Post('visits/:visitId/field-agent-submit')
  @Roles(Role.FIELD_AGENT)
  submitVisitFieldAgentSubmission(
    @Param('visitId') visitId: string,
    @Body() dto: import('../dto/physical-form-template.dto').SubmitCustomFormAnswersDto,
    @Request() req: AuthedReq,
  ) {
    return this.visitService.submitVisitSubmission(visitId, req.user, dto);
  }

  @Patch('visits/:visitId/agent-tracking')
  @Roles(Role.FIELD_AGENT, Role.SUPER_ADMIN, Role.INTERNAL_USER)
  updateVisitAgentTracking(
    @Param('visitId') visitId: string,
    @Body() dto: UpdateAgentTrackingDto,
    @Request() req: AuthedReq,
  ) {
    return this.visitService.updateVisitTracking(visitId, dto, req.user);
  }

  @Post('visits/:visitId/start-trip')
  @Roles(Role.FIELD_AGENT)
  startVisitTrip(
    @Param('visitId') visitId: string,
    @Body() dto: UpdateAgentTrackingDto,
    @Request() req: AuthedReq,
  ) {
    return this.visitService.startVisitTrip(visitId, dto, req.user);
  }

  @Post('visits/:visitId/end-trip')
  @Roles(Role.FIELD_AGENT)
  endVisitTrip(
    @Param('visitId') visitId: string,
    @Body() dto: UpdateAgentTrackingDto,
    @Request() req: AuthedReq,
  ) {
    return this.visitService.endVisitTrip(visitId, dto, req.user);
  }

  @Post('visits/:visitId/decline')
  @Roles(Role.FIELD_AGENT)
  declineVisit(
    @Param('visitId') visitId: string,
    @Request() req: AuthedReq,
  ) {
    return this.service.declineVisitAndRequeue(visitId, req.user);
  }

  @Post('visits/:visitId/reschedule')
  @Roles(Role.FIELD_AGENT)
  rescheduleVisit(
    @Param('visitId') visitId: string,
    @Body() dto: RescheduleVisitDto,
    @Request() req: AuthedReq,
  ) {
    return this.visitService.rescheduleVisit(visitId, dto, req.user);
  }

  @Post('visits/:visitId/re-auto-assign')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('PV_ASSIGNMENT', 'EDIT')
  reAutoAssignVisit(
    @Param('visitId') visitId: string,
    @Request() req: AuthedReq,
  ) {
    return this.service.reAutoAssignVisit(visitId, req.user);
  }

  @Post('visits/:visitId/field-upload')
  @Roles(Role.FIELD_AGENT)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_SIZE },
      fileFilter: (_req, file, cb) => {
        if (!file.mimetype || !ALLOWED_MIMES.includes(file.mimetype)) {
          return cb(new BadRequestException('Invalid file type'), false);
        }
        cb(null, true);
      },
    }),
  )
  uploadVisitFieldFile(
    @Param('visitId') visitId: string,
    @UploadedFile() file: UploadedFileLike | undefined,
    @Body('key') key: string | undefined,
    @Request() req: AuthedReq,
  ) {
    if (!key?.trim()) throw new BadRequestException('key is required');
    return this.visitService.uploadVisitFile(visitId, key.trim(), file as any, req.user);
  }

  @Post('visits/:visitId/approve')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('PV_CASE_REVIEW', 'EDIT')
  approveVisit(
    @Param('visitId') visitId: string,
    @Body() dto: AdminReviewNoteDto,
    @Request() req: AuthedReq,
  ) {
    return this.visitService.approveVisit(visitId, dto, req.user);
  }

  @Post('visits/:visitId/reject')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('PV_CASE_REVIEW', 'EDIT')
  rejectVisit(
    @Param('visitId') visitId: string,
    @Body() dto: RejectPhysicalVerificationDto,
    @Request() req: AuthedReq,
  ) {
    return this.visitService.rejectVisit(visitId, dto, req.user);
  }

  @Post('visits/:visitId/statement/generate')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('PV_CASE_REVIEW', 'EDIT')
  generateVisitStatement(@Param('visitId') visitId: string, @Request() req: AuthedReq) {
    return this.visitService.generateVisitStatement(visitId, req.user);
  }

  @Patch('visits/:visitId/statement')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('PV_CASE_REVIEW', 'EDIT')
  saveVisitStatement(
    @Param('visitId') visitId: string,
    @Body() dto: SaveStatementDto,
    @Request() req: AuthedReq,
  ) {
    return this.visitService.saveVisitStatement(visitId, dto, req.user);
  }

  // File viewing is public (unguessable UUID filenames) via PhysicalVerificationFilesController
  // so Angular <img src> on :4200 can load backend files on :3200 without JWT.

  @Post()
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.CLIENT_ADMIN, Role.CLIENT_USER)
  @RequirePermissions('VERIFICATION', 'ADD')
  create(@Body() dto: UpsertPhysicalVerificationDto, @Request() req: AuthedReq) {
    return this.service.create(dto, req.user);
  }

  @Post('duplicate-check')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.CLIENT_ADMIN, Role.CLIENT_USER)
  @RequirePermissions('VERIFICATION', 'ADD', 'EDIT')
  duplicateCheck(@Body() dto: CheckPhysicalDuplicateDto, @Request() req: AuthedReq) {
    return this.service.findDuplicates(dto, req.user);
  }

  @Get(':id/logs')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('VERIFICATION', 'VIEW', 'LIST')
  getLogs(@Param('id') id: string, @Request() req: AuthedReq) {
    return this.service.getLogs(id, req.user);
  }

  @Get(':id/visits')
  listVisitsForParent(@Param('id') id: string, @Request() req: AuthedReq) {
    return this.visitService.listVisitsForParent(id, req.user);
  }

  @Get(':id')
  @RequirePermissions('VERIFICATION', 'VIEW', 'LIST')
  getById(@Param('id') id: string, @Request() req: AuthedReq) {
    return this.service.getById(id, req.user);
  }

  @Patch(':id')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.CLIENT_ADMIN, Role.CLIENT_USER)
  @RequirePermissions('VERIFICATION', 'EDIT')
  update(
    @Param('id') id: string,
    @Body() dto: UpsertPhysicalVerificationDto,
    @Request() req: AuthedReq,
  ) {
    return this.service.update(id, dto, req.user);
  }

  @Patch(':id/priority')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('VERIFICATION', 'EDIT')
  updatePriority(
    @Param('id') id: string,
    @Body() dto: UpdatePhysicalPriorityDto,
    @Request() req: AuthedReq,
  ) {
    return this.service.updatePriority(id, dto, req.user);
  }

  @Patch(':id/case-status')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('VERIFICATION', 'EDIT')
  updateCaseStatus(
    @Param('id') id: string,
    @Body() dto: UpdatePhysicalCaseStatusDto,
    @Request() req: AuthedReq,
  ) {
    return this.service.updateCaseStatus(id, dto, req.user);
  }

  @Patch(':id/documents/:index/review')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('PV_DOCUMENT_REVIEW', 'EDIT')
  reviewDocument(
    @Param('id') id: string,
    @Param('index') index: string,
    @Body() dto: ReviewPhysicalDocumentDto,
    @Request() req: AuthedReq,
  ) {
    return this.service.reviewDocument(id, Number(index), dto, req.user);
  }

  /** Form-builder document form resolved for each document of the case. */
  @Get(':id/document-forms')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('VERIFICATION', 'VIEW', 'LIST')
  getDocumentForms(@Param('id') id: string, @Request() req: AuthedReq) {
    return this.service.getDocumentForms(id, req.user);
  }

  @Patch(':id/documents/:index/form')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('PV_DOCUMENT_REVIEW', 'EDIT')
  saveDocumentForm(
    @Param('id') id: string,
    @Param('index') index: string,
    @Body() dto: SaveDocumentFormDto,
    @Request() req: AuthedReq,
  ) {
    return this.service.saveDocumentForm(id, Number(index), dto, req.user);
  }

  @Post(':id/documents/:index/statement/generate')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('PV_DOCUMENT_REVIEW', 'EDIT')
  generateDocumentStatement(
    @Param('id') id: string,
    @Param('index') index: string,
    @Body() dto: GenerateStatementDto,
    @Request() req: AuthedReq,
  ) {
    return this.service.generateDocumentStatement(id, Number(index), dto, req.user);
  }

  @Patch(':id/documents/:index/statement')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('PV_DOCUMENT_REVIEW', 'EDIT')
  saveDocumentStatement(
    @Param('id') id: string,
    @Param('index') index: string,
    @Body() dto: SaveStatementDto,
    @Request() req: AuthedReq,
  ) {
    return this.service.saveDocumentStatement(id, Number(index), dto, req.user);
  }

  @Post(':id/submit-and-assign')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.CLIENT_ADMIN, Role.CLIENT_USER)
  @RequirePermissions('VERIFICATION', 'EDIT', 'ADD')
  submitAndAssign(@Param('id') id: string, @Request() req: AuthedReq) {
    return this.service.submitAndAutoAssign(id, req.user);
  }

  @Post(':id/re-auto-assign')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('PV_ASSIGNMENT', 'EDIT')
  reAutoAssignParent(@Param('id') id: string, @Request() req: AuthedReq) {
    return this.service.reAutoAssignParent(id, req.user);
  }

  @Post(':id/submit')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.CLIENT_ADMIN, Role.CLIENT_USER)
  @RequirePermissions('VERIFICATION', 'EDIT', 'ADD')
  submit(@Param('id') id: string, @Request() req: AuthedReq) {
    return this.service.submit(id, req.user);
  }

  @Post(':id/assign-agent')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('PV_ASSIGNMENT', 'EDIT')
  assignAgent(
    @Param('id') id: string,
    @Body() dto: AssignFieldAgentDto,
    @Request() req: AuthedReq,
  ) {
    return this.service.assignFieldAgent(id, dto, req.user);
  }

  @Patch(':id/field-agent-submission')
  @Roles(Role.FIELD_AGENT)
  saveFieldAgentSubmission(
    @Param('id') id: string,
    @Body() dto: SaveFieldAgentSubmissionDto,
    @Request() req: AuthedReq,
  ) {
    return this.service.saveFieldAgentSubmission(id, dto, req.user);
  }

  @Patch(':id/agent-tracking')
  @Roles(Role.FIELD_AGENT, Role.SUPER_ADMIN, Role.INTERNAL_USER)
  updateAgentTracking(
    @Param('id') id: string,
    @Body() dto: UpdateAgentTrackingDto,
    @Request() req: AuthedReq,
  ) {
    return this.service.updateAgentTracking(id, dto, req.user);
  }

  @Post(':id/field-agent-submit')
  @Roles(Role.FIELD_AGENT)
  submitFieldAgentSubmission(@Param('id') id: string, @Request() req: AuthedReq) {
    return this.service.submitFieldAgentSubmission(id, req.user);
  }

  @Post(':id/field-upload')
  @Roles(Role.FIELD_AGENT)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: MAX_SIZE },
      fileFilter: (_req, file, cb) => {
        if (!file.mimetype || !ALLOWED_MIMES.includes(file.mimetype)) {
          return cb(new BadRequestException('Invalid file type'), false);
        }
        cb(null, true);
      },
    }),
  )
  uploadFieldFile(
    @Param('id') id: string,
    @UploadedFile() file: UploadedFileLike | undefined,
    @Body('key') key: string | undefined,
    @Request() req: AuthedReq,
  ) {
    if (!key?.trim()) throw new BadRequestException('key is required');
    return this.service.uploadFieldFile(id, key.trim(), file as any, req.user);
  }

  @Post(':id/approve')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('PV_CASE_REVIEW', 'EDIT')
  approve(
    @Param('id') id: string,
    @Body() dto: AdminReviewNoteDto,
    @Request() req: AuthedReq,
  ) {
    return this.service.approve(id, dto, req.user);
  }

  @Post(':id/reject')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('PV_CASE_REVIEW', 'EDIT')
  reject(
    @Param('id') id: string,
    @Body() dto: RejectPhysicalVerificationDto,
    @Request() req: AuthedReq,
  ) {
    return this.service.reject(id, dto, req.user);
  }

  @Post(':id/complete')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('PV_FINAL_REPORT', 'EDIT')
  complete(
    @Param('id') id: string,
    @Body() dto: CompletePhysicalVerificationDto,
    @Request() req: AuthedReq,
  ) {
    return this.service.complete(id, req.user, dto);
  }

  /** Re-open a closed case (back to Sampler Review). Access is checked in the service. */
  @Post(':id/reopen')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.CLIENT_ADMIN)
  reopen(@Param('id') id: string, @Body() dto: ReopenPhysicalVerificationDto, @Request() req: AuthedReq) {
    return this.service.reopen(id, req.user, dto.comment);
  }

  @Get(':id/reopen-history')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.CLIENT_ADMIN, Role.CLIENT_USER)
  reopenHistory(@Param('id') id: string, @Request() req: AuthedReq) {
    return this.service.reopenHistory(id, req.user);
  }

  /** Overall verification statement for the report (generated from the case, editable). */
  @Post(':id/report-statement/generate')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('PV_FINAL_REPORT', 'EDIT')
  generateReportStatement(@Param('id') id: string, @Request() req: AuthedReq) {
    return this.service.generateReportStatement(id, req.user);
  }

  @Patch(':id/report-statement')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('PV_FINAL_REPORT', 'EDIT')
  saveReportStatement(
    @Param('id') id: string,
    @Body() dto: SaveStatementDto,
    @Request() req: AuthedReq,
  ) {
    return this.service.saveReportStatement(id, dto, req.user);
  }

  @Patch(':id/final-status')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('PV_FINAL_REPORT', 'EDIT')
  setFinalStatus(
    @Param('id') id: string,
    @Body() dto: SetPhysicalFinalStatusDto,
    @Request() req: AuthedReq,
  ) {
    return this.service.setFinalStatus(id, dto, req.user);
  }

  @Post(':id/recall')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  recall(@Param('id') id: string, @Request() req: AuthedReq) {
    return this.telephonyService.recall(id, req.user);
  }

  @Delete(':id')
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  @RequirePermissions('VERIFICATION', 'DELETE')
  delete(@Param('id') id: string, @Request() req: AuthedReq) {
    return this.service.delete(id, req.user);
  }
}
