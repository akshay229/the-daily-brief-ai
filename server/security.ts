import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export interface AdminAuthResult {
  ok: true;
}

export interface AdminAuthFailure {
  ok: false;
  statusCode: 401 | 503;
  code: 'ADMIN_KEY_NOT_CONFIGURED' | 'UNAUTHORIZED';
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

  return { ok: true };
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
