#!/usr/bin/env -S deno run -A
/**
 * @module GoPortScenarioRunnerCollect
 * @path scripts/go_port/scenario_runner_collect.ts
 * @description Collects the scenario-runner reference cases: schema acceptance, the ci-smoke selection, the
 * selected cases with their active cells, step-level criterion outcomes and scoring. The recorder runs this source
 * as the main module of a pinned adapter in the verified frozen a956e0c8a snapshot, with its relative imports
 * rewritten to snapshot files, so every import resolves to the frozen source.
 * @architectural-layer Tooling
 * Usage: not run directly; scripts/go_port/scenario_runner_reference.ts runs it inside the frozen snapshot.
 */
import { join } from "@std/path";
import { parse as parseYaml } from "@std/yaml";
import type { JSONValue, Opt, Reason } from "@exaix/core/types";
import { ensureScenarioUsesFixtureOnly } from "../../tests/scenario_framework/runner/request_fixtures.ts";
import {
  CriterionPhase,
  CriterionStatus,
  ScenarioStepSchema,
} from "../../tests/scenario_framework/schema/step_schema.ts";
import type { ICriterionResult, IScenarioStep } from "../../tests/scenario_framework/schema/step_schema.ts";
import { loadScenarioCatalog } from "../../tests/scenario_framework/runner/scenario_catalog.ts";
import type { IScenarioCatalogEntry } from "../../tests/scenario_framework/runner/scenario_catalog.ts";
import { selectScenariosForExecution } from "../../tests/scenario_framework/runner/modes.ts";
import { ScenarioCiProfile } from "../../tests/scenario_framework/runner/config.ts";
import { cellPredicateSkipReason, stepsForCell } from "../../tests/scenario_framework/runner/matrix_expander.ts";
import { evaluateStepOutcome } from "../../tests/scenario_framework/runner/assertions.ts";
import { composeGated, computeStepScore, computeSuiteScore } from "../../tests/scenario_framework/runner/scoring.ts";

/** One recorded fixture file and its exact bytes. */
interface IRecordedFile {
  readonly name: string;
  readonly text: string;
}

type TFixture = Record<string, JSONValue>;

/** The adapter request file that may select explicit scenario IDs. */
interface ICollectorRequest {
  readonly scenarios?: readonly string[];
}

interface ISchemaCase {
  readonly id: string;
  readonly category: string;
  readonly yaml: string;
}

interface ICriterionCase {
  readonly id: string;
  readonly step: Record<string, JSONValue>;
  readonly files: Readonly<Record<string, string>>;
  readonly exit_code: number;
  readonly stdout: string;
}

const REFERENCE = "a956e0c8a413919cd0be3099eaec83e2b100b9fc";
const SUITE = "scenario-runner-v1";
const LOCKFILE = "7dfc040c77813c791a86d7c79162438668e33a7a1688ef3cb6961bf6d5dae6ef";
const SCHEMA_VERSION = 1;
const FRAMEWORK = join("tests", "scenario_framework");
const ACCEPTED = "";
const STARTED_AT = "2026-12-10T10:00:00.000Z";
const WORKSPACE_CONFIG_LIMIT = 50;

const HEAD = [
  'schema_version: "1.0.0"',
  'id: "case"',
  'title: "Case"',
  'pack: "smoke"',
  'tags: ["smoke"]',
  'request_fixture: "fixtures/requests/shared/case.md"',
  'mode_support: ["auto"]',
].join("\n");

const START_STEP = [
  "  - id: start-daemon",
  "    type: exactl",
  "    command: daemon",
  '    args: ["start"]',
  "    output_criteria:",
  "      - id: started",
  "        kind: command-output-contains",
  '        contains: ["daemon.started"]',
].join("\n");

function scenario(extra: string, steps: string = START_STEP, portals: string = "portals: []"): string {
  return [HEAD, portals, extra, "steps:", steps, ""].filter((line) => line !== "").join("\n") + "\n";
}

function overrides(count: number): string {
  const keys = Array.from({ length: count }, (_, index) => `  key_${index}: ${index}`);
  return ["workspace_config:", ...keys].join("\n");
}

