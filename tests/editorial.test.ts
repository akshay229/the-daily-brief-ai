import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { afterEach, describe, it } from 'node:test';
import { buildApp } from '../server.ts';
import {
  checkAvoidablePublisherConcentration,
  evaluateArticleFreshness,
  filterFreshArticles,
  INSUFFICIENT_ELIGIBLE_STORIES_MESSAGE,
  selectCandidatesForEditorialDiversity,
} from '../server/editorial.ts';
import { GenerationError, generateEditionFromArticles } from '../server/generator.ts';
import { filterAiTechArticles, isAiTechArticle, scoreAiTechRelevance } from '../server/topic.ts';
import type { CollectedArticle } from '../server/types.ts';

const NOW_MS = Date.parse('2026-12-28T18:00:00.000Z');
const hoursAgo = (h: number) => new Date(NOW_MS - h * 60 * 60 * 1000).toISOString();
const daysAgo = (d: number) => new Date(NOW_MS - d * 24 * 60 * 60 * 1000).toISOString();
const hoursAhead = (h: number) => new Date(NOW_MS + h * 60 * 60 * 1000).toISOString();

function makeArticle(overrides: Partial<CollectedArticle> & { id: string }): CollectedArticle {
  const url = overrides.url ?? `https://example.org/${overrides.id}`;
  return {
    sourceId: overrides.sourceId ?? 'techcrunch-ai',
    publisher: overrides.publisher ?? 'TechCrunch',
    sourceName: overrides.sourceName ?? 'TechCrunch — Artificial Intelligence',
    category: overrides.category ?? 'Artificial Intelligence',
    headline: overrides.headline ?? `OpenAI releases coding model update ${overrides.id}`,
    description:
      overrides.description ??
      'Developers gained faster software reasoning benchmarks and improved automation tooling.',
    url,
    canonicalUrl: overrides.canonicalUrl ?? url,
    publishedAt: overrides.publishedAt !== undefined ? overrides.publishedAt : hoursAgo(6),
    ...overrides,
  };
}

function buildEditionOutput(urls: string[]) {
  return {
    stories: urls.map((url, idx) => ({
      sourceUrl: url,
      category: 'Artificial Intelligence',
      headline: `Distinct Tech Development Headline ${idx + 1}`,
      readingTimeMinutes: 2,
      summary: 'Developers gained faster software reasoning benchmarks and improved automation tooling.',
      whyItMatters: 'This shift influences how teams evaluate modern AI systems.',
      whatCanWeLearn: 'Track real-world reliability alongside announced benchmark gains.',
    })),
    learningTopic: {
      category: 'AI Literacy',
      readingTimeMinutes: 2,
      title: 'Evaluating Software Benchmarks Responsibly',
      subtitle: 'Why controlled tests differ from daily workflows.',
      explanation: 'Benchmarks measure specific tasks under standardized inputs, which may omit edge cases.',
      realWorldExample: 'A coding assistant can score well on short snippets while still struggling inside large repositories.',
      keyTakeaway: 'Treat benchmark scores as a starting signal rather than final proof.',
    },
    wordOfTheDay: {
      word: 'Heuristics',
      pronunciation: '/hjʊəˈrɪs.tɪks/',
      partOfSpeech: 'Noun',
      etymology: 'From Greek heuriskein, meaning to discover.',
      meaning: 'Practical shortcut rules used to make quick decisions when exhaustive analysis is impractical.',
      exampleSentence: 'Engineers combine heuristics with automated tests to triage incoming bug reports.',
    },
    didYouKnow: {
      title: 'Early Compilers Used Human Translation',
      fact: 'Before Grace Hopper built early compilers in the 1950s, programmers wrote machine instructions by hand.',
      explanation: 'Automating translation from readable code to binary dramatically lowered software errors.',
    },
    quiz: [
      {
        prompt: 'What is the main limitation of relying only on benchmark scores?',
        options: [
          'They may omit edge cases found in real-world workflows',
          'They can only run on smartphones',
          'They replace the need for automated testing',
          'They forbid open-source software',
        ],
        correctIndex: 0,
        explanation: 'Benchmarks test standardized tasks and may miss everyday edge cases.',
        sourceSection: 'Learn Something New',
      },
      {
        prompt: 'Why are heuristics useful when reviewing incoming bug reports?',
        options: [
          'They guarantee zero future defects',
          'They help teams make practical quick decisions when full analysis is impractical',
          'They delete old source code automatically',
          'They replace compiler checks',
        ],
        correctIndex: 1,
        explanation: 'Heuristics are practical shortcuts that support fast prioritization.',
        sourceSection: 'Word of the Day',
      },
      {
        prompt: 'What problem did early compilers help reduce in the 1950s?',
        options: [
          'Errors from manually translating programs into machine instructions',
          'Shortages of battery packs in laptops',
          'Slow wireless broadband speeds',
          'Duplicate RSS feed entries',
        ],
        correctIndex: 0,
        explanation: 'Compilers automated translation into binary code, reducing manual errors.',
        sourceSection: 'Did You Know?',
      },
    ],
  };
}

