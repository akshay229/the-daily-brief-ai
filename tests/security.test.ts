import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { Server } from 'node:http';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { buildApp } from '../server.ts';
import {
  DEFAULT_GEMINI_MODEL,
  GenerationError,
  resolveGeminiModel,
} from '../server/generator.ts';
import { fetchWithSafeRedirects, MAX_REDIRECT_HOPS } from '../server/rss.ts';
import {
  authorizeAdminRequest,
  extractBearerToken,
  isValidAdminApiKey,
  secureEqual,
} from '../server/security.ts';
import type { CollectedArticle } from '../server/types.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

const nowHoursAgo = (hours: number) =>
  new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();

const MOCK_AI_TECH_ARTICLES: CollectedArticle[] = [
  {
    id: 'sec-1',
    sourceId: 'npr-tech',
    publisher: 'NPR',
    sourceName: 'NPR — Technology',
    category: 'Technology & Society',
    headline: 'Hospitals adopt AI triage software to assist emergency intake teams',
    description: 'Clinicians are testing machine learning software to speed emergency room triage.',
    url: 'https://www.npr.org/2026/12/28/ai-triage',
    canonicalUrl: 'https://www.npr.org/2026/12/28/ai-triage',
    publishedAt: nowHoursAgo(2),
  },
  {
    id: 'sec-2',
    sourceId: 'bbc-tech',
    publisher: 'BBC News',
    sourceName: 'BBC News — Technology',
    category: 'Technology',
    headline: 'Browser makers patch zero-day cybersecurity flaw on mobile devices',
    description: 'Security engineers released urgent software patches to block remote attacks.',
    url: 'https://www.bbc.com/news/browser-patch',
    canonicalUrl: 'https://www.bbc.com/news/browser-patch',
    publishedAt: nowHoursAgo(4),
  },
  {
    id: 'sec-3',
    sourceId: 'techcrunch-ai',
    publisher: 'TechCrunch',
    sourceName: 'TechCrunch — Artificial Intelligence',
    category: 'Artificial Intelligence',
    headline: 'Warehouse robotics firm launches quieter autonomous pallet movers',
    description: 'New robot sensors improve safety for warehouse workers across major retail supply chain hubs.',
    url: 'https://techcrunch.com/2026/12/28/warehouse-robots',
    canonicalUrl: 'https://techcrunch.com/2026/12/28/warehouse-robots',
    publishedAt: nowHoursAgo(6),
  },
];

