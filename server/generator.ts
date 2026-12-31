import { GoogleGenAI } from '@google/genai';
import type { ContentHistoryPayload } from '../src/types/edition.ts';
import { createEmptyContentHistory } from '../src/utils/history.ts';
import {
  buildInsufficientFreshStoriesMessage,
  checkAvoidablePublisherConcentration,
  EDITORIAL_PILLAR_LABELS,
  filterFreshArticles,
  filterQualityArticles,
  PRIMARY_FRESHNESS_MS,
  resolveFreshnessWindowHours,
  selectCandidatesForEditorialDiversity,
  type EditorialPillar,
  type EditorialScoreBreakdown,
  type FreshnessBand,
  type FreshnessWindowHours,
} from './editorial.ts';
import { clusterArticlesByEvent, findIntraEditionEventCollisions } from './events.ts';
import { findRepetitionViolations, type RepetitionViolation } from './history.ts';
import { canonicalizeUrl } from './rss.ts';
import { filterAiTechArticles } from './topic.ts';
import type { CollectedArticle, FeedFetchDiagnostic } from './types.ts';

export class GenerationError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode: number, code: string) {
    super(message);
    this.name = 'GenerationError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface GeneratedStoryPayload {
  category: string;
  headline: string;
  originalHeadline: string;
  readingTimeMinutes: number;
  summary: string;
  whyItMatters: string;
  whatCanWeLearn: string;
  publisher: string;
  sourceUrl: string;
  sourcePublishedAt: string | null;
  // Admin-only draft review metadata (stripped before public Firestore persistence)
  selectionScore?: number;
  selectionReason?: string;
  selectionBreakdown?: EditorialScoreBreakdown;
  editorialPillar?: EditorialPillar;
  editorialPillarLabel?: string;
  ageHours?: number;
  freshnessBand?: FreshnessBand;
}

export interface GeneratedEditionPayload {
  stories: GeneratedStoryPayload[];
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
    prompt: string;
    options: string[];
    correctIndex: number;
    explanation: string;
    sourceSection: string;
  }>;
}

export interface ValidatedEditionResult {
  edition: GeneratedEditionPayload;
  generatedAt: string;
  model: string;
  freshnessWindowHours: FreshnessWindowHours;
  usedFallbackFreshness: boolean;
  lowValueSkippedCount?: number;
  qualitySkippedReasons?: Record<string, number>;
  sourcesSummary: Array<{
    publisher: string;
    name: string;
    succeeded: boolean;
    itemCount: number;
    error?: string;
  }>;
}

export const DEFAULT_GEMINI_MODEL = 'gemini-helium';

const DEPRECATED_GEMINI_MODELS = new Set([
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-pro',
  'gemini-2.0-flash',
  'gemini-2.0-pro',
  'gemini-2.0-flash-thinking',
  'lyria-realtime-exp',
]);

const VALID_MODEL_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{1,63}$/i;

/**
 * Resolves and validates the configured Gemini model ID from options or GEMINI_MODEL env var.
 * Rejects deprecated/retiring models and malformed identifiers.
 */
export function resolveGeminiModel(configuredModel?: string): string {
  const candidate = (configuredModel ?? process.env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL).trim();
  if (!candidate) {
    return DEFAULT_GEMINI_MODEL;
  }

  const normalized = candidate.toLowerCase();
  if (DEPRECATED_GEMINI_MODELS.has(normalized)) {
    throw new GenerationError(
      'The configured AI model is deprecated and not supported. Update GEMINI_MODEL on the server.',
      500,
      'INVALID_MODEL_CONFIG'
    );
  }

  if (!VALID_MODEL_ID_PATTERN.test(candidate)) {
    throw new GenerationError(
      'The configured AI model identifier is invalid. Update GEMINI_MODEL on the server.',
      500,
      'INVALID_MODEL_CONFIG'
    );
  }

  return candidate;
}

