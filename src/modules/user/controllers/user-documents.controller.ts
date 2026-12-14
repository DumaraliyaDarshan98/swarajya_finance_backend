import {
  Controller,
  Post,
  Get,
  Param,
  Request,
  UseGuards,
  UseInterceptors,
  BadRequestException,
  NotFoundException,
  StreamableFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { diskStorage } from 'multer';
import { join, extname } from 'path';
import { randomUUID } from 'crypto';
import * as express from 'express';
import { createReadStream, existsSync, statSync, unlinkSync } from 'fs';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { Role } from '../../../common/enums/role.enum';
import { UsersService } from '../services/users.service';
import type { UploadDocumentResponse } from '../../../common/interfaces/response.interface';
import { HttpStatus } from '@nestjs/common';
const UPLOAD_DIR = join(process.cwd(), 'uploads', 'users', 'documents');
const MAX_SIZE = 10 * 1024 * 1024; // 10MB
const ALLOWED_MIMES = [
  'application/pdf',
  'application/x-pdf',
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  // Windows / some browsers send PDF/DOC as octet-stream
  'application/octet-stream',
];
const ALLOWED_EXTENSIONS = new Set([
  '.pdf',
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.webp',
  '.doc',
  '.docx',
]);

function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 100);
}

function isAllowedUploadFile(file: {
  originalname?: string;
  mimetype?: string;
}): boolean {
  const ext = extname(file.originalname || '').toLowerCase();
  if (ALLOWED_EXTENSIONS.has(ext)) return true;
  const mime = String(file.mimetype || '').toLowerCase();
  return !!mime && ALLOWED_MIMES.includes(mime);
}

@Controller('users')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(
  Role.SUPER_ADMIN,
  Role.INTERNAL_USER,
  Role.CLIENT_ADMIN,
  Role.CLIENT_USER,
)
export class UserDocumentsController {
  constructor(private readonly usersService: UsersService) {}

  @Post('upload-document')
  @Roles(
    Role.SUPER_ADMIN,
    Role.INTERNAL_USER,
    Role.CLIENT_ADMIN,
    Role.CLIENT_USER,
  )
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_SIZE },
      storage: diskStorage({
        destination: (_req, _file, cb) => {
          const fs = require('fs');
          if (!fs.existsSync(UPLOAD_DIR)) {
            fs.mkdirSync(UPLOAD_DIR, { recursive: true });
          }
          cb(null, UPLOAD_DIR);
        },
        filename: (_req, file, cb) => {
          const base = (file.originalname || 'file').replace(/\.[^/.]+$/, '');
          const ext =
            (file.originalname && file.originalname.split('.').pop()) || 'bin';
          cb(null, `${randomUUID()}-${sanitizeFilename(base)}.${ext}`);
        },
      }),
      fileFilter: (_req, file, cb) => {
        if (file.size === 0) {
          return cb(new Error('EMPTY_FILE'), false);
        }
        if (!isAllowedUploadFile(file)) {
          return cb(new Error('INVALID_FILE_TYPE'), false);
        }
        cb(null, true);
      },
    }),
  )
  uploadDocument(@Request() req: express.Request): UploadDocumentResponse {
    const file = (req as unknown as {
      file?: { filename: string; size?: number };
    }).file;
    if (!file?.filename) {
      throw new BadRequestException('No file uploaded');
    }
    const filePath = join(UPLOAD_DIR, file.filename);
    if (!existsSync(filePath) || statSync(filePath).size <= 0) {
      try {
        unlinkSync(filePath);
      } catch {
        /* ignore */
      }
      throw new BadRequestException('Uploaded file is empty');
    }
    const prefix = process.env.API_PREFIX || 'api';
    const url = `/${prefix}/users/documents/view/${file.filename}`;
    return {
      code: HttpStatus.CREATED,
      message: 'File uploaded successfully',
      data: { url },
    };
  }

  @Get('documents/view/:filename')
  viewDocument(@Param('filename') filename: string): StreamableFile {
    if (!filename || filename.includes('..')) {
      throw new BadRequestException('Invalid filename');
    }
    const filePath = join(UPLOAD_DIR, filename);
    if (!existsSync(filePath) || !statSync(filePath).isFile()) {
      throw new NotFoundException('Document not found');
    }
    const ext = filename.split('.').pop()?.toLowerCase();
    const mime: Record<string, string> = {
      pdf: 'application/pdf',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      gif: 'image/gif',
      webp: 'image/webp',
      doc: 'application/msword',
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    };
    const contentType = mime[ext || ''] || 'application/octet-stream';
    const stream = createReadStream(filePath);
    return new StreamableFile(stream, { type: contentType });
  }
}
