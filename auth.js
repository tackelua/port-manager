'use strict';

const crypto = require('node:crypto');
const net = require('node:net');

const DEFAULT_COOKIE_NAME = 'pm_session';
const DEFAULT_SESSION_MAX_AGE_SEC = 90 * 24 * 60 * 60; // 90 days (7,776,000s)
const MAX_COOKIE_HEADER_BYTES = 4_096;
const MAX_RATE_LIMIT_KEYS = 4_096;

const VALID_AUTH_MODES = new Set(['auto', 'required']);
const PROXY_HEADERS = [
  'cf-connecting-ip',
  'cf-ray',
  'x-forwarded-for',
  'forwarded',
  'x-real-ip',
  'true-client-ip',
  'x-forwarded-host',
  'x-forwarded-proto',
  'via',
];
const LOOPBACK_HOST_HEADER_RE = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;
const SESSION_VALUE_RE = /^v1\.(\d{10,12})\.([A-Za-z0-9_-]{43})$/;

function sha256(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest();
}

function timingSafeEqualString(a, b) {
  return crypto.timingSafeEqual(sha256(a), sha256(b));
}

function isLoopbackAddress(addr) {
  if (!addr || typeof addr !== 'string') {
    return false;
  }
  const normalized = addr.trim().toLowerCase();
  return (
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized === '::ffff:127.0.0.1' ||
    normalized === 'localhost'
  );
}

function isLoopbackHostHeader(hostHeader) {
  if (typeof hostHeader !== 'string') {
    return false;
  }
  const trimmed = hostHeader.trim();
  if (!LOOPBACK_HOST_HEADER_RE.test(trimmed)) {
    return false;
  }
  const portIdx = trimmed.lastIndexOf(':');
  if (portIdx > trimmed.lastIndexOf(']')) {
    const port = Number(trimmed.slice(portIdx + 1));
    return Number.isInteger(port) && port >= 1 && port <= 65535;
  }
  return true;
}

function isProxiedRequest(request, boundHost) {
  if (!isLoopbackAddress(boundHost)) {
    return true;
  }
  const headers = request.headers || {};
  for (const name of PROXY_HEADERS) {
    if (headers[name] !== undefined && String(headers[name]).trim() !== '') {
      return true;
    }
  }
  if (!isLoopbackHostHeader(headers.host)) {
    return true;
  }
  const remoteAddr = request.socket?.remoteAddress || request.ip || '';
  return !isLoopbackAddress(remoteAddr);
}

