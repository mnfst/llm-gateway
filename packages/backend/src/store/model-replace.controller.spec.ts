import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ReplaceModelDto, ReplaceUndoDto } from './dto/model-replace.dto';
import { ModelReplaceController } from './model-replace.controller';

const ctx = { tenantId: 't1', userId: 'u1' };
const ROUTE = { provider: 'openai', authType: 'api_key', model: 'a' };
const LINE = {
  key: 'hermes',
  where: 'named',
  where_name: 'a',
  role: 'primary',
  position: 0,
  route: ROUTE,
  to: null,
};

describe('ModelReplaceController', () => {
  const uses = { read: jest.fn().mockResolvedValue('uses') };
  const replacing = { replace: jest.fn().mockResolvedValue('done'), undo: jest.fn() };
  const controller = new ModelReplaceController(uses as never, replacing as never);
  const body = (raw: object) => plainToInstance(ReplaceModelDto, raw);

  it('reads the uses, replaces in one form or the other, and undoes', async () => {
    expect(await controller.listUses(ctx, { model: 'm' })).toBe('uses');
    await controller.replace(ctx, body({ replacements: [LINE], dry_run: true }));
    expect(replacing.replace).toHaveBeenLastCalledWith(
      't1',
      { replacements: [LINE] },
      { dryRun: true, userId: 'u1' },
    );
    await controller.replace(ctx, body({ model: 'm', with: null, except: ['b'] }));
    expect(replacing.replace.mock.lastCall[1]).toEqual({ model: 'm', with: null, except: ['b'] });
    const undo = { rules: [], redirects: [] };
    expect(await controller.undo(ctx, undo)).toEqual({ ok: true });
    expect(replacing.undo).toHaveBeenCalledWith('t1', undo, 'u1');
  });

  it('refuses a line that does not say what takes the place of the model', () => {
    expect(validateSync(body({ replacements: [LINE] }))).toHaveLength(0);
    expect(validateSync(body({ replacements: [{ ...LINE, to: undefined }] }))).toHaveLength(1);
    expect(validateSync(body({}))).toHaveLength(1);
  });

  it('checks every route of an undo', () => {
    const rules = { override_route: ROUTE, auto_assigned_route: null, fallback_routes: [ROUTE] };
    const undo = (before: object) =>
      plainToInstance(ReplaceUndoDto, {
        rules: [{ key: 'k', where: 'tier', where_name: 'default', before, after: rules }],
        redirects: [
          { key: 'k', from_provider: 'openai', from_model: 'a', before: null, after: ROUTE },
        ],
      });
    expect(validateSync(undo(rules))).toHaveLength(0);
    expect(validateSync(undo({ ...rules, override_route: { model: 1 } }))).toHaveLength(1);
  });
});
