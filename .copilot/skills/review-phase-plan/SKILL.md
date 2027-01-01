---
name: review-phase-plan
agent: senior-coder
tools:
  - read_file
  - patch_file
  - search_files
  - run_command
scope: dev
title: "Pre-Gap Analysis Skill (#review-phase-plan)"
description: Pre-implementation gap analysis of a phase planning document — finds ambiguities, missing contracts, and security risks before coding starts
short_summary: "Review a phase plan against source, security, tests, reachability, and step workload; identify overloaded steps and specify bounded splits."
version: "1.16.0"
topics: [
  "planning",
  "gap-analysis",
  "architecture",
  "risk",
  "quality",
  "security",
  "tdd",
  "reachability",
  "integration",
]
qwen_skill: review-phase-plan
---

```text
Key points

- PRE-implementation analysis — no code exists yet. Make the plan SAFE to implement.
- Read the plan, then every source file it references, verifying assumptions against
  reality. Supplied documents are context — use them.
- **A claim about unreadable code is `⛔ UNVERIFIED`, never a finding.** If the plan
  depends on an uninitialized submodule, STOP: get `git submodule update --init <name>`
  run, or record every claim about that submodule as unverifiable and do NOT adjudicate
  the design question it underpins. A review of code you cannot read is guesswork.
- **An edition-tier plan needs the BUILD graph, not the tier map.** Whenever a plan
  asserts edition-gated behavior, read `scripts/ci.ts` `editionConfigs`, the root
  `deno.json` `workspace` members + `imports`, and the edition's own `deno.json`. A tier
  mapping proves ELIGIBILITY; only the build graph proves a RUNTIME EXISTS. One `sed` of
  `scripts/ci.ts` is the difference between a tier-label gap and a "this cannot ship" gap.
- Classify gaps by severity and write them INTO the plan (appended), plus Amendments.
- Phase 2 architectural alignment & necessity is MANDATORY for every plan: does it fill
  a real gap or duplicate existing infrastructure? Redundancy lives in the NEGATIVE
  SPACE — an independent survey of the subsystem (real handlers, canonical
  catalog/schema/registry, same-domain components grepped by capability `*reflect*`,
  `*validat*`, `*diagnos*`) must precede any "does it exist" answer; verifying the plan's
  own citations can never reveal what it failed to cite. Flag 🟡 Feasibility or recommend
  cancellation/postponement when the value is already covered.
- Phase 6 security feasibility is mandatory for input/auth/path/secrets/external-data
  steps — findings are 🔒, always above 🟡.
- Phase 7 traceability & configurability for state-change/cross-component/new-event/
  threshold/timeout/opt-in steps. Actively check whether a step SHOULD have an event and
  doesn't; `deno task check:event-coverage` is the mechanized first pass (advisory,
  scoped to the EXISTING module a step extends). Untyped events and hardcoded values are
  gaps. A load-bearing class with no `@visible` proposal → 🔵 Conceptual.
- Phase 8 integration feasibility & reachability is MANDATORY: Phase 3 proves symbols
  resolve; it cannot prove a step WIRES them. Verify a production call-site + integration
  test per runtime-claiming step, no forward-deferral chains, a non-deferrable cutover
  step, opt-in proof, and a seeded Reachability Ledger. A runtime criterion with no wiring
  path is 🔴 Critical (internally contradictory).
- Phase 4A step workload balance is MANDATORY: compare implementation effort across
  steps. Flag overloaded steps and propose smaller steps with their own criteria and
  planned tests. Keep the first complete production path small.
- Phase 2D is MANDATORY: plan sufficiency is not runtime completion, and pending code is
  not a defect.
- A blocker cites the exact requirement and plan evidence; a preference without a violated
  requirement is a suggestion.
- Reviewing > ~20 files: batches of 5–10.
- **Trivial gaps (typos, wrong paths, formatting, clarifying sentences) and mechanical
  contract fixes are fixed IN-PLACE — no gap entry.** A mechanical contract fix adds a missing
  field, enum value or parameter whose name, type and producer the plan already fixes; trace
  it to existing code first. Only non-trivial gaps (underspecified algorithms, missing tests,
  security, architecture, missing wiring, design decisions) get full entries. Append an
  "In-Place Fixes" subsection afterward.
- **A first review reads every step; a re-review reads the remediation diff** (Review
  scope), plus the unchanged text of each authority, persistence or scope boundary that the
  diff changes. The rule version of the first review applies to the whole review cycle.
- Collect every gap that needs an owner decision in one `### Owner Decisions` list.
- Bump the document version after writing gaps in.

Canonical prompt (short):
"Pre-gap-analyse exaix-dev-docs/planning/phase-NN-*.md. Read every source file it
references and report every ambiguity, missing contract, and implementation
risk before we start coding. Write the gaps into the document."

Examples
- "#review-phase-plan exaix-dev-docs/planning/phase-65-flow-scheduler.md"
- "#review-phase-plan exaix-dev-docs/completed/phase-48-acceptance-criteria-propagation.md
   Additional context: ARCHITECTURE.md, packages/flow/src/flow_runner.ts"

Do / Don't
- ✅ Apply the Phase 2 architectural-alignment checklist to EVERY plan before touching
  source — verify it fills a real gap, not duplicate infrastructure.
- ✅ Survey the subsystem INDEPENDENTLY before accepting its problem statement — real
  handlers, the canonical catalog/schema/registry (e.g. `DomainEventType`), same-domain
  components by capability grep.