const EDITION_JSON_SCHEMA = {
  type: 'object',
  properties: {
    stories: {
      type: 'array',
      description:
        'Exactly 3 distinct AI and technology news briefings grounded in the provided RSS items (excluding unrelated politics, sports, celebrity, entertainment, or general world news).',
      items: {
        type: 'object',
        properties: {
          sourceUrl: {
            type: 'string',
            description: 'Exact unmodified URL of the selected RSS article.',
          },
          category: {
            type: 'string',
            description: 'Concise AI/tech category such as Artificial Intelligence, Robotics & Automation, Cybersecurity, Software & Computing, or Tech & Society.',
          },
          headline: {
            type: 'string',
            description: 'Clear, accurate, neutral newspaper headline based strictly on the selected RSS item.',
          },
          readingTimeMinutes: {
            type: 'integer',
            description: 'Estimated reading time in minutes (target 2 minutes per story so the full edition reads in 8–10 minutes).',
          },
          summary: {
            type: 'string',
            description: 'What happened? Crisp 2–3 sentence neutral summary strictly grounded in the RSS headline and description without inventing facts, quotes, or numbers.',
          },
          whyItMatters: {
            type: 'string',
            description: 'Why does it matter? Concise 1–2 sentence AI-authored analytical context without repeating the summary or fabricating events.',
          },
          whatCanWeLearn: {
            type: 'string',
            description: 'What can we learn from it? Concise 1–2 sentence practical mental model or civic takeaway without repeating earlier sentences.',
          },
        },
        required: [
          'sourceUrl',
          'category',
          'headline',
          'readingTimeMinutes',
          'summary',
          'whyItMatters',
          'whatCanWeLearn',
        ],
      },
    },
    learningTopic: {
      type: 'object',
      properties: {
        category: { type: 'string' },
        readingTimeMinutes: { type: 'integer' },
        title: { type: 'string' },
        subtitle: { type: 'string' },
        explanation: { type: 'string' },
        realWorldExample: { type: 'string' },
        keyTakeaway: { type: 'string' },
      },
      required: [
        'category',
        'readingTimeMinutes',
        'title',
        'subtitle',
        'explanation',
        'realWorldExample',
        'keyTakeaway',
      ],
    },
    wordOfTheDay: {
      type: 'object',
      properties: {
        word: { type: 'string' },
        pronunciation: { type: 'string' },
        partOfSpeech: { type: 'string' },
        etymology: { type: 'string' },
        meaning: { type: 'string' },
        exampleSentence: { type: 'string' },
      },
      required: ['word', 'pronunciation', 'partOfSpeech', 'etymology', 'meaning', 'exampleSentence'],
    },
    didYouKnow: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        fact: { type: 'string' },
        explanation: { type: 'string' },
      },
      required: ['title', 'fact', 'explanation'],
    },
    quiz: {
      type: 'array',
      description:
        'Exactly 3 multiple-choice questions testing comprehension, cause and effect, reasoning, and practical application of the learning topic—all strictly answerable from this edition.',
      items: {
        type: 'object',
        properties: {
          prompt: {
            type: 'string',
            description: 'Thoughtful question testing understanding, cause/effect, reasoning, or application rather than verbatim wording.',
          },
          options: {
            type: 'array',
            items: { type: 'string' },
            description: 'Exactly 4 distinct, plausible answer choices with only one clearly correct option.',
          },
          correctIndex: { type: 'integer' },
          explanation: {
            type: 'string',
            description: 'Concise explanation grounded solely in this edition.',
          },
          sourceSection: {
            type: 'string',
            description: 'Exact section where the answer is supported (e.g., Today’s Briefing · Story 01 or Learn Something New).',
          },
        },
        required: ['prompt', 'options', 'correctIndex', 'explanation', 'sourceSection'],
      },
    },
  },
  required: ['stories', 'learningTopic', 'wordOfTheDay', 'didYouKnow', 'quiz'],
} as const;

