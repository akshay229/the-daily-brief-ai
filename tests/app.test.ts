import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ArchiveView } from '../src/components/ArchiveView';
import { BriefingSection } from '../src/components/BriefingSection';
import { Footer } from '../src/components/Footer';
import { KnowledgeSection } from '../src/components/KnowledgeSection';
import { Masthead } from '../src/components/Masthead';
import { QuizSection } from '../src/components/QuizSection';
import { TopBar } from '../src/components/TopBar';
import { SAMPLE_EDITIONS } from '../src/data/editions';
import {
  calculateQuizScore,
  filterEditions,
  formatIssueNumberDisplay,
  formatSavedTimestamp,
  getSequentialIssueNumberMap,
  PUBLIC_EDITORIAL_TRANSPARENCY_NOTICE,
} from '../src/utils/editions';
import {
  loadQuizResults,
  loadReadEditions,
  loadSavedStories,
  loadSelectedSourceIds,
  loadStoredTheme,
  resetAllLocalData,
  resolveEffectiveSelectedSourceIds,
  saveQuizResult,
  saveSelectedSourceIds,
  saveTheme,
  toggleEditionRead,
  toggleSavedStory,
} from '../src/utils/storage';

const ROOT = path.resolve(import.meta.dirname, '..');

function createMockWindow(options?: {
  throwOnGet?: boolean;
  throwOnSet?: boolean;
  prefersDark?: boolean;
}) {
  const store = new Map<string, string>();
  const localStorage = {
    getItem(key: string) {
      if (options?.throwOnGet) throw new Error('Storage read blocked');
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    setItem(key: string, value: string) {
      if (options?.throwOnSet) throw new Error('Quota exceeded');
      store.set(key, String(value));
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };

  return {
    store,
    window: {
      localStorage,
      matchMedia: (query: string) => ({
        matches: query.includes('dark') ? Boolean(options?.prefersDark) : false,
      }),
    },
  };
}

describe('Edition sample data & asset integrity', () => {
  it('contains a current edition and at least one previous sample edition', () => {
    assert.ok(SAMPLE_EDITIONS.length >= 2);
    assert.equal(SAMPLE_EDITIONS.filter((e) => e.isCurrent).length, 1);
    assert.ok(SAMPLE_EDITIONS.some((e) => !e.isCurrent));
  });

  it('defines unique edition IDs, 3 stories, learning modules, and 3 valid quiz questions per edition', () => {
    const editionIds = new Set<string>();
    const storyIds = new Set<string>();
    const questionIds = new Set<string>();

    for (const edition of SAMPLE_EDITIONS) {
      assert.ok(!editionIds.has(edition.id), `Duplicate edition ID: ${edition.id}`);
      editionIds.add(edition.id);
      assert.match(edition.sampleLabel.toLowerCase(), /sample/);
      assert.equal(edition.stories.length, 3);
      assert.equal(edition.stories.filter((s) => s.rank === 'lead').length, 1);
      assert.equal(edition.quiz.length, 3);

      for (const story of edition.stories) {
        assert.ok(!storyIds.has(story.id), `Duplicate story ID: ${story.id}`);
        storyIds.add(story.id);
        assert.ok(story.headline.trim().length > 0);
        assert.ok(story.summary.trim().length > 0);
        assert.ok(story.whyItMatters.trim().length > 0);
        assert.match(story.source.publication.toLowerCase(), /placeholder/);
      }

      assert.ok(edition.learningTopic.explanation.trim().length > 0);
      assert.ok(edition.learningTopic.realWorldExample.trim().length > 0);
      assert.ok(edition.learningTopic.keyTakeaway.trim().length > 0);
      assert.ok(edition.wordOfTheDay.pronunciation.trim().length > 0);
      assert.ok(edition.wordOfTheDay.meaning.trim().length > 0);
      assert.ok(edition.wordOfTheDay.exampleSentence.trim().length > 0);
      assert.ok(edition.didYouKnow.fact.trim().length > 0);
      assert.ok(edition.didYouKnow.explanation.trim().length > 0);

      for (const q of edition.quiz) {
        assert.ok(!questionIds.has(q.id), `Duplicate question ID: ${q.id}`);
        questionIds.add(q.id);
        assert.ok(q.options.length >= 3);
        assert.equal(new Set(q.options).size, q.options.length);
        assert.ok(q.correctIndex >= 0 && q.correctIndex < q.options.length);
        assert.ok(q.explanation.trim().length > 0);
      }
    }
  });

  it('references only local image files that exist and are non-empty on disk', () => {
    for (const edition of SAMPLE_EDITIONS) {
      const urls = [
        ...edition.stories.map((s) => s.imageUrl),
        edition.learningTopic.imageUrl,
      ].filter((u): u is string => Boolean(u));

      for (const url of urls) {
        assert.ok(url.startsWith('/src/assets/images/'), `Unexpected image path: ${url}`);
        const diskPath = path.join(ROOT, url.slice(1));
        assert.ok(fs.existsSync(diskPath), `Missing image asset: ${diskPath}`);
        assert.ok(fs.statSync(diskPath).size > 0, `Empty image asset: ${diskPath}`);
      }
    }
  });
});

describe('Quiz scoring helper', () => {
  it('calculates partial, perfect, mixed, and zero scores accurately', () => {
    for (const edition of SAMPLE_EDITIONS) {
      const [q1, q2, q3] = edition.quiz;

      const partial = calculateQuizScore(edition.quiz, { [q1.id]: q1.correctIndex });
      assert.equal(partial.answeredCount, 1);
      assert.equal(partial.allAnswered, false);
      assert.equal(partial.score, 1);

      const perfect = calculateQuizScore(edition.quiz, {
        [q1.id]: q1.correctIndex,
        [q2.id]: q2.correctIndex,
        [q3.id]: q3.correctIndex,
      });
      assert.equal(perfect.allAnswered, true);
      assert.equal(perfect.score, 3);
      assert.equal(perfect.total, 3);

      const wrongIdx = (idx: number) => (idx === 0 ? 1 : 0);
      const mixed = calculateQuizScore(edition.quiz, {
        [q1.id]: q1.correctIndex,
        [q2.id]: wrongIdx(q2.correctIndex),
        [q3.id]: q3.correctIndex,
      });
      assert.equal(mixed.allAnswered, true);
      assert.equal(mixed.score, 2);

      const zero = calculateQuizScore(edition.quiz, {
        [q1.id]: wrongIdx(q1.correctIndex),
        [q2.id]: wrongIdx(q2.correctIndex),
        [q3.id]: wrongIdx(q3.correctIndex),
      });
      assert.equal(zero.allAnswered, true);
      assert.equal(zero.score, 0);

      const outOfBounds = calculateQuizScore(edition.quiz, {
        [q1.id]: 99,
        [q2.id]: -1,
      });
      assert.equal(outOfBounds.answeredCount, 0);
      assert.equal(outOfBounds.allAnswered, false);
      assert.equal(outOfBounds.score, 0);
    }
  });
});

describe('Archive search & read/unread filters', () => {
  it('filters correctly by read and unread status', () => {
    const noneRead = filterEditions(SAMPLE_EDITIONS, [], 'read', '');
    assert.equal(noneRead.length, 0);

    const allUnread = filterEditions(SAMPLE_EDITIONS, [], 'unread', '');
    assert.equal(allUnread.length, SAMPLE_EDITIONS.length);

    const firstRead = filterEditions(SAMPLE_EDITIONS, ['edition-001'], 'read', '');
    assert.deepEqual(
      firstRead.map((e) => e.id),
      ['edition-001']
    );

    const remainingUnread = filterEditions(SAMPLE_EDITIONS, ['edition-001'], 'unread', '');
    assert.deepEqual(
      remainingUnread.map((e) => e.id),
      ['edition-000']
    );
  });

  it('matches headlines, categories, days, labels, words, and fun facts', () => {
    assert.deepEqual(
      filterEditions(SAMPLE_EDITIONS, [], 'all', 'ferries').map((e) => e.id),
      ['edition-001']
    );
    assert.deepEqual(
      filterEditions(SAMPLE_EDITIONS, [], 'all', 'sunday').map((e) => e.id),
      ['edition-000']
    );
    assert.deepEqual(
      filterEditions(SAMPLE_EDITIONS, [], 'all', 'equanimity').map((e) => e.id),
      ['edition-000']
    );
    assert.deepEqual(
      filterEditions(SAMPLE_EDITIONS, [], 'all', 'knots').map((e) => e.id),
      ['edition-000']
    );
    assert.deepEqual(
      filterEditions(SAMPLE_EDITIONS, [], 'all', 'decision making').map((e) => e.id),
      ['edition-000']
    );
    assert.deepEqual(
      filterEditions(SAMPLE_EDITIONS, [], 'all', 'previous').map((e) => e.id),
      ['edition-000']
    );
    assert.equal(
      filterEditions(SAMPLE_EDITIONS, [], 'all', 'nonexistent-keyword-xyz').length,
      0
    );
  });
});

describe('Local storage persistence & resilience', () => {
  const originalWindow = (globalThis as Record<string, unknown>).window;

  beforeEach(() => {
    const mock = createMockWindow();
    (globalThis as Record<string, unknown>).window = mock.window;
  });

  afterEach(() => {
    (globalThis as Record<string, unknown>).window = originalWindow;
  });

  it('persists light and dark theme choices across simulated reloads', () => {
    assert.equal(loadStoredTheme(), 'light');
    saveTheme('dark');
    assert.equal(loadStoredTheme(), 'dark');
    saveTheme('light');
    assert.equal(loadStoredTheme(), 'light');
  });

  it('respects OS dark preference when no explicit theme is stored', () => {
    const mock = createMockWindow({ prefersDark: true });
    (globalThis as Record<string, unknown>).window = mock.window;
    assert.equal(loadStoredTheme(), 'dark');
  });

  it('handles corrupted localStorage JSON and write failures without throwing', () => {
    const win = (globalThis as Record<string, unknown>).window as {
      localStorage: Storage;
    };
    win.localStorage.setItem('tdb_read_editions_v1', '{invalid-json');
    assert.deepEqual(loadReadEditions(), []);

    const blocked = createMockWindow({ throwOnSet: true });
    (globalThis as Record<string, unknown>).window = blocked.window;
    assert.deepEqual(toggleEditionRead('edition-001', true), ['edition-001']);
  });

  it('toggles read editions, saved stories, quiz results, and resets data while keeping theme', () => {
    saveTheme('dark');
    assert.deepEqual(toggleEditionRead('edition-001', true), ['edition-001']);
    assert.deepEqual(loadReadEditions(), ['edition-001']);
    assert.deepEqual(toggleEditionRead('edition-001', false), []);

    const ref = {
      storyId: 'e1-story-1',
      editionId: 'edition-001',
      headline: 'Harbor Towns Pilot Swappable Sodium-Ion Battery Packs for Commuter Ferries',
      category: 'Energy & Transit',
      editionDateLabel: 'December 28, 2026',
      savedAt: '2026-12-28T09:00:00.000Z',
    };
    assert.equal(toggleSavedStory(ref).length, 1);
    assert.equal(loadSavedStories().length, 1);
    assert.equal(toggleSavedStory(ref).length, 0);

    saveQuizResult({
      editionId: 'edition-001',
      score: 3,
      total: 3,
      selectedAnswers: { 'e1-q1': 1, 'e1-q2': 2, 'e1-q3': 1 },
      completedAt: '2026-12-28T09:05:00.000Z',
    });
    assert.equal(loadQuizResults()['edition-001'].score, 3);

    toggleEditionRead('edition-000', true);
    assert.equal(resetAllLocalData(), true);
    assert.deepEqual(loadReadEditions(), []);
    assert.deepEqual(loadSavedStories(), []);
    assert.deepEqual(loadQuizResults(), {});
    assert.equal(loadStoredTheme(), 'dark');
  });

  it('persists RSS feed selections, distinguishes explicit empty from unset, and drops stale IDs', () => {
    const enabledIds = [
      'techcrunch-ai',
      'mit-tech-review',
      'sciencedaily-ai',
      'bbc-tech',
      'guardian-tech',
      'npr-tech',
    ];

    // Unset returns null and resolves to all enabled feeds on first use
    assert.equal(loadSelectedSourceIds(), null);
    assert.deepEqual(resolveEffectiveSelectedSourceIds(enabledIds, null), enabledIds);

    // Explicit single-feed selection persists across reloads
    saveSelectedSourceIds(['  npr-tech ', 'npr-tech', '']);
    assert.deepEqual(loadSelectedSourceIds(), ['npr-tech']);
    assert.deepEqual(resolveEffectiveSelectedSourceIds(enabledIds, loadSelectedSourceIds()), [
      'npr-tech',
    ]);

    // Explicit three-feed selection persists across reloads
    saveSelectedSourceIds(['npr-tech', 'bbc-tech', 'techcrunch-ai']);
    assert.deepEqual(resolveEffectiveSelectedSourceIds(enabledIds, loadSelectedSourceIds()), [
      'npr-tech',
      'bbc-tech',
      'techcrunch-ai',
    ]);

    // Explicit empty selection stays empty (never falls back to all six)
    saveSelectedSourceIds([]);
    assert.deepEqual(loadSelectedSourceIds(), []);
    assert.deepEqual(resolveEffectiveSelectedSourceIds(enabledIds, loadSelectedSourceIds()), []);

    // Removed/stale IDs are filtered out without resurrecting unselected feeds
    saveSelectedSourceIds(['removed-feed', 'npr-tech']);
    assert.deepEqual(resolveEffectiveSelectedSourceIds(enabledIds, loadSelectedSourceIds()), [
      'npr-tech',
    ]);

    // Corrupt JSON degrades safely to null
    const win = (globalThis as Record<string, unknown>).window as {
      localStorage: Storage;
    };
    win.localStorage.setItem('tdb_selected_sources_v1', '{broken-json');
    assert.equal(loadSelectedSourceIds(), null);

    // Reset clears saved feed selection back to first-time default
    saveSelectedSourceIds(['npr-tech']);
    assert.equal(resetAllLocalData(), true);
    assert.equal(loadSelectedSourceIds(), null);
  });
});

describe('Timestamp formatting helper', () => {
  it('formats valid ISO strings and falls back safely for malformed inputs', () => {
    assert.notEqual(formatSavedTimestamp('2026-12-28T09:00:00.000Z'), 'earlier');
    assert.equal(formatSavedTimestamp('not-a-date'), 'earlier');
  });
});

describe('Component SSR smoke checks', () => {
  it('renders both sample editions and all required sections without errors', () => {
    const noop = () => {};

    for (const edition of SAMPLE_EDITIONS) {
      const html = renderToStaticMarkup(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(TopBar, {
            theme: 'light',
            onToggleTheme: noop,
            activeView: 'edition',
            onNavigateSection: noop,
            onOpenArchive: noop,
            onOpenLatest: noop,
            readingProgress: 0.4,
          }),
          React.createElement(Masthead, {
            edition,
            isRead: false,
            onToggleRead: noop,
            onReturnToCurrent: noop,
            onOpenArchive: noop,
            onOpenGenerator: noop,
          }),
          React.createElement(BriefingSection, {
            editionType: edition.editionType,
            stories: edition.stories,
            savedStories: [],
            onToggleSaveStory: noop,
            onInspectSource: noop,
          }),
          React.createElement(KnowledgeSection, {
            editionType: edition.editionType,
            learningTopic: edition.learningTopic,
            wordOfTheDay: edition.wordOfTheDay,
            didYouKnow: edition.didYouKnow,
          }),
          React.createElement(QuizSection, {
            editionId: edition.id,
            questions: edition.quiz,
            onSaveResult: noop,
          }),
          React.createElement(Footer, {
            onOpenLatest: noop,
            onOpenArchive: noop,
            onResetLocalData: noop,
          })
        )
      );

      assert.ok(html.includes('id="briefing"'));
      assert.ok(html.includes('id="learn"'));
      assert.ok(html.includes('id="quiz"'));
      assert.ok(!html.includes('id="feedback"'));
      assert.ok(!html.includes('Daily Feedback'));
      assert.ok(html.includes('Preview notice:'));
      assert.ok(html.includes('fictional sample stories'));
      assert.ok(!html.includes('No external news feeds'));
      assert.ok(html.includes('Listen'));
      assert.ok(html.includes('Print'));
      assert.ok(html.includes('Mark edition read'));
      assert.ok(html.includes(edition.wordOfTheDay.word));
      assert.ok(html.includes(edition.learningTopic.title));
      assert.ok(html.includes(edition.didYouKnow.title));
      for (const story of edition.stories) {
        assert.ok(html.includes(story.headline));
      }
      assert.equal((html.match(/role="radiogroup"/g) ?? []).length, 3);
      assert.ok(!html.includes('https://images.unsplash.com'));
      assert.ok(!html.includes('picsum.photos'));
    }
  });

  it('renders submitted quiz explanations and score summary', () => {
    const edition = SAMPLE_EDITIONS[0];
    const html = renderToStaticMarkup(
      React.createElement(QuizSection, {
        editionId: edition.id,
        questions: edition.quiz,
        savedResult: {
          editionId: edition.id,
          score: 2,
          total: 3,
          selectedAnswers: {
            'e1-q1': 1,
            'e1-q2': 0,
            'e1-q3': 1,
          },
          completedAt: '2026-12-28T10:00:00.000Z',
        },
        onSaveResult: () => {},
      })
    );

    assert.ok(html.includes('2 / 3 correct'));
    assert.ok(html.includes('Retake quiz'));
    for (const q of edition.quiz) {
      assert.ok(html.includes(q.explanation));
    }
  });

  it('renders ArchiveView with read badge and quiz score for marked editions', () => {
    const html = renderToStaticMarkup(
      React.createElement(ArchiveView, {
        editions: SAMPLE_EDITIONS,
        activeEditionId: 'edition-001',
        readEditionIds: ['edition-001'],
        savedStories: [],
        quizResults: {
          'edition-001': {
            editionId: 'edition-001',
            score: 3,
            total: 3,
            selectedAnswers: { 'e1-q1': 1, 'e1-q2': 2, 'e1-q3': 1 },
            completedAt: '2026-12-28T10:00:00.000Z',
          },
        },
        onSelectEdition: () => {},
        onRemoveSavedStory: () => {},
        onDeleteGeneratedEdition: () => {},
      })
    );

    assert.ok(html.includes('Issue No. 001'));
    assert.ok(html.includes('Issue No. 000'));
    assert.ok(html.includes('Fictional Sample'));
    assert.ok(html.includes('Quiz 3/3'));
    assert.ok(html.includes('>Read<'));
    assert.ok(!html.includes('Generate New Edition'));
  });

  it('shows clean editorial transparency notice without RSS stats and labels latest official edition in Archive', () => {
    const generatedEdition = {
      ...SAMPLE_EDITIONS[0],
      id: '2026-12-31',
      isoDate: '2026-12-31',
      editionType: 'generated' as const,
      issueNumber: 'ISSUE 2026-12-31',
      isCurrent: false,
      sampleLabel: 'Official Published Edition',
      generatedAt: '2026-12-31T08:00:00.000Z',
      collectedCount: 48,
      eventsMergedCount: 3,
      historySkippedCount: 2,
    };
    const olderEdition = {
      ...SAMPLE_EDITIONS[1],
      id: '2026-12-29',
      isoDate: '2026-12-29',
      editionType: 'generated' as const,
      issueNumber: 'ISSUE 2026-12-29',
      isCurrent: false,
      sampleLabel: 'Official Published Edition',
      generatedAt: '2026-12-29T08:00:00.000Z',
    };

    const issueMap = getSequentialIssueNumberMap([generatedEdition, olderEdition]);
    assert.equal(issueMap.get('2026-12-29'), '001');
    assert.equal(issueMap.get('2026-12-31'), '002');
    // Canonical stored edition IDs remain strictly untouched
    assert.equal(generatedEdition.id, '2026-12-31');
    assert.equal(olderEdition.id, '2026-12-29');
    assert.equal(formatIssueNumberDisplay('ISSUE 2026-12-31'), '2026-12-31');
    assert.equal(formatIssueNumberDisplay('002'), '002');

    // Public visitor view: no Generate button, clean transparency notice, no RSS counts
    const mastheadPublic = renderToStaticMarkup(
      React.createElement(Masthead, {
        edition: generatedEdition,
        displayIssueNumber: issueMap.get(generatedEdition.id),
        isDefaultEdition: true,
        hasGeneratedEditions: true,
        canGenerate: false,
        isRead: false,
        onToggleRead: () => {},
        onReturnToCurrent: () => {},
        onOpenArchive: () => {},
        onOpenGenerator: () => {},
      })
    );
    assert.ok(mastheadPublic.includes('Issue No. 002'));
    assert.ok(!mastheadPublic.includes('Issue No. ISSUE'));
    assert.ok(mastheadPublic.includes('Editorial transparency:'));
    assert.ok(mastheadPublic.includes(PUBLIC_EDITORIAL_TRANSPARENCY_NOTICE));
    assert.ok(!mastheadPublic.includes('48 public'));
    assert.ok(!mastheadPublic.includes('overlapping report'));
    assert.ok(!mastheadPublic.includes('recent repeat'));
    assert.ok(!mastheadPublic.includes('Generate New Edition'));
    assert.ok(!mastheadPublic.includes('Preview notice:'));
    assert.ok(!mastheadPublic.includes('Latest edition'));

    // Authenticated admin view: Generate New Edition button visible
    const mastheadAdmin = renderToStaticMarkup(
      React.createElement(Masthead, {
        edition: generatedEdition,
        displayIssueNumber: issueMap.get(generatedEdition.id),
        isDefaultEdition: true,
        hasGeneratedEditions: true,
        canGenerate: true,
        isRead: false,
        onToggleRead: () => {},
        onReturnToCurrent: () => {},
        onOpenArchive: () => {},
        onOpenGenerator: () => {},
      })
    );
    assert.ok(mastheadAdmin.includes('Generate New Edition'));

    // Archive with official editions ONLY (fictional samples hidden) matches sequential numbering
    const archiveOfficial = renderToStaticMarkup(
      React.createElement(ArchiveView, {
        editions: [generatedEdition, olderEdition],
        activeEditionId: generatedEdition.id,
        readEditionIds: [],
        savedStories: [],
        quizResults: {},
        issueNumberMap: issueMap,
        canDeleteGenerated: false,
        onSelectEdition: () => {},
        onRemoveSavedStory: () => {},
        onDeleteGeneratedEdition: () => {},
      })
    );
    assert.ok(archiveOfficial.includes('Issue No. 002'));
    assert.ok(archiveOfficial.includes('Issue No. 001'));
    assert.ok(!archiveOfficial.includes('Issue No. ISSUE'));
    assert.ok(archiveOfficial.includes('Latest Edition'));
    assert.ok(!archiveOfficial.includes('Fictional Sample'));
    assert.ok(!archiveOfficial.includes('Generate New Edition'));
    assert.ok(!archiveOfficial.includes('>Remove<'));
  });
});