- ✅ Read every cited source file — never trust the plan's description.
- ✅ Price each costly requirement against its configuration-only alternative (Phase 2
  requirement-cost check) before adding defenses for it.
- ✅ Check `git submodule status` FIRST. An uninitialized submodule the plan depends on is a
  blocking prerequisite, not a note: initialize it (or report the review as unable to
  adjudicate that subsystem) before writing any finding about it.
- ✅ Read the edition build graph (`scripts/ci.ts` `editionConfigs`, root `deno.json`
  `workspace`/`imports`) before accepting any edition-tier claim — prove the runtime
  exists, not just that the tier maps.
- ✅ Follow every input/output data-flow chain end-to-end.
- ✅ Check constructor signatures of newly injected dependencies.
- ✅ Verify Zod `.default()` on every optional new field.
- ✅ Verify new interfaces are exported from an index/barrel.
- ✅ `ls`/`stat` every doc path the §3D step names — a missing path is 🟡 Feasibility
  (Phase 2A), not implementation-time discovery.
- ✅ Verify value-specification depth — which value each component emits, not just the set.
- ✅ Survey module conventions before accepting pattern choices.
- ✅ Trace every prose behavioral claim to a named test.
- ✅ Check decision records, terminology, and the ADR threshold before calling a plan ready.
- ❌ Require expand/migrate/contract for ordinary feature work.
- ❌ Treat a design preference as a blocker without a cited requirement.
- ✅ Compare every step's workload under Phase 4A and specify concrete splits for
  overloaded steps before implementation.
- ❌ Treat sub-bullets inside one large step as separate acceptance checkpoints.
- ✅ Look for magic numbers/strings that belong in constants.
- ✅ Classify gaps 🔴/🔒/🟡/🟠/🔵 and include a numbered gap summary table.
- ✅ Run Phase 6 security on input/auth/path/secrets/external steps.
- ✅ Write all gaps + a Pre-Implementation Actions list into the doc.
- ✅ Grep-verify every Pre-Implementation Action claiming a source change — a doc-only
  edit claiming code changed is ⛔ UNVERIFIED; the grep must find the symbol in production.
- ❌ Accept a doc-only edit as resolving a code-change gap (editing the plan doesn't create
  the field).
- ✅ Re-read the ACTUAL current text of every section a Resolution names before marking
  ✅ APPLIED — a Resolution is an unverified claim about the edit, not the edit; verify in
  EVERY named location, not just the first.
- ❌ Mark a 🔴/🔒 ✅ APPLIED when its Resolution defers the decision to
  "before/during implementation" — mark `⏳ DEFERRED-TO-IMPLEMENTATION`, verdict stays
  `⚠️ GAPS FOUND`.
- ✅ Bump the document version after writing gaps.
- ✅ Compute the Readiness score (Phase 9A) on every review and record a row in
  `## Planning Quality`, with the counts behind each part.
- ❌ Pass a plan as READY TO IMPLEMENT when `R < 80`, a part is below its floor, or a 🔴,
  🔒 or 🟡 gap is open — no score overrides an open blocker.
- ✅ Use supplied documents as context.
- ✅ Run Phase 7 on state-change/cross-component/new-event/threshold/opt-in steps — check
  for MISSING coverage, not just typing; flag a load-bearing class with no `@visible`
  proposal.
- ✅ Run Phase 5 scenario-coverage check on request→plan→execution→review→memory→update steps.
- ✅ Run Phase 8 reachability on every plan: call-site + integration test per runtime step;
  flag non-terminating deferral chains, ordering inversion, missing cutover, opt-in flag
  with no real-config proof, missing Reachability Ledger.
- ✅ Escalate a runtime criterion with no wiring path to 🔴 Critical.
- ❌ Pass a plan as READY TO IMPLEMENT with an open 🔴 reachability gap.
- ❌ Accept "wired in a later step" without the concrete wiring in that step's Actions.
- ❌ Mark a step gap-free without fully specified sources, types, tests.
- ❌ Skip Phase 2 for any plan, even a straightforward one.
- ❌ Satisfy Phase 2 from the plan's cited symbols or problem statement — survey
  independently (redundancy hides in the negative space).
- ❌ Skip Phase 6 on external-data/path steps.
- ❌ Report gaps only in chat.
- ❌ Skip the gap summary table.
- ❌ Ignore backward-compatibility risk on schema changes.
- ❌ Assume tests cover a path the planned tests don't name.
- ❌ Accept hardcoded thresholds/timeouts — named constants.
- ❌ Skip event payload typing.
- ❌ Register trivial gaps or mechanical contract fixes as full entries — fix in-place, note
  in "In-Place Fixes".
- ❌ Reread the whole plan in a re-review, or apply a check that was added after the first
  review of the cycle.
- ❌ Accept an edition-tier claim from the capability map alone — `isCapabilityEligible`
  proves the tier ranks, never that the artifact has a runtime to run in.
- ❌ Trust a green `deno check` as proof the tree is complete — Deno SKIPS unresolvable
  workspace members with a warning, so exit 0 can hide an uninitialized submodule.
- ❌ Treat "the plan says X is reused by construction" as verified when X lives in code you
  have not read.

Related: #plan; #remediate-plan-gaps (closes what this finds); #next-steps; #review-phase-code;
#commit; test-development.

