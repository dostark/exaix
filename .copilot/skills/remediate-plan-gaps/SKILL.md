---
name: remediate-plan-gaps
agent: senior-coder
tools:
  - read_file
  - write_file
  - patch_file
  - search_files
  - run_command
scope: dev
title: "Remediate Plan Gaps Skill (#remediate-plan-gaps)"
description: Consumes review-phase-plan gap findings and edits plan step definitions to close each gap — re-runs tests and bumps version
short_summary: "Edits phase planning documents to close gaps identified by review-phase-plan, then re-runs tests and bumps the document version."
version: "1.5.0"
topics: ["planning", "gap-analysis", "remediation", "tdd", "documentation"]
qwen_skill: remediate-plan-gaps
---

```text
Key points

- Consume the plan's Pre-Gap Analysis section; close every non-trivial gap by editing the
  step definitions (Actions, Architecture Notes, Planned Tests, Success Criteria).
- Close the gaps that the analysis opened. **Close the whole class**: fix every instance of a
  gap's defect in the steps and contracts you touch, and in each step that consumes a contract
  you change, not only the named example. No new scope:
  a new step, capability or decision needs a gap or an owner decision.
- Ask every owner question of the round in one batch before you edit.
- Per gap: read the step text, then edit it to satisfy the gap's Resolution. Clarify an
  imprecise resolution, but stay in the gap's scope.
- After remediation: re-run the planned tests (they must still pass or be updated), bump
  the document version, and update the Status line.
- Self-verify before finalizing (Phase 2A). Check every claim the remediation adds or changes
  against the code, the way #review-phase-plan checks a plan: the symbol and its signature,
  the call path from the entry point with the callee's refusal branches, the default of every
  config value the text relies on, and Falsification Matrix rows for each new outcome. Record
  one evidence line per closed gap. A claim you did not trace stays `⛔ UNVERIFIED`, and its
  gap stays open.
- Trace every new or widened contract back to code that exists, not one step back, and record
  it in the **New contracts** table, with one representative call read at both ends. The next
  review traces one step further than you did.
- A step added for new scope (an owner decision, not a narrow fix) is plan authoring: write it
  in full plan form under the [plan](../plan/SKILL.md) rules, run the review passes of
  #review-phase-plan on it before you finalize, and list it in the record as new so that the
  re-review reads it in full.
- Status follows the gaps, but only #review-phase-plan sets READY, because only it computes
  the score. Every gap closed: `status: RE_REVIEW_REQUIRED` and Status line "🔁 Remediated —
  re-review required". Any gap still open: `status: GAP_REMEDIATION_IN_PROGRESS` and "🚧 Gap
  Remediation In Progress". An ordering dependency on another phase is not an open gap. Name it
  in the Status line.
- Interfaces or schemas changed? Add a documentation update step as the final step (§3D).
- Work gaps in severity order: 🔴 → 🔒 → 🟡 → 🟠 → 🔵.

Canonical prompt (short):
"Remediate the gaps in exaix-dev-docs/planning/phase-NN-*.md's Pre-Gap Analysis section.
Edit each step to close its gaps, re-run tests, bump version, update Status."

Examples
- "#remediate-plan-gaps exaix-dev-docs/completed/phase-125-dogfood-meta-workflow-skills.md"

Do / Don't
- ✅ Read each gap entry and its Resolution before editing.
- ✅ Scope edits to exactly what the gap resolution requires.
- ✅ Escalate scope instead of growing it: when closing a gap needs a new runtime module or
  defense layer, or one capability keeps growing across steps, stop and ask the user whether
  to narrow the requirement. Present both options with their cost. Never add the code
  silently and never drop the requirement silently.
- ✅ Re-run all planned tests after each edit.
- ✅ Bump the version. Set Status to "🔁 Remediated — re-review required" when every gap is
  closed, or to "🚧 Gap Remediation In Progress" while any gap is open.
- ✅ Self-verify every added or changed claim against the code before finalizing (Phase 2A).
- ❌ Set `READY_FOR_IMPLEMENTATION` or a ✅ READY verdict. Only #review-phase-plan sets them,
  after it scores the plan.
- ✅ Fix another instance of a gap's defect, or a mechanical contract fix, in the steps and
  contracts you touch and in the consumers of a contract you change, and list it in the record.
- ❌ Fix a defect elsewhere in the plan, or one that needs a new decision. Report it as a
  candidate for the next review.
- ❌ Leave "Gap Remediation In Progress" on a plan whose gaps are all closed.
- ✅ Add a documentation update step (§3D) if interfaces or schemas changed.
- ❌ Add new gaps or new scope. Close the existing gaps and the other instances of their defects.
- ❌ Change a step that has no open gap, no other instance of a gap's defect and no affected
  consumer of a contract you change.
- ❌ Edit code files — only the planning document.

Related: #review-phase-plan (produces the gaps); #next-steps; #commit;
[test-development](../test-development/SKILL.md) — edge cases, helpers, placement.

Workflow chain: #plan → #review-phase-plan → **#remediate-plan-gaps** → #next-steps →
#review-phase-code → #remediate-code-gaps → #commit
```

