import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { GenerationError, generateEditionFromArticles } from './server/generator.ts';
import { filterRecentDuplicateArticles, sanitizeContentHistory } from './server/history.ts';
import { collectNewsFromSources } from './server/rss.ts';
import { loadConfiguredSources } from './server/sources.ts';

const PORT = Number(process.env.PORT ?? 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Lightweight in-memory guard to prevent accidental burst calls against API quotas
const GENERATION_COOLDOWN_MS = 10_000;
let isGenerating = false;
let lastGenerationAt = 0;

function buildApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '128kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    const sources = loadConfiguredSources();
    res.json({
      status: 'ok',
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      enabledSourcesCount: sources.filter((s) => s.enabled).length,
      schedulingEnabled: false,
    });
  });

  app.get('/api/sources', (_req: Request, res: Response) => {
    const sources = loadConfiguredSources();
    res.json({
      sources,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    });
  });

  app.post('/api/editions/generate', async (req: Request, res: Response) => {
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
    const enabledSources = allSources.filter((s) => s.enabled);

    // Optional sourceIds filter validated strictly against configured allowlist (no arbitrary URLs)
    let selectedSources = enabledSources;
    const requestedIds = (req.body as { sourceIds?: unknown } | undefined)?.sourceIds;
    if (requestedIds !== undefined) {
      if (!Array.isArray(requestedIds) || !requestedIds.every((id) => typeof id === 'string')) {
        res.status(400).json({
          error: 'Invalid sourceIds format. Expected an array of configured source IDs.',
          code: 'INVALID_SOURCE_FILTER',
        });
        return;
      }

      const idSet = new Set(requestedIds);
      selectedSources = enabledSources.filter((s) => idSet.has(s.id));
    }

    if (selectedSources.length === 0) {
      res.status(400).json({
        error: 'Select at least one enabled public RSS source to generate an edition.',
        code: 'NO_SOURCES_SELECTED',
      });
      return;
    }

    // Sanitize client-provided history strictly for repetition avoidance (never trusted as news data)
    const contentHistory = sanitizeContentHistory(
      (req.body as { contentHistory?: unknown } | undefined)?.contentHistory
    );

    isGenerating = true;
    try {
      const collection = await collectNewsFromSources(selectedSources);
      const succeededFeeds = collection.diagnostics.filter((d) => d.succeeded).length;

      if (collection.articles.length < 3) {
        res.status(422).json({
          error: `Only ${collection.articles.length} valid unique article(s) could be collected (${succeededFeeds}/${selectedSources.length} feeds reachable). At least 3 real articles are required—no fictional edition was generated.`,
          code: 'INSUFFICIENT_ARTICLES',
          diagnostics: collection.diagnostics,
          duplicatesRemoved: collection.duplicatesRemoved,
        });
        return;
      }

      const { freshArticles, skippedCount: historySkippedCount } =
        filterRecentDuplicateArticles(collection.articles, contentHistory);

      if (freshArticles.length < 3) {
        res.status(422).json({
          error: `Only ${freshArticles.length} fresh article(s) remained after excluding ${historySkippedCount} story(ies) already covered in the last 14 days. Enable additional feeds or wait for new stories rather than generating a repetitive edition.`,
          code: 'INSUFFICIENT_FRESH_ARTICLES',
          diagnostics: collection.diagnostics,
          duplicatesRemoved: collection.duplicatesRemoved,
          historySkippedCount,
        });
        return;
      }

      const result = await generateEditionFromArticles(
        freshArticles,
        collection.diagnostics,
        { contentHistory }
      );
      lastGenerationAt = Date.now();

      res.json({
        edition: result.edition,
        generatedAt: result.generatedAt,
        model: result.model,
        sourcesSummary: result.sourcesSummary,
        collectedCount: freshArticles.length,
        duplicatesRemoved: collection.duplicatesRemoved,
        historySkippedCount,
      });
    } catch (err) {
      if (err instanceof GenerationError) {
        res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
        });
        return;
      }

      res.status(500).json({
        error: 'An unexpected server error occurred while generating the edition.',
        code: 'INTERNAL_ERROR',
      });
    } finally {
      isGenerating = false;
    }
  });

  // Catch-all for unknown /api routes
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.', code: 'NOT_FOUND' });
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

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
