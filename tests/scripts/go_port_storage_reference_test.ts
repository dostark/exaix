/**
 * @module GoPortStorageReferenceTest
 * @path tests/scripts/go_port_storage_reference_test.ts
 * @description Exercises the storage reference recorder with fixed and varying fake runners. The Go checkout
 * verifies the committed fixtures.
 * @architectural-layer Test
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { join } from "@std/path";
import type { IStoredRow } from "../../scripts/go_port/core_l1_journal_reference.ts";
import {
  assertReferenceRevision,
  buildRequest,
  type IStorageManifest,
  recordStorageReference,
  recordVerifyOutcomes,
  STORAGE_LOCKFILE_SHA256,
  STORAGE_REFERENCE_REVISION,
  type TVerifyOutcomeRunner,
  writeStorageReference,
} from "../../scripts/go_port/storage_reference.ts";
import { renderDomainEventsExport } from "../../scripts/go_port/domain_events_exports.ts";
import {
  FAKE_JOURNAL,
  FAKE_RESULT,
  FAKE_SCHEMA,
  fakeStorageRunner,
  fakeVerifyOutcomeRunner,
} from "./helpers/go_port_storage_fake.ts";

const FIXTURE_FILES = ["storage_schema.json", "ts_journal.db", "ts_journal.json", "verify_outcome_rows.json"];

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes.slice().buffer);
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function withTempDir(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await Deno.makeTempDir({ prefix: "storage-target-" });
  try {
    await run(dir);
  } finally {
    await Deno.remove(dir, { recursive: true }).catch(() => {});
  }
}

Deno.test("go-port-storage: a second run is byte-identical", async () => {
  const first = await recordStorageReference("snapshot", fakeStorageRunner);
  const second = await recordStorageReference("snapshot", fakeStorageRunner);
  assertEquals(first, second);
  assertEquals(first.schema, FAKE_SCHEMA);
  assertEquals(first.expected, FAKE_RESULT);
});

Deno.test("go-port-storage: a wrong reference revision is rejected", () => {
  assertReferenceRevision(STORAGE_REFERENCE_REVISION);
  assertThrows(() => assertReferenceRevision("wrong"), Error, "wrong reference revision");
});

Deno.test("go-port-storage: the writer commits the fixture set and binds a digest to every file", async () => {
  await withTempDir(async (target) => {
    await writeStorageReference(target, "snapshot", fakeStorageRunner, fakeVerifyOutcomeRunner);
    const names = [...Deno.readDirSync(target)].map((entry) => entry.name).sort();
    assertEquals(names, FIXTURE_FILES);
    const manifest: IStorageManifest = JSON.parse(await Deno.readTextFile(join(target, "ts_journal.json")));
    assertEquals(manifest.reference_revision, STORAGE_REFERENCE_REVISION);
    assertEquals(manifest.lockfile_sha256, STORAGE_LOCKFILE_SHA256);
    assertEquals(manifest.expected, FAKE_RESULT);
    assertEquals(Object.keys(manifest.files).sort(), FIXTURE_FILES.filter((name) => name !== "ts_journal.json"));
    for (const [name, digest] of Object.entries(manifest.files)) {
      assertEquals(digest, await sha256Hex(await Deno.readFile(join(target, name))), name);
    }
  });
});

Deno.test("go-port-storage: two runs with a varying identity and clock give equal bytes", async () => {
  await withTempDir(async (first) => {
    await withTempDir(async (second) => {
      await writeStorageReference(first, "snapshot", fakeStorageRunner, fakeVerifyOutcomeRunner);
      await writeStorageReference(second, "snapshot", fakeStorageRunner, fakeVerifyOutcomeRunner);
      for (const name of FIXTURE_FILES) {
        assertEquals(await Deno.readFile(join(first, name)), await Deno.readFile(join(second, name)), name);
      }
    });
  });
});

Deno.test("go-port-storage: the outcome rows come from the journal that the same run wrote", async () => {
  await withTempDir(async (target) => {
    let seen: Uint8Array = new Uint8Array();
    const capture: TVerifyOutcomeRunner = async (snapshot, workDir, source) => {
      assertEquals(source, join(target, "ts_journal.db"));
      seen = await Deno.readFile(source);
      return await fakeVerifyOutcomeRunner(snapshot, workDir, source);
    };
    await writeStorageReference(target, "snapshot", fakeStorageRunner, capture);
    assertEquals(seen, FAKE_JOURNAL);
  });
});

Deno.test("go-port-storage: the request applies the migration of the snapshot", async () => {
  await withTempDir(async (snapshot) => {
    await Deno.mkdir(join(snapshot, "migrations"));
    await Deno.writeTextFile(join(snapshot, "migrations", "001_init.sql"), "-- snapshot marker\n");
    const request = await buildRequest(snapshot, "run") as { migration: string };
    assertEquals(request.migration, "-- snapshot marker\n");
  });
});

Deno.test("go-port-storage: the event export is sorted by value and byte-identical on a second run", () => {
  const source = `export const DomainEventType = { B: "b.value", A: "a.value" } as const;`;
  const first = renderDomainEventsExport(source);
  assertEquals(first, renderDomainEventsExport(source));
  assertEquals(JSON.parse(first), { events: [{ key: "A", value: "a.value" }, { key: "B", value: "b.value" }] });
});

Deno.test("go-port-storage: the committed event export matches the frozen DomainEventType", async () => {
  const root = new URL("../../", import.meta.url);
  const source = await Deno.readTextFile(new URL("packages/core/src/events/domain_event_types.ts", root));
  const committed = await Deno.readTextFile(new URL("exaix-go/port/inventory/domain_events_exports.json", root));
  assertEquals(committed, renderDomainEventsExport(source));
});

Deno.test("go-port-storage: the verify outcome rows keep the column order and a bound row hash", async () => {
  const parsed = JSON.parse(await recordVerifyOutcomes("snapshot", fakeVerifyOutcomeRunner, "source")) as {
    cases: readonly { name: string; row: IStoredRow }[];
  };
  assertEquals(parsed.cases.map((entry) => entry.name), ["verified", "failed", "escaped", "damaged_head"]);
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
  for (const { row } of parsed.cases) {
    const payload = await sha256Hex(new TextEncoder().encode(row.payload));
    const preimage = [row.prev_hash, row.id, row.trace_id, row.actor, row.action_type, row.timestamp, payload];
    assert(row.row_hash === await sha256Hex(new TextEncoder().encode(preimage.join("\n"))), row.id);
  }
});

Deno.test("go-port-storage: a pinned row hash that does not bind its row stops the recorder", async () => {
  const tampered: TVerifyOutcomeRunner = async (snapshot, workDir, source) => {
    const cases = await fakeVerifyOutcomeRunner(snapshot, workDir, source);
    return cases.map((item, index) => index === 1 ? { ...item, row: { ...item.row, row_hash: "b".repeat(64) } } : item);
  };
  await assertRejects(
    () => recordVerifyOutcomes("snapshot", tampered, "source"),
    Error,
    "failed row hash does not bind",
  );
});
