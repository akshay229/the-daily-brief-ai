export type ThemeMode = 'light' | 'dark';

export type AppView = 'edition' | 'archive';

export type StoryCategory =
  | 'Energy & Transit'
  | 'Urban Design'
  | 'Science & Archives'
  | 'Water & Engineering'
  | 'Public Health'
  | 'Civic Economics';

export interface StorySourcePlaceholder {
  publication: string;
  referenceCode: string;
  note: string;
}

export interface NewsStory {
  id: string;
  rank: 'lead' | 'secondary';
  category: StoryCategory;
  readingTimeMinutes: number;
  headline: string;
  summary: string;
  whyItMatters: string;
  byline: string;
  imageUrl?: string;
  imageAlt: string;
  figureCaption?: string;
  accentMotif: 'transit' | 'canopy' | 'ledger' | 'coastal' | 'health' | 'civic';
  source: StorySourcePlaceholder;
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

export interface Edition {
  id: string;
  issueNumber: string;
  dateLabel: string;
  isoDate: string;
  dayOfWeek: string;
  totalReadMinutes: number;
  isCurrent: boolean;
  sampleLabel: string;
  themeNote: string;
  stories: NewsStory[];
  learningTopic: LearningTopic;
  wordOfTheDay: WordOfTheDay;
  didYouKnow: DidYouKnowFact;
  quiz: QuizQuestion[];
}

export interface FeedbackEntry {
  id: string;
  editionId: string;
  editionDateLabel: string;
  submittedAt: string;
  moreOf: string[];
  lessOf: string[];
  newTopics: string[];
  customNote: string;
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
