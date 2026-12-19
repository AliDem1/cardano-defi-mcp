/**
 * Global test isolation: the HTTP layer keeps a module-level GET cache and tests
 * stub global fetch — both are reset after every test so no state leaks between
 * them (root cause of the first red suite: cached 200s masking error-path tests).
 */
import { afterEach, vi } from 'vitest';
import { clearHttpCache } from '../src/util/http.js';

afterEach(() => {
  clearHttpCache();
  vi.unstubAllGlobals();
});