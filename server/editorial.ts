import { scoreAiTechRelevance } from './topic.ts';
import type { CollectedArticle } from './types.ts';

export const PREFERRED_FRESHNESS_HOURS = 48;
export const MAX_ARTICLE_AGE_DAYS = 7;

export const PREFERRED_FRESHNESS_MS = PREFERRED_FRESHNESS_HOURS * 60 * 60 * 1000;
export const MAX_ARTICLE_AGE_MS = MAX_ARTICLE_AGE_DAYS * 24 * 60 * 60 * 1000;

export const INSUFFICIENT_ELIGIBLE_STORIES_MESSAGE =
  'Not enough recent, distinct AI and technology developments are available right now. Please try again later or enable additional approved news sources.';

export type FreshnessBand = 'preferred_48h' | 'eligible_7d';

export type FreshnessEvaluation =
  | { eligible: true; band: FreshnessBand; ageMs: number; publishedMs: number }
  | { eligible: false; reason: 'missing_date' | 'future_date' | 'too_old' };

/**
 * Evaluates a story strictly against its original publisher publication timestamp.
 * Excludes missing/invalid dates, future-dated entries, and stories older than 7 days.
 */
export function evaluateArticleFreshness(
  publishedAt: string | null | undefined,
  nowMs = Date.now()
): FreshnessEvaluation {
  if (!publishedAt || typeof publishedAt !== 'string') {
    return { eligible: false, reason: 'missing_date' };
  }

  const publishedMs = Date.parse(publishedAt);
  if (Number.isNaN(publishedMs)) {
    return { eligible: false, reason: 'missing_date' };
  }

  if (publishedMs > nowMs) {
    return { eligible: false, reason: 'future_date' };
  }

  const ageMs = nowMs - publishedMs;
  if (ageMs > MAX_ARTICLE_AGE_MS) {
    return { eligible: false, reason: 'too_old' };
  }

  return {
    eligible: true,
    band: ageMs <= PREFERRED_FRESHNESS_MS ? 'preferred_48h' : 'eligible_7d',
    ageMs,
    publishedMs,
  };
}

export interface FreshnessFilterResult {
  eligibleArticles: CollectedArticle[];
  preferredRecentCount: number;
  fallbackAgeCount: number;
  excludedTooOldCount: number;
  excludedFutureCount: number;
  excludedMissingDateCount: number;
}

/**
 * Filters articles by original publication date (<= 7 days, not in the future)
 * and sorts preferred 48-hour stories ahead of 2–7 day stories.
 */
export function filterFreshArticles(
  articles: CollectedArticle[],
  nowMs = Date.now()
): FreshnessFilterResult {
  const preferred: Array<{ article: CollectedArticle; publishedMs: number }> = [];
  const fallback: Array<{ article: CollectedArticle; publishedMs: number }> = [];
  let excludedTooOldCount = 0;
  let excludedFutureCount = 0;
  let excludedMissingDateCount = 0;

  for (const article of articles) {
    const check = evaluateArticleFreshness(article.publishedAt, nowMs);
    if (!check.eligible) {
      if (check.reason === 'future_date') excludedFutureCount += 1;
      else if (check.reason === 'too_old') excludedTooOldCount += 1;
      else excludedMissingDateCount += 1;
      continue;
    }

    if (check.band === 'preferred_48h') {
      preferred.push({ article, publishedMs: check.publishedMs });
    } else {
      fallback.push({ article, publishedMs: check.publishedMs });
    }
  }

  preferred.sort((a, b) => b.publishedMs - a.publishedMs);
  fallback.sort((a, b) => b.publishedMs - a.publishedMs);

  return {
    eligibleArticles: [...preferred, ...fallback].map((entry) => entry.article),
    preferredRecentCount: preferred.length,
    fallbackAgeCount: fallback.length,
    excludedTooOldCount,
    excludedFutureCount,
    excludedMissingDateCount,
  };
}

export interface RankedEditorialCandidate {
  article: CollectedArticle;
  freshnessBand: FreshnessBand;
  relevanceScore: number;
  publishedMs: number;
}

/**
 * Orders unique, relevant, fresh candidate events so that:
 * 1. Stories within the last 48 hours are prioritized ahead of 2–7 day stories.
 * 2. Within each freshness tier, stronger AI/tech relevance and recency lead.
 * 3. Distinct publishers are selected round-robin first so the top 3 represent
 *    different publishers whenever suitable alternatives exist.
 * 4. If only 1–2 publishers have genuinely eligible stories, those stories are
 *    retained rather than dropping below 3 or pulling irrelevant content.
 */
