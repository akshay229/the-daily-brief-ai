import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import {
  OperationType,
  db,
  handleFirestoreError,
  isAdminUser,
} from '../lib/firebase';
import type { Edition } from '../types/edition';
import {
  buildFirestoreEditionPayload,
  parseSharedEditionDocument,
  sortPublishedEditionsDesc,
  toCanonicalUtcDateKey,
} from './sharedEditionSchema';

const EDITIONS_COLLECTION = 'editions';

export interface LoadPublishedEditionsResult {
  editions: Edition[];
  ok: boolean;
  error?: string;
}

/**
 * Loads up to 90 official published editions from Cloud Firestore.
 * Sorts chronologically in JS so no composite index is required.
 */
export async function loadPublishedEditions(): Promise<LoadPublishedEditionsResult> {
  try {
    const q = query(
      collection(db, EDITIONS_COLLECTION),
      where('status', '==', 'published'),
      limit(90)
    );
    const snapshot = await getDocs(q);
    const parsed: Edition[] = [];
    for (const snap of snapshot.docs) {
      const edition = parseSharedEditionDocument({ ...snap.data(), id: snap.id });
      if (edition) {
        parsed.push(edition);
      }
    }
    return {
      ok: true,
      editions: sortPublishedEditionsDesc(parsed),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, EDITIONS_COLLECTION);
    return {
      ok: false,
      editions: [],
      error:
        'Could not load published editions right now. Showing fallback sample preview editions.',
    };
  }
}

export class SharedPublishError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/**
 * Atomically creates one immutable published edition per UTC publication date (YYYY-MM-DD).
 * Rejects duplicate dates using a Firestore transaction before writing.
 */
export async function publishEditionToFirestore(
  edition: Edition,
  user: User | null
): Promise<Edition> {
  if (!isAdminUser(user) || !user) {
    throw new SharedPublishError(
      'ADMIN_AUTH_REQUIRED',
      'Sign in with the verified administrator Google account to publish an official edition.'
    );
  }

  const dateKey = toCanonicalUtcDateKey(edition.isoDate || edition.generatedAt || new Date());
  const editionPath = `${EDITIONS_COLLECTION}/${dateKey}`;

  // Verify the actual Firebase ID token claims sent to Firestore security rules
  try {
    const tokenResult = await user.getIdTokenResult();
    const tokenEmail =
      typeof tokenResult.claims.email === 'string' ? tokenResult.claims.email.toLowerCase() : '';
    const tokenVerified = tokenResult.claims.email_verified === true;
    if (!tokenVerified || !tokenEmail) {
      throw new SharedPublishError(
        'ADMIN_CLAIM_MISSING',
        `Your current sign-in token is missing a verified email claim (email: ${tokenEmail || 'none'}, verified: ${String(tokenVerified)}). Sign out, sign back in as the administrator Google account, and retry.`
      );
    }
  } catch (err) {
    if (err instanceof SharedPublishError) {
      throw err;
    }
    throw new SharedPublishError(
      'TOKEN_CHECK_FAILED',
      'Could not verify your Firebase administrator sign-in token. Please sign out, sign in again, and retry.'
    );
  }

  const editionRef = doc(db, EDITIONS_COLLECTION, dateKey);
  const payload = buildFirestoreEditionPayload(edition, user.uid, serverTimestamp());

  let currentOp: OperationType = OperationType.GET;
  try {
    await runTransaction(db, async (tx) => {
      currentOp = OperationType.GET;
      const existing = await tx.get(editionRef);
      if (existing.exists()) {
        throw new SharedPublishError(
          'DUPLICATE_EDITION_DATE',
          `An official edition has already been published for ${dateKey}. Remove the existing edition first or wait until the next publication day.`
        );
      }
      currentOp = OperationType.CREATE;
      tx.set(editionRef, payload);
    });
  } catch (error) {
    if (error instanceof SharedPublishError) {
      throw error;
    }
    const info = handleFirestoreError(error, currentOp, editionPath);
    const code = info.code ?? 'unknown';
    const lowerMsg = info.error.toLowerCase();
    const phaseLabel =
      currentOp === OperationType.GET ? 'existence check (get)' : 'document write (create)';

    if (code === 'already-exists' || lowerMsg.includes('already exists')) {
      throw new SharedPublishError(
        'DUPLICATE_EDITION_DATE',
        `An official edition has already been published for ${dateKey}. Remove the existing edition first or wait until the next publication day.`
      );
    }
    if (code === 'unauthenticated') {
      throw new SharedPublishError(
        'UNAUTHENTICATED',
        `Firestore rejected the ${phaseLabel} for ${editionPath} (code: ${code}). Your administrator session expired—please sign out, sign in again, and retry.`
      );
    }
    if (code === 'resource-exhausted' || lowerMsg.includes('quota')) {
      throw new SharedPublishError(
        'QUOTA_EXCEEDED',
        `Firestore quota limit reached during ${phaseLabel} for ${editionPath} (code: ${code}). Please check your Firebase usage quota and try again after reset.`
      );
    }
    if (code === 'unavailable' || lowerMsg.includes('offline')) {
      throw new SharedPublishError(
        'FIRESTORE_UNAVAILABLE',
        `Could not reach Firestore during ${phaseLabel} for ${editionPath} (code: ${code}). Check your connection and retry—your draft is still intact.`
      );
    }
    if (code === 'permission-denied' || lowerMsg.includes('permission')) {
      throw new SharedPublishError(
        'PERMISSION_DENIED',
        `Firestore denied the ${phaseLabel} for ${editionPath} (code: ${code}: ${info.error}). Signed in as ${info.authInfo.email ?? 'unknown'} (verified: ${String(info.authInfo.emailVerified ?? false)}). Check the browser console for the full Firestore Error details.`
      );
    }
    throw new SharedPublishError(
      'PUBLISH_FAILED',
      `Publishing failed during ${phaseLabel} for ${editionPath} (code: ${code}: ${info.error}). Your draft is still intact—please retry.`
    );
  }

  return {
    ...edition,
    id: dateKey,
    isoDate: dateKey,
    status: 'published',
    isCurrent: false,
    sampleLabel: 'Official Published Edition',
    publishedAt: new Date().toISOString(),
    publishedBy: user.uid,
    stories: edition.stories.map((s, idx) => ({
      ...s,
      id: `${dateKey}-story-${idx + 1}`,
      rank: idx === 0 ? 'lead' : 'secondary',
    })),
    quiz: edition.quiz.map((q, idx) => ({
      ...q,
      id: `${dateKey}-q-${idx + 1}`,
    })),
  };
}

/**
 * Deletes a published edition from Cloud Firestore (administrator only).
 */
export async function deletePublishedEdition(editionId: string, user: User | null): Promise<void> {
  if (!isAdminUser(user) || !user) {
    throw new SharedPublishError(
      'ADMIN_AUTH_REQUIRED',
      'Administrator sign-in is required to remove a published edition.'
    );
  }

  const refPath = `${EDITIONS_COLLECTION}/${editionId}`;
  try {
    await deleteDoc(doc(db, EDITIONS_COLLECTION, editionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, refPath);
    throw new SharedPublishError(
      'DELETE_FAILED',
      'Could not remove the published edition. Please verify administrator permissions and try again.'
    );
  }
}