const SYSTEM_INSTRUCTION = [
  'You are the editor of "The Daily Brief AI", a calm, ten-minute daily newspaper dedicated strictly to artificial intelligence and technology.',
  'STRICT AI, TECHNOLOGY, FRESHNESS & DIVERSITY SCOPE:',
  '1. Select exactly 3 DISTINCT real-world events or developments from the provided RSS feed items. Never pick multiple stories covering the same announcement, lawsuit, incident, product launch, or research paper—even when headlines differ.',
  '2. Prioritize stories with freshnessBand "last_24_hours" strictly ahead of any "fallback_24_to_48_hours" stories. Never fabricate or alter publication dates. Among eligible stories, prioritize HIGHEST editorial importance (significance, real-world impact, AI/tech centrality, educational value) over mere recency, and prefer balanced coverage across AI & research, software/cybersecurity, robotics/hardware, and tech business/regulation/society. Prefer distinct publishers when quality is comparable—do not drop a major AI/cybersecurity development just to add a weaker story from another publisher.',
  '3. Every selected story MUST meaningfully cover one of: artificial intelligence and machine learning, AI products and applications, robotics and automation, cybersecurity, computing hardware and semiconductors, technology companies and industry developments, or scientific breakthroughs with a clear technology application.',
  '4. EXCLUDE unrelated politics, sports, celebrity interviews, entertainment, meme/lifestyle pieces, basic product tutorials/how-to guides, sponsored/promotional posts, and loosely related general health, medical research, nutrition, psychology, or pure science stories UNLESS they have a direct, substantial AI or technology development.',
  'STRICT FACTUAL ACCURACY RULES:',
  '5. Copy each story\'s "sourceUrl" EXACTLY character-for-character from the provided RSS items. Never modify, shorten, or invent a URL.',
  '6. In "summary" (What the source reported), report ONLY facts clearly present in that item\'s RSS headline and description. NEVER invent events, quotes, motives, statistics, percentages, dollar figures, dates, or people.',
  '7. In "whyItMatters" and "whatCanWeLearn", write concise, neutral AI-authored analytical framing and learning prompts explaining why the development matters and what readers can learn. Never imply that your analysis was reported by the publisher or introduce new factual claims about the event.',
  '8. Do NOT repeat any story, learning topic, vocabulary word, Did You Know fact, or quiz question listed in the recently-used exclusion list.',
  'EDUCATIONAL SECTION FOCUS:',
  '9. Choose one timeless, well-established "learningTopic" focused primarily on AI, technology, digital literacy, or critical thinking—connected thoughtfully to a theme in the briefing.',
  '10. Choose one useful English "wordOfTheDay", preferably relevant to technology, business, or critical thinking, with accurate IPA pronunciation, part of speech, etymology, clear meaning, and original example sentence.',
  '11. Provide one accurate, well-known "didYouKnow" fact focused on AI, technology, computing, or science, with a concise explanation.',
  'QUIZ QUALITY RULES:',
  '12. Write exactly 3 multiple-choice "quiz" questions with 4 distinct, plausible options each (correctIndex 0-3). Avoid verbatim copy-paste recall or obvious joke distractors.',
  '13. Across the 3 questions, cover: (a) comprehension or cause-and-effect from a briefing story, (b) reasoning or nuance grounded in the edition (briefing, Did You Know, or Word of the Day), and (c) practical application of the Learn Something New concept to a short concrete scenario.',
  '14. Every correct answer MUST be fully supported by text present inside this edition—never require outside trivia. Keep explanations concise and clear.',
  '15. Never include markdown formatting, HTML tags, or placeholder text inside string values.',
  'PACING & LENGTH RULE:',
  '16. Target 8–10 minutes of total reading time across the full edition (3 stories at ~2 min each, learningTopic at ~2 min, plus concise Word of the Day, Did You Know, and 3-question Quiz). Eliminate unnecessary repetition across summary, whyItMatters, and whatCanWeLearn while keeping full educational value.',
].join('\n');

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function extractNotableFigures(text: string): string[] {
  const matches =
    text.match(/(?:[$€£]\s*\d[\d,.]*(?:\s*(?:million|billion|trillion))?|\b\d[\d,.]*%|\b\d{1,3}(?:,\d{3})+\b|\b\d{2,}(?:\.\d+)?\b)/gi) ??
    [];
  return matches.map((m) => m.toLowerCase().replace(/,/g, '').replace(/\s+/g, ' ').trim());
}

/**
 * Flags numeric statistics, percentages, or currency figures introduced in the
 * "What the source reported" summary that do not appear in the retrieved RSS
 * headline or excerpt. Single digits are ignored to avoid false positives on words like "3 corridors".
 */
export function findUnsupportedFigures(
  summary: string,
  sourceHeadline: string,
  sourceDescription: string
): string[] {
  const sourceBlob = `${sourceHeadline} ${sourceDescription}`
    .toLowerCase()
    .replace(/,/g, '')
    .replace(/\s+/g, ' ');

  const candidates = extractNotableFigures(summary);
  const unsupported: string[] = [];

  for (const figure of candidates) {
    // Allow publication years if they match a bare 4-digit check inside source text
    const numericCore = figure.replace(/[^0-9.]/g, '');
    if (!numericCore) continue;
    if (!sourceBlob.includes(figure) && !sourceBlob.includes(numericCore)) {
      unsupported.push(figure);
    }
  }

  return Array.from(new Set(unsupported));
}

/**
 * Strictly validates generated JSON against the collected RSS articles.
 * Rejects hallucinated URLs, duplicate stories, unsupported statistics in summaries,
 * incomplete sections, or malformed quiz items.
 * Enforces canonical publisher, originalHeadline, sourceUrl, and sourcePublishedAt from RSS data.
 */
