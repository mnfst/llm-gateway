import { randomUUID } from 'crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import {
  allowedModelKey,
  choiceRoute,
  choicesFor,
  modelUseId,
  modelUseRef,
  rankReplacements,
  replacedModel,
  suggestReplacement,
  type ModelReplaced,
  type ModelReplacement,
  type ModelRoute,
  type ModelUse,
  type ReplaceResult,
  type ReplaceUndo,
  type RoutePlace,
  type RuleRoutes,
} from 'manifest-shared';
import { DataSource, type EntityManager } from 'typeorm';
import { IngestEventBusService } from '../common/services/ingest-event-bus.service';
import { HeaderTier } from '../entities/header-tier.entity';
import { ModelRedirect } from '../entities/model-redirect.entity';
import { SpecificityAssignment } from '../entities/specificity-assignment.entity';
import { TierAssignment } from '../entities/tier-assignment.entity';
import { isRedirectFrom, redirectName } from '../routing/routing-core/model-redirects.service';
import { assertStreamableResponseMode } from '../routing/routing-core/response-mode-guard';
import { RoutingCacheService } from '../routing/routing-core/routing-cache.service';
import { ModelUsesService, type AccountUses } from './model-uses.service';
import { identity, sameRoutes, swapInRule } from './rule-routes';

/** Replace a model where keys use it, without naming each place. */
export interface ReplaceEverywhere {
  model: string;
  /** Id of the model in the store, or a provider's own. Left out: the suggestion of each key. */
  with?: string | null;
  agents?: readonly string[];
  except?: readonly string[];
}

/** Ends a transaction that must leave nothing behind. */
class DryRun extends Error {}

type Rule = TierAssignment | SpecificityAssignment | HeaderTier;

