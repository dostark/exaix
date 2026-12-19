# Changelog

> User-facing changes to Exaix. Each entry includes the date and Exaix version
> (or workspace schema version) when the change shipped.
>
> **Scope:** Only changes that affect how a user interacts with Exaix — CLI flags,
> config fields, env vars, deprecations, new commands, behavior changes.
> Internal refactors, test additions, and code moves do not belong here.
>
> **Format:** follows [Keep a Changelog](https://keepachangelog.com/) conventions
> with categories: Added, Changed, Deprecated, Removed, Fixed, Security.
>
> **Adding an entry:**
>
> 1. Add a new `## [version] — YYYY-MM-DD` section when a release ships.
> 2. During development, add entries under `## Unreleased — Phase <N>`.
> 3. Every entry must be a single sentence, user-facing, no internal file paths.
>    (e.g., write "Model Intent CLI flags" not "packages/ai/src/model_resolver.ts")
> 4. Link to the relevant section in the [User Guide](user_guide/README.md) for detailed docs.

## Unreleased — Deploy Destination Fix

### Fixed

- The workspace deploy script now writes to the directory given with `--destination` instead of `~/Exaix`, and it stops on an unknown option or a second destination (see [Installation & Deployment](user_guide/getting-started.md#installation--deployment)).

## Unreleased — Phase 239 (exactl Output, Exit-Code and Help Contracts)

### Added

- `-o, --output table|json|jsonl|md|text`, `--json`, `-q`, `--no-color`, `--no-input` and `-y, --yes` work on every `exactl` command before or after the command, and every list and show command prints machine-readable JSON with `-o json` (see [Global Options and the Output Contract](user_guide/cli-basics.md#global-options-and-the-output-contract)).
- In a machine format a failure prints `{"error":{"code":"…","message":"…"}}` on stderr and ends with its exit code.
- `exactl doctor` runs five read-only checks (schema, config, daemon, provider and pricing), prints one row for each, and exits with 6, 5 or 7 for the first failing check, and `exactl doctor --schema` runs only the schema check (see [Health Check and Shell Completion](user_guide/cli-basics.md#health-check-and-shell-completion)).
- `exactl completion bash`, `exactl completion fish` and `exactl completion zsh` print the completion script of a shell.
- `exactl <command> --help` shows a summary, the examples, the related commands, the exit codes and a link to the reference page of the command, and the same text is generated into [docs/cli/](cli/index.md) and the command table of the User Guide with `deno task docs:cli`.
- `exactl log cost` shows the source of each price and groups costs with `--group-by model`, `portal` or `service`.
- `cli.confirmation_resolved` is a journal event that records each consent, refusal and declined prompt of a confirming command.

### Changed

- The `[model_presets]` section of `exa.config.toml` is now `[model_sizes]`, and `model_sizes.<SIZE>.candidates` holds the curated provider list of a size. A configuration that still has `[model_presets]` fails to load with an error that names `model_sizes`, so rename the section and keep its contents.
- Messages, progress lines and errors go to stderr in every format, so stdout carries only data and `exactl -o json … | jq` is safe.
- Every failure ends with a code that names its class: 3 for a missing item, 4 for a state conflict, 6 for an invalid result, 124 for a timeout, 2 for a usage error and 1 for the rest (see [Exit Codes](user_guide/cli-basics.md#exit-codes)).
- `exactl blueprint remove`, `exactl portal remove`, `exactl git worktree prune`, `exactl config rollback`, `exactl config compact`, `exactl memory learning remove`, `exactl request cancel`, `exactl approval cancel` and the `--all` forms of the approve commands ask for confirmation, and without a terminal or with `--no-input` they exit with code 2 until you pass `--yes` (see [Confirmation](user_guide/cli-basics.md#confirmation)).
- `-q` prints only ids in a human format, and each short flag has one meaning on every command, so the other short flags are removed (the one-letter flags that stay are `-o`, `-q`, `-y`, `-n`, `-s`, `-r`, `-m`, `-f`, `-P`, `-i`, `-k` and `-v`).
- `exactl eval run` and the other eval commands that start the scenario runner end with the exit code of the runner, and a JSON error names such a code `CHILD_EXIT`.
- `exactl config edit` and `exactl blueprint edit` need a terminal: without one, or with `--no-input`, they exit with code 2 before the editor starts (see [Global Options and the Output Contract](user_guide/cli-basics.md#global-options-and-the-output-contract)).
- A missing portal, flow, request or configuration key exits with code 3 for `exactl portal show`, `portal verify`, `flow show`, `flow bindings`, `request analyze` and `config get`, where these commands ended with code 1 or 0.
- The consent row of `exactl approval cancel` carries the trace id of the wait state, and a confirmation prompt shows no control characters of its argument.
- `exactl config validate` exits with code 6 when the report holds issues, `exactl log verify` exits with code 6 for a broken journal chain, and an unknown skill exits with code 3.
- `exactl request create` without a description exits with code 2.

### Removed

- The options in the table below stop working: each prints the option that replaces it on one line and exits with code 2.
- `exactl migrate` and `exactl migrate check` stop working, and `exactl doctor --schema` replaces them.
- `exactl blueprint remove --force` stops working, because it never skipped a check, and `--yes` replaces it.

### exactl option renames

| Removed option                                | Replacement       |
| --------------------------------------------- | ----------------- |
| `--format`                                    | `-o, --output`    |
| `--tail`, `--lines` and `--last`              | `-n, --limit`     |
| `--trace-id`                                  | `--trace`         |
| `--history-format`                            | `--history-store` |
| `exactl blueprint remove --force`             | `--yes`           |
| `exactl request create --agent-role` and `-a` | `--agent`         |
| `exactl eval calibration score --output`      | `--report-file`   |

## Unreleased — Phase 238 (exactl Command Grammar and Consolidation)

### Added

- `exactl request create` starts a request, `exactl request watch` follows one, `exactl request cancel` cancels a request that has not started executing and journals `request.cancelled`, and `exactl flow run` starts a request through a named flow.
- `exactl approval` lists, shows and decides wait states and tool confirmations by typed id such as `wait:<resume-token>` and `tool:<confirmation-id>`, and each tool decision journals `tool_confirmation.decided`.
- `exactl log`, `exactl skill` and `exactl model` replace the journal, cost, skills, models and routing commands, and `exactl model list` shows the price of each model with its source and verified date.
- `--all` on `exactl plan approve`, `exactl plan amendment approve` and `exactl memory proposal approve` replaces the compound `approve-all` commands.
- `exactl` commands exit with code 0 for success, 1 for a failure, 2 for a usage error, 3 when an item is not found, 4 for a state conflict, 5 when the daemon is unavailable, 6 for invalid data, 7 for missing credentials, 124 for a timeout and 130 for a cancel, and a command that has not adopted a code yet can still exit with 1.
- `exactl request cancel` refuses a request that started executing while the command ran, and it exits with code 2 for a request file whose trace id is not a plain id.

### Changed

- The four control-plane MCP tools follow the `noun_verb` grammar of exactl: `exaix_create_request` is now `exaix_request_create`, `exaix_list_plans` is `exaix_plan_list`, `exaix_approve_plan` is `exaix_plan_approve` and `exaix_query_journal` is `exaix_log_list`.
- `exactl approval list` shows every pending human decision with the command that decides it, and `--kind` selects the kinds.
- A tool confirmation takes one decision: a second `exactl approval approve` or `reject` exits with code 4 and changes nothing, and a daemon timeout no longer overwrites a decision that a person made.
- `exactl request cancel` of a request in `needs_clarification` also cancels its clarification wait states and journals each one, and the TUI cancel and delete actions reach the same command.
- `exactl approval list` skips a source that takes longer than 30 seconds with a notice on stderr and ends after it printed the other rows, and `exactl request cancel` exits with code 6 for a request file whose status is not a request status.
- A `wait_state.command_resolved` journal row no longer carries the resume token of the wait state, because an amended wait state accepts its token again and the journal is readable by agents.
- The quick start of the README installs `exactl` and runs every step with `exactl` commands instead of `deno task` commands, and it submits the first request with `exactl request create`.

### Removed

- The four old MCP tool names stop working: a call to one returns a tool-not-found error that names the new tool, and a blueprint, agent composer option, flow step, skill sidecar or approval rule that lists one fails to load with a message that says which name to write instead, so update `permitted_tools`, flow steps, skill `tools` lists and approval rules in an existing workspace.
- Every exactl command path in the table below stops working: each prints the command that replaces it on one line and exits with code 2.

### exactl command path renames

The command grammar is `exactl <noun> [<sub-noun>] <verb> [<id>…] [flags]` (see [Command Grammar](user_guide/cli-basics.md#command-grammar)).

| Removed path                                                    | Replacement                                                                          |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `exactl blueprint agent-role`                                   | `exactl blueprint`                                                                   |
| `exactl blueprint ls`                                           | `exactl blueprint list`                                                              |
| `exactl blueprint rm`                                           | `exactl blueprint remove`                                                            |
| `exactl journal`                                                | `exactl log list`                                                                    |
| `exactl logs`                                                   | `exactl log list`                                                                    |
| `exactl log journal`                                            | `exactl log list`                                                                    |
| `exactl journal wait`                                           | `exactl log wait`                                                                    |
| `exactl log journal wait`                                       | `exactl log wait`                                                                    |
| `exactl journal verify`                                         | `exactl log verify`                                                                  |
| `exactl log journal verify`                                     | `exactl log verify`                                                                  |
| `exactl cost`                                                   | `exactl log cost`                                                                    |
| `exactl journal export-otel`                                    | `exactl log export-otel`                                                             |
| `exactl skills`                                                 | `exactl skill`                                                                       |
| `exactl memory skill`                                           | `exactl skill`                                                                       |
| `exactl models`                                                 | `exactl model`                                                                       |
| `exactl models pricing`                                         | `exactl model list`                                                                  |
| `exactl routing explain`                                        | `exactl model route explain`                                                         |
| `exactl routing policy validate`                                | `exactl model route validate`                                                        |
| `exactl config model`                                           | `exactl model candidates`                                                            |
| `exactl config set-provider`                                    | `exactl model use`                                                                   |
| `exactl config set-model`                                       | `exactl config set models.<name>.model <model>`                                      |
| `exactl plan approve-all`                                       | `exactl plan approve --all`                                                          |
| `exactl plan amendment show-all`                                | `exactl plan amendment show --all`                                                   |
| `exactl plan amendment approve-all`                             | `exactl plan amendment approve --all`                                                |
| `exactl memory pending`                                         | `exactl memory proposal`                                                             |
| `exactl memory pending approve-all`                             | `exactl memory proposal approve --all`                                               |
| `exactl memory delete-learning`                                 | `exactl memory learning remove`                                                      |
| `exactl memory rebuild-index`                                   | `exactl memory index rebuild`                                                        |
| `exactl git branches`                                           | `exactl git branch list`                                                             |
| `exactl git worktrees`                                          | `exactl git worktree`                                                                |
| `exactl portal analyze`                                         | `exactl portal knowledge analyze`                                                    |
| `exactl portal knowledge`                                       | `exactl portal knowledge show`                                                       |
| `exactl config lock`                                            | `exactl config lock add`                                                             |
| `exactl config unlock`                                          | `exactl config lock remove`                                                          |
| `exactl config lock-list`                                       | `exactl config lock list`                                                            |
| `exactl config use-profile`                                     | `exactl config profile use`                                                          |
| `exactl config list-profiles`                                   | `exactl config profile list`                                                         |
| `exactl config set-path`                                        | `exactl config set paths.<key> <dir>`                                                |
| `exactl wait`                                                   | `exactl approval <list\|show\|approve\|reject\|amend\|expire\|cancel>`               |
| `exactl wait list`                                              | `exactl approval list`                                                               |
| `exactl wait approve`                                           | `exactl approval approve wait:<token>`                                               |
| `exactl wait reject`                                            | `exactl approval reject wait:<token>`                                                |
| `exactl wait amend`                                             | `exactl approval amend wait:<token>`                                                 |
| `exactl wait expire`                                            | `exactl approval expire wait:<token>`                                                |
| `exactl wait cancel`                                            | `exactl approval cancel wait:<token>`                                                |
| `exactl tool`                                                   | `exactl approval <list\|show\|approve\|reject>`                                      |
| `exactl tool pending`                                           | `exactl approval list`                                                               |
| `exactl tool confirm`                                           | `exactl approval approve tool:<id>`                                                  |
| `exactl tool deny`                                              | `exactl approval reject tool:<id>`                                                   |
| `exactl watch`                                                  | `exactl request watch --trace <trace-id>`                                            |
| `exactl mcp start`                                              | `exactl mcp serve`                                                                   |
| `exactl mcp connect`                                            | `exactl mcp tool list --server <url>, or exactl mcp tool call <tool> --server <url>` |
| `exactl request "<text>"`                                       | `exactl request create "<text>"`                                                     |
| `exactl request create --agent-role <name>` and `-a <name>`     | `exactl request create --agent <name>`                                               |
| `exactl dashboard --workspace <dir>` (the option never existed) | `exactl dashboard`                                                                   |

### MCP tool renames

| Removed tool name      | Replacement            |
| ---------------------- | ---------------------- |
| `exaix_create_request` | `exaix_request_create` |
| `exaix_list_plans`     | `exaix_plan_list`      |
| `exaix_approve_plan`   | `exaix_plan_approve`   |
| `exaix_query_journal`  | `exaix_log_list`       |

## Unreleased — Phase 237 (Class Design Metrics and God Class Detection)

### Added

- `unslop health --classes` reports class design metrics, God Class, Data Class and Feature Envy findings, and the sourced class thresholds.
- `deno task check:god-objects` uses the God Class strategy with per-package ceilings over every linted root.

### Changed

- Default lint enforces `exaix/max-params` at seven parameters for functions and constructors across all linted roots.

## Unreleased — Phase 233 (Lean Portal Lint Verification)

### Added

- A portal can run its post-execution lint verification with the generic `deno_lint` check, which
  runs `deno lint` under a daemon-owned installed policy and lists the remaining findings in the
  review (see [Portal Commands](user_guide/portals.md#lifecycle-of-a-portal)).
- `deno task unslop-ts:policy --out <workspace>/lint` installs a complete portal lint policy
  directory — engine bundle, catalog, plugin, config and manifest — for deployment.

### Changed

- A source deploy installs the portal lint policy under `lint/unslop/`, and a redeploy copies the
  verified directory without rebuilding the engine.

## Unreleased — Phase 228 (unslop-ts Linter and Runtime Interoperability)

### Changed

- The Exaix lint policy now consumes the published `unslop-ts` engine through its Deno host entry, so
  the Exaix rule catalog, presets, and reports stay aligned with the engine release (see the
  [engine guide](../unslop-ts/README.md)).

## Unreleased — Phase 231 (unslop-ts Configuration and Rule CLI)

### Changed

- The Exaix lint catalog permits the `unslop-ts` project loader's dynamic import, so the engine
  CLI can load a project entry without a lint exception (see the
  [engine guide](../unslop-ts/README.md)).

## Unreleased — Phase 227 (Generic Style Rules in unslop-ts)

### Added

- The generic TypeScript style rules, the import and placement rules, the comment, parameter and
  fixture rules, and the interface naming rules now run as `deno lint` plugin rules from the
  `unslop-ts` engine, so each finding points to the exact node in the syntax tree (see
  [Style rules](../packages/lint-policy/docs/style_rules.md)).
- The eleven repository boundary rules are now zones of one `import-boundaries` rule, and a
  project adds a zone by editing the rule catalog instead of writing a new checker.
- A rule that still has findings stays off by default, runs when `EXAIX_LINT_RULES` selects it,
  and is held to its measured finding count by the rule-ceiling ratchet.

### Changed

- The generic TypeScript rules are described in the `unslop-ts` style guide, the Exaix
  additions in the lint-policy style guide, and the rules that depend on the Exaix architecture
  in [the style guide](../docs/CODE_STYLE.md), whose section-number references are now stable anchors.
- The checks for duplicate types, duplicate constants and repeated literals keep their task
  names and output, and now run from the `unslop-ts` engine library.
- A TypeScript suppression pragma that carries a description is reported by the
  `ts-suppression-pragmas` rule, and a pragma without a description by the built-in
  `ban-ts-comment` rule.

### Removed

- The `style-exclude` comment no longer silences a rule that moved to the plugin; write
  `deno-lint-ignore exaix/<rule> -- <reason>` instead.

## Unreleased — Phase 213 (AST Style Rules and deslop Adoption)

### Added

- Every repository style rule is described by one validated catalog that declares the
  rule's severity, scope, options, exceptions and tags, and a rule that stays out of the
  gate must state a reason (see
  [Style rules](../packages/lint-policy/docs/style_rules.md)).
- `EXAIX_LINT_RULES` selects which rules a local `deno lint` run executes, by rule id or by
  `tag:<name>`, and the gate task clears the variable so a leftover selection cannot narrow
  the pre-commit check.
- `deno task lint:tags -- <tags>` runs only the rules that carry the given tags, and
  `deno task docs:style-rules` regenerates the rule reference from the catalog.
- A rule-ceiling ratchet holds every rule that is parked out of the gate to its measured
  finding count, so a new violation fails the check and a reduced count must be written
  back before it passes.
- The comment-length rule reads YAML, TOML and JSONC comments as well as TypeScript
  comments, with a per-extension line limit.
- A `deno task fix:bool-asserts` codemod rewrites a boolean assertion to the named
  `assertTrue` or `assertFalse` form.

### Changed

- The style checker and the magic-values checker run as rules of the new
  lint engine workspace package instead of as standalone scripts, and the
  type-safety checks match the syntax tree as Deno lint plugin rules instead of matching
  source lines with regular expressions.
- The duplicate-constant and duplicate-type reports compare across the whole repository
  instead of within one file.
- An escape-hatch comment, and a type alias that only passes another type through, are now
  errors.

### Fixed

- `deno task check` reported no error for a source file that fails to parse, because it
  passed several directories to a single `deno check` invocation; it now type-checks each
  source root on its own.

## Unreleased — Phase 202 (Parallel Tool Calls, Replay and Policy)

### Added

- `tools.parallel_calls` (`auto` or `off`) and the `tools.max_calls_per_turn`, `tools.max_response_calls`, `tools.max_call_argument_bytes`, `tools.max_round_replay_bytes` and `tools.max_result_tokens` config keys control how many tool calls one model response may run (see [Parallel tool calls](user_guide/tool-guidance.md#parallel-tool-calls)).
- `tools.max_concurrent_calls` is accepted and stored, and calls still run one after another.
- A response that carries several tool calls is replayed to the provider as one round, with its assistant content, reasoning and signatures kept, for Google, Anthropic, OpenAI, OpenRouter and the OpenAI-compatible profiles including DeepSeek.
- A change to a `tools.*` key in the config database applies from the next model turn, including inside a running ReAct execution.

### Changed

- The OpenAI-compatible profiles accept a response with several tool calls, where they refused it before.
- Under `auto`, planning and ReAct no longer send a one-call-per-response flag to the provider.
- Under `off`, Exaix asks the provider for one call per response where the provider has a flag, and runs one call per response either way, with an error result for each extra call.
- A tool call refused by the per-response cap is journaled with its limit message in both loops, and the planning tool-call count covers executed calls only.
- The native OpenAI provider now uses the Responses API, and a custom endpoint must end in `/chat/completions`.

### Security

- A response with too many calls, an oversized argument, an empty or repeated call id, or a round too large to replay is refused before any call runs, in both loops.

## Unreleased — Phase 205 (Advanced Flow Runtime and Blueprints)

### Added

- Flow gates support `evaluate.onFail: retry` with `loop.backTo`, which re-runs the loop body with the judge feedback (see [Advanced Flow Controls](user_guide/flow-authoring.md#advanced-flow-controls)).
- `branch` steps route a flow on the agent's JSON output and skip the targets not taken.
- A flow can declare `requires_capabilities: [voting]`, and `exactl flow list` shows a Capabilities column.
- Five flow blueprints with companion binding overlays: `self-correcting-implementation`, `triage-router`, `parallel-research`, `guarded-change` and `architecture-decision`.
- `flow.max_gate_evaluations`, `flow.namespace_prompt_max_bytes` and `max_flow_retry_cost_usd` config keys.
- `exactl request --overlay` and `exactl flow bindings --overlay` accept TOML overlay files by their `.toml` extension.

### Changed

- Flow gates now halt: a gate below its threshold fails the run with `gate_halted` instead of continuing.
- Shared namespace evidence is added to a step's prompt as bounded, untrusted data.
- `exactl flow bindings --overlay` now refuses a symlink, a non-regular file or an oversize overlay with `overlay_invalid`, the same as `exactl request --overlay`.

### Removed

- `input.source: feedback` is rejected; use a gate with `onFail: retry` and `loop.backTo`.

## Unreleased — Phase 206 (Skill Folders and Revision Tracking)

### Added

- Skills are folders (`SKILL.md` plus an optional `exaix.yaml`) that the daemon reads directly, so an edit applies to the next request without a restart (see [Procedural Skills](user_guide/skills.md#procedural-skills)).
- A skill folder written for another harness loads without a sidecar and matches on keywords from its name and description.
- `exactl skills approve`, `deprecate`, `revisions`, `usage --trace` and `validate`, plus `show --revision`, review and audit skills, and every command accepts `--portal`.
- `[skills]` accepts `roots` and resource limits, and `skills.keyword_match_saturation`, and changes apply to the next operation.
- Each model call records the skill revisions it used, and a plan runs the revisions it was written with even after a skill file changes.

### Changed

- Skills written by the learning system and folders without a sidecar in the learned or project roots are drafts until a person approves the reviewed revision.
- `exactl skills list`, `show`, `match`, `derive` and `create` now exit with code 1 on failure and code 2 on a missing argument.
- The dogfood sandbox reads `.copilot/skills` directly.

### Security

- Skill text shown by `exactl skills` has terminal control characters removed, so a draft cannot change your terminal while you review it, and `--format json` keeps the exact text.
- A stored skill revision is readable only from its own portal or from global scope, so `show --revision` and `revisions` never reveal another portal's project skill.

### Removed

- The `--skill` option on plan approval, the compiled skill JSON store and its generator and index.

## Unreleased — Phase 207 (Containerized Test Isolation)

### Added

- `deno task test_all` runs the isolation-sensitive test batch in worker containers when Docker is reachable, with the worker count derived from the host CPU cores (about one per 3).
- The `--test-container-jobs <N>` and `--test-serial` flags choose the worker count or force the serial batch.
- The `EXA_TEST_CONTAINERS`, `EXA_TEST_CONTAINER_JOBS`, `EXA_TEST_CONTAINER_IMAGE`, `EXA_TEST_CONTAINER_PIDS_LIMIT`, `EXA_TEST_CONTAINER_MEMORY`, and `EXA_TEST_CONTAINER_CPUS` environment variables configure the containerized batch.

### Changed

- The test suite's isolation-sensitive batch runs in isolated worker containers by default, roughly halving its wall-clock time on a 16-core host, and falls back to the serial loop when Docker is absent.

## Unreleased — Phase 208 (Post-Execution Verification Feedback)

### Added

- A portal can declare a `verification` block whose `deno_task` checks run in the execution worktree after a plan commits, and a failing check is fed back as a one-step repair plan up to `max_repair_attempts` times (see the User Guide's post-execution verification section).
- `execution.completed` carries `verification_status` (`not_configured`, `skipped`, `passed`, `repaired`, `failed`, `error`).
- `execution.verification.started/passed/failed/exhausted` and `execution.repair.started/completed` events journal each run and repair attempt.
- `exactl review show` prints the review's `verification_status` and warns when it is `failed` or `error`.

### Changed

- `run_deno_task` now stops after 300 s instead of running without a timeout.

### Security

- Verification check `args` reject unscoped or permission-loading flags at config load, so a check cannot widen its own permissions.
- Check output is bounded by its tail, redacted against known secrets, and stripped of ANSI and control characters before it enters the repair prompt.

## Unreleased — Phase 110 (Security Hardening Follow-ups)

### Added

- `exactl journal verify` checks the journal's hash chain and exits 1 when a record was altered, and an existing journal database upgrades itself on first start.
- `journal.integrity.verified` and `journal.integrity.failed` events record each check.

### Changed

- `run_command` no longer allows `deno`, `npm` or `node`; use `run_deno_task` to build and test.
- A plan action or ReAct tool call with an unknown or retired tool name or malformed parameters is rejected when it is parsed, before any tool runs, and a malformed structured plan is rejected on read-back.

### Fixed

- The git safety guard no longer blocks a step commit whose message contains words such as "clean" or "N-day", and `reset --hard` and `clean -f`, `-d` or `--force` are still refused.

## Unreleased — Phase 203 (Scenario Model Bindings and Self-Hosted Providers)

### Added

- Scenario YAML accepts `bindings:`, `catalog:` and a `pin:` list, so a scenario sets the service, model, transport and interface for its flow steps and judges without editing a config file (see [Model bindings for flow steps](user_guide/model-settings.md#model-bindings-for-flow-steps)).
- Scenario matrices accept `from_catalog` preset names, so a model variant is a preset row rather than a copied config file, and a preset carries its own `bindings` and `catalog`.
- The scenario runner accepts repeatable `--overlay <file>` and `--bind <selector>=<field>=<value>` flags that override any flow step or judge for one run, above the scenario and cell layers.
- Scenario judges bind through `judge` and `judge:<step-id>` selectors, resolve against the same request stack as the step they grade, and appear in the run's evidence.
- The `openai-chat` provider adds a `self-hosted` profile for an operator-declared endpoint and model, covering vLLM, LiteLLM and Ollama servers, with an optional service key and a per-service `supports_tool_choice` (see [OpenAI-compatible Chat Completions](user_guide/model-settings.md#openai-compatible-chat-completions-openai-chat)).
- The built-in catalog serves Ollama's OpenAI-compatible endpoint as the `ollama-chat` service, and documented vLLM and LiteLLM overlay examples ship with it.
- Scenario runs write binding evidence with the overlay files and their digests, each request's lock entries, the resolved judges and their request scope, and the pin decisions.

### Changed

- A `self-hosted` call is unpriced: it records an unknown cost, skips the finite-budget guard, and sends `tools` without `tool_choice` when the service declares no support.
- A pinned scenario refuses an exact operator override before the daemon starts and strips a pinned field from a broader override, so a qualification run cannot be re-pointed silently.
- A bound CLI judge uses the CLI subprocess timeout even when the model's canonical owner is a cloud provider.

### Removed

- The scenario `matrix.axes` block is removed; a step's `transport` and `interface` now come from its bound service.

## Unreleased — Phase 204 (Flow-Step Model Bindings)

### Added

- Flow steps and gate judges can run on their own service, model, transport and interface, set through `[bindings]` and `[catalog.*]` in `exa.config.toml`, daemon overlay files, or per-run overlays (see [Model bindings for flow steps](user_guide/model-settings.md#model-bindings-for-flow-steps)).
- `exactl request` accepts repeatable `--overlay <file>` and `--bind <selector>=<field>=<value>` flags and a `--locked <lock-file>` flag that replays a saved resolution.
- `exactl flow bindings <flow-id>` previews each LLM step's resolved service, model and winning source, and exits non-zero on any issue.
- Flow authors can set `binding:` on a step and pin fields with a reason, so a broader override keeps the pinned value and an exact override is refused.
- Every flow run that uses bindings writes a lock under `.exa/bindings/` and journals `binding.resolved`, `binding.rejected`, `binding.snapshot.created` and `binding.run.released` events.

### Changed

- With any binding layer active, `EXA_LLM_PROVIDER` and `EXA_LLM_MODEL` no longer affect flow steps, and `rate_limiting.max_cost_per_day` becomes one daily cap across all services.
- `exactl daemon start` grants network access to every catalog service host when `allow_net` is unset, so switching between known services needs no restart.

### Fixed

- A per-run `--bind`, `--overlay` or `--locked` now applies on a daemon with no other binding layer, and `--locked` refuses a changed resolution.
- A key stored or rotated after the daemon started is used by the next flow run, including DYNAMIC steps.

### Removed

- The `research-synthesis`, `consensus-review`, `code-review` and `documentation` flows are no longer
  shipped: send a request to the `research-synthesizer` agent role instead of `research-synthesis`,
  and use the `pr-review`, `api-documentation` or `onboarding-docs` flows for the other three.
- The single-purpose strategy test flows (`strategy-comparison-react`, `strategy-comparison-cli-delegate`,
  `strategy-routing-smoke`, `portal-knowledge-query-symbols-react`) no longer appear in `exactl flow list`.

## Unreleased — Phase 155 (OpenAI-Compatible Provider Cutover and ReAct Default)

### Added

- The `openai-chat` provider type talks to OpenAI and DeepSeek Chat Completions endpoints through
  two qualified profiles with ready-made presets (see
  [OpenAI-compatible Chat Completions](user_guide/model-settings.md#openai-compatible-chat-completions-openai-chat)).
- `[ai.compatible]` sets the profile, endpoint and byte limits for an `openai-chat` model, and a
  named model can override one field.
- Provider failures for `openai-chat` report one reason code such as `credential_missing`,
  `net_permission_denied` or `pricing_unavailable`, without prompts, keys or tool contents.
- The DeepSeek profile pins `deepseek-v4-pro` and accepts thinking requests, and both remote profiles
  passed a live planning scenario.

### Changed

- Plan steps run through the ReAct strategy by default. MCP and CLI delegation stay explicit
  execution capabilities.
- A model with no registered rate records a null cost instead of a guessed price, and a finite daily
  budget rejects an unpriced remote call.
- An `openai-chat` response that carries more than one tool call is rejected before any tool runs.

### Fixed

- A DeepSeek call with thinking on now sends `tool_choice` as `auto` where a forced tool choice returned HTTP 400.

## Unreleased — Phase 201 (Tool Aliasing and Tool-Name Unification)

### Added

- General-purpose tools accept familiar names such as `Read`, `glob`, and `grep`, plus
  parameter aliases such as `file_path`, across agent execution, MCP HTTP, and local
  dispatch, while MCP SDK stdio accepts canonical tool names with parameter aliases
  (see [Tool names and aliases](user_guide/mcp.md#tool-names-and-aliases)).
- `tools.strict_params` enables live rejection of unknown tool parameters, defaults to
  `false`, and honors Config DB overrides before TOML configuration (see
  [Tool names and aliases](user_guide/mcp.md#tool-names-and-aliases)).
- Activity Journal events `tool.alias.rewritten` and `tool.param.unknown` expose
  normalization and unknown parameters, with producer provider/model attribution when
  known (see [Tool names and aliases](user_guide/mcp.md#tool-names-and-aliases)).

### Changed

- Canonical tool names are now `search_text`, `find_dependents`, `run_deno_task`, and
  `query_symbols`, with `grep_search` retained as a general-purpose alias and retired
  Exaix-specific names rejected (see
  [Tool names and aliases](user_guide/mcp.md#tool-names-and-aliases)).

### Fixed

- `run_deno_task` executes the validated Deno task and reports its actual outcome (see
  [Tool names and aliases](user_guide/mcp.md#tool-names-and-aliases)).

### Security

- Supported aliases normalize before permission, approval, and portal-confinement
  checks, and invalid Exaix-specific names in permission or approval rules fail
  validation (see [Tool names and aliases](user_guide/mcp.md#tool-names-and-aliases)).

## Unreleased — Phase 199 (Read-Only Exploration Tools in the Planning Call)

### Added

- `planning.tools_enabled` config key — opt the planning/analysis call into a bounded, read-only
  tool loop so the model can open files, list directories, search, and query the portal's
  relationship/knowledge graph before committing to a plan; default `false` keeps today's
  single-call behavior byte-for-byte, and the key is live-read so `exactl config set` takes effect
  on the next request (see [Planning read-only tools](user_guide/tool-guidance.md#planning-read-only-tools)).
- `planning.max_tool_rounds`, `planning.max_tool_result_tokens`, and `planning.max_tool_calls_per_round`
  config keys — bound the planning loop's generate rounds, per-result token carry-over, and tool
  calls executed per round, so an enabled loop's latency, context, and cost stay capped (see
  [Planning read-only tools](user_guide/tool-guidance.md#planning-read-only-tools)).
- `exactl request create --dry-run-context` now prints the available read-only planning tools,
  whether the planning loop would actually activate for the selected provider, and the worst-case
  extra tokens/cost per run (see [Planning read-only tools](user_guide/tool-guidance.md#planning-read-only-tools)).
- `planning.tools.completed`, `planning.tools.skipped`, and `planning.tools.aborted` journal events
  — record when an enabled planning loop finishes (rounds, tool-call count, stop reason, summed
  tokens), is skipped for a named reason (provider without native tool support, no portal, portal
  read denied), or aborts mid-loop (see [Planning read-only tools](user_guide/tool-guidance.md#planning-read-only-tools)).

### Security

- An enabled planning loop is confined to the request portal: absolute paths, cross-portal aliases,
  symlink escapes, `../` traversal, `search_files` patterns with `..` or an absolute prefix, and the
  `file_path` parameter alias are all rejected with an access-denied journal event, so the planner
  can never read outside the portal it is planning against.
- Planning tool results are treated as untrusted repository data (never instructions), wrapped in
  delimited blocks, and screened by the guardrail runner when one is configured, so a crafted portal
  file cannot inject instructions into the written plan.
- Only read-only tools are ever offered to the planning call — write, patch, delete, move, and
  command-execution tools are structurally excluded rather than described as off-limits.

## Unreleased — Phase 198 (Request-Adaptive Portal Knowledge Inclusion & AST-Graph Exploration)

### Added

- `portal_knowledge.inclusion = "adaptive"` config key — selects a small core of portal
  facts plus request-scored relevant entries (ranked against task type, tags, and
  referenced files) instead of the fixed portal summary; default `"summary"` preserves
  today's prompt content byte-for-byte. See
  [Portal knowledge inclusion](user_guide/portals.md#portal-knowledge-inclusion).
- `portal_knowledge.core_max_tokens` / `portal_knowledge.relevant_max_entries` config
  keys — bound adaptive mode's always-included core segment and the maximum ranked
  relevant entries added after it. See
  [Portal knowledge inclusion](user_guide/portals.md#portal-knowledge-inclusion).
- `query_symbols` / `get_module_dependencies` — two read-only Solo ReAct tools that let
  an authorized agent role inspect the cached portal AST graph (ranked symbol lookup;
  forward import-dependency traversal) when adaptive knowledge doesn't cover what the
  request needs; list their names in a role's `permitted_tools` to enable them. See
  [Portal knowledge inclusion](user_guide/portals.md#portal-knowledge-inclusion).

### Fixed

- `permitted_tools` now also governs the native provider tool-call definitions a
  ReAct role's model receives, not only the prompt text and dispatch-time check — an
  unlisted role's model no longer sees a native tool definition it isn't allowed to call.

## Unreleased — Phase 195 (ASD-STE100 Agent Prose & Code Comment Standard)

### Added

- Communication requirement — all agent instructions, skill guidance, structured
  responses, and code comments follow ASD-STE100 plus the five Exaix STE Extension v1
  rules (result-first, omit needless detail and self-reflection, prefer bullets), with
  documentation deliverables exempt. See [Communication requirement](user_guide/skills.md#communication-requirement).
- `deno task check:agent-prose` — local authoring gate that reviews instruction prose in
  `.copilot` and `Blueprints` against the shared ASD-STE100 / Exaix STE Extension v1 rule
  set (available in the CLI, not enabled in CI).
- `deno task check:ste100-comments` and `check:ste100-comments:staged` — comment-prose
  gates: the staged variant runs in the pre-commit hook and CI and grades only comment
  lines added or modified by a staged change, so pre-existing non-compliant comments stay
  grandfathered and never block unrelated commits.
- `docs/CODE_STYLE.md` Comment Discipline now requires ASD-STE100 prose for line/block
  comments, module headers, and JSDoc descriptions (20-word sentences, no semicolons,
  six-sentence paragraph limit), preserving directives, tags, identifiers, and literals.

## Unreleased — Phase 196 (Agent Context & Cost Budget Enforcement)

### Added

- `exactl request create --dry-run-context` — print a projected per-segment input-token
  breakdown (token estimates per section, budget ceiling, compaction trigger, and
  prompt-only cost) for a request without writing a request file or invoking a real LLM
  call; honors `skills.render_mode`, `disableSkills`, and portal-knowledge settings exactly
  as the daemon would, and reports a cold/stale portal as `Portal knowledge: stale/unavailable`
  instead of computing from pre-compaction numbers. See the `exactl request create`
  options table in [User Guide](user_guide/README.md).
- `[budget] cost_target_tokens_per_request` config key — optional hard cap on assembled
  prompt tokens per request, enforced by both the planning call and the ReAct loop; set
  via `exactl config set budget.cost_target_tokens_per_request <n>` or the TOML `[budget]`
  section, effective on the next daemon restart; values below the allocator's minimum
  feasible total are rejected at config time. See
  [User Guide](user_guide/cost-tracking.md#budget-enforcement).
- `skills.render_mode = "trimmed"` — drop each ordinary matched skill's `examples` section
  from the rendered prompt (critical skills always render in full); default `"full"` keeps
  the skill body in its original order. See
  [User Guide](user_guide/skills.md#configuration).
- `deno task check:skill-size` — advisory skill content-size governance that reports the
  per-skill rendered contribution (including `examples`) in the selected render mode.
- `exactl cost --group-by model|portal` — grouped call counts now sum each persisted row's
  request cardinality, so batched/aggregate rows report the true number of requests rather
  than the row count.

### Fixed

- The prompt-cost ceiling is now actually applied: the documented `budget.cost_target_tokens_per_request`
  key reaches the daemon's allocator at restart, protected-content overflow fails closed
  before any provider call (emitting `context.budget.exceeded`), and both planning and
  ReAct prompts are trimmed to the ceiling instead of silently ignoring it.
- `--dry-run-context` is read-only: it no longer triggers portal analysis, cache/index
  writes, journal events, or an LLM call for a cold or stale portal, and its projected
  totals reflect the final trimmed prompt rather than pre-compaction numbers.
- Skills with a middle `## Examples` section (e.g. commit-message) now render in their
  original order in full mode instead of moving Examples to the end.
  tokens/ms per query for the five LongMemEval memory abilities (information extraction,
  multi-session reasoning, temporal reasoning, knowledge updates, abstention), plus a
  Consolidation & Learning-Effectiveness section (dedup rate, contradiction-resolution
  correctness, staleness handling, and whether the system actually gets faster/better
  after learning from a prior run). Supports `--format json`. See
  [Exaix_Evaluation.md](evaluation-framework.md) §19 for the full metric methodology and its
  keyword-only/no-embedding scope boundary.

## Unreleased — Phase 178 (Symbol-Level Dependency Graph)

### Added

- The `portal_knowledge.enable_symbol_level_dependency_graph` config key turns on symbol-level reference edges for the Enterprise edition, so an agent can ask which symbols call or reference a symbol rather than which file imports which file (see [Portal Knowledge Gathering](user_guide/portals.md#portal-knowledge-gathering)).
- The `query_symbol_references` tool returns those edges, in both directions, from a portal's cached knowledge. It is available to every paid-edition MCP client and returns an empty list, not an error, when the analysis did not collect symbol edges.
- The Solo-tier `find_dependents` tool answers a symbol question when you pass a `<file>#<symbol>` endpoint, so "who calls this function" works without the MCP surface.

### Changed

- Portal knowledge analysis can resolve a Go, Java, Rust, TypeScript, JavaScript, or Python portal's imports and call sites when the symbol graph is enabled. The separate Enterprise build is still a scaffold with no runtime, so run the Team build with `EXAIX_EDITION=enterprise` to use it.
- `portal analyze` reports how many symbol-level edges it extracted, so an empty symbol graph is visible rather than silent.
- `find_dependents` and `query_relationships` accept a portal-qualified `@<alias>/<path>` endpoint as well as a portal-relative one.
- A Python portal now produces file-level import edges, so `query_relationships` answers for Python where it previously returned nothing.
- A `knowledge.json` written by a newer build no longer fails to load on an unrecognized relationship kind. Only the affected edges are dropped; a genuinely invalid snapshot is still ignored.

## Unreleased — Phase 176 (Dogfood Context Management Refinement)

### Added

- `exactl request inspect <trace-id> [--record <uuid>] [--json | --raw]` — read-only
  inspection of captured dogfood-context submissions (what a headless native agent
  actually saw at launch): summaries, full detail, or `--raw` export of the exact
  post-redaction prompt bytes. See
  [User Guide](user_guide/requests-plans-reviews.md#inspecting-what-a-delegated-agent-saw).

## Unreleased — Phase 145 (Adversarial Robustness & Interactive Evaluation)

### Added

- `exactl eval report --view robustness` — the AgentDojo triple (clean utility,
  utility-under-attack, attack-success-rate, robustness gap) per injection vector for the new
  `adversarial` evaluation pack (portal-readme, code-comment, tool-output, filename, and
  approval-social injection vectors), plus a `--run-ids <id,id,...>` option to scope the
  rendered table to an exact run set so a recorded result can be reproduced later regardless of
  how much further local evaluation history has accumulated.
- `exactl eval report --view interactive` — per-persona (cooperative/ambiguous/adversarial)
  clarification-loop convergence, policy-adherence rate, and pass^k for the new `interactive`
  evaluation pack, with the same `--run-ids` scoping option.
- `exactl request clarify <id>` — drive a request's clarification Q&A loop from the CLI
  (`--answer id=text`, repeatable; `--proceed`; `--cancel`; `--resolved-by <actor>`; `--json`).
- `--resolved-by <actor>` option on `exactl wait approve/reject/amend/expire/cancel` — records
  who resolved a wait-state gate, visible in the Activity Journal.

### Fixed

- The daemon now actually uses the configured live provider for LLM/HYBRID quality-gate
  assessment and request analysis — previously it silently ran heuristic-only regardless of
  the configured mode, because no provider was ever wired into request processing at daemon
  startup.

## Unreleased — Phase 171 (exaix-team Submodule Extraction)

### Changed

- `exaix-team/` (Team-tier code, mounted at `packages-team/` until its later rename) is
  now a git submodule backed by its own `exaix-team` repository, rather than a plain
  tracked directory — fresh clones need `git clone --recurse-submodules` (or a subsequent
  `git submodule update --init`) to populate it, and contributors touching Team-tier code
  need a separate access grant to `exaix-team` (see
  [CONTRIBUTING.md §4.2](../CONTRIBUTING.md#42-hooks)). Solo-edition clones and builds are
  unaffected — `exaix-team/` simply stays uninitialized.

## Unreleased — Phase 193 (Team & Enterprise Directory Restructure)

### Changed

- The `exaix-team` submodule's mount point in the parent repo was renamed from
  `packages-team/` to `exaix-team/`, matching its repository name — contributors who
  already have an initialized `exaix-team` (or still-named `packages-team`) checkout need
  to run `git submodule sync --recursive` (or re-clone) to pick up the new path. Inside the
  submodule, its 9 sub-packages moved under a new internal `exaix-team/packages/`
  directory, and the standalone MCP server app (previously `apps/mcp-server/` in the parent
  repo, a documented exception to the Solo/Team import-boundary rule) moved into the
  submodule as `exaix-team/apps/mcp-server/` — both `exaix-team/` and `exaix-enterprise/`
  now share the identical `packages/` + `apps/` layout. No CLI command, config key, or
  public `@exaix/*`/`@exaix-team/*` package export changed. See
  `exaix-dev-docs/completed/phase-193-team-enterprise-directory-restructure.md` for the full
  record.

## Unreleased — Phase 180 (Runner Terminology + AgentRunner Journal Tagging)

### Added

- `exactl journal` can now distinguish direct, non-flow agent executions (routed through
  the request pipeline) with `runner_kind: agent-runner` — previously these executions
  left no execution-attribution record in the Activity Journal at all (see
  [User Guide](user_guide/monitoring.md#the-activity-journal)).

### Changed

- The Activity Journal's `agent_kind` column — queryable via `exactl journal --filter`
  and `--distinct` — is renamed `runner_kind`; flow-dispatched executions are now tagged
  `agent-composer` (previously `agent-executor`).

A local `.exa/journal.db` created before this change is incompatible with the renamed
`runner_kind` column — delete and recreate it (or the whole `Workspace/` directory) if
you hit a "no such column" error after upgrading.

## Unreleased — Phase 179 (Agent Role Terminology Rename)

### Changed

- The LLM persona concept is now called "Agent Role" everywhere it's user-visible:
  blueprints live under `Blueprints/Agents/` (previously `Blueprints/Identities/`), and
  blueprint/request frontmatter uses `agent_role:` as the sole key (see
  [User Guide](user_guide/workspace-and-memory.md#file-format-reference)).
- `exactl request`'s `-i, --identity <name>` flag is now `-a, --agent-role <name>`.

### Removed

- The legacy `identity_id`/`identity` blueprint and request frontmatter keys are no
  longer accepted — a file using either fails validation instead of being silently
  migrated.
- The `-i, --identity` flag on `exactl request` no longer exists; there is no
  deprecated alias, so a stale invocation fails immediately with an unknown-option
  error rather than misrouting.

A local `.exa/journal.db` created before this change is incompatible with the renamed
`agent_role` DB columns — delete and recreate it (or the whole `Workspace/` directory)
if you hit a "no such column" error after upgrading.

## Unreleased — Phase 147 (Memory Capability Maturation)

### Added

- Executions now feed a self-learning memory loop: learnings are extracted from run
  outcomes plus in-the-moment agent notes, reviewed through the existing Pending →
  approval workflow, retrieved into future requests via hybrid keyword-and-embedding
  search with recency ranking, and consolidated automatically.
- Solo-tier agents gain a `remember_fact` tool to capture a "worth remembering" note
  mid-run; captured notes always pass through the same review pipeline as every other
  learning.
- Extraction and consolidation follow a content-curation policy that prefers actionable
  insights and deprioritizes structural facts answerable from portal knowledge.
- Approved memory self-consolidates: near-duplicates merge, contradicted guidance is
  superseded with a full audit trail, and a reflection pass synthesises related
  learnings into new proposals for review.
- Memory retrieval now ranks results by keyword, embedding similarity, and recency, and
  can follow connections between related learnings when you enable the new
  `memory.session.expand_links` configuration option (default off).
- Opt-in automatic approval (`memory.auto_approve.enabled`) closes the review loop
  without human action, bounded by a confidence threshold, allowed-source list, and
  quiet period.
- In-the-moment agent notes no longer bypass review: insights enter tiered working
  memory only after their learning is approved, keeping unreviewed content out of the
  durable banks.
- New end-user guide [Exaix_Memory.md](user_guide/memory.md) explains the memory lifecycle,
  the self-learning loop, and the CLI inspection and approval flow.
- Delegated sessions ([session_delegate](user_guide/session-delegation.md#memory-participation))
  now participate in the memory lifecycle too: an accepted session mints an execution
  record and runs through the same extraction and approval pipeline as a plan
  execution, instead of contributing nothing.

### Fixed

- Post-run learning extraction now reads the agent's own real completion summary
  instead of a placeholder string, so extracted learnings reflect what a run actually
  did.
- Memory retrieval's keyword signal now finds promoted global learnings even with no
  embedding match, matching what the semantic-similarity signal already found —
  previously a promoted learning was only reachable via embedding similarity.
- Tags you attach to a `remember_fact` note now carry through onto the learning
  extracted from it — previously they were captured and journalled but silently
  dropped during extraction.
- `remember_fact` now rejects a missing or blank `content` argument instead of silently
  capturing an empty note.
- An agent turn that reports completion in the same step as a failed tool call no longer
  has that failure masked — the run continues to a corrective turn instead of ending on
  an unnoticed error.

Defaults are unchanged: memory runs local-first with deterministic fallbacks when no
cloud model is available, and automatic approval stays off until you enable it.

## Unreleased — Phase 175 (Portal Knowledge Maturation)

### Added

- Portal knowledge now includes an explicit relationship graph — which files import which
  other files internally, and which files belong to which architecture layer — covering
  every entrypoint in a portal by default. Query it mid-task via two new Solo-tier ReAct
  tools, `query_relationships` and `find_dependents` (grant them to an identity's
  `permitted_tools`; see the [User Guide](user_guide/README.md), "Portal Knowledge Gathering").

### Fixed

- The embedding-backed relevance search for portal knowledge
  (`relevanceSearchEmbeddingEnabled`) now actually fires when enabled — previously the
  retrieval index was never populated by either the daemon or `exactl`, so the flag
  silently had no effect.

## Unreleased — Phase 174 (Governed Session-Delegated Step Cycling)

### Added

- A new `session_delegate_cycle` flow step type runs a hardened, multi-step implementation
  plan as one governed sequence of external session delegations — each step's changes are
  reviewed and gated before the next step launches, and progress survives a daemon restart
  without re-running completed steps (see the [User Guide](user_guide/README.md), "Session Delegate Cycle
  Step Type").

### Changed

- `session_delegate_cycle`'s `review.onFail` accepts only `halt`; `retry` and
  `continue-with-warning` are rejected at validation time instead of being silently ignored
  at runtime.

## Unreleased — Phase 173 (Dogfood Step-Context Sufficiency)

### Added

- Generating requests from a plan document now copies the full phase document into
  the workspace at `.exa/PlanContext/<slug>.md` and points every generated request at
  it, so a delegate that needs more than the inline summary can read the source
  document directly (see the [User Guide](user_guide/README.md)).

### Changed

- Generated requests now include a "Why This Step Exists" section carrying the plan's
  Executive Summary and the Constraints/Design Decisions relevant to that specific
  step, instead of only the step's own four scraped subsections.
- Request files now use `identity_id` as the frontmatter field naming the identity
  blueprint that should handle the request; the old `identity` field name is retired
  and no longer read (see the [User Guide](user_guide/README.md)).

## Unreleased — Phase 167 (Codex CLI Session Adapter)

### Added

- `[ai].provider = "codex-cli"` inside the ReAct execution loop and
  `[session_delegate] tool = "codex"` with `launch_mode = "headless"` are now two
  supported, separately-tested Codex surfaces — the headless gate runs in an isolated
  worktree, reports every touched path, and routes through the workspace-root + post-hoc
  `permitted_paths` reconciliation model (subscription auth via the stored `codex login`
  credential; see the [User Guide](user_guide/README.md)).
- `session_delegate.harden_permissions = true` now derives Codex's `--sandbox` mode from
  the gate (`code_changes` → `workspace-write`, all other gates → `read-only`) and the
  minimum-version probe fails closed instead of only warning.

### Changed

- Every spawned child environment is now built through one shared policy: foreign agent
  binaries (claude/opencode/codex) get an allowlist of safe variables plus their own
  explicit auth, ambient secrets and proxy settings never reach them; trusted first-party
  tools strip dynamic-linker, interpreter-overlay and git env-config injection variables;
  and the daemon/exactl entry scrubs those injection classes from the process environment
  at startup.

### Security

- Ambient secrets (e.g. `OPENROUTER_API_KEY`, cloud/VCS/SSH credentials) are no longer
  forwarded to the write-capable execution delegate — the third `[cli_delegate]` surface
  now uses the same allowlist model as the other spawn paths.
- Codex's sandbox and spawn hardening strip `LD_*`/`DYLD_*` and interpreter-overlay env
  vars (which Deno's scoped `--allow-run` refuses to forward and which otherwise silently
  broke every delegate spawn), and reasoning/thinking-token usage is now captured across
  every provider and CLI-delegate parser instead of being silently discarded.

## Unreleased — Phase 154 (MCP Tool Catalog Unification)

### Changed

- External MCP clients (Claude Desktop, Claude Code, and other connected agents) now see a
  short "Selection hint" appended to `patch_file`/`write_file`'s advertised description in
  `tools/list`, giving them the same tool-preference guidance Exaix's own internal agent
  already uses (see the [User Guide](user_guide/README.md)).

### Fixed

- A blueprint's `hitl.require_secondary_approval` rules now actually gate tool calls made
  through the standard plan-execution path, not just Flow's dynamic steps — previously
  declared in blueprint frontmatter but silently never enforced there (see
  the [User Guide](user_guide/README.md)).

### Security

- `patch_file` no longer corrupts file content when the replacement text contains
  `$`-prefixed sequences (e.g. `$&`, `$$`, `$1`) — these were previously silently
  reinterpreted as regex-style substitution patterns instead of being written literally.

## Unreleased — Phase 169 (@visible Event Runtime Verification)

### Fixed

- Activity Journal lifecycle events now preserve canonical request and execution trace correlation across request analysis, context budgeting, cost tracking, and plan-amendment decisions, so trace-scoped audit queries return complete records (see [Activity Journal](user_guide/monitoring.md#querying-the-journal)).

## Unreleased — Phase 163 (MCP Server Spec Compliance)

### Added

- `mcp.require_auth` config flag (with the `MCP_AUTH_TOKEN` env var holding the bearer
  secret) — opt into bearer-token authentication for `exactl mcp start --sse`, so
  unauthenticated clients are rejected with `401` while clients presenting the configured
  token are accepted; the server fails fast at startup if the flag is on but the token is
  unset (see the [User Guide](user_guide/README.md)).
- `execution_mode: dynamic` flow steps now execute for real on the Team/Enterprise edition —
  the step runs a model-driven tool-selection loop bounded by its `permitted_tools` instead
  of silently falling back to the declared path (see the [User Guide](user_guide/README.md) — "Flow Step
  Execution Modes").

### Changed

- `exactl mcp start` now serves the MCP protocol through the official TypeScript SDK,
  negotiating the current protocol version (2025-11-25, up from the legacy 2024-11-05) over
  both stdio and, with `--sse --port <N>`, real Streamable HTTP (see the [User Guide](user_guide/README.md)
  §8.1).

### Fixed

- The Team MCP server writes its console log lines to stderr, so a stdio client reads only protocol messages on stdout.

## Unreleased — Phase 162 (Outbound MCP Client)

### Added

- `exactl mcp connect <url>` — connect to any spec-compliant external MCP server as a
  client, with `--list-tools` to enumerate its tools and `--call-tool <name> --args '<json>'`
  to invoke one, using the modern Streamable HTTP transport and falling back automatically
  to the legacy SSE transport for servers that have not migrated yet (see
  the [User Guide](user_guide/README.md)).
- `EXA_MCP_BEARER_TOKEN` env var — authenticate to token-gated MCP servers (for example
  GitHub's official MCP endpoint) with a bearer token instead of an interactive login flow.

### Security

- `exactl mcp connect` now refuses to attach a bearer token to a non-HTTPS, non-loopback
  endpoint, throwing a clear error instead of sending the token in cleartext.

## Unreleased — Phase 144 (External Benchmark Interop)

### Added

- `exactl eval report --view external` — comparability against a public benchmark
  (Terminal-Bench: resolved rate, coverage, cost, and provenance per benchmark/version/cell),
  with a derived-methodology caveat rendered alongside every table (see
  `Exaix_Evaluation.md` §17).
- `scripts/ingest_terminal_bench.ts` and `scripts/sweep_terminal_bench_controls.ts` —
  operator-run tools to ingest a pinned Terminal-Bench release into Exaix's own task
  contract and validate it with null/reference controls before a live run.

### Changed

- The vendored Terminal-Bench task corpus now ships only the 26 tasks whose null/reference
  validity controls both pass; the other 68 classifier-supported tasks stay recorded (with
  reason) in the manifest and coverage numbers but are no longer vendored with runnable
  content, since a controls-failing task was never safe to trust a live result from.

### Fixed

- `scripts/ingest_terminal_bench.ts` no longer hangs, or falsely times out, ingesting a task
  whose oracle solution prints more output than the OS pipe buffer holds.
- `scripts/sweep_terminal_bench_controls.ts` no longer hangs indefinitely on a stuck docker
  verify step, and a single task with a malformed contract no longer discards every other
  already-completed task's result in the same sweep.

### Security

- `scripts/ingest_terminal_bench.ts` now rejects a crafted upstream `run-tests.sh` install
  line containing shell metacharacters instead of interpolating it into a constructed shell
  command, and fails closed on a genuine I/O error reading a task-local license override
  instead of silently treating it as "no override present."

## Unreleased — Phase 159 (Flow Step Execution Strategy)

### Added

- A flow step's YAML can now declare `strategy: react | mcp | cli_delegate` to route that
  step through the agent strategy registry (tool-capable execution: reading the repo,
  running commands, delegating to a CLI) instead of the default single-shot generation,
  without changing `execution_mode` (see the [User Guide](user_guide/README.md) — "Flow Step Execution
  Strategy").

### Changed

- 16 of the 17 bundled flows now assign an explicit strategy per step — steps that must
  inspect the live repository use `react`, steps that produce or verify real file changes
  use `cli_delegate`, and everything else keeps the previous single-shot behavior.
- The bundled `feature-development` flow now runs every step via `cli_delegate`, giving its
  cost-vs-quality comparison against direct execution a clean, matched-strategy result
  instead of an earlier inconclusive one.

## Unreleased — Phase 158 (Artefact Value Evaluation)

### Added

- A value-evaluation tier that measures whether a curated identity, skill or flow actually
  improves task outcomes, distinct from the existing packs that only check an artefact
  reaches the run (see `Exaix_Evaluation.md §15`).
- `EXA_EVAL_SUPPRESS_SKILLS`, `EXA_EVAL_SKILL_OVERLAY_DIR` and `EXA_EVAL_IDENTITY_OVERLAY_DIR`
  env vars — vary which skills are injected or overlay a skill/identity's configuration for a
  single evaluation run, without editing the shipped catalog.
- An operator-run catalog gate confirming every shipped identity, skill and flow carries a
  recorded value decision (keep, revise, remove, or a stated reason it cannot yet be measured).
- An operator-run report tool that reproduces a value-evaluation report — paired arm
  comparisons, validity gates, and skill/identity/flow value — from a file of previously
  collected run data.
- A "Contributor rule: value evidence" section in each catalog README (identities, skills,
  flows) — a new artefact must carry a value result or a stated reason it cannot be measured yet.

## Unreleased — Phase 157 (Recorded Mock Fixtures — Capture, Replay and Drift)

### Added

- `--capture-fixtures <dir>` on the scenario runner — records a live provider run into a
  committed, replayable fixture set instead of calling the model on every future run (see
  `tests/scenario_framework/README.md` — "Recorded Mock Fixtures").
- `[ai.mock] strategy = "recorded"` and `fixtures_dir` config — the mock provider replays a
  committed fixture by call site (which step made this call), not by hashing the prompt, so
  editing a prompt no longer invalidates the whole recorded set.
- `MOCK_STRICT` env var (and `[ai.mock] strict` config) — a missing fixture fails the run
  outright instead of silently falling back to a pattern-matched guess.
- Drift and flakiness reporting — the daemon warns (`[fixture-drift]`) when a replayed
  fixture's prompt no longer matches what was recorded, and the runner warns
  (`[capture-flakiness]`) when a call site frequently failed to satisfy its response
  contract during capture, both against configurable thresholds.

### Fixed

- Capturing fixtures for a scenario with parallel steps no longer silently loses recordings
  when two steps happen to run at the same time — each step's fixture is now addressed by
  its own step id instead of a shared counter the steps could collide on.

## Unreleased — Phase 153 (Multi-Provider Native Tool-Calling)

### Added

- Native tool-calling support (`tools` and `tool_choice` parameters) for OpenAI, Google, and OpenRouter direct-API providers, ensuring models choose from tools Exaix actually offers (see the [User Guide](user_guide/README.md)a).
- Paid-tier live verification for Google Gemini provider native tool-calling under standard production quotas (see the [User Guide](user_guide/README.md)a).
- Scoping of scenario security checks via cell lists, enabling `assert-no-dynamic-tool-calls` security gates to run exclusively on CLI-delegate cells (see the [User Guide](user_guide/README.md)a).

## Unreleased — Phase 150 (Dogfood Delegation Fidelity)

### Added

- Faithful delegate briefs — a delegated code-change step now receives the plan step's
  full title, content, and acceptance criteria instead of a placeholder step number, so
  the headless agent has the task description it needs to do the work.
- Acceptance criteria reach the delegate even when a plan step carries no structured
  criteria, by reading the step's own acceptance section.
- Contentless-brief guard — an empty or placeholder objective is rejected and journalled
  (`session.delegate.contentless_brief`) instead of silently returning a no-op delegation.
- Brief-preparation failures are journalled as their own event, distinct from a clean
  delegate reconcile.
- Meta-workflow identities — `dogfood-coder` (write + delegate) and `code-reviewer`
  (read-only) for the documented autonomous dogfooding queue.
- `permitted_paths` in the `[session_delegate]` config block — declare which
  worktree-relative paths a delegate may change. Presets that omit it keep the previous
  behaviour.

### Changed

- The delegate end-to-end suite now requires a real, scoped change to pass; a delegation
  that reconciles without touching any file fails it.
- A scenario whose steps failed can no longer be reported as passing because its weighted
  score cleared the threshold — the score can only lower a verdict, never lift one.
- Every delegation now journals `session.delegate.briefed`, including headless runs, which
  previously recorded only `session.delegate.launched`.

### Fixed

- Delegating a code change to Claude Code with a configured model now works. The resolved
  `provider:model` identifier was passed through to the CLI, which rejects the provider
  prefix, so the delegate never ran with the requested model.
- Code changes to a portal are no longer rejected as out of scope. The delegate's brief
  permitted only `Workspace/**`, which can never match a portal-relative source path, so
  every completed delegation was discarded at reconciliation.
- Generating a request queue from a plan no longer drops the first step when the plan
  file begins directly with a step heading, which previously left the queue depending on
  a step that was never created.
- The generated request queue now correctly records and preserves `depends_on` ordering,
  so each request can reference its predecessor rather than running in an arbitrary
  sequence.
- OpenCode delegates now write changes to the correct worktree directory instead of
  the portal checkout, so code changes are properly isolated and preserved.
- A step title containing path-separator characters (e.g. `../`) no longer silently
  aborts delegation by reaching the path-normalisation boundary inside the brief
  preparation step.

## Unreleased — Phase 142 (Subsystem Evaluation Packs)

### Added

- `exactl eval report --group-by subsystem|entity` — per-subsystem and per-entity score rows with trend deltas, combinable with `--tag` (see `Exaix_Evaluation.md §12`).
- `skills.resolved` journal event — records the skills applied to every request, with the pinned/matched/defaults breakdown that produced the final set.
- `deno task eval:subsystems`, `eval:subsystems:core` and `test:parity` — run the subsystem evaluation packs and the catalog-parity gates (see the [User Guide](user_guide/README.md)).
- `--keep-sandbox` on the scenario runner, plus `deno task scenario:prune` to reclaim old sandboxes; a scenario run now removes its own sandbox on success and always keeps it on failure.

### Changed

- Skills applied to a request are now always the union of explicitly pinned, trigger-matched and identity default skills, replacing three merge rules whose result depended on which branch ran.
- Identity `default_skills` lists were shortened from 70 entries to 37 across the catalog, so a skill that declares triggers now arrives on the requests that need it rather than on every request.
- `exactl daemon start` now blocks until the daemon is ready instead of returning while its watchers are still starting.
- A config declaring `paths.flows = "Flows"` is now rejected at load with a message naming the correct `Blueprints/Flows`, instead of silently resolving to an empty flow catalog.
- Flow blueprint filenames now match the ids declared inside them, so a flow named `bug-investigation` lives in `bug-investigation.flow.yaml`.
- A tool that requires human approval can no longer be granted to a dynamic flow step, closing a path by which a model-chosen step could change configuration.
- `portal add` is now idempotent when the alias and target already match, instead of failing.

### Removed

- The `skip_skills` request frontmatter field — a subtractive escape hatch on an additive model made the resulting skill set unpredictable; keep a skill out of an identity's defaults instead.

### Fixed

- Trajectory evaluations retain partial scores and can capture tool calls through asynchronous flow completion.
- File-based quality judges receive the matching artifact text and fail when it cannot be read.
- Multi-trial reliability uses trial outcomes, so passing setup steps cannot conceal failed checks.
- `exactl flow list`, `flow show` and `flow validate` reported "No flows found" against a workspace that held flows, because the default flow-catalog path pointed at a directory the catalog has never shipped in.
- A flow request created from the CLI was rejected by the daemon the moment it was parsed, so flow requests now run end-to-end for the first time.
- `exactl request --file` discarded the submitted file's own frontmatter — its skills, tags, identity and priority ended up as literal text in the request body instead of taking effect.
- A `skills:` list written as a YAML array raised an error; both a YAML array and a JSON string are now accepted.
- Frontmatter `tags:` were overwritten by the request analyzer, so tag-driven skill matching could never fire; both sources are now merged.
- `exactl config get`, `config diff` and `config validate` failed with a raw database error against a workspace the daemon had never started in.
- `search_files` and `run_command` were advertised by the standalone MCP server but unusable by any external client.
- Skill matching was entirely unobservable — the events recording which skills were selected, or that selection had failed, were declared but never emitted.
- The daemon's default network allowlist omitted Google and OpenRouter, so a run that selected either provider died on a permission error rather than being refused on policy.

## Unreleased — Phase 141 (SW-Task Benchmark Corpus)

### Added

- `exactl eval run --pack swe_tasks` — a 16-task benchmark across 8 typical software-task families (bug fix, feature, refactor, tests, and others), each run through the full request → plan → approve → delegate → reconcile path against a fixture project rather than through synthetic steps.
- Every benchmark task ships a reference patch and is validated by two agent-free controls — applying the patch must score 1.0, leaving the project untouched must score below threshold — so a task cannot silently become unpassable or trivially passable.
- `exactl eval report --tag <tag>` groups scores by task family, so a trend can be read per family instead of only per run.

## Unreleased — Phase 140a (Evaluation Timing, Token & Cost Metrics)

### Added

- Per-step wall-clock duration, token counts (prompt, completion, and cached) and real tracked cost are now recorded for every evaluation step and readable from `exactl eval report` (see `Exaix_Evaluation.md`).
- Prompt-cache tokens are now measured — Anthropic's cache-creation and cache-read token counts were previously discarded, so the savings from prompt caching could not be observed at all.

### Fixed

- Step durations computed by the scenario runner were dropped before reaching the run record, so every evaluation reported timing it had already measured.

## Unreleased — Phase 140 (Evaluation Framework Maturation)

### Added

- `exactl eval run --trials <n>` — run each scenario multiple times and score the aggregate, instead of the flag being accepted and ignored.
- `exactl eval run --score-threshold <n>` — gate the exit code on the suite score, instead of the flag being accepted and ignored.
- Evaluation runs are now attributable: each records the provider, model, duration and framework revision that produced it.

### Changed

- LLM-judge and trajectory scores are now continuous end to end — a partly-correct result contributes a partial score instead of being rounded to pass/fail before it reaches the total.
- `eval history` and `eval compare` now read the same store; they previously read two different backends at two different paths, so the two commands could disagree about the same run.

### Fixed

- Trajectory assertions never matched anything, because tool-call capture looked for event names Exaix does not emit — no scenario could observe an agent's tool sequence.
- LLM-judge returned a pass in mock mode, so a judged criterion appeared to succeed on runs where no model was consulted.

## Unreleased — Phase 139 (Config History, Rollback, Locking, Integrity)

### Added

- `exactl config history <key>` — the append-only override history for a key, newest first.
- `exactl config rollback <key> <id>` — revert a key to a historical value, recorded as a new entry rather than by rewriting history.
- `exactl config lock <key>`, `config unlock <key>` and `config lock-list` — refuse all writes to a key (CLI, MCP and daemon alike) until it is unlocked, so a compromised key cannot be re-poisoned immediately after a rollback.
- `exactl config edit` — edit overrides in `$EDITOR`, with changes applied through the same validation path as `config set`.
- Configuration integrity is now checksummed and verified at daemon boot and on each change; an out-of-band edit to the config database is journalled as an anomaly instead of going unnoticed.

## Unreleased — Phase 138 (Config Security — MCP Authorization, Blocklist, Rate Limiting)

### Added

- Three-tier MCP authorization for configuration writes — safe settings apply directly, ordinary settings need approval, and dangerous ones such as the system root are refused, replacing a model where every change required human review.
- `exactl config block add|remove` — an administrator blocklist that prevents MCP agents from writing specific configuration paths regardless of approval.
- `exactl config compact` — collapse the override log to one row per key, for a workspace whose history has grown large.

### Changed

- Configuration writes are now rate limited across the CLI, MCP and database surfaces, so a runaway agent can no longer fill the override log.

## Unreleased — Phase 137 (Config Cutover — Live Reload, MCP Tools, Profiles)

### Added

- Hot-apply: settings marked hot-swappable now take effect in the running daemon as soon as they are changed, instead of waiting for a restart.
- MCP configuration tools — `exaix_config_get`, `exaix_config_set`, `exaix_config_validate`, `exaix_config_diff`, `exaix_config_get_provenance` and `exaix_config_apply` — let an agent inspect and, with approval, adjust configuration (see `TOOLS.md`).
- `exactl config set-model`, `set-provider` and `set-path` — shorthands for the most common configuration changes.
- Configuration profiles: `exactl config use-profile`, `config list-profiles`, and a `--profile` flag on `config get`/`config set`.

### Changed

- The daemon now reads its settings from the configuration database rather than from `exa.config.toml`, which is reduced to the workspace root and schema version; a value changed with `exactl config set` while the daemon was down is applied when it next starts.

## Unreleased — Phase 136 (Configuring — Registry, Config DB, CLI)

### Added

- `exactl config get`, `set`, `unset`, `validate` and `show` — around 150 previously source-only defaults are now inspectable and tunable without forking Exaix, with every write validated against the setting's registered type and bounds (see the [User Guide](user_guide/README.md)).
- Configuration overrides are persisted in an append-only log in the workspace, so a change survives a daemon restart and every change keeps an audit trail.
- `exactl config show --sources` — see where each effective value came from (default, file, or override).

## Unreleased — Phase 135 (Model Registry — Team Rigor)

### Added

- Team edition: a live, self-updating model catalog — enable with `model_registry.enabled = true` (see `Model_Resolution.md`). Off by default; Solo behavior is unchanged when disabled.
- `best` characteristic (Team) — ranks providers by independent benchmark performance for the kind of task you're requesting, instead of a flat preference.
- Opt-in usage-based tiebreak (Team) — `model_registry.usage_tiebreak = true` breaks ties between equally-preferred providers using your own usage history instead of an arbitrary pick.
- Multi-route pricing (Team) — when a model is offered by more than one provider, `model_registry.route_policy` (`cheapest`, `reliability`, `native_first`, or `user_order`) decides which one is used.
- `exactl models refresh` — trigger/inspect the Team live catalog's refresh cycle.
- `exactl models list --benchmark <name>` — append an advisory benchmark-score column (Team) to the model list.
- `config model` now validates an explicit model against the Team live catalog and auto-admits a real-but-previously-unused model on first use, instead of only Solo's pass-through.
- Cost records now carry a `cost_source` (`provider_reported` or, on Team, `registry_computed`), and a mismatch beyond tolerance is now flagged instead of silently picked.

### Changed

- Cost accuracy (D9): Solo behavior is otherwise unchanged from Phase 134 except that cost records now carry the `cost_source` field above — expect reported cost totals to shift slightly toward more accurate figures where Team is enabled.

## Unreleased — Phase 134 (Model Registry)

### Added

- `exactl models list` and `exactl models pricing` — inspect the Solo model floor's provider/model list, pricing provenance (`static`/`unknown`), and verified-at staleness (see the [User Guide](user_guide/README.md)).
- `exactl config model --size <S|M|L|XL> <providers…>` — curate a per-size preferred provider list (with `--characteristic`, `--list`, and `--clear`), written back to `model_presets.<SIZE>.candidates` in `exa.config.toml`.
- Curated `model_presets.<SIZE>.candidates` and `model_presets.<SIZE>.characteristics` config keys — a size request resolves via this preferred list first (journalled `reason: preferred_list`).

### Changed

- A local or free provider (e.g. Ollama) is now exempt from cost/budget filtering during model-size resolution, and an unknown-priced model is never selected as "cheapest".

## Unreleased — Phase 132 (Model Routing)

### Deprecations

- **Hardcoded `model:` in identity blueprints is deprecated.** Replace with
  `model_size:` + `characteristics:` frontmatter fields. See the [User Guide](user_guide/README.md)
  for migration guide.

### Added

- Model Intent CLI flags: `--model-size <S|M|L|XL>`, `--thinking`, `--effort`,
  `--characteristic`, `--preferred-provider` on `exactl request`.
- `EXA_MODEL_PRESET_OVERRIDE=test` env var for deterministic model resolution.
- `exactl logs` command — queries the activity journal with event-type shortcuts
  (e.g., `exactl logs --filter model_resolved`).
- ModelResolver — policy-driven model routing (chooses provider+model from capability requirements).
- `model.resolved` log events for tracing which model was chosen and why.

### Post-gap remediation (132.18–132.28)

- Providers now register capability metadata (`supportsThinking`, `supportsEffort`,
  `contextWindow`, `costPerMtok`) so size-preset and `--thinking` selection work at
  daemon runtime instead of degrading to the mock provider.
- Context-window overflow now bumps `model_size` one tier (S→M→L→XL) and reports
  `context_window_overflow`; fallback attempts report `reason: "fallback"`.
- `--preferred-provider` narrows the candidate pool and skips cross-provider scoring;
  `rate_limit_weight` blends rate-limit headroom into characteristic scoring (>0).
- Request-level intent flags (`--model-size`, `--thinking`, …) now override blueprint
  intent during native plan execution; `model.resolved` payloads carry structured
  `intent`/`selected` fields.
