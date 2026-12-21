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
const GO_PLAN = "exaix-go/.agents/skills/plan/SKILL.md";
const GO_REVIEW_PLAN = "exaix-go/.agents/skills/review-phase-plan/SKILL.md";
const PLANNING_README = "exaix-dev-docs/planning/README.md";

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

Deno.test("Agent docs: Direction 1 witness records use the canonical fields, digest recipe and pre-Stage-3 refresh", async () => {
  for (const path of [PLANNING_README, GO_PLAN, GO_REVIEW_PLAN, GO_SKILL]) {
    const md = await normalized(path);
    assertStringIncludes(md, "implementation_line_count", `${path} should require the implementation line count`);
    assertStringIncludes(md, "proof_ratio", `${path} should require the proof ratio`);
    assertStringIncludes(
      md,
      "sorted `path:sha256(file bytes)` lines",
      `${path} should state the overlay digest recipe`,
    );
  }
  const goSkill = await normalized(GO_SKILL);
  if (goSkill.includes("closure overlay tar digest")) {
    throw new Error("review-phase-code must not require a closure overlay tar digest");
  }
  const goPipeline = await normalized(GO_PIPELINE);
  assertStringIncludes(
    goPipeline,
    "Pre-Stage-3 witness refresh",
    "phase-pipeline should schedule a pre-Stage-3 witness refresh",
  );
  assertStringIncludes(
    goPipeline,
    "fresh Direction 1 replay on the committed closure",
    "phase-pipeline should require a fresh Direction 1 replay on the committed closure",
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
