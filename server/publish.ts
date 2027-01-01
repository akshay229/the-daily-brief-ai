export interface CanonicalPublishedSource {
  publication: string;
  referenceCode?: string;
  note: string;
  url: string;
  publishedAt: string | null;
  isVerifiedExternal: true;
}

export interface CanonicalPublishedStory {
  id: string;
  rank: 'lead' | 'secondary';
  category: string;
  readingTimeMinutes: number;
  headline: string;
  originalHeadline?: string;
  summary: string;
  whyItMatters: string;
  whatCanWeLearn?: string;
  byline: string;
  imageAlt: string;
  accentMotif: 'transit' | 'canopy' | 'ledger' | 'coastal' | 'health' | 'civic';
  source: CanonicalPublishedSource;
}

export interface CanonicalPublishedEdition {
  id: string;
  status: 'published';
  editionType: 'generated';
  issueNumber: string;
  dateLabel: string;
  isoDate: string;
  dayOfWeek: string;
  totalReadMinutes: number;
  sampleLabel: string;
  themeNote: string;
  generatedAt: string;
  model: string;
  collectedCount?: number;
  duplicatesRemoved?: number;
  eventsMergedCount?: number;
  historySkippedCount?: number;
  sourcesSummary?: Array<{
    publisher: string;
    name: string;
    succeeded: boolean;
    itemCount: number;
    error?: string;
  }>;
  stories: CanonicalPublishedStory[];
  learningTopic: {
    category: string;
    readingTimeMinutes: number;
    title: string;
    subtitle: string;
    explanation: string;
    realWorldExample: string;
    keyTakeaway: string;
  };
  wordOfTheDay: {
    word: string;
    pronunciation: string;
    partOfSpeech: string;
    etymology: string;
    meaning: string;
    exampleSentence: string;
  };
  didYouKnow: {
    title: string;
    fact: string;
    explanation: string;
  };
  quiz: Array<{
    id: string;
    prompt: string;
    options: string[];
    correctIndex: number;
    explanation: string;
    sourceSection: string;
  }>;
}

export type PublishValidationResult =
  | { ok: true; edition: CanonicalPublishedEdition }
  | { ok: false; statusCode: number; code: string; error: string };

const ALLOWED_MOTIFS = new Set(['transit', 'canopy', 'ledger', 'coastal', 'health', 'civic']);
const UTC_DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function readBoundedString(value: unknown, maxLen: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLen) return null;
  return trimmed;
}

function readOptionalBoundedString(value: unknown, maxLen: number): string | undefined | null {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  if (trimmed.length > maxLen) return null;
  return trimmed;
}

function readBoundedInt(value: unknown, minVal: number, maxVal: number): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value)) return null;
  if (value < minVal || value > maxVal) return null;
  return value;
}

