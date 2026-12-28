import type { ContentHistoryPayload, Edition } from '../types/edition';

export const REPETITION_WINDOWS_DAYS = {
  stories: 14,
  learningTopics: 60,
  vocabularyWords: 90,
  didYouKnowFacts: 90,
  quizQuestions: 90,
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;

const TRACKING_PARAMS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'ref',
  'ref_src',
  'source',
  'smid',
  'at_medium',
  'at_campaign',
]);

const STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'into',
  'over',
  'after',
  'before',
  'about',
  'what',
  'which',
  'when',
  'where',
  'would',
  'could',
  'should',
  'their',
  'there',
  'they',
  'them',
  'have',
  'has',
  'had',
  'were',
  'been',
  'being',
  'will',
  'than',
  'then',
  'more',
  'most',
  'also',
  'does',
  'did',
  'your',
  'just',
  'only',
  'make',
  'makes',
  'made',
  'like',
  'based',
  'according',
  'briefing',
  'edition',
  'story',
]);

export function createEmptyContentHistory(): ContentHistoryPayload {
  return {
    stories: [],
    learningTopics: [],
    vocabularyWords: [],
    didYouKnowFacts: [],
    quizQuestions: [],
  };
}

/**
 * Browser-safe URL canonicalization matching server-side duplicate rules.
 */
