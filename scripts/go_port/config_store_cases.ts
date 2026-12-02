#!/usr/bin/env -S deno run -A
/**
 * @module GoPortConfigStoreCases
 * @path scripts/go_port/config_store_cases.ts
 * @description Defines the pinned-config inputs and independent Go expectations.
 * @architectural-layer Script
 * Usage: imported by config_store_reference.ts.
 */

type TVerb = "get" | "history";
type TMode = "store" | "missing-startup" | "missing-store" | "empty-root";
type TEncoding = "UTF-8" | "UTF-16le" | "UTF-16be";
type TTransition = "seed" | "unset" | "rollback";
type TWrite =
  | { kind: TTransition }
  | { kind: "set"; value: number }
  | { kind: "raw"; values: ReadonlyArray<string | null> }
  | { kind: "sequence"; count: number };
type TGoOutcome =
  | { value: number }
  | { limit: number; table?: string }
  | { exit_code: number; stderr: string };

export interface IConfigStoreCase {
  readonly id: string;
  readonly key: string;
  readonly mode: TMode;
  readonly encoding: TEncoding;
  readonly writes: readonly TWrite[];
  readonly argv: readonly (readonly string[])[];
  readonly go: Readonly<Partial<Record<TVerb, TGoOutcome>>>;
  readonly decisions: readonly string[];
}

interface ICaseOptions {
  readonly id: string;
  readonly writes: readonly TWrite[];
  readonly key?: string;
  readonly mode?: TMode;
  readonly encoding?: TEncoding;
  readonly get?: TGoOutcome;
  readonly history?: TGoOutcome;
  readonly decisions?: readonly string[];
}

const SETTING = "guardrail.screen_timeout_ms";
const DEFAULT_VALUE = 10000;
const FIRST_VALUE = 1500;
const SECOND_VALUE = 2500;
const DEFAULT_LIMIT = 50;
const HISTORY_ROWS = 1001;
const REFUSED = 1;
const UNKNOWN_KEY = 3;

function argvFor(verb: TVerb, key: string): readonly (readonly string[])[] {
  return [
    ["config", verb, key],
    ["config", verb, key, "-o", "json"],
  ];
}

function fixture(options: ICaseOptions): IConfigStoreCase {
  const { id, writes, key = SETTING, mode = "store", encoding = "UTF-8", get, history, decisions = [] } = options;
  return {
    id,
    key,
    mode,
    encoding,
    writes,
    argv: [...(get ? argvFor("get", key) : []), ...(history ? argvFor("history", key) : [])],
    go: { get, history },
    decisions,
  };
}

function valueCase(id: string, value: number, writes: readonly TWrite[]): IConfigStoreCase {
  return fixture({ id, writes, get: { value }, history: { limit: DEFAULT_LIMIT } });
}

function raw(...values: ReadonlyArray<string | null>): TWrite {
  return { kind: "raw", values };
}

function refuse(stderr: string, exitCode = REFUSED): TGoOutcome {
  return { exit_code: exitCode, stderr: stderr + "\n" };
}

const INIT: TWrite = { kind: "seed" };
const FIRST: TWrite = { kind: "set", value: FIRST_VALUE };
const SECOND: TWrite = { kind: "set", value: SECOND_VALUE };
const UNSET: TWrite = { kind: "unset" };
const INVALID_VALUES = {
  "below-min": "99",
  "above-max": "60001",
  empty: "",
  hex: "0x9C4",
  underscore: "2_500",
  "hex-float": "0x9C4p0",
  fraction: "1000.5",
  text: "bad",
};

function malformed(id: string, value: string): IConfigStoreCase {
  const category = id === "below-min" || id === "above-max" ? "out_of_range" : "not_a_number";
  return fixture({
    id,
    writes: [raw(value)],
    get: refuse("config value error: " + category),
    history: { limit: DEFAULT_LIMIT },
    decisions: ["D-254-2", "D-254-4"],
  });
}

// Independent cell expectations for the Go tabwriter contract, including its final newline.
const HISTORY_CELLS = [
  "ID  Value               Source  Created",
  "4   first second third  cli     2026-01-01 00:00:04",
  "3   -                   cli     2026-01-01 00:00:03",
  "2   -                   cli     2026-01-01 00:00:02",
  "1   -                   cli     2026-01-01 00:00:01",
  "",
].join("\n");

const unknownKey = refuse("config key not found", UNKNOWN_KEY);
const schemaRefused = refuse("config store error: schema_refused");

export const CONFIG_STORE_CASES: readonly IConfigStoreCase[] = [
  valueCase("no-row", DEFAULT_VALUE, []),
  valueCase("init", DEFAULT_VALUE, [INIT]),
  valueCase("set-first", FIRST_VALUE, [INIT, FIRST]),
  valueCase("set-second", SECOND_VALUE, [INIT, FIRST, SECOND]),
  valueCase("unset", DEFAULT_VALUE, [INIT, FIRST, SECOND, UNSET]),
  valueCase("rollback", FIRST_VALUE, [INIT, FIRST, SECOND, UNSET, { kind: "rollback" }]),
  ...Object.entries(INVALID_VALUES).map(([id, value]) => malformed(id, value)),
  fixture({
    id: "malformed-history",
    writes: [raw(...Object.values(INVALID_VALUES))],
    history: { limit: DEFAULT_LIMIT },
    decisions: ["D-254-3"],
  }),
  fixture({
    id: "missing-startup",
    mode: "missing-startup",
    writes: [],
    get: refuse("config error: read_missing"),
    history: refuse("config error: read_missing"),
    decisions: ["D-254-7", "D-254-8"],
  }),
  fixture({
    id: "missing-store",
    mode: "missing-store",
    writes: [],
    get: { value: DEFAULT_VALUE },
    history: { limit: DEFAULT_LIMIT, table: "ID  Value  Source  Created\n" },
    decisions: ["D-254-8"],
  }),
  fixture({
    id: "empty-root",
    mode: "empty-root",
    writes: [raw(String(FIRST_VALUE))],
    get: refuse("config error: root_invalid"),
    history: refuse("config error: root_invalid"),
    decisions: ["D-254-8"],
  }),
  fixture({
    id: "get-unregistered-existing",
    key: "phase254.unregistered_present",
    writes: [raw("stored")],
    get: unknownKey,
    decisions: ["D-254-1"],
  }),
  fixture({
    id: "history-unregistered-absent",
    key: "phase254.unregistered_absent",
    writes: [],
    history: unknownKey,
    decisions: ["D-254-1"],
  }),
  fixture({
    id: "history-limit",
    writes: [{ kind: "sequence", count: HISTORY_ROWS }],
    history: { limit: DEFAULT_LIMIT },
    decisions: ["D-254-3", "D-254-9"],
  }),
  fixture({
    id: "history-cells",
    writes: [raw(null, "", "-", "first\tsecond\n\x1b[31mthird\x1b[0m")],
    history: { limit: DEFAULT_LIMIT, table: HISTORY_CELLS },
    decisions: ["D-254-3", "D-254-9"],
  }),
  ...(["UTF-16le", "UTF-16be"] as const).map((encoding) =>
    fixture({
      id: "encoding-" + encoding.toLowerCase().replace("-", ""),
      writes: [raw("漢字")],
      encoding,
      get: schemaRefused,
      history: schemaRefused,
      decisions: ["D-254-9"],
    })
  ),
];
