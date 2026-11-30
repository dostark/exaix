#!/usr/bin/env -S deno run -A
/**
 * @module GoPortStorageReference
 * @path scripts/go_port/storage_reference.ts
 * @description Records the pinned journal.db schema and default pragmas, a journal written by the pinned
 * DatabaseService, and the rows that the pinned verify command appends. The manifest holds a digest of
 * each file and a second run produces the same bytes.
 * Usage: deno run -A scripts/go_port/storage_reference.ts [--snapshot=<dir>] [--target=<dir>]
 */
import { dirname, join, resolve } from "@std/path";
import type { Opt, Reason } from "@exaix/core/types";
import { argValue } from "./cli_args.ts";
import { runPinnedAdapter } from "./core_l1_adapter.ts";
import type { IStoredRow } from "./core_l1_journal_reference.ts";
import { loadManifest, verifySnapshot } from "./conformance/generate.ts";
import { assertTargetAllowed, cloneSnapshot } from "./preserve_snapshot.ts";

export interface IJournalIntegrityResult {
  readonly ok: boolean;
  readonly rows_checked: number;
  readonly unhashed_prefix: number;
  readonly first_broken_id: string | null;
  readonly expected_hash: string | null;
  readonly actual_hash: string | null;
}

export interface IRecordedStorage {
  /** The schema JSON text, with tables sorted by name. */
  readonly schema: string;
  /** The committed database bytes. */
  readonly journal: Uint8Array;
  /** The pinned verifier result for the written journal. */
  readonly expected: IJournalIntegrityResult;
}

export interface IStorageReference {
  readonly schema: string;
  readonly journal: Uint8Array;
  readonly expected: IJournalIntegrityResult;
}

export type TStorageRunner = (snapshot: string, runDir: string) => Promise<IRecordedStorage>;

export interface IStorageManifest {
  readonly schema_version: number;
  readonly reference_revision: string;
  readonly lockfile_sha256: string;
  /** The lowercase SHA-256 of every other committed fixture file, by name. */
  readonly files: Readonly<Record<string, string>>;
  readonly expected: IJournalIntegrityResult;
}

/** The command outcomes that the fixture records, in fixture order. */
export type TVerifyOutcomeName = "verified" | "failed" | "escaped" | "damaged_head";

/** One pinned command outcome row with its case name. */
export interface IVerifyOutcomeCase {
  readonly name: TVerifyOutcomeName;
  readonly row: IStoredRow;
}

export type TVerifyOutcomeRunner = (
  snapshot: string,
  workDir: string,
  source: string,
) => Promise<readonly IVerifyOutcomeCase[]>;

export interface IVerifyOutcomesManifest {
  readonly schema_version: number;
  readonly reference_revision: string;
  readonly lockfile_sha256: string;
  readonly cases: readonly IVerifyOutcomeCase[];
}

/** The pinned reference revision and lockfile that every fixture names. */
export const STORAGE_REFERENCE_REVISION = "a956e0c8a413919cd0be3099eaec83e2b100b9fc";
export const STORAGE_LOCKFILE_SHA256 = "7dfc040c77813c791a86d7c79162438668e33a7a1688ef3cb6961bf6d5dae6ef";

const RESULT_PREFIX = "RESULT:";
const REFERENCE_DIR = join("internal", "platform", "journalstore", "testdata", "reference");
const REPO_ROOT = resolve(join(import.meta.dirname ?? ".", "..", ".."));
const DEFAULT_TARGET = join("exaix-go", REFERENCE_DIR);
const SANDBOX_NAME = "phase-252-storage-reference";

