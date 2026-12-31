import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { generateEditionFromArticles } from './server/generator.ts';
import { sanitizeContentHistory } from './server/history.ts';
import { GitHubDraftStore } from './server/githubDraftStore.ts';
import { runEditionGenerationPipeline } from './server/pipeline.ts';
import { validateEditionForPublish } from './server/publish.ts';
import { collectNewsFromSources } from './server/rss.ts';
import {
  DraftStorageError,
  getScheduledIstDateKey,
  type DraftStore,
} from './server/scheduler.ts';
import {
  applySecurityHeaders,
  authorizeAdminOrTokenRequest,
  authorizeAdminRequest,
  authorizeSchedulerRequest,
  createRateLimiter,
  type FirebaseTokenCheckResult,
} from './server/security.ts';
import { loadConfiguredSources, resolveSelectedSources } from './server/sources.ts';

const PORT = Number(process.env.PORT ?? 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Lightweight in-memory guard to prevent accidental burst calls against API quotas
const GENERATION_COOLDOWN_MS = 10_000;
const REQUEST_BODY_LIMIT = '64kb';

export interface BuildAppOptions {
  isProduction?: boolean;
  adminApiKey?: string;
  schedulerSecret?: string;
  draftStore?: DraftStore;
  nowFn?: () => number;
  verifyIdTokenFn?: (token: string) => Promise<FirebaseTokenCheckResult>;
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
  const draftStore: DraftStore = options?.draftStore ?? new GitHubDraftStore();
  const getNowMs = options?.nowFn ?? (() => Date.now());
  const trustProxy = options?.trustProxy ?? (prodMode || process.env.TRUST_PROXY === 'true');

  let isGenerating = false;
  let lastGenerationAt = 0;

  const getConfiguredAdminKey = () =>
    options && 'adminApiKey' in options ? options.adminApiKey : process.env.ADMIN_API_KEY;
  const getConfiguredSchedulerSecret = () =>
    options && 'schedulerSecret' in options
      ? options.schedulerSecret
      : process.env.SCHEDULER_SECRET;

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
    const auth = authorizeAdminRequest(req.headers, getConfiguredAdminKey());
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

    const elapsed = getNowMs() - lastGenerationAt;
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
    const contentHistory = sanitizeContentHistory(rawBody?.contentHistory);

    isGenerating = true;
    try {
      const pipelineResult = await runEditionGenerationPipeline({
        selectedSources: selection.sources,
        contentHistory,
        allowExtendedFreshness,
        nowMs: getNowMs(),
        collectNewsFn: collectNews,
        generateEditionFn: generateEdition,
      });

      if (!pipelineResult.ok) {
        res.status(pipelineResult.statusCode).json({
          error: pipelineResult.error,
          code: pipelineResult.code,
          freshnessWindowHours: pipelineResult.freshnessWindowHours,
          eligibleCount: pipelineResult.eligibleCount,
          fallback48hEligibleCount: pipelineResult.fallback48hEligibleCount,
          excludedTooOldCount: pipelineResult.excludedTooOldCount,
          excludedFutureCount: pipelineResult.excludedFutureCount,
          excludedMissingDateCount: pipelineResult.excludedMissingDateCount,
          offTopicSkippedCount: pipelineResult.offTopicSkippedCount,
          lowValueSkippedCount: pipelineResult.lowValueSkippedCount,
          qualitySkippedReasons: pipelineResult.qualitySkippedReasons,
          eventsMergedCount: pipelineResult.eventsMergedCount,
          historySkippedCount: pipelineResult.historySkippedCount,
          duplicatesRemoved: pipelineResult.duplicatesRemoved,
          diagnostics: pipelineResult.diagnostics,
        });
        return;
      }

      lastGenerationAt = getNowMs();
      res.json({
        edition: pipelineResult.edition,
        generatedAt: pipelineResult.generatedAt,
        model: pipelineResult.model,
        freshnessWindowHours: pipelineResult.freshnessWindowHours,
        usedFallbackFreshness: pipelineResult.usedFallbackFreshness,
        sourcesSummary: pipelineResult.sourcesSummary,
        collectedCount: pipelineResult.collectedCount,
        duplicatesRemoved: pipelineResult.duplicatesRemoved,
        historySkippedCount: pipelineResult.historySkippedCount,
        offTopicSkippedCount: pipelineResult.offTopicSkippedCount,
        lowValueSkippedCount: pipelineResult.lowValueSkippedCount,
        qualitySkippedReasons: pipelineResult.qualitySkippedReasons,
        eventsMergedCount: pipelineResult.eventsMergedCount,
      });
    } finally {
      isGenerating = false;
    }
  });

  /**
   * External scheduler trigger endpoint for Phase 3A (01:30 UTC / 07:00 AM IST).
   * Scheduling automation is NOT enabled yet. Protected strictly by SCHEDULER_SECRET,
   * persists drafts exclusively to the private GitHub repository using create-only
   * writes keyed by IST date (drafts/YYYY-MM-DD.json), enforces strict 24-hour
   * freshness, never auto-publishes, and never falls back to local disk.
   */
  app.post(
    '/api/scheduled/morning-draft',
    generationRateLimiter,
    async (req: Request, res: Response) => {
      const auth = authorizeSchedulerRequest(req.headers, getConfiguredSchedulerSecret());
      if (!auth.ok) {
        res.status(auth.statusCode).json({
          error: auth.error,
          code: auth.code,
        });
        return;
      }

      const body = (req.body ?? {}) as {
        allowExtendedFreshness?: unknown;
        contentHistory?: unknown;
      };

      // Scheduled morning drafts must NEVER relax into the 48-hour fallback window
      if (body.allowExtendedFreshness === true) {
        res.status(400).json({
          error:
            'Scheduled morning drafts enforce the strict 24-hour freshness window and cannot use the 48-hour fallback.',
          code: 'FALLBACK_NOT_ALLOWED_FOR_SCHEDULED',
        });
        return;
      }

      const nowMs = getNowMs();
      const nowIso = new Date(nowMs).toISOString();
      const dateKey = getScheduledIstDateKey(nowMs);

      try {
        // Fail fast if private GitHub storage is missing or unreachable — never fall back locally
        const duplicate = await draftStore.getDuplicateSkipReason(dateKey);
        if (duplicate) {
          const status = await draftStore.recordSkipped(
            dateKey,
            duplicate.code,
            duplicate.reason,
            nowIso
          );
          res.status(200).json({
            ok: true,
            skipped: true,
            dateKey,
            state: duplicate.state,
            code: duplicate.code,
            reason: duplicate.reason,
            autoPublished: false,
            status,
          });
          return;
        }

        if (isGenerating) {
          res.status(409).json({
            error: 'An edition is already being generated. Retry shortly.',
            code: 'GENERATION_IN_PROGRESS',
          });
          return;
        }

        const enabledSources = loadConfiguredSources().filter((s) => s.enabled);
        if (enabledSources.length === 0) {
          const status = await draftStore.recordFailure({
            dateKey,
            code: 'NO_ENABLED_SOURCES',
            reason: 'No public RSS feeds are enabled in the server configuration.',
            nowIso,
          });
          res.status(422).json({
            ok: false,
            dateKey,
            code: status.code,
            error: status.reason,
            status,
          });
          return;
        }

        const contentHistory =
          body.contentHistory !== undefined
            ? sanitizeContentHistory(body.contentHistory)
            : await draftStore.getContentHistory();

        isGenerating = true;
        try {
          const pipelineResult = await runEditionGenerationPipeline({
            selectedSources: enabledSources,
            contentHistory,
            allowExtendedFreshness: false,
            nowMs,
            collectNewsFn: collectNews,
            generateEditionFn: generateEdition,
          });

          if (!pipelineResult.ok) {
            const status = await draftStore.recordFailure({
              dateKey,
              code: pipelineResult.code,
              reason: pipelineResult.error,
              eligibleCount: pipelineResult.eligibleCount,
              nowIso,
            });
            res.status(pipelineResult.statusCode).json({
              ok: false,
              dateKey,
              code: pipelineResult.code,
              error: pipelineResult.error,
              freshnessWindowHours: 24,
              eligibleCount: pipelineResult.eligibleCount,
              autoPublished: false,
              status,
            });
            return;
          }

          let draft;
          try {
            draft = await draftStore.saveGeneratedDraft(dateKey, pipelineResult, nowIso);
          } catch (saveErr) {
            // Concurrent create-only conflict (GitHub HTTP 422 -> DRAFT_ALREADY_EXISTS)
            if (saveErr instanceof DraftStorageError && saveErr.code === 'DRAFT_ALREADY_EXISTS') {
              const reason = `A draft or edition record for ${dateKey} (IST) already exists in private GitHub storage; duplicate write blocked.`;
              res.status(200).json({
                ok: true,
                skipped: true,
                dateKey,
                code: 'DRAFT_ALREADY_EXISTS',
                reason,
                autoPublished: false,
              });
              return;
            }
            throw saveErr;
          }

          res.status(201).json({
            ok: true,
            skipped: false,
            dateKey,
            timezone: 'Asia/Kolkata',
            status: 'draft',
            autoPublished: false,
            createdAt: draft.createdAt,
            generatedAt: draft.generatedAt,
            scheduledForUtc: draft.scheduledForUtc,
            scheduledForIst: draft.scheduledForIst,
            freshnessWindowHours: 24,
            storyCount: draft.edition.stories.length,
          });
        } finally {
          isGenerating = false;
        }
      } catch (err) {
        if (err instanceof DraftStorageError) {
          res.status(err.statusCode).json({
            ok: false,
            error: err.message,
            code: err.code,
          });
          return;
        }
        res.status(502).json({
          ok: false,
          error: 'Could not access private GitHub draft storage.',
          code: 'GITHUB_STORAGE_UNAVAILABLE',
        });
      }
    }
  );

  // Admin-only scheduled draft status (never exposes secrets or unpublished content to visitors)
  app.get('/api/scheduled/status', async (req: Request, res: Response) => {
    const auth = await authorizeAdminOrTokenRequest(req.headers, {
      configuredAdminKey: getConfiguredAdminKey(),
      verifyIdTokenFn: options?.verifyIdTokenFn,
    });
    if (!auth.ok) {
      res.status(auth.statusCode).json({ error: auth.error, code: auth.code });
      return;
    }

    try {
      const schedulerConfigured = Boolean(getConfiguredSchedulerSecret()?.trim());
      const snapshot = await draftStore.getStatusSnapshot(schedulerConfigured);
      res.json(snapshot);
    } catch (err) {
      if (err instanceof DraftStorageError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      res.status(502).json({
        error: 'Could not load scheduled draft status from private GitHub storage.',
        code: 'GITHUB_STORAGE_UNAVAILABLE',
      });
    }
  });

  // Admin-only endpoint to retrieve the full pending morning draft for review
  app.get('/api/scheduled/draft', async (req: Request, res: Response) => {
    const auth = await authorizeAdminOrTokenRequest(req.headers, {
      configuredAdminKey: getConfiguredAdminKey(),
      verifyIdTokenFn: options?.verifyIdTokenFn,
    });
    if (!auth.ok) {
      res.status(auth.statusCode).json({ error: auth.error, code: auth.code });
      return;
    }

    try {
      const draft = await draftStore.getPendingDraft();
      res.json({ draft });
    } catch (err) {
      if (err instanceof DraftStorageError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      res.status(502).json({
        error: 'Could not retrieve the pending morning draft from private GitHub storage.',
        code: 'GITHUB_STORAGE_UNAVAILABLE',
      });
    }
  });

  // Admin-only discard action (never discards an already-published edition)
  app.post('/api/scheduled/draft/discard', async (req: Request, res: Response) => {
    const auth = await authorizeAdminOrTokenRequest(req.headers, {
      configuredAdminKey: getConfiguredAdminKey(),
      verifyIdTokenFn: options?.verifyIdTokenFn,
    });
    if (!auth.ok) {
      res.status(auth.statusCode).json({ error: auth.error, code: auth.code });
      return;
    }

    const dateKey =
      typeof (req.body as { dateKey?: unknown } | undefined)?.dateKey === 'string'
        ? (req.body as { dateKey: string }).dateKey.trim()
        : undefined;

    try {
      const result = await draftStore.discardPendingDraft(
        dateKey,
        new Date(getNowMs()).toISOString()
      );
      res.json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof DraftStorageError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      res.status(502).json({
        error: 'Could not discard the morning draft in private GitHub storage.',
        code: 'GITHUB_STORAGE_UNAVAILABLE',
      });
    }
  });

  // Admin-only idempotent completion marker called AFTER explicit Firestore publication succeeds
  app.post('/api/scheduled/draft/mark-published', async (req: Request, res: Response) => {
    const auth = await authorizeAdminOrTokenRequest(req.headers, {
      configuredAdminKey: getConfiguredAdminKey(),
      verifyIdTokenFn: options?.verifyIdTokenFn,
    });
    if (!auth.ok) {
      res.status(auth.statusCode).json({ error: auth.error, code: auth.code });
      return;
    }

    const body = (req.body ?? {}) as { dateKey?: unknown; contentHistory?: unknown };
    const dateKey = typeof body.dateKey === 'string' ? body.dateKey.trim() : undefined;

    try {
      const result = await draftStore.markDraftPublished(
        dateKey,
        body.contentHistory,
        new Date(getNowMs()).toISOString()
      );
      res.json({ ok: true, ...result });
    } catch (err) {
      if (err instanceof DraftStorageError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      res.status(502).json({
        error:
          'The edition may already be published in Firestore, but updating the draft record in private GitHub storage failed. Retry syncing status before publishing again.',
        code: 'GITHUB_STORAGE_UNAVAILABLE',
      });
    }
  });

  // Admin-only history sync so future scheduled runs avoid repeating manually published editions
  app.put('/api/scheduled/history', async (req: Request, res: Response) => {
    const auth = await authorizeAdminOrTokenRequest(req.headers, {
      configuredAdminKey: getConfiguredAdminKey(),
      verifyIdTokenFn: options?.verifyIdTokenFn,
    });
    if (!auth.ok) {
      res.status(auth.statusCode).json({ error: auth.error, code: auth.code });
      return;
    }

    const body = (req.body ?? {}) as { contentHistory?: unknown };
    try {
      await draftStore.setContentHistory(body.contentHistory, new Date(getNowMs()).toISOString());
      res.json({ ok: true });
    } catch (err) {
      if (err instanceof DraftStorageError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      res.status(502).json({
        error: 'Could not sync cross-edition history to private GitHub storage.',
        code: 'GITHUB_STORAGE_UNAVAILABLE',
      });
    }
  });

  app.post('/api/editions/verify-publish', generationRateLimiter, (req: Request, res: Response) => {
    const auth = authorizeAdminRequest(req.headers, getConfiguredAdminKey());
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
