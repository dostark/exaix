#!/usr/bin/env -S deno run -A
/**
 * @module GoPortJournalQueryReference
 * @path scripts/go_port/journal_query_reference.ts
 * @description Freezes pinned journal command output and the declared Go query expectations.
 * Usage: deno run -A scripts/go_port/journal_query_reference.ts --snapshot=<dir> [--target=<dir>]
 */
import { dirname, join, resolve } from "@std/path";
import { z } from "zod";
import { argValue } from "./cli_args.ts";
import { loadManifest, verifySnapshot } from "./conformance/generate.ts";
import type { ISnapshotManifest } from "./conformance/generate.ts";
import { runPinnedAdapter } from "./core_l1_adapter.ts";
import { sha256Hex } from "./snapshot_manifest.ts";
import { STORAGE_LOCKFILE_SHA256, STORAGE_REFERENCE_REVISION } from "./storage_reference.ts";

const SUITE = "solo-journal-queries";
const MANIFEST = "manifest.json";
const CASES = "query_cases.json";
const JOURNAL = "query_journal.db";
const FILES = [MANIFEST, CASES, JOURNAL];
const FORMAT_VERSION = 1;
const DEFAULT_TARGET = join(import.meta.dirname ?? ".", "../../exaix-go/internal/platform/journalstore/testdata/query");
const TIME = "2026-01-01T00:00:00";
const LEGACY_TIME = "2026-01-01 01:00:00";
const LONG_TARGET = "x".repeat(29);
const CONTROL = "\x1b[31m";
const EMOJI = "🌱";
const EMPTY = "-";
const ONE_SECOND = "1";
const TIMEOUT_EXIT = 124;
const JSON_INDENT = 2;

const ROWS = [
  ["q1", "shared", "alpha", null, "request.created", "a", "{}", 0, TIME + ".001Z"],
  ["q2", "shared", "beta", "", "request.completed", "a=b", "{}", 0.0078125, TIME + ".001Z"],
  ["q3", "other", "beta", "planner", "plan.approved", null, "{}", null, TIME + ".002Z"],
  [
    "q4",
    "other",
    "alpha",
    null,
    "daemon.ready",
    LONG_TARGET + EMOJI + "z",
    JSON.stringify({ note: "café\u2028\u2029" }),
    0.0125,
    TIME + ".003Z",
  ],
  ["q5", "different", "beta", null, "request.failed", LONG_TARGET + CONTROL + "XY", "{}", 0, TIME + ".003Z"],
  ["q6", "legacy", "alpha", null, "legacy.clock", "legacy", "{}", 0, LEGACY_TIME],
] as const;

const TABLE_CELLS: Readonly<Record<string, readonly string[]>> = {
  q1: [TIME + ".001Z", "request.created", "alpha", "shared", "a", EMPTY],
  q2: [TIME + ".001Z", "request.completed", "beta", "shared", "a=b", "$0.007813"],
  q3: [TIME + ".002Z", "plan.approved", "planner", "other", EMPTY, EMPTY],
  q4: [TIME + ".003Z", "daemon.ready", "alpha", "other", LONG_TARGET + EMOJI, "$0.012500"],
  q5: [TIME + ".003Z", "request.failed", "beta", "differen", LONG_TARGET + "X", EMPTY],
  q6: [LEGACY_TIME, "legacy.clock", "alpha", "legacy", "legacy", EMPTY],
};

type TJSONComparison = "json-bytes" | "json-values";

interface IOutput {
  readonly stdout: string;
  readonly stderr: string;
  readonly exit_code: number;
}

type TQueryExpectation =
  | Readonly<{ kind: "table"; cells: readonly (readonly string[])[] }>
  | Readonly<{ kind: TJSONComparison; row_ids: readonly string[] }>
  | Readonly<{ kind: "wait"; output: IOutput }>;

interface IQueryCase {
  readonly id: string;
  readonly argv: readonly string[];
  readonly go: TQueryExpectation;
  readonly differences: readonly string[];
}

function tableCase(
  id: string,
  args: readonly string[],
  rows: readonly string[],
  differences: readonly string[],
): IQueryCase {
  return {
    id,
    argv: ["log", "list", ...args],
    go: { kind: "table", cells: rows.map((row) => TABLE_CELLS[row]) },
    differences,
  };
}

