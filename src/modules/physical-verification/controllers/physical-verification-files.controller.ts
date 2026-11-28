import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Param,
  StreamableFile,
} from '@nestjs/common';
import { createReadStream, existsSync, statSync } from 'fs';
import { join } from 'path';
import { PHYSICAL_UPLOAD_DIR } from '../services/physical-verification.service';

/**
 * Public file view by unguessable filename so <img>/<a> from the Angular
 * app (localhost:4200) can load backend files (localhost:3200) without
 * Authorization headers.
 */
@Controller('physical-verifications')
export class PhysicalVerificationFilesController {
  @Get('files/view/:filename')
  @Header('Cache-Control', 'private, max-age=3600')
  @Header('Cross-Origin-Resource-Policy', 'cross-origin')
  viewFile(@Param('filename') filename: string): StreamableFile {
    if (
      !filename ||
      filename.includes('..') ||
      filename.includes('/') ||
      filename.includes('\\')
    ) {
      throw new BadRequestException('Invalid filename');
    }

    const filePath = join(PHYSICAL_UPLOAD_DIR, filename);
    if (!existsSync(filePath) || !statSync(filePath).isFile()) {
      throw new BadRequestException('File not found');
    }

    const ext = filename.split('.').pop()?.toLowerCase();
    const mime: Record<string, string> = {
      pdf: 'application/pdf',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      webp: 'image/webp',
      svg: 'image/svg+xml',
      gif: 'image/gif',
    };

    return new StreamableFile(createReadStream(filePath), {
      type: mime[ext ?? ''] ?? 'application/octet-stream',
      disposition: `inline; filename="${filename}"`,
    });
  }
}
