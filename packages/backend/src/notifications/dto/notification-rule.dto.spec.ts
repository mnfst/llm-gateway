import 'reflect-metadata';
import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { CreateNotificationRuleDto, UpdateNotificationRuleDto } from './notification-rule.dto';

describe('CreateNotificationRuleDto', () => {
  it('validates a correct DTO', async () => {
    const dto = plainToInstance(CreateNotificationRuleDto, {
      agent_name: 'demo-agent',
      metric_type: 'tokens',
      threshold: 1000,
      period: 'hour',
    });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it('rejects invalid metric_type', async () => {
    const dto = plainToInstance(CreateNotificationRuleDto, {
      agent_name: 'demo-agent',
      metric_type: 'invalid',
      threshold: 1000,
      period: 'hour',
    });
    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
  });

  it('rejects negative threshold', async () => {
    const dto = plainToInstance(CreateNotificationRuleDto, {
      agent_name: 'demo-agent',
      metric_type: 'cost',
      threshold: -5,
      period: 'day',
    });
    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
  });

  it.each([['hour'], ['day'], ['week'], ['month']])('accepts valid period "%s"', async (period) => {
    const dto = plainToInstance(CreateNotificationRuleDto, {
      agent_name: 'demo-agent',
      metric_type: 'tokens',
      threshold: 1000,
      period,
    });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it.each([['invalid'], ['daily'], ['yearly'], ['HOUR'], ['Day'], ['minute'], ['second'], ['']])(
    'rejects invalid period "%s"',
    async (period) => {
      const dto = plainToInstance(CreateNotificationRuleDto, {
        agent_name: 'demo-agent',
        metric_type: 'tokens',
        threshold: 1000,
        period,
      });
      const errors = await validate(dto);
      expect(errors.length).toBeGreaterThan(0);
      const periodError = errors.find((e) => e.property === 'period');
      expect(periodError).toBeDefined();
      expect(periodError?.constraints).toHaveProperty('isIn');
    },
  );

  it('rejects missing period (required field)', async () => {
    const dto = plainToInstance(CreateNotificationRuleDto, {
      agent_name: 'demo-agent',
      metric_type: 'tokens',
      threshold: 1000,
    });
    const errors = await validate(dto);
    const periodError = errors.find((e) => e.property === 'period');
    expect(periodError).toBeDefined();
    expect(periodError?.constraints).toHaveProperty('isIn');
  });

  it('rejects numeric period', async () => {
    const dto = plainToInstance(CreateNotificationRuleDto, {
      agent_name: 'demo-agent',
      metric_type: 'tokens',
      threshold: 1000,
      period: 1,
    });
    const errors = await validate(dto);
    const periodError = errors.find((e) => e.property === 'period');
    expect(periodError).toBeDefined();
    expect(periodError?.constraints).toHaveProperty('isIn');
  });

  it('rejects null period', async () => {
    const dto = plainToInstance(CreateNotificationRuleDto, {
      agent_name: 'demo-agent',
      metric_type: 'tokens',
      threshold: 1000,
      period: null,
    });
    const errors = await validate(dto);
    const periodError = errors.find((e) => e.property === 'period');
    expect(periodError).toBeDefined();
    expect(periodError?.constraints).toHaveProperty('isIn');
  });

  it.each(['agent_name', 'tag_name', 'tag_value'])('rejects %s sent as null', async (field) => {
    const dto = plainToInstance(CreateNotificationRuleDto, {
      tag_name: 'team',
      tag_value: 'growth',
      metric_type: 'cost',
      threshold: 5,
      period: 'day',
      [field]: null,
    });
    const errors = await validate(dto);
    const fieldError = errors.find((e) => e.property === field);
    expect(fieldError?.constraints).toHaveProperty('isString');
  });

  it('accepts a tag target with agent_name left out', async () => {
    const dto = plainToInstance(CreateNotificationRuleDto, {
      tag_name: 'team',
      tag_value: 'growth',
      metric_type: 'cost',
      threshold: 5,
      period: 'day',
    });
    expect(await validate(dto)).toHaveLength(0);
  });
});

describe('UpdateNotificationRuleDto', () => {
  it.each(['metric_type', 'threshold', 'period', 'is_active', 'action'])(
    'refuses %s sent as null, a NOT NULL column',
    async (field) => {
      const dto = plainToInstance(UpdateNotificationRuleDto, { [field]: null });
      const errors = await validate(dto);
      expect(errors.map((error) => error.property)).toEqual([field]);
    },
  );

  it('validates with only partial fields', async () => {
    const dto = plainToInstance(UpdateNotificationRuleDto, {
      threshold: 500,
    });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it('validates empty update', async () => {
    const dto = plainToInstance(UpdateNotificationRuleDto, {});
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it('rejects invalid period', async () => {
    const dto = plainToInstance(UpdateNotificationRuleDto, {
      period: 'yearly',
    });
    const errors = await validate(dto);
    expect(errors.length).toBeGreaterThan(0);
  });

  it.each([['hour'], ['day'], ['week'], ['month']])('accepts valid period "%s"', async (period) => {
    const dto = plainToInstance(UpdateNotificationRuleDto, { period });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it.each([['invalid'], ['daily'], ['HOUR'], ['Day'], ['minute'], ['second'], ['']])(
    'rejects invalid period "%s" with isIn constraint',
    async (period) => {
      const dto = plainToInstance(UpdateNotificationRuleDto, { period });
      const errors = await validate(dto);
      const periodError = errors.find((e) => e.property === 'period');
      expect(periodError).toBeDefined();
      expect(periodError?.constraints).toHaveProperty('isIn');
    },
  );

  it('rejects numeric period', async () => {
    const dto = plainToInstance(UpdateNotificationRuleDto, { period: 7 });
    const errors = await validate(dto);
    const periodError = errors.find((e) => e.property === 'period');
    expect(periodError).toBeDefined();
    expect(periodError?.constraints).toHaveProperty('isIn');
  });

  it.each(['false', 'true', '0', ''])(
    'refuses is_active sent as the string %p instead of turning it into a boolean',
    async (value) => {
      const dto = plainToInstance(UpdateNotificationRuleDto, { is_active: value });
      const errors = await validate(dto);
      expect(errors.map((error) => error.property)).toEqual(['is_active']);
      expect(errors[0].constraints).toHaveProperty('isBoolean');
    },
  );

  it.each([
    ['UpdateNotificationRuleDto', UpdateNotificationRuleDto, { metric_type: 'tokens' }],
    [
      'CreateNotificationRuleDto',
      CreateNotificationRuleDto,
      { metric_type: 'tokens', period: 'month', agent_name: 'a' },
    ],
  ])('%s takes a threshold up to 1,000,000,000,000 and refuses more', async (_name, Dto, base) => {
    // As the global pipe validates: an unknown field would be refused, not stripped.
    const strict = { whitelist: true, forbidNonWhitelisted: true };
    const max = plainToInstance(Dto as typeof CreateNotificationRuleDto, {
      ...base,
      threshold: 1_000_000_000_000,
    });
    expect(await validate(max, strict)).toHaveLength(0);
    const over = plainToInstance(Dto as typeof CreateNotificationRuleDto, {
      ...base,
      threshold: 1_000_000_000_001,
    });
    const errors = await validate(over, strict);
    expect(errors.map((error) => error.property)).toEqual(['threshold']);
    expect(errors[0].constraints).toEqual({ max: 'A limit is at most 1,000,000,000,000.' });
  });

  it('validates is_active as boolean after transform', async () => {
    const dto = plainToInstance(UpdateNotificationRuleDto, {
      is_active: false,
    });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
    expect(dto.is_active).toBe(false);
  });
});
