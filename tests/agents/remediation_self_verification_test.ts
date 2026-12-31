/**
 * @module RemediationSelfVerificationTest
 * @path tests/agents/remediation_self_verification_test.ts
 * @description Regression coverage for plan remediation: both remediate-plan-gaps skills verify their own
 * edits against the code before finalizing, and only review-phase-plan sets the READY verdict.
 */

import { assert, assertStringIncludes } from "@std/assert";

// exaix-go/.agents/skills/remediate-plan-gaps/SKILL.md moved to v2.x contract-only remediation.
// Keep v1 prose assertions scoped to the parent .copilot skill.
const REMEDIATE_PLAN_SKILLS = [
  ".copilot/skills/remediate-plan-gaps/SKILL.md",
];

for (const path of REMEDIATE_PLAN_SKILLS) {
  Deno.test(`Agent docs: ${path} self-verifies the changed text`, async () => {
    const md = await Deno.readTextFile(path);
    assertStringIncludes(md, "### Phase 2A — Self-verify the changed text", "the self-verification phase is missing");
    assertStringIncludes(md, "Name the carrier of every value", "the call-path carrier rule is missing");
    assertStringIncludes(md, "read the default of every config value", "the config-default rule is missing");
    assertStringIncludes(md, "read the inputs of every script or tool", "the script-input rule is missing");
    assertStringIncludes(md, "is plan authoring", "the new-scope authoring rule is missing");
  });

  Deno.test(`Agent docs: ${path} leaves the READY verdict to the scored review`, async () => {
    const md = await Deno.readTextFile(path);
    assertStringIncludes(md, "`status: RE_REVIEW_REQUIRED`", "the re-review status is missing");
    assertStringIncludes(md, "Only #review-phase-plan sets", "the review-only READY rule is missing");
    assert(!md.includes('Set Status to "✅ Ready for implementation"'), "remediation must not set the READY status");
  });
}
