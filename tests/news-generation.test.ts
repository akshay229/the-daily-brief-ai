import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  areArticlesSameEvent,
  clusterArticlesByEvent,
  findIntraEditionEventCollisions,
} from '../server/events.ts';
import {
  GenerationError,
  findUnsupportedFigures,
  generateEditionFromArticles,
  validateGeneratedEdition,
} from '../server/generator.ts';
import {
  filterRecentDuplicateArticles,
  findRepetitionViolations,
  sanitizeContentHistory,
} from '../server/history.ts';
import {
  MAX_ITEMS_PER_FEED,
  canonicalizeUrl,
  collectNewsFromSources,
  deduplicateArticles,
  parseFeedXml,
  sanitizeFeedText,
} from '../server/rss.ts';
import {
  isSafePublicHttpUrl,
  loadConfiguredSources,
  resolveSelectedSources,
} from '../server/sources.ts';
import { filterAiTechArticles, isAiTechArticle } from '../server/topic.ts';
import type { CollectedArticle } from '../server/types.ts';
import { BriefingSection } from '../src/components/BriefingSection.tsx';
import { KnowledgeSection } from '../src/components/KnowledgeSection.tsx';
import { SAMPLE_EDITIONS } from '../src/data/editions.ts';
import {
  isSafeExternalHttpUrl,
  mapGeneratedResponseToEdition,
} from '../src/utils/editions.ts';
import {
  REPETITION_WINDOWS_DAYS,
  appendEditionToHistory,
  arePhrasesSubstantiallySimilar,
  createEmptyContentHistory,
  mergeHistoryWithEditions,
  pruneContentHistory,
} from '../src/utils/history.ts';

const SAMPLE_SOURCE = {
  id: 'test-source',
  publisher: 'Test Publisher',
  name: 'Test Publisher — World',
  category: 'World & Policy',
};

const SAMPLE_ARTICLES: CollectedArticle[] = [
  {
    id: 'a1',
    sourceId: 'bbc-world',
    publisher: 'BBC News',
    sourceName: 'BBC News — World',
    category: 'World & Policy',
    headline: 'City leaders agree on cross-border rail expansion timetable',
    description: 'Transport ministers approved shared signaling upgrades across three corridors.',
    url: 'https://www.bbc.com/news/articles/rail-expansion',
    canonicalUrl: 'https://www.bbc.com/news/articles/rail-expansion',
    publishedAt: '2026-12-28T06:00:00.000Z',
  },
  {
    id: 'a2',
    sourceId: 'npr-news',
    publisher: 'NPR',
    sourceName: 'NPR — Top News',
    category: 'Public Affairs',
    headline: 'Public libraries expand rural broadband hotspot lending',
    description: 'Dozens of county systems added solar-powered loaner kits for remote students.',
    url: 'https://www.npr.org/2026/12/28/rural-broadband-lending',
    canonicalUrl: 'https://www.npr.org/2026/12/28/rural-broadband-lending',
    publishedAt: '2026-12-28T05:30:00.000Z',
  },
  {
    id: 'a3',
    sourceId: 'nasa-releases',
    publisher: 'NASA',
    sourceName: 'NASA — News Releases',
    category: 'Space & Science',
    headline: 'NASA releases calibration dataset from lunar dust instrument',
    description: 'Open-access readings help engineers design durable seals for future surface probes.',
    url: 'https://www.nasa.gov/news-release/lunar-dust-dataset/',
    canonicalUrl: 'https://www.nasa.gov/news-release/lunar-dust-dataset',
    publishedAt: '2026-12-27T19:00:00.000Z',
  },
];

// Genuine AI & technology counterparts preserving the same URLs, publishers, and timestamps
// for generation pipeline tests now that strict editorial quality filtering is enforced.
const AI_TECH_TEST_ARTICLES: CollectedArticle[] = [
  {
    ...SAMPLE_ARTICLES[0],
    category: 'Software & Infrastructure',
    headline: 'City leaders deploy AI signaling software across cross-border rail network',
    description:
      'Transport ministers approved shared AI scheduling upgrades and cybersecurity audits across three major national rail corridors to cut delays for millions of public transit users.',
  },
  {
    ...SAMPLE_ARTICLES[1],
    category: 'Technology & Society',
    headline: 'Public libraries expand rural AI literacy and broadband cloud computing access',
    description:
      'Dozens of county systems deployed encrypted loaner hotspots and AI software learning kits to strengthen public education and digital infrastructure for users.',
  },
  {
    ...SAMPLE_ARTICLES[2],
    category: 'Robotics & Research',
    headline: 'NASA releases open-source machine learning dataset for autonomous lunar robots',
    description:
      'Peer-reviewed readings help global robotics engineers and researchers train autonomous navigation sensors, safety systems, and hardware seals for future planetary surface probes.',
  },
];

function buildValidModelOutput(urls = SAMPLE_ARTICLES.map((a) => a.url)) {
  return {
    stories: [
      {
        sourceUrl: urls[0],
        category: 'Infrastructure & Policy',
        headline: 'Three Regions Set Shared Rail Signaling Schedule',
        readingTimeMinutes: 2,
        summary: 'Transport ministers approved shared signaling upgrades across three corridors.',
        whyItMatters: 'Compatible signaling lets cross-border trains operate with fewer delays.',
        whatCanWeLearn: 'Standardizing technical protocols often yields faster gains than building new lines.',
      },
      {
        sourceUrl: urls[1],
        category: 'Public Affairs',
        headline: 'County Libraries Expand Broadband Hotspot Lending',
        readingTimeMinutes: 2,
        summary: 'Rural library systems added solar-powered internet loaner kits for remote students.',
        whyItMatters: 'Reliable connectivity remains uneven outside major metro areas.',
        whatCanWeLearn: 'Existing civic institutions can rapidly distribute practical public infrastructure.',
      },
      {
        sourceUrl: urls[2],
        category: 'Space & Science',
        headline: 'NASA Shares Open Lunar Dust Calibration Readings',
        readingTimeMinutes: 2,
        summary: 'NASA released calibration measurements from a lunar dust instrument to help engineers build better seals.',
        whyItMatters: 'Abrasive dust poses a persistent challenge to mechanical hardware on airless worlds.',
        whatCanWeLearn: 'Open scientific datasets allow independent teams to solve shared engineering hurdles faster.',
      },
    ],
    learningTopic: {
      category: 'Systems Thinking',
      readingTimeMinutes: 2,
      title: 'Interoperability: Why Shared Standards Matter',
      subtitle: 'How simple compatibility rules unlock cooperation across independent systems.',
      explanation: 'Interoperability lets different organizations exchange tools or data without rebuilding everything from scratch.',
      realWorldExample: 'Standard shipping containers enabled ports worldwide to transfer freight seamlessly between ships, trains, and trucks.',
      keyTakeaway: 'Agreeing on clean interfaces often multiplies the value of every participating network.',
    },
    wordOfTheDay: {
      word: 'Concordant',
      pronunciation: '/kənˈkɔːr.dənt/',
      partOfSpeech: 'Adjective',
      etymology: 'From Latin concordare, meaning "to be of one heart or mind."',
      meaning: 'In agreement, harmony, or consistent alignment with one another.',
      exampleSentence: 'Independent teams reached concordant conclusions after reviewing the open dataset.',
    },
    didYouKnow: {
      title: 'Standard Railway Gauges Date Back Centuries',
      fact: 'Most high-speed and freight railways worldwide share a 1,435 mm track width.',
      explanation: 'Keeping a shared gauge allowed regional lines to link into continental networks without transferring cargo.',
    },
    quiz: [
      {
        prompt: 'What did transport ministers approve in the rail briefing?',
        options: [
          'Closing three regional corridors',
          'Shared signaling upgrades across three corridors',
          'A ban on freight traffic',
          'Replacing tracks with ferry terminals',
        ],
        correctIndex: 1,
        explanation: 'The briefing reports that ministers approved shared signaling upgrades across three corridors.',
        sourceSection: 'Today’s Briefing · Story 01',
      },
      {
        prompt: 'Why is NASA sharing lunar dust calibration readings?',
        options: [
          'To help engineers design durable seals for future surface probes',
          'To replace weather satellites on Earth',
          'To restrict university access to space research',
          'To auction mining claims on Mars',
        ],
        correctIndex: 0,
        explanation: 'Open-access readings assist engineers in developing better seals resistant to abrasive dust.',
        sourceSection: 'Today’s Briefing · Story 03',
      },
      {
        prompt: 'What does “concordant” mean?',
        options: [
          'Loudly disputed',
          'Hidden behind paywalls',
          'In agreement or harmonious alignment',
          'Measured in knots',
        ],
        correctIndex: 2,
        explanation: 'Concordant describes ideas, measurements, or parties in agreement with one another.',
        sourceSection: 'Word of the Day',
      },
    ],
  };
}

