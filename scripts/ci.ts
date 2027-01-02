#!/usr/bin/env -S deno run -A
/**
 * @module CI
 * @path scripts/ci.ts
 * @description Shared pipeline orchestrator for local runs and some CI jobs. It runs static
 *   checks, tests, and builds. Coverage runs only through its explicit command.
 *   The authoritative CI definition is `.github/workflows/*.yml`.
 *   This script provides reusable commands.
 *
 * Usage:
 *   deno run -A scripts/ci.ts [command]
 *
 * Commands:
 *   check      Run all static analysis (formatter, lint, style, placement, docs)
 *   test       Run standard unit and integration tests
 *   coverage   Run tests with coverage tracking and threshold enforcement
 *   build      Compile standalone binaries for multiple platforms
 *   all        Execute the standard pipeline (check -> test -> build)
 *   scenarios  Run the full E2E scenario-framework validation
 */
import { Command } from "@cliffy/command";
import { EDITION_ENTERPRISE, EDITION_SOLO, EDITION_TEAM } from "@exaix/core";
import { join, resolve } from "@std/path";
import { changedPaths, planChangedCheck } from "./scoped_gates.ts";

/**
 * Global dry-run state
 */
let isDryRun = false;

/**
 * Runner helper to execute a command and return promise
 */
async function run(
  cmd: string[],
  description: string,
  options: { env?: Record<string, string>; cwd?: string } = {},
): Promise<boolean> {
  console.log(`\n⏳ Starting: ${description}...${isDryRun ? " (DRY RUN)" : ""}`);

  if (isDryRun) {
    console.log(`   [DRY RUN] Would execute: ${cmd.join(" ")}`);
    return true;
  }

  const start = Date.now();
  const command = new Deno.Command(cmd[0], {
    args: cmd.slice(1),
    stdout: "inherit",
    stderr: "inherit",
    env: options.env,
    cwd: options.cwd,
  });

  const { code } = await command.output();
  const duration = Date.now() - start;

  if (code === 0) {
    console.log(`✅ Completed: ${description} in ${duration}ms`);
    return true;
  } else {
    console.error(`❌ Failed: ${description} (Exit code: ${code})`);
    return false;
  }
}

async function runParallel(tasks: Array<{ cmd: string[]; desc: string }>): Promise<boolean> {
  const results = await Promise.all(tasks.map((t) => run(t.cmd, t.desc)));
  return results.every((r) => r === true);
}

/** Downloads the SQLite plug library serially so parallel gates cannot truncate it. */
async function prewarmPlugCache(): Promise<void> {
  await run(["deno", "task", "check:tool-catalog-parity"], "SQLite Plug Cache Prewarm");
}

