/**
 * @module PlanReviewConvergenceTest
 * @path tests/agents/plan_review_convergence_test.ts
 * @description Regression coverage for the plan review loop in both skill trees: remediation records each new
 * contract and no longer defers same-kind defects, and a re-review has a defined scope. The runtime planning
 * skill follows the consumers of a contract that a revision changes.
 */

import { assert, assertStringIncludes } from "@std/assert";

// exaix-go/.agents/skills/{review-phase-plan,remediate-plan-gaps}/SKILL.md moved to v2.x 4-gate binary review.
// Keep v1 prose assertions scoped to the parent .copilot skills.
const REMEDIATE_PLAN_SKILLS = [
  ".copilot/skills/remediate-plan-gaps/SKILL.md",
];

const RUNTIME_PLANNING_SKILL = "Blueprints/Skills/implementation-plan/SKILL.md";

const REVIEW_PLAN_SKILLS = [
  ".copilot/skills/review-phase-plan/SKILL.md",
];

for (const path of REMEDIATE_PLAN_SKILLS) {
  Deno.test(`Agent docs: ${path} traces new contracts and fixes the whole class`, async () => {
    const md = await Deno.readTextFile(path);
    assertStringIncludes(md, "**New contracts** table", "the new-contracts record is missing");
    assertStringIncludes(
      md,
      "**Follow the consumers.**",
      "a fix that changes a contract must follow its consumers across step boundaries",
    );
    assert(
      !md.includes("❌ Fix a defect found in text the remediation did not touch"),
      "remediation must fix same-kind defects in the text it touches instead of deferring them",
    );
  });
}

for (const path of REVIEW_PLAN_SKILLS) {
  Deno.test(`Agent docs: ${path} scopes a re-review to the remediation diff`, async () => {
    const md = await Deno.readTextFile(path);
    assertStringIncludes(md, "**Review scope.**", "the review scope rule is missing");
    assertStringIncludes(md, "the remediation diff", "the re-review diff scope is missing");
    assertStringIncludes(
      md,
      "**Boundary pass**",
      "a re-review must recheck unchanged boundary text when the diff changes authority, persistence or scope",
    );
  });
}

Deno.test(`Agent docs: ${RUNTIME_PLANNING_SKILL} updates the consumers of a contract that a revision changes`, async () => {
  const md = await Deno.readTextFile(RUNTIME_PLANNING_SKILL);
  assertStringIncludes(
    md,
    "Update each consumer whose obligation the change affects.",
    "a plan revision must follow the consumers of a changed contract",
  );
});
