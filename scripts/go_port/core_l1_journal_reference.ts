#!/usr/bin/env -S deno run -A
/**
 * @module GoPortCoreL1JournalReference
 * @path scripts/go_port/core_l1_journal_reference.ts
 * @description Records the activity rows and hash chain that the pinned DatabaseService stores for authored journal calls.
 * The calls use fixed ids and times so a second run produces the same bytes.
 * Usage: imported by core_l1_reference.ts.
 */
import { runPinnedAdapter } from "./core_l1_adapter.ts";

export type TCostMode = "absent" | "null" | "value";

/** What the journal caller supplies for one row. The Go test builds its input from the same values. */
/** The stored columns that the caller does not supply directly. */
export type TDerivedColumn = "cost_usd" | "prev_hash" | "row_hash";

export interface IJournalEntry extends Omit<IStoredRow, TDerivedColumn> {
  readonly trace_from_generator: boolean;
  readonly cost: { readonly mode: TCostMode; readonly value: number };
}

export interface IJournalDetails {
  readonly actorType?: string;
  readonly agentRole?: string;
  readonly runnerKind?: string;
  readonly promptTokens?: number;
  readonly completionTokens?: number;
  readonly costUsd?: number | null;
  readonly cacheReadTokens?: number;
  readonly cacheCreationTokens?: number;
}

export interface IJournalCall {
  readonly actor: string;
  readonly actionType: string;
  readonly target: string | null;
  readonly payload: object;
  readonly traceId: string | null;
  readonly details?: IJournalDetails;
}

/** The ids and times the pinned service draws, in the order it draws them. */
export interface IJournalRequest {
  readonly calls: readonly IJournalCall[];
  readonly ids: readonly string[];
  readonly times: readonly string[];
}

/** One stored activity row with its columns in table order. */
export interface IStoredRow {
  readonly id: string;
  readonly trace_id: string;
  readonly actor: string;
  readonly actor_type: string | null;
  readonly agent_role: string | null;
  readonly runner_kind: string | null;
  readonly action_type: string;
  readonly target: string | null;
  readonly payload: string;
  readonly prompt_tokens: number;
  readonly completion_tokens: number;
  readonly cost_usd: number | null;
  readonly cache_read_tokens: number | null;
  readonly cache_creation_tokens: number | null;
  readonly timestamp: string;
  readonly prev_hash: string | null;
  readonly row_hash: string | null;
}

export type TJournalRunner = (snapshot: string, request: IJournalRequest) => Promise<readonly IStoredRow[]>;

/** One stored activity row projected for chain verification, in rowid order. */
export interface IJournalChainRow {
  readonly id: string;
  readonly trace_id: string;
  readonly actor: string;
  readonly action_type: string;
  readonly timestamp: string;
  readonly payload: string;
  readonly prev_hash: string | null;
  readonly row_hash: string | null;
}

/** One journal-chain case request. A case names either a row set or the seeded long chain. */
export interface IJournalChainRequest {
  readonly rows?: readonly IJournalChainRow[];
  readonly long_chain?: { readonly rows: number };
}

/** The pinned verifier result with the chain head the case names. */
export interface IJournalChainValue {
  readonly head_hash: string;
  readonly result: IJournalIntegrityResult;
}

export interface IJournalIntegrityResult {
  readonly ok: boolean;
  readonly rows_checked: number;
  readonly unhashed_prefix: number;
  readonly first_broken_id: string | null;
  readonly expected_hash: string | null;
  readonly actual_hash: string | null;
}

/** Runs the pinned verifier on each case request. */
export type TJournalChainRunner = (
  snapshot: string,
  requests: readonly IJournalChainRequest[],
) => Promise<readonly IJournalChainValue[]>;

export interface IRecordedJournalChainCase {
  readonly id: string;
  readonly input: string;
  readonly observation: string;
}

export interface IRecordedJournalCase {
  readonly id: string;
  readonly input: string;
  readonly observation: string;
}

export const JOURNAL_CASE_ID = "journal-chained-rows";

