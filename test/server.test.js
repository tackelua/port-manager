'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildServer } = require('../server');
const { DEFAULT_SESSION_MAX_AGE_SEC } = require('../auth');

const SAMPLE_REGISTRY = [
  {
    name: 'wordradar',
    port: 4001,
    scope: 'canonical-global',
    type: 'custom',
    tunnel: 'wordradar.githsoft.com',
    repo: 'https://github.com/tackelua/wordradar',
    description: 'WordRadar',
  },
  {
    name: 'postgresql',
    port: 5432,
    scope: 'machine-local',
    type: 'fixed',
    tunnel: null,
    repo: 'Local Only',
    description: 'PostgreSQL',
  },
];

function extractCookiePair(setCookieHeader) {
  assert.ok(typeof setCookieHeader === 'string' && setCookieHeader.includes('pm_session='));
  return setCookieHeader.split(';')[0];
}

test('direct localhost works in auto mode even when authToken is configured, strips pid/command, sets CSP', async () => {
  const app = buildServer({
    host: '127.0.0.1',
    authMode: 'auto',
    authToken: 'configured-for-tunnel',
    fetchRegistry: async () => SAMPLE_REGISTRY,
    probePort: async (port) => port === 4001,
    nodeId: 'test-node',
  });

  const res = await app.inject({
    method: 'GET',
    url: '/api/ports',
    headers: { host: '127.0.0.1:4000' },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.equal(res.headers['x-frame-options'], 'DENY');
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.match(res.headers['content-security-policy'], /default-src 'self'/);
  assert.match(res.headers['content-security-policy'], /style-src 'self';/);
  assert.equal(res.headers['content-security-policy'].includes('unsafe-inline'), false);

  const body = res.json();
  assert.equal(body.node_id, 'test-node');
  assert.equal(body.ports.length, 2);
  assert.equal(body.ports[0].name, 'wordradar');
  assert.equal(body.ports[0].status, 'online');
  assert.equal(body.ports[1].name, 'postgresql');
  assert.equal(body.ports[1].status, 'offline');
  for (const item of body.ports) {
    assert.equal('pid' in item, false);
    assert.equal('command' in item, false);
  }
  await app.close();
});

test('DNS rebinding Host header, proxy headers, and /api/health fail closed with 403 when token unset', async () => {
  const app = buildServer({
    host: '127.0.0.1',
    authMode: 'auto',
    fetchRegistry: async () => SAMPLE_REGISTRY,
    probePort: async () => true,
  });

  const rebindRes = await app.inject({
    method: 'GET',
    url: '/api/ports',
    headers: { host: 'evil.example:4000' },
  });
  assert.equal(rebindRes.statusCode, 403);

  for (const headers of [
    { host: '127.0.0.1:4000', 'cf-connecting-ip': '203.0.113.10' },
    { host: '127.0.0.1:4000', 'x-forwarded-for': '203.0.113.10' },
    { host: '127.0.0.1:4000', forwarded: 'for=203.0.113.10' },
    { host: '127.0.0.1:4000', 'x-real-ip': '203.0.113.10' },
    { host: '127.0.0.1:4000', 'x-forwarded-host': 'ports.githsoft.com' },
  ]) {
    const apiRes = await app.inject({ method: 'GET', url: '/api/ports', headers });
    assert.equal(apiRes.statusCode, 403);
    const rootRes = await app.inject({ method: 'GET', url: '/', headers });
    assert.equal(rootRes.statusCode, 403);
    const healthRes = await app.inject({ method: 'GET', url: '/api/health', headers });
    assert.equal(healthRes.statusCode, 403);
  }

  await app.close();
});

test('single-token login issues 90-day HttpOnly signed cookie, survives restart, and invalidates on token rotation', async () => {
  let clock = 1_750_000_000_000;
  const app1 = buildServer({
    host: '127.0.0.1',
    authMode: 'auto',
    authToken: 'owner-token-v1',
    now: () => clock,
    fetchRegistry: async () => SAMPLE_REGISTRY,
    probePort: async () => true,
  });

  // Proxied unauthenticated request: static shell OK (200), API fails closed (401).
  const proxiedHeaders = {
    host: 'ports.githsoft.com',
    'cf-connecting-ip': '203.0.113.20',
    'x-forwarded-proto': 'https',
  };
  const shellRes = await app1.inject({ method: 'GET', url: '/', headers: proxiedHeaders });
  assert.equal(shellRes.statusCode, 200);

  const unauthApi = await app1.inject({ method: 'GET', url: '/api/ports', headers: proxiedHeaders });
  assert.equal(unauthApi.statusCode, 401);
  assert.equal(unauthApi.headers['www-authenticate'], undefined);

  const unauthHealth = await app1.inject({
    method: 'GET',
    url: '/api/health',
    headers: proxiedHeaders,
  });
  assert.equal(unauthHealth.statusCode, 401);

  // Login with valid token sets 90-day HttpOnly; SameSite=Lax; Secure cookie.
  const loginRes = await app1.inject({
    method: 'POST',
    url: '/api/login',
    headers: {
      ...proxiedHeaders,
      origin: 'https://ports.githsoft.com',
      'content-type': 'application/json',
    },
    payload: { token: 'owner-token-v1' },
  });
  assert.equal(loginRes.statusCode, 200);
  const setCookie = loginRes.headers['set-cookie'];
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);
  assert.match(setCookie, /Secure/);
  assert.match(setCookie, new RegExp(`Max-Age=${DEFAULT_SESSION_MAX_AGE_SEC}`));

  const cookiePair = extractCookiePair(setCookie);

  // Cookie authenticates proxied API and hides machine-local + node_id.
  const authedApi = await app1.inject({
    method: 'GET',
    url: '/api/ports',
    headers: { ...proxiedHeaders, cookie: cookiePair },
  });
  assert.equal(authedApi.statusCode, 200);
  assert.equal(authedApi.headers['x-port-manager-auth'], 'session');
  const body = authedApi.json();
  assert.equal(body.node_id, undefined);
  assert.equal(body.ports.length, 1);
  assert.equal(body.ports[0].name, 'wordradar');

  // Bearer token also works for scripts/curl.
  const bearerRes = await app1.inject({
    method: 'GET',
    url: '/api/ports',
    headers: { ...proxiedHeaders, authorization: 'Bearer owner-token-v1' },
  });
  assert.equal(bearerRes.statusCode, 200);
  assert.equal(bearerRes.headers['x-port-manager-auth'], 'bearer');

  await app1.close();

  // Simulated PM2 restart with SAME token: 90-day cookie still works at day 89.
  clock += 89 * 24 * 60 * 60 * 1000;
  const appRestarted = buildServer({
    host: '127.0.0.1',
    authMode: 'required',
    authToken: 'owner-token-v1',
    now: () => clock,
    fetchRegistry: async () => SAMPLE_REGISTRY,
    probePort: async () => true,
  });
  const day89 = await appRestarted.inject({
    method: 'GET',
    url: '/api/ports',
    headers: { host: 'localhost:4000', cookie: cookiePair },
  });
  assert.equal(day89.statusCode, 200);

  // Past 90 days -> expired -> rejected (401).
  clock += 2 * 24 * 60 * 60 * 1000;
  const day91 = await appRestarted.inject({
    method: 'GET',
    url: '/api/ports',
    headers: { host: 'localhost:4000', cookie: cookiePair },
  });
  assert.equal(day91.statusCode, 401);
  await appRestarted.close();

  // Token rotation immediately invalidates prior cookie even before expiry.
  clock = 1_750_000_010_000;
  const appRotated = buildServer({
    host: '127.0.0.1',
    authMode: 'required',
    authToken: 'owner-token-v2',
    now: () => clock,
    fetchRegistry: async () => SAMPLE_REGISTRY,
    probePort: async () => true,
  });
  const oldCookieRes = await appRotated.inject({
    method: 'GET',
    url: '/api/ports',
    headers: { host: 'localhost:4000', cookie: cookiePair },
  });
  assert.equal(oldCookieRes.statusCode, 401);
  await appRotated.close();
});

test('CSRF protection and login failure rate limiting (429)', async () => {
  const app = buildServer({
    host: '127.0.0.1',
    authMode: 'required',
    authToken: 'correct-token',
    loginRateLimitMax: 2,
    loginRateLimitWindowMs: 300_000,
    fetchRegistry: async () => SAMPLE_REGISTRY,
    probePort: async () => true,
  });

  // Cross-origin login rejected (403); non-JSON rejected (415).
  const crossOrigin = await app.inject({
    method: 'POST',
    url: '/api/login',
    headers: {
      host: 'ports.githsoft.com',
      origin: 'https://evil.example',
      'content-type': 'application/json',
    },
    payload: { token: 'correct-token' },
  });
  assert.equal(crossOrigin.statusCode, 403);

  const wrongCt = await app.inject({
    method: 'POST',
    url: '/api/login',
    headers: { host: 'localhost:4000', 'content-type': 'text/plain' },
    payload: 'token=correct-token',
  });
  assert.equal(wrongCt.statusCode, 415);

  // Two failed logins trigger 429 lockout on the 3rd attempt.
  for (let i = 0; i < 2; i += 1) {
    const fail = await app.inject({
      method: 'POST',
      url: '/api/login',
      headers: { host: 'localhost:4000', 'content-type': 'application/json' },
      payload: { token: 'wrong-token' },
    });
    assert.equal(fail.statusCode, 401);
  }
  const locked = await app.inject({
    method: 'POST',
    url: '/api/login',
    headers: { host: 'localhost:4000', 'content-type': 'application/json' },
    payload: { token: 'correct-token' },
  });
  assert.equal(locked.statusCode, 429);
  assert.ok(Number(locked.headers['retry-after']) >= 1);

  await app.close();
});

test('unrelated cookies do not trigger lockout while invalid pm_session cookies do', async () => {
  const app = buildServer({
    host: '127.0.0.1',
    authMode: 'required',
    authToken: 'correct-token',
    loginRateLimitMax: 2,
    loginRateLimitWindowMs: 300_000,
    fetchRegistry: async () => SAMPLE_REGISTRY,
    probePort: async () => true,
  });

  // Unrelated parent-domain cookies (e.g. cf_clearance) never consume lockout quota.
  for (let i = 0; i < 4; i += 1) {
    const res = await app.inject({
      method: 'GET',
      url: '/api/ports',
      headers: { host: 'localhost:4000', cookie: 'cf_clearance=abc123' },
    });
    assert.equal(res.statusCode, 401);
  }

  // Invalid pm_session cookies count toward lockout and trigger 429 on 3rd attempt.
  for (let i = 0; i < 2; i += 1) {
    const res = await app.inject({
      method: 'GET',
      url: '/api/ports',
      headers: { host: 'localhost:4000', cookie: 'pm_session=v1.9999999999.forged' },
    });
    assert.equal(res.statusCode, 401);
  }
  const locked = await app.inject({
    method: 'GET',
    url: '/api/ports',
    headers: { host: 'localhost:4000', cookie: 'pm_session=v1.9999999999.forged' },
  });
  assert.equal(locked.statusCode, 429);
  await app.close();
});

test('non-loopback bind host, publicFilter, and invalid authMode fail closed', async () => {
  assert.throws(
    () => buildServer({ authMode: 'require' }),
    /Invalid PORT_MANAGER_AUTH_MODE/
  );

  const unauthedLan = buildServer({
    host: '0.0.0.0',
    authMode: 'auto',
    fetchRegistry: async () => SAMPLE_REGISTRY,
    probePort: async () => true,
  });
  const blocked = await unauthedLan.inject({
    method: 'GET',
    url: '/api/ports',
    headers: { host: 'localhost:4000' },
  });
  assert.equal(blocked.statusCode, 403);
  await unauthedLan.close();

  const filteredLocal = buildServer({
    host: '127.0.0.1',
    authMode: 'auto',
    publicFilter: true,
    fetchRegistry: async () => SAMPLE_REGISTRY,
    probePort: async () => true,
    nodeId: 'secret-host',
  });
  const res = await filteredLocal.inject({
    method: 'GET',
    url: '/api/ports',
    headers: { host: 'localhost:4000' },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json().node_id, undefined);
  assert.equal(res.json().ports.length, 1);
  await filteredLocal.close();
});

test('single-flight TTL cache coalesces concurrent requests, rate limiter ignores spoofed headers, and 502 recovers cleanly', async () => {
  let fetchCount = 0;
  let shouldFail = false;
  let clock = 1_000;

  const app = buildServer({
    host: '127.0.0.1',
    authMode: 'required',
    authToken: 'tok',
    trustCfProxy: false,
    cacheTtlMs: 5_000,
    rateLimitMax: 3,
    rateLimitWindowMs: 60_000,
    now: () => clock,
    fetchRegistry: async () => {
      fetchCount += 1;
      await new Promise((r) => setTimeout(r, 15));
      if (shouldFail) {
        throw new Error('portctl failed');
      }
      return SAMPLE_REGISTRY;
    },
    probePort: async () => true,
  });

  const [r1, r2, r3] = await Promise.all([
    app.inject({
      method: 'GET',
      url: '/api/ports',
      headers: { host: 'localhost:4000', authorization: 'Bearer tok', 'cf-connecting-ip': '1.1.1.1' },
    }),
    app.inject({
      method: 'GET',
      url: '/api/ports',
      headers: { host: 'localhost:4000', authorization: 'Bearer tok', 'cf-connecting-ip': '2.2.2.2' },
    }),
    app.inject({
      method: 'GET',
      url: '/api/ports',
      headers: { host: 'localhost:4000', authorization: 'Bearer tok', 'cf-connecting-ip': '3.3.3.3' },
    }),
  ]);
  assert.equal(r1.statusCode, 200);
  assert.equal(r2.statusCode, 200);
  assert.equal(r3.statusCode, 200);
  assert.equal(fetchCount, 1);

  const r4 = await app.inject({
    method: 'GET',
    url: '/api/ports',
    headers: { host: 'localhost:4000', authorization: 'Bearer tok', 'cf-connecting-ip': '4.4.4.4' },
  });
  assert.equal(r4.statusCode, 429);
  assert.ok(Number(r4.headers['retry-after']) >= 1);

  clock += 61_000;
  shouldFail = true;
  const errRes = await app.inject({
    method: 'GET',
    url: '/api/ports',
    headers: { host: 'localhost:4000', authorization: 'Bearer tok' },
  });
  assert.equal(errRes.statusCode, 502);

  shouldFail = false;
  const recovered = await app.inject({
    method: 'GET',
    url: '/api/ports',
    headers: { host: 'localhost:4000', authorization: 'Bearer tok' },
  });
  assert.equal(recovered.statusCode, 200);
  assert.equal(fetchCount, 3);

  await app.close();
});
