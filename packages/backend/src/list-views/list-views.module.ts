import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ListView } from '../entities/list-view.entity';
import { ListViewsController } from './list-views.controller';
import { ListViewsService } from './list-views.service';

@Module({
  imports: [TypeOrmModule.forFeature([ListView])],
  controllers: [ListViewsController],
  providers: [ListViewsService],
  exports: [ListViewsService],
})
export class ListViewsModule {}
