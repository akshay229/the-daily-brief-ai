import {
  arePhrasesSubstantiallySimilar,
  canonicalizeStoryUrl,
  createEmptyContentHistory,
  normalizePhrase,
  pruneContentHistory,
} from '../src/utils/history.ts';
import type { ContentHistoryPayload } from '../src/types/edition.ts';
import { isArticleSameEventAsHistoryEntry } from './events.ts';
import type { CollectedArticle } from './types.ts';

const MAX_STRING_LEN = 260;

function cleanString(value: unknown, maxLen = MAX_STRING_LEN): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  return cleaned.slice(0, maxLen);
}

function cleanIsoDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString();
}

/**
 * Sanitizes client-submitted content history strictly for repetition avoidance.
 * Never trusted as authoritative news data or rendered into publisher attribution.
 */
export function sanitizeContentHistory(
  raw: unknown,
  nowMs = Date.now()
): ContentHistoryPayload {
  if (!raw || typeof raw !== 'object') {
    return createEmptyContentHistory();
  }

  const input = raw as Record<string, unknown>;
  const result = createEmptyContentHistory();

  if (Array.isArray(input.stories)) {
    for (const item of input.stories.slice(0, 80)) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const generatedAt = cleanIsoDate(rec.generatedAt);
      if (!generatedAt) continue;
      const rawUrl = cleanString(rec.canonicalUrl, 500) ?? '';
      const rawHeadline = cleanString(rec.normalizedHeadline, 260) ?? '';
      const canonicalUrl = rawUrl ? canonicalizeStoryUrl(rawUrl) : '';
      const normalizedHeadline = rawHeadline ? normalizePhrase(rawHeadline) : '';
      const summaryExcerpt = cleanString(rec.summaryExcerpt, 240) ?? undefined;
      const eventEntities = Array.isArray(rec.eventEntities)
        ? rec.eventEntities
            .map((e) => cleanString(e, 40)?.toLowerCase().replace(/[^a-z0-9]/g, '') ?? '')
            .filter((e) => e.length >= 2)
            .slice(0, 16)
        : undefined;
      if (!canonicalUrl && !normalizedHeadline) continue;
      result.stories.push({
        canonicalUrl,
        normalizedHeadline,
        eventEntities: eventEntities && eventEntities.length > 0 ? eventEntities : undefined,
        summaryExcerpt,
        generatedAt,
      });
    }
  }

  if (Array.isArray(input.learningTopics)) {
    for (const item of input.learningTopics.slice(0, 60)) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const title = cleanString(rec.title, 180);
      const generatedAt = cleanIsoDate(rec.generatedAt);
      if (!title || !generatedAt) continue;
      result.learningTopics.push({ title, generatedAt });
    }
  }

  if (Array.isArray(input.vocabularyWords)) {
    for (const item of input.vocabularyWords.slice(0, 90)) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const word = cleanString(rec.word, 80);
      const generatedAt = cleanIsoDate(rec.generatedAt);
      if (!word || !generatedAt) continue;
      result.vocabularyWords.push({ word, generatedAt });
    }
  }

  if (Array.isArray(input.didYouKnowFacts)) {
    for (const item of input.didYouKnowFacts.slice(0, 90)) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const title = cleanString(rec.title, 180);
      const fact = cleanString(rec.fact, 260) ?? '';
      const generatedAt = cleanIsoDate(rec.generatedAt);
      if (!title || !generatedAt) continue;
      result.didYouKnowFacts.push({ title, fact, generatedAt });
    }
  }

  if (Array.isArray(input.quizQuestions)) {
    for (const item of input.quizQuestions.slice(0, 150)) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const prompt = cleanString(rec.prompt, 260);
      const generatedAt = cleanIsoDate(rec.generatedAt);
      if (!prompt || !generatedAt) continue;
      result.quizQuestions.push({ prompt, generatedAt });
    }
  }

  return pruneContentHistory(result, nowMs);
}

/**
 * Excludes RSS articles whose canonical URL or normalized headline matches
 * any story covered within the previous 14 days.
 */
