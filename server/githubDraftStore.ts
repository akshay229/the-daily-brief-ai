import type { ContentHistoryPayload } from '../src/types/edition.ts';
import { sanitizeContentHistory } from './history.ts';
import type { PipelineSuccessPayload } from './pipeline.ts';
import {
  DraftStorageError,
  MORNING_DRAFT_SCHEDULE,
  formatScheduledForIstLabel,
  formatScheduledForUtcIso,
  sanitizePipelineCounts,
  sanitizeQualitySkippedReasons,
  summarizePendingDraft,
  validateEditionDateKey,
  type DraftStore,
  type DraftTrigger,
  type DuplicateSkipResult,
  type MorningDraftPipelineCounts,
  type MorningDraftRunStatus,
  type ScheduledStatusSnapshot,
  type StoredMorningDraft,
} from './scheduler.ts';

const GITHUB_API_BASE = 'https://api.github.com';
const GITHUB_API_VERSION = '2022-11-28';
const GITHUB_REQUEST_TIMEOUT_MS = 10_000;
const REPO_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const MAX_RECENT_RUNS = 14;
const STATUS_PATH = 'state/status.json';
const HISTORY_PATH = 'state/history.json';

interface GitHubStatusFile {
  version: 1;
  activeDraftDateKey: string | null;
  latestStatus: MorningDraftRunStatus | null;
  recentRuns: MorningDraftRunStatus[];
  updatedAt: string;
}

interface GitHubHistoryFile {
  version: 1;
  contentHistory: ContentHistoryPayload;
  historyUpdatedAt: string | null;
}

interface GitHubFileResult<T> {
  exists: true;
  sha: string;
  data: T;
}

interface GitHubMissingResult {
  exists: false;
}

type GitHubReadResult<T> = GitHubFileResult<T> | GitHubMissingResult;

export interface GitHubDraftStoreOptions {
  token?: string;
  repo?: string;
  branch?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

function createEmptyHistory(): ContentHistoryPayload {
  return {
    stories: [],
    learningTopics: [],
    vocabularyWords: [],
    didYouKnowFacts: [],
    quizQuestions: [],
  };
}

function createEmptyStatusFile(): GitHubStatusFile {
  return {
    version: 1,
    activeDraftDateKey: null,
    latestStatus: null,
    recentRuns: [],
    updatedAt: new Date(0).toISOString(),
  };
}

function appendRecentRun(
  existing: MorningDraftRunStatus[],
  entry: MorningDraftRunStatus
): MorningDraftRunStatus[] {
  return [entry, ...existing].slice(0, MAX_RECENT_RUNS);
}

export function getDraftFilePath(dateKey: string): string {
  const valid = validateEditionDateKey(dateKey);
  return `drafts/${valid}.json`;
}

export function validateRepoSlug(rawRepo: string | undefined): { owner: string; repo: string } | null {
  if (typeof rawRepo !== 'string') return null;
  const trimmed = rawRepo.trim();
  if (!REPO_SLUG_RE.test(trimmed)) return null;
  const [owner, repo] = trimmed.split('/');
  if (!owner || !repo || owner === '.' || owner === '..' || repo === '.' || repo === '..') {
    return null;
  }
  return { owner, repo };
}

function encodeContentBase64(obj: unknown): string {
  return Buffer.from(`${JSON.stringify(obj, null, 2)}\n`, 'utf8').toString('base64');
}

function decodeContentBase64Json<T>(base64Content: string, pathLabel: string): T {
  try {
    const cleaned = base64Content.replace(/\s+/g, '');
    const raw = Buffer.from(cleaned, 'base64').toString('utf8');
    return JSON.parse(raw) as T;
  } catch {
    throw new DraftStorageError(
      502,
      'GITHUB_CORRUPT_DATA',
      `Stored JSON at ${pathLabel} in the private draft repository could not be parsed.`
    );
  }
}

function buildDuplicateReason(existing: StoredMorningDraft): DuplicateSkipResult {
  if (existing.status === 'published') {
    return {
      state: 'published',
      code: 'EDITION_ALREADY_PUBLISHED',
      reason: `The edition for ${existing.dateKey} (IST) has already been published.`,
    };
  }
  if (existing.status === 'discarded') {
    return {
      state: 'discarded',
      code: 'DRAFT_ALREADY_DISCARDED',
      reason: `The scheduled draft for ${existing.dateKey} (IST) was already reviewed and discarded by the administrator.`,
    };
  }
  return {
    state: 'pending',
    code: 'DRAFT_ALREADY_PENDING',
    reason: `A morning draft for ${existing.dateKey} (IST) is already waiting for administrator review.`,
  };
}

/**
 * Server-only persistent storage backed by a dedicated private GitHub repository
 * via the GitHub Contents REST API.
 *
 * Safeguards:
 * - Never falls back to local disk if GitHub storage is missing or unavailable.
 * - Uses create-only PUT (no sha) for drafts/YYYY-MM-DD.json so concurrent writes
 *   conflict atomically with HTTP 422 instead of creating duplicates or overwriting.
 * - Never overwrites an already-published edition record.
 * - Sanitizes all errors so tokens, headers, and credentials never leak.
 */
export class GitHubDraftStore implements DraftStore {
  private readonly explicitToken?: string;
  private readonly explicitRepo?: string;
  private readonly hasExplicitToken: boolean;
  private readonly hasExplicitRepo: boolean;
  private readonly branch?: string;
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options?: GitHubDraftStoreOptions) {
    this.hasExplicitToken = Boolean(options && 'token' in options);
    this.hasExplicitRepo = Boolean(options && 'repo' in options);
    this.explicitToken = options?.token;
    this.explicitRepo = options?.repo;
    this.branch = options?.branch?.trim() || undefined;
    this.fetchFn = options?.fetchFn ?? fetch;
    this.timeoutMs = options?.timeoutMs ?? GITHUB_REQUEST_TIMEOUT_MS;
  }