/** Runs in the snapshot: applies the migration, writes two legacy rows and eight served rows, then records the schema. */
const ADAPTER = `const [root, requestPath] = Deno.args;
const request = JSON.parse(await Deno.readTextFile(requestPath));
const dbPath = request.runDir + "/ts_journal.db";
const { Database } = await import("@db/sqlite");
const { DatabaseService } = await import(new URL("file://" + root + "/packages/storage-sqlite/src/database_service.ts").href);
const { verifyActivityChain } = await import(new URL("file://" + root + "/packages/storage-sqlite/src/journal_integrity.ts").href);
const db = new Database(dbPath);
db.exec(String(request.migration).split("-- down")[0]);
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
const legacy = [
  ["legacy-1", "trace-legacy", "system", "request.created", "{}", "2026-01-01T00:00:00.000Z"],
  ["legacy-2", "trace-legacy", "system", "request.created", "{}", "2026-01-01T00:00:01.000Z"],
];
const insert = db.prepare("INSERT INTO activity (id, trace_id, actor, action_type, payload, timestamp) VALUES (?, ?, ?, ?, ?, ?)");
for (const row of legacy) insert.run(...row);
const service = new DatabaseService({ database: { batch_flush_ms: 1, batch_max_size: 1000 } }, { instance: db, close: async () => {} });
const ids = [...request.ids];
const times = [...request.times];
const RealDate = globalThis.Date;
const realUuid = Object.getOwnPropertyDescriptor(globalThis.crypto, "randomUUID");
Object.defineProperty(globalThis.crypto, "randomUUID", { value: () => ids.shift(), configurable: true });
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [times.shift()])); }
};
try {
  for (const call of request.calls) service.logActivity(call.actor, call.actionType, call.target, call.payload, call.traceId ?? undefined, call.details);
} finally {
  globalThis.Date = RealDate;
  if (realUuid) Object.defineProperty(globalThis.crypto, "randomUUID", realUuid);
  else delete globalThis.crypto.randomUUID;
}
await service.waitForFlush();
db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
const rows = db.prepare("SELECT id, trace_id, actor, action_type, timestamp, payload, prev_hash, row_hash FROM activity ORDER BY rowid").all();
const expected = verifyActivityChain(rows);
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((row) => row.name);
const describe = (name) => {
  const columns = db.prepare("PRAGMA table_info(" + JSON.stringify(name) + ")").all();
  const indexes = db.prepare("PRAGMA index_list(" + JSON.stringify(name) + ")").all().map((index) => ({
    name: index.name, unique: index.unique,
    columns: db.prepare("PRAGMA index_info(" + JSON.stringify(index.name) + ")").all().map((item) => item.name),
  }));
  const foreign = db.prepare("PRAGMA foreign_key_list(" + JSON.stringify(name) + ")").all().map((item) => ({
    table: item.table, from: item.from, to: item.to, on_update: item.on_update, on_delete: item.on_delete,
  }));
  return { name, columns, indexes, foreign_keys: foreign };
};
const defaults = await import(new URL("file://" + root + "/packages/core/src/types/constants.ts").href);
const defaultPragmas = {
  journal_mode: defaults.DEFAULT_DATABASE_JOURNAL_MODE,
  foreign_keys: defaults.DEFAULT_DATABASE_FOREIGN_KEYS,
  busy_timeout_ms: defaults.DEFAULT_DATABASE_BUSY_TIMEOUT_MS,
};
const schema = { schema_version: 1, default_pragmas: defaultPragmas, tables: tables.map(describe) };
db.close();
console.log("${RESULT_PREFIX}" + JSON.stringify({ schema: JSON.stringify(schema, null, 2) + "\\n", expected }));`;

const CALLS = [
  ["system", "request.created", null, {}, "trace-alpha", {}],
  [
    "agent:senior-coder",
    "llm.call.completed",
    "Workspace/Requests/req-1.md",
    { note: "héllo ✓ 😀 日本語", nested: { list: [1, 2] } },
    "trace-alpha",
    {
      actorType: "agent",
      agentRole: "senior-coder",
      runnerKind: "claude-cli",
      promptTokens: 120,
      completionTokens: 45,
      costUsd: 0.0125,
      cacheReadTokens: 30,
      cacheCreationTokens: 10,
    },
  ],
  ["daemon", "plan.approved", "Workspace/Plans/plan-1.md", { a: 1 }, "trace-beta", {
    actorType: "system",
    costUsd: null,
  }],
  ["tui", "ui.opened", "t", { k: "v" }, "trace-ui", { actorType: "user", cacheReadTokens: 0, cacheCreationTokens: 0 }],
  ["system", "request.completed", null, {}, "trace-alpha", {}],
  ["system", "journal.integrity.verified", "exactl-journal-verify", { rows_checked: 10 }, "trace-verify", {
    agentRole: "validator",
  }],
  ["agent:reviewer", "review.recorded", "reviews/r-1", { files: 3 }, "trace-review", {
    actorType: "agent",
    runnerKind: "codex",
  }],
  ["system", "request.cancelled", null, {}, "trace-cancel", { costUsd: 0 }],
];