// The full static-analysis gate list, kept as ONE shared source so `checkCommand` and
// `allCommand` cannot silently drift from each other or from the real pre-commit hook
// (`scripts/setup_hooks.ts`) — see `tests/scripts/ci_wiring_test.ts` for the parity regression tests.
const STATIC_CHECK_TASKS: Array<{ cmd: string[]; desc: string }> = [
  { cmd: ["deno", "task", "fmt:check"], desc: "Formatting Check" },
  { cmd: ["deno", "task", "lint"], desc: "Linting" },
  { cmd: ["deno", "task", "check:style"], desc: "Style/Boundary Validation" },
  { cmd: ["deno", "task", "check:edition-graph"], desc: "Edition-Leak Graph Gate (deno-info double-check)" },
  { cmd: ["deno", "task", "check:test-placement"], desc: "Test Placement Validation" },
  { cmd: ["deno", "task", "check:magic"], desc: "Magic Value Gate" },
  { cmd: ["deno", "task", "check:runtime-artifacts"], desc: "Runtime Artifact Guard" },
  { cmd: ["deno", "task", "check:scenario-declarative", "--", "--fail"], desc: "Scenario Declarative-Purity Check" },
  { cmd: ["deno", "task", "check:complexity"], desc: "Code Complexity Gate" },
  { cmd: ["deno", "task", "check:arch"], desc: "Architecture Validation" },
  { cmd: ["deno", "task", "check:cycles:gate"], desc: "Import Cycle Baseline Gate" },
  { cmd: ["deno", "task", "check:unused-exports:fail"], desc: "Unused Exports Gate" },
  { cmd: ["deno", "task", "check:unused-exports:parity:strict"], desc: "Unused Exports Parity Gate" },
  { cmd: ["deno", "task", "check:unused-files:fail"], desc: "Unused Files Gate" },
  { cmd: ["deno", "task", "docs-agent-validate"], desc: "Agent-Native Documentation Nervous System Check" },
  { cmd: ["deno", "task", "docs-bench"], desc: "Hallucination Benchmarks (Ground Truth)" },
  { cmd: ["deno", "task", "check:tool-result-parity"], desc: "Tool Result Parity Check" },
  { cmd: ["deno", "task", "check:tool-catalog-parity"], desc: "Tool Catalog Parity Check" },
  { cmd: ["deno", "task", "check:event-strings"], desc: "Inline Event String Check" },
  { cmd: ["deno", "task", "check:optional-params", "--fail"], desc: "Optional Param Usage Check" },
  {
    cmd: ["deno", "task", "check:optional-params:staged"],
    desc: "Bare-Optional Gate (staged files: ? / | undefined must use Opt)",
  },
  { cmd: ["deno", "task", "check:config-keys"], desc: "Config Key Uniqueness Gate" },
  { cmd: ["deno", "task", "check:security-test-naming"], desc: "Security Test Naming Gate" },
  { cmd: ["deno", "task", "check:skill-duplication"], desc: "Skill Instruction Duplication Gate" },
  { cmd: ["deno", "task", "check:skill-index"], desc: "Skill Folder Validity" },
  { cmd: ["deno", "task", "check:blueprint-integrity"], desc: "Blueprint Catalog Integrity" },
  { cmd: ["deno", "task", "check:manifests"], desc: "Step Manifest Validity" },
  { cmd: ["deno", "task", "check:hardcoded-models"], desc: "Hardcoded Model CI Gate" },
  { cmd: ["deno", "task", "check:md-path:staged"], desc: "Stale Markdown Path Check" },
  { cmd: ["deno", "task", "check:doc-section-refs:staged"], desc: "Doc Section-Reference Check" },
  { cmd: ["deno", "task", "check:ste100-comments:staged"], desc: "Comment STE Ratchet (staged TS/TSX)" },
  { cmd: ["deno", "task", "check:agent-docs-integrity"], desc: "Agent Docs Integrity Check" },
  { cmd: ["deno", "task", "check:qwen-skills-sync"], desc: "Qwen Skills Sync Check" },
  { cmd: ["deno", "task", "check:skill-ephemera"], desc: "Skill Ephemera Check" },
  { cmd: ["deno", "task", "check:event-coverage:staged:visible"], desc: "Event Coverage Visibility Check" },
  { cmd: ["deno", "task", "check"], desc: "Type Checking" },
];

/** Runs the file-scoped gates when only Go-port tooling changed. Returns false when the whole tree must run. */
async function runChangedCheck(): Promise<boolean | undefined> {
  const goPortTests: string[] = [];
  for await (const entry of Deno.readDir("tests/scripts")) {
    if (/^go_port_.*_test\.ts$/.test(entry.name)) goPortTests.push(`tests/scripts/${entry.name}`);
  }
  const plan = planChangedCheck(await changedPaths(), goPortTests.sort());
  if (plan.kind === "empty") {
    console.log("✅ No changed files; nothing to check.");
    return true;
  }
  if (plan.kind === "full") {
    console.log("ℹ️ The change reaches beyond Go-port tooling; running the whole-tree check.");
    return undefined;
  }
  console.log("🔧 Go-port tooling only: running the file-scoped gates. Stage the files for the :staged checks.");
  return await runParallel(plan.gates.map((gate) => ({ cmd: [...gate.cmd], desc: gate.desc })));
}

const checkCommand = new Command()
  .description("Run static analysis checks (fmt, lint, type-check)")
  .option("--changed", "Run only the file-scoped gates when the change touches Go-port tooling alone", {
    default: false,
  })
  .action(async (options) => {
    if (options.changed) {
      const scoped = await runChangedCheck();
      if (scoped !== undefined) Deno.exit(scoped ? 0 : 1);
    }
    await prewarmPlugCache();
    const success = await runParallel(STATIC_CHECK_TASKS);

    const docsSuccess = await run(["deno", "task", "check:docs"], "Docs Drift Check");
    if (!docsSuccess) {
      console.warn(
        "⚠️ Docs Drift Check failed. The CI pipeline will continue, but please regenerate .copilot/manifest.json and commit the updated file.",
      );
    }

    if (!success) Deno.exit(1);
  });

