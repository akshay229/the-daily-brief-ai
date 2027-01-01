import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { afterEach, describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildApp } from '../server.ts';
import { validateEditionForPublish } from '../server/publish.ts';
import { ArchiveView } from '../src/components/ArchiveView';
import { BriefingSection } from '../src/components/BriefingSection';
import { SAMPLE_EDITIONS } from '../src/data/editions';
import type { Edition } from '../src/types/edition';
import { mapGeneratedResponseToDraftEdition } from '../src/utils/editions';
import {
  buildFirestoreEditionPayload,
  parseSharedEditionDocument,
  sortPublishedEditionsDesc,
} from '../src/utils/sharedEditionSchema';

function buildValidDraftEdition(dateKey = '2026-12-28'): Edition {
  return {
    id: dateKey,
    editionType: 'generated',
    status: 'draft',
    issueNumber: `ISSUE ${dateKey}`,
    dateLabel: 'December 28, 2026',
    isoDate: dateKey,
    dayOfWeek: 'Monday',
    totalReadMinutes: 9,
    isCurrent: true,
    sampleLabel: 'Unpublished Draft',
    themeNote: 'Generated from verified public AI and technology RSS feeds.',
    generatedAt: `${dateKey}T12:00:00.000Z`,
    model: 'gemini-helium',
    collectedCount: 18,
    duplicatesRemoved: 3,
    eventsMergedCount: 2,
    historySkippedCount: 1,
    sourcesSummary: [
      {
        publisher: 'TechCrunch',
        name: 'TechCrunch — Artificial Intelligence',
        succeeded: true,
        itemCount: 10,
      },
    ],
    stories: [
      {
        id: `${dateKey}-story-1`,
        rank: 'lead',
        category: 'Artificial Intelligence',
        readingTimeMinutes: 2,
        headline: 'Open benchmark suite measures long-horizon coding agent reliability',
        originalHeadline: 'New open benchmark tests coding agents on multi-step tasks',
        summary: 'Researchers published a reproducible suite measuring real engineering repairs.',
        whyItMatters: 'Teams can compare agent claims using standardized failure modes.',
        whatCanWeLearn: 'Benchmarks should test full workflows, not single snippets.',
        byline: 'Briefing synthesized from TechCrunch RSS',
        imageUrl: '/should-be-stripped.png',
        imageAlt: 'TechCrunch report on Artificial Intelligence',
        accentMotif: 'transit',
        source: {
          publication: 'TechCrunch',
          url: 'https://techcrunch.com/2026/12/28/agent-benchmark',
          publishedAt: `${dateKey}T09:00:00.000Z`,
          isVerifiedExternal: true,
          note: 'Original reporting belongs to the linked publisher.',
        },
      },
      {
        id: `${dateKey}-story-2`,
        rank: 'secondary',
        category: 'Cybersecurity',
        readingTimeMinutes: 2,
        headline: 'Browser vendors coordinate urgent patch for WebAssembly sandbox bug',
        summary: 'Security teams shipped coordinated fixes after independent disclosure.',
        whyItMatters: 'Shared browser infrastructure protects billions of everyday sessions.',
        byline: 'Briefing synthesized from BBC News RSS',
        imageAlt: 'BBC News report on Cybersecurity',
        accentMotif: 'civic',
        source: {
          publication: 'BBC News',
          url: 'https://www.bbc.com/news/wasm-security-patch',
          publishedAt: `${dateKey}T08:00:00.000Z`,
          isVerifiedExternal: true,
          note: 'Original reporting belongs to the linked publisher.',
        },
      },
      {
        id: `${dateKey}-story-3`,
        rank: 'secondary',
        category: 'Robotics',
        readingTimeMinutes: 2,
        headline: 'Grid operators deploy inspection drones with thermal anomaly detection',
        summary: 'Automated flights flag overheating substation joints before outages occur.',
        whyItMatters: 'Targeted maintenance lowers outage duration and field crew risk.',
        byline: 'Briefing synthesized from The Guardian RSS',
        imageAlt: 'The Guardian report on Robotics',
        accentMotif: 'canopy',
        source: {
          publication: 'The Guardian',
          url: 'https://www.theguardian.com/technology/2026/dec/28/grid-drones',
          publishedAt: `${dateKey}T07:00:00.000Z`,
          isVerifiedExternal: true,
          note: 'Original reporting belongs to the linked publisher.',
        },
      },
    ],
    learningTopic: {
      category: 'AI Literacy',
      readingTimeMinutes: 2,
      title: 'How Regression Benchmarks Work',
      subtitle: 'Measuring real progress without moving the goalposts',
      explanation: 'A regression benchmark repeats identical tasks across model versions.',
      realWorldExample: 'Testing bug-fix accuracy on fixed historical pull requests.',
      keyTakeaway: 'Consistent baselines reveal true improvements and subtle regressions.',
    },
    wordOfTheDay: {
      word: 'Regression',
      pronunciation: '/rɪˈɡrɛʃ.ən/',
      partOfSpeech: 'Noun',
      etymology: 'Latin regressio, a going back',
      meaning: 'A return to a previous or less capable state after a change.',
      exampleSentence: 'The overnight check caught a latency regression before release.',
    },
    didYouKnow: {
      title: 'First Software Bug Log',
      fact: 'Engineers taped a real moth into the Harvard Mark II logbook in 1947.',
      explanation: 'The word bug existed earlier in engineering, but the log entry made it famous.',
    },
    quiz: [
      {
        id: `${dateKey}-q-1`,
        prompt: 'What helps teams compare coding agents fairly?',
        options: ['Fixed benchmark tasks', 'Unverified demos', 'Random prompts'],
        correctIndex: 0,
        explanation: 'Fixed suites expose strengths and failure modes consistently.',
        sourceSection: 'Briefing',
      },
      {
        id: `${dateKey}-q-2`,
        prompt: 'Why did browser makers coordinate the sandbox patch?',
        options: ['To share marketing', 'To protect shared runtime users', 'To remove HTTPS'],
        correctIndex: 1,
        explanation: 'Coordinated patching protects users across shared browser engines.',
        sourceSection: 'Briefing',
      },
      {
        id: `${dateKey}-q-3`,
        prompt: 'What does a software regression describe?',
        options: ['Faster execution', 'A drop in capability after a change', 'A larger screen'],
        correctIndex: 1,
        explanation: 'A regression means previously working behavior broke or degraded.',
        sourceSection: 'Word of the Day',
      },
    ],
  };
}

