import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  buildInsufficientFreshStoriesMessage,
  filterFreshArticles,
  filterQualityArticles,
  resolveFreshnessWindowHours,
} from './server/editorial.ts';
import { clusterArticlesByEvent } from './server/events.ts';
import { GenerationError, generateEditionFromArticles } from './server/generator.ts';
import { filterRecentDuplicateArticles, sanitizeContentHistory } from './server/history.ts';
import { validateEditionForPublish } from './server/publish.ts';
import { collectNewsFromSources } from './server/rss.ts';
import {
  applySecurityHeaders,
  authorizeAdminRequest,
  createRateLimiter,
} from './server/security.ts';
import { loadConfiguredSources, resolveSelectedSources } from './server/sources.ts';
import type { CollectedArticle, FeedCollectionResult, FeedFetchDiagnostic } from './server/types.ts';
import { filterAiTechArticles } from './server/topic.ts';

const PORT = Number(process.env.PORT ?? 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Lightweight in-memory guard to prevent accidental burst calls against API quotas
const GENERATION_COOLDOWN_MS = 10_000;
const REQUEST_BODY_LIMIT = '64kb';

export interface BuildAppOptions {
  isProduction?: boolean;
  adminApiKey?: string;
  trustProxy?: boolean;
  apiRateLimitMax?: number;
  generationRateLimitMax?: number;
  collectNewsFn?: typeof collectNewsFromSources;
  generateEditionFn?: typeof generateEditionFromArticles;
}

export function buildApp(options?: BuildAppOptions) {
  const prodMode = options?.isProduction ?? isProduction;
  const collectNews = options?.collectNewsFn ?? collectNewsFromSources;
  const generateEdition = options?.generateEditionFn ?? generateEditionFromArticles;
  const trustProxy = options?.trustProxy ?? (prodMode || process.env.TRUST_PROXY === 'true');

  let isGenerating = false;
  let lastGenerationAt = 0;

  const app = express();
  app.disable('x-powered-by');
  if (trustProxy) {
    app.set('trust proxy', 1);
  }

  app.use(applySecurityHeaders(prodMode));
  app.use(
    '/api',
    createRateLimiter({
      windowMs: 60_000,
      maxRequests: options?.apiRateLimitMax ?? 60,
      message: 'Too many requests. Please slow down and try again shortly.',
    })
  );
  app.use(express.json({ limit: REQUEST_BODY_LIMIT }));

  // Minimal public health endpoint without exposing secret/config details
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok' });
  });

  // Public source listing exposes only reader-facing metadata (no feed URLs or secret status)
  app.get('/api/sources', (_req: Request, res: Response) => {
    const sources = loadConfiguredSources().map((s) => ({
      id: s.id,
      publisher: s.publisher,
      name: s.name,
      category: s.category,
      enabled: s.enabled,
      licenseNote: s.licenseNote,
    }));
    res.json({ sources });
  });

  const generationRateLimiter = createRateLimiter({
    windowMs: 15 * 60_000,
    maxRequests: options?.generationRateLimitMax ?? 10,
    message: 'Too many edition generation attempts. Please try again later.',
  });

  app.post('/api/editions/generate', generationRateLimiter, async (req: Request, res: Response) => {
    // Fail-closed admin authentication before any RSS collection or Gemini API call
    const configuredAdminKey =
      options && 'adminApiKey' in options ? options.adminApiKey : process.env.ADMIN_API_KEY;
    const auth = authorizeAdminRequest(req.headers, configuredAdminKey);
    if (!auth.ok) {
      res.status(auth.statusCode).json({
        error: auth.error,
        code: auth.code,
      });
      return;
    }

    if (isGenerating) {
      res.status(409).json({
        error: 'An edition is already being generated. Please wait for it to complete.',
        code: 'GENERATION_IN_PROGRESS',
      });
      return;
    }

    const elapsed = Date.now() - lastGenerationAt;
    if (lastGenerationAt > 0 && elapsed < GENERATION_COOLDOWN_MS) {
      const waitSeconds = Math.ceil((GENERATION_COOLDOWN_MS - elapsed) / 1000);
      res.status(429).json({
        error: `Please wait ${waitSeconds}s before generating another edition.`,
        code: 'COOLDOWN_ACTIVE',
      });
      return;
    }

    const allSources = loadConfiguredSources();

    // Strictly validate sourceIds against configured allowlist; never fall back to all feeds
    const requestedIds = (req.body as { sourceIds?: unknown } | undefined)?.sourceIds;
    const selection = resolveSelectedSources(allSources, requestedIds);
    if (!selection.ok) {
      res.status(selection.statusCode).json({
        error: selection.error,
        code: selection.code,
      });
      return;
    }
    const selectedSources = selection.sources;

    // Sanitize client-provided history strictly for repetition avoidance (never trusted as news data)
    const rawBody = req.body as
      | { contentHistory?: unknown; allowExtendedFreshness?: unknown }
      | undefined;

    if (
      rawBody?.allowExtendedFreshness !== undefined &&
      typeof rawBody.allowExtendedFreshness !== 'boolean'
    ) {
      res.status(400).json({
        error: 'allowExtendedFreshness must be a boolean value when provided.',
        code: 'INVALID_FRESHNESS_OPTION',
      });
      return;
    }

    const allowExtendedFreshness = rawBody?.allowExtendedFreshness === true;
    const freshnessWindowHours = resolveFreshnessWindowHours(allowExtendedFreshness);
    const contentHistory = sanitizeContentHistory(rawBody?.contentHistory);

    const countFallback48hEligible = (articles: CollectedArticle[], nowMs: number): number => {
      if (allowExtendedFreshness) return 0;
      const fbFresh = filterFreshArticles(articles, nowMs, { allowExtendedFreshness: true });
      const fbTech = filterAiTechArticles(fbFresh.eligibleArticles);
      const fbQuality = filterQualityArticles(fbTech.relevantArticles);
      const fbUnique = clusterArticlesByEvent(fbQuality.qualifiedArticles);
      const fbAfterHistory = filterRecentDuplicateArticles(
        fbUnique.representatives,
        contentHistory,
        nowMs
      );
      return fbAfterHistory.freshArticles.length;
    };

    isGenerating = true;
    try {
      const nowMs = Date.now();
      const collection: FeedCollectionResult = await collectNews(selectedSources);
      const safeDiagnostics = collection.diagnostics.map((d: FeedFetchDiagnostic) => ({
        name: d.name,
        succeeded: d.succeeded,
        itemCount: d.itemCount,
        error: d.error,
      }));

      if (collection.articles.length < 3) {
        res.status(422).json({
          error: buildInsufficientFreshStoriesMessage({
            eligibleCount: collection.articles.length,
            freshnessWindowHours,
            stage: 'collected',
          }),
          code: 'INSUFFICIENT_ARTICLES',
          freshnessWindowHours,
          eligibleCount: collection.articles.length,
          diagnostics: safeDiagnostics,
          duplicatesRemoved: collection.duplicatesRemoved,
        });
        return;
      }

      // Enforce original publisher timestamp freshness (strict 24h default; 48h ONLY if admin-approved)
      const freshResult = filterFreshArticles(collection.articles, nowMs, {
        allowExtendedFreshness,
      });
      if (freshResult.eligibleArticles.length < 3) {
        const fallback48hEligibleCount = countFallback48hEligible(collection.articles, nowMs);
        res.status(422).json({
          error: buildInsufficientFreshStoriesMessage({
            eligibleCount: freshResult.eligibleArticles.length,
            freshnessWindowHours,
            stage: 'fresh',
            excludedTooOldCount: freshResult.excludedTooOldCount,
            excludedFutureCount: freshResult.excludedFutureCount,
            excludedMissingDateCount: freshResult.excludedMissingDateCount,
            fallback48hEligibleCount,
          }),
          code: 'INSUFFICIENT_FRESH_ARTICLES',
          freshnessWindowHours,
          eligibleCount: freshResult.eligibleArticles.length,
          fallback48hEligibleCount,
          excludedTooOldCount: freshResult.excludedTooOldCount,
          excludedFutureCount: freshResult.excludedFutureCount,
          excludedMissingDateCount: freshResult.excludedMissingDateCount,
          diagnostics: safeDiagnostics,
          duplicatesRemoved: collection.duplicatesRemoved,
        });
        return;
      }

      const { relevantArticles, offTopicSkippedCount } = filterAiTechArticles(
        freshResult.eligibleArticles
      );

      if (relevantArticles.length < 3) {
        const fallback48hEligibleCount = countFallback48hEligible(collection.articles, nowMs);
        res.status(422).json({
          error: buildInsufficientFreshStoriesMessage({
            eligibleCount: relevantArticles.length,
            freshnessWindowHours,
            stage: 'tech',
            excludedTooOldCount: freshResult.excludedTooOldCount,
            excludedFutureCount: freshResult.excludedFutureCount,
            excludedMissingDateCount: freshResult.excludedMissingDateCount,
            offTopicSkippedCount,
            fallback48hEligibleCount,
          }),
          code: 'INSUFFICIENT_TECH_ARTICLES',
          freshnessWindowHours,
          eligibleCount: relevantArticles.length,
          fallback48hEligibleCount,
          excludedTooOldCount: freshResult.excludedTooOldCount,
          excludedFutureCount: freshResult.excludedFutureCount,
          excludedMissingDateCount: freshResult.excludedMissingDateCount,
          diagnostics: safeDiagnostics,
          duplicatesRemoved: collection.duplicatesRemoved,
          offTopicSkippedCount,
        });
        return;
      }

      const {
        qualifiedArticles,
        lowValueSkippedCount,
        skippedReasons: qualitySkippedReasons,
      } = filterQualityArticles(relevantArticles);

      if (qualifiedArticles.length < 3) {
        const fallback48hEligibleCount = countFallback48hEligible(collection.articles, nowMs);
        res.status(422).json({
          error: buildInsufficientFreshStoriesMessage({
            eligibleCount: qualifiedArticles.length,
            freshnessWindowHours,
            stage: 'quality',
            excludedTooOldCount: freshResult.excludedTooOldCount,
            excludedFutureCount: freshResult.excludedFutureCount,
            excludedMissingDateCount: freshResult.excludedMissingDateCount,
            offTopicSkippedCount,
            lowValueSkippedCount,
            fallback48hEligibleCount,
          }),
          code: 'INSUFFICIENT_QUALITY_ARTICLES',
          freshnessWindowHours,
          eligibleCount: qualifiedArticles.length,
          fallback48hEligibleCount,
          excludedTooOldCount: freshResult.excludedTooOldCount,
          excludedFutureCount: freshResult.excludedFutureCount,
          excludedMissingDateCount: freshResult.excludedMissingDateCount,
          offTopicSkippedCount,
          lowValueSkippedCount,
          qualitySkippedReasons,
          diagnostics: safeDiagnostics,
          duplicatesRemoved: collection.duplicatesRemoved,
        });
        return;
      }

      const { representatives: uniqueEventArticles, eventsMergedCount } =
        clusterArticlesByEvent(qualifiedArticles);

      if (uniqueEventArticles.length < 3) {
        const fallback48hEligibleCount = countFallback48hEligible(collection.articles, nowMs);
        res.status(422).json({
          error: buildInsufficientFreshStoriesMessage({
            eligibleCount: uniqueEventArticles.length,
            freshnessWindowHours,
            stage: 'unique_events',
            excludedTooOldCount: freshResult.excludedTooOldCount,
            excludedFutureCount: freshResult.excludedFutureCount,
            excludedMissingDateCount: freshResult.excludedMissingDateCount,
            offTopicSkippedCount,
            lowValueSkippedCount,
            eventsMergedCount,
            fallback48hEligibleCount,
          }),
          code: 'INSUFFICIENT_UNIQUE_EVENTS',
          freshnessWindowHours,
          eligibleCount: uniqueEventArticles.length,
          fallback48hEligibleCount,
          excludedTooOldCount: freshResult.excludedTooOldCount,
          excludedFutureCount: freshResult.excludedFutureCount,
          excludedMissingDateCount: freshResult.excludedMissingDateCount,
          diagnostics: safeDiagnostics,
          duplicatesRemoved: collection.duplicatesRemoved,
          offTopicSkippedCount,
          lowValueSkippedCount,
          eventsMergedCount,
        });
        return;
      }

      const { freshArticles, skippedCount: historySkippedCount } =
        filterRecentDuplicateArticles(uniqueEventArticles, contentHistory, nowMs);

      if (freshArticles.length < 3) {
        const fallback48hEligibleCount = countFallback48hEligible(collection.articles, nowMs);
        res.status(422).json({
          error: buildInsufficientFreshStoriesMessage({
            eligibleCount: freshArticles.length,
            freshnessWindowHours,
            stage: 'after_history',
            excludedTooOldCount: freshResult.excludedTooOldCount,
            excludedFutureCount: freshResult.excludedFutureCount,
            excludedMissingDateCount: freshResult.excludedMissingDateCount,
            offTopicSkippedCount,
            lowValueSkippedCount,
            eventsMergedCount,
            historySkippedCount,
            fallback48hEligibleCount,
          }),
          code: 'INSUFFICIENT_UNIQUE_EVENTS',
          freshnessWindowHours,
          eligibleCount: freshArticles.length,
          fallback48hEligibleCount,
          excludedTooOldCount: freshResult.excludedTooOldCount,
          excludedFutureCount: freshResult.excludedFutureCount,
          excludedMissingDateCount: freshResult.excludedMissingDateCount,
          diagnostics: safeDiagnostics,
          duplicatesRemoved: collection.duplicatesRemoved,
          historySkippedCount,
          offTopicSkippedCount,
          lowValueSkippedCount,
          eventsMergedCount,
        });
        return;
      }

      const result = await generateEdition(
        freshArticles as CollectedArticle[],
        collection.diagnostics,
        { contentHistory, nowMs, allowExtendedFreshness }
      );
      lastGenerationAt = Date.now();

      res.json({
        edition: result.edition,
        generatedAt: result.generatedAt,
        model: result.model,
        freshnessWindowHours: result.freshnessWindowHours ?? freshnessWindowHours,
        usedFallbackFreshness: Boolean(result.usedFallbackFreshness),
        sourcesSummary: result.sourcesSummary,
        collectedCount: freshArticles.length,
        duplicatesRemoved: collection.duplicatesRemoved,
        historySkippedCount,
        offTopicSkippedCount,
        lowValueSkippedCount,
        qualitySkippedReasons,
        eventsMergedCount,
      });
    } catch (err) {
      if (err instanceof GenerationError) {
        res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
        });
        return;
      }

      console.error('Unhandled edition generation error:', err);
      res.status(500).json({
        error: 'An unexpected server error occurred while generating the edition.',
        code: 'INTERNAL_ERROR',
      });
    } finally {
      isGenerating = false;
    }
  });

  app.post('/api/editions/verify-publish', generationRateLimiter, (req: Request, res: Response) => {
    const configuredAdminKey =
      options && 'adminApiKey' in options ? options.adminApiKey : process.env.ADMIN_API_KEY;
    const auth = authorizeAdminRequest(req.headers, configuredAdminKey);
    if (!auth.ok) {
      res.status(auth.statusCode).json({
        error: auth.error,
        code: auth.code,
      });
      return;
    }

    const body = req.body as { edition?: unknown; existingDates?: unknown } | undefined;
    const validation = validateEditionForPublish(body?.edition, body?.existingDates);
    if (!validation.ok) {
      res.status(validation.statusCode).json({
        error: validation.error,
        code: validation.code,
      });
      return;
    }

    res.json({
      ok: true,
      edition: validation.edition,
    });
  });

  // Catch-all for unknown /api routes
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.', code: 'NOT_FOUND' });
  });

  // Sanitized error handler for malformed/oversized JSON bodies and unexpected errors
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const expressErr = err as { type?: string; status?: number };
    if (expressErr?.type === 'entity.too.large' || expressErr?.status === 413) {
      res.status(413).json({
        error: 'Request payload exceeds the maximum allowed size.',
        code: 'PAYLOAD_TOO_LARGE',
      });
      return;
    }
    if (expressErr?.type === 'entity.parse.failed' || expressErr?.status === 400) {
      res.status(400).json({
        error: 'Invalid JSON request body.',
        code: 'INVALID_JSON',
      });
      return;
    }

    console.error('Unhandled server error:', err);
    res.status(500).json({
      error: 'An unexpected server error occurred.',
      code: 'INTERNAL_ERROR',
    });
  });

  return app;
}

async function startServer() {
  const app = buildApp();

  if (isProduction) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    // Dynamically import Vite only in dev so production runs without devDependencies
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`The Daily Brief AI server listening on http://localhost:${PORT}`);
  });
}

const isMainModule =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMainModule) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