/** Builds the adapter request. The migration is the one of the snapshot, never of the working tree. */
export async function buildRequest(snapshot: string, runDir: string): Promise<object> {
  const migration = await Deno.readTextFile(join(snapshot, "migrations", "001_init.sql"));
  const ids: string[] = [];
  for (let index = 0; index < CALLS.length; index += 1) {
    ids.push("00000000-0000-4000-8000-" + String(index + 1).padStart(12, "0"));
  }
  return {
    runDir,
    migration,
    ids,
    times: CALLS.map((_, index) => "2026-02-03T04:05:06." + String(7 + index).padStart(3, "0") + "Z"),
    calls: CALLS.map(([actor, actionType, target, payload, traceId, details]) => ({
      actor,
      actionType,
      target,
      payload,
      traceId,
      details,
    })),
  };
}

/** Runs the real pinned service and returns the recorded schema, bytes and verifier result. */
const pinnedStorageRunner: TStorageRunner = async (
  snapshot: string,
  runDir: string,
): Promise<IRecordedStorage> => {
  const output = await runPinnedAdapter(
    snapshot,
    ADAPTER,
    JSON.stringify(await buildRequest(snapshot, runDir)),
    { EXA_TEST_MODE: "0" },
    ["--allow-write=" + runDir],
  );
  const line = output.split("\n").findLast((text) => text.startsWith(RESULT_PREFIX));
  if (line === undefined) throw new Error("the pinned storage adapter printed no result");
  const result = JSON.parse(line.slice(RESULT_PREFIX.length));
  return {
    schema: result.schema,
    journal: await Deno.readFile(join(runDir, "ts_journal.db")),
    expected: result.expected,
  };
};

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes.slice().buffer);
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Rejects a fixture that names another reference revision. */
export function assertReferenceRevision(revision: string): void {
  if (revision !== STORAGE_REFERENCE_REVISION) {
    throw new Error(`wrong reference revision ${revision}`);
  }
}

/** Records the schema and the journal through the runner. */
export async function recordStorageReference(snapshot: string, runner: TStorageRunner): Promise<IStorageReference> {
  assertReferenceRevision(STORAGE_REFERENCE_REVISION);
  const runDir = await Deno.makeTempDir({ prefix: "storage-reference-" });
  try {
    const recorded = await runner(snapshot, runDir);
    return { schema: recorded.schema, journal: recorded.journal, expected: recorded.expected };
  } finally {
    await Deno.remove(runDir, { recursive: true }).catch(() => {});
  }
}

/** Writes the committed fixture files. The outcome rows come from the journal that this run wrote. */
export async function writeStorageReference(
  target: string,
  snapshot: string,
  runner: TStorageRunner,
  outcomeRunner: TVerifyOutcomeRunner,
): Promise<void> {
  const recorded = await recordStorageReference(snapshot, runner);
  await Deno.mkdir(target, { recursive: true });
  const journalPath = resolve(join(target, "ts_journal.db"));
  const schemaBytes = new TextEncoder().encode(recorded.schema);
  await Deno.writeFile(join(target, "storage_schema.json"), schemaBytes);
  await Deno.writeFile(journalPath, recorded.journal);
  const outcomes = new TextEncoder().encode(await recordVerifyOutcomes(snapshot, outcomeRunner, journalPath));
  await Deno.writeFile(join(target, VERIFY_OUTCOMES_FILE), outcomes);
  const manifest: IStorageManifest = {
    schema_version: 2,
    reference_revision: STORAGE_REFERENCE_REVISION,
    lockfile_sha256: STORAGE_LOCKFILE_SHA256,
    files: {
      "storage_schema.json": await sha256Hex(schemaBytes),
      "ts_journal.db": await sha256Hex(recorded.journal),
      [VERIFY_OUTCOMES_FILE]: await sha256Hex(outcomes),
    },
    expected: recorded.expected,
  };
  await Deno.writeTextFile(join(target, "ts_journal.json"), JSON.stringify(manifest, null, 2) + "\n");
}

interface IVerifiedSnapshot {
  readonly path: string;
  readonly dispose: () => Promise<void>;
}

async function acquireSnapshot(given: Opt<string, Reason.OptionalInput>): Promise<IVerifiedSnapshot> {
  const manifest = await loadManifest();
  const fresh = join(dirname(REPO_ROOT), "exaix-sandboxes", SANDBOX_NAME, crypto.randomUUID());
  const path = given ? resolve(given) : fresh;
  if (!given) {
    await assertTargetAllowed(REPO_ROOT, path);
    await Deno.mkdir(dirname(path), { recursive: true });
    await cloneSnapshot(manifest, path, REPO_ROOT);
  }
  const dispose = async () => {
    if (!given) await Deno.remove(path, { recursive: true }).catch(() => {});
  };
  const errors = await verifySnapshot(path, manifest);
  if (errors.length > 0) {
    await dispose();
    throw new Error(errors.join("; "));
  }
  return { path, dispose };
}

