import type { User } from 'firebase/auth';
import type { ContentHistoryPayload, Edition, GenerationApiResponse } from '../types/edition';
import { mapGeneratedResponseToDraftEdition } from './editions';

export type DraftTrigger = 'scheduled' | 'manual_dispatch' | 'manual_cli' | 'manual_api';

export function formatDraftTriggerLabel(trigger?: DraftTrigger): string {
  switch (trigger) {
    case 'scheduled':
      return 'Scheduled (07:00 IST)';
    case 'manual_dispatch':
      return 'Manual Workflow Dispatch';
    case 'manual_cli':
      return 'Manual CLI';
    case 'manual_api':
      return 'Manual API';
    default:
      return 'Stored Draft';
  }
}

export interface ScheduledStatusSnapshot {
  schedule: {
    cronUtc: string;
    hourUtc: number;
    minuteUtc: number;
    timeLabelUtc: string;
    timeLabelIst: string;
    timezone: string;
    editionTimezone: string;
    freshnessWindowHours: 24;
    allowExtendedFreshness: false;
    autoPublish: false;
    maxDraftsPerDate: 1;
    endpointPath: string;
  };
  schedulerConfigured: boolean;
  hasPendingDraft: boolean;
  pendingDraftSummary: {
    dateKey: string;
    timezone: 'Asia/Kolkata';
    trigger?: DraftTrigger;
    generatedAt: string;
    createdAt: string;
    scheduledForUtc: string | null;
    scheduledForIst: string | null;
    freshnessWindowHours: 24;
    storyCount: number;
    leadHeadline: string;
    collectedCount: number;
    lowValueSkippedCount: number;
    offTopicSkippedCount: number;
    eventsMergedCount: number;
  } | null;
  latestStatus: {
    outcome: 'succeeded' | 'skipped' | 'failed';
    dateKey: string;
    timestamp: string;
    code: string;
    reason: string;
    eligibleCount?: number;
    attemptCount: number;
    freshnessWindowHours: 24;
    autoPublished: false;
  } | null;
  recentRuns: Array<{
    outcome: 'succeeded' | 'skipped' | 'failed';
    dateKey: string;
    timestamp: string;
    code: string;
    reason: string;
    eligibleCount?: number;
    attemptCount: number;
    freshnessWindowHours: 24;
    autoPublished: false;
  }>;
  historyUpdatedAt: string | null;
  storage: {
    mode: 'github-private-repo';
    configured: boolean;
    note: string;
  };
}

export interface StoredMorningDraftPayload extends GenerationApiResponse {
  id: string;
  dateKey: string;
  timezone: 'Asia/Kolkata';
  status: 'draft' | 'published' | 'discarded';
  trigger?: DraftTrigger;
  createdAt: string;
  scheduledForUtc: string | null;
  scheduledForIst: string | null;
}

async function getAdminAuthHeaders(user: User): Promise<Record<string, string>> {
  const idToken = await user.getIdToken();
  return {
    Authorization: `Bearer ${idToken}`,
    'Content-Type': 'application/json',
  };
}

export async function fetchScheduledStatus(user: User): Promise<ScheduledStatusSnapshot> {
  const headers = await getAdminAuthHeaders(user);
  const res = await fetch('/api/scheduled/status', { headers });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? 'Could not load scheduled draft status.');
  }
  return (await res.json()) as ScheduledStatusSnapshot;
}

export async function fetchPendingMorningDraft(
  user: User
): Promise<StoredMorningDraftPayload | null> {
  const headers = await getAdminAuthHeaders(user);
  const res = await fetch('/api/scheduled/draft', { headers });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? 'Could not load the pending morning draft.');
  }
  const body = (await res.json()) as { draft: StoredMorningDraftPayload | null };
  return body.draft ?? null;
}

export async function discardPendingMorningDraft(user: User, dateKey: string): Promise<void> {
  const headers = await getAdminAuthHeaders(user);
  const res = await fetch('/api/scheduled/draft/discard', {
    method: 'POST',
    headers,
    body: JSON.stringify({ dateKey }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? 'Could not discard the pending morning draft.');
  }
}

export async function markPendingMorningDraftPublished(
  user: User,
  dateKey: string,
  contentHistory?: ContentHistoryPayload
): Promise<void> {
  const headers = await getAdminAuthHeaders(user);
  const res = await fetch('/api/scheduled/draft/mark-published', {
    method: 'POST',
    headers,
    body: JSON.stringify({ dateKey, contentHistory }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? 'Could not update scheduled draft status after publishing.');
  }
}

export async function syncScheduledContentHistory(
  user: User,
  contentHistory: ContentHistoryPayload
): Promise<void> {
  const headers = await getAdminAuthHeaders(user);
  const res = await fetch('/api/scheduled/history', {
    method: 'PUT',
    headers,
    body: JSON.stringify({ contentHistory }),
  });
  if (!res.ok) {
    // Non-blocking background sync for admin convenience
    return;
  }
}

export function mapStoredMorningDraftToDraftEdition(
  stored: StoredMorningDraftPayload,
  nextSequenceNumber: number
): Edition {
  return mapGeneratedResponseToDraftEdition(
    {
      edition: stored.edition,
      generatedAt: stored.generatedAt,
      model: stored.model,
      sourcesSummary: stored.sourcesSummary,
      collectedCount: stored.collectedCount,
      duplicatesRemoved: stored.duplicatesRemoved,
      eventsMergedCount: stored.eventsMergedCount,
      historySkippedCount: stored.historySkippedCount,
      offTopicSkippedCount: stored.offTopicSkippedCount,
      lowValueSkippedCount: stored.lowValueSkippedCount,
      qualitySkippedReasons: stored.qualitySkippedReasons,
      freshnessWindowHours: 24,
      usedFallbackFreshness: false,
    },
    nextSequenceNumber,
    stored.dateKey
  );
}
