import 'reflect-metadata';
import { loadServerConfig } from './config.js';
import { createApp } from './create-app.js';

const config = loadServerConfig();
const app = await createApp(config);
await app.listen(config.port, config.host);
