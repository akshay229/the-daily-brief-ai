import type { Edition, GenerationApiResponse, NewsStory, QuizQuestion } from '../types/edition';
import { toCanonicalUtcDateKey } from './sharedEditionSchema';

export type ArchiveFilterMode = 'all' | 'unread' | 'read';

/**
 * Filter newspaper editions by reading status and free-text query across
 * edition metadata, headlines, categories, learning topic, vocabulary word,
 * publisher names, and fun fact title.
 */
export function filterEditions(
  editions: Edition[],
  readEditionIds: string[],
  filterMode: ArchiveFilterMode,
  query: string
): Edition[] {
  const normalizedQuery = query.trim().toLowerCase();

  return editions.filter((edition) => {
    const isRead = readEditionIds.includes(edition.id);
    if (filterMode === 'read' && !isRead) return false;
    if (filterMode === 'unread' && isRead) return false;

    if (!normalizedQuery) return true;

    const haystack = [
      edition.dateLabel,
      edition.dayOfWeek,
      edition.issueNumber,
      edition.sampleLabel,
      edition.editionType,
      edition.learningTopic.title,
      edition.learningTopic.category,
      edition.wordOfTheDay.word,
      edition.didYouKnow.title,
      ...edition.stories.map((s) => `${s.headline} ${s.category} ${s.source.publication}`),
    ]
      .join(' ')
      .toLowerCase();

    return haystack.includes(normalizedQuery);
  });
}

/**
 * Compute quiz score strictly against the canonical questions array.
 */
export function calculateQuizScore(
  questions: QuizQuestion[],
  selectedAnswers: Record<string, number>
): { score: number; total: number; answeredCount: number; allAnswered: boolean } {
  const total = questions.length;
  const answeredCount = questions.filter(
    (q) =>
      typeof selectedAnswers[q.id] === 'number' &&
      selectedAnswers[q.id] >= 0 &&
      selectedAnswers[q.id] < q.options.length
  ).length;

  const score = questions.reduce((sum, q) => {
    return sum + (selectedAnswers[q.id] === q.correctIndex ? 1 : 0);
  }, 0);

  return {
    score,
    total,
    answeredCount,
    allAnswered: answeredCount === total,
  };
}

/**
 * Format an ISO timestamp safely for local display without producing "Invalid Date".
 */
export function formatSavedTimestamp(isoString: string): string {
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) {
    return 'earlier';
  }
  return parsed.toLocaleString();
}

/**
 * Format a publication ISO date cleanly for story attribution lines.
 */
