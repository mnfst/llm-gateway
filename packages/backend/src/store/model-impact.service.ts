import { ConflictException, Injectable } from '@nestjs/common';
import {
  choiceRoute,
  lostUses,
  modelUseId,
  modelUseRef,
  type ModelAccess,
  type ModelFix,
  type ModelReplacement,
  type ModelsReplaced,
} from 'manifest-shared';
import type { EntityManager } from 'typeorm';
import {
  ModelReplaceService,
  pickReplacement,
  servedModels,
  useText,
} from './model-replace.service';
import { ModelUsesService, type AccountUses } from './model-uses.service';

export interface Settled extends ModelsReplaced {
  agentIds: string[];
}

/**
 * Keeps a change of models from leaving a key without the model its routing
 * or its code relies on: such a change is refused, unless the same request
 * replaces those uses or says to leave them.
 */
@Injectable()
export class ModelImpactService {
  constructor(
    private readonly uses: ModelUsesService,
    private readonly replacing: ModelReplaceService,
  ) {}

  /**
   * The account before the change, read once the caller's transaction holds
   * the lock of the account. Two changes of models then run one after the
   * other, and the second sees what the first left: two people who each turn
   * off one of the two connections serving a model cannot both pass.
   */
  async load(manager: EntityManager, tenantId: string): Promise<AccountUses> {
    await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`model-impact:${tenantId}`]);
    return this.uses.load(tenantId);
  }

  /**
   * Runs in the caller's transaction, once it knows the account after the
   * change. Answers 409 with the uses left without a model, or writes their
   * replacements next to the change.
   */
  async settle(
    manager: EntityManager,
    tenantId: string,
    account: AccountUses,
    after: ModelAccess,
    fix: ModelFix = {},
  ): Promise<Settled> {
    const next = { ...account, keys: after.keys, choices: after.choices };
    if (typeof fix.replace_with === 'string') servedModels(next, fix.replace_with);
    const replacements: ModelReplacement[] =
      fix.replace_with === undefined
        ? (fix.replacements ?? [])
        : lostUses(account.uses, account, after).map((use) => ({
            ...modelUseRef(use),
            to:
              fix.replace_with === null
                ? null
                : choiceRoute(pickReplacement(next, use, fix.replace_with!)),
          }));
    const replaced = new Set(replacements.map(modelUseId));
    const lost = lostUses(account.uses, account, after, replaced);
    if (lost.length > 0 && !fix.without_replacement) {
      const count = `${lost.length} ${lost.length === 1 ? 'use' : 'uses'}`;
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        message: `This change leaves ${count} without a model: ${lost.map(useText).join(', ')}. Replace them, or send without_replacement: true.`,
        uses: lost,
      });
    }
    if (replacements.length === 0) return { changes: [], undo: null, agentIds: [] };
    const done = await this.replacing.apply(manager, tenantId, next, replacements);
    return { ...done, agentIds: replacements.map(({ key }) => account.agentIds.get(key)!) };
  }

  /** Once the change is committed: every replica routes with the replacements. */
  changed(tenantId: string, { agentIds }: Settled, userId?: string | null): void {
    if (agentIds.length > 0) this.replacing.changed(tenantId, agentIds, userId);
  }
}