  private getCredentials(): { token: string; owner: string; repo: string } {
    const rawToken = this.hasExplicitToken ? this.explicitToken : process.env.GITHUB_DRAFT_TOKEN;
    const rawRepo = this.hasExplicitRepo ? this.explicitRepo : process.env.GITHUB_DRAFT_REPO;

    const token = typeof rawToken === 'string' ? rawToken.trim() : '';
    const repoStr = typeof rawRepo === 'string' ? rawRepo.trim() : '';

    if (!token || !repoStr) {
      throw new DraftStorageError(
        503,
        'GITHUB_STORAGE_NOT_CONFIGURED',
        'Private GitHub draft storage is not configured on the server. Set both GITHUB_DRAFT_TOKEN and GITHUB_DRAFT_REPO in server environment secrets.'
      );
    }

    const parsedRepo = validateRepoSlug(repoStr);
    if (!parsedRepo) {
      throw new DraftStorageError(
        503,
        'GITHUB_REPO_INVALID',
        'GITHUB_DRAFT_REPO must use the "owner/repository" format (without URL prefix or extra slashes).'
      );
    }

    return { token, owner: parsedRepo.owner, repo: parsedRepo.repo };
  }

  isConfigured(): boolean {
    try {
      this.getCredentials();
      return true;
    } catch {
      return false;
    }
  }