function jsonCase(id: string, filter: string, rows: readonly string[], kind: TJSONComparison): IQueryCase {
  return { id, argv: ["log", "list", "--filter", filter, "-o", "json"], go: { kind, row_ids: rows }, differences: [] };
}

interface IWaitCaseOptions {
  readonly events: readonly string[];
  readonly cursor: readonly string[];
  readonly matched: string | null;
  readonly jsonl?: boolean;
  readonly differences?: readonly string[];
}

function waitCase(id: string, options: IWaitCaseOptions): IQueryCase {
  const format = options.jsonl ? ["-o", "jsonl"] : [];
  const argv = [
    "log",
    "wait",
    ...options.events.flatMap((event) => ["--event", event]),
    ...options.cursor,
    "--timeout",
    ONE_SECOND,
    ...format,
  ];
  const matched = options.matched;
  const output = matched === null
    ? {
      stdout: "",
      stderr: "Timeout after 1s waiting for journal event: " + options.events.join(", ") + "\n",
      exit_code: TIMEOUT_EXIT,
    }
    : {
      stdout:
        (options.jsonl
          ? JSON.stringify({ type: "journal.event", action_type: matched })
          : "Journal event present: " + matched) + "\n",
      stderr: "",
      exit_code: 0,
    };
  return { id, argv, go: { kind: "wait", output }, differences: options.differences ?? [] };
}

const TABLE_ORDER = ["q5", "q4", "q3", "q2", "q1", "q6"];
const TIE = "rowid-descending-ties";
const RENDER = "go-table-cells";
const LIST_CASES = [
  tableCase("list.default", [], TABLE_ORDER, [TIE, RENDER]),
  tableCase("list.limit-2", ["--limit", "2"], ["q5", "q4"], [TIE, RENDER]),
  tableCase("list.trace-tie", ["--filter", "trace_id=shared"], ["q2", "q1"], [TIE, RENDER]),
  tableCase("list.trace-tie-limit", ["--filter", "trace_id=shared", "--limit", "1"], ["q2"], [TIE, RENDER]),
  tableCase("list.action", ["--filter", "action_type=request.created"], ["q1"], []),
  tableCase("list.bare", ["--filter", "request.created"], ["q1"], []),
  tableCase("list.actor", ["--actor", "alpha"], ["q4", "q1", "q6"], [RENDER]),
  tableCase("list.target", ["--target", "a"], ["q1"], []),
  tableCase("list.and", ["--filter", "trace_id=shared", "--filter", "actor=beta"], ["q2"], [RENDER]),
  tableCase("list.repeat", ["--filter", "trace_id=other", "--filter", "trace_id=shared"], ["q2", "q1"], [TIE, RENDER]),
  tableCase("list.extra-equals", ["--filter", "target=a=b"], ["q1"], []),
  tableCase("list.filter-first", ["--filter", "actor=beta", "--actor", "alpha"], ["q5", "q3", "q2"], [RENDER]),
  tableCase("list.standalone-first", ["--actor", "alpha", "--filter", "actor=beta"], ["q5", "q3", "q2"], [RENDER]),
  jsonCase("list.none-json", "trace_id=absent", [], "json-bytes"),
  jsonCase("list.ascii-json", "action_type=request.created", ["q1"], "json-bytes"),
  jsonCase("list.unicode-json", "action_type=daemon.ready", ["q4"], "json-values"),
  tableCase("list.render-divergences", [], TABLE_ORDER, [TIE, RENDER]),
];

const WAIT_CASES = [
  waitCase("wait.rowid", {
    events: ["request.completed"],
    cursor: ["--since-rowid", "1"],
    matched: "request.completed",
  }),
  waitCase("wait.equal-rowid", { events: ["request.completed"], cursor: ["--since-rowid", "2"], matched: null }),
  waitCase("wait.timestamp", {
    events: ["plan.approved"],
    cursor: ["--since", TIME + ".001Z"],
    matched: "plan.approved",
  }),
  waitCase("wait.both", {
    events: ["request.completed"],
    cursor: ["--since", TIME + ".003Z", "--since-rowid", "1"],
    matched: "request.completed",
  }),
  waitCase("wait.two-events", {
    events: ["request.completed", "daemon.ready"],
    cursor: ["--since-rowid", "2"],
    matched: "daemon.ready",
    jsonl: true,
  }),
  waitCase("wait.earliest", {
    events: ["request.completed", "request.created"],
    cursor: ["--since-rowid", "0"],
    matched: "request.created",
  }),
  waitCase("wait.timeout", { events: ["absent.event"], cursor: ["--since-rowid", "0"], matched: null }),
  waitCase("wait.legacy-timestamp", {
    events: ["legacy.clock"],
    cursor: ["--since", "2026-01-01T00:30:00.000Z"],
    matched: "legacy.clock",
    differences: ["sqlite-default-utc-timestamp"],
  }),
];
const QUERY_CASES = [...LIST_CASES, ...WAIT_CASES];

