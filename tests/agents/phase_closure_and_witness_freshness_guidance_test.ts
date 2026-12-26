/**
 * @module PhaseClosureAndWitnessFreshnessGuidanceTest
 * @path tests/agents/phase_closure_and_witness_freshness_guidance_test.ts
 * @description Regression coverage for the Phase 284 retrospective guidance: verify the committed
 *   closing record before COMPLETED.
 */

import { assertStringIncludes } from "@std/assert";

const PARENT_SKILL = ".copilot/skills/review-phase-code/SKILL.md";
const GO_SKILL = "exaix-go/.agents/skills/review-phase-code/SKILL.md";
const GO_PIPELINE = "exaix-go/.agents/skills/phase-pipeline/SKILL.md";

async function normalized(path: string): Promise<string> {
  return (await Deno.readTextFile(path)).replace(/\s+/g, " ");
}

Deno.test("Agent docs: review-phase-code checks the committed closing record", async () => {
  for (const path of [PARENT_SKILL, GO_SKILL]) {
    const md = await normalized(path);
    assertStringIncludes(md, "Closing-record check", `${path} should require the closing-record check`);
    assertStringIncludes(
      md,
      "verify the committed plan contains",
      `${path} should verify the committed plan rather than a claim`,
    );
  }
});

Deno.test("Agent docs: phase-pipeline verifies closing sections before closure", async () => {
  const md = await normalized(GO_PIPELINE);
  assertStringIncludes(
    md,
    "A section claimed in a report but absent from the committed plan blocks closing",
    "phase-pipeline should block closing when the committed closing record lacks a required section",
  );
});
