import type {
  ContentHistoryPayload,
  Edition,
  FeedbackEntry,
  SavedQuizResult,
  SavedStoryRef,
  ThemeMode,
} from '../types/edition';
import {
  appendEditionToHistory,
  createEmptyContentHistory,
  mergeHistoryWithEditions,
} from './history';

const KEYS = {
  theme: 'tdb_theme',
  feedback: 'tdb_feedback_entries_v1',
  readEditions: 'tdb_read_editions_v1',
  savedStories: 'tdb_saved_stories_v1',
  quizResults: 'tdb_quiz_results_v1',
  generatedEditions: 'tdb_generated_editions_v1',
  contentHistory: 'tdb_content_history_v1',
} as const;

export interface StorageResult<T> {
  ok: boolean;
  data: T;
  error?: string;
}

function readJson<T>(key: string, fallback: T): StorageResult<T> {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) {
      return { ok: true, data: fallback };
    }
    const parsed = JSON.parse(raw) as T;
    return { ok: true, data: parsed };
  } catch {
    return {
      ok: false,
      data: fallback,
      error: 'Local browser storage could not be read. Showing default session state.',
    };
  }
}

function writeJson<T>(key: string, value: T): { ok: boolean; error?: string } {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return { ok: true };
  } catch {
    return {
      ok: false,
      error: 'Unable to save to local browser storage. Please check your browser privacy settings.',
    };
  }
}

export function loadStoredTheme(): ThemeMode {
  try {
    const stored = window.localStorage.getItem(KEYS.theme);
    if (stored === 'light' || stored === 'dark') {
      return stored;
    }
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
  } catch {
    // Ignore storage read errors and default cleanly
  }
  return 'light';
}

export function saveTheme(theme: ThemeMode): void {
  try {
    window.localStorage.setItem(KEYS.theme, theme);
  } catch {
    // Ignore storage write errors
  }
}

export function loadFeedbackEntries(): StorageResult<FeedbackEntry[]> {
  return readJson<FeedbackEntry[]>(KEYS.feedback, []);
}

export function saveFeedbackEntry(entry: FeedbackEntry): StorageResult<FeedbackEntry[]> {
  const existing = loadFeedbackEntries();
  const next = [entry, ...existing.data].slice(0, 25);
  const res = writeJson(KEYS.feedback, next);
  return {
    ok: res.ok,
    data: res.ok ? next : existing.data,
    error: res.error,
  };
}

export function clearFeedbackEntries(): { ok: boolean; error?: string } {
  try {
    window.localStorage.removeItem(KEYS.feedback);
    return { ok: true };
  } catch {
    return { ok: false, error: 'Could not clear saved local feedback.' };
  }
}

export function loadReadEditions(): string[] {
  return readJson<string[]>(KEYS.readEditions, []).data;
}

export function toggleEditionRead(editionId: string, markRead: boolean): string[] {
  const current = new Set(loadReadEditions());
  if (markRead) {
    current.add(editionId);
  } else {
    current.delete(editionId);
  }
  const next = Array.from(current);
  writeJson(KEYS.readEditions, next);
  return next;
}

export function loadSavedStories(): SavedStoryRef[] {
  return readJson<SavedStoryRef[]>(KEYS.savedStories, []).data;
}

export function toggleSavedStory(item: SavedStoryRef): SavedStoryRef[] {
  const current = loadSavedStories();
  const exists = current.some((s) => s.storyId === item.storyId);
  const next = exists
    ? current.filter((s) => s.storyId !== item.storyId)
    : [item, ...current];
  writeJson(KEYS.savedStories, next);
  return next;
}

export function loadQuizResults(): Record<string, SavedQuizResult> {
  return readJson<Record<string, SavedQuizResult>>(KEYS.quizResults, {}).data;
}

export function saveQuizResult(result: SavedQuizResult): Record<string, SavedQuizResult> {
  const current = loadQuizResults();
  const next = { ...current, [result.editionId]: result };
  writeJson(KEYS.quizResults, next);
  return next;
}

export function loadGeneratedEditions(): Edition[] {
  const res = readJson<Edition[]>(KEYS.generatedEditions, []);
  if (!res.ok || !Array.isArray(res.data)) {
    return [];
  }
  return res.data.filter(
    (item): item is Edition =>
      Boolean(item) &&
      typeof item.id === 'string' &&
      item.editionType === 'generated' &&
      Array.isArray(item.stories) &&
      Array.isArray(item.quiz)
  );
}

export function saveGeneratedEdition(edition: Edition): StorageResult<Edition[]> {
  const current = loadGeneratedEditions().filter((e) => e.id !== edition.id);
  const next = [edition, ...current].slice(0, 15);
  const res = writeJson(KEYS.generatedEditions, next);
  return {
    ok: res.ok,
    data: res.ok ? next : current,
    error: res.error,
  };
}

export function deleteGeneratedEdition(editionId: string): Edition[] {
  const next = loadGeneratedEditions().filter((e) => e.id !== editionId);
  writeJson(KEYS.generatedEditions, next);
  return next;
}

export function loadContentHistory(nowMs = Date.now()): ContentHistoryPayload {
  const res = readJson<ContentHistoryPayload>(
    KEYS.contentHistory,
    createEmptyContentHistory()
  );
  const base: ContentHistoryPayload =
    res.ok && res.data && typeof res.data === 'object'
      ? {
          stories: Array.isArray(res.data.stories) ? res.data.stories : [],
          learningTopics: Array.isArray(res.data.learningTopics) ? res.data.learningTopics : [],
          vocabularyWords: Array.isArray(res.data.vocabularyWords) ? res.data.vocabularyWords : [],
          didYouKnowFacts: Array.isArray(res.data.didYouKnowFacts) ? res.data.didYouKnowFacts : [],
          quizQuestions: Array.isArray(res.data.quizQuestions) ? res.data.quizQuestions : [],
        }
      : createEmptyContentHistory();

  // Backfill from existing generated editions so upgrades remain 100% compatible
  const existingEditions = loadGeneratedEditions();
  const merged = mergeHistoryWithEditions(base, existingEditions, nowMs);
  writeJson(KEYS.contentHistory, merged);
  return merged;
}

export function recordEditionInHistory(
  edition: Edition,
  nowMs = Date.now()
): ContentHistoryPayload {
  const current = loadContentHistory(nowMs);
  const updated = appendEditionToHistory(current, edition, nowMs);
  writeJson(KEYS.contentHistory, updated);
  return updated;
}

export function resetAllLocalData(): boolean {
  try {
    Object.values(KEYS).forEach((k) => {
      if (k !== KEYS.theme) {
        window.localStorage.removeItem(k);
      }
    });
    return true;
  } catch {
    return false;
  }
}