export function validateGeneratedEdition(
  rawJson: string,
  collectedArticles: CollectedArticle[]
): GeneratedEditionPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new GenerationError(
      'The AI response was not valid JSON and could not be verified.',
      502,
      'INVALID_MODEL_JSON'
    );
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new GenerationError(
      'The AI response had an unexpected format.',
      502,
      'INVALID_MODEL_STRUCTURE'
    );
  }

  const data = parsed as Record<string, unknown>;
  const rawStories = data.stories;

  if (!Array.isArray(rawStories) || rawStories.length !== 3) {
    throw new GenerationError(
      'The generated edition must contain exactly 3 verified briefings.',
      502,
      'INVALID_STORY_COUNT'
    );
  }

  // Index collected articles by canonical URL so source matching is exact and safe
  const articleMap = new Map<string, CollectedArticle>();
  for (const article of collectedArticles) {
    articleMap.set(article.canonicalUrl, article);
  }

  const usedUrls = new Set<string>();
  const selectedSourceArticles: CollectedArticle[] = [];
  const verifiedStories: GeneratedStoryPayload[] = [];

  for (const rawItem of rawStories) {
    if (!rawItem || typeof rawItem !== 'object') {
      throw new GenerationError('A generated briefing was malformed.', 502, 'MALFORMED_STORY');
    }
    const item = rawItem as Record<string, unknown>;

    if (!isNonEmptyString(item.sourceUrl)) {
      throw new GenerationError(
        'A generated briefing was missing its original source URL.',
        502,
        'MISSING_SOURCE_URL'
      );
    }

    let canonicalCandidate: string;
    try {
      canonicalCandidate = canonicalizeUrl(item.sourceUrl);
    } catch {
      throw new GenerationError(
        'A generated briefing contained an invalid source URL.',
        502,
        'INVALID_SOURCE_URL'
      );
    }

    const matchedArticle = articleMap.get(canonicalCandidate);
    if (!matchedArticle) {
      throw new GenerationError(
        'Validation blocked a briefing whose source URL did not match any retrieved RSS article.',
        502,
        'UNVERIFIED_SOURCE_URL'
      );
    }

    if (usedUrls.has(matchedArticle.canonicalUrl)) {
      throw new GenerationError(
        'Validation blocked duplicate source URLs across the generated briefings.',
        502,
        'DUPLICATE_SOURCE_URL'
      );
    }
    usedUrls.add(matchedArticle.canonicalUrl);

    if (
      !isNonEmptyString(item.headline) ||
      !isNonEmptyString(item.summary) ||
      !isNonEmptyString(item.whyItMatters) ||
      !isNonEmptyString(item.whatCanWeLearn) ||
      !isNonEmptyString(item.category)
    ) {
      throw new GenerationError(
        'A generated briefing was missing required editorial fields.',
        502,
        'INCOMPLETE_STORY'
      );
    }

    const unsupportedFigures = findUnsupportedFigures(
      item.summary,
      matchedArticle.headline,
      matchedArticle.description
    );
    if (unsupportedFigures.length > 0) {
      throw new GenerationError(
        `Validation blocked unsupported statistic(s) in a briefing summary (${unsupportedFigures.join(', ')}) that were not present in the retrieved RSS excerpt.`,
        502,
        'UNSUPPORTED_SUMMARY_FACTS'
      );
    }

    const readMinutes =
      typeof item.readingTimeMinutes === 'number' &&
      Number.isFinite(item.readingTimeMinutes) &&
      item.readingTimeMinutes >= 1 &&
      item.readingTimeMinutes <= 10
        ? Math.round(item.readingTimeMinutes)
        : 2;

    verifiedStories.push({
      category: item.category.trim(),
      headline: item.headline.trim(),
      originalHeadline: matchedArticle.headline,
      readingTimeMinutes: readMinutes,
      summary: item.summary.trim(),
      whyItMatters: item.whyItMatters.trim(),
      whatCanWeLearn: item.whatCanWeLearn.trim(),
      // Authoritative attribution ALWAYS comes from the collected RSS article, never model output
      publisher: matchedArticle.publisher,
      sourceUrl: matchedArticle.url,
      sourcePublishedAt: matchedArticle.publishedAt,
    });
    selectedSourceArticles.push(matchedArticle);
  }

  // Enforce event-level distinctness across the 3 selected stories
  const eventCollisions = findIntraEditionEventCollisions(selectedSourceArticles);
  if (eventCollisions.length > 0) {
    const pair = eventCollisions[0];
    throw new GenerationError(
      `Validation blocked two briefings covering the same event ("${pair.first.headline}" and "${pair.second.headline}"). Each edition must contain 3 genuinely distinct developments.`,
      422,
      'DUPLICATE_EVENT_IN_EDITION'
    );
  }

  // Validate learning topic
  const lt = data.learningTopic as Record<string, unknown> | undefined;
  if (
    !lt ||
    !isNonEmptyString(lt.category) ||
    !isNonEmptyString(lt.title) ||
    !isNonEmptyString(lt.subtitle) ||
    !isNonEmptyString(lt.explanation) ||
    !isNonEmptyString(lt.realWorldExample) ||
    !isNonEmptyString(lt.keyTakeaway)
  ) {
    throw new GenerationError(
      'The generated educational topic was incomplete.',
      502,
      'INCOMPLETE_LEARNING_TOPIC'
    );
  }

  // Validate word of the day
  const wotd = data.wordOfTheDay as Record<string, unknown> | undefined;
  if (
    !wotd ||
    !isNonEmptyString(wotd.word) ||
    !isNonEmptyString(wotd.pronunciation) ||
    !isNonEmptyString(wotd.partOfSpeech) ||
    !isNonEmptyString(wotd.etymology) ||
    !isNonEmptyString(wotd.meaning) ||
    !isNonEmptyString(wotd.exampleSentence)
  ) {
    throw new GenerationError(
      'The generated vocabulary word was incomplete.',
      502,
      'INCOMPLETE_WORD'
    );
  }

  // Validate did you know
  const dyk = data.didYouKnow as Record<string, unknown> | undefined;
  if (
    !dyk ||
    !isNonEmptyString(dyk.title) ||
    !isNonEmptyString(dyk.fact) ||
    !isNonEmptyString(dyk.explanation)
  ) {
    throw new GenerationError(
      'The generated fact section was incomplete.',
      502,
      'INCOMPLETE_FACT'
    );
  }

  // Validate 3 quiz questions
  const rawQuiz = data.quiz;
  if (!Array.isArray(rawQuiz) || rawQuiz.length !== 3) {
    throw new GenerationError(
      'The generated edition must contain exactly 3 quiz questions.',
      502,
      'INVALID_QUIZ_COUNT'
    );
  }

  const verifiedQuiz: GeneratedEditionPayload['quiz'] = [];
  for (const rq of rawQuiz) {
    if (!rq || typeof rq !== 'object') {
      throw new GenerationError('A generated quiz question was malformed.', 502, 'MALFORMED_QUIZ');
    }
    const q = rq as Record<string, unknown>;
    const options = Array.isArray(q.options)
      ? q.options.filter((opt): opt is string => isNonEmptyString(opt)).map((opt) => opt.trim())
      : [];

    if (
      !isNonEmptyString(q.prompt) ||
      q.prompt.trim().length < 20 ||
      options.length !== 4 ||
      new Set(options.map((o) => o.toLowerCase())).size !== 4 ||
      typeof q.correctIndex !== 'number' ||
      !Number.isInteger(q.correctIndex) ||
      q.correctIndex < 0 ||
      q.correctIndex >= options.length ||
      !isNonEmptyString(q.explanation)
    ) {
      throw new GenerationError(
        'A generated quiz question failed accuracy/structure checks.',
        502,
        'INVALID_QUIZ_QUESTION'
      );
    }

    verifiedQuiz.push({
      prompt: q.prompt.trim(),
      options,
      correctIndex: q.correctIndex,
      explanation: q.explanation.trim(),
      sourceSection: isNonEmptyString(q.sourceSection) ? q.sourceSection.trim() : 'This Edition',
    });
  }

  return {
    stories: verifiedStories,
    learningTopic: {
      category: lt.category.trim(),
      readingTimeMinutes:
        typeof lt.readingTimeMinutes === 'number' &&
        Number.isFinite(lt.readingTimeMinutes) &&
        lt.readingTimeMinutes >= 1 &&
        lt.readingTimeMinutes <= 10
          ? Math.round(lt.readingTimeMinutes)
          : 2,
      title: lt.title.trim(),
      subtitle: lt.subtitle.trim(),
      explanation: lt.explanation.trim(),
      realWorldExample: lt.realWorldExample.trim(),
      keyTakeaway: lt.keyTakeaway.trim(),
    },
    wordOfTheDay: {
      word: wotd.word.trim(),
      pronunciation: wotd.pronunciation.trim(),
      partOfSpeech: wotd.partOfSpeech.trim(),
      etymology: wotd.etymology.trim(),
      meaning: wotd.meaning.trim(),
      exampleSentence: wotd.exampleSentence.trim(),
    },
    didYouKnow: {
      title: dyk.title.trim(),
      fact: dyk.fact.trim(),
      explanation: dyk.explanation.trim(),
    },
    quiz: verifiedQuiz,
  };
}

