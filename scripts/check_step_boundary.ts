#!/usr/bin/env -S deno run -A
/**
 * @module CheckStepBoundary
 * @path scripts/check_step_boundary.ts
 * @description Mechanically verifies a completed plan step boundary before the next step starts:
 *   zero open checkboxes, evidence paths on checked items, topological depends_on ordering,
 *   and optional clean worktree verification across parent, exaix-dev-docs, and exaix-go.
 * Usage:
 *   deno run -A scripts/check_step_boundary.ts --plan <path> --step <N> [--check-clean] [--cwd <dir>] [--allow-non-topological]
 * @architectural-layer Script
 * @dependencies [@std/yaml, scripts/plan_git.ts]
 */

import { parse as parseYaml } from "@std/yaml";
import { isNumber, isObjectValue } from "./go_port/value_guards.ts";
import { readGit } from "./plan_git.ts";

/** Options for verifying a completed plan step boundary. */
export interface IStepBoundaryOptions {
  planPath: string;
  step: number;
  checkClean?: boolean;
  cwd?: string;
  allowNonTopological?: boolean;
}

/** Verification outcome for a single plan step boundary. */
export interface IStepBoundaryResult {
  ok: boolean;
  step: number;
  checkedCount: number;
  deferredCount: number;
  openCount: number;
  errors: string[];
}

const STEP_HEADING_RE = /^#{2,3}\s+Step\s+(\d+)\b/m;
const OPEN_CHECKBOX_RE = /^\s*-\s+\[\s\]\s+/;
const CHECKED_ITEM_RE = /^\s*-\s+✅\s+/;
const DEFERRED_ITEM_RE = /^\s*-\s+⚠️\s+deferred\b/;
const EVIDENCE_ARROW_RE = /→\s+`[^`]+`/;
const YAML_FENCE_START = "```yaml";
const YAML_FENCE_END = "```";
const MANIFEST_MARKER = "# step-manifest";
const WORKTREE_SUBMODULES = ["exaix-dev-docs", "exaix-go"] as const;

/** Extract the markdown body belonging to `### Step <step>` (or `## Step <step>`). */
function extractStepSection(content: string, step: number): string | null {
  const lines = content.split(/\r?\n/);
  let start = -1;
  let end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(STEP_HEADING_RE);
    if (match) {
      const num = Number.parseInt(match[1], 10);
      if (num === step && start === -1) {
        start = i;
        continue;
      }
      if (start !== -1) {
        end = i;
        break;
      }
    } else if (start !== -1 && /^##\s+/.test(lines[i])) {
      end = i;
      break;
    }
  }
  if (start === -1) return null;
  return lines.slice(start, end).join("\n");
}

interface IParsedManifest {
  depends_on?: ReadonlyArray<number | string>;
}

/** Parse depends_on numbers from the step-manifest YAML block inside a step section. */
function parseDependsOn(section: string): number[] | null {
  const lines = section.split(/\r?\n/);
  let inFence = false;
  let block: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!inFence && trimmed === YAML_FENCE_START) {
      inFence = true;
      block = [];
      continue;
    }
    if (inFence && trimmed === YAML_FENCE_END) {
      inFence = false;
      const raw = block.join("\n");
      if (raw.includes(MANIFEST_MARKER)) {
        const parsed = parseYaml(raw);
        if (isObjectValue(parsed) && "depends_on" in parsed) {
          const deps = (parsed as IParsedManifest).depends_on;
          if (Array.isArray(deps)) {
            return deps.filter(isNumber);
          }
        }
        return [];
      }
      continue;
    }
    if (inFence) block.push(line);
  }
  return null;
}

async function checkRepoClean(cwd: string): Promise<string[]> {
  const errors: string[] = [];
  const repos = [cwd, ...WORKTREE_SUBMODULES.map((sub) => `${cwd}/${sub}`)];
  for (const repo of repos) {
    try {
      const status = await readGit(["status", "--porcelain"], repo);
      if (status.trim().length > 0) {
        errors.push(`Worktree not clean in ${repo}`);
      }
    } catch {
      // Skip uninitialized submodule directories if absent in synthetic test trees.
    }
  }
  return errors;
}

/** Verify completion markers, evidence paths, topological depends_on, and optional clean worktree. */
export async function checkStepBoundary(options: IStepBoundaryOptions): Promise<IStepBoundaryResult> {
  const errors: string[] = [];
  let checkedCount = 0;
  let deferredCount = 0;
  let openCount = 0;

  const content = await Deno.readTextFile(options.planPath);
  const section = extractStepSection(content, options.step);
  if (section === null) {
    return {
      ok: false,
      step: options.step,
      checkedCount,
      deferredCount,
      openCount,
      errors: [`Step ${options.step} not found in ${options.planPath}`],
    };
  }

  for (const line of section.split(/\r?\n/)) {
    if (OPEN_CHECKBOX_RE.test(line)) {
      openCount++;
      errors.push(`Step ${options.step} has open checkbox: ${line.trim()}`);
    } else if (CHECKED_ITEM_RE.test(line)) {
      checkedCount++;
      if (!EVIDENCE_ARROW_RE.test(line)) {
        errors.push(`Step ${options.step} checked item missing evidence path: ${line.trim()}`);
      }
    } else if (DEFERRED_ITEM_RE.test(line)) {
      deferredCount++;
      if (!EVIDENCE_ARROW_RE.test(line)) {
        errors.push(`Step ${options.step} deferred item missing ledger token: ${line.trim()}`);
      }
    }
  }

  const deps = parseDependsOn(section);
  if (deps !== null && !options.allowNonTopological) {
    for (const dep of deps) {
      if (dep >= options.step) {
        errors.push(`Step ${options.step} has non-topological depends_on entry: ${dep}`);
      }
    }
  }

  if (options.checkClean) {
    const cleanErrors = await checkRepoClean(options.cwd ?? Deno.cwd());
    errors.push(...cleanErrors);
  }

  return {
    ok: errors.length === 0,
    step: options.step,
    checkedCount,
    deferredCount,
    openCount,
    errors,
  };
}

function parseCliArgs(args: string[]): IStepBoundaryOptions {
  let planPath = "";
  let step = NaN;
  let checkClean = false;
  let cwd: string | undefined;
  let allowNonTopological = false;

  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case "--plan":
        planPath = args[++i] ?? "";
        break;
      case "--step":
        step = Number.parseInt(args[++i] ?? "", 10);
        break;
      case "--check-clean":
        checkClean = true;
        break;
      case "--cwd":
        cwd = args[++i];
        break;
      case "--allow-non-topological":
        allowNonTopological = true;
        break;
      default:
        throw new Error(`Unknown argument: ${args[i]}`);
    }
  }
  if (!planPath || Number.isNaN(step) || step < 1) {
    throw new Error(
      "Usage: check_step_boundary.ts --plan <path> --step <N> [--check-clean] [--cwd <dir>] [--allow-non-topological]",
    );
  }
  return { planPath, step, checkClean, cwd, allowNonTopological };
}

if (import.meta.main) {
  try {
    const opts = parseCliArgs(Deno.args);
    const result = await checkStepBoundary(opts);
    if (!result.ok) {
      for (const err of result.errors) {
        console.error(`FAIL: ${err}`);
      }
      Deno.exit(1);
    }
    console.log(
      `step ${result.step}: ok (${result.checkedCount} checked, ${result.deferredCount} deferred, 0 open)`,
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    Deno.exit(1);
  }
}
