# Phase 3A: Morning Draft Scheduler Setup (GitHub Actions — Option C)

This workflow (`.github/workflows/morning-draft.yml`) runs **directly inside GitHub Actions** using **Bun** (`bun install --frozen-lockfile` against the committed `bun.lock`) and executes `bun run draft:morning` (`server/runMorningDraft.ts`) on Node.js 22. It reuses the exact same server-side modules as the Express application:

- `server/morningDraftRunner.ts` (shared orchestration used by both CLI and `POST /api/scheduled/morning-draft`)
- `server/sources.ts` & `server/rss.ts` (configured public RSS collection)
- `server/editorial.ts`, `server/topic.ts`, `server/events.ts`, `server/history.ts` (strict 24-hour freshness, AI/tech relevance, editorial quality scoring, event clustering, cross-edition deduplication)
- `server/generator.ts` (Gemini synthesis enforcing minimum 3 distinct stories)
- `server/githubDraftStore.ts` (create-only `drafts/YYYY-MM-DD.json` persistence in your private draft repository, keyed by IST date)

It generates **at most one unpublished morning draft per IST (`Asia/Kolkata`) edition date** and **never** automatically publishes an edition.

> **Current status:** Daily cron scheduling (`30 1 * * *`, 01:30 UTC / 07:00 AM IST) is **commented out** and **disabled**. Only manual `workflow_dispatch` is active for initial verification.

---

## Required GitHub Actions Secrets

In the GitHub repository hosting `.github/workflows/morning-draft.yml`, open:
**Settings → Secrets and variables → Actions → New repository secret**

Add these **three required repository secrets**:

| Secret Name | Maps To (Env Var) | Purpose | Notes |
| --- | --- | --- | --- |
| `GEMINI_API_KEY` | `GEMINI_API_KEY` | Server-side Gemini API key used by `server/generator.ts` | Same key configured in Google AI Studio. |
| `DRAFT_REPO_TOKEN` | `GITHUB_DRAFT_TOKEN` | Fine-grained personal access token for the dedicated private draft repository | Minimum scope: **Contents (Read & write)** on that single private repository only. Rotate before expiration. |
| `DRAFT_REPO_NAME` | `GITHUB_DRAFT_REPO` | Target private draft repository in `owner/repository` format | Do **not** include `https://`, `.git`, or trailing slashes. |

*(GitHub reserves secret names starting with `GITHUB_`, so the workflow maps `DRAFT_REPO_TOKEN` → `GITHUB_DRAFT_TOKEN` and `DRAFT_REPO_NAME` → `GITHUB_DRAFT_REPO`. Existing Google AI Studio server secret names are unchanged.)*

### Optional Repository Variable

Under **Settings → Secrets and variables → Actions → Variables**:

| Variable Name | Purpose | Default |
| --- | --- | --- |
| `GEMINI_MODEL` | Override Gemini model ID | Falls back to the server's `DEFAULT_GEMINI_MODEL` when unset. |

### Secrets **Not** Required by This Workflow

- `DAILY_BRIEF_APP_URL` — **not needed** (no hosted HTTP endpoint is called).
- `SCHEDULER_SECRET` — **not needed** (only used if you later trigger the optional `POST /api/scheduled/morning-draft` Express endpoint externally).
- `ADMIN_API_KEY` — **not needed** by GitHub Actions.

---

## Safety Guarantees

- **No automatic publishing:** Every created record uses `status: "draft"` and `autoPublished: false`. Only a verified administrator can review and publish manually to Firestore.
- **Strict 24-hour freshness & 3-story minimum:** The 48-hour fallback window is permanently disabled for scheduled runs. Insufficient fresh/quality stories exit with code `1` and record the failure in `state/status.json`.
- **Create-only duplicate protection:** Drafts are written to `drafts/YYYY-MM-DD.json` (IST) without a `sha`. Repeat or concurrent runs skip cleanly with exit code `0` without overwriting existing drafts, discard locks, or published editions.
- **No overlapping runs:** `concurrency` group `daily-brief-morning-draft` uses `cancel-in-progress: false`.
- **Accurate trigger metadata:** The workflow forwards GitHub Actions' built-in non-secret `GITHUB_EVENT_NAME` so manual runs record `trigger: "manual_dispatch"` (with `scheduledForUtc`/`scheduledForIst` set to `null`) while cron runs record `trigger: "scheduled"`. Local CLI runs record `"manual_cli"`, and older drafts without a `trigger` field remain supported.
- **Least privilege & secret scrubbing:** Uses `permissions: { contents: read }`, `persist-credentials: false`, passes secrets exclusively via step `env:`, and scrubs secret values from all stdout/stderr output.
- **No local fallback:** If private GitHub storage is missing or unreachable, the run fails explicitly with exit code `1`.

---

## Step-by-Step Setup & Verification

1. **Sync/push the repository** (including `.github/workflows/morning-draft.yml`, `server/morningDraftRunner.ts`, `server/runMorningDraft.ts`, and `package.json`) to the default branch (`main`).
2. **Add the 3 required secrets** (`GEMINI_API_KEY`, `DRAFT_REPO_TOKEN`, `DRAFT_REPO_NAME`) under **Settings → Secrets and variables → Actions**.
3. **Run a manual test** when you are ready to generate one draft:
   - Open the **Actions** tab → **Morning Draft Generator** → **Run workflow**.
   - **Exit code `0` (created):** `Morning draft created (unpublished): dateKey=YYYY-MM-DD, ..., autoPublished=false`
   - **Exit code `0` (skipped duplicate):** `Morning draft run skipped safely (no duplicate created): ... autoPublished=false`
   - **Exit code `1` (failed):** check the sanitized error code (`MISSING_ENV`, `GITHUB_REPO_INVALID`, `INSUFFICIENT_FRESH_ARTICLES`, `INSUFFICIENT_TECH_ARTICLES`, `INSUFFICIENT_QUALITY_ARTICLES`, `INSUFFICIENT_UNIQUE_EVENTS`, `GITHUB_AUTH_FAILED`, `GITHUB_RATE_LIMITED`, etc.).
4. **Verify in the app:** Sign in as the administrator and confirm the **Pending Morning Draft** banner appears (visitors never see it). Review, publish, or discard manually.
5. **Enable the daily schedule** *(only after steps 3–4 succeed)*:
   - Edit `.github/workflows/morning-draft.yml` and uncomment the `schedule:` and `- cron: '30 1 * * *'` lines.
   - Commit to the default branch. GitHub Actions cron triggers at **01:30 UTC (07:00 AM IST)** daily (minor scheduling drift of a few minutes is normal on GitHub-hosted runners).

---

## Local Compatibility

The existing Express endpoints (`POST /api/scheduled/morning-draft`, `GET /api/scheduled/status`, `GET /api/scheduled/draft`, `POST /api/scheduled/draft/discard`, `POST /api/scheduled/draft/mark-published`, `POST /api/scheduled/history`) and administrator UI remain intact and share `runMorningDraftGeneration` with the CLI script.