const PinnedOutputSchema = z.array(z.object({
  stdout: z.string(),
  stderr: z.string(),
  exit_code: z.number().int(),
}));

// Runs with the pinned import map and lockfile, without starting the full CLI service graph.
const ADAPTER = String.raw`
const [root, requestPath] = Deno.args;
const { rows, args, dir, journal } = JSON.parse(await Deno.readTextFile(requestPath));
const { Command, EnumType } = await import("@cliffy/command");
const { Database } = await import("@db/sqlite");
const { ExaCtlOutputFormat } = await import("@exaix/cli");
const { join, toFileUrl } = await import("@std/path");
const load = (path) => import(toFileUrl(join(root, path)).href);
const { DatabaseService } = await load("packages/storage-sqlite/src/database_service.ts");
const { buildLogCommand } = await load("apps/exactl/src/command_builders/log_command.ts");
const { handleExaCtlError } = await load("apps/exactl/src/exactl_error_handler.ts");
const { normalizeGlobalOptions } = await load("apps/exactl/src/output/exactl_output.ts");
const source = join(dir, journal);
const copy = join(dir, "read.db");
const migration = await Deno.readTextFile(join(root, "migrations", "001_init.sql"));
const seed = new Database(source);
try {
  seed.exec(migration.split("-- down")[0]);
  seed.exec("PRAGMA journal_mode = WAL; BEGIN");
  const insert = seed.prepare("INSERT INTO activity(id, trace_id, actor, agent_role, action_type, target, payload, cost_usd, timestamp) VALUES (?,?,?,?,?,?,?,?,?)");
  for (const row of rows) insert.run(...row);
  seed.exec("COMMIT; PRAGMA wal_checkpoint(TRUNCATE)");
} finally {
  seed.close();
}
await Deno.copyFile(source, copy);
const read = new Database(copy);
const db = new DatabaseService({ database: { batch_flush_ms: 1, batch_max_size: 1000 } }, { instance: read, close: async () => {} });
const results = [];
const bytes = (value) => new TextDecoder().decode(new TextEncoder().encode(value));
try {
  for (const argv of args) {
    let stdout = "";
    let stderr = "";
    let exit_code = 0;
    const exited = Symbol("exactl exit");
    const errorLog = console.error;
    console.error = (message) => { stderr += bytes(message + "\n"); };
    try {
      const runtime = { context: { db }, outputSink: { out: (value) => { stdout += bytes(value); } } };
      const command = new Command().name("exactl")
        .throwErrors()
        .globalType("output-format", new EnumType(Object.values(ExaCtlOutputFormat)))
        .globalOption("-o, --output <format:output-format>", "Output format")
        .globalAction(normalizeGlobalOptions)
        .command("log", buildLogCommand(runtime))
        .reset();
      try {
        await command.parse(argv);
      } catch (error) {
        try {
          handleExaCtlError(error, argv, (code) => { exit_code = code; throw exited; }, command);
          throw error;
        } catch (failure) {
          if (failure !== exited) throw failure;
        }
      }
      results.push({ stdout, stderr, exit_code });
    } finally {
      console.error = errorLog;
    }
  }
} finally {
  await db.close();
  read.close();
}
console.log("RESULT:" + JSON.stringify(results));
`;

const RESULT_PREFIX = "RESULT:";

