import { lostUses, withModelsOff, type ModelItem, type StoreOffer } from 'manifest-shared';
import { changeModelSelection, getModelUses } from './api/store.js';
import { announceModels } from './key-limits.js';
import type { Panel } from './panel.js';
import { toast } from './toast-store.js';

/** The address of the models of a connection, asked to turn one of them off. */
export function turnOffView(connectionId: string, model: string): string {
  return `${connectionId}${TURN_OFF}:${model}`;
}
export const TURN_OFF = '~off';

/** Turns the model on with every connection of the offer, and says who gets it. */
export async function turnOnOffer(item: ModelItem, offer: StoreOffer, panel: Panel): Promise<void> {
  await changeModelSelection(
    offer.connections.map(({ id }) => ({ connection_id: id, activate: [offer.model] })),
  );
  const off = offer.connections.map(({ id }) => ({ connection_id: id, deactivate: [offer.model] }));
  void announceModels({
    message: `${item.name} is active`,
    itemId: item.id,
    share: { connectionId: offer.connections[0]!.id, models: [offer.model] },
    panel,
    undo: () => void changeModelSelection(off).catch(() => undefined),
  });
}

/**
 * Turns the model off on the connections it is on. When a route would lose
 * it, nothing is sent: `openModels` opens the models of that connection with
 * the model unticked (a `models` panel view), where the person says what
 * replaces it. Answers whether it was turned off here.
 */
export async function turnOffOffer(
  item: ModelItem,
  offer: StoreOffer,
  openModels: (view: string) => void,
): Promise<boolean> {
  const on = offer.connections.filter((connection) => connection.active).map(({ id }) => id);
  const uses = await getModelUses({ model: item.id }).catch(() => undefined);
  if (uses) {
    const lost = on.find(
      (id) =>
        lostUses(
          uses.uses,
          uses,
          withModelsOff(uses, id, (model) => model !== offer.model),
        ).length > 0,
    );
    if (lost) {
      openModels(turnOffView(lost, offer.model));
      return false;
    }
  }
  await changeModelSelection(on.map((id) => ({ connection_id: id, deactivate: [offer.model] })));
  const back = on.map((id) => ({ connection_id: id, activate: [offer.model] }));
  toast.success(`${item.name} is off with ${offer.provider_name}`, undefined, {
    label: 'Undo',
    run: () => void changeModelSelection(back).catch(() => undefined),
  });
  return true;
}
