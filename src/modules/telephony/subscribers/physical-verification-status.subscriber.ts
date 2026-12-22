import { Injectable } from '@nestjs/common';
import { DataSource, type EntitySubscriberInterface, type UpdateEvent } from 'typeorm';
import { PhysicalVerification } from '../../physical-verification/entities/physical-verification.entity';
import { CaseStatusEventsService } from '../services/case-status-events.service';

/**
 * Captures every status change saved through the PhysicalVerification entity
 * and writes an outbox row in the same transaction. Updates done with query
 * builders bypass subscribers and publish explicitly instead.
 */
@Injectable()
export class PhysicalVerificationStatusSubscriber implements EntitySubscriberInterface<PhysicalVerification> {
  constructor(
    dataSource: DataSource,
    private readonly events: CaseStatusEventsService,
  ) {
    dataSource.subscribers.push(this);
  }

  listenTo() {
    return PhysicalVerification;
  }

  async afterUpdate(event: UpdateEvent<PhysicalVerification>): Promise<void> {
    const before = event.databaseEntity;
    const after = event.entity as PhysicalVerification | undefined;
    if (!before || !after) return;
    const previous = before.status ?? null;
    const next = after.status ?? previous;
    if (!next || next === previous) return;
    await this.events.recordInTransaction(event.manager, { ...before, ...after, id: before.id }, previous, next);
  }
}
