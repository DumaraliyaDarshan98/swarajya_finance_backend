import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { existsSync, mkdirSync, writeFileSync } from 'fs';
import { extname, join } from 'path';
import { randomUUID } from 'crypto';
import { APIResponseInterface } from '../../../common/interfaces/response.interface';
import { FieldAssistant } from '../../field-assistance/entities/field-assistant.entity';
import {
  AttendanceLocationType,
  FieldAgentAttendance,
} from '../entities/field-agent-attendance.entity';
import { CheckInAttendanceDto, CheckOutAttendanceDto, ListAttendanceQueryDto } from '../dto/attendance.dto';
import { ReportingHierarchyService } from '../../../common/services/reporting-hierarchy.service';
import { istDateString, istHourMinute } from '../../../common/utils/ist-time.util';
import { PhysicalVerificationVisit } from '../../physical-verification/entities/physical-verification-visit.entity';

/** Agents without an active visit are checked out automatically from this IST hour. */
export const AUTO_CHECKOUT_HOUR_IST = 19;

export const ATTENDANCE_UPLOAD_DIR = join(process.cwd(), 'uploads', 'field-agent-attendance');

type UploadedFileLike = {
  buffer?: Buffer;
  size?: number;
  mimetype?: string;
  originalname?: string;
};

const ALLOWED_MIMES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
const MAX_FILE_SIZE = 10 * 1024 * 1024;

@Injectable()
export class FieldAgentAttendanceService {
  constructor(
    @InjectRepository(FieldAgentAttendance)
    private readonly repo: Repository<FieldAgentAttendance>,
    @InjectRepository(FieldAssistant)
    private readonly fieldAssistantRepo: Repository<FieldAssistant>,
    private readonly hierarchy: ReportingHierarchyService,
    @InjectRepository(PhysicalVerificationVisit)
    private readonly visitRepo: Repository<PhysicalVerificationVisit>,
  ) {}

  private todayDateString(date = new Date()): string {
    return istDateString(date);
  }

  private formatAddress(parts: Array<string | null | undefined>): string | null {
    const text = parts.filter((p) => p?.trim()).join(', ');
    return text || null;
  }

  private ensureUploadDir(): void {
    if (!existsSync(ATTENDANCE_UPLOAD_DIR)) {
      mkdirSync(ATTENDANCE_UPLOAD_DIR, { recursive: true });
    }
  }

  private saveSelfie(file: UploadedFileLike, userId: string): { url: string; fileName: string } {
    if (!file?.buffer?.length) {
      throw new BadRequestException('Selfie photo is required');
    }
    if ((file.size ?? file.buffer.length) > MAX_FILE_SIZE) {
      throw new BadRequestException('Selfie exceeds maximum size of 10MB');
    }
    if (!file.mimetype || !ALLOWED_MIMES.includes(file.mimetype)) {
      throw new BadRequestException('Selfie must be a JPG, PNG, or WEBP image');
    }

    this.ensureUploadDir();
    const ext = extname(file.originalname || '') || '.jpg';
    const fileName = `${userId}-${this.todayDateString()}-${randomUUID()}${ext}`;
    writeFileSync(join(ATTENDANCE_UPLOAD_DIR, fileName), file.buffer);
    return {
      fileName,
      url: `/api/field-agent-attendance/files/view/${fileName}`,
    };
  }

  private async findActiveAssistant(userId: string): Promise<FieldAssistant> {
    const fa = await this.fieldAssistantRepo.findOne({
      where: { userId },
      relations: ['addresses'],
    });
    if (!fa || fa.status !== 'Active') {
      throw new NotFoundException('Active field agent profile not found');
    }
    return fa;
  }

