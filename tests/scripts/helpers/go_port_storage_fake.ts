/**
 * @module GoPortStorageFake
 * @path tests/scripts/helpers/go_port_storage_fake.ts
 * @description Returns fixed storage fixture bytes for the recorder tests.
 * @architectural-layer Test
 */
import type { IStoredRow } from "../../../scripts/go_port/core_l1_journal_reference.ts";
import type {
  IRecordedStorage,
  IVerifyOutcomeCase,
  TStorageRunner,
  TVerifyOutcomeRunner,
} from "../../../scripts/go_port/storage_reference.ts";

export const FAKE_SCHEMA = `${
  JSON.stringify(
    {
      schema_version: 1,
      tables: [{ name: "activity", columns: [], indexes: [], foreign_keys: [] }],
    },
    null,
    2,
  )
}\n`;

export const FAKE_JOURNAL = new Uint8Array([83, 81, 76, 105, 116, 101, 32, 102, 111, 114, 109, 97, 116, 32, 51, 0]);

export const FAKE_RESULT = {
  ok: true,
  rows_checked: 10,
  unhashed_prefix: 2,
  first_broken_id: null,
  expected_hash: null,
  actual_hash: null,
} as const;

export const fakeStorageRunner: TStorageRunner = (): Promise<IRecordedStorage> =>
  Promise.resolve({
    schema: FAKE_SCHEMA,
    journal: FAKE_JOURNAL,
    expected: FAKE_RESULT,
  });

/** One fake stored row with every activity column in table order. */
function fakeOutcomeRow(actionType: string): IStoredRow {
  return {
    // The identity and clock differ on every call, as a real command run's do.
    id: crypto.randomUUID(),
    trace_id: crypto.randomUUID(),
    actor: "system",
    actor_type: null,
    agent_role: null,
    runner_kind: null,
    action_type: actionType,
    target: "exactl-journal-verify",
    payload: `{"rows_checked":8,"unhashed_prefix":2,"first_broken_id":null,"expected_hash":null,"actual_hash":null}`,
    prompt_tokens: 0,
    completion_tokens: 0,
    cost_usd: 0,
    cache_read_tokens: null,
    cache_creation_tokens: null,
    timestamp: new Date(Date.now() + Math.floor(Math.random() * 1000)).toISOString(),
    prev_hash: "a".repeat(64),
    row_hash: "b".repeat(64),
  };
}

/** Returns the outcome cases without deploying a workspace. */
export const fakeVerifyOutcomeRunner: TVerifyOutcomeRunner = (
  _snapshot: string,
  _workDir: string,
  _source: string,
): Promise<readonly IVerifyOutcomeCase[]> =>
  Promise.resolve([
    { name: "verified", row: fakeOutcomeRow("journal.integrity.verified") },
    { name: "failed", row: fakeOutcomeRow("journal.integrity.failed") },
    { name: "escaped", row: fakeOutcomeRow("journal.integrity.failed") },
    { name: "damaged_head", row: fakeOutcomeRow("journal.integrity.failed") },
  ]);
