import crypto from 'node:crypto';

export const EMPTY_BODY_HASH = '47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU';

// RFC 8410 ASN.1 DER prefix wrapping a raw 32-byte Ed25519 private seed into PKCS#8.
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');

// Allowed official Exness hostnames/suffixes for outbound signed requests (SSRF guard).
const ALLOWED_EXNESS_SUFFIXES = ['.exness.com', '.exness-api.com'];
const ALLOWED_EXNESS_EXACT = new Set(['api.exness.com', 'api.exness-api.com']);

export const EXNESS_ERROR_NAMES: Record<number, string> = {
  1: 'SYSTEM_RATE_LIMIT',
  2: 'SYSTEM_TEMPORARY_UNAVAILABLE',
  3: 'SYSTEM_INTERNAL_ERROR',
  1000: 'AUTH_INVALID_API_KEY',
  1001: 'AUTH_INVALID_SIGNATURE',
  1002: 'AUTH_PERMISSION_DENIED',
  1003: 'AUTH_RATE_LIMIT',
  2000: 'ACCOUNT_NOT_FOUND',
  2001: 'ACCOUNT_DISABLED',
  2002: 'ACCOUNT_CLOSE_ONLY',
  3000: 'REQUEST_INVALID',
  3001: 'REQUEST_INVALID_PARAMETERS',
  3002: 'REQUEST_INVALID_PRICE',
  3003: 'REQUEST_INVALID_TIMEFRAME',
  3004: 'REQUEST_INVALID_TIME_RANGE',
  3005: 'REQUEST_INVALID_COUNT',
  3006: 'REQUEST_INVALID_LIMIT',
  3007: 'REQUEST_INVALID_CURSOR',
  3008: 'REQUEST_INVALID_PRICE_TYPE',
  3009: 'REQUEST_INVALID_FILTER_COMBINATION',
  3010: 'REQUEST_UNSUPPORTED_MEDIA_TYPE',
  3011: 'REQUEST_METHOD_NOT_ALLOWED',
  3012: 'REQUEST_ORDER_NOT_FOUND',
  3013: 'REQUEST_POSITION_NOT_FOUND',
  3014: 'REQUEST_OPERATION_NOT_FOUND',
  3015: 'REQUEST_RATE_LIMIT',
  4000: 'MARKET_INSTRUMENT_NOT_FOUND',
  4001: 'MARKET_TRADE_DISABLED',
  4002: 'MARKET_CLOSE_ONLY',
  4003: 'MARKET_SESSION_CLOSED',
  4004: 'MARKET_NO_QUOTES',
  5000: 'TRADING_RULE_INVALID_VOLUME',
  5001: 'TRADING_RULE_VOLUME_TOO_SMALL',
  5002: 'TRADING_RULE_VOLUME_TOO_LARGE',
  5003: 'TRADING_RULE_INVALID_VOLUME_STEP',
  5004: 'TRADING_RULE_INVALID_REMAINING_VOLUME',
  5005: 'TRADING_RULE_INVALID_PRICE_LEVELS',
  5006: 'TRADING_RULE_INSUFFICIENT_MARGIN',
  5007: 'TRADING_RULE_MARGIN_LEVEL_TOO_LOW',
  5008: 'TRADING_RULE_OPERATION_RESTRICTED',
  5009: 'TRADING_RULE_TOO_MANY_PENDING_ORDERS',
  5010: 'TRADING_RULE_TOO_MANY_OPEN_POSITIONS',
  6000: 'EXECUTION_REQUOTE',
  6001: 'EXECUTION_REJECTED',
};

export interface ExnessCredentials {
  apiKey: string;
  secretKey: string; // 128-hex Exness signing key (32B seed + 32B pubkey) OR PKCS#8 PEM
  accountId: string;
  mainHost: string;
  altHost: string;
}

export interface SignedExnessHeaders {
  'EXN-API-KEY': string;
  'EXN-TIMESTAMP': string;
  'EXN-SIGN-VERSION': string;
  'EXN-DATA': string;
  'EXN-SIGN': string;
  'EXN-IDEMPOTENCY-KEY': string;
}

