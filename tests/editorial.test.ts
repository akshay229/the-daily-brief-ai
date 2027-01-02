import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { afterEach, describe, it } from 'node:test';
import { buildApp } from '../server.ts';
import {
  assessEditorialQuality,
  buildInsufficientFreshStoriesMessage,
  checkAvoidablePublisherConcentration,
  classifyEditorialPillar,
  evaluateArticleFreshness,
  filterFreshArticles,
  filterQualityArticles,
  MIN_EDITORIAL_IMPACT_SCORE,
  MIN_EDITORIAL_IMPORTANCE_SCORE,
  MIN_EDITORIAL_RELEVANCE_SCORE,
  selectCandidatesForEditorialDiversity,
} from '../server/editorial.ts';
import { clusterArticlesByEvent } from '../server/events.ts';
import { GenerationError, generateEditionFromArticles } from '../server/generator.ts';
import { normalizeDate, parseFeedXml } from '../server/rss.ts';
import { filterAiTechArticles, isAiTechArticle, scoreAiTechRelevance } from '../server/topic.ts';
import type { CollectedArticle } from '../server/types.ts';
import {
  formatArticleAgeLabel,
  formatPublicationTimestampIst,
  formatPublicationTimestampUtc,
  isStoryOlderThan24h,
  mapGeneratedResponseToDraftEdition,
} from '../src/utils/editions.ts';
import { buildFirestoreEditionPayload } from '../src/utils/sharedEditionSchema.ts';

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

