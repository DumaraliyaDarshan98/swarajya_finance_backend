import {
  BadRequestException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { join } from 'path';
import { existsSync, unlinkSync } from 'fs';
import {
  JobApplication,
  type JobApplicationStatus,
} from '../entities/job-application.entity';
import { ListJobApplicationQueryDto } from '../dto/list-job-application-query.dto';
import { APIResponseInterface } from '../../../common/interfaces/response.interface';
import { MailService } from '../../mail/services/mail.service';
import { HiringPosition } from '../../hiring-positions/entities/hiring-position.entity';

export const JOB_RESUME_UPLOAD_DIR = join(
  process.cwd(),
  'uploads',
  'job-applications',
);

@Injectable()
export class JobApplicationService {
  private readonly logger = new Logger(JobApplicationService.name);

  constructor(
    @InjectRepository(JobApplication)
    private readonly repo: Repository<JobApplication>,
    @InjectRepository(HiringPosition)
    private readonly hiringPositionRepo: Repository<HiringPosition>,
    private readonly mailService: MailService,
  ) {}

  async submit(input: {
    fullName: string;
    email: string;
    mobileNumber: string;
    skill: string;
    designation: string;
    department: string;
    hiringPositionId?: string | null;
    location: string;
    city: string;
    state: string;
    pincode: string;
    fullAddress: string;
    aboutYourself: string;
    resumeStoredFileName: string;
    resumeOriginalName: string;
    resumeMimeType?: string | null;
    resumeSizeBytes?: number | null;
  }): Promise<APIResponseInterface<{ id: string; applicationNumber: string }>> {
    const fullName = input.fullName?.trim();
    const email = input.email?.trim().toLowerCase();
    const mobileNumber = input.mobileNumber?.trim();
    const skill = input.skill?.trim();
    let designation = input.designation?.trim();
    let department = input.department?.trim();
    let hiringPositionId: string | null = null;
    const location = input.location?.trim();
    const city = input.city?.trim();
    const state = input.state?.trim();
    const pincode = input.pincode?.trim().replace(/\s+/g, '');
    const fullAddress = input.fullAddress?.trim();
    const aboutYourself = input.aboutYourself?.trim();

    if (!fullName || fullName.length < 2) {
      throw new BadRequestException('Please enter your full name');
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new BadRequestException('Please enter a valid email address');
    }
    if (!mobileNumber || !/^[6-9]\d{9}$/.test(mobileNumber.replace(/\s+/g, ''))) {
      throw new BadRequestException('Please enter a valid 10-digit mobile number');
    }
    if (!skill || skill.length < 2) {
      throw new BadRequestException('Please enter your primary skill(s)');
    }

    const positionId = input.hiringPositionId?.trim();
    if (!positionId) {
      throw new BadRequestException('Please select a hiring position');
    }
    const position = await this.hiringPositionRepo.findOne({
      where: { id: positionId, isActive: true },
    });
    if (!position) {
      throw new BadRequestException(
        'Please select a valid active hiring position',
      );
    }
    hiringPositionId = position.id;
    department = position.departmentName;
    designation = position.designationName;
    if (!location || location.length < 2) {
      throw new BadRequestException('Please enter your location');
    }
    if (!city || city.length < 2) {
      throw new BadRequestException('Please enter your city');
    }
    if (!state || state.length < 2) {
      throw new BadRequestException('Please enter your state');
    }
    if (!pincode || !/^[1-9][0-9]{5}$/.test(pincode)) {
      throw new BadRequestException('Please enter a valid 6-digit pincode');
    }
    if (!fullAddress || fullAddress.length < 10) {
      throw new BadRequestException(
        'Please enter your full address (min 10 characters)',
      );
    }
    if (!aboutYourself || aboutYourself.length < 20) {
      throw new BadRequestException('Please write a short note about yourself (min 20 characters)');
    }
    if (!input.resumeStoredFileName) {
      throw new BadRequestException('Resume file is required');
    }

    // One email = one application (any position). Block duplicates.
    const existingApplication = await this.repo.findOne({
      where: { email },
      order: { createdAt: 'DESC' },
    });
    if (existingApplication) {
      throw new BadRequestException(
        'An application with this email already exists. Please contact the hiring team or wait until you receive a response.',
      );
    }

    const applicationNumber = await this.generateUniqueApplicationNumber();
    const positionTitle = (position.title || '').trim() || 'open';

    const row = this.repo.create({
      applicationNumber,
      fullName,
      email,
      mobileNumber: mobileNumber.replace(/\s+/g, ''),
      skill,
      hiringPositionId,
      designation,
      department,
      location,
      city,
      state,
      pincode,
      fullAddress,
      aboutYourself,
      resumeStoredFileName: input.resumeStoredFileName,
      resumeOriginalName: input.resumeOriginalName || input.resumeStoredFileName,
      resumeMimeType: input.resumeMimeType ?? null,
      resumeSizeBytes: input.resumeSizeBytes ?? null,
      status: 'NEW',
    });
    const saved = await this.repo.save(row);

    try {
      await this.mailService.sendJobApplicationReceived({
        email: saved.email,
        name: saved.fullName,
        applicationId: saved.applicationNumber,
        positionTitle,
        mobileNumber: saved.mobileNumber,
        skill: saved.skill,
        resumeName: saved.resumeOriginalName,
      });
    } catch (err) {
      // Application is already saved — do not fail the public submit if mail is down.
      this.logger.error(
        `Job application confirmation mail failed id=${saved.id} to=${saved.email}`,
        err instanceof Error ? err.stack : String(err),
      );
    }

    return {
      code: HttpStatus.CREATED,
      message: 'Application submitted successfully. Our team will contact you soon.',
      data: { id: saved.id, applicationNumber: saved.applicationNumber },
    };
  }

  /** Generate a unique 6-digit application number (100000–999999). */
  private async generateUniqueApplicationNumber(): Promise<string> {
    for (let attempt = 0; attempt < 40; attempt++) {
      const code = String(Math.floor(100000 + Math.random() * 900000));
      const exists = await this.repo.exist({ where: { applicationNumber: code } });
      if (!exists) return code;
    }
    throw new BadRequestException(
      'Unable to generate application ID. Please try again.',
    );
  }

  async findAll(
    query: ListJobApplicationQueryDto,
  ): Promise<APIResponseInterface<JobApplication[]>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const qb = this.repo
      .createQueryBuilder('j')
      .leftJoinAndSelect('j.hiringPosition', 'hp')
      .orderBy('j.createdAt', 'DESC');

    if (query.status) {
      qb.andWhere('j.status = :status', { status: query.status });
    }
    if (query.hiringPositionId) {
      qb.andWhere('j.hiringPositionId = :pid', {
        pid: query.hiringPositionId,
      });
    }
    if (query.search?.trim()) {
      const q = `%${query.search.trim()}%`;
      qb.andWhere(
        `(j.fullName LIKE :q OR j.email LIKE :q OR j.mobileNumber LIKE :q OR j.skill LIKE :q
          OR j.applicationNumber LIKE :q
          OR j.designation LIKE :q OR j.department LIKE :q OR j.location LIKE :q
          OR j.city LIKE :q OR j.state LIKE :q OR j.pincode LIKE :q OR j.fullAddress LIKE :q
          OR hp.title LIKE :q)`,
        { q },
      );
    }

    // Avoid getManyAndCount + join DISTINCT quirks on MySQL.
    const total = await qb.clone().getCount();
    const rows = await qb.skip((page - 1) * limit).take(limit).getMany();

    return {
      code: HttpStatus.OK,
      message: 'Job applications fetched',
      data: rows,
      pagination: { total, page, pagePerRecord: limit },
    };
  }

  async findOne(id: string): Promise<APIResponseInterface<JobApplication>> {
    const row = await this.repo.findOne({
      where: { id },
      relations: ['hiringPosition'],
    });
    if (!row) throw new NotFoundException('Application not found');
    return {
      code: HttpStatus.OK,
      message: 'Job application fetched',
      data: row,
    };
  }

  async updateStatus(
    id: string,
    status: JobApplicationStatus,
  ): Promise<APIResponseInterface<JobApplication>> {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Application not found');
    row.status = status;
    const saved = await this.repo.save(row);
    return {
      code: HttpStatus.OK,
      message: 'Application status updated',
      data: saved,
    };
  }

  async remove(id: string): Promise<APIResponseInterface<null>> {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Application not found');
    const filePath = join(JOB_RESUME_UPLOAD_DIR, row.resumeStoredFileName);
    if (existsSync(filePath)) {
      try {
        unlinkSync(filePath);
      } catch {
        /* ignore disk cleanup errors */
      }
    }
    await this.repo.remove(row);
    return {
      code: HttpStatus.OK,
      message: 'Application deleted',
      data: null,
    };
  }

  resolveResumePath(storedFileName: string): string {
    if (!storedFileName || storedFileName.includes('..') || storedFileName.includes('/') || storedFileName.includes('\\')) {
      throw new BadRequestException('Invalid resume file');
    }
    const filePath = join(JOB_RESUME_UPLOAD_DIR, storedFileName);
    if (!existsSync(filePath)) {
      throw new NotFoundException('Resume file not found');
    }
    return filePath;
  }
}
