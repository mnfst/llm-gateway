import { withoutRefusedModels } from '../named-models';

const refusal = async (model: string) => (model.startsWith('off') ? 'key' : null);
const check = (body: Record<string, unknown>) => withoutRefusedModels(body, refusal);

describe('withoutRefusedModels', () => {
  it('leaves a body that names nothing refused as it is', async () => {
    const body = { models: ['on'], fallbacks: [{ model: 'on' }], tools: 'odd', plugins: [null] };
    await expect(check(body)).resolves.toBe(body);
  });

  it('leaves out the refused backups, and the field when none is left', async () => {
    await expect(
      check({ models: ['on', 'off-1'], fallbacks: [{ model: 'off-2' }], stream: true }),
    ).resolves.toEqual({ models: ['on'], stream: true });
    await expect(check({ models: [42, 'off'] })).resolves.toEqual({ models: [42] });
  });

  it.each([
    { tools: [{ type: 'image_generation', model: 'off' }] },
    { tools: [{ type: 'advisor', parameters: { model: 'off' } }] },
    { plugins: [{ id: 'fusion', analysis_models: ['on', 'off'] }] },
  ])('refuses a request whose tool runs on a refused model: %j', async (body) => {
    await expect(check(body)).rejects.toThrow('The model "off" is turned off for this key');
  });

  it('does not take the schema of a function tool for a model', async () => {
    const parameters = { type: 'object', properties: { model: { type: 'string' } } };
    const body = { tools: [{ type: 'function', function: { parameters }, parameters }] };
    await expect(check(body)).resolves.toBe(body);
  });
});
