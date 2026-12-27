import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AgentMessage } from '../../entities/agent-message.entity';

/**
 * Lets users mark a specificity-routed message as miscategorized. The flag
 * is aggregated per (agent, category) into a small score penalty so the
 * detector can dampen categories that keep firing on unrelated content —
 * the exact miscategorization pattern from discussion #1613.
 */
@Injectable()
export class SpecificityFeedbackService {
  constructor(
    @InjectRepository(AgentMessage)
    private readonly messageRepo: Repository<AgentMessage>,
  ) {}

  async flagMiscategorized(messageId: string, tenantId: string | null): Promise<void> {
    const message = await this.findOwnedMessage(messageId, tenantId);
    if (!message.specificity_category) {
      throw new NotFoundException('Message was not routed by specificity');
    }
    await this.messageRepo.update(message.id, { specificity_miscategorized: true });
  }

  async clearFlag(messageId: string, tenantId: string | null): Promise<void> {
    const message = await this.findOwnedMessage(messageId, tenantId);
    await this.messageRepo.update(message.id, { specificity_miscategorized: false });
  }

  private async findOwnedMessage(
    messageId: string,
    tenantId: string | null,
  ): Promise<AgentMessage> {
    // No tenant → no messages, so any id is unknown.
    if (!tenantId) throw new NotFoundException('Message not found');
    const message = await this.messageRepo
      .createQueryBuilder('m')
      .where('m.id = :id', { id: messageId })
      .andWhere('m.tenant_id = :tenantId', { tenantId })
      .getOne();
    if (message) return message;
    const requestAttempt = await this.messageRepo
      .createQueryBuilder('m')
      .where('m.request_id = :requestId', { requestId: messageId })
      .andWhere('m.tenant_id = :tenantId', { tenantId })
      .andWhere('m.specificity_category IS NOT NULL')
      .getOne();
    if (!requestAttempt) throw new NotFoundException('Message not found');
    return requestAttempt;
  }
}
