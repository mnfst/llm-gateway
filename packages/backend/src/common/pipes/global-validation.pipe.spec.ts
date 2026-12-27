import { ArgumentMetadata, BadRequestException } from '@nestjs/common';
import { IsOptional, IsString } from 'class-validator';
import { createGlobalValidationPipe, TAG_FILTERS_REFUSED_MESSAGE } from './global-validation.pipe';

class RangeOnlyDto {
  @IsOptional()
  @IsString()
  range?: string;
}

const query: ArgumentMetadata = { type: 'query', metatype: RangeOnlyDto };

async function refusal(value: object): Promise<{ statusCode: number; message: string[] }> {
  try {
    await createGlobalValidationPipe().transform(value, query);
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    return (error as BadRequestException).getResponse() as {
      statusCode: number;
      message: string[];
    };
  }
  throw new Error('expected a refusal');
}

describe('createGlobalValidationPipe', () => {
  it('says the endpoint takes no tag or platform filter, in the usual error shape', async () => {
    const body = await refusal({ range: '7d', tag_filters: { project: 'website' } });
    expect(body).toEqual({
      statusCode: 400,
      error: 'Bad Request',
      message: [TAG_FILTERS_REFUSED_MESSAGE],
    });
    expect(TAG_FILTERS_REFUSED_MESSAGE).toBe(
      'This endpoint does not take tag or platform filters (tag.<name>=<value>, platform=<id>).',
    );
  });

  it('keeps every other message as it was', async () => {
    const body = await refusal({ foo: 'bar', tag_filters: { '@platform': 'openclaw' } });
    expect(body.message).toEqual(['property foo should not exist', TAG_FILTERS_REFUSED_MESSAGE]);
    expect((await refusal({ range: 3 })).message).toEqual(['range must be a string']);
  });

  it('transforms and passes a valid query', async () => {
    const out = await createGlobalValidationPipe().transform({ range: '7d' }, query);
    expect(out).toBeInstanceOf(RangeOnlyDto);
    expect(out).toEqual({ range: '7d' });
  });
});
