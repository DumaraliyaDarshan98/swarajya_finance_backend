import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../modules/user/entities/user.entity';
import { UserReportingRelationship } from '../modules/user/entities/user-reporting-relationship.entity';
import { UserAssignedClient } from '../modules/user/entities/user-assigned-client.entity';
import { Client } from '../modules/client/entities/client.entity';
import { FieldAssistant } from '../modules/field-assistance/entities/field-assistant.entity';
import { PermissionsService } from './services/permissions.service';
import { ReportingHierarchyService } from './services/reporting-hierarchy.service';
import { PermissionsGuard } from './guards/permissions.guard';
import { StorageService } from './storage/storage.service';

@Global()
@Module({
  imports: [
    TypeOrmModule.forFeature([
      User,
      UserReportingRelationship,
      UserAssignedClient,
      Client,
      FieldAssistant,
    ]),
  ],
  providers: [
    PermissionsService,
    PermissionsGuard,
    StorageService,
    ReportingHierarchyService,
  ],
  exports: [
    PermissionsService,
    PermissionsGuard,
    StorageService,
    ReportingHierarchyService,
    TypeOrmModule,
  ],
})
export class CommonModule {}
