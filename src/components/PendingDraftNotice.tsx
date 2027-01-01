import { AlertCircle, CheckCircle2, FileClock, Loader2, Trash2 } from 'lucide-react';
import { formatPublicationTimestampIst } from '../utils/editions';
import { formatDraftTriggerLabel, type ScheduledStatusSnapshot } from '../utils/scheduledDraft';

interface PendingDraftNoticeProps {
  isAdmin: boolean;
  status: ScheduledStatusSnapshot | null;
  storageError?: string;
  alreadyPublishedInFirestore?: boolean;
  busy?: boolean;
  onReviewDraft: () => void;
  onDiscardDraft: (dateKey: string) => void;
  onSyncPublishedDraft?: (dateKey: string) => void;
  onOpenManualGenerator: () => void;
}

/**
 * Quiet administrator-only banner notifying the editor when a scheduled morning
 * draft is waiting for review, when a published edition still needs its draft
 * record synced, when draft storage is unavailable, or when a scheduled run failed.
 * Never renders anything for ordinary visitors.
 */
export function PendingDraftNotice({
  isAdmin,
  status,
  storageError = '',
  alreadyPublishedInFirestore = false,
  busy = false,
  onReviewDraft,
  onDiscardDraft,
  onSyncPublishedDraft,
  onOpenManualGenerator,
}: PendingDraftNoticeProps) {
  if (!isAdmin) return null;

  if (storageError) {
    return (
      <section
        aria-label="Draft storage status notice"
        className="mt-4 px-4 py-3 bg-[#FDF2F2] dark:bg-[#271516] border border-[#E5B8B8] dark:border-[#6B2F31] text-xs text-[#7F1D1D] dark:text-[#FECACA] no-print"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <div className="space-y-0.5">
              <p className="font-semibold">Private draft storage unavailable (admin only)</p>
              <p className="leading-relaxed opacity-95">{storageError}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenManualGenerator}
            className="px-3 py-1.5 text-xs font-medium border border-[#E5B8B8] dark:border-[#7C3A3D] rounded-sm hover:bg-[#F9E3E3] dark:hover:bg-[#351D1E] cursor-pointer whitespace-nowrap shrink-0"
          >
            Generate Manually
          </button>
        </div>
      </section>
    );
  }

  if (!status) return null;

  const summary = status.pendingDraftSummary;
  if (status.hasPendingDraft && summary) {
    if (alreadyPublishedInFirestore) {
      return (
        <section
          aria-label="Published draft sync notice"
          className="mt-4 px-4 py-3.5 bg-[#EDF5F0] dark:bg-[#17261D] border border-[#B7D8C2] dark:border-[#2C523B] text-xs text-[#14532D] dark:text-[#BBF7D0] no-print"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2 min-w-0">
              <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              <div className="space-y-0.5">
                <p className="font-semibold">
                  Edition {summary.dateKey} (IST) is already published in Firestore
                </p>
                <p className="leading-relaxed opacity-90">
                  The draft record in private storage has not been marked published yet. Sync its
                  status below to clear this reminder safely without republishing.
                </p>
              </div>
            </div>

            {onSyncPublishedDraft && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onSyncPublishedDraft(summary.dateKey)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-[#14532D] dark:bg-[#86EFAC] text-[#FAFAF7] dark:text-[#111214] rounded-sm hover:opacity-90 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                <span>Sync Draft Status</span>
              </button>
            )}
          </div>
        </section>
      );
    }

    return (
      <section
        aria-label="Pending Morning Draft notification"
        className="mt-4 px-4 py-3.5 bg-[#F2F5F9] dark:bg-[#1B222C] border border-[#CBD5E1] dark:border-[#2E3B4E] text-xs text-[#1B365D] dark:text-[#C8DBF5] no-print"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2">
              <FileClock className="w-4 h-4 shrink-0" aria-hidden="true" />
              <p className="font-semibold tracking-[0.02em]">
                Pending Morning Draft · {summary.dateKey} (IST)
              </p>
            </div>
            <p className="leading-relaxed opacity-90">
              Unpublished draft created {formatPublicationTimestampIst(summary.createdAt || summary.generatedAt)}{' '}
              · Origin: {formatDraftTriggerLabel(summary.trigger)} · Strict 24-hour freshness window (
              {summary.storyCount} stories).
              {summary.leadHeadline ? ` Lead: “${summary.leadHeadline}”.` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={busy}
              onClick={onReviewDraft}
              className="px-3.5 py-2 text-xs font-medium bg-[#1B365D] dark:bg-[#8EB2E6] text-[#FAFAF7] dark:text-[#111214] rounded-sm hover:opacity-90 disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              Review Draft
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onDiscardDraft(summary.dateKey)}
              className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium border border-[#CBD5E1] dark:border-[#3A4B63] text-[#1B365D] dark:text-[#C8DBF5] rounded-sm hover:bg-[#E7EEF6] dark:hover:bg-[#232D3B] disabled:opacity-50 cursor-pointer whitespace-nowrap"
            >
              {busy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>Discard</span>
            </button>
          </div>
        </div>
      </section>
    );
  }

  const latest = status.latestStatus;
  if (latest && latest.outcome === 'failed') {
    return (
      <section
        aria-label="Scheduled draft status notice"
        className="mt-4 px-4 py-3 bg-[#FDF6E9] dark:bg-[#2A2215] border border-[#E5C98B] dark:border-[#6B5325] text-xs text-[#7C4D0C] dark:text-[#FDE68A] no-print"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <div className="space-y-0.5">
              <p className="font-semibold">
                Morning draft generation failed for {latest.dateKey} (IST, attempt{' '}
                {latest.attemptCount})
              </p>
              <p className="leading-relaxed opacity-95">
                {latest.reason} Recorded {formatPublicationTimestampIst(latest.timestamp)}.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenManualGenerator}
            className="px-3 py-1.5 text-xs font-medium border border-[#D8B467] dark:border-[#7B602B] rounded-sm hover:bg-[#F7EBCE] dark:hover:bg-[#382E1C] cursor-pointer whitespace-nowrap shrink-0"
          >
            Generate Manually
          </button>
        </div>
      </section>
    );
  }

  return null;
}
