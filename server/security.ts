import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';

export const ADMIN_EMAIL = 'akshaykapoor328@gmail.com';
const GOOGLE_SECURETOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

export interface AdminAuthResult {
  ok: true;
  method?: 'admin_key' | 'firebase_id_token';
  email?: string;
}

export interface AdminAuthFailure {
  ok: false;
  statusCode: 401 | 403 | 503;
  code: 'ADMIN_KEY_NOT_CONFIGURED' | 'SCHEDULER_SECRET_NOT_CONFIGURED' | 'UNAUTHORIZED' | 'FORBIDDEN';
  error: string;
}

/**
 * Compares two strings in constant time using SHA-256 digests so key length
 * differences do not leak timing information or trigger RangeError.
 */
export function secureEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Extracts a Bearer token from an Authorization header without allowing
 * malformed schemes or whitespace-delimited extra segments.
 */
export function extractBearerToken(authHeader: unknown): string | undefined {
  if (typeof authHeader !== 'string') return undefined;
  const trimmed = authHeader.trim();
  const match = trimmed.match(/^Bearer\s+(\S+)$/i);
  if (!match) return undefined;
  return match[1];
}

/**
 * Validates an incoming admin API key against the server-side configured key.
 */
export function isValidAdminApiKey(
  providedKey: string | undefined,
  configuredKey: string | undefined
): boolean {
  if (typeof configuredKey !== 'string' || configuredKey.trim().length === 0) {
    return false;
  }
  if (typeof providedKey !== 'string' || providedKey.trim().length === 0) {
    return false;
  }
  return secureEqual(providedKey.trim(), configuredKey.trim());
}

/**
 * Enforces fail-closed administrator authentication on privileged endpoints.
 * If ADMIN_API_KEY is unset on the server, requests are rejected with 503 so
 * anonymous public users can never trigger generation.
 */
export function authorizeAdminRequest(
  headers: Record<string, unknown>,
  configuredKey: string | undefined = process.env.ADMIN_API_KEY
): AdminAuthResult | AdminAuthFailure {
  if (typeof configuredKey !== 'string' || configuredKey.trim().length === 0) {
    return {
      ok: false,
      statusCode: 503,
      code: 'ADMIN_KEY_NOT_CONFIGURED',
      error:
        'Edition generation is currently disabled because administrator access is not configured on the server.',
    };
  }

  const token = extractBearerToken(headers.authorization);
  if (!isValidAdminApiKey(token, configuredKey)) {
    return {
      ok: false,
      statusCode: 401,
      code: 'UNAUTHORIZED',
      error: 'Unauthorized. A valid administrator access key is required.',
    };
  }

  return { ok: true, method: 'admin_key' };
}

/**
 * Enforces fail-closed secret authentication on the scheduled morning draft endpoint.
 * Strictly requires Authorization: Bearer <SCHEDULER_SECRET> and never falls back to
 * anonymous access or public keys.
 */
export function authorizeSchedulerRequest(
  headers: Record<string, unknown>,
  configuredSecret: string | undefined = process.env.SCHEDULER_SECRET
): AdminAuthResult | AdminAuthFailure {
  if (typeof configuredSecret !== 'string' || configuredSecret.trim().length === 0) {
    return {
      ok: false,
      statusCode: 503,
      code: 'SCHEDULER_SECRET_NOT_CONFIGURED',
      error:
        'Scheduled draft generation is disabled because SCHEDULER_SECRET is not configured on the server.',
    };
  }

  const token = extractBearerToken(headers.authorization);
  if (!isValidAdminApiKey(token, configuredSecret)) {
    return {
      ok: false,
      statusCode: 401,
      code: 'UNAUTHORIZED',
      error: 'Unauthorized. A valid scheduler secret is required.',
    };
  }

  return { ok: true, method: 'admin_key' };
}

let cachedFirebaseProjectId: string | null | undefined;

export function getFirebaseProjectId(): string | null {
  if (cachedFirebaseProjectId !== undefined) return cachedFirebaseProjectId;
  const fromEnv = process.env.FIREBASE_PROJECT_ID?.trim();
  if (fromEnv) {
    cachedFirebaseProjectId = fromEnv;
    return cachedFirebaseProjectId;
  }
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { projectId?: unknown };
    cachedFirebaseProjectId =
      typeof parsed.projectId === 'string' && parsed.projectId.trim().length > 0
        ? parsed.projectId.trim()
        : null;
  } catch {
    cachedFirebaseProjectId = null;
  }
  return cachedFirebaseProjectId;
}