const testCommand = new Command()
  .description("Run tests")
  .option("--quick", "Skip slow integration tests")
  .option("--edition <edition:string>", "Edition to test: solo|team|enterprise")
  .action(async (options) => {
    if (options.quick) {
      console.log("ℹ️ Quick mode enabled (placeholder)");
    }

    const edition = options.edition as EditionType | undefined;
    const testTask = edition === EDITION_SOLO
      ? "test_all:solo"
      : edition === EDITION_TEAM
      ? "test_all:team"
      : edition === EDITION_ENTERPRISE
      ? "test_all:enterprise"
      : "test_all";

    const success = await runParallel([
      { cmd: ["deno", "task", testTask], desc: `Unit & Integration Tests [edition: ${edition ?? "all"}]` },
      { cmd: ["deno", "task", "test:security"], desc: "Security Regression Tests" },
    ]);
    if (!success) Deno.exit(1);
  });

type EditionType = typeof EDITION_SOLO | typeof EDITION_TEAM | typeof EDITION_ENTERPRISE;

const buildCommand = new Command()
  .description("Build binaries")
  .option("--targets <targets:string>", "Comma separated list of targets")
  .option("-c, --compile", "Compile the standalone binary", { default: false })
  .option("--edition <edition:string>", "Edition to build: solo|team|enterprise", { default: EDITION_SOLO })
  .action(async (options) => {
    const success = await generateBuilds({
      targets: options.targets?.split(","),
      compile: options.compile,
      edition: (options.edition ?? EDITION_SOLO) as EditionType,
    });
    if (!success) Deno.exit(1);
  });

interface BuildOptions {
  targets?: string[];
  compile?: boolean;
  edition?: EditionType;
}

async function generateBuilds(options: BuildOptions = {}): Promise<boolean> {
  const { targets, compile = true, edition = EDITION_SOLO } = options;
  const buildTargets = targets ?? [Deno.build.target];

  const VALID_EDITIONS = [EDITION_SOLO, EDITION_TEAM, EDITION_ENTERPRISE];
  if (!VALID_EDITIONS.includes(edition)) {
    console.error(`❌ Unknown edition: ${edition}. Use solo, team, or enterprise.`);
    return false;
  }

  if (!compile) {
    console.log(`\n🏗️  Starting Build Phase (Compilation skipped) [edition: ${edition}]`);
    return true;
  }

  const binDir = "dist/bin";
  await Deno.mkdir(binDir, { recursive: true });

  // Edition determines the entry point and binary name prefix. Solo excludes exaix-team/ +
  // exaix-enterprise; Team includes exaix-team/ but excludes exaix-enterprise. Enterprise's
  // entry lives in its own workspace (exaix-enterprise/deno.json), so its compile needs --config.
  const editionConfigs: Record<string, Array<{ entry: string; prefix: string; config?: string }>> = {
    [EDITION_SOLO]: [
      { entry: "apps/daemon/main.ts", prefix: "exaix" },
      { entry: "apps/exactl/main.ts", prefix: "exactl-solo" },
    ],
    [EDITION_TEAM]: [
      { entry: "apps/daemon/main.ts", prefix: "exaix-team" },
      { entry: "exaix-team/apps/exactl/main.ts", prefix: "exactl-team" },
    ],
    [EDITION_ENTERPRISE]: [{
      entry: "exaix-enterprise/apps/enterprise/main.ts",
      prefix: "exaix-enterprise",
      config: "exaix-enterprise/deno.json",
    }],
  };
  const configs = editionConfigs[edition];

  console.log(`\n🏗️  Starting Build Phase (Compiling) [edition: ${edition}] for: ${buildTargets.join(", ")}`);
  console.log(`   Entries: ${configs.map((config) => config.entry).join(", ")}`);

  const tasks = buildTargets.flatMap((target) =>
    configs.map((cfg) => {
      const isWin = target.includes("windows");
      const output = isWin ? `${binDir}/${cfg.prefix}-${target}.exe` : `${binDir}/${cfg.prefix}-${target}`;
      const buildArgs = [
        "deno",
        "compile",
        "--allow-all",
        ...(cfg.config ? ["--config", cfg.config] : []),
        "--target",
        target,
        "--output",
        output,
        cfg.entry,
      ];
      return {
        cmd: buildArgs,
        desc: `Compiling ${cfg.prefix} for ${target}`,
      };
    })
  );

  const success = await runParallel(tasks);
  if (!success) return false;

  // Validation
  if (!isDryRun) {
    console.log("\n🧪 Validating artifacts...");
    for (const target of buildTargets) {
      const isWin = target.includes("windows");
      const binDir = "dist/bin";
      for (const cfg of configs) {
        const output = isWin ? `${binDir}/${cfg.prefix}-${target}.exe` : `${binDir}/${cfg.prefix}-${target}`;
        try {
          const stats = await Deno.stat(output);
          const sizeMb = (stats.size / (1024 * 1024)).toFixed(2);
          console.log(`   ✅ ${output} (${sizeMb} MB)`);
          if (stats.size < 10 * 1024 * 1024) {
            console.error(`   ❌ Error: ${output} seems too small!`);
            return false;
          }
        } catch (_e) {
          console.error(`   ❌ Error: Artifact ${output} was not created.`);
          return false;
        }
      }
    }
  }

  return true;
}

