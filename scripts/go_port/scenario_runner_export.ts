#!/usr/bin/env -S deno run -A
/**
 * @module GoPortScenarioRunnerExport
 * @path scripts/go_port/scenario_runner_export.ts
 * @description Builds the data-only ci-smoke export for the Go scenario runner and its digest manifest. Every file
 * is read from the git tree of the frozen a956e0c8a commit, never from a working tree. The export holds the selected
 * scenario YAML files with their request fixtures, which the classifier reads, and, for the runnable mock cases,
 * their cell configs and the Agents and Skills Blueprints. It holds no executable, symlink or script file.
 * @architectural-layer Tooling
 * Usage: deno run -A scripts/go_port/scenario_runner_export.ts --export=<dir outside the repository> [--repo=<git dir>]
 *        [--reference=<dir>] [--manifest=<file>] [--scenarios=<id,...>]
 */
import type { Opt, Reason } from "@exaix/core/types";
import { extname, fromFileUrl, join, relative, resolve } from "@std/path";
import { parse as parseYaml } from "@std/yaml";
import { argValue } from "./cli_args.ts";
import { sha256Hex } from "./snapshot_manifest.ts";

const ROOT = fromFileUrl(new URL("../../", import.meta.url));
const SCENARIORUN = join(ROOT, "exaix-go", "tools", "scenariorun", "testdata");
const REFERENCE_DIR = join(SCENARIORUN, "reference");
const MANIFEST = join(SCENARIORUN, "ci_smoke_export.json");
const PIN = "a956e0c8a413919cd0be3099eaec83e2b100b9fc";
const SCHEMA_VERSION = 1;
const FRAMEWORK = "tests/scenario_framework";
const BLUEPRINT_TREES: readonly string[] = ["Blueprints/Agents", "Blueprints/Skills"];
const FORBIDDEN_EXTENSIONS: readonly string[] = [".ts", ".js", ".sh"];
const REGULAR_BLOB_MODE = "100644";
const FILE_MODE = 0o644;
const PASS = "pass";
const UNAVAILABLE = "unavailable";
const STAGED = "staged";
const DECLARED_UNUSED = "declared_unused";
const SELECTION = {
  profile: "ci-smoke",
  edition: "solo",
  rule:
    "mode_support has auto; tags have smoke; no tag in manual-only, provider-live, live, docker; edition absent or solo",
};

interface IExportSelection {
  readonly profile: string;
  readonly edition: string;
  readonly rule: string;
}

function selectionFor(scenarios?: Opt<readonly string[], Reason.OptionalInput>): IExportSelection {
  if (scenarios === undefined) return SELECTION;
  return { ...SELECTION, rule: `scenarios: ${scenarios.join(",")}` };
}

function validateScenarioSelection(scenarios: readonly string[], cases: readonly IRecordedCase[]): void {
  if (scenarios.length === 0) throw new Error("--scenarios requires a comma-separated list of scenario ids");
  const known = new Set(cases.map((entry) => entry.id));
  const seen = new Set<string>();
  for (const id of scenarios) {
    if (id.trim() === "") throw new Error("--scenarios requires a comma-separated list of scenario ids");
    if (seen.has(id)) throw new Error(`duplicate scenario ${id}`);
    if (!known.has(id)) throw new Error(`unknown scenario ${id}`);
    seen.add(id);
  }
}

interface IRecordedCell {
  readonly index: number;
  readonly steps: readonly string[];
}

interface IRecordedCase {
  readonly id: string;
  readonly scenario_path: string;
  readonly yaml: string;
  readonly yaml_sha256: string;
  readonly request_fixture: string;
  readonly request_fixture_sha256: string;
  readonly active_cells: readonly IRecordedCell[];
  readonly config_sha256: Readonly<Record<string, string>>;
}

interface IScenarioPortals {
  readonly portals?: readonly { readonly alias: string }[];
  readonly steps: readonly { readonly id: string; readonly args?: readonly string[] }[];
}

