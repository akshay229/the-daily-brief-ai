import type { ContentHistoryPayload } from '../src/types/edition.ts';
import type { PipelineSuccessPayload } from './pipeline.ts';
import { isValidUtcDateKey } from './publish.ts';

/**
 * Authoritative schedule configuration for The Daily Brief AI morning draft.
 * 07:00 AM IST (UTC+05:30) corresponds exactly to 01:30 UTC daily.
 *
 * NOTE: Scheduling (GitHub Actions cron) is NOT enabled yet in this phase.
 * When enabled later, it will invoke POST /api/scheduled/morning-draft with
 * Bearer SCHEDULER_SECRET.
 */
export const MORNING_DRAFT_SCHEDULE = {
  cronUtc: '30 1 * * *',
  hourUtc: 1,
  minuteUtc: 30,
  timeLabelUtc: '01:30 UTC',
  timeLabelIst: '07:00 AM IST',
  timezone: 'UTC',
  editionTimezone: 'Asia/Kolkata',
  freshnessWindowHours: 24 as const,
  allowExtendedFreshness: false as const,
  autoPublish: false as const,
  maxDraftsPerDate: 1 as const,
  endpointPath: '/api/scheduled/morning-draft',
} as const;

export const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export type ScheduledDraftStatus = 'draft' | 'published' | 'discarded';
export type ScheduledLockState = 'pending' | 'published' | 'discarded' | 'failed';
export type DraftTrigger = 'scheduled' | 'manual_dispatch' | 'manual_cli' | 'manual_api';

const VALID_DRAFT_TRIGGERS = new Set<DraftTrigger>([
  'scheduled',
  'manual_dispatch',
  'manual_cli',
  'manual_api',
]);

export function isDraftTrigger(value: unknown): value is DraftTrigger {
  return typeof value === 'string' && VALID_DRAFT_TRIGGERS.has(value as DraftTrigger);
}

/**
 * Infers the accurate draft generation trigger from GitHub Actions' built-in
 * non-secret `GITHUB_EVENT_NAME` context variable or an explicit `DRAFT_TRIGGER`.
 * Defaults to `'manual_cli'` for direct local runs.
 */
export function resolveDraftTriggerFromEnv(
  env: Record<string, string | undefined> = process.env
): DraftTrigger {
  const explicit = env.DRAFT_TRIGGER?.trim();
  if (explicit && isDraftTrigger(explicit)) {
    return explicit;
  }
  const eventName = env.GITHUB_EVENT_NAME?.trim().toLowerCase();
  if (eventName === 'schedule') return 'scheduled';
  if (eventName === 'workflow_dispatch') return 'manual_dispatch';
  return 'manual_cli';
}

export interface MorningDraftPipelineCounts {
  collectedCount?: number;
  excludedTooOldCount?: number;
  excludedFutureCount?: number;
  excludedMissingDateCount?: number;
  offTopicSkippedCount?: number;
  lowValueSkippedCount?: number;
  eventsMergedCount?: number;
  historySkippedCount?: number;
  duplicatesRemoved?: number;
  fallback48hEligibleCount?: number;
  failedFeedCount?: number;
}

const SAFE_REASON_KEY_RE = /^[a-z0-9_]{1,48}$/;

const PIPELINE_COUNT_KEYS = [
  'collectedCount',
  'excludedTooOldCount',
  'excludedFutureCount',
  'excludedMissingDateCount',
  'offTopicSkippedCount',
  'lowValueSkippedCount',
  'eventsMergedCount',
  'historySkippedCount',
  'duplicatesRemoved',
  'fallback48hEligibleCount',
  'failedFeedCount',
] as const;

export function sanitizeQualitySkippedReasons(
  raw: Record<string, number> | undefined
): Record<string, number> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const clean: Record<string, number> = {};
  let hasAny = false;
  for (const [key, value] of Object.entries(raw)) {
    if (!SAFE_REASON_KEY_RE.test(key)) continue;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) continue;
    clean[key] = Math.trunc(value);
    hasAny = true;
  }
  return hasAny ? clean : undefined;
}

export function sanitizePipelineCounts(
  raw: MorningDraftPipelineCounts | undefined
): MorningDraftPipelineCounts | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const clean: MorningDraftPipelineCounts = {};
  let hasAny = false;
  for (const key of PIPELINE_COUNT_KEYS) {
    const value = raw[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) continue;
    clean[key] = Math.trunc(value);
    hasAny = true;
  }
  return hasAny ? clean : undefined;
}

export interface MorningDraftRunStatus {
  outcome: 'succeeded' | 'skipped' | 'failed';
  dateKey: string;
  timestamp: string;
  code: string;
  reason: string;
  eligibleCount?: number;
  qualitySkippedReasons?: Record<string, number>;
  pipelineCounts?: MorningDraftPipelineCounts;
  attemptCount: number;
  freshnessWindowHours: 24;
  autoPublished: false;
}

