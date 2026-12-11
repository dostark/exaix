---
title: CONTRIBUTING.md
description: Development workflow and contribution guidelines
agent_priority: medium
copilot_knowledge_base: true
version: 1.3
capabilities: [pr_workflow, workspace_deployment, regression_testing]
links:
  - "scripts/deploy_workspace.ts"
  - "scripts/ci.ts"
---

Thank you for your interest in contributing to Exaix! This guide details the development standards, patterns, and workflows to ensure a high-quality, maintainable codebase.

## 1. Coding Standards

All coding conventions and style rules are now maintained in
[docs/CODE_STYLE.md](./docs/CODE_STYLE.md). This document is the single source of truth
for typing, imports, dependency injection, constants, environment variables,
and related topics. Please review it before making any changes to source
code.

### 1.1 Communication and Prose

Model-facing and agent-authored prose — skill instructions, agent bodies,
response-contract guidance, structured status prose, and source comments —
follow **ASD-STE100** and the **Exaix STE Extension v1**: state the result or
action first, omit non-essential detail, self-reflection, and repetition, and
use bullets when they make steps easier to scan. See
[AGENTS.md](./AGENTS.md) §5 and `docs/CODE_STYLE.md`#comment-discipline (Comment Discipline).

Two authoring gates enforce the shared rule set:

- `deno task check:agent-prose` — instruction prose in `.copilot` and
  `Blueprints` (available in `deno.json`, not enabled in CI/hooks).
- `deno task check:ste100-comments` and `check:ste100-comments:staged` —
  TS/TSX comment prose; the staged variant gates added/changed comment lines
  in the pre-commit hook and `scripts/ci.ts`.

**Documentation deliverables are exempt** from the mandatory rule: `docs/`,
`exaix-dev-docs/`, README files, architecture/API/design documentation, and
documentation spans embedded in skill examples are not bulk-converted. The
exception covers the deliverable, not the authoring of it; eligibility stays
with the instruction or comment prose around the span. CLI output, plan files,
and model responses remain eligible.

The shared rule catalog (`scripts/config/ste100_rule_catalog.json`) names each
supported rule and its technical terms. To review or extend a term or a rule
decision, update the catalog, regenerate the classification, and record the
decision next to the entry — see
`exaix-dev-docs/completed/phase-195-asd-ste100-agent-prose.md` (§ Pre-registration
and the rule catalog) for the review process and obligation evidence.

(Sections 1.1–1.6 have been removed and relocated to the central guide.)

## 2. Testing

For the full test layout and writing-new-tests guide, see [tests/README.md](./tests/README.md).
For shared test helpers (`@exaix/testing`), see [packages/testing/README.md](./packages/testing/README.md).

`scripts/ci.ts` is a shared pipeline orchestrator used by local runs and a few workflow jobs
(`ci.ts check`, `ci.ts eval`, `ci.ts scenarios`, `ci.ts build`). It is **not** the CI definition —
the `.github/workflows/*.yml` files are authoritative. `ci.ts check` reuses the pre-commit hook's
static gate list (kept in sync by `tests/scripts/ci_wiring_test.ts`).

### 2.1 Configuration Testing

When adding new configuration options:

- **Unit Tests:** Add tests to `tests/config/config_test.ts` (or equivalent) to verify the option is loaded correctly from TOML.
- **Integration Tests:** Verify that changing the config value actually changes system behavior.

### 2.2 Validation

Before submitting a PR, drive the codebase to a fully green state:

1. **Run the `clean-codebase` skill** to fix all lint, format, style, magic value, complexity, and architecture violations:

   Canonical source: [`.copilot/skills/clean-codebase/SKILL.md`](.copilot/skills/clean-codebase/SKILL.md)

   Claude Code shorthand: `/clean-codebase`.

1. **Run the full test suite** to confirm nothing is broken:

   ```bash
   deno task test_all
   ```

1. **Run the prose and comment STE gates** on the files you changed:

   ```bash
   deno task check:agent-prose
   deno task check:ste100-comments
   deno task check:ste100-comments:staged
   ```

   The comment gate is staged-aware: it grades only comment lines your diff
   adds or modifies, so pre-existing non-compliant comments stay
   grandfathered.

### 2.3 Containerized Batch 2 (test isolation)

`deno task test_all` runs the isolation-sensitive Batch 2 in worker containers by default.
Each worker is a long-lived `exaix-dev-test:dev` container that runs one `deno test`
subprocess per file, so the environment is isolated but container start is paid once per
worker, not once per file. When Docker is unavailable the runner falls back to the legacy
serial loop automatically.

