/**
 * @module GoPortStorageJournalExportsTest
 * @path tests/scripts/go_port_storage_journal_exports_test.ts
 * @description Checks that the exporter lists the runtime exports of a journal module source.
 * @architectural-layer Test
 */
import { assertEquals } from "@std/assert";
import { parseStorageJournalExports, STORAGE_JOURNAL_MODULE } from "../../scripts/go_port/storage_journal_exports.ts";

const SOURCE = `
export interface IRow { id: string }
export type TKind = "a";
export const GENESIS = "";
export function verifyChain(): void {}
export function hashRow(): void {}
function internal(): void {}
`;

Deno.test("go-port-storage-journal: lists the runtime exports in symbol order and omits types", () => {
  const exports = parseStorageJournalExports(SOURCE);
  assertEquals(exports.map((entry) => entry.symbol), ["GENESIS", "hashRow", "verifyChain"]);
  assertEquals(exports.every((entry) => entry.module === STORAGE_JOURNAL_MODULE), true);
});