function isSecureRequest(request, proxied) {
  if (proxied || Boolean(request.socket?.encrypted)) {
    return true;
  }
  const proto = String(request.headers?.['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  return proto === 'https';
}

function extractClientKey(request, trustCfProxy) {
  const remoteAddr = String(request.socket?.remoteAddress || request.ip || 'unknown').trim();
  if (trustCfProxy && isLoopbackAddress(remoteAddr)) {
    const cfIp = request.headers?.['cf-connecting-ip'];
    if (typeof cfIp === 'string') {
      const candidate = cfIp.trim();
      if (candidate.length <= 64 && net.isIP(candidate) !== 0) {
        return candidate;
      }
    }
  }
  return remoteAddr.slice(0, 64) || 'unknown';
}

function createSlidingRateLimiter({ maxRequests, windowMs, now = () => Date.now() }) {
  const buckets = new Map();

  function pruneOldestIfFull(cutoff) {
    if (buckets.size < MAX_RATE_LIMIT_KEYS) {
      return;
    }
    for (const [k, stamps] of buckets) {
      const kept = stamps.filter((ts) => ts > cutoff);
      if (kept.length === 0) {
        buckets.delete(k);
      } else {
        buckets.set(k, kept);
      }
    }
    if (buckets.size >= MAX_RATE_LIMIT_KEYS) {
      const oldestKey = buckets.keys().next().value;
      buckets.delete(oldestKey);
    }
  }

  function isLimited(key) {
    const current = now();
    const cutoff = current - windowMs;
    const recent = (buckets.get(key) || []).filter((ts) => ts > cutoff);
    if (recent.length === 0) {
      buckets.delete(key);
      return { limited: false, retryAfterSec: 0 };
    }
    buckets.set(key, recent);
    if (recent.length >= maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((recent[0] + windowMs - current) / 1000));
      return { limited: true, retryAfterSec };
    }
    return { limited: false, retryAfterSec: 0 };
  }

  function record(key) {
    const current = now();
    const cutoff = current - windowMs;
    if (!buckets.has(key)) {
      pruneOldestIfFull(cutoff);
    }
    const recent = (buckets.get(key) || []).filter((ts) => ts > cutoff);
    recent.push(current);
    buckets.set(key, recent);
  }

  function consume(key) {
    const state = isLimited(key);
    if (state.limited) {
      return { allowed: false, retryAfterSec: state.retryAfterSec };
    }
    record(key);
    return { allowed: true, retryAfterSec: 0 };
  }

  return { isLimited, record, consume };
}

function checkSameOriginCsrf(request) {
  const headers = request.headers || {};
  const secFetchSite = String(headers['sec-fetch-site'] || '')
    .trim()
    .toLowerCase();
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
    return false;
  }

  const origin = headers.origin;
  if (origin !== undefined && String(origin).trim() !== '') {
    const host = String(headers.host || '').trim().toLowerCase();
    if (!host) {
      return false;
    }
    try {
      const parsed = new URL(String(origin).trim());
      if (parsed.host.toLowerCase() !== host) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

function isJsonContentType(request) {
  const ct = String(request.headers?.['content-type'] || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  return ct === 'application/json';
}

/**
 * Create a self-contained, zero-dependency single-owner auth helper.
 *
 * - Validates a single fixed access token (`authToken`) via timing-safe SHA-256 comparison.
 * - Issues stateless HMAC-SHA256 signed HttpOnly session cookies (`v1.<expSec>.<sig>`)
 *   lasting `sessionMaxAgeSec` (default: 90 days).
 * - Signing key is deterministically derived from `authToken` so PM2 restarts keep
 *   active 90-day sessions alive while rotating `authToken` immediately invalidates all cookies.
 */
function createSingleOwnerAuth({
  authMode = 'auto',
  authToken = '',
  cookieName = DEFAULT_COOKIE_NAME,
  domainPurpose = 'port-manager:cookie-v1',
  sessionMaxAgeSec = DEFAULT_SESSION_MAX_AGE_SEC,
  now = () => Date.now(),
} = {}) {
  const normalizedMode = String(authMode || 'auto').trim().toLowerCase();
  if (!VALID_AUTH_MODES.has(normalizedMode)) {
    throw new Error(
      `Invalid PORT_MANAGER_AUTH_MODE '${normalizedMode}': expected 'auto' or 'required'`
    );
  }
  const normalizedToken = String(authToken || '').trim();
  const signingKey = normalizedToken
    ? crypto.createHmac('sha256', normalizedToken).update(domainPurpose, 'utf8').digest()
    : null;

  function verifyToken(candidate) {
    if (!normalizedToken || typeof candidate !== 'string') {
      return false;
    }
    const trimmed = candidate.trim();
    return trimmed.length > 0 && trimmed.length <= 512 && timingSafeEqualString(trimmed, normalizedToken);
  }

  function verifyBearerHeader(authHeader) {
    if (!normalizedToken || typeof authHeader !== 'string') {
      return false;
    }
    const trimmed = authHeader.trim();
    if (!/^bearer\s+/i.test(trimmed)) {
      return false;
    }
    return verifyToken(trimmed.replace(/^bearer\s+/i, ''));
  }

  function createSessionValue() {
    if (!signingKey) {
      throw new Error('Cannot create session cookie without configured auth token');
    }
    const expSec = Math.floor(now() / 1000) + sessionMaxAgeSec;
    const payload = `v1.${expSec}`;
    const sig = crypto.createHmac('sha256', signingKey).update(payload, 'ascii').digest('base64url');
    return `${payload}.${sig}`;
  }

  function verifySessionValue(rawValue) {
    if (!signingKey || typeof rawValue !== 'string') {
      return false;
    }
    const match = SESSION_VALUE_RE.exec(rawValue.trim());
    if (!match) {
      return false;
    }
    const expSec = Number(match[1]);
    const nowSec = Math.floor(now() / 1000);
    if (
      !Number.isSafeInteger(expSec) ||
      nowSec >= expSec ||
      expSec > nowSec + sessionMaxAgeSec + 60
    ) {
      return false;
    }
    const expectedSig = crypto
      .createHmac('sha256', signingKey)
      .update(`v1.${match[1]}`, 'ascii')
      .digest('base64url');
    const a = Buffer.from(match[2], 'ascii');
    const b = Buffer.from(expectedSig, 'ascii');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  function verifyCookieHeader(cookieHeader) {
    if (!signingKey || typeof cookieHeader !== 'string' || cookieHeader.length > MAX_COOKIE_HEADER_BYTES) {
      return false;
    }
    for (const pair of cookieHeader.split(';')) {
      const eq = pair.indexOf('=');
      if (eq < 0) {
        continue;
      }
      if (pair.slice(0, eq).trim() !== cookieName) {
        continue;
      }
      if (verifySessionValue(pair.slice(eq + 1))) {
        return true;
      }
    }
    return false;
  }

  function buildSetCookieHeader(secure) {
    const value = createSessionValue();
    const parts = [
      `${cookieName}=${value}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${sessionMaxAgeSec}`,
    ];
    if (secure) {
      parts.push('Secure');
    }
    return parts.join('; ');
  }

  function buildClearCookieHeader(secure) {
    const parts = [
      `${cookieName}=`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      'Max-Age=0',
      'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    ];
    if (secure) {
      parts.push('Secure');
    }
    return parts.join('; ');
  }

  function authenticateRequest(request) {
    if (verifyCookieHeader(request.headers?.cookie)) {
      return { ok: true, method: 'session' };
    }
    if (verifyBearerHeader(request.headers?.authorization)) {
      return { ok: true, method: 'bearer' };
    }
    return { ok: false, method: null };
  }

  return {
    authMode: normalizedMode,
    hasToken: normalizedToken.length > 0,
    cookieName,
    sessionMaxAgeSec,
    verifyToken,
    verifyBearerHeader,
    createSessionValue,
    verifySessionValue,
    verifyCookieHeader,
    buildSetCookieHeader,
    buildClearCookieHeader,
    authenticateRequest,
  };
}

module.exports = {
  DEFAULT_COOKIE_NAME,
  DEFAULT_SESSION_MAX_AGE_SEC,
  checkSameOriginCsrf,
  createSingleOwnerAuth,
  createSlidingRateLimiter,
  extractClientKey,
  isJsonContentType,
  isLoopbackAddress,
  isLoopbackHostHeader,
  isProxiedRequest,
  isSecureRequest,
  timingSafeEqualString,
};
