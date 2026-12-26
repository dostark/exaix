#!/usr/bin/env -S deno run -A
/**
 * @module GoPortPlanningToolsReference
 * @path scripts/go_port/planning_tools_reference.ts
 * @description Records the planning-tools reference fixtures inside a verified frozen a956e0c8a snapshot.
 * @architectural-layer Tooling
 * Usage: deno run -A scripts/go_port/planning_tools_reference.ts [--snapshot=<dir>] [--target=<dir>]
 */
import { fromFileUrl } from "@std/path";
import { prepareCompatibleChatSnapshot } from "./compatible_chat_reference.ts";
import { type IL0ReferenceRecorder, recordL0ReferenceFromArgs, writeL0Reference } from "./l0_reference_files.ts";

/** The planning-tools fixture files that this recorder owns.
 *  The Go repository keeps read_tools.json in internal/broker/testdata, so move that file after a new record. */
export const PLANNING_TOOLS_GROUPS: readonly string[] = [
  "planning_tools.json",
  "planning_loop.json",
  "compatible_chat_tools.json",
  "read_tools.json",
  "skill_match.json",
  "request_analysis.json",
];

const RECORDER: IL0ReferenceRecorder = {
  collector: fromFileUrl(new URL("./planning_tools_collect.ts", import.meta.url)),
  groups: PLANNING_TOOLS_GROUPS,
  scratchPrefix: "planning-tools-collect-",
  permissions: ["--allow-run=grep"],
};

/** Clones the frozen reference, its submodule pins and its lockfile into snapshot. */
export async function preparePlanningToolsSnapshot(snapshot: string): Promise<void> {
  await prepareCompatibleChatSnapshot(snapshot);
}

/** Verifies snapshot, collects every planning-tools group inside it and writes the files and digests into target. */
export async function writePlanningToolsReference(snapshot: string, target: string): Promise<void> {
  await writeL0Reference(snapshot, target, RECORDER);
}

if (import.meta.main) await recordL0ReferenceFromArgs(Deno.args, RECORDER);
