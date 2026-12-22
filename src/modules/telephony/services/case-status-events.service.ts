import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { In, LessThan, Repository, type EntityManager } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';
import { CaseStatusEvent } from '../entities/case-status-event.entity';
import type { PhysicalVerification } from '../../physical-verification/entities/physical-verification.entity';
import { maskMobile } from '../calling/phone.util';
import { CallOrchestratorService } from './call-orchestrator.service';

type Row = QueryDeepPartialEntity<CaseStatusEvent>;

const MAX_PROCESSING_ATTEMPTS = 5;
const PROCESSING_LOCK_MS = 2 * 60 * 1000;

export type StatusEventSource = 'ENTITY_UPDATE' | 'SUBMIT' | 'LEGACY_TRIGGER';

type CaseSnapshot = Pick<
  PhysicalVerification,
  'id' | 'agreementNumber' | 'customerName' | 'mobile' | 'applicant' | 'physicalVerificationType' | 'verificationSubCategory' | 'verificationMode' | 'clientId'
>;

/**
 * Transactional outbox for case status transitions. Rows are written in the
 * same transaction as the status change (or right after it) and processed
 * asynchronously by the calling worker, so telephony never blocks or rolls
 * back a case update.
 */
@Injectable()
export class CaseStatusEventsService {
  private readonly logger = new Logger(CaseStatusEventsService.name);
  private tableMissingLogged = false;

  constructor(
    @InjectRepository(CaseStatusEvent)
    private readonly repo: Repository<CaseStatusEvent>,
    private readonly orchestrator: CallOrchestratorService,
  ) {}

  private build(
    record: CaseSnapshot,
    previousStatus: string | null,
    newStatus: string,
    source: StatusEventSource,
    triggeredBy: string | null,
  ): Record<string, unknown> {
    const occurredAt = new Date();
    const id = randomUUID();
    return {
      id,
      physicalVerificationId: record.id,
      caseNumber: record.agreementNumber ?? null,
      previousStatus: (previousStatus as never) ?? null,
      newStatus: newStatus as never,
      source,
      dedupeKey: `${source}:${record.id}:${id}`,
      verificationTypeId: record.physicalVerificationType ?? null,
      verificationSubtypeId: record.verificationSubCategory ?? null,
      payload: {
        eventId: id,
        caseId: record.id,
        caseNumber: record.agreementNumber ?? null,
        previousStatus,
        newStatus,
        verificationTypeId: record.physicalVerificationType ?? null,
        verificationSubtypeId: record.verificationSubCategory ?? null,
        verificationMode: record.verificationMode ?? null,
        clientId: record.clientId ?? null,
        applicantName: record.customerName ?? record.applicant?.customerName ?? null,
        // The worker re-reads the current number from the case; only a masked copy is kept here.
        mobileMasked: maskMobile(record.mobile || record.applicant?.mobile || ''),
        occurredAt: occurredAt.toISOString(),
      },
      triggeredBy,
      occurredAt,
      processingStatus: 'PENDING',
      processingAttempts: 0,
    };
  }

  /** Inside the caller's transaction (subscriber). Never throws. */
  async recordInTransaction(
    manager: EntityManager,
    record: CaseSnapshot,
    previousStatus: string | null,
    newStatus: string,
    triggeredBy: string | null = null,
  ): Promise<void> {
    try {
      await manager.insert(CaseStatusEvent, this.build(record, previousStatus, newStatus, 'ENTITY_UPDATE', triggeredBy) as Row);
    } catch (error) {
      this.logMissingTable(error);
    }
  }

  /** For status changes made with query-builder updates (not visible to the subscriber). Never throws. */
  async publish(
    record: CaseSnapshot,
    previousStatus: string | null,
    newStatus: string,
    source: StatusEventSource,
    triggeredBy: string | null = null,
  ): Promise<void> {
    if (previousStatus === newStatus && source === 'ENTITY_UPDATE') return;
    try {
      await this.repo.insert(this.build(record, previousStatus, newStatus, source, triggeredBy) as Row);
    } catch (error) {
      this.logMissingTable(error);
    }
  }

  private logMissingTable(error: unknown): void {
    const code = (error as { code?: string; driverError?: { code?: string } })?.code ??
      (error as { driverError?: { code?: string } })?.driverError?.code;
    if (code === 'ER_NO_SUCH_TABLE') {
      if (!this.tableMissingLogged) {
        this.logger.error('case_status_events table is missing — run the customer calling migration. Status-triggered calls are disabled.');
        this.tableMissingLogged = true;
      }
      return;
    }
    this.logger.error(`Could not record case status event: ${String(error)}`);
  }

  /** Claims and processes pending events (oldest first). */
  async processPending(limit = 20): Promise<number> {
    const now = new Date();
    const candidates = await this.repo.find({
      where: [
        { processingStatus: 'PENDING' },
        { processingStatus: 'PROCESSING', lockedUntil: LessThan(now) },
      ],
      order: { occurredAt: 'ASC' },
      take: limit,
    });
    let processed = 0;
    for (const event of candidates) {
      const claim = await this.repo
        .createQueryBuilder()
        .update(CaseStatusEvent)
        .set({
          processingStatus: 'PROCESSING',
          lockedUntil: new Date(Date.now() + PROCESSING_LOCK_MS),
          processingAttempts: () => 'processing_attempts + 1',
        })
        .where('id = :id', { id: event.id })
        .andWhere('(processing_status = :pending OR (processing_status = :processing AND locked_until < :now))', {
          pending: 'PENDING',
          processing: 'PROCESSING',
          now,
        })
        .execute();
      if (!claim.affected) continue;
      try {
        const outcome = await this.orchestrator.handleStatusEvent(event);
        await this.repo.update(event.id, {
          processingStatus: outcome.status,
          result: outcome.result as Row['result'],
          errorMessage: null,
          processedAt: new Date(),
          lockedUntil: null,
        });
        processed += 1;
      } catch (error) {
        const attempts = event.processingAttempts + 1;
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error(`Status event ${event.id} failed (attempt ${attempts}): ${message}`);
        await this.repo.update(event.id, {
          processingStatus: attempts >= MAX_PROCESSING_ATTEMPTS ? 'FAILED' : 'PENDING',
          errorMessage: message.slice(0, 2000),
          lockedUntil: null,
        });
      }
    }
    return processed;
  }

  recentForCase(physicalVerificationId: string) {
    return this.repo.find({ where: { physicalVerificationId }, order: { occurredAt: 'DESC' }, take: 50 });
  }

  countByStatus(statuses: string[]) {
    return this.repo.count({ where: { processingStatus: In(statuses as never[]) } });
  }
}
