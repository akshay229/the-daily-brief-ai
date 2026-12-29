import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { validateEditionForPublish } from '../server/publish.ts';
import type { Edition, GenerationApiResponse } from '../src/types/edition.ts';
import { mapGeneratedResponseToDraftEdition } from '../src/utils/editions.ts';
import { buildFirestoreEditionPayload } from '../src/utils/sharedEditionSchema.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const PROJECT_ID = 'demo-daily-brief-rules-test';
const ADMIN_UID = '7UAq7GOENTegxxJ9qqxTKHv1EDn2';
const ADMIN_EMAIL = 'akshaykapoor328@gmail.com';
const EDITION_DATE = '2026-12-29';

function createSampleGenerationResponse(): GenerationApiResponse {
  return {
    edition: {
      stories: [
        {
          category: 'Artificial Intelligence',
          headline: 'Open benchmark suite measures long-horizon coding agent reliability',
          originalHeadline: 'New open benchmark tests coding agents on multi-step tasks',
          readingTimeMinutes: 2,
          summary: 'Researchers published a reproducible suite measuring real engineering repairs.',
          whyItMatters: 'Teams can compare agent claims using standardized failure modes.',
          whatCanWeLearn: 'Benchmarks should test full workflows, not single snippets.',
          publisher: 'TechCrunch',
          sourceUrl: 'https://techcrunch.com/2026/12/29/agent-benchmark',
          sourcePublishedAt: '2026-12-29T09:00:00.000Z',
        },
        {
          category: 'Cybersecurity',
          headline: 'Browser vendors coordinate urgent patch for WebAssembly sandbox bug',
          originalHeadline: 'Major browsers ship fix for WebAssembly flaw',
          readingTimeMinutes: 2,
          summary: 'Security teams shipped coordinated fixes after independent disclosure.',
          whyItMatters: 'Shared browser infrastructure protects billions of everyday sessions.',
          whatCanWeLearn: 'Coordinated vulnerability disclosure limits real-world harm.',
          publisher: 'BBC News',
          sourceUrl: 'https://www.bbc.com/news/wasm-security-patch',
          sourcePublishedAt: '2026-12-29T08:00:00.000Z',
        },
        {
          category: 'Robotics & Automation',
          headline: 'Grid operators deploy inspection drones with thermal anomaly detection',
          originalHeadline: 'Automated drones inspect power substations for heat faults',
          readingTimeMinutes: 2,
          summary: 'Automated flights flag overheating substation joints before outages occur.',
          whyItMatters: 'Targeted maintenance lowers outage duration and field crew risk.',
          whatCanWeLearn: 'Computer vision pairs well with routine safety inspections.',
          publisher: 'The Guardian',
          sourceUrl: 'https://www.theguardian.com/technology/2026/dec/29/grid-drones',
          sourcePublishedAt: null,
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
          prompt: 'What helps teams compare coding agents fairly?',
          options: ['Fixed benchmark tasks', 'Unverified demos', 'Random prompts'],
          correctIndex: 0,
          explanation: 'Fixed suites expose strengths and failure modes consistently.',
          sourceSection: 'Briefing',
        },
        {
          prompt: 'Why did browser makers coordinate the sandbox patch?',
          options: ['To share marketing', 'To protect shared runtime users', 'To remove HTTPS'],
          correctIndex: 1,
          explanation: 'Coordinated patching protects users across shared browser engines.',
          sourceSection: 'Briefing',
        },
        {
          prompt: 'What does a software regression describe?',
          options: ['Faster execution', 'A drop in capability after a change', 'A larger screen'],
          correctIndex: 1,
          explanation: 'A regression means previously working behavior broke or degraded.',
          sourceSection: 'Word of the Day',
        },
      ],
    },
    generatedAt: '2026-12-29T12:00:00.000Z',
    model: 'gemini-helium',
    sourcesSummary: [
      {
        publisher: 'TechCrunch',
        name: 'TechCrunch — Artificial Intelligence',
        succeeded: true,
        itemCount: 15,
      },
      {
        publisher: 'BBC News',
        name: 'BBC News — Technology',
        succeeded: true,
        itemCount: 12,
      },
      {
        publisher: 'The Guardian',
        name: 'The Guardian — Technology',
        succeeded: false,
        itemCount: 0,
        error: 'Feed temporarily unavailable',
      },
    ],
    collectedCount: 27,
    duplicatesRemoved: 4,
    eventsMergedCount: 3,
    historySkippedCount: 1,
  };
}

