import type { ContentHistoryPayload } from '../src/types/edition.ts';
import type { generateEditionFromArticles } from './generator.ts';
import { sanitizeContentHistory } from './history.ts';
import { runEditionGenerationPipeline } from './pipeline.ts';
import type { collectNewsFromSources } from './rss.ts';
import {
  DraftStorageError,
  getScheduledIstDateKey,
  sanitizePipelineCounts,
  sanitizeQualitySkippedReasons,
  type DraftStore,
  type DraftTrigger,
  type MorningDraftPipelineCounts,
  type MorningDraftRunStatus,
} from './scheduler.ts';
import { loadConfiguredSources } from './sources.ts';

export const REQUIRED_MORNING_DRAFT_ENV_VARS = [
  'GEMINI_API_KEY',
  'GITHUB_DRAFT_TOKEN',
  'GITHUB_DRAFT_REPO',
] as const;

export type RequiredMorningDraftEnvVar = (typeof REQUIRED_MORNING_DRAFT_ENV_VARS)[number];

export function validateMorningDraftEnv(
  env: Record<string, string | undefined> = process.env
): { ok: true } | { ok: false; missing: RequiredMorningDraftEnvVar[] } {
  const missing: RequiredMorningDraftEnvVar[] = [];
  for (const name of REQUIRED_MORNING_DRAFT_ENV_VARS) {
    const val = env[name];
    if (typeof val !== 'string' || val.trim().length === 0) {
      missing.push(name);
    }
  }
  if (missing.length > 0) {
    return { ok: false, missing };
  }
  return { ok: true };
}

export type MorningDraftRunResult =
  | {
      ok: true;
      skipped: false;
      statusCode: 201;
      dateKey: string;
      timezone: 'Asia/Kolkata';
      status: 'draft';
      trigger: DraftTrigger;
      autoPublished: false;
      createdAt: string;
      generatedAt: string;
      scheduledForUtc: string | null;
      scheduledForIst: string | null;
      freshnessWindowHours: 24;
      storyCount: number;
    }
  | {
      ok: true;
      skipped: true;
      statusCode: 200;
      dateKey: string;
      state?: 'pending' | 'discarded' | 'published';
      code: string;
      reason: string;
      autoPublished: false;
      runStatus?: MorningDraftRunStatus;
    }
  | {
      ok: false;
      statusCode: number;
      dateKey: string;
      code: string;
      error: string;
      freshnessWindowHours: 24;
      eligibleCount?: number;
      qualitySkippedReasons?: Record<string, number>;
      pipelineCounts?: MorningDraftPipelineCounts;
      autoPublished: false;
      runStatus?: MorningDraftRunStatus;
    };

export interface RunMorningDraftOptions {
  draftStore: DraftStore;
  trigger?: DraftTrigger;
  nowMs?: number;
  contentHistoryOverride?: unknown;
  collectNewsFn?: typeof collectNewsFromSources;
  generateEditionFn?: typeof generateEditionFromArticles;
  loadSourcesFn?: typeof loadConfiguredSources;
  /** Optional concurrency guard hook invoked right before generation begins. */
  acquireLock?: () => boolean;
  releaseLock?: () => void;
}

/**
 * Shared server-side morning draft orchestration reused identically by both:
 * - GitHub Actions direct execution (server/runMorningDraft.ts)
 * - Express scheduler endpoint (POST /api/scheduled/morning-draft)
 *
 * Guarantees:
 * - Strict 24-hour freshness window (48-hour fallback is never allowed).
 * - Minimum 3 distinct, AI/tech-relevant, quality-scored stories.
 * - Maximum one draft per IST (Asia/Kolkata) edition date via create-only writes.
 * - Always creates an unpublished draft (autoPublished: false).
 * - Never falls back to local disk when private GitHub storage is unavailable.
 */