  private mapGitHubHttpError(status: number, headers: Headers, context: string): DraftStorageError {
    if (status === 401) {
      return new DraftStorageError(
        502,
        'GITHUB_AUTH_FAILED',
        'GitHub rejected the draft repository token (expired or invalid). Rotate GITHUB_DRAFT_TOKEN in server secrets.'
      );
    }
    if (status === 403) {
      const remaining = headers.get('x-ratelimit-remaining');
      if (remaining === '0') {
        return new DraftStorageError(
          429,
          'GITHUB_RATE_LIMITED',
          'GitHub API rate limit reached for the draft repository. Please retry shortly.'
        );
      }
      return new DraftStorageError(
        502,
        'GITHUB_ACCESS_DENIED',
        'GitHub denied access to the private draft repository. Verify the token has Contents read/write permission for that repository.'
      );
    }
    if (status === 404) {
      return new DraftStorageError(
        502,
        'GITHUB_REPO_NOT_FOUND',
        'The configured private draft repository could not be found or is inaccessible with the current token.'
      );
    }
    if (status === 409) {
      return new DraftStorageError(
        409,
        'GITHUB_WRITE_CONFLICT',
        `Concurrent update detected while writing ${context} in the draft repository. Retry the request.`
      );
    }
    if (status === 422) {
      return new DraftStorageError(
        409,
        'DRAFT_ALREADY_EXISTS',
        `A record already exists at ${context} in the private draft repository.`
      );
    }
    return new DraftStorageError(
      502,
      'GITHUB_STORAGE_UNAVAILABLE',
      `Private GitHub draft storage returned HTTP ${status} while accessing ${context}.`
    );
  }

  private async githubRequest(
    url: string,
    init: RequestInit,
    token: string,
    context: string
  ): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    timer.unref?.();

