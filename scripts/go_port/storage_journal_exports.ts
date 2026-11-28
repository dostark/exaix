#!/usr/bin/env -S deno run -A
/**
 * @module GoPortStorageJournalExports
 * @path scripts/go_port/storage_journal_exports.ts
 * @description Lists the runtime exports of the pinned journal_integrity module and writes the frozen export list for the Go inventory.
 * Usage: deno run -A scripts/go_port/storage_journal_exports.ts [--snapshot=<dir>] [--target=<file>]
 */
import { dirname, join, resolve } from "@std/path";
import ts from "typescript";
import { argValue } from "./cli_args.ts";
import { loadManifest, verifySnapshot } from "./conformance/generate.ts";
import { assertTargetAllowed, cloneSnapshot } from "./preserve_snapshot.ts";

export interface IStorageJournalExport {
  readonly module: string;
  readonly symbol: string;
}

/** The pinned module of the journal chain helpers. */
export const STORAGE_JOURNAL_MODULE = "packages/storage-sqlite/src/journal_integrity.ts";

const DEFAULT_TARGET = join("exaix-go", "port", "inventory", "storage-journal_exports.json");
const REPO_ROOT = resolve(join(import.meta.dirname ?? ".", "..", ".."));
const SANDBOX_NAME = "phase-252-storage-journal-exports";

function hasExportModifier(node: ts.Node): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  const modifiers = ts.getModifiers(node);
  return Boolean(modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword));
}

/** Lists the exported runtime declarations of the module in symbol order. A type or interface is not runtime code. */
export function parseStorageJournalExports(
  source: string,
  modulePath: string = STORAGE_JOURNAL_MODULE,
): readonly IStorageJournalExport[] {
  const file = ts.createSourceFile(modulePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const symbols = new Set<string>();
  for (const statement of file.statements) {
    if (!hasExportModifier(statement)) continue;
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) symbols.add(declaration.name.text);
      }
    } else if (ts.isFunctionDeclaration(statement) && statement.name) {
      symbols.add(statement.name.text);
    }
  }
  return [...symbols].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))
    .map((symbol) => ({ module: modulePath, symbol }));
}

async function listStorageJournalExports(root: string): Promise<readonly IStorageJournalExport[]> {
  const source = await Deno.readTextFile(join(root, STORAGE_JOURNAL_MODULE));
  return parseStorageJournalExports(source);
}

async function writeStorageJournalExports(root: string, target: string): Promise<void> {
  const exports = await listStorageJournalExports(root);
  await Deno.mkdir(dirname(target), { recursive: true });
  const temporary = `${target}.${crypto.randomUUID()}.tmp`;
  await Deno.writeTextFile(temporary, `${JSON.stringify({ exports }, null, 2)}\n`);
  await Deno.rename(temporary, target);
}

async function main(args: readonly string[]): Promise<number> {
  const target = resolve(argValue(args, "target") ?? join(REPO_ROOT, DEFAULT_TARGET));
  const manifest = await loadManifest();
  const snapshotArg = argValue(args, "snapshot");
  let snapshot = snapshotArg ? resolve(snapshotArg) : undefined;
  let owned = false;
  if (!snapshot) {
    snapshot = join(dirname(REPO_ROOT), "exaix-sandboxes", SANDBOX_NAME, crypto.randomUUID());
    await assertTargetAllowed(REPO_ROOT, snapshot);
    await Deno.mkdir(dirname(snapshot), { recursive: true });
    await cloneSnapshot(manifest, snapshot, REPO_ROOT);
    owned = true;
  }
  try {
    const errors = await verifySnapshot(snapshot, manifest);
    if (errors.length > 0) throw new Error(errors.join("; "));
    await writeStorageJournalExports(snapshot, target);
    console.log(`✅ ${target}`);
    return 0;
  } finally {
    if (owned) await Deno.remove(snapshot, { recursive: true }).catch(() => {});
  }
}

if (import.meta.main) Deno.exit(await main(Deno.args));
