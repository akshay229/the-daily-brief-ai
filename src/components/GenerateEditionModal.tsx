import { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  LogOut,
  RefreshCw,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  isAdminUser,
  signInAdminWithGoogle,
  signOutAdmin,
} from '../lib/firebase';
import type { Edition, GenerationApiResponse, RssSourceInfo } from '../types/edition';
import {
  formatArticleAgeLabel,
  formatPublicationTimestampIst,
  isSafeExternalHttpUrl,
  isStoryOlderThan24h,
  mapGeneratedResponseToDraftEdition,
} from '../utils/editions';
import {
  REPETITION_WINDOWS_DAYS,
  createEmptyContentHistory,
  mergeHistoryWithEditions,
} from '../utils/history';
import { publishEditionToFirestore } from '../utils/sharedEditions';
import {
  loadSelectedSourceIds,
  resolveEffectiveSelectedSourceIds,
  saveSelectedSourceIds,
} from '../utils/storage';

import {
  formatDraftTriggerLabel,
  type DraftTrigger,
  type ScheduledStatusSnapshot,
} from '../utils/scheduledDraft';

interface GenerateEditionModalProps {
  open: boolean;
  sharedEditions: Edition[];
  authUser: User | null;
  initialDraft?: Edition | null;
  draftTrigger?: DraftTrigger;
  isScheduledDraft?: boolean;
  scheduledStatus?: ScheduledStatusSnapshot | null;
  onClose: () => void;
  onEditionPublished: (edition: Edition) => void;
  onScheduledDraftPublished?: (dateKey: string, publishedEdition?: Edition) => Promise<void> | void;
  onScheduledDraftDiscarded?: (dateKey: string) => Promise<void> | void;
}