async function startTestServer(options: Parameters<typeof buildApp>[0]) {
  const app = buildApp(options);
  const server = await new Promise<Server>((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return { server, baseUrl: `http://127.0.0.1:${addr.port}` };
}

describe('Shared edition validation & canonicalization', () => {
  const NOW = Date.parse('2026-12-28T18:00:00.000Z');

  it('accepts valid 3-story draft, canonicalizes metadata, and strips shadow fields', () => {
    const draft = buildValidDraftEdition('2026-12-28') as unknown as Record<string, unknown>;
    draft.unexpectedShadowField = 'should-not-persist';

    const res = validateEditionForPublish(draft, ['2026-12-27'], NOW);
    assert.equal(res.ok, true);
    if (!res.ok) return;

    assert.equal(res.edition.id, '2026-12-28');
    assert.equal(res.edition.isoDate, '2026-12-28');
    assert.equal(res.edition.status, 'published');
    assert.equal(res.edition.sampleLabel, 'Official Published Edition');
    assert.equal('isCurrent' in res.edition, false);
    assert.equal('unexpectedShadowField' in res.edition, false);
    assert.equal('imageUrl' in res.edition.stories[0], false);
    assert.equal(res.edition.stories.length, 3);
    assert.equal(res.edition.quiz.length, 3);
  });

  it('rejects duplicate dates, future dates, unsafe URLs, duplicate story URLs, and invalid counts', () => {
    const valid = buildValidDraftEdition('2026-12-28');

    const dup = validateEditionForPublish(valid, ['2026-12-28'], NOW);
    assert.equal(dup.ok, false);
    if (!dup.ok) {
      assert.equal(dup.statusCode, 409);
      assert.equal(dup.code, 'DUPLICATE_EDITION_DATE');
    }

    const future = validateEditionForPublish(buildValidDraftEdition('2027-01-05'), [], NOW);
    assert.equal(future.ok, false);
    if (!future.ok) assert.equal(future.code, 'FUTURE_EDITION_DATE');

    const badDate = validateEditionForPublish({ ...valid, isoDate: '2026-02-30', id: '2026-02-30' }, [], NOW);
    assert.equal(badDate.ok, false);
    if (!badDate.ok) assert.equal(badDate.code, 'INVALID_EDITION_DATE');

    const unsafeUrl = buildValidDraftEdition('2026-12-28');
    unsafeUrl.stories[0].source.url = 'javascript:alert(1)';
    const unsafeRes = validateEditionForPublish(unsafeUrl, [], NOW);
    assert.equal(unsafeRes.ok, false);
    if (!unsafeRes.ok) assert.equal(unsafeRes.code, 'INVALID_SOURCE');

    const unverified = buildValidDraftEdition('2026-12-28');
    unverified.stories[1].source.isVerifiedExternal = false;
    assert.equal(validateEditionForPublish(unverified, [], NOW).ok, false);

    const dupUrl = buildValidDraftEdition('2026-12-28');
    dupUrl.stories[2].source.url = dupUrl.stories[0].source.url;
    const dupUrlRes = validateEditionForPublish(dupUrl, [], NOW);
    assert.equal(dupUrlRes.ok, false);
    if (!dupUrlRes.ok) assert.equal(dupUrlRes.code, 'DUPLICATE_STORY_URL');

    const twoStories = { ...valid, stories: valid.stories.slice(0, 2) };
    assert.equal(validateEditionForPublish(twoStories, [], NOW).ok, false);

    const badQuiz = buildValidDraftEdition('2026-12-28');
    badQuiz.quiz[0].correctIndex = 5;
    assert.equal(validateEditionForPublish(badQuiz, [], NOW).ok, false);
  });

  it('builds strict Firestore payloads without undefined/extra keys and parses/sorts published docs', () => {
    const draft = buildValidDraftEdition('2026-12-28');
    const firestorePayload = buildFirestoreEditionPayload(
      draft,
      'admin-uid-123',
      '2026-12-28T13:00:00.000Z'
    );

    assert.equal(firestorePayload.id, '2026-12-28');
    assert.equal(firestorePayload.isoDate, '2026-12-28');
    assert.equal(firestorePayload.status, 'published');
    assert.equal(firestorePayload.publishedBy, 'admin-uid-123');
    assert.equal('isCurrent' in firestorePayload, false);

    const stories = firestorePayload.stories as Array<Record<string, unknown>>;
    assert.equal('imageUrl' in stories[0], false);
    assert.equal('figureCaption' in stories[0], false);
    for (const key of Object.keys(firestorePayload)) {
      assert.notEqual(firestorePayload[key], undefined, `Unexpected undefined field: ${key}`);
    }

    const parsed = parseSharedEditionDocument(firestorePayload);
    assert.ok(parsed);
    assert.equal(parsed.id, '2026-12-28');
    assert.equal(parsed.status, 'published');

    // Rejects draft or tampered Firestore docs
    assert.equal(parseSharedEditionDocument({ ...firestorePayload, status: 'draft' }), null);
    assert.equal(parseSharedEditionDocument({ ...firestorePayload, isoDate: '2026-12-27' }), null);

    const older = parseSharedEditionDocument(
      buildFirestoreEditionPayload(buildValidDraftEdition('2026-12-26'), 'admin-uid-123', '2026-12-26T13:00:00.000Z')
    );
    assert.ok(older);
    const sorted = sortPublishedEditionsDesc([older, parsed]);
    assert.deepEqual(sorted.map((e) => e.id), ['2026-12-28', '2026-12-26']);
  });

  it('maps generation API payload into a canonical UTC YYYY-MM-DD unpublished draft', () => {
    const draft = mapGeneratedResponseToDraftEdition({
      edition: {
        stories: [
          {
            category: 'AI',
            headline: 'Headline A',
            originalHeadline: 'Orig A',
            readingTimeMinutes: 2,
            summary: 'Summary A',
            whyItMatters: 'Matters A',
            whatCanWeLearn: 'Learn A',
            publisher: 'TechCrunch',
            sourceUrl: 'https://techcrunch.com/a',
            sourcePublishedAt: '2026-12-28T06:00:00.000Z',
          },
          {
            category: 'Security',
            headline: 'Headline B',
            originalHeadline: 'Orig B',
            readingTimeMinutes: 2,
            summary: 'Summary B',
            whyItMatters: 'Matters B',
            whatCanWeLearn: 'Learn B',
            publisher: 'BBC News',
            sourceUrl: 'https://www.bbc.com/b',
            sourcePublishedAt: '2026-12-28T05:00:00.000Z',
          },
          {
            category: 'Robotics',
            headline: 'Headline C',
            originalHeadline: 'Orig C',
            readingTimeMinutes: 2,
            summary: 'Summary C',
            whyItMatters: 'Matters C',
            whatCanWeLearn: 'Learn C',
            publisher: 'The Guardian',
            sourceUrl: 'https://www.theguardian.com/c',
            sourcePublishedAt: '2026-12-28T04:00:00.000Z',
          },
        ],
        learningTopic: buildValidDraftEdition().learningTopic,
        wordOfTheDay: buildValidDraftEdition().wordOfTheDay,
        didYouKnow: buildValidDraftEdition().didYouKnow,
        quiz: buildValidDraftEdition().quiz.map((q) => ({
          prompt: q.prompt,
          options: q.options,
          correctIndex: q.correctIndex,
          explanation: q.explanation,
          sourceSection: q.sourceSection,
        })),
      },
      generatedAt: '2026-12-28T15:30:00.000Z',
      model: 'gemini-helium',
      sourcesSummary: [],
      collectedCount: 12,
      duplicatesRemoved: 1,
    }, 2);

    assert.equal(draft.id, '2026-12-28');
    assert.equal(draft.isoDate, '2026-12-28');
    assert.equal(draft.status, 'draft');
    assert.equal(draft.issueNumber, '002');
    assert.ok(
      draft.totalReadMinutes >= 8 && draft.totalReadMinutes <= 10,
      `Expected 8-10 min reading duration, got ${draft.totalReadMinutes}`
    );
  });

  it('uses Asia/Kolkata (IST) for draft date keys, date labels, and publish future-date checks across UTC midnight', () => {
    const rolloverUtcIso = '2026-12-31T19:00:00.000Z'; // 2027-01-01 00:30 IST (Friday)
    const rolloverNowMs = Date.parse(rolloverUtcIso);
    const draft = mapGeneratedResponseToDraftEdition({
      edition: {
        stories: buildValidDraftEdition('2027-01-01').stories.map((s) => ({
          category: s.category,
          headline: s.headline,
          originalHeadline: s.originalHeadline ?? s.headline,
          readingTimeMinutes: s.readingTimeMinutes,
          summary: s.summary,
          whyItMatters: s.whyItMatters,
          whatCanWeLearn: s.whatCanWeLearn ?? '',
          publisher: s.source.publication,
          sourceUrl: s.source.url ?? '',
          sourcePublishedAt: s.source.publishedAt ?? null,
        })),
        learningTopic: buildValidDraftEdition('2027-01-01').learningTopic,
        wordOfTheDay: buildValidDraftEdition('2027-01-01').wordOfTheDay,
        didYouKnow: buildValidDraftEdition('2027-01-01').didYouKnow,
        quiz: buildValidDraftEdition('2027-01-01').quiz.map((q) => ({
          prompt: q.prompt,
          options: q.options,
          correctIndex: q.correctIndex,
          explanation: q.explanation,
          sourceSection: q.sourceSection,
        })),
      },
      generatedAt: rolloverUtcIso,
      model: 'gemini-helium',
      sourcesSummary: [],
      collectedCount: 9,
      duplicatesRemoved: 0,
    }, 3);

    assert.equal(draft.id, '2027-01-01');
    assert.equal(draft.isoDate, '2027-01-01');
    assert.equal(draft.dateLabel, 'January 1, 2027');
    assert.equal(draft.dayOfWeek, 'Friday');

    // validateEditionForPublish accepts current IST date during UTC rollover and rejects tomorrow IST
    assert.equal(validateEditionForPublish(draft, [], rolloverNowMs).ok, true);
    const futureIst = validateEditionForPublish(buildValidDraftEdition('2027-01-02'), [], rolloverNowMs);
    assert.equal(futureIst.ok, false);
    if (!futureIst.ok) assert.equal(futureIst.code, 'FUTURE_EDITION_DATE');
  });
});

describe('POST /api/editions/verify-publish authorization & duplicate prevention', () => {
  const activeServers: Server[] = [];

  afterEach(async () => {
    while (activeServers.length > 0) {
      const srv = activeServers.pop()!;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it('protects verify-publish with ADMIN_API_KEY and enforces schema and duplicate checks', async () => {
    const draft = buildValidDraftEdition('2026-12-28');

    const unconfigured = await startTestServer({ isProduction: true, adminApiKey: '' });
    activeServers.push(unconfigured.server);
    const r503 = await fetch(`${unconfigured.baseUrl}/api/editions/verify-publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test' },
      body: JSON.stringify({ edition: draft }),
    });
    assert.equal(r503.status, 503);

    const configured = await startTestServer({
      isProduction: true,
      adminApiKey: 'publish-secret-key',
      generationRateLimitMax: 10,
    });
    activeServers.push(configured.server);

    const rAnon = await fetch(`${configured.baseUrl}/api/editions/verify-publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ edition: draft }),
    });
    assert.equal(rAnon.status, 401);

    const rWrong = await fetch(`${configured.baseUrl}/api/editions/verify-publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer wrong' },
      body: JSON.stringify({ edition: draft }),
    });
    assert.equal(rWrong.status, 401);

    const rDup = await fetch(`${configured.baseUrl}/api/editions/verify-publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer publish-secret-key' },
      body: JSON.stringify({ edition: draft, existingDates: ['2026-12-28'] }),
    });
    assert.equal(rDup.status, 409);

    const rBad = await fetch(`${configured.baseUrl}/api/editions/verify-publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer publish-secret-key' },
      body: JSON.stringify({ edition: { ...draft, stories: [] }, existingDates: [] }),
    });
    assert.equal(rBad.status, 400);

    const rOk = await fetch(`${configured.baseUrl}/api/editions/verify-publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer publish-secret-key' },
      body: JSON.stringify({ edition: draft, existingDates: ['2026-12-27'] }),
    });
    assert.equal(rOk.status, 200);
    const body = (await rOk.json()) as { ok: boolean; edition: { status: string; id: string } };
    assert.equal(body.ok, true);
    assert.equal(body.edition.status, 'published');
    assert.equal(body.edition.id, '2026-12-28');
  });
});

