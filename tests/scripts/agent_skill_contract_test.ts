/**
 * @module AgentSkillContractTest
 * @path tests/scripts/agent_skill_contract_test.ts
 * @description Verifies Go and parent planning skills, sidecars, planning README,
 *   Direction 2 triage replay, and Go product-doc hygiene.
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

function assertTriageOpenWithReasons(entry: ITriageEntry, expected: string[], message: string): void {
  const result = evaluateTriageEntry(entry);
  assert(result.open, message);
  assertEquals(result.reasons, expected, message);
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

  const parentPlanConstraints = parentPlan.constraints ?? [];
  const parentReviewConstraints = parentReview.constraints ?? [];
  const parentReviewOutputs = parentReview.output_requirements ?? [];
  const parentRemediateConstraints = parentRemediate.constraints ?? [];
  assertArrayIncludes(
    parentPlanConstraints,
    ["For Go phases only, follow exaix-go/.agents/skills/plan/SKILL.md"],
    "plan sidecar must hand Go phases off to the Go plan skill",
  );
  assertArrayIncludes(
    parentReviewConstraints,
    [
      "For Go phases only, follow " +
      "exaix-go/.agents/skills/review-phase-plan/SKILL.md; require independent Direction 2 triage before remediation",
    ],
    "review-phase-plan sidecar must require the Go handoff and Direction 2 triage",
  );
  assertArrayIncludes(
    parentReviewOutputs,
    [
      "Direction 2 blocker triage table (accept, correct in place, defer with owner, reject, duplicate, " +
      "split scope) with independent adjudication",
    ],
    "review-phase-plan sidecar must require the independently adjudicated triage table",
  );
  assertArrayIncludes(
    parentRemediateConstraints,
    [
      "Consume independent Direction 2 triage dispositions before editing; follow " +
      "exaix-go/.agents/skills/remediate-plan-gaps/SKILL.md for Go phases",
    ],
    "remediate-plan-gaps sidecar must consume Direction 2 triage and Go handoff",
  );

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

  assertStringIncludes(goPlan, "docs/tooling.md", "Go plan skill missing docs/tooling.md");
  // Go review-phase-plan (v2.1+) uses a 4-gate binary verdict (retiring v1 R >= 80 scoring).
  for (const token of ["READY_FOR_IMPLEMENTATION", "4-gate"]) {
    assertStringIncludes(goReview.toLowerCase(), token.toLowerCase(), `Go review-phase-plan skill missing ${token}`);
  }
  for (const token of ["RE_REVIEW_REQUIRED"]) {
    assertStringIncludes(goRemediate, token, `Go remediate-plan-gaps skill missing ${token}`);
  }
  for (
    const token of [
      "### Direction 2 Blocker Triage",
      "GAP_REMEDIATION_IN_PROGRESS",
      "RE_REVIEW_REQUIRED",
      "READY_FOR_IMPLEMENTATION",
      "check:skill-size",
    ]
  ) {
    assertStringIncludes(planningReadme, token, `planning/README.md missing ${token}`);
  }

  // Go product-doc stealth check scoped to README.
  const goReadme = await Deno.readTextFile(join(REPO_ROOT, "exaix-go", "README.md"));
  for (const forbidden of [".copilot/", "exaix-dev-docs", "TypeScript"]) {
    assertFalse(goReadme.includes(forbidden), `exaix-go/README.md contains forbidden token ${forbidden}`);
  }
  const phasePattern = /\bPhase\s+\d+\b/;
  const decisionPattern = /\bD-\d+-\d+\b/;
  assertFalse(phasePattern.test(goReadme), "exaix-go/README.md contains a phase number");
  assertFalse(decisionPattern.test(goReadme), "exaix-go/README.md contains a decision ID");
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
  }
  assertStringIncludes(goReview, "READY_FOR_IMPLEMENTATION", "Go review skill missing READY_FOR_IMPLEMENTATION");
  assertStringIncludes(goRemediate, "RE_REVIEW_REQUIRED", "Go remediate skill missing RE_REVIEW_REQUIRED");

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

  assertTriageOpenWithReasons(
    { ...base, adjudicator: "" },
    ["missing independent adjudicator"],
    "missing adjudicator must remain open",
  );
  assertTriageOpenWithReasons(
    { ...base, adjudicator: base.author },
    ["missing independent adjudicator"],
    "self-adjudication must remain open",
  );
  assertTriageOpenWithReasons(
    { ...base, disposition: "defer with owner", owner: "" },
    ["unowned deferral"],
    "unowned deferral must remain open",
  );
  assertTriageOpenWithReasons(
    { ...base, disposition: "reject", rationale: "Rejected after review", evidence: "" },
    ["missing evidence", "unsupported rejection"],
    "unsupported rejection must remain open",
  );
  assertTriageOpenWithReasons(
    { ...base, disposition: "duplicate", duplicateOf: "" },
    ["missing duplicate link"],
    "missing duplicate link must remain open",
  );
  assertTriageOpenWithReasons(
    { ...base, disposition: "split scope", scopeBaseline: "" },
    ["missing scope baseline"],
    "missing scope baseline must remain open",
  );
  assertTriageOpenWithReasons(
    {
      ...base,
      findingId: "281-7",
      priorHistory: ["v0.2 open", "v0.4 partial"],
      freshVerification: false,
    },
    ["reopened finding requires fresh verification"],
    "reopened finding without fresh verification must remain open",
  );
});
