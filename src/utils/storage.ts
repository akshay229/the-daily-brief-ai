import type {
  ContentHistoryPayload,
  Edition,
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
  readEditions: 'tdb_read_editions_v1',
  savedStories: 'tdb_saved_stories_v1',
  quizResults: 'tdb_quiz_results_v1',
  generatedEditions: 'tdb_generated_editions_v1',
  contentHistory: 'tdb_content_history_v1',
  selectedSources: 'tdb_selected_sources_v1',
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

/**
 * Returns saved RSS source IDs, or `null` if the user has never customized their selection.
 * An empty array `[]` means the user explicitly unchecked every feed.
 */
export function loadSelectedSourceIds(): string[] | null {
  try {
    const raw = window.localStorage.getItem(KEYS.selectedSources);
    if (raw === null) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return null;
    return Array.from(
      new Set(
        parsed
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.trim())
          .filter(Boolean)
      )
    );
  } catch {
    return null;
  }
}

export function saveSelectedSourceIds(sourceIds: string[]): void {
  const unique = Array.from(
    new Set(
      sourceIds
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter(Boolean)
    )
  );
  writeJson(KEYS.selectedSources, unique);
}

/**
 * Resolves the effective checked IDs against currently enabled server sources.
 * Defaults to all enabled IDs ONLY when no saved preference exists (`null`).
 */
export function resolveEffectiveSelectedSourceIds(
  enabledSourceIds: string[],
  savedSourceIds: string[] | null
): string[] {
  const enabledSet = new Set(enabledSourceIds);
  if (savedSourceIds === null) {
    return Array.from(enabledSet);
  }
  return Array.from(new Set(savedSourceIds.filter((id) => enabledSet.has(id))));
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
