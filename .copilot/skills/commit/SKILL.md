---
name: commit
agent: general
tools:
  - git_status
  - git_commit
  - search_files
  - run_command
scope: dev
title: "Commit Skill (#commit)"
description: Create a structured commit message for current changes following Exaix conventions
short_summary: "Enforces structured, informative commit messages for agents and human developers."
version: "1.0.3"
topics: ["git", "commit", "documentation", "best-practices", "structured-logging"]
qwen_skill: commit
---

````text
Key points

- Review changes with `git status` and `git diff` before committing.
- Unless the prompt excludes them, include ALL current changes: staged and unstaged.
- Split logically distinct changes into separate commits.
- Ensure the commits cover all current staged and unstaged changes.
- Run the pre-commit validation for the affected changes before proposing the command.
- Subject line: conventional format `<type>(<scope>): <summary>`.
- Body: every non-auto commit follows the Exaix structured format. Wrap body at 72 chars.

Default scope and batching

- Start by reviewing `git status`, `git diff --staged`, and `git diff`.
- No narrower scope named? Assume every current change is in scope, bundled logically.
- Stage intentionally: group loosely related changes, commit one batch each.
- Keep a change out of a commit only when the prompt or user excludes it.
- Every batch must still satisfy the full structured schema.

⚠️ Branch safety

- Direct commits on `main` are blocked by a pre-commit hook (Gate 0).
- Work on a feature branch: `git checkout -b <branch> main`.
- CI hotfixes: create `hotfix/<name>`, fix, PR, merge.
- Bypass only when main is already broken: `HOOK_BYPASS_MAIN=1 git commit -m "..."`.
- Merge feature branches into `main` **fast-forward only, never `--no-ff`**: branch
  protection rejects merge commits. Use `git checkout main && git merge --ff-only
  <branch>`; if diverged, rebase `<branch>` onto `main` first.
- Integrate a branch into another feature branch the same way: rebase it onto the target and
  `git merge --ff-only`. A merge commit there would later block the fast-forward into `main`.

Plan-step commits (phase-plan implementation)

- A plan-step commit MUST carry `plan: exaix-dev-docs/planning/<phase>.md#<step>`.
- Do NOT run a bare `git commit`. Stage the plan-doc changes in the submodule AND the
  code/tests in the parent, then commit both via
  `deno run -A scripts/commit_plan_step.ts <commit-msg-file> --commit`.
  It enforces traceability + cross-repo sync: every `✅ … → `path`` / `⚠️ deferred … →
  `token`` line is an added staged-plan line; each `→` path is a staged parent file;
  deferrals have a Reachability Ledger row; no `- [ ]` stays open. It commits the
  submodule first, bumps the parent pointer, then commits the parent.
- A hook rejects after a child commit: fix the files of a child that is not yet committed,
  re-stage them and rerun with the same message. The rerun reads the new staged files. To
  change the message or a committed child, run
  `deno run -A scripts/commit_plan_step.ts --abort` first. It soft-resets each committed
  child, restores the parent gitlinks and removes the receipt. Do not reset by hand: the
  receipt stays and blocks the next plan step.
- The orchestrator runs the parent Markdown path check on `.md` files staged in a code
  child before it commits anything.

Required validation before commit

- Run the applicable quality gates for the touched changes.
- Include formatting, linting, type-checking, and tests required by the touched area.
- Use focused tests for the touched area. When full-suite validation is required,
  run `deno task test_all` (`deno task test_all:team` for team scope).
  This is faster than `scripts/ci.ts all`, which also runs the static gates and a build.
- Keep local static validation separate: use `deno run -A scripts/ci.ts check`.
  Do not use `ci.ts test` or `ci.ts all` to run the local full suite. If a local
  check/build pass is required, use `deno run -A scripts/ci.ts all --skip-tests`
  and run required tests separately. Per AGENTS.md, coverage and LCOV are manual-only:
  an explicit user request is required. Never add them to commit/push hooks or automatic CI.
- For plan-step work, run any required full suite only after the step is fully
  implemented, during final step validation.