function isSafeHttpUrl(rawUrl: string): boolean {
  if (rawUrl.length > 1000) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isValidUtcDateKey(value: string): boolean {
  if (!UTC_DATE_KEY_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function toUtcDateKey(dateInput: Date | string, nowMs = Date.now()): string {
  const parsed = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  const safeDate = Number.isNaN(parsed.getTime()) ? new Date(nowMs) : parsed;
  const y = safeDate.getUTCFullYear();
  const m = String(safeDate.getUTCMonth() + 1).padStart(2, '0');
  const d = String(safeDate.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function toIstDateKey(dateInput: Date | string, nowMs = Date.now()): string {
  const parsed = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  const safeDate = Number.isNaN(parsed.getTime()) ? new Date(nowMs) : parsed;
  const istDate = new Date(safeDate.getTime() + IST_OFFSET_MS);
  const y = istDate.getUTCFullYear();
  const m = String(istDate.getUTCMonth() + 1).padStart(2, '0');
  const d = String(istDate.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isFutureDateKey(dateKey: string, nowMs = Date.now()): boolean {
  const todayIstKey = toIstDateKey(new Date(nowMs), nowMs);
  return dateKey > todayIstKey;
}

function fail(statusCode: number, code: string, error: string): PublishValidationResult {
  return { ok: false, statusCode, code, error };
}

/**
 * Strictly validates, canonicalizes, and strips unknown/shadow fields from an
 * edition draft before the administrator writes it to shared Firestore storage.
 */
export function validateEditionForPublish(
  rawEdition: unknown,
  existingDatesInput?: unknown,
  nowMs = Date.now()
): PublishValidationResult {
  if (!isRecord(rawEdition)) {
    return fail(400, 'INVALID_EDITION', 'Edition payload must be a JSON object.');
  }

  const rawDate =
    typeof rawEdition.isoDate === 'string' && UTC_DATE_KEY_RE.test(rawEdition.isoDate.trim())
      ? rawEdition.isoDate.trim()
      : typeof rawEdition.id === 'string' && UTC_DATE_KEY_RE.test(rawEdition.id.trim())
      ? rawEdition.id.trim()
      : '';

  if (!rawDate || !isValidUtcDateKey(rawDate)) {
    return fail(
      400,
      'INVALID_EDITION_DATE',
      'Published editions require a valid canonical IST date key (YYYY-MM-DD).'
    );
  }

  if (isFutureDateKey(rawDate, nowMs)) {
    return fail(
      400,
      'FUTURE_EDITION_DATE',
      'Cannot publish an edition dated in the future.'
    );
  }

  // Prevent duplicate publication date when existing published dates are supplied
  if (Array.isArray(existingDatesInput)) {
    const existingSet = new Set(
      existingDatesInput
        .filter((d): d is string => typeof d === 'string')
        .map((d) => d.trim())
    );
    if (existingSet.has(rawDate)) {
      return fail(
        409,
        'DUPLICATE_EDITION_DATE',
        `An official edition has already been published for ${rawDate}. Remove the existing edition first or wait until the next publication day.`
      );
    }
  }

  const issueNumber = readBoundedString(rawEdition.issueNumber, 40) ?? `ISSUE ${rawDate}`;
  const dateLabel = readBoundedString(rawEdition.dateLabel, 80);
  const dayOfWeek = readBoundedString(rawEdition.dayOfWeek, 24);
  const totalReadMinutes = readBoundedInt(rawEdition.totalReadMinutes, 1, 30);
  const themeNote = readBoundedString(rawEdition.themeNote, 400);
  const generatedAtRaw = readBoundedString(rawEdition.generatedAt, 40);
  const model = readBoundedString(rawEdition.model, 80);

  if (!dateLabel || !dayOfWeek || totalReadMinutes === null || !themeNote || !generatedAtRaw || !model) {
    return fail(400, 'INVALID_EDITION_METADATA', 'Edition metadata fields are missing or invalid.');
  }

  if (Number.isNaN(Date.parse(generatedAtRaw))) {
    return fail(400, 'INVALID_GENERATED_AT', 'Edition generatedAt timestamp must be a valid ISO date.');
  }

  const storiesRaw = rawEdition.stories;
  if (!Array.isArray(storiesRaw) || storiesRaw.length !== 3) {
    return fail(400, 'INVALID_STORY_COUNT', 'Every published edition must contain exactly 3 news stories.');
  }

  const stories: CanonicalPublishedStory[] = [];
  const seenUrls = new Set<string>();

  for (let i = 0; i < 3; i += 1) {
    const s = storiesRaw[i];
    if (!isRecord(s)) {
      return fail(400, 'INVALID_STORY', `Story ${i + 1} is malformed.`);
    }
    const category = readBoundedString(s.category, 80);
    const readingTimeMinutes = readBoundedInt(s.readingTimeMinutes, 1, 15);
    const headline = readBoundedString(s.headline, 300);
    const originalHeadline = readOptionalBoundedString(s.originalHeadline, 400);
    const summary = readBoundedString(s.summary, 2000);
    const whyItMatters = readBoundedString(s.whyItMatters, 2000);
    const whatCanWeLearn = readOptionalBoundedString(s.whatCanWeLearn, 2000);
    const byline = readBoundedString(s.byline, 120);
    const imageAlt = readBoundedString(s.imageAlt, 300);
    const accentMotif = typeof s.accentMotif === 'string' && ALLOWED_MOTIFS.has(s.accentMotif)
      ? (s.accentMotif as CanonicalPublishedStory['accentMotif'])
      : null;

    if (
      !category ||
      readingTimeMinutes === null ||
      !headline ||
      originalHeadline === null ||
      !summary ||
      !whyItMatters ||
      whatCanWeLearn === null ||
      !byline ||
      !imageAlt ||
      !accentMotif
    ) {
      return fail(400, 'INVALID_STORY', `Story ${i + 1} has missing or invalid editorial fields.`);
    }

    const src = s.source;
    if (!isRecord(src)) {
      return fail(400, 'INVALID_SOURCE', `Story ${i + 1} is missing source attribution.`);
    }
    const publication = readBoundedString(src.publication, 120);
    const note = readBoundedString(src.note, 500);
    const url = readBoundedString(src.url, 1000);
    const referenceCode = readOptionalBoundedString(src.referenceCode, 80);
    const publishedAt =
      src.publishedAt === null || src.publishedAt === undefined
        ? null
        : readBoundedString(src.publishedAt, 40);

    if (!publication || !note || !url || !isSafeHttpUrl(url) || referenceCode === null || src.isVerifiedExternal !== true) {
      return fail(
        400,
        'INVALID_SOURCE',
        `Story ${i + 1} must include a verified http/https original source URL and publisher attribution.`
      );
    }

    if (src.publishedAt !== null && src.publishedAt !== undefined && (!publishedAt || Number.isNaN(Date.parse(publishedAt)))) {
      return fail(400, 'INVALID_SOURCE_DATE', `Story ${i + 1} has an invalid source publication date.`);
    }

    const normalizedUrl = url.toLowerCase();
    if (seenUrls.has(normalizedUrl)) {
      return fail(400, 'DUPLICATE_STORY_URL', 'Published editions cannot repeat the same source URL.');
    }
    seenUrls.add(normalizedUrl);

    const storyObj: CanonicalPublishedStory = {
      id: `${rawDate}-story-${i + 1}`,
      rank: i === 0 ? 'lead' : 'secondary',
      category,
      readingTimeMinutes,
      headline,
      summary,
      whyItMatters,
      byline,
      imageAlt,
      accentMotif,
      source: {
        publication,
        note,
        url,
        publishedAt,
        isVerifiedExternal: true,
        ...(referenceCode ? { referenceCode } : {}),
      },
      ...(originalHeadline ? { originalHeadline } : {}),
      ...(whatCanWeLearn ? { whatCanWeLearn } : {}),
    };
    stories.push(storyObj);
  }

  const lt = rawEdition.learningTopic;
  if (!isRecord(lt)) {
    return fail(400, 'INVALID_LEARNING_TOPIC', 'Learning topic is missing or invalid.');
  }
  const learningTopic = {
    category: readBoundedString(lt.category, 80),
    readingTimeMinutes: readBoundedInt(lt.readingTimeMinutes, 1, 15),
    title: readBoundedString(lt.title, 200),
    subtitle: readBoundedString(lt.subtitle, 400),
    explanation: readBoundedString(lt.explanation, 3000),
    realWorldExample: readBoundedString(lt.realWorldExample, 2500),
    keyTakeaway: readBoundedString(lt.keyTakeaway, 1000),
  };
  if (
    !learningTopic.category ||
    learningTopic.readingTimeMinutes === null ||
    !learningTopic.title ||
    !learningTopic.subtitle ||
    !learningTopic.explanation ||
    !learningTopic.realWorldExample ||
    !learningTopic.keyTakeaway
  ) {
    return fail(400, 'INVALID_LEARNING_TOPIC', 'Learning topic fields are missing or invalid.');
  }

  const wotd = rawEdition.wordOfTheDay;
  if (!isRecord(wotd)) {
    return fail(400, 'INVALID_WORD_OF_THE_DAY', 'Word of the day is missing or invalid.');
  }
  const wordOfTheDay = {
    word: readBoundedString(wotd.word, 80),
    pronunciation: readBoundedString(wotd.pronunciation, 100),
    partOfSpeech: readBoundedString(wotd.partOfSpeech, 40),
    etymology: readBoundedString(wotd.etymology, 500),
    meaning: readBoundedString(wotd.meaning, 1000),
    exampleSentence: readBoundedString(wotd.exampleSentence, 1000),
  };
  if (
    !wordOfTheDay.word ||
    !wordOfTheDay.pronunciation ||
    !wordOfTheDay.partOfSpeech ||
    !wordOfTheDay.etymology ||
    !wordOfTheDay.meaning ||
    !wordOfTheDay.exampleSentence
  ) {
    return fail(400, 'INVALID_WORD_OF_THE_DAY', 'Word of the day fields are missing or invalid.');
  }

  const dyk = rawEdition.didYouKnow;
  if (!isRecord(dyk)) {
    return fail(400, 'INVALID_DID_YOU_KNOW', 'Did You Know fact is missing or invalid.');
  }
  const didYouKnow = {
    title: readBoundedString(dyk.title, 200),
    fact: readBoundedString(dyk.fact, 1500),
    explanation: readBoundedString(dyk.explanation, 2000),
  };
  if (!didYouKnow.title || !didYouKnow.fact || !didYouKnow.explanation) {
    return fail(400, 'INVALID_DID_YOU_KNOW', 'Did You Know fields are missing or invalid.');
  }

  const quizRaw = rawEdition.quiz;
  if (!Array.isArray(quizRaw) || quizRaw.length !== 3) {
    return fail(400, 'INVALID_QUIZ_COUNT', 'Every published edition must contain exactly 3 quiz questions.');
  }

  const quiz: CanonicalPublishedEdition['quiz'] = [];
  for (let i = 0; i < 3; i += 1) {
    const q = quizRaw[i];
    if (!isRecord(q)) {
      return fail(400, 'INVALID_QUIZ_ITEM', `Quiz question ${i + 1} is malformed.`);
    }
    const prompt = readBoundedString(q.prompt, 500);
    const explanation = readBoundedString(q.explanation, 1500);
    const sourceSection = readBoundedString(q.sourceSection, 120);
    const optionsRaw = q.options;
    if (!Array.isArray(optionsRaw) || optionsRaw.length < 3 || optionsRaw.length > 4) {
      return fail(400, 'INVALID_QUIZ_ITEM', `Quiz question ${i + 1} must have 3 or 4 options.`);
    }
    const options: string[] = [];
    for (const opt of optionsRaw) {
      const cleaned = readBoundedString(opt, 400);
      if (!cleaned) {
        return fail(400, 'INVALID_QUIZ_ITEM', `Quiz question ${i + 1} contains an invalid option.`);
      }
      options.push(cleaned);
    }
    if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) {
      return fail(400, 'INVALID_QUIZ_ITEM', `Quiz question ${i + 1} contains duplicate options.`);
    }
    const correctIndex = readBoundedInt(q.correctIndex, 0, options.length - 1);
    if (!prompt || !explanation || !sourceSection || correctIndex === null) {
      return fail(400, 'INVALID_QUIZ_ITEM', `Quiz question ${i + 1} fields are missing or invalid.`);
    }
    quiz.push({
      id: `${rawDate}-q-${i + 1}`,
      prompt,
      options,
      correctIndex,
      explanation,
      sourceSection,
    });
  }

  const collectedCount =
    rawEdition.collectedCount === undefined ? undefined : readBoundedInt(rawEdition.collectedCount, 0, 1000);
  const duplicatesRemoved =
    rawEdition.duplicatesRemoved === undefined ? undefined : readBoundedInt(rawEdition.duplicatesRemoved, 0, 1000);
  const eventsMergedCount =
    rawEdition.eventsMergedCount === undefined ? undefined : readBoundedInt(rawEdition.eventsMergedCount, 0, 1000);
  const historySkippedCount =
    rawEdition.historySkippedCount === undefined ? undefined : readBoundedInt(rawEdition.historySkippedCount, 0, 1000);

  if (
    collectedCount === null ||
    duplicatesRemoved === null ||
    eventsMergedCount === null ||
    historySkippedCount === null
  ) {
    return fail(400, 'INVALID_COUNTS', 'Edition count metrics must be non-negative integers <= 1000.');
  }

  let sourcesSummary: CanonicalPublishedEdition['sourcesSummary'];
  if (rawEdition.sourcesSummary !== undefined) {
    if (!Array.isArray(rawEdition.sourcesSummary) || rawEdition.sourcesSummary.length > 20) {
      return fail(400, 'INVALID_SOURCES_SUMMARY', 'sourcesSummary must be an array of at most 20 items.');
    }
    sourcesSummary = [];
    for (const entry of rawEdition.sourcesSummary) {
      if (!isRecord(entry)) {
        return fail(400, 'INVALID_SOURCES_SUMMARY', 'sourcesSummary entries must be objects.');
      }
      const publisher = readBoundedString(entry.publisher, 120);
      const name = readBoundedString(entry.name, 160);
      const itemCount = readBoundedInt(entry.itemCount, 0, 1000);
      const errMsg = readOptionalBoundedString(entry.error, 300);
      if (!publisher || !name || typeof entry.succeeded !== 'boolean' || itemCount === null || errMsg === null) {
        return fail(400, 'INVALID_SOURCES_SUMMARY', 'sourcesSummary entry has invalid fields.');
      }
      sourcesSummary.push({
        publisher,
        name,
        succeeded: entry.succeeded,
        itemCount,
        ...(errMsg ? { error: errMsg } : {}),
      });
    }
  }

  const canonical: CanonicalPublishedEdition = {
    id: rawDate,
    status: 'published',
    editionType: 'generated',
    issueNumber,
    dateLabel,
    isoDate: rawDate,
    dayOfWeek,
    totalReadMinutes,
    sampleLabel: 'Official Published Edition',
    themeNote,
    generatedAt: new Date(generatedAtRaw).toISOString(),
    model,
    ...(collectedCount !== undefined ? { collectedCount } : {}),
    ...(duplicatesRemoved !== undefined ? { duplicatesRemoved } : {}),
    ...(eventsMergedCount !== undefined ? { eventsMergedCount } : {}),
    ...(historySkippedCount !== undefined ? { historySkippedCount } : {}),
    ...(sourcesSummary ? { sourcesSummary } : {}),
    stories,
    learningTopic: {
      category: learningTopic.category,
      readingTimeMinutes: learningTopic.readingTimeMinutes,
      title: learningTopic.title,
      subtitle: learningTopic.subtitle,
      explanation: learningTopic.explanation,
      realWorldExample: learningTopic.realWorldExample,
      keyTakeaway: learningTopic.keyTakeaway,
    },
    wordOfTheDay: {
      word: wordOfTheDay.word,
      pronunciation: wordOfTheDay.pronunciation,
      partOfSpeech: wordOfTheDay.partOfSpeech,
      etymology: wordOfTheDay.etymology,
      meaning: wordOfTheDay.meaning,
      exampleSentence: wordOfTheDay.exampleSentence,
    },
    didYouKnow: {
      title: didYouKnow.title,
      fact: didYouKnow.fact,
      explanation: didYouKnow.explanation,
    },
    quiz,
  };

  return { ok: true, edition: canonical };
}