export interface StoredMorningDraft {
  version: 1;
  id: string;
  dateKey: string; // IST edition date (YYYY-MM-DD), e.g., 2026-12-31
  timezone: 'Asia/Kolkata';
  status: ScheduledDraftStatus;
  trigger?: DraftTrigger;
  scheduledForUtc: string | null;
  scheduledForIst: string | null;
  createdAt: string;
  generatedAt: string;
  updatedAt: string;
  resolvedAt?: string | null;
  model: string;
  freshnessWindowHours: 24;
  usedFallbackFreshness: false;
  sourcesSummary: PipelineSuccessPayload['sourcesSummary'];
  collectedCount: number;
  duplicatesRemoved: number;
  historySkippedCount: number;
  offTopicSkippedCount: number;
  lowValueSkippedCount: number;
  qualitySkippedReasons: Record<string, number>;
  eventsMergedCount: number;
  edition: PipelineSuccessPayload['edition'];
}

export interface PendingDraftSummary {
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
}

export interface ScheduledStatusSnapshot {
  schedule: typeof MORNING_DRAFT_SCHEDULE;
  schedulerConfigured: boolean;
  hasPendingDraft: boolean;
  pendingDraftSummary: PendingDraftSummary | null;
  latestStatus: MorningDraftRunStatus | null;
  recentRuns: MorningDraftRunStatus[];
  historyUpdatedAt: string | null;
  storage: {
    mode: 'github-private-repo';
    configured: boolean;
    note: string;
  };
}

export interface DuplicateSkipResult {
  state: 'pending' | 'published' | 'discarded';
  code: 'DRAFT_ALREADY_PENDING' | 'EDITION_ALREADY_PUBLISHED' | 'DRAFT_ALREADY_DISCARDED';
  reason: string;
}

/**
 * Sanitized error thrown by persistent draft storage adapters.
 * Messages are guaranteed never to include access tokens or raw credentials.
 */
export class DraftStorageError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'DraftStorageError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface DraftStore {
  isConfigured(): boolean;
  getDuplicateSkipReason(dateKey: string): Promise<DuplicateSkipResult | null>;
  getPendingDraft(): Promise<StoredMorningDraft | null>;
  getDraftByDate(dateKey: string): Promise<StoredMorningDraft | null>;
  getStatusSnapshot(schedulerConfigured: boolean): Promise<ScheduledStatusSnapshot>;
  getContentHistory(): Promise<ContentHistoryPayload>;
  setContentHistory(rawHistory: unknown, updatedAtIso?: string): Promise<void>;
  recordSkipped(
    dateKey: string,
    code: string,
    reason: string,
    nowIso?: string
  ): Promise<MorningDraftRunStatus>;
  recordFailure(params: {
    dateKey: string;
    code: string;
    reason: string;
    eligibleCount?: number;
    qualitySkippedReasons?: Record<string, number>;
    pipelineCounts?: MorningDraftPipelineCounts;
    nowIso?: string;
  }): Promise<MorningDraftRunStatus>;
  saveGeneratedDraft(
    dateKey: string,
    payload: PipelineSuccessPayload,
    nowIso?: string,
    trigger?: DraftTrigger
  ): Promise<StoredMorningDraft>;
  discardPendingDraft(dateKey?: string, nowIso?: string): Promise<{ discarded: boolean; dateKey: string }>;
  markDraftPublished(
    dateKey?: string,
    updatedHistory?: unknown,
    nowIso?: string
  ): Promise<{ cleared: boolean; alreadyPublished: boolean; dateKey: string }>;
}

/**
 * Computes the canonical IST (Asia/Kolkata, UTC+05:30) edition date key (YYYY-MM-DD).
 * India Standard Time does not observe Daylight Saving Time, so the offset is exact year-round.
 */
export function getScheduledIstDateKey(nowMs = Date.now()): string {
  const istDate = new Date(nowMs + IST_OFFSET_MS);
  const y = istDate.getUTCFullYear();
  const m = String(istDate.getUTCMonth() + 1).padStart(2, '0');
  const d = String(istDate.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function validateEditionDateKey(dateKey: string): string {
  const trimmed = dateKey.trim();
  if (!isValidUtcDateKey(trimmed)) {
    throw new DraftStorageError(
      400,
      'INVALID_DATE_KEY',
      'Draft date key must be a valid calendar date in YYYY-MM-DD format.'
    );
  }
  return trimmed;
}

export function formatScheduledForUtcIso(dateKey: string): string {
  return `${dateKey}T${String(MORNING_DRAFT_SCHEDULE.hourUtc).padStart(2, '0')}:${String(
    MORNING_DRAFT_SCHEDULE.minuteUtc
  ).padStart(2, '0')}:00.000Z`;
}

export function formatScheduledForIstLabel(dateKey: string): string {
  return `${dateKey} 07:00 IST`;
}

export function summarizePendingDraft(
  draft: StoredMorningDraft | null
): PendingDraftSummary | null {
  if (!draft || draft.status !== 'draft') return null;
  return {
    dateKey: draft.dateKey,
    timezone: 'Asia/Kolkata',
    ...(draft.trigger ? { trigger: draft.trigger } : {}),
    generatedAt: draft.generatedAt,
    createdAt: draft.createdAt,
    scheduledForUtc: draft.scheduledForUtc ?? null,
    scheduledForIst: draft.scheduledForIst ?? null,
    freshnessWindowHours: 24,
    storyCount: draft.edition.stories.length,
    leadHeadline: draft.edition.stories[0]?.headline ?? '',
    collectedCount: draft.collectedCount,
    lowValueSkippedCount: draft.lowValueSkippedCount,
    offTopicSkippedCount: draft.offTopicSkippedCount,
    eventsMergedCount: draft.eventsMergedCount,
  };
}