const MATRIX = [
  "matrix:",
  "  cells:",
  "    - tool: exactl",
  "      provider: mock",
  '      config: "tests/configs/agent-flows-mock-pattern.toml"',
  '      requires_bin: "true"',
  "    - tool: live",
  "      provider: openai-chat",
  '      config: "tests/configs/subsystem-live.toml"',
  '      requires_bin: "true"',
  '      requires_optin: "EXA_MATRIX_LIVE"',
].join("\n");

const TEXT_STEP = (criterion: string, pattern: string): string =>
  [
    "  - id: check",
    "    type: file-contains",
    ...(pattern === "" ? [] : [`    file_pattern: "${pattern}"`]),
    "    output_criteria:",
    criterion,
  ].join("\n");

/** Authored schema cases. An empty category means the reference accepts the YAML. */
function schemaCases(): ISchemaCase[] {
  const textCriterion = "      - id: has\n        kind: text-contains\n        contains: x";
  return [
    { id: "minimal", category: ACCEPTED, yaml: scenario("") },
    { id: "matrix-and-cells", category: ACCEPTED, yaml: scenario(MATRIX, `${START_STEP}\n    cells: ["exactl"]`) },
    {
      id: "workspace-config-quoted-key",
      category: ACCEPTED,
      yaml: scenario('workspace_config:\n  "models.\\"mock:test\\".provider": mock\n  planning.enabled: true'),
    },
    { id: "unknown-step-key-stripped", category: ACCEPTED, yaml: scenario("", `${START_STEP}\n    note: ignored`) },
    {
      id: "gated-security",
      category: ACCEPTED,
      yaml: scenario(
        "scoring: gated",
        `${START_STEP}\n      - id: no-secret\n        kind: command-output-not-contains\n        class: security\n        not_contains: ["sk-"]`,
      ),
    },
    { id: "file-pattern-text", category: ACCEPTED, yaml: scenario("", TEXT_STEP(textCriterion, "**/*_plan.md")) },
    { id: "workspace-config-at-limit", category: ACCEPTED, yaml: scenario(overrides(WORKSPACE_CONFIG_LIMIT)) },
    { id: "unknown-top-level-field", category: "unknown_field", yaml: scenario("requires_drivr: ts") },
    {
      id: "unknown-criterion-field",
      category: "unknown_field",
      yaml: scenario("", `${START_STEP}\n        severity: high`),
    },
    { id: "missing-title", category: "missing_field", yaml: scenario("").replace('title: "Case"\n', "") },
    { id: "bad-schema-version", category: "invalid_value", yaml: scenario("").replace('"1.0.0"', '"1.0"') },
    { id: "empty-mode-support", category: "invalid_value", yaml: scenario("").replace('["auto"]', "[]") },
    { id: "empty-steps", category: "invalid_value", yaml: `${HEAD}\nportals: []\nsteps: []\n` },
    {
      id: "unknown-step-type",
      category: "unknown_step_type",
      yaml: scenario("", START_STEP.replace("type: exactl", "type: teleport")),
    },
    {
      id: "unknown-criterion-kind",
      category: "unknown_criterion_kind",
      yaml: scenario("", START_STEP.replace("command-output-contains", "file-magic")),
    },
    { id: "duplicate-step-id", category: "duplicate_step_id", yaml: scenario("", `${START_STEP}\n${START_STEP}`) },
    {
      id: "duplicate-portal-alias",
      category: "duplicate_portal_alias",
      yaml: scenario(
        "",
        START_STEP,
        "portals:\n  - alias: p\n    source_path: a\n  - alias: p\n    source_path: b",
      ),
    },
    {
      id: "exactl-without-command",
      category: "exactl_without_command",
      yaml: scenario("", START_STEP.replace("    command: daemon\n", "")),
    },
    {
      id: "pathless-text-criterion",
      category: "pathless_file_criterion",
      yaml: scenario("", TEXT_STEP(textCriterion, "")),
    },
    {
      id: "workspace-config-bad-key",
      category: "workspace_config_key",
      yaml: scenario("workspace_config:\n  a..b: 1"),
    },
    {
      id: "workspace-config-too-many",
      category: "workspace_config_limit",
      yaml: scenario(overrides(WORKSPACE_CONFIG_LIMIT + 1)),
    },
    { id: "matrix-without-cells", category: "matrix_shape", yaml: scenario("matrix: {}") },
    {
      id: "embedded-request-content",
      category: "embedded_request_content",
      yaml: scenario("", `${START_STEP}\n    request_body: "do it"`),
    },
    {
      id: "judge-without-rubric",
      category: "judge_without_rubric",
      yaml: scenario("", `${START_STEP}\n      - id: judged\n        kind: llm-judge`),
    },
  ];
}

