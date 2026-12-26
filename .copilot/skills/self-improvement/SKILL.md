---
name: self-improvement
agent: general
scope: dev
title: "Self-Improvement Loop (#self-improvement)"
description: "Detect instruction gaps during work, patch .copilot/ docs safely with minimal test-backed updates, and run the terminal phase-loop retrospective (self-improvement-retro) that catches and fixes problematic places in the phase development process — skills, instructions, .copilot structure"
short_summary: "Detect instruction gaps during work and patch .copilot/ docs safely with minimal, test-backed updates; run the terminal phase-loop retro to fix skill, instruction, and .copilot structure gaps."
version: "1.4.1"
topics: ["self-improvement", "instruction-adequacy", "retrospective", "agents", "maintenance", "rag", "process"]
qwen_skill: self-improvement
---

```text
Key points

- Two modes:
  1. **Instruction Adequacy Check** (before or mid-task): enough Exaix-specific guidance to
     act and verify? If not, run a **Doc Patch Loop** — the smallest task-scoped `.copilot/`
     update, rebuild/validate, continue the task.
  2. **Phase-loop retro (#self-improvement-retro)** (terminal step): after `#remediate-code-gaps`
     closes, review the completed loop (plan → review-phase-plan → remediate-plan-gaps →
     next-steps ×N → review-phase-code → remediate-code-gaps) and fix every problem it
     revealed: skill defects, confusing instructions, missing commands, structural gaps.
- Keep updates grounded: checklists, examples, commands — no speculative "nice-to-have" prose.
- Treat doc changes like code: minimal diff, clear success criteria, a regression test where
  appropriate.
- The retro is what makes the loop self-improving: it must close with real patches (or an
  explicit no-fix rationale per finding) — never a summary alone.
- Validate each proposal against the existing skill and document text before reporting it.
  A finding already covered by an instruction is an execution miss, not a proposal: mark it
  REJECTED and cite the rule instead of adding a duplicate patch.
- The retro runs in two passes: propose, then patch. First present every finding with its
  proposed fix. A finding marked **DECISION** waits for the owner; the second pass patches
  the rest. When the owner asks for proposals only, stop after the first pass.
- Any correction the owner makes during the retro is a finding against this skill. Give it
  PATCHED, DEFERRED or REJECTED like every other finding.

Canonical prompt (short):
- Mid-task: "Before implementing changes, run an Instruction Adequacy Check against .copilot/. If instructions are insufficient, patch .copilot/ with the smallest update needed (doc/template/cross-reference), rebuild/validate artifacts, then proceed with the primary task using the improved instructions."
- Retro (terminal, phase loop): "Run the self-improvement-retro for phase-NN: review the loop we just ran (plan → review-phase-plan → remediate-plan-gaps → next-steps → review-phase-code → remediate-code-gaps), compare R with O and group the escaped gaps by class, answer the four retro questions from the session evidence, list every gap in the skills / instructions / tooling / .copilot structure it revealed, present the proposals and ask the owner on each DECISION finding, patch the smallest fix for each, add regression tests where friction recurred, rebuild/validate .copilot artifacts, and write the Retrospective into the phase doc."
```

## Instruction adequacy check

Use this at the start of a session or before a multi-step change.

1. **Classify the task**
   - TDD / bugfix / refactor / docs / CI / security / portal permissions / RAG usage

2. **Retrieve relevant instructions**
   - Start with `.copilot/DOCS.md` to find the primary docs.
   - Read the appropriate provider skill for the active model:
     - Claude: `.copilot/prompts/`
     - OpenAI: `.copilot/prompts/`
     - Google: `.copilot/prompts/`
   - Inject additional docs via `scripts/inject_agent_context.ts` when needed.

3. **Adequacy verdict**
   - ✅ Adequate if the docs specify:
     - what files/patterns to use (Exaix-specific)
     - what invariants to preserve
     - what verification to run (tests/lint/CI checks)
   - ❌ Inadequate if any of these are missing or ambiguous.

## Phase-loop retro (terminal step: self-improvement-retro)

Run this ONCE per phase, after `#remediate-code-gaps` closes and before the phase is
declared done.