describe('ArchiveView admin-only removal visibility', () => {
  it('hides delete controls from public visitors and shows them only to verified admin', () => {
    const published: Edition = {
      ...buildValidDraftEdition('2026-12-28'),
      status: 'published',
      sampleLabel: 'Official Published Edition',
    };

    const publicHtml = renderToStaticMarkup(
      React.createElement(ArchiveView, {
        editions: [published, ...SAMPLE_EDITIONS],
        activeEditionId: published.id,
        readEditionIds: [],
        savedStories: [],
        quizResults: {},
        onSelectEdition: () => {},
        onRemoveSavedStory: () => {},
        onDeleteGeneratedEdition: () => {},
      })
    );
    assert.ok(publicHtml.includes('Official Published Edition'));
    assert.ok(publicHtml.includes('Fictional Sample'));
    assert.ok(!publicHtml.includes('>Remove<'));

    const adminHtml = renderToStaticMarkup(
      React.createElement(ArchiveView, {
        editions: [published, ...SAMPLE_EDITIONS],
        activeEditionId: published.id,
        readEditionIds: [],
        savedStories: [],
        quizResults: {},
        canDeleteGenerated: true,
        onSelectEdition: () => {},
        onRemoveSavedStory: () => {},
        onDeleteGeneratedEdition: () => {},
      })
    );
    assert.ok(adminHtml.includes('>Remove<'));
  });
});