describe('RSS source configuration & URL safety', () => {
  it('loads valid public AI & technology RSS sources from config/rss-sources.json', () => {
    const sources = loadConfiguredSources();
    assert.ok(sources.length >= 4);
    assert.ok(sources.every((s) => isSafePublicHttpUrl(s.feedUrl)));
    assert.ok(sources.every((s) => s.licenseNote.length > 10));
    // Ensure broad general-news feeds were replaced
    const ids = new Set(sources.map((s) => s.id));
    assert.ok(!ids.has('bbc-world'));
    assert.ok(!ids.has('npr-news'));
    assert.ok(!ids.has('guardian-world'));
    assert.ok(
      sources.every((s) => /ai|artificial intelligence|tech|science/i.test(`${s.name} ${s.category}`))
    );
    // Verify newly added reliable free public AI/tech sources are configured
    for (const requiredId of ['ars-technica-ai', 'the-verge-ai', 'ieee-spectrum-ai', 'cnbc-tech']) {
      assert.ok(ids.has(requiredId), `Expected source ${requiredId} to be configured`);
    }
  });

  it('retains up to MAX_ITEMS_PER_FEED (20) items per feed and parses/classifies new feed formats accurately', () => {
    assert.equal(MAX_ITEMS_PER_FEED, 20);

    // Generate 25 RSS items newest-first; default parseFeedXml should retain 20 (including item #10)
    const itemsXml = Array.from({ length: 25 }, (_, i) => {
      const hour = String(24 - i).padStart(2, '0');
      return `<item>
        <title>AI infrastructure update ${i + 1}</title>
        <link>https://www.theguardian.com/technology/2027/jan/01/item-${i + 1}</link>
        <description>Major policy update for data-centres affecting millions of users.</description>
        <pubDate>Fri, 01 Jan 2027 ${hour}:00:00 GMT</pubDate>
      </item>`;
    }).join('\n');
    const parsedRss = parseFeedXml(`<rss version="2.0"><channel>${itemsXml}</channel></rss>`, SAMPLE_SOURCE);
    assert.equal(parsedRss.length, 20);
    assert.ok(parsedRss.some((a) => a.headline === 'AI infrastructure update 10'));
    assert.ok(!parsedRss.some((a) => a.headline === 'AI infrastructure update 25'));

    // Verify Atom parsing & AI/tech classification for The Verge AI format
    const vergeAtom = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <title>Anthropic announces new AI safety evaluation framework</title>
          <link rel="alternate" type="text/html" href="https://www.theverge.com/ai-artificial-intelligence/12345/anthropic-safety" />
          <summary>The framework tests frontier LLM models against cybersecurity risks for enterprise users.</summary>
          <published>2027-01-01T16:56:47-05:00</published>
        </entry>
      </feed>`;
    const parsedVerge = parseFeedXml(vergeAtom, {
      id: 'the-verge-ai',
      publisher: 'The Verge',
      name: 'The Verge — AI',
      category: 'Artificial Intelligence',
    });
    assert.equal(parsedVerge.length, 1);
    assert.equal(parsedVerge[0].publishedAt, '2027-01-01T21:56:47.000Z');
    assert.equal(isAiTechArticle(parsedVerge[0]), true);

    // Verify RSS 2.0 parsing & classification for Ars Technica AI / IEEE Spectrum AI / CNBC Tech
    const cnbcRss = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0"><channel>
        <item>
          <title>OpenAI, Anthropic, and Google face new state AI safety regulation law</title>
          <link>https://www.cnbc.com/2027/01/01/ny-ai-raise-act.html</link>
          <description>Lawmakers enforced compliance rules and safety reporting requirements for frontier AI developers.</description>
          <pubDate>Fri, 01 Jan 2027 14:30:00 GMT</pubDate>
        </item>
      </channel></rss>`;
    const parsedCnbc = parseFeedXml(cnbcRss, {
      id: 'cnbc-tech',
      publisher: 'CNBC',
      name: 'CNBC — Technology',
      category: 'Technology & Business',
    });
    assert.equal(parsedCnbc.length, 1);
    assert.equal(parsedCnbc[0].publishedAt, '2027-01-01T14:30:00.000Z');
    assert.equal(isAiTechArticle(parsedCnbc[0]), true);
  });

  it('filters out unrelated general news, sports, and celebrity stories while keeping AI/tech items', () => {
    const aiArticle: CollectedArticle = {
      id: 't1',
      sourceId: 'techcrunch-ai',
      publisher: 'TechCrunch',
      sourceName: 'TechCrunch — Artificial Intelligence',
      category: 'Artificial Intelligence',
      headline: 'Startup releases open-weights reasoning model for local laptops',
      description: 'New software allows developers to run inference offline on consumer GPUs.',
      url: 'https://techcrunch.com/example-ai-model',
      canonicalUrl: 'https://techcrunch.com/example-ai-model',
      publishedAt: '2026-12-28T06:00:00.000Z',
    };
    const techPolicyArticle: CollectedArticle = {
      id: 't2',
      sourceId: 'guardian-tech',
      publisher: 'The Guardian',
      sourceName: 'The Guardian — Technology',
      category: 'Technology',
      headline: 'Lawmakers debate semiconductor export rules and AI safety audits',
      description: 'Policy proposal links microchip trade limits to cybersecurity testing.',
      url: 'https://www.theguardian.com/technology/example-policy',
      canonicalUrl: 'https://www.theguardian.com/technology/example-policy',
      publishedAt: '2026-12-28T05:00:00.000Z',
    };
    const sportsArticle: CollectedArticle = {
      id: 't3',
      sourceId: 'bbc-tech',
      publisher: 'BBC News',
      sourceName: 'BBC News — Technology',
      category: 'Technology',
      headline: 'Premier League manager reacts after weekend football derby draw',
      description: 'Supporters celebrated the late equalizer at the stadium.',
      url: 'https://www.bbc.com/sport/example',
      canonicalUrl: 'https://www.bbc.com/sport/example',
      publishedAt: '2026-12-28T04:00:00.000Z',
    };
    const celebArticle: CollectedArticle = {
      id: 't4',
      sourceId: 'guardian-tech',
      publisher: 'The Guardian',
      sourceName: 'The Guardian — Technology',
      category: 'Technology',
      headline: 'Red carpet highlights from the Oscars ceremony and concert tour',
      description: 'Actors discussed upcoming film releases and fashion choices.',
      url: 'https://www.theguardian.com/film/example',
      canonicalUrl: 'https://www.theguardian.com/film/example',
      publishedAt: '2026-12-28T03:00:00.000Z',
    };

    assert.equal(isAiTechArticle(aiArticle), true);
    assert.equal(isAiTechArticle(techPolicyArticle), true);
    assert.equal(isAiTechArticle(sportsArticle), false);
    assert.equal(isAiTechArticle(celebArticle), false);

    const { relevantArticles, offTopicSkippedCount } = filterAiTechArticles([
      aiArticle,
      techPolicyArticle,
      sportsArticle,
      celebArticle,
    ]);
    assert.equal(relevantArticles.length, 2);
    assert.equal(offTopicSkippedCount, 2);
  });

  it('blocks unsafe protocols and private/loopback network addresses', () => {
    assert.equal(isSafePublicHttpUrl('https://feeds.bbci.co.uk/news/world/rss.xml'), true);
    assert.equal(isSafePublicHttpUrl('http://127.0.0.1/feed.xml'), false);
    assert.equal(isSafePublicHttpUrl('http://localhost:3000/api'), false);
    assert.equal(isSafePublicHttpUrl('http://169.254.169.254/latest/meta-data/'), false);
    assert.equal(isSafePublicHttpUrl('http://10.0.0.5/internal.xml'), false);
    assert.equal(isSafePublicHttpUrl('http://192.168.1.10/rss'), false);
    assert.equal(isSafePublicHttpUrl('http://172.16.0.1/rss'), false);
    assert.equal(isSafePublicHttpUrl('javascript:alert(1)'), false);
    assert.equal(isSafePublicHttpUrl('file:///etc/passwd'), false);
    assert.equal(isSafeExternalHttpUrl('javascript:alert(1)'), false);
    assert.equal(isSafeExternalHttpUrl('data:text/html,<script>alert(1)</script>'), false);
    assert.equal(isSafeExternalHttpUrl('https://www.bbc.com/news'), true);
  });
});

