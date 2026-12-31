import {
  buildInsufficientFreshStoriesMessage,
  filterFreshArticles,
  filterQualityArticles,
  resolveFreshnessWindowHours,
} from './editorial.ts';
import { clusterArticlesByEvent } from './events.ts';
import { GenerationError, generateEditionFromArticles } from './generator.ts';
import { filterRecentDuplicateArticles } from './history.ts';
import { collectNewsFromSources } from './rss.ts';
import { filterAiTechArticles } from './topic.ts';
import type {
  CollectedArticle,
  FeedCollectionResult,
  FeedFetchDiagnostic,
  RssSourceConfig,
} from './types.ts';
import type { ContentHistoryPayload } from '../src/types/edition.ts';

export interface SafeFeedDiagnostic {
  name: string;
  succeeded: boolean;
  itemCount: number;
  error?: string;
}

export interface PipelineSuccessPayload {
  ok: true;
  edition: Awaited<ReturnType<typeof generateEditionFromArticles>>['edition'];
  generatedAt: string;
  model: string;
  freshnessWindowHours: 24 | 48;
  usedFallbackFreshness: boolean;
  sourcesSummary: Awaited<ReturnType<typeof generateEditionFromArticles>>['sourcesSummary'];
  collectedCount: number;
  duplicatesRemoved: number;
  historySkippedCount: number;
  offTopicSkippedCount: number;
  lowValueSkippedCount: number;
  qualitySkippedReasons: Record<string, number>;
  eventsMergedCount: number;
}

export interface PipelineFailurePayload {
  ok: false;
  statusCode: number;
  code: string;
  error: string;
  freshnessWindowHours: 24 | 48;
  eligibleCount?: number;
  fallback48hEligibleCount?: number;
  excludedTooOldCount?: number;
  excludedFutureCount?: number;
  excludedMissingDateCount?: number;
  offTopicSkippedCount?: number;
  lowValueSkippedCount?: number;
  qualitySkippedReasons?: Record<string, number>;
  eventsMergedCount?: number;
  historySkippedCount?: number;
  duplicatesRemoved?: number;
  diagnostics?: SafeFeedDiagnostic[];
}

export type PipelineResult = PipelineSuccessPayload | PipelineFailurePayload;

export interface RunEditionPipelineOptions {
  selectedSources: RssSourceConfig[];
  contentHistory: ContentHistoryPayload;
  allowExtendedFreshness: boolean;
  nowMs?: number;
  collectNewsFn?: typeof collectNewsFromSources;
  generateEditionFn?: typeof generateEditionFromArticles;
}

/**
 * Shared editorial generation pipeline used identically by both manual generation
 * and scheduled morning draft generation:
 * RSS collection -> strict freshness -> AI/tech relevance -> quality scoring ->
 * event deduplication -> cross-edition repetition check -> Gemini synthesis.
 */
