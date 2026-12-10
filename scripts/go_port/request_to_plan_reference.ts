#!/usr/bin/env -S deno run -A
/**
 * @module GoPortRequestToPlanReference
 * @path scripts/go_port/request_to_plan_reference.ts
 * @description Records the request-to-plan reference cases for the Go differential fixtures. The cases are
 * collected inside a verified clone of the frozen a956e0c8a checkout, its submodule pins and its lockfile, never
 * from the live checkout. This host module imports no TypeScript source that it records.
 * @architectural-layer Tooling
 * Usage: deno run -A scripts/go_port/request_to_plan_reference.ts [--snapshot=<dir>] [--target=<dir>]
 */
import { fromFileUrl, join, resolve, toFileUrl } from "@std/path";
import { argValue } from "./cli_args.ts";
import { prepareCompatibleChatSnapshot, verifyCompatibleChatSnapshot } from "./compatible_chat_reference.ts";
import { runPinnedAdapter } from "./core_l1_adapter.ts";
import { sha256Hex } from "./snapshot_manifest.ts";

const ROOT = fromFileUrl(new URL("../../", import.meta.url));
const TARGET = join(ROOT, "exaix-go", "internal", "core", "l0", "testdata", "reference");
const REFERENCE = "a956e0c8a413919cd0be3099eaec83e2b100b9fc";
const MANIFEST = "manifest.json";
const SCHEMA_VERSION = 1;
const COLLECTOR = "request_to_plan_collect.ts";
const COLLECTOR_SOURCE = fromFileUrl(new URL(`./${COLLECTOR}`, import.meta.url));
const PACKAGE_IMPORT = "../../packages/";

/** The request-to-plan fixture files that this recorder owns. */
export const REQUEST_TO_PLAN_GROUPS: readonly string[] = [
  "request_file.json",
  "planning_prompt.json",
  "plan_parse.json",
  "plan_render.json",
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
export async function prepareRequestToPlanSnapshot(snapshot: string): Promise<void> {
  await prepareCompatibleChatSnapshot(snapshot);
}

/** Rewrites the collector's package imports to files of the snapshot, so they never resolve to the live checkout. */
function snapshotCollectorSource(source: string, snapshot: string): string {
  const packages = `${toFileUrl(join(snapshot, "packages")).href}/`;
  const rewritten = source.replaceAll(`from "${PACKAGE_IMPORT}`, `from "${packages}`);
  if (/from "\.\.?\//.test(rewritten)) throw new Error("the collector has a relative import outside packages/");
  return rewritten;
}

/** Runs the collector as the main module of a pinned adapter in the verified snapshot. */
async function collectInSnapshot(snapshot: string): Promise<IRecordedFile[]> {
  const source = snapshotCollectorSource(await Deno.readTextFile(COLLECTOR_SOURCE), snapshot);
  const scratch = await Deno.makeTempDir({ prefix: "request-to-plan-collect-" });
  try {
    const output = await runPinnedAdapter(snapshot, source, "{}", { TMPDIR: scratch }, [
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

/** Verifies snapshot, collects every group inside it and writes the files and their digests into target.
 *  A different checkout, submodule pin or lockfile is refused before collection and before target is touched. */
export async function writeRequestToPlanReference(snapshot: string, target: string): Promise<void> {
  await verifyCompatibleChatSnapshot(snapshot);
  const manifest = await readManifest(target);
  const files = await collectInSnapshot(snapshot);
  const names = files.map((file) => file.name).sort();
  if (JSON.stringify(names) !== JSON.stringify([...REQUEST_TO_PLAN_GROUPS].sort())) {
    throw new Error(`collector returned ${names.join(", ")}`);
  }
  await Deno.mkdir(target, { recursive: true });
  for (const file of files) {
    await Deno.writeTextFile(join(target, file.name), file.text);
    manifest.files[file.name] = await sha256Hex(file.text);
  }
  const sortedFiles = Object.fromEntries(
    Object.entries(manifest.files).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)),
  );
  await Deno.writeTextFile(
    join(target, MANIFEST),
    encode({ schema_version: manifest.schema_version, reference_parent: REFERENCE, files: sortedFiles }),
  );
}

if (import.meta.main) {
  const supplied = argValue(Deno.args, "snapshot");
  const target = resolve(argValue(Deno.args, "target") ?? TARGET);
  const temporary = supplied ? undefined : await Deno.makeTempDir({ prefix: "request-to-plan-" });
  const snapshot = supplied ? resolve(supplied) : join(temporary ?? ".", "snapshot");
  try {
    if (temporary) await prepareRequestToPlanSnapshot(snapshot);
    await writeRequestToPlanReference(snapshot, target);
  } finally {
    if (temporary) await Deno.remove(temporary, { recursive: true });
  }
}
