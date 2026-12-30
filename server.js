'use strict';

const { execFile } = require('node:child_process');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');

const Fastify = require('fastify');
const fastifyStatic = require('@fastify/static');

const {
  DEFAULT_SESSION_MAX_AGE_SEC,
  checkSameOriginCsrf,
  createSingleOwnerAuth,
  createSlidingRateLimiter,
  extractClientKey,
  isJsonContentType,
  isProxiedRequest,
  isSecureRequest,
} = require('./auth');

const execFileAsync = promisify(execFile);

const DEFAULT_HOST = '127.0.0.1';
const DEFAULT_PORT = 4000;
const DEFAULT_CACHE_TTL_MS = 5_000;
const DEFAULT_PROBE_TIMEOUT_MS = 150;
const DEFAULT_PROBE_CONCURRENCY = 16;
const DEFAULT_API_RATE_LIMIT_MAX = 30;
const DEFAULT_API_RATE_LIMIT_WINDOW_MS = 60_000;
const DEFAULT_LOGIN_RATE_LIMIT_MAX = 10;
const DEFAULT_LOGIN_RATE_LIMIT_WINDOW_MS = 5 * 60 * 1_000;
const PORTCTL_TIMEOUT_MS = 2_000;

const PUBLIC_SHELL_PATHS = new Set(['/', '/index.html', '/app.js', '/styles.css']);

function probeSingleHost(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (ok) => {
      if (settled) {
        return;
      }
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

async function probeTcpPort(port, timeoutMs = DEFAULT_PROBE_TIMEOUT_MS) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return false;
  }
  if (await probeSingleHost('127.0.0.1', port, timeoutMs)) {
    return true;
  }
  return probeSingleHost('::1', port, timeoutMs);
}

async function mapWithConcurrency(items, concurrency, fn) {
  const results = new Array(items.length);
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await fn(items[idx], idx);
    }
  }

  const workerCount = Math.min(Math.max(1, concurrency), Math.max(1, items.length));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

async function defaultFetchRegistry(portctlBin) {
  const { stdout } = await execFileAsync(portctlBin, ['list', '--json'], {
    timeout: PORTCTL_TIMEOUT_MS,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
  });
  const parsed = JSON.parse(stdout);
  if (!Array.isArray(parsed)) {
    throw new Error('Unexpected output from portctl list --json (expected JSON array)');
  }
  return parsed;
}