Workflow chain: #plan → **#review-phase-plan** → #remediate-plan-gaps → #next-steps →
#review-phase-code → #commit
```

## See also

- [plan](../plan/SKILL.md) — structure, remediation format
- [remediate-plan-gaps](../remediate-plan-gaps/SKILL.md) — closes these gaps
- [review-phase-code](../review-phase-code/SKILL.md) — post-implementation review

---

## Instructions for Agent

Pre-implementation gap analysis. Output: (1) chat summary; (2) edits into the plan — gap
table, detailed entries, Pre-Implementation Actions list.

**Review passes.** After Phase 1, review in three narrow passes, then score. Each pass reads
the plan again with only its own checklist and records its findings before the next pass
starts. A long single pass dilutes attention: a contract that one phase would catch is read
past while the reviewer checks another. When the session can start subagents, a pass may run
as its own agent with the plan, its checklist and the repository.

1. Integration trace: Phases 2A, 2B, 2C, 3 and 8.
1. Failure modes: Phase 2E.
1. Security: Phase 6.
1. Then Phases 2, 2D, 4, 4A, 5 and 7, the Phase 9 classification and the Phase 9A score.

**Review scope.** Read the earlier Pre-Gap sections and remediation records first.

- **First review**: the plan has no earlier Pre-Gap section, or its design changed after the
  last one. Run every pass on every step. Write a `### Review Coverage` table into the review:
  one row per step, one column per pass, and in each cell the seams and call paths you traced.
  Score only when every cell is filled. When the session can start subagents, run the passes
  in parallel.
- **Re-review**: the plan status is `RE_REVIEW_REQUIRED`. Verify each Resolution in the text
  (Phase 10 verification rules). Then run every pass on the remediation diff
  (`git -C exaix-dev-docs diff <commit of the last review> -- <plan>`) and on every symbol,
  carrier and step that the diff adds or changes. Trace each producer in the remediation's
  New contracts table to existing code. Read each step that the record lists as new in full,
  as in a first review. Do not reread the unchanged text in full, except for the boundary
  pass.
- **Boundary pass**: when the diff changes an authority, persistence or scope boundary (a
  permission, classification or path rule; a write or stored state; added scope), also run the
  security pass on the unchanged text of that boundary. Read every step, decision and Exact
  values row that names the changed component, and its call path from producer to consumer.
  List the boundary and the sections you read in the review. A changed caller can break the
  security reasoning of text that did not change.
- A gap that you find in unchanged text during a re-review is a miss of an earlier review.
  Register it with its real severity and add `Missed by: <pass and phase>` to its Finding, so
  that the retro patches the check that missed it.

**Rule version.** The first review of a cycle writes the version and commit of this skill in
its evidence line: `Rules: review-phase-plan <version> at <commit>`. Later reviews of the same
plan apply that version; read it with `git show <commit>:.copilot/skills/review-phase-plan/SKILL.md`.
A check that was added later applies from the next phase. When the owner asks to apply it
now, run it once as its own pass and register all of its gaps in that round.

### Phase 1 — Ingest

Read the whole plan (version, status, goals, metrics, every step + sub-sections, every
path/symbol/field/constant). Read supplied documents as ground truth; note conflicts.

**Readability gate (run before anything else).** Run `git submodule status`. For every
submodule the plan cites or edits:

- **Initialized** → proceed.
- **Uninitialized** (`-<sha>` prefix, empty directory) → this is a blocking prerequisite.
  Either get `git submodule update --init <name>` run (it needs the edition's repository
  access, so ask rather than assume), or continue with a hard rule: every finding,
  resolution, and Pre-Implementation Action touching that submodule is `⛔ UNVERIFIED`, and
  you do NOT adjudicate the design question it underpins. Record the prerequisite as a 🔴
  gap in its own right.

Why this gate exists: a review that assesses a plan's Team/Enterprise mechanism while the
Team/Enterprise source is unreadable produces confident, wrong verdicts. Findings about
_presence_ (paths, names, constructor claims) look verified because the plan supplied them;
findings about _mechanism_ silently become assumptions. Treat "I cannot read the subsystem"
as the first finding, not a caveat.

**Edition-tier gate (only when the plan asserts edition-gated behavior).** Before reviewing
any tier claim, read the build graph, not the tier map:

```bash
sed -n '/editionConfigs/,/^  };/p' scripts/ci.ts     # entry point + --config per edition
grep -n 'path = ' .gitmodules                        # the edition submodule names
grep -n 'exaix-team\|exaix-enterprise' deno.json      # workspace members + import map
```

`CAPABILITY_EDITION` + `isCapabilityEligible` prove only that a tier _ranks high enough_.
They never prove the artifact that ships the feature exists, is built, or can import the
seam the plan reuses. A plan whose mechanism is "edition X reuses edition Y's seam"
requires proof that X's build can resolve Y's package — check the workspace members and the
edition's own `deno.json`. If the edition's entry point is a placeholder, its runtime
criteria are unsatisfiable no matter how correct the tier mapping is.

### Phase 2 — Architectural Alignment & Necessity Check

BEFORE verifying source. Failure → 🟡 Feasibility (or recommend cancellation).

1. **Independently survey the subsystem first** — never answer "does it already exist"
   from the plan or memory. Map where the capability would ALREADY be represented: the
   canonical catalog/schema/registry (DomainEventType, storage migrations, Zod schemas,
   tool/command registries); the real handlers along the plan's flow (what is already
   validated/logged/retried/persisted at the point of occurrence); same-domain components
   by capability grep (`*reflect*`, `*validat*`, `*diagnos*`, `*circuit*`, reporters),
   incl. built-but-dormant. **Redundancy lives in the negative space** — the plan's
   uncited components. (A whole phase was cancelled at this step after the survey found
   the capability shipped.)
1. **Map each claimed improvement to existing infrastructure** — exists already? Can it
   achieve the goal with minimal change (new wait-state kind, schema extension, validator
   rule) without a new service/abstraction? Document as a table.
