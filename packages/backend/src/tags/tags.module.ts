import { Module } from '@nestjs/common';
import { TagsController } from './tags.controller';
import { AgentTagsService } from './agent-tags.service';
import { TenantTagsService } from './tenant-tags.service';

@Module({
  controllers: [TagsController],
  providers: [TenantTagsService, AgentTagsService],
  exports: [TenantTagsService],
})
export class TagsModule {}