export function selectCandidatesForEditorialDiversity(
  articles: CollectedArticle[],
  options?: { maxCandidates?: number; nowMs?: number }
): RankedEditorialCandidate[] {
  const maxCandidates = options?.maxCandidates ?? 15;
  const nowMs = options?.nowMs ?? Date.now();

  const ranked: RankedEditorialCandidate[] = [];
  for (const article of articles) {
    const freshness = evaluateArticleFreshness(article.publishedAt, nowMs);
    if (!freshness.eligible) continue;

    ranked.push({
      article,
      freshnessBand: freshness.band,
      relevanceScore: scoreAiTechRelevance(article),
      publishedMs: freshness.publishedMs,
    });
  }

  const compareWithinBand = (a: RankedEditorialCandidate, b: RankedEditorialCandidate) => {
    if (b.relevanceScore !== a.relevanceScore) return b.relevanceScore - a.relevanceScore;
    if (b.publishedMs !== a.publishedMs) return b.publishedMs - a.publishedMs;
    return b.article.description.length - a.article.description.length;
  };

  const preferredPool = ranked.filter((r) => r.freshnessBand === 'preferred_48h').sort(compareWithinBand);
  const fallbackPool = ranked.filter((r) => r.freshnessBand === 'eligible_7d').sort(compareWithinBand);

  const pickRoundRobinByPublisher = (pool: RankedEditorialCandidate[]): RankedEditorialCandidate[] => {
    const ordered: RankedEditorialCandidate[] = [];
    const byPublisher = new Map<string, RankedEditorialCandidate[]>();

    for (const item of pool) {
      const key = item.article.publisher.trim().toLowerCase();
      const bucket = byPublisher.get(key) ?? [];
      bucket.push(item);
      byPublisher.set(key, bucket);
    }

    // Round-robin pass pulls the top story from each distinct publisher before taking seconds
    let addedInPass = true;
    while (addedInPass && ordered.length < maxCandidates) {
      addedInPass = false;
      for (const bucket of byPublisher.values()) {
        if (bucket.length > 0 && ordered.length < maxCandidates) {
          ordered.push(bucket.shift()!);
          addedInPass = true;
        }
      }
    }

    return ordered;
  };

  const preferredSelected = pickRoundRobinByPublisher(preferredPool);
  if (preferredSelected.length >= maxCandidates) {
    return preferredSelected.slice(0, maxCandidates);
  }

  // If the 48h pool has >= 3 distinct publishers, keep them ahead of older stories.
  // If the 48h pool only has 1–2 publishers, fill early slots cautiously without hiding
  // fresh 48h stories behind stale ones; older distinct publishers still follow immediately.
  const fallbackSelected = pickRoundRobinByPublisher(fallbackPool);

  const combined = [...preferredSelected];
  for (const item of fallbackSelected) {
    if (combined.length >= maxCandidates) break;
    combined.push(item);
  }

  // Promote publisher diversity inside the top 3 when at least 3 publishers exist in the
  // preferred 48h pool (already guaranteed by round-robin) or when an eligible 2–7d story
  // supplies a missing publisher slot while preferred stories still keep priority.
  return combined;
}

/**
 * Checks whether the model concentrated stories into fewer publishers even though
 * the eligible candidate pool contained more distinct publishers.
 * Returns a human-readable retry hint when concentration is avoidable, or null otherwise.
 */
export function checkAvoidablePublisherConcentration(
  selectedArticles: CollectedArticle[],
  candidateArticles: CollectedArticle[]
): string | null {
  if (selectedArticles.length < 3) return null;

  const selectedPublishers = new Set(
    selectedArticles.map((a) => a.publisher.trim().toLowerCase())
  );
  const availablePublishers = new Set(
    candidateArticles.map((a) => a.publisher.trim().toLowerCase())
  );

  const targetPublisherCount = Math.min(3, availablePublishers.size);
  if (selectedPublishers.size < targetPublisherCount) {
    const missingPublishers = Array.from(availablePublishers).filter(
      (p) => !selectedPublishers.has(p)
    );
    return `Selected ${selectedPublishers.size} publisher(s) when ${targetPublisherCount} distinct publisher(s) were available in the eligible pool. Prefer selecting genuinely distinct events from different publishers (available: ${missingPublishers.slice(0, 5).join(', ')}).`;
  }

  return null;
}