function classifyGeminiError(err: unknown): GenerationError {
  if (err instanceof GenerationError) return err;

  const message = err instanceof Error ? err.message : String(err);
  const status = (err as { status?: number })?.status;

  if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(message)) {
    return new GenerationError(
      'AI generation quota or rate limit was reached. Wait a moment before retrying or review your API tier.',
      429,
      'RATE_LIMITED'
    );
  }

  if (status === 403 || status === 401 || /API_KEY_INVALID|PERMISSION_DENIED|unauthorized/i.test(message)) {
    return new GenerationError(
      'The server-side AI service credentials could not be verified.',
      502,
      'API_KEY_ERROR'
    );
  }

  if (status === 404 || /NOT_FOUND/i.test(message)) {
    return new GenerationError(
      'The configured AI model is unavailable. Verify GEMINI_MODEL on the server.',
      502,
      'INVALID_MODEL_CONFIG'
    );
  }

  if (/abort|timeout|ETIMEDOUT/i.test(message)) {
    return new GenerationError(
      'Edition generation timed out while waiting for the AI service. Please try again.',
      504,
      'GENERATION_TIMEOUT'
    );
  }

  console.error('Upstream Gemini generation error:', message);
  return new GenerationError(
    'Could not generate edition from the AI service right now. Please try again later.',
    502,
    'UPSTREAM_GENERATION_ERROR'
  );
}