async function main(args: readonly string[]): Promise<number> {
  const target = resolve(argValue(args, "target") ?? join(REPO_ROOT, DEFAULT_TARGET));
  const snapshot = await acquireSnapshot(argValue(args, "snapshot"));
  try {
    await writeStorageReference(target, snapshot.path, pinnedStorageRunner, pinnedVerifyOutcomeRunner);
  } finally {
    await snapshot.dispose();
  }
  console.log(`✅ ${target}`);
  return 0;
}

const VERIFY_OUTCOMES_FILE = "verify_outcome_rows.json";

/** The 17 activity columns in table order. */
const OUTCOME_COLUMNS: readonly (keyof IStoredRow)[] = [
  "id",
  "trace_id",
  "actor",
  "actor_type",
  "agent_role",
  "runner_kind",
  "action_type",
  "target",
  "payload",
  "prompt_tokens",
  "completion_tokens",
  "cost_usd",
  "cache_read_tokens",
  "cache_creation_tokens",
  "timestamp",
  "prev_hash",
  "row_hash",
];

const VERIFY_OUTCOMES_ADAPTER = `const [root, requestPath] = Deno.args;
const request = JSON.parse(await Deno.readTextFile(requestPath));
const decoder = new TextDecoder();
const run = async (cwd, args, expected, env) => {
  const command = new Deno.Command("deno", {
    args, cwd, clearEnv: true, env: env ?? request.env, stdout: "piped", stderr: "piped",
  });
  const result = await command.output();
  if (result.code !== expected) {
    throw new Error(args.join(" ") + " exited " + result.code + ": " + decoder.decode(result.stderr));
  }
  return result;
};
const copy = async (from, to) => {
  const result = await new Deno.Command("cp", { args: ["-a", from, to] }).output();
  if (!result.success) throw new Error("cp " + from + ": " + decoder.decode(result.stderr));
};
const { Database } = await import("@db/sqlite");
const readLast = (path) => {
  const db = new Database(path);
  try {
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    return db.prepare("SELECT ${OUTCOME_COLUMNS.join(", ")} FROM activity ORDER BY rowid DESC LIMIT 1").get();
  } finally {
    db.close();
  }
};
const base = request.workDir + "/base";
await run(root, ["run", "-A", "scripts/deploy_workspace.ts", base, "--no-run"], 0);
const results = [];
for (const item of request.cases) {
  const workspace = request.workDir + "/" + item.name;
  await copy(base, workspace);
  await Deno.mkdir(workspace + "/.exa", { recursive: true });
  await Deno.copyFile(request.source, workspace + "/.exa/journal.db");
  if (item.name !== "verified") {
    const db = new Database(workspace + "/.exa/journal.db");
    const target = db.prepare("SELECT id FROM activity WHERE row_hash IS NOT NULL ORDER BY rowid LIMIT 1 OFFSET 2").get();
    if (item.name === "failed") {
      db.prepare("UPDATE activity SET payload = ? WHERE id = ?").run('{"a":2}', target.id);
    } else if (item.name === "damaged_head") {
      // A last row hash that is no digest: the pinned writer links to it all the same.
      db.exec("UPDATE activity SET row_hash = 'NOTHEX' WHERE rowid = (SELECT max(rowid) FROM activity)");
    } else {
      // A row id that JSON encoders disagree about: HTML characters and a line separator.
      db.prepare("UPDATE activity SET id = ? WHERE id = ?").run("a&b<c>" + String.fromCharCode(0x2028) + "d", target.id);
    }
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.close();
  }
  const config = ["[system]", 'root = "."', 'log_level = "info"', "", "[database]", "batch_max_size = 1", "batch_flush_ms = 10", ""].join("\\n");
  await Deno.writeTextFile(workspace + "/exa.config.toml", config);
  await run(workspace, ["run", "-A", "apps/exactl/main.ts", "log", "verify"], item.expect);
  const row = readLast(workspace + "/.exa/journal.db");
  if (row.action_type !== item.action) {
    throw new Error(item.name + " appended " + row.action_type);
  }
  results.push({ name: item.name, row });
}
console.log("${RESULT_PREFIX}" + JSON.stringify(results));
`;
function forwardedEnv(): Record<string, string> {
  const env: Record<string, string> = {
    DENO_NO_UPDATE_CHECK: "1",
    LD_LIBRARY_PATH: "",
    GOOGLE_API_KEY: "qualification-dummy",
  };
  for (const name of ["HOME", "PATH", "DENO_DIR", "XDG_CACHE_HOME"]) {
    const value = Deno.env.get(name);
    if (value !== undefined) env[name] = value;
  }
  return env;
}

