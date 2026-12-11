#!/usr/bin/env -S deno run -A
/**
 * @module GoPortRequestToPlanReference
 * @path scripts/go_port/request_to_plan_reference.ts
 * @description Records the request-to-plan reference cases for the Go differential fixtures. The cases are
 * collected inside a verified clone of the frozen a956e0c8a checkout, its submodule pins and its lockfile, never
 * from the live checkout. This host module imports no TypeScript source that it records.
 * @architectural-layer Tooling
 * Usage: deno run -A scripts/go_port/request_to_plan_reference.ts [--snapshot=<dir>] [--target=<dir>]
 */
import { fromFileUrl } from "@std/path";
import { prepareCompatibleChatSnapshot } from "./compatible_chat_reference.ts";
import { type IL0ReferenceRecorder, recordL0ReferenceFromArgs, writeL0Reference } from "./l0_reference_files.ts";

/** The request-to-plan fixture files that this recorder owns. */
export const REQUEST_TO_PLAN_GROUPS: readonly string[] = [
  "request_file.json",
  "planning_prompt.json",
  "plan_parse.json",
  "plan_render.json",
];

const RECORDER: IL0ReferenceRecorder = {
  collector: fromFileUrl(new URL("./request_to_plan_collect.ts", import.meta.url)),
  groups: REQUEST_TO_PLAN_GROUPS,
  scratchPrefix: "request-to-plan-collect-",
};

/** Clones the frozen reference, its submodule pins and its lockfile into snapshot. */
export async function prepareRequestToPlanSnapshot(snapshot: string): Promise<void> {
  await prepareCompatibleChatSnapshot(snapshot);
}

/** Verifies snapshot, collects every group inside it and writes the files and their digests into target.
 *  A different checkout, submodule pin or lockfile is refused before collection and before target is touched. */
export async function writeRequestToPlanReference(snapshot: string, target: string): Promise<void> {
  await writeL0Reference(snapshot, target, RECORDER);
}

if (import.meta.main) await recordL0ReferenceFromArgs(Deno.args, RECORDER);