function buildHistoryExclusionBlock(
  history: ContentHistoryPayload,
  retryViolations: RepetitionViolation[],
  diversityHint: string | null = null
): string {
  const lines: string[] = [];

  if (history.learningTopics.length > 0) {
    lines.push(
      `Previously used learning topics (60-day window — do NOT repeat or paraphrase): ${history.learningTopics
        .slice(0, 25)
        .map((t) => `"${t.title}"`)
        .join(', ')}`
    );
  }

  if (history.vocabularyWords.length > 0) {
    lines.push(
      `Previously used vocabulary words (90-day window — do NOT repeat): ${history.vocabularyWords
        .slice(0, 40)
        .map((w) => `"${w.word}"`)
        .join(', ')}`
    );
  }

  if (history.didYouKnowFacts.length > 0) {
    lines.push(
      `Previously used Did You Know facts (90-day window — do NOT repeat): ${history.didYouKnowFacts
        .slice(0, 30)
        .map((f) => `"${f.title}"`)
        .join(', ')}`
    );
  }

  if (history.quizQuestions.length > 0) {
    lines.push(
      `Previously used quiz prompts (do NOT reuse similar questions): ${history.quizQuestions
        .slice(0, 30)
        .map((q) => `"${q.prompt}"`)
        .join('; ')}`
    );
  }

  if (retryViolations.length > 0) {
    lines.push(
      '',
      'RETRY CORRECTION — Your previous attempt repeated recent content. Replace these immediately with completely fresh items:'
    );
    for (const v of retryViolations) {
      lines.push(`- ${v.section}: "${v.value}" matched recent "${v.matched}"`);
    }
  }

  if (diversityHint) {
    lines.push('', `SOURCE DIVERSITY CORRECTION — ${diversityHint}`);
  }

  return lines.join('\n');
}

/**
 * Generates and validates a structured Daily Brief edition from collected RSS articles,
 * enforcing factual grounding and cross-edition repetition prevention.
 */