describe('Editorial freshness rules', () => {
  it('excludes articles older than 7 days, future-dated articles, and missing/invalid dates', () => {
    assert.equal(evaluateArticleFreshness(hoursAgo(10), NOW_MS).eligible, true);
    assert.equal(
      (evaluateArticleFreshness(hoursAgo(10), NOW_MS) as { band: string }).band,
      'preferred_48h'
    );
    assert.equal(
      (evaluateArticleFreshness(daysAgo(4), NOW_MS) as { band: string }).band,
      'eligible_7d'
    );

    assert.deepEqual(evaluateArticleFreshness(daysAgo(7.1), NOW_MS), {
      eligible: false,
      reason: 'too_old',
    });
    assert.deepEqual(evaluateArticleFreshness(hoursAhead(2), NOW_MS), {
      eligible: false,
      reason: 'future_date',
    });
    assert.deepEqual(evaluateArticleFreshness(null, NOW_MS), {
      eligible: false,
      reason: 'missing_date',
    });
    assert.deepEqual(evaluateArticleFreshness('invalid-date', NOW_MS), {
      eligible: false,
      reason: 'missing_date',
    });

    const filtered = filterFreshArticles(
      [
        makeArticle({ id: 'old', publishedAt: daysAgo(8) }),
        makeArticle({ id: 'future', publishedAt: hoursAhead(3) }),
        makeArticle({ id: 'missing', publishedAt: null }),
        makeArticle({ id: 'mid', publishedAt: daysAgo(4) }),
        makeArticle({ id: 'recent-b', publishedAt: hoursAgo(20) }),
        makeArticle({ id: 'recent-a', publishedAt: hoursAgo(5) }),
      ],
      NOW_MS
    );

    assert.deepEqual(
      filtered.eligibleArticles.map((a) => a.id),
      ['recent-a', 'recent-b', 'mid']
    );
    assert.equal(filtered.preferredRecentCount, 2);
    assert.equal(filtered.fallbackAgeCount, 1);
    assert.equal(filtered.excludedTooOldCount, 1);
    assert.equal(filtered.excludedFutureCount, 1);
    assert.equal(filtered.excludedMissingDateCount, 1);
  });
});