function parsePositiveInt(raw, fallback) {
  const n = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function parseBoolEnv(raw) {
  return ['1', 'true', 'yes'].includes(String(raw ?? '').trim().toLowerCase());
}

function pathnameOf(rawUrl) {
  const q = rawUrl.indexOf('?');
  return q >= 0 ? rawUrl.slice(0, q) : rawUrl;
}

function buildServer(options = {}) {
  const host = options.host ?? process.env.HOST ?? DEFAULT_HOST;
  const portctlBin = options.portctlBin ?? process.env.PORTCTL_BIN ?? 'portctl';
  const now = options.now ?? (() => Date.now());

  const sessionMaxAgeSec =
    options.sessionMaxAgeSec ??
    parsePositiveInt(process.env.PORT_MANAGER_SESSION_MAX_AGE_SEC, DEFAULT_SESSION_MAX_AGE_SEC);

  const auth = createSingleOwnerAuth({
    authMode: options.authMode ?? process.env.PORT_MANAGER_AUTH_MODE ?? 'auto',
    authToken: options.authToken ?? process.env.PORT_MANAGER_AUTH_TOKEN ?? '',
    sessionMaxAgeSec,
    now,
  });

  const trustCfProxy =
    options.trustCfProxy ?? parseBoolEnv(process.env.PORT_MANAGER_TRUST_CF_PROXY);
  const publicFilter =
    options.publicFilter ?? parseBoolEnv(process.env.PORT_MANAGER_PUBLIC_FILTER);
  const cacheTtlMs =
    options.cacheTtlMs ??
    parsePositiveInt(process.env.PORT_MANAGER_CACHE_TTL_MS, DEFAULT_CACHE_TTL_MS);
  const probeTimeoutMs =
    options.probeTimeoutMs ??
    parsePositiveInt(process.env.PORT_MANAGER_PROBE_TIMEOUT_MS, DEFAULT_PROBE_TIMEOUT_MS);
  const probeConcurrency =
    options.probeConcurrency ??
    parsePositiveInt(process.env.PORT_MANAGER_PROBE_CONCURRENCY, DEFAULT_PROBE_CONCURRENCY);
  const apiRateLimitMax =
    options.rateLimitMax ??
    parsePositiveInt(process.env.PORT_MANAGER_RATE_LIMIT_MAX, DEFAULT_API_RATE_LIMIT_MAX);
  const apiRateLimitWindowMs =
    options.rateLimitWindowMs ??
    parsePositiveInt(
      process.env.PORT_MANAGER_RATE_LIMIT_WINDOW_MS,
      DEFAULT_API_RATE_LIMIT_WINDOW_MS
    );
  const loginRateLimitMax =
    options.loginRateLimitMax ??
    parsePositiveInt(
      process.env.PORT_MANAGER_LOGIN_RATE_LIMIT_MAX,
      DEFAULT_LOGIN_RATE_LIMIT_MAX
    );
  const loginRateLimitWindowMs =
    options.loginRateLimitWindowMs ??
    parsePositiveInt(
      process.env.PORT_MANAGER_LOGIN_RATE_LIMIT_WINDOW_MS,
      DEFAULT_LOGIN_RATE_LIMIT_WINDOW_MS
    );
  const nodeId = options.nodeId ?? process.env.PORTCTL_NODE_ID ?? os.hostname();

  const fetchRegistry = options.fetchRegistry ?? (() => defaultFetchRegistry(portctlBin));
  const probePort = options.probePort ?? ((port) => probeTcpPort(port, probeTimeoutMs));

  const fastify = Fastify({ logger: false });
  const apiLimiter = createSlidingRateLimiter({
    maxRequests: apiRateLimitMax,
    windowMs: apiRateLimitWindowMs,
    now,
  });
  const loginFailureLimiter = createSlidingRateLimiter({
    maxRequests: loginRateLimitMax,
    windowMs: loginRateLimitWindowMs,
    now,
  });

  // Security headers on all responses.
  fastify.addHook('onSend', async (request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'"
    );
    const reqPath = pathnameOf(request.url);
    if (reqPath.startsWith('/api/') || reqPath === '/' || reqPath === '/index.html') {
      reply.header('Cache-Control', 'no-store');
    } else if (
      reply.statusCode === 200 &&
      PUBLIC_SHELL_PATHS.has(reqPath) &&
      request.url.includes('?v=')
    ) {
      reply.header('Cache-Control', 'public, max-age=31536000, immutable');
    } else if (reply.statusCode >= 400) {
      reply.header('Cache-Control', 'no-store');
    } else {
      reply.header('Cache-Control', 'no-cache, must-revalidate');
    }
    return payload;
  });

  // Fail-closed authentication middleware.
  fastify.addHook('onRequest', async (request, reply) => {
    const proxied = isProxiedRequest(request, host);
    const authRequired = auth.authMode === 'required' || proxied;
    const reqPath = pathnameOf(request.url);

    request.pmProxied = proxied;
    request.pmAuthMethod = null;

    if (!authRequired) {
      if (auth.hasToken) {
        const res = auth.authenticateRequest(request);
        if (res.ok) {
          request.pmAuthMethod = res.method;
        }
      }
      return;
    }

    if (!auth.hasToken) {
      reply.code(403).send({
        error:
          'Authentication required for remote or proxied access; configure PORT_MANAGER_AUTH_TOKEN.',
      });
      return reply;
    }

    // Login route runs its own CSRF + rate-limit checks.
    if (request.method === 'POST' && reqPath === '/api/login') {
      return;
    }

    // Static shell contains zero registry data; allow GET/HEAD so browser can render the token unlock modal.
    if ((request.method === 'GET' || request.method === 'HEAD') && PUBLIC_SHELL_PATHS.has(reqPath)) {
      return;
    }

    const clientKey = extractClientKey(request, trustCfProxy);
    const lockout = loginFailureLimiter.isLimited(clientKey);
    if (lockout.limited) {
      reply.header('Retry-After', String(lockout.retryAfterSec));
      reply.code(429).send({ error: 'Too many authentication attempts' });
      return reply;
    }

    const result = auth.authenticateRequest(request);
    if (result.ok) {
      request.pmAuthMethod = result.method;
      return;
    }

    const hasAuthCookie =
      typeof request.headers.cookie === 'string' &&
      request.headers.cookie.includes(`${auth.cookieName}=`);
    if (request.headers.authorization || hasAuthCookie) {
      loginFailureLimiter.record(clientKey);
    }
    reply.code(401).send({ error: 'Authentication required' });
    return reply;
  });

  fastify.register(fastifyStatic, {
    root: path.join(__dirname, 'dashboard'),
    prefix: '/',
  });

  fastify.post('/api/login', { bodyLimit: 4096 }, async (request, reply) => {
    if (!isJsonContentType(request)) {
      return reply.code(415).send({ error: 'Content-Type must be application/json' });
    }
    if (!checkSameOriginCsrf(request)) {
      return reply.code(403).send({ error: 'Cross-origin request rejected' });
    }
    if (!auth.hasToken) {
      return reply
        .code(request.pmProxied || auth.authMode === 'required' ? 403 : 400)
        .send({ error: 'Authentication token is not configured' });
    }

    const clientKey = extractClientKey(request, trustCfProxy);
    const lockout = loginFailureLimiter.isLimited(clientKey);
    if (lockout.limited) {
      reply.header('Retry-After', String(lockout.retryAfterSec));
      return reply.code(429).send({ error: 'Too many authentication attempts' });
    }

    const token = request.body && typeof request.body === 'object' ? request.body.token : null;
    if (!auth.verifyToken(token)) {
      loginFailureLimiter.record(clientKey);
      return reply.code(401).send({ error: 'Invalid token' });
    }

    const secure = isSecureRequest(request, request.pmProxied);
    reply.header('Set-Cookie', auth.buildSetCookieHeader(secure));
    return { ok: true, session_max_age_sec: auth.sessionMaxAgeSec };
  });

  let cachedSnapshot = null;
  let cachedAt = 0;
  let inflightRefresh = null;

  async function getSnapshot() {
    const current = now();
    if (cachedSnapshot && current - cachedAt < cacheTtlMs) {
      return cachedSnapshot;
    }
    if (!inflightRefresh) {
      inflightRefresh = (async () => {
        const items = await fetchRegistry();
        const probed = await mapWithConcurrency(items, probeConcurrency, async (item) => {
          const online = await probePort(item.port);
          // Data minimization: never expose host PID, command, or OS user.
          return {
            name: String(item.name || ''),
            port: Number(item.port),
            github: item.repo || 'Local Only',
            tunnel: item.tunnel || null,
            scope: item.scope || 'canonical-global',
            type: item.type || 'custom',
            status: online ? 'online' : 'offline',
          };
        });
        probed.sort((a, b) => a.port - b.port || a.name.localeCompare(b.name));
        cachedSnapshot = {
          version: '2.0.0',
          node_id: nodeId,
          ports: probed,
        };
        cachedAt = now();
        return cachedSnapshot;
      })().finally(() => {
        inflightRefresh = null;
      });
    }
    return inflightRefresh;
  }

  fastify.get('/api/health', async () => ({ status: 'ok' }));

  fastify.get('/api/ports', async (request, reply) => {
    const clientKey = extractClientKey(request, trustCfProxy);
    const limit = apiLimiter.consume(clientKey);
    if (!limit.allowed) {
      reply.header('Retry-After', String(limit.retryAfterSec));
      return reply.code(429).send({ error: 'Too many requests' });
    }

    if (request.pmAuthMethod) {
      reply.header('X-Port-Manager-Auth', request.pmAuthMethod);
    }

    try {
      const snapshot = await getSnapshot();
      const hideLocalInfra = request.pmProxied || publicFilter;
      const ports = hideLocalInfra
        ? snapshot.ports.filter((item) => item.scope !== 'machine-local')
        : snapshot.ports;

      return {
        version: snapshot.version,
        node_id: hideLocalInfra ? undefined : snapshot.node_id,
        ports,
      };
    } catch (err) {
      return reply.code(502).send({
        error: 'Failed to query portctl registry',
        detail: process.env.NODE_ENV === 'development' ? err.message : undefined,
      });
    }
  });

  return fastify;
}

if (require.main === module) {
  const host = process.env.HOST || DEFAULT_HOST;
  const port = parsePositiveInt(process.env.PORT, DEFAULT_PORT);
  const server = buildServer({ host });

  server
    .listen({ port, host })
    .then(() => {
      console.log(`Port Manager Dashboard running at http://${host}:${port}`);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

module.exports = {
  buildServer,
  probeTcpPort,
};