  async getLocationOptions(userId: string): Promise<
    APIResponseInterface<{
      residence: { label: string; address: string | null };
      office: { label: string; address: string | null };
      currentLocation: { label: string };
    }>
  > {
    const fa = await this.findActiveAssistant(userId);
    const list = fa.addresses || [];
    const present =
      list.find((a) => a.addressType === 'Present') ||
      list.find((a) => a.addressType === 'Permanent');
    const work = list.find((a) => a.addressType === 'Work');

    return {
      code: HttpStatus.OK,
      message: 'Location options fetched successfully',
      data: {
        residence: {
          label: 'Residence',
          address: present
            ? this.formatAddress([
                present.completeAddress,
                present.landmark,
                present.city,
                present.state,
                present.postalCode,
              ])
            : null,
        },
        office: {
          label: 'Office',
          address: work
            ? this.formatAddress([
                work.completeAddress,
                work.landmark,
                work.city,
                work.state,
                work.postalCode,
              ])
            : null,
        },
        currentLocation: {
          label: 'Current Location',
        },
      },
    };
  }

  async getTodayStatus(
    userId: string,
  ): Promise<APIResponseInterface<{ exists: boolean; record: FieldAgentAttendance | null }>> {
    const today = this.todayDateString();
    const record = await this.repo.findOne({
      where: { fieldAgentUserId: userId, attendanceDate: today },
    });
    return {
      code: HttpStatus.OK,
      message: record ? 'Attendance already marked for today' : 'No attendance for today',
      data: { exists: !!record, record },
    };
  }

  async checkIn(
    userId: string,
    dto: CheckInAttendanceDto,
    file: UploadedFileLike | undefined,
  ): Promise<APIResponseInterface<FieldAgentAttendance>> {
    const today = this.todayDateString();
    const existing = await this.repo.findOne({
      where: { fieldAgentUserId: userId, attendanceDate: today },
    });
    if (existing) {
      throw new ConflictException('Attendance already marked for today');
    }

    if (!dto.locationType) {
      throw new BadRequestException('locationType is required');
    }

    if (dto.locationType === 'CURRENT_LOCATION') {
      if (dto.latitude == null || dto.longitude == null) {
        throw new BadRequestException(
          'latitude and longitude are required for Current Location',
        );
      }
    }

    const fa = await this.findActiveAssistant(userId);
    const selfie = this.saveSelfie(file ?? {}, userId);

    let locationLabel = dto.locationLabel?.trim() || null;
    if (!locationLabel) {
      if (dto.locationType === 'RESIDENCE') locationLabel = 'Residence';
      else if (dto.locationType === 'OFFICE') locationLabel = 'Office';
      else locationLabel = 'Current Location';
    }

    if (dto.locationType === 'CURRENT_LOCATION' && dto.latitude != null && dto.longitude != null) {
      locationLabel = `Current Location (${Number(dto.latitude).toFixed(6)}, ${Number(
        dto.longitude,
      ).toFixed(6)})`;
    }

    // Device coordinates are stored whenever the browser shared them, whatever location was chosen.
    const hasCoords =
      dto.latitude != null &&
      dto.longitude != null &&
      Number.isFinite(Number(dto.latitude)) &&
      Number.isFinite(Number(dto.longitude));
    const now = new Date();
    const entity = this.repo.create({
      fieldAgentUserId: userId,
      fieldAssistantId: fa.id,
      fieldAgentCode: fa.fieldAgentId,
      fieldAgentName: fa.fullName || `${fa.firstName} ${fa.lastName}`.trim(),
      attendanceDate: today,
      locationType: dto.locationType as AttendanceLocationType,
      locationLabel,
      latitude: hasCoords ? String(dto.latitude) : null,
      longitude: hasCoords ? String(dto.longitude) : null,
      lastLatitude: hasCoords ? String(dto.latitude) : null,
      lastLongitude: hasCoords ? String(dto.longitude) : null,
      lastLocationAt: hasCoords ? now : null,
      selfieUrl: selfie.url,
      selfieFileName: selfie.fileName,
      checkInAt: now,
      checkOutAt: null,
      status: 'Present',
    });

    let saved: FieldAgentAttendance;
    try {
      saved = await this.repo.save(entity);
    } catch (err) {
      // Unique (agent, date): a parallel check-in already created today's row.
      if (/duplicate/i.test(String((err as Error)?.message))) {
        throw new ConflictException('Attendance already marked for today');
      }
      throw err;
    }
    return {
      code: HttpStatus.CREATED,
      message: 'Attendance marked successfully',
      data: saved,
    };
  }