```bash
# Build the worker image once. `test_all` also builds it on demand when absent.
docker build --target dev-test -t exaix-dev-test:dev .

# Default: container mode with 4 worker containers.
deno task test_all

# Choose the worker count: CLI flag > EXA_TEST_CONTAINER_JOBS > default (4).
deno task test_all --test-container-jobs=6

# Force the legacy serial Batch 2.
deno task test_all --test-serial
EXA_TEST_CONTAINERS=0 deno task test_all
```

| Env var                                               | Purpose                                                                                     |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `EXA_TEST_CONTAINERS`                                 | `0` opts out to the serial Batch 2. Container mode is the default when Docker is reachable. |
| `EXA_TEST_CONTAINER_JOBS`                             | Worker-container count. Defaults to 4, clamped to the host core count.                      |
| `EXA_TEST_CONTAINER_IMAGE`                            | Worker image tag, default `exaix-dev-test:dev`.                                             |
| `EXA_TEST_CONTAINER_PIDS_LIMIT` / `_MEMORY` / `_CPUS` | Per-worker resource bounds.                                                                 |

The devcontainer does not mount the Docker socket, so run the containerized batch on the
host (or enable Docker-in-Docker first). Manual cutover verification is
`deno task verify:container-cutover`.

### 2.4 Health report with measured coverage

Coverage and LCOV measurement are manual-only. Local validation, commit/push hooks,
and push/PR CI gates do not run them. The standard `scripts/ci.ts all` pipeline runs
checks, tests, and builds. The coverage workflow supports manual dispatch only.

`deno task health` reports CRAP with estimated coverage when no LCOV input is supplied.
Run `deno task health:lcov <test-file-or-directory> [...]` to test the selected paths,
generate a fresh `coverage/lcov.info`, and pass it to health. For example,
`deno task health:lcov packages/lint-policy/tests/policy_config_test.ts` measures the
source exercised by that file.
The task sets `CI=true`, so tests marked to skip in CI are skipped.
The task removes any earlier LCOV file before testing and stops if tests or conversion fail.
The report labels functions without matching LCOV samples as estimated. It marks coverage
revision `unverified` because this workflow does not create a source-hash manifest.
Run its integration test explicitly with
`deno test --allow-all tests/scripts/health_lcov_task_test.ts -- --run-lcov-workflow`.
The default test suite skips that test so it does not generate LCOV as a gate.

## 3. Migration Guide

If you are updating legacy code, refer to `docs/CODE_STYLE.md#no-magic-values` (No Magic Numbers or Strings) for the authoritative rules on replacing hardcoded values with the new configuration system.

## 4. Safe Git Workflow

### 4.1 Golden Rule: Feature Branches Only

**Never commit directly to `main`.** A pre-commit hook (Gate 0) blocks direct
commits on `main` to protect branch history. Always work on a feature branch:

```bash
git checkout main && git pull --rebase origin main
git checkout -b phase-XX-short-description
```

Bypass (only if intentional): `HOOK_BYPASS_MAIN=1 git commit -m "..."`

### 4.2 Hooks

All hooks are installed by running:

```bash
deno task hooks:install
```

This writes hooks to `.git/hooks/` from `scripts/setup_hooks.ts`. The hooks
are:

