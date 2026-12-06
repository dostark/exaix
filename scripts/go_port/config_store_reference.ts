#!/usr/bin/env -S deno run -A
/**
 * @module GoPortConfigStoreReference
 * @path scripts/go_port/config_store_reference.ts
 * @description Records pinned configuration commands and publishes an immutable fixture generation.
 * @architectural-layer Script
 * Usage: deno run -A scripts/go_port/config_store_reference.ts --snapshot=<dir> [--target=<dir> | --live-with=<binary>]
 */
import { dirname, join, resolve } from "@std/path";
import { z } from "zod";
import { argValue } from "./cli_args.ts";
import { CONFIG_STORE_CASES, type IConfigStoreCase } from "./config_store_cases.ts";
import { readLiveConfigStore } from "./config_store_live.ts";
import { loadManifest, verifySnapshot, verifySnapshotRevision } from "./conformance/generate.ts";
import type { ISnapshotManifest } from "./conformance/generate.ts";
import { runPinnedAdapter } from "./core_l1_adapter.ts";
import { sha256Hex } from "./snapshot_manifest.ts";
import { STORAGE_LOCKFILE_SHA256, STORAGE_REFERENCE_REVISION } from "./storage_reference.ts";

const SUITE = "solo-config-storage-reads-v1";
const MANIFEST = "manifest.json";
const CASES = "cases.json";
const FORMAT_VERSION = 1;
const JSON_INDENT = 2;
const RESULT_PREFIX = "RESULT:";
const FIRST_LINE = 0;
const SUCCESS = 0;
const DEFAULT_TARGET = join(
  import.meta.dirname ?? ".",
  "../../exaix-go/internal/platform/configstore/testdata/reference",
);

const Presence = z.object({ startup: z.boolean(), store: z.boolean() });
const Command = z.object({
  argv: z.array(z.string()),
  stdout: z.string(),
  stderr: z.string(),
  exit_code: z.number().int(),
  before: Presence,
  after: Presence,
});
const Observation = z.object({
  id: z.string(),
  encoding: z.string().nullable(),
  tables: z.array(z.object({ name: z.string(), sql: z.string() })),
  rows: z.array(z.object({
    id: z.number().int(),
    key: z.string(),
    value: z.string().nullable(),
    source: z.string(),
    swap_class: z.string(),
    created_at: z.string(),
  })),
  commands: z.array(Command),
});
type TObservation = z.infer<typeof Observation>;

function fileName(item: IConfigStoreCase): string | null {
  return item.mode === "missing-store" || item.mode === "missing-startup" ? null : item.id + ".db";
}

