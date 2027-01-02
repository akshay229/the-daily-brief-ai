import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { Server } from 'node:http';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { buildApp } from '../server.ts';
import { DEFAULT_GEMINI_MODEL, GenerationError } from '../server/generator.ts';
import { GitHubDraftStore, validateRepoSlug } from '../server/githubDraftStore.ts';
import { executeMorningDraftCli } from '../server/runMorningDraft.ts';
import {
  DraftStorageError,
  MORNING_DRAFT_SCHEDULE,
  getScheduledIstDateKey,
  resolveDraftTriggerFromEnv,
  sanitizePipelineCounts,
  sanitizeQualitySkippedReasons,
} from '../server/scheduler.ts';
import {
  ADMIN_EMAIL,
  authorizeSchedulerRequest,
  verifyFirebaseAdminIdToken,
} from '../server/security.ts';
import type { CollectedArticle } from '../server/types.ts';
import { PendingDraftNotice } from '../src/components/PendingDraftNotice.tsx';
import {
  mapStoredMorningDraftToDraftEdition,
  type StoredMorningDraftPayload,
} from '../src/utils/scheduledDraft.ts';

const TEST_REPO = 'acme-news/daily-brief-ai-drafts';
const TEST_GH_TOKEN = 'github_pat_TEST_SECRET_TOKEN_987654321';
const FIXED_NOW_MS = Date.parse('2026-12-31T01:30:00.000Z'); // 2026-12-31 07:00 IST
const FIXED_IST_DATE = '2026-12-31';

interface MockGitHubFile {
  content: string; // raw UTF-8 text
  sha: string;
}

/**
 * Realistic in-memory GitHub Contents API mock enforcing:
 * - Bearer token auth check (401 on wrong token)
 * - Create-only semantics (422 if PUT lacks `sha` and file already exists)
 * - Optimistic concurrency (`sha` mismatch -> 409)
 * - Directory listing on `GET /contents/drafts`
 * - Optional injected failure hook for partial-publication / outage testing
 */