export interface ExnessSignedPayload {
  api_key: string;
  idempotency_key: string;
  timestamp: number;
  sign_version: 1;
  method: string;
  path: string;
  body_hash: string;
}

export function normalizeExnessHost(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .toLowerCase();
  // Strip accidental UI widget labels prepended during copy-paste (e.g. "mainapi.exness.com").
  if (cleaned === 'mainapi.exness.com') return 'api.exness.com';
  if (cleaned === 'alternativeapi.exness-api.com') return 'api.exness-api.com';
  return cleaned;
}

export function isAllowedExnessUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (ALLOWED_EXNESS_EXACT.has(host)) return parsed;
    if (ALLOWED_EXNESS_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function computeExnessBodyHash(bodyBytes: Buffer | string): string {
  const buf = typeof bodyBytes === 'string' ? Buffer.from(bodyBytes, 'utf8') : bodyBytes;
  return crypto.createHash('sha256').update(buf).digest('base64url');
}

export function importExnessPrivateKey(secretKey: string): crypto.KeyObject {
  const trimmed = secretKey.trim();
  if (!trimmed) {
    throw new Error('Exness signing key is empty.');
  }

  if (trimmed.includes('BEGIN PRIVATE KEY')) {
    return crypto.createPrivateKey({ key: trimmed, format: 'pem' });
  }

  // Official Exness 128-char hex format: first 32 bytes = Ed25519 seed, final 32 bytes = public key.
  if (/^[0-9a-fA-F]{128}$/.test(trimmed)) {
    const seed = Buffer.from(trimmed.slice(0, 64), 'hex');
    const pkcs8Der = Buffer.concat([ED25519_PKCS8_PREFIX, seed]);
    return crypto.createPrivateKey({ key: pkcs8Der, format: 'der', type: 'pkcs8' });
  }

  // Also allow raw 64-char hex Ed25519 seed.
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    const seed = Buffer.from(trimmed, 'hex');
    const pkcs8Der = Buffer.concat([ED25519_PKCS8_PREFIX, seed]);
    return crypto.createPrivateKey({ key: pkcs8Der, format: 'der', type: 'pkcs8' });
  }

  throw new Error(
    'Invalid Exness signing key format. Provide the 128-character hex signing key or an unencrypted PKCS#8 Ed25519 PEM private key.'
  );
}

export function extractExnessPublicKeyHex(secretKey: string): string | null {
  const trimmed = secretKey.trim();
  if (/^[0-9a-fA-F]{128}$/.test(trimmed)) {
    return trimmed.slice(64).toLowerCase();
  }
  return null;
}

export function buildSignedExnessHeaders(params: {
  apiKey: string;
  secretKey: string;
  method: string;
  pathWithQuery: string;
  bodyBytes?: Buffer | string;
  idempotencyKey?: string;
  timestampMs?: number;
}): { headers: SignedExnessHeaders; payload: ExnessSignedPayload; payloadBytes: Buffer } {
  const method = params.method.trim().toUpperCase();
  const path = params.pathWithQuery.startsWith('/') ? params.pathWithQuery : `/${params.pathWithQuery}`;
  const idempotencyKey = params.idempotencyKey ?? '';
  const timestamp = params.timestampMs ?? Date.now();
  const bodyBuf =
    params.bodyBytes === undefined
      ? Buffer.alloc(0)
      : typeof params.bodyBytes === 'string'
        ? Buffer.from(params.bodyBytes, 'utf8')
        : params.bodyBytes;
  const bodyHash = bodyBuf.length === 0 ? EMPTY_BODY_HASH : computeExnessBodyHash(bodyBuf);

  const payload: ExnessSignedPayload = {
    api_key: params.apiKey.trim(),
    idempotency_key: idempotencyKey,
    timestamp,
    sign_version: 1,
    method,
    path,
    body_hash: bodyHash,
  };

  const payloadBytes = Buffer.from(JSON.stringify(payload), 'utf8');
  const privateKey = importExnessPrivateKey(params.secretKey);
  const signature = crypto.sign(null, payloadBytes, privateKey);

  const headers: SignedExnessHeaders = {
    'EXN-API-KEY': payload.api_key,
    'EXN-TIMESTAMP': String(timestamp),
    'EXN-SIGN-VERSION': '1',
    'EXN-DATA': payloadBytes.toString('base64url'),
    'EXN-SIGN': signature.toString('base64url'),
    'EXN-IDEMPOTENCY-KEY': idempotencyKey,
  };

  return { headers, payload, payloadBytes };
}

