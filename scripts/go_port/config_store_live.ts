#!/usr/bin/env -S deno run -A
/**
 * @module GoPortConfigStoreLive
 * @path scripts/go_port/config_store_live.ts
 * @description Exercises the standalone Go configuration reads while the pinned writer holds a committed WAL open.
 * @architectural-layer Script
 * Usage: imported by the configuration store recorder.
 */
import { isAbsolute, join } from "@std/path";
import { TextLineStream } from "@std/streams";
import { z } from "zod";
import { withPinnedAdapterCommand } from "./core_l1_adapter.ts";
import { sha256Hex } from "./snapshot_manifest.ts";

const CONFIG_KEY = "guardrail.screen_timeout_ms";
const MAIN_FILE = "config.db";
const WAL_FILE = MAIN_FILE + "-wal";
const SHM_FILE = MAIN_FILE + "-shm";
const RUNTIME_DIR = ".exa";
const STARTUP_FILE = "exa.config.toml";
const WRITER_TIMEOUT_MS = 60_000;
const QUERY_TIMEOUT_MS = 10_000;
const READY_PREFIX = "CONFIG_READY ";
const FIRST_VALUE = "1500\n";
const SECOND_VALUE = "2500\n";
const WAL_HEADER_BYTES = 32;
const WAL_PAGE_SIZE_OFFSET = 8;
const WAL_FRAME_HEADER_BYTES = 24;
const WAL_COMMIT_OFFSET = 4;
const READY_RELEASE = 1;

const Ready = z.object({ id: z.number().int().positive(), baseline: z.string().regex(/^[0-9a-f]{64}$/) });
type TReady = z.infer<typeof Ready>;
type TConfigVerb = "get" | "history";
const History = z.array(z.object({ id: z.number().int(), value: z.string().nullable() }));

const LIVE_WRITER = String.raw`
const [snapshot, request] = Deno.args;
const root = JSON.parse(await Deno.readTextFile(request)).root;
const { join, toFileUrl } = await import("@std/path");
const { Database } = await import("@db/sqlite");
const { migrateConfigDb, insertOverride } = await import(
  toFileUrl(join(snapshot, "packages/core/src/config/db.ts")).href
);
const path = join(root, ".exa", "config.db");
const key = "guardrail.screen_timeout_ms";
const db = new Database(path);
try {
  migrateConfigDb(db);
  insertOverride(db, key, "1500", "cli", "hot");
  db.exec("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA wal_autocheckpoint=0");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", await Deno.readFile(path)));
  const baseline = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  insertOverride(db, key, "2500", "cli", "hot");
  const { id } = db.prepare("SELECT last_insert_rowid() AS id").get();
  console.log("CONFIG_READY "+JSON.stringify({ id, baseline }));
  if (await Deno.stdin.read(new Uint8Array(1)) !== 1) throw new Error("live writer released without a byte");
} finally {
  db.close();
}
`;

interface IObservedFiles {
  readonly main: Uint8Array;
  readonly wal: Uint8Array;
  readonly entries: readonly string[];
}

interface ILiveConfigReceipt {
  readonly id: number;
  readonly baseline: string;
  readonly wal_sha256: string;
  readonly committed_frames: number;
  readonly get: string;
  readonly history: string;
}

async function newWorkspace(parent: string): Promise<string> {
  const root = await Deno.makeTempDir({ dir: parent, prefix: "workspace-" });
  await Deno.mkdir(join(root, RUNTIME_DIR));
  await Deno.writeTextFile(join(root, STARTUP_FILE), '[system]\nroot = "."\n');
  return root;
}

function committedFrames(wal: Uint8Array): number {
  if (wal.length < WAL_HEADER_BYTES) return 0;
  const view = new DataView(wal.buffer, wal.byteOffset, wal.byteLength);
  const bytes = view.getUint32(WAL_PAGE_SIZE_OFFSET) + WAL_FRAME_HEADER_BYTES;
  let count = 0;
  for (let offset = WAL_HEADER_BYTES; offset + bytes <= wal.length; offset += bytes) {
    if (view.getUint32(offset + WAL_COMMIT_OFFSET) !== 0) count++;
  }
  return count;
}

async function dirEntries(root: string, dir: string): Promise<string[]> {
  const names: string[] = [];
  for await (const entry of Deno.readDir(root)) names.push(entry.name);
  for await (const entry of Deno.readDir(dir)) {
    if (entry.name !== WAL_FILE && entry.name !== SHM_FILE) names.push(join(RUNTIME_DIR, entry.name));
  }
  return names.sort();
}

async function filesAt(root: string): Promise<IObservedFiles> {
  const dir = join(root, RUNTIME_DIR);
  const [main, wal, entries] = await Promise.all([
    Deno.readFile(join(dir, MAIN_FILE)),
    Deno.readFile(join(dir, WAL_FILE)),
    dirEntries(root, dir),
  ]);
  return { main, wal, entries };
}

