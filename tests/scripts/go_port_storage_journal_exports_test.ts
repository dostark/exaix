/**
 * @module GoPortStorageJournalExportsTest
 * @path tests/scripts/go_port_storage_journal_exports_test.ts
 * @description Checks that the exporter lists the five runtime exports of the pinned journal_integrity module.
 * @architectural-layer Test
 */
import { assertEquals } from "@std/assert";
import { join } from "@std/path";
import { parseStorageJournalExports, STORAGE_JOURNAL_MODULE } from "../../scripts/go_port/storage_journal_exports.ts";

const REPO_ROOT = join(import.meta.dirname ?? ".", "..", "..");
const COMMITTED = join(REPO_ROOT, "exaix-go", "port", "inventory", "storage-journal_exports.json");

function symbolsOf(exports: readonly { readonly symbol: string }[]): string[] {
  return exports.map((entry) => entry.symbol);
}

Deno.test("go-port-storage-journal: lists the five exports of the pinned module", async () => {
  const source = await Deno.readTextFile(join(REPO_ROOT, STORAGE_JOURNAL_MODULE));
  const exports = parseStorageJournalExports(source);
  assertEquals(symbolsOf(exports), [
    "JOURNAL_CHAIN_GENESIS",
    "computePayloadDigest",
    "computeRowHash",
    "sha256Hex",
    "verifyActivityChain",
  ]);
  assertEquals(exports.every((entry) => entry.module === STORAGE_JOURNAL_MODULE), true);
});

Deno.test("go-port-storage-journal: the committed export list matches the module", async () => {
  const source = await Deno.readTextFile(join(REPO_ROOT, STORAGE_JOURNAL_MODULE));
  const committed = JSON.parse(await Deno.readTextFile(COMMITTED)) as {
    exports: readonly { module: string; symbol: string }[];
  };
  assertEquals(committed.exports, parseStorageJournalExports(source));
});
