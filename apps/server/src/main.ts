import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadServerConfig } from './config.js';
import { createApp } from './create-app.js';

// The repo-root .env is optional; real environment variables always win.
const envFile = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const config = loadServerConfig();
const app = await createApp(config);
await app.listen(config.port, config.host);
