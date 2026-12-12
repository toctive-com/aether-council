import { Controller, Get, HttpStatus, Inject, Res } from '@nestjs/common';
import { APP_NAME } from '@aether/shared';
import type { FastifyReply } from 'fastify';
import { DATABASE } from '../../common/tokens.js';
import type { DatabaseHandle } from '../../persistence/db.js';

export interface HealthResponse {
  status: 'ok' | 'degraded';
  service: string;
  uptimeSeconds: number;
  database: 'ok' | 'unreachable';
}

@Controller('health')
export class HealthController {
  constructor(@Inject(DATABASE) private readonly database: DatabaseHandle) {}

  /** 200 when the database answers, 503 otherwise. */
  @Get()
  async check(@Res({ passthrough: true }) reply: FastifyReply): Promise<HealthResponse> {
    const databaseOk = await this.database.pool
      .query('select 1')
      .then(() => true)
      .catch(() => false);
    if (!databaseOk) reply.status(HttpStatus.SERVICE_UNAVAILABLE);
    return {
      status: databaseOk ? 'ok' : 'degraded',
      service: APP_NAME,
      uptimeSeconds: Math.round(process.uptime()),
      database: databaseOk ? 'ok' : 'unreachable',
    };
  }
}
