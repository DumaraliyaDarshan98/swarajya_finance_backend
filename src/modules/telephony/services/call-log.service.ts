import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PhysicalLog, type PhysicalLogAction } from '../../physical-verification/entities/physical-log.entity';
import { User } from '../../user/entities/user.entity';
import type { TelephonyCallType } from '../interfaces/telephony.interface';

export function callTypeLabel(callType: TelephonyCallType | string): string {
  switch (callType) {
    case 'INITIAL_SUBMISSION':
      return 'Initial submission';
    case 'AGENT_ASSIGNED':
      return 'Agent assigned';
    case 'FINAL_REPORT':
      return 'Report completion';
    case 'RECALL':
      return 'Customer recall';
    case 'VERIFICATION_UPDATE':
      return 'Verification update';
    case 'REVISIT_NOTIFICATION':
      return 'Revisit notification';
    default:
      return 'Customer call';
  }
}

/** Writes customer-call entries into the existing case history (physical_logs). */
@Injectable()
export class CallLogService {
  private readonly logger = new Logger(CallLogService.name);

  constructor(
    @InjectRepository(PhysicalLog)
    private readonly logRepo: Repository<PhysicalLog>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
  ) {}

  private async performerName(userId?: string | null): Promise<string | null> {
    if (!userId) return null;
    const user = await this.userRepo.findOne({ where: { id: userId } });
    return user?.fullName?.trim() || user?.email?.trim() || null;
  }

  /** Never throws: case history must not break call processing. */
  async add(
    physicalVerificationId: string,
    action: PhysicalLogAction,
    message: string,
    performedByUserId?: string | null,
    metadata?: Record<string, unknown> | null,
    visitId?: string | null,
  ): Promise<void> {
    try {
      await this.logRepo.save(
        this.logRepo.create({
          physicalVerificationId,
          physicalVerificationVisitId: visitId ?? null,
          action,
          message,
          performedByUserId: performedByUserId ?? null,
          performedByName: await this.performerName(performedByUserId),
          metadata: metadata ?? null,
        }),
      );
    } catch (error) {
      this.logger.warn(`Could not write case log ${action} for ${physicalVerificationId}: ${String(error)}`);
    }
  }
}
