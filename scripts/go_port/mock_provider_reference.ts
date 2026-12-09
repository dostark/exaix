#!/usr/bin/env -S deno run -A
/**
 * @module GoPortMockProviderReference
 * @path scripts/go_port/mock_provider_reference.ts
 * @description Records the Phase 260 provider selection, mock provider, token, pricing and rate limit fixtures from a verified frozen checkout.
 * @architectural-layer Tooling
 * Usage: deno run -A scripts/go_port/mock_provider_reference.ts [--snapshot=<dir>] [--target=<dir>]
 */
import { parse } from "@std/toml";
import { fromFileUrl, join, resolve, toFileUrl } from "@std/path";
import { z } from "zod";
import { argValue } from "./cli_args.ts";
import {
  CALL_SITE_CASES,
  CONSTRUCTED_CASES,
  CONTRACT_CASES,
  COUNT_MODELS,
  EXPECTATION_CASES,
  HASH_PROMPTS,
  type ISelectionCase,
  JUDGE_CASES,
  MOCK_PROVIDER_FIXTURES,
  PATTERN_PROMPTS,
  PRICING_ROUTES,
  PRICING_USAGES,
  PROJECTION_PROMPTS,
  RATE_SCENARIOS,
  REPLAY_SCENARIOS,
  SELECTION_CASES,
  TOKEN_MODELS,
  TOKEN_TEXTS,
  UNIQUE_CASES,
} from "./mock_provider_cases.ts";
import { MOCK_PROVIDER_ORACLE } from "./mock_provider_oracle.ts";
import { prepareCompatibleChatSnapshot, verifyCompatibleChatSnapshot } from "./compatible_chat_reference.ts";
import { withPinnedAdapterCommand } from "./core_l1_adapter.ts";
import { sha256Hex, sortedDigests, type TJsonValue } from "./snapshot_manifest.ts";

const ROOT = fromFileUrl(new URL("../../", import.meta.url));
const TARGET = join(ROOT, "exaix-go", "internal", "core", "l0", "testdata", "reference");
const REFERENCE = "a956e0c8a413919cd0be3099eaec83e2b100b9fc";
const LOCK_SHA256 = "7dfc040c77813c791a86d7c79162438668e33a7a1688ef3cb6961bf6d5dae6ef";
const SUITE = "mock-provider-v1";
const MANIFEST = "manifest.json";
const SCHEMA_VERSION = 1;
const ORACLE_DEADLINE_MS = 120_000;
const PORTED_PROVIDERS = ["mock", "openai-chat"];
const STRATEGY_PROMPTS = ["Implement the login page with tests.", "Please fix the bug.", "Hello there."];
const AUTHORED_ROOT = ".";

const JsonObject = z.record(z.string(), z.json());
const ConstructedObservations = z.array(z.object({ id: z.string(), calls: z.json() }));
const Observations = z.object({
  registered_providers: z.array(z.string()),
  selection: z.array(z.object({ id: z.string(), reference: z.json() })),
  mock: JsonObject,
  tokens: JsonObject,
  pricing: JsonObject,
  rate: JsonObject,
});

type TObservations = z.infer<typeof Observations>;

interface IManifest {
  readonly schema_version: number;
  readonly reference_parent: string;
  readonly files: Readonly<Record<string, string>>;
}

/** Clones the pinned reference used by every frozen provider recorder. */
export async function prepareMockProviderSnapshot(snapshot: string): Promise<void> {
  await prepareCompatibleChatSnapshot(snapshot);
}

function frozenConfigOf(authored: string): TJsonValue {
  const value = JsonObject.parse(parse(authored));
  const system = JsonObject.parse(value.system ?? {});
  return { ...value, system: { root: AUTHORED_ROOT, ...system } };
}

async function observe(snapshot: string): Promise<TObservations> {
  const root = new URL("./", toFileUrl(join(snapshot, "deno.json"))).href;
  const request = JSON.stringify({
    root,
    selection: SELECTION_CASES.map((entry) => ({ id: entry.id, env: entry.env, config: frozenConfigOf(entry.config) })),
    hash_prompts: HASH_PROMPTS,
    pattern_prompts: PATTERN_PROMPTS,
    strategy_prompts: STRATEGY_PROMPTS,
    replay_scenarios: REPLAY_SCENARIOS,
    contract_cases: CONTRACT_CASES,
    call_site_cases: CALL_SITE_CASES,
    unique_cases: UNIQUE_CASES,
    expectation_cases: EXPECTATION_CASES,
    judge_cases: JUDGE_CASES,
    constructed_cases: CONSTRUCTED_CASES,
    token_models: TOKEN_MODELS,
    token_texts: TOKEN_TEXTS,
    count_models: COUNT_MODELS,
    projection_prompts: PROJECTION_PROMPTS,
    pricing_routes: PRICING_ROUTES,
    pricing_usages: PRICING_USAGES,
    rate_scenarios: RATE_SCENARIOS,
  });
  return await withPinnedAdapterCommand({
    snapshot,
    source: MOCK_PROVIDER_ORACLE,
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
    return Observations.parse(JSON.parse(decoder.decode(result.stdout)));
  });
}

function pretty(value: TJsonValue): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function provenance(body: Readonly<Record<string, TJsonValue>>): string {
  return pretty({ suite: SUITE, reference_parent: REFERENCE, lock_sha256: LOCK_SHA256, ...body });
}

function goSelection(entry: ISelectionCase): TJsonValue {
  if (entry.goReason) return { reason: entry.goReason };
  if (entry.goModel) return { model: entry.goModel, provider_id: `openai-chat-${entry.goModel}` };
  return null;
}