export async function runMorningDraftGeneration(
  options: RunMorningDraftOptions
): Promise<MorningDraftRunResult> {
  const {
    draftStore,
    trigger = 'scheduled',
    nowMs = Date.now(),
    contentHistoryOverride,
    collectNewsFn,
    generateEditionFn,
    loadSourcesFn = loadConfiguredSources,
    acquireLock,
    releaseLock,
  } = options;

  const nowIso = new Date(nowMs).toISOString();
  const dateKey = getScheduledIstDateKey(nowMs);

  try {
    // Fail fast if private GitHub storage is missing or unreachable — never fall back locally
    const duplicate = await draftStore.getDuplicateSkipReason(dateKey);
    if (duplicate) {
      const runStatus = await draftStore.recordSkipped(
        dateKey,
        duplicate.code,
        duplicate.reason,
        nowIso
      );
      return {
        ok: true,
        skipped: true,
        statusCode: 200,
        dateKey,
        state: duplicate.state,
        code: duplicate.code,
        reason: duplicate.reason,
        autoPublished: false,
        runStatus,
      };
    }

    if (acquireLock && !acquireLock()) {
      return {
        ok: false,
        statusCode: 409,
        dateKey,
        code: 'GENERATION_IN_PROGRESS',
        error: 'An edition is already being generated. Retry shortly.',
        freshnessWindowHours: 24,
        autoPublished: false,
      };
    }

    try {
      const enabledSources = loadSourcesFn().filter((s) => s.enabled);
      if (enabledSources.length === 0) {
        const runStatus = await draftStore.recordFailure({
          dateKey,
          code: 'NO_ENABLED_SOURCES',
          reason: 'No public RSS feeds are enabled in the server configuration.',
          nowIso,
        });
        return {
          ok: false,
          statusCode: 422,
          dateKey,
          code: runStatus.code,
          error: runStatus.reason,
          freshnessWindowHours: 24,
          autoPublished: false,
          runStatus,
        };
      }

      const contentHistory: ContentHistoryPayload =
        contentHistoryOverride !== undefined
          ? sanitizeContentHistory(contentHistoryOverride)
          : await draftStore.getContentHistory();

      const pipelineResult = await runEditionGenerationPipeline({
        selectedSources: enabledSources,
        contentHistory,
        allowExtendedFreshness: false,
        nowMs,
        collectNewsFn,
        generateEditionFn,
      });

      if (!pipelineResult.ok) {
        const failedFeedCount = Array.isArray(pipelineResult.diagnostics)
          ? pipelineResult.diagnostics.filter((d) => !d.succeeded).length
          : undefined;
        const qualitySkippedReasons = sanitizeQualitySkippedReasons(
          pipelineResult.qualitySkippedReasons
        );
        const pipelineCounts = sanitizePipelineCounts({
          excludedTooOldCount: pipelineResult.excludedTooOldCount,
          excludedFutureCount: pipelineResult.excludedFutureCount,
          excludedMissingDateCount: pipelineResult.excludedMissingDateCount,
          offTopicSkippedCount: pipelineResult.offTopicSkippedCount,
          lowValueSkippedCount: pipelineResult.lowValueSkippedCount,
          eventsMergedCount: pipelineResult.eventsMergedCount,
          historySkippedCount: pipelineResult.historySkippedCount,
          duplicatesRemoved: pipelineResult.duplicatesRemoved,
          fallback48hEligibleCount: pipelineResult.fallback48hEligibleCount,
          failedFeedCount,
        });
        const runStatus = await draftStore.recordFailure({
          dateKey,
          code: pipelineResult.code,
          reason: pipelineResult.error,
          eligibleCount: pipelineResult.eligibleCount,
          qualitySkippedReasons,
          pipelineCounts,
          nowIso,
        });
        return {
          ok: false,
          statusCode: pipelineResult.statusCode,
          dateKey,
          code: pipelineResult.code,
          error: pipelineResult.error,
          freshnessWindowHours: 24,
          eligibleCount: pipelineResult.eligibleCount,
          ...(qualitySkippedReasons ? { qualitySkippedReasons } : {}),
          ...(pipelineCounts ? { pipelineCounts } : {}),
          autoPublished: false,
          runStatus,
        };
      }

      let draft;
      try {
        draft = await draftStore.saveGeneratedDraft(dateKey, pipelineResult, nowIso, trigger);
      } catch (saveErr) {
        // Concurrent create-only conflict (GitHub HTTP 422 -> DRAFT_ALREADY_EXISTS)
        if (saveErr instanceof DraftStorageError && saveErr.code === 'DRAFT_ALREADY_EXISTS') {
          const reason = `A draft or edition record for ${dateKey} (IST) already exists in private GitHub storage; duplicate write blocked.`;
          return {
            ok: true,
            skipped: true,
            statusCode: 200,
            dateKey,
            code: 'DRAFT_ALREADY_EXISTS',
            reason,
            autoPublished: false,
          };
        }
        throw saveErr;
      }

      return {
        ok: true,
        skipped: false,
        statusCode: 201,
        dateKey,
        timezone: 'Asia/Kolkata',
        status: 'draft',
        trigger: draft.trigger ?? trigger,
        autoPublished: false,
        createdAt: draft.createdAt,
        generatedAt: draft.generatedAt,
        scheduledForUtc: draft.scheduledForUtc ?? null,
        scheduledForIst: draft.scheduledForIst ?? null,
        freshnessWindowHours: 24,
        storyCount: draft.edition.stories.length,
      };
    } finally {
      releaseLock?.();
    }
  } catch (err) {
    if (err instanceof DraftStorageError) {
      return {
        ok: false,
        statusCode: err.statusCode,
        dateKey,
        code: err.code,
        error: err.message,
        freshnessWindowHours: 24,
        autoPublished: false,
      };
    }
    return {
      ok: false,
      statusCode: 502,
      dateKey,
      code: 'GITHUB_STORAGE_UNAVAILABLE',
      error: 'Could not access private GitHub draft storage.',
      freshnessWindowHours: 24,
      autoPublished: false,
    };
  }
}
