#!/usr/bin/env -S deno run -A
/**
 * @module GoPortScenarioRunnerReference
 * @path scripts/go_port/scenario_runner_reference.ts
 * @description Records the scenario-runner reference cases for the Go scenario runner. The cases are collected
 * inside a verified clone of the frozen a956e0c8a checkout, its submodule pins and its lockfile, never from the live
 * checkout. This host module imports no TypeScript source that it records.
 * @architectural-layer Tooling
 * Usage: deno run -A scripts/go_port/scenario_runner_reference.ts [--snapshot=<dir>] [--target=<dir>] [--scenarios=<id,...>]
 *        deno run -A scripts/go_port/scenario_runner_reference.ts --baseline-output=<dir> [--target=<dir>]
 * The second form records baseline.json from the run manifests of the runnable mock cells, run on a snapshot copy
 * whose cell config carries BASELINE_CONFIG_PATCH.
 */
import { walk } from "@std/fs";
import { fromFileUrl, join, resolve, toFileUrl } from "@std/path";
import { argValue } from "./cli_args.ts";
import { prepareCompatibleChatSnapshot, verifyCompatibleChatSnapshot } from "./compatible_chat_reference.ts";
import { runPinnedAdapter } from "./core_l1_adapter.ts";
import { sha256Hex, sortedDigests } from "./snapshot_manifest.ts";

const ROOT = fromFileUrl(new URL("../../", import.meta.url));
const TARGET = join(ROOT, "exaix-go", "tools", "scenariorun", "testdata", "reference");
const REFERENCE = "a956e0c8a413919cd0be3099eaec83e2b100b9fc";
const MANIFEST = "manifest.json";
const SCHEMA_VERSION = 1;
const COLLECTOR_SOURCE = fromFileUrl(new URL("./scenario_runner_collect.ts", import.meta.url));
const RELATIVE_ROOTS = ["packages", "tests"];
const SUITE = "scenario-runner-v1";
const LOCKFILE = "7dfc040c77813c791a86d7c79162438668e33a7a1688ef3cb6961bf6d5dae6ef";
const BASELINE = "baseline.json";
const RUN_MANIFEST = "run-manifest.json";
const SUCCESS = "success";

/** The config lines appended to the runnable cells' config for the analysis-disabled baseline. */
const BASELINE_CONFIG_PATCH: readonly string[] = [
  "[request_analysis] enabled = false",
  "[quality_gate] enabled = false",
];

/** The scenario-runner fixture files that the collector owns. */
export const SCENARIO_RUNNER_GROUPS: readonly string[] = [
  "catalog.json",
  "ci_smoke_cases.json",
  "criterion_cases.json",
  "schema_cases.json",
  "scoring_cases.json",
];

interface IRecordedFile {
  readonly name: string;
  readonly text: string;
}

interface IReferenceManifest {
  schema_version: number;
  reference_parent: string;
  files: Record<string, string>;
}

/** Clones the frozen reference, its submodule pins and its lockfile into snapshot. */
export async function prepareScenarioRunnerSnapshot(snapshot: string): Promise<void> {
  await prepareCompatibleChatSnapshot(snapshot);
}

/** Rewrites the collector's relative imports to files of the snapshot, so they never resolve to the live checkout. */
function snapshotCollectorSource(source: string, snapshot: string): string {
  let rewritten = source;
  for (const root of RELATIVE_ROOTS) {
    rewritten = rewritten.replaceAll(`from "../../${root}/`, `from "${toFileUrl(join(snapshot, root)).href}/`);
  }
  if (/from "\.\.?\//.test(rewritten)) {
    throw new Error("the collector has a relative import outside packages/ or tests/");
  }
  return rewritten;
}

async function collectInSnapshot(
  snapshot: string,
  scenarios: readonly string[] = [],
): Promise<IRecordedFile[]> {
  const source = snapshotCollectorSource(await Deno.readTextFile(COLLECTOR_SOURCE), snapshot);
  const scratch = await Deno.makeTempDir({ prefix: "scenario-runner-collect-" });
  try {
    const request = scenarios.length === 0 ? "{}" : JSON.stringify({ scenarios });
    const output = await runPinnedAdapter(snapshot, source, request, { TMPDIR: scratch }, [
      "--cached-only",
      `--allow-write=${scratch}`,
    ]);
    return JSON.parse(output);
  } finally {
    await Deno.remove(scratch, { recursive: true });
  }
}

function encode(value: IReferenceManifest): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