/** Replaces a model in the routing of the keys, all or nothing. */
@Injectable()
export class ModelReplaceService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly uses: ModelUsesService,
    private readonly routingCache: RoutingCacheService,
    private readonly eventBus: IngestEventBusService,
  ) {}

  async replace(
    tenantId: string | null,
    request: { replacements: readonly ModelReplacement[] } | ReplaceEverywhere,
    options: { dryRun?: boolean; userId?: string | null } = {},
  ): Promise<ReplaceResult> {
    if (!tenantId) throw new NotFoundException('This account has no key yet.');
    const account = await this.uses.load(tenantId);
    const { replacements, unresolved } =
      'replacements' in request
        ? { replacements: request.replacements, unresolved: [] }
        : chooseEverywhere(account, request);
    if (unresolved.length > 0 && !options.dryRun) {
      throw new BadRequestException(
        `No active model does as much for: ${unresolved.map(useText).join(', ')}. Say which one to use.`,
      );
    }
    let done: Pick<ReplaceResult, 'changes' | 'undo'> = { changes: [], undo: null };
    try {
      await this.dataSource.transaction(async (manager) => {
        done = await this.apply(manager, tenantId, account, replacements);
        if (options.dryRun) throw new DryRun();
      });
    } catch (error) {
      if (!(error instanceof DryRun)) throw error;
      return { applied: false, changes: done.changes, unresolved, undo: null };
    }
    this.changed(
      tenantId,
      replacements.map(({ key }) => account.agentIds.get(key)!),
      options.userId,
    );
    return { applied: true, ...done, unresolved };
  }

  /** Puts every rule and redirect back, unless one changed since. */
  async undo(
    tenantId: string | null,
    { rules, redirects }: ReplaceUndo,
    userId?: string | null,
  ): Promise<void> {
    const { agentIds } = tenantId ? await this.uses.load(tenantId) : { agentIds: new Map() };
    const agentId = (key: string) => agentOf(agentIds, key);
    await this.dataSource.transaction(async (manager) => {
      for (const { key, where, where_name, before, after } of inOrder(rules)) {
        const rule = await lockRule(manager, agentId(key), where, where_name);
        if (!rule || !sameRoutes(routesOf(rule), after)) throw changedSince(key);
        await saveRule(manager, rule, before);
      }
      for (const { key, from_provider, from_model, before, after } of redirects) {
        const from = { from_provider, from_model };
        const stored = await lockRedirect(manager, agentId(key), from);
        if (!sameRoute(stored?.to_route ?? null, after)) throw changedSince(key);
        await saveRedirect(manager, tenantId!, agentId(key), from, stored, before);
      }
    });
    if (tenantId) {
      this.changed(
        tenantId,
        [...rules, ...redirects].map(({ key }) => agentId(key)),
        userId,
      );
    }
  }

  /**
   * Writes the replacements in the caller's transaction. Rules are locked in
   * one order for everyone, so two people who replace at once never deadlock.
   */
  async apply(
    manager: EntityManager,
    tenantId: string,
    account: Pick<AccountUses, 'uses' | 'keys' | 'choices' | 'agentIds'>,
    replacements: readonly ModelReplacement[],
  ): Promise<{ changes: ModelReplaced[]; undo: ReplaceUndo }> {
    for (const replacement of replacements) assertUsable(account, replacement);
    const params = new Set(account.uses.filter((use) => use.has_params).map(modelUseId));
    const undo: ReplaceUndo = { rules: [], redirects: [] };
    const doubles = new Set<string>();

    const byRule = new Map<string, ModelReplacement[]>();
    for (const item of inOrder(replacements.filter(isInRule))) {
      const id = JSON.stringify([item.key, item.where, item.where_name]);
      byRule.set(id, [...(byRule.get(id) ?? []), item]);
    }
    for (const items of byRule.values()) {
      const { key, where, where_name } = items[0];
      const rule = await lockRule(
        manager,
        agentOf(account.agentIds, key),
        where as RoutePlace,
        where_name,
      );
      const before = rule && routesOf(rule);
      const swapped =
        before &&
        swapInRule(
          before,
          items.map(({ position, route, to }) => ({ position, from: route, to })),
        );
      if (!swapped) throw changedSince(key);
      const { routes: after, duplicates } = swapped;
      const primary = after.override_route ?? after.auto_assigned_route;
      // A rule left without a model answers nothing: there is no stream to check.
      if (primary || after.fallback_routes) {
        assertStreamableResponseMode(
          rule.response_mode,
          `"${where_name}" of the key "${key}"`,
          primary,
          after.fallback_routes,
        );
      }
      await saveRule(manager, rule, after);
      undo.rules.push({ key, where: where as RoutePlace, where_name, before, after });
      for (const item of items) {
        if (duplicates.has(item.position)) doubles.add(modelUseId(item));
      }
    }

    for (const item of inOrder(replacements.filter((use) => !isInRule(use)))) {
      const agentId = agentOf(account.agentIds, item.key);
      const from = await this.redirectFrom(manager, agentId, item);
      const stored = await lockRedirect(manager, agentId, from);
      if (item.where === 'redirect' && !sameRoute(stored?.to_route ?? null, item.route)) {
        throw changedSince(item.key);
      }
      const after = item.to && !isRedirectFrom(from, item.to) ? item.to : null;
      const before = stored?.to_route ?? null;
      if (sameRoute(before, after)) continue;
      await saveRedirect(manager, tenantId, agentId, from, stored, after);
      undo.redirects.push({ key: item.key, ...from, before, after });
    }

    return {
      changes: replacements.map((item) => ({
        ...modelUseRef(item),
        to: item.to,
        duplicate: doubles.has(modelUseId(item)),
        params_reset: params.has(modelUseId(item)),
      })),
      undo,
    };
  }

  /** The model a request asks for: the named one, or the one an earlier replacement took out. */
  private async redirectFrom(
    manager: EntityManager,
    agentId: string,
    { where, where_name, route, key }: ModelReplacement,
  ): Promise<Pick<ModelRedirect, 'from_provider' | 'from_model'>> {
    if (where === 'named') {
      return { from_provider: route.provider.toLowerCase(), from_model: route.model };
    }
    const rows = await manager.find(ModelRedirect, { where: { agent_id: agentId } });
    const found = rows.find((row) => redirectName(row) === where_name);
    if (!found) throw changedSince(key);
    return { from_provider: found.from_provider, from_model: found.from_model };
  }

  /** Every replica routes with the new models at once, and open pages load them. */
  changed(tenantId: string, agentIds: readonly string[], userId?: string | null): void {
    for (const id of new Set(agentIds)) this.routingCache.invalidateAgent(id);
    this.eventBus.emit(tenantId, 'agent', userId);
  }
}

function chooseEverywhere(
  account: AccountUses,
  { model, with: wanted, agents, except }: ReplaceEverywhere,
): { replacements: ModelReplacement[]; unresolved: ModelUse[] } {
  for (const name of [...(agents ?? []), ...(except ?? [])]) agentOf(account.agentIds, name);
  if (typeof wanted === 'string') servedModels(account, wanted);
  const uses = account.uses.filter(
    (use) =>
      use.item_id === model &&
      (!agents?.length || agents.includes(use.key)) &&
      !except?.includes(use.key),
  );
  const unresolved: ModelUse[] = [];
  const replacements = uses.flatMap((use): ModelReplacement[] => {
    if (wanted === null) return [{ ...modelUseRef(use), to: null }];
    const choice =
      wanted === undefined
        ? suggestReplacement(use, account)
        : pickReplacement(account, use, wanted);
    if (choice) return [{ ...modelUseRef(use), to: choiceRoute(choice) }];
    unresolved.push(use);
    return [];
  });
  return { replacements, unresolved };
}

