import { Module } from '@nestjs/common';
import { SessionsModule } from '../sessions/sessions.module.js';
import { ExportController } from './export.controller.js';

@Module({ imports: [SessionsModule], controllers: [ExportController] })
export class ExportModule {}
