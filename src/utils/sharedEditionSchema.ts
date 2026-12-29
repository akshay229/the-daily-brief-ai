import type { Edition, EditionSourceSummary, NewsStory, QuizQuestion } from '../types/edition';

const UTC_DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ALLOWED_MOTIFS = new Set(['transit', 'canopy', 'ledger', 'coastal', 'health', 'civic']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isSafeHttpUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function toCanonicalUtcDateKey(dateInput: Date | string = new Date()): string {
  if (typeof dateInput === 'string' && UTC_DATE_KEY_RE.test(dateInput.trim())) {
    return dateInput.trim();
  }
  const parsed = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  const safeDate = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  const y = safeDate.getUTCFullYear();
  const m = String(safeDate.getUTCMonth() + 1).padStart(2, '0');
  const d = String(safeDate.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isValidCanonicalDateKey(value: string): boolean {
  if (!UTC_DATE_KEY_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Strips any optional, undefined, or UI-only fields (like isCurrent or imageUrl)
 * so the written Firestore document strictly satisfies `firestore.rules` hasOnly checks.
 */
export function buildFirestoreEditionPayload<TTimestamp>(
  edition: Edition,
  publishedByUid: string,
  publishedAtValue: TTimestamp
): Record<string, unknown> {
  const dateKey = toCanonicalUtcDateKey(edition.isoDate || edition.generatedAt || new Date());

  const stories = edition.stories.slice(0, 3).map((story, idx) => {
    const source: Record<string, unknown> = {
      publication: story.source.publication.trim(),
      note: story.source.note.trim(),
      url: (story.source.url ?? '').trim(),
      publishedAt: story.source.publishedAt ?? null,
      isVerifiedExternal: true,
    };
    if (story.source.referenceCode?.trim()) {
      source.referenceCode = story.source.referenceCode.trim();
    }

    const out: Record<string, unknown> = {
      id: `${dateKey}-story-${idx + 1}`,
      rank: idx === 0 ? 'lead' : 'secondary',
      category: story.category.trim(),
      readingTimeMinutes: story.readingTimeMinutes,
      headline: story.headline.trim(),
      summary: story.summary.trim(),
      whyItMatters: story.whyItMatters.trim(),
      byline: story.byline.trim(),
      imageAlt: story.imageAlt.trim(),
      accentMotif: ALLOWED_MOTIFS.has(story.accentMotif) ? story.accentMotif : 'ledger',
      source,
    };
    if (story.originalHeadline?.trim()) {
      out.originalHeadline = story.originalHeadline.trim();
    }
    if (story.whatCanWeLearn?.trim()) {
      out.whatCanWeLearn = story.whatCanWeLearn.trim();
    }
    return out;
  });

  const quiz = edition.quiz.slice(0, 3).map((q, idx) => ({
    id: `${dateKey}-q-${idx + 1}`,
    prompt: q.prompt.trim(),
    options: q.options.map((o) => o.trim()),
    correctIndex: q.correctIndex,
    explanation: q.explanation.trim(),
    sourceSection: q.sourceSection.trim(),
  }));

  const payload: Record<string, unknown> = {
    id: dateKey,
    status: 'published',
    editionType: 'generated',
    issueNumber: edition.issueNumber.trim() || `ISSUE ${dateKey}`,
    dateLabel: edition.dateLabel.trim(),
    isoDate: dateKey,
    dayOfWeek: edition.dayOfWeek.trim(),
    totalReadMinutes: edition.totalReadMinutes,
    sampleLabel: 'Official Published Edition',
    themeNote: edition.themeNote.trim(),
    generatedAt: edition.generatedAt ?? new Date().toISOString(),
    publishedAt: publishedAtValue,
    publishedBy: publishedByUid,
    model: edition.model ?? 'gemini-helium',
    stories,
    learningTopic: {
      category: edition.learningTopic.category.trim(),
      readingTimeMinutes: edition.learningTopic.readingTimeMinutes,
      title: edition.learningTopic.title.trim(),
      subtitle: edition.learningTopic.subtitle.trim(),
      explanation: edition.learningTopic.explanation.trim(),
      realWorldExample: edition.learningTopic.realWorldExample.trim(),
      keyTakeaway: edition.learningTopic.keyTakeaway.trim(),
    },
    wordOfTheDay: {
      word: edition.wordOfTheDay.word.trim(),
      pronunciation: edition.wordOfTheDay.pronunciation.trim(),
      partOfSpeech: edition.wordOfTheDay.partOfSpeech.trim(),
      etymology: edition.wordOfTheDay.etymology.trim(),
      meaning: edition.wordOfTheDay.meaning.trim(),
      exampleSentence: edition.wordOfTheDay.exampleSentence.trim(),
    },
    didYouKnow: {
      title: edition.didYouKnow.title.trim(),
      fact: edition.didYouKnow.fact.trim(),
      explanation: edition.didYouKnow.explanation.trim(),
    },
    quiz,
  };

  if (typeof edition.collectedCount === 'number') {
    payload.collectedCount = edition.collectedCount;
  }
  if (typeof edition.duplicatesRemoved === 'number') {
    payload.duplicatesRemoved = edition.duplicatesRemoved;
  }
  if (typeof edition.eventsMergedCount === 'number') {
    payload.eventsMergedCount = edition.eventsMergedCount;
  }
  if (typeof edition.historySkippedCount === 'number') {
    payload.historySkippedCount = edition.historySkippedCount;
  }
  if (Array.isArray(edition.sourcesSummary) && edition.sourcesSummary.length > 0) {
    payload.sourcesSummary = edition.sourcesSummary.slice(0, 20).map((s) => {
      const item: Record<string, unknown> = {
        publisher: s.publisher,
        name: s.name,
        succeeded: Boolean(s.succeeded),
        itemCount: s.itemCount,
      };
      if (s.error?.trim()) {
        item.error = s.error.trim().slice(0, 300);
      }
      return item;
    });
  }

  return payload;
}

function parseTimestampIso(value: unknown): string | undefined {
  if (typeof value === 'string' && !Number.isNaN(Date.parse(value))) {
    return value;
  }
  if (isRecord(value) && typeof value.toDate === 'function') {
    const dt = (value.toDate as () => Date)();
    if (dt instanceof Date && !Number.isNaN(dt.getTime())) {
      return dt.toISOString();
    }
  }
  return undefined;
}

/**
 * Validates a raw Firestore document before converting it to the app's Edition type.
 * Returns null if the document is malformed, unpublished, or missing verified source links.
 */
export function parseSharedEditionDocument(raw: unknown): Edition | null {
  if (!isRecord(raw)) return null;
  if (raw.status !== 'published' || raw.editionType !== 'generated') return null;
  if (typeof raw.id !== 'string' || !isValidCanonicalDateKey(raw.id)) return null;
  if (typeof raw.isoDate !== 'string' || raw.isoDate !== raw.id) return null;
  if (typeof raw.issueNumber !== 'string' || typeof raw.dateLabel !== 'string' || typeof raw.dayOfWeek !== 'string') {
    return null;
  }
  if (typeof raw.totalReadMinutes !== 'number' || typeof raw.themeNote !== 'string') {
    return null;
  }
  if (!Array.isArray(raw.stories) || raw.stories.length !== 3) return null;
  if (!Array.isArray(raw.quiz) || raw.quiz.length !== 3) return null;
  if (!isRecord(raw.learningTopic) || !isRecord(raw.wordOfTheDay) || !isRecord(raw.didYouKnow)) {
    return null;
  }

  const stories: NewsStory[] = [];
  for (const s of raw.stories) {
    if (!isRecord(s) || !isRecord(s.source)) return null;
    if (
      typeof s.id !== 'string' ||
      typeof s.category !== 'string' ||
      typeof s.readingTimeMinutes !== 'number' ||
      typeof s.headline !== 'string' ||
      typeof s.summary !== 'string' ||
      typeof s.whyItMatters !== 'string' ||
      typeof s.byline !== 'string' ||
      typeof s.imageAlt !== 'string' ||
      !isSafeHttpUrl(s.source.url) ||
      s.source.isVerifiedExternal !== true ||
      typeof s.source.publication !== 'string' ||
      typeof s.source.note !== 'string'
    ) {
      return null;
    }

    stories.push({
      id: s.id,
      rank: s.rank === 'lead' ? 'lead' : 'secondary',
      category: s.category,
      readingTimeMinutes: s.readingTimeMinutes,
      headline: s.headline,
      originalHeadline: typeof s.originalHeadline === 'string' ? s.originalHeadline : undefined,
      summary: s.summary,
      whyItMatters: s.whyItMatters,
      whatCanWeLearn: typeof s.whatCanWeLearn === 'string' ? s.whatCanWeLearn : undefined,
      byline: s.byline,
      imageAlt: s.imageAlt,
      accentMotif:
        typeof s.accentMotif === 'string' && ALLOWED_MOTIFS.has(s.accentMotif)
          ? (s.accentMotif as NewsStory['accentMotif'])
          : 'ledger',
      source: {
        publication: s.source.publication,
        referenceCode: typeof s.source.referenceCode === 'string' ? s.source.referenceCode : undefined,
        note: s.source.note,
        url: s.source.url,
        publishedAt: typeof s.source.publishedAt === 'string' ? s.source.publishedAt : null,
        isVerifiedExternal: true,
      },
    });
  }

  const quiz: QuizQuestion[] = [];
  for (const q of raw.quiz) {
    if (!isRecord(q) || !Array.isArray(q.options)) return null;
    const options = q.options.filter((o): o is string => typeof o === 'string');
    if (
      typeof q.id !== 'string' ||
      typeof q.prompt !== 'string' ||
      typeof q.correctIndex !== 'number' ||
      typeof q.explanation !== 'string' ||
      typeof q.sourceSection !== 'string' ||
      options.length < 3 ||
      q.correctIndex < 0 ||
      q.correctIndex >= options.length
    ) {
      return null;
    }
    quiz.push({
      id: q.id,
      prompt: q.prompt,
      options,
      correctIndex: q.correctIndex,
      explanation: q.explanation,
      sourceSection: q.sourceSection,
    });
  }

  const lt = raw.learningTopic;
  const wotd = raw.wordOfTheDay;
  const dyk = raw.didYouKnow;
  if (
    typeof lt.category !== 'string' ||
    typeof lt.readingTimeMinutes !== 'number' ||
    typeof lt.title !== 'string' ||
    typeof lt.subtitle !== 'string' ||
    typeof lt.explanation !== 'string' ||
    typeof lt.realWorldExample !== 'string' ||
    typeof lt.keyTakeaway !== 'string' ||
    typeof wotd.word !== 'string' ||
    typeof wotd.pronunciation !== 'string' ||
    typeof wotd.partOfSpeech !== 'string' ||
    typeof wotd.etymology !== 'string' ||
    typeof wotd.meaning !== 'string' ||
    typeof wotd.exampleSentence !== 'string' ||
    typeof dyk.title !== 'string' ||
    typeof dyk.fact !== 'string' ||
    typeof dyk.explanation !== 'string'
  ) {
    return null;
  }

  const sourcesSummary = Array.isArray(raw.sourcesSummary)
    ? raw.sourcesSummary
        .filter((item): item is Record<string, unknown> => isRecord(item))
        .map(
          (item): EditionSourceSummary => ({
            publisher: typeof item.publisher === 'string' ? item.publisher : '',
            name: typeof item.name === 'string' ? item.name : '',
            succeeded: Boolean(item.succeeded),
            itemCount: typeof item.itemCount === 'number' ? item.itemCount : 0,
            ...(typeof item.error === 'string' ? { error: item.error } : {}),
          })
        )
        .filter((item) => Boolean(item.publisher && item.name))
    : undefined;

  return {
    id: raw.id,
    status: 'published',
    editionType: 'generated',
    issueNumber: raw.issueNumber,
    dateLabel: raw.dateLabel,
    isoDate: raw.isoDate,
    dayOfWeek: raw.dayOfWeek,
    totalReadMinutes: raw.totalReadMinutes,
    isCurrent: false,
    sampleLabel: typeof raw.sampleLabel === 'string' ? raw.sampleLabel : 'Official Published Edition',
    themeNote: raw.themeNote,
    generatedAt: typeof raw.generatedAt === 'string' ? raw.generatedAt : undefined,
    publishedAt: parseTimestampIso(raw.publishedAt),
    publishedBy: typeof raw.publishedBy === 'string' ? raw.publishedBy : undefined,
    model: typeof raw.model === 'string' ? raw.model : undefined,
    collectedCount: typeof raw.collectedCount === 'number' ? raw.collectedCount : undefined,
    duplicatesRemoved: typeof raw.duplicatesRemoved === 'number' ? raw.duplicatesRemoved : undefined,
    eventsMergedCount: typeof raw.eventsMergedCount === 'number' ? raw.eventsMergedCount : undefined,
    historySkippedCount: typeof raw.historySkippedCount === 'number' ? raw.historySkippedCount : undefined,
    sourcesSummary,
    stories,
    learningTopic: {
      category: lt.category,
      readingTimeMinutes: lt.readingTimeMinutes,
      title: lt.title,
      subtitle: lt.subtitle,
      explanation: lt.explanation,
      realWorldExample: lt.realWorldExample,
      keyTakeaway: lt.keyTakeaway,
    },
    wordOfTheDay: {
      word: wotd.word,
      pronunciation: wotd.pronunciation,
      partOfSpeech: wotd.partOfSpeech,
      etymology: wotd.etymology,
      meaning: wotd.meaning,
      exampleSentence: wotd.exampleSentence,
    },
    didYouKnow: {
      title: dyk.title,
      fact: dyk.fact,
      explanation: dyk.explanation,
    },
    quiz,
  };
}

export function sortPublishedEditionsDesc(editions: Edition[]): Edition[] {
  return [...editions].sort((a, b) => {
    const dateCmp = b.isoDate.localeCompare(a.isoDate);
    if (dateCmp !== 0) return dateCmp;
    return (b.publishedAt ?? b.generatedAt ?? '').localeCompare(a.publishedAt ?? a.generatedAt ?? '');
  });
}