| Hook                             | Purpose                                                                                                                                                                                                                                                                                                                                        |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pre-commit` (Gate 0)            | Blocks direct commits on `main`                                                                                                                                                                                                                                                                                                                |
| `pre-commit` (numbered gates)    | Format, lint, style/boundaries, test placement, magic values, doc/manifest sync, markdown lint, complexity, architecture, docs validation, tool-result parity, event strings, skill/manifest/config checks, and more — see `.git/hooks/pre-commit` for the exact, current list; a fixed gate count here would drift every time a gate is added |
| `pre-commit` (tooling fast path) | When every staged path is `scripts/go_port/`, `tests/scripts/go_*`, `tests/scripts/helpers/go_*` or an `exaix-dev-docs` or `exaix-go` pointer, the hook runs file-scoped format, lint, type-check, Go-port tests and the staged gates, not the whole-tree gates. `ci.ts check --changed` runs the same list by hand                            |
| `pre-push`                       | Regenerate `.copilot/manifest.json` (amends the commit only if it substantively changed), auto-push the `exaix-dev-docs` and `exaix-team` submodules first if their pointers changed, full type-check (packages/ + apps/ + tests/), security regression tests                                                                                  |
| `pre-merge-commit`               | Regenerate `.copilot/manifest.json` before merge commits                                                                                                                                                                                                                                                                                       |

A commit whose only staged change is a modified `exaix-dev-docs` gitlink skips the parent pre-commit code gates.
The main-branch guard and commit-message hook still run. Source-submodule updates, mixed changes, and added,
deleted or replaced gitlink entries use the normal gates. Unstaged files do not affect this decision.

`deno task lint` now also runs the `exaix` plugin from `@exaix/lint-policy`, configured by
`packages/lint-policy/tests/fixtures/catalog_v1.json`; `EXAIX_LINT_RULES` selects a subset locally, and
the gate clears it so the pre-commit run always uses every enabled rule.

The `pre-push` hook is the last gate before code leaves your machine, and it runs in this
order: (1) regenerate `.copilot/manifest.json` — amends the current commit only if the
regenerated manifest substantively changed (a `generated_at` timestamp-only diff is
restored and skipped); (2) for each of `exaix-dev-docs` and `exaix-team`, if that
submodule's gitlink changed, verify the submodule has no uncommitted changes and a
configured upstream, then push it to its own remote _before_ the parent repo's commits
are sent — this ordering matters, because CI's `git submodule update` on the parent's new
HEAD would fail to resolve a submodule commit that only exists locally (`exaix-enterprise`
is deliberately excluded from this check: CI never fetches it); (3) a full `deno check`
across `packages/`, `apps/`, and `tests/` to catch type errors in ALL files (not just
`apps/daemon/main.ts`); (4) the `[security]`-filtered regression suite across `tests/`.
There is no "run only the tests
for your changed files" step — the type check and security suite always run in full. If
any step fails, the push (including either submodule push) is blocked.

`deno task test_all` runs the isolation-sensitive Batch 2 in worker containers by default
(see §2.3). It needs a reachable Docker daemon and falls back to the serial loop when
Docker is absent. The pre-push hook itself does not run the full suite.

**Submodule access:** `exaix-dev-docs`, `exaix-team` (Team-tier, BSL — backed by the
separate `exaix-team` repo), and `exaix-enterprise` are all private submodules. Cloning
the parent repo alone does not grant read access to any of them — a contributor needs a
separate, explicit access grant to each before `git submodule update --init` can populate
it (see `exaix-team/README.md` for the current access-grant policy on that one). `git
clone` without `--recurse-submodules` still works and gives you a full Solo-edition
checkout; the `exaix-dev-docs/`, `exaix-team/`, and `exaix-enterprise/` directories
simply stay empty until you have access and initialize them.

**Lint engine submodule (`unslop-ts`):** `unslop-ts` is public (MIT, HTTPS), and it is a workspace
member of the root `deno.json`. An empty `unslop-ts/` directory makes every `deno` command fail with
`Could not find config file for workspace member`, so a clone needs it: clone with
`--recurse-submodules`, or run `git submodule update --init unslop-ts`. On a fresh clone `deno task`
does not start yet, so use `deno run --no-config --allow-run --allow-read --allow-env
packages/lint-policy/src/tools/deploy_engine.ts --init`, which also runs the compatibility check. The `exaix-team/`
members are nested paths, so an empty `exaix-team/` only prints skip warnings.

To move the engine, run `deno task unslop-ts:deploy --ref=vX.Y.Z` (a release tag or a commit on
`origin/main`). The task refuses a dirty or unpublished ref and prints the incoming log. Read that log:
the task then asks for approval before it checks out the ref and runs the new engine's own tests and the
Exaix compatibility test on your machine. Without a terminal it stops, unless you pass `--yes`. The
permission flags of that test run stop accidents only. They are not a sandbox, because a test can start
`deno` or `git` and run any command. After the check the task stages the pointer. It never commits or
pushes: review the staged pointer and commit it yourself.
Move the `unslop-ts` pointer only through this task, because
the pre-push hook auto-pushes `exaix-dev-docs` and `exaix-team` but not `unslop-ts`. Push the `unslop-ts`
repository first, then this repository, or CI cannot resolve the recorded commit.

The engine's own gates (format, lint, type check, tests) run in the `unslop-ts` repository CI, and the
repository gates of this project skip the submodule. A dogfood job that lints the engine with its own rules
is planned as part of the cross-linter interop work.

| Hook         | Purpose                               |
| ------------ | ------------------------------------- |
| `pre-rebase` | Blocks rebase with dirty working tree |
| `commit-msg` | Structured commit message validation  |

The `pre-rebase` hook prevents data loss by blocking `git rebase` when the
working tree is dirty. Bypass: `HOOK_BYPASS_REBASE=1 git rebase <target>`

### 4.3 WIP Commits Before Dangerous Operations

Before running `git rebase`, `git pull --rebase`, or `git checkout`:

```bash
git add -A && git commit -m "WIP: save work before rebase"
git rebase origin/main
```

### 4.4 Agent Git State Check

AI agents **MUST** verify git state before multi-step operations:

```bash
git status --porcelain && git rev-parse --abbrev-ref HEAD
```

- If uncommitted changes exist: commit them first with a WIP commit
- If a rebase is in progress: complete or abort it before starting new work
- If on `main`: create a feature branch first

### 4.5 CI Bug Fix Workflow

When CI fails on a PR branch or on `main`:

**PR branch CI failure** — push fixes directly to the feature branch:

```bash
git checkout feature-branch
# fix the issue
git add -A && git commit -m "fix: resolve CI failure"
git push origin feature-branch
```

**Main branch CI failure** — create a hotfix branch:

```bash
git checkout main && git pull --rebase origin main
git checkout -b hotfix/ci-fix main
# fix the issue, verify locally
deno run -A scripts/ci.ts check
git add -A && git commit -m "fix: resolve CI failure in X"
git push origin hotfix/ci-fix
# Open PR, merge via review
```

The pre-commit hook allows **merge commits** on `main` (PR merges are unaffected).
Only direct commits are blocked.

**Emergency bypass** — only when main is broken and immediate fix needed:

```bash
git checkout main && git pull --rebase origin main
# fix the issue
git add -A && HOOK_BYPASS_MAIN=1 git commit -m "fix: emergency CI hotfix for X"
git push origin main
```

### 4.6 Squash Before Merging

Clean up WIP commits before merging to main:

```bash
git rebase -i origin/main
```

### 4.7 Feature Work in a Separate Worktree (with Submodules)

A second worktree lets you develop a feature in its own directory while
`main` (or any other branch) stays checked out, untouched, in the primary
one — useful for keeping a daemon running on a stable checkout while
iterating elsewhere, or for parallel work on two unrelated features.

#### Create the worktree

`git worktree add <path> <branch>` fails if `<branch>` is already checked
out somewhere else — a branch ref can only be the active checkout in one
worktree at a time, otherwise a commit in one worktree would silently
desync the other's index from the ref it thinks it's on. `main` is
normally checked out in the primary worktree, so add the new one detached
at its tip instead:

```bash
git worktree add --detach ~/git/exaix-feat main
```

**Commits on a detached HEAD have no ref keeping them alive** — switch
away and they become unreachable and eventually gc'd. Turn it into a real
branch before doing any work:

```bash
cd ~/git/exaix-feat
git switch -c feat/<name>
```

#### Submodules: link a worktree of the existing clone instead of re-cloning

`git submodule update --init` inside a new worktree namespaces the
submodule's git-dir correctly (`.git/worktrees/<name>/modules/<submodule>`
as of Git 2.36+), but it is still a **fully independent clone** — its own
object store, no `objects/info/alternates` back to the primary clone. That
costs a redundant network fetch and can hit auth friction the primary
clone doesn't have (this repo's `exaix-dev-docs` submodule is a real
example: `.gitmodules` records an `https://` URL, but only `ssh://` is
authenticated on most workstations, so a fresh `submodule update --init`
fails while the primary clone's manually-repointed `origin` works fine).

