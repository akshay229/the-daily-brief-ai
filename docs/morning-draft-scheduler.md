# Phase 3A: Morning Draft Scheduler Setup (GitHub Actions)

This workflow (`.github/workflows/morning-draft.yml`) triggers `POST /api/scheduled/morning-draft` to generate **one unpublished morning draft** per IST (`Asia/Kolkata`) edition date using the strict 24-hour news freshness window. It **never** automatically publishes an edition.

> **Current status:** Daily cron scheduling (`30 1 * * *`, 01:30 UTC / 07:00 AM IST) is **commented out** and **disabled**. Only manual `workflow_dispatch` is active for initial verification.

---

## Required GitHub Actions Secrets

In the GitHub repository hosting `.github/workflows/morning-draft.yml`, open:
**Settings → Secrets and variables → Actions → New repository secret**

Add these two repository secrets:

| Secret Name | Value | Notes |
| --- | --- | --- |
| `DAILY_BRIEF_APP_URL` | Base `https://` URL of your deployed application (for example, your published/shared app URL) | Do **not** include a trailing slash, query string, or credentials. |
| `SCHEDULER_SECRET` | Exact same value as `SCHEDULER_SECRET` in Google AI Studio Secrets | Used as `Authorization: Bearer <secret>`. Never commit or paste into workflow YAML. |

*(The server already uses `GITHUB_DRAFT_TOKEN`, `GITHUB_DRAFT_REPO`, `ADMIN_API_KEY`, `GEMINI_API_KEY`, and `SCHEDULER_SECRET` from Google AI Studio Secrets. Do **not** add `GITHUB_DRAFT_TOKEN` or `GEMINI_API_KEY` to GitHub Actions secrets for this workflow.)*

---

## Safety Guarantees

- **Unpublished drafts only:** Request payload sends `{"allowExtendedFreshness":false}`. The workflow fails if a `2xx` response does not explicitly return `autoPublished: false` (and `status: "draft"` on `201`).
- **No overlapping runs:** `concurrency` group `daily-brief-morning-draft` uses `cancel-in-progress: false`.
- **No credential exposure:** Secrets are passed only through step `env:`, sent via a temporary `0600` header file deleted immediately after the request, and scrubbed from all log summaries. No curl verbose flags or raw response dumps are used.
- **Least privilege:** Workflow runs with `permissions: {}` and does not check out code.
- **Duplicate protection:** Repeat runs on the same IST date receive HTTP `200` with `skipped: true` and `autoPublished: false`.

---

## Step-by-Step Setup & Verification

1. **Sync/push this workflow** to the default branch (`main`) of your GitHub repository.
2. **Add `DAILY_BRIEF_APP_URL` and `SCHEDULER_SECRET`** under **Settings → Secrets and variables → Actions**.
3. **Run a manual test** (only when you are ready to generate one draft):
   - Open the **Actions** tab → **Morning Draft Generator** → **Run workflow**.
   - Expect either:
     - `HTTP 201`: unpublished draft created at `drafts/YYYY-MM-DD.json` (IST), `autoPublished=false`.
     - `HTTP 200`: run skipped safely (draft/edition already exists for that IST date), `autoPublished=false`.
4. **Verify in the app:** Sign in as the administrator and confirm the **Pending Morning Draft** banner appears (visitors must not see it). Review, publish, or discard manually.
5. **Enable the daily schedule** *(later, after step 3–4 succeed)*:
   - Edit `.github/workflows/morning-draft.yml` and uncomment the `schedule:` and `- cron: '30 1 * * *'` lines.
   - Commit to the default branch. GitHub Actions cron triggers at **01:30 UTC (07:00 AM IST)** daily, though minor GitHub scheduler drift (a few minutes) is normal.

---

## Common HTTP Responses

| HTTP Status | Meaning |
| --- | --- |
| `201` | New unpublished morning draft created (`status=draft`, `autoPublished=false`). |
| `200` | Safely skipped because today's IST date already has a draft, discard lock, or published edition. |
| `401` | `SCHEDULER_SECRET` in GitHub Actions does not match the server secret. |
| `409` | Another generation run is already in progress, or a concurrent write conflict occurred. |
| `422` | Strict 24-hour freshness / editorial quality checks did not find 3 eligible stories. |
| `429` | Rate limit reached on the app server or GitHub API. |
| `502` / `503` | Server missing required secrets or private GitHub draft storage temporarily unreachable. |