async function goQuery(
  binary: string,
  cwd: string,
  verb: TConfigVerb,
  options: readonly string[] = [],
): Promise<string> {
  const result = await new Deno.Command(binary, {
    cwd,
    args: ["exactl", "config", verb, CONFIG_KEY, "--config", join(cwd, STARTUP_FILE), ...options],
    clearEnv: true,
    stdout: "piped",
    stderr: "piped",
    signal: AbortSignal.timeout(QUERY_TIMEOUT_MS),
  }).output();
  const decoder = new TextDecoder();
  const stderr = decoder.decode(result.stderr);
  if (!result.success || stderr.length > 0) throw new Error("live Go config query failed: " + stderr.trim());
  return decoder.decode(result.stdout);
}

async function goQueryCopy(
  binary: string,
  parent: string,
  state: IObservedFiles,
  verb: TConfigVerb,
): Promise<string> {
  const root = await newWorkspace(parent);
  const dir = join(root, RUNTIME_DIR);
  await Deno.writeFile(join(dir, MAIN_FILE), state.main);
  if (verb === "history") {
    await Deno.writeFile(join(dir, WAL_FILE), state.wal);
    return await goQuery(binary, root, verb, ["--output=json"]);
  }
  return await goQuery(binary, root, verb);
}

async function requireStableFiles(before: IObservedFiles, after: IObservedFiles): Promise<void> {
  const beforeWAL = await sha256Hex(before.wal);
  if (
    beforeWAL !== await sha256Hex(after.wal) ||
    await sha256Hex(before.main) !== await sha256Hex(after.main) ||
    JSON.stringify(before.entries) !== JSON.stringify(after.entries)
  ) {
    throw new Error("Go configuration query changed committed WAL frames, main bytes or directory entries");
  }
}

async function verifyLiveRead(
  binary: string,
  scratch: string,
  root: string,
  ready: TReady,
): Promise<ILiveConfigReceipt> {
  const before = await filesAt(root);
  const frames = committedFrames(before.wal);
  if (frames === 0 || ready.baseline !== await sha256Hex(before.main)) {
    throw new Error("the committed pinned update did not remain in WAL");
  }
  if (await goQueryCopy(binary, scratch, before, "get") !== FIRST_VALUE) {
    throw new Error("main-file-only copy did not contain the pinned baseline value");
  }
  const committed = await goQueryCopy(binary, scratch, before, "history");
  const get = await goQuery(binary, root, "get");
  const history = await goQuery(binary, root, "history", ["--output=json"]);
  const rows = History.parse(JSON.parse(history));
  const latest = rows.at(0);
  if (rows.length !== 2 || get !== SECOND_VALUE || latest?.id !== ready.id || latest.value !== SECOND_VALUE.trim()) {
    throw new Error("Go configuration commands did not observe the pinned writer's live commit");
  }
  const after = await filesAt(root);
  await requireStableFiles(before, after);
  if (committed !== history || committed !== await goQueryCopy(binary, scratch, after, "history")) {
    throw new Error("Go configuration queries did not preserve the committed rows");
  }
  return {
    id: ready.id,
    baseline: ready.baseline,
    wal_sha256: await sha256Hex(before.wal),
    committed_frames: frames,
    get,
    history,
  };
}

async function readyLine(stdout: ReadableStreamDefaultReader<string>): Promise<TReady> {
  for (;;) {
    const { done, value } = await stdout.read();
    if (done) throw new Error("pinned configuration writer exited before readiness");
    if (value.startsWith(READY_PREFIX)) return Ready.parse(JSON.parse(value.slice(READY_PREFIX.length)));
  }
}

async function queryWithWriter(
  options: Deno.CommandOptions,
  binary: string,
  scratch: string,
  root: string,
): Promise<ILiveConfigReceipt> {
  const child = new Deno.Command(Deno.execPath(), {
    ...options,
    stdin: "piped",
    stdout: "piped",
    stderr: "inherit",
    signal: AbortSignal.timeout(WRITER_TIMEOUT_MS),
  }).spawn();
  const stdout = child.stdout.pipeThrough(new TextDecoderStream()).pipeThrough(new TextLineStream()).getReader();
  const stdin = child.stdin.getWriter();
  try {
    const result = await verifyLiveRead(binary, scratch, root, await readyLine(stdout));
    await stdin.write(new Uint8Array([READY_RELEASE]));
    await stdin.close();
    if (!(await child.status).success) throw new Error("pinned configuration writer failed to close");
    return result;
  } finally {
    await stdout.cancel().catch(() => {});
    await stdin.abort().catch(() => {});
    await child.status.catch(() => {});
  }
}

/** Checks a fresh pinned WAL using an absolute standalone Go executable. */
export async function readLiveConfigStore(snapshot: string, binary: string): Promise<ILiveConfigReceipt> {
  if (!isAbsolute(binary) || !(await Deno.lstat(binary)).isFile) {
    throw new Error("supply --live-with=<absolute standalone Go binary>");
  }
  const scratch = await Deno.makeTempDir({ prefix: "config-live-" });
  try {
    const root = await newWorkspace(scratch);
    return await withPinnedAdapterCommand({
      snapshot,
      source: LIVE_WRITER,
      request: JSON.stringify({ root }),
      env: { EXAIX_EDITION: "solo", NO_COLOR: "1", TZ: "UTC" },
      permissions: ["--allow-write=" + root],
    }, (options) => queryWithWriter(options, binary, scratch, root));
  } finally {
    await Deno.remove(scratch, { recursive: true });
  }
}
