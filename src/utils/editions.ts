import type { Edition, QuizQuestion } from '../types/edition';

export type ArchiveFilterMode = 'all' | 'unread' | 'read';

/**
 * Filter newspaper editions by reading status and free-text query across
 * edition metadata, headlines, categories, learning topic, vocabulary word,
 * and fun fact title.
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
      edition.learningTopic.title,
      edition.learningTopic.category,
      edition.wordOfTheDay.word,
      edition.didYouKnow.title,
      ...edition.stories.map((s) => `${s.headline} ${s.category}`),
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