async function startTestServer(options: Parameters<typeof buildApp>[0]) {
  const app = buildApp(options);
  const server = await new Promise<Server>((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return { server, baseUrl };
}

describe('Admin key verification & authorization', () => {
  it('performs constant-time comparison and parses strict Bearer headers', () => {
    assert.equal(secureEqual('correct-key', 'correct-key'), true);
    assert.equal(secureEqual('correct-key', 'correct-kez'), false);
    assert.equal(secureEqual('short', 'much-longer-key'), false);

    assert.equal(extractBearerToken('Bearer abc123'), 'abc123');
    assert.equal(extractBearerToken('bearer   token_xyz  '), 'token_xyz');
    assert.equal(extractBearerToken('Basic abc123'), undefined);
    assert.equal(extractBearerToken('Bearer'), undefined);
    assert.equal(extractBearerToken('Bearer token extra'), undefined);
    assert.equal(extractBearerToken(undefined), undefined);

    assert.equal(isValidAdminApiKey('secret', 'secret'), true);
    assert.equal(isValidAdminApiKey('wrong', 'secret'), false);
    assert.equal(isValidAdminApiKey('secret', ''), false);
    assert.equal(isValidAdminApiKey('', 'secret'), false);
  });

  it('fails closed when ADMIN_API_KEY is unset and rejects invalid credentials', () => {
    const missingConfig = authorizeAdminRequest({ authorization: 'Bearer anything' }, '');
    assert.equal(missingConfig.ok, false);
    if (!missingConfig.ok) {
      assert.equal(missingConfig.statusCode, 503);
      assert.equal(missingConfig.code, 'ADMIN_KEY_NOT_CONFIGURED');
    }

    const noHeader = authorizeAdminRequest({}, 'server-secret');
    assert.equal(noHeader.ok, false);
    if (!noHeader.ok) {
      assert.equal(noHeader.statusCode, 401);
      assert.equal(noHeader.code, 'UNAUTHORIZED');
    }

    const wrongKey = authorizeAdminRequest({ authorization: 'Bearer nope' }, 'server-secret');
    assert.equal(wrongKey.ok, false);
    if (!wrongKey.ok) {
      assert.equal(wrongKey.statusCode, 401);
      assert.equal(wrongKey.code, 'UNAUTHORIZED');
    }

    const valid = authorizeAdminRequest(
      { authorization: 'Bearer server-secret' },
      'server-secret'
    );
    assert.equal(valid.ok, true);
  });
});

describe('HTTP endpoint security, headers, and rate limiting', () => {
  const activeServers: Server[] = [];

  afterEach(async () => {
    while (activeServers.length > 0) {
      const srv = activeServers.pop()!;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it('blocks unauthorized and unconfigured generation requests without invoking RSS or Gemini', async () => {
    let collectCalls = 0;
    let generateCalls = 0;

    const stubCollect = async () => {
      collectCalls += 1;
      return {
        articles: MOCK_AI_TECH_ARTICLES,
        diagnostics: [
          { sourceId: 'npr-tech', publisher: 'NPR', name: 'NPR — Technology', succeeded: true, itemCount: 3 },
        ],
        duplicatesRemoved: 0,
      };
    };

    const stubGenerate = async () => {
      generateCalls += 1;
      return {
        edition: {
          stories: MOCK_AI_TECH_ARTICLES.map((a) => ({
            category: a.category,
            headline: a.headline,
            originalHeadline: a.headline,
            readingTimeMinutes: 2,
            summary: a.description,
            whyItMatters: 'Context.',
            whatCanWeLearn: 'Takeaway.',
            publisher: a.publisher,
            sourceUrl: a.url,
            sourcePublishedAt: a.publishedAt,
          })),
          learningTopic: {
            category: 'AI Literacy',
            readingTimeMinutes: 2,
            title: 'Test Topic',
            subtitle: 'Subtitle',
            explanation: 'Explanation',
            realWorldExample: 'Example',
            keyTakeaway: 'Takeaway',
          },
          wordOfTheDay: {
            word: 'Triage',
            pronunciation: '/ˈtriː.ɑːʒ/',
            partOfSpeech: 'Noun',
            etymology: 'French',
            meaning: 'Sorting by urgency.',
            exampleSentence: 'Teams triage bugs.',
          },
          didYouKnow: {
            title: 'Test Fact',
            fact: 'A fact.',
            explanation: 'An explanation.',
          },
          quiz: [],
        },
        generatedAt: new Date().toISOString(),
        model: DEFAULT_GEMINI_MODEL,
        freshnessWindowHours: 24 as const,
        usedFallbackFreshness: false,
        sourcesSummary: [],
      };
    };

    // Unconfigured ADMIN_API_KEY -> 503 fail-closed
    const unconfigured = await startTestServer({
      isProduction: true,
      adminApiKey: '',
      collectNewsFn: stubCollect,
      generateEditionFn: stubGenerate,
    });
    activeServers.push(unconfigured.server);

    const unconfRes = await fetch(`${unconfigured.baseUrl}/api/editions/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer any-key',
      },
      body: JSON.stringify({ sourceIds: ['npr-tech'] }),
    });
    assert.equal(unconfRes.status, 503);
    const unconfBody = (await unconfRes.json()) as { code?: string };
    assert.equal(unconfBody.code, 'ADMIN_KEY_NOT_CONFIGURED');
    assert.equal(collectCalls, 0);
    assert.equal(generateCalls, 0);

    // Configured ADMIN_API_KEY -> anonymous (401), wrong key (401), valid key (200)
    const configured = await startTestServer({
      isProduction: true,
      adminApiKey: 'test-admin-secret-xyz',
      generationRateLimitMax: 5,
      collectNewsFn: stubCollect,
      generateEditionFn: stubGenerate,
    });
    activeServers.push(configured.server);

    const anonRes = await fetch(`${configured.baseUrl}/api/editions/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceIds: ['npr-tech'] }),
    });
    assert.equal(anonRes.status, 401);
    assert.equal(collectCalls, 0);
    assert.equal(generateCalls, 0);

    const wrongRes = await fetch(`${configured.baseUrl}/api/editions/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer wrong-admin-secret',
      },
      body: JSON.stringify({ sourceIds: ['npr-tech'] }),
    });
    assert.equal(wrongRes.status, 401);
    assert.equal(collectCalls, 0);
    assert.equal(generateCalls, 0);

    const okRes = await fetch(`${configured.baseUrl}/api/editions/generate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test-admin-secret-xyz',
      },
      body: JSON.stringify({ sourceIds: ['npr-tech'] }),
    });
    assert.equal(okRes.status, 200);
    const okBody = (await okRes.json()) as { model?: string; edition?: { stories: unknown[] } };
    assert.equal(okBody.model, DEFAULT_GEMINI_MODEL);
    assert.equal(okBody.edition?.stories.length, 3);
    assert.equal(collectCalls, 1);
    assert.equal(generateCalls, 1);
  });

  it('sets security headers, sanitizes public endpoints, handles bad/oversized JSON, and rate limits', async () => {
    const { server, baseUrl } = await startTestServer({
      isProduction: true,
      adminApiKey: 'rate-limit-secret',
      apiRateLimitMax: 20,
      generationRateLimitMax: 2,
    });
    activeServers.push(server);

    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-powered-by'), null);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.ok(healthRes.headers.get('permissions-policy'));
    assert.ok(healthRes.headers.get('strict-transport-security'));
    assert.ok(healthRes.headers.get('content-security-policy'));
    const healthBody = (await healthRes.json()) as Record<string, unknown>;
    assert.deepEqual(healthBody, { status: 'ok' });

    const sourcesRes = await fetch(`${baseUrl}/api/sources`);
    assert.equal(sourcesRes.status, 200);
    const sourcesBody = (await sourcesRes.json()) as {
      sources: Array<Record<string, unknown>>;
      geminiConfigured?: unknown;
    };
    assert.equal('geminiConfigured' in sourcesBody, false);
    assert.ok(sourcesBody.sources.length >= 1);
    for (const s of sourcesBody.sources) {
      assert.equal('feedUrl' in s, false);
    }

    const malformedRes = await fetch(`${baseUrl}/api/editions/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad-json',
    });
    assert.equal(malformedRes.status, 400);
    const malformedBody = (await malformedRes.json()) as { code?: string };
    assert.equal(malformedBody.code, 'INVALID_JSON');

    const hugePayload = JSON.stringify({ pad: 'a'.repeat(70 * 1024) });
    const hugeRes = await fetch(`${baseUrl}/api/editions/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: hugePayload,
    });
    assert.equal(hugeRes.status, 413);
    const hugeBody = (await hugeRes.json()) as { code?: string };
    assert.equal(hugeBody.code, 'PAYLOAD_TOO_LARGE');

    // Generation route rate limiter (max 2 attempts)
    const r1 = await fetch(`${baseUrl}/api/editions/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    const r2 = await fetch(`${baseUrl}/api/editions/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    const r3 = await fetch(`${baseUrl}/api/editions/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(r1.status, 401);
    assert.equal(r2.status, 401);
    assert.equal(r3.status, 429);
    assert.ok(r3.headers.get('retry-after'));
  });
});

describe('RSS manual redirect security', () => {
  it('follows safe redirects with manual mode and resolves relative Location headers', async () => {
    const calledUrls: string[] = [];
    const seenRedirectModes: Array<RequestRedirect | undefined> = [];

    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calledUrls.push(url);
      seenRedirectModes.push(init?.redirect);

      if (url === 'https://feeds.example.org/start.xml') {
        return new Response(null, {
          status: 302,
          headers: { location: '/v2/feed.xml' },
        });
      }
      if (url === 'https://feeds.example.org/v2/feed.xml') {
        return new Response('<rss></rss>', { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const res = await fetchWithSafeRedirects('https://feeds.example.org/start.xml', {
      fetchFn: mockFetch,
    });
    assert.equal(res.status, 200);
    assert.deepEqual(calledUrls, [
      'https://feeds.example.org/start.xml',
      'https://feeds.example.org/v2/feed.xml',
    ]);
    assert.ok(seenRedirectModes.every((mode) => mode === 'manual'));
  });

  it('blocks redirects to loopback, private, metadata, and non-HTTP URLs BEFORE fetching them', async () => {
    const dangerousTargets = [
      'http://127.0.0.1/secret',
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.5/internal.xml',
      'http://localhost:3000/api/health',
      'file:///etc/passwd',
    ];

    for (const target of dangerousTargets) {
      const calledUrls: string[] = [];
      const mockFetch = (async (input: string | URL | Request) => {
        const url = String(input);
        calledUrls.push(url);
        return new Response(null, {
          status: 302,
          headers: { location: target },
        });
      }) as typeof fetch;

      await assert.rejects(
        () =>
          fetchWithSafeRedirects('https://feeds.example.org/feed.xml', {
            fetchFn: mockFetch,
          }),
        /Blocked unsafe redirect target/
      );
      // Confirm the dangerous redirect target was never fetched
      assert.deepEqual(calledUrls, ['https://feeds.example.org/feed.xml']);
    }
  });

  it('rejects redirect chains exceeding max hops and redirects without Location', async () => {
    let hop = 0;
    const loopFetch = (async () => {
      hop += 1;
      return new Response(null, {
        status: 301,
        headers: { location: `https://feeds.example.org/hop-${hop}.xml` },
      });
    }) as typeof fetch;

    await assert.rejects(
      () =>
        fetchWithSafeRedirects('https://feeds.example.org/start.xml', {
          fetchFn: loopFetch,
        }),
      new RegExp(`maximum redirect limit \\(${MAX_REDIRECT_HOPS}\\)`)
    );

    const missingLocationFetch = (async () => new Response(null, { status: 302 })) as typeof fetch;
    await assert.rejects(
      () =>
        fetchWithSafeRedirects('https://feeds.example.org/start.xml', {
          fetchFn: missingLocationFetch,
        }),
      /missing a Location header/
    );
  });
});

