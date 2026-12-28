import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApiApp } from '../server/app.ts';
import { buildPublicStatus, getServerConfig } from '../server/config.ts';

async function withServer<T>(fn: (baseUrl: string) => Promise<T>): Promise<T> {
  const app = createApiApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Server API Security & Config Boundaries', () => {
  it('never leaks private secret keys or service-role metadata in public config projection', () => {
    const cfg = {
      ...getServerConfig(),
      geminiApiKey: 'secret-gemini-api-key-value',
      aiImageApiKey: 'secret-image-api-key-value',
    };
    const publicStatus = buildPublicStatus(cfg);
    const serialized = JSON.stringify(publicStatus);
    assert.equal(serialized.includes('secret-gemini-api-key-value'), false);
    assert.equal(serialized.includes('secret-image-api-key-value'), false);
    assert.equal(serialized.includes('hasServiceRoleKey'), false);
    assert.equal(serialized.includes('serviceRole'), false);
    assert.equal(publicStatus.supabase.authModel, 'user_jwt_rls');
  });

  it('serves health and safe config status endpoints', async () => {
    await withServer(async (baseUrl) => {
      const health = await fetch(`${baseUrl}/api/health`);
      assert.equal(health.status, 200);
      const body = (await health.json()) as { ok: boolean };
      assert.equal(body.ok, true);

      const status = await fetch(`${baseUrl}/api/config/status`);
      assert.equal(status.status, 200);
      const statusJson = (await status.json()) as { mode: string };
      assert.ok(statusJson.mode === 'local_dev' || statusJson.mode === 'supabase');
    });
  });

  it('blocks unauthenticated access to protected /api/books routes', async () => {
    await withServer(async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/books`);
      // 401 if Supabase configured, 503 if unconfigured — never 200
      assert.ok(res.status === 401 || res.status === 503);
      assert.equal(res.headers.get('access-control-allow-origin'), null);
    });
  });
});
