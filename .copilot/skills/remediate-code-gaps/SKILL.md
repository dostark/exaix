---
name: remediate-code-gaps
agent: senior-coder
tools:
  - read_file
  - write_file
  - patch_file
  - search_files
  - run_command
scope: dev
title: "Remediate Code Gaps Skill (#remediate-code-gaps)"
description: Consumes review-phase-code gap findings and edits source code to close each gap — re-runs tests and commits
short_summary: "Edits source files to close code-level gaps identified by review-phase-code, then re-runs tests and creates a structured commit."
version: "1.2.2"
topics: ["planning", "gap-analysis", "remediation", "tdd", "code-quality"]
qwen_skill: remediate-code-gaps
---

```text
Key points

- Consume the plan's Post-Gap Analysis; close every code gap by editing source files.
- Close only gaps the analysis explicitly opened. No extra refactoring or polish.
- Per gap: read the affected source, then edit it to satisfy the gap's Resolution (the
  remediation step added by review-phase-code).
- TDD: new behavior → write the test first, then implement.
- Do NOT rewrite the remediation step's Actions/notes — review-phase-code owns those.
  Except for a plan-text reconciliation that a remediation step's Actions explicitly require
  (for example updated matrix citations or evidence wording), the ONLY plan-doc edit is
  marking its Success Criteria / Planned Tests done:
  `- ✅ <text> → `<staged-path>`` (or `- ⚠️ deferred <text> → `<LedgerSymbol>` + a
  Reachability Ledger row). This is a plan-step completion → the plan-step commit gate.
- When a remediation adds or strengthens a test cited by the Falsification Matrix or a
  State × Trigger matrix, update the affected rows in the same plan-step commit so each row
  cites the test that fails on its adversarial case.
- Done: re-run affected tests, CI gates, then commit submodule plan doc + parent source via
  `scripts/commit_plan_step.ts <msg> --commit` (`plan: <doc>#<remediation-step-N>`). No
  `- [ ]` may remain in a claimed remediation step.
- Exhaustive event coverage claimed? Reconcile every source-declared event against
  attributable real-`EventLogger` scenario/integration/package-test evidence — representative
  component coverage is not completion.
- Before the phase is done: run #self-improvement-retro, update the phase registry, and
  disposition every process finding PATCHED / DEFERRED / REJECTED.

Canonical prompt (short):
"Remediate the code gaps in exaix-dev-docs/planning/phase-NN-*.md's Post-Gap Analysis
remediation steps. Edit source files to close each gap, re-run tests, CI gates, commit."

Examples
- "#remediate-code-gaps exaix-dev-docs/completed/phase-125-dogfood-meta-workflow-skills.md"

Do / Don't
- ✅ Read each gap's remediation step (Actions) before editing.
- ✅ Scope edits to exactly the gap resolution.
- ✅ Escalate scope instead of growing it: when closing a gap needs a new runtime module or
  defense layer, or one capability keeps growing across steps, stop and ask the user whether
  to narrow the requirement. Present both options with their cost. Never add the code
  silently and never drop the requirement silently.
- ✅ Write tests first when adding behavior.
- ✅ Run `deno run -A scripts/ci.ts check` before committing — ONE command covering every
  real pre-commit gate (lint, style, magic, complexity, arch, event-coverage). A bare
  `deno task check` is ONLY the type-checker and misses the rest (Phase 168 retro: a
  remediation using only it shipped two regressions).
- ✅ Stage the step's files BEFORE `ci.ts check`. The comment-STE, bare-optional, and
  commit-message gates read only staged files and pass vacuously on an empty index.
- ✅ Mark the remediation step's criteria/tests done in the plan doc and commit via
  `scripts/commit_plan_step.ts` with a `plan:` field.
- ✅ Verify each remediation step header is an integer `### Step N` that matches its
  step-manifest `step:` field. Renumber a dotted `### Step 65.N` header first — the plan-step
  gate resolves steps by integer and otherwise silently targets an earlier section.
- ✅ Check whether a gap's test already exists in `HEAD` before adding a duplicate. If it does,
  strengthen it to cover the gap's exact adversarial case instead.
- ✅ Tag a sanctioned emitter at the module level (module-JSDoc `@visible`) when its events are
  string constants such as `FLOW_EVENT_*` rather than registered `DomainEventType` members — a
  class-level tag trips `check:event-coverage --fail-on-tagged`.
- ❌ Add refactoring or polish beyond the named gaps.
- ❌ Commit without checking `git branch --show-current` before and after `commit_plan_step`; concurrent sessions share one worktree, so a branch switch misplaces the commit. Move the branch pointer and preserve the other branch's work.
- ❌ String-replace a test block after `deno fmt` reflowed it; re-read the exact range first, or the replacement silently misses.
- ❌ Rewrite the remediation step's Actions/prose — flip only its criteria/tests.
- ❌ Skip tests for any remediation.
- ❌ Run a bare `git commit` for a remediation that flips plan-doc criteria — the gate
  blocks it or the plan doc + parent fall out of sync.

Related: #review-phase-code (produces the steps); #self-improvement (terminal retro);
#fix-bug (findings during remediation); #commit; test-development.