describe('Editorial AI & technology relevance filtering', () => {
  it('excludes loosely related medical, health, and pure science stories even from AI-labeled feeds', () => {
    const looseMedical = makeArticle({
      id: 'med-1',
      publisher: 'ScienceDaily',
      category: 'AI Research',
      headline: 'New dietary study links Mediterranean diet to lower blood pressure in older adults',
      description: 'Researchers monitored cholesterol and nutrition habits over five years in a clinical trial.',
    });
    const looseBiology = makeArticle({
      id: 'bio-1',
      publisher: 'ScienceDaily',
      category: 'AI Research',
      headline: 'Lab mice study reveals gut microbiome changes during sleep deprivation',
      description: 'Scientists examined prenatal stress, anxiety, and metabolic health markers.',
    });
    const looseAstronomy = makeArticle({
      id: 'astro-1',
      publisher: 'ScienceDaily',
      category: 'Science & Tech',
      headline: 'Telescope spots distant exoplanet orbiting near a massive black hole',
      description: 'Astronomers tracked galaxy brightness and supernova remnants across deep space.',
    });
    const looseAppBuzzword = makeArticle({
      id: 'app-1',
      publisher: 'BBC News',
      category: 'Technology',
      headline: 'Nutritionists debate whether vitamin supplements improve heart disease recovery',
      description: 'Patients followed an everyday health app checklist during clinical recovery.',
    });

    assert.equal(isAiTechArticle(looseMedical), false);
    assert.equal(isAiTechArticle(looseBiology), false);
    assert.equal(isAiTechArticle(looseAstronomy), false);
    assert.equal(isAiTechArticle(looseAppBuzzword), false);

    const res = filterAiTechArticles([looseMedical, looseBiology, looseAstronomy, looseAppBuzzword]);
    assert.equal(res.relevantArticles.length, 0);
    assert.equal(res.offTopicSkippedCount, 4);
  });

  it('accepts directly relevant AI, robotics, cybersecurity, semiconductor, and tech-anchored science stories', () => {
    const aiModel = makeArticle({
      id: 'ok-ai',
      headline: 'Anthropic releases new AI agent framework for enterprise software teams',
      description: 'Developers can run automated code review and machine learning workflows safely.',
    });
    const robotics = makeArticle({
      id: 'ok-robot',
      publisher: 'MIT Technology Review',
      headline: 'Humanoid robotics startup demonstrates autonomous factory assembly line',
      description: 'Updated computer vision lets robots handle delicate parts alongside technicians.',
    });
    const cybersecurity = makeArticle({
      id: 'ok-sec',
      publisher: 'BBC News',
      headline: 'Security agencies warn of ransomware campaign exploiting zero-day router flaw',
      description: 'Network vendors shipped emergency encryption and firmware patches.',
    });
    const semiconductor = makeArticle({
      id: 'ok-chip',
      publisher: 'The Guardian',
      headline: 'TSMC expands next-generation semiconductor packaging for AI GPUs',
      description: 'New chipmaking capacity targets high-bandwidth memory and data center accelerators.',
    });
    const medicalWithAi = makeArticle({
      id: 'ok-med-ai',
      publisher: 'ScienceDaily',
      headline: 'Machine learning imaging model detects early tumors on hospital MRI scans',
      description: 'A deep learning diagnostic software tool assisted radiologists in clinical trial review.',
    });

    for (const story of [aiModel, robotics, cybersecurity, semiconductor, medicalWithAi]) {
      assert.equal(isAiTechArticle(story), true, `Expected accepted: ${story.headline}`);
      assert.ok(scoreAiTechRelevance(story) > 0);
    }
  });
});

describe('Publisher diversity & generation gating', () => {
  it('prioritizes 48h stories and selects 3 distinct publishers first, falling back gracefully when fewer exist', () => {
    const candidates = [
      makeArticle({
        id: 'tc-1',
        publisher: 'TechCrunch',
        headline: 'OpenAI launches new AI agent tools for business software',
        publishedAt: hoursAgo(2),
      }),
      makeArticle({
        id: 'tc-2',
        publisher: 'TechCrunch',
        headline: 'Anthropic ships updated AI coding assistant benchmarks',
        publishedAt: hoursAgo(3),
      }),
      makeArticle({
        id: 'bbc-1',
        publisher: 'BBC News',
        headline: 'UK cybersecurity center patches critical ransomware flaw',
        publishedAt: hoursAgo(5),
      }),
      makeArticle({
        id: 'npr-1',
        publisher: 'NPR',
        headline: 'Warehouse robotics firm deploys autonomous pallet movers',
        publishedAt: hoursAgo(8),
      }),
      makeArticle({
        id: 'old-guard',
        publisher: 'The Guardian',
        headline: 'EU finalizes semiconductor export guidelines for AI chips',
        publishedAt: daysAgo(4),
      }),
    ];

    const ranked = selectCandidatesForEditorialDiversity(candidates, { nowMs: NOW_MS });
    assert.deepEqual(
      ranked.slice(0, 3).map((r) => r.article.publisher),
      ['TechCrunch', 'BBC News', 'NPR']
    );
    assert.equal(ranked[3].article.publisher, 'TechCrunch');
    assert.equal(ranked[3].freshnessBand, 'preferred_48h');
    assert.equal(ranked[4].article.id, 'old-guard');
    assert.equal(ranked[4].freshnessBand, 'eligible_7d');

    // Flags avoidable concentration when 3 publishers exist in pool
    const concentrated = [candidates[0], candidates[1], candidates[0]];
    assert.ok(checkAvoidablePublisherConcentration(concentrated, candidates));

    // Allows single-publisher editions when only 1 publisher exists in pool
    assert.equal(
      checkAvoidablePublisherConcentration(
        [candidates[0], candidates[1]],
        [candidates[0], candidates[1]]
      ),
      null
    );
  });

  it('retries when the model needlessly concentrates on one publisher while alternatives exist', async () => {
    const tc1 = makeArticle({
      id: 't1',
      publisher: 'TechCrunch',
      headline: 'OpenAI ships enterprise AI agent permissions update',
      publishedAt: hoursAgo(4),
    });
    const tc2 = makeArticle({
      id: 't2',
      publisher: 'TechCrunch',
      headline: 'Nvidia expands semiconductor supply agreements for AI servers',
      publishedAt: hoursAgo(5),
    });
    const tc3 = makeArticle({
      id: 't3',
      publisher: 'TechCrunch',
      headline: 'MIT spinout debuts faster robotics actuator control software',
      publishedAt: hoursAgo(6),
    });
    const bbc1 = makeArticle({
      id: 'b1',
      publisher: 'BBC News',
      headline: 'Security vendors patch zero-day ransomware vulnerability in cloud routers',
      publishedAt: hoursAgo(7),
    });
    const npr1 = makeArticle({
      id: 'n1',
      publisher: 'NPR',
      headline: 'Universities test machine learning tutoring assistants in CS labs',
      publishedAt: hoursAgo(8),
    });

    const prompts: string[] = [];
    const mockClient = {
      interactions: {
        create: async (args: { input: string }) => {
          prompts.push(args.input);
          const urls =
            prompts.length === 1
              ? [tc1.url, tc2.url, tc3.url] // All 3 from TechCrunch despite BBC & NPR available
              : [tc1.url, bbc1.url, npr1.url]; // Diversified after retry hint
          return { output_text: JSON.stringify(buildEditionOutput(urls)) };
        },
      },
    } as unknown as NonNullable<Parameters<typeof generateEditionFromArticles>[2]>['aiClient'];

    const result = await generateEditionFromArticles(
      [tc1, tc2, tc3, bbc1, npr1],
      [],
      { aiClient: mockClient, nowMs: NOW_MS, maxAttempts: 2 }
    );
    assert.equal(prompts.length, 2);
    assert.ok(prompts[1].includes('SOURCE DIVERSITY CORRECTION'));
    assert.equal(new Set(result.edition.stories.map((s) => s.publisher)).size, 3);
  });

  it('prevents generation with user-friendly message when fewer than 3 eligible stories remain', async () => {
    const staleArticles = [
      makeArticle({ id: 'stale-1', publishedAt: daysAgo(10) }),
      makeArticle({ id: 'stale-2', publishedAt: daysAgo(9) }),
      makeArticle({ id: 'future-1', publishedAt: hoursAhead(5) }),
    ];

    await assert.rejects(
      () =>
        generateEditionFromArticles(staleArticles, [], {
          nowMs: NOW_MS,
          aiClient: {
            interactions: { create: async () => ({ output_text: '{}' }) },
          } as unknown as NonNullable<Parameters<typeof generateEditionFromArticles>[2]>['aiClient'],
        }),
      (err: unknown) =>
        err instanceof GenerationError &&
        err.statusCode === 422 &&
        err.message === INSUFFICIENT_ELIGIBLE_STORIES_MESSAGE
    );
  });
});