function accepts(yaml: string): boolean {
  try {
    // SAFETY: YAML parses to JSON-compatible values, and the check rejects any shape it does not accept.
    ensureScenarioUsesFixtureOnly(parseYaml(yaml) as JSONValue);
    return true;
  } catch {
    return false;
  }
}

function schemaFixture(): TFixture {
  const cases = schemaCases().map((entry) => {
    const accepted = accepts(entry.yaml);
    if (accepted !== (entry.category === ACCEPTED)) {
      throw new Error(`schema case ${entry.id}: the reference ${accepted ? "accepts" : "rejects"} it`);
    }
    return { id: entry.id, accepted, category: entry.category, yaml: entry.yaml };
  });
  return { schema_version: SCHEMA_VERSION, suite: SUITE, reference: REFERENCE, lockfile: LOCKFILE, cases };
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function fileDigest(snapshot: string, path: string): Promise<string> {
  return await sha256Hex(await Deno.readFile(join(snapshot, path)));
}

function catalogEntry(entry: IScenarioCatalogEntry): Record<string, JSONValue> {
  return {
    id: entry.id,
    scenario_path: entry.scenario_path,
    pack: entry.pack,
    tags: [...entry.tags],
    mode_support: [...entry.mode_support],
    edition: entry.edition ?? null,
  };
}

function selectedIds(
  catalog: readonly IScenarioCatalogEntry[],
  requested?: Opt<readonly string[], Reason.OptionalInput>,
): string[] {
  if (requested !== undefined) {
    const known = new Set(catalog.map((entry) => entry.id));
    const seen = new Set<string>();
    for (const id of requested) {
      if (!known.has(id)) throw new Error(`unknown scenario ${id}`);
      if (seen.has(id)) throw new Error(`duplicate scenario ${id}`);
      seen.add(id);
    }
    return [...requested];
  }
  const scenarios = catalog.map((entry) => ({
    id: entry.id,
    pack: entry.pack,
    tags: [...entry.tags],
    mode_support: [...entry.mode_support],
    edition: entry.edition,
  }));
  return selectScenariosForExecution({ scenarios, profile: ScenarioCiProfile.SMOKE }).map((entry) => entry.id).sort();
}

function activeCells(entry: IScenarioCatalogEntry): JSONValue[] {
  const cells = entry.matrix?.cells ?? [];
  if (entry.matrix?.from_catalog) throw new Error(`${entry.id}: a catalog matrix is not recorded`);
  return cells.flatMap((cell, index) =>
    cellPredicateSkipReason(cell, {}, () => true) === null
      ? [{
        index,
        tool: cell.tool,
        provider: cell.provider,
        config: cell.config,
        steps: stepsForCell(entry.steps, cell).map((step) => step.id),
      }]
      : []
  );
}

async function selectedCase(snapshot: string, entry: IScenarioCatalogEntry): Promise<Record<string, JSONValue>> {
  const scenarioPath = join(FRAMEWORK, entry.scenario_path);
  const fixturePath = join(FRAMEWORK, entry.request_fixture);
  const cells = activeCells(entry);
  // SAFETY: activeCells copies the string config of each catalog cell into every cell it returns.
  const configs = [...new Set(cells.map((cell) => (cell as { config: string }).config))].sort();
  return {
    id: entry.id,
    scenario_path: entry.scenario_path,
    yaml: await Deno.readTextFile(join(snapshot, scenarioPath)),
    yaml_sha256: await fileDigest(snapshot, scenarioPath),
    request_fixture: entry.request_fixture,
    request_fixture_text: await Deno.readTextFile(join(snapshot, fixturePath)),
    request_fixture_sha256: await fileDigest(snapshot, fixturePath),
    active_cells: cells,
    config_sha256: Object.fromEntries(
      await Promise.all(configs.map(async (path) => [path, await fileDigest(snapshot, path)])),
    ),
  };
}

async function catalogFixtures(
  snapshot: string,
  requested?: Opt<readonly string[], Reason.OptionalInput>,
): Promise<[TFixture, TFixture]> {
  const catalog = await loadScenarioCatalog({ frameworkHome: join(snapshot, FRAMEWORK) });
  const selected = selectedIds(catalog, requested);
  const byId = new Map(catalog.map((entry) => [entry.id, entry]));
  const cases = [];
  for (const id of selected) {
    const entry = byId.get(id);
    if (entry === undefined) throw new Error(`selected scenario ${id} is not in the catalog`);
    cases.push(await selectedCase(snapshot, entry));
  }
  const head = { schema_version: SCHEMA_VERSION, suite: SUITE, reference: REFERENCE, lockfile: LOCKFILE };
  return [
    { ...head, profile: ScenarioCiProfile.SMOKE, edition: "solo", entries: catalog.map(catalogEntry), selected },
    { ...head, profile: ScenarioCiProfile.SMOKE, cases },
  ];
}

const PLAN = [
  "---",
  "trace_id: 12345678-1234-4123-8123-1234567890ab",
  "agent_role: senior-coder",
  'subject: "Add login"',
  "---",
  "",
  "## Execution Steps",
  "",
  "## Step 1",
  "Write the handler.",
  "",
].join("\n");
const DATA = JSON.stringify({ a: { b: [1, "x"] }, list: [{ field: "v" }, { field: "w" }], empty: [] });
const JOURNAL = [
  { action_type: "request.created", trace_id: "t1", payload: { agent_role: "senior-coder" } },
  { action_type: "plan.created", trace_id: "t1", payload: { steps: 2, labels: ["a", "b"] } },
].map((event) => JSON.stringify(event)).join("\n") + "\n";
const FILES = { "Workspace/Plans/req_plan.md": PLAN, "data.json": DATA, "journal.jsonl": JOURNAL };

function criterionCase(id: string, step: string, exitCode = 0, stdout = ""): ICriterionCase {
  // SAFETY: every step literal in this file is a YAML mapping.
  return { id, step: parseYaml(step) as Record<string, JSONValue>, files: FILES, exit_code: exitCode, stdout };
}

function outputStep(type: string, criterion: string, extra = ""): string {
  const command = type === "exactl" ? "command: request" : "";
  return [`id: s`, `type: ${type}`, command, extra, "output_criteria:", criterion].filter((line) => line !== "").join(
    "\n",
  );
}

/** Authored step-level criterion cases over the shared FILES workspace. */
function criterionCases(): ICriterionCase[] {
  const plan = 'file_pattern: "**/*_plan.md"';
  const json = 'file_pattern: "data.json"';
  const cmd = "exactl";
  return [
    criterionCase("exit-code-equal", outputStep(cmd, "  - {id: c, kind: command-exit-code, equals: 0}")),
    criterionCase("exit-code-differ", outputStep(cmd, "  - {id: c, kind: command-exit-code, equals: 0}"), 1),
    criterionCase(
      "output-contains-all",
      outputStep(cmd, "  - {id: c, kind: command-output-contains, contains: [a, b]}"),
      0,
      "a b",
    ),
    criterionCase(
      "output-contains-missing",
      outputStep(cmd, "  - {id: c, kind: command-output-contains, contains: [a, z]}"),
      0,
      "a b",
    ),
    criterionCase(
      "output-not-contains",
      outputStep(cmd, "  - {id: c, kind: command-output-not-contains, not_contains: [z]}"),
      0,
      "a b",
    ),
    criterionCase(
      "output-not-contains-hit",
      outputStep(cmd, "  - {id: c, kind: command-output-not-contains, not_contains: [b]}"),
      0,
      "a b",
    ),
    criterionCase(
      "file-found",
      outputStep("wait-for-file", '  - {id: c, kind: file-found, path_pattern: "**/*_plan.md"}'),
    ),
    criterionCase(
      "file-found-none",
      outputStep("wait-for-file", '  - {id: c, kind: file-found, path_pattern: "**/*_review.md"}'),
    ),
    criterionCase("file-exists", outputStep(cmd, "  - {id: c, kind: file-exists, path: data.json}")),
    criterionCase("file-exists-missing", outputStep(cmd, "  - {id: c, kind: file-exists, path: nope.json}")),
    criterionCase("file-not-exists", outputStep(cmd, "  - {id: c, kind: file-not-exists, path: nope.json}")),
    criterionCase("file-not-exists-present", outputStep(cmd, "  - {id: c, kind: file-not-exists, path: data.json}")),
    criterionCase(
      "frontmatter-exists",
      outputStep("json-assert", "  - {id: c, kind: frontmatter-field-exists, field: trace_id}", plan),
    ),
    criterionCase(
      "frontmatter-exists-missing",
      outputStep("json-assert", "  - {id: c, kind: frontmatter-field-exists, field: portal}", plan),
    ),
    criterionCase(
      "frontmatter-equals",
      outputStep(
        "json-assert",
        "  - {id: c, kind: frontmatter-field-equals, field: agent_role, equals: senior-coder}",
        plan,
      ),
    ),
    criterionCase(
      "frontmatter-equals-differ",
      outputStep(
        "json-assert",
        "  - {id: c, kind: frontmatter-field-equals, field: agent_role, equals: default}",
        plan,
      ),
    ),
    criterionCase(
      "text-matches-any",
      outputStep(
        "file-contains",
        '  - {id: c, kind: text-matches, matches: ["## Execution Steps", "## Step 1"]}',
        plan,
      ),
    ),
    criterionCase(
      "text-matches-none",
      outputStep("file-contains", '  - {id: c, kind: text-matches, matches: ["## Nothing"]}', plan),
    ),
    criterionCase(
      "text-contains",
      outputStep("file-contains", '  - {id: c, kind: text-contains, contains: "Write the handler"}', plan),
    ),
    criterionCase(
      "text-contains-missing",
      outputStep("file-contains", '  - {id: c, kind: text-contains, contains: "Delete"}', plan),
    ),
    criterionCase(
      "text-not-contains",
      outputStep("file-contains", '  - {id: c, kind: text-not-contains, not_contains: "Delete"}', plan),
    ),
    criterionCase(
      "text-not-contains-hit",
      outputStep("file-contains", '  - {id: c, kind: text-not-contains, not_contains: "handler"}', plan),
    ),
    criterionCase(
      "json-path-exists",
      outputStep("json-assert", '  - {id: c, kind: json-path-exists, path: "$.a.b[0]"}', json),
    ),
    criterionCase(
      "json-path-exists-missing",
      outputStep("json-assert", '  - {id: c, kind: json-path-exists, path: "$.a.c"}', json),
    ),
    criterionCase(
      "json-path-equals",
      outputStep("json-assert", '  - {id: c, kind: json-path-equals, path: "$.a.b[1]", equals: x}', json),
    ),
    criterionCase(
      "json-path-equals-differ",
      outputStep("json-assert", '  - {id: c, kind: json-path-equals, path: "$.a.b[0]", equals: 2}', json),
    ),
    criterionCase(
      "json-query-equals",
      outputStep("json-assert", '  - {id: c, kind: json-query, query: ".list[0].field", equals: v}', json),
    ),
    criterionCase(
      "json-query-not-empty",
      outputStep("json-assert", '  - {id: c, kind: json-query, query: ".empty", not_empty: true}', json),
    ),
    criterionCase(
      "json-query-stdout-equals",
      outputStep(cmd, '  - {id: c, kind: json-query, query: ".list.[0].field", equals: v}'),
      0,
      DATA,
    ),
    criterionCase(
      "json-query-stdout-map",
      outputStep(cmd, '  - {id: c, kind: json-query, query: ".list.[].field", contains: [w]}'),
      0,
      DATA,
    ),
    criterionCase(
      "json-query-stdout-empty",
      outputStep(cmd, '  - {id: c, kind: json-query, query: ".empty", not_empty: true}'),
      0,
      DATA,
    ),
    criterionCase(
      "json-query-stdout-min",
      outputStep(cmd, '  - {id: c, kind: json-query, query: ".list", min: 2}'),
      0,
      DATA,
    ),
    criterionCase(
      "json-query-stdout-invalid",
      outputStep(cmd, '  - {id: c, kind: json-query, query: ".a", equals: 1}'),
      0,
      "not json",
    ),
    criterionCase(
      "text-not-contains-path",
      outputStep(cmd, "  - {id: c, kind: text-not-contains, path: Workspace/Plans/req_plan.md, not_contains: Delete}"),
    ),
    criterionCase(
      "journal-event",
      outputStep(cmd, "  - {id: c, kind: journal-event-exists, event_type: plan.created, journal_file: journal.jsonl}"),
    ),
    criterionCase(
      "journal-event-missing",
      outputStep(
        cmd,
        "  - {id: c, kind: journal-event-exists, event_type: plan.approved, journal_file: journal.jsonl}",
      ),
    ),
    criterionCase(
      "journal-payload-equals",
      outputStep(
        cmd,
        "  - {id: c, kind: journal-event-exists, event_type: plan.created, journal_file: journal.jsonl, payload_equals: {steps: 2}}",
      ),
    ),
    criterionCase(
      "journal-payload-differ",
      outputStep(
        cmd,
        "  - {id: c, kind: journal-event-exists, event_type: plan.created, journal_file: journal.jsonl, payload_equals: {steps: 3}}",
      ),
    ),
  ];
}

async function writeFiles(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    const target = join(root, path);
    await Deno.mkdir(join(target, ".."), { recursive: true });
    await Deno.writeTextFile(target, text);
  }
}