Workflow chain: #plan → #review-phase-plan → #remediate-plan-gaps → #next-steps →
#review-phase-code → **#remediate-code-gaps** → #self-improvement-retro
```

## See also

- [exaix-development](../exaix-development/SKILL.md) — source patterns, DI, conventions

---

## Instructions for Agent

Close every code gap in the Post-Gap Analysis remediation steps by editing source files.

### Phase 1 — Ingest

1. Read the Post-Gap Analysis section — each remediation step has Actions, Architecture
   Notes, Planned Tests, Success Criteria.
1. Read every source file referenced in the Actions.
1. Read the code at each affected symbol.

### Phase 2 — Remediate (TDD)

Per remediation step, in order:

1. **RED**: new behavior → write the failing test at the path Planned Tests names.
1. **GREEN**: edit the source to satisfy the step's Actions, strictly in scope.
1. **REFACTOR**: run `deno run -A scripts/ci.ts check` (all real pre-commit gates).

### Phase 3 — Validate & mark done

1. Re-run every test in the step's Planned Tests.
1. Confirmed regression-free with `deno run -A scripts/ci.ts check` — NEVER a bare
   `deno task check` or a hand-picked subset (both silently missed a regression before).
1. Re-read the source to confirm the Finding is resolved.
1. In the plan doc, rewrite each satisfied criterion/test to `- ✅ <text> →`<staged-path>``;
   a deferred one becomes `- ⚠️ deferred <text> →`<LedgerSymbol>`+ a ledger row. No`- [ ]` in a claimed step.
1. **Canary trap**: a criterion satisfied by a canary (break source → confirm RED →
   restore byte-identical) cites the TEST file as `→ path`, never the canaried source — a
   byte-identical restore has zero net diff and is not stageable. Verify with
   `git status --short <source-file>` before writing the citation.
1. **Truncation trap**: long single-line criteria are shown with trailing `...` by the read
   tool. NEVER copy truncated text into an edit — it deletes the rest of the line. Re-read a
   narrow range and confirm no `...`, or do a targeted Python/sed replace on the exact
   substring and verify with `git diff`.
1. **Arrow sweep trap**: `extractArrowPaths()` demands EVERY backticked span after `→` on a
   `- ✅`/`- ⚠️ deferred` line be a staged parent file. A backticked test name/symbol after
   the arrow blocks the commit. Put incidental mentions BEFORE the arrow; put ONLY the real source/test paths after
   after (comma-separated spans). Re-read #commit's validator-traps first.
1. Exhaustive observability claim? Generate a source event inventory and reconcile it with
   the runtime-evidence matrix. Each event needs an attributable test driving production
   through the real `EventLogger`; mocks, global lookup, presence-without-value, and one
   event standing in for a multi-event component are insufficient.
1. Run #self-improvement-retro before the final completion claim — it owns terminal status,
   `PHASE_REGISTRY.md` hygiene, and dispositions.

### Phase 4 — Commit (plan-step)

Spans the submodule plan doc (the ✅/deferred marks) and the parent source → plan-step gate:

1. Stage the plan doc in the submodule (`git -C exaix-dev-docs add <planning-doc>`); the
   ✅/deferred lines must be added lines of this diff.
1. Stage the edited source + test files in the parent — every `→ path` must be among them.
   A criterion whose module IS the plan doc uses the gitlink arrow `→`exaix-dev-docs``;
   a doc-only (§3D) step often cites both: `→ `ARCHITECTURE.md`, `exaix-dev-docs``.
1. Write the structured message (`fix`; what:, rationale:, tests:, who:, impact:; name the
   covered GAPs inside `what:` — there is **no** `remediation:` field and
   `check_commit_msg.ts`'s `KNOWN_COMMIT_FIELDS` omits it, so a `remediation:` line would be
   swallowed into `impact:`; mandatory
   `plan: exaix-dev-docs/planning/<phase>.md#<remediation-step-N>`), then
   `deno run -A scripts/commit_plan_step.ts <msg-file> --commit`. Preflight the message:
   each `impact:` entry is a separate `Component: detail` span, every component word must
   appear in `what:`, and five or more changed files need at least two `what:` bullets.
   A plan criterion may cite `path:symbol`; the gate strips the symbol, and `unslop-ts` is a
   plan code submodule alongside `exaix-team` and `exaix-enterprise`.
1. If the user's saved preference forbids a `plan:` field, skip `commit_plan_step.ts`: commit the
   submodule plan doc first, then the parent (code and pointer) with ordinary structured
   messages. Keep the `→ path` done-marks.
1. Multiple steps touching the SAME source file: group them into ONE commit whose `plan:`
   names any one step, mark ALL grouped steps' criteria done in that same commit, and name
   every covered GAP/step in the body — honest (every cited `→ path` is a changed file) and
   far cheaper than hunk surgery.
1. Preflight blocks with "roll back the submodule's last commit"? The submodule was
   committed separately: `git -C exaix-dev-docs reset --soft HEAD~1`, re-run.
1. Submodule commit SUCCEEDED but a PARENT pre-commit gate rejects — the message check
   (`check_commit_msg.ts`) OR any staged-file gate (e.g. `check:ste100-comments:staged`,
   `check:md-path:staged`)? A fix to parent files or to the message needs
   `deno run -A scripts/commit_plan_step.ts --abort` first; then fix, re-stage and rerun.
   `--abort` soft-resets the committed submodules and removes the receipt, so the rerun
   keeps every plan line an added line of `HEAD~1..HEAD`. Do not amend or commit the
   parent by hand: the receipt stays and blocks the next step.

## Output Format

1. Gaps closed (count by severity).
1. Files edited, with what changed.
1. All tests pass and CI gates clean.
1. Commit payload.