Link a worktree of the **existing** submodule clone instead. It shares the
object store, needs no network round-trip, and branches created in either
worktree are visible in the other immediately — worktrees of one repo
share the full ref/object database; only the index and working files
differ per worktree.

```bash
# if `submodule update --init` already made an independent clone, remove it first
git -C ~/git/exaix-feat submodule deinit -f exaix-dev-docs

# create the branch once in the canonical clone (does not touch its current checkout)
git -C ~/git/exaix/exaix-dev-docs branch feat/<name>-docs main

# link it as a worktree — shares objects, zero network cost
git -C ~/git/exaix/exaix-dev-docs worktree add ~/git/exaix-feat/exaix-dev-docs feat/<name>-docs
```

`git -C ~/git/exaix/exaix-dev-docs worktree list` now shows both
directories against the same repo.

#### Commit and push

Use the existing tooling, not raw `git add`/`git commit` — it applies
per-worktree automatically (hooks and gates are repo-level, not
worktree-level):

- Plan-doc step work: `scripts/commit_plan_step.ts` (see the
  `commit`/`submodule-workflow` skills — canonical source
  [`.copilot/skills/submodule-workflow/SKILL.md`](.copilot/skills/submodule-workflow/SKILL.md)).
  After a hook rejection, re-stage the fix and rerun with the same message. To change the
  message or a committed submodule, run `deno run -A scripts/commit_plan_step.ts --abort`
  first: it soft-resets the committed submodules, restores the staged pointers and removes
  the receipt. Before it commits, the script runs the Markdown path check on `.md` files
  staged in a code submodule.