async function verifyCoverage(edition: EditionType = EDITION_SOLO): Promise<boolean> {
  const editionLabel = `[edition: ${edition}]`;
  console.log(`\n⏳ Starting: Coverage Verification...${isDryRun ? ` (DRY RUN) ${editionLabel}` : ` ${editionLabel}`}`);

  const COVERAGE_DIR = "coverage";
  const COVERAGE_INCLUDE_PATTERN = "^file://.*/(src|packages)/";
  const COVERAGE_EXCLUDE_PATTERN = "(^file:///tmp/|test\\.(ts|js)$)";
  const COVERAGE_WARNING_PATTERNS: RegExp[] = [
    /Failed to fetch "file:\/\/\/tmp\//,
    /Failed to create output file:/,
    /Before generating coverage report, run `deno test --coverage`/,
  ];
  const LINE_THRESHOLD = 60.0;
  const BRANCH_THRESHOLD = 50.0;

  const stripAnsi = (text: string): string => {
    const esc = String.fromCharCode(27);
    const ansiRegex = new RegExp(`${esc}\\[[0-9;]*m`, "g");
    return text.replace(ansiRegex, "");
  };

  const filterCoverageWarnings = (stderrText: string): string => {
    return stderrText
      .split("\n")
      .map((line) => line.trimEnd())
      .filter((line) => line.trim().length > 0)
      .filter((line) => !COVERAGE_WARNING_PATTERNS.some((pattern) => pattern.test(line)))
      .join("\n");
  };

  const parseCoverageTable = (output: string): Array<{ file: string; branch: number; line: number }> => {
    const rows: Array<{ file: string; branch: number; line: number }> = [];
    const normalized = stripAnsi(output);

    for (const rawLine of normalized.split("\n")) {
      const line = rawLine.trimEnd();
      if (!line.startsWith("|")) continue;
      if (line.includes("----")) continue;
      if (line.startsWith("| File")) continue;

      const match = line.match(
        /^\|\s*(.+?)\s*\|\s*([0-9]+(?:\.[0-9]+)?)\s*\|\s*([0-9]+(?:\.[0-9]+)?)\s*\|?$/,
      );
      if (!match) continue;

      const file = match[1];
      const branch = Number(match[2]);
      const linePct = Number(match[3]);

      if (!Number.isFinite(branch) || !Number.isFinite(linePct)) continue;
      rows.push({ file, branch, line: linePct });
    }

    return rows;
  };

  // 1. Run tests with coverage
  if (isDryRun) {
    console.log("   [DRY RUN] Would run tests with coverage enabled");
  } else {
    console.log("\n⏳ Starting: Running tests with coverage...");
    try {
      await Deno.remove(COVERAGE_DIR, { recursive: true });
    } catch (_error) {
      // Ignore missing directory.
    }
    await Deno.mkdir(COVERAGE_DIR, { recursive: true });

    const testStart = Date.now();
    const testPaths = edition === EDITION_SOLO
      ? ["tests/", "packages/", "apps/"]
      : ["tests/", "packages/", "exaix-team/", "apps/"];
    const testCmd = new Deno.Command("deno", {
      args: ["test", "--allow-all", `--coverage=${COVERAGE_DIR}`, ...testPaths],
      stdout: "inherit",
      stderr: "piped",
    });
    const testResult = await testCmd.output();
    const testDuration = Date.now() - testStart;
    const filteredTestStderr = filterCoverageWarnings(new TextDecoder().decode(testResult.stderr));
    if (filteredTestStderr) {
      console.error(filteredTestStderr);
    }

    if (testResult.code !== 0) {
      console.error(`❌ Failed: Running tests with coverage (Exit code: ${testResult.code})`);
      return false;
    }

    console.log(`✅ Completed: Running tests with coverage in ${testDuration}ms`);
  }

  // 2. Generate report and parse
  if (isDryRun) {
    console.log("   [DRY RUN] Would analyze coverage from coverage/ directory");
    return true;
  }

  console.log("   Analyzing coverage...");
  const covCmd = new Deno.Command("deno", {
    args: [
      "coverage",
      `${COVERAGE_DIR}/`,
      `--include=${COVERAGE_INCLUDE_PATTERN}`,
      `--exclude=${COVERAGE_EXCLUDE_PATTERN}`,
    ],
    stdout: "piped",
    stderr: "piped",
    env: { NO_COLOR: "1" },
  });
  const covOutput = await covCmd.output();
  const outputText = new TextDecoder().decode(covOutput.stdout);
  const stderrText = new TextDecoder().decode(covOutput.stderr);

  const relevantStderr = filterCoverageWarnings(stderrText);

  if (covOutput.code !== 0) {
    if (relevantStderr.length > 0) {
      console.error(relevantStderr);
      return false;
    }
    console.warn("⚠️ Warning: Coverage report included ephemeral file URLs (ignored). ");
  }

  if (outputText.trim().length > 0) {
    console.log(outputText);
  }

  // 3. Parse total coverage
  const rows = parseCoverageTable(outputText);
  const totalRow = rows.find((row) => row.file === "All files");
  if (totalRow) {
    console.log(`\n📊 Total Coverage: Lines: ${totalRow.line}%, Branch: ${totalRow.branch}%`);

    if (totalRow.line < LINE_THRESHOLD || totalRow.branch < BRANCH_THRESHOLD) {
      console.error(
        `❌ Failed: Coverage below threshold! (Target: L:${LINE_THRESHOLD}%, B:${BRANCH_THRESHOLD}%)`,
      );
      return false;
    }
    console.log("✅ Coverage is above thresholds.");
  } else {
    console.warn("⚠️ Warning: Could not parse total coverage summary.");
  }

  console.log("✅ Completed: Coverage Verification");
  return true;
}