function selectionFile(observed: TObservations): string {
  const references = observed.selection;
  const cases = SELECTION_CASES.map((entry, index) => {
    const reference = references[index];
    if (reference?.id !== entry.id) throw new Error(`missing selection observation: ${entry.id}`);
    return {
      id: entry.id,
      config: entry.config,
      env: entry.env,
      reference: reference.reference,
      go: goSelection(entry),
      divergence: entry.divergence ?? null,
    };
  });
  return provenance({ registered_providers: observed.registered_providers, ported_providers: PORTED_PROVIDERS, cases });
}

function mockFile(observed: TObservations): string {
  const mock = observed.mock;
  const references = ConstructedObservations.parse(mock.constructed);
  const constructed = CONSTRUCTED_CASES.map((entry, index) => {
    const reference = references[index];
    if (reference?.id !== entry.id) throw new Error(`missing constructed observation: ${entry.id}`);
    return {
      id: entry.id,
      strategy: entry.strategy,
      responses: entry.responses ?? null,
      error_message: entry.errorMessage ?? null,
      calls: reference.calls,
      go: entry.goReason ? { reason: entry.goReason } : null,
      divergence: entry.divergence ?? null,
    };
  });
  return provenance({ ...mock, constructed });
}

/** Serializes every observed area into its own fixture file. */
function serialize(observed: TObservations): Record<string, string> {
  return {
    [MOCK_PROVIDER_FIXTURES.selection]: selectionFile(observed),
    [MOCK_PROVIDER_FIXTURES.mock]: mockFile(observed),
    [MOCK_PROVIDER_FIXTURES.tokens]: provenance(observed.tokens),
    [MOCK_PROVIDER_FIXTURES.pricing]: provenance(observed.pricing),
    [MOCK_PROVIDER_FIXTURES.rate]: provenance(observed.rate),
  };
}

async function readManifest(target: string): Promise<IManifest> {
  if (!(await Deno.lstat(target)).isDirectory) throw new Error("invalid target reference directory");
  const path = join(target, MANIFEST);
  if (!(await Deno.lstat(path)).isFile) throw new Error("invalid target manifest");
  const manifest: IManifest = JSON.parse(await Deno.readTextFile(path));
  if (manifest.schema_version !== SCHEMA_VERSION || manifest.reference_parent !== REFERENCE) {
    throw new Error("target manifest provenance differs");
  }
  const owned = new Set<string>(Object.values(MOCK_PROVIDER_FIXTURES));
  const entries = await Array.fromAsync(Deno.readDir(target));
  const names = entries.map((entry) => entry.name).filter((name) => name !== MANIFEST && !owned.has(name)).sort();
  const listed = Object.keys(manifest.files).filter((name) => !owned.has(name)).sort();
  if (names.join("\n") !== listed.join("\n")) throw new Error("target manifest file set differs");
  for (const name of names) {
    const path = join(target, name);
    if (!(await Deno.lstat(path)).isFile || await sha256Hex(await Deno.readFile(path)) !== manifest.files[name]) {
      throw new Error(`target fixture differs: ${name}`);
    }
  }
  return manifest;
}

/** Reads the published digests of this recorder's files so other Layer 0 recorders can preserve them. */
export async function publishedMockProviderDigests(target: string): Promise<Record<string, string>> {
  const path = join(target, MANIFEST);
  try {
    await Deno.lstat(path);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return {};
    throw error;
  }
  const manifest: IManifest = JSON.parse(await Deno.readTextFile(path));
  const digests: Record<string, string> = {};
  for (const name of Object.values(MOCK_PROVIDER_FIXTURES)) {
    if (manifest.files[name] !== undefined) digests[name] = manifest.files[name];
  }
  return digests;
}

async function publish(target: string, files: Readonly<Record<string, string>>, manifest: IManifest): Promise<void> {
  const digests: Record<string, string> = { ...manifest.files };
  const scratch = await Deno.makeTempDir({ dir: target, prefix: ".mock-provider-" });
  try {
    for (const [name, body] of Object.entries(files)) {
      digests[name] = await sha256Hex(body);
      await Deno.writeTextFile(join(scratch, name), body);
    }
    await Deno.writeTextFile(join(scratch, MANIFEST), pretty({ ...manifest, files: sortedDigests(digests) }));
    for (const name of Object.keys(files)) await Deno.rename(join(scratch, name), join(target, name));
    await Deno.rename(join(scratch, MANIFEST), join(target, MANIFEST));
  } finally {
    await Deno.remove(scratch, { recursive: true });
  }
}

/** Records the pinned provider fixtures while preserving every other verified Layer 0 fixture. */
export async function writeMockProviderReference(snapshot: string, target: string): Promise<void> {
  await verifyCompatibleChatSnapshot(snapshot);
  const manifest = await readManifest(target);
  await publish(target, serialize(await observe(snapshot)), manifest);
}

if (import.meta.main) {
  const supplied = argValue(Deno.args, "snapshot");
  const target = resolve(argValue(Deno.args, "target") ?? TARGET);
  const temporary = supplied ? undefined : await Deno.makeTempDir({ prefix: "mock-provider-" });
  const snapshot = supplied ? resolve(supplied) : join(temporary ?? ".", "snapshot");
  try {
    if (temporary) await prepareMockProviderSnapshot(snapshot);
    await writeMockProviderReference(snapshot, target);
  } finally {
    if (temporary) await Deno.remove(temporary, { recursive: true });
  }
}
