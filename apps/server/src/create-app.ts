import type { LogLevel } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { API_PREFIX } from '@aether/shared';
import { AppModule } from './app.module.js';
import type { ServerConfig } from './config.js';

/** Builds the Nest app on the Fastify engine. Shared by `main.ts` and integration tests. */
export async function createApp(
  config: Pick<ServerConfig, 'webOrigin'>,
  options: { logger?: LogLevel[] | false } = {},
): Promise<NestFastifyApplication> {
  const app = await NestFactory.create<NestFastifyApplication>(AppModule, new FastifyAdapter(), {
    logger: options.logger ?? ['error', 'warn', 'log'],
  });
  app.setGlobalPrefix(API_PREFIX.replace(/^\//, ''));
  app.enableCors({ origin: config.webOrigin });
  app.enableShutdownHooks();
  return app;
}
