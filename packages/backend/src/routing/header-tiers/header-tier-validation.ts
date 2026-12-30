import { BadRequestException } from '@nestjs/common';
import { TIER_COLORS, type TierColor } from 'manifest-shared';
import type { HeaderTier } from '../../entities/header-tier.entity';
import { RESERVED_HEADER_KEYS } from './reserved-header-keys';

/** What a custom tier may be called and triggered by. */

const HEADER_KEY_RE = /^[a-z0-9-]+$/;
const MAX_NAME_LEN = 32;
// The longest header name a branch of a workflow can check: a tier with a
// longer one could never become a branch.
const MAX_HEADER_KEY_LEN = 64;
const MAX_HEADER_VALUE_LEN = 128;

export function validateName(raw: string): string {
  const name = (raw ?? '').trim();
  if (!name) throw new BadRequestException('Name is required');
  if (name.length > MAX_NAME_LEN) {
    throw new BadRequestException(`Name must be ${MAX_NAME_LEN} characters or fewer`);
  }
  return name;
}

export function validateHeaderKey(raw: string): string {
  const key = (raw ?? '').trim().toLowerCase();
  if (!key) throw new BadRequestException('Header key is required');
  if (key.length > MAX_HEADER_KEY_LEN) {
    throw new BadRequestException(`Header key must be ${MAX_HEADER_KEY_LEN} characters or fewer`);
  }
  if (!HEADER_KEY_RE.test(key)) {
    throw new BadRequestException(
      `Header keys can only contain lowercase letters, digits, and hyphens`,
    );
  }
  if (RESERVED_HEADER_KEYS.has(key)) {
    throw new BadRequestException(
      `This header is stripped for security and can't be used as a match rule`,
    );
  }
  return key;
}

export function validateHeaderValue(raw: string): string {
  const val = (raw ?? '').trim();
  if (!val) throw new BadRequestException('Header value is required');
  if (val.length > MAX_HEADER_VALUE_LEN) {
    throw new BadRequestException(
      `Header value must be ${MAX_HEADER_VALUE_LEN} characters or fewer`,
    );
  }
  return val;
}

export function validateColor(raw: TierColor): TierColor {
  if (!TIER_COLORS.includes(raw)) {
    throw new BadRequestException(`Invalid badge color — pick one of ${TIER_COLORS.join(', ')}`);
  }
  return raw;
}

export function assertNameAvailable(existing: HeaderTier[], name: string): void {
  const lower = name.toLowerCase();
  if (existing.some((t) => t.name.toLowerCase() === lower)) {
    throw new BadRequestException('A tier with this name already exists');
  }
}

export function assertRuleAvailable(existing: HeaderTier[], key: string, value: string): void {
  if (existing.some((t) => t.header_key === key && t.header_value === value)) {
    throw new BadRequestException(
      'Another tier already matches this header key and value combination',
    );
  }
}

/** `enabled` of a new tier: on unless the caller says otherwise. */
export function validateEnabled(raw: unknown): boolean {
  if (raw === undefined) return true;
  if (typeof raw !== 'boolean') throw new BadRequestException('enabled must be true or false');
  return raw;
}