// Uses the pinned migrations, adapter and exactl command implementation inside the verified snapshot.
const ADAPTER = String.raw`
const [snapshot, request] = Deno.args;
const { cases, output, scratch } = JSON.parse(await Deno.readTextFile(request));
const { Command, EnumType } = await import("@cliffy/command");
const { Database } = await import("@db/sqlite");
const { ExaCtlOutputFormat } = await import("@exaix/cli");
const { join, toFileUrl } = await import("@std/path");
const load = (path) => import(toFileUrl(join(snapshot, path)).href);
const { DirectConfigAdapter } = await load("packages/core/src/config/adapter.ts");
const { ConfigService } = await load("packages/core/src/config/service.ts");
const { ensureConfigDb, seedConfigDb, insertOverride } = await load("packages/core/src/config/db.ts");
const { ConfigCommands } = await load("apps/exactl/src/commands/config_commands.ts");
const { buildConfigCommand } = await load("apps/exactl/src/command_builders/config_command.ts");
const { handleExaCtlError } = await load("apps/exactl/src/exactl_error_handler.ts");
const { normalizeGlobalOptions } = await load("apps/exactl/src/output/exactl_output.ts");
await load("packages/core/src/types/constants.ts");

class FixtureWriter extends DirectConfigAdapter {
  get connection() { return this.db; }
  // The pinned command rejects writes to the guardrail prefix. Seed only these
  // disposable snapshots through its DAO and use the adapter's own checksum.
  setFixtureValue(key, value) {
    insertOverride(this.db, key, value, "cli", "hot");
    this.persistChecksum();
  }
  close() { this.db.close(); }
}

function normalize(db) {
  db.exec("UPDATE config_overrides SET created_at = datetime('2026-01-01', '+' || id || ' seconds')");
  db.exec("VACUUM; PRAGMA wal_checkpoint(TRUNCATE)");
}

async function prepare(item) {
  if (item.file === null) return { encoding: null, tables: [], rows: [] };
  const path = join(output, item.file);
  const initial = new Database(path);
  try {
    initial.exec("PRAGMA encoding = '" + item.encoding + "'");
    // The pinned migration uses the encoding of the first schema write.
    const { migrateConfigDb } = await load("packages/core/src/config/db.ts");
    migrateConfigDb(initial);
  } finally { initial.close(); }
  const writer = new FixtureWriter(path);
  const db = writer.connection;
  let firstID;
  try {
    for (const write of item.writes) {
      switch (write.kind) {
        case "seed": seedConfigDb(db); break;
        case "set":
          writer.setFixtureValue(item.key, write.value);
          firstID ??= db.prepare("SELECT MAX(id) AS id FROM config_overrides WHERE key = ?").get(item.key).id;
          break;
        case "unset": await writer.unset(item.key); break;
        case "rollback": await writer.rollback(item.key, firstID); break;
        case "raw":
          for (const value of write.values) insertOverride(db, item.key, value, "cli", "hot");
          break;
        case "sequence":
          for (let id = 1; id <= write.count; id++) insertOverride(db, item.key, String(id), "cli", "hot");
          break;
      }
    }
    normalize(db);
    return {
      encoding: db.prepare("PRAGMA main.encoding").get().encoding,
      tables: db.prepare("SELECT name, sql FROM main.sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all(),
      rows: db.prepare("SELECT id, key, value, source, swap_class, created_at FROM config_overrides ORDER BY id").all(),
    };
  } finally { writer.close(); }
}

function exists(path) {
  try { return Deno.statSync(path).isFile; }
  catch (error) {
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  }
}

async function captureCommand(argv, startup) {
  let stdout = "";
  let stderr = "";
  let exit_code = 0;
  const exited = Symbol("exactl exit");
  const originalError = console.error;
  const commands = new ConfigCommands({ config: new ConfigService(startup) });
  const runtime = { configCommands: commands, outputSink: { out: (value) => { stdout += value; } } };
  const command = new Command().name("exactl").throwErrors()
    .globalType("output-format", new EnumType(Object.values(ExaCtlOutputFormat)))
    .globalOption("-o, --output <format:output-format>", "Output format")
    .globalAction(normalizeGlobalOptions)
    .command("config", buildConfigCommand(runtime)).reset();
  console.error = (message) => { stderr += message + "\n"; };
  try {
    await command.parse(argv);
  } catch (error) {
    try {
      handleExaCtlError(error, argv, (code) => { exit_code = code; throw exited; }, command);
      throw error;
    } catch (failure) {
      if (failure !== exited) throw failure;
    }
  } finally {
    console.error = originalError;
    commands.adapter?.db.close();
  }
  return { stdout, stderr, exit_code };
}

async function captureBootstrap(argv, dir) {
  const result = await new Deno.Command(Deno.execPath(), {
    args: [
      "run", "--quiet", "--frozen", "--allow-read", "--allow-env", "--allow-ffi", "--allow-sys",
      "--allow-write=" + dir, "--config", join(snapshot, "deno.json"), "--lock", join(snapshot, "deno.lock"),
      join(snapshot, "apps/exactl/main.ts"), ...argv,
    ],
    cwd: dir,
    env: { EXA_LLM_PROVIDER: "mock" },
    signal: AbortSignal.timeout(30000),
    stdout: "piped",
    stderr: "piped",
  }).output();
  const normalized = (bytes) => new TextDecoder().decode(bytes)
    .replaceAll(dir, "<fixture-root>").replaceAll(snapshot, "<reference>");
  return { stdout: normalized(result.stdout), stderr: normalized(result.stderr), exit_code: result.code };
}

async function observe(item, argv) {
  const dir = await Deno.makeTempDir({ dir: scratch, prefix: item.id + "-" });
  const startup = join(dir, "exa.config.toml");
  const store = join(dir, ".exa", "config.db");
  try {
    if (item.mode !== "missing-startup") {
      const root = item.mode === "empty-root" ? "" : ".";
      await Deno.writeTextFile(startup, '[system]\nroot = "' + root + '"\n');
    }
    if (item.file !== null) await Deno.copyFile(join(output, item.file), ensureConfigDb(dir));
    const before = { startup: exists(startup), store: exists(store) };
    const observed = item.file === null
      ? await captureBootstrap(argv, dir)
      : await captureCommand(argv, startup);
    const after = { startup: exists(startup), store: exists(store) };
    return { argv, ...observed, before, after };
  } finally { await Deno.remove(dir, { recursive: true }); }
}

const observed = [];
for (const item of cases) {
  const data = await prepare(item);
  const commands = [];
  for (const argv of item.argv) commands.push(await observe(item, argv));
  observed.push({ id: item.id, ...data, commands });
}
console.log("RESULT:" + JSON.stringify(observed));
`;