  async checkOut(
    userId: string,
    dto: CheckOutAttendanceDto,
  ): Promise<APIResponseInterface<FieldAgentAttendance>> {
    const today = this.todayDateString();
    const record = await this.repo.findOne({
      where: { fieldAgentUserId: userId, attendanceDate: today },
    });
    if (!record) {
      throw new NotFoundException('No check-in found for today');
    }
    if (record.checkOutAt) {
      throw new ConflictException('Already checked out for today');
    }
    if (dto.latitude == null || dto.longitude == null) {
      throw new BadRequestException('Current location is required for check out');
    }

    const lat = Number(dto.latitude);
    const lng = Number(dto.longitude);
    if (Number.isNaN(lat) || Number.isNaN(lng)) {
      throw new BadRequestException('Invalid check-out coordinates');
    }

    const label =
      dto.locationLabel?.trim() || `Current Location (${lat.toFixed(6)}, ${lng.toFixed(6)})`;
    const now = new Date();
    // Atomic so a manual check-out racing the 7 PM job cannot produce two check-outs.
    const result = await this.repo
      .createQueryBuilder()
      .update(FieldAgentAttendance)
      .set({
        checkOutAt: now,
        checkOutLatitude: String(lat),
        checkOutLongitude: String(lng),
        checkOutLocationLabel: label,
        checkOutSource: 'MANUAL',
        lastLatitude: String(lat),
        lastLongitude: String(lng),
        lastLocationAt: now,
      })
      .where('id = :id AND check_out_at IS NULL', { id: record.id })
      .execute();
    if (!result.affected) {
      throw new ConflictException('Already checked out for today');
    }
    const saved = (await this.repo.findOne({ where: { id: record.id } })) ?? record;
    return {
      code: HttpStatus.OK,
      message: 'Checked out successfully',
      data: saved,
    };
  }

  /** Latest known device location for today's open attendance (used for the 7 PM auto check-out). */
  async pingLocation(
    userId: string,
    dto: { latitude: number; longitude: number },
  ): Promise<APIResponseInterface<{ updated: boolean }>> {
    const lat = Number(dto.latitude);
    const lng = Number(dto.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      throw new BadRequestException('Invalid coordinates');
    }
    const result = await this.repo
      .createQueryBuilder()
      .update(FieldAgentAttendance)
      .set({ lastLatitude: String(lat), lastLongitude: String(lng), lastLocationAt: new Date() })
      .where('field_agent_user_id = :userId AND attendance_date = :today AND check_out_at IS NULL', {
        userId,
        today: this.todayDateString(),
      })
      .execute();
    return {
      code: HttpStatus.OK,
      message: result.affected ? 'Location updated' : 'No open attendance for today',
      data: { updated: !!result.affected },
    };
  }