/** The model asked for, served the way that suits the key best. */
export function pickReplacement(
  account: Pick<AccountUses, 'keys' | 'choices'>,
  use: ModelUse,
  wanted: string,
) {
  const named = servedModels(account, wanted);
  const key = account.keys.find(({ name }) => name === use.key)!;
  const [best] = rankReplacements(replacedModel(use, account.choices), choicesFor(key, named));
  if (!best) {
    throw new BadRequestException(
      `The key "${use.key}" cannot use "${wanted}". Turn it on for this key first, or leave the key out.`,
    );
  }
  return best.choice;
}

/**
 * The connections of the account that serve the model asked for. A model no
 * connection serves is refused even when nothing uses the model replaced, so
 * a mistyped id never passes in silence.
 */
export function servedModels(account: Pick<AccountUses, 'choices'>, wanted: string) {
  const named = account.choices.filter(
    (choice) => choice.item_id === wanted || choice.model === wanted,
  );
  if (named.length === 0) {
    throw new NotFoundException(`No connection of the account serves "${wanted}".`);
  }
  return named;
}

function assertUsable(
  { keys, choices }: Pick<AccountUses, 'keys' | 'choices'>,
  { key: name, to }: ModelReplacement,
): void {
  const key = keys.find((candidate) => candidate.name === name);
  if (!key) throw new NotFoundException(`Key "${name}" not found`);
  if (!to) return;
  const wanted = allowedModelKey(to);
  if (!choicesFor(key, choices).some((choice) => allowedModelKey(choice) === wanted)) {
    throw new BadRequestException(`The key "${name}" cannot use ${to.model} (${to.provider}).`);
  }
}

function agentOf(agentIds: Map<string, string>, name: string): string {
  const id = agentIds.get(name);
  if (!id) throw new NotFoundException(`Key "${name}" not found`);
  return id;
}

export function useText({ key, where, where_name }: ModelUse): string {
  return `"${key}" (${where} ${where_name})`;
}

const isInRule = ({ where }: ModelReplacement) => where !== 'named' && where !== 'redirect';

function inOrder<T extends { key: string; where: string; where_name: string }>(
  items: readonly T[],
): T[] {
  const rank = ({ where, key, where_name }: T) => JSON.stringify([where, key, where_name]);
  return [...items].sort((a, b) => (rank(a) < rank(b) ? -1 : 1));
}

function changedSince(key: string): ConflictException {
  return new ConflictException(`The routing of the key "${key}" changed since. Load it again.`);
}

function sameRoute(a: ModelRoute | null, b: ModelRoute | null): boolean {
  return JSON.stringify(a && identity(a)) === JSON.stringify(b && identity(b));
}

function lockRule(
  manager: EntityManager,
  agent_id: string,
  where: RoutePlace,
  name: string,
): Promise<Rule | null> {
  const lock = { mode: 'pessimistic_write' } as const;
  if (where === 'tier') {
    return manager.findOne(TierAssignment, { where: { agent_id, tier: name }, lock });
  }
  if (where === 'specificity') {
    return manager.findOne(SpecificityAssignment, { where: { agent_id, category: name }, lock });
  }
  return manager.findOne(HeaderTier, { where: { agent_id, name }, lock });
}

function routesOf(rule: Rule): RuleRoutes {
  return {
    override_route: rule.override_route,
    // Only a tier uses its auto-assigned model.
    auto_assigned_route: rule instanceof TierAssignment ? rule.auto_assigned_route : null,
    fallback_routes: rule.fallback_routes,
  };
}

async function saveRule(manager: EntityManager, rule: Rule, routes: RuleRoutes): Promise<void> {
  rule.override_route = routes.override_route;
  rule.fallback_routes = routes.fallback_routes;
  if (rule instanceof TierAssignment) rule.auto_assigned_route = routes.auto_assigned_route;
  rule.updated_at = new Date().toISOString();
  await manager.save(rule);
}

function lockRedirect(
  manager: EntityManager,
  agent_id: string,
  from: Pick<ModelRedirect, 'from_provider' | 'from_model'>,
): Promise<ModelRedirect | null> {
  return manager.findOne(ModelRedirect, {
    where: { agent_id, ...from },
    lock: { mode: 'pessimistic_write' },
  });
}

async function saveRedirect(
  manager: EntityManager,
  tenant_id: string,
  agent_id: string,
  from: Pick<ModelRedirect, 'from_provider' | 'from_model'>,
  stored: ModelRedirect | null,
  to_route: ModelRoute | null,
): Promise<void> {
  if (!to_route) {
    if (stored) await manager.delete(ModelRedirect, { id: stored.id });
    return;
  }
  await manager.upsert(
    ModelRedirect,
    { id: stored?.id ?? randomUUID(), tenant_id, agent_id, ...from, to_route },
    ['agent_id', 'from_provider', 'from_model'],
  );
}
