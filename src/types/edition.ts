export type ThemeMode = 'light' | 'dark';

export type AppView = 'edition' | 'archive';

export type EditionType = 'sample' | 'generated';

export type StoryCategory = string;

export interface StorySourcePlaceholder {
  publication: string;
  referenceCode?: string;
  note: string;
  url?: string;
  publishedAt?: string | null;
  isVerifiedExternal?: boolean;
}

export interface AdminStoryScoreBreakdown {
  significance: number;
  impact: number;
  relevance: number;
  educationalValue: number;
  sourceCredibility: number;
  penalty: number;
}

export interface AdminStorySelectionMeta {
  score: number;
  reason: string;
  pillarLabel?: string;
  breakdown?: AdminStoryScoreBreakdown;
  ageHours?: number;
  freshnessBand?: 'within_24h' | 'fallback_48h';
}

export interface NewsStory {
  id: string;
  rank: 'lead' | 'secondary';
  category: StoryCategory;
  readingTimeMinutes: number;
  headline: string;
  originalHeadline?: string;
  summary: string;
  whyItMatters: string;
  whatCanWeLearn?: string;
  byline: string;
  imageUrl?: string;
  imageAlt: string;
  figureCaption?: string;
  accentMotif: 'transit' | 'canopy' | 'ledger' | 'coastal' | 'health' | 'civic';
  source: StorySourcePlaceholder;
  // Admin-only draft review metadata (never persisted to public Firestore editions)
  adminSelection?: AdminStorySelectionMeta;
}

export interface LearningTopic {
  category: string;
  readingTimeMinutes: number;
  title: string;
  subtitle: string;
  explanation: string;
  realWorldExample: string;
  keyTakeaway: string;
  imageUrl?: string;
  imageAlt?: string;
  figureCaption?: string;
}

export interface WordOfTheDay {
  word: string;
  pronunciation: string;
  partOfSpeech: string;
  etymology: string;
  meaning: string;
  exampleSentence: string;
}

export interface DidYouKnowFact {
  title: string;
  fact: string;
  explanation: string;
}

export interface QuizQuestion {
  id: string;
  prompt: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  sourceSection: string;
}

export interface EditionSourceSummary {
  publisher: string;
  name: string;
  succeeded: boolean;
  itemCount: number;
  error?: string;
}

export type EditionStatus = 'draft' | 'published';

export interface Edition {
  id: string;
  editionType: EditionType;
  status?: EditionStatus;
  issueNumber: string;
  dateLabel: string;
  isoDate: string;
  dayOfWeek: string;
  totalReadMinutes: number;
  isCurrent: boolean;
  sampleLabel: string;
  themeNote: string;
  generatedAt?: string;
  publishedAt?: string;
  publishedBy?: string;
  model?: string;
  sourcesSummary?: EditionSourceSummary[];
  collectedCount?: number;
  duplicatesRemoved?: number;
  eventsMergedCount?: number;
  historySkippedCount?: number;
  offTopicSkippedCount?: number;
  lowValueSkippedCount?: number;
  freshnessWindowHours?: 24 | 48;
  usedFallbackFreshness?: boolean;
  stories: NewsStory[];
  learningTopic: LearningTopic;
  wordOfTheDay: WordOfTheDay;
  didYouKnow: DidYouKnowFact;
  quiz: QuizQuestion[];
}

export interface ContentHistoryPayload {
  stories: Array<{
    canonicalUrl: string;
    normalizedHeadline: string;
    eventEntities?: string[];
    summaryExcerpt?: string;
    generatedAt: string;
  }>;
  learningTopics: Array<{
    title: string;
    generatedAt: string;
  }>;
  vocabularyWords: Array<{
    word: string;
    generatedAt: string;
  }>;
  didYouKnowFacts: Array<{
    title: string;
    fact: string;
    generatedAt: string;
  }>;
  quizQuestions: Array<{
    prompt: string;
    generatedAt: string;
  }>;
}

export interface RssSourceInfo {
  id: string;
  publisher: string;
  name: string;
  category: string;
  enabled: boolean;
  licenseNote: string;
}

export interface GenerationApiResponse {
  edition: {
    stories: Array<{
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
      selectionScore?: number;
      selectionReason?: string;
      selectionBreakdown?: AdminStoryScoreBreakdown;
      editorialPillar?: string;
      editorialPillarLabel?: string;
      ageHours?: number;
      freshnessBand?: 'within_24h' | 'fallback_48h';
    }>;
    learningTopic: LearningTopic;
    wordOfTheDay: WordOfTheDay;
    didYouKnow: DidYouKnowFact;
    quiz: Array<{
      prompt: string;
      options: string[];
      correctIndex: number;
      explanation: string;
      sourceSection: string;
    }>;
  };
  generatedAt: string;
  model: string;
  sourcesSummary: EditionSourceSummary[];
  collectedCount: number;
  duplicatesRemoved: number;
  eventsMergedCount?: number;
  historySkippedCount?: number;
  offTopicSkippedCount?: number;
  lowValueSkippedCount?: number;
  qualitySkippedReasons?: Record<string, number>;
  freshnessWindowHours?: 24 | 48;
  usedFallbackFreshness?: boolean;
}

export interface SavedQuizResult {
  editionId: string;
  score: number;
  total: number;
  selectedAnswers: Record<string, number>;
  completedAt: string;
}

export interface SavedStoryRef {
  storyId: string;
  editionId: string;
  headline: string;
  category: string;
  editionDateLabel: string;
  savedAt: string;
}