- Ad-hoc doc/code changes: commit the submodule first, then the parent
  pointer bump, per the same skill.

A **brand-new branch has no upstream yet**, so the pre-push hook's
auto-push-the-submodule step (§4.2) cannot help on the first push of
each — push both manually once, submodule first:

```bash
git -C ~/git/exaix-feat/exaix-dev-docs push -u origin feat/<name>-docs
git -C ~/git/exaix-feat push -u origin feat/<name>
```

After that, plain `git push` works and the pre-push hook's submodule
safety check covers you.

#### Cleanup

```bash
git -C ~/git/exaix/exaix-dev-docs worktree remove ~/git/exaix-feat/exaix-dev-docs
git worktree remove ~/git/exaix-feat
git -C ~/git/exaix/exaix-dev-docs branch -d feat/<name>-docs   # after merge
git branch -d feat/<name>                                       # after merge
```

## 5. Pull Request Checklist

### 5.1 Commit Message Guidelines

All commits must use the Exaix structured format. The `commit-msg` hook (`deno task check:commit-msg`) validates every commit automatically.

**Mandatory schema:**

```text
<type>(<scope>): <subject>

what: <detailed explanation of what this commit does>
rationale: <why this change was made>
tests: <which tests were run and their outcome>
who: <agent or developer name>
impact: <ComponentName from ARCHITECTURE.md>: <details>
```

**Optional fields:** `conversation_id:`, `links:`, `prompt:`, `tool_audit:`, `model:`

**Rules:**

- Subject line: imperative mood, ≤72 characters
- Wrap all body text at 72 characters
- The component word before `:` in `impact:` must appear verbatim (case-insensitive) in `what:` — write `what:` first
- Use semicolons in `impact:` only to separate multiple `Component: detail` entries, never to append plain-text clauses

**Example:**

```text
feat(mcp): add tool result parity check

what: Added check-tool-result-parity script to MCP package that validates
  handler output schemas match TOOL_MANIFEST entries.
rationale: Prevents silent schema drift between handler implementations
  and the manifest causing runtime type mismatches.
tests: deno task test_all — 142/142 passed
who: Claude
impact: MCP: added parity validation script
```

**Preferred CLI invocation** (heredoc keeps the full body intact):

```bash
git commit -F - <<'EOF'
<type>(<scope>): <subject>

what: ...
rationale: ...
tests: ...
who: ...
impact: ...: ...
EOF
```

For full guidance — batching rules, branch safety, and validator trap details — read the commit skill:

Canonical source: [`.copilot/skills/commit/SKILL.md`](.copilot/skills/commit/SKILL.md)

Claude Code shorthand: `/commit`.

- [ ] All items in the [AGENTS.md Task Checklist](AGENTS.md#task-checklist) are satisfied.
- [ ] New configuration options added to `exa.config.sample.toml`.
- [ ] Zod schema updated in `packages/schemas/src/config.ts`.
- [ ] **Type Safety:** No `any`, no `unknown` as stored type, no `as any` casting (see `unslop-ts/docs/style_guide.md#strict-type-safety`).
- [ ] **Dependency Injection:** Injectable services expose an `IFoo` interface; constructors accept `IFoo`, not `Foo`; test mocks implement the full interface (see `docs/CODE_STYLE.md#di-and-interfaces`).
- [ ] **Environment Variables:** A new setting is a `configurable()` key, not a new environment variable; production overrides stay in the `EXA_LLM_*` family.
- [ ] **Test Variables:** Test-related env vars use `EXA_TEST_*` prefix and helper functions (`isTestMode()`, `isCIMode()`).
- [ ] Tests added for new configuration options.
- [ ] Documentation updated if behavior changes.

## 6. Architecture

For a comprehensive overview of the system architecture, component interactions, and code organization, please refer to [ARCHITECTURE.md](./ARCHITECTURE.md) in the project root. This document is the ground truth for understanding how Exaix works.