const NON_ASCII_NOTE = "héllo ✓ 😀 日本語";
const COLUMNS: readonly (keyof IStoredRow)[] = [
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
const RESULT_PREFIX = "RESULT:";

interface IAuthored extends Omit<IJournalEntry, "payload"> {
  readonly body: object;
}

const AUTHORED: readonly IAuthored[] = [
  {
    id: "00000000-0000-4000-8000-000000000001",
    trace_id: "trace-alpha",
    trace_from_generator: false,
    actor: "system",
    actor_type: null,
    agent_role: null,
    runner_kind: null,
    action_type: "request.created",
    target: null,
    body: {},
    prompt_tokens: 0,
    completion_tokens: 0,
    cost: { mode: "absent", value: 0 },
    cache_read_tokens: null,
    cache_creation_tokens: null,
    timestamp: "2026-02-03T04:05:06.007Z",
  },
  {
    id: "00000000-0000-4000-8000-000000000002",
    trace_id: "trace-alpha",
    trace_from_generator: false,
    actor: "agent:senior-coder",
    actor_type: "agent",
    agent_role: "senior-coder",
    runner_kind: "claude-cli",
    action_type: "llm.call.completed",
    target: "Workspace/Requests/req-1.md",
    body: {
      model: "m-1",
      note: NON_ASCII_NOTE,
      quote: 'say "hi"\n\tdone',
      ratio: 1.50,
      nested: { list: [1, 2, { x: null }] },
    },
    prompt_tokens: 120,
    completion_tokens: 45,
    cost: { mode: "value", value: 0.0125 },
    cache_read_tokens: 30,
    cache_creation_tokens: 10,
    timestamp: "2026-02-03T04:05:06.999Z",
  },
  {
    id: "00000000-0000-4000-8000-000000000003",
    trace_id: "trace-beta",
    trace_from_generator: false,
    actor: "daemon",
    actor_type: "system",
    agent_role: null,
    runner_kind: null,
    action_type: "plan.approved",
    target: "Workspace/Plans/plan-1.md",
    body: { a: 1 },
    prompt_tokens: 0,
    completion_tokens: 0,
    cost: { mode: "null", value: 0 },
    cache_read_tokens: null,
    cache_creation_tokens: null,
    timestamp: "2026-02-03T04:05:07.000Z",
  },
  {
    id: "00000000-0000-4000-8000-000000000004",
    trace_id: "00000000-0000-4000-8000-0000000000a4",
    trace_from_generator: true,
    actor: "tui",
    actor_type: "user",
    agent_role: null,
    runner_kind: null,
    action_type: "ui.opened",
    target: "t",
    body: { k: "v" },
    prompt_tokens: 0,
    completion_tokens: 0,
    cost: { mode: "absent", value: 0 },
    cache_read_tokens: 0,
    cache_creation_tokens: 0,
    timestamp: "2026-12-31T23:59:59.123Z",
  },
];

/** The authored entries. Each payload is the string that the caller serialized itself. */
export const JOURNAL_ENTRIES: readonly IJournalEntry[] = AUTHORED.map(({ body, ...entry }) => ({
  ...entry,
  payload: JSON.stringify(body),
}));

function detailsOf(entry: IJournalEntry): IJournalDetails {
  return {
    ...(entry.actor_type === null ? {} : { actorType: entry.actor_type }),
    ...(entry.agent_role === null ? {} : { agentRole: entry.agent_role }),
    ...(entry.runner_kind === null ? {} : { runnerKind: entry.runner_kind }),
    promptTokens: entry.prompt_tokens,
    completionTokens: entry.completion_tokens,
    ...(entry.cost.mode === "absent" ? {} : { costUsd: entry.cost.mode === "null" ? null : entry.cost.value }),
    ...(entry.cache_read_tokens === null ? {} : { cacheReadTokens: entry.cache_read_tokens }),
    ...(entry.cache_creation_tokens === null ? {} : { cacheCreationTokens: entry.cache_creation_tokens }),
  };
}

function buildRequest(): IJournalRequest {
  const ids: string[] = [];
  for (const entry of JOURNAL_ENTRIES) {
    ids.push(entry.id);
    if (entry.trace_from_generator) ids.push(entry.trace_id);
  }
  return {
    ids,
    times: JOURNAL_ENTRIES.map((entry) => entry.timestamp),
    calls: JOURNAL_ENTRIES.map((entry) => ({
      actor: entry.actor,
      actionType: entry.action_type,
      target: entry.target,
      payload: JSON.parse(entry.payload),
      traceId: entry.trace_from_generator ? null : entry.trace_id,
      details: detailsOf(entry),
    })),
  };
}

/** Runs inside the snapshot with fixed ids and times and prints the stored rows after the pinned service flushed them. */
const ADAPTER = `const [root, requestPath] = Deno.args;
const request = JSON.parse(await Deno.readTextFile(requestPath));
const ids = [...request.ids];
const times = [...request.times];
const { Database } = await import("@db/sqlite");
const { DatabaseService } = await import(new URL("file://" + root + "/packages/storage-sqlite/src/database_service.ts").href);
const db = new Database(":memory:");
const service = new DatabaseService({ database: { batch_flush_ms: 1, batch_max_size: 1000 } }, { instance: db, close: async () => {} });
const RealDate = globalThis.Date;
const realUuid = Object.getOwnPropertyDescriptor(globalThis.crypto, "randomUUID");
Object.defineProperty(globalThis.crypto, "randomUUID", { value: () => ids.shift(), configurable: true });
globalThis.Date = class extends RealDate {
  constructor(...args) { super(...(args.length ? args : [times.shift()])); }
};
try {
  for (const call of request.calls) {
    service.logActivity(call.actor, call.actionType, call.target, call.payload, call.traceId ?? undefined, call.details);
  }
} finally {
  globalThis.Date = RealDate;
  if (realUuid) Object.defineProperty(globalThis.crypto, "randomUUID", realUuid);
  else delete globalThis.crypto.randomUUID;
}
await service.waitForFlush();
const rows = db.prepare("SELECT ${COLUMNS.join(", ")} FROM activity ORDER BY rowid").all();
console.log("${RESULT_PREFIX}" + JSON.stringify(rows));
`;

/** Runs the calls through the real pinned service. The activity table exists because the service creates it in test mode. */
export const pinnedJournalRunner: TJournalRunner = async (
  snapshot: string,
  request: IJournalRequest,
): Promise<readonly IStoredRow[]> => {
  const output = await runPinnedAdapter(snapshot, ADAPTER, JSON.stringify(request), { EXA_TEST_MODE: "1" });
  const line = output.split("\n").findLast((text) => text.startsWith(RESULT_PREFIX));
  if (line === undefined) throw new Error("the pinned journal adapter printed no result");
  return JSON.parse(line.slice(RESULT_PREFIX.length));
};

function checkRows(rows: readonly IStoredRow[]): void {
  if (rows.length !== JOURNAL_ENTRIES.length) {
    throw new Error(`the pinned service stored ${rows.length} rows, expected ${JOURNAL_ENTRIES.length}`);
  }
  rows.forEach((row, index) => {
    if (row.id !== JOURNAL_ENTRIES[index].id) throw new Error(`row ${index} is out of order`);
    const expectedPrev = index === 0 ? "" : rows[index - 1].row_hash;
    if (row.prev_hash !== expectedPrev || row.row_hash === null) throw new Error(`the chain is broken at row ${index}`);
  });
}

function inColumnOrder(row: IStoredRow): IStoredRow {
  return {
    id: row.id,
    trace_id: row.trace_id,
    actor: row.actor,
    actor_type: row.actor_type,
    agent_role: row.agent_role,
    runner_kind: row.runner_kind,
    action_type: row.action_type,
    target: row.target,
    payload: row.payload,
    prompt_tokens: row.prompt_tokens,
    completion_tokens: row.completion_tokens,
    cost_usd: row.cost_usd,
    cache_read_tokens: row.cache_read_tokens,
    cache_creation_tokens: row.cache_creation_tokens,
    timestamp: row.timestamp,
    prev_hash: row.prev_hash,
    row_hash: row.row_hash,
  };
}

/** Records the authored calls against the pinned service and returns the input and the stored rows as JSON. */
export async function recordJournalCase(snapshot: string, runner: TJournalRunner): Promise<IRecordedJournalCase> {
  const rows = await runner(snapshot, buildRequest());
  checkRows(rows);
  const input = { entries: JOURNAL_ENTRIES };
  const observation = { rows: rows.map(inColumnOrder) };
  return {
    id: JOURNAL_CASE_ID,
    input: `${JSON.stringify(input, null, 2)}\n`,
    observation: `${JSON.stringify(observation, null, 2)}\n`,
  };
}

/** The case ids in request order. The last case names the seeded long chain. */
export const JOURNAL_CHAIN_CASE_IDS = [
  "empty",
  "intact-chain",
  "null-prefix-then-chain",
  "null-after-hashed-row",
  "changed-prev-hash",
  "changed-payload",
  "changed-row-hash",
  "long-chain-head",
] as const;

/** The row count of the seeded long chain. The case records only its head and result. */
export const LONG_CHAIN_ROWS = 10000;

const CHAIN_CASE_SCHEMA = "journal-chain";
const INTACT_ROWS = 4;
const WRONG_HASH = "0".repeat(64);
const CHANGED_HASH = "f".repeat(64);
const LEGACY_PREFIX: readonly IJournalChainRow[] = [
  legacyRow("legacy-1", "2026-01-01T00:00:00.000Z"),
  legacyRow("legacy-2", "2026-01-01T00:00:01.000Z"),
];
const LEGACY_TAIL: IJournalChainRow = legacyRow("legacy-3", "2026-01-01T00:00:02.000Z");

function legacyRow(id: string, timestamp: string): IJournalChainRow {
  return {
    id,
    trace_id: "trace-legacy",
    actor: "system",
    action_type: "request.created",
    timestamp,
    payload: "{}",
    prev_hash: null,
    row_hash: null,
  };
}

function toChainRow(row: IStoredRow): IJournalChainRow {
  return {
    id: row.id,
    trace_id: row.trace_id,
    actor: row.actor,
    action_type: row.action_type,
    timestamp: row.timestamp,
    payload: row.payload,
    prev_hash: row.prev_hash,
    row_hash: row.row_hash,
  };
}

/** Builds the eight requests from the four stored rows of the pinned journal run. */
function journalChainRequests(rows: readonly IStoredRow[]): readonly IJournalChainRequest[] {
  if (rows.length !== INTACT_ROWS) {
    throw new Error(`the chain cases need ${INTACT_ROWS} stored rows, got ${rows.length}`);
  }
  const intact = rows.map(toChainRow);
  const changedPrev = structuredClone(intact);
  changedPrev[2] = { ...changedPrev[2], prev_hash: WRONG_HASH };
  const changedPayload = structuredClone(intact);
  changedPayload[1] = { ...changedPayload[1], payload: '{"tampered":true}' };
  const changedHash = structuredClone(intact);
  changedHash[3] = { ...changedHash[3], row_hash: CHANGED_HASH };
  return [
    { rows: [] },
    { rows: intact },
    { rows: [...LEGACY_PREFIX.map((row) => ({ ...row })), ...intact.map((row) => ({ ...row }))] },
    { rows: [...intact.map((row) => ({ ...row })), { ...LEGACY_TAIL }] },
    { rows: changedPrev },
    { rows: changedPayload },
    { rows: changedHash },
    { long_chain: { rows: LONG_CHAIN_ROWS } },
  ];
}

/** Runs in the snapshot: builds the seeded long chain and verifies every request with the pinned module. */
const CHAIN_ADAPTER = `const [root, requestPath] = Deno.args;
const request = JSON.parse(await Deno.readTextFile(requestPath));
const { computePayloadDigest, computeRowHash, JOURNAL_CHAIN_GENESIS, verifyActivityChain } =
  await import(new URL("file://" + root + "/packages/storage-sqlite/src/journal_integrity.ts").href);
const LONG_BASE_MS = Date.UTC(2026, 0, 1);
const longRows = (count) => {
  const rows = [];
  let prev = JOURNAL_CHAIN_GENESIS;
  for (let index = 0; index < count; index += 1) {
    const row = {
      id: "long-" + index,
      trace_id: "long-trace",
      actor: "long-actor",
      action_type: "long.action",
      timestamp: new Date(LONG_BASE_MS + index).toISOString(),
      payload: '{"i":' + index + "}",
      prev_hash: prev,
      row_hash: null,
    };
    const payloadDigest = computePayloadDigest(row.payload);
    row.row_hash = computeRowHash(prev, {
      id: row.id, trace_id: row.trace_id, actor: row.actor,
      action_type: row.action_type, timestamp: row.timestamp, payload_digest: payloadDigest,
    });
    rows.push(row);
    prev = row.row_hash;
  }
  return rows;
};
const headOf = (rows) => {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    if (rows[index].row_hash !== null) return rows[index].row_hash;
  }
  return JOURNAL_CHAIN_GENESIS;
};
const values = request.requests.map((item) => {
  const rows = item.long_chain === undefined ? item.rows : longRows(item.long_chain.rows);
  return { head_hash: headOf(rows), result: verifyActivityChain(rows) };
});
console.log("${RESULT_PREFIX}" + JSON.stringify(values));
`;

/** Runs the pinned verifier on every request. */
export const pinnedChainRunner: TJournalChainRunner = async (
  snapshot: string,
  requests: readonly IJournalChainRequest[],
): Promise<readonly IJournalChainValue[]> => {
  const output = await runPinnedAdapter(snapshot, CHAIN_ADAPTER, JSON.stringify({ requests }), {});
  const line = output.split("\n").findLast((text) => text.startsWith(RESULT_PREFIX));
  if (line === undefined) throw new Error("the pinned chain adapter printed no result");
  return JSON.parse(line.slice(RESULT_PREFIX.length));
};

/** Records the eight chain cases: the request and the pinned verifier value of each. */
export async function recordJournalChainCases(
  snapshot: string,
  journalRunner: TJournalRunner,
  chainRunner: TJournalChainRunner,
): Promise<readonly IRecordedJournalChainCase[]> {
  const rows = await journalRunner(snapshot, buildRequest());
  checkRows(rows);
  const requests = journalChainRequests(rows);
  const values = await chainRunner(snapshot, requests);
  if (values.length !== requests.length) {
    throw new Error(`the chain runner returned ${values.length} values, expected ${requests.length}`);
  }
  return requests.map((request, index) => ({
    id: JOURNAL_CHAIN_CASE_IDS[index],
    input: `${JSON.stringify(request)}\n`,
    observation: `${JSON.stringify(values[index])}\n`,
  }));
}

/** The schema name of every journal-chain case. */
export const JOURNAL_CHAIN_SCHEMA = CHAIN_CASE_SCHEMA;
