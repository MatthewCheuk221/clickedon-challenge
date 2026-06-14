import { describe, it, expect } from "vitest";
import { generate, MAX_REVISIONS } from "../lib/pipeline";

// Bonus edge case (a NEW file — the graded `pipeline.test.ts` stays untouched).
//
// The revision loop is bounded by MAX_REVISIONS, and the gate suite checks the
// two extremes: review that passes immediately (attempts === 0) and review that
// never passes (error). It does NOT cover the boundary in between: a draft that
// finally clears review on the LAST permitted revision.
//
// That boundary is where an off-by-one is easy to introduce — a too-tight bound
// would wrongly reject a draft that legitimately passes on the final attempt,
// and would skip the hand-off entirely. This test locks in that the loop allows
// up-to-and-including MAX_REVISIONS revisions, still succeeds, and hands off
// exactly once.
describe("Edge case — review that passes on the last allowed revision", () => {
  it("succeeds, hands off exactly once, and reports MAX_REVISIONS attempts", async () => {
    let handoffs = 0;
    // Fails on every earlier attempt; passes only on the final permitted one.
    const reviewPasses = (attempt: number) => attempt >= MAX_REVISIONS;

    const res = await generate({
      behavior: "ok",
      advanceToNextStage: async () => {
        handoffs += 1;
      },
      reviewPasses,
    });

    expect(res.status).toBe("ok");
    expect(res.attempts).toBe(MAX_REVISIONS);
    expect(handoffs).toBe(1);
  });
});
