import { extractJson } from "./extract-json";
import {
  mockStream,
  type MockBehavior,
  type MockState,
  type TransientError,
} from "./anthropic-mock";

export interface GenerateInput {
  /** Drives the mock streaming client (see anthropic-mock.ts). */
  behavior: MockBehavior;
  /** Hands the finished draft to the next pipeline stage. May reject. */
  advanceToNextStage: () => Promise<void>;
  /** Returns true once the draft passes review. Scripted by callers/tests. */
  reviewPasses: (attempt: number) => boolean;
}

export interface GenerateResult {
  status: "ok" | "error";
  attempts: number;
}

/** Hard cap on revision attempts so a never-passing review can't spin forever. */
const MAX_REVISIONS = 3;

/** How many times to (re)stream a draft before giving up on a bad model call. */
const MAX_STREAM_ATTEMPTS = 5;

/**
 * A transient failure is one a retry can plausibly recover from: rate limits
 * (429) and server-side errors (5xx). Everything else is treated as a real
 * fault and surfaced immediately.
 */
function isTransient(err: unknown): boolean {
  const status = (err as TransientError | undefined)?.status;
  return typeof status === "number" && (status === 429 || status >= 500);
}

/**
 * Streams a draft and extracts its JSON, retrying when the model call fails
 * transiently or the stream arrives truncated (which makes extraction throw).
 * Throws only once retries are exhausted or the failure is non-recoverable.
 */
async function streamDraft(
  input: GenerateInput,
  state: MockState,
): Promise<unknown> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= MAX_STREAM_ATTEMPTS; attempt += 1) {
    let text: string;
    try {
      text = await mockStream(input.behavior, state);
    } catch (err) {
      lastError = err;
      // Only retry recoverable hiccups; anything else is a genuine failure.
      if (isTransient(err)) continue;
      throw err;
    }

    try {
      return extractJson(text);
    } catch (err) {
      // A dropped/truncated stream leaves the response unparseable. Re-stream
      // rather than letting the whole pass die.
      lastError = err;
    }
  }

  throw lastError ?? new Error("stream failed after retries");
}

/**
 * Runs one content-generation pass: stream a draft, extract it, revise until it
 * passes review, then hand off to the next stage.
 *
 * This is a faithful (stripped-down) reproduction of the real pipeline. It
 * recovers from transient model failures and truncated streams, bounds the
 * revision loop, and reports a failed hand-off as an error.
 */
export async function generate(input: GenerateInput): Promise<GenerateResult> {
  const state: MockState = { calls: 0 };

  // Bug 2 & 3a: the model call can fail transiently (rate limits) or return a
  // truncated stream. Recover via retries instead of letting one hiccup kill
  // the run; if it ultimately can't be recovered, report an error.
  try {
    await streamDraft(input, state);
  } catch {
    return { status: "error", attempts: 0 };
  }

  // Bug 3b: revise until the draft passes review, but bound the loop so a
  // perpetually-failing review stops and surfaces as an error.
  let attempt = 0;
  let passed = input.reviewPasses(attempt);
  while (!passed && attempt < MAX_REVISIONS) {
    attempt += 1;
    passed = input.reviewPasses(attempt);
  }
  if (!passed) {
    return { status: "error", attempts: attempt };
  }

  // Bug 1: the hand-off to the next stage must be awaited, and a failure has to
  // surface as an error rather than being silently swallowed.
  try {
    await input.advanceToNextStage();
  } catch {
    return { status: "error", attempts: attempt };
  }

  return { status: "ok", attempts: attempt };
}

export { MAX_REVISIONS };