describe('Editorial freshness rules (24h strict default, opt-in 48h fallback)', () => {
  it('rejects articles older than 24 hours by default and allows 24–48h only when explicitly approved', () => {
    // 10h old: eligible in 24h default
    assert.deepEqual(evaluateArticleFreshness(hoursAgo(10), NOW_MS), {
      eligible: true,
      band: 'within_24h',
      ageMs: 10 * 60 * 60 * 1000,
      publishedMs: NOW_MS - 10 * 60 * 60 * 1000,
    });

    // 30h old: rejected in default 24h window
    assert.deepEqual(evaluateArticleFreshness(hoursAgo(30), NOW_MS), {
      eligible: false,
      reason: 'too_old',
    });

    // 30h old: accepted ONLY when 48h fallback window is explicitly selected
    assert.deepEqual(evaluateArticleFreshness(hoursAgo(30), NOW_MS, 48), {
      eligible: true,
      band: 'fallback_48h',
      ageMs: 30 * 60 * 60 * 1000,
      publishedMs: NOW_MS - 30 * 60 * 60 * 1000,
    });

    // 49h old: rejected even with 48h fallback
    assert.deepEqual(evaluateArticleFreshness(hoursAgo(49), NOW_MS, 48), {
      eligible: false,
      reason: 'too_old',
    });

    // Exact 24h boundary: eligible; 1ms older: rejected in 24h window
    const exact24h = new Date(NOW_MS - 24 * 60 * 60 * 1000).toISOString();
    const past24h = new Date(NOW_MS - 24 * 60 * 60 * 1000 - 1).toISOString();
    assert.equal(evaluateArticleFreshness(exact24h, NOW_MS, 24).eligible, true);
    assert.equal((evaluateArticleFreshness(exact24h, NOW_MS, 24) as { band: string }).band, 'within_24h');
    assert.deepEqual(evaluateArticleFreshness(past24h, NOW_MS, 24), {
      eligible: false,
      reason: 'too_old',
    });

    // Exact 48h boundary: eligible in 48h window; 1ms older: rejected
    const exact48h = new Date(NOW_MS - 48 * 60 * 60 * 1000).toISOString();
    const past48h = new Date(NOW_MS - 48 * 60 * 60 * 1000 - 1).toISOString();
    assert.equal(evaluateArticleFreshness(exact48h, NOW_MS, 48).eligible, true);
    assert.equal((evaluateArticleFreshness(exact48h, NOW_MS, 48) as { band: string }).band, 'fallback_48h');
    assert.deepEqual(evaluateArticleFreshness(past48h, NOW_MS, 48), {
      eligible: false,
      reason: 'too_old',
    });
  });

  it('rejects future timestamps and missing/invalid publication timestamps', () => {
    const oneMsAhead = new Date(NOW_MS + 1).toISOString();
    assert.deepEqual(evaluateArticleFreshness(oneMsAhead, NOW_MS), {
      eligible: false,
      reason: 'future_date',
    });
    assert.deepEqual(evaluateArticleFreshness(hoursAhead(2), NOW_MS), {
      eligible: false,
      reason: 'future_date',
    });
    assert.deepEqual(evaluateArticleFreshness(null, NOW_MS), {
      eligible: false,
      reason: 'missing_date',
    });
    assert.deepEqual(evaluateArticleFreshness(undefined, NOW_MS), {
      eligible: false,
      reason: 'missing_date',
    });
    assert.deepEqual(evaluateArticleFreshness('', NOW_MS), {
      eligible: false,
      reason: 'missing_date',
    });
    assert.deepEqual(evaluateArticleFreshness('invalid-date', NOW_MS), {
      eligible: false,
      reason: 'missing_date',
    });
  });

  it('converts timezone-aware RSS timestamps accurately to UTC and rejects ambiguous/rolled-over dates', () => {
    assert.equal(normalizeDate('Wed, 30 Dec 2026 11:18:12 EST'), '2026-12-30T16:18:12.000Z');
    assert.equal(normalizeDate('Wed, 30 Dec 2026 21:48:12 +0530'), '2026-12-30T16:18:12.000Z');
    assert.equal(normalizeDate('2026-12-30T11:18:12-05:00'), '2026-12-30T16:18:12.000Z');
    assert.equal(normalizeDate('2026-12-30T16:18:12Z'), '2026-12-30T16:18:12.000Z');
    assert.equal(normalizeDate('Thu, 31 Dec 2026 07:20:23 GMT'), '2026-12-31T07:20:23.000Z');

    // Ambiguous / missing-timezone / date-only / invalid calendar dates must be rejected
    assert.equal(normalizeDate('2026-12-30T16:18:12'), null);
    assert.equal(normalizeDate('2026-12-30'), null);
    assert.equal(normalizeDate('2026-02-31T10:00:00Z'), null);
    assert.equal(normalizeDate('Wed, 30 Dec 2026 11:18:12'), null);

    // Out-of-order XML items are sorted newest-first before applying maxItems cap
    const xml = `
      <rss version="2.0"><channel>
        <item>
          <title>Older pinned story about AI</title>
          <link>https://example.org/older</link>
          <pubDate>Tue, 29 Dec 2026 08:00:00 GMT</pubDate>
        </item>
        <item>
          <title>Newest breaking AI story</title>
          <link>https://example.org/newest</link>
          <pubDate>Wed, 30 Dec 2026 22:00:00 GMT</pubDate>
        </item>
        <item>
          <title>Middle AI story in EST</title>
          <link>https://example.org/middle</link>
          <pubDate>Wed, 30 Dec 2026 12:00:00 EST</pubDate>
        </item>
      </channel></rss>
    `;
    const parsed = parseFeedXml(
      xml,
      { id: 'test', publisher: 'TestPub', name: 'TestPub', category: 'AI' },
      2
    );
    assert.deepEqual(
      parsed.map((item) => item.url),
      ['https://example.org/newest', 'https://example.org/middle']
    );
    assert.equal(parsed[0].publishedAt, '2026-12-30T22:00:00.000Z');
    assert.equal(parsed[1].publishedAt, '2026-12-30T17:00:00.000Z');
  });

  it('filters strictly to 24h by default, includes 24–48h only when opted in, and sorts newest-first', () => {
    const sample = [
      makeArticle({ id: 'old-3d', publishedAt: daysAgo(3) }),
      makeArticle({ id: 'fb-36h', publishedAt: hoursAgo(36) }),
      makeArticle({ id: 'future', publishedAt: hoursAhead(3) }),
      makeArticle({ id: 'missing', publishedAt: null }),
      makeArticle({ id: 'recent-20h', publishedAt: hoursAgo(20) }),
      makeArticle({ id: 'recent-5h', publishedAt: hoursAgo(5) }),
    ];

    const strict24 = filterFreshArticles(sample, NOW_MS);
    assert.equal(strict24.freshnessWindowHours, 24);
    assert.deepEqual(
      strict24.eligibleArticles.map((a) => a.id),
      ['recent-5h', 'recent-20h']
    );
    assert.equal(strict24.primaryRecentCount, 2);
    assert.equal(strict24.fallbackAgeCount, 0);
    assert.equal(strict24.excludedTooOldCount, 2);
    assert.equal(strict24.excludedFutureCount, 1);
    assert.equal(strict24.excludedMissingDateCount, 1);

    const approved48 = filterFreshArticles(sample, NOW_MS, { allowExtendedFreshness: true });
    assert.equal(approved48.freshnessWindowHours, 48);
    assert.deepEqual(
      approved48.eligibleArticles.map((a) => a.id),
      ['recent-5h', 'recent-20h', 'fb-36h']
    );
    assert.equal(approved48.primaryRecentCount, 2);
    assert.equal(approved48.fallbackAgeCount, 1);
    assert.equal(approved48.excludedTooOldCount, 1);
  });

  it('formats original UTC timestamps, article ages, and >24h fallback flags cleanly', () => {
    const genIso = '2026-12-31T08:00:00.000Z';
    const freshIso = '2026-12-31T01:30:00.000Z';
    const olderIso = '2026-12-29T20:00:00.000Z';

    assert.equal(formatPublicationTimestampUtc(freshIso), 'Dec 31, 2026, 01:30 UTC');
    assert.equal(formatPublicationTimestampIst(freshIso), 'Dec 31, 2026, 07:00 IST');
    assert.equal(formatPublicationTimestampIst('2026-12-31T19:00:00.000Z'), 'Jan 1, 2027, 00:30 IST');
    assert.equal(formatPublicationTimestampIst(null), 'Timestamp unavailable');
    assert.equal(formatPublicationTimestampUtc(null), 'Timestamp unavailable');
    assert.equal(formatArticleAgeLabel(freshIso, genIso), '6.5h old');
    assert.equal(formatArticleAgeLabel(olderIso, genIso), '1d 12h old');
    assert.equal(isStoryOlderThan24h(freshIso, genIso), false);
    assert.equal(isStoryOlderThan24h(olderIso, genIso), true);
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
  it('ranks by editorial importance first, recency second, keeps 24h stories ahead of opt-in 48h fallback, and balances pillars', () => {
    const candidates = [
      makeArticle({
        id: 'bbc-cyber-12h',
        publisher: 'BBC News',
        headline: 'Global cyber-attack costs major retailer $647m after hackers breach cloud servers',
        description:
          'Security researchers and regulators warned that the ransomware incident disrupts critical supply chain infrastructure and affects millions of customers.',
        publishedAt: hoursAgo(12),
      }),
      makeArticle({
        id: 'tc-minor-2h',
        publisher: 'TechCrunch',
        headline: 'Startup introduces minor AI software update for small teams',
        description: 'A software startup shipped an updated assistant button for workspace users.',
        publishedAt: hoursAgo(2),
      }),
      makeArticle({
        id: 'mit-research-10h',
        publisher: 'MIT Technology Review',
        headline: 'Researchers unveil open-weights AI reasoning model breakthrough with safety benchmarks',
        description:
          'Peer-reviewed findings explain the neural network architecture, training methodology, and implications for enterprise governance and alignment.',
        publishedAt: hoursAgo(10),
      }),
      makeArticle({
        id: 'npr-robotics-8h',
        publisher: 'NPR',
        headline: 'Industrial robotics firm deploys autonomous factory robots across three plants',
        description:
          'New semiconductor sensor arrays and safety protocols let autonomous hardware operate reliably alongside human workers in large manufacturing sectors.',
        publishedAt: hoursAgo(8),
      }),
      makeArticle({
        id: 'guard-36h',
        publisher: 'The Guardian',
        headline: 'EU finalizes semiconductor export regulation guidelines for AI chips',
        description:
          'Lawmakers introduced compliance requirements impacting chipmakers, data centers, and global technology supply chains.',
        publishedAt: hoursAgo(36),
      }),
      makeArticle({
        id: 'stale-critical-30h',
        publisher: 'BBC News',
        headline: 'Critical zero-day ransomware cyber-attack hits global banks causing $2 billion loss',
        description: 'Emergency encryption patches were shipped worldwide after the breach.',
        publishedAt: hoursAgo(30),
      }),
    ];

    // Strict 24h default excludes 30h and 36h stories regardless of high importance,
    // and places the 12h high-impact cyberattack well ahead of the 2h minor update
    const ranked24 = selectCandidatesForEditorialDiversity(candidates, { nowMs: NOW_MS });
    assert.ok(ranked24.every((r) => r.freshnessBand === 'within_24h'));
    assert.ok(!ranked24.some((r) => r.article.id === 'stale-critical-30h'));
    assert.ok(!ranked24.some((r) => r.article.id === 'guard-36h'));
    assert.ok(
      ranked24.findIndex((r) => r.article.id === 'bbc-cyber-12h') <
        ranked24.findIndex((r) => r.article.id === 'tc-minor-2h'),
      'Expected high-importance 12h cyberattack to outrank minor 2h update'
    );
    assert.ok(ranked24[0].editorialScore > ranked24[ranked24.length - 1].editorialScore);

    // With explicit 48h fallback approval, 30h/36h stories appear strictly AFTER all 24h stories
    const ranked48 = selectCandidatesForEditorialDiversity(candidates, {
      nowMs: NOW_MS,
      allowExtendedFreshness: true,
    });
    const last24Idx = ranked48.map((r) => r.freshnessBand).lastIndexOf('within_24h');
    const first48Idx = ranked48.findIndex((r) => r.freshnessBand === 'fallback_48h');
    assert.ok(first48Idx > last24Idx, '24h stories must precede all 48h fallback stories');
    assert.equal(ranked48[first48Idx].freshnessBand, 'fallback_48h');
    assert.equal(ranked48[first48Idx].article.id, 'stale-critical-30h');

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

  it('prevents generation with actionable counts when fewer than 3 fresh stories remain', async () => {
    const staleArticles = [
      makeArticle({
        id: 'fb-1',
        publisher: 'TechCrunch',
        headline: 'OpenAI ships enterprise AI agent permissions framework',
        description: 'Software teams gain fine-grained tool governance for automated workflows.',
        publishedAt: hoursAgo(30),
      }),
      makeArticle({
        id: 'fb-2',
        publisher: 'BBC News',
        headline: 'Security agencies patch critical ransomware zero-day in cloud routers',
        description: 'Network vendors shipped emergency firmware updates to block remote exploits.',
        publishedAt: hoursAgo(32),
      }),
      makeArticle({
        id: 'fb-3',
        publisher: 'NPR',
        headline: 'Warehouse robotics firm introduces quieter autonomous pallet movers',
        description: 'Updated lidar sensors improve safety and reduce noise for workers across retail supply chain hubs.',
        publishedAt: hoursAgo(34),
      }),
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
        err.message.includes('Found only 0 eligible') &&
        err.message.includes('last 24 hours') &&
        err.message.includes('3 eligible stories are available within the last 48 hours')
    );

    const expectedFallbackMessage = buildInsufficientFreshStoriesMessage({
      eligibleCount: 1,
      freshnessWindowHours: 24,
      stage: 'fresh',
      excludedTooOldCount: 4,
    });
    assert.ok(expectedFallbackMessage.includes('Found only 1 eligible'));
    assert.ok(expectedFallbackMessage.includes('4 older than 24h'));
  });
});

describe('HTTP editorial gate error message and 48h fallback opt-in', () => {
  const activeServers: Server[] = [];

  afterEach(async () => {
    while (activeServers.length > 0) {
      const srv = activeServers.pop()!;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it('rejects insufficient 24h stories with counts, validates boolean flag, and permits explicit 48h fallback', async () => {
    let generateCalls = 0;
    let lastAllowExtended: boolean | undefined;

    const nowMs = Date.now();
    const hAgo = (h: number) => new Date(nowMs - h * 60 * 60 * 1000).toISOString();

    const mixedArticles: CollectedArticle[] = [
      makeArticle({
        id: 'recent-ai',
        publisher: 'TechCrunch',
        headline: 'OpenAI ships enterprise AI safety toolkit',
        publishedAt: hAgo(4),
      }),
      makeArticle({
        id: 'fb-ai-1',
        publisher: 'BBC News',
        headline: 'Security vendors patch critical AI cloud router flaw',
        publishedAt: hAgo(30),
      }),
      makeArticle({
        id: 'fb-ai-2',
        publisher: 'NPR',
        headline: 'Warehouse robotics startup deploys autonomous forklifts',
        publishedAt: hAgo(36),
      }),
      makeArticle({
        id: 'med-only',
        publisher: 'ScienceDaily',
        category: 'AI Research',
        headline: 'Dietary study examines cholesterol and blood pressure in older adults',
        description: 'A clinical trial monitored nutrition and vitamins over three years.',
        publishedAt: hAgo(3),
      }),
      makeArticle({
        id: 'future-ai',
        headline: 'Future-dated semiconductor launch announcement',
        publishedAt: new Date(nowMs + 6 * 60 * 60 * 1000).toISOString(),
      }),
    ];

    const app = buildApp({
      isProduction: false,
      adminApiKey: 'editorial-test-key',
      collectNewsFn: async () => ({
        articles: mixedArticles,
        diagnostics: [],
        duplicatesRemoved: 0,
      }),
      generateEditionFn: async (articles, _diags, opts) => {
        generateCalls += 1;
        lastAllowExtended = opts?.allowExtendedFreshness;
        return {
          edition: {
            ...buildEditionOutput(articles.slice(0, 3).map((a) => a.url)),
            stories: articles.slice(0, 3).map((a, idx) => ({
              sourceUrl: a.url,
              publisher: a.publisher,
              originalHeadline: a.headline,
              sourcePublishedAt: a.publishedAt,
              category: 'Artificial Intelligence',
              headline: `Headline ${idx + 1}`,
              readingTimeMinutes: 2,
              summary: 'Summary.',
              whyItMatters: 'Matters.',
              whatCanWeLearn: 'Learn.',
            })),
          },
          generatedAt: new Date(nowMs).toISOString(),
          model: 'gemini-helium',
          freshnessWindowHours: opts?.allowExtendedFreshness ? 48 : 24,
          usedFallbackFreshness: Boolean(opts?.allowExtendedFreshness),
          sourcesSummary: [],
        };
      },
    });

    const server = await new Promise<Server>((resolve) => {
      const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
    });
    activeServers.push(server);
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');

    // 1. Non-boolean allowExtendedFreshness rejected with 400
    const badRes = await fetch(`http://127.0.0.1:${addr.port}/api/editions/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer editorial-test-key',
      },
      body: JSON.stringify({ sourceIds: ['techcrunch-ai'], allowExtendedFreshness: 'yes' }),
    });
    assert.equal(badRes.status, 400);
    assert.equal(generateCalls, 0);

    // 2. Default (24h) fails clearly with actionable counts and fallback48hEligibleCount = 3
    const strictRes = await fetch(`http://127.0.0.1:${addr.port}/api/editions/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer editorial-test-key',
      },
      body: JSON.stringify({ sourceIds: ['techcrunch-ai'] }),
    });
    assert.equal(strictRes.status, 422);
    const strictBody = (await strictRes.json()) as {
      error?: string;
      freshnessWindowHours?: number;
      eligibleCount?: number;
      fallback48hEligibleCount?: number;
    };
    assert.equal(strictBody.freshnessWindowHours, 24);
    assert.equal(strictBody.eligibleCount, 2);
    assert.equal(strictBody.fallback48hEligibleCount, 3);
    assert.ok(strictBody.error?.includes('Found only 2 eligible'));
    assert.ok(strictBody.error?.includes('last 24 hours'));
    assert.equal(generateCalls, 0);

    // 3. Explicit admin approval (allowExtendedFreshness: true) allows the 3 distinct 48h stories
    const fbRes = await fetch(`http://127.0.0.1:${addr.port}/api/editions/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer editorial-test-key',
      },
      body: JSON.stringify({ sourceIds: ['techcrunch-ai'], allowExtendedFreshness: true }),
    });
    assert.equal(fbRes.status, 200);
    const fbBody = (await fbRes.json()) as {
      freshnessWindowHours?: number;
      usedFallbackFreshness?: boolean;
    };
    assert.equal(fbBody.freshnessWindowHours, 48);
    assert.equal(fbBody.usedFallbackFreshness, true);
    assert.equal(lastAllowExtended, true);
    assert.equal(generateCalls, 1);
  });
});

describe('Editorial importance scoring & quality filtering', () => {
  it('excludes celebrity interviews, tutorials, sponsored posts, and meme listicles while ranking cyber and AI research high', () => {
    const celebrityPiece = makeArticle({
      id: 'celeb',
      publisher: 'The Guardian',
      url: 'https://www.theguardian.com/film/2026/dec/31/actor-interview-ai-movie',
      headline: '‘Our deep soul need for intimacy gets buried by AI rubble’: Andrew Garfield on cults, daddies and doomsday',
      description: 'Garfield plays OpenAI head Sam Altman in a new film and talks about vampirism and recipes.',
      publishedAt: hoursAgo(2),
    });
    const tutorialPiece = makeArticle({
      id: 'howto',
      publisher: 'TechCrunch',
      url: 'https://techcrunch.com/2026/12/30/how-to-turn-off-ai-in-your-google-docs/',
      headline: 'How to get the AI pop-ups in your Google Docs to go away',
      description: "Here's what you need to do to get those pesky write with Gemini pop-ups to go away.",
      publishedAt: hoursAgo(2),
    });
    const promoPiece = makeArticle({
      id: 'promo',
      publisher: 'TechCrunch',
      headline: 'Best Black Friday AI laptop deals: save $300 with promo code',
      description: 'Sponsored affiliate gift guide highlighting where to buy discounted AI laptops today.',
      publishedAt: hoursAgo(1),
    });
    const memeListicle = makeArticle({
      id: 'listicle',
      publisher: 'The Guardian',
      headline: 'Seven dumb AI moments in 2026 including a robot kicking a child',
      description: 'The past year saw bizarre memes and embarrassing chatbot fails.',
      publishedAt: hoursAgo(3),
    });

    const cyberStory = makeArticle({
      id: 'cyber-high',
      publisher: 'BBC News',
      headline: 'Woolworths says cyber-attack cost the Australian supermarket giant $647m',
      description:
        'The retailer shut down its systems after hackers gained access, disrupting supply chains and affecting millions of consumers.',
      publishedAt: hoursAgo(14),
    });
    const aiResearchStory = makeArticle({
      id: 'research-high',
      publisher: 'MIT Technology Review',
      headline: 'Researchers publish peer-reviewed breakthrough in open-weights AI safety verification',
      description:
        'New benchmark analysis and neural network testing standards help developers and regulators measure model reliability across enterprises.',
      publishedAt: hoursAgo(12),
    });

    const celebQ = assessEditorialQuality(celebrityPiece);
    const tutorialQ = assessEditorialQuality(tutorialPiece);
    const promoQ = assessEditorialQuality(promoPiece);
    const listicleQ = assessEditorialQuality(memeListicle);
    const cyberQ = assessEditorialQuality(cyberStory);
    const researchQ = assessEditorialQuality(aiResearchStory);

    assert.equal(celebQ.excludedLowValue, true);
    assert.ok(celebQ.qualityFlags.includes('celebrity_culture'));
    assert.equal(tutorialQ.excludedLowValue, true);
    assert.ok(tutorialQ.qualityFlags.includes('tutorial_howto'));
    assert.equal(promoQ.excludedLowValue, true);
    assert.ok(promoQ.qualityFlags.includes('promotional_sponsored'));
    assert.equal(listicleQ.excludedLowValue, true);
    assert.ok(listicleQ.qualityFlags.includes('listicle_roundup'));

    assert.equal(cyberQ.excludedLowValue, false);
    assert.ok(cyberQ.score >= MIN_EDITORIAL_IMPORTANCE_SCORE + 25);
    assert.equal(cyberQ.pillar, 'software_cyber');
    assert.equal(researchQ.excludedLowValue, false);
    assert.ok(researchQ.score >= MIN_EDITORIAL_IMPORTANCE_SCORE + 25);
    assert.equal(researchQ.pillar, 'ai_research');

    const filtered = filterQualityArticles([
      celebrityPiece,
      tutorialPiece,
      promoPiece,
      memeListicle,
      cyberStory,
      aiResearchStory,
    ]);
    assert.equal(filtered.qualifiedArticles.length, 2);
    assert.equal(filtered.lowValueSkippedCount, 4);
  });

  it('merges cross-Atlantic duplicate events (apologizes vs apologises, chief vs boss)', () => {
    const guardian = makeArticle({
      id: 'meta-us',
      publisher: 'The Guardian',
      headline: 'Meta AI chief apologizes for saying AI is superior to stupid humans, using slur',
      description: 'Alexandr Wang expressed regret for remarks saying AI might hollow out human society.',
      publishedAt: hoursAgo(12),
    });
    const bbc = makeArticle({
      id: 'meta-uk',
      publisher: 'BBC News',
      headline: "Meta AI boss apologises for using slur and calling humans 'stupid' in leaked audio",
      description: 'Alexandr Wang apologised for his language in leaked remarks.',
      publishedAt: hoursAgo(16),
    });
    const distinct = makeArticle({
      id: 'google-hack',
      publisher: 'BBC News',
      headline: 'Google says cutting-edge AI code stolen in Christmas hack',
      description: 'The breach adds to cyber-attacks targeting advanced AI systems.',
      publishedAt: hoursAgo(20),
    });

    const clustered = clusterArticlesByEvent([guardian, bbc, distinct]);
    assert.equal(clustered.representatives.length, 2);
    assert.equal(clustered.eventsMergedCount, 1);
  });

  it('stops generation with an actionable 422 error when only low-value fresh stories exist', async () => {
    const lowValuePool = [
      makeArticle({
        id: 'lv-1',
        url: 'https://www.theguardian.com/film/2026/dec/31/star-ai-chat',
        headline: 'Actor talks about AI movie role in late-night interview',
        description: 'Celebrity discusses filmmaking and pop culture.',
        publishedAt: hoursAgo(2),
      }),
      makeArticle({
        id: 'lv-2',
        url: 'https://techcrunch.com/2026/12/31/how-to-turn-off-ai-popups/',
        headline: 'How to turn off AI pop-ups in your document editor',
        description: 'Quick steps to hide pesky sidebar buttons.',
        publishedAt: hoursAgo(3),
      }),
      makeArticle({
        id: 'lv-3',
        headline: 'Ten weird AI memes and fails from this week',
        description: 'Hilarious moments shared across social media.',
        publishedAt: hoursAgo(4),
      }),
      makeArticle({
        id: 'lv-4',
        headline: 'Sponsored AI gadget gift guide with discount codes',
        description: 'Best Black Friday deals and where to buy.',
        publishedAt: hoursAgo(5),
      }),
    ];

    await assert.rejects(
      () =>
        generateEditionFromArticles(lowValuePool, [], {
          nowMs: NOW_MS,
          aiClient: {
            interactions: { create: async () => ({ output_text: '{}' }) },
          } as unknown as NonNullable<Parameters<typeof generateEditionFromArticles>[2]>['aiClient'],
        }),
      (err: unknown) =>
        err instanceof GenerationError &&
        err.statusCode === 422 &&
        err.code === 'INSUFFICIENT_QUALITY_ARTICLES' &&
        err.message.includes('low-value/superficial')
    );
  });

  it('attaches admin selection metadata to unpublished drafts while stripping it from public Firestore payloads', async () => {
    const s1 = makeArticle({
      id: 'q1',
      publisher: 'BBC News',
      headline: 'Retailer says cyber-attack cost $647m after hackers breached systems',
      description: 'Major ransomware disruption impacted online shopping and supply chain infrastructure.',
      publishedAt: hoursAgo(6),
    });
    const s2 = makeArticle({
      id: 'q2',
      publisher: 'The Guardian',
      headline: 'Arts sector raises alarm over government AI copyright policy briefing',
      description: 'Creative industries debated intellectual property law and AI regulation proposals.',
      publishedAt: hoursAgo(12),
    });
    const s3 = makeArticle({
      id: 'q3',
      publisher: 'MIT Technology Review',
      headline: 'Researchers unveil open-weights AI reasoning model benchmark breakthrough',
      description: 'Peer-reviewed study measures reliability, safety alignment, and inference efficiency.',
      publishedAt: hoursAgo(10),
    });

    const mockClient = {
      interactions: {
        create: async () => ({
          output_text: JSON.stringify(buildEditionOutput([s1.url, s2.url, s3.url])),
        }),
      },
    } as unknown as NonNullable<Parameters<typeof generateEditionFromArticles>[2]>['aiClient'];

    const result = await generateEditionFromArticles([s1, s2, s3], [], {
      aiClient: mockClient,
      nowMs: NOW_MS,
    });

    assert.ok(typeof result.edition.stories[0].selectionScore === 'number');
    assert.ok(Boolean(result.edition.stories[0].selectionReason));
    assert.ok(Boolean(result.edition.stories[0].selectionBreakdown));

    const draft = mapGeneratedResponseToDraftEdition({
      ...result,
      collectedCount: 3,
      duplicatesRemoved: 0,
    });
    assert.ok(draft.stories[0].adminSelection);
    assert.equal(draft.stories[0].adminSelection.score, result.edition.stories[0].selectionScore);

    // Public Firestore payload MUST NOT contain adminSelection or internal scores
    const firestorePayload = buildFirestoreEditionPayload(draft, 'admin-uid-123', 'SERVER_TS');
    const serialized = JSON.stringify(firestorePayload);
    assert.ok(!serialized.includes('adminSelection'));
    assert.ok(!serialized.includes('selectionScore'));
    assert.ok(!serialized.includes('selectionBreakdown'));
    assert.ok(!serialized.includes('selectionReason'));
  });

  it('keeps MIN_EDITORIAL_IMPORTANCE_SCORE=45, enforces relevance/impact floors, excludes running lists/graveyards, handles UK/US datacentre spellings, and scores policy/safety impact accurately', () => {
    assert.equal(MIN_EDITORIAL_IMPORTANCE_SCORE, 45);
    assert.equal(MIN_EDITORIAL_RELEVANCE_SCORE, 8);
    assert.equal(MIN_EDITORIAL_IMPACT_SCORE, 4);

    // UK/US datacentre / data-centre spelling recognition and pillar classification
    const ukDatacentre = makeArticle({
      id: 'uk-dc',
      publisher: 'The Guardian',
      headline: 'UK announces £2bn datacentre rollout straining regional power grid and electricity supply',
      description: 'Ministers outlined new environmental rules and infrastructure planning for large data-centres.',
      publishedAt: hoursAgo(4),
    });
    assert.equal(isAiTechArticle(ukDatacentre), true);
    const ukQ = assessEditorialQuality(ukDatacentre);
    assert.ok(ukQ.breakdown.relevance >= MIN_EDITORIAL_RELEVANCE_SCORE, `Expected relevance >= 8, got ${ukQ.breakdown.relevance}`);
    assert.ok(ukQ.breakdown.impact >= MIN_EDITORIAL_IMPACT_SCORE, `Expected impact >= 4, got ${ukQ.breakdown.impact}`);
    assert.equal(ukQ.excludedLowValue, false);
    assert.equal(classifyEditorialPillar(ukDatacentre), 'business_policy_society');

    // Evergreen running list / AI graveyard tracker excluded even if headline contains AI terms
    const graveyardList = makeArticle({
      id: 'graveyard',
      publisher: 'TechCrunch',
      headline: "The AI graveyard: a running list of projects and startups that didn't make it",
      description: 'We maintain an ongoing directory of AI startups and tools that shut down or pivoted.',
      publishedAt: hoursAgo(5),
    });
    const graveyardQ = assessEditorialQuality(graveyardList);
    assert.equal(graveyardQ.excludedLowValue, true);
    assert.ok(graveyardQ.qualityFlags.includes('listicle_roundup'));
    assert.equal(classifyEditorialPillar(graveyardList), 'business_policy_society');

    // Geopolitical / safety law story scores substantial real-world impact (>= 8/20)
    const chinaSafetyLaw = makeArticle({
      id: 'china-law',
      publisher: 'The Guardian',
      headline: 'China proposes bilateral US-China AI safety law to govern frontier and runaway models',
      description: 'Parliamentary treaty talks cover international legislation, frontier model risks, and accord compliance.',
      publishedAt: hoursAgo(6),
    });
    const chinaQ = assessEditorialQuality(chinaSafetyLaw);
    assert.equal(chinaQ.excludedLowValue, false);
    assert.ok(chinaQ.breakdown.impact >= 8, `Expected impact >= 8, got ${chinaQ.breakdown.impact}`);
    assert.equal(chinaQ.pillar, 'business_policy_society');

    // Hard floor: strong non-AI event with total >= 45 but relevance < 8/20 is rejected as below_min_relevance
    const lowRelevanceHighScore = makeArticle({
      id: 'low-rel',
      publisher: 'BBC News',
      headline: 'Parliament passes major international law impacting millions and $5bn power grid budget',
      description: 'Government legislation restructures national electricity infrastructure and public safety rules across the sector.',
      publishedAt: hoursAgo(4),
    });
    const lowRelQ = assessEditorialQuality(lowRelevanceHighScore);
    if (lowRelQ.qualityFlags.length === 0) {
      assert.ok(lowRelQ.breakdown.relevance < MIN_EDITORIAL_RELEVANCE_SCORE);
      assert.equal(lowRelQ.excludedLowValue, true);
      assert.ok(lowRelQ.exclusionReason?.includes('relevance'));
      const lrFiltered = filterQualityArticles([lowRelevanceHighScore]);
      assert.equal(lrFiltered.skippedReasons.below_min_relevance, 1);
    } else {
      assert.equal(lowRelQ.excludedLowValue, true);
    }

    // Hard floor: niche AI article with total >= 45 but impact === 0 (< 4/20) is rejected as below_min_impact
    const lowImpactHighScore = makeArticle({
      id: 'low-imp',
      publisher: 'MIT Technology Review',
      headline: 'OpenAI releases experimental reasoning model benchmark preview',
      description: 'A short technical note summarizing architecture latency results from an internal neural lab evaluation.',
      publishedAt: hoursAgo(4),
    });
    const lowImpQ = assessEditorialQuality(lowImpactHighScore);
    assert.equal(lowImpQ.breakdown.impact, 0);
    assert.ok(lowImpQ.score >= MIN_EDITORIAL_IMPORTANCE_SCORE, `Expected raw score >= 45 to test floor, got ${lowImpQ.score}`);
    assert.equal(lowImpQ.excludedLowValue, true);
    assert.ok(lowImpQ.exclusionReason?.includes('impact'));
    const liFiltered = filterQualityArticles([lowImpactHighScore]);
    assert.equal(liFiltered.skippedReasons.below_min_impact, 1);
  });

  it('matches singular and plural legal/business terminology and excludes reader-callout posts without weakening editorial floors', () => {
    assert.equal(MIN_EDITORIAL_IMPORTANCE_SCORE, 45);
    assert.equal(MIN_EDITORIAL_RELEVANCE_SCORE, 8);
    assert.equal(MIN_EDITORIAL_IMPACT_SCORE, 4);

    // Plural laws + singular business + customers + bills + lawmakers
    const lobbyingStory = makeArticle({
      id: 'lobby-laws',
      publisher: 'The Guardian',
      headline: 'Inside the lobbying war over the US AI laws',
      description:
        'Lobbying intensifies as state lawmakers propose more AI bills. A business owner warned bills hurt customers and local business.',
      publishedAt: hoursAgo(6),
    });
    const lobbyQ = assessEditorialQuality(lobbyingStory);
    assert.equal(lobbyQ.hasStrongDevelopment, true);
    assert.ok(lobbyQ.breakdown.significance >= 24);
    assert.ok(
      lobbyQ.breakdown.impact >= MIN_EDITORIAL_IMPACT_SCORE,
      `Expected impact >= 4 for plural laws/business story, got ${lobbyQ.breakdown.impact}`
    );
    assert.ok(lobbyQ.breakdown.relevance >= MIN_EDITORIAL_RELEVANCE_SCORE);
    assert.equal(lobbyQ.excludedLowValue, false);

    // Plural lawsuits + attorneys general + accountability/harms/people
    const lawsuitsStory = makeArticle({
      id: 'chatbot-lawsuits',
      publisher: 'The Guardian',
      headline: 'Wave of lawsuits takes on AI chatbots harms and demands accountability',
      description:
        'Dozens of lawsuits from individuals and state attorneys general allege AI chatbots cause real-world harm to people.',
      publishedAt: hoursAgo(8),
    });
    const lawsuitsQ = assessEditorialQuality(lawsuitsStory);
    assert.equal(lawsuitsQ.hasStrongDevelopment, true);
    assert.ok(lawsuitsQ.breakdown.significance >= 24, `Expected legal significance >= 24, got ${lawsuitsQ.breakdown.significance}`);
    assert.ok(lawsuitsQ.breakdown.impact >= MIN_EDITORIAL_IMPACT_SCORE, `Expected impact >= 4, got ${lawsuitsQ.breakdown.impact}`);
    assert.equal(lawsuitsQ.excludedLowValue, false);

    // Reader callout mentioning "unveiled" and "three billion" must NOT trigger launch significance
    const readerCallout = makeArticle({
      id: 'iphone-callout',
      publisher: 'The Guardian',
      headline: 'The iPhone is turning 20: share your memories',
      description:
        'The iPhone was first unveiled in 2007 and more than three billion units have sold since its launch. We’d like to hear your memories.',
      publishedAt: hoursAgo(10),
    });
    const calloutQ = assessEditorialQuality(readerCallout);
    assert.equal(calloutQ.hasStrongDevelopment, false);
    assert.ok(calloutQ.qualityFlags.includes('reader_callout'));
    assert.equal(calloutQ.excludedLowValue, true);
    assert.ok(calloutQ.exclusionReason?.includes('reader callout'));

    const filtered = filterQualityArticles([lobbyingStory, lawsuitsStory, readerCallout]);
    assert.equal(filtered.qualifiedArticles.length, 2);
    assert.equal(filtered.skippedReasons.reader_callout, 1);

    // Ensure niche low-impact AI story is still blocked by the impact floor
    const stillLowImpact = makeArticle({
      id: 'niche-note',
      publisher: 'MIT Technology Review',
      headline: 'DeepMind publishes short neural evaluation note',
      description: 'Internal architecture latency numbers from a controlled benchmark run.',
      publishedAt: hoursAgo(5),
    });
    const nicheQ = assessEditorialQuality(stillLowImpact);
    assert.equal(nicheQ.breakdown.impact, 0);
    assert.equal(nicheQ.excludedLowValue, true);
  });
});