export function validateIdempotencyKey(key: string): boolean {
  return /^[A-Za-z0-9._~-]{5,128}$/.test(key);
}

export function generateIdempotencyKey(prefix = 'ps'): string {
  return `${prefix}_${Date.now()}_${crypto.randomBytes(8).toString('hex')}`;
}

export function validateAccountId(accountId: string): boolean {
  return /^[0-9]{1,20}$/.test(accountId.trim());
}

export function formatExnessError(status: number, rawBody: string): {
  status: number;
  code: number | null;
  errorName: string | null;
  message: string;
} {
  try {
    const parsed = JSON.parse(rawBody) as { code?: number | string; error_message?: string; message?: string };
    const numericCode = typeof parsed.code === 'number' ? parsed.code : null;
    const errorName =
      parsed.error_message ||
      (numericCode !== null ? EXNESS_ERROR_NAMES[numericCode] ?? null : null);
    return {
      status,
      code: numericCode,
      errorName,
      message: parsed.error_message || parsed.message || `Exness API returned HTTP ${status}`,
    };
  } catch {
    return {
      status,
      code: null,
      errorName: null,
      message: rawBody.slice(0, 240) || `Exness API returned HTTP ${status}`,
    };
  }
}

// Per-account Access Point cache (discovery endpoint is rate-limited).
const accessPointCache = new Map<string, { url: string; discoveredAt: string; hostUsed: string }>();
const inFlightDiscovery = new Map<string, Promise<{
  ok: boolean;
  accessPoint: string | null;
  hostUsed: string | null;
  status: number;
  latencyMs: number;
  raw?: unknown;
  error?: { status: number; code: number | null; errorName: string | null; message: string };
}>>();

export function getCachedAccessPoint(accountId: string) {
  return accessPointCache.get(accountId) ?? null;
}

export function clearAccessPointCache(accountId?: string) {
  if (accountId) {
    accessPointCache.delete(accountId);
    inFlightDiscovery.delete(accountId);
  } else {
    accessPointCache.clear();
    inFlightDiscovery.clear();
  }
}