let cachedCerts: { certs: Record<string, string>; expiresAtMs: number } | null = null;

async function fetchGoogleSecureTokenCerts(nowMs: number): Promise<Record<string, string>> {
  if (cachedCerts && cachedCerts.expiresAtMs > nowMs) {
    return cachedCerts.certs;
  }
  const response = await fetch(GOOGLE_SECURETOKEN_CERTS_URL);
  if (!response.ok) {
    throw new Error(`Failed to fetch Google public token certificates (${response.status}).`);
  }
  const certs = (await response.json()) as Record<string, string>;
  const cacheControl = response.headers.get('cache-control') ?? '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlMs = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) * 1000 : 3600_000;
  cachedCerts = { certs, expiresAtMs: nowMs + ttlMs };
  return certs;
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> | null {
  try {
    const raw = Buffer.from(segment, 'base64url').toString('utf8');
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export interface VerifyFirebaseTokenOptions {
  projectId?: string | null;
  adminEmail?: string;
  nowMs?: number;
  getCertsFn?: (nowMs: number) => Promise<Record<string, string>>;
}

export type FirebaseTokenCheckResult =
  | { ok: true; email: string; uid: string }
  | { ok: false; statusCode: 401 | 403; code: 'UNAUTHORIZED' | 'FORBIDDEN'; error: string };

/**
 * Cryptographically verifies a Firebase Auth ID token (RS256) using Google's
 * public x509 certificates. Requires zero IAM roles and no service account key.
 */
export async function verifyFirebaseAdminIdToken(
  token: string,
  options?: VerifyFirebaseTokenOptions
): Promise<FirebaseTokenCheckResult> {
  const projectId = options && 'projectId' in options ? options.projectId : getFirebaseProjectId();
  const expectedEmail = (options?.adminEmail ?? ADMIN_EMAIL).toLowerCase();
  const nowMs = options?.nowMs ?? Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const getCerts = options?.getCertsFn ?? fetchGoogleSecureTokenCerts;

  if (!projectId) {
    return {
      ok: false,
      statusCode: 401,
      code: 'UNAUTHORIZED',
      error: 'Firebase project configuration is unavailable for token verification.',
    };
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    return {
      ok: false,
      statusCode: 401,
      code: 'UNAUTHORIZED',
      error: 'Malformed authentication token.',
    };
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson(headerB64);
  const payload = decodeBase64UrlJson(payloadB64);
  if (!header || !payload) {
    return {
      ok: false,
      statusCode: 401,
      code: 'UNAUTHORIZED',
      error: 'Invalid authentication token encoding.',
    };
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || header.kid.trim().length === 0) {
    return {
      ok: false,
      statusCode: 401,
      code: 'UNAUTHORIZED',
      error: 'Unsupported authentication token signature algorithm.',
    };
  }

  let certPem: string | undefined;
  try {
    const certs = await getCerts(nowMs);
    certPem = certs[header.kid];
  } catch {
    return {
      ok: false,
      statusCode: 401,
      code: 'UNAUTHORIZED',
      error: 'Could not verify authentication token certificates.',
    };
  }

  if (!certPem) {
    return {
      ok: false,
      statusCode: 401,
      code: 'UNAUTHORIZED',
      error: 'Authentication token signing key is not recognized.',
    };
  }

  let signatureValid = false;
  try {
    signatureValid = crypto.verify(
      'RSA-SHA256',
      Buffer.from(`${headerB64}.${payloadB64}`, 'utf8'),
      certPem,
      Buffer.from(sigB64, 'base64url')
    );
  } catch {
    signatureValid = false;
  }

  if (!signatureValid) {
    return {
      ok: false,
      statusCode: 401,
      code: 'UNAUTHORIZED',
      error: 'Authentication token signature verification failed.',
    };
  }

  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  const exp = typeof payload.exp === 'number' ? payload.exp : 0;
  const iat = typeof payload.iat === 'number' ? payload.iat : 0;
  const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';

  if (
    payload.aud !== projectId ||
    payload.iss !== expectedIssuer ||
    !sub ||
    exp <= nowSec ||
    iat > nowSec + 300
  ) {
    return {
      ok: false,
      statusCode: 401,
      code: 'UNAUTHORIZED',
      error: 'Authentication token is expired or does not match this application.',
    };
  }

  const email = typeof payload.email === 'string' ? payload.email.toLowerCase().trim() : '';
  const emailVerified = payload.email_verified === true;
  if (!emailVerified || email !== expectedEmail) {
    return {
      ok: false,
      statusCode: 403,
      code: 'FORBIDDEN',
      error: 'Administrator access is required to view or manage scheduled drafts.',
    };
  }

  return { ok: true, email, uid: sub };
}

export interface AuthorizeAdminOrTokenOptions {
  configuredAdminKey?: string;
  verifyIdTokenFn?: (token: string) => Promise<FirebaseTokenCheckResult>;
}

/**
 * Authorizes admin-only draft inspection endpoints using EITHER the server-side
 * ADMIN_API_KEY Bearer secret OR a verified Firebase ID token belonging to the
 * configured administrator Google account.
 */
export async function authorizeAdminOrTokenRequest(
  headers: Record<string, unknown>,
  options?: AuthorizeAdminOrTokenOptions
): Promise<AdminAuthResult | AdminAuthFailure> {
  const token = extractBearerToken(headers.authorization);
  if (!token) {
    return {
      ok: false,
      statusCode: 401,
      code: 'UNAUTHORIZED',
      error: 'Administrator authentication is required.',
    };
  }

  const configuredAdminKey =
    options && 'configuredAdminKey' in options
      ? options.configuredAdminKey
      : process.env.ADMIN_API_KEY;

  if (isValidAdminApiKey(token, configuredAdminKey)) {
    return { ok: true, method: 'admin_key' };
  }

  // If the caller sent a JWT (three dot-separated parts), verify it cryptographically as a Firebase ID token
  if (token.split('.').length === 3) {
    const verifyFn = options?.verifyIdTokenFn ?? ((t: string) => verifyFirebaseAdminIdToken(t));
    const check = await verifyFn(token);
    if (check.ok) {
      return { ok: true, method: 'firebase_id_token', email: check.email };
    }
    return {
      ok: false,
      statusCode: check.statusCode,
      code: check.code,
      error: check.error,
    };
  }

  return {
    ok: false,
    statusCode: 401,
    code: 'UNAUTHORIZED',
    error: 'Unauthorized. Sign in as the administrator account or provide a valid administrator key.',
  };
}

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  message?: string;
}

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

/**
 * Lightweight, zero-dependency in-memory fixed-window rate limiter keyed by client IP.
 * Suitable for single-instance deployment and brute-force throttling before auth checks.
 */
export function createRateLimiter(options: RateLimiterOptions) {
  const {
    windowMs,
    maxRequests,
    message = 'Too many requests. Please wait before trying again.',
  } = options;
  const buckets = new Map<string, RateLimitBucket>();

  const cleanupInterval = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets.entries()) {
      if (bucket.resetAt <= now) {
        buckets.delete(key);
      }
    }
  }, Math.max(windowMs, 60_000));
  cleanupInterval.unref?.();

  return function rateLimitMiddleware(
    req: Request,
    res: Response,
    next: NextFunction
  ): void {
    const now = Date.now();
    const clientKey = req.ip || req.socket.remoteAddress || 'unknown';
    const existing = buckets.get(clientKey);

    if (!existing || existing.resetAt <= now) {
      buckets.set(clientKey, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }

    if (existing.count >= maxRequests) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.status(429).json({
        error: message,
        code: 'RATE_LIMIT_EXCEEDED',
      });
      return;
    }

    existing.count += 1;
    next();
  };
}

/**
 * Applies baseline HTTP security headers compatible with Google Fonts,
 * the inline anti-flash theme script, and embedded preview iframes.
 */
export function applySecurityHeaders(isProduction: boolean) {
  return function securityHeadersMiddleware(
    _req: Request,
    res: Response,
    next: NextFunction
  ): void {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

    if (isProduction) {
      res.setHeader(
        'Strict-Transport-Security',
        'max-age=31536000; includeSubDomains'
      );
      res.setHeader(
        'Content-Security-Policy',
        [
          "default-src 'self'",
          "script-src 'self' 'unsafe-inline'",
          "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
          "font-src 'self' https://fonts.gstatic.com",
          "img-src 'self' data:",
          "connect-src 'self'",
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'self'",
        ].join('; ')
      );
    }

    next();
  };
}
