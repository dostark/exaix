#!/usr/bin/env -S deno run -A
/**
 * @module GoPortDomainEventsExports
 * @path scripts/go_port/domain_events_exports.ts
 * @description Exports every pinned DomainEventType key and value as the frozen event list for the Go inventory.
 * Usage: deno run -A scripts/go_port/domain_events_exports.ts [--snapshot=<dir>] [--target=<file>]
 */
import { dirname, join, resolve } from "@std/path";
import ts from "typescript";
import { argValue } from "./cli_args.ts";
import { loadManifest, verifySnapshot } from "./conformance/generate.ts";
import { assertTargetAllowed, cloneSnapshot } from "./preserve_snapshot.ts";

/** One pinned event constant. */
interface IDomainEventExport {
  readonly key: string;
  readonly value: string;
}

/** The pinned catalog module. */
export const DOMAIN_EVENTS_MODULE = "packages/core/src/events/domain_event_types.ts";

const CATALOG_NAME = "DomainEventType";
const DEFAULT_TARGET = join("exaix-go", "port", "inventory", "domain_events_exports.json");
const REPO_ROOT = resolve(join(import.meta.dirname ?? ".", "..", ".."));
const SANDBOX_NAME = "phase-252-domain-events";

function unwrap(node: ts.Expression): ts.Expression {
  if (ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) return unwrap(node.expression);
  return node;
}

/** Reads the DomainEventType object literal and returns every identifier key with its string value. */
function parseDomainEvents(
  source: string,
  modulePath: string = DOMAIN_EVENTS_MODULE,
): readonly IDomainEventExport[] {
  const file = ts.createSourceFile(modulePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  for (const statement of file.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || declaration.name.text !== CATALOG_NAME) continue;
      const initializer = declaration.initializer ? unwrap(declaration.initializer) : undefined;
      if (!initializer || !ts.isObjectLiteralExpression(initializer)) {
        throw new Error(`${CATALOG_NAME} is not an object literal`);
      }
      return readCatalogProperties(initializer);
    }
  }
  throw new Error(`${CATALOG_NAME} is not declared in ${modulePath}`);
}

function readCatalogProperties(literal: ts.ObjectLiteralExpression): readonly IDomainEventExport[] {
  const events: IDomainEventExport[] = [];
  const seenKeys = new Set<string>();
  const seenValues = new Set<string>();
  for (const property of literal.properties) {
    if (!ts.isPropertyAssignment(property) || !ts.isIdentifier(property.name)) {
      throw new Error(`${CATALOG_NAME} holds a property that is not an identifier assignment`);
    }
    if (!ts.isStringLiteral(property.initializer)) {
      throw new Error(`${CATALOG_NAME}.${property.name.text} is not a string literal`);
    }
    const key = property.name.text;
    const value = property.initializer.text;
    if (seenKeys.has(key)) throw new Error(`duplicate event key ${key}`);
    if (seenValues.has(value)) throw new Error(`duplicate event value ${value}`);
    seenKeys.add(key);
    seenValues.add(value);
    events.push({ key, value });
  }
  return events.sort((left, right) => (left.value < right.value ? -1 : left.value > right.value ? 1 : 0));
}

/** Renders the frozen export document, sorted by value. */
export function renderDomainEventsExport(source: string, modulePath: string = DOMAIN_EVENTS_MODULE): string {
  return `${JSON.stringify({ events: parseDomainEvents(source, modulePath) }, null, 2)}\n`;
}

async function listDomainEvents(root: string): Promise<readonly IDomainEventExport[]> {
  return parseDomainEvents(await Deno.readTextFile(join(root, DOMAIN_EVENTS_MODULE)));
}

async function writeDomainEventsExport(root: string, target: string): Promise<void> {
  const events = await listDomainEvents(root);
  await Deno.mkdir(dirname(target), { recursive: true });
  const temporary = `${target}.${crypto.randomUUID()}.tmp`;
  await Deno.writeTextFile(temporary, `${JSON.stringify({ events }, null, 2)}\n`);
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
    await writeDomainEventsExport(snapshot, target);
    console.log(`✅ ${target}`);
    return 0;
  } finally {
    if (owned) await Deno.remove(snapshot, { recursive: true }).catch(() => {});
  }
}

if (import.meta.main) Deno.exit(await main(Deno.args));