## See also

- [plan](../plan/SKILL.md) — plan creation, step format, success criteria

---

## Instructions for Agent

Close every gap in the plan's Pre-Gap Analysis by editing its step definitions.

### Phase 1 — Ingest

1. Read the document in full — version, status, every step, the Pre-Gap Analysis.
1. Read each gap entry (Finding, Impact, Resolution).
1. Identify which steps each gap affects.
1. Ask every owner question of this round in one batch before you edit: the review's
   `### Owner Decisions` list and each other Resolution that needs a choice. Do not ask again
   in the middle of the remediation unless self-verification finds a new question.

### Phase 2 — Remediate

Severity order; per gap:

1. Locate the affected step(s).
1. Apply the Resolution to the step's Actions, Architecture Notes, Planned Tests, or
   Success Criteria.
1. Ambiguous Resolution? Clarify from the Finding, stay in scope.
1. **Close the whole class.** A gap names an example: one missing field, one omitted
   behavior, one unbounded input. Find every instance of the same defect in the same step,
   contract, table or inventory, fix each one, and list it under the gap in the record.
1. **Follow the consumers.** When a fix changes a contract (a field, value set, parameter,
   carrier or refusal), search the whole plan for it: every step, decision, Exact values row,
   planned test, Falsification Matrix row and Reachability Ledger row that names it. Fix each
   consumer whose obligation the change affects, and list it under the gap. Stop at a consumer
   whose obligation does not change. Do NOT change a step that has no open gap, no other
   instance of the defect and no affected consumer.

A new step goes after the last step. Write it in full plan form: Goal, Dependencies, Actions,
Architecture Notes, Planned Tests, Success Criteria, step-manifest, Falsification Matrix rows
and Reachability Ledger rows.

### Phase 2A — Self-verify the changed text

A remediation edit is a new, unreviewed claim. The next review counts every gap that it
introduces, so check each claim before you finalize.

1. List every claim the remediation added or changed: a symbol, signature, file path, call
   site, config value or default, test file, command, script, and every new step or decision.
1. Verify each claim against the code with the checks of
   [review-phase-plan](../review-phase-plan/SKILL.md):
   - Symbol and signature (review Phase 2A): grep the symbol and read its signature and
     fields. A seam that the text passes new data through must already carry that data, or
     the text must say how the seam is widened. A widening is a new claim: trace where its
     value comes from, then where that value comes from. Stop only at existing code, or at a
     step of this plan whose own producer you traced.
   - Call path (review Phase 2B): trace from the entry point to the named call site, and read
     the callee's refusal and limit branches. Name the carrier of every value that crosses a
     component, a process or a restart.
   - Defaults: read the default of every config value the text relies on, and state what the
     change does on a default config.
   - Scripts and tools: read the inputs of every script or tool the text names, not only its
     usage line.
   - Failure modes (review Phase 2E): add Falsification Matrix rows for each new outcome.
