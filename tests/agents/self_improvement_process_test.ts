/**
 * @module SelfImprovementProcessTest
 * @path tests/agents/self_improvement_process_test.ts
 * @description Verifies the agent's self-improvement lifecycle, ensuring that
 * process templates and quality metrics follow the declared technical standards.
 */

import { assert, assertExists, assertStringIncludes } from "@std/assert";
import { assertFilesExist, assertFrontmatterSchemaAndShortSummary } from "../helpers/copilot_assertions.ts";

const REQUIRED_FILES = [
  ".copilot/skills/self-improvement/SKILL.md",
  ".copilot/manifest.json",
  ".copilot/prompts/README.md",
];

Deno.test("Self-improvement loop: verify required files exist", async () => {
  await assertFilesExist(REQUIRED_FILES);
});

Deno.test("Self-improvement loop: verify process doc has required sections", async () => {
  const processMd = await Deno.readTextFile(".copilot/skills/self-improvement/SKILL.md");
  assertStringIncludes(processMd, "Key points", "process doc should have Key points");
  assertStringIncludes(processMd, "Canonical prompt (short)", "process doc should have Canonical prompt (short)");
  assertStringIncludes(processMd, "Examples", "process doc should have Examples");
  assert(
    processMd.includes("Do / Don") || processMd.includes("Do/Don"),
    "process doc should have Do / Don't section",
  );
});

Deno.test("Self-improvement loop: verify frontmatter schema + short_summary limits", async () => {
  const files = [
    ".copilot/skills/self-improvement/SKILL.md",
  ];

  await assertFrontmatterSchemaAndShortSummary(files);
});

Deno.test("Self-improvement loop: verify manifest includes self-improvement doc", async () => {
  const manifestText = await Deno.readTextFile(".copilot/manifest.json");
  const manifest = JSON.parse(manifestText);

  assert(Array.isArray(manifest.docs), "Manifest should have docs array");

  const paths = manifest.docs.map((d: { path: string }) => d.path);
  const includesSkill = paths.includes(".copilot/skills/self-improvement/SKILL.md");
  assert(
    includesSkill,
    "Manifest should include self-improvement skill",
  );

  const processDoc = manifest.docs.find((d: { path: string }) =>
    d.path === ".copilot/skills/self-improvement/SKILL.md"
  );
  assertExists(processDoc, "self-improvement.md should be in manifest");
});

Deno.test("Self-improvement loop: terminal retro reconciles the phase registry", async () => {
  const processMd = await Deno.readTextFile(".copilot/skills/self-improvement/SKILL.md");

  assertStringIncludes(processMd, "Reconcile `exaix-dev-docs/planning/PHASE_REGISTRY.md`");
  assertStringIncludes(processMd, "remove a completed phase from open/recommended-pickup rows");
  assertStringIncludes(processMd, "search the registry for stale occurrences");
});

Deno.test("Self-improvement loop: routes domain-specific findings to domain docs, not general skills", async () => {
  // Pin the classify-first routing rule: this skill must teach that phase/domain-specific
  // detail goes to the owning domain doc, not into a general skill every phase re-reads.
  const processMd = await Deno.readTextFile(".copilot/skills/self-improvement/SKILL.md");

  assertStringIncludes(processMd, "Classify the finding FIRST", "routing step must teach classify-the-finding-first");
  assertStringIncludes(
    processMd,
    "does NOT belong in a general skill",
    "routing step must forbid phase/domain-specific detail in general skills",
  );
  assertStringIncludes(
    processMd,
    "tests/scenario_framework/README.md",
    "routing step must name the owning domain doc as the correct home",
  );
});

Deno.test("Self-improvement loop: proposals are validated against existing guidance", async () => {
  const processMd = await Deno.readTextFile(".copilot/skills/self-improvement/SKILL.md");

  assertStringIncludes(
    processMd,
    "Validate each proposal against the existing skill and document text",
    "the retro must validate a proposal against the existing corpus first",
  );
  assertStringIncludes(
    processMd,
    "Validate against the corpus FIRST",
    "the routing step must check the owning skill before proposing a patch",
  );
  assertStringIncludes(
    processMd,
    "execution miss, not a proposal",
    "an already-covered rule must be classified as an execution miss",
  );
  assertStringIncludes(
    processMd,
    "Don't propose a new rule before proving the corpus does not already state it",
    "the Do/Don't list must forbid duplicate proposals",
  );
});

Deno.test("Self-improvement loop: the retro finds systemic causes and lets the owner decide costly fixes", async () => {
  const processMd = await Deno.readTextFile(".copilot/skills/self-improvement/SKILL.md");
  for (
    const [token, reason] of [
      ["propose, then patch", "the retro must present proposals before it patches"],
      ["proposals only", "the retro must allow a proposals-only stop"],
      ["**DECISION**", "a costly or contested fix must wait for the owner"],
      ["Compare R with O", "the retro must compare the readiness and outcome scores"],
      ["Group the escaped gaps by class", "the retro must look for classes, not single glitches"],
      ["which process step let this class through", "the retro must ask for the process cause"],
      ["**Tooling or infrastructure defect**", "a tooling defect must route to a code change"],
      ["patches the skill in both trees", "a phase-loop finding must patch both skill trees"],
      ["states its measure", "a time or cost fix must record its number before and after"],
      ["correction the owner makes during the retro", "an owner correction is a finding against this skill"],
    ]
  ) {
    assertStringIncludes(processMd, token, reason);
  }
});

Deno.test("process-guards: the review-remediation-retro guardrails stay pinned", async () => {
  const [review, remediate, retro, nextSteps, commit] = await Promise.all([
    Deno.readTextFile(".copilot/skills/review-phase-code/SKILL.md"),
    Deno.readTextFile(".copilot/skills/remediate-code-gaps/SKILL.md"),
    Deno.readTextFile(".copilot/skills/self-improvement/SKILL.md"),
    Deno.readTextFile(".copilot/skills/next-steps/SKILL.md"),
    Deno.readTextFile(".copilot/skills/commit/SKILL.md"),
  ]);
  assertStringIncludes(review, "ci.ts check` does not execute tests", "the review must run planned tests");
  assertStringIncludes(remediate, "git branch --show-current", "remediation must check the branch");
  assertStringIncludes(remediate, "deno fmt` reflowed", "remediation must re-read formatted blocks");
  assertStringIncludes(retro, "retro written before the review", "the retro must follow the review");
  assertStringIncludes(nextSteps, "git branch --show-current", "plan-step commits must check the branch");
  assertStringIncludes(commit, "Pre-commit the plan submodule", "the commit skill must keep the submodule staged");
});

Deno.test("process-guards: the container-suite guidance is pinned", async () => {
  const cleanCodebase = await Deno.readTextFile(".copilot/skills/clean-codebase/SKILL.md");
  const testDevelopment = await Deno.readTextFile(".copilot/skills/test-development/SKILL.md");
  for (const token of ["dist/bin/exactl-solo", "allowScripts", "tree-sitter", "generated `lint/`"]) {
    assertStringIncludes(cleanCodebase, token, `clean-codebase must name ${token}`);
  }
  for (const token of ["SEQUENTIAL_TESTS", "sharedPath", "exclusive"]) {
    assertStringIncludes(testDevelopment, token, `test-development must name ${token}`);
  }
});
