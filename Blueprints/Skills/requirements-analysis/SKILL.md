---
name: requirements-analysis
description: "Framework for translating business needs into a Specification with EARS acceptance criteria, decisions, risks, and a phase list"
---

# Requirements Analysis & Specification

## Requirements Gathering

- Identify the core problem being solved
- Determine who benefits (user personas)
- Define success metrics
- Uncover implicit requirements
- Identify constraints and limitations

## Specify before building

- Write the specification before any implementation starts. It is the contract for the work.
- State acceptance criteria that a later review can use as its rubric. Judge the result
  against the specification, not against general quality.
- Ground the specification in the context that the request supplies. Use the project terms,
  the accepted decisions, and the conventions of the area that changes. Name that area in
  words. Do not name a symbol, a file, or a test.
- When a requirement changes or proves infeasible, revise the specification first. Then
  continue the work. Mark dependent criteria stale until they are revised.

## Resolve material uncertainty

Read the request, project terminology, relevant configuration, and accepted
decisions before asking questions. Use complete acceptance criteria directly. Do
not interview the user for facts already available.

Use this loop for material uncertainty:

1. List the unresolved decisions and their dependencies. Distinguish facts,
   agreed decisions, and assumptions.
1. Resolve facts from available project evidence. Identify the remaining
   decision with the greatest effect on dependent requirements.
1. For an overloaded term, use a concrete scenario to distinguish its meanings.
   Record the agreed meaning before specifying its behavior.
1. Ask one concise question for a choice only the user can make. Give a
   recommendation and meaningful tradeoffs when evidence supports them.
   Combine dependent aspects of one product decision into a single question.
   Do not ask the user for an implementation detail that can be resolved during design.
1. Record the answer and update dependent assumptions and acceptance criteria.
   Mark any invalidated assumption or criterion as stale until revised.
1. Stop discovery when the remaining uncertainty cannot change the required
   behavior. Do not reopen settled choices without new conflicting evidence.

If a material question remains unanswered, write `PENDING USER DECISION` in the
reviewable requirements artifact. Include the question, affected assumptions,
and unresolved acceptance criteria. Continue only work that does not depend on
that answer. Do not invent a decision or mark its dependent criteria resolved.

After a later answer, create an updated requirements artifact that identifies
the earlier pending record and revises the affected criteria. This skill does
not provide automatic flow pause or resumption.

## Record decisions and terminology

Keep ordinary decisions in the current requirements artifact. Include:

- The problem, scope, exclusions, and measurable success criteria.
- Agreed terms and a concrete scenario that determines their acceptance
  criteria.
- Decisions, their rationale and dependencies, and open or invalidated
  assumptions.
- Testable acceptance criteria, with unresolved criteria clearly identified.

Propose an Architecture Decision Record (ADR) only for a consequential tradeoff.
It must be hard to reverse and surprising without its rationale. Include the
alternatives, recommendation or accepted choice, and rationale. Follow the
project's existing artifact approval rules. A reversible label choice stays in
the requirements record. Do not create an ADR or glossary hierarchy
automatically.

## Write the Specification

A Specification is the requirements artifact. It states what and why, not how. It can be
written before the phases that implement it. It has no steps. It names no symbol,
signature, line number, or test name. The implementation plan names code when its phase
starts.

Start the Specification with a header of four lines:

- Specification ID: the ID that the request gives, or `unassigned`.
- Revision: 1 for a new Specification. For a change, the earlier revision plus 1.
- Status: `proposed`. Do not mark a Specification accepted. The approval rules do that.
- Replaces: the ID and revision of the Specification that it replaces, as the request gives
  them, or `none`.

The factory runtime stores a Specification record with its ID, digest, status, and the
digest of the replaced revision. Another runtime can store only the structured request
specification, which has none of these fields. The header lets a reader and the planner match
the text to a stored record when one exists.

Then write these sections in this order:

1. Problem: who has it, and the result they need.
1. Scope and exclusions.
1. Decision ledger: each entry with its ID, its text, its status (`fact`, `decision`,
   `assumption`, or `pending`), reason, source, and owner. A `pending` entry is a
   `PENDING USER DECISION`.
1. ADR candidates: only the tradeoffs that qualify (see above).
1. Acceptance criteria: ID, EARS sentence, quality, and source decision.
1. Risks: risk, effect, and mitigation.
1. Requirement cost: requirement, package or tool, configuration-only alternative, and
   what the alternative gives up.
1. Phases: ID, title, dependencies, criteria IDs, and a size estimate.
1. Open questions.

Do not invent a Specification ID, a request ID, or the digest of an earlier revision. When the
runtime stores the Specification as a record, the runtime sets them.

Split the work into phases only when one phase is too large to review and verify. Give each
phase a size estimate of S, M, or L with a short reason.

A changed Specification is a new revision. It keeps the criteria IDs. The runtime records the
revision that it replaces. A plan written from an older revision is stale.

## Acceptance Criteria (EARS)

Use these EARS keywords before hashing. Preserve the actor, condition and response text.

```text
Ubiquitous:        THE [system] SHALL [response].
Event:             WHEN [trigger], the [system] SHALL [response].
State:             WHILE [state], the [system] SHALL [response].
Unwanted behavior: IF [condition], then the [system] SHALL [response].
Optional feature:  WHERE [feature], the [system] SHALL [response].
```

Give each criterion an ID: AC-01, AC-02, and so on. The same criterion keeps its ID in every
revision. Never give a retired ID to another criterion. Use `functional-suitability` for a functional criterion.
For a non-functional criterion use one ISO/IEC 25010:2023 quality from this list.
Use `performance-efficiency`, `compatibility`, `interaction-capability`, `reliability`,
`security`, `maintainability`, `flexibility` or `safety`. Put measurable targets in the
criteria, constraints in scope, and assumptions and rationale in the decision ledger.

## User Story Format

Use a user story as context for a criterion. It does not replace the criterion.

```text
As a [user type],
I want [capability/feature],
So that [benefit/value].
```

## Quality Checklist

- [ ] Every acceptance criterion is one EARS sentence with a stable ID
- [ ] Acceptance criteria are testable
- [ ] Scope and exclusions are clearly defined
- [ ] Every decision has a reason, a source, and an owner
- [ ] Dependencies between phases are identified
- [ ] Success metrics are measurable
- [ ] Edge cases are considered
- [ ] The Specification has no steps and names no code
