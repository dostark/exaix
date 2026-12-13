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
short_summary: "Turn a goal into a reviewable Specification through an evidence-first interview. It names no code and has no steps; #plan writes each phase plan from it."
version: "1.2.0"
topics: ["specification", "requirements", "elicitation", "planning", "decisions"]
qwen_skill: specify
---

```text
Key points

- A Specification is the pre-plan. It says what and why, never how.
- It can be written phases ahead. It names no symbol, signature, line, test name or step.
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
     - Ubiquitous: "The <system> shall <response>."
     - Event: "When <trigger>, the <system> shall <response>."
     - State: "While <state>, the <system> shall <response>."
     - Unwanted behavior: "If <condition>, then the <system> shall <response>."
     - Optional feature: "Where <feature>, the <system> shall <response>."
   - Give each criterion an ID, AC-01, AC-02 and so on. The same criterion keeps its ID in
     every revision. Never give a retired ID to another criterion.
   - Make each criterion a pass or fail check. A criterion that no test can check is not a criterion.
   - Name the quality of a non-functional criterion, for example performance or security.

5. Name the formal components
   - Do this step only when the owner asks for formal components.
   - List each component that needs a proof: a state machine, a security or authorization
     rule, or decision logic that other components trust. Give each a name, its kind and the
     criteria IDs it must prove. Ask the owner to confirm the list.
   - For each component, write a Dafny model. Put the state or data in datatypes and each
     criterion in a predicate. A state machine also gets its initial predicate, its next-state
     relation and its invariants. Mark the model functions ghost.
   - The model states what, never how. It names no Go symbol, file or test.
   - Prove the model's own lemmas: each invariant holds at the start and after each step, and
     one witness meets all criteria together.
   - Run dafny verify without --allow-warnings, then dafny audit. Stop on any warning or audit
     finding.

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
   1. Frontmatter: spec_id, revision, title, status (DRAFT, ACCEPTED or SUPERSEDED), owner,
      created, supersedes (the path of the revision file it replaces, or none).
   2. Problem.
   3. Scope and exclusions.
   4. Decision ledger: ID, decision, reason, source, owner. Assumptions and PENDING USER DECISION
      items follow it.
   5. ADR candidates: only consequential, hard-to-reverse tradeoffs with non-obvious reasons.
   6. Acceptance criteria: ID, EARS sentence, quality, source decision.
   7. Risks: risk, effect, mitigation.
   8. Requirement cost: requirement, package or tool, configuration-only alternative, what it gives up.
   9. Phases: ID, title, depends_on, criteria IDs, size estimate.
   10. Formal components, only when the owner asks for them: name, kind, criteria IDs, model file.
   11. Open questions.

Where it lives
   - exaix-dev-docs/planning/specifications/<kebab-slug>-r<N>.md, in the private planning
     tree. N is the revision, from 1. Each revision is its own file.
   - The Dafny models of revision N live in
     exaix-dev-docs/planning/specifications/<kebab-slug>-r<N>-formal/, one file per component.
     They belong to the revision. Do not edit them after the revision is ACCEPTED.

Revisions
   - Do not edit an ACCEPTED revision.
   - To change a Specification, write revision N+1 as a new file with the same spec_id. Set
     supersedes to the path of revision N, and keep the criteria IDs.
   - When the owner accepts revision N+1, set revision N to SUPERSEDED. Change nothing else in it.
   - The accepted head of a spec_id is its one ACCEPTED revision. #plan pins it.
   - A phase plan that was written from an older revision is stale. #plan writes it again.

Handoff
   - At phase start, #plan reads the Specification and the current code, and writes the phase plan.
   - Each success criterion of the plan names the criteria IDs that it proves.
   - Ask for #review-phase-plan in design-only mode on the Specification: necessity, architecture
     alignment, requirement cost, decisions, phase split and security at the design level.

Canonical prompt (short):
"Specify {goal}. Read the evidence first, interview me one decision at a time, and write a
Specification with EARS criteria, a decision ledger, risks, requirement cost and a sized phase
list. No steps and no code names. Write nothing before I confirm."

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
- ❌ Write steps, symbols, signatures, line numbers or test names.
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
