import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { existsSync, promises as fs } from 'fs';
import * as path from 'path';

export const PROMPT_FILE_PATTERN = /^prompt-[a-f0-9-]{36}\.(mp3|wav)$/;
export const PROMPT_MAX_BYTES = 5 * 1024 * 1024;

/** Sniffs MP3 (ID3 tag or MPEG frame sync) and WAV (RIFF/WAVE) headers. */
export function detectAudioFormat(buf: Buffer): 'mp3' | 'wav' | null {
  if (buf.length < 12) return null;
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WAVE') return 'wav';
  if (buf.toString('ascii', 0, 3) === 'ID3') return 'mp3';
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return 'mp3';
  return null;
}

/** Uploaded IVR audio prompts, stored privately and served to the provider via signed URLs. */
@Injectable()
export class CallPromptService {
  constructor(private readonly config: ConfigService) {}

  get root(): string {
    return path.resolve(this.config.get<string>('calling.promptsRoot') ?? './storage/call-prompts');
  }

  async save(buffer: Buffer): Promise<{ fileName: string; size: number; format: 'mp3' | 'wav' }> {
    if (!buffer?.length) throw new BadRequestException('Audio file is empty');
    if (buffer.length > PROMPT_MAX_BYTES) throw new BadRequestException('Audio prompt must be 5 MB or smaller');
    const format = detectAudioFormat(buffer);
    if (!format) throw new BadRequestException('Only MP3 or WAV audio prompts are supported');
    await fs.mkdir(this.root, { recursive: true, mode: 0o750 });
    const fileName = `prompt-${randomUUID()}.${format}`;
    const target = path.join(this.root, fileName);
    const tmp = `${target}.part`;
    await fs.writeFile(tmp, buffer, { mode: 0o640 });
    await fs.rename(tmp, target);
    return { fileName, size: buffer.length, format };
  }

  resolve(fileName: string): string {
    if (!PROMPT_FILE_PATTERN.test(fileName)) throw new NotFoundException('Prompt not found');
    const full = path.join(this.root, fileName);
    if (!existsSync(full)) throw new NotFoundException('Prompt not found');
    return full;
  }

  exists(fileName: string | null | undefined): boolean {
    return !!fileName && PROMPT_FILE_PATTERN.test(fileName) && existsSync(path.join(this.root, fileName));
  }
}