/** Checks both pins before running anything from the supplied checkout. */
export async function verifyJournalQuerySnapshot(snapshot: string, manifest: ISnapshotManifest): Promise<void> {
  if (manifest.parent !== STORAGE_REFERENCE_REVISION) throw new Error("journal query reference revision differs");
  if (manifest.lockfiles["deno.lock"] !== STORAGE_LOCKFILE_SHA256) {
    throw new Error("journal query reference lockfile pin differs");
  }
  const errors = await verifySnapshot(snapshot, manifest);
  if (errors.length > 0) throw new Error(errors.join("; "));
}

async function capture(snapshot: string, dir: string): Promise<string> {
  const request = JSON.stringify({ dir, journal: JOURNAL, rows: ROWS, args: QUERY_CASES.map((item) => item.argv) });
  const result = await runPinnedAdapter(snapshot, ADAPTER, request, { EXA_TEST_MODE: "0", NO_COLOR: "1" }, [
    "--allow-write=" + dir,
  ]);
  const line = result.split("\n").findLast((part) => part.startsWith(RESULT_PREFIX));
  if (line === undefined) throw new Error("journal query adapter printed no result");
  const outputs = PinnedOutputSchema.parse(JSON.parse(line.slice(RESULT_PREFIX.length)));
  if (outputs.length !== QUERY_CASES.length) throw new Error("journal query adapter returned the wrong case count");
  const cases = QUERY_CASES.map((item, index) => ({ ...item, pinned: outputs[index] }));
  return JSON.stringify(cases, null, JSON_INDENT) + "\n";
}

async function publish(target: string, staging: string): Promise<void> {
  try {
    await Deno.rename(staging, target);
  } catch (failure) {
    const targetInfo = await Deno.lstat(target).catch(() => undefined);
    if (!targetInfo?.isDirectory || targetInfo.isSymlink) throw failure;
    const entries = Array.from(Deno.readDirSync(target)).sort((left, right) => left.name.localeCompare(right.name));
    if (
      entries.length !== FILES.length || entries.some((entry, index) => !entry.isFile || entry.name !== FILES[index])
    ) {
      throw new Error("existing journal query generation differs");
    }
    for (const name of FILES) {
      const current = await sha256Hex(await Deno.readFile(join(target, name)));
      if (current !== await sha256Hex(await Deno.readFile(join(staging, name)))) {
        throw new Error("existing journal query generation differs");
      }
    }
  }
}

/** Records a verified snapshot and publishes a complete immutable generation. */
export async function writeJournalQueryReference(snapshot: string, target: string): Promise<string> {
  const path = resolve(snapshot);
  await verifyJournalQuerySnapshot(path, await loadManifest());
  const destination = resolve(target);
  const staging = await Deno.makeTempDir({ dir: dirname(destination), prefix: ".journal-query-publish-" });
  try {
    const work = await Deno.makeTempDir({ prefix: "journal-query-capture-" });
    const [cases, journal] = await captureFiles(path, work);
    const files = { [CASES]: await sha256Hex(cases), [JOURNAL]: await sha256Hex(journal) };
    const generation = await sha256Hex(Object.entries(files).map(([name, hash]) => name + " " + hash + "\n").join(""));
    const manifest = {
      schema_version: FORMAT_VERSION,
      suite: SUITE,
      reference_revision: STORAGE_REFERENCE_REVISION,
      lockfile_sha256: STORAGE_LOCKFILE_SHA256,
      files,
      generation,
    };
    await Deno.writeTextFile(join(staging, CASES), cases);
    await Deno.writeFile(join(staging, JOURNAL), journal);
    await Deno.writeTextFile(join(staging, MANIFEST), JSON.stringify(manifest, null, JSON_INDENT) + "\n");
    await publish(destination, staging);
    return generation;
  } finally {
    await Deno.remove(staging, { recursive: true }).catch((failure) => {
      if (!(failure instanceof Deno.errors.NotFound)) throw failure;
    });
  }
}

async function captureFiles(snapshot: string, dir: string): Promise<readonly [string, Uint8Array]> {
  try {
    const cases = await capture(snapshot, dir);
    return [cases, await Deno.readFile(join(dir, JOURNAL))];
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

if (import.meta.main) {
  const snapshot = argValue(Deno.args, "snapshot");
  if (snapshot === undefined || snapshot.length === 0) throw new Error("supply --snapshot=<verified checkout>");
  console.log(await writeJournalQueryReference(snapshot, argValue(Deno.args, "target") ?? DEFAULT_TARGET));
}