1. Record every new or widened symbol, field, parameter, carrier and step in a **New
   contracts** table in the remediation record: `| Contract | Producer | Consumer | Evidence |`.
   The producer is existing code (`file:Symbol`) or a traced step of this plan. A row without
   one is `⛔ UNVERIFIED`, and its gap stays open. In the Evidence cell, link one
   representative call that you read at both ends: where the producer supplies the value and
   where the consumer reads it (`file:Symbol`, or the step for a planned side).
1. A new step (a split or an owner decision): run the review passes of
   [review-phase-plan](../review-phase-plan/SKILL.md) on it (integration trace, failure modes,
   security) before you finalize, and close what they find.
1. Record the evidence in the remediation record: one line per gap with the claim, the grep or
   file read, and the result.
1. A claim you could not verify is `⛔ UNVERIFIED`, and its gap stays open.
1. A defect that self-verification finds:
   - The same kind as a gap of this round, or a mechanical contract fix (a missing field, enum
     value or parameter whose content the plan already fixes), in a step or contract you
     touch or in a consumer of a contract you changed: fix it and list it in the record.
   - Anywhere else, or when it needs a new decision: do not fix it. List it in the output as
     a candidate for the next review.

### Phase 3 — Validate

1. Re-run each step's Planned Tests; confirm they pass.
1. A test now fails because the resolution changed behavior? Update the test.
1. Run `deno task check clean` — no regressions.

### Phase 4 — Finalize

1. Bump the document version (e.g. 1.2 → 1.3).
1. Count the open gaps. A gap is open while its Resolution is unapplied, its Pre-Implementation
   Action is `⛔ UNVERIFIED` or `⏳ DEFERRED-TO-IMPLEMENTATION`, or a decision it needs is
   unmade.
   - No open gap: set frontmatter `status: RE_REVIEW_REQUIRED` and the Status line to
     `🔁 Remediated — re-review required`. Keep the Pre-Gap verdict heading as the review wrote
     it and add "gaps closed in version <N>". Only #review-phase-plan sets
     `READY_FOR_IMPLEMENTATION` and `✅ READY TO IMPLEMENT`, after it scores the plan.
   - Any open gap: set frontmatter `status: GAP_REMEDIATION_IN_PROGRESS` and the Status line
     to `🚧 Gap Remediation In Progress`, and list the open gaps.
   - A step that waits for another phase's task is not an open gap when that task is in the
     other plan. Name the dependency in the Status line.
1. Interfaces or schemas changed? Ensure a §3D documentation step is final.
1. Run `deno run --allow-read --allow-write scripts/markdown_lint.ts exaix-dev-docs/planning/<doc>`.
   Re-ran with `--fix`? Immediately re-verify every `# step-manifest` yaml fence still
   has its `step: N` key via `deno run --allow-read scripts/check_step_manifests.ts <doc>`
   — `--fix`'s heading-blank-line rule has historically misread a `# step-manifest`
   comment inside a fence as a heading and dropped the following key.

### Phase 5 — Commit

Use `#commit`. Type: `fix`. Fields: `what:`, `rationale:`, `tests:`, `who:`, `impact:`.

### Triage Consumption and Go Handoff

Start remediation from the independently adjudicated triage table (`accept`, `correct in place`,
`defer with owner`, `reject`, `duplicate`, `split scope`), preserving reopened history and
requiring fresh verification. Never set `READY_FOR_IMPLEMENTATION`; set `RE_REVIEW_REQUIRED` once
all gaps close and hand off to an independent reviewer. For Go plans, follow
`exaix-go/.agents/skills/remediate-plan-gaps/SKILL.md` for witness replay rules.

## Output Format

1. Gaps closed (count by severity).
1. Steps edited, and what changed in each.
1. Confirmation that planned tests pass.
1. Self-verification evidence, one line per gap, the New contracts table, the other instances
   fixed, and the candidates for the next review.
1. Version bump and Status update (re-review required, or the open gaps that keep it in remediation).
1. Commit payload.