export function filterRecentDuplicateArticles(
  articles: CollectedArticle[],
  history: ContentHistoryPayload,
  nowMs = Date.now()
): { freshArticles: CollectedArticle[]; skippedCount: number } {
  const recentStories = pruneContentHistory(history, nowMs).stories;
  if (recentStories.length === 0) {
    return { freshArticles: articles, skippedCount: 0 };
  }

  const freshArticles: CollectedArticle[] = [];
  let skippedCount = 0;

  for (const article of articles) {
    const isDuplicate = recentStories.some((prevStory) =>
      isArticleSameEventAsHistoryEntry(article, prevStory)
    );

    if (isDuplicate) {
      skippedCount += 1;
      continue;
    }

    freshArticles.push(article);
  }

  return { freshArticles, skippedCount };
}

export interface RepetitionViolation {
  section: 'learningTopic' | 'wordOfTheDay' | 'didYouKnow' | 'quiz' | 'story';
  value: string;
  matched: string;
  windowDays: number;
}

/**
 * Checks a validated generated edition against recent history across all 5 rules.
 */
export function findRepetitionViolations(
  candidate: {
    stories: Array<{
      sourceUrl: string;
      headline: string;
      originalHeadline: string;
      description?: string;
    }>;
    learningTopic: { title: string };
    wordOfTheDay: { word: string };
    didYouKnow: { title: string; fact: string };
    quiz: Array<{ prompt: string }>;
  },
  history: ContentHistoryPayload,
  nowMs = Date.now()
): RepetitionViolation[] {
  const recent = pruneContentHistory(history, nowMs);
  const violations: RepetitionViolation[] = [];

  for (const story of candidate.stories) {
    const canonical = canonicalizeStoryUrl(story.sourceUrl);
    const syntheticArticle: CollectedArticle = {
      id: canonical,
      sourceId: 'validation',
      publisher: '',
      sourceName: '',
      category: '',
      headline: story.originalHeadline,
      description: story.description ?? '',
      url: story.sourceUrl,
      canonicalUrl: canonical,
      publishedAt: null,
    };
    const matchedStory = recent.stories.find((prev) =>
      isArticleSameEventAsHistoryEntry(syntheticArticle, prev)
    );
    if (matchedStory) {
      violations.push({
        section: 'story',
        value: story.originalHeadline,
        matched: matchedStory.normalizedHeadline || matchedStory.canonicalUrl,
        windowDays: 14,
      });
    }
  }

  const matchedTopic = recent.learningTopics.find((prev) =>
    arePhrasesSubstantiallySimilar(candidate.learningTopic.title, prev.title, 0.6, 0.78)
  );
  if (matchedTopic) {
    violations.push({
      section: 'learningTopic',
      value: candidate.learningTopic.title,
      matched: matchedTopic.title,
      windowDays: 60,
    });
  }

  const normWord = normalizePhrase(candidate.wordOfTheDay.word);
  const matchedWord = recent.vocabularyWords.find((prev) => normalizePhrase(prev.word) === normWord);
  if (matchedWord) {
    violations.push({
      section: 'wordOfTheDay',
      value: candidate.wordOfTheDay.word,
      matched: matchedWord.word,
      windowDays: 90,
    });
  }

  const matchedFact = recent.didYouKnowFacts.find(
    (prev) =>
      arePhrasesSubstantiallySimilar(candidate.didYouKnow.title, prev.title, 0.6, 0.78) ||
      (prev.fact &&
        arePhrasesSubstantiallySimilar(candidate.didYouKnow.fact, prev.fact, 0.6, 0.78))
  );
  if (matchedFact) {
    violations.push({
      section: 'didYouKnow',
      value: candidate.didYouKnow.title,
      matched: matchedFact.title,
      windowDays: 90,
    });
  }

  for (const q of candidate.quiz) {
    const matchedQ = recent.quizQuestions.find((prev) =>
      arePhrasesSubstantiallySimilar(q.prompt, prev.prompt, 0.6, 0.78)
    );
    if (matchedQ) {
      violations.push({
        section: 'quiz',
        value: q.prompt,
        matched: matchedQ.prompt,
        windowDays: 90,
      });
    }
  }

  return violations;
}