export function formatShortDate(isoString: string | null | undefined): string {
  if (!isoString) return 'Date unavailable';
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return 'Date unavailable';
  return parsed.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/**
 * Client-side guard ensuring external source links only use http: or https: schemes.
 */
export function isSafeExternalHttpUrl(rawUrl: string | undefined): rawUrl is string {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function chooseMotifForCategory(category: string): NewsStory['accentMotif'] {
  const lower = category.toLowerCase();
  if (/science|space|climate|environment|nature/.test(lower)) return 'canopy';
  if (/health|medicine|care|public health/.test(lower)) return 'health';
  if (/tech|energy|transit|transport|infrastructure/.test(lower)) return 'transit';
  if (/econ|civic|policy|world|law/.test(lower)) return 'civic';
  if (/water|ocean|coastal/.test(lower)) return 'coastal';
  return 'ledger';
}

/**
 * Converts a verified server generation payload into the app's Edition shape.
 */
export function mapGeneratedResponseToEdition(
  payload: GenerationApiResponse,
  sequenceNumber: number
): Edition {
  const generatedDate = new Date(payload.generatedAt);
  const validDate = Number.isNaN(generatedDate.getTime()) ? new Date() : generatedDate;
  const id = `gen-${validDate.getTime()}`;
  const issueNumber = `LIVE-${String(sequenceNumber).padStart(3, '0')}`;

  const dateLabel = validDate.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  const dayOfWeek = validDate.toLocaleDateString(undefined, { weekday: 'long' });

  const stories: NewsStory[] = payload.edition.stories.map((story, idx) => ({
    id: `${id}-story-${idx + 1}`,
    rank: idx === 0 ? 'lead' : 'secondary',
    category: story.category,
    readingTimeMinutes: story.readingTimeMinutes,
    headline: story.headline,
    originalHeadline: story.originalHeadline,
    summary: story.summary,
    whyItMatters: story.whyItMatters,
    whatCanWeLearn: story.whatCanWeLearn,
    byline: `Briefing synthesized from ${story.publisher} RSS`,
    imageAlt: `${story.publisher} report on ${story.category}`,
    accentMotif: chooseMotifForCategory(story.category),
    source: {
      publication: story.publisher,
      url: story.sourceUrl,
      publishedAt: story.sourcePublishedAt,
      isVerifiedExternal: true,
      note: 'Original reporting belongs to the linked publisher. The summary, significance, and learning note were synthesized from the public RSS headline and excerpt.',
    },
  }));

  const quiz: QuizQuestion[] = payload.edition.quiz.map((q, idx) => ({
    id: `${id}-q-${idx + 1}`,
    prompt: q.prompt,
    options: q.options,
    correctIndex: q.correctIndex,
    explanation: q.explanation,
    sourceSection: q.sourceSection,
  }));

  const totalReadMinutes =
    stories.reduce((sum, s) => sum + s.readingTimeMinutes, 0) +
    payload.edition.learningTopic.readingTimeMinutes +
    2;

  return {
    id,
    editionType: 'generated',
    issueNumber,
    dateLabel,
    isoDate: validDate.toISOString(),
    dayOfWeek,
    totalReadMinutes,
    isCurrent: false,
    sampleLabel: 'AI-Generated Briefing',
    themeNote:
      'Generated manually from verified public RSS feeds. Explanatory sections are AI-written and distinct from original publisher reporting.',
    generatedAt: validDate.toISOString(),
    model: payload.model,
    sourcesSummary: payload.sourcesSummary,
    collectedCount: payload.collectedCount,
    duplicatesRemoved: payload.duplicatesRemoved,
    eventsMergedCount: payload.eventsMergedCount,
    historySkippedCount: payload.historySkippedCount,
    stories,
    learningTopic: payload.edition.learningTopic,
    wordOfTheDay: payload.edition.wordOfTheDay,
    didYouKnow: payload.edition.didYouKnow,
    quiz,
  };
}

/**
 * Converts a verified server generation payload into an unpublished draft
 * keyed by the canonical UTC publication date (YYYY-MM-DD) for admin review.
 */
export function mapGeneratedResponseToDraftEdition(payload: GenerationApiResponse): Edition {
  const generatedDate = new Date(payload.generatedAt);
  const validDate = Number.isNaN(generatedDate.getTime()) ? new Date() : generatedDate;
  const dateKey = toCanonicalUtcDateKey(validDate);
  const issueNumber = `ISSUE ${dateKey}`;

  const dateLabel = validDate.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
  const dayOfWeek = validDate.toLocaleDateString('en-US', {
    weekday: 'long',
    timeZone: 'UTC',
  });

  const stories: NewsStory[] = payload.edition.stories.map((story, idx) => ({
    id: `${dateKey}-story-${idx + 1}`,
    rank: idx === 0 ? 'lead' : 'secondary',
    category: story.category,
    readingTimeMinutes: story.readingTimeMinutes,
    headline: story.headline,
    originalHeadline: story.originalHeadline,
    summary: story.summary,
    whyItMatters: story.whyItMatters,
    whatCanWeLearn: story.whatCanWeLearn,
    byline: `Briefing synthesized from ${story.publisher} RSS`,
    imageAlt: `${story.publisher} report on ${story.category}`,
    accentMotif: chooseMotifForCategory(story.category),
    source: {
      publication: story.publisher,
      url: story.sourceUrl,
      publishedAt: story.sourcePublishedAt,
      isVerifiedExternal: true,
      note: 'Original reporting belongs to the linked publisher. The summary, significance, and learning note were synthesized from the public RSS headline and excerpt.',
    },
  }));

  const quiz: QuizQuestion[] = payload.edition.quiz.map((q, idx) => ({
    id: `${dateKey}-q-${idx + 1}`,
    prompt: q.prompt,
    options: q.options,
    correctIndex: q.correctIndex,
    explanation: q.explanation,
    sourceSection: q.sourceSection,
  }));

  const totalReadMinutes = Math.min(
    30,
    Math.max(
      1,
      stories.reduce((sum, s) => sum + s.readingTimeMinutes, 0) +
        payload.edition.learningTopic.readingTimeMinutes +
        2
    )
  );

  return {
    id: dateKey,
    editionType: 'generated',
    status: 'draft',
    issueNumber,
    dateLabel,
    isoDate: dateKey,
    dayOfWeek,
    totalReadMinutes,
    isCurrent: false,
    sampleLabel: 'Unpublished Draft',
    themeNote:
      'Generated from verified public AI and technology RSS feeds. Explanatory sections are AI-written and distinct from original publisher reporting.',
    generatedAt: validDate.toISOString(),
    model: payload.model,
    sourcesSummary: payload.sourcesSummary,
    collectedCount: payload.collectedCount,
    duplicatesRemoved: payload.duplicatesRemoved,
    eventsMergedCount: payload.eventsMergedCount,
    historySkippedCount: payload.historySkippedCount,
    stories,
    learningTopic: payload.edition.learningTopic,
    wordOfTheDay: payload.edition.wordOfTheDay,
    didYouKnow: payload.edition.didYouKnow,
    quiz,
  };
}
