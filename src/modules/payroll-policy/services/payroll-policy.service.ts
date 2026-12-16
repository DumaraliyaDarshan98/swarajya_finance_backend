import {
  BadRequestException,
  ConflictException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import { SuperAdminSettings } from '../../super-admin-settings/entities/super-admin-settings.entity';
import { CompanyHoliday } from '../entities/company-holiday.entity';
import { APIResponseInterface } from '../../../common/interfaces/response.interface';
import {
  CreateCompanyHolidayDto,
  UpdateCompanyHolidayDto,
  UpdateCompanyHolidayFlagsDto,
  UpdatePayrollConfigDto,
} from '../dto/payroll-policy.dto';

export const KEY_WORK_WEEK_DAYS = 'WORK_WEEK_DAYS';
export const KEY_ANNUAL_PAID_LEAVE_DAYS = 'ANNUAL_PAID_LEAVE_DAYS';

export type PayrollConfig = {
  workWeekDays: 4 | 5;
  annualPaidLeaveDays: number;
  /** UTC weekday numbers treated as non-working (0=Sun … 6=Sat). */
  nonWorkingWeekdays: number[];
};

@Injectable()
export class PayrollPolicyService {
  constructor(
    @InjectRepository(SuperAdminSettings)
    private readonly settingsRepo: Repository<SuperAdminSettings>,
    @InjectRepository(CompanyHoliday)
    private readonly holidayRepo: Repository<CompanyHoliday>,
  ) {}

  private moneyNum(n: number | string): number {
    return Math.round((Number(n) || 0) * 100) / 100;
  }

  private nonWorkingFor(workWeekDays: 4 | 5): number[] {
    // 5-day: Mon–Fri → Sat+Sun off
    // 4-day: Mon–Thu → Fri+Sat+Sun off
    if (workWeekDays === 4) return [0, 5, 6];
    return [0, 6];
  }

  async getConfig(): Promise<PayrollConfig> {
    const rows = await this.settingsRepo.find({
      where: [{ key: KEY_WORK_WEEK_DAYS }, { key: KEY_ANNUAL_PAID_LEAVE_DAYS }],
    });
    const byKey = new Map(rows.map((r) => [r.key, r]));
    const wwRaw = Number(byKey.get(KEY_WORK_WEEK_DAYS)?.value);
    const workWeekDays: 4 | 5 = wwRaw === 4 ? 4 : 5;
    const annualRaw = Number(byKey.get(KEY_ANNUAL_PAID_LEAVE_DAYS)?.value);
    const annualPaidLeaveDays =
      Number.isFinite(annualRaw) && annualRaw >= 0 ? annualRaw : 12;
    return {
      workWeekDays,
      annualPaidLeaveDays,
      nonWorkingWeekdays: this.nonWorkingFor(workWeekDays),
    };
  }

  async getConfigResponse(): Promise<APIResponseInterface<PayrollConfig>> {
    return {
      code: HttpStatus.OK,
      message: 'Payroll config loaded',
      data: await this.getConfig(),
    };
  }

  private async upsertSetting(
    key: string,
    value: string,
    description: string,
    category = 'Payroll',
  ): Promise<void> {
    let row = await this.settingsRepo.findOne({ where: { key } });
    if (!row) {
      row = this.settingsRepo.create({
        key,
        category,
        description,
        status: true,
      });
    }
    row.value = value;
    row.description = description;
    row.category = category;
    row.status = true;
    await this.settingsRepo.save(row);
  }

  async updateConfig(
    dto: UpdatePayrollConfigDto,
  ): Promise<APIResponseInterface<PayrollConfig>> {
    if (dto.workWeekDays === undefined && dto.annualPaidLeaveDays === undefined) {
      throw new BadRequestException('Provide workWeekDays and/or annualPaidLeaveDays');
    }
    if (dto.workWeekDays !== undefined) {
      await this.upsertSetting(
        KEY_WORK_WEEK_DAYS,
        String(dto.workWeekDays),
        'Working days per week: 4 (Mon–Thu) or 5 (Mon–Fri)',
      );
    }
    if (dto.annualPaidLeaveDays !== undefined) {
      await this.upsertSetting(
        KEY_ANNUAL_PAID_LEAVE_DAYS,
        String(this.moneyNum(dto.annualPaidLeaveDays)),
        'Paid leave days entitled per calendar year (pro-rated from joining date)',
      );
    }
    return {
      code: HttpStatus.OK,
      message: 'Payroll config updated',
      data: await this.getConfig(),
    };
  }

  /**
   * Working calendar days in [from, to], honouring work-week config + holidays,
   * optionally clipped by effectiveFrom / joiningDate.
   */
  async listWorkingDays(input: {
    from: string;
    to: string;
    effectiveFrom?: string | null;
    joiningDate?: string | null;
    config?: PayrollConfig;
  }): Promise<string[]> {
    const config = input.config || (await this.getConfig());
    const nonWorking = new Set(config.nonWorkingWeekdays);
    let start = input.from;
    if (input.effectiveFrom && input.effectiveFrom > start) {
      start = input.effectiveFrom.slice(0, 10);
    }
    if (input.joiningDate && input.joiningDate > start) {
      start = input.joiningDate.slice(0, 10);
    }
    if (start > input.to) return [];

    const yearStart = Number(start.slice(0, 4));
    const yearEnd = Number(input.to.slice(0, 4));
    const holidaySet = new Set<string>();
    for (let y = yearStart; y <= yearEnd; y++) {
      const holidays = await this.holidayRepo.find({
        where: { holidayYear: y, isActive: true },
      });
      for (const h of holidays) holidaySet.add(h.holidayDate);
    }

    const days: string[] = [];
    const cursor = new Date(`${start}T00:00:00.000Z`);
    const end = new Date(`${input.to}T00:00:00.000Z`);
    while (cursor <= end) {
      const iso = cursor.toISOString().slice(0, 10);
      const dow = cursor.getUTCDay();
      if (!nonWorking.has(dow) && !holidaySet.has(iso)) {
        days.push(iso);
      }
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    return days;
  }

  async listHolidays(options?: {
    year?: number;
    activeOnly?: boolean;
  }): Promise<
    APIResponseInterface<{
      items: CompanyHoliday[];
      stats: { total: number; active: number; inactive: number };
    }>
  > {
    const qb = this.holidayRepo.createQueryBuilder('h');
    if (options?.year) {
      qb.andWhere('h.holiday_year = :year', { year: options.year });
    }
    if (options?.activeOnly) {
      qb.andWhere('h.is_active = :active', { active: true });
    }
    qb.orderBy('h.holiday_date', 'ASC');
    const items = await qb.getMany();
    const all =
      options?.year || options?.activeOnly
        ? await this.holidayRepo.find({
            where: options?.year ? { holidayYear: options.year } : undefined,
          })
        : items;
    return {
      code: HttpStatus.OK,
      message: 'Holidays loaded',
      data: {
        items,
        stats: {
          total: all.length,
          active: all.filter((h) => h.isActive).length,
          inactive: all.filter((h) => !h.isActive).length,
        },
      },
    };
  }

  async getHoliday(id: string): Promise<APIResponseInterface<CompanyHoliday>> {
    const row = await this.holidayRepo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Holiday not found');
    return { code: HttpStatus.OK, message: 'Holiday loaded', data: row };
  }

  async createHoliday(
    dto: CreateCompanyHolidayDto,
  ): Promise<APIResponseInterface<CompanyHoliday>> {
    const holidayDate = dto.holidayDate.slice(0, 10);
    const clash = await this.holidayRepo.findOne({ where: { holidayDate } });
    if (clash) {
      throw new ConflictException(`Holiday already exists for ${holidayDate}`);
    }
    const row = this.holidayRepo.create({
      id: randomUUID(),
      holidayYear: Number(holidayDate.slice(0, 4)),
      holidayDate,
      name: dto.name.trim(),
      description: dto.description?.trim() || null,
      isActive: dto.isActive ?? true,
    });
    const saved = await this.holidayRepo.save(row);
    return {
      code: HttpStatus.CREATED,
      message: 'Holiday created',
      data: saved,
    };
  }

  async updateHoliday(
    id: string,
    dto: UpdateCompanyHolidayDto,
  ): Promise<APIResponseInterface<CompanyHoliday>> {
    const row = await this.holidayRepo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Holiday not found');

    if (dto.holidayDate !== undefined) {
      const next = dto.holidayDate.slice(0, 10);
      if (next !== row.holidayDate) {
        const clash = await this.holidayRepo.findOne({
          where: { holidayDate: next },
        });
        if (clash) {
          throw new ConflictException(`Holiday already exists for ${next}`);
        }
      }
      row.holidayDate = next;
      row.holidayYear = Number(next.slice(0, 4));
    }
    if (dto.name !== undefined) row.name = dto.name.trim();
    if (dto.description !== undefined) {
      row.description = dto.description?.trim() || null;
    }
    if (dto.isActive !== undefined) row.isActive = dto.isActive;

    const saved = await this.holidayRepo.save(row);
    return { code: HttpStatus.OK, message: 'Holiday updated', data: saved };
  }

  async updateHolidayFlags(
    id: string,
    dto: UpdateCompanyHolidayFlagsDto,
  ): Promise<APIResponseInterface<CompanyHoliday>> {
    if (dto.isActive === undefined) {
      throw new BadRequestException('Provide isActive');
    }
    return this.updateHoliday(id, { isActive: dto.isActive });
  }

  async removeHoliday(
    id: string,
  ): Promise<APIResponseInterface<{ id: string }>> {
    const row = await this.holidayRepo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Holiday not found');
    await this.holidayRepo.remove(row);
    return {
      code: HttpStatus.OK,
      message: 'Holiday deleted',
      data: { id },
    };
  }
}