function buildCanonicalEditionFromPipeline(): Edition {
  const draft = mapGeneratedResponseToDraftEdition(createSampleGenerationResponse());
  const validated = validateEditionForPublish(draft, [], Date.parse('2026-12-29T14:00:00.000Z'));
  assert.equal(validated.ok, true, validated.ok ? '' : validated.error);
  return { ...validated.edition, isCurrent: false };
}

describe('Firestore Rules Emulator — editions/{editionId}', () => {
  let testEnv: RulesTestEnvironment;

  before(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8'),
        host: '127.0.0.1',
        port: 8080,
      },
    });
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
  });

  after(async () => {
    await testEnv.cleanup();
  });

  function adminDb(
    email = ADMIN_EMAIL,
    emailVerified: boolean | null | 'omit' = true,
    uid = ADMIN_UID
  ) {
    const token: Record<string, unknown> = { email };
    if (emailVerified !== 'omit') {
      token.email_verified = emailVerified;
    }
    return testEnv.authenticatedContext(uid, token).firestore();
  }

  function makePayload(overrides?: Record<string, unknown>, uid = ADMIN_UID) {
    const edition = buildCanonicalEditionFromPipeline();
    const base = buildFirestoreEditionPayload(edition, uid, serverTimestamp());
    return { ...base, ...overrides };
  }

  it('reproduces admin create via runTransaction (tx.get + tx.set) with exact sanitized pipeline payload', async () => {
    const db = adminDb(ADMIN_EMAIL, true, ADMIN_UID);
    const editionRef = doc(db, 'editions', EDITION_DATE);
    const payload = makePayload();

    await assertSucceeds(
      runTransaction(db, async (tx) => {
        const existing = await tx.get(editionRef);
        assert.equal(existing.exists(), false);
        tx.set(editionRef, payload);
      })
    );

    const saved = await assertSucceeds(getDoc(editionRef));
    assert.equal(saved.exists(), true);
    assert.equal(saved.data()?.status, 'published');
  });

  it('allows mixed-case admin email and handles missing optional fields cleanly', async () => {
    const db = adminDb('AkshayKapoor328@gmail.com', true, ADMIN_UID);
    const edition = buildCanonicalEditionFromPipeline();
    delete edition.sourcesSummary;
    delete edition.collectedCount;
    delete edition.duplicatesRemoved;
    delete edition.eventsMergedCount;
    delete edition.historySkippedCount;
    edition.stories = edition.stories.map((s) => {
      const copy = { ...s };
      delete copy.originalHeadline;
      delete copy.whatCanWeLearn;
      return copy;
    });

    const payload = buildFirestoreEditionPayload(edition, ADMIN_UID, serverTimestamp());
    await assertSucceeds(setDoc(doc(db, 'editions', EDITION_DATE), payload));
  });

  it('stays well within the 1,000-expression limit with max optional fields and 20 sourcesSummary items', async () => {
    const db = adminDb(ADMIN_EMAIL, true, ADMIN_UID);
    const edition = buildCanonicalEditionFromPipeline();
    edition.sourcesSummary = Array.from({ length: 20 }, (_, i) => ({
      publisher: `Publisher ${i + 1}`,
      name: `Publisher ${i + 1} — Technology Feed`,
      succeeded: i % 2 === 0,
      itemCount: i,
      ...(i % 2 === 1 ? { error: 'Temporary timeout while fetching feed' } : {}),
    }));
    const editionRef = doc(db, 'editions', EDITION_DATE);
    const payload = buildFirestoreEditionPayload(edition, ADMIN_UID, serverTimestamp());

    await assertSucceeds(
      runTransaction(db, async (tx) => {
        const existing = await tx.get(editionRef);
        assert.equal(existing.exists(), false);
        tx.set(editionRef, payload);
      })
    );
  });

  it('tests every create-rule condition independently', async () => {
    const db = adminDb();

    // 1. Direct setDoc with valid payload
    await assertSucceeds(setDoc(doc(db, 'editions', '2026-12-28'), makePayload({ id: '2026-12-28', isoDate: '2026-12-28' })));

    // 2. Mismatched doc ID vs data.id / data.isoDate
    await assertFails(setDoc(doc(db, 'editions', '2026-12-27'), makePayload({ id: EDITION_DATE, isoDate: EDITION_DATE })));
    await assertFails(setDoc(doc(db, 'editions', '2026-12-27'), makePayload({ id: '2026-12-27', isoDate: EDITION_DATE })));

    // 3. Invalid document ID format
    await assertFails(setDoc(doc(db, 'editions', 'gen-12345'), makePayload({ id: 'gen-12345', isoDate: 'gen-12345' })));

    // 4. Spoofed publishedAt (not serverTimestamp())
    await assertFails(
      setDoc(
        doc(db, 'editions', '2026-12-26'),
        makePayload({ id: '2026-12-26', isoDate: '2026-12-26', publishedAt: new Date('2026-12-26T00:00:00Z') })
      )
    );
    await assertFails(
      setDoc(
        doc(db, 'editions', '2026-12-26'),
        makePayload({ id: '2026-12-26', isoDate: '2026-12-26', publishedAt: '2026-12-26T00:00:00.000Z' })
      )
    );

    // 5. Spoofed publishedBy UID
    await assertFails(
      setDoc(
        doc(db, 'editions', '2026-12-25'),
        makePayload({ id: '2026-12-25', isoDate: '2026-12-25', publishedBy: 'someone-else' })
      )
    );

    // 6. Extra shadow field
    await assertFails(
      setDoc(
        doc(db, 'editions', '2026-12-24'),
        makePayload({ id: '2026-12-24', isoDate: '2026-12-24', isCurrent: true })
      )
    );

    // 7. Missing required field
    const missingModel = makePayload({ id: '2026-12-23', isoDate: '2026-12-23' });
    delete missingModel.model;
    await assertFails(setDoc(doc(db, 'editions', '2026-12-23'), missingModel));

    // 8. Wrong story count
    const baseStories = makePayload().stories as unknown[];
    await assertFails(
      setDoc(
        doc(db, 'editions', '2026-12-22'),
        makePayload({ id: '2026-12-22', isoDate: '2026-12-22', stories: baseStories.slice(0, 2) })
      )
    );

    // 9. Unsafe source URL & unverified source flag
    const badUrlStories = structuredClone(baseStories) as Array<{ source: Record<string, unknown> }>;
    badUrlStories[0].source.url = 'javascript:alert(1)';
    await assertFails(
      setDoc(
        doc(db, 'editions', '2026-12-21'),
        makePayload({ id: '2026-12-21', isoDate: '2026-12-21', stories: badUrlStories })
      )
    );
    const unverifiedStories = structuredClone(baseStories) as Array<{ source: Record<string, unknown> }>;
    unverifiedStories[0].source.isVerifiedExternal = false;
    await assertFails(
      setDoc(
        doc(db, 'editions', '2026-12-20'),
        makePayload({ id: '2026-12-20', isoDate: '2026-12-20', stories: unverifiedStories })
      )
    );

    // 10. Invalid quiz item (out-of-bounds correctIndex)
    const badQuiz = structuredClone(makePayload().quiz) as Array<Record<string, unknown>>;
    badQuiz[0].correctIndex = 9;
    await assertFails(
      setDoc(
        doc(db, 'editions', '2026-12-19'),
        makePayload({ id: '2026-12-19', isoDate: '2026-12-19', quiz: badQuiz })
      )
    );

    // 11. Unpublished status rejected
    await assertFails(
      setDoc(
        doc(db, 'editions', '2026-12-18'),
        makePayload({ id: '2026-12-18', isoDate: '2026-12-18', status: 'draft' })
      )
    );

    // 12. Missing publishedAt and oversized sourcesSummary rejected
    const missingPublishedAt = makePayload({ id: '2026-12-17', isoDate: '2026-12-17' });
    delete missingPublishedAt.publishedAt;
    await assertFails(setDoc(doc(db, 'editions', '2026-12-17'), missingPublishedAt));

    const oversizedSources = Array.from({ length: 21 }, (_, i) => ({
      publisher: `P${i}`,
      name: `Feed ${i}`,
      succeeded: true,
      itemCount: 1,
    }));
    await assertFails(
      setDoc(
        doc(db, 'editions', '2026-12-16'),
        makePayload({ id: '2026-12-16', isoDate: '2026-12-16', sourcesSummary: oversizedSources })
      )
    );
  });

  it('rejects unauthenticated, non-admin, unverified-email writes, updates, and non-admin deletes', async () => {
    const anonDb = testEnv.unauthenticatedContext().firestore();
    const otherUserDb = adminDb('reader@example.com', true, 'other-uid');
    const unverifiedAdminDb = adminDb(ADMIN_EMAIL, false, 'unverified-admin-uid');
    const nullVerifiedClaimDb = adminDb(ADMIN_EMAIL, null, 'null-claim-admin-uid');
    const missingVerifiedClaimDb = adminDb(ADMIN_EMAIL, 'omit', 'missing-claim-admin-uid');
    const ownerDb = adminDb(ADMIN_EMAIL, true, ADMIN_UID);

    // Public cannot get non-existent doc or write anything
    await assertFails(getDoc(doc(anonDb, 'editions', EDITION_DATE)));
    await assertFails(setDoc(doc(anonDb, 'editions', EDITION_DATE), makePayload()));
    await assertFails(setDoc(doc(otherUserDb, 'editions', EDITION_DATE), makePayload({}, 'other-uid')));
    await assertFails(setDoc(doc(unverifiedAdminDb, 'editions', EDITION_DATE), makePayload({}, 'unverified-admin-uid')));
    await assertFails(setDoc(doc(nullVerifiedClaimDb, 'editions', EDITION_DATE), makePayload({}, 'null-claim-admin-uid')));
    await assertFails(setDoc(doc(missingVerifiedClaimDb, 'editions', EDITION_DATE), makePayload({}, 'missing-claim-admin-uid')));

    // Admin publishes once
    await assertSucceeds(setDoc(doc(ownerDb, 'editions', EDITION_DATE), makePayload()));

    // Public CAN read and list published editions without signing in
    await assertSucceeds(getDoc(doc(anonDb, 'editions', EDITION_DATE)));
    await assertSucceeds(
      getDocs(query(collection(anonDb, 'editions'), where('status', '==', 'published'), limit(10)))
    );
    // Unconstrained list query without status == 'published' is rejected
    await assertFails(getDocs(query(collection(anonDb, 'editions'), limit(10))));

    // Immutability: even admin cannot update or overwrite an existing published edition
    await assertFails(updateDoc(doc(ownerDb, 'editions', EDITION_DATE), { themeNote: 'Tampered' }));
    await assertFails(setDoc(doc(ownerDb, 'editions', EDITION_DATE), makePayload()));

    // Non-admin cannot delete; admin can delete
    await assertFails(deleteDoc(doc(anonDb, 'editions', EDITION_DATE)));
    await assertFails(deleteDoc(doc(otherUserDb, 'editions', EDITION_DATE)));
    await assertSucceeds(deleteDoc(doc(ownerDb, 'editions', EDITION_DATE)));
  });

  it('keeps connection health probe read-only', async () => {
    const anonDb = testEnv.unauthenticatedContext().firestore();
    await assertSucceeds(getDoc(doc(anonDb, 'test', 'connection')));
    await assertFails(setDoc(doc(anonDb, 'test', 'connection'), { ok: true }));
    await assertFails(getDoc(doc(anonDb, 'test', 'other')));
  });
});
