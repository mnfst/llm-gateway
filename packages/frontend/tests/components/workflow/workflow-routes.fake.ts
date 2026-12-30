import { createSignal } from 'solid-js';
import { vi } from 'vitest';
import type { RouteCatalog } from '../../../src/services/workflow-route-view';
import type { KeyRoutes } from '../../../src/services/workflow-routes';
import { twoRoutes } from '../../services/workflow-route.fixtures';

/**
 * The routes of a key as the settings of a Model step read them, without the
 * routing API behind: what the step shows can be set, and what it asks for is
 * recorded.
 */
export function fakeRoutes(start: RouteCatalog = twoRoutes()) {
  const [catalog, setCatalog] = createSignal(start);
  const [busy, setBusy] = createSignal<string | null>(null);
  const [refreshing, setRefreshing] = createSignal(false);
  const [legacy, setLegacy] = createSignal(false);
  const [ready, setReady] = createSignal(true);
  const [hasProvider, setHasProvider] = createSignal(true);
  const [error, setError] = createSignal<unknown>(undefined);
  /** True while a model picker is open above the canvas. */
  const [pickerOpen, setPickerOpen] = createSignal(false);
  const calls = {
    setModel: vi.fn(() => Promise.resolve()),
    setResponseMode: vi.fn(() => Promise.resolve()),
    addFallback: vi.fn(() => Promise.resolve()),
    setFallbacks: vi.fn(() => Promise.resolve()),
    createRoute: vi.fn((): Promise<{ id: string } | undefined> => Promise.resolve(undefined)),
    updateRoute: vi.fn(() => Promise.resolve()),
    deleteRoute: vi.fn(() => Promise.resolve(true)),
    refreshModels: vi.fn(() => Promise.resolve()),
    refetch: vi.fn(),
  };
  const params = { get: vi.fn(() => null), set: vi.fn(() => Promise.resolve()) };
  const pickers = {
    modelSlot: () => null,
    fallbackSlot: () => null,
    streamOnly: () => false,
    open: pickerOpen,
    openModel: vi.fn(),
    openFallback: vi.fn(),
    closeModel: vi.fn(),
    closeFallback: vi.fn(),
    pickModel: vi.fn(),
    pickFallback: vi.fn(),
  };
  const routes = {
    routes: () => catalog().routes,
    catalog,
    connectedProviders: () => [],
    tierIds: () => catalog().routes.flatMap((route) => (route.id ? [route.id] : [])),
    ready,
    hasProvider,
    legacy,
    busy,
    refreshing,
    error,
    params,
    pickers,
    ...calls,
  } as unknown as KeyRoutes;
  return {
    routes,
    calls,
    params,
    pickers,
    setCatalog,
    setBusy,
    setRefreshing,
    setLegacy,
    setReady,
    setHasProvider,
    setError,
    setPickerOpen,
  };
}

export type FakeRoutes = ReturnType<typeof fakeRoutes>;
