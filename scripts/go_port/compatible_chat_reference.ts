#!/usr/bin/env -S deno run -A
/**
 * @module GoPortCompatibleChatReference
 * @path scripts/go_port/compatible_chat_reference.ts
 * @description Records the Phase 259 compatible chat package fixture from a verified frozen checkout.
 * @architectural-layer Tooling
 * Usage: deno run -A scripts/go_port/compatible_chat_reference.ts [--snapshot=<dir>] [--target=<dir>]
 */
import { fromFileUrl, join, resolve, toFileUrl } from "@std/path";
import { argValue } from "./cli_args.ts";
import {
  COMPATIBLE_CHAT_FIXTURE,
  FIXTURE_KEY,
  type IRouteCase,
  PROMPT,
  RESPONSE_CASES,
  ROUTE_CASES,
  TRACE_ID,
  VALID_REPLY,
} from "./compatible_chat_cases.ts";
import { COMPATIBLE_CHAT_ORACLE } from "./compatible_chat_oracle.ts";
import { verifySnapshotRevision } from "./conformance/generate.ts";
import { withPinnedAdapterCommand } from "./core_l1_adapter.ts";
import { cloneSnapshot, gitOutput } from "./preserve_snapshot.ts";
import { sha256Hex, sortedDigests, type TJsonValue } from "./snapshot_manifest.ts";

const ROOT = fromFileUrl(new URL("../../", import.meta.url));
const TARGET = join(ROOT, "exaix-go", "internal", "core", "l0", "testdata", "reference");
const REFERENCE = "a956e0c8a413919cd0be3099eaec83e2b100b9fc";
const LOCK_SHA256 = "7dfc040c77813c791a86d7c79162438668e33a7a1688ef3cb6961bf6d5dae6ef";
const SUBMODULES = {
  "exaix-team": "bfb945d8f697eaf12d62aa1679749dfef1032ed6",
  "unslop-ts": "0fb8800263705f0a42d9f42bed9b1f7cb6fa7625",
};
const SUITE = "compatible-chat-v1";
const FILENAME = COMPATIBLE_CHAT_FIXTURE;
const MANIFEST = "manifest.json";
const SCHEMA_VERSION = 1;
const ORACLE_DEADLINE_MS = 60_000;

interface IQualifiedRoute {
  readonly reason?: string;
  readonly model?: string;
  readonly provider_id?: string;
  readonly endpoint?: string;
  readonly origin?: string;
  readonly credentials?: readonly { readonly name: string }[];
}

interface IObservedRoute {
  readonly id: string;
  readonly qualified: IQualifiedRoute;
  readonly observed: IQualifiedRoute;
}

interface IOracleObservations {
  readonly routes: readonly IObservedRoute[];
  readonly requests: readonly TJsonValue[];
  readonly responses: readonly TJsonValue[];
  readonly traces: TJsonValue;
  readonly response_limit: number;
}

interface IManifest {
  readonly schema_version: number;
  readonly reference_parent: string;
  readonly files: Readonly<Record<string, string>>;
}

/** Clones the pinned reference and the workspace submodules used by the frozen Deno config. */
export async function prepareCompatibleChatSnapshot(snapshot: string): Promise<void> {
  await cloneSnapshot({ parent: REFERENCE, submodules: SUBMODULES }, snapshot, ROOT);
}

/** Checks the pinned revisions, the lockfile digest and a clean tree. */
export async function verifyCompatibleChatSnapshot(snapshot: string): Promise<void> {
  await verifySnapshotRevision(snapshot, REFERENCE);
  const lock = await Deno.readFile(join(snapshot, "deno.lock"));
  if (await sha256Hex(lock) !== LOCK_SHA256) throw new Error("snapshot lockfile differs");
  for (const [name, revision] of Object.entries(SUBMODULES)) {
    await verifySnapshotRevision(join(snapshot, name), revision);
  }
  if (await gitOutput(snapshot, ["status", "--porcelain", "--ignore-submodules=none"])) {
    throw new Error("snapshot is not clean");
  }
}

function authoredConfig(entry: IRouteCase): string {
  const values = {
    profile: entry.profile,
    endpoint: entry.endpoint,
    model: entry.compatibleModel,
    allow_insecure_loopback: entry.allowLoopback,
    max_response_bytes: entry.maxResponseBytes,
    key_env: entry.keyEnv,
  };
  return [
    "[system]",
    "[ai]",
    'provider = "openai-chat"',
    ...tomlValues({ model: entry.model, base_url: entry.baseURL }),
    "[ai.compatible]",
    ...tomlValues(values),
    ...(entry.headers ? ["[ai.compatible.headers]", ...tomlValues(entry.headers)] : []),
    "",
  ].join("\n");
}

function tomlValues(values: Readonly<Record<string, string | boolean | number | undefined>>): string[] {
  return Object.entries(values).flatMap(([name, value]) =>
    value === undefined ? [] : [
      `${JSON.stringify(name)} = ${JSON.stringify(value)}`,
    ]
  );
}

function goExpectation(entry: IRouteCase, qualified: IQualifiedRoute, responseLimit: number): object | undefined {
  if (entry.goReason) return { reason: entry.goReason };
  if (entry.goModel && !qualified.reason) {
    return {
      endpoint: qualified.endpoint,
      origin: qualified.origin,
      model: entry.goModel,
      provider_id: `openai-chat-${entry.goModel}`,
      key_env: qualified.credentials?.[0]?.name,
      max_response_bytes: entry.maxResponseBytes ?? responseLimit,
    };
  }
  if (entry.profile !== "local-test") return undefined;
  if (qualified.reason) return { reason: qualified.reason };
  return {
    endpoint: qualified.endpoint,
    origin: qualified.origin,
    model: qualified.model,
    provider_id: qualified.provider_id,
    key_env: "EXA_COMPAT_TEST_API_KEY",
    max_response_bytes: entry.maxResponseBytes ?? responseLimit,
  };
}