export async function exnessSignedFetch(params: {
  creds: ExnessCredentials;
  baseUrl: string;
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  pathWithQuery: string;
  body?: unknown;
  idempotencyKey?: string;
  timeoutMs?: number;
}): Promise<{
  ok: boolean;
  status: number;
  url: string;
  latencyMs: number;
  data: unknown;
  error?: { status: number; code: number | null; errorName: string | null; message: string };
}> {
  const fullUrl = `${params.baseUrl.replace(/\/+$/, '')}${params.pathWithQuery.startsWith('/') ? '' : '/'}${params.pathWithQuery}`;
  const safeUrl = isAllowedExnessUrl(fullUrl);
  if (!safeUrl) {
    throw new Error(`Blocked outbound host: only official *.exness.com and *.exness-api.com HTTPS hosts are permitted.`);
  }

  const bodyString = params.body !== undefined ? JSON.stringify(params.body) : '';
  const bodyBytes = bodyString ? Buffer.from(bodyString, 'utf8') : Buffer.alloc(0);

  const { headers } = buildSignedExnessHeaders({
    apiKey: params.creds.apiKey,
    secretKey: params.creds.secretKey,
    method: params.method,
    pathWithQuery: params.pathWithQuery,
    bodyBytes,
    idempotencyKey: params.idempotencyKey ?? '',
  });

  const reqHeaders: Record<string, string> = {
    ...headers,
    Accept: 'application/json',
  };
  if (bodyBytes.length > 0) {
    reqHeaders['Content-Type'] = 'application/json';
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 10_000);
  const start = Date.now();
  try {
    const resp = await fetch(safeUrl.toString(), {
      method: params.method,
      headers: reqHeaders,
      body: bodyBytes.length > 0 ? bodyBytes : undefined,
      signal: controller.signal,
    });
    const text = await resp.text();
    const latencyMs = Date.now() - start;
    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status,
        url: safeUrl.toString(),
        latencyMs,
        data: null,
        error: formatExnessError(resp.status, text),
      };
    }
    let data: unknown = text;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      // Keep plain text fallback
    }
    return {
      ok: true,
      status: resp.status,
      url: safeUrl.toString(),
      latencyMs,
      data,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function discoverAccessPoint(creds: ExnessCredentials): Promise<{
  ok: boolean;
  accessPoint: string | null;
  hostUsed: string | null;
  status: number;
  latencyMs: number;
  raw?: unknown;
  error?: { status: number; code: number | null; errorName: string | null; message: string };
}> {
  if (!validateAccountId(creds.accountId)) {
    throw new Error('Account ID must be an unsigned decimal integer (1–20 digits).');
  }
  const acct = creds.accountId.trim();
  const existing = inFlightDiscovery.get(acct);
  if (existing) return existing;

  const task = (async () => {
    const hosts = Array.from(
      new Set([normalizeExnessHost(creds.mainHost), normalizeExnessHost(creds.altHost)].filter(Boolean))
    );
    if (hosts.length === 0) {
      hosts.push('api.exness.com', 'api.exness-api.com');
    }

    const pathWithQuery = `/v1/trading/access-point?account_id=${encodeURIComponent(acct)}`;
    let lastError: any = null;
    let lastStatus = 0;
    let lastLatency = 0;

    for (const host of hosts) {
      const baseUrl = `https://${host}`;
      try {
        const res = await exnessSignedFetch({
          creds,
          baseUrl,
          method: 'GET',
          pathWithQuery,
        });
        lastStatus = res.status;
        lastLatency = res.latencyMs;
        if (res.ok && res.data && typeof res.data === 'object' && 'access_point' in res.data) {
          const ap = String((res.data as any).access_point).replace(/\/+$/, '');
          if (isAllowedExnessUrl(ap)) {
            accessPointCache.set(acct, {
              url: ap,
              discoveredAt: new Date().toISOString(),
              hostUsed: host,
            });
            return {
              ok: true,
              accessPoint: ap,
              hostUsed: host,
              status: res.status,
              latencyMs: res.latencyMs,
              raw: res.data,
            };
          }
        }
        lastError = res.error ?? {
          status: res.status,
          code: null,
          errorName: null,
          message: 'Unexpected Access Point response.',
        };
        if (res.status >= 400 && res.status < 500 && res.status !== 408) {
          break;
        }
      } catch (err: any) {
        lastError = {
          status: 0,
          code: null,
          errorName: 'NETWORK_ERROR',
          message: err?.message || `Failed to reach ${host}`,
        };
      }
    }

    return {
      ok: false,
      accessPoint: null,
      hostUsed: null,
      status: lastStatus,
      latencyMs: lastLatency,
      error: lastError,
    };
  })();

  inFlightDiscovery.set(acct, task);
  try {
    return await task;
  } finally {
    inFlightDiscovery.delete(acct);
  }
}

export async function ensureAccessPoint(creds: ExnessCredentials): Promise<string> {
  const cached = getCachedAccessPoint(creds.accountId.trim());
  if (cached) return cached.url;
  const discovered = await discoverAccessPoint(creds);
  if (discovered.ok && discovered.accessPoint) {
    return discovered.accessPoint;
  }
  throw new Error(discovered.error?.message || 'Unable to discover Exness Access Point.');
}