/** Runs the pinned CLI in deployed workspaces and returns the last row of each run. */
const pinnedVerifyOutcomeRunner: TVerifyOutcomeRunner = async (
  snapshot: string,
  workDir: string,
  source: string,
): Promise<readonly IVerifyOutcomeCase[]> => {
  const request = {
    workDir,
    source,
    env: forwardedEnv(),
    cases: [
      { name: "verified", expect: 0, action: "journal.integrity.verified" },
      { name: "failed", expect: 6, action: "journal.integrity.failed" },
      { name: "escaped", expect: 6, action: "journal.integrity.failed" },
      { name: "damaged_head", expect: 6, action: "journal.integrity.failed" },
    ],
  };
  const output = await runPinnedAdapter(
    snapshot,
    VERIFY_OUTCOMES_ADAPTER,
    JSON.stringify(request),
    {},
    ["--allow-write=" + workDir, "--allow-run"],
  );
  const line = output.split("\n").findLast((text) => text.startsWith(RESULT_PREFIX));
  if (line === undefined) throw new Error("the verify outcome adapter printed no result");
  return JSON.parse(line.slice(RESULT_PREFIX.length));
};

const VERIFY_OUTCOME_NAMES: readonly TVerifyOutcomeName[] = ["verified", "failed", "escaped", "damaged_head"];

/** The identity and clock that replace the ones a command run chooses, per case. */
function normalizedIdentity(index: number): { id: string; trace_id: string; timestamp: string } {
  const suffix = String(index + 1).padStart(2, "0");
  return {
    id: "00000000-0000-4000-8000-0000000000e" + suffix.slice(-1),
    trace_id: "00000000-0000-4000-8000-0000000000f" + suffix.slice(-1),
    timestamp: "2026-02-03T04:05:06.000Z",
  };
}

const textBytes = (text: string): Uint8Array => new TextEncoder().encode(text);

/** The row hash over the pinned preimage. */
async function outcomeRowHash(row: IStoredRow): Promise<string> {
  const payloadDigest = await sha256Hex(textBytes(row.payload));
  const preimage = [row.prev_hash, row.id, row.trace_id, row.actor, row.action_type, row.timestamp, payloadDigest];
  return await sha256Hex(textBytes(preimage.join("\n")));
}

/** Normalizes the identity and clock. The pinned hash must bind first, so no differing hash is hidden. */
async function normalizeOutcomeRow(row: IStoredRow, index: number, name: TVerifyOutcomeName): Promise<IStoredRow> {
  if (row.row_hash !== await outcomeRowHash(row)) {
    throw new Error(`the pinned ${name} row hash does not bind its row`);
  }
  const next: IStoredRow = { ...row, ...normalizedIdentity(index) };
  return { ...next, row_hash: await outcomeRowHash(next) };
}

/** Records every outcome row from the given journal and renders the fixture document. */
export async function recordVerifyOutcomes(
  snapshot: string,
  runner: TVerifyOutcomeRunner,
  source: string,
): Promise<string> {
  const workDir = await Deno.makeTempDir({ prefix: "verify-outcomes-" });
  try {
    const recorded = await runner(snapshot, workDir, source);
    const names = recorded.map((item) => item.name);
    if (names.join(",") !== VERIFY_OUTCOME_NAMES.join(",")) {
      throw new Error("the outcome runner returned " + names.join(","));
    }
    const cases: IVerifyOutcomeCase[] = [];
    for (const [index, item] of recorded.entries()) {
      const keys = Object.keys(item.row);
      if (keys.join(",") !== OUTCOME_COLUMNS.join(",")) throw new Error(item.name + " has columns " + keys.join(","));
      cases.push({ name: item.name, row: await normalizeOutcomeRow(item.row, index, item.name) });
    }
    const manifest: IVerifyOutcomesManifest = {
      schema_version: 1,
      reference_revision: STORAGE_REFERENCE_REVISION,
      lockfile_sha256: STORAGE_LOCKFILE_SHA256,
      cases,
    };
    return `${JSON.stringify(manifest, null, 2)}\n`;
  } finally {
    await Deno.remove(workDir, { recursive: true }).catch(() => {});
  }
}

if (import.meta.main) Deno.exit(await main(Deno.args));