/** Verifies the pinned commit, lockfile, submodules and worktree before running reference code. */
export async function verifyConfigStoreSnapshot(snapshot: string, manifest: ISnapshotManifest): Promise<void> {
  if (manifest.parent !== STORAGE_REFERENCE_REVISION) throw new Error("config store reference revision differs");
  if (manifest.lockfiles["deno.lock"] !== STORAGE_LOCKFILE_SHA256) {
    throw new Error("config store reference lockfile pin differs");
  }
  const errors = await verifySnapshot(snapshot, manifest);
  if (errors.length > 0) throw new Error(errors.join("; "));
}

function matchObservation(item: IConfigStoreCase, observation: TObservation): void {
  const hasStore = fileName(item) !== null;
  const encoding = hasStore ? item.encoding : null;
  if (
    observation.id !== item.id || observation.encoding !== encoding ||
    observation.commands.length !== item.argv.length
  ) {
    throw new Error("config store reference case differs: " + item.id);
  }
  for (const [index, command] of observation.commands.entries()) {
    if (JSON.stringify(command.argv) !== JSON.stringify(item.argv[index]) || command.exit_code !== SUCCESS) {
      const diagnostic = command.stderr.split("\n")[FIRST_LINE];
      throw new Error(`config store reference invocation failed: ${item.id} ${command.argv.join(" ")}: ${diagnostic}`);
    }
  }
}

async function recordCases(snapshot: string, output: string, scratch: string): Promise<void> {
  const cases = CONFIG_STORE_CASES.map((item) => ({ ...item, file: fileName(item) }));
  const result = await runPinnedAdapter(
    snapshot,
    ADAPTER,
    JSON.stringify({ cases, output, scratch }),
    { EXA_TEST_MODE: "0", NO_COLOR: "1", LC_ALL: "C", TZ: "UTC" },
    ["--allow-write=" + output + "," + scratch, "--allow-run=" + Deno.execPath()],
  );
  const line = result.split("\n").findLast((part) => part.startsWith(RESULT_PREFIX));
  if (line === undefined) throw new Error("config store adapter printed no observations");
  const observed = z.array(Observation).parse(JSON.parse(line.slice(RESULT_PREFIX.length)));
  if (observed.length !== cases.length) throw new Error("config store adapter returned an unexpected case count");
  const data = cases.map((item, index) => {
    const observation = observed[index];
    matchObservation(item, observation);
    return { ...observation, key: item.key, file: item.file, go: item.go, decisions: item.decisions };
  });
  await Deno.writeTextFile(join(output, CASES), JSON.stringify(data, null, JSON_INDENT) + "\n");
}

