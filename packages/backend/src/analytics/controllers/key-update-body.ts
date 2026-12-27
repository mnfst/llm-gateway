import { BadRequestException } from '@nestjs/common';
import { slugify } from '../../common/utils/slugify';
import { PLAYGROUND_AGENT_SLUG } from '../../common/constants/playground.constants';
import type { RenameAgentDto } from '../../common/dto/rename-agent.dto';
import type { KeyChanges } from '../services/key-update';

/** The slug of a key name a user typed, refusing an empty one and the reserved Playground. */
export function keySlug(name: string): string {
  const slug = slugify(name);
  if (!slug) throw new BadRequestException('Key name produces an empty slug');
  if (slug === PLAYGROUND_AGENT_SLUG) {
    throw new BadRequestException('"Playground" is a reserved key name');
  }
  return slug;
}

/**
 * The changes a PATCH /agents/:agentName body asks for, and the fields of the
 * answer known before the write. The tag fields pass through as sent: the
 * service builds the key's next map from its locked row.
 */
export function keyChangesFromBody(body: RenameAgentDto): {
  changes: KeyChanges;
  result: Record<string, unknown>;
} {
  const result: Record<string, unknown> = {};
  const changes: KeyChanges = {};
  if (body.name) {
    const slug = keySlug(body.name);
    const displayName = body.name.trim();
    changes.rename = { name: slug, displayName };
    Object.assign(result, { renamed: true, name: slug, display_name: displayName });
  }
  if (body.agent_category !== undefined) {
    changes.agent_category = body.agent_category;
    result['agent_category'] = body.agent_category;
  }
  if (body.agent_platform !== undefined) {
    changes.agent_platform = body.agent_platform;
    result['agent_platform'] = body.agent_platform;
  }
  if (body.tags !== undefined) changes.tags = body.tags;
  if (body.set_tags !== undefined) changes.setTags = body.set_tags;
  if (body.unset_tags !== undefined) changes.unsetTags = body.unset_tags;
  return { changes, result };
}