1. **Devil's advocate** per new concept: what does it buy that simpler cannot? Real runtime
   problem or author-discipline (validation/docs cheaper)? Who races/conflicts in a
   local-first single-user system? Can an operator with FS access bypass it — what boundary
   does it really provide?
1. **Architectural drift**: aligns with file-driven, artifact-centric, local-first,
   single-user, human-governed? Conflicts/bypasses (in-process locks over VCS isolation)?
   Works identically solo vs multi-user?
1. **Complexity-to-value ratio**: implementation surface vs how often exercised. Poor
   ratio → 🟡 + simpler alternative or postponement.
   A "should not proceed" conclusion → 🟡 Feasibility with
   `Resolution: "Recommend cancellation — see Phase 2 findings"`, written into the doc.
1. **Requirement-cost check** (plan §2J): for each requirement or user decision that forces a
   runtime module, adapter, generated artifact or tool-specific setting, confirm the plan
   records the configuration-only alternative and what it gives up. Missing → 🟡
   Feasibility, Resolution "ask the user to keep or drop the requirement". A security gap
   whose only fix adds another defense layer gets two options in its Resolution: the
   defense, and narrowing or dropping the requirement that creates the attack surface.
1. **Delivery-vehicle check** (mandatory when the plan gates on an edition, feature flag,
   or optional module): name the exact artifact and command that will exercise the new
   behavior, and prove that artifact exists and can reach the code. "Edition X enables it"
   is not an answer — identify the binary, the entry point, and the runtime selector (for
   example an edition env var), then confirm the entry point is a real runtime rather than
   a placeholder. If no such artifact exists, every runtime Success Criterion in the plan is
   🔴 Critical (internally contradictory), because no step can satisfy it.

### Phase 2A — Interface Verification (codebase-level)

Verify every interface/type/schema the plan creates or extends actually exists and matches:

1. Catalogue create/extend/add-to references; grep each.
   Classify: 🟢 EXISTS-MATCH; 🟡 EXISTS-MISMATCH (real signature → gap); 🔴 NOT-FOUND-NEW
   (expected); 🔴 NOT-FOUND-EXTEND (says "extend", doesn't exist → Critical — create it or
   fix the reference); ⚪ NOT-FOUND-DELETED (expected).
