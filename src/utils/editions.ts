import type { Edition, GenerationApiResponse, NewsStory, QuizQuestion } from '../types/edition';

export const IST_TIME_ZONE = 'Asia/Kolkata';
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const ISO_DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export type ArchiveFilterMode = 'all' | 'unread' | 'read';

export const PUBLIC_EDITORIAL_TRANSPARENCY_NOTICE =
  'News summaries are based on linked original reporting. AI-generated analysis is clearly identified. Verify important details with the original sources.';

/**
 * Normalizes legacy issue labels (e.g., "ISSUE 2026-12-31") so the UI never
 * renders redundant text like "Issue No. ISSUE 2026-12-31".
 */
export function formatIssueNumberDisplay(rawIssueNumber: string | null | undefined): string {
  if (!rawIssueNumber) return '001';
  const trimmed = rawIssueNumber.trim();
  const stripped = trimmed.replace(/^(?:issue\s*(?:no\.?\s*)?)+/i, '').trim();
  return stripped || trimmed;
}

/**
 * Assigns stable, sequential 3-digit issue numbers ("001", "002", ...) to official
 * generated editions ordered chronologically oldest-first, without modifying stored
 * Firestore edition IDs or overwriting historical documents.
 */
export function getSequentialIssueNumberMap(editions: Edition[]): Map<string, string> {
  const official = editions
    .filter((e) => e.editionType === 'generated')
    .slice()
    .sort((a, b) => {
      const dateCmp = a.isoDate.localeCompare(b.isoDate);
      if (dateCmp !== 0) return dateCmp;
      const genCmp = (a.generatedAt ?? '').localeCompare(b.generatedAt ?? '');
      if (genCmp !== 0) return genCmp;
      return a.id.localeCompare(b.id);
    });

  const map = new Map<string, string>();
  official.forEach((edition, idx) => {
    map.set(edition.id, String(idx + 1).padStart(3, '0'));
  });
  return map;
}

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

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

/**
 * Returns the canonical IST (Asia/Kolkata, UTC+05:30) calendar date key (YYYY-MM-DD).
 * Preserves an existing valid YYYY-MM-DD date key verbatim so IST draft dates never shift.
 */
export function toCanonicalIstDateKey(dateInput: Date | string = new Date()): string {
  if (typeof dateInput === 'string') {
    const trimmed = dateInput.trim();
    if (ISO_DATE_KEY_RE.test(trimmed)) {
      return trimmed;
    }
  }
  const parsed = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  const safeDate = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const istShifted = new Date(safeDate.getTime() + IST_OFFSET_MS);
  const y = istShifted.getUTCFullYear();
  const m = String(istShifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(istShifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isValidCalendarDateKey(dateKey: string): boolean {
  if (!ISO_DATE_KEY_RE.test(dateKey)) return false;
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function formatDateKeyLabelsIst(dateKey: string): { dateLabel: string; dayOfWeek: string } {
  const [y, m, d] = dateKey.split('-').map(Number);
  // 06:30 UTC corresponds exactly to 12:00 IST on the same calendar date
  const anchor = new Date(Date.UTC(y, m - 1, d, 6, 30, 0));
  return {
    dateLabel: anchor.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      timeZone: IST_TIME_ZONE,
    }),
    dayOfWeek: anchor.toLocaleDateString('en-US', {
      weekday: 'long',
      timeZone: IST_TIME_ZONE,
    }),
  };
}

/**
 * Formats an original publisher timestamp explicitly in UTC with date and time.
 * Kept for backward compatibility and server/audit tooling.
 */
export function formatPublicationTimestampUtc(isoString: string | null | undefined): string {
  if (!isoString) return 'Timestamp unavailable';
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return 'Timestamp unavailable';
  const datePart = parsed.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  const hh = String(parsed.getUTCHours()).padStart(2, '0');
  const mm = String(parsed.getUTCMinutes()).padStart(2, '0');
  return `${datePart}, ${hh}:${mm} UTC`;
}

/**
 * Formats an original UTC ISO timestamp explicitly in IST (Asia/Kolkata) with
 * date and 24-hour time while keeping stored UTC ISO timestamps unchanged.
 */
export function formatPublicationTimestampIst(isoString: string | null | undefined): string {
  if (!isoString) return 'Timestamp unavailable';
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return 'Timestamp unavailable';
  const datePart = parsed.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: IST_TIME_ZONE,
  });
  const istShifted = new Date(parsed.getTime() + IST_OFFSET_MS);
  const hh = String(istShifted.getUTCHours()).padStart(2, '0');
  const mm = String(istShifted.getUTCMinutes()).padStart(2, '0');
  return `${datePart}, ${hh}:${mm} IST`;
}

/**
 * Formats an article's age relative to a reference UTC ISO timestamp (e.g. edition generatedAt).
 */
