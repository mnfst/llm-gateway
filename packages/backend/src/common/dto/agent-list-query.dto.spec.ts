import { validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';
import { AgentListQueryDto } from './agent-list-query.dto';

describe('AgentListQueryDto', () => {
  it('accepts no parameter and includePlayground', async () => {
    expect(await validate(plainToInstance(AgentListQueryDto, {}))).toHaveLength(0);
    const dto = plainToInstance(AgentListQueryDto, { includePlayground: 'true' });
    expect(await validate(dto, { whitelist: true, forbidNonWhitelisted: true })).toHaveLength(0);
  });

  it('refuses any other parameter, a tag filter included', async () => {
    const dto = plainToInstance(AgentListQueryDto, { tag_filters: { project: 'website' } });
    const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
    expect(errors.map((error) => error.property)).toEqual(['tag_filters']);
  });
});