export async function generateEditionFromArticles(
  articles: CollectedArticle[],
  diagnostics: FeedFetchDiagnostic[],
  options?: {
    aiClient?: Pick<GoogleGenAI, 'interactions'>;
    apiKey?: string;
    model?: string;
    maxAttempts?: number;
    contentHistory?: ContentHistoryPayload;
    nowMs?: number;
    allowExtendedFreshness?: boolean;
  }
): Promise<ValidatedEditionResult> {
  const history = options?.contentHistory ?? createEmptyContentHistory();
  const nowMs = options?.nowMs ?? Date.now();
  const allowExtendedFreshness = options?.allowExtendedFreshness === true;
  const freshnessWindowHours = resolveFreshnessWindowHours(allowExtendedFreshness);

  if (articles.length < 3) {
    throw new GenerationError(
      buildInsufficientFreshStoriesMessage({
        eligibleCount: articles.length,
        freshnessWindowHours,
        stage: 'collected',
      }),
      422,
      'INSUFFICIENT_ARTICLES'
    );
  }

  const fresh = filterFreshArticles(articles, nowMs, { allowExtendedFreshness });
  if (fresh.eligibleArticles.length < 3) {
    const fallbackCheck = !allowExtendedFreshness
      ? filterFreshArticles(articles, nowMs, { allowExtendedFreshness: true })
      : null;
    const fbCount = fallbackCheck
      ? clusterArticlesByEvent(
          filterQualityArticles(filterAiTechArticles(fallbackCheck.eligibleArticles).relevantArticles)
            .qualifiedArticles
        ).representatives.length
      : undefined;
    throw new GenerationError(
      buildInsufficientFreshStoriesMessage({
        eligibleCount: fresh.eligibleArticles.length,
        freshnessWindowHours,
        stage: 'fresh',
        excludedTooOldCount: fresh.excludedTooOldCount,
        excludedFutureCount: fresh.excludedFutureCount,
        excludedMissingDateCount: fresh.excludedMissingDateCount,
        fallback48hEligibleCount: fbCount,
      }),
      422,
      'INSUFFICIENT_ARTICLES'
    );
  }

  const quality = filterQualityArticles(fresh.eligibleArticles);
  if (quality.qualifiedArticles.length < 3) {
    const fallbackCheck = !allowExtendedFreshness
      ? filterFreshArticles(articles, nowMs, { allowExtendedFreshness: true })
      : null;
    const fbCount = fallbackCheck
      ? clusterArticlesByEvent(
          filterQualityArticles(filterAiTechArticles(fallbackCheck.eligibleArticles).relevantArticles)
            .qualifiedArticles
        ).representatives.length
      : undefined;
    throw new GenerationError(
      buildInsufficientFreshStoriesMessage({
        eligibleCount: quality.qualifiedArticles.length,
        freshnessWindowHours,
        stage: 'quality',
        excludedTooOldCount: fresh.excludedTooOldCount,
        excludedFutureCount: fresh.excludedFutureCount,
        excludedMissingDateCount: fresh.excludedMissingDateCount,
        lowValueSkippedCount: quality.lowValueSkippedCount,
        fallback48hEligibleCount: fbCount,
      }),
      422,
      'INSUFFICIENT_QUALITY_ARTICLES'
    );
  }

  const { representatives: uniqueEventArticles, eventsMergedCount } = clusterArticlesByEvent(
    quality.qualifiedArticles
  );

  if (uniqueEventArticles.length < 3) {
    const fallbackCheck = !allowExtendedFreshness
      ? filterFreshArticles(articles, nowMs, { allowExtendedFreshness: true })
      : null;
    const fbCount = fallbackCheck
      ? clusterArticlesByEvent(
          filterQualityArticles(filterAiTechArticles(fallbackCheck.eligibleArticles).relevantArticles)
            .qualifiedArticles
        ).representatives.length
      : undefined;
    throw new GenerationError(
      buildInsufficientFreshStoriesMessage({
        eligibleCount: uniqueEventArticles.length,
        freshnessWindowHours,
        stage: 'unique_events',
        excludedTooOldCount: fresh.excludedTooOldCount,
        excludedFutureCount: fresh.excludedFutureCount,
        excludedMissingDateCount: fresh.excludedMissingDateCount,
        lowValueSkippedCount: quality.lowValueSkippedCount,
        eventsMergedCount,
        fallback48hEligibleCount: fbCount,
      }),
      422,
      'INSUFFICIENT_UNIQUE_EVENTS'
    );
  }

  const modelName = resolveGeminiModel(options?.model);

  const apiKey = options?.apiKey ?? process.env.GEMINI_API_KEY;
  if (!options?.aiClient && (!apiKey || apiKey.trim().length === 0)) {
    throw new GenerationError(
      'Edition generation is temporarily unavailable because the AI service is not configured on the server.',
      503,
      'MISSING_API_KEY'
    );
  }

  const ai =
    options?.aiClient ??
    new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

  // Cap prompt payload to top 15 ranked unique events (editorial importance first, recency second, balanced pillars)
  const rankedCandidates = selectCandidatesForEditorialDiversity(uniqueEventArticles, {
    maxCandidates: 15,
    nowMs,
    allowExtendedFreshness,
    enforceQualityGate: true,
  });
  const candidateArticles = rankedCandidates.map((r) => r.article);
  const rankedByCanonical = new Map(
    rankedCandidates.map((r) => [r.article.canonicalUrl, r])
  );

  const candidates = rankedCandidates.map((entry, idx) => ({
    index: idx + 1,
    editorialScore: entry.editorialScore,
    pillar: EDITORIAL_PILLAR_LABELS[entry.pillar],
    selectionReason: entry.selectionReason,
    freshnessBand: entry.freshnessBand === 'within_24h' ? 'last_24_hours' : 'fallback_24_to_48_hours',
    ageHours: entry.ageHours,
    publisher: entry.article.publisher,
    category: entry.article.category,
    headline: entry.article.headline,
    description: entry.article.description || '(No short description provided in feed.)',
    publishedAt: entry.article.publishedAt ?? 'Date unavailable in feed',
    sourceUrl: entry.article.url,
  }));

  const maxAttempts = options?.maxAttempts ?? 3;
  let lastError: GenerationError | null = null;
  let retryViolations: RepetitionViolation[] = [];
  let diversityHint: string | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const exclusionBlock = buildHistoryExclusionBlock(history, retryViolations, diversityHint);
    const userPrompt = [
      `Today's edition generation timestamp (UTC): ${new Date(nowMs).toISOString()}`,
      `Active freshness window: last ${freshnessWindowHours} hours${allowExtendedFreshness ? ' (administrator-approved 48-hour fallback enabled)' : ' (strict default)'}.`,
      'Below are real, freshly collected, quality-filtered public AI and technology RSS feed items ranked by editorial importance first (editorialScore 0–100) and recency second (ageHours), balanced across editorial pillars.',
      'Select the 3 most meaningful, distinct AI or technology developments—prioritizing "last_24_hours" stories strictly ahead of any "fallback_24_to_48_hours" stories, high editorialScore, and balanced pillar diversity—and produce the complete edition JSON following every scope, factual accuracy, educational focus, and quiz quality rule.',
      exclusionBlock ? `\nRECENTLY USED CONTENT — AVOID REPETITION (do not treat as news sources):\n${exclusionBlock}` : '',
      '',
      JSON.stringify(candidates, null, 2),
    ]
      .filter(Boolean)
      .join('\n');

    try {
      const interaction = await ai.interactions.create({
        model: modelName,
        input: userPrompt,
        system_instruction: SYSTEM_INSTRUCTION,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: EDITION_JSON_SCHEMA,
        },
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        throw new GenerationError(
          'The AI service returned an empty edition response.',
          502,
          'EMPTY_MODEL_OUTPUT'
        );
      }

      const validated = validateGeneratedEdition(rawText, candidateArticles);

      // Check educational content & selected stories against cross-edition history
      const articleByCanonical = new Map(candidateArticles.map((a) => [a.canonicalUrl, a]));
      const violations = findRepetitionViolations(
        {
          ...validated,
          stories: validated.stories.map((s) => ({
            ...s,
            description: articleByCanonical.get(canonicalizeUrl(s.sourceUrl))?.description ?? '',
          })),
        },
        history,
        nowMs
      );
      if (violations.length > 0) {
        retryViolations = violations;
        const summary = violations
          .map((v) => `${v.section} ("${v.value}")`)
          .join(', ');
        throw new GenerationError(
          `Could not generate fresh non-repetitive content after ${attempt} attempt(s). Repeated items: ${summary}.`,
          422,
          'REPETITIVE_CONTENT'
        );
      }

      // Gently retry if the model needlessly concentrated into fewer publishers when alternatives exist
      const selectedArticles = validated.stories
        .map((s) => articleByCanonical.get(canonicalizeUrl(s.sourceUrl)))
        .filter((a): a is CollectedArticle => Boolean(a));
      const concentrationIssue = checkAvoidablePublisherConcentration(
        selectedArticles,
        candidateArticles
      );
      if (concentrationIssue && attempt < maxAttempts) {
        diversityHint = concentrationIssue;
        retryViolations = [];
        await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
        continue;
      }

      // Enrich returned draft payload with deterministic admin-only selection metadata
      const enrichedStories = validated.stories.map((story) => {
        const meta = rankedByCanonical.get(canonicalizeUrl(story.sourceUrl));
        if (!meta) return story;
        return {
          ...story,
          selectionScore: meta.editorialScore,
          selectionReason: meta.selectionReason,
          selectionBreakdown: meta.breakdown,
          editorialPillar: meta.pillar,
          editorialPillarLabel: EDITORIAL_PILLAR_LABELS[meta.pillar],
          ageHours: meta.ageHours,
          freshnessBand: meta.freshnessBand,
        };
      });

      const usedFallbackFreshness = enrichedStories.some((story) => {
        if (!story.sourcePublishedAt) return false;
        const pubMs = Date.parse(story.sourcePublishedAt);
        return !Number.isNaN(pubMs) && nowMs - pubMs > PRIMARY_FRESHNESS_MS;
      });

      return {
        edition: {
          ...validated,
          stories: enrichedStories,
        },
        generatedAt: new Date(nowMs).toISOString(),
        model: modelName,
        freshnessWindowHours,
        usedFallbackFreshness,
        lowValueSkippedCount: quality.lowValueSkippedCount,
        qualitySkippedReasons: quality.skippedReasons,
        sourcesSummary: diagnostics.map((d) => ({
          publisher: d.publisher,
          name: d.name,
          succeeded: d.succeeded,
          itemCount: d.itemCount,
          error: d.error,
        })),
      };
    } catch (err) {
      lastError = classifyGeminiError(err);
      // Do not retry non-transient errors (quota, missing key, invalid key)
      if (
        attempt >= maxAttempts ||
        lastError.code === 'RATE_LIMITED' ||
        lastError.code === 'API_KEY_ERROR' ||
        lastError.code === 'MISSING_API_KEY' ||
        lastError.code === 'INVALID_MODEL_CONFIG'
      ) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 350 * attempt));
    }
  }

  throw lastError ?? new GenerationError('Edition generation failed.', 502, 'GENERATION_FAILED');
}
