import { Module } from '@nestjs/common';
import { CouncilsController } from './councils.controller.js';

@Module({ controllers: [CouncilsController] })
export class CouncilsModule {}
