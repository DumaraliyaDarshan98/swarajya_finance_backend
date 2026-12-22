import {
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Request,
  Res,
  StreamableFile,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import type { Request as ExpressRequest, Response } from 'express';
import { createReadStream } from 'fs';
import { ConfigService } from '@nestjs/config';
import { JwtAuthGuard } from '../../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../../common/guards/roles.guard';
import { Roles } from '../../../common/decorators/roles.decorator';
import { Role } from '../../../common/enums/role.enum';
import { PlivoWebhookService } from '../services/plivo-webhook.service';
import { CallPromptService } from '../services/call-prompt.service';
import { TelephonyService } from '../telephony.service';
import { verifyToken } from '../calling/signed-url.util';
import type { PlivoWebhookKind } from '../providers/plivo.provider';
import type { CallingUser } from '../calling/calling-permissions';

const rawPayloadPipe = new ValidationPipe({ whitelist: false, forbidNonWhitelisted: false, transform: false });

/** Path after the global API prefix, as Plivo saw it under PLIVO_WEBHOOK_BASE_URL. */
function pathAfterPrefix(req: ExpressRequest, apiPrefix: string): string {
  const url = req.originalUrl || req.url;
  const prefix = `/${apiPrefix.replace(/^\/+|\/+$/g, '')}`;
  return prefix !== '/' && url.startsWith(`${prefix}/`) ? url.slice(prefix.length) : url;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/**
 * Plivo endpoints.
 *
 * POST /plivo/webhooks/answer|input|call-status|recording — Plivo callbacks (Signature V3 + signed token)
 * GET  /plivo/prompts/:file                               — uploaded IVR audio for Plivo <Play> (signed, expiring URL)
 * GET  /plivo/recordings/:callId/audio|download           — aliases of /customer-calling/recordings/…
 */
@Controller('plivo')
export class PlivoController {
  constructor(
    private readonly webhooks: PlivoWebhookService,
    private readonly prompts: CallPromptService,
    private readonly telephony: TelephonyService,
    private readonly config: ConfigService,
  ) {}

  private async reply(kind: PlivoWebhookKind, req: ExpressRequest, res: Response): Promise<void> {
    const result = await this.webhooks.handle(kind, {
      method: req.method,
      pathWithQuery: pathAfterPrefix(req, this.config.get<string>('apiPrefix') ?? 'api'),
      headers: req.headers,
      body: asRecord(req.body),
      query: asRecord(req.query),
    });
    res.status(result.statusCode).type(result.contentType).send(result.body);
  }

  @Post('webhooks/answer')
  @HttpCode(HttpStatus.OK)
  @UsePipes(rawPayloadPipe)
  answer(@Req() req: ExpressRequest, @Res() res: Response) {
    return this.reply('answer', req, res);
  }

  @Post('webhooks/input')
  @HttpCode(HttpStatus.OK)
  @UsePipes(rawPayloadPipe)
  input(@Req() req: ExpressRequest, @Res() res: Response) {
    return this.reply('input', req, res);
  }

  @Post('webhooks/call-status')
  @HttpCode(HttpStatus.OK)
  @UsePipes(rawPayloadPipe)
  callStatus(@Req() req: ExpressRequest, @Res() res: Response) {
    return this.reply('call-status', req, res);
  }

  @Post('webhooks/recording')
  @HttpCode(HttpStatus.OK)
  @UsePipes(rawPayloadPipe)
  recording(@Req() req: ExpressRequest, @Res() res: Response) {
    return this.reply('recording', req, res);
  }

  @Get('prompts/:file')
  prompt(
    @Param('file') file: string,
    @Query('exp') exp: string,
    @Query('sig') sig: string,
    @Res({ passthrough: true }) res: Response,
  ): StreamableFile {
    const secret = this.config.get<string>('calling.urlSigningSecret') ?? 'change-me';
    const expiresAt = Number(exp);
    if (!Number.isFinite(expiresAt) || expiresAt * 1000 < Date.now() || !verifyToken(secret, sig, 'prompt', file, exp)) {
      throw new ForbiddenException('Invalid or expired prompt link');
    }
    const full = this.prompts.resolve(file);
    res.setHeader('Cache-Control', 'private, max-age=300');
    return new StreamableFile(createReadStream(full), { type: file.endsWith('.wav') ? 'audio/wav' : 'audio/mpeg' });
  }

  @Get('recordings/:callId/audio')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER, Role.CLIENT_ADMIN, Role.CLIENT_USER)
  async audio(@Param('callId') callId: string, @Request() req: { user: CallingUser }) {
    const r = await this.telephony.getRecordingStream(callId, req.user);
    return new StreamableFile(r.stream, { type: r.contentType, disposition: 'inline', length: r.size ?? undefined });
  }

  @Get('recordings/:callId/download')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.SUPER_ADMIN, Role.INTERNAL_USER)
  async download(@Param('callId') callId: string, @Request() req: { user: CallingUser }) {
    const r = await this.telephony.getRecordingStream(callId, req.user, { download: true });
    return new StreamableFile(r.stream, {
      type: r.contentType,
      disposition: `attachment; filename="${r.fileName}"`,
      length: r.size ?? undefined,
    });
  }
}
