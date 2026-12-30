import { vi } from 'vitest';

/** The API the editor calls, and the toasts it shows. */
export const api = {
  get: vi.fn(),
  save: vi.fn(),
  reset: vi.fn(),
  test: vi.fn(),
  runs: vi.fn(),
  guardrails: vi.fn(),
};
export const toast = { success: vi.fn(), error: vi.fn() };
export const apiMock = () => ({
  getWorkflow: (...args: unknown[]) => api.get(...args),
  saveWorkflow: (...args: unknown[]) => api.save(...args),
  resetWorkflow: (...args: unknown[]) => api.reset(...args),
  testWorkflow: (...args: unknown[]) => api.test(...args),
  getWorkflowRuns: (...args: unknown[]) => api.runs(...args),
  listGuardrails: () => api.guardrails(),
});
export const toastMock = () => ({ toast });
