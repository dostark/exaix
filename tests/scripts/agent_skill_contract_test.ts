/**
 * @module AgentSkillContractTest
 * @path tests/scripts/agent_skill_contract_test.ts
 * @description Verifies Go and parent planning skills, sidecars, planning README,
 *   witness evidence rules, Direction 2 triage replay, and Go product-doc hygiene.
 * @architectural-layer Test
 * @related-files [tests/scripts/dogfood_skill_folders_test.ts, tests/fixtures/skills/approved_skill_revisions.json]
 */

import { assert, assertArrayIncludes, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import { SkillRootKind } from "@exaix/core";
import { SkillFolderLoader } from "@exaix/core/skills";
import { createNoopEventLogger } from "@exaix/core/logger";
import { EventRegistry } from "@exaix/core/events";
import { createPathSecurity } from "@exaix/tool-runtime";
import { REPO_ROOT, testSkillContext } from "@exaix/testing";

const TRIAGE_DISPOSITIONS = [
  "accept",
  "correct in place",
  "defer with owner",
  "reject",
  "duplicate",
  "split scope",
] as const;

type TriageDisposition = (typeof TRIAGE_DISPOSITIONS)[number];

interface IWitnessRecord {
  portal: "exaix-go" | "exaix-self";
  direction: "D1" | "D3";
  baseSha?: string;
  planRevision?: string;
  reviewedRevision?: string;
  planDigest?: string;
  overlayDigest?: string;
  step: number;
  closureSteps: number[];
  expectedFiles: string[];
  observedFiles: string[];
  negativeControl?: string;
  behavioralExample?: string;
}

interface ITriageEntry {
  findingId: string;
  author: string;
  adjudicator?: string;
  obligation?: string;
  evidence?: string;
  consequence?: string;
  mechanical: boolean;
  disposition: TriageDisposition;
  rationale?: string;
  deadline?: string;
  owner?: string;
  duplicateOf?: string;
  scopeBaseline?: string;
  priorHistory?: string[];
  freshVerification?: boolean;
}

function validateWitnessEvidence(record: IWitnessRecord): string[] {
  if (record.portal !== "exaix-go") {
    return [];
  }
  const errors: string[] = [];
  if (!record.baseSha?.trim()) errors.push("missing base_sha");
  if (!record.planRevision?.trim()) errors.push("missing plan_revision");
  if (record.reviewedRevision && record.planRevision !== record.reviewedRevision) {
    errors.push("stale plan_revision");
  }
  if (!record.planDigest?.trim()) errors.push("missing plan_digest");
  if (record.direction === "D1" && !record.overlayDigest?.trim()) {
    errors.push("missing overlay_digest");
  }
  if (record.expectedFiles.length === 0) errors.push("empty expected_files");
  if (record.expectedFiles.join("|") !== record.observedFiles.join("|")) {
    errors.push("expected_files mismatch");
  }
  if (record.closureSteps.some((stepNum) => stepNum > record.step)) {
    errors.push("future step in closure");
  }
  if (!record.negativeControl?.trim()) errors.push("missing negative_control");
  if (!record.behavioralExample?.trim()) errors.push("missing behavioral_example");
  return errors;
}

function evaluateTriageEntry(entry: ITriageEntry): { open: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (!entry.adjudicator?.trim() || entry.adjudicator === entry.author) {
    reasons.push("missing independent adjudicator");
  }
  if (!entry.obligation?.trim()) reasons.push("missing failing obligation");
  if (!entry.evidence?.trim()) reasons.push("missing evidence");
  if (!entry.consequence?.trim()) reasons.push("missing consequence");
  if (!entry.rationale?.trim()) reasons.push("missing rationale");
  if (!entry.deadline?.trim()) reasons.push("missing deadline");

  if (entry.disposition === "defer with owner" && !entry.owner?.trim()) {
    reasons.push("unowned deferral");
  }
  if (entry.disposition === "reject" && (!entry.evidence?.trim() || !entry.rationale?.trim())) {
    reasons.push("unsupported rejection");
  }
  if (entry.disposition === "duplicate" && !entry.duplicateOf?.trim()) {
    reasons.push("missing duplicate link");
  }
  if (entry.disposition === "split scope" && !entry.scopeBaseline?.trim()) {
    reasons.push("missing scope baseline");
  }
  if (entry.priorHistory && entry.priorHistory.length > 0 && !entry.freshVerification) {
    reasons.push("reopened finding requires fresh verification");
  }
  return { open: reasons.length > 0, reasons };
}

async function loadDogfoodSkills() {
  const logger = createNoopEventLogger();
  const loader = new SkillFolderLoader({
    roots: [{
      path: join(REPO_ROOT, ".copilot", "skills"),
      kind: SkillRootKind.DOGFOOD,
      writable: false,
      project: null,
    }],
    pathSecurity: createPathSecurity(),
    logger,
    eventRegistry: new EventRegistry(logger),
  });
  return await loader.list(testSkillContext());
}

Deno.test("TestPlanningSkillScope", async () => {
  const firstLoad = await loadDogfoodSkills();
  const secondLoad = await loadDogfoodSkills();
  const byName = new Map(firstLoad.map((entry) => [entry.skill.name, entry.skill]));
  const secondByName = new Map(secondLoad.map((entry) => [entry.skill.name, entry.skill]));

  for (const name of ["plan", "review-phase-plan", "remediate-plan-gaps"]) {
    const skill = byName.get(name);
    const repeat = secondByName.get(name);
    assert(skill !== undefined, `missing parent skill ${name}`);
    assert(repeat !== undefined, `missing repeated parent skill ${name}`);
    assertEquals(skill.constraints, repeat.constraints, `duplicate constraints on reload for ${name}`);
    assertEquals(skill.output_requirements, repeat.output_requirements, `output_requirements drift for ${name}`);
  }

  const parentPlan = byName.get("plan")!;
  const parentReview = byName.get("review-phase-plan")!;
  const parentRemediate = byName.get("remediate-plan-gaps")!;

  assertStringIncludes(parentPlan.instructions, "exaix-go/.agents/skills/plan/SKILL.md");
  assertStringIncludes(parentReview.instructions, "exaix-go/.agents/skills/review-phase-plan/SKILL.md");
  assertStringIncludes(parentRemediate.instructions, "exaix-go/.agents/skills/remediate-plan-gaps/SKILL.md");
  const remediateOutputs = parentRemediate.output_requirements ?? [];
  assertFalse(
    remediateOutputs.some((item) => item.includes("Ready for implementation")),
    "remediate-plan-gaps sidecar must never instruct Ready for implementation on closure",
  );
  assert(
    remediateOutputs.some((item) => item.includes("RE_REVIEW_REQUIRED")),
    "remediate-plan-gaps sidecar must require RE_REVIEW_REQUIRED on closure",
  );

  const goPlan = await Deno.readTextFile(join(REPO_ROOT, "exaix-go", ".agents", "skills", "plan", "SKILL.md"));
  const goReview = await Deno.readTextFile(
    join(REPO_ROOT, "exaix-go", ".agents", "skills", "review-phase-plan", "SKILL.md"),
  );
  const goRemediate = await Deno.readTextFile(
    join(REPO_ROOT, "exaix-go", ".agents", "skills", "remediate-plan-gaps", "SKILL.md"),
  );
  const planningReadme = await Deno.readTextFile(join(REPO_ROOT, "exaix-dev-docs", "planning", "README.md"));

  for (const token of ["make witness", "docs/tooling.md", "base_sha", "overlay_digest", "negative_control"]) {
    assertStringIncludes(goPlan, token, `Go plan skill missing ${token}`);
  }
  for (const token of ["make witness", "independent adjudication", "READY_FOR_IMPLEMENTATION", "R ≥ 80"]) {
    assertStringIncludes(goReview, token, `Go review-phase-plan skill missing ${token}`);
  }
  for (const token of ["triage", "RE_REVIEW_REQUIRED", "independent"]) {
    assertStringIncludes(goRemediate, token, `Go remediate-plan-gaps skill missing ${token}`);
  }
  for (
    const token of [
      "### Boundary Witness Evidence (Go Phases)",
      "### Direction 2 Blocker Triage",
      "GAP_REMEDIATION_IN_PROGRESS",
      "RE_REVIEW_REQUIRED",
      "READY_FOR_IMPLEMENTATION",
      "check:skill-size",
    ]
  ) {
    assertStringIncludes(planningReadme, token, `planning/README.md missing ${token}`);
  }

  // Witness protocol replay: valid, invalid, and TypeScript-unaffected cases.
  const validGo: IWitnessRecord = {
    portal: "exaix-go",
    direction: "D1",
    baseSha: "94ea75886dcad9d7e803bf139c42740ff478d40a",
    planRevision: "66f19ca",
    reviewedRevision: "66f19ca",
    planDigest: "sha256:plan",
    overlayDigest: "sha256:overlay",
    step: 4,
    closureSteps: [1, 2, 3, 4],
    expectedFiles: ["internal/daemon/service.go", "internal/daemon/caller_test.go"],
    observedFiles: ["internal/daemon/service.go", "internal/daemon/caller_test.go"],
    negativeControl: "removed CompleteRound -> compile error",
    behavioralExample: "revoked grant parks attempt",
  };
  assertEquals(validateWitnessEvidence(validGo), []);
  assertEquals(
    validateWitnessEvidence({
      portal: "exaix-self",
      direction: "D1",
      step: 1,
      closureSteps: [1],
      expectedFiles: [],
      observedFiles: [],
    }),
    [],
    "TypeScript task must not require Go witness evidence",
  );
  assertArrayIncludes(validateWitnessEvidence({ ...validGo, baseSha: "" }), ["missing base_sha"]);
  assertArrayIncludes(validateWitnessEvidence({ ...validGo, planRevision: "old" }), ["stale plan_revision"]);
  assertArrayIncludes(validateWitnessEvidence({ ...validGo, expectedFiles: [], observedFiles: [] }), [
    "empty expected_files",
  ]);
  assertArrayIncludes(validateWitnessEvidence({ ...validGo, closureSteps: [1, 5] }), ["future step in closure"]);
  assertArrayIncludes(validateWitnessEvidence({ ...validGo, negativeControl: "" }), ["missing negative_control"]);
  assertArrayIncludes(validateWitnessEvidence({ ...validGo, behavioralExample: "" }), ["missing behavioral_example"]);

  // Go product-doc stealth check scoped to witness documentation and README.
  const toolingDoc = await Deno.readTextFile(join(REPO_ROOT, "exaix-go", "docs", "tooling.md"));
  const witnessSectionIdx = toolingDoc.indexOf("### Witness gate");
  assert(witnessSectionIdx >= 0, "exaix-go/docs/tooling.md missing Witness gate section");
  const witnessDocSlice = toolingDoc.slice(witnessSectionIdx, toolingDoc.indexOf("## Updating the pin"));
  const goReadme = await Deno.readTextFile(join(REPO_ROOT, "exaix-go", "README.md"));
  for (const forbidden of ["Phase 281", "D-281-", ".copilot/", "exaix-dev-docs", "TypeScript"]) {
    assertFalse(witnessDocSlice.includes(forbidden), `tooling.md witness docs contain forbidden token ${forbidden}`);
    assertFalse(goReadme.includes(forbidden), `exaix-go/README.md contains forbidden token ${forbidden}`);
  }
});

Deno.test("TestTriageRecordReplay", async () => {
  const planningReadme = await Deno.readTextFile(join(REPO_ROOT, "exaix-dev-docs", "planning", "README.md"));
  const parentReview = await Deno.readTextFile(join(REPO_ROOT, ".copilot", "skills", "review-phase-plan", "SKILL.md"));
  const parentRemediate = await Deno.readTextFile(
    join(REPO_ROOT, ".copilot", "skills", "remediate-plan-gaps", "SKILL.md"),
  );
  const goReview = await Deno.readTextFile(
    join(REPO_ROOT, "exaix-go", ".agents", "skills", "review-phase-plan", "SKILL.md"),
  );
  const goRemediate = await Deno.readTextFile(
    join(REPO_ROOT, "exaix-go", ".agents", "skills", "remediate-plan-gaps", "SKILL.md"),
  );

  for (const disposition of TRIAGE_DISPOSITIONS) {
    assertStringIncludes(planningReadme, disposition, `planning/README.md missing disposition ${disposition}`);
    assertStringIncludes(parentReview, disposition, `parent review skill missing disposition ${disposition}`);
    assertStringIncludes(parentRemediate, disposition, `parent remediate skill missing disposition ${disposition}`);
    assertStringIncludes(goReview, disposition, `Go review skill missing disposition ${disposition}`);
    assertStringIncludes(goRemediate, disposition, `Go remediate skill missing disposition ${disposition}`);
  }

  const base: ITriageEntry = {
    findingId: "263-U1",
    author: "author-agent",
    adjudicator: "independent-reviewer",
    obligation: "Step 5 must compile against ancestor declarations only",
    evidence: "internal/daemon/service.go:Journal lacks AppendRunEvent",
    consequence: "Step 5 cannot compile without later step declarations",
    mechanical: true,
    disposition: "accept",
    rationale: "Confirmed against disk source",
    deadline: "2026-12-16",
  };

  assertEquals(evaluateTriageEntry(base).open, false);
  assertEquals(
    evaluateTriageEntry({ ...base, disposition: "defer with owner", owner: "tech-lead" }).open,
    false,
  );
  assertEquals(
    evaluateTriageEntry({ ...base, disposition: "duplicate", duplicateOf: "263-U1" }).open,
    false,
  );
  assertEquals(
    evaluateTriageEntry({ ...base, disposition: "split scope", scopeBaseline: "Phase 282" }).open,
    false,
  );
  assertEquals(
    evaluateTriageEntry({
      ...base,
      findingId: "281-7",
      priorHistory: ["v0.2 open", "v0.4 partial"],
      freshVerification: true,
    }).open,
    false,
  );

  assert(evaluateTriageEntry({ ...base, adjudicator: "" }).open, "missing adjudicator must remain open");
  assert(evaluateTriageEntry({ ...base, adjudicator: base.author }).open, "self-adjudication must remain open");
  assert(
    evaluateTriageEntry({ ...base, disposition: "defer with owner", owner: "" }).open,
    "unowned deferral must remain open",
  );
  assert(
    evaluateTriageEntry({ ...base, disposition: "reject", evidence: "", rationale: "" }).open,
    "unsupported rejection must remain open",
  );
  assert(
    evaluateTriageEntry({ ...base, disposition: "duplicate", duplicateOf: "" }).open,
    "missing duplicate link must remain open",
  );
  assert(
    evaluateTriageEntry({ ...base, disposition: "split scope", scopeBaseline: "" }).open,
    "missing scope baseline must remain open",
  );
  assert(
    evaluateTriageEntry({
      ...base,
      findingId: "281-7",
      priorHistory: ["v0.2 open", "v0.4 partial"],
      freshVerification: false,
    }).open,
    "reopened finding without fresh verification must remain open",
  );
});