  /**
   * From 7 PM IST, check out every agent still checked in today who has no active visit
   * (no visit in AGENT_DRAFT, i.e. trip started / form in progress). Uses the last known location,
   * falling back to the check-in coordinates. Idempotent: rows already checked out are skipped.
   */
  async runAutoCheckout(now = new Date()): Promise<{ checkedOut: number; keptActive: number }> {
    if (istHourMinute(now).hour < AUTO_CHECKOUT_HOUR_IST) return { checkedOut: 0, keptActive: 0 };
    const open = await this.repo
      .createQueryBuilder('a')
      .where('a.attendance_date = :today', { today: this.todayDateString(now) })
      .andWhere('a.check_out_at IS NULL')
      .getMany();
    if (!open.length) return { checkedOut: 0, keptActive: 0 };

    const activeRows = await this.visitRepo
      .createQueryBuilder('v')
      .select('DISTINCT v.assigned_field_agent_user_id', 'agentId')
      .where('v.assigned_field_agent_user_id IN (:...ids)', { ids: open.map((r) => r.fieldAgentUserId) })
      .andWhere(`v.status = 'AGENT_DRAFT'`)
      .getRawMany<{ agentId: string }>();
    const active = new Set(activeRows.map((r) => r.agentId));

    let checkedOut = 0;
    for (const row of open) {
      if (active.has(row.fieldAgentUserId)) continue;
      const lat = row.lastLatitude ?? row.latitude ?? null;
      const lng = row.lastLongitude ?? row.longitude ?? null;
      const label =
        lat && lng
          ? `Auto check-out at 7 PM (last location ${Number(lat).toFixed(6)}, ${Number(lng).toFixed(6)})`
          : 'Auto check-out at 7 PM (location unavailable)';
      const result = await this.repo
        .createQueryBuilder()
        .update(FieldAgentAttendance)
        .set({
          checkOutAt: now,
          checkOutLatitude: lat,
          checkOutLongitude: lng,
          checkOutLocationLabel: label,
          checkOutSource: 'AUTO_7PM',
        })
        .where('id = :id AND check_out_at IS NULL', { id: row.id })
        .execute();
      checkedOut += result.affected ?? 0;
    }
    return { checkedOut, keptActive: active.size };
  }

  async listMine(
    userId: string,
    query: ListAttendanceQueryDto,
  ): Promise<APIResponseInterface<FieldAgentAttendance[]>> {
    return this.listInternal({ ...query, fieldAgentUserId: userId });
  }

  async listAdmin(
    query: ListAttendanceQueryDto,
    viewer?: { sub?: string; role?: string },
  ): Promise<APIResponseInterface<FieldAgentAttendance[]>> {
    return this.listInternal(query, viewer);
  }

  private async listInternal(
    query: ListAttendanceQueryDto,
    viewer?: { sub?: string; role?: string },
  ): Promise<APIResponseInterface<FieldAgentAttendance[]>> {
    const page = Number(query.page) > 0 ? Number(query.page) : 1;
    const pagePerRecord =
      Number(query.pagePerRecord) > 0 ? Number(query.pagePerRecord) : 50;

    const qb = this.repo
      .createQueryBuilder('a')
      .orderBy('a.attendanceDate', 'DESC')
      .addOrderBy('a.checkInAt', 'DESC');

    if (query.fieldAgentUserId) {
      qb.andWhere('a.fieldAgentUserId = :userId', { userId: query.fieldAgentUserId });
    }
    if (query.fromDate) {
      qb.andWhere('a.attendanceDate >= :fromDate', { fromDate: query.fromDate });
    }
    if (query.toDate) {
      qb.andWhere('a.attendanceDate <= :toDate', { toDate: query.toDate });
    }
    if (query.search?.trim()) {
      qb.andWhere(
        `(a.fieldAgentName LIKE :search OR a.fieldAgentCode LIKE :search
          OR a.locationLabel LIKE :search OR a.locationType LIKE :search
          OR a.status LIKE :search OR CAST(a.attendanceDate AS CHAR) LIKE :search)`,
        { search: `%${query.search.trim()}%` },
      );
    }
    if (query.status?.trim()) {
      qb.andWhere('a.status = :status', { status: query.status.trim() });
    }

    if (viewer && !this.hierarchy.isSuperAdmin(viewer)) {
      const accessible = await this.hierarchy.getAccessibleUserIds(viewer);
      if (!accessible?.length) {
        return {
          code: HttpStatus.OK,
          message: 'Attendance records fetched successfully',
          data: [],
          pagination: { total: 0, page, pagePerRecord },
        };
      }
      qb.andWhere('a.fieldAgentUserId IN (:...accessibleIds)', {
        accessibleIds: accessible,
      });
    }

    const [rows, total] = await qb
      .skip((page - 1) * pagePerRecord)
      .take(pagePerRecord)
      .getManyAndCount();

    return {
      code: HttpStatus.OK,
      message: 'Attendance records fetched successfully',
      data: rows,
      pagination: { total, page, pagePerRecord },
    };
  }
}
