/**
 * @fileoverview FIFO HTTP fixtures for FRED and Maps tool contracts.
 * @module tests/tools/fred-data-fixtures
 */
import { afterEach, beforeEach, vi } from 'vitest';
import { resetServerConfig } from '@/config/server-config.js';
import { getFredApiService, initFredApiService } from '@/services/fred/fred-service.js';

/** Install a fresh client and record requests without exposing credentials. */
export function useFredFixtures() {
  const requests: URL[] = [];
  const replies: Response[] = [];
  beforeEach(() => {
    requests.length = 0;
    replies.length = 0;
    vi.stubEnv('FRED_API_KEY', 'test-key');
    vi.stubEnv('FRED_BASE_URL', 'https://example.test/v1/fred');
    resetServerConfig();
    initFredApiService();
    vi.stubGlobal('fetch', async (input: string) => {
      const url = new URL(input);
      url.searchParams.delete('api_key');
      requests.push(url);
      const reply = replies.shift();
      if (!reply) throw new Error('Unexpected HTTP call');
      return reply;
    });
  });
  afterEach(() => {
    getFredApiService().dispose();
    resetServerConfig();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  return {
    requests,
    reply: (body: unknown, status = 200) => replies.push(Response.json(body, { status })),
  };
}
