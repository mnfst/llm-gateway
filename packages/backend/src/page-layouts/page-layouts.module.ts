import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PageLayout } from '../entities/page-layout.entity';
import { PageLayoutsController } from './page-layouts.controller';
import { PageLayoutsService } from './page-layouts.service';

@Module({
  imports: [TypeOrmModule.forFeature([PageLayout])],
  controllers: [PageLayoutsController],
  providers: [PageLayoutsService],
  exports: [PageLayoutsService],
})
export class PageLayoutsModule {}