Run it when the code loop closes, even if external closure rows remain. Verify first that `#review-phase-code` and `#remediate-code-gaps` are closed: a retro written before the review is invalidated when the review reopens the phase. A later
`#review-phase-code` pass can reopen a phase after an earlier completion: read the current
frontmatter, prose header, and ledger before writing the Retrospective. If the ledger still has
external rows (push, publish, branch protection), keep the header caveat and do not flatten the
status to complete. Its purpose is to make the NEXT phase easier: every friction point of the
loop just completed becomes a concrete improvement to the agent instructions.

Position in the loop — this skill is the terminal step:

```
#plan → #review-phase-plan → #remediate-plan-gaps → #next-steps (×N) →
#review-phase-code → #remediate-code-gaps → #self-improvement-retro
```

1. **Gather the session evidence**
   - The phase planning doc (`exaix-dev-docs/planning/phase-NN-*.md`): its Pre-Gap Analysis,
     Post-Gap Analysis, remediation steps, and Reachability Ledger.
   - The session/chat log: every skill invocation, failed tool call, blocked or
     rolled-back commit, CI gate failure, re-read, and "I had to figure this out" moment.
   - `git log` of the phase (commits per step) for what actually happened vs. what the
     docs predicted.
   - The Readiness score (R) from the plan review and the Outcome score (O) from the
     Closing Review, as the
     [planning quality metric](../../../exaix-dev-docs/dev/Exaix_Phase_Planning_Quality_Metric.md)
     defines them.

   Find the systemic causes before you list the session friction:
   - Compare R with O. A high R with a low O means the plan review scored parts that did not
     predict the outcome. Name the part that over-scored, and record the pair as a
     calibration point in the metric note.
   - Group the escaped gaps by class (contract, failure mode, test double, documentation,
     gate cost) and by their `Missed by` column. Two or more escapes in one class are one
     process finding, not separate glitches.
   - Search the Retrospectives of earlier phases for the same class. A class that recurs
     names the process step that lets it through.
   - Ask "which process step let this class through?" before "what went wrong in this
     step?". Report these process findings first, then the friction from step 2.

2. **Answer the four retro questions (mandatory — one honest answer each)**
   - **Q1 — Session issues**: What slowed this session — failed tool calls, blocked/
     rolled-back commits, CI surprises, wrong assumptions that cost rework?
   - **Q2 — Confusing guidance**: Which docs/prompts or wording took effort to figure out?
     Name the exact file and wording.
   - **Q3 — Final thoughts**: Anything about the phase process the other questions missed?
   - **Q4 — Minor items**: Small inconsistencies, stale cross-links, nits? They count.

