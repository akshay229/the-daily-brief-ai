import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import type { generateEditionFromArticles } from './generator.ts';
import { GitHubDraftStore, validateRepoSlug } from './githubDraftStore.ts';
import {
  runMorningDraftGeneration,
  validateMorningDraftEnv,
} from './morningDraftRunner.ts';
import type { collectNewsFromSources } from './rss.ts';
import { resolveDraftTriggerFromEnv, type DraftStore, type DraftTrigger } from './scheduler.ts';
import type { loadConfiguredSources } from './sources.ts';

export interface MorningDraftCliOptions {
  env?: Record<string, string | undefined>;
  draftStore?: DraftStore;
  trigger?: DraftTrigger;
  nowMs?: number;
  collectNewsFn?: typeof collectNewsFromSources;
  generateEditionFn?: typeof generateEditionFromArticles;
  loadSourcesFn?: typeof loadConfiguredSources;
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
}

function scrubSecrets(message: string, env: Record<string, string | undefined>): string {
  let cleaned = message;
  const values = [
    env.GEMINI_API_KEY?.trim(),
    env.GITHUB_DRAFT_TOKEN?.trim(),
    env.GITHUB_DRAFT_REPO?.trim(),
  ];
  for (const val of values) {
    if (val && val.length >= 4) {
      cleaned = cleaned.split(val).join('[REDACTED]');
    }
  }
  return cleaned;
}

/**
 * Direct CLI entry point executed by GitHub Actions (`.github/workflows/morning-draft.yml`)
 * or manually via `npm run draft:morning`.
 *
 * Never publishes automatically and never exposes credential values in stdout/stderr.
 */
export async function executeMorningDraftCli(
  options?: MorningDraftCliOptions
): Promise<number> {
  const env = options?.env ?? process.env;
  const stdout = options?.stdout ?? ((line: string) => console.log(line));
  const stderr = options?.stderr ?? ((line: string) => console.error(line));
  const safeErr = (msg: string) => stderr(scrubSecrets(msg, env));
  const safeOut = (msg: string) => stdout(scrubSecrets(msg, env));

  const envCheck = validateMorningDraftEnv(env);
  if (!envCheck.ok) {
    safeErr(
      `Missing required environment variable(s): ${envCheck.missing.join(', ')}. Configure them in GitHub Actions secrets before running morning draft generation.`
    );
    return 1;
  }

  if (!validateRepoSlug(env.GITHUB_DRAFT_REPO)) {
    safeErr(
      'GITHUB_DRAFT_REPO must use the "owner/repository" format (without URL prefix, .git suffix, or extra slashes).'
    );
    return 1;
  }

  const draftStore: DraftStore =
    options?.draftStore ??
    new GitHubDraftStore({
      token: env.GITHUB_DRAFT_TOKEN,
      repo: env.GITHUB_DRAFT_REPO,
    });

  const trigger = options?.trigger ?? resolveDraftTriggerFromEnv(env);

  try {
    const result = await runMorningDraftGeneration({
      draftStore,
      trigger,
      nowMs: options?.nowMs,
      collectNewsFn: options?.collectNewsFn,
      generateEditionFn: options?.generateEditionFn,
      loadSourcesFn: options?.loadSourcesFn,
    });

    if (result.ok && !result.skipped) {
      if (result.status !== 'draft' || result.autoPublished !== false) {
        safeErr(
          'Safety check failed: runner did not confirm an unpublished draft (status=draft, autoPublished=false).'
        );
        return 1;
      }
      safeOut(
        `Morning draft created (unpublished): dateKey=${result.dateKey}, timezone=${result.timezone}, trigger=${result.trigger}, freshnessWindowHours=${result.freshnessWindowHours}, storyCount=${result.storyCount}, autoPublished=false`
      );
      return 0;
    }

    if (result.ok && result.skipped) {
      if (result.autoPublished !== false) {
        safeErr(
          'Safety check failed: skipped result did not confirm autoPublished=false.'
        );
        return 1;
      }
      safeOut(
        `Morning draft run skipped safely (no duplicate created): dateKey=${result.dateKey}, code=${result.code}, reason=${result.reason}, autoPublished=false`
      );
      return 0;
    }

    const counts = result.pipelineCounts;
    const countParts: string[] = [];
    if (counts) {
      if (typeof counts.excludedTooOldCount === 'number') countParts.push(`olderThan24h=${counts.excludedTooOldCount}`);
      if (typeof counts.excludedFutureCount === 'number' && counts.excludedFutureCount > 0) countParts.push(`future=${counts.excludedFutureCount}`);
      if (typeof counts.excludedMissingDateCount === 'number' && counts.excludedMissingDateCount > 0) countParts.push(`missingDate=${counts.excludedMissingDateCount}`);
      if (typeof counts.offTopicSkippedCount === 'number') countParts.push(`offTopic=${counts.offTopicSkippedCount}`);
      if (typeof counts.lowValueSkippedCount === 'number') countParts.push(`lowValue=${counts.lowValueSkippedCount}`);
      if (typeof counts.eventsMergedCount === 'number' && counts.eventsMergedCount > 0) countParts.push(`mergedEvents=${counts.eventsMergedCount}`);
      if (typeof counts.historySkippedCount === 'number' && counts.historySkippedCount > 0) countParts.push(`historySkipped=${counts.historySkippedCount}`);
      if (typeof counts.duplicatesRemoved === 'number' && counts.duplicatesRemoved > 0) countParts.push(`duplicatesRemoved=${counts.duplicatesRemoved}`);
      if (typeof counts.failedFeedCount === 'number' && counts.failedFeedCount > 0) countParts.push(`failedFeeds=${counts.failedFeedCount}`);
      if (typeof counts.fallback48hEligibleCount === 'number') countParts.push(`fallback48hEligible=${counts.fallback48hEligibleCount}`);
    }
    const reasonSummary =
      result.qualitySkippedReasons && Object.keys(result.qualitySkippedReasons).length > 0
        ? Object.entries(result.qualitySkippedReasons)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, v]) => `${k}=${v}`)
            .join(',')
        : '';

    const details = [
      `dateKey=${result.dateKey}`,
      `httpStatus=${result.statusCode}`,
      `code=${result.code}`,
      ...(typeof result.eligibleCount === 'number'
        ? [`eligibleCount=${result.eligibleCount}`]
        : []),
      ...countParts,
      ...(reasonSummary ? [`qualitySkippedReasons={${reasonSummary}}`] : []),
      `message=${result.error}`,
    ].join(', ');
    safeErr(`Morning draft generation failed (${details})`);
    return 1;
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Unexpected failure.';
    safeErr(`Unhandled morning draft generation error: ${rawMsg}`);
    return 1;
  }
}

const isMainModule =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMainModule) {
  executeMorningDraftCli()
    .then((exitCode) => {
      process.exitCode = exitCode;
    })
    .catch(() => {
      console.error('Morning draft runner exited unexpectedly.');
      process.exitCode = 1;
    });
}
