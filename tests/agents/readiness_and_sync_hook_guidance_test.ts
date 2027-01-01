/**
 * @module ReadinessAndSyncHookGuidanceTest
 * @path tests/agents/readiness_and_sync_hook_guidance_test.ts
 * @description Regression coverage for the Phase 290 retro patches. PG-4 escaped with no
 *   check because no gate asked what a readiness endpoint probes. PG-6 escaped the same
 *   way because no gate asked what a synchronous lifecycle hook costs its caller.
 * @architectural-layer Test
 * @related-files [
 *   .copilot/skills/review-phase-plan/SKILL.md,
 *   .copilot/skills/review-phase-code/SKILL.md
 * ]
 */

import { assertStringIncludes } from "@std/assert";

const REVIEW_SKILLS = [
  ".copilot/skills/review-phase-plan/SKILL.md",
  ".copilot/skills/review-phase-code/SKILL.md",
  "exaix-go/.agents/skills/review-phase-plan/SKILL.md",
  "exaix-go/.agents/skills/review-phase-code/SKILL.md",
];

for (const path of REVIEW_SKILLS) {
  Deno.test(`Agent docs: ${path} states probe source and synchronous hook delay`, async () => {
    const md = await Deno.readTextFile(path);
    assertStringIncludes(md, "probe source", "the readiness probe source rule is missing");
    assertStringIncludes(
      md,
      "worst-case delay",
      "the synchronous hook worst-case delay rule is missing",
    );
  });
}

Deno.test("Agent docs: go-review-code flags synchronous hook latency", async () => {
  const md = await Deno.readTextFile("exaix-go/.agents/skills/go-review-code/SKILL.md");
  assertStringIncludes(md, "Synchronous hook latency", "the synchronous hook latency item is missing");
  assertStringIncludes(md, "worst-case caller delay", "the caller delay bound is missing");
});