export function GenerateEditionModal({
  open,
  sharedEditions,
  authUser,
  initialDraft = null,
  draftTrigger,
  isScheduledDraft = false,
  scheduledStatus = null,
  onClose,
  onEditionPublished,
  onScheduledDraftPublished,
  onScheduledDraftDiscarded,
}: GenerateEditionModalProps) {
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [sources, setSources] = useState<RssSourceInfo[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [adminKey, setAdminKey] = useState<string>('');
  const [loadingSources, setLoadingSources] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [draftEdition, setDraftEdition] = useState<Edition | null>(null);
  const [error, setError] = useState('');
  const [allowExtendedFreshness, setAllowExtendedFreshness] = useState(false);
  const [fallback48hEligibleCount, setFallback48hEligibleCount] = useState<number | null>(null);
  const [sourceDiagnostics, setSourceDiagnostics] = useState<
    Array<{ name: string; succeeded: boolean; itemCount: number; error?: string }>
  >([]);

  const isBusy = generating || publishing || signingIn;
  const adminSignedIn = isAdminUser(authUser);

  // Load configured sources and restore persisted feed selection ONLY when opening the modal
  useEffect(() => {
    if (!open) return;

    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();

    let cancelled = false;
    setLoadingSources(true);
    setError('');
    setAllowExtendedFreshness(false);
    setFallback48hEligibleCount(null);
    setSourceDiagnostics([]);
    if (initialDraft) {
      setDraftEdition(initialDraft);
    } else if (isScheduledDraft) {
      setDraftEdition(null);
    }

    fetch('/api/sources')
      .then(async (res) => {
        if (!res.ok) {
          throw new Error('Could not load configured news sources from the server.');
        }
        return (await res.json()) as {
          sources: RssSourceInfo[];
        };
      })
      .then((data) => {
        if (cancelled) return;
        const enabledIds = data.sources.filter((s) => s.enabled).map((s) => s.id);
        const savedIds = loadSelectedSourceIds();
        const effectiveIds = resolveEffectiveSelectedSourceIds(enabledIds, savedIds);
        setSources(data.sources);
        setSelectedIds(effectiveIds);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to reach the local news collection server.'
        );
      })
      .finally(() => {
        if (!cancelled) setLoadingSources(false);
      });

    return () => {
      cancelled = true;
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus();
    };
  }, [open, initialDraft, isScheduledDraft]);

  // Separate Escape handler so state transitions never re-fetch or reset selections
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isBusy) {
        onCloseRef.current();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, isBusy]);

  if (!open) return null;

  const enabledSourceIdSet = new Set(sources.filter((s) => s.enabled).map((s) => s.id));
  const effectiveSelectedIds = Array.from(
    new Set(selectedIds.filter((id) => enabledSourceIdSet.has(id)))
  );

  const publishedDateKeys = sharedEditions.map((e) => e.isoDate);
  const draftDateAlreadyPublished = Boolean(
    draftEdition && publishedDateKeys.includes(draftEdition.isoDate)
  );

  const toggleSource = (id: string) => {
    if (isBusy || !enabledSourceIdSet.has(id)) return;
    setError('');
    setSelectedIds((prev) => {
      const base = prev.filter((item) => enabledSourceIdSet.has(item));
      const next = base.includes(id)
        ? base.filter((item) => item !== id)
        : [...base, id];
      saveSelectedSourceIds(next);
      return next;
    });
  };

  const handleGenerateDraft = async () => {
    const idsToFetch = [...effectiveSelectedIds];
    if (idsToFetch.length === 0) {
      setError('Select at least one enabled public RSS source first.');
      return;
    }

    const trimmedAdminKey = adminKey.trim();
    if (!trimmedAdminKey) {
      setError('Enter the administrator access key to generate a draft edition.');
      return;
    }

    // Ensure the latest explicit selection is persisted before starting generation
    saveSelectedSourceIds(idsToFetch);
    setGenerating(true);
    setError('');
    setFallback48hEligibleCount(null);
    setSourceDiagnostics([]);

    try {
      // Cross-edition repetition prevention uses shared published editions, not local storage
      const sharedContentHistory = mergeHistoryWithEditions(
        createEmptyContentHistory(),
        sharedEditions
      );
      const response = await fetch('/api/editions/generate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${trimmedAdminKey}`,
        },
        body: JSON.stringify({
          sourceIds: idsToFetch,
          contentHistory: sharedContentHistory,
          allowExtendedFreshness,
        }),
      });

      const data = (await response.json()) as Partial<GenerationApiResponse> & {
        error?: string;
        fallback48hEligibleCount?: number;
        diagnostics?: Array<{
          name: string;
          succeeded: boolean;
          itemCount: number;
          error?: string;
        }>;
      };

      if (!response.ok) {
        if (Array.isArray(data.diagnostics)) {
          setSourceDiagnostics(data.diagnostics);
        }
        if (typeof data.fallback48hEligibleCount === 'number') {
          setFallback48hEligibleCount(data.fallback48hEligibleCount);
        }
        throw new Error(
          data.error ??
            'Could not generate a verified draft right now. No fictional stories were created.'
        );
      }

      if (!data.edition || !data.generatedAt) {
        throw new Error('The server returned an incomplete edition payload.');
      }

      const draft = mapGeneratedResponseToDraftEdition(
        data as GenerationApiResponse,
        sharedEditions.length + 1
      );
      setDraftEdition(draft);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'An unexpected error occurred while generating the draft.'
      );
    } finally {
      setGenerating(false);
    }
  };

  const handleAdminSignIn = async () => {
    setSigningIn(true);
    setError('');
    try {
      await signInAdminWithGoogle();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not complete administrator Google sign-in.'
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleAdminSignOut = async () => {
    try {
      await signOutAdmin();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign out.');
    }
  };

  const handlePublishDraft = async () => {
    if (!draftEdition) return;
    const trimmedAdminKey = adminKey.trim();
    if (!trimmedAdminKey) {
      setError('Enter the administrator access key to authorize publishing.');
      return;
    }
    if (!adminSignedIn || !authUser) {
      setError('Sign in with the verified administrator Google account before publishing.');
      return;
    }
    if (draftDateAlreadyPublished) {
      setError(
        `An official edition has already been published for ${draftEdition.isoDate}. Remove the existing edition from the Archive first or wait until the next publication day.`
      );
      return;
    }

    setPublishing(true);
    setError('');
    try {
      // 1. Server-side administrator key verification + canonical schema validation + duplicate date check
      const verifyResponse = await fetch('/api/editions/verify-publish', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${trimmedAdminKey}`,
        },
        body: JSON.stringify({
          edition: draftEdition,
          existingDates: publishedDateKeys,
        }),
      });

      const verifyData = (await verifyResponse.json()) as {
        ok?: boolean;
        edition?: Edition;
        error?: string;
      };

      if (!verifyResponse.ok || !verifyData.ok || !verifyData.edition) {
        throw new Error(
          verifyData.error ?? 'The server rejected this draft edition for publishing.'
        );
      }

      // 2. Atomic Firestore write (transaction enforces one immutable edition per UTC YYYY-MM-DD)
      const published = await publishEditionToFirestore(
        {
          ...verifyData.edition,
          isCurrent: false,
        },
        authUser
      );

      const publishedDateKey = published.isoDate;
      const wasScheduled = isScheduledDraft || Boolean(initialDraft && draftEdition.isoDate === initialDraft.isoDate);
      setDraftEdition(null);
      onEditionPublished(published);
      if (wasScheduled && onScheduledDraftPublished) {
        await onScheduledDraftPublished(publishedDateKey, published);
      }
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'An unexpected error occurred while publishing the edition.'
      );
    } finally {
      setPublishing(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="generate-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isBusy) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-[#FAFAF7] dark:bg-[#171A1F] border border-[#D4D1C7] dark:border-[#2E333C] p-6 sm:p-8 shadow-xl">
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#E2E0D8] dark:border-[#262A30]">
          <div>
            <p className="text-xs font-semibold tracking-[0.06em] text-[#1B365D] dark:text-[#8EB2E6]">
              Administrator Publishing Desk
            </p>
            <h2
              id="generate-modal-title"
              className="mt-1 font-serif text-2xl font-semibold text-[#141413] dark:text-[#F5F3EE]"
            >
              {draftEdition
                ? isScheduledDraft
                  ? 'Review Pending Morning Draft'
                  : 'Review Draft Edition'
                : 'Generate New Edition'}
            </h2>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            disabled={isBusy}
            onClick={onClose}
            aria-label="Close generator dialog"
            className="p-1.5 text-[#52514C] dark:text-[#B4B2AA] hover:text-[#141413] dark:hover:text-[#F5F3EE] disabled:opacity-40 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Step 2: Inline Draft Review & Explicit Publish */}
        {draftEdition ? (
          <div className="mt-5 space-y-5">
            <div className="p-3.5 bg-[#F2F5F9] dark:bg-[#1B222C] border border-[#CBD5E1] dark:border-[#2E3B4E] text-xs text-[#1B365D] dark:text-[#C8DBF5] leading-relaxed space-y-1">
              <p>
                <strong>
                  Unpublished draft · Issue No. {draftEdition.issueNumber} · {draftEdition.isoDate}{' '}
                  (IST) · {draftEdition.totalReadMinutes} min read.
                </strong>{' '}
                Review the stories, original publication timestamps, and educational content below
                before publishing. Visitors will only see this edition after you explicitly publish
                it.
              </p>
              <p className="text-[11px] opacity-90">
                Generated {formatPublicationTimestampIst(draftEdition.generatedAt)}
                {isScheduledDraft
                  ? ` · Origin: ${formatDraftTriggerLabel(draftTrigger ?? scheduledStatus?.pendingDraftSummary?.trigger)}`
                  : ''}{' '}
                · Freshness window:{' '}
                {draftEdition.freshnessWindowHours === 48
                  ? 'Approved 48-hour fallback'
                  : 'Last 24 hours (strict default)'}
              </p>
              <p className="text-[11px] font-mono opacity-85 tabular-nums">
                Pipeline stats (admin only): {draftEdition.collectedCount ?? 0} qualifying candidate(s)
                {typeof draftEdition.duplicatesRemoved === 'number'
                  ? ` · ${draftEdition.duplicatesRemoved} feed dup(s) removed`
                  : ''}
                {typeof draftEdition.offTopicSkippedCount === 'number'
                  ? ` · ${draftEdition.offTopicSkippedCount} off-topic skipped`
                  : ''}
                {typeof draftEdition.lowValueSkippedCount === 'number'
                  ? ` · ${draftEdition.lowValueSkippedCount} low-value skipped`
                  : ''}
                {typeof draftEdition.eventsMergedCount === 'number'
                  ? ` · ${draftEdition.eventsMergedCount} duplicate event(s) merged`
                  : ''}
                {typeof draftEdition.historySkippedCount === 'number'
                  ? ` · ${draftEdition.historySkippedCount} recent repeat(s) skipped`
                  : ''}
              </p>
            </div>

            {draftEdition.stories.some((s) =>
              isStoryOlderThan24h(s.source.publishedAt, draftEdition.generatedAt)
            ) && (
              <div
                role="status"
                className="p-3.5 bg-[#FDF6E9] dark:bg-[#2A2215] border border-[#E5C98B] dark:border-[#6B5325] text-xs text-[#7C4D0C] dark:text-[#FDE68A] leading-relaxed"
              >
                <strong>Fallback window notice:</strong> One or more selected stories were
                originally published 24–48 hours before generation under your approved fallback
                window. They are labeled below and will remain labeled in the published edition.
              </div>
            )}

            {draftDateAlreadyPublished && (
              <div
                role="alert"
                className="p-3.5 bg-[#FDF6E9] dark:bg-[#2A2215] border border-[#E5C98B] dark:border-[#6B5325] text-xs text-[#7C4D0C] dark:text-[#FDE68A] leading-relaxed"
              >
                An official edition already exists for <strong>{draftEdition.isoDate}</strong>. To
                prevent duplicate daily editions, remove the existing edition from the Archive
                before publishing a replacement.
              </div>
            )}

            <div className="space-y-3">
              <h3 className="text-xs font-semibold tracking-[0.04em] text-[#52514C] dark:text-[#AEACA4] pb-2 border-b border-[#ECEAE2] dark:border-[#242830]">
                Three Selected Briefings
              </h3>
              <ol className="divide-y divide-[#ECEAE2] dark:divide-[#242830]">
                {draftEdition.stories.map((story, idx) => {
                  const isOlder = isStoryOlderThan24h(
                    story.source.publishedAt,
                    draftEdition.generatedAt
                  );
                  const ageLabel = formatArticleAgeLabel(
                    story.source.publishedAt,
                    draftEdition.generatedAt
                  );
                  return (
                    <li key={story.id} className="py-3.5 space-y-1.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <p className="text-[11px] font-medium text-[#52514C] dark:text-[#9E9C94]">
                          {idx + 1}. {story.category} · {story.source.publication}
                          {story.adminSelection?.pillarLabel
                            ? ` · ${story.adminSelection.pillarLabel}`
                            : ''}
                        </p>
                        {story.adminSelection && (
                          <span className="text-[11px] font-semibold font-mono text-[#1B365D] dark:text-[#8EB2E6] tabular-nums">
                            Score {story.adminSelection.score}/100
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-[#63615B] dark:text-[#A8A69E] tabular-nums">
                        Published {formatPublicationTimestampIst(story.source.publishedAt)}
                        {ageLabel ? ` (${ageLabel} before draft)` : ''}
                        {isOlder && (
                          <span className="ml-2 font-semibold text-[#7C4D0C] dark:text-[#FDE68A]">
                            · Older story (24–48h fallback)
                          </span>
                        )}
                      </p>
                      <p className="font-serif text-base font-semibold text-[#141413] dark:text-[#F5F3EE] leading-snug">
                        {story.headline}
                      </p>
                      <p className="text-xs text-[#45443F] dark:text-[#C5C3BC] leading-relaxed">
                        {story.summary}
                      </p>
                      {story.adminSelection && (
                        <div className="mt-1 p-2.5 bg-[#F4F3EE] dark:bg-[#1E2229] border border-[#E2E0D8] dark:border-[#2C313A] text-[11px] text-[#45443F] dark:text-[#C5C3BC] space-y-0.5">
                          <p>
                            <span className="font-semibold text-[#141413] dark:text-[#EAE8E3]">
                              Why selected (admin only):
                            </span>{' '}
                            {story.adminSelection.reason}
                          </p>
                          {story.adminSelection.breakdown && (
                            <p className="font-mono text-[10px] text-[#63615B] dark:text-[#9E9C94] tabular-nums">
                              Significance {story.adminSelection.breakdown.significance}/30 · Impact{' '}
                              {story.adminSelection.breakdown.impact}/20 · Relevance{' '}
                              {story.adminSelection.breakdown.relevance}/20 · Education{' '}
                              {story.adminSelection.breakdown.educationalValue}/15 · Credibility{' '}
                              {story.adminSelection.breakdown.sourceCredibility}/15
                              {story.adminSelection.breakdown.penalty > 0
                                ? ` · Penalty -${story.adminSelection.breakdown.penalty}`
                                : ''}
                            </p>
                          )}
                        </div>
                      )}
                      {isSafeExternalHttpUrl(story.source.url) && (
                        <a
                          href={story.source.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#1B365D] dark:text-[#8EB2E6] hover:underline underline-offset-4 pt-0.5"
                        >
                          <span>Verify original source</span>
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      )}
                    </li>
                  );
                })}
              </ol>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#ECEAE2] dark:border-[#242830] text-xs">
              <div className="space-y-0.5">
                <p className="font-semibold text-[#52514C] dark:text-[#AEACA4]">Learning Topic</p>
                <p className="text-[#141413] dark:text-[#EAE8E3]">{draftEdition.learningTopic.title}</p>
              </div>
              <div className="space-y-0.5">
                <p className="font-semibold text-[#52514C] dark:text-[#AEACA4]">Word of the Day</p>
                <p className="text-[#141413] dark:text-[#EAE8E3] font-serif italic">
                  {draftEdition.wordOfTheDay.word}
                </p>
              </div>
              <div className="space-y-0.5">
                <p className="font-semibold text-[#52514C] dark:text-[#AEACA4]">Did You Know</p>
                <p className="text-[#141413] dark:text-[#EAE8E3]">{draftEdition.didYouKnow.title}</p>
              </div>
              <div className="space-y-0.5">
                <p className="font-semibold text-[#52514C] dark:text-[#AEACA4]">Comprehension Quiz</p>
                <p className="text-[#141413] dark:text-[#EAE8E3]">
                  {draftEdition.quiz.length} verified questions
                </p>
              </div>
            </div>

            {/* Admin Google Session & Key confirmation */}
            <div className="pt-4 border-t border-[#ECEAE2] dark:border-[#242830] space-y-3">
              {isScheduledDraft && (
                <div className="pb-2">
                  <label
                    htmlFor="scheduled-admin-access-key-input"
                    className="block text-xs font-semibold tracking-[0.04em] text-[#52514C] dark:text-[#AEACA4]"
                  >
                    Administrator access key
                  </label>
                  <input
                    id="scheduled-admin-access-key-input"
                    type="password"
                    value={adminKey}
                    disabled={isBusy}
                    autoComplete="off"
                    onChange={(e) => {
                      setAdminKey(e.target.value);
                      if (error) setError('');
                    }}
                    placeholder="Required to authorize publishing this morning draft"
                    className="mt-2 w-full px-3 py-2 text-sm bg-white dark:bg-[#111214] text-[#141413] dark:text-[#F1EFEA] border border-[#C8C5BA] dark:border-[#363B45] rounded-sm focus:outline-none focus:border-[#1B365D] dark:focus:border-[#8EB2E6]"
                  />
                  <p className="mt-1.5 text-[11px] text-[#63615B] dark:text-[#9E9C94]">
                    Verified against the server environment and kept in memory for this session only.
                  </p>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-[#52514C] dark:text-[#AEACA4]">
                  {adminSignedIn ? (
                    <>
                      <CheckCircle2
                        className="w-4 h-4 text-[#14532D] dark:text-[#86EFAC] shrink-0"
                        aria-hidden="true"
                      />
                      <span>
                        Signed in as{' '}
                        <strong className="text-[#141413] dark:text-[#EAE8E3]">
                          {authUser?.email}
                        </strong>
                      </span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>Administrator Google sign-in required to publish</span>
                    </>
                  )}
                </div>

                {adminSignedIn ? (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleAdminSignOut}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#52514C] dark:text-[#B4B2AA] border border-[#C8C5BA] dark:border-[#363B45] rounded-sm hover:bg-[#F0EEE8] dark:hover:bg-[#22262E] cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Sign out</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleAdminSignIn}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-[#141413] dark:text-[#EAE8E3] border border-[#C8C5BA] dark:border-[#363B45] rounded-sm hover:bg-[#F0EEE8] dark:hover:bg-[#22262E] cursor-pointer"
                  >
                    {signingIn ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>Sign in as Admin</span>
                  </button>
                )}
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="p-4 bg-[#FDF2F2] dark:bg-[#271516] border border-[#E5B8B8] dark:border-[#6B2F31] text-sm text-[#7F1D1D] dark:text-[#FECACA] flex items-start gap-2.5"
              >
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                <p className="leading-relaxed">{error}</p>
              </div>
            )}

            <div className="pt-2 flex flex-wrap items-center justify-end gap-3">
              <button
                type="button"
                disabled={isBusy}
                onClick={async () => {
                  const targetDate = draftEdition?.isoDate;
                  if (isScheduledDraft && targetDate && onScheduledDraftDiscarded) {
                    await onScheduledDraftDiscarded(targetDate);
                  }
                  setDraftEdition(null);
                  setError('');
                  if (isScheduledDraft) {
                    onClose();
                  }
                }}
                className="px-4 py-2 text-xs font-medium text-[#141413] dark:text-[#EAE8E3] border border-[#C8C5BA] dark:border-[#363B45] rounded-sm hover:bg-[#F0EEE8] dark:hover:bg-[#22262E] disabled:opacity-50 transition-colors cursor-pointer min-h-[40px]"
              >
                Discard Draft
              </button>

              <button
                type="button"
                disabled={
                  isBusy ||
                  !adminSignedIn ||
                  draftDateAlreadyPublished ||
                  adminKey.trim().length === 0
                }
                onClick={handlePublishDraft}
                className="inline-flex items-center gap-2 px-5 py-2 text-xs font-medium text-[#FAFAF7] dark:text-[#111214] bg-[#14532D] dark:bg-[#86EFAC] rounded-sm hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed transition-opacity cursor-pointer min-h-[40px]"
              >
                {publishing ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    <span>Publishing to shared archive...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Publish Official Edition</span>
                  </>
                )}
              </button>
            </div>
          </div>
        ) : (
          /* Step 1: Feed Selection & Draft Generation */
          <>
            <p className="mt-4 text-sm leading-relaxed text-[#45443F] dark:text-[#C5C3BC]">
              Fetches headlines, publication dates, original URLs, and brief excerpts from the
              selected public AI and technology RSS feeds on the server, filters out unrelated news,
              and prepares an unpublished draft for your review. Visitors never see a draft until
              you explicitly publish it to the shared newspaper archive.
            </p>

            <div className="mt-6">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#ECEAE2] dark:border-[#242830]">
                <h3 className="text-xs font-semibold tracking-[0.04em] text-[#52514C] dark:text-[#AEACA4]">
                  Configured public RSS feeds
                </h3>
                <span className="text-xs text-[#63615B] dark:text-[#9E9C94] tabular-nums">
                  {effectiveSelectedIds.length} selected
                </span>
              </div>

              {loadingSources ? (
                <div className="py-6 flex items-center gap-2 text-sm text-[#52514C] dark:text-[#AEACA4]">
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>Loading configured sources...</span>
                </div>
              ) : sources.length === 0 ? (
                <p className="py-6 text-sm text-[#52514C] dark:text-[#AEACA4]">
                  No public RSS sources are currently available from the server configuration.
                </p>
              ) : (
                <ul className="divide-y divide-[#ECEAE2] dark:divide-[#242830]">
                  {sources.map((src) => {
                    const checked = effectiveSelectedIds.includes(src.id);
                    return (
                      <li key={src.id} className="py-3.5">
                        <label
                          className={`flex items-start gap-3 ${
                            src.enabled ? 'cursor-pointer' : 'opacity-50 cursor-not-allowed'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={!src.enabled || isBusy}
                            onChange={() => toggleSource(src.id)}
                            className="mt-1 accent-[#1B365D] dark:accent-[#8EB2E6] shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-[#141413] dark:text-[#F1EFEA]">
                              {src.name}{' '}
                              <span className="font-normal text-xs text-[#63615B] dark:text-[#9E9C94]">
                                · {src.category}
                              </span>
                            </p>
                            <p className="mt-0.5 text-xs leading-relaxed text-[#52514C] dark:text-[#AEACA4]">
                              {src.licenseNote}
                            </p>
                          </div>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="mt-4 pt-4 border-t border-[#ECEAE2] dark:border-[#242830] space-y-3">
              <label className="flex items-start gap-2.5 cursor-pointer text-xs text-[#3E3D39] dark:text-[#D5D3CC]">
                <input
                  type="checkbox"
                  checked={allowExtendedFreshness}
                  disabled={isBusy}
                  onChange={(e) => {
                    setAllowExtendedFreshness(e.target.checked);
                    if (error) setError('');
                  }}
                  className="mt-0.5 accent-[#1B365D] dark:accent-[#8EB2E6] shrink-0"
                />
                <span className="leading-relaxed">
                  <strong>Approve 48-hour fallback window</strong> (default is strictly last 24
                  hours). Only enable this if you explicitly want to allow stories published 24–48
                  hours ago; older stories will be clearly labeled.
                </span>
              </label>

              <p className="text-xs leading-relaxed text-[#63615B] dark:text-[#9E9C94]">
                <strong>Editorial safeguards:</strong> Only articles published within the last{' '}
                {allowExtendedFreshness ? '48 hours (admin fallback approved)' : '24 hours'} relative
                to server UTC time are eligible. Cross-edition checks run against{' '}
                {sharedEditions.length} shared published edition
                {sharedEditions.length === 1 ? '' : 's'} to avoid repeating stories (
                {REPETITION_WINDOWS_DAYS.stories}d), learning topics (
                {REPETITION_WINDOWS_DAYS.learningTopics}d), and vocabulary, facts, or quiz questions (
                {REPETITION_WINDOWS_DAYS.vocabularyWords}d).{' '}
                {scheduledStatus?.schedulerConfigured
                  ? `Scheduled morning draft active (${scheduledStatus.schedule.timeLabelIst} / ${scheduledStatus.schedule.timeLabelUtc}, manual review required).`
                  : 'Scheduled morning draft awaits server scheduler configuration and external cron setup.'}
              </p>
            </div>

            <div className="mt-5 pt-4 border-t border-[#ECEAE2] dark:border-[#242830] space-y-4">
              <div>
                <label
                  htmlFor="admin-access-key-input"
                  className="block text-xs font-semibold tracking-[0.04em] text-[#52514C] dark:text-[#AEACA4]"
                >
                  Administrator access key
                </label>
                <input
                  id="admin-access-key-input"
                  type="password"
                  value={adminKey}
                  disabled={isBusy}
                  autoComplete="off"
                  onChange={(e) => {
                    setAdminKey(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="Required to authorize generation & publishing"
                  className="mt-2 w-full px-3 py-2 text-sm bg-white dark:bg-[#111214] text-[#141413] dark:text-[#F1EFEA] border border-[#C8C5BA] dark:border-[#363B45] rounded-sm focus:outline-none focus:border-[#1B365D] dark:focus:border-[#8EB2E6]"
                />
                <p className="mt-1.5 text-xs text-[#63615B] dark:text-[#9E9C94]">
                  Verified against the server environment and kept in memory for this session only.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <span className="text-xs text-[#63615B] dark:text-[#9E9C94]">
                  {adminSignedIn
                    ? `Admin signed in: ${authUser?.email}`
                    : 'Admin Google sign-in is only needed when publishing.'}
                </span>
                {adminSignedIn ? (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleAdminSignOut}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#52514C] dark:text-[#B4B2AA] hover:text-[#141413] dark:hover:text-[#F1EFEA] cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Sign out</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleAdminSignIn}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1B365D] dark:text-[#8EB2E6] hover:underline underline-offset-4 cursor-pointer"
                  >
                    {signingIn ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span>Admin sign in</span>
                  </button>
                )}
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="mt-5 p-4 bg-[#FDF2F2] dark:bg-[#271516] border border-[#E5B8B8] dark:border-[#6B2F31] text-sm text-[#7F1D1D] dark:text-[#FECACA] space-y-2"
              >
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                  <p className="leading-relaxed">{error}</p>
                </div>
                {sourceDiagnostics.length > 0 && (
                  <ul className="pl-6 list-disc text-xs space-y-0.5">
                    {sourceDiagnostics.map((d) => (
                      <li key={d.name}>
                        {d.name}:{' '}
                        {d.succeeded
                          ? `${d.itemCount} item(s) collected`
                          : d.error ?? 'Unavailable'}
                      </li>
                    ))}
                  </ul>
                )}
                {!allowExtendedFreshness &&
                  typeof fallback48hEligibleCount === 'number' &&
                  fallback48hEligibleCount >= 3 && (
                    <div className="pt-2 border-t border-[#E5B8B8]/60 dark:border-[#6B2F31]">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setAllowExtendedFreshness(true);
                          setError('');
                        }}
                        className="text-xs font-semibold underline underline-offset-4 hover:opacity-80 cursor-pointer"
                      >
                        Approve 48-hour fallback ({fallback48hEligibleCount} eligible stories
                        available)
                      </button>
                    </div>
                  )}
              </div>
            )}

            <div className="mt-6 flex flex-wrap items-center justify-end gap-3">
              <button
                type="button"
                disabled={isBusy}
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium text-[#141413] dark:text-[#EAE8E3] border border-[#C8C5BA] dark:border-[#363B45] rounded-sm hover:bg-[#F0EEE8] dark:hover:bg-[#22262E] disabled:opacity-50 transition-colors cursor-pointer min-h-[40px]"
              >
                Cancel
              </button>

              <button
                type="button"
                disabled={
                  isBusy ||
                  loadingSources ||
                  effectiveSelectedIds.length === 0 ||
                  adminKey.trim().length === 0
                }
                onClick={handleGenerateDraft}
                className="inline-flex items-center gap-2 px-5 py-2 text-xs font-medium text-[#FAFAF7] dark:text-[#111214] bg-[#1B365D] dark:bg-[#8EB2E6] rounded-sm hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed transition-opacity cursor-pointer min-h-[40px]"
              >
                {generating ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    <span>Collecting feeds &amp; drafting...</span>
                  </>
                ) : (
                  <>
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Generate Draft Edition</span>
                  </>
                )}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