describe('HTTP editorial gate error message', () => {
  const activeServers: Server[] = [];

  afterEach(async () => {
    while (activeServers.length > 0) {
      const srv = activeServers.pop()!;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it('returns the exact friendly message when only stale or off-topic medical stories are collected', async () => {
    let generateCalled = false;
    const app = buildApp({
      isProduction: false,
      adminApiKey: 'editorial-test-key',
      collectNewsFn: async () => ({
        articles: [
          makeArticle({
            id: 'old-ai',
            headline: 'Old AI benchmark report from last month',
            publishedAt: new Date(Date.now() - 12 * 24 * 60 * 60 * 1000).toISOString(),
          }),
          makeArticle({
            id: 'med-only',
            publisher: 'ScienceDaily',
            category: 'AI Research',
            headline: 'Dietary study examines cholesterol and blood pressure in older adults',
            description: 'A clinical trial monitored nutrition and vitamins over three years.',
            publishedAt: new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString(),
          }),
          makeArticle({
            id: 'future-ai',
            headline: 'Future-dated semiconductor launch announcement',
            publishedAt: new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString(),
          }),
        ],
        diagnostics: [],
        duplicatesRemoved: 0,
      }),
      generateEditionFn: async () => {
        generateCalled = true;
        throw new Error('Should not be called');
      },
    });

    const server = await new Promise<Server>((resolve) => {
      const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
    });
    activeServers.push(server);
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');

    const res = await fetch(`http://127.0.0.1:${addr.port}/api/editions/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer editorial-test-key',
      },
      body: JSON.stringify({ sourceIds: ['techcrunch-ai'] }),
    });

    assert.equal(res.status, 422);
    const body = (await res.json()) as { error?: string };
    assert.equal(body.error, INSUFFICIENT_ELIGIBLE_STORIES_MESSAGE);
    assert.equal(generateCalled, false);
  });
});