export function formatArticleAgeLabel(
  publishedIso: string | null | undefined,
  referenceIso: string | null | undefined
): string | null {
  if (!publishedIso || !referenceIso) return null;
  const pubMs = Date.parse(publishedIso);
  const refMs = Date.parse(referenceIso);
  if (Number.isNaN(pubMs) || Number.isNaN(refMs)) return null;
  const diffMs = Math.max(0, refMs - pubMs);
  const totalMinutes = Math.round(diffMs / 60_000);
  if (totalMinutes < 60) {
    return `${totalMinutes}m old`;
  }
  const hours = diffMs / (60 * 60 * 1000);
  if (hours < 24) {
    return `${hours.toFixed(1)}h old`;
  }
  const days = Math.floor(hours / 24);
  const remHours = Math.round(hours - days * 24);
  return remHours > 0 ? `${days}d ${remHours}h old` : `${days}d old`;
}

/**
 * Returns true when a story's original publication timestamp is strictly more than
 * 24 hours older than the edition's generation timestamp.
 */
export function isStoryOlderThan24h(
  publishedIso: string | null | undefined,
  referenceIso: string | null | undefined
): boolean {
  if (!publishedIso || !referenceIso) return false;
  const pubMs = Date.parse(publishedIso);
  const refMs = Date.parse(referenceIso);
  if (Number.isNaN(pubMs) || Number.isNaN(refMs)) return false;
  return refMs - pubMs > TWENTY_FOUR_HOURS_MS;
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

  const dateLabel = validDate.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: IST_TIME_ZONE,
  });
  const dayOfWeek = validDate.toLocaleDateString('en-US', {
    weekday: 'long',
    timeZone: IST_TIME_ZONE,
  });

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
 * keyed by the canonical IST (Asia/Kolkata) edition date (YYYY-MM-DD) for admin review.
 * Preserves `preferredDateKey` verbatim when mapping stored morning drafts so IST
 * edition dates never shift across UTC midnight boundaries.
 * Assigns a clean sequential issue number (e.g. "001", "002") and targets
 * an 8–10 minute total reading duration for newly generated editions.
 */
export function mapGeneratedResponseToDraftEdition(
  payload: GenerationApiResponse,
  nextSequenceNumber = 1,
  preferredDateKey?: string
): Edition {
  const generatedDate = new Date(payload.generatedAt);
  const validDate = Number.isNaN(generatedDate.getTime()) ? new Date() : generatedDate;
  const trimmedPreferred = preferredDateKey?.trim() ?? '';
  const dateKey =
    trimmedPreferred && isValidCalendarDateKey(trimmedPreferred)
      ? trimmedPreferred
      : toCanonicalIstDateKey(validDate);
  const safeSeq = Math.max(1, Math.floor(nextSequenceNumber));
  const issueNumber = String(safeSeq).padStart(3, '0');

  const { dateLabel, dayOfWeek } = formatDateKeyLabelsIst(dateKey);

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
    ...(typeof story.selectionScore === 'number'
      ? {
          adminSelection: {
            score: story.selectionScore,
            reason: story.selectionReason ?? 'Selected as a high-value AI/technology development.',
            pillarLabel: story.editorialPillarLabel,
            breakdown: story.selectionBreakdown,
            ageHours: story.ageHours,
            freshnessBand: story.freshnessBand,
          },
        }
      : {}),
  }));

  const quiz: QuizQuestion[] = payload.edition.quiz.map((q, idx) => ({
    id: `${dateKey}-q-${idx + 1}`,
    prompt: q.prompt,
    options: q.options,
    correctIndex: q.correctIndex,
    explanation: q.explanation,
    sourceSection: q.sourceSection,
  }));

  const estimatedWordCount = [
    ...payload.edition.stories.map((s) => `${s.headline} ${s.summary} ${s.whyItMatters} ${s.whatCanWeLearn}`),
    payload.edition.learningTopic.title,
    payload.edition.learningTopic.explanation,
    payload.edition.learningTopic.realWorldExample,
    payload.edition.wordOfTheDay.meaning,
    payload.edition.wordOfTheDay.exampleSentence,
    payload.edition.didYouKnow.fact,
    payload.edition.didYouKnow.explanation,
    ...payload.edition.quiz.map((q) => `${q.prompt} ${q.options.join(' ')} ${q.explanation}`),
  ]
    .join(' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;

  const modelTotalMinutes =
    stories.reduce((sum, s) => sum + s.readingTimeMinutes, 0) +
    payload.edition.learningTopic.readingTimeMinutes +
    2;
  const readingPaceMinutes = Math.round(estimatedWordCount / 180) + 1;
  // Target 8–10 minutes for newly generated editions without altering historical editions
  const totalReadMinutes = Math.min(10, Math.max(8, Math.round((modelTotalMinutes + readingPaceMinutes) / 2)));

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
    offTopicSkippedCount: payload.offTopicSkippedCount,
    lowValueSkippedCount: payload.lowValueSkippedCount,
    freshnessWindowHours: payload.freshnessWindowHours,
    usedFallbackFreshness: payload.usedFallbackFreshness,
    stories,
    learningTopic: payload.edition.learningTopic,
    wordOfTheDay: payload.edition.wordOfTheDay,
    didYouKnow: payload.edition.didYouKnow,
    quiz,
  };
}