describe('RSS & Atom feed parsing', () => {
  it('parses RSS 2.0 items, decodes entities, strips HTML, and drops unsafe or malformed entries', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0"><channel>
        <item>
          <title><![CDATA[Climate &amp; Energy Summit Opens in Geneva]]></title>
          <link>https://example.org/news/summit?utm_source=rss</link>
          <description><![CDATA[<p>Delegates met to review <strong>grid reliability</strong>.</p><script>alert(1)</script>]]></description>
          <pubDate>Mon, 28 Dec 2026 07:30:00 GMT</pubDate>
        </item>
        <item>
          <title>Unsafe Link Entry</title>
          <link>javascript:alert(1)</link>
          <description>Should be dropped.</description>
        </item>
        <item>
          <description>Missing title and link should be dropped.</description>
        </item>
      </channel></rss>`;

    const items = parseFeedXml(xml, SAMPLE_SOURCE);
    assert.equal(items.length, 1);
    assert.equal(items[0].headline, 'Climate & Energy Summit Opens in Geneva');
    assert.equal(items[0].description, 'Delegates met to review grid reliability.');
    assert.ok(!items[0].description.includes('<script>'));
    assert.equal(items[0].publishedAt, '2026-12-28T07:30:00.000Z');
    assert.equal(items[0].canonicalUrl, 'https://example.org/news/summit');
  });

  it('parses Atom entries with rel="alternate" links cleanly', () => {
    const atom = `<?xml version="1.0" encoding="utf-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <title>Ocean Research Buoy Network Upgraded</title>
          <link rel="enclosure" href="https://example.org/audio.mp3" />
          <link rel="alternate" href="https://example.org/articles/buoys" />
          <summary>New sensors record wave temperature every ten minutes.</summary>
          <updated>2026-12-28T04:00:00Z</updated>
        </entry>
      </feed>`;

    const items = parseFeedXml(atom, SAMPLE_SOURCE);
    assert.equal(items.length, 1);
    assert.equal(items[0].url, 'https://example.org/articles/buoys');
    assert.equal(items[0].publishedAt, '2026-12-28T04:00:00.000Z');
  });

  it('handles malformed XML and truncates overly long descriptions', () => {
    assert.deepEqual(parseFeedXml('<not-xml<<', SAMPLE_SOURCE), []);
    const longText = 'word '.repeat(250);
    const trimmed = sanitizeFeedText(longText, 120);
    assert.ok(trimmed.length <= 120);
    assert.ok(trimmed.endsWith('…'));
  });
});

describe('Duplicate removal', () => {
  it('canonicalizes tracking query parameters and removes URL and headline duplicates', () => {
    assert.equal(
      canonicalizeUrl('https://www.bbc.com/news/story/?utm_source=rss&fbclid=123#top'),
      'https://www.bbc.com/news/story'
    );

    const dupes: CollectedArticle[] = [
      {
        ...SAMPLE_ARTICLES[0],
        id: 'd1',
        description: 'Short.',
        url: 'https://www.bbc.com/news/articles/rail-expansion?utm_source=rss',
        canonicalUrl: canonicalizeUrl(
          'https://www.bbc.com/news/articles/rail-expansion?utm_source=rss'
        ),
      },
      {
        ...SAMPLE_ARTICLES[0],
        id: 'd2',
        description:
          'Longer authoritative excerpt explaining the cross-border rail signaling timetable approved by transport ministers.',
        url: 'https://www.bbc.com/news/articles/rail-expansion/',
        canonicalUrl: canonicalizeUrl('https://www.bbc.com/news/articles/rail-expansion/'),
      },
      {
        ...SAMPLE_ARTICLES[0],
        id: 'd3',
        publisher: 'Another Outlet',
        headline: 'City leaders agree on cross-border rail expansion timetable today',
        description: 'Duplicate headline phrasing.',
        url: 'https://example.org/rail-copy',
        canonicalUrl: 'https://example.org/rail-copy',
      },
      SAMPLE_ARTICLES[1],
    ];

    const { unique, duplicatesRemoved } = deduplicateArticles(dupes);
    assert.equal(unique.length, 2);
    assert.equal(duplicatesRemoved, 2);
    assert.ok(unique.some((a) => a.description.includes('Longer authoritative excerpt')));
  });
});

describe('Source validation & generation error handling', () => {
  it('validates generated JSON and enforces authoritative RSS attribution', () => {
    const raw = JSON.stringify(buildValidModelOutput());
    const validated = validateGeneratedEdition(raw, SAMPLE_ARTICLES);
    assert.equal(validated.stories.length, 3);
    assert.equal(validated.stories[0].publisher, 'BBC News');
    assert.equal(validated.stories[0].originalHeadline, SAMPLE_ARTICLES[0].headline);
    assert.equal(validated.stories[1].publisher, 'NPR');
    assert.equal(validated.stories[2].publisher, 'NASA');
    assert.equal(validated.quiz.length, 3);
  });

  it('rejects hallucinated URLs, duplicate URLs, invalid JSON, and malformed quiz items', () => {
    const fakeUrlPayload = buildValidModelOutput([
      'https://fake-news.example/invented-article',
      SAMPLE_ARTICLES[1].url,
      SAMPLE_ARTICLES[2].url,
    ]);
    assert.throws(
      () => validateGeneratedEdition(JSON.stringify(fakeUrlPayload), SAMPLE_ARTICLES),
      (err: unknown) => err instanceof GenerationError && err.code === 'UNVERIFIED_SOURCE_URL'
    );

    const dupUrlPayload = buildValidModelOutput([
      SAMPLE_ARTICLES[0].url,
      SAMPLE_ARTICLES[0].url,
      SAMPLE_ARTICLES[2].url,
    ]);
    assert.throws(
      () => validateGeneratedEdition(JSON.stringify(dupUrlPayload), SAMPLE_ARTICLES),
      (err: unknown) => err instanceof GenerationError && err.code === 'DUPLICATE_SOURCE_URL'
    );

    assert.throws(
      () => validateGeneratedEdition('{not-json', SAMPLE_ARTICLES),
      (err: unknown) => err instanceof GenerationError && err.code === 'INVALID_MODEL_JSON'
    );

    const badQuiz = buildValidModelOutput();
    badQuiz.quiz[0].correctIndex = 5;
    assert.throws(
      () => validateGeneratedEdition(JSON.stringify(badQuiz), SAMPLE_ARTICLES),
      (err: unknown) => err instanceof GenerationError && err.code === 'INVALID_QUIZ_QUESTION'
    );
  });

  it('returns clear errors when fewer than 3 articles exist, key is missing, or quota is hit', async () => {
    await assert.rejects(
      () => generateEditionFromArticles(SAMPLE_ARTICLES.slice(0, 2), []),
      (err: unknown) =>
        err instanceof GenerationError &&
        err.statusCode === 422 &&
        err.code === 'INSUFFICIENT_ARTICLES'
    );

    const fixtureNow = Date.parse('2026-12-28T12:00:00.000Z');
    await assert.rejects(
      () => generateEditionFromArticles(AI_TECH_TEST_ARTICLES, [], { apiKey: '', nowMs: fixtureNow }),
      (err: unknown) =>
        err instanceof GenerationError &&
        err.statusCode === 503 &&
        err.code === 'MISSING_API_KEY'
    );

    let callCount = 0;
    const rateLimitClient = {
      interactions: {
        create: async () => {
          callCount += 1;
          const e = new Error('RESOURCE_EXHAUSTED quota exceeded') as Error & { status?: number };
          e.status = 429;
          throw e;
        },
      },
    } as unknown as NonNullable<Parameters<typeof generateEditionFromArticles>[2]>['aiClient'];

    await assert.rejects(
      () =>
        generateEditionFromArticles(AI_TECH_TEST_ARTICLES, [], {
          aiClient: rateLimitClient,
          maxAttempts: 2,
          nowMs: fixtureNow,
        }),
      (err: unknown) =>
        err instanceof GenerationError && err.statusCode === 429 && err.code === 'RATE_LIMITED'
    );
    assert.equal(callCount, 1);
  });

  it('generates and maps a verified edition without altering preserved sample editions', async () => {
    const validOutput = buildValidModelOutput();
    const mockClient = {
      interactions: {
        create: async () => ({
          output_text: JSON.stringify(validOutput),
        }),
      },
    } as unknown as NonNullable<Parameters<typeof generateEditionFromArticles>[2]>['aiClient'];

    const result = await generateEditionFromArticles(
      AI_TECH_TEST_ARTICLES,
      [
        { sourceId: 'bbc-world', publisher: 'BBC News', name: 'BBC News — World', succeeded: true, itemCount: 5 },
      ],
      { aiClient: mockClient, nowMs: Date.parse('2026-12-28T12:00:00.000Z') }
    );

    const mapped = mapGeneratedResponseToEdition(
      {
        ...result,
        collectedCount: SAMPLE_ARTICLES.length,
        duplicatesRemoved: 1,
      },
      1
    );

    assert.equal(mapped.editionType, 'generated');
    assert.equal(mapped.issueNumber, 'LIVE-001');
    assert.equal(mapped.stories[0].source.isVerifiedExternal, true);
    assert.equal(SAMPLE_EDITIONS.every((e) => e.editionType === 'sample'), true);

    // Ensure BriefingSection uses typography-first layout without empty motif box
    const html = renderToStaticMarkup(
      React.createElement(BriefingSection, {
        editionType: mapped.editionType,
        stories: mapped.stories,
        savedStories: [],
        onToggleSaveStory: () => {},
        onInspectSource: () => {},
      })
    );
    assert.ok(html.includes('What the source reported'));
    assert.ok(html.includes('AI-generated analysis'));
    assert.ok(html.includes('Why does it matter?'));
    assert.ok(html.includes('What can we learn from it?'));
    assert.ok(html.includes('Original RSS headline:'));
    assert.ok(html.includes('rel="noopener noreferrer"'));
    assert.ok(html.includes('Read original at BBC News'));
    assert.ok(html.includes(SAMPLE_ARTICLES[0].url));
    assert.ok(!html.includes('role="img"'));
    assert.ok(!html.includes('Archival illustration plate'));

    // Ensure KnowledgeSection labels educational content as AI-written on generated editions
    const knowledgeGenerated = renderToStaticMarkup(
      React.createElement(KnowledgeSection, {
        editionType: 'generated',
        learningTopic: mapped.learningTopic,
        wordOfTheDay: mapped.wordOfTheDay,
        didYouKnow: mapped.didYouKnow,
      })
    );
    assert.ok(knowledgeGenerated.includes('Educational explanation (AI-written)'));
    assert.ok(knowledgeGenerated.includes('AI-written'));

    // Sample editions preserve their original photography and labels
    const sampleHtml = renderToStaticMarkup(
      React.createElement(BriefingSection, {
        editionType: SAMPLE_EDITIONS[0].editionType,
        stories: SAMPLE_EDITIONS[0].stories,
        savedStories: [],
        onToggleSaveStory: () => {},
        onInspectSource: () => {},
      })
    );
    assert.ok(sampleHtml.includes('<img'));
    assert.ok(!sampleHtml.includes('AI-generated analysis'));
  });

  it('blocks unsupported statistics in summaries and overly short quiz prompts', () => {
    assert.deepEqual(
      findUnsupportedFigures(
        'Transport ministers approved a 42% budget cut totaling $1.8 billion.',
        SAMPLE_ARTICLES[0].headline,
        SAMPLE_ARTICLES[0].description
      ),
      ['42%', '$1.8 billion']
    );

    const hallucinatedStat = buildValidModelOutput();
    hallucinatedStat.stories[0].summary =
      'Transport ministers approved shared signaling upgrades saving 38% annually.';
    assert.throws(
      () => validateGeneratedEdition(JSON.stringify(hallucinatedStat), SAMPLE_ARTICLES),
      (err: unknown) => err instanceof GenerationError && err.code === 'UNSUPPORTED_SUMMARY_FACTS'
    );

    const shortQuiz = buildValidModelOutput();
    shortQuiz.quiz[0].prompt = 'Too short?';
    assert.throws(
      () => validateGeneratedEdition(JSON.stringify(shortQuiz), SAMPLE_ARTICLES),
      (err: unknown) => err instanceof GenerationError && err.code === 'INVALID_QUIZ_QUESTION'
    );
  });
});

describe('Cross-edition repetition prevention', () => {
  const NOW = Date.parse('2026-12-28T12:00:00.000Z');
  const daysAgo = (days: number) => new Date(NOW - days * 24 * 60 * 60 * 1000).toISOString();

  it('enforces 14/60/90 day retention windows and detects substantial similarity', () => {
    assert.equal(REPETITION_WINDOWS_DAYS.stories, 14);
    assert.equal(REPETITION_WINDOWS_DAYS.learningTopics, 60);
    assert.equal(REPETITION_WINDOWS_DAYS.vocabularyWords, 90);
    assert.equal(REPETITION_WINDOWS_DAYS.didYouKnowFacts, 90);
    assert.equal(REPETITION_WINDOWS_DAYS.quizQuestions, 90);

    assert.equal(
      arePhrasesSubstantiallySimilar(
        'Interoperability: Why Shared Standards Matter',
        'Why Shared Standards and Interoperability Matter'
      ),
      true
    );

    const pruned = pruneContentHistory(
      {
        stories: [
          { canonicalUrl: 'https://example.org/recent', normalizedHeadline: 'recent story', generatedAt: daysAgo(10) },
          { canonicalUrl: 'https://example.org/old', normalizedHeadline: 'old story', generatedAt: daysAgo(20) },
        ],
        learningTopics: [
          { title: 'Recent Topic', generatedAt: daysAgo(50) },
          { title: 'Expired Topic', generatedAt: daysAgo(65) },
        ],
        vocabularyWords: [
          { word: 'RecentWord', generatedAt: daysAgo(80) },
          { word: 'OldWord', generatedAt: daysAgo(95) },
        ],
        didYouKnowFacts: [
          { title: 'Recent Fact', fact: 'Fact A', generatedAt: daysAgo(85) },
          { title: 'Old Fact', fact: 'Fact B', generatedAt: daysAgo(100) },
        ],
        quizQuestions: [
          { prompt: 'Recent question about signaling protocols?', generatedAt: daysAgo(89) },
          { prompt: 'Old question from months ago?', generatedAt: daysAgo(92) },
        ],
      },
      NOW
    );

    assert.equal(pruned.stories.length, 1);
    assert.equal(pruned.learningTopics.length, 1);
    assert.equal(pruned.vocabularyWords.length, 1);
    assert.equal(pruned.didYouKnowFacts.length, 1);
    assert.equal(pruned.quizQuestions.length, 1);
  });

  it('sanitizes untrusted history payloads and filters duplicate RSS candidates pre-generation', () => {
    const dirty = sanitizeContentHistory(
      {
        stories: [
          {
            canonicalUrl: 'https://www.bbc.com/news/articles/rail-expansion?utm_source=rss',
            normalizedHeadline: 'Rail\nExpansion\tUpdate',
            generatedAt: daysAgo(3),
          },
          {
            canonicalUrl: 'https://example.org/bad-date',
            normalizedHeadline: 'Bad date story',
            generatedAt: 'not-a-date',
          },
        ],
        vocabularyWords: [{ word: '  Concordant\n ', generatedAt: daysAgo(5) }],
      },
      NOW
    );

    assert.equal(dirty.stories.length, 1);
    assert.equal(dirty.stories[0].canonicalUrl, 'https://www.bbc.com/news/articles/rail-expansion');
    assert.equal(dirty.stories[0].normalizedHeadline, 'rail expansion update');
    assert.equal(dirty.vocabularyWords[0].word, 'Concordant');

    const { freshArticles, skippedCount } = filterRecentDuplicateArticles(
      SAMPLE_ARTICLES,
      dirty,
      NOW
    );
    assert.equal(skippedCount, 1);
    assert.equal(freshArticles.length, 2);
    assert.ok(!freshArticles.some((a) => a.canonicalUrl.includes('rail-expansion')));
  });

  it('backfills history cleanly from existing generated editions', () => {
    const validOutput = buildValidModelOutput();
    const mapped = mapGeneratedResponseToEdition(
      {
        edition: {
          stories: validOutput.stories.map((s, idx) => ({
            ...s,
            originalHeadline: SAMPLE_ARTICLES[idx].headline,
            publisher: SAMPLE_ARTICLES[idx].publisher,
            sourcePublishedAt: SAMPLE_ARTICLES[idx].publishedAt,
          })),
          learningTopic: validOutput.learningTopic,
          wordOfTheDay: validOutput.wordOfTheDay,
          didYouKnow: validOutput.didYouKnow,
          quiz: validOutput.quiz,
        },
        generatedAt: new Date(NOW).toISOString(),
        model: 'gemini-helium',
        sourcesSummary: [],
        collectedCount: 3,
        duplicatesRemoved: 0,
      },
      1
    );

    const merged = mergeHistoryWithEditions(createEmptyContentHistory(), [mapped], NOW);
    assert.equal(merged.stories.length, 3);
    assert.equal(merged.vocabularyWords[0].word, 'Concordant');
    assert.equal(merged.learningTopics[0].title, validOutput.learningTopic.title);
    assert.equal(merged.quizQuestions.length, 3);

    // Re-appending same edition does not create duplicates
    const deduped = appendEditionToHistory(merged, mapped, NOW);
    assert.equal(deduped.stories.length, 3);
    assert.equal(deduped.vocabularyWords.length, 1);
  });

  it('detects repetition violations and retries with correction feedback before failing clearly', async () => {
    const repeatedOutput = buildValidModelOutput();
    const freshOutput = {
      ...buildValidModelOutput(),
      learningTopic: {
        ...buildValidModelOutput().learningTopic,
        title: 'Feedback Loops in Complex Ecosystems',
      },
      wordOfTheDay: {
        ...buildValidModelOutput().wordOfTheDay,
        word: 'Perspicacious',
      },
      didYouKnow: {
        title: 'Deep Ocean Sound Travels Farther Than Light',
        fact: 'Low-frequency sound waves can cross entire ocean basins through the SOFAR channel.',
        explanation: 'Temperature and pressure layers bend sound rays back inward, reducing signal loss.',
      },
      quiz: [
        {
          prompt: 'How do compatible signaling upgrades benefit cross-border rail travel?',
          options: [
            'They eliminate the need for any train stations',
            'They allow trains from different regions to coordinate with fewer delays',
            'They double the physical width of existing tracks',
            'They replace passenger service with freight exclusively',
          ],
          correctIndex: 1,
          explanation: 'Shared signaling lets cross-border trains operate together with fewer delays.',
          sourceSection: 'Today’s Briefing · Story 01',
        },
        {
          prompt: 'Why might a county library succeed at expanding rural internet access quickly?',
          options: [
            'It operates as an existing civic hub capable of lending solar hotspot kits',
            'It builds undersea fiber cables across oceans',
            'It owns commercial satellite constellations',
            'It limits borrowing to urban residents only',
          ],
          correctIndex: 0,
          explanation: 'Existing libraries can distribute practical connectivity kits directly to communities.',
          sourceSection: 'Today’s Briefing · Story 02',
        },
        {
          prompt: 'Which real-world scenario illustrates a stabilizing feedback loop?',
          options: [
            'A thermostat turning heating off when room temperature reaches its target',
            'A loudspeaker microphone screeching progressively louder',
            'A car accelerating continuously without brakes',
            'A bridge painted a different color each decade',
          ],
          correctIndex: 0,
          explanation: 'Stabilizing loops push a system back toward balance when it drifts.',
          sourceSection: 'Learn Something New',
        },
      ],
    };

    const history = {
      stories: [],
      learningTopics: [{ title: repeatedOutput.learningTopic.title, generatedAt: daysAgo(5) }],
      vocabularyWords: [{ word: repeatedOutput.wordOfTheDay.word, generatedAt: daysAgo(12) }],
      didYouKnowFacts: [{ title: repeatedOutput.didYouKnow.title, fact: repeatedOutput.didYouKnow.fact, generatedAt: daysAgo(12) }],
      quizQuestions: [{ prompt: repeatedOutput.quiz[0].prompt, generatedAt: daysAgo(12) }],
    };

    const violations = findRepetitionViolations(
      {
        stories: repeatedOutput.stories.map((s, idx) => ({
          sourceUrl: s.sourceUrl,
          headline: s.headline,
          originalHeadline: SAMPLE_ARTICLES[idx].headline,
        })),
        learningTopic: repeatedOutput.learningTopic,
        wordOfTheDay: repeatedOutput.wordOfTheDay,
        didYouKnow: repeatedOutput.didYouKnow,
        quiz: repeatedOutput.quiz,
      },
      history,
      NOW
    );
    assert.equal(violations.length, 4);

    // First call repeats content, second call receives retry correction prompt and succeeds
    const prompts: string[] = [];
    const retryMock = {
      interactions: {
        create: async (args: { input: string }) => {
          prompts.push(args.input);
          return {
            output_text: JSON.stringify(prompts.length === 1 ? repeatedOutput : freshOutput),
          };
        },
      },
    } as unknown as NonNullable<Parameters<typeof generateEditionFromArticles>[2]>['aiClient'];

    const recovered = await generateEditionFromArticles(AI_TECH_TEST_ARTICLES, [], {
      aiClient: retryMock,
      contentHistory: history,
      nowMs: NOW,
      maxAttempts: 2,
    });
    assert.equal(prompts.length, 2);
    assert.ok(prompts[1].includes('RETRY CORRECTION'));
    assert.equal(recovered.edition.wordOfTheDay.word, 'Perspicacious');

    // When all attempts repeat, fail clearly with 422 REPETITIVE_CONTENT
    const alwaysRepeatMock = {
      interactions: {
        create: async () => ({
          output_text: JSON.stringify(repeatedOutput),
        }),
      },
    } as unknown as NonNullable<Parameters<typeof generateEditionFromArticles>[2]>['aiClient'];

    await assert.rejects(
      () =>
        generateEditionFromArticles(AI_TECH_TEST_ARTICLES, [], {
          aiClient: alwaysRepeatMock,
          contentHistory: history,
          nowMs: NOW,
          maxAttempts: 2,
        }),
      (err: unknown) =>
        err instanceof GenerationError &&
        err.statusCode === 422 &&
        err.code === 'REPETITIVE_CONTENT'
    );
  });
});

describe('Event-level deduplication', () => {
  it('clusters multiple publishers reporting the same event with different headlines and preserves original attribution', () => {
    const guardian: CollectedArticle = {
      id: 'g1',
      sourceId: 'guardian-tech',
      publisher: 'The Guardian',
      sourceName: 'The Guardian — Technology',
      category: 'Technology',
      headline: 'Singapore charges Megaspeed in case linked to Nvidia AI chip smuggling',
      description: 'Prosecutors filed criminal charges tied to illegal transfers of restricted Nvidia AI processors.',
      url: 'https://www.theguardian.com/technology/singapore-megaspeed-nvidia',
      canonicalUrl: 'https://www.theguardian.com/technology/singapore-megaspeed-nvidia',
      publishedAt: '2026-12-28T07:00:00.000Z',
    };
    const npr: CollectedArticle = {
      id: 'n1',
      sourceId: 'npr-tech',
      publisher: 'NPR',
      sourceName: 'NPR — Technology',
      category: 'Technology & Society',
      headline: 'Singapore charges Megaspeed over alleged illegal transfers of Nvidia AI chips',
      description: 'Authorities accused the firm of routing advanced Nvidia hardware outside approved destinations.',
      url: 'https://www.npr.org/2026/12/28/singapore-megaspeed-chips',
      canonicalUrl: 'https://www.npr.org/2026/12/28/singapore-megaspeed-chips',
      publishedAt: '2026-12-28T06:45:00.000Z',
    };
    const bbc: CollectedArticle = {
      id: 'b1',
      sourceId: 'bbc-tech',
      publisher: 'BBC News',
      sourceName: 'BBC News — Technology',
      category: 'Technology',
      headline: 'Singapore becomes first country to charge Megaspeed in Nvidia chip scandal',
      description: 'Short summary.',
      url: 'https://www.bbc.com/news/technology-singapore-megaspeed',
      canonicalUrl: 'https://www.bbc.com/news/technology-singapore-megaspeed',
      publishedAt: '2026-12-28T06:30:00.000Z',
    };

    assert.equal(areArticlesSameEvent(guardian, npr), true);
    assert.equal(areArticlesSameEvent(guardian, bbc), true);
    assert.equal(areArticlesSameEvent(npr, bbc), true);

    const clustered = clusterArticlesByEvent([bbc, npr, guardian]);
    assert.equal(clustered.representatives.length, 1);
    assert.equal(clustered.eventsMergedCount, 2);
    assert.equal(clustered.clusters[0].publishers.length, 3);
    // Picks the richer description (Guardian) while preserving exact publisher & URL
    assert.equal(clustered.representatives[0].publisher, 'The Guardian');
    assert.equal(clustered.representatives[0].url, guardian.url);
  });

  it('keeps different headlines about the same event merged via paraphrased entity+action matching', () => {
    const a: CollectedArticle = {
      id: 'p1',
      sourceId: 'techcrunch-ai',
      publisher: 'TechCrunch',
      sourceName: 'TechCrunch — Artificial Intelligence',
      category: 'Artificial Intelligence',
      headline: 'OpenAI acquires Windsurf coding assistant startup in $3 billion deal',
      description: 'The agreement brings Windsurf developer tools inside OpenAI.',
      url: 'https://techcrunch.com/openai-windsurf-deal',
      canonicalUrl: 'https://techcrunch.com/openai-windsurf-deal',
      publishedAt: '2026-12-28T05:00:00.000Z',
    };
    const b: CollectedArticle = {
      id: 'p2',
      sourceId: 'mit-tech-review',
      publisher: 'MIT Technology Review',
      sourceName: 'MIT Technology Review',
      category: 'AI & Emerging Tech',
      headline: 'Why Windsurf joined OpenAI to reshape AI software engineering',
      description: 'Following the acquisition announcement, Windsurf engineers will integrate coding workflows into OpenAI products.',
      url: 'https://www.technologyreview.com/windsurf-joins-openai',
      canonicalUrl: 'https://www.technologyreview.com/windsurf-joins-openai',
      publishedAt: '2026-12-28T08:00:00.000Z',
    };

    assert.equal(areArticlesSameEvent(a, b), true);
    const clustered = clusterArticlesByEvent([a, b]);
    assert.equal(clustered.representatives.length, 1);
    assert.equal(clustered.eventsMergedCount, 1);
  });

  it('keeps genuinely different events sharing the same company or broad AI topic separate', () => {
    const rubinLaunch: CollectedArticle = {
      id: 'nv1',
      sourceId: 'techcrunch-ai',
      publisher: 'TechCrunch',
      sourceName: 'TechCrunch — Artificial Intelligence',
      category: 'Artificial Intelligence',
      headline: 'Nvidia unveils Rubin GPU architecture for next-generation data centers',
      description: 'The chipmaker detailed memory bandwidth targets and rack designs at its annual developer summit.',
      url: 'https://techcrunch.com/nvidia-rubin-architecture',
      canonicalUrl: 'https://techcrunch.com/nvidia-rubin-architecture',
      publishedAt: '2026-12-28T06:00:00.000Z',
    };
    const roboticsDeal: CollectedArticle = {
      id: 'nv2',
      sourceId: 'bbc-tech',
      publisher: 'BBC News',
      sourceName: 'BBC News — Technology',
      category: 'Technology',
      headline: 'Nvidia invests in European warehouse robotics startup',
      description: 'Funding will accelerate autonomous forklift vision software across logistics hubs.',
      url: 'https://www.bbc.com/news/nvidia-robotics-investment',
      canonicalUrl: 'https://www.bbc.com/news/nvidia-robotics-investment',
      publishedAt: '2026-12-28T06:30:00.000Z',
    };
    const securityBug: CollectedArticle = {
      id: 'nv3',
      sourceId: 'guardian-tech',
      publisher: 'The Guardian',
      sourceName: 'The Guardian — Technology',
      category: 'Technology',
      headline: 'Nvidia patches critical container toolkit vulnerability affecting cloud hosts',
      description: 'Cybersecurity researchers warned the flaw could enable privilege escalation on shared Linux servers.',
      url: 'https://www.theguardian.com/technology/nvidia-security-patch',
      canonicalUrl: 'https://www.theguardian.com/technology/nvidia-security-patch',
      publishedAt: '2026-12-28T07:00:00.000Z',
    };

    assert.equal(areArticlesSameEvent(rubinLaunch, roboticsDeal), false);
    assert.equal(areArticlesSameEvent(rubinLaunch, securityBug), false);
    assert.equal(areArticlesSameEvent(roboticsDeal, securityBug), false);

    const clustered = clusterArticlesByEvent([rubinLaunch, roboticsDeal, securityBug]);
    assert.equal(clustered.representatives.length, 3);
    assert.equal(clustered.eventsMergedCount, 0);
  });

  it('catches cross-edition duplicate events from a different publisher using stored event entities', () => {
    const nowMs = Date.parse('2026-12-28T12:00:00.000Z');
    const history = {
      stories: [
        {
          canonicalUrl: 'https://www.theguardian.com/technology/singapore-megaspeed-nvidia',
          normalizedHeadline: 'singapore charges megaspeed in case linked to nvidia ai chip smuggling',
          eventEntities: ['singapore', 'megaspeed', 'nvidia'],
          summaryExcerpt: 'Singapore prosecutors charged Megaspeed over illegal transfers of Nvidia AI chips.',
          generatedAt: new Date(nowMs - 2 * 24 * 60 * 60 * 1000).toISOString(),
        },
      ],
      learningTopics: [],
      vocabularyWords: [],
      didYouKnowFacts: [],
      quizQuestions: [],
    };

    const followUpFromAnotherOutlet: CollectedArticle = {
      id: 'alt-1',
      sourceId: 'bbc-tech',
      publisher: 'BBC News',
      sourceName: 'BBC News — Technology',
      category: 'Technology',
      headline: 'Singapore becomes first country to charge Megaspeed in Nvidia chip scandal',
      description: 'Prosecutors outlined charges linked to restricted Nvidia AI processors.',
      url: 'https://www.bbc.com/news/technology-singapore-megaspeed',
      canonicalUrl: 'https://www.bbc.com/news/technology-singapore-megaspeed',
      publishedAt: new Date(nowMs).toISOString(),
    };

    const unrelatedFresh: CollectedArticle = SAMPLE_ARTICLES[2];
    const { freshArticles, skippedCount } = filterRecentDuplicateArticles(
      [followUpFromAnotherOutlet, unrelatedFresh],
      history,
      nowMs
    );
    assert.equal(skippedCount, 1);
    assert.equal(freshArticles.length, 1);
    assert.equal(freshArticles[0].url, unrelatedFresh.url);
  });

  it('rejects generation when fewer than 3 unique events exist or when model selects two articles from the same event', async () => {
    const event1a: CollectedArticle = {
      id: 'e1a',
      sourceId: 'guardian-tech',
      publisher: 'The Guardian',
      sourceName: 'The Guardian — Technology',
      category: 'Technology',
      headline: 'Singapore charges Megaspeed in case linked to Nvidia AI chip smuggling',
      description: 'Prosecutors filed criminal charges over illegal international transfers affecting global AI semiconductor supply chains.',
      url: 'https://www.theguardian.com/technology/megaspeed-a',
      canonicalUrl: 'https://www.theguardian.com/technology/megaspeed-a',
      publishedAt: '2026-12-28T07:00:00.000Z',
    };
    const event1b: CollectedArticle = {
      id: 'e1b',
      sourceId: 'npr-tech',
      publisher: 'NPR',
      sourceName: 'NPR — Technology',
      category: 'Technology & Society',
      headline: 'Singapore charges Megaspeed over alleged illegal transfers of Nvidia AI chips',
      description: 'Authorities accused the firm of routing Nvidia chips illegally across global export control supply chains.',
      url: 'https://www.npr.org/2026/12/28/megaspeed-b',
      canonicalUrl: 'https://www.npr.org/2026/12/28/megaspeed-b',
      publishedAt: '2026-12-28T06:45:00.000Z',
    };
    const event2: CollectedArticle = AI_TECH_TEST_ARTICLES[2];

    // 3 articles, but only 2 distinct events -> must fail clearly with INSUFFICIENT_UNIQUE_EVENTS
    await assert.rejects(
      () =>
        generateEditionFromArticles([event1a, event1b, event2], [], {
          nowMs: Date.parse('2026-12-28T12:00:00.000Z'),
          aiClient: {
            interactions: { create: async () => ({ output_text: '{}' }) },
          } as unknown as NonNullable<Parameters<typeof generateEditionFromArticles>[2]>['aiClient'],
        }),
      (err: unknown) =>
        err instanceof GenerationError &&
        err.statusCode === 422 &&
        err.code === 'INSUFFICIENT_UNIQUE_EVENTS'
    );

    // Even if 4 articles are passed and Gemini selects event1a + event1b + event2, validator blocks it
    const collisions = findIntraEditionEventCollisions([event1a, event1b, event2]);
    assert.equal(collisions.length, 1);

    const collidingPayload = buildValidModelOutput([event1a.url, event1b.url, event2.url]);
    collidingPayload.stories[0].summary =
      'Prosecutors filed criminal charges over illegal transfers of Nvidia chips.';
    collidingPayload.stories[1].summary =
      'Authorities accused the firm of routing Nvidia chips illegally.';
    assert.throws(
      () =>
        validateGeneratedEdition(JSON.stringify(collidingPayload), [
          event1a,
          event1b,
          event2,
          SAMPLE_ARTICLES[1],
        ]),
      (err: unknown) =>
        err instanceof GenerationError &&
        err.statusCode === 422 &&
        err.code === 'DUPLICATE_EVENT_IN_EDITION'
    );
  });
});

describe('RSS feed selection isolation', () => {
  const configuredSources = loadConfiguredSources();

  it('resolves exact 1, 3, and all 10 selected feeds and rejects empty, missing, unknown, or disabled selections', () => {
    assert.equal(configuredSources.length, 10);

    const one = resolveSelectedSources(configuredSources, ['npr-tech']);
    assert.equal(one.ok, true);
    if (one.ok) {
      assert.deepEqual(
        one.sources.map((s) => s.id),
        ['npr-tech']
      );
    }

    const three = resolveSelectedSources(configuredSources, [
      'npr-tech',
      'bbc-tech',
      'techcrunch-ai',
    ]);
    assert.equal(three.ok, true);
    if (three.ok) {
      assert.deepEqual(
        three.sources.map((s) => s.id),
        ['techcrunch-ai', 'bbc-tech', 'npr-tech']
      );
    }

    const allTen = resolveSelectedSources(
      configuredSources,
      configuredSources.map((s) => s.id)
    );
    assert.equal(allTen.ok, true);
    if (allTen.ok) {
      assert.equal(allTen.sources.length, 10);
    }

    // Empty array must never fall back to all 10 feeds
    const empty = resolveSelectedSources(configuredSources, []);
    assert.equal(empty.ok, false);
    if (!empty.ok) {
      assert.equal(empty.statusCode, 400);
      assert.equal(empty.code, 'NO_SOURCES_SELECTED');
    }

    // Missing or non-array sourceIds must be rejected
    for (const invalidInput of [undefined, null, 'npr-tech', { id: 'npr-tech' }, [123]]) {
      const invalid = resolveSelectedSources(configuredSources, invalidInput);
      assert.equal(invalid.ok, false);
      if (!invalid.ok) {
        assert.equal(invalid.statusCode, 400);
        assert.equal(invalid.code, 'INVALID_SOURCE_FILTER');
      }
    }

    // Unknown IDs must fail instead of falling back
    const unknown = resolveSelectedSources(configuredSources, ['does-not-exist']);
    assert.equal(unknown.ok, false);
    if (!unknown.ok) {
      assert.equal(unknown.statusCode, 400);
      assert.equal(unknown.code, 'NO_SOURCES_SELECTED');
    }

    // Disabled sources must never be selected even if explicitly requested
    const withDisabled = configuredSources.map((s) =>
      s.id === 'npr-tech' ? { ...s, enabled: false } : s
    );
    const disabledOnly = resolveSelectedSources(withDisabled, ['npr-tech']);
    assert.equal(disabledOnly.ok, false);
    if (!disabledOnly.ok) {
      assert.equal(disabledOnly.statusCode, 400);
      assert.equal(disabledOnly.code, 'NO_SOURCES_SELECTED');
    }
  });

  it('fetches strictly selected feeds for 1, 3, and 6 selections and never calls unselected feed URLs', async () => {
    const originalFetch = globalThis.fetch;
    const requestedUrls: string[] = [];

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);
      const source = configuredSources.find((s) => s.feedUrl === url);
      const slug = source?.id ?? 'unknown';
      const xml = `<?xml version="1.0" encoding="UTF-8"?>
        <rss version="2.0"><channel>
          <item>
            <title>AI chip startup unveils ${slug} accelerator architecture</title>
            <link>https://example.org/${slug}/article-1</link>
            <description>Engineers detailed a new artificial intelligence processor for cloud servers.</description>
            <pubDate>Mon, 28 Dec 2026 07:00:00 GMT</pubDate>
          </item>
        </channel></rss>`;
      return new Response(xml, {
        status: 200,
        headers: { 'content-type': 'application/rss+xml' },
      });
    }) as typeof fetch;

    try {
      const cases = [
        ['npr-tech'],
        ['techcrunch-ai', 'guardian-tech', 'npr-tech'],
        configuredSources.map((s) => s.id),
      ];

      for (const requestedIds of cases) {
        requestedUrls.length = 0;
        const selection = resolveSelectedSources(configuredSources, requestedIds);
        assert.equal(selection.ok, true);
        if (!selection.ok) continue;

        const result = await collectNewsFromSources(selection.sources);
        const expectedUrls = new Set(selection.sources.map((s) => s.feedUrl));
        const unselectedUrls = configuredSources
          .filter((s) => !expectedUrls.has(s.feedUrl))
          .map((s) => s.feedUrl);

        assert.equal(requestedUrls.length, expectedUrls.size);
        assert.deepEqual(new Set(requestedUrls), expectedUrls);
        for (const forbidden of unselectedUrls) {
          assert.ok(
            !requestedUrls.includes(forbidden),
            `Unselected feed URL should never be fetched: ${forbidden}`
          );
        }
        assert.equal(result.diagnostics.length, expectedUrls.size);
        assert.ok(result.diagnostics.every((d) => d.succeeded));
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('generates 3 distinct stories from a single feed when enough unique events exist and errors clearly when not', async () => {
    const nprSource = configuredSources.find((s) => s.id === 'npr-tech');
    assert.ok(nprSource);

    const nprArticles: CollectedArticle[] = [
      {
        id: 'npr-1',
        sourceId: nprSource.id,
        publisher: nprSource.publisher,
        sourceName: nprSource.name,
        category: nprSource.category,
        headline: 'Hospitals test AI triage software to cut emergency room wait times',
        description: 'Medical centers deployed machine learning intake tools to prioritize urgent cases.',
        url: 'https://www.npr.org/2026/12/28/ai-hospital-triage',
        canonicalUrl: 'https://www.npr.org/2026/12/28/ai-hospital-triage',
        publishedAt: '2026-12-28T07:00:00.000Z',
      },
      {
        id: 'npr-2',
        sourceId: nprSource.id,
        publisher: nprSource.publisher,
        sourceName: nprSource.name,
        category: nprSource.category,
        headline: 'Browser makers patch zero-day cybersecurity flaw affecting mobile phones',
        description: 'Security engineers shipped urgent software updates to block remote code execution attacks.',
        url: 'https://www.npr.org/2026/12/28/browser-security-patch',
        canonicalUrl: 'https://www.npr.org/2026/12/28/browser-security-patch',
        publishedAt: '2026-12-28T06:00:00.000Z',
      },
      {
        id: 'npr-3',
        sourceId: nprSource.id,
        publisher: nprSource.publisher,
        sourceName: nprSource.name,
        category: nprSource.category,
        headline: 'Warehouse robotics firm introduces quieter autonomous pallet movers',
        description: 'New sensor arrays help industrial robots navigate safely alongside human workers.',
        url: 'https://www.npr.org/2026/12/28/warehouse-robotics-launch',
        canonicalUrl: 'https://www.npr.org/2026/12/28/warehouse-robotics-launch',
        publishedAt: '2026-12-28T05:00:00.000Z',
      },
    ];

    const singleFeedModelOutput = {
      stories: [
        {
          sourceUrl: nprArticles[0].url,
          category: 'AI Applications',
          headline: 'Hospitals Pilot AI Triage Software in Emergency Rooms',
          readingTimeMinutes: 2,
          summary: 'Medical centers deployed machine learning intake tools to help prioritize urgent emergency cases.',
          whyItMatters: 'Reducing intake delays can free clinicians to focus on critical patients sooner.',
          whatCanWeLearn: 'AI tools often perform best when assisting human judgment rather than replacing it.',
        },
        {
          sourceUrl: nprArticles[1].url,
          category: 'Cybersecurity',
          headline: 'Browser Vendors Patch Critical Mobile Zero-Day Flaw',
          readingTimeMinutes: 2,
          summary: 'Security engineers released urgent browser updates to block remote code execution on phones.',
          whyItMatters: 'Zero-day browser bugs expose everyday users before defenses are widely known.',
          whatCanWeLearn: 'Promptly installing automatic software updates closes the highest-risk attack window.',
        },
        {
          sourceUrl: nprArticles[2].url,
          category: 'Robotics & Automation',
          headline: 'Robotics Firm Rolls Out Quieter Autonomous Pallet Movers',
          readingTimeMinutes: 2,
          summary: 'A warehouse robotics company introduced autonomous pallet movers with upgraded sensors for shared floors.',
          whyItMatters: 'Safer human-robot collaboration accelerates logistics automation without full facility redesigns.',
          whatCanWeLearn: 'Perception reliability is often the deciding factor for moving robots out of labs.',
        },
      ],
      learningTopic: {
        category: 'AI Literacy',
        readingTimeMinutes: 2,
        title: 'Defense in Depth for Everyday Software',
        subtitle: 'Why layering independent safeguards reduces the impact of a single bug.',
        explanation: 'Defense in depth places multiple protective controls around a system so one failure does not grant full access.',
        realWorldExample: 'Modern browsers pair automatic patching with sandboxing so a compromised web page cannot easily alter the operating system.',
        keyTakeaway: 'Combining prevention, containment, and quick updates makes digital systems far more resilient.',
      },
      wordOfTheDay: {
        word: 'Triage',
        pronunciation: '/ˈtriː.ɑːʒ/',
        partOfSpeech: 'Noun',
        etymology: 'From French trier, meaning "to sort or select."',
        meaning: 'The process of prioritizing tasks, cases, or alerts according to urgency and impact.',
        exampleSentence: 'Security teams use triage rules to address actively exploited flaws first.',
      },
      didYouKnow: {
        title: 'Zero-Day Refers to Response Time',
        fact: 'A zero-day vulnerability gets its name because defenders have zero days to prepare a fix before it is known.',
        explanation: 'Once a vendor discovers the flaw, the race begins to build and distribute a patch before widespread abuse occurs.',
      },
      quiz: [
        {
          prompt: 'How are hospitals using the AI triage software described in the briefing?',
          options: [
            'To replace emergency room doctors completely',
            'To help prioritize urgent incoming emergency cases',
            'To manufacture surgical robots in clinics',
            'To bill insurance providers automatically',
          ],
          correctIndex: 1,
          explanation: 'The briefing states hospitals deployed machine learning intake tools to prioritize urgent cases.',
          sourceSection: 'Today’s Briefing · Story 01',
        },
        {
          prompt: 'What kind of risk did the urgent browser update aim to block?',
          options: [
            'Battery overheating during video calls',
            'Remote code execution attacks on mobile phones',
            'Slow Wi-Fi signal inside warehouses',
            'Incorrect weather widget forecasts',
          ],
          correctIndex: 1,
          explanation: 'Security engineers shipped updates to block remote code execution attacks.',
          sourceSection: 'Today’s Briefing · Story 02',
        },
        {
          prompt: 'What does “triage” mean in practice?',
          options: [
            'Deleting old software logs permanently',
            'Prioritizing cases or alerts by urgency and impact',
            'Running three identical servers in parallel',
            'Encrypting backup drives offline',
          ],
          correctIndex: 1,
          explanation: 'Triage means sorting and prioritizing tasks or incidents according to urgency.',
          sourceSection: 'Word of the Day',
        },
      ],
    };

    const mockClient = {
      interactions: {
        create: async () => ({
          output_text: JSON.stringify(singleFeedModelOutput),
        }),
      },
    } as unknown as NonNullable<Parameters<typeof generateEditionFromArticles>[2]>['aiClient'];

    const fixtureNow = Date.parse('2026-12-28T12:00:00.000Z');
    const generated = await generateEditionFromArticles(
      nprArticles,
      [
        {
          sourceId: nprSource.id,
          publisher: nprSource.publisher,
          name: nprSource.name,
          succeeded: true,
          itemCount: 3,
        },
      ],
      { aiClient: mockClient, nowMs: fixtureNow }
    );
    assert.equal(generated.edition.stories.length, 3);
    assert.ok(generated.edition.stories.every((s) => s.publisher === 'NPR'));
    assert.ok(generated.edition.stories.every((s) => s.sourceUrl.startsWith('https://www.npr.org/')));

    // Single feed with duplicate event articles (< 3 unique events) must throw INSUFFICIENT_UNIQUE_EVENTS
    const duplicateNprEvent: CollectedArticle = {
      ...nprArticles[0],
      id: 'npr-dup',
      headline: 'Hospitals expand AI triage software tests to lower emergency room delays',
      description: 'Clinics are piloting machine learning intake tools to prioritize urgent emergency room patients.',
      url: 'https://www.npr.org/2026/12/28/ai-hospital-triage-followup',
      canonicalUrl: 'https://www.npr.org/2026/12/28/ai-hospital-triage-followup',
    };

    await assert.rejects(
      () =>
        generateEditionFromArticles([nprArticles[0], duplicateNprEvent, nprArticles[1]], [], {
          aiClient: mockClient,
          nowMs: fixtureNow,
        }),
      (err: unknown) =>
        err instanceof GenerationError &&
        err.statusCode === 422 &&
        err.code === 'INSUFFICIENT_UNIQUE_EVENTS'
    );
  });
});
