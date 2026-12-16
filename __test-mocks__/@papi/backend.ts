import { vi } from 'vitest';

/** Stand-in for @papi/backend, which exists only in Platform.Bible's extension host */
export const logger = {
  error: vi.fn(),
  warn: vi.fn(),
  info: vi.fn(),
  debug: vi.fn(),
};

const papi = {
  settings: { get: vi.fn(async () => '') },
};

export default papi;