async function manifestFor(dir: string): Promise<string> {
  const names = [CASES, ...CONFIG_STORE_CASES.flatMap((item) => fileName(item) ?? [])].sort();
  if (JSON.stringify(fileNames(dir)) !== JSON.stringify(names)) {
    throw new Error("recorded config store file set differs");
  }
  const files = Object.fromEntries(
    await Promise.all(names.map(async (name) => [name, await sha256Hex(await Deno.readFile(join(dir, name)))])),
  );
  const generation = await sha256Hex(names.map((name) => `${name}\t${files[name]}\n`).join(""));
  await Deno.writeTextFile(
    join(dir, MANIFEST),
    JSON.stringify(
      {
        schema_version: FORMAT_VERSION,
        suite: SUITE,
        reference_revision: STORAGE_REFERENCE_REVISION,
        lockfile_sha256: STORAGE_LOCKFILE_SHA256,
        files,
        generation,
      },
      null,
      JSON_INDENT,
    ) + "\n",
  );
  return generation;
}

function fileNames(dir: string): string[] {
  const entries = Array.from(Deno.readDirSync(dir));
  if (entries.some((entry) => !entry.isFile || entry.isSymlink)) {
    throw new Error("existing config store generation differs");
  }
  return entries.map((entry) => entry.name).sort();
}

async function publish(staging: string, target: string): Promise<void> {
  try {
    await Deno.rename(staging, target);
  } catch (error) {
    const existing = await Deno.lstat(target).catch(() => undefined);
    if (!existing?.isDirectory || existing.isSymlink) throw error;
    const names = fileNames(staging);
    if (JSON.stringify(fileNames(target)) !== JSON.stringify(names)) {
      throw new Error("existing config store generation differs");
    }
    for (const name of names) {
      const current = await sha256Hex(await Deno.readFile(join(target, name)));
      const recorded = await sha256Hex(await Deno.readFile(join(staging, name)));
      if (current !== recorded) throw new Error("existing config store generation differs");
    }
  }
}

/** Records the pinned CLI in disposable roots and publishes one immutable configuration generation. */
export async function writeConfigStoreReference(snapshot: string, target: string): Promise<string> {
  const source = resolve(snapshot);
  const destination = resolve(target);
  await verifySnapshotRevision(source, STORAGE_REFERENCE_REVISION);
  await verifyConfigStoreSnapshot(source, await loadManifest());
  await Deno.mkdir(dirname(destination), { recursive: true });
  const staging = await Deno.makeTempDir({ dir: dirname(destination), prefix: ".config-reference-" });
  const scratch = await Deno.makeTempDir({ prefix: "config-capture-" });
  try {
    await recordCases(source, staging, scratch);
    const generation = await manifestFor(staging);
    await publish(staging, destination);
    return generation;
  } finally {
    await Deno.remove(staging, { recursive: true }).catch((failure) => {
      if (!(failure instanceof Deno.errors.NotFound)) throw failure;
    });
    await Deno.remove(scratch, { recursive: true });
  }
}

if (import.meta.main) {
  const snapshot = argValue(Deno.args, "snapshot");
  if (snapshot === undefined || snapshot.length === 0) throw new Error("supply --snapshot=<verified checkout>");
  const binary = argValue(Deno.args, "live-with");
  if (binary === undefined) {
    console.log(await writeConfigStoreReference(snapshot, argValue(Deno.args, "target") ?? DEFAULT_TARGET));
  } else {
    const source = resolve(snapshot);
    await verifyConfigStoreSnapshot(source, await loadManifest());
    console.log(JSON.stringify(await readLiveConfigStore(source, binary)));
  }
}
