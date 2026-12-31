import { requirePositional, parseArgs } from '../args';
import { CliIo, clientFromFlags, printJson } from '../context';
import { CliError } from '../errors';
import { resolveOfferedProviderId } from './provider';

interface StoreOffer {
  provider: string;
  auth_type: string;
  input_price: number | null;
}

interface StoreModel {
  id: string;
  name: string;
  maker_name: string;
  active: boolean;
  context_window: number | null;
  features: string[];
  offers: StoreOffer[];
}

function lowestPrice(offers: StoreOffer[]): number | null {
  const prices = offers.map((offer) => offer.input_price).filter((price) => price !== null);
  return prices.length > 0 ? Math.min(...prices) : null;
}

/** Every model Manifest can serve, one line per model (GET /api/v1/models). */
export async function storeList(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, {
    strings: ['url', 'search', 'min-context', 'max-input-price'],
    booleans: ['active'],
    repeatables: ['provider', 'auth-type', 'maker', 'feature', 'output'],
    maxPositionals: 0,
  });
  const query = new URLSearchParams();
  if (args.strings['search']) query.set('search', args.strings['search']);
  if (args.booleans['active']) query.set('active', 'true');
  if (args.strings['min-context']) query.set('min_context', args.strings['min-context']);
  if (args.strings['max-input-price']) {
    query.set('max_input_price', args.strings['max-input-price']);
  }
  for (const provider of args.lists['provider'] ?? []) {
    // A provider only the install's model catalog knows is a provider like any other.
    query.append('provider', await resolveOfferedProviderId(io, args, provider));
  }
  for (const authType of args.lists['auth-type'] ?? []) query.append('auth_type', authType);
  for (const maker of args.lists['maker'] ?? []) query.append('maker', maker);
  for (const feature of args.lists['feature'] ?? []) query.append('feature', feature);

  for (const output of args.lists['output'] ?? []) query.append('output', output);

  const { client } = clientFromFlags(io, args);
  const search = query.toString();
  const { models } = (await client.request('GET', `/models${search ? `?${search}` : ''}`)) as {
    models: StoreModel[];
  };
  printJson(io, {
    count: models.length,
    models: models.map((model) => ({
      id: model.id,
      name: model.name,
      maker: model.maker_name,
      active: model.active,
      context_window: model.context_window,
      features: model.features,
      input_price_from: lowestPrice(model.offers),
      providers: [...new Set(model.offers.map((offer) => offer.provider))],
    })),
  });
}

/** The API path of a store model, from its `maker/model` id. */
function modelPath(id: string): string {
  const [maker, slug, ...rest] = id.split('/');
  if (!maker || !slug || rest.length > 0) {
    throw new CliError(
      'invalid_model',
      `Not a store model: ${id}`,
      'Copy an id from mnfst store list, such as anthropic/claude-opus-5-5',
    );
  }
  return `/models/${encodeURIComponent(maker)}/${encodeURIComponent(slug)}`;
}

/** One model and everyone who serves it (GET /api/v1/models/:maker/:slug). */
export async function storeShow(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], maxPositionals: 1 });
  const path = modelPath(requirePositional(args, 0, '<maker/model>'));
  const { client } = clientFromFlags(io, args);
  printJson(io, await client.request('GET', path));
}

/** The keys that use a model, and the ones that can (GET /api/v1/models/:maker/:slug/keys). */
export async function storeKeys(io: CliIo, argv: string[]): Promise<void> {
  const args = parseArgs(argv, { strings: ['url'], maxPositionals: 1 });
  const path = modelPath(requirePositional(args, 0, '<maker/model>'));
  const { client } = clientFromFlags(io, args);
  printJson(io, await client.request('GET', `${path}/keys`));
}
