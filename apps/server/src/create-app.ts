import type { LogLevel } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { API_PREFIX } from '@aether/shared';
import type { FastifyInstance } from 'fastify';
import { AppModule, type AppOverrides } from './app.module.js';
import type { ApiErrorBody } from './common/api-error.js';
import type { ServerConfig } from './config.js';

export interface CreateAppOptions extends AppOverrides {
  logger?: LogLevel[] | false;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defence alongside the SameSite=Lax session cookie: a state-changing request that
 * names an Origin must come from one of the web origins. Requests without an Origin (the
 * SSR server, curl, same-origin GETs) are not browser cross-site requests and pass.
 */
export function registerOriginCheck(fastify: FastifyInstance, allowed: readonly string[]): void {
  const origins = new Set(allowed);
  fastify.addHook('onRequest', async (request, reply) => {
    if (SAFE_METHODS.has(request.method)) return;
    const origin = request.headers.origin;
    if (origin === undefined || origins.has(origin)) return;
    const body: ApiErrorBody = {
      error: 'ORIGIN_FORBIDDEN',
      message: 'This request did not come from the AetherCouncil web app',
    };
    await reply.code(403).send(body);
  });
}

/** Builds the Nest app on the Fastify engine. Shared by `main.ts` and integration tests. */
export async function createApp(
  config: ServerConfig,
  options: CreateAppOptions = {},
): Promise<NestFastifyApplication> {
  const { logger, ...overrides } = options;
  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule.register(config, overrides),
    // Behind the web proxy, X-Forwarded-For carries the client IP (login throttling).
    new FastifyAdapter({ trustProxy: (_address, hop) => hop < config.auth.trustProxy }),
    // Throw boot errors (with their message) instead of aborting the process silently.
    { logger: logger ?? ['error', 'warn', 'log'], abortOnError: false },
  );
  app.setGlobalPrefix(API_PREFIX.replace(/^\//, ''));
  // @fastify/cors only allows GET/HEAD/POST by default; the council editor also PUTs and DELETEs.
  // Credentials: the session cookie rides along when the web app runs on another origin (dev).
  app.enableCors({
    origin: config.webOrigins,
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'DELETE'],
  });
  registerOriginCheck(app.getHttpAdapter().getInstance(), config.webOrigins);
  app.enableShutdownHooks();
  return app;
}
