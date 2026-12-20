/**
 * @module PhaseClosureAndWitnessFreshnessGuidanceTest
 * @path tests/agents/phase_closure_and_witness_freshness_guidance_test.ts
 * @description Regression coverage for the Phase 284 retrospective guidance: verify the committed
 *   closing record before COMPLETED and verify recorded Direction 1/3 witness evidence against the
 *   committed step implementation.
 */

import { assertStringIncludes } from "@std/assert";

const PARENT_SKILL = ".copilot/skills/review-phase-code/SKILL.md";
const GO_SKILL = "exaix-go/.agents/skills/review-phase-code/SKILL.md";
const GO_PIPELINE = "exaix-go/.agents/skills/phase-pipeline/SKILL.md";

async function normalized(path: string): Promise<string> {
  return (await Deno.readTextFile(path)).replace(/\s+/g, " ");
}

Deno.test("Agent docs: review-phase-code checks the committed closing record and witness freshness", async () => {
  for (const path of [PARENT_SKILL, GO_SKILL]) {
    const md = await normalized(path);
    assertStringIncludes(md, "Closing-record check", `${path} should require the closing-record check`);
    assertStringIncludes(
      md,
      "verify the committed plan contains",
      `${path} should verify the committed plan rather than a claim`,
    );
  }
  const go = await normalized(GO_SKILL);
  assertStringIncludes(
    go,
    "Recorded-witness freshness",
    "Go review-phase-code should check recorded witness freshness",
  );
  assertStringIncludes(
    go,
    "A record from a superseded file set or implementation is stale",
    "Go review-phase-code should reject stale witness records",
  );
});

Deno.test("Agent docs: phase-pipeline verifies closing sections and witness freshness before closure", async () => {
  const md = await normalized(GO_PIPELINE);
  assertStringIncludes(
    md,
    "A section claimed in a report but absent from the committed plan blocks closing",
    "phase-pipeline should block closing when the committed closing record lacks a required section",
  );
  assertStringIncludes(
    md,
    "Every Direction 1 or Direction 3 witness record cited in the plan matches the committed step implementation",
    "phase-pipeline should verify witness records against the committed implementation",
  );
});