const coverageCommand = new Command()
  .description("Run coverage checks")
  .option("--edition <edition:string>", "Edition to check coverage for: solo|team|enterprise", {
    default: EDITION_SOLO,
  })
  .action(async (options) => {
    if (!await verifyCoverage((options.edition ?? EDITION_SOLO) as EditionType)) Deno.exit(1);
  });

const allCommand = new Command()
  .description("Run static checks, tests, and builds")
  .option("--edition <edition:string>", "Edition to build: solo|team|enterprise", { default: EDITION_SOLO })
  .option(
    "--skip-tests",
    "Skip Phase 2 (Testing) for a local check+build pass. Coverage requires the explicit coverage command.",
    { default: false },
  )
  .action(async (options) => {
    const edition = (options.edition ?? EDITION_SOLO) as EditionType;
    console.log(`🚀 Starting Full CI Pipeline [edition: ${edition}]`);
    const start = Date.now();

    // 1. Checks (Parallel)
    console.log("\n--- Phase 1: Static Checks ---");
    await prewarmPlugCache();
    if (
      !await runParallel(STATIC_CHECK_TASKS)
    ) Deno.exit(1);

    const docsSuccess = await run(["deno", "task", "check:docs"], "Docs Drift Check");
    if (!docsSuccess) {
      console.warn(
        "⚠️ Docs Drift Check failed. The CI pipeline will continue, but please regenerate .copilot/manifest.json and commit the updated file.",
      );
    }

    if (options.skipTests) {
      console.log("\n⏭️  Skipping Phase 2 (Testing) — --skip-tests was passed.");
    } else {
      // 2. Tests (Parallel) — edition-scoped
      console.log(`\n--- Phase 2: Testing [edition: ${edition}] ---`);
      const testTask = edition === EDITION_SOLO
        ? "test_all:solo"
        : edition === EDITION_TEAM
        ? "test_all:team"
        : edition === EDITION_ENTERPRISE
        ? "test_all:enterprise"
        : "test_all";
      if (
        !await runParallel([
          { cmd: ["deno", "task", testTask], desc: `Unit & Integration Tests [edition: ${edition}]` },
          { cmd: ["deno", "task", "test:security"], desc: "Security Regression Tests" },
        ])
      ) Deno.exit(1);
    }

    // 3. Build
    console.log("\n--- Phase 3: Build ---");
    if (!await generateBuilds({ compile: true, edition })) Deno.exit(1);

    console.log(`\n🎉 CI Pipeline Completed Successfully in ${Date.now() - start}ms`);
  });