3. **Route every finding to a fix** (do not stop at "good to know")
   - **Validate against the corpus FIRST.** Grep the owning skill and the docs it cites for
     the rule. If the guidance already covers the finding, mark it REJECTED as an execution
     miss and cite the file and section; do not propose a new patch.
   - **Classify the finding FIRST: is it a general process/skill defect, or a
     phase/domain-specific detail?** A general skill (e.g. `review-phase-code`,
     `remediate-code-gaps`, `test-development`) must only carry guidance that is true for
     every phase and every domain. If the finding describes one phase's scenario shape,
     one test helper's exact call, one component's event family, or one file's exact
     behavior — it is domain-specific and does NOT belong in a general skill. Route it to
     the owning domain doc instead (e.g. `tests/scenario_framework/README.md`,
     `packages/<pkg>/README.md`, `docs/user_guide/`), written as general guidance
     led by the concrete example, or to the phase doc's own Retrospective.
   - Skill defect (wrong or missing guidance) → patch `.copilot/skills/<name>/SKILL.md`
     (canonical). `.agents`, `.claude`, and `.cursor` are repo-root **symlinks to
     `.copilot`** (`ls -la .` shows `.agents -> .copilot` etc.), so
     `.agents/skills/<name>/SKILL.md` and `.claude/skills/<name>/SKILL.md` ARE
     `.copilot/skills/<name>/SKILL.md` — one edit already updates every mirror, no
     separate copy step needed (verify with `stat -c %i` on all three paths: identical
     inode confirms it). Only fall back to editing a mirror path directly if `ls -la .`
     ever shows one of those top-level entries as a real directory instead of a symlink
     (a genuinely diverged setup) — and even then, edit in place rather than a
     write-new-file-then-rename tool, which would fork the symlink into a real directory.
   - Discovery or contract defect (missing prompt wrapper, stale prompts table) →
     `.copilot/prompts/` via `deno run -A scripts/generate_prompt.ts --skill <name>`, and
     `.copilot/prompts/README.md`.
   - Catalog or taxonomy defect → regenerate `.copilot/DOCS.md` rows / manifest topics via
     `scripts/build_agents_index.ts` (restore DOCS.md after if it only differs cosmetically).
   - Recurring-friction gap (a missing instruction already caused a real failure) →
     add/extend a focused test under `tests/agents/` so the fix is enforced, not just documented.
   - **Tooling or infrastructure defect** (a slow or missing gate, a commit script that
     cannot recover, a costly test harness) → a code change, test-first, as its own step on
     the phase branch. Keep its Retrospective row PENDING until the change lands, then mark
     it PATCHED with the commit.
   - Process-level gap with no file to patch → note it in the phase doc's Retrospective
     section, with the owner who decides it.
   - **Which tree to patch.** A finding about the phase loop (plan, review, remediation,
     next-steps, commit, retro) patches the skill in both trees: `.copilot/skills/` here and
     `exaix-go/.agents/skills/` for a Go-port phase. A toolchain finding patches only the
     tree that owns the toolchain.
   - **A fix states its measure.** A fix that targets time, cost or an escape rate names the
     number it should move, and its Retrospective row records the number before and after.
   - **DECISION**: a fix that adds work to every later phase, or that has real alternatives,
     is the owner's choice. Ask with the options and the cost of each (the
     [brainstorm](../brainstorm/SKILL.md) skill structures this). Record the choice and its
     date in a Decisions section of the metric note, then patch. Do not patch a DECISION
     finding before the owner answers.
   - **Escaped gap with `Missed by: no check`** (the Post-Gap Gap Summary) → a mandatory
     patch: add the missing check to the review skill phase that owns the area. It cannot
     be DEFERRED or REJECTED. When an existing rule covers the gap, the tag is wrong: correct
     it to name that rule, and treat the gap as an execution miss.
   - Each finding gets one of: **PATCHED** (with the diff), **DEFERRED** (with reason +
     owner), **REJECTED** (with rationale), **DECISION** (waiting for the owner) or
     **PENDING** (a code step that has not landed). No finding dies silently.

4. **Patch, rebuild, validate, then write the Retrospective**
   - Apply the smallest patch per finding (see Doc patch loop below).
   - Rebuild `.copilot/manifest.json` and validate (commands below).
   - **Bump the phase doc's own `**Status**:` header** if every step is now done — see
     "Phase-doc status hygiene" below. This is the single most common gap this retro
     finds: the last step lands its own `✅`/`WIRED` marker, but the doc's top-line
     `**Status**:` field (the first thing anyone reads) never gets bumped and stays
     `🚧 Planning`/`🚧 ... In Progress` indefinitely.
   - **Reconcile `exaix-dev-docs/planning/PHASE_REGISTRY.md` with the terminal verdict**:
     remove a completed phase from open/recommended-pickup rows, add or refresh its
     completed-history/exclusion entry, search the registry for stale occurrences of
     the phase ID, and refresh the Go port status artifacts per `#next-phase` before
     declaring the retro complete.
   - Append a short `## Retrospective (self-improvement-retro)` section to the phase
     planning doc: the four answers condensed, a findings table (finding → fix → status),
     and what the next phase should do differently. Keep it to ~15 lines — the fixes live
     in the corpus; this section is the index.

## Phase-doc status hygiene

A phase doc's top-line `**Status**:` header (in `exaix-dev-docs/planning/phase-NN-*.md`)
goes stale far more often than the step-level content: whoever lands the last step or
the last gap-remediation step marks that step `✅`/`WIRED` and moves on without bumping
the header a few lines above it. It then keeps reading `🚧 Planning` or `🚧 Gap
Remediation In Progress` — sometimes for months — while every step underneath is done.
This is a real, repeat-offender pattern: audits have repeatedly found phases whose
top-line `**Status**:` still reads `🚧`/Planning/In Progress while every step underneath
is done — the header is the first thing anyone reads and the last thing updated.