function executionResult(step: IScenarioStep, exitCode: number, stdout: string) {
  return {
    stepId: step.id,
    stepType: step.type,
    startedAt: STARTED_AT,
    completedAt: STARTED_AT,
    durationMs: 0,
    exitCode,
    stdout,
    stderr: "",
    combinedOutput: stdout,
  };
}

async function criterionOutcome(entry: ICriterionCase): Promise<Record<string, JSONValue>> {
  const root = await Deno.makeTempDir({ prefix: "scenario-criterion-" });
  try {
    await writeFiles(root, entry.files);
    const step = ScenarioStepSchema.parse(entry.step);
    const outcome = await evaluateStepOutcome({
      workspaceRoot: root,
      step,
      executionResult: executionResult(step, entry.exit_code, entry.stdout),
    });
    return {
      id: entry.id,
      step: entry.step,
      exit_code: entry.exit_code,
      stdout: entry.stdout,
      status: outcome.status,
      criteria: outcome.criterionResults.map((result) => ({ id: result.criterion_id, status: result.status })),
    };
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

async function criterionFixture(): Promise<TFixture> {
  const cases = [];
  for (const entry of criterionCases()) cases.push(await criterionOutcome(entry));
  return {
    schema_version: SCHEMA_VERSION,
    suite: SUITE,
    reference: REFERENCE,
    lockfile: LOCKFILE,
    files: FILES,
    cases,
  };
}

function result(
  id: string,
  status: CriterionStatus,
  weight?: Opt<number, Reason.OptionalInput>,
  security = false,
): ICriterionResult {
  // SAFETY: the literal sets every required field, and the optional fields are spread only when set.
  return {
    criterion_id: id,
    kind: "command-exit-code",
    phase: CriterionPhase.OUTPUT,
    status,
    message: id,
    evidence_refs: [],
    ...(weight === undefined ? {} : { score_weight: weight }),
    ...(security ? { class: "security" } : {}),
  } as ICriterionResult;
}

const P = CriterionStatus.PASSED;
const F = CriterionStatus.FAILED;
const S = CriterionStatus.SKIPPED;
const E = CriterionStatus.ERROR;

function stepScoreCases(): JSONValue[] {
  const cases: [string, ICriterionResult[]][] = [
    ["empty", []],
    ["all-pass", [result("a", P), result("b", P)]],
    ["one-fail", [result("a", P), result("b", F)]],
    ["weighted", [result("a", P, 0.3), result("b", F, 0.1)]],
    ["skipped-ignored", [result("a", P), result("b", S)]],
    ["all-skipped", [result("a", S)]],
    ["error-scores-zero", [result("a", P), result("b", E)]],
  ];
  return cases.map(([id, results]) => ({
    id,
    criteria: results.map((entry) => ({ status: entry.status, weight: entry.score_weight ?? null })),
    score: computeStepScore(results),
  }));
}

function suiteStep(
  id: string,
  command: string,
  args: string[],
  weight?: Opt<number, Reason.OptionalInput>,
): IScenarioStep {
  return ScenarioStepSchema.parse({
    id,
    type: "exactl",
    command,
    args,
    ...(weight === undefined ? {} : { step_weight: weight }),
  });
}

function suiteScoreCases(): JSONValue[] {
  const start = suiteStep("start", "daemon", ["start"]);
  const request = suiteStep("request", "request", ["create"]);
  const weighted = suiteStep("weighted", "request", ["create"], 0.25);
  const cases: [string, [IScenarioStep, number][]][] = [
    ["empty", []],
    ["lifecycle-only", [[start, 1]]],
    ["lifecycle-ignored", [[start, 1], [request, 0.5]]],
    ["explicit-weight", [[request, 1], [weighted, 0]]],
  ];
  return cases.map(([id, steps]) => ({
    id,
    steps: steps.map(([step, score]) => ({
      command: step.command ?? null,
      args: [...(step.args ?? [])],
      weight: step.step_weight ?? null,
      score,
    })),
    score: computeSuiteScore(steps.map(([step, score]) => ({ stepId: step.id, score, step }))),
  }));
}

function gatedCases(): JSONValue[] {
  const cases: [string, ICriterionResult[]][] = [
    ["no-security", [result("a", F)]],
    ["security-pass", [result("a", P, undefined, true)]],
    ["security-fail", [result("a", P), result("b", F, undefined, true)]],
    ["security-skipped", [result("b", S, undefined, true)]],
  ];
  return cases.map(([id, results]) => ({
    id,
    criteria: results.map((entry) => ({ status: entry.status, security: entry.class === "security" })),
    suite: 0.75,
    score: composeGated(0.75, results),
  }));
}

function scoringFixture(): TFixture {
  return {
    schema_version: SCHEMA_VERSION,
    suite: SUITE,
    reference: REFERENCE,
    lockfile: LOCKFILE,
    step_scores: stepScoreCases(),
    suite_scores: suiteScoreCases(),
    gated: gatedCases(),
  };
}

function encode(value: TFixture): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** Collects every scenario-runner group and encodes it exactly as the committed fixture bytes. */
async function collectScenarioRunner(
  snapshot: string,
  request: ICollectorRequest = {},
): Promise<IRecordedFile[]> {
  const [catalog, cases] = await catalogFixtures(snapshot, request.scenarios);
  return [
    { name: "schema_cases.json", text: encode(schemaFixture()) },
    { name: "catalog.json", text: encode(catalog) },
    { name: "ci_smoke_cases.json", text: encode(cases) },
    { name: "criterion_cases.json", text: encode(await criterionFixture()) },
    { name: "scoring_cases.json", text: encode(scoringFixture()) },
  ];
}

function isJsonRecord(value: unknown): value is Record<string, JSONValue> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isJsonString(value: unknown): value is string {
  return typeof value === "string";
}

async function readCollectorRequest(
  path?: Opt<string, Reason.OptionalInput>,
): Promise<ICollectorRequest> {
  if (path === undefined) return {};
  const raw: JSONValue = JSON.parse(await Deno.readTextFile(path));
  if (!isJsonRecord(raw)) {
    throw new Error("collector request must be a JSON object");
  }
  const unknown = Object.keys(raw).find((key) => key !== "scenarios");
  if (unknown !== undefined) throw new Error(`collector request has unknown member ${unknown}`);
  const scenarios = raw.scenarios;
  if (scenarios === undefined) return {};
  if (!Array.isArray(scenarios)) {
    throw new Error("collector request scenarios must be a list of scenario ids");
  }
  const ids: string[] = [];
  for (const id of scenarios) {
    if (!isJsonString(id) || id.trim() === "" || id !== id.trim()) {
      throw new Error("collector request scenarios must be a list of scenario ids");
    }
    ids.push(id);
  }
  return { scenarios: ids };
}

if (import.meta.main) {
  const request = await readCollectorRequest(Deno.args[1]);
  console.log(JSON.stringify(await collectScenarioRunner(Deno.args[0], request)));
}