async function observe(snapshot: string): Promise<IOracleObservations> {
  const root = new URL("./", toFileUrl(join(snapshot, "deno.json"))).href;
  const request = JSON.stringify({
    root,
    key: FIXTURE_KEY,
    trace: TRACE_ID,
    prompt: PROMPT,
    routes: ROUTE_CASES,
    responses: RESPONSE_CASES,
    valid_reply: VALID_REPLY,
    invalid_reply: RESPONSE_CASES.find(({ id }) => id === "wrong-total")?.raw,
  });
  return await withPinnedAdapterCommand({
    snapshot,
    source: COMPATIBLE_CHAT_ORACLE,
    request,
    env: {},
    permissions: ["--cached-only"],
  }, async (options) => {
    const result = await new Deno.Command("deno", {
      ...options,
      stdout: "piped",
      stderr: "piped",
      signal: AbortSignal.timeout(ORACLE_DEADLINE_MS),
    }).output();
    const decoder = new TextDecoder();
    if (!result.success) throw new Error(decoder.decode(result.stderr).trim());
    return JSON.parse(decoder.decode(result.stdout));
  });
}

function serialize(observations: IOracleObservations): string {
  const routes = ROUTE_CASES.map((entry, index) => {
    const reference = observations.routes[index];
    if (reference?.id !== entry.id) throw new Error(`missing route observation: ${entry.id}`);
    const go = goExpectation(entry, reference.qualified, observations.response_limit);
    return { id: entry.id, config: authoredConfig(entry), reference, go_route: go, divergence: entry.divergence };
  });
  return pretty({
    suite: SUITE,
    reference_parent: REFERENCE,
    lock_sha256: LOCK_SHA256,
    routes,
    requests: observations.requests,
    responses: observations.responses,
    traces: observations.traces,
  });
}

function pretty<T>(value: T): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

async function readManifest(target: string): Promise<IManifest> {
  const directory = await Deno.lstat(target);
  if (!directory.isDirectory) throw new Error("invalid target reference directory");
  const path = join(target, MANIFEST);
  if (!(await Deno.lstat(path)).isFile) throw new Error("invalid target manifest");
  const manifest: IManifest = JSON.parse(await Deno.readTextFile(path));
  if (manifest.schema_version !== SCHEMA_VERSION || manifest.reference_parent !== REFERENCE) {
    throw new Error("target manifest provenance differs");
  }
  const entries = await Array.fromAsync(Deno.readDir(target));
  const names = entries.map((entry) => entry.name).filter((name) => name !== MANIFEST).sort();
  if (names.join("\n") !== Object.keys(manifest.files).sort().join("\n")) {
    throw new Error("target manifest file set differs");
  }
  for (const entry of entries) {
    if (entry.name === MANIFEST) continue;
    if (
      !entry.isFile || await sha256Hex(await Deno.readFile(join(target, entry.name))) !== manifest.files[entry.name]
    ) {
      throw new Error(`target fixture differs: ${entry.name}`);
    }
  }
  return manifest;
}

/** Reads the published digest so other Layer 0 recorders can preserve this fixture. */
export async function publishedCompatibleChatDigest(target: string): Promise<string | undefined> {
  try {
    await Deno.lstat(join(target, FILENAME));
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return undefined;
    throw error;
  }
  return (await readManifest(target)).files[FILENAME];
}

async function publish(target: string, fixture: string, manifest: IManifest): Promise<void> {
  const digest = await sha256Hex(fixture);
  if (manifest.files[FILENAME] === digest) return;
  if (manifest.files[FILENAME]) throw new Error("published compatible chat fixture differs");
  const manifestPath = join(target, MANIFEST);
  const scratch = await Deno.makeTempDir({ dir: target, prefix: ".compatible-chat-" });
  const nextManifest = join(scratch, MANIFEST);
  const nextFixture = join(scratch, FILENAME);
  const path = join(target, FILENAME);
  try {
    await Deno.writeTextFile(
      nextManifest,
      pretty({ ...manifest, files: sortedDigests({ ...manifest.files, [FILENAME]: digest }) }),
    );
    await Deno.writeTextFile(nextFixture, fixture);
    await Deno.link(nextFixture, path);
    try {
      await Deno.rename(nextManifest, manifestPath);
    } catch (error) {
      await Deno.remove(path);
      throw error;
    }
  } finally {
    await Deno.remove(scratch, { recursive: true });
  }
}

/** Adds the exact pinned package fixture while preserving all other verified package fixtures. */
export async function writeCompatibleChatReference(snapshot: string, target: string): Promise<void> {
  await verifyCompatibleChatSnapshot(snapshot);
  const manifest = await readManifest(target);
  const fixture = serialize(await observe(snapshot));
  await publish(target, fixture, manifest);
}

if (import.meta.main) {
  const supplied = argValue(Deno.args, "snapshot");
  const target = resolve(argValue(Deno.args, "target") ?? TARGET);
  const temporary = supplied ? undefined : await Deno.makeTempDir({ prefix: "compatible-chat-" });
  const snapshot = supplied ? resolve(supplied) : join(temporary ?? ".", "snapshot");
  try {
    if (temporary) await prepareCompatibleChatSnapshot(snapshot);
    await writeCompatibleChatReference(snapshot, target);
  } finally {
    if (temporary) await Deno.remove(temporary, { recursive: true });
  }
}