function createMockGitHubRepo(options?: {
  expectedToken?: string;
  expectedRepo?: string;
  isPrivate?: boolean;
}) {
  const expectedToken = options?.expectedToken ?? TEST_GH_TOKEN;
  const expectedRepo = options?.expectedRepo ?? TEST_REPO;
  const isPrivate = options?.isPrivate ?? true;
  const files = new Map<string, MockGitHubFile>();
  let shaCounter = 1;
  let failureHook: ((method: string, filePath: string) => Response | Error | null) | null = null;
  const recordedPutBodies: Array<{ path: string; hadSha: boolean; status?: string }> = [];

  const nextSha = () => `mocksha-${String(shaCounter++).padStart(4, '0')}`;

  const fetchFn: typeof fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const authHeader = headers.Authorization ?? headers.authorization ?? '';

    if (authHeader !== `Bearer ${expectedToken}`) {
      return new Response(JSON.stringify({ message: 'Bad credentials' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const repoMetaMatch = url.pathname.match(/^\/repos\/([^/]+\/[^/]+)$/);
    if (repoMetaMatch) {
      const repoSlug = decodeURIComponent(repoMetaMatch[1]);
      if (repoSlug !== expectedRepo) {
        return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
      }
      return new Response(JSON.stringify({ full_name: expectedRepo, private: isPrivate }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const contentsPrefix = `/repos/${expectedRepo.split('/').map(encodeURIComponent).join('/')}/contents/`;
    if (!url.pathname.startsWith(contentsPrefix)) {
      return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
    }
    const filePath = url.pathname
      .slice(contentsPrefix.length)
      .split('/')
      .map(decodeURIComponent)
      .join('/');

    if (failureHook) {
      const forced = failureHook(method, filePath);
      if (forced instanceof Error) throw forced;
      if (forced instanceof Response) return forced;
    }

    if (method === 'GET') {
      if (filePath === 'drafts') {
        const entries = Array.from(files.keys())
          .filter((p) => p.startsWith('drafts/') && p.endsWith('.json'))
          .map((p) => ({
            type: 'file',
            name: p.slice('drafts/'.length),
            path: p,
            sha: files.get(p)!.sha,
          }));
        if (entries.length === 0) {
          return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
        }
        return new Response(JSON.stringify(entries), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      const file = files.get(filePath);
      if (!file) {
        return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
      }
      return new Response(
        JSON.stringify({
          name: filePath.split('/').pop(),
          path: filePath,
          sha: file.sha,
          encoding: 'base64',
          content: Buffer.from(file.content, 'utf8').toString('base64'),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (method === 'PUT') {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        content?: string;
        sha?: string;
        message?: string;
      };
      const decoded = Buffer.from(String(body.content ?? ''), 'base64').toString('utf8');
      let parsedStatus: string | undefined;
      try {
        const obj = JSON.parse(decoded) as { status?: unknown };
        if (typeof obj.status === 'string') parsedStatus = obj.status;
      } catch {
        // non-json content
      }
      recordedPutBodies.push({ path: filePath, hadSha: Boolean(body.sha), status: parsedStatus });

      const existing = files.get(filePath);
      if (existing && !body.sha) {
        // Atomic GitHub create-only rejection when file exists and `sha` is omitted
        return new Response(
          JSON.stringify({ message: 'Invalid request. "sha" wasn\'t supplied.' }),
          { status: 422, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (existing && body.sha && existing.sha !== body.sha) {
        return new Response(JSON.stringify({ message: 'Conflict' }), { status: 409 });
      }
      const sha = nextSha();
      files.set(filePath, { content: decoded, sha });
      return new Response(
        JSON.stringify({ content: { path: filePath, sha } }),
        { status: existing ? 200 : 201, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ message: 'Method Not Allowed' }), { status: 405 });
  }) as typeof fetch;

  return {
    files,
    recordedPutBodies,
    fetchFn,
    setFailureHook(fn: typeof failureHook) {
      failureHook = fn;
    },
    readParsed<T>(filePath: string): T | null {
      const file = files.get(filePath);
      return file ? (JSON.parse(file.content) as T) : null;
    },
    createStore(overrides?: { token?: string; repo?: string }) {
      return new GitHubDraftStore({
        token: overrides && 'token' in overrides ? overrides.token : TEST_GH_TOKEN,
        repo: overrides && 'repo' in overrides ? overrides.repo : TEST_REPO,
        fetchFn,
      });
    },
  };
}

function makeFreshArticles(referenceMs = FIXED_NOW_MS): CollectedArticle[] {
  const isoAgo = (hours: number) => new Date(referenceMs - hours * 3600_000).toISOString();
  return [
    {
      id: 'sched-1',
      sourceId: 'npr-tech',
      publisher: 'NPR',
      sourceName: 'NPR — Technology',
      category: 'Technology & Society',
      headline: 'Hospitals adopt AI triage software for emergency intake teams',
      description: 'Clinicians deploy machine learning software to speed emergency care triage.',
      url: 'https://www.npr.org/2026/12/31/ai-triage',
      canonicalUrl: 'https://www.npr.org/2026/12/31/ai-triage',
      publishedAt: isoAgo(3),
    },
    {
      id: 'sched-2',
      sourceId: 'bbc-tech',
      publisher: 'BBC News',
      sourceName: 'BBC News — Technology',
      category: 'Cybersecurity',
      headline: 'Major banks patch critical AI authentication security vulnerability',
      description: 'Security engineers released urgent software patches blocking remote breaches.',
      url: 'https://www.bbc.com/news/ai-auth-patch',
      canonicalUrl: 'https://www.bbc.com/news/ai-auth-patch',
      publishedAt: isoAgo(6),
    },
    {
      id: 'sched-3',
      sourceId: 'techcrunch-ai',
      publisher: 'TechCrunch',
      sourceName: 'TechCrunch — Artificial Intelligence',
      category: 'Artificial Intelligence',
      headline: 'Open research coalition releases benchmark dataset for AI safety testing',
      description: 'New transparent evaluations measure factual accuracy and cybersecurity risks.',
      url: 'https://techcrunch.com/2026/12/31/ai-safety-benchmark',
      canonicalUrl: 'https://techcrunch.com/2026/12/31/ai-safety-benchmark',
      publishedAt: isoAgo(9),
    },
  ];
}

function makeStale30hArticles(referenceMs = FIXED_NOW_MS): CollectedArticle[] {
  return makeFreshArticles(referenceMs).map((a, idx) => ({
    ...a,
    id: `stale-${idx + 1}`,
    publishedAt: new Date(referenceMs - (30 + idx) * 3600_000).toISOString(),
  }));
}

function makeGeneratedResult(articles: CollectedArticle[], nowMs = FIXED_NOW_MS) {
  return {
    edition: {
      stories: articles.map((a) => ({
        category: a.category,
        headline: a.headline,
        originalHeadline: a.headline,
        readingTimeMinutes: 2,
        summary: `${a.description} Original reporting verified within 24 hours.`,
        whyItMatters: 'Demonstrates practical real-world AI and security impact.',
        whatCanWeLearn: 'Clear standards and audits improve public trust in AI systems.',
        publisher: a.publisher,
        sourceUrl: a.url,
        sourcePublishedAt: a.publishedAt,
      })),
      learningTopic: {
        category: 'AI Literacy',
        readingTimeMinutes: 2,
        title: 'How Evaluation Benchmarks Work',
        subtitle: 'Measuring model reliability before real-world rollout',
        explanation: 'Benchmarks test AI systems on repeatable tasks to surface failure modes.',
        realWorldExample: 'Safety teams compare models on standardized cybersecurity test suites.',
        keyTakeaway: 'Independent evaluations matter more than headline demo claims.',
      },
      wordOfTheDay: {
        word: 'Triage',
        pronunciation: '/ˈtriː.ɑːʒ/',
        partOfSpeech: 'Noun',
        etymology: 'From French trier, meaning to sort.',
        meaning: 'Prioritizing tasks or cases by urgency and impact.',
        exampleSentence: 'Security teams triage critical alerts before minor warnings.',
      },
      didYouKnow: {
        title: 'IST and UTC Offset',
        fact: 'India Standard Time runs exactly 5 hours and 30 minutes ahead of UTC.',
        explanation: 'A 01:30 UTC daily schedule therefore lands at 07:00 AM IST year-round.',
      },
      quiz: [
        {
          prompt: 'Which timeframe is required for scheduled morning drafts?',
          options: ['Last 24 hours', 'Last 48 hours', 'Last 7 days'],
          correctIndex: 0,
          explanation: 'Scheduled drafts strictly enforce the 24-hour freshness window.',
          sourceSection: 'Editorial Standards',
        },
        {
          prompt: 'Who must approve publication of a morning draft?',
          options: ['The administrator', 'The RSS feed', 'An automatic timer'],
          correctIndex: 0,
          explanation: 'Phase 3A never auto-publishes; human review is required.',
          sourceSection: 'Publishing Workflow',
        },
        {
          prompt: 'What time in UTC matches 7:00 AM IST?',
          options: ['01:30 UTC', '02:30 UTC', '07:00 UTC'],
          correctIndex: 0,
          explanation: '07:00 IST minus 05:30 equals 01:30 UTC.',
          sourceSection: 'Did You Know',
        },
      ],
    },
    generatedAt: new Date(nowMs).toISOString(),
    model: DEFAULT_GEMINI_MODEL,
    freshnessWindowHours: 24 as const,
    usedFallbackFreshness: false,
    sourcesSummary: [
      { publisher: 'NPR', name: 'NPR — Technology', succeeded: true, itemCount: 1 },
      { publisher: 'BBC News', name: 'BBC News — Technology', succeeded: true, itemCount: 1 },
      { publisher: 'TechCrunch', name: 'TechCrunch — Artificial Intelligence', succeeded: true, itemCount: 1 },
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

function createSignedJwt(
  claims: Record<string, unknown>,
  privateKey: crypto.KeyObject,
  kid = 'test-kid-1'
): string {
  const headerB64 = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })).toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${headerB64}.${payloadB64}`), privateKey);
  return `${headerB64}.${payloadB64}.${sig.toString('base64url')}`;
}

describe('Phase 3A: Schedule config, IST date keys & auth verification', () => {
  it('computes accurate IST edition dates including midnight UTC rollover', () => {
    assert.equal(getScheduledIstDateKey(Date.parse('2026-12-31T01:30:00.000Z')), '2026-12-31');
    // 19:00 UTC Dec 30 = 00:30 IST Dec 31
    assert.equal(getScheduledIstDateKey(Date.parse('2026-12-30T19:00:00.000Z')), '2026-12-31');
    // 18:29 UTC Dec 30 = 23:59 IST Dec 30
    assert.equal(getScheduledIstDateKey(Date.parse('2026-12-30T18:29:00.000Z')), '2026-12-30');
    assert.equal(MORNING_DRAFT_SCHEDULE.cronUtc, '30 1 * * *');
    assert.equal(MORNING_DRAFT_SCHEDULE.editionTimezone, 'Asia/Kolkata');
    assert.equal(MORNING_DRAFT_SCHEDULE.autoPublish, false);
  });

  it('validates owner/repo slug format strictly', () => {
    assert.deepEqual(validateRepoSlug('acme-news/daily-brief-ai-drafts'), {
      owner: 'acme-news',
      repo: 'daily-brief-ai-drafts',
    });
    assert.equal(validateRepoSlug('https://github.com/acme/repo'), null);
    assert.equal(validateRepoSlug('acme/../other'), null);
    assert.equal(validateRepoSlug('just-a-repo'), null);
    assert.equal(validateRepoSlug('acme/repo/extra'), null);
  });

  it('fails closed on missing/invalid SCHEDULER_SECRET and verifies Firebase admin ID tokens', async () => {
    assert.equal(authorizeSchedulerRequest({}, '').ok, false);
    assert.equal(authorizeSchedulerRequest({ authorization: 'Bearer bad' }, 'good').ok, false);
    assert.equal(authorizeSchedulerRequest({ authorization: 'Bearer good' }, 'good').ok, true);

    const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const nowSec = Math.floor(FIXED_NOW_MS / 1000);
    const certs = { 'test-kid-1': publicPem };

    const adminToken = createSignedJwt(
      {
        aud: 'test-project',
        iss: 'https://securetoken.google.com/test-project',
        sub: 'admin-uid',
        email: ADMIN_EMAIL,
        email_verified: true,
        iat: nowSec - 60,
        exp: nowSec + 3600,
      },
      privateKey
    );
    assert.equal(
      (
        await verifyFirebaseAdminIdToken(adminToken, {
          projectId: 'test-project',
          nowMs: FIXED_NOW_MS,
          getCertsFn: async () => certs,
        })
      ).ok,
      true
    );

    const visitorToken = createSignedJwt(
      {
        aud: 'test-project',
        iss: 'https://securetoken.google.com/test-project',
        sub: 'visitor-uid',
        email: 'reader@example.com',
        email_verified: true,
        iat: nowSec - 60,
        exp: nowSec + 3600,
      },
      privateKey
    );
    const forbidden = await verifyFirebaseAdminIdToken(visitorToken, {
      projectId: 'test-project',
      nowMs: FIXED_NOW_MS,
      getCertsFn: async () => certs,
    });
    assert.equal(forbidden.ok, false);
    if (!forbidden.ok) assert.equal(forbidden.statusCode, 403);
  });
});

describe('Phase 3A: Private GitHub repository draft storage', () => {
  const activeServers: Server[] = [];

  afterEach(async () => {
    while (activeServers.length > 0) {
      const srv = activeServers.pop()!;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it('creates draft at drafts/YYYY-MM-DD.json (IST), prevents duplicates with create-only PUT, persists across restarts, and hides from visitors', async () => {
    const gh = createMockGitHubRepo();
    let collectCalls = 0;
    const articles = makeFreshArticles();

    const stubCollect = async () => {
      collectCalls += 1;
      return {
        articles,
        diagnostics: [{ sourceId: 'npr-tech', publisher: 'NPR', name: 'NPR — Technology', succeeded: true, itemCount: 3 }],
        duplicatesRemoved: 0,
      };
    };
    const stubGenerate = async (selected: CollectedArticle[]) => makeGeneratedResult(selected);
    const verifyTokenStub = async (token: string) => {
      if (token === 'admin.jwt.token') return { ok: true as const, email: ADMIN_EMAIL, uid: 'admin-uid-1' };
      if (token === 'reader.jwt.token') {
        return { ok: false as const, statusCode: 403 as const, code: 'FORBIDDEN' as const, error: 'Forbidden' };
      }
      return { ok: false as const, statusCode: 401 as const, code: 'UNAUTHORIZED' as const, error: 'Unauthorized' };
    };

    const srv1 = await startTestServer({
      adminApiKey: 'admin-secret-key',
      schedulerSecret: 'scheduler-secret-key',
      draftStore: gh.createStore(),
      nowFn: () => FIXED_NOW_MS,
      verifyIdTokenFn: verifyTokenStub,
      collectNewsFn: stubCollect,
      generateEditionFn: stubGenerate,
    });
    activeServers.push(srv1.server);

    // Create draft
    const createRes = await fetch(`${srv1.baseUrl}/api/scheduled/morning-draft`, {
      method: 'POST',
      headers: { Authorization: 'Bearer scheduler-secret-key' },
    });
    assert.equal(createRes.status, 201);
    const createBody = (await createRes.json()) as {
      dateKey: string;
      timezone: string;
      status: string;
      autoPublished: boolean;
    };
    assert.equal(createBody.dateKey, FIXED_IST_DATE);
    assert.equal(createBody.timezone, 'Asia/Kolkata');
    assert.equal(createBody.status, 'draft');
    assert.equal(createBody.autoPublished, false);

    // Confirm create-only write (no `sha`) at drafts/2026-12-31.json with complete edition metadata
    const draftPut = gh.recordedPutBodies.find((p) => p.path === `drafts/${FIXED_IST_DATE}.json`);
    assert.ok(draftPut);
    assert.equal(draftPut.hadSha, false);

    const saved = gh.readParsed<StoredMorningDraftPayload>(`drafts/${FIXED_IST_DATE}.json`);
    assert.ok(saved);
    assert.equal(saved.status, 'draft');
    assert.equal(saved.dateKey, FIXED_IST_DATE);
    assert.equal(saved.timezone, 'Asia/Kolkata');
    assert.ok(saved.createdAt);
    assert.equal(saved.edition.stories.length, 3);
    assert.equal(saved.edition.quiz.length, 3);

    // Retry skips without calling RSS again
    const retryRes = await fetch(`${srv1.baseUrl}/api/scheduled/morning-draft`, {
      method: 'POST',
      headers: { Authorization: 'Bearer scheduler-secret-key' },
    });
    assert.equal(retryRes.status, 200);
    const retryBody = (await retryRes.json()) as { skipped: boolean; code: string };
    assert.equal(retryBody.skipped, true);
    assert.equal(retryBody.code, 'DRAFT_ALREADY_PENDING');
    assert.equal(collectCalls, 1);

    // Direct concurrent create-only collision on GitHub returns DRAFT_ALREADY_EXISTS (never overwrites!)
    const directStore = gh.createStore();
    await assert.rejects(
      () => directStore.saveGeneratedDraft(FIXED_IST_DATE, { ok: true, ...makeGeneratedResult(articles), collectedCount: 3, duplicatesRemoved: 0, historySkippedCount: 0, offTopicSkippedCount: 0, lowValueSkippedCount: 0, qualitySkippedReasons: {}, eventsMergedCount: 0 }),
      (err: unknown) => err instanceof DraftStorageError && err.code === 'DRAFT_ALREADY_EXISTS'
    );

    // Simulate full server restart with fresh GitHubDraftStore instance pointing at same repo
    await new Promise<void>((resolve) => srv1.server.close(() => resolve()));
    activeServers.pop();

    const srv2 = await startTestServer({
      adminApiKey: 'admin-secret-key',
      schedulerSecret: 'scheduler-secret-key',
      draftStore: gh.createStore(),
      nowFn: () => FIXED_NOW_MS,
      verifyIdTokenFn: verifyTokenStub,
      collectNewsFn: stubCollect,
      generateEditionFn: stubGenerate,
    });
    activeServers.push(srv2.server);

    // Visitors & non-admin accounts strictly blocked
    assert.equal((await fetch(`${srv2.baseUrl}/api/scheduled/draft`)).status, 401);
    assert.equal((await fetch(`${srv2.baseUrl}/api/scheduled/status`)).status, 401);
    assert.equal(
      (
        await fetch(`${srv2.baseUrl}/api/scheduled/draft`, {
          headers: { Authorization: 'Bearer reader.jwt.token' },
        })
      ).status,
      403
    );

    // Admin retrieves draft after restart & no GitHub token leaks anywhere in response
    const statusText = await (
      await fetch(`${srv2.baseUrl}/api/scheduled/status`, {
        headers: { Authorization: 'Bearer admin.jwt.token' },
      })
    ).text();
    assert.ok(!statusText.includes(TEST_GH_TOKEN));
    assert.ok(!statusText.includes('scheduler-secret-key'));
    const statusObj = JSON.parse(statusText) as {
      hasPendingDraft: boolean;
      storage: { mode: string; configured: boolean };
    };
    assert.equal(statusObj.hasPendingDraft, true);
    assert.equal(statusObj.storage.mode, 'github-private-repo');
    assert.equal(statusObj.storage.configured, true);

    const draftRes = await fetch(`${srv2.baseUrl}/api/scheduled/draft`, {
      headers: { Authorization: 'Bearer admin.jwt.token' },
    });
    const draftJsonText = await draftRes.text();
    assert.ok(!draftJsonText.includes(TEST_GH_TOKEN));
    const { draft } = JSON.parse(draftJsonText) as { draft: StoredMorningDraftPayload };
    assert.equal(draft.dateKey, FIXED_IST_DATE);
    assert.equal(draft.status, 'draft');

    // Maps cleanly to valid publishable Edition payload
    const mapped = mapStoredMorningDraftToDraftEdition(draft, 2);
    const verifyRes = await fetch(`${srv2.baseUrl}/api/editions/verify-publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin-secret-key' },
      body: JSON.stringify({ edition: mapped, existingDates: ['2026-12-29'] }),
    });
    assert.equal(verifyRes.status, 200);
  });

  it('handles partial publication failure recovery idempotently and never overwrites published editions', async () => {
    const gh = createMockGitHubRepo();
    const store = gh.createStore();
    await store.saveGeneratedDraft(FIXED_IST_DATE, {
      ok: true,
      ...makeGeneratedResult(makeFreshArticles()),
      collectedCount: 3,
      duplicatesRemoved: 0,
      historySkippedCount: 0,
      offTopicSkippedCount: 0,
      lowValueSkippedCount: 0,
      qualitySkippedReasons: {},
      eventsMergedCount: 0,
    });

    const srv = await startTestServer({
      adminApiKey: 'admin-secret-key',
      schedulerSecret: 'scheduler-secret-key',
      draftStore: store,
      nowFn: () => FIXED_NOW_MS,
      collectNewsFn: async () => ({ articles: makeFreshArticles(), diagnostics: [], duplicatesRemoved: 0 }),
      generateEditionFn: async (selected) => makeGeneratedResult(selected),
    });
    activeServers.push(srv.server);

    // Simulate GitHub outage right after Firestore publish succeeded
    gh.setFailureHook((method, filePath) => {
      if (method === 'PUT' && filePath === `drafts/${FIXED_IST_DATE}.json`) {
        return new Response('Bad Gateway', { status: 502 });
      }
      return null;
    });

    const failedMark = await fetch(`${srv.baseUrl}/api/scheduled/draft/mark-published`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin-secret-key' },
      body: JSON.stringify({ dateKey: FIXED_IST_DATE }),
    });
    assert.equal(failedMark.status, 502);
    // Draft stays `draft` until sync succeeds (and UI reconciliation blocks duplicate publish)
    assert.equal(gh.readParsed<StoredMorningDraftPayload>(`drafts/${FIXED_IST_DATE}.json`)?.status, 'draft');

    // Recovery: GitHub comes back -> retrying mark-published succeeds cleanly
    gh.setFailureHook(null);
    const recoveredMark = await fetch(`${srv.baseUrl}/api/scheduled/draft/mark-published`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin-secret-key' },
      body: JSON.stringify({ dateKey: FIXED_IST_DATE }),
    });
    assert.equal(recoveredMark.status, 200);
    assert.equal(gh.readParsed<StoredMorningDraftPayload>(`drafts/${FIXED_IST_DATE}.json`)?.status, 'published');

    // Re-calling mark-published again is safely idempotent
    const secondMark = await fetch(`${srv.baseUrl}/api/scheduled/draft/mark-published`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin-secret-key' },
      body: JSON.stringify({ dateKey: FIXED_IST_DATE }),
    });
    assert.equal(secondMark.status, 200);
    const secondBody = (await secondMark.json()) as { alreadyPublished: boolean };
    assert.equal(secondBody.alreadyPublished, true);

    // Attempting to discard a published edition is strictly rejected (409)
    const discardPublished = await fetch(`${srv.baseUrl}/api/scheduled/draft/discard`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin-secret-key' },
      body: JSON.stringify({ dateKey: FIXED_IST_DATE }),
    });
    assert.equal(discardPublished.status, 409);
    assert.equal(gh.readParsed<StoredMorningDraftPayload>(`drafts/${FIXED_IST_DATE}.json`)?.status, 'published');

    // Scheduler retry never overwrites published edition
    const schedRetry = await fetch(`${srv.baseUrl}/api/scheduled/morning-draft`, {
      method: 'POST',
      headers: { Authorization: 'Bearer scheduler-secret-key' },
    });
    assert.equal(schedRetry.status, 200);
    assert.equal(((await schedRetry.json()) as { code: string }).code, 'EDITION_ALREADY_PUBLISHED');
  });

  it('discards pending draft cleanly and blocks regeneration for the same IST date', async () => {
    const gh = createMockGitHubRepo();
    let collectCalls = 0;
    const srv = await startTestServer({
      adminApiKey: 'admin-secret-key',
      schedulerSecret: 'scheduler-secret-key',
      draftStore: gh.createStore(),
      nowFn: () => FIXED_NOW_MS,
      collectNewsFn: async () => {
        collectCalls += 1;
        return {
          articles: makeFreshArticles(),
          diagnostics: [{ sourceId: 'npr-tech', publisher: 'NPR', name: 'NPR — Technology', succeeded: true, itemCount: 3 }],
          duplicatesRemoved: 0,
        };
      },
      generateEditionFn: async (selected) => makeGeneratedResult(selected),
    });
    activeServers.push(srv.server);

    const created = await fetch(`${srv.baseUrl}/api/scheduled/morning-draft`, {
      method: 'POST',
      headers: { Authorization: 'Bearer scheduler-secret-key' },
    });
    assert.equal(created.status, 201);

    const discarded = await fetch(`${srv.baseUrl}/api/scheduled/draft/discard`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin-secret-key' },
      body: JSON.stringify({ dateKey: FIXED_IST_DATE }),
    });
    assert.equal(discarded.status, 200);
    assert.equal(gh.readParsed<StoredMorningDraftPayload>(`drafts/${FIXED_IST_DATE}.json`)?.status, 'discarded');

    const retry = await fetch(`${srv.baseUrl}/api/scheduled/morning-draft`, {
      method: 'POST',
      headers: { Authorization: 'Bearer scheduler-secret-key' },
    });
    const retryBody = (await retry.json()) as { skipped: boolean; code: string };
    assert.equal(retryBody.skipped, true);
    assert.equal(retryBody.code, 'DRAFT_ALREADY_DISCARDED');
    assert.equal(collectCalls, 1);
  });

  it('fails clearly on missing secrets, invalid repo, expired token, rate limit, and network outages without falling back locally or leaking tokens', async () => {
    // Missing secrets -> 503
    const missingStore = new GitHubDraftStore({ token: '', repo: '' });
    const srvMissing = await startTestServer({
      adminApiKey: 'admin-secret-key',
      schedulerSecret: 'scheduler-secret-key',
      draftStore: missingStore,
      nowFn: () => FIXED_NOW_MS,
    });
    activeServers.push(srvMissing.server);

    const missingRes = await fetch(`${srvMissing.baseUrl}/api/scheduled/status`, {
      headers: { Authorization: 'Bearer admin-secret-key' },
    });
    assert.equal(missingRes.status, 503);
    assert.equal(((await missingRes.json()) as { code: string }).code, 'GITHUB_STORAGE_NOT_CONFIGURED');

    // Invalid repo slug -> 503
    const badRepoStore = new GitHubDraftStore({ token: TEST_GH_TOKEN, repo: 'https://github.com/bad/repo' });
    await assert.rejects(
      () => badRepoStore.getPendingDraft(),
      (err: unknown) =>
        err instanceof DraftStorageError &&
        err.code === 'GITHUB_REPO_INVALID' &&
        !err.message.includes(TEST_GH_TOKEN)
    );

    // Expired/invalid token -> 502 GITHUB_AUTH_FAILED without leaking token
    const gh = createMockGitHubRepo({ expectedToken: 'different-valid-token' });
    const badAuthSrv = await startTestServer({
      adminApiKey: 'admin-secret-key',
      schedulerSecret: 'scheduler-secret-key',
      draftStore: gh.createStore({ token: TEST_GH_TOKEN }),
      nowFn: () => FIXED_NOW_MS,
    });
    activeServers.push(badAuthSrv.server);

    const badAuthRes = await fetch(`${badAuthSrv.baseUrl}/api/scheduled/draft`, {
      headers: { Authorization: 'Bearer admin-secret-key' },
    });
    assert.equal(badAuthRes.status, 502);
    const badAuthText = await badAuthRes.text();
    assert.ok(!badAuthText.includes(TEST_GH_TOKEN));
    assert.equal((JSON.parse(badAuthText) as { code: string }).code, 'GITHUB_AUTH_FAILED');

    // Rate limit 403 -> 429 GITHUB_RATE_LIMITED
    const gh2 = createMockGitHubRepo();
    gh2.setFailureHook(() =>
      new Response(JSON.stringify({ message: 'API rate limit exceeded' }), {
        status: 403,
        headers: { 'x-ratelimit-remaining': '0' },
      })
    );
    await assert.rejects(
      () => gh2.createStore().getPendingDraft(),
      (err: unknown) => err instanceof DraftStorageError && err.statusCode === 429 && err.code === 'GITHUB_RATE_LIMITED'
    );

    // Network outage -> 502 GITHUB_STORAGE_UNAVAILABLE
    gh2.setFailureHook(() => new Error(`fetch failed for token ${TEST_GH_TOKEN}`));
    await assert.rejects(
      () => gh2.createStore().getPendingDraft(),
      (err: unknown) =>
        err instanceof DraftStorageError &&
        err.code === 'GITHUB_STORAGE_UNAVAILABLE' &&
        !err.message.includes(TEST_GH_TOKEN)
    );

    // Stale articles rejected strictly and failure recorded in state/status.json
    const gh3 = createMockGitHubRepo();
    const staleSrv = await startTestServer({
      adminApiKey: 'admin-secret-key',
      schedulerSecret: 'scheduler-secret-key',
      draftStore: gh3.createStore(),
      nowFn: () => FIXED_NOW_MS,
      collectNewsFn: async () => ({
        articles: makeStale30hArticles(),
        diagnostics: [{ sourceId: 'npr-tech', publisher: 'NPR', name: 'NPR — Technology', succeeded: true, itemCount: 3 }],
        duplicatesRemoved: 0,
      }),
      generateEditionFn: async (selected) => makeGeneratedResult(selected),
    });
    activeServers.push(staleSrv.server);

    const failRes = await fetch(`${staleSrv.baseUrl}/api/scheduled/morning-draft`, {
      method: 'POST',
      headers: { Authorization: 'Bearer scheduler-secret-key' },
    });
    assert.equal(failRes.status, 422);
    assert.equal(gh3.readParsed<{ latestStatus: { outcome: string; dateKey: string } }>('state/status.json')?.latestStatus.outcome, 'failed');
    assert.equal(gh3.readParsed<{ latestStatus: { dateKey: string } }>('state/status.json')?.latestStatus.dateKey, FIXED_IST_DATE);
  });
});

describe('Phase 3A: Admin-only PendingDraftNotice recovery & storage error rendering', () => {
  const baseStatus = {
    schedule: MORNING_DRAFT_SCHEDULE,
    schedulerConfigured: true,
    hasPendingDraft: true,
    pendingDraftSummary: {
      dateKey: FIXED_IST_DATE,
      timezone: 'Asia/Kolkata' as const,
      generatedAt: '2026-12-31T01:30:12.000Z',
      createdAt: '2026-12-31T01:30:12.000Z',
      scheduledForUtc: '2026-12-31T01:30:00.000Z',
      scheduledForIst: '2026-12-31 07:00 IST',
      freshnessWindowHours: 24 as const,
      storyCount: 3,
      leadHeadline: 'Hospitals adopt AI triage software',
      collectedCount: 8,
      lowValueSkippedCount: 2,
      offTopicSkippedCount: 1,
      eventsMergedCount: 1,
    },
    latestStatus: null,
    recentRuns: [],
    historyUpdatedAt: null,
    storage: { mode: 'github-private-repo' as const, configured: true, note: 'Test' },
  };

  it('hides draft notice from visitors and renders IST pending, recovery sync, and error notices for admin', () => {
    const publicHtml = renderToStaticMarkup(
      React.createElement(PendingDraftNotice, {
        isAdmin: false,
        status: baseStatus,
        storageError: 'Secret admin error',
        onReviewDraft: () => {},
        onDiscardDraft: () => {},
        onOpenManualGenerator: () => {},
      })
    );
    assert.equal(publicHtml, '');

    const pendingHtml = renderToStaticMarkup(
      React.createElement(PendingDraftNotice, {
        isAdmin: true,
        status: baseStatus,
        onReviewDraft: () => {},
        onDiscardDraft: () => {},
        onOpenManualGenerator: () => {},
      })
    );
    assert.ok(pendingHtml.includes('Pending Morning Draft'));
    assert.ok(pendingHtml.includes('(IST)'));
    assert.ok(pendingHtml.includes('Review Draft'));

    const recoveryHtml = renderToStaticMarkup(
      React.createElement(PendingDraftNotice, {
        isAdmin: true,
        status: baseStatus,
        alreadyPublishedInFirestore: true,
        onReviewDraft: () => {},
        onDiscardDraft: () => {},
        onSyncPublishedDraft: () => {},
        onOpenManualGenerator: () => {},
      })
    );
    assert.ok(recoveryHtml.includes('already published in Firestore'));
    assert.ok(recoveryHtml.includes('Sync Draft Status'));
    assert.ok(!recoveryHtml.includes('Review Draft'));

    const errorHtml = renderToStaticMarkup(
      React.createElement(PendingDraftNotice, {
        isAdmin: true,
        status: null,
        storageError: 'Private GitHub draft storage is not configured.',
        onReviewDraft: () => {},
        onDiscardDraft: () => {},
        onOpenManualGenerator: () => {},
      })
    );
    assert.ok(errorHtml.includes('Private draft storage unavailable'));
    assert.ok(errorHtml.includes('not configured'));

    // Backward compatibility: older draft summary without `trigger` renders cleanly
    const legacyStatus = {
      ...baseStatus,
      pendingDraftSummary: { ...baseStatus.pendingDraftSummary },
    };
    delete (legacyStatus.pendingDraftSummary as { trigger?: string }).trigger;
    const legacyHtml = renderToStaticMarkup(
      React.createElement(PendingDraftNotice, {
        isAdmin: true,
        status: legacyStatus,
        onReviewDraft: () => {},
        onDiscardDraft: () => {},
        onOpenManualGenerator: () => {},
      })
    );
    assert.ok(legacyHtml.includes('Origin: Stored Draft'));
    assert.ok(legacyHtml.includes('07:00 IST'));
    assert.ok(!legacyHtml.includes(' UTC'));

    // Manual workflow dispatch origin label renders distinctly
    const manualStatus = {
      ...baseStatus,
      pendingDraftSummary: {
        ...baseStatus.pendingDraftSummary,
        trigger: 'manual_dispatch' as const,
        scheduledForUtc: null,
        scheduledForIst: null,
      },
    };
    const manualHtml = renderToStaticMarkup(
      React.createElement(PendingDraftNotice, {
        isAdmin: true,
        status: manualStatus,
        onReviewDraft: () => {},
        onDiscardDraft: () => {},
        onOpenManualGenerator: () => {},
      })
    );
    assert.ok(manualHtml.includes('Origin: Manual Workflow Dispatch'));
  });
});

describe('Phase 3A: Direct morning draft CLI execution (Option C)', () => {
  const validEnv = {
    GEMINI_API_KEY: 'AIzaTEST_GEMINI_SECRET_KEY_123456',
    GITHUB_DRAFT_TOKEN: TEST_GH_TOKEN,
    GITHUB_DRAFT_REPO: TEST_REPO,
  };

  it('creates an unpublished IST draft directly using existing modules and returns exit code 0', async () => {
    const gh = createMockGitHubRepo();
    const out: string[] = [];
    const err: string[] = [];
    let collectCalls = 0;
    let generateCalls = 0;

    const exitCode = await executeMorningDraftCli({
      env: validEnv,
      draftStore: gh.createStore(),
      nowMs: FIXED_NOW_MS,
      collectNewsFn: async () => {
        collectCalls += 1;
        return {
          articles: makeFreshArticles(),
          diagnostics: [{ sourceId: 'npr-tech', publisher: 'NPR', name: 'NPR — Technology', succeeded: true, itemCount: 3 }],
          duplicatesRemoved: 0,
        };
      },
      generateEditionFn: async (selected) => {
        generateCalls += 1;
        return makeGeneratedResult(selected);
      },
      stdout: (line) => out.push(line),
      stderr: (line) => err.push(line),
    });

    assert.equal(exitCode, 0);
    assert.equal(err.length, 0);
    assert.equal(collectCalls, 1);
    assert.equal(generateCalls, 1);
    assert.ok(out.some((line) => line.includes('Morning draft created (unpublished)')));
    assert.ok(out.some((line) => line.includes(`dateKey=${FIXED_IST_DATE}`)));
    assert.ok(out.some((line) => line.includes('autoPublished=false')));

    const saved = gh.readParsed<StoredMorningDraftPayload>(`drafts/${FIXED_IST_DATE}.json`);
    assert.ok(saved);
    assert.equal(saved.status, 'draft');
    assert.equal(saved.freshnessWindowHours, 24);
    assert.equal(saved.usedFallbackFreshness, false);
    assert.equal(saved.edition.stories.length, 3);
    // Secrets never appear in logs
    const allLogs = [...out, ...err].join('\n');
    assert.ok(!allLogs.includes(validEnv.GEMINI_API_KEY));
    assert.ok(!allLogs.includes(validEnv.GITHUB_DRAFT_TOKEN));
    assert.ok(!allLogs.includes(validEnv.GITHUB_DRAFT_REPO));
  });

  it('fails fast on missing required secrets or invalid repo slug without calling RSS, Gemini, or GitHub', async () => {
    let called = false;
    const errMissing: string[] = [];
    const codeMissing = await executeMorningDraftCli({
      env: { GEMINI_API_KEY: '' },
      collectNewsFn: async () => {
        called = true;
        return { articles: [], diagnostics: [], duplicatesRemoved: 0 };
      },
      generateEditionFn: async (selected) => {
        called = true;
        return makeGeneratedResult(selected);
      },
      stderr: (line) => errMissing.push(line),
    });

    assert.equal(codeMissing, 1);
    assert.equal(called, false);
    assert.ok(errMissing.join('\n').includes('GEMINI_API_KEY'));
    assert.ok(errMissing.join('\n').includes('GITHUB_DRAFT_TOKEN'));
    assert.ok(errMissing.join('\n').includes('GITHUB_DRAFT_REPO'));

    const errBadRepo: string[] = [];
    const codeBadRepo = await executeMorningDraftCli({
      env: { ...validEnv, GITHUB_DRAFT_REPO: 'https://github.com/acme/drafts.git' },
      collectNewsFn: async () => {
        called = true;
        return { articles: [], diagnostics: [], duplicatesRemoved: 0 };
      },
      stderr: (line) => errBadRepo.push(line),
    });
    assert.equal(codeBadRepo, 1);
    assert.equal(called, false);
    assert.ok(errBadRepo.join('\n').includes('owner/repository'));
  });

  it('skips duplicate drafts cleanly with exit code 0 without regenerating', async () => {
    const gh = createMockGitHubRepo();
    let collectCalls = 0;
    const collectNewsFn = async () => {
      collectCalls += 1;
      return {
        articles: makeFreshArticles(),
        diagnostics: [{ sourceId: 'npr-tech', publisher: 'NPR', name: 'NPR — Technology', succeeded: true, itemCount: 3 }],
        duplicatesRemoved: 0,
      };
    };

    const first = await executeMorningDraftCli({
      env: validEnv,
      draftStore: gh.createStore(),
      nowMs: FIXED_NOW_MS,
      collectNewsFn,
      generateEditionFn: async (selected) => makeGeneratedResult(selected),
      stdout: () => {},
      stderr: () => {},
    });
    assert.equal(first, 0);
    assert.equal(collectCalls, 1);

    const outSecond: string[] = [];
    const second = await executeMorningDraftCli({
      env: validEnv,
      draftStore: gh.createStore(),
      nowMs: FIXED_NOW_MS,
      collectNewsFn,
      generateEditionFn: async (selected) => makeGeneratedResult(selected),
      stdout: (line) => outSecond.push(line),
      stderr: () => {},
    });
    assert.equal(second, 0);
    assert.equal(collectCalls, 1);
    assert.ok(outSecond.join('\n').includes('DRAFT_ALREADY_PENDING'));
    assert.ok(outSecond.join('\n').includes('autoPublished=false'));
  });

  it('exits non-zero on insufficient fresh articles and records failure without creating a draft', async () => {
    const gh = createMockGitHubRepo();
    const err: string[] = [];
    const exitCode = await executeMorningDraftCli({
      env: validEnv,
      draftStore: gh.createStore(),
      nowMs: FIXED_NOW_MS,
      collectNewsFn: async () => ({
        articles: makeStale30hArticles(),
        diagnostics: [{ sourceId: 'npr-tech', publisher: 'NPR', name: 'NPR — Technology', succeeded: true, itemCount: 3 }],
        duplicatesRemoved: 0,
      }),
      generateEditionFn: async (selected) => makeGeneratedResult(selected),
      stdout: () => {},
      stderr: (line) => err.push(line),
    });

    assert.equal(exitCode, 1);
    assert.equal(gh.readParsed(`drafts/${FIXED_IST_DATE}.json`), null);
    assert.ok(err.join('\n').includes('INSUFFICIENT_FRESH_ARTICLES'));
    const statusFile = gh.readParsed<{ latestStatus: { outcome: string; code: string } }>('state/status.json');
    assert.equal(statusFile?.latestStatus.outcome, 'failed');
    assert.equal(statusFile?.latestStatus.code, 'INSUFFICIENT_FRESH_ARTICLES');
  });

  it('persists sanitized qualitySkippedReasons and pipelineCounts in state/status.json and logs concise failure summaries without secrets', async () => {
    // Sanitizer rejects unsafe keys, non-finite numbers, negative values, and secret-like strings
    assert.deepEqual(
      sanitizeQualitySkippedReasons({
        below_min_impact: 2.9,
        reader_callout: 1,
        'bad-key-with-dash': 5,
        [TEST_GH_TOKEN]: 9,
        negative_count: -3,
      }),
      { below_min_impact: 2, reader_callout: 1 }
    );
    assert.deepEqual(
      sanitizePipelineCounts({
        excludedTooOldCount: 10,
        lowValueSkippedCount: 3,
        failedFeedCount: -1,
      }),
      { excludedTooOldCount: 10, lowValueSkippedCount: 3 }
    );

    const gh = createMockGitHubRepo();
    const err: string[] = [];
    const isoAgo = (h: number) => new Date(FIXED_NOW_MS - h * 3600_000).toISOString();
    const lowQualityPool: CollectedArticle[] = [
      {
        id: 'lq-1',
        sourceId: 'guardian-tech',
        publisher: 'The Guardian',
        sourceName: 'The Guardian — Technology',
        category: 'Technology',
        headline: 'The iPhone is turning 20: share your memories',
        description: 'Unveiled in 2007 with three billion sold. We would like to hear your memories.',
        url: 'https://www.theguardian.com/technology/2027/jan/01/iphone-memories',
        canonicalUrl: 'https://www.theguardian.com/technology/2027/jan/01/iphone-memories',
        publishedAt: isoAgo(3),
      },
      {
        id: 'lq-2',
        sourceId: 'mit-tech-review',
        publisher: 'MIT Technology Review',
        sourceName: 'MIT Technology Review',
        category: 'AI',
        headline: 'DeepMind publishes short neural evaluation note',
        description: 'Internal architecture latency numbers from a controlled benchmark run.',
        url: 'https://www.technologyreview.com/2027/01/01/neural-note',
        canonicalUrl: 'https://www.technologyreview.com/2027/01/01/neural-note',
        publishedAt: isoAgo(4),
      },
      {
        id: 'lq-3',
        sourceId: 'techcrunch-ai',
        publisher: 'TechCrunch',
        sourceName: 'TechCrunch — Artificial Intelligence',
        category: 'Artificial Intelligence',
        headline: 'How to turn off AI pop-ups in your editor',
        description: 'Quick guide to hide pesky sidebar buttons.',
        url: 'https://techcrunch.com/2027/01/01/how-to-turn-off-ai-popups',
        canonicalUrl: 'https://techcrunch.com/2027/01/01/how-to-turn-off-ai-popups',
        publishedAt: isoAgo(5),
      },
      {
        id: 'old-1',
        sourceId: 'bbc-tech',
        publisher: 'BBC News',
        sourceName: 'BBC News — Technology',
        category: 'Technology',
        headline: 'Old AI story from two days ago',
        description: 'Older article outside 24h window.',
        url: 'https://www.bbc.com/news/old-ai',
        canonicalUrl: 'https://www.bbc.com/news/old-ai',
        publishedAt: isoAgo(50),
      },
      {
        id: 'off-1',
        sourceId: 'npr-tech',
        publisher: 'NPR',
        sourceName: 'NPR — Technology',
        category: 'Technology',
        headline: 'Premier League football derby recap',
        description: 'Late goal decided the weekend match.',
        url: 'https://www.npr.org/2027/01/01/football-recap',
        canonicalUrl: 'https://www.npr.org/2027/01/01/football-recap',
        publishedAt: isoAgo(2),
      },
    ];

    const exitCode = await executeMorningDraftCli({
      env: validEnv,
      draftStore: gh.createStore(),
      nowMs: FIXED_NOW_MS,
      collectNewsFn: async () => ({
        articles: lowQualityPool,
        diagnostics: [
          { sourceId: 'guardian-tech', publisher: 'The Guardian', name: 'The Guardian — Technology', succeeded: true, itemCount: 1 },
          { sourceId: 'broken-feed', publisher: 'Broken', name: 'Broken Feed', succeeded: false, itemCount: 0, error: 'HTTP 503' },
        ],
        duplicatesRemoved: 0,
      }),
      generateEditionFn: async (selected) => makeGeneratedResult(selected),
      stdout: () => {},
      stderr: (line) => err.push(line),
    });

    assert.equal(exitCode, 1);
    const statusFile = gh.readParsed<{
      latestStatus: {
        outcome: string;
        code: string;
        eligibleCount?: number;
        qualitySkippedReasons?: Record<string, number>;
        pipelineCounts?: Record<string, number>;
      };
    }>('state/status.json');

    assert.equal(statusFile?.latestStatus.outcome, 'failed');
    assert.equal(statusFile?.latestStatus.code, 'INSUFFICIENT_QUALITY_ARTICLES');
    assert.equal(statusFile?.latestStatus.eligibleCount, 0);
    assert.deepEqual(statusFile?.latestStatus.qualitySkippedReasons, {
      reader_callout: 1,
      below_min_impact: 1,
      tutorial_howto: 1,
    });
    assert.deepEqual(statusFile?.latestStatus.pipelineCounts, {
      excludedTooOldCount: 1,
      excludedFutureCount: 0,
      excludedMissingDateCount: 0,
      offTopicSkippedCount: 1,
      lowValueSkippedCount: 3,
      duplicatesRemoved: 0,
      fallback48hEligibleCount: 0,
      failedFeedCount: 1,
    });

    const serializedStatus = JSON.stringify(statusFile);
    assert.ok(!serializedStatus.includes(validEnv.GEMINI_API_KEY));
    assert.ok(!serializedStatus.includes(validEnv.GITHUB_DRAFT_TOKEN));
    assert.ok(!serializedStatus.includes(validEnv.GITHUB_DRAFT_REPO));

    const errText = err.join('\n');
    assert.ok(errText.includes('INSUFFICIENT_QUALITY_ARTICLES'));
    assert.ok(errText.includes('olderThan24h=1'));
    assert.ok(errText.includes('offTopic=1'));
    assert.ok(errText.includes('lowValue=3'));
    assert.ok(errText.includes('failedFeeds=1'));
    assert.ok(errText.includes('qualitySkippedReasons={below_min_impact=1,reader_callout=1,tutorial_howto=1}'));
    assert.ok(!errText.includes(validEnv.GEMINI_API_KEY));
    assert.ok(!errText.includes(validEnv.GITHUB_DRAFT_TOKEN));
    assert.ok(!errText.includes(validEnv.GITHUB_DRAFT_REPO));
  });

  it('exits non-zero on Gemini generation failures, records status, and scrubs secrets from error logs', async () => {
    const gh = createMockGitHubRepo();
    const err: string[] = [];
    const exitCode = await executeMorningDraftCli({
      env: validEnv,
      draftStore: gh.createStore(),
      nowMs: FIXED_NOW_MS,
      collectNewsFn: async () => ({
        articles: makeFreshArticles(),
        diagnostics: [{ sourceId: 'npr-tech', publisher: 'NPR', name: 'NPR — Technology', succeeded: true, itemCount: 3 }],
        duplicatesRemoved: 0,
      }),
      generateEditionFn: async () => {
        throw new GenerationError(
          `Upstream AI call rejected key ${validEnv.GEMINI_API_KEY}`,
          502,
          'GENERATION_FAILED'
        );
      },
      stdout: () => {},
      stderr: (line) => err.push(line),
    });

    assert.equal(exitCode, 1);
    assert.equal(gh.readParsed(`drafts/${FIXED_IST_DATE}.json`), null);
    const errText = err.join('\n');
    assert.ok(errText.includes('GENERATION_FAILED'));
    assert.ok(!errText.includes(validEnv.GEMINI_API_KEY));
    assert.ok(!errText.includes(validEnv.GITHUB_DRAFT_TOKEN));
    assert.ok(errText.includes('[REDACTED]'));
    const statusFile = gh.readParsed<{ latestStatus: { outcome: string; code: string } }>('state/status.json');
    assert.equal(statusFile?.latestStatus.outcome, 'failed');
    assert.equal(statusFile?.latestStatus.code, 'GENERATION_FAILED');
  });

  it('distinguishes manual workflow_dispatch, scheduled cron, and manual CLI triggers and preserves stored IST dateKey', async () => {
    assert.equal(resolveDraftTriggerFromEnv({ GITHUB_EVENT_NAME: 'schedule' }), 'scheduled');
    assert.equal(resolveDraftTriggerFromEnv({ GITHUB_EVENT_NAME: 'workflow_dispatch' }), 'manual_dispatch');
    assert.equal(resolveDraftTriggerFromEnv({}), 'manual_cli');
    assert.equal(resolveDraftTriggerFromEnv({ DRAFT_TRIGGER: 'manual_api' }), 'manual_api');

    // Manual workflow dispatch -> trigger=manual_dispatch, scheduledForUtc/Ist=null
    const ghManual = createMockGitHubRepo();
    const outManual: string[] = [];
    const manualCode = await executeMorningDraftCli({
      env: { ...validEnv, GITHUB_EVENT_NAME: 'workflow_dispatch' },
      draftStore: ghManual.createStore(),
      nowMs: Date.parse('2026-12-31T19:00:00.000Z'), // 2027-01-01 00:30 IST
      collectNewsFn: async () => ({
        articles: makeFreshArticles(Date.parse('2026-12-31T19:00:00.000Z')),
        diagnostics: [{ sourceId: 'npr-tech', publisher: 'NPR', name: 'NPR — Technology', succeeded: true, itemCount: 3 }],
        duplicatesRemoved: 0,
      }),
      generateEditionFn: async (selected) =>
        makeGeneratedResult(selected, Date.parse('2026-12-31T19:00:00.000Z')),
      stdout: (line) => outManual.push(line),
      stderr: () => {},
    });
    assert.equal(manualCode, 0);
    assert.ok(outManual.join('\n').includes('trigger=manual_dispatch'));
    const savedManual = ghManual.readParsed<StoredMorningDraftPayload>('drafts/2027-01-01.json');
    assert.ok(savedManual);
    assert.equal(savedManual.trigger, 'manual_dispatch');
    assert.equal(savedManual.scheduledForUtc, null);
    assert.equal(savedManual.scheduledForIst, null);

    // Mapping stored draft preserves IST dateKey verbatim even when generatedAt is previous UTC day
    const mappedDraft = mapStoredMorningDraftToDraftEdition(savedManual, 1);
    assert.equal(mappedDraft.id, '2027-01-01');
    assert.equal(mappedDraft.isoDate, '2027-01-01');
    assert.equal(mappedDraft.dateLabel, 'January 1, 2027');

    // Genuine cron schedule -> trigger=scheduled with scheduledForUtc & scheduledForIst populated
    const ghCron = createMockGitHubRepo();
    const cronCode = await executeMorningDraftCli({
      env: { ...validEnv, GITHUB_EVENT_NAME: 'schedule' },
      draftStore: ghCron.createStore(),
      nowMs: FIXED_NOW_MS,
      collectNewsFn: async () => ({
        articles: makeFreshArticles(),
        diagnostics: [{ sourceId: 'npr-tech', publisher: 'NPR', name: 'NPR — Technology', succeeded: true, itemCount: 3 }],
        duplicatesRemoved: 0,
      }),
      generateEditionFn: async (selected) => makeGeneratedResult(selected),
      stdout: () => {},
      stderr: () => {},
    });
    assert.equal(cronCode, 0);
    const savedCron = ghCron.readParsed<StoredMorningDraftPayload>(`drafts/${FIXED_IST_DATE}.json`);
    assert.ok(savedCron);
    assert.equal(savedCron.trigger, 'scheduled');
    assert.equal(savedCron.scheduledForUtc, '2026-12-31T01:30:00.000Z');
    assert.equal(savedCron.scheduledForIst, '2026-12-31 07:00 IST');
  });
});

describe('Phase 3A: GitHub Actions morning draft workflow (Option C)', () => {
  it('uses Bun with frozen bun.lock, stable action versions, keeps 01:30 UTC cron commented out, prevents overlap, and protects secrets', () => {
    const workflowPath = path.resolve(process.cwd(), '.github/workflows/morning-draft.yml');
    const content = fs.readFileSync(workflowPath, 'utf8');
    const lines = content.split(/\r?\n/);

    // Manual dispatch enabled
    assert.ok(content.includes('workflow_dispatch:'));

    // Daily cron schedule must remain commented out (not active)
    assert.ok(content.includes('# schedule:'));
    assert.ok(content.includes("#   - cron: '30 1 * * *'"));
    const activeScheduleLines = lines.filter(
      (line) => !line.trim().startsWith('#') && /^\s*(schedule:|-\s*cron:)/.test(line)
    );
    assert.deepEqual(activeScheduleLines, []);

    // Least privilege & overlap prevention
    assert.ok(content.includes('contents: read'));
    assert.ok(content.includes('persist-credentials: false'));
    assert.ok(content.includes('concurrency:'));
    assert.ok(content.includes('cancel-in-progress: false'));

    // Supported action versions & Bun package manager with committed bun.lock
    assert.ok(content.includes('actions/checkout@v7'));
    assert.ok(content.includes('oven-sh/setup-bun@v2'));
    assert.ok(content.includes('actions/setup-node@v7'));
    assert.ok(content.includes('bun install --frozen-lockfile'));
    assert.ok(content.includes('bun run draft:morning'));
    assert.ok(!content.includes("cache: 'npm'"));
    assert.ok(!content.includes('npm ci'));
    assert.ok(!content.includes('npm run draft:morning'));
    assert.ok(!content.includes('curl '));

    // Required secrets via env:, never interpolated directly in run:
    // Custom secret names avoid GitHub's reserved GITHUB_ prefix while preserving server env var names.
    assert.ok(content.includes('GEMINI_API_KEY: ${{ secrets.GEMINI_API_KEY }}'));
    assert.ok(content.includes('GITHUB_DRAFT_TOKEN: ${{ secrets.DRAFT_REPO_TOKEN }}'));
    assert.ok(content.includes('GITHUB_DRAFT_REPO: ${{ secrets.DRAFT_REPO_NAME }}'));
    assert.ok(content.includes('GITHUB_EVENT_NAME: ${{ github.event_name }}'));
    assert.ok(!content.includes('secrets.GITHUB_DRAFT_TOKEN'));
    assert.ok(!content.includes('secrets.GITHUB_DRAFT_REPO'));
    assert.ok(!content.includes('secrets.DAILY_BRIEF_APP_URL'));
    assert.ok(!content.includes('secrets.SCHEDULER_SECRET'));
    assert.ok(!content.includes('run.app'));
    assert.ok(!content.includes('github_pat_'));
    assert.ok(!content.includes('ghp_'));

    const runStepIdx = content.indexOf('run: bun run draft:morning');
    assert.ok(runStepIdx > 0);
    assert.ok(!content.slice(runStepIdx).includes('${{ secrets.'));
  });
});