export function canonicalizeStoryUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    parsed.hash = '';
    const keys = Array.from(parsed.searchParams.keys());
    for (const key of keys) {
      const lower = key.toLowerCase();
      if (lower.startsWith('utm_') || TRACKING_PARAMS.has(lower)) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.searchParams.sort();
    let result = parsed.toString();
    if (result.endsWith('/') && parsed.pathname !== '/') {
      result = result.slice(0, -1);
    }
    return result.toLowerCase();
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

const GENERIC_CLIENT_CAPS = new Set([
  'The', 'A', 'An', 'And', 'Or', 'But', 'If', 'In', 'On', 'At', 'To', 'For', 'Of', 'By',
  'From', 'With', 'Over', 'Under', 'After', 'Before', 'Amid', 'Into', 'About', 'As', 'Is',
  'Are', 'Was', 'Were', 'New', 'Latest', 'Report', 'How', 'Why', 'What', 'When', 'Where',
  'Who', 'AI', 'IT', 'VR', 'AR', 'OS', 'TV', 'PC', 'CEO', 'CTO', 'API', 'Tech', 'First',
  'Global', 'World', 'Says', 'Said', 'Launches', 'Releases', 'Unveils', 'Reveals',
  'Announces', 'Artificial', 'Intelligence', 'Machine', 'Learning', 'Software', 'Model',
  'Models', 'Chip', 'Chips', 'Robot', 'Robots', 'Robotics',
]);

/**
 * Browser-safe entity extractor for storing compact cross-edition event fingerprints.
 */
export function extractCompactEventEntities(text: string): string[] {
  const entities = new Set<string>();
  const cleaned = text.replace(/['’]s\b/g, '').replace(/[“”"‘’()[\],;:!?]/g, ' ');
  for (const raw of cleaned.split(/\s+/)) {
    const trimmed = raw.replace(/^\.+|\.+$/g, '');
    if (!trimmed || trimmed.length < 2) continue;
    if (/[A-Za-z]/.test(trimmed) && /\d/.test(trimmed) && trimmed.length <= 14) {
      entities.add(trimmed.toLowerCase().replace(/[^a-z0-9]/g, ''));
      continue;
    }
    const alphaOnly = trimmed.replace(/[^A-Za-z]/g, '');
    if (alphaOnly.length >= 2 && alphaOnly.length <= 6 && alphaOnly === alphaOnly.toUpperCase()) {
      if (!GENERIC_CLIENT_CAPS.has(alphaOnly)) entities.add(alphaOnly.toLowerCase());
      continue;
    }
    if (/^[A-Z][a-zA-Z0-9-]*$/.test(trimmed) && alphaOnly.length >= 3) {
      if (!GENERIC_CLIENT_CAPS.has(alphaOnly) && !STOPWORDS.has(alphaOnly.toLowerCase())) {
        entities.add(alphaOnly.toLowerCase());
      }
      continue;
    }
    if (/[a-z][A-Z]/.test(trimmed) && alphaOnly.length >= 3) {
      entities.add(alphaOnly.toLowerCase());
    }
  }
  return Array.from(entities).slice(0, 16);
}

export function normalizePhrase(text: string): string {
  return text
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenizeMeaningful(text: string): Set<string> {
  const tokens = normalizePhrase(text)
    .split(' ')
    .filter((word) => word.length >= 3 && !STOPWORDS.has(word));
  return new Set(tokens);
}

export function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Containment overlap helps catch shorter titles/questions embedded inside longer ones.
 */
export function containmentSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection += 1;
  }
  return intersection / Math.min(a.size, b.size);
}

export function isWithinDays(isoDate: string, days: number, nowMs = Date.now()): boolean {
  const ts = Date.parse(isoDate);
  if (Number.isNaN(ts)) return false;
  const ageMs = nowMs - ts;
  // Allow slight future clock skew up to 1 day
  return ageMs >= -DAY_MS && ageMs <= days * DAY_MS;
}

export function arePhrasesSubstantiallySimilar(
  a: string,
  b: string,
  jaccardThreshold = 0.65,
  containmentThreshold = 0.8
): boolean {
  const normA = normalizePhrase(a);
  const normB = normalizePhrase(b);
  if (!normA || !normB) return false;
  if (normA === normB) return true;

  const tokensA = tokenizeMeaningful(normA);
  const tokensB = tokenizeMeaningful(normB);
  if (tokensA.size === 0 || tokensB.size === 0) return false;

  if (jaccardSimilarity(tokensA, tokensB) >= jaccardThreshold) return true;
  if (
    Math.min(tokensA.size, tokensB.size) >= 3 &&
    containmentSimilarity(tokensA, tokensB) >= containmentThreshold
  ) {
    return true;
  }
  return false;
}

/**
 * Filters a ContentHistoryPayload down to only entries within each category's
 * retention window (14d stories, 60d learning topics, 90d vocab/facts/quiz).
 */
export function pruneContentHistory(
  history: ContentHistoryPayload,
  nowMs = Date.now()
): ContentHistoryPayload {
  return {
    stories: history.stories.filter((s) =>
      isWithinDays(s.generatedAt, REPETITION_WINDOWS_DAYS.stories, nowMs)
    ),
    learningTopics: history.learningTopics.filter((t) =>
      isWithinDays(t.generatedAt, REPETITION_WINDOWS_DAYS.learningTopics, nowMs)
    ),
    vocabularyWords: history.vocabularyWords.filter((w) =>
      isWithinDays(w.generatedAt, REPETITION_WINDOWS_DAYS.vocabularyWords, nowMs)
    ),
    didYouKnowFacts: history.didYouKnowFacts.filter((f) =>
      isWithinDays(f.generatedAt, REPETITION_WINDOWS_DAYS.didYouKnowFacts, nowMs)
    ),
    quizQuestions: history.quizQuestions.filter((q) =>
      isWithinDays(q.generatedAt, REPETITION_WINDOWS_DAYS.quizQuestions, nowMs)
    ),
  };
}

/**
 * Merges a generated Edition into an existing ContentHistoryPayload without duplicates.
 * Existing sample editions are intentionally excluded unless explicitly passed.
 */
export function appendEditionToHistory(
  history: ContentHistoryPayload,
  edition: Edition,
  nowMs = Date.now()
): ContentHistoryPayload {
  const generatedAt = edition.generatedAt ?? edition.isoDate ?? new Date(nowMs).toISOString();
  const next: ContentHistoryPayload = {
    stories: [...history.stories],
    learningTopics: [...history.learningTopics],
    vocabularyWords: [...history.vocabularyWords],
    didYouKnowFacts: [...history.didYouKnowFacts],
    quizQuestions: [...history.quizQuestions],
  };

  for (const story of edition.stories) {
    const rawUrl = story.source.url ?? '';
    const canonicalUrl = rawUrl ? canonicalizeStoryUrl(rawUrl) : '';
    const headlineToTrack = story.originalHeadline ?? story.headline;
    const normalizedHeadline = normalizePhrase(headlineToTrack);
    const eventEntities = extractCompactEventEntities(
      `${headlineToTrack}. ${story.summary ?? ''}`
    );
    const summaryExcerpt = (story.summary ?? '').trim().slice(0, 220);

    const exists = next.stories.some(
      (existing) =>
        (canonicalUrl && existing.canonicalUrl === canonicalUrl) ||
        (normalizedHeadline && existing.normalizedHeadline === normalizedHeadline)
    );
    if (!exists && (canonicalUrl || normalizedHeadline)) {
      next.stories.unshift({
        canonicalUrl,
        normalizedHeadline,
        eventEntities: eventEntities.length > 0 ? eventEntities : undefined,
        summaryExcerpt: summaryExcerpt || undefined,
        generatedAt,
      });
    }
  }

  const normalizedTopic = normalizePhrase(edition.learningTopic.title);
  if (
    normalizedTopic &&
    !next.learningTopics.some((t) => normalizePhrase(t.title) === normalizedTopic)
  ) {
    next.learningTopics.unshift({
      title: edition.learningTopic.title.trim(),
      generatedAt,
    });
  }

  const normalizedWord = normalizePhrase(edition.wordOfTheDay.word);
  if (
    normalizedWord &&
    !next.vocabularyWords.some((w) => normalizePhrase(w.word) === normalizedWord)
  ) {
    next.vocabularyWords.unshift({
      word: edition.wordOfTheDay.word.trim(),
      generatedAt,
    });
  }

  const normalizedFactTitle = normalizePhrase(edition.didYouKnow.title);
  if (
    normalizedFactTitle &&
    !next.didYouKnowFacts.some((f) => normalizePhrase(f.title) === normalizedFactTitle)
  ) {
    next.didYouKnowFacts.unshift({
      title: edition.didYouKnow.title.trim(),
      fact: edition.didYouKnow.fact.trim(),
      generatedAt,
    });
  }

  for (const q of edition.quiz) {
    const normalizedPrompt = normalizePhrase(q.prompt);
    if (
      normalizedPrompt &&
      !next.quizQuestions.some((existing) => normalizePhrase(existing.prompt) === normalizedPrompt)
    ) {
      next.quizQuestions.unshift({
        prompt: q.prompt.trim(),
        generatedAt,
      });
    }
  }

  return pruneContentHistory(next, nowMs);
}

/**
 * Ensures full backwards compatibility by backfilling content history from
 * previously saved generated editions.
 */
export function mergeHistoryWithEditions(
  storedHistory: ContentHistoryPayload,
  generatedEditions: Edition[],
  nowMs = Date.now()
): ContentHistoryPayload {
  let merged = pruneContentHistory(storedHistory, nowMs);
  // Oldest first so newest generatedAt timestamps sit cleanly at the front
  const ordered = [...generatedEditions].reverse();
  for (const edition of ordered) {
    if (edition.editionType === 'generated') {
      merged = appendEditionToHistory(merged, edition, nowMs);
    }
  }
  return pruneContentHistory(merged, nowMs);
}
