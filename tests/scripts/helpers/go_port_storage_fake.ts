/**
 * @module GoPortStorageFake
 * @path tests/scripts/helpers/go_port_storage_fake.ts
 * @description Returns fixed storage fixture bytes for the recorder tests.
 * @architectural-layer Test
 */
import type { IRecordedStorage, TStorageRunner } from "../../../scripts/go_port/storage_reference.ts";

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