**When**: as part of Phase-loop retro step 4 above (your own just-finished phase), and
periodically as a standalone sweep across the whole `exaix-dev-docs/planning/` corpus.

**Verify at the step level — never trust the header text alone**:

1. Locate every step's own completion marker. The convention differs by document era:
   older docs use `- [ ]` / `- [x]` GFM checkboxes; newer docs (~phase-140+) use prose
   bullets instead — `- ✅ <done text> →`path``/`- ⚠️ deferred <text> → <token>`plus
   a per-step`**Status**: ✅ WIRED`/`✅ IMPLEMENTED`line. Zero`- [ ]`matches is NOT
   proof of completion in a prose-bullet doc — check for`⚠️` instead.
1. A doc can have every step checked and still be honestly not-closeable. Search for
   blocking language that survives past the last checked box — `⏳ PENDING`,
   `GAPS FOUND — NOT READY`, or a stated-but-unexecuted closing ritual (e.g. "the
   Phase-Completion Gate has not yet been run"). Write the corrected header to say
   exactly that (steps done, closure ritual pending), not a flattened `✅ Complete`.
1. An explicit `⚠️ deferred (<reason>)` / `🗄️ Postponed` / `❌ Cancelled` item does not by
   itself block a `✅ Complete` verdict — it is an accepted, ledger-tracked exception.
   Note the caveat in the corrected header instead of hiding it.
   A live criterion that failed and was accepted by decision has the same standing: rewrite its
   `- [ ]` to `- ⚠️ accepted <date>: <text>`, cite the evidence file with no `→` arrow, keep or add
   its Reachability Ledger row as `⚠️ accepted`, and list it in the header caveat and in the
   registry's not-fully-closed table. Never tick it `✅` and never leave a bare `- [ ]`.
1. When a doc uses neither GFM checkboxes nor `### Step N` headings to track completion
   (e.g. a docs convention that predates the `### Step N` era), do not guess
   from indirect signals — leave the header untouched and say so.
1. **The prose `**Status**:` header (§Status & Context) and the YAML frontmatter
   `status:` field (line 2 of the doc, inside the opening `---` block) are two separate
   fields — bumping one does not bump the other, and both need it.** `PHASE_REGISTRY.md`'s
   own canonical method for "list every completed phase" is
   `grep -l '^status: COMPLETED' planning/phase-*.md` — it reads the frontmatter field
   only, never the prose header. A phase whose prose header says `✅ Complete` but whose
   frontmatter still says `status: PLANNING` is invisible to that grep and will keep
   surfacing as open work. Update both in the same pass — a retro that bumps only the prose
   header and misses the frontmatter field leaves this exact split behind.

**Draft the replacement in the doc's own voice**: cite the concrete evidence you actually
read (step count, test counts, gap counts, key symbols); never invent numbers the
document doesn't state. Match the register already used by correctly-labeled phases in
the same corpus (e.g. `✅ Complete — Steps 1–8 + config follow-ups + post-implementation
remediation Steps 9–12 all implemented and tested (39 passing).`).

**A `deno fmt` reflow can split a single backtick span across the new line break it
introduces**, and `scripts/check_md_paths.ts`'s bare-prose-path detector tracks backtick
state per line (it strips `` `[^`]+` `` spans one line at a time, like the fence/frontmatter
state it DOES carry across lines) — so a path that is genuinely, visibly backticked when
the two lines are read together can still be flagged as an un-backticked bare path once
`deno fmt` wraps the sentence between them. The fix is not to chase the checker: shorten or
restructure the sentence so no single backtick span straddles a probable wrap point (a long
`` `command --flag value` `` inline code span is the usual culprit) — verify with
`deno fmt <file>` followed by `scripts/check_md_paths.ts . --staged` before treating a
"bare path" finding on an already-backticked-looking path as evidence of a real typo.

## Doc patch loop (when inadequate)

1. **List the gaps** (actionable, not vague)
   - Examples:
     - "No guidance on which test helper to use for this subsystem."
     - "No canonical command for validating manifest/chunks after .copilot/ edits."
     - "No example of the required output format for this provider in this scenario."

2. **Choose the smallest fix**
   - Add a section to an existing doc when the topic clearly belongs there.
   - Add a prompt template when the goal is reliable behavior (format/budgets/checklists).
   - Add a cross-reference row/topic when discovery is the main problem.

3. **Apply the doc patch (minimal diff)**
   - Keep changes directly relevant to the current user request.
   - Prefer checklists + examples over long narrative.

4. **Rebuild + validate `.copilot/` artifacts**
   - Rebuild manifest/chunks:
     - `deno run --allow-read --allow-write scripts/build_agents_index.ts`
   - Verify freshness:
     - `deno run --allow-read scripts/verify_manifest_fresh.ts`
   - Validate agent docs:
     - `deno run --allow-read scripts/validate_agents_docs.ts`
   - Run the tests that read skill text (the pre-commit hook does not):
     - `deno test --allow-all tests/agents tests/scripts/dogfood_skill_folders_test.ts`
     - A skill that the baseline test does not list in `EDITED_SINCE_BASELINE` fails it after any edit.

5. **Add enforcement (when it prevents recurrence)**
   - If a gap caused real friction, add/extend a focused test under `tests/agents/`.

6. **Resume the primary task**
   - Re-run context injection if needed (docs changed).

## Gap taxonomy (what to look for)

- **Missing examples**: no concrete Exaix-specific snippet for the task.
- **Missing commands**: no "what to run" for verification/build/validation.
- **Missing invariants**: unclear what behavior must not change.
- **Missing cross-links**: docs exist but are hard to discover.
- **Missing provider mapping**: advice exists but doesn't translate to Claude/OpenAI/Gemini workflow.
- **Missing tests**: doc changes not guarded; regressions likely.
- **Stale references**: instructions point to paths that no longer exist (e.g. a moved
  doc, a retired `agents/` tree) — grep the path before trusting it.
- **Loop disconnects**: a skill's workflow chain omits the phase-loop steps that actually
  precede/follow it.
- **Stale phase-doc status headers**: a phase's top-line `**Status**:` says
  🚧/Planning/In Progress while every step below is done — verify at the step level (see
  "Phase-doc status hygiene"), never from the header text alone.

Do / Don't

- ✅ Do keep doc updates minimal and scoped to the current task.
- ✅ Do ask 1–3 clarifying questions if the requirement is ambiguous before changing docs.
- ✅ Do rebuild `.copilot/manifest.json` and chunks after agent doc edits.
- ✅ Do add a regression test when a missing instruction caused a real failure.
- ✅ Do run the retro only at the terminal step of the phase loop, after `#remediate-code-gaps`.
- ✅ Do validate each proposal against the existing skill and document text; an already-documented rule is an execution miss, not a proposal.
- ✅ Do answer all four retro questions from session evidence — not from memory of "having had a fine session".
- ✅ Do route every retro finding to PATCHED / DEFERRED / REJECTED / DECISION / PENDING — findings without a disposition are not findings, they are noise.
- ✅ Do compare R with O and group the escaped gaps by class before you list session friction.
- ✅ Do ask the owner before you patch a DECISION finding.
- ✅ Do treat an owner correction during the retro as a finding against this skill.
- ✅ Do remember `.agents`/`.claude`/`.cursor` are top-level symlinks to `.copilot` — editing `.copilot/skills/<name>/SKILL.md` already updates every mirror; verify with `stat -c %i` (or `ls -la .`) before manually copying anything.
- ✅ Do keep general skills general — a phase/domain-specific detail (one scenario's shape,
  one test helper's exact call, one event family) belongs in the owning domain doc
  (`tests/scenario_framework/README.md`, `packages/<pkg>/README.md`, `docs/user_guide/`)
  or the phase doc's Retrospective, written as general guidance led by the concrete example,
  NOT in a general skill that every phase re-reads.
- ❌ Don't broaden scope into "general best practices" unrelated to Exaix.
- ❌ Don't update many docs at once without a clear gap list.
- ❌ Don't rewrite a skill wholesale to fix one friction point — patch the smallest section.
- ❌ Don't declare a retro complete on a summary alone — a retro with zero patches must say why (every finding REJECTED/DEFERRED with rationale).
- ❌ Don't propose a new rule before proving the corpus does not already state it.
- ❌ Don't route a tooling defect to a Retrospective note; fix it as a code step.
- ❌ Don't regenerate `.copilot/DOCS.md` and commit wholesale cosmetic table drift — restore it from git when the only diff is formatting (keep content rows).
- ✅ Do verify a phase doc's completion at the step level (checkboxes, per-step Status
  markers, Reachability Ledger rows) before trusting or rewriting its top-line Status
  header — see "Phase-doc status hygiene".
- ❌ Don't trust a `check_md_paths.ts` "bare path" finding at face value when the path
  already looks backticked — a `deno fmt` line-wrap can split one backtick span across
  two lines, desyncing the checker's per-line parser; shorten the sentence instead of
  chasing the checker.

## Examples

- **Example: Missing test helper guidance**
  - Task: "Add regression tests for a CLI config edge case."
  - Gap: no mention of the correct test context helper.
  - Patch: add a small section to `.copilot/skills/test-development/SKILL.md` pointing to `createCliTestContext()` usage for CLI tests; add one focused test under `tests/agents/` to ensure the section exists.

- **Example: Missing provider-specific output contract**
  - Task: "Perform a multi-file refactor with OpenAI."
  - Gap: provider doc doesn't enforce diff-first structure.
  - Patch: add/update a skill under `.copilot/skills/` requiring Files → Plan → Diffs → Verification, and regenerate the prompt wrapper with `scripts/generate_prompt.ts --skill <name>`.

- **Example: Phase-loop retro finding**
  - Session: during #next-steps the agent twice mis-ran the plan-step commit because the `→`-path rule was buried mid-document; the #review-phase-code "re-read every Resolution" rule was also missed once.
  - Q1 answer: "blocked commits twice on the plan-step gate; the commit rule was hard to find."
  - Gaps: (1) next-steps buries the `→`-path staging rule; (2) review-phase-code' re-verify rule is easy to skip.
  - Patch: move each rule into its skill's Do/Don't list; add `tests/agents/` assertions that the bullets exist; append the Retrospective section to the phase doc.

- **Example: Systemic finding**
  - Evidence: the plan review scored R = 100, and the Closing Review scored O = 66.7. All six
    plan-origin escapes were failure modes that no readiness part scored.
  - Wrong first answer: six separate fixes, one per escape. The owner asked for general gaps.
  - Finding: the readiness score has no failure-mode part. Marked DECISION because it adds
    work to every later plan.
  - Owner decision: a Falsification Matrix and a new readiness part F, written to the
    Decisions section of the metric note with the date; both skill trees patched.

- **Example: Phase-doc status hygiene audit**
  - Task: "Update status of all phases which are actually completed" (a standalone
    audit, not tied to a single phase's own retro).
  - Method: bulk-scanned every `exaix-dev-docs/planning/phase-*.md` doc for
    open/closed checkbox counts and header text, then individually verified every
    non-obvious candidate against step-level evidence before touching anything.
  - Findings: several confirmed stale headers, including one self-contradicting header
    (read "🚧 ... In Progress" while its own next sentence said every gap was closed) and
    one nuanced case (steps done, but the doc itself said its Phase-Completion Gate had
    not yet run — corrected to say exactly that, not flattened to `✅ Complete`). Some
    suspects were left untouched on inspection: a genuinely still-`⏳ PENDING` gap, or a
    doc with no reliable step-tracking convention to verify against.
  - Patch: corrected the stale headers in place, citing only evidence actually read in
    each doc's body.

---

## Related

- [plan](../plan/SKILL.md) — phase planning documents (precedes the loop)
- [review-phase-plan](../review-phase-plan/SKILL.md) — plan validation before implementation
- [review-phase-code](../review-phase-code/SKILL.md) — post-implementation review against plan
- [test-development](../test-development/SKILL.md) — regression-test placement for doc fixes
