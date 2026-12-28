import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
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
  canonicalizeUrl,
  deduplicateArticles,
  parseFeedXml,
  sanitizeFeedText,
} from '../server/rss.ts';
import { isSafePublicHttpUrl, loadConfiguredSources } from '../server/sources.ts';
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
  it('loads valid public RSS sources from config/rss-sources.json', () => {
    const sources = loadConfiguredSources();
    assert.ok(sources.length >= 3);
    assert.ok(sources.every((s) => isSafePublicHttpUrl(s.feedUrl)));
    assert.ok(sources.every((s) => s.licenseNote.length > 10));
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

    await assert.rejects(
      () => generateEditionFromArticles(SAMPLE_ARTICLES, [], { apiKey: '' }),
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
        generateEditionFromArticles(SAMPLE_ARTICLES, [], {
          aiClient: rateLimitClient,
          maxAttempts: 2,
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
      SAMPLE_ARTICLES,
      [
        { sourceId: 'bbc-world', publisher: 'BBC News', name: 'BBC News — World', succeeded: true, itemCount: 5 },
      ],
      { aiClient: mockClient }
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

    const recovered = await generateEditionFromArticles(SAMPLE_ARTICLES, [], {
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
        generateEditionFromArticles(SAMPLE_ARTICLES, [], {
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
