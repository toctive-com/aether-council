import { Controller, Get, Inject, Param, Query, Res } from '@nestjs/common';
import type { AuthUser } from '@aether/shared';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { CLOCK } from '../../common/tokens.js';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import type { Clock } from '../../orchestrator/clock.js';
import { CurrentUser } from '../auth/current-user.js';
import { SessionsService } from '../sessions/sessions.service.js';
import {
  renderHtmlTranscript,
  renderJsonExport,
  renderMarkdownReport,
  type ExportInput,
} from './renderers/index.js';

const ExportFormat = z.enum(['json', 'md', 'html']).default('json');
type ExportFormat = z.infer<typeof ExportFormat>;

const FORMATS: Record<
  ExportFormat,
  { render: (input: ExportInput) => string; contentType: string; extension: string }
> = {
  json: {
    render: renderJsonExport,
    contentType: 'application/json; charset=utf-8',
    extension: 'json',
  },
  md: {
    render: renderMarkdownReport,
    contentType: 'text/markdown; charset=utf-8',
    extension: 'md',
  },
  html: {
    render: renderHtmlTranscript,
    contentType: 'text/html; charset=utf-8',
    extension: 'html',
  },
};

/** "Strategy Council" → "strategy-council"; keeps download names portable. */
function fileSlug(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'session'
  );
}

@Controller('sessions')
export class ExportController {
  constructor(
    private readonly sessions: SessionsService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** Downloads a session as a JSON archive (re-loadable), a Markdown report, or a self-contained HTML transcript. */
  @Get(':id/export')
  async export(
    @Param('id') id: string,
    @Query('format', new ZodValidationPipe(ExportFormat)) format: ExportFormat,
    @Res({ passthrough: true }) reply: FastifyReply,
    @CurrentUser() user: AuthUser | null,
  ): Promise<string> {
    const { record, status, view, events } = await this.sessions.exportSource(id, user?.id ?? null);
    const spec = FORMATS[format];
    const body = spec.render({ view, events, status, exportedAt: this.clock.now() });
    const date = record.createdAt.slice(0, 10);
    const filename = `${fileSlug(record.councilName)}-${record.mode}-${date}-${record.id.slice(0, 8)}.${spec.extension}`;
    void reply
      .header('content-type', spec.contentType)
      .header('content-disposition', `attachment; filename="${filename}"`)
      .header('x-content-type-options', 'nosniff');
    return body;
  }
}
