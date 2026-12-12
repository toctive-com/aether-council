import { Controller, Get } from '@nestjs/common';
import { APP_NAME } from '@aether/shared';

export interface HealthResponse {
  status: 'ok';
  service: string;
  uptimeSeconds: number;
}

@Controller('health')
export class HealthController {
  @Get()
  check(): HealthResponse {
    return { status: 'ok', service: APP_NAME, uptimeSeconds: Math.round(process.uptime()) };
  }
}