export async function runEditionGenerationPipeline(
  options: RunEditionPipelineOptions
): Promise<PipelineResult> {
  const {
    selectedSources,
    contentHistory,
    allowExtendedFreshness,
    nowMs = Date.now(),
    collectNewsFn = collectNewsFromSources,
    generateEditionFn = generateEditionFromArticles,
  } = options;

  const freshnessWindowHours = resolveFreshnessWindowHours(allowExtendedFreshness);

  const countFallback48hEligible = (articles: CollectedArticle[]): number => {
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

  try {
    const collection: FeedCollectionResult = await collectNewsFn(selectedSources);
    const safeDiagnostics: SafeFeedDiagnostic[] = collection.diagnostics.map(
      (d: FeedFetchDiagnostic) => ({
        name: d.name,
        succeeded: d.succeeded,
        itemCount: d.itemCount,
        error: d.error,
      })
    );

    if (collection.articles.length < 3) {
      return {
        ok: false,
        statusCode: 422,
        code: 'INSUFFICIENT_ARTICLES',
        error: buildInsufficientFreshStoriesMessage({
          eligibleCount: collection.articles.length,
          freshnessWindowHours,
          stage: 'collected',
        }),
        freshnessWindowHours,
        eligibleCount: collection.articles.length,
        diagnostics: safeDiagnostics,
        duplicatesRemoved: collection.duplicatesRemoved,
      };
    }

    const freshResult = filterFreshArticles(collection.articles, nowMs, {
      allowExtendedFreshness,
    });
    if (freshResult.eligibleArticles.length < 3) {
      const fallback48hEligibleCount = countFallback48hEligible(collection.articles);
      return {
        ok: false,
        statusCode: 422,
        code: 'INSUFFICIENT_FRESH_ARTICLES',
        error: buildInsufficientFreshStoriesMessage({
          eligibleCount: freshResult.eligibleArticles.length,
          freshnessWindowHours,
          stage: 'fresh',
          excludedTooOldCount: freshResult.excludedTooOldCount,
          excludedFutureCount: freshResult.excludedFutureCount,
          excludedMissingDateCount: freshResult.excludedMissingDateCount,
          fallback48hEligibleCount,
        }),
        freshnessWindowHours,
        eligibleCount: freshResult.eligibleArticles.length,
        fallback48hEligibleCount,
        excludedTooOldCount: freshResult.excludedTooOldCount,
        excludedFutureCount: freshResult.excludedFutureCount,
        excludedMissingDateCount: freshResult.excludedMissingDateCount,
        diagnostics: safeDiagnostics,
        duplicatesRemoved: collection.duplicatesRemoved,
      };
    }

    const { relevantArticles, offTopicSkippedCount } = filterAiTechArticles(
      freshResult.eligibleArticles
    );

    if (relevantArticles.length < 3) {
      const fallback48hEligibleCount = countFallback48hEligible(collection.articles);
      return {
        ok: false,
        statusCode: 422,
        code: 'INSUFFICIENT_TECH_ARTICLES',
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
        freshnessWindowHours,
        eligibleCount: relevantArticles.length,
        fallback48hEligibleCount,
        excludedTooOldCount: freshResult.excludedTooOldCount,
        excludedFutureCount: freshResult.excludedFutureCount,
        excludedMissingDateCount: freshResult.excludedMissingDateCount,
        diagnostics: safeDiagnostics,
        duplicatesRemoved: collection.duplicatesRemoved,
        offTopicSkippedCount,
      };
    }

    const {
      qualifiedArticles,
      lowValueSkippedCount,
      skippedReasons: qualitySkippedReasons,
    } = filterQualityArticles(relevantArticles);

    if (qualifiedArticles.length < 3) {
      const fallback48hEligibleCount = countFallback48hEligible(collection.articles);
      return {
        ok: false,
        statusCode: 422,
        code: 'INSUFFICIENT_QUALITY_ARTICLES',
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
      };
    }

    const { representatives: uniqueEventArticles, eventsMergedCount } =
      clusterArticlesByEvent(qualifiedArticles);

    if (uniqueEventArticles.length < 3) {
      const fallback48hEligibleCount = countFallback48hEligible(collection.articles);
      return {
        ok: false,
        statusCode: 422,
        code: 'INSUFFICIENT_UNIQUE_EVENTS',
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
      };
    }

    const { freshArticles, skippedCount: historySkippedCount } =
      filterRecentDuplicateArticles(uniqueEventArticles, contentHistory, nowMs);

    if (freshArticles.length < 3) {
      const fallback48hEligibleCount = countFallback48hEligible(collection.articles);
      return {
        ok: false,
        statusCode: 422,
        code: 'INSUFFICIENT_UNIQUE_EVENTS',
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
      };
    }

    const result = await generateEditionFn(
      freshArticles as CollectedArticle[],
      collection.diagnostics,
      { contentHistory, nowMs, allowExtendedFreshness }
    );

    return {
      ok: true,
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
    };
  } catch (err) {
    if (err instanceof GenerationError) {
      return {
        ok: false,
        statusCode: err.statusCode,
        code: err.code,
        error: err.message,
        freshnessWindowHours,
      };
    }

    console.error('Unhandled edition generation error:', err);
    return {
      ok: false,
      statusCode: 500,
      code: 'INTERNAL_ERROR',
      error: 'An unexpected server error occurred while generating the edition.',
      freshnessWindowHours,
    };
  }
}