    try {
      return await this.fetchFn(url, {
        ...init,
        signal: controller.signal,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': GITHUB_API_VERSION,
          'User-Agent': 'the-daily-brief-ai',
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        },
      });
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      throw new DraftStorageError(
        502,
        'GITHUB_STORAGE_UNAVAILABLE',
        isAbort
          ? `Timed out while contacting private GitHub draft storage for ${context}.`
          : `Could not reach private GitHub draft storage for ${context}.`
      );
    } finally {
      clearTimeout(timer);
    }
  }

  private buildContentsUrl(owner: string, repo: string, filePath: string, includeRef = true): string {
    const encodedPath = filePath
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    const base = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
      repo
    )}/contents/${encodedPath}`;
    if (includeRef && this.branch) {
      return `${base}?ref=${encodeURIComponent(this.branch)}`;
    }
    return base;
  }

  /**
   * Checks whether the configured repository exists and is private.
   * Never returns tokens or sensitive headers.
   */
  async verifyPrivateRepoAccess(): Promise<{ isPrivate: boolean }> {
    const { token, owner, repo } = this.getCredentials();
    const url = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
    const res = await this.githubRequest(url, { method: 'GET' }, token, 'repository metadata');
    if (!res.ok) {
      throw this.mapGitHubHttpError(res.status, res.headers, 'repository metadata');
    }
    const meta = (await res.json()) as { private?: unknown };
    return { isPrivate: meta.private === true };
  }

  private async readJsonFile<T>(filePath: string): Promise<GitHubReadResult<T>> {
    const { token, owner, repo } = this.getCredentials();
    const url = this.buildContentsUrl(owner, repo, filePath, true);
    const res = await this.githubRequest(url, { method: 'GET' }, token, filePath);

    if (res.status === 404) {
      return { exists: false };
    }
    if (!res.ok) {
      throw this.mapGitHubHttpError(res.status, res.headers, filePath);
    }

    const body = (await res.json()) as { sha?: unknown; content?: unknown; encoding?: unknown };
    if (typeof body.sha !== 'string' || typeof body.content !== 'string') {
      throw new DraftStorageError(
        502,
        'GITHUB_CORRUPT_DATA',
        `Unexpected response structure when reading ${filePath} from GitHub storage.`
      );
    }
    return {
      exists: true,
      sha: body.sha,
      data: decodeContentBase64Json<T>(body.content, filePath),
    };
  }

  private async writeJsonFile(
    filePath: string,
    payload: unknown,
    message: string,
    options?: { sha?: string; createOnly?: boolean }
  ): Promise<{ sha: string }> {
    const { token, owner, repo } = this.getCredentials();
    const url = this.buildContentsUrl(owner, repo, filePath, false);

    const requestBody: Record<string, unknown> = {
      message,
      content: encodeContentBase64(payload),
    };
    if (this.branch) {
      requestBody.branch = this.branch;
    }
    // Strictly omit `sha` on create-only writes so GitHub rejects duplicates atomically with HTTP 422
    if (!options?.createOnly && options?.sha) {
      requestBody.sha = options.sha;
    }

    const res = await this.githubRequest(
      url,
      { method: 'PUT', body: JSON.stringify(requestBody) },
      token,
      filePath
    );

    if (!res.ok) {
      throw this.mapGitHubHttpError(res.status, res.headers, filePath);
    }

    const body = (await res.json()) as { content?: { sha?: unknown } };
    const sha = typeof body.content?.sha === 'string' ? body.content.sha : '';
    return { sha };
  }

  private async readStatusFile(): Promise<{ sha?: string; data: GitHubStatusFile }> {
    const existing = await this.readJsonFile<GitHubStatusFile>(STATUS_PATH);
    if (!existing.exists) {
      return { data: createEmptyStatusFile() };
    }
    const raw = existing.data;
    return {
      sha: existing.sha,
      data: {
        version: 1,
        activeDraftDateKey:
          typeof raw.activeDraftDateKey === 'string' ? raw.activeDraftDateKey : null,
        latestStatus: raw.latestStatus ?? null,
        recentRuns: Array.isArray(raw.recentRuns) ? raw.recentRuns.slice(0, MAX_RECENT_RUNS) : [],
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date(0).toISOString(),
      },
    };
  }

  private async updateStatusFile(
    updater: (current: GitHubStatusFile) => GitHubStatusFile,
    commitMessage: string
  ): Promise<GitHubStatusFile> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const current = await this.readStatusFile();
      const next = updater(current.data);
      try {
        await this.writeJsonFile(STATUS_PATH, next, commitMessage, { sha: current.sha });
        return next;
      } catch (err) {
        if (err instanceof DraftStorageError && err.statusCode === 409 && attempt === 0) {
          continue;
        }
        throw err;
      }
    }
    throw new DraftStorageError(
      409,
      'GITHUB_WRITE_CONFLICT',
      'Could not update scheduled status metadata due to concurrent modifications.'
    );
  }

  private async readDraftRecord(
    dateKey: string
  ): Promise<{ exists: false } | { exists: true; sha: string; draft: StoredMorningDraft }> {
    const filePath = getDraftFilePath(dateKey);
    const res = await this.readJsonFile<StoredMorningDraft>(filePath);
    if (!res.exists) return { exists: false };
    const draft = res.data;
    if (!draft || typeof draft !== 'object' || draft.dateKey !== dateKey || !draft.status) {
      throw new DraftStorageError(
        502,
        'GITHUB_CORRUPT_DATA',
        `Stored draft record at ${filePath} is malformed.`
      );
    }
    return { exists: true, sha: res.sha, draft };
  }

  /**
   * Lists the most recent draft file date keys (YYYY-MM-DD) from drafts/ directory
   * as a reliable fallback if state/status.json is absent or out of sync.
   */
  private async findLatestDraftDateKeyInRepo(): Promise<string | null> {
    const { token, owner, repo } = this.getCredentials();
    const url = this.buildContentsUrl(owner, repo, 'drafts', true);
    const res = await this.githubRequest(url, { method: 'GET' }, token, 'drafts');
    if (res.status === 404) return null;
    if (!res.ok) {
      throw this.mapGitHubHttpError(res.status, res.headers, 'drafts');
    }
    const items = (await res.json()) as Array<{ name?: unknown; type?: unknown }>;
    if (!Array.isArray(items)) return null;

    const dateKeys = items
      .filter((item) => item.type === 'file' && typeof item.name === 'string')
      .map((item) => String(item.name))
      .filter((name) => /^\d{4}-\d{2}-\d{2}\.json$/.test(name))
      .map((name) => name.slice(0, 10))
      .sort((a, b) => b.localeCompare(a));

    return dateKeys[0] ?? null;
  }

  async getDraftByDate(dateKey: string): Promise<StoredMorningDraft | null> {
    const validKey = validateEditionDateKey(dateKey);
    const res = await this.readDraftRecord(validKey);
    return res.exists ? res.draft : null;
  }

  async getDuplicateSkipReason(dateKey: string): Promise<DuplicateSkipResult | null> {
    const validKey = validateEditionDateKey(dateKey);
    const res = await this.readDraftRecord(validKey);
    if (!res.exists) return null;
    return buildDuplicateReason(res.draft);
  }

  async getPendingDraft(): Promise<StoredMorningDraft | null> {
    const { data: statusData } = await this.readStatusFile();
    if (statusData.activeDraftDateKey) {
      const record = await this.readDraftRecord(statusData.activeDraftDateKey);
      if (record.exists && record.draft.status === 'draft') {
        return record.draft;
      }
    }

    // Fallback scan of drafts/ keeps recovery clean even if state/status.json was stale or missing
    const latestDateKey = await this.findLatestDraftDateKeyInRepo();
    if (!latestDateKey) return null;
    const latestRecord = await this.readDraftRecord(latestDateKey);
    if (latestRecord.exists && latestRecord.draft.status === 'draft') {
      return latestRecord.draft;
    }
    return null;
  }

  async getStatusSnapshot(schedulerConfigured: boolean): Promise<ScheduledStatusSnapshot> {
    const configured = this.isConfigured();
    // Validate configuration upfront so missing/invalid GitHub secrets fail clearly with 503
    this.getCredentials();

    const [{ data: statusData }, { data: historyData }] = await Promise.all([
      this.readStatusFile(),
      this.readHistoryFile(),
    ]);

    let pendingDraft: StoredMorningDraft | null = null;
    if (statusData.activeDraftDateKey) {
      const record = await this.readDraftRecord(statusData.activeDraftDateKey);
      if (record.exists && record.draft.status === 'draft') {
        pendingDraft = record.draft;
      }
    } else {
      const latestDateKey = await this.findLatestDraftDateKeyInRepo();
      if (latestDateKey) {
        const record = await this.readDraftRecord(latestDateKey);
        if (record.exists && record.draft.status === 'draft') {
          pendingDraft = record.draft;
        }
      }
    }

    return {
      schedule: MORNING_DRAFT_SCHEDULE,
      schedulerConfigured,
      hasPendingDraft: Boolean(pendingDraft),
      pendingDraftSummary: summarizePendingDraft(pendingDraft),
      latestStatus: statusData.latestStatus,
      recentRuns: statusData.recentRuns,
      historyUpdatedAt: historyData.historyUpdatedAt,
      storage: {
        mode: 'github-private-repo',
        configured,
        note: 'Drafts persist in the dedicated private GitHub repository using create-only writes keyed by IST edition date (drafts/YYYY-MM-DD.json). Scheduling automation is currently disabled.',
      },
    };
  }

  private async readHistoryFile(): Promise<{ sha?: string; data: GitHubHistoryFile }> {
    const existing = await this.readJsonFile<GitHubHistoryFile>(HISTORY_PATH);
    if (!existing.exists) {
      return {
        data: {
          version: 1,
          contentHistory: createEmptyHistory(),
          historyUpdatedAt: null,
        },
      };
    }
    return {
      sha: existing.sha,
      data: {
        version: 1,
        contentHistory: sanitizeContentHistory(existing.data?.contentHistory),
        historyUpdatedAt:
          typeof existing.data?.historyUpdatedAt === 'string'
            ? existing.data.historyUpdatedAt
            : null,
      },
    };
  }

  async getContentHistory(): Promise<ContentHistoryPayload> {
    const { data } = await this.readHistoryFile();
    return data.contentHistory;
  }

  async setContentHistory(
    rawHistory: unknown,
    updatedAtIso = new Date().toISOString()
  ): Promise<void> {
    const sanitized = sanitizeContentHistory(rawHistory);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const current = await this.readHistoryFile();
      try {
        await this.writeJsonFile(
          HISTORY_PATH,
          {
            version: 1,
            contentHistory: sanitized,
            historyUpdatedAt: updatedAtIso,
          } satisfies GitHubHistoryFile,
          `Update cross-edition history (${updatedAtIso.slice(0, 10)})`,
          { sha: current.sha }
        );
        return;
      } catch (err) {
        if (err instanceof DraftStorageError && err.statusCode === 409 && attempt === 0) {
          continue;
        }
        throw err;
      }
    }
  }

  async recordSkipped(
    dateKey: string,
    code: string,
    reason: string,
    nowIso = new Date().toISOString()
  ): Promise<MorningDraftRunStatus> {
    const validKey = validateEditionDateKey(dateKey);
    let recorded!: MorningDraftRunStatus;

    await this.updateStatusFile((current) => {
      const priorForDate =
        current.latestStatus?.dateKey === validKey ? current.latestStatus.attemptCount : 0;
      recorded = {
        outcome: 'skipped',
        dateKey: validKey,
        timestamp: nowIso,
        code,
        reason,
        attemptCount: priorForDate + 1,
        freshnessWindowHours: 24,
        autoPublished: false,
      };
      return {
        ...current,
        latestStatus: recorded,
        recentRuns: appendRecentRun(current.recentRuns, recorded),
        updatedAt: nowIso,
      };
    }, `Record skipped draft run for ${validKey}`);

    return recorded;
  }

  async recordFailure(params: {
    dateKey: string;
    code: string;
    reason: string;
    eligibleCount?: number;
    qualitySkippedReasons?: Record<string, number>;
    pipelineCounts?: MorningDraftPipelineCounts;
    nowIso?: string;
  }): Promise<MorningDraftRunStatus> {
    const validKey = validateEditionDateKey(params.dateKey);
    const nowIso = params.nowIso ?? new Date().toISOString();
    const cleanReasons = sanitizeQualitySkippedReasons(params.qualitySkippedReasons);
    const cleanCounts = sanitizePipelineCounts(params.pipelineCounts);
    let recorded!: MorningDraftRunStatus;

    await this.updateStatusFile((current) => {
      const priorForDate =
        current.latestStatus?.dateKey === validKey ? current.latestStatus.attemptCount : 0;
      recorded = {
        outcome: 'failed',
        dateKey: validKey,
        timestamp: nowIso,
        code: params.code,
        reason: params.reason,
        ...(typeof params.eligibleCount === 'number'
          ? { eligibleCount: params.eligibleCount }
          : {}),
        ...(cleanReasons ? { qualitySkippedReasons: cleanReasons } : {}),
        ...(cleanCounts ? { pipelineCounts: cleanCounts } : {}),
        attemptCount: priorForDate + 1,
        freshnessWindowHours: 24,
        autoPublished: false,
      };
      return {
        ...current,
        latestStatus: recorded,
        recentRuns: appendRecentRun(current.recentRuns, recorded),
        updatedAt: nowIso,
      };
    }, `Record failed draft attempt for ${validKey}`);

    return recorded;
  }

  async saveGeneratedDraft(
    dateKey: string,
    payload: PipelineSuccessPayload,
    nowIso = new Date().toISOString(),
    trigger: DraftTrigger = 'scheduled'
  ): Promise<StoredMorningDraft> {
    const validKey = validateEditionDateKey(dateKey);
    const filePath = getDraftFilePath(validKey);
    const isScheduled = trigger === 'scheduled';

    const draft: StoredMorningDraft = {
      version: 1,
      id: validKey,
      dateKey: validKey,
      timezone: 'Asia/Kolkata',
      status: 'draft',
      trigger,
      scheduledForUtc: isScheduled ? formatScheduledForUtcIso(validKey) : null,
      scheduledForIst: isScheduled ? formatScheduledForIstLabel(validKey) : null,
      createdAt: nowIso,
      generatedAt: payload.generatedAt,
      updatedAt: nowIso,
      resolvedAt: null,
      model: payload.model,
      freshnessWindowHours: 24,
      usedFallbackFreshness: false,
      sourcesSummary: payload.sourcesSummary,
      collectedCount: payload.collectedCount,
      duplicatesRemoved: payload.duplicatesRemoved,
      historySkippedCount: payload.historySkippedCount,
      offTopicSkippedCount: payload.offTopicSkippedCount,
      lowValueSkippedCount: payload.lowValueSkippedCount,
      qualitySkippedReasons: payload.qualitySkippedReasons,
      eventsMergedCount: payload.eventsMergedCount,
      edition: payload.edition,
    };

    const runLabel = isScheduled ? 'scheduled morning' : `manual (${trigger})`;

    // Atomic create-only write (no sha): GitHub returns 422 if drafts/YYYY-MM-DD.json already exists
    await this.writeJsonFile(filePath, draft, `Create ${runLabel} draft for ${validKey} (IST)`, {
      createOnly: true,
    });

    // Best-effort status metadata update — the draft file itself is already safely persisted
    await this.updateStatusFile((current) => {
      const priorForDate =
        current.latestStatus?.dateKey === validKey ? current.latestStatus.attemptCount : 0;
      const cleanReasons = sanitizeQualitySkippedReasons(payload.qualitySkippedReasons);
      const cleanCounts = sanitizePipelineCounts({
        collectedCount: payload.collectedCount,
        duplicatesRemoved: payload.duplicatesRemoved,
        historySkippedCount: payload.historySkippedCount,
        offTopicSkippedCount: payload.offTopicSkippedCount,
        lowValueSkippedCount: payload.lowValueSkippedCount,
        eventsMergedCount: payload.eventsMergedCount,
      });
      const statusEntry: MorningDraftRunStatus = {
        outcome: 'succeeded',
        dateKey: validKey,
        timestamp: nowIso,
        code: 'DRAFT_READY',
        reason: `Created unpublished ${runLabel} draft for ${validKey} (IST, strict 24-hour window). Awaiting administrator review.`,
        eligibleCount: payload.collectedCount,
        ...(cleanReasons ? { qualitySkippedReasons: cleanReasons } : {}),
        ...(cleanCounts ? { pipelineCounts: cleanCounts } : {}),
        attemptCount: priorForDate + 1,
        freshnessWindowHours: 24,
        autoPublished: false,
      };
      return {
        ...current,
        activeDraftDateKey: validKey,
        latestStatus: statusEntry,
        recentRuns: appendRecentRun(current.recentRuns, statusEntry),
        updatedAt: nowIso,
      };
    }, `Update morning draft status for ${validKey}`);

    return draft;
  }

  async discardPendingDraft(
    dateKey?: string,
    nowIso = new Date().toISOString()
  ): Promise<{ discarded: boolean; dateKey: string }> {
    const targetKey = dateKey
      ? validateEditionDateKey(dateKey)
      : (await this.getPendingDraft())?.dateKey;

    if (!targetKey) {
      throw new DraftStorageError(
        404,
        'DRAFT_NOT_FOUND',
        'No pending morning draft was found to discard.'
      );
    }

    const record = await this.readDraftRecord(targetKey);
    if (!record.exists) {
      return { discarded: false, dateKey: targetKey };
    }

    // Never overwrite or discard an already-published edition record
    if (record.draft.status === 'published') {
      throw new DraftStorageError(
        409,
        'EDITION_ALREADY_PUBLISHED',
        `Cannot discard ${targetKey} because this edition has already been published.`
      );
    }

    if (record.draft.status === 'discarded') {
      return { discarded: false, dateKey: targetKey };
    }

    const updated: StoredMorningDraft = {
      ...record.draft,
      status: 'discarded',
      updatedAt: nowIso,
      resolvedAt: nowIso,
    };
    await this.writeJsonFile(
      getDraftFilePath(targetKey),
      updated,
      `Discard morning draft for ${targetKey} (IST)`,
      { sha: record.sha }
    );

    await this.updateStatusFile((current) => ({
      ...current,
      activeDraftDateKey:
        current.activeDraftDateKey === targetKey ? null : current.activeDraftDateKey,
      updatedAt: nowIso,
    }), `Clear active draft after discard (${targetKey})`);

    return { discarded: true, dateKey: targetKey };
  }

  async markDraftPublished(
    dateKey?: string,
    updatedHistory?: unknown,
    nowIso = new Date().toISOString()
  ): Promise<{ cleared: boolean; alreadyPublished: boolean; dateKey: string }> {
    const targetKey = dateKey
      ? validateEditionDateKey(dateKey)
      : (await this.getPendingDraft())?.dateKey;

    if (!targetKey) {
      throw new DraftStorageError(
        404,
        'DRAFT_NOT_FOUND',
        'No draft date key was provided to mark as published.'
      );
    }

    const record = await this.readDraftRecord(targetKey);
    let cleared = false;
    let alreadyPublished = false;
    let publishedDraft: StoredMorningDraft | null = null;

    if (record.exists) {
      publishedDraft = record.draft;
      if (record.draft.status === 'published') {
        alreadyPublished = true;
      } else {
        const updated: StoredMorningDraft = {
          ...record.draft,
          status: 'published',
          updatedAt: nowIso,
          resolvedAt: nowIso,
        };
        await this.writeJsonFile(
          getDraftFilePath(targetKey),
          updated,
          `Mark morning draft published for ${targetKey} (IST)`,
          { sha: record.sha }
        );
        cleared = true;
      }
    }

    await this.updateStatusFile((current) => ({
      ...current,
      activeDraftDateKey:
        current.activeDraftDateKey === targetKey ? null : current.activeDraftDateKey,
      updatedAt: nowIso,
    }), `Clear active draft after publish (${targetKey})`);

    if (updatedHistory !== undefined) {
      await this.setContentHistory(updatedHistory, nowIso);
    } else if (publishedDraft && !alreadyPublished) {
      const currentHistory = await this.getContentHistory();
      const merged: ContentHistoryPayload = {
        stories: [
          ...publishedDraft.edition.stories.map((s) => ({
            canonicalUrl: s.sourceUrl,
            normalizedHeadline: s.headline.toLowerCase(),
            summaryExcerpt: s.summary.slice(0, 240),
            generatedAt: publishedDraft.generatedAt,
          })),
          ...currentHistory.stories,
        ],
        learningTopics: [
          {
            title: publishedDraft.edition.learningTopic.title,
            generatedAt: publishedDraft.generatedAt,
          },
          ...currentHistory.learningTopics,
        ],
        vocabularyWords: [
          {
            word: publishedDraft.edition.wordOfTheDay.word,
            generatedAt: publishedDraft.generatedAt,
          },
          ...currentHistory.vocabularyWords,
        ],
        didYouKnowFacts: [
          {
            title: publishedDraft.edition.didYouKnow.title,
            fact: publishedDraft.edition.didYouKnow.fact,
            generatedAt: publishedDraft.generatedAt,
          },
          ...currentHistory.didYouKnowFacts,
        ],
        quizQuestions: [
          ...publishedDraft.edition.quiz.map((q) => ({
            prompt: q.prompt,
            generatedAt: publishedDraft.generatedAt,
          })),
          ...currentHistory.quizQuestions,
        ],
      };
      await this.setContentHistory(merged, nowIso);
    }

    return { cleared, alreadyPublished, dateKey: targetKey };
  }
}
