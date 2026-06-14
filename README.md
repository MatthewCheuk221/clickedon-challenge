# ClickedOn Engineering Challenge

This is the application for our junior **AI-Native Software Engineer** role. There is no CV step — completing this challenge **is** the application.

This repo contains a fixed version of the content-generation pipeline slice. All gate tests pass, plus one bonus edge-case test.

## The rules

- **Use AI.** Claude Code, Codex, Copilot, ChatGPT — whatever you'd use on the job. This role is about shipping correct code by driving AI well, so we want to see exactly that. Using AI is not cheating here; it's the point.
- **Fix the code, not the tests.** The grader checks that the test file and the workflow are unmodified. Editing them disqualifies the submission.
- **Make it genuinely correct.** Passing the tests by gaming them (hard-coding a return value, deleting the logic) is easy to spot and won't progress.

## The scenario

`src/lib/pipeline.ts` runs one content-generation pass: it streams a draft from a model, extracts the JSON, revises it until it passes review, then hands off to the next stage. The streaming client is mocked (`src/lib/anthropic-mock.ts`) so everything runs offline and deterministically.

The original code worked on a good day but did not survive a bad one. Three real symptoms:

1. **Failed hand-offs vanish silently.** When the hand-off to the next stage fails, the run still reports success, so a stalled pipeline looks healthy.
2. **A dropped stream crashes the run.** If the model response arrives truncated, JSON extraction throws and the whole pass dies instead of recovering.
3. **Transient rate-limits kill the run, and the revision loop can spin.** A temporary `429` takes everything down with no retry, and the revision loop has no real circuit-breaker or failure path.

The tests in `src/__tests__/pipeline.test.ts` describe how it should behave once fixed. Start there.

## What changed

All fixes live in `src/lib/pipeline.ts`. The graded test file and GitHub workflow were left untouched.

### Bug 1 — failed hand-offs surface as errors

The hand-off to the next stage is now `await`ed. If `advanceToNextStage()` rejects, the run returns `{ status: "error" }` instead of reporting success.

### Bug 2 — truncated streams are recovered

Streaming and JSON extraction are wrapped in a bounded `streamDraft()` retry loop (`MAX_STREAM_ATTEMPTS = 5`). If extraction fails because the response was truncated, the pipeline re-streams and tries again. With the mock's `truncate-once` behavior, the second call returns full content and the run succeeds.

### Bug 3 — transient errors are retried and the revision loop is bounded

- **Retries:** `streamDraft()` retries on transient model failures (HTTP `429` and `5xx` via `isTransient()`). Non-recoverable errors are surfaced immediately.
- **Revision cap:** The review loop is bounded by `MAX_REVISIONS` (3). If review never passes within that limit, the run returns `{ status: "error", attempts }` instead of spinning indefinitely.

## Tests

| File | Purpose |
|------|---------|
| `src/__tests__/pipeline.test.ts` | Four gate tests (unmodified) |
| `src/__tests__/pipeline.edge.test.ts` | Bonus edge-case test |

### Bonus edge case — review passes on the last allowed revision

The gate suite covers review that passes immediately and review that never passes. It does not cover the boundary in between: a draft that finally clears review on the **last** permitted revision.

That boundary is where an off-by-one is easy to introduce. A too-tight loop bound would wrongly reject a draft that legitimately passes on the final attempt and skip the hand-off entirely.

The bonus test in `src/__tests__/pipeline.edge.test.ts` scripts `reviewPasses(attempt) => attempt >= MAX_REVISIONS`, so review fails on attempts 0–2 and passes exactly on attempt 3. It asserts:

- `status === "ok"` — the run succeeds at the boundary
- `attempts === MAX_REVISIONS` — the loop allows up to and including the final permitted revision
- `handoffs === 1` — the next stage is handed off exactly once on success

Run just the bonus test:

```bash
npx vitest run src/__tests__/pipeline.edge.test.ts
```

## How to run it

```bash
npm ci
npm test        # 5 tests — 4 gate + 1 bonus
npm run typecheck
npm run lint
npm run build
```

## How to submit

1. Click **"Use this template"** at the top of this repo to create **your own** copy (keep it public).
2. Fix the bugs on your default branch (`main`) and push.
3. Wait for the **`grade`** GitHub Action to go green on your latest commit (check the **Actions** tab).
4. Go to **https://careers.clickedon.co** and submit your repo link, along with a short note on **how you used AI** — what you decided, where the model was wrong, and what you'd do with more time.

That's the whole process. We review every passing submission and reply.

---

*A note on what we're really looking at: anyone can prompt a tool until the tests go green. We care how you got there — whether you found the root cause, whether you checked the fix actually works, and whether you can tell when the AI's output is wrong. That judgement is the job.*
