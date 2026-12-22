import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, type ObjectLiteral, type SelectQueryBuilder } from 'typeorm';
import { PhysicalVerification } from '../../physical-verification/entities/physical-verification.entity';
import { PhysicalVerificationVisit } from '../../physical-verification/entities/physical-verification-visit.entity';
import { ReportingHierarchyService } from '../../../common/services/reporting-hierarchy.service';
import { PermissionsService } from '../../../common/services/permissions.service';
import { Role } from '../../../common/enums/role.enum';
import {
  userHasCallingPermission,
  type CallingPermissionKey,
  type CallingUser,
} from '../calling/calling-permissions';

/**
 * Case visibility for call history / recordings. Mirrors the existing
 * telephony rules: Super Admin all, field agents none, internal users through
 * the reporting hierarchy, client users only their own client.
 */
@Injectable()
export class CallingAccessService {
  constructor(
    @InjectRepository(PhysicalVerification)
    private readonly physicalRepo: Repository<PhysicalVerification>,
    @InjectRepository(PhysicalVerificationVisit)
    private readonly visitRepo: Repository<PhysicalVerificationVisit>,
    private readonly hierarchy: ReportingHierarchyService,
    private readonly permissions: PermissionsService,
  ) {}

  findCase(id: string): Promise<PhysicalVerification | null> {
    return this.physicalRepo.findOne({ where: { id } });
  }

  async assertCaseAccess(physicalVerificationId: string, user: CallingUser): Promise<PhysicalVerification> {
    const record = await this.physicalRepo.findOne({ where: { id: physicalVerificationId } });
    if (!record) {
      throw new NotFoundException('Physical verification not found');
    }
    if (user.role === Role.SUPER_ADMIN) {
      return record;
    }
    if (user.role === Role.FIELD_AGENT) {
      throw new ForbiddenException('Field agents cannot access call history');
    }
    if (user.role === Role.INTERNAL_USER) {
      const visits = await this.visitRepo.find({
        where: { physicalVerificationId: record.id },
        select: ['assignedFieldAgentUserId'],
      });
      await this.hierarchy.assertCanAccessVerificationCase(user as never, {
        clientId: record.clientId,
        assignedFieldAgentUserIds: [
          record.assignedFieldAgentUserId,
          ...visits.map((v) => v.assignedFieldAgentUserId),
        ],
      });
      return record;
    }
    if (!user.clientId || record.clientId !== user.clientId) {
      throw new ForbiddenException('You can only access your own client verifications');
    }
    return record;
  }

  /** Restricts a query joined to physical_verifications (alias `pvAlias`) to the user's cases. */
  async applyCaseVisibility(
    qb: SelectQueryBuilder<ObjectLiteral>,
    pvAlias: string,
    user: CallingUser,
  ): Promise<boolean> {
    if (user.role === Role.SUPER_ADMIN) return true;
    if (user.role === Role.FIELD_AGENT) return false;
    if (user.role === Role.INTERNAL_USER) {
      return this.hierarchy.applyPhysicalHierarchyFilter(qb, pvAlias, user as never);
    }
    if (!user.clientId) return false;
    qb.andWhere(`${pvAlias}.client_id = :visClientId`, { visClientId: user.clientId });
    return true;
  }

  has(user: CallingUser, key: CallingPermissionKey): Promise<boolean> {
    return userHasCallingPermission(this.permissions, user, key);
  }

  /** Full customer numbers only for Super Admin / internal users with call-history access. */
  canSeeFullNumbers(user: CallingUser): Promise<boolean> {
    return this.has(user, 'VIEW_CALL_HISTORY');
  }
}
