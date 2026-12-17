---
name: specify
agent: general
tools:
  - read_file
  - search_files
  - run_command
scope: dev
title: "Specification Skill (#specify)"
description: Write a Specification, the pre-plan for one or more phases — problem, scope, decision ledger, EARS acceptance criteria with stable IDs, risks, requirement cost and a sized phase list, with no steps
short_summary: "Turn a goal into a reviewable Specification through an evidence-first interview. It has no steps. Only Dafny models may contain code. #plan writes each phase plan from it."
version: "1.6.0"
topics: ["specification", "requirements", "elicitation", "planning", "decisions"]
qwen_skill: specify
---

```text
Key points

- A Specification is the pre-plan. It says what and why, never how.
- It can be written phases ahead. It names no Go symbol, signature, line, test name or step.
  The Dafny models of formal components are its only code.
- Evidence first: read the repository and the planning tree before you ask the user.
- Ask one question at a time, about the open decision with the largest effect on the criteria.
- Run #brainstorm for a decision that is consequential and hard to reverse.
- Every acceptance criterion is an EARS sentence with a stable ID.
- The phase list gives each phase its depends_on and a size estimate. It has no steps.
- Change nothing in code, skills or plans. Write only the Specification, after confirmation.

1. Read the evidence
   - Read the request, PHASE_REGISTRY.md, the existing Specifications and the open phase plans.
   - Read ARCHITECTURE.md, accepted decisions and the configuration that limits the goal.
   - Stop and report when an open phase or Specification already covers the goal.
   - A change to an existing Specification is a revision, not a duplicate. See Revisions.
   - Record the source of each fact. Never ask for a fact you can read.

2. Frame the problem
   - State the problem, who has it and the result they need, in one paragraph each.
   - State the do-nothing baseline: what happens if no phase is written.
   - Name the owner of the Specification.

3. Interview
   - Keep a decision ledger: facts, decisions, assumptions and pending questions.
   - Rank the open decisions by their effect on the criteria, then by the cost of delay.
   - Ask only about the top decision. Give two or more answers, the criteria and one recommendation.
   - For a consequential, hard-to-reverse decision, run #brainstorm and record its result.
   - On a changed answer, list every dependent decision, assumption and criterion as stale.
   - On "I don't know", offer the cheapest evidence step. Otherwise record PENDING USER DECISION.
   - Park new scope in Open questions. Do not reopen a settled decision without new evidence.

4. Write the acceptance criteria
   - Use one EARS pattern per criterion:
     - Ubiquitous: "THE <system> SHALL <response>."
     - Event: "WHEN <trigger>, the <system> SHALL <response>."
     - State: "WHILE <state>, the <system> SHALL <response>."
     - Unwanted behavior: "IF <condition>, then the <system> SHALL <response>."
     - Optional feature: "WHERE <feature>, the <system> SHALL <response>."
   - Keep the leading keyword and SHALL uppercase before hashing. Preserve all other text.
   - Give each criterion an ID, AC-01, AC-02 and so on. The same criterion keeps its ID in
     every revision. Never give a retired ID to another criterion.
   - Give each criterion a pass or fail check by test, gate or Dafny proof.
   - Name the quality of a non-functional criterion by its ISO/IEC 25010:2023 name:
     performance-efficiency, compatibility, interaction-capability, reliability, security,
     maintainability, flexibility or safety. A functional criterion is functional-suitability.

5. Name the formal components
   - Do this step only for Go work when the criteria touch a component of one of three kinds: a state machine,
     a security or authorization rule, or decision logic that other components trust.
   - List each such component. Record a decision for each: formal, with the criteria IDs that
     its proofs must cover, or tests only, with a reason. Ask the owner to confirm the list.
     The owner or the Specification reviewer can change a decision; the change is a new
     revision.
   - For each formal component, write a Dafny model in <component>.dfy, in a module named
     <Component>Model. Put the state or data in datatypes. A state machine gets its initial
     predicate Init and its next-state relation Next. Mark the model functions and predicates
     ghost, Init and Next among them.
   - Write the model in the allowed subset of the formal-layer gate (exaix-go
     docs/tooling.md, section Formal-layer gate). The file holds only the module
     <Component>Model: no include, no import, no expect, no print, no {:extern} attribute,
     and no form outside the subset, such as newtype, calc or assert ... by. A model outside
     the subset fails make verify at #plan, and the fix is a new revision.
   - The model states what, never how. It names no Go symbol, file or test.
   - Prove each criterion as a lemma over Init and Next, or as an invariant that Init sets up
     and every Next step keeps. Add one witness lemma: a state that meets every state
     criterion. The witness shows only that the criteria are not vacuous.
   - Exclude multisets throughout. Before acceptance, ask an independent reviewer to
     derive an allowed trace and a forbidden trace from the criteria first. Check them
     against the model and challenge one omitted condition. Record the traces and result.
     For a persistent rule, prove an invariant over all steps. A one-step check can miss
     cancellation followed by reset and completion. Resolve discrepancies before freezing.
     Model each required action and its allowed results. Specify how invalid actions
     are refused and whether they preserve state.
     Match the component folder exactly, including case. For lifecycle use lifecycle.dfy
     and LifecycleModel. Start with these two declarations inside the model. Add the
     criterion lemma, initial state and reachable witness before review.

         datatype State = Open | Closed
         ghost predicate Next(s: State, t: State) { s.Closed? ==> t.Closed? }

     Use non-variant, unbounded type parameters (including characteristics such as T(==),
     (0), (00) or (!new) when needed) and match them on both the method and its precondition.
   - Use Dafny 4.11.0 from the pinned toolchain image. Run dafny verify without
     --allow-warnings, then dafny audit. dafny audit exits 0 even when it reports a finding, so
     read its report. Stop on any warning or audit finding: a model has no approved finding.
     Do not use expect.
   - Adapter rule: Go adapters convert every string for Dafny through one helper that refuses
     invalid UTF-8 with invalidInput("<field>: invalid UTF-8") before UnicodeSeqOfUtf8Bytes;
     conversion back uses VerbatimString(false) and comma-ok type assertions.
   - Return idiom: Dafny implementations assign r := ... instead of ending with return ...;
     total contract methods with <M>Pre = true return typed result datatypes so generated Go
     keeps govet clear.

6. Price the requirements
   - For each requirement that needs a new package, tool, dependency or generated artifact,
     write the configuration-only alternative and what it gives up.
   - Ask the owner to keep or drop a costly requirement. Do not add the cost silently.

7. Split into phases
   - Split the work into phases only when one phase is too large to review and verify.
   - For each phase: an ID, a title, depends_on, the criteria IDs it delivers and a size estimate.
   - The size estimate is S, M or L with a short reason. Do not write steps.

8. Stop and confirm
   - Stop when no open question can change the criteria, or each one is PENDING USER DECISION.
   - Show the Specification draft and ask for explicit confirmation.
   - After confirmation, write the file and report its path.
   - Keep the status DRAFT while a criterion depends on a PENDING USER DECISION.
   - Set the status ACCEPTED only when the owner accepts the revision.

Specification sections (in this order)
   1. Frontmatter: spec_id, revision, title, status (DRAFT or ACCEPTED), owner, created,
      supersedes (the path of the revision file it replaces, or none).
   2. Problem.
   3. Scope and exclusions.
   4. Decision ledger: ID, decision, reason, source, owner. Assumptions and PENDING USER DECISION
      items follow it.
   5. ADR candidates: only consequential, hard-to-reverse tradeoffs with non-obvious reasons.
   6. Acceptance criteria: ID, EARS sentence, quality, source decision.
   7. Risks: risk, effect, mitigation.
   8. Requirement cost: requirement, package or tool, configuration-only alternative, what it gives up.
   9. Phases: ID, title, depends_on, criteria IDs, size estimate.
   10. Formal components for Go work: each component of the three kinds, its kind, its decision (formal
       with criteria IDs, or tests only with a reason) and, when formal, its model file path
       relative to the models folder.
   11. Open questions.

Where it lives
   - exaix-dev-docs/planning/specifications/<kebab-slug>-r<N>.md, in the private planning
     tree. N is the revision, from 1. Each revision is its own file.
   - The Dafny models of revision N live in
     exaix-dev-docs/planning/specifications/<kebab-slug>-r<N>-formal/, one <component>.dfy
     file per formal component. They belong to the revision and are frozen with it: a change
     is a new revision with a new folder.
   - The revision digest is the SHA-256 of the sorted sha256sum lines of the revision file and
     every file of its models folder, with paths relative to the specifications folder and no
     "./" prefix.
     Define this Bash function once with GNU tools. From the specifications folder,
     pass the revision stem and every declared model basename in exact case.
     Use spec_revision_digest example-r1 lifecycle.dfy for the lifecycle component.
     Use spec_revision_digest example-r1 for no models. Stop on failure.
       spec_revision_digest() (
         set -uo pipefail
         [[ $# -ge 1 && $1 =~ ^[a-z0-9][a-z0-9-]*-r[1-9][0-9]*$ ]] || exit 1
         rev=$1
         shift
         models=("$@")
         dir=$rev-formal
         files=("$rev.md")
         [[ ! -L $dir ]] || exit 1
         if [[ -e $dir ]]; then
           [[ -d $dir && -r $dir && -x $dir ]] || exit 1
           entries=$(find "$dir" -mindepth 1 -maxdepth 1 -printf x) || exit 1
           (( ${#entries} == ${#models[@]} )) || exit 1
         fi
         for name in "${models[@]}"; do
           [[ $name == *.dfy && $name != */* ]] || exit 1
           for path in "${files[@]}"; do
             [[ $path != "$dir/$name" ]] || exit 1
           done
           files+=("$dir/$name")
         done
         for path in "${files[@]}"; do
           [[ -f $path && -r $path && ! -L $path ]] || exit 1
         done
         result=$(sha256sum -- "${files[@]}" | LC_ALL=C sort | sha256sum) || exit 1
         printf '%s\n' "$result"
       )

Revisions
   - Do not edit an ACCEPTED revision.
   - To change a Specification, write revision N+1 as a new file with the same spec_id. Set
     supersedes to the path of revision N, and keep the criteria IDs.
   - When the owner accepts revision N+1, set its status to ACCEPTED. Do not change revision N:
     a change to its file would change its digest and break every pin of it.
   - The accepted head of a spec_id is the ACCEPTED revision that no other ACCEPTED revision
     supersedes. #plan pins its spec_id, its revision digest and the phase.
   - A phase plan that was written from an older revision is stale. #plan writes it again.

Handoff
   - At phase start, #plan reads the Specification and the current code, and writes the phase plan.
   - Each success criterion of the plan names the criteria IDs that it proves.
   - Ask for #review-phase-plan in design-only mode on the Specification: necessity, architecture
     alignment, requirement cost, decisions, phase split and security at the design level.

Canonical prompt (short):
"Specify {goal}. Read the evidence first, interview me one decision at a time, and write a
Specification with EARS criteria, a decision ledger, risks, requirement cost and a sized phase
list. No steps and no Go code names. Write nothing before I confirm."

Examples
- "#specify a token budget for agent sessions"
- "#specify the portal scope storage, phases ahead of the Go port"

Boundaries
- brainstorm: one decision session. specify runs it for each hard decision.
- plan: one phase plan with steps, written at phase start from the Specification.
- requirements-analysis (Blueprints): the runtime counterpart that writes the same record.

Do / Don't
- ✅ Read the fact before you ask the question.
- ✅ Keep each criterion's ID across revisions. Never give a retired ID to another criterion.
- ✅ State a PENDING USER DECISION instead of a guessed answer.
- ❌ Write steps, Go symbols, signatures, line numbers or test names.
- ❌ Ask two questions at once.
- ❌ Edit code, skills or plans.
```

## Output format

1. Evidence with a source per fact, and any overlap with open phases.
1. Decision ledger and the ranked open decisions.
1. One question, its answers, criteria and recommendation, until the stop rule holds.
1. The Specification draft in the sections above, and the verified Dafny models.
1. The confirmation request, then the path of the written file.

## Examples

- `#specify a token budget for agent sessions`
- `#specify the portal scope storage, phases ahead of the Go port`