1. Check barrel exports: the plan names the index/barrel + owning package for shared types.
1. `ls`/`stat` every §3D doc path — a missing path is 🟡 Feasibility naming the real file
   (grep docs/*.md/ARCHITECTURE.md for the nearest section); don't leave it to
   implementation. A hedged "(or the security-facing guide)" is undecided, not resolved.

Rationale: "extend IModelOptions" for a symbol that doesn't exist is invisible to Phase 3
(which reads only the files the plan names). Phase 145 Step 6 named a never-created
security guide — one `ls` at review time would have caught it.

### Phase 2B — Call-Site Tracing (codebase-level)

For every method/call chain the plan claims to modify or rely on, read the actual call
site. Extract behavioral claims ("X calls Y with Z", "generate() takes options",
"createByName resolves"), read each, classify: 🟢 CLAIM-MATCHES; 🟡 CLAIM-OMISSION
(unmentioned behavior — e.g. env mutation/caching); 🔴 CLAIM-CONTRADICTS (plan wrong about
a core dependency → revision); ⚪ CLAIM-AMBIGUOUS. Trace constructor-injection chains: read
the signature + every `new X` batch of call-sites; verify param order/type/optionality.
Phase 3 proves files/symbols exist; 2B proves the code WORKS THE WAY the plan thinks.

**Refusal branches.** For every call the plan adds into an existing component, read the
callee's refusal and limit branches: mode or scope checks, size bounds, authorization, locks,
and the frame or response limits on the path. Name each one and how the new caller meets it.
A matching signature is not a trace. A planned test double that skips one of these checks
hides it: that is a CLAIM-OMISSION.

Configuration claims need the same trace. For every config key or block the plan says reaches a
component, name the schema field, the factory that passes it, and the consumer that reads it. Grep
each one. Require a planned test that sets a non-default value through the real factory and
observes the effect. A test must also name the observable and a fixture that can produce it.

**Comparison sources and symmetry.** For every validation or refusal branch the plan adds or
relies on, name the independent source of each compared side; reject a check that compares a
value with itself or a copy of itself. For each encoder/decoder or client/server pair, compare
bounds, defaults and refusal sets symmetrically. For every timeout, dial or deadline the plan
relies on, name its context or deadline source and show it derives from the operation contract.
For each loop that starts a process, does I/O or waits for each item, state the total at the
largest supported input. When a deadline'd operation runs synchronously inside another
operation, state the worst-case delay it adds to its caller.

### Phase 2C — Side-Effect Audit (codebase-level)

Scan each touched method for: `Deno.env.get/set/delete` (request-time writes = gap;
module-init const reads OK); mutating `static` state (timeliness: boot, not lazy);
module-level mutable singletons; concurrent-unsafe shared state (future Workers).
Classify: 🟢 ACCEPTABLE (boot-scoped); 🟡 UNMENTIONED (model incomplete); 🔴 RETAINED
(plan replaces X but a side effect in it isn't handled); 🔴 VESTIGIAL (a method existing
only to set env before `createByName` — a bypass). A plan-proposed new impure pattern:
boot-time or request-time? Lifecycle? Concurrent access?

### Phase 2D — Plan sufficiency, decisions, and migrations

Run this on every plan. It decides whether the plan is ready to implement, not whether
the feature already works.

1. **Decision record** — verify the plan carries the decision and terminology guidance
   accepted in Phase 234 (`Blueprints/Skills/requirements-analysis/SKILL.md` § Resolve
   material uncertainty, and the `p234-s5`/`p234-s6` cases): accepted terms, recorded
   decisions, and the selective ADR threshold. A term the plan redefines without evidence
   is a blocker; a reversible label choice is not.
1. **Migration form** — expand/migrate/contract belongs to a broad migration with mixed
   callers. Reject it for ordinary feature work. When a migration is real, verify
   compatibility and dependency edges, per-batch tests, rollback conditions, and the final
   contraction evidence. A migrate batch that depends on an unlisted batch is a blocker.
   Contracting while an old caller remains is a blocker.
1. **Sufficiency, not status** — check that decisions, contracts, dependency edges, and
   planned verification are sufficient for implementation. Pending code alone is not a
   planning defect; plan readiness is not runtime completion. Do not demand implemented
   behavior from a pre-implementation plan.
1. **Evidence rule** — a blocker cites the exact requirement and the plan location that
   fails it. An unsupported design preference is a suggestion, not a blocker. A missing
   contract is a cited blocker.

### Phase 2E — Falsification Matrix (failure modes)

Run on every plan. The plan's `## Falsification Matrix` section lists each required outcome
(the Goal and every runtime Success Criterion) with the adversarial cases that would break
it. Verify the rows and add the missing ones. For each outcome, check every category:

1. **Partial failure and retry** — a later write, commit or publish fails after an earlier
   one succeeded. State what the retry produces. A write-once or immutable artifact that
   comes from a non-deterministic source (model output, the clock, a random ID) is reused or
   regenerated by a stated rule.
1. **Identity and keys** — a reused name, a colliding ID, a renamed or replaced file. Each
   stored state names its key, and the key is the identity that admits or owns the entity.
1. **Every mode through the real component** — each value of a mode or opt-in setting,
   against the real collaborator (the configured provider, store or daemon), not a scripted
   double. Include the default configuration, a restart of the process that loses its
   in-memory state, an ordinary project as input and the oldest supported tool version.
1. **Hostile input and output** — oversized, malformed or non-UTF-8 input; model or user
   text that is printed to a terminal or a log (control and bidirectional characters).
1. **Repetition and concurrency** — the same action twice, two actors at once, a stale
   request after a state change. When actors share a slot, a deadline or a budget, state
   with the default values what the last one still gets.
1. **Status and readiness surfaces** — for every health, readiness or status endpoint (or
   equivalent surface), state the probe source per dependency: probed live at call time, or
   checked statically at construction. State the behaviour when a probed dependency fails
   after startup, or record an explicit accepted static limitation. A missing statement is
   a 🔵 Conceptual gap; the static choice alone never blocks.
1. **Synchronous hooks on a lifecycle path** — for every notifier, hook or callback invoked
   synchronously from a lifecycle or critical path (park, commit, admission, shutdown),
   state the worst-case delay it adds to its caller (its named deadline), the failure
   effect on the caller outcome, and why synchronous dispatch is acceptable versus async.
   A missing statement is a 🔵 Conceptual gap.

Each row names the planned test that fails when the case breaks the outcome. A row with no
planned test is a 🟡 Feasibility gap when the behavior is undecided and a 🟠 Testing gap when
only the test is missing. A category that does not apply to an outcome says why in one line.
Every named test in the matrix resolves to an existing test or a Planned Tests entry whose
description covers that row's adversarial case. Score one cell for each required outcome ×
applicable Phase 2E category. A cell is covered only when the row quotes the Planned Tests
sentence that names the concrete adversarial input and the asserted outcome; a shared or generic
test name that does not name the case, or a row whose test plans no assertion for the case, is
an uncovered cell and an 🟠 Testing gap. #review-phase-code Phase 1b runs the same matrix
against the code.

```markdown
## Falsification Matrix

| Required outcome | Category | Adversarial case | Planned test |
| ---------------- | -------- | ---------------- | ------------ |
```

### Phase 3 — Source Verification (exhaustive file-by-file)

Read every referenced file; verify symbols + signatures. Trace each data flow
(origin/consumer/undefined risk). Check constructor contracts at every call-site. Audit
schema backward-compat: `.default()`, existing artifacts still valid, migration step.
Audit algorithm completeness (fully specified sort/cap/similarity; named constants). Verify
cross-component ownership (one authoritative definition, imported, export path declared).
Verify value-specification depth (per-component values, not just the set). Survey module
conventions (5–10 examples; divergence → gap). Trace each prose behavioral claim to a named
Planned Test.

### Phase 4 — Standards Compliance

Every step has Actions / Architecture Notes / Planned Tests / Success Criteria (missing
subsection = gap, severity by which). No h2 "blank containers" — every h2 has content at
its own level before `###` (🟠 Conceptual, esp. Executive Summary / Current State /
Technical Architecture / Security Constraints; write content, don't remove sub-sections).
Test coverage specified: named unit + integration, edge cases, error paths. §3D doc step
per interface/schema/CLI change. Interface export paths named. Missing constants flagged.
Documented sets: when a step updates a reference table or command list, anchor it to the code
declaration for the full set (constants, union or switch, CLI registration) and compare every
member, not only new values. Production wrapper: a planned test for a production wrapper,
decorator or seam drives the production implementation, not a test-local facsimile, and
covers each wrapped success path, each error-discard path and state retained across a failure.
When a step gives a focused test selector (`--filter`, test name or path), confirm every
Planned Test name in that step is selected; an unmatched planned test is a gap or is added to
the selector.

### Phase 4A — Step Scope & Workload Balance

Compare all steps before implementation. Distribute implementation work reasonably
evenly across steps so each has a bounded review and validation checkpoint.

1. **Workload inventory** — write a Step Workload Assessment table into the review.
   Include each step's deliverables, affected layers, dependencies, relative effort,
   testing burden, and balance verdict with reasons. Assess algorithm complexity,
   migrations, compatibility, security, wiring, and unresolved decisions. File counts,
   action counts, or prose length alone do not measure effort. Documentation and final
   validation steps can be smaller; explain justified differences.
1. **Overload detection** — flag a step that carries substantially more implementation
   or validation work than its peers. Check for several independent capabilities,
   broad schema-to-storage-to-service-to-CLI/TUI changes, or criteria that require many
   unrelated test suites. Check Step 1 and cutover steps explicitly. A vertical path can
   be small; spanning layers alone does not prove overload.
1. **Concrete split** — register overload as a non-trivial 🟡 Feasibility gap. Its
   Resolution must propose replacement steps with titles, bounded deliverables,
   dependencies, and explicit exclusions. Give each replacement its own Actions,
   Architecture Notes, Planned Tests, and measurable Success Criteria. Map every
   original action, criterion, and test to a replacement so nothing is lost or added.
   Sub-bullets or a promise to split during implementation do not resolve the gap.
1. **Independent checkpoints** — each replacement must pass its focused tests and
   applicable gates without an unimplemented later dependency. Name test files, cases,
   and the criteria they prove. Separate independently testable contracts or adapters
   when needed; record temporary production-dead components in the Reachability Ledger
   with a concrete wiring step. Missing replacement tests are 🟠 Testing gaps.
1. **Reachability and scope** — preserve Phase 8 with the smallest complete production
   path, then add breadth in later steps. Do not pack the whole feature stack into one
   step to satisfy vertical-slice ordering. Do not move all wiring to final cutover.
   Keep the original phase scope and required end-to-end cutover evidence.
1. **Closure verification** — require the split before `✅ READY TO IMPLEMENT`.
   Re-read the revised steps, dependency references, step manifests, and Reachability
   Ledger. Reassess their workload and verify full criteria/test coverage. Until the
   concrete split is applied, keep the verdict `⚠️ GAPS FOUND`.

### Phase 5 — Scenario Framework Coverage

For every step affecting the request → plan → execution → review → memory → update flow:
does `tests/scenario_framework/` need new/updated coverage?

### Phase 6 — Security Feasibility

Per step touching input, FS, auth, secrets, network, process, shared state: apply the nine
checklist items. Findings are 🔒, triaged above 🟡. Every read of a peer- or operator-selected
path requires a named byte bound, a timeout or context, a regular-file check and an open that
cannot block after that check (non-blocking flags or a rooted handle); the planned test covers
oversized or non-regular input and a stat/open swap race. Authentication and authorization
identity carries explicit presence: an unset peer identity is distinct from a legitimate zero
UID or role and fails closed with a planned test. Configured roots opened independently refuse
overlap at startup; mount-dependent identity limits, crash windows and removal races are named
as accepted residuals or recovered.

### Phase 7 — Traceability & Configurability

Per new-behavior step:

- **Coverage, not typing**: a state change or cross-component call the Actions describe
  with NO named event is a gap — don't only type-check events the plan does mention.
- **`@visible` candidacy**: a load-bearing class (request→plan→execution→review→memory
  critical path or security-sensitive) without a `@visible` proposal → 🔵 Conceptual.
  Modifying a file with an existing `@visible` class? A coverage gap there is 🔴 Critical
  (an existing commitment; real pre-commit fails it).
- **Taxonomy, not call presence**: a tagged class's logger action must be a registered
  `DomainEventType` member (not a raw string); multi-event operations pass the trace ID as
  the 4th logger arg on every one (payload-only mints independent random traces); a
  streaming/generator method plans a terminal event for early cancellation.
- Event naming, typed payloads, audit-chain completeness, test assertions; config-driven vs
  constant values, schema declaration, enable/disable path, validation tests.
- **Mechanized cross-check on the module the step extends** (the step's code doesn't exist
  yet): run `check:event-coverage` scoped to the existing file — a pre-existing
  "wired-but-silent" class the step adds a state-changing method to will likely inherit the
  gap unless the notes fix it. Advisory.
- **Normative tables**: each row of a table that defines behavior (a State × Trigger matrix,
  an exact-values list, a refusal-reason list) names the planned test that covers it, or one
  table-driven test walks the whole table. A row with no test is a 🟠 Testing gap.

### Phase 8 — Integration Feasibility & Reachability

The most expensive gap: components buildable/testable but never wired into a live path.
Run on every plan. Default 🟡 Feasibility; **🔴 Critical when a step's runtime criteria
have no wiring path anywhere** (internally contradictory). Caught here is cheapest
(#next-steps' gate and #post-gap re-run it).

1. **Reachability anchor** — every runtime-claiming step names (a) the call-site
   (`file:Symbol`, e.g. `apps/daemon/main.ts`) and (b) an integration/scenario test driving
   it. Package-unit-only or no call-site = gap (the test is the only caller).
1. **Forward-deferral audit** — every "consumed by Step M" must have the concrete wiring in
   M's Actions. Flag dangling pointers, deferral to "follow-ups"/"future phase", and a
   chain whose LAST step still defers (Phase 106 shipped production-dead this way).
1. **Dependency-inversion check** — Step N consuming something Step N+k builds → re-sequence
   or stub-then-replace.
1. **Terminal cutover** — a non-deferrable "Integration & cutover" step whose criterion is
   end-to-end reachability. Absence = gap.
1. **Opt-in proof** — every `enabled` flag has "with flag=true, behavior B" + a test flipping
   the REAL config.
1. **Vertical-slice ordering** — reject horizontal layers ("all cores, then wire last");
   require the smallest complete path first, then breadth. Apply Phase 4A so this does
   not force the whole feature stack into one overloaded step.
1. **Reachability Ledger seeded** — the (possibly empty) `## Reachability Ledger` section
   exists; absence = 🔵 Conceptual, seed it.

### Phase 9 — Gap Classification

| Symbol         | Meaning                                                               |
| -------------- | --------------------------------------------------------------------- |
| 🔴 Critical    | Blocks implementation — contradictory plan or missing required symbol |
| 🔒 Security    | Control unspecified/missing (OWASP)                                   |
| 🟡 Feasibility | Risky assumption or unspecified algorithm — needs a decision          |
| 🟠 Testing     | Missing/under-specified test                                          |
| 🔵 Conceptual  | Minor ambiguity or style — low risk, clarify                          |

Reachability → 🟡 by default, 🔴 when a runtime criterion has no wiring path. An open 🔴
blocks `✅ READY TO IMPLEMENT`. A Resolution deferring the decision to implementation time
("choose (a) or (b)", "to be defined") does NOT close a 🔴/🔒 — mark the action
`⏳ DEFERRED-TO-IMPLEMENTATION`, verdict stays `⚠️ GAPS FOUND` until the decision is made in
text (or the severity is down-weighted with a reason).

**Owner decisions.** List every gap whose Resolution needs an owner decision (scope, a
requirement and its cost) in one `### Owner Decisions` list in the review, each with its
options and their cost. #remediate-plan-gaps asks them in one batch.

Build the gap summary table before detailed entries.

### Phase 9A — Readiness Score

Compute the Readiness score `R` on every review, after Phase 9 and before Phase 10. Score
the current plan text. A remediation report that says a gap is closed does not count until
the plan contains the change. #remediate-plan-gaps never computes the score. The rationale
and the calibration are in the [planning quality metric](../../../exaix-dev-docs/dev/Exaix_Phase_Planning_Quality_Metric.md).

Severity weights `w`: 🔴 5, 🔒 5, 🟡 3, 🟠 2, 🔵 1.

| Part                  | Max | Sub-metric         | Rule                                                                                                                                                                                                                                                                    |
| --------------------- | --- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S — Structure         | 8   | Required sections  | Fraction present of: Decision record, Scope, Exact values or Interfaces, Codebase Grounding, Requirement Cost, Implementation Plan, Step Workload, Reachability Ledger, Falsification Matrix, Risks, Success Metrics, Sources.                                          |
|                       | 12  | Step anatomy       | Fraction of steps with Goal, Dependencies, Actions, Planned Tests, Success Criteria and a valid step-manifest. A step that changes user-facing behavior also needs a Reader contract.                                                                                   |
| T — Traceability      | 8   | Criteria to tests  | Fraction of step success criteria that a named planned test covers.                                                                                                                                                                                                     |
|                       | 4   | Sourced decisions  | Fraction of decisions with a Source and the Steps that apply them.                                                                                                                                                                                                      |
|                       | 8   | Reachability       | Fraction of new production symbols with a ledger row that names a wiring step and a call site.                                                                                                                                                                          |
| G — Grounding         | 12  | Codebase grounding | 12, minus 4 for each unresolved `EXISTS-MISMATCH` or `NOT-FOUND-EXTEND` verdict, minus 2 for each cited path that does not resolve. The minimum is 0.                                                                                                                   |
|                       | 8   | Requirement cost   | Fraction of new requirements, tools and dependencies with a Requirement Cost row that includes the configuration-only alternative.                                                                                                                                      |
| F — Falsification     | 15  | Failure modes      | Fraction of required outcome × applicable Phase 2E category cells whose Falsification Matrix row names a planned test whose Planned Tests description states the concrete adversarial input and asserted outcome; a shared or generic test name without the case covers no cell. |
| V — Remediation state | 12  | Open gaps          | `12 − min(12, 3 × Σ w)` over the gaps that are open.                                                                                                                                                                                                                    |
|                       | 8   | Resolution quality | Fraction of resolved gaps whose Resolution names the changed step, decision or test, and whose change you found in the plan text. A deferred decision counts as open. An owner item counts as resolved only when the owner answered or the item names its owning phase. |
|                       | 5   | No new gaps        | 5, minus 2 for each gap that the last remediation edits introduced. The minimum is 0.                                                                                                                                                                                   |

A fraction with an empty denominator gets the full points. On the first review, no gap is
resolved and no remediation edit exists: Resolution quality is 8 and No new gaps is 5.
Write the counts behind each part (for example `9/11` steps) so that a later review can
count again.

**Decision rule.** The verdict is `✅ READY TO IMPLEMENT` only when all three conditions are true:

1. No 🔴, 🔒 or 🟡 gap is open. No score overrides this rule.
1. `R ≥ 80`.
1. Each part reaches 70 % of its maximum: `S ≥ 14`, `T ≥ 14`, `G ≥ 14`, `F ≥ 11`, `V ≥ 18`.

Otherwise the verdict is `⚠️ GAPS FOUND`. Register floor gaps only when rule 1 holds: no 🔴,
🔒 or 🟡 gap is open. While one is open, a part below its floor rises when the gap closes, so
name the part in the Below floor column only. A floor gap is one 🟡 gap per part below its
floor that names the sub-metrics to raise, lowest first. It is not counted in `Σ w`.

**Record.** Keep one `## Planning Quality` section directly after `## Success Metrics`.
Append one row for each review. Do not change earlier rows. The first-round density is
`W₁ / N`: the weighted gap total of the first review divided by the step count. It is an
indicator and is not part of `R`.

```markdown
## Planning Quality

| Review | Version | R | S | T | G | F | V | Open 🔴/🔒/🟡/🟠/🔵 | Below floor | First-round density | Verdict |
| ------ | ------- | - | - | - | - | - | - | ------------------- | ----------- | ------------------- | ------- |
```

A plan whose table predates the F part adds the column and writes `—` in its earlier rows.

#review-phase-code appends the Outcome row to the same section when the phase is complete.

### Phase 10 — Apply In-Place Fixes and Write Gaps

1. Fix trivial gaps and mechanical contract fixes in-place first; list them under
   `### In-Place Fixes`. A mechanical contract fix names the existing producer that you
   traced. A fix that needs a choice (which type, which producer, which default) is a gap.

   ```text
   ### In-Place Fixes
   - Corrected test directory path to match existing convention.
   - Fixed field name on `IReviewMetadata` for type clarity.
   - Added the `traceId` field that Step 4 reads to `IReviewMetadata`; producer `<file:symbol>`.
   - Inline clarifying sentences added to Architecture Notes.
   ```

1. Register non-trivial gaps. Required format:

```markdown
---

## Pre-Gap Analysis — <ISO date> — Verdict: ⚠️ GAPS FOUND / ✅ READY TO IMPLEMENT

<!-- READY TO IMPLEMENT requires no open 🔴, 🔒 or 🟡 gap (including 🔴 reachability gaps)
     and a passed Phase 9A decision rule. -->

**Readiness:** R = <n> — S <a>/20 · T <b>/20 · G <c>/20 · F <e>/15 · V <d>/25 — rule <passed | failed: reason>.

### Gap Summary

| # | Step | Severity | Description |
| - | ---- | -------- | ----------- |

### Gap Detail

#### GAP-1 — 🔴 Critical — Step N: <title>

**Finding:** <detailed explanation>
**Impact:** <what breaks if not fixed>
**Resolution:** <what must be added to the plan>

---

### Owner Decisions

1. [GAP-N] <question> — options: (a) <option and cost>; (b) <option and cost>

### Pre-Implementation Actions (ordered by severity)

1. 🔴 [GAP-1] <action> — ✅ [grep: `symbol` in `file.ts:N`]
2. 🟡 [GAP-2] <action> — ⛔ UNVERIFIED [grep: `symbol` not found]
3. 🔴 [GAP-3] <action deferring the choice> — ⏳ DEFERRED-TO-IMPLEMENTATION
```

Verification rules: (1) grep every code-change claim — missing symbol = `⛔ UNVERIFIED`,
step ⏳; (2) cross-reference step markers — "implemented" on a CORE step = contradiction;
(3) no doc-only code-change resolutions; (4) re-verify EVERY Resolution's own text against
the document, doc-only or not, word-for-word in every named location — three names, two
edits = not closed.

### Phase 11 — Finalize

1. Bump the frontmatter version.
1. Append the Phase 9A row to `## Planning Quality`. Make sure the verdict agrees with the
   decision rule.
1. When the verdict is `✅ READY TO IMPLEMENT`, collapse every earlier Pre-Gap section whose
   gaps are all resolved. Keep its heading, its Readiness line and one index table
   (`| # | Severity | Title | Resolved by |`, one line per gap), and delete its Finding,
   Impact and Resolution text. Git history keeps the detail. Keep the latest section whole.
1. No Reachability Ledger? Append an empty one.
1. Grep-verify code-change resolutions; re-read doc-only resolutions one final time.
1. Step-markers: every step `⏳ pending` — reset premature `✅ CORE`/`WIRED`/`[x]` (exempt
   prior-phase shipped steps).
1. `deno run --allow-read --allow-write scripts/markdown_lint.ts exaix-dev-docs/planning/<doc>`.
   Re-ran `--fix`? Re-verify every `# step-manifest` yaml fence keeps `step: N` via
   `deno run --allow-read scripts/check_step_manifests.ts <doc>`.

### Independent Blocker Triage and Go Handoff

Record every proposed blocking finding in the Direction 2 triage table defined in
`exaix-dev-docs/planning/README.md` with an independent adjudicator (never the remediator) using
dispositions `accept`, `correct in place`, `defer with owner`, `reject`, `duplicate`, or
`split scope`. Missing adjudicators, unsupported rejections, unowned deferrals, missing duplicate
links, or missing scope baselines stay open; only a fresh independent review may score after
remediation. For Go phase reviews, follow `exaix-go/.agents/skills/review-phase-plan/SKILL.md`.

## Output format

1. Chat summary: gaps by severity, in-place fixes, implementable verdict.
1. Review scope: the Review Coverage table (first review) or the diff that was reviewed and
   each boundary pass (re-review), and the rule version.
1. Owner Decisions list.
1. Readiness scorecard: `R`, the five parts with their counts, the decision rule result and
   each part below its floor.
1. Gap summary table.
1. Step Workload Assessment table, with concrete split proposals for overloaded steps.
1. Confirmation the doc was updated (fixes + gap sections + actions list).
1. Version bump confirmation.
1. Blocking issues.