describe('Production configuration & client secret isolation', () => {
  it('validates GEMINI_MODEL and rejects deprecated or malformed model names', () => {
    assert.equal(resolveGeminiModel(undefined), DEFAULT_GEMINI_MODEL);
    assert.equal(resolveGeminiModel(''), DEFAULT_GEMINI_MODEL);
    assert.equal(resolveGeminiModel('gemini-helium'), 'gemini-helium');
    assert.equal(resolveGeminiModel('gemini-3.5-flash-lite'), 'gemini-3.5-flash-lite');
    assert.equal(resolveGeminiModel('gemini-4-hydrogen'), 'gemini-4-hydrogen');

    for (const deprecated of [
      'gemini-1.5-flash',
      'gemini-1.5-pro',
      'gemini-2.0-flash',
      'gemini-pro',
      'lyria-realtime-exp',
    ]) {
      assert.throws(
        () => resolveGeminiModel(deprecated),
        (err: unknown) => err instanceof GenerationError && err.code === 'INVALID_MODEL_CONFIG'
      );
    }

    for (const malformed of ['bad model', '../secret', 'gemini-helium?key=123', 'model/name']) {
      assert.throws(
        () => resolveGeminiModel(malformed),
        (err: unknown) => err instanceof GenerationError && err.code === 'INVALID_MODEL_CONFIG'
      );
    }
  });

  it('configures package.json to run production without tsx and keeps secrets out of client source', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8')) as {
      scripts: Record<string, string>;
    };
    assert.ok(pkg.scripts.start.includes('node dist/server.mjs'));
    assert.ok(!pkg.scripts.start.includes('tsx'));
    assert.ok(pkg.scripts.build.includes('build:server'));

    const envExample = fs.readFileSync(path.join(ROOT, '.env.example'), 'utf-8');
    assert.ok(envExample.includes('GEMINI_API_KEY='));
    assert.ok(envExample.includes('GEMINI_MODEL='));
    assert.ok(envExample.includes('ADMIN_API_KEY='));
    assert.ok(envExample.includes('SCHEDULER_SECRET='));
    assert.ok(envExample.includes('GITHUB_DRAFT_TOKEN='));
    assert.ok(envExample.includes('GITHUB_DRAFT_REPO='));

    // Ensure client source never reads private server env vars or imports @google/genai
    const srcFiles: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== 'assets') walk(full);
        } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
          srcFiles.push(full);
        }
      }
    };
    walk(path.join(ROOT, 'src'));

    for (const file of srcFiles) {
      const content = fs.readFileSync(file, 'utf-8');
      assert.ok(!content.includes('GEMINI_API_KEY'), `Unexpected GEMINI_API_KEY in ${file}`);
      assert.ok(!content.includes('ADMIN_API_KEY'), `Unexpected ADMIN_API_KEY in ${file}`);
      assert.ok(!content.includes('SCHEDULER_SECRET'), `Unexpected SCHEDULER_SECRET in ${file}`);
      assert.ok(!content.includes('GITHUB_DRAFT_TOKEN'), `Unexpected GITHUB_DRAFT_TOKEN in ${file}`);
      assert.ok(!content.includes('GITHUB_DRAFT_REPO'), `Unexpected GITHUB_DRAFT_REPO in ${file}`);
      assert.ok(!content.includes('@google/genai'), `Unexpected @google/genai import in ${file}`);
      assert.ok(!content.includes('process.env.'), `Unexpected process.env in ${file}`);
    }
  });
});
