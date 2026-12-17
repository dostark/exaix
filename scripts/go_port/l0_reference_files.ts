#!/usr/bin/env -S deno run -A
/**
 * @module GoPortL0ReferenceFiles
 * @path scripts/go_port/l0_reference_files.ts
 * @description Shared writer of the Layer 0 reference fixtures of the Go port. A recorder names its collector and the
 * fixture files it owns; this module verifies the frozen a956e0c8a snapshot, runs the collector as the main module of a
 * pinned adapter in that snapshot, writes the files and merges their digests into the shared manifest. This host
 * module imports no TypeScript source that a collector records.
 * Usage: imported by the Layer 0 reference recorders.
 * @architectural-layer Tooling
 */
import { fromFileUrl, join, resolve, toFileUrl } from "@std/path";
import { argValue } from "./cli_args.ts";
import { prepareCompatibleChatSnapshot, verifyCompatibleChatSnapshot } from "./compatible_chat_reference.ts";
import { runPinnedAdapter } from "./core_l1_adapter.ts";
import { sha256Hex } from "./snapshot_manifest.ts";

/** One recorder: its collector source file, the fixture files it owns, its scratch prefix and optional permissions. */
export interface IL0ReferenceRecorder {
  readonly collector: string;
  readonly groups: readonly string[];
  readonly scratchPrefix: string;
  readonly permissions?: readonly string[];
}

/** The pinned parent commit of every Layer 0 reference fixture. */
const L0_REFERENCE_PARENT = "a956e0c8a413919cd0be3099eaec83e2b100b9fc";
/** The committed Layer 0 reference directory of the Go repository. */
const L0_REFERENCE_TARGET = join(
  fromFileUrl(new URL("../../", import.meta.url)),
  "exaix-go",
  "internal",
  "core",
  "l0",
  "testdata",
  "reference",
);
const MANIFEST = "manifest.json";
const SCHEMA_VERSION = 1;
const PACKAGE_IMPORT = "../../packages/";

interface IRecordedFile {
  readonly name: string;
  readonly text: string;
}

interface IReferenceManifest {
  schema_version: number;
  reference_parent: string;
  files: Record<string, string>;
}

/** Rewrites the collector's package imports to files of the snapshot, so they never resolve to the live checkout. */
function snapshotCollectorSource(source: string, snapshot: string): string {
  const packages = `${toFileUrl(join(snapshot, "packages")).href}/`;
  const rewritten = source.replaceAll(`from "${PACKAGE_IMPORT}`, `from "${packages}`);
  if (/from "\.\.?\//.test(rewritten)) throw new Error("the collector has a relative import outside packages/");
  return rewritten;
}

const SCRATCH_READ_TOKEN = "--allow-read=<scratch>";
const GREP_RUN_PERMISSION = "--allow-run=grep";

/** Validates optional recorder permissions so only scratch reads and grep execution are permitted. */
function resolveRecorderPermissions(
  permissions: readonly string[],
  scratch: string,
): string[] {
  if (permissions.length === 0) return [];
  const scratchRead = `--allow-read=${scratch}`;
  const resolved: string[] = [];
  for (const flag of permissions) {
    if (flag === SCRATCH_READ_TOKEN || flag === scratchRead) {
      resolved.push(scratchRead);
    } else if (flag === GREP_RUN_PERMISSION) {
      resolved.push(GREP_RUN_PERMISSION);
    } else {
      throw new Error(`unsupported recorder permission: ${flag}`);
    }
  }
  return resolved;
}

/** Runs the collector as the main module of a pinned adapter in the verified snapshot. */
async function collectInSnapshot(snapshot: string, recorder: IL0ReferenceRecorder): Promise<IRecordedFile[]> {
  const source = snapshotCollectorSource(await Deno.readTextFile(recorder.collector), snapshot);
  const scratch = await Deno.makeTempDir({ prefix: recorder.scratchPrefix });
  try {
    const extraPermissions = resolveRecorderPermissions(recorder.permissions ?? [], scratch);
    const output = await runPinnedAdapter(snapshot, source, "{}", { TMPDIR: scratch }, [
      "--cached-only",
      `--allow-write=${scratch}`,
      ...extraPermissions,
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
      return { schema_version: SCHEMA_VERSION, reference_parent: L0_REFERENCE_PARENT, files: {} };
    }
    throw error;
  }
  const manifest: IReferenceManifest = JSON.parse(raw);
  if (manifest.schema_version !== SCHEMA_VERSION || manifest.reference_parent !== L0_REFERENCE_PARENT) {
    throw new Error("target manifest provenance differs");
  }
  return manifest;
}

/** Verifies snapshot, collects the recorder's files inside it and writes the files and their digests into target.
 *  A different checkout, submodule pin or lockfile is refused before collection and before target is touched. */
export async function writeL0Reference(
  snapshot: string,
  target: string,
  recorder: IL0ReferenceRecorder,
): Promise<void> {
  await verifyCompatibleChatSnapshot(snapshot);
  const manifest = await readManifest(target);
  const files = await collectInSnapshot(snapshot, recorder);
  const names = files.map((file) => file.name).sort();
  if (JSON.stringify(names) !== JSON.stringify([...recorder.groups].sort())) {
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
    encode({ schema_version: manifest.schema_version, reference_parent: L0_REFERENCE_PARENT, files: sortedFiles }),
  );
}

/** Runs one recorder from the command line. `--snapshot=<dir>` reuses a verified snapshot.
 *  Without it, a temporary snapshot is cloned. `--target=<dir>` replaces the reference directory. */
export async function recordL0ReferenceFromArgs(
  args: readonly string[],
  recorder: IL0ReferenceRecorder,
): Promise<void> {
  const supplied = argValue(args, "snapshot");
  const target = resolve(argValue(args, "target") ?? L0_REFERENCE_TARGET);
  const temporary = supplied ? undefined : await Deno.makeTempDir({ prefix: recorder.scratchPrefix });
  const snapshot = supplied ? resolve(supplied) : join(temporary ?? ".", "snapshot");
  try {
    if (temporary) await prepareCompatibleChatSnapshot(snapshot);
    await writeL0Reference(snapshot, target, recorder);
  } finally {
    if (temporary) await Deno.remove(temporary, { recursive: true });
  }
}
