/**
 * @module GoPortStorageReferenceTest
 * @path tests/scripts/go_port_storage_reference_test.ts
 * @description Exercises the storage reference recorder with a fixed runner. The Go checkout verifies the committed fixtures.
 * @architectural-layer Test
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { join } from "@std/path";
import type { IStoredRow } from "../../scripts/go_port/core_l1_journal_reference.ts";
import {
  assertReferenceRevision,
  type IStorageManifest,
  recordStorageReference,
  recordVerifyOutcomes,
  STORAGE_LOCKFILE_SHA256,
  STORAGE_REFERENCE_REVISION,
  writeStorageReference,
} from "../../scripts/go_port/storage_reference.ts";
import { DOMAIN_EVENTS_MODULE, renderDomainEventsExport } from "../../scripts/go_port/domain_events_exports.ts";
import {
  FAKE_RESULT,
  FAKE_SCHEMA,
  fakeStorageRunner,
  fakeVerifyOutcomeRunner,
} from "./helpers/go_port_storage_fake.ts";

const REPO_ROOT = join(import.meta.dirname ?? ".", "..", "..");

Deno.test("go-port-storage: a second run is byte-identical", async () => {
  const first = await recordStorageReference("snapshot", fakeStorageRunner);
  const second = await recordStorageReference("snapshot", fakeStorageRunner);
  assertEquals(first.schema, second.schema);
  assertEquals(first.journal, second.journal);
  assertEquals(first.manifest, second.manifest);
  assertEquals(first.schema, FAKE_SCHEMA);
});

Deno.test("go-port-storage: the manifest binds the database bytes and the pinned result", async () => {
  const recorded = await recordStorageReference("snapshot", fakeStorageRunner);
  const manifest: IStorageManifest = JSON.parse(recorded.manifest);
  assertEquals(manifest.reference_revision, STORAGE_REFERENCE_REVISION);
  assertEquals(manifest.lockfile_sha256, STORAGE_LOCKFILE_SHA256);
  assert(/^[0-9a-f]{64}$/.test(manifest.db_sha256), "the database digest is lowercase SHA-256");
  assertEquals(manifest.expected, FAKE_RESULT);
});

Deno.test("go-port-storage: a wrong reference revision is rejected", () => {
  assertReferenceRevision(STORAGE_REFERENCE_REVISION);
  assertThrows(() => assertReferenceRevision("wrong"), Error, "wrong reference revision");
});

Deno.test("go-port-storage: the writer commits exactly three files", async () => {
  const target = await Deno.makeTempDir({ prefix: "storage-target-" });
  try {
    await writeStorageReference(target, "snapshot", fakeStorageRunner);
    const names = [...Deno.readDirSync(target)].map((entry) => entry.name).sort();
    assertEquals(names, ["storage_schema.json", "ts_journal.db", "ts_journal.json"]);
    const schema = JSON.parse(await Deno.readTextFile(join(target, "storage_schema.json")));
    assertEquals(schema.tables[0].name, "activity");
  } finally {
    await Deno.remove(target, { recursive: true }).catch(() => {});
  }
});

Deno.test("go-port-storage: the event export is byte-identical on a second run", async () => {
  const source = await Deno.readTextFile(join(REPO_ROOT, DOMAIN_EVENTS_MODULE));
  const first = renderDomainEventsExport(source);
  const second = renderDomainEventsExport(source);
  assertEquals(first, second);
  const parsed = JSON.parse(first) as { events: readonly { key: string; value: string }[] };
  assertEquals(parsed.events.length, 377);
  assertEquals(new Set(parsed.events.map((entry) => entry.value)).size, parsed.events.length);
  const values = parsed.events.map((entry) => entry.value);
  assertEquals(values, [...values].sort());
  const committed = await Deno.readTextFile(
    join(REPO_ROOT, "exaix-go", "port", "inventory", "domain_events_exports.json"),
  );
  assertEquals(committed, first);
});

Deno.test("go-port-storage: the verify outcome fixture is byte-identical on a second run", async () => {
  const first = await recordVerifyOutcomes("snapshot", fakeVerifyOutcomeRunner);
  const second = await recordVerifyOutcomes("snapshot", fakeVerifyOutcomeRunner);
  assertEquals(first, second);
  const parsed = JSON.parse(first) as { cases: readonly { name: string; row: IStoredRow }[] };
  assertEquals(parsed.cases.map((entry) => entry.name), ["verified", "failed", "escaped"]);
  assertEquals(Object.keys(parsed.cases[0].row), [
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
  ]);
});