// Fix unused named imports identified by `deno lint` (rule: no-unused-vars): run
// `deno lint --json`, collect every `no-unused-vars` diagnostic on an import line, then
// remove the unused name(s) from the import statement(s) (optionally running `deno fmt` after).
async function fixUnusedImports(paths: string[], fmt: boolean): Promise<boolean> {
  console.log(`\n⏳ Scanning for unused imports in: ${paths.join(", ")}...`);

  // 1. Run deno lint --json
  const lintCmd = new Deno.Command("deno", {
    args: ["lint", "--json", ...paths],
    stdout: "piped",
    stderr: "piped",
  });
  const lintResult = await lintCmd.output();
  const rawJson = new TextDecoder().decode(lintResult.stdout) ||
    new TextDecoder().decode(lintResult.stderr);

  interface LintDiagnostic {
    filename: string;
    range: { start: { line: number; col: number } };
    message: string;
    code: string;
  }
  interface LintOutput {
    diagnostics: LintDiagnostic[];
  }

  let lintOutput: LintOutput;
  try {
    lintOutput = JSON.parse(rawJson) as LintOutput;
  } catch {
    console.error("❌ Failed to parse deno lint --json output");
    return false;
  }

  // 2. Collect unused names per file (only no-unused-vars on import lines)
  const unusedByFile = new Map<string, Set<string>>();
  for (const diag of lintOutput.diagnostics) {
    if (diag.code !== "no-unused-vars") continue;
    const match = diag.message.match(/^`([^`]+)` is never used$/);
    if (!match) continue;
    const name = match[1];
    // Normalise the file path (strip file:// prefix if present)
    const filepath = diag.filename.replace(/^file:\/\//, "");
    if (!unusedByFile.has(filepath)) unusedByFile.set(filepath, new Set());
    unusedByFile.get(filepath)!.add(name);
  }

  if (unusedByFile.size === 0) {
    console.log("✅ No unused imports found.");
    return true;
  }

  console.log(`   Found unused imports in ${unusedByFile.size} file(s).`);

  // 3. Patch each file
  let fixed = 0;
  for (const [filepath, names] of unusedByFile) {
    let source: string;
    try {
      source = await Deno.readTextFile(filepath);
    } catch {
      console.warn(`   ⚠️  Could not read ${filepath} — skipping`);
      continue;
    }

    let modified = source;
    for (const name of names) {
      // Remove the name only when it is inside an import { ... } statement.
      // A sole `{ Name }` drops the whole statement, when nothing else is imported from that module.

      // Pattern A: `Name,` at word boundary (accounts for leading spaces)
      modified = modified.replace(new RegExp(`\\b${name}\\s*,\\s*`, "g"), "");
      // Pattern B: `,\\s*Name` at word boundary
      modified = modified.replace(new RegExp(`,\\s*${name}\\b`, "g"), "");
    }

    // Clean up empty import braces: `import { } from "...";`
    modified = modified.replace(/^import\s*\{\s*\}\s*from\s*["'][^"']+["'];?\s*\n?/gm, "");

    if (modified === source) {
      console.log(`   ⚠️  No textual change in ${filepath} (import may span multiple lines)`);
      continue;
    }

    if (isDryRun) {
      console.log(`   [DRY RUN] Would fix: ${filepath} (remove: ${[...names].join(", ")})`);
    } else {
      await Deno.writeTextFile(filepath, modified);
      console.log(`   ✅ Fixed: ${filepath} (removed: ${[...names].join(", ")})`);
      fixed++;
    }
  }

  // 4. Optionally format changed files
  if (fmt && fixed > 0 && !isDryRun) {
    console.log(`\n⏳ Running deno fmt on ${fixed} changed file(s)...`);
    const changedFiles = [...unusedByFile.keys()];
    const fmtCmd = new Deno.Command("deno", {
      args: ["fmt", ...changedFiles],
      stdout: "inherit",
      stderr: "inherit",
    });
    const fmtResult = await fmtCmd.output();
    if (fmtResult.code !== 0) {
      console.warn("   ⚠️  deno fmt exited with non-zero code (non-fatal)");
    }
  }

  console.log(`\n✅ Fixed unused imports in ${isDryRun ? 0 : fixed} file(s).`);
  return true;
}

const fixCommand = new Command()
  .description("Fix unused named imports reported by deno lint (no-unused-vars)")
  .option(
    "--paths <paths:string>",
    "Comma-separated list of paths to scan (default: src,tests,scripts,Blueprints)",
    { default: "src,tests,scripts,Blueprints" },
  )
  .option("--fmt", "Run deno fmt on changed files after fixing", { default: true })
  .action(async (options) => {
    const paths = options.paths.split(",").map((p: string) => p.trim());
    if (!await fixUnusedImports(paths, options.fmt)) Deno.exit(1);
  });

const scenariosCommand = new Command()
  .description("Run scenario framework validation (deploy sandbox + run integration packs)")
  .option("-p, --profile <profile:string>", "Scenario profile to run", { default: "ci-smoke" })
  .option("--workspace <path:string>", "Optional workspace override")
  .action(async (options) => {
    // 1. Prepare temp directories
    const tempDir = await Deno.makeTempDir({ prefix: "exa-ci-scenario-" });
    const frameworkDest = join(tempDir, "framework");
    const workspaceDest = options.workspace ?? join(tempDir, "workspace");
    const outputDest = join(tempDir, "output");

    await Deno.mkdir(frameworkDest, { recursive: true });
    if (!options.workspace) {
      await Deno.mkdir(workspaceDest, { recursive: true });
    }
    await Deno.mkdir(outputDest, { recursive: true });

    const binDir = join(tempDir, "bin");
    await Deno.mkdir(binDir, { recursive: true });

    console.log(`📂 Prepared temp directory: ${tempDir}`);

    const exactlPath = resolve("apps/exactl/main.ts");
    const shimPath = join(binDir, "exactl");
    const shimContent = `#!/bin/bash\ndeno run -A "${exactlPath}" "$@"\n`;
    await Deno.writeTextFile(shimPath, shimContent);
    await Deno.chmod(shimPath, 0o755);

    // 2. Initialize Workspace for exactl with a minimal config
    try {
      const minimalConfig = `
[system]
root = "${workspaceDest.replace(/\\/g, "/")}"
log_level = "info"

[agent_flows]
# Required for some scenarios
blueprints_path = "${join(resolve("tests/scenario_framework"), "Blueprints").replace(/\\/g, "/")}"

[ai]
provider = "mock"
model = "test"

[ai.mock]
strategy = "pattern"
`;
      await Deno.writeTextFile(join(workspaceDest, "exa.config.toml"), minimalConfig.trim());
      console.log("✅ Initialized minimal workspace config for CI");
    } catch (error) {
      console.error(`❌ Failed to create minimal config: ${error}`);
      Deno.exit(1);
    }

    // 3. Deploy Framework
    const deploySuccess = await run([
      "deno",
      "run",
      "-A",
      "tests/scenario_framework/scripts/deploy_cli.ts",
      "--destination",
      frameworkDest,
      "--workspace",
      workspaceDest,
      "--output",
      outputDest,
    ], "Deploying Framework");

    if (!deploySuccess) Deno.exit(1);

    // 4. Create dummy portals and mount them
    const samplePortalDir = "/tmp/portal-sample-app";
    try {
      await Deno.mkdir(samplePortalDir, { recursive: true });
      await Deno.mkdir(join(samplePortalDir, ".git"), { recursive: true });
      console.log(`✅ Created dummy portal at: ${samplePortalDir}`);
    } catch {
      // ignore
    }

    const configPath = join(workspaceDest, "exa.config.toml");
    const portalEnv = { ...Deno.env.toObject(), EXA_CONFIG_PATH: configPath };

    console.log("🗄️ Initializing database...");
    await run(
      [
        "deno",
        "run",
        "-A",
        "scripts/migrate_db.ts",
        "up",
      ],
      "Running Database Migrations",
      { env: portalEnv },
    );

    console.log("🔗 Mounting portals...");
    await run(
      [
        "deno",
        "run",
        "-A",
        exactlPath,
        "portal",
        "add",
        samplePortalDir,
        "portal-sample-app",
      ],
      "Mounting portal-sample-app",
      { env: portalEnv },
    );

    await run(
      [
        "deno",
        "run",
        "-A",
        exactlPath,
        "portal",
        "add",
        Deno.cwd(),
        "portal-exaix",
      ],
      "Mounting portal-exaix",
      { env: portalEnv },
    );

    // 5. Run Scenarios with Mock AI Provider
    const env = {
      ...Deno.env.toObject(),
      EXA_LLM_PROVIDER: "mock",
      EXA_LLM_STRATEGY: "pattern",
      EXA_CONFIG_PATH: configPath,
      // The deployed framework is outside the repo, so name the real repo root it reads.
      EXA_SCENARIO_REPO_ROOT: Deno.cwd(),
    };

    console.log(`🚀 Running scenarios with Mock AI Provider (Config: ${configPath})...`);
    const runStart = Date.now();
    const runnerPath = join(frameworkDest, "scenario_framework", "runner", "main.ts");

    const command = new Deno.Command("deno", {
      args: [
        "run",
        "-A",
        runnerPath,
        "--profile",
        options.profile,
        "--workspace",
        workspaceDest,
        "--output",
        outputDest,
      ],
      env: {
        ...env,
        EXA_BIN_PATH: binDir,
      },
      stdout: "inherit",
      stderr: "inherit",
    });

    const { code } = await command.output();
    const duration = Date.now() - runStart;

    if (code === 0) {
      console.log(`✅ Scenarios passed: ${options.profile} in ${duration}ms`);
    } else {
      console.error(`❌ Scenarios failed: ${options.profile} (Exit code: ${code})`);
      Deno.exit(1);
    }
  });