interface IPlannedFile {
  readonly export_path: string;
  readonly source_path: string;
  readonly expected?: string;
}

interface ITreeBlob {
  readonly mode: string;
  readonly object: string;
}

/** Runs git in repo without the hook's GIT_* variables, which would point it at another repository. */
async function git(repo: string, args: readonly string[]): Promise<Uint8Array> {
  const env = Object.fromEntries(Object.entries(Deno.env.toObject()).filter(([key]) => !key.startsWith("GIT_")));
  const output = await new Deno.Command("git", { args: ["-C", repo, ...args], env, clearEnv: true }).output();
  if (!output.success) throw new Error(`git ${args.join(" ")}: ${new TextDecoder().decode(output.stderr)}`);
  return output.stdout;
}

/** Lists the blobs under paths in the pinned tree, keyed by path. */
async function treeBlobs(repo: string, paths: readonly string[]): Promise<Map<string, ITreeBlob>> {
  const listing = new TextDecoder().decode(await git(repo, ["ls-tree", "-r", "-z", PIN, "--", ...paths]));
  const blobs = new Map<string, ITreeBlob>();
  for (const record of listing.split("\0").filter((line) => line !== "")) {
    const [meta, path] = record.split("\t");
    const [mode, , object] = meta.split(" ");
    blobs.set(path, { mode, object });
  }
  return blobs;
}

function isInside(parent: string, child: string): boolean {
  const rel = relative(resolve(parent), resolve(child));
  return rel === "" || (!rel.startsWith("..") && !rel.startsWith("/"));
}

function addPlanned(planned: Map<string, IPlannedFile>, file: IPlannedFile): void {
  const existing = planned.get(file.export_path);
  if (existing && existing.source_path !== file.source_path) {
    throw new Error(`${file.export_path} maps to ${existing.source_path} and ${file.source_path}`);
  }
  planned.set(file.export_path, file);
}

/** Records a portal as staged only when a step of the selected cell names its alias. */
function portalDispositions(recorded: IRecordedCase): { scenario_id: string; alias: string; disposition: string }[] {
  // SAFETY: the recorded YAML passed the scenario loader when the case was recorded.
  const scenario = parseYaml(recorded.yaml) as IScenarioPortals;
  const cellSteps = new Set(recorded.active_cells[0]?.steps ?? []);
  const args = scenario.steps.filter((step) => cellSteps.has(step.id)).flatMap((step) => step.args ?? []);
  return (scenario.portals ?? []).map((portal) => ({
    scenario_id: recorded.id,
    alias: portal.alias,
    disposition: args.includes(portal.alias) ? STAGED : DECLARED_UNUSED,
  }));
}

function plannedFiles(cases: readonly IRecordedCase[], runnable: ReadonlySet<string>): Map<string, IPlannedFile> {
  const planned = new Map<string, IPlannedFile>();
  for (const recorded of cases) {
    const source = `${FRAMEWORK}/${recorded.scenario_path}`;
    addPlanned(planned, { export_path: recorded.scenario_path, source_path: source, expected: recorded.yaml_sha256 });
    addPlanned(planned, {
      export_path: recorded.request_fixture,
      source_path: `${FRAMEWORK}/${recorded.request_fixture}`,
      expected: recorded.request_fixture_sha256,
    });
    if (!runnable.has(recorded.id)) continue;
    for (const [config, expected] of Object.entries(recorded.config_sha256)) {
      addPlanned(planned, { export_path: config, source_path: config, expected });
    }
  }
  return planned;
}

