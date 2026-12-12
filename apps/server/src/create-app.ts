import type { LogLevel } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { API_PREFIX } from '@aether/shared';
import { AppModule, type AppOverrides } from './app.module.js';
import type { ServerConfig } from './config.js';

export interface CreateAppOptions extends AppOverrides {
  logger?: LogLevel[] | false;
}

/** Builds the Nest app on the Fastify engine. Shared by `main.ts` and integration tests. */
export async function createApp(
  config: ServerConfig,
  options: CreateAppOptions = {},
): Promise<NestFastifyApplication> {
  const { logger, ...overrides } = options;
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register(config, overrides),
    new FastifyAdapter(),
    { logger: logger ?? ['error', 'warn', 'log'] },
  );
  app.setGlobalPrefix(API_PREFIX.replace(/^\//, ''));
  // @fastify/cors only allows GET/HEAD/POST by default; the council editor also PUTs and DELETEs.
  app.enableCors({ origin: config.webOrigin, methods: ['GET', 'HEAD', 'POST', 'PUT', 'DELETE'] });
  app.enableShutdownHooks();
  return app;
}