const evalCommand = new Command()
  .description("Run self-contained evaluation packs (no sandbox deploy needed)")
  .option("-t, --threshold <threshold:number>", "Minimum suite score to pass", { default: 0.5 })
  .option("--anthropic", "Include LLM-calling packs (requires ANTHROPIC_API_KEY)", { default: false })
  .action(async (options) => {
    console.log("🧪 Running self-contained evaluation packs...");
    const start = Date.now();

    const baseArgs = [
      "deno",
      "run",
      "-A",
      "apps/exactl/main.ts",
      "eval",
      "run",
    ];

    // Self-contained, mock-only packs that need no sandbox or provider credential.
    // Each name must match a real tests/scenario_framework/scenarios/<pack>/ directory.
    // A stale name selects zero scenarios and fails the job.
    const packs = ["smoke", "adversarial"];

    if (options.anthropic) {
      packs.push(
        "agent_flows",
        "dynamic_execution",
        "framework_test",
        "integration_e2e",
        "mcp_tools_extended",
        "smoke",
      );
    }

    for (const pack of packs) {
      baseArgs.push("--pack", pack);
    }
    baseArgs.push("--score-threshold", String(options.threshold));

    const desc = options.anthropic
      ? `Eval: all packs with Anthropic LLM (threshold: ${options.threshold})`
      : `Eval: ${packs.join(" + ")} (threshold: ${options.threshold})`;

    const success = await run(baseArgs, desc);

    const duration = Date.now() - start;
    if (success) {
      console.log(`✅ Eval passed (threshold: ${options.threshold}) in ${duration}ms`);
    } else {
      console.error(`❌ Eval failed (threshold: ${options.threshold})`);
      Deno.exit(1);
    }
  });

await new Command()
  .name("exa-ci")
  .version("0.1.0")
  .description("Exaix Unified CI Pipeline Pipeline")
  .option("--dry-run", "Show what would be executed without running commands", {
    global: true,
    action: () => {
      isDryRun = true;
    },
  })
  .command("check", checkCommand)
  .command("test", testCommand)
  .command("coverage", coverageCommand)
  .command("build", buildCommand)
  .command("all", allCommand)
  .command("fix", fixCommand)
  .command("scenarios", scenariosCommand)
  .command("eval", evalCommand)
  .parse(Deno.args);