describe('BriefingSection IST-only publication timestamps', () => {
  it('renders original UTC ISO story timestamps strictly in IST for readers while preserving UTC in source data', () => {
    const edition = buildValidDraftEdition('2026-12-31');
    // 2026-12-31T01:30:00.000Z = Dec 31, 2026, 07:00 IST
    edition.stories[0].source.publishedAt = '2026-12-31T01:30:00.000Z';
    edition.stories[1].source.publishedAt = '2026-12-31T19:15:00.000Z'; // Jan 1, 2027, 00:45 IST
    edition.stories[2].source.publishedAt = '2026-12-30T20:00:00.000Z'; // Dec 31, 2026, 01:30 IST

    const html = renderToStaticMarkup(
      React.createElement(BriefingSection, {
        editionType: 'generated',
        editionGeneratedAt: '2027-01-01T00:00:00.000Z',
        stories: edition.stories,
        savedStories: [],
        onToggleSaveStory: () => {},
        onInspectSource: () => {},
      })
    );

    assert.ok(html.includes('Dec 31, 2026, 07:00 IST'));
    assert.ok(html.includes('Jan 1, 2027, 00:45 IST'));
    assert.ok(html.includes('Dec 31, 2026, 01:30 IST'));
    assert.ok(!html.includes(' UTC'));
    // Stored source data remains original UTC ISO string
    assert.equal(edition.stories[0].source.publishedAt, '2026-12-31T01:30:00.000Z');
  });
});