- If the preceding #next-steps application already ran `deno task test_all`
  (or `test_all:team` for team scope) successfully for the changes being
  committed, SKIP the duplicate full-suite run in #commit. Verify the recorded
  exit status and test summary, and cite the reused result in `tests:`. Reuse
  counts as completed validation, not a skipped required check. Rerun only when
  later changes invalidate that result or the prior run's success is unverified.
- **CRITICAL:** redirect `deno task test_all` to a temp file and grep failures.
  Never rerun the command just to inspect results:
  ```bash
  deno task test_all > /tmp/test_output.txt 2>&1
  rg "FAILED|failed|error|FAIL" /tmp/test_output.txt
  ```
- The pre-commit hook regenerates and stages `.copilot/manifest.json` when `.copilot/`
  sources are staged — do not run `build_agents_index.ts` manually.
- The hook can also restore a stale `.copilot/DOCS.md` to its committed content, so a
  staged non-canonical `.copilot/` doc edit can drop out of the commit. Confirm the
  committed file set with `git show --stat HEAD` afterwards.
- Comments you add must pass `check:ste100-comments:staged`: keep every comment sentence to
  20 words or fewer with no semicolons (docs/CODE_STYLE.md comment-prose limits, STE-6.3/STE-8.1).
- A required check you did not run: state it in `tests:` and treat it as blocking.
- Do not present a `git commit` as ready while known checks fail.

Mandatory schema:

[type]: [subject]

what: <what this commit is about>
rationale: <why>
tests: <tests and summary status>
who: <agent name>
impact: <ARCHITECTURE.md component>: <detail>

Optional fields: conversation_id, links, prompt, tool_audit, model.

⚠️ Identity accuracy

- Assert your real identity and model. Never hallucinate your model name or agent name.
- Never write "Antigravity" or "Gemini" unless it is genuinely yours.

⚠️ Validator traps (scripts/check_commit_msg.ts)

- **Structural Bloom**: >3 files changed makes `what:` require at least 2 bullet points.
  Write `what:` as an intro sentence plus one bullet per logical change. A single
  paragraph is rejected.
- **Component traceability**: the word(s) before `:` in `impact:` must appear verbatim in
  `what:` (case-insensitive). Draft `what:` first with real component names, then mirror
  them in `impact:`. Do not pick a generic label absent from `what:`.
- **Multi-word wrap trap**: the check joins `what:`'s physical lines with `\n` and does a
  plain substring test. A multi-word component phrase split across a line wrap fails
  (e.g. `Activity Journal\nFlow` ≠ "activity journal flow"). Keep the whole phrase on one
  physical line.
- **Semicolons in `impact:`** separate `Component: detail` entries only. Appending a plain
  clause after `;` (e.g. `; no runtime changes.`) misreads it as a component. Put such
  notes inside the detail.
- **`impact:` swallows trailing text**: the parser starts a new field only on a line
  beginning with a KNOWN_COMMIT_FIELDS name, so the field runs to end-of-message. A
  blank-line-separated trailing paragraph (e.g. a `CI gates: ...` block) is still parsed
  as impact content and its `;` splits become spurious components. Put CI/test status in
  `tests:`; keep any trailing block colon-free. A required `Co-Authored-By:` trailer also
  appends to the last field, and after `plan:` it breaks the `plan:` shape. End the fields
  with `model:`, then put the blank line and the trailer.
- **Arrow paths**: `extractArrowPaths()` treats every backtick token AFTER the first `→`
  on a `- ✅ …`/`- ⚠️ deferred …` line as a required staged file — exactly ONE backtick-wrapped path after the arrow
  counts (nothing else). Put any incidental backtick-wrapped code/type mentions in the sentence BEFORE the arrow;
  only the real source/test paths go after it.
- **First `→` anchors**: the parser anchors on the FIRST `→` in the bullet, scanning
  everything after it. A criterion narrating a pipeline (`capture → extract → …`) with any
  other backticked text after it sweeps those in as required paths. Keep such bullets free
  of other backticks; move references to Architecture Notes/Actions prose.