async function readManifest(target: string): Promise<IReferenceManifest> {
  let raw: string;
  try {
    raw = await Deno.readTextFile(join(target, MANIFEST));
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      return { schema_version: SCHEMA_VERSION, reference_parent: REFERENCE, files: {} };
    }
    throw error;
  }
  const manifest: IReferenceManifest = JSON.parse(raw);
  if (manifest.schema_version !== SCHEMA_VERSION || manifest.reference_parent !== REFERENCE) {
    throw new Error("target manifest provenance differs");
  }
  return manifest;
}

/** Writes files into target and records their digests in the target manifest. Other manifest rows are kept. */
async function publishReferenceFiles(target: string, files: readonly IRecordedFile[]): Promise<void> {
  const manifest = await readManifest(target);
  await Deno.mkdir(target, { recursive: true });
  for (const file of files) {
    await Deno.writeTextFile(join(target, file.name), file.text);
    manifest.files[file.name] = await sha256Hex(file.text);
  }
  await Deno.writeTextFile(
    join(target, MANIFEST),
    encode({ schema_version: SCHEMA_VERSION, reference_parent: REFERENCE, files: sortedDigests(manifest.files) }),
  );
}

/** Verifies snapshot, collects every group inside it and writes the files and their digests into target.
 *  A different checkout, submodule pin or lockfile is refused before collection and before target is touched. */
export async function writeScenarioRunnerReference(
  snapshot: string,
  target: string,
  scenarios: readonly string[] = [],
): Promise<void> {
  await verifyCompatibleChatSnapshot(snapshot);
  const files = await collectInSnapshot(snapshot, scenarios);
  const names = files.map((file) => file.name).sort();
  if (JSON.stringify(names) !== JSON.stringify([...SCENARIO_RUNNER_GROUPS].sort())) {
    throw new Error(`collector returned ${names.join(", ")}`);
  }
  await publishReferenceFiles(target, files);
}

interface IRunManifest {
  readonly scenarioId?: string;
  readonly outcome?: string;
}

/** Reads every run manifest under output and returns one pass or fail verdict per scenario, sorted by ID. */
export async function readBaselineVerdicts(output: string): Promise<{ id: string; verdict: string }[]> {
  const verdicts: { id: string; verdict: string }[] = [];
  for await (const entry of walk(output, { includeDirs: false, match: [new RegExp(`${RUN_MANIFEST}$`)] })) {
    const manifest: IRunManifest = JSON.parse(await Deno.readTextFile(entry.path));
    if (!manifest.scenarioId) throw new Error(`${entry.path}: no scenarioId`);
    verdicts.push({ id: manifest.scenarioId, verdict: manifest.outcome === SUCCESS ? "pass" : "fail" });
  }
  if (verdicts.length === 0) throw new Error(`no ${RUN_MANIFEST} under ${output}`);
  return verdicts.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
}

/** Writes baseline.json from the run manifests under output and records its digest in the target manifest. */
async function writeScenarioBaseline(output: string, target: string): Promise<void> {
  const value = {
    schema_version: SCHEMA_VERSION,
    suite: SUITE,
    reference: REFERENCE,
    lockfile: LOCKFILE,
    config_patch: BASELINE_CONFIG_PATCH,
    verdicts: await readBaselineVerdicts(output),
  };
  await publishReferenceFiles(target, [{ name: BASELINE, text: `${JSON.stringify(value, null, 2)}\n` }]);
}

function cliScenarios(): readonly string[] | undefined {
  const raw = argValue(Deno.args, "scenarios");
  if (raw === undefined) return undefined;
  const ids = raw.split(",").map((id) => id.trim());
  if (ids.length === 0 || ids.some((id) => id === "")) {
    throw new Error("--scenarios requires a comma-separated list of scenario ids");
  }
  return ids;
}

if (import.meta.main && argValue(Deno.args, "baseline-output")) {
  const target = resolve(argValue(Deno.args, "target") ?? TARGET);
  await writeScenarioBaseline(resolve(argValue(Deno.args, "baseline-output") ?? "."), target);
} else if (import.meta.main) {
  const scenarios = cliScenarios();
  const supplied = argValue(Deno.args, "snapshot");
  const target = resolve(argValue(Deno.args, "target") ?? TARGET);
  const temporary = supplied ? undefined : await Deno.makeTempDir({ prefix: "scenario-runner-" });
  const snapshot = supplied ? resolve(supplied) : join(temporary ?? ".", "snapshot");
  try {
    if (temporary) await prepareScenarioRunnerSnapshot(snapshot);
    await writeScenarioRunnerReference(snapshot, target, scenarios ?? []);
  } finally {
    if (temporary) await Deno.remove(temporary, { recursive: true });
  }
}
