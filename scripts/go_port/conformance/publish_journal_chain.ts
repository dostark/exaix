#!/usr/bin/env -S deno run -A
/**
 * @module GoPortPublishJournalChain
 * @path scripts/go_port/conformance/publish_journal_chain.ts
 * @description Records the pinned chain cases against a verified snapshot and publishes the first journal-chain generation.
 * Usage: deno run -A scripts/go_port/conformance/publish_journal_chain.ts [--snapshot=<dir>] [--target=<dir>]
 */
import { dirname, join, resolve } from "@std/path";
import type { Opt, Reason } from "@exaix/core/types";
import { argValue } from "./../cli_args.ts";
import {
  type IRecordedJournalChainCase,
  JOURNAL_CHAIN_CASE_IDS,
  JOURNAL_CHAIN_SCHEMA,
  pinnedChainRunner,
  pinnedJournalRunner,
  recordJournalChainCases,
} from "./../core_l1_journal_reference.ts";
import { assertTargetAllowed, cloneSnapshot } from "./../preserve_snapshot.ts";
import {
  type ICaseResultV2,
  type ICaseV2,
  type ISnapshotManifest,
  type ISuiteDefinition,
  loadManifest,
  prepareGeneration,
  publishGeneration,
  verifySnapshot,
} from "./generate.ts";

const REPO_ROOT = resolve(join(import.meta.dirname ?? ".", "..", "..", ".."));
const TARGET = join(REPO_ROOT, "exaix-go", "testdata", "conformance", "journal-chain");
const SUITE = "journal-chain";
const SANDBOX_NAME = "phase-252-journal-chain";

function fail(message: string): never {
  throw new Error(`journal-chain publication: ${message}`);
}

function assertCaseSet(recorded: readonly IRecordedJournalChainCase[]): void {
  const ids = recorded.map((entry) => entry.id);
  if (ids.join(",") !== JOURNAL_CHAIN_CASE_IDS.join(",")) {
    fail(`the recorder returned the case set ${ids.join(", ")}`);
  }
}

async function publish(
  target: string,
  snapshot: string,
  manifest: ISnapshotManifest,
): Promise<{ digest: string; ids: string[] }> {
  const recorded = await recordJournalChainCases(snapshot, pinnedJournalRunner, pinnedChainRunner);
  assertCaseSet(recorded);
  const cases: ICaseV2[] = recorded.map((entry) => ({
    id: entry.id,
    schema: JOURNAL_CHAIN_SCHEMA,
    input: { kind: "json", content: entry.input },
  }));
  const results: ICaseResultV2[] = recorded.map((entry) => ({
    id: entry.id,
    reference: { kind: "value", value: JSON.parse(entry.observation) },
  }));
  const definition: ISuiteDefinition = { version: 2, cases, evaluate: () => Promise.resolve(results) };
  const generation = await prepareGeneration(target, SUITE, results, manifest, { [SUITE]: definition });
  await publishGeneration(target, generation);
  return { digest: generation.digest, ids: recorded.map((entry) => entry.id) };
}

interface IVerifiedSnapshot {
  readonly path: string;
  readonly dispose: () => Promise<void>;
}

async function acquireSnapshot(given: Opt<string, Reason.OptionalInput>): Promise<IVerifiedSnapshot> {
  const manifest = await loadManifest();
  const path = given ? resolve(given) : join(dirname(REPO_ROOT), "exaix-sandboxes", SANDBOX_NAME, crypto.randomUUID());
  if (!given) {
    await assertTargetAllowed(REPO_ROOT, path);
    await Deno.mkdir(dirname(path), { recursive: true });
    await cloneSnapshot(manifest, path, REPO_ROOT);
  }
  const dispose = async () => {
    if (!given) await Deno.remove(path, { recursive: true }).catch(() => {});
  };
  const errors = await verifySnapshot(path, manifest);
  if (errors.length > 0) {
    await dispose();
    throw new Error(errors.join("; "));
  }
  return { path, dispose };
}

async function main(args: readonly string[]): Promise<number> {
  const target = resolve(argValue(args, "target") ?? TARGET);
  const manifest = await loadManifest();
  const snapshot = await acquireSnapshot(argValue(args, "snapshot"));
  try {
    const published = await publish(target, snapshot.path, manifest);
    console.log(JSON.stringify({ suite: SUITE, generation: published.digest, cases: published.ids }, null, 2));
    return 0;
  } finally {
    await snapshot.dispose();
  }
}

if (import.meta.main) Deno.exit(await main(Deno.args));