- **Every physical line must be added**: `validatePlanStepDiff` requires each wrapped
  physical line of a completed bullet to be an added diff line. Reword every physical
  line (not just the endpoints) so git cannot collapse one to unchanged context. Verify
  with `git diff --cached -U1 -- <plan-doc>`.
- **Fast-fail**: validate a plan-step message first with
  `deno run --allow-read --allow-run=git scripts/check_commit_msg.ts <msg>` (~0.2s) before
  `commit_plan_step.ts --commit` (~10-15s). One exception below.
- **Adding one new bullet to an already-completed step is not a plan-step commit**: a `plan:` field makes the check
  require the changed file of EVERY ✅ item in that step. Commit such an addition as an
  ordinary docs commit without `plan:` (submodule first, then pointer bump).
- **Gitlink-only arrow paths (false negative)**: a step whose only `→` path is
  `→ `exaix-dev-docs`` fails the fast pre-check (it reads staged parent files only, and
  the pointer is staged later). Skip the fast pre-check in that case and go straight to
  `commit_plan_step.ts --commit`.

Canonical prompt (short):
"You've completed [work]. Create a MANDATORY structured commit message.
Review all staged and unstaged changes first, split them into logical commit batches
unless the prompt says otherwise, commit the full current scope in those batches, run
the required pre-commit checks, then follow the schema: subject line, then what:,
rationale:, tests:, who:, and impact: (grounded in ARCHITECTURE.md). Identify yourself
accurately."

Examples:

- "feat(scripts): add commit validator (Step 1)

  what: Implemented validator script...
  rationale: To enforce rules...
  tests: 10/10 tests passed...
  who: Claude
  impact: scripts: added validation logic
  model: Claude Sonnet 4.6"

Do / Don't

- ✅ Use a blank line after the subject line.
- ✅ Treat staged and unstaged task changes as in scope by default.
- ✅ Split unrelated changes into separate structured commits.
- ✅ Run the required pre-commit checks before proposing the command.
- ✅ On hook failure (fmt:check, lint), fix and retry `git commit` — never `--no-verify`.
- ✅ Use `deno task test_all` for required local full-suite validation; keep
  `ci.ts` static/build checks separate from test execution.
- ✅ Redirect test_all output to a temp file and grep failures.
- ✅ Reuse verified full-suite results from the preceding #next-steps application
  and skip duplicate test_all runs when those results still cover the commit.
- ✅ Ground `impact:` in ARCHITECTURE.md components.
- ❌ Pre-commit the plan submodule before `commit_plan_step`; stage the plan edit and let the tool commit the submodule and parent together.
- ❌ Name a component in `impact:` that the `what:` bullets do not mention; run `deno task fmt:check` after editing Markdown, before staging.
- ✅ List actual tool usage in tool_audit; include your real identity.
- ✅ Ensure the component word in `impact:` appears verbatim in `what:`.
- ✅ Use semicolons in `impact:` only between `Component: detail` entries.
- ❌ Use a single paragraph for everything.
- ❌ Ignore unstaged task changes, unless the prompt narrows scope.
- ❌ Bundle unrelated changes into one commit when separable.
- ❌ Present a commit as ready while checks fail or were skipped uncalled.
- ❌ Skip mandatory fields (rationale, tests, who, impact).
- ❌ Use `--no-verify`.
- ❌ Hallucinate model versions or agent names.

Related skills: #next-steps, #review-phase-code, #refactor

Workflow chain: #plan → #review-phase-plan → #next-steps → #review-phase-code → **#commit**

Expected response pattern:

1. Review and summarize staged and unstaged changes; decide commit count/batches.
1. Run and summarize the relevant pre-commit checks (or state what still must run).
1. Show the `git add` commands for the full intended scope.
1. Show the structured `git commit` command per batch.
1. Verify all mandatory headers; list any blocking validation issue.
````

## Related

- [docs/CODE_STYLE.md](../../../docs/CODE_STYLE.md) — authoritative naming, type, import, and constants rules

## See also

- [next-steps](../next-steps/SKILL.md) — step-based workflow that commits per step
- [exaix-development](../exaix-development/SKILL.md) — CI gate conventions, branch rules