async function exportFile(repo: string, exportDir: string, file: IPlannedFile, blobs: ReadonlyMap<string, ITreeBlob>) {
  const blob = blobs.get(file.source_path);
  if (!blob || blob.mode !== REGULAR_BLOB_MODE) throw new Error(`${file.source_path} is not a regular blob at the pin`);
  if (FORBIDDEN_EXTENSIONS.includes(extname(file.export_path).toLowerCase())) {
    throw new Error(`${file.source_path} is a script file`);
  }
  const bytes = await git(repo, ["cat-file", "blob", blob.object]);
  const sha256 = await sha256Hex(bytes);
  if (file.expected !== undefined && file.expected !== sha256) {
    throw new Error(`${file.source_path} differs from the recorded digest`);
  }
  const target = join(exportDir, file.export_path);
  await Deno.mkdir(join(target, ".."), { recursive: true });
  await Deno.writeFile(target, bytes, { mode: FILE_MODE });
  await Deno.chmod(target, FILE_MODE);
  return { export_path: file.export_path, source_path: file.source_path, sha256 };
}

async function assertFreshExportDir(exportDir: string): Promise<void> {
  if (isInside(ROOT, exportDir)) throw new Error(`the export directory ${exportDir} is inside the repository`);
  try {
    for await (const _ of Deno.readDir(exportDir)) throw new Error(`the export directory ${exportDir} is not empty`);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
}

/** Builds the export from the pinned tree of repo into exportDir and writes its digest manifest to manifestPath. */
export async function writeCiSmokeExport(
  repo: string,
  exportDir: string,
  referenceDir: string,
  manifestPath: string,
  scenarios?: Opt<readonly string[], Reason.OptionalInput>,
): Promise<void> {
  await assertFreshExportDir(exportDir);
  const recorded: IRecordedCase[] = JSON.parse(
    await Deno.readTextFile(join(referenceDir, "ci_smoke_cases.json")),
  ).cases;
  if (scenarios !== undefined) validateScenarioSelection(scenarios, recorded);
  const selected = scenarios === undefined ? undefined : new Set(scenarios);
  const cases = selected === undefined ? recorded : recorded.filter((entry) => selected.has(entry.id));
  const baseline: { id: string; verdict: string }[] = JSON.parse(
    await Deno.readTextFile(join(referenceDir, "baseline.json")),
  ).verdicts;
  const runnable = new Set(baseline.filter((entry) => entry.verdict === PASS).map((entry) => entry.id));
  const planned = plannedFiles(cases, runnable);
  const blobs = await treeBlobs(repo, [...[...planned.values()].map((file) => file.source_path), ...BLUEPRINT_TREES]);
  for (const path of blobs.keys()) {
    if (BLUEPRINT_TREES.some((tree) => path.startsWith(`${tree}/`))) {
      addPlanned(planned, { export_path: path, source_path: path });
    }
  }
  const files = [];
  for (const name of [...planned.keys()].sort()) {
    const file = planned.get(name);
    if (file) files.push(await exportFile(repo, exportDir, file, blobs));
  }
  const lines = files.map((file) => `${file.export_path}\t${file.sha256}\n`).sort().join("");
  const manifest = {
    schema_version: SCHEMA_VERSION,
    reference: PIN,
    selection: selectionFor(scenarios),
    cases: cases.map((entry) => ({
      id: entry.id,
      verdict: runnable.has(entry.id) ? PASS : UNAVAILABLE,
    })),
    portals: cases.filter((entry) => runnable.has(entry.id)).flatMap(portalDispositions),
    files,
    export_sha256: await sha256Hex(lines),
  };
  await Deno.writeTextFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
}

function cliScenarios(): readonly string[] | undefined {
  const raw = argValue(Deno.args, "scenarios");
  if (raw === undefined) return undefined;
  return raw.split(",").map((id) => id.trim());
}

if (import.meta.main) {
  const exportDir = argValue(Deno.args, "export");
  if (!exportDir) throw new Error("--export=<dir> is required");
  await writeCiSmokeExport(
    resolve(argValue(Deno.args, "repo") ?? ROOT),
    resolve(exportDir),
    resolve(argValue(Deno.args, "reference") ?? REFERENCE_DIR),
    resolve(argValue(Deno.args, "manifest") ?? MANIFEST),
    cliScenarios(),
  );
}
