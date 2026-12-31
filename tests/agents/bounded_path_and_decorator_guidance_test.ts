/**
 * @module BoundedPathAndDecoratorGuidanceTest
 * @path tests/agents/bounded_path_and_decorator_guidance_test.ts
 * @description Regression coverage for Phase 264 retro guidance: bounded non-blocking path reads,
 *   documented value sets, production-wrapper tests, matrix test resolution and remediation plan-text updates.
 */

import { assertStringIncludes } from "@std/assert";

// exaix-go/.agents/skills/review-phase-plan/SKILL.md moved to v2.x 4-gate binary review.
// Keep v1 prose assertions scoped to the parent .copilot skill.
const REVIEW_PLAN_SKILLS = [
  ".copilot/skills/review-phase-plan/SKILL.md",
];

const REMEDIATE_CODE_SKILLS = [
  ".copilot/skills/remediate-code-gaps/SKILL.md",
  "exaix-go/.agents/skills/remediate-code-gaps/SKILL.md",
];

async function compressed(path: string): Promise<string> {
  return (await Deno.readTextFile(path)).replace(/\s+/g, " ");
}

for (const path of REVIEW_PLAN_SKILLS) {
  Deno.test(`Agent docs: ${path} requires bounded non-blocking path reads and swap tests`, async () => {
    const md = await compressed(path);
    assertStringIncludes(
      md,
      "a named byte bound, a timeout or context, a regular-file check and an open that cannot block after that check",
      "the bounded non-blocking path-read rule is missing",
    );
    assertStringIncludes(md, "stat/open swap race", "the stat/open swap-race test rule is missing");
  });

  Deno.test(`Agent docs: ${path} requires documented sets and production-wrapper failure tests`, async () => {
    const md = await compressed(path);
    assertStringIncludes(
      md,
      "Documented sets: when a step updates a reference table or command list, anchor it to the code declaration for the full set",
      "the documented-set completeness rule is missing",
    );
    assertStringIncludes(
      md,
      "compare every member, not only new values",
      "the documented-set item-by-item comparison rule is missing",
    );
    assertStringIncludes(
      md,
      "Production wrapper: a planned test for a production wrapper, decorator or seam drives the production implementation, not a test-local facsimile",
      "the production-wrapper test rule is missing",
    );
    assertStringIncludes(
      md,
      "state retained across a failure",
      "the failure-state retention rule is missing",
    );
  });

  Deno.test(`Agent docs: ${path} requires matrix test names to resolve to covering tests`, async () => {
    const md = await compressed(path);
    assertStringIncludes(
      md,
      "Every named test in the matrix resolves to an existing test or a Planned Tests entry whose description covers that row's adversarial case.",
      "the matrix test-resolution rule is missing",
    );
  });
}

for (const path of REMEDIATE_CODE_SKILLS) {
  Deno.test(`Agent docs: ${path} permits explicit plan-text reconciliation and updates matrix citations`, async () => {
    const md = await compressed(path);
    assertStringIncludes(
      md,
      "a plan-text reconciliation that a remediation step's Actions explicitly require",
      "the explicit plan-text reconciliation exception is missing",
    );
    assertStringIncludes(
      md,
      "update the affected rows in the same plan-step commit so each row cites the test that fails on its adversarial case",
      "the matrix citation update rule is missing",
    );
  });
}
