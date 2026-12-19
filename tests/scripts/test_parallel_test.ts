/**
 * @module TestParallelRunnerTest
 * @path tests/scripts/test_parallel_test.ts
 * @description Verifies reporter parsing for the custom parallel test runner.
 */

import {
  assert,
  assertArrayIncludes,
  assertEquals,
  assertMatch,
  assertStringIncludes,
  assertThrows,
} from "@std/assert";
import { TEST_CONTAINER_REPORTER_ENV } from "../../scripts/test_container_driver.ts";

import {
  buildContainerEnv,
  buildDenoTestArgs,
  compactDotReporterChunk,
  containerResultFailureBlock,
  containerResultToStats,
  createDotReporterState,
  DOT_REPORTER_LEGEND,
  flushDotReporterState,
  formatRunHeader,
  IsolationReason,
  killActiveChildGroups,
  needsPortalLintAssets,
  OFFLINE_LINT_POLICY_TEST_FILE,
  PARALLEL_IGNORE_PATHS,
  resolveContainerJobs,
  resolveReporter,
  resolveTestSerial,
  SEQUENTIAL_FILES,
  SEQUENTIAL_TESTS,
  SequentialTestSchema,
  stripContainerJobsArgs,
  stripReporterArgs,
  stripTestControlArgs,
  TEST_CONTAINER_JOBS_FLAG,
  TEST_SERIAL_FLAG,
} from "../../scripts/test_parallel.ts";
import {
  extractTapFailures,
  parseDotReporterCounts,
  parseSummaryLine,
  parseTapOutput,
} from "../../scripts/test_output_parse.ts";
import type { IContainerRunResult } from "../../scripts/test_container_driver.ts";
import * as testOutputParse from "../../scripts/test_output_parse.ts";

Deno.test("fix(test-runner): offline policy checks rebuild even when a cached manifest exists", () => {
  assertEquals(needsPortalLintAssets([OFFLINE_LINT_POLICY_TEST_FILE]), true);
  assertEquals(needsPortalLintAssets(["apps/daemon/tests/deploy_workspace_test.ts"]), false);
  assertArrayIncludes(SEQUENTIAL_FILES, [OFFLINE_LINT_POLICY_TEST_FILE]);
});

Deno.test("resolveReporter defaults to pretty output", () => {
  assertEquals(resolveReporter([]), "pretty");
});

Deno.test("fix(test-runner): live memory maturation uses the serial network lane", () => {
  const file = "apps/daemon/tests/memory_maturation_cutover_live_test.ts";
  assertArrayIncludes(SEQUENTIAL_FILES, [file], "live provider work must be excluded from the CPU-pressure batch");
  const entry = SEQUENTIAL_TESTS.find((test) => test.file === file);
  assert(entry, "the live test needs an isolation entry");
  assertArrayIncludes(entry.reasons, [IsolationReason.pressure]);
  assertEquals(entry.network, true, "the live provider must retain real network access");
});

Deno.test("fix(test-runner): whole-repository LCOV health uses the serial host lane", () => {
  const entry = SEQUENTIAL_TESTS.find((test) => test.file === "tests/scripts/health_lcov_task_test.ts");
  assert(entry);
  const parsed = SequentialTestSchema.parse(entry);
  const expected = { ...parsed, host: true };
  assertEquals(parsed, expected);
  assertEquals(parsed.network, false, "memory pressure does not require network access");
  assertArrayIncludes(entry.reasons, [IsolationReason.pressure]);
});

Deno.test("fix(test-runner): offline Docker worker smoke runs in the isolated host lane", () => {
  const entry = SEQUENTIAL_TESTS.find((test) => test.file === "tests/scripts/test_isolation_test.ts");
  assert(entry, "the Docker worker smoke test needs isolated execution");
  assertEquals(entry.host, true);
  assertArrayIncludes(entry.reasons, [IsolationReason.pressure]);
});

Deno.test("resolveReporter accepts equals-form reporter flag", () => {
  assertEquals(resolveReporter(["--reporter=dot"]), "dot");
});

Deno.test("resolveReporter accepts spaced reporter flag", () => {
  assertEquals(resolveReporter(["--reporter", "pretty"]), "pretty");
});

Deno.test("resolveReporter rejects unsupported reporters", () => {
  assertThrows(() => resolveReporter(["--reporter=tap"]), Error, "Unsupported reporter");
});

Deno.test("buildDenoTestArgs injects the requested reporter", () => {
  assertEquals(buildDenoTestArgs(["--parallel"], "dot"), [
    "test",
    "--allow-all",
    "--reporter",
    "dot",
    "--parallel",
  ]);
});

Deno.test("stripReporterArgs preserves non-reporter flags", () => {
  assertEquals(stripReporterArgs(["--reporter=dot", "--filter", "flow", "--parallel"]), [
    "--filter",
    "flow",
    "--parallel",
  ]);
});

Deno.test("formatRunHeader renders compact Containered Batch header", () => {
  assertEquals(
    formatRunHeader("Containered Batch – 24_portal_e2e_workflow_test.ts", true),
    "\n› 24_portal_e2e_workflow_test.ts",
  );
});

Deno.test("formatRunHeader renders the Parallel Batch header unchanged", () => {
  assertEquals(formatRunHeader("Parallel Batch"), "› Parallel Batch");
});

Deno.test("DOT_REPORTER_LEGEND documents symbol meanings", () => {
  assertEquals(DOT_REPORTER_LEGEND, "dot legend: .=passed ,=ignored !=failed");
});

Deno.test("compactDotReporterChunk keeps passing dots on one line", () => {
  const state = createDotReporterState();

  assertEquals(compactDotReporterChunk(".\n.\n.\n", state), "");
  assertEquals(
    compactDotReporterChunk("ok | 3 passed | 0 failed (1ms)\n", state),
    "...ok | 3 passed | 0 failed (1ms)\n",
  );
  assertEquals(flushDotReporterState(state), "");
});

Deno.test("compactDotReporterChunk handles split chunks before flushing", () => {
  const state = createDotReporterState();

  assertEquals(compactDotReporterChunk(".\n.\n", state), "");
  assertEquals(compactDotReporterChunk(".", state), "");
  assertEquals(flushDotReporterState(state), "...\n");
});

Deno.test("compactDotReporterChunk keeps ignored commas with pass dots", () => {
  const state = createDotReporterState();

  assertEquals(compactDotReporterChunk(".\n,\n.\n", state), "");
  assertEquals(
    compactDotReporterChunk("ok | 2 passed | 0 failed | 1 ignored (1ms)\n", state),
    ".,.ok | 2 passed | 0 failed | 1 ignored (1ms)\n",
  );
  assertEquals(flushDotReporterState(state), "");
});

Deno.test("compactDotReporterChunk flushes once it reaches terminal width", () => {
  const state = createDotReporterState(3);

  assertEquals(compactDotReporterChunk(".\n,\n.\n", state), ".,.\n");
  assertEquals(flushDotReporterState(state), "");
});

// killActiveChildGroups: orphan-prevention on external kill (SIGINT/SIGTERM/timeout).
// Root cause: killing test_parallel.ts's top-level process does NOT cascade to a `deno test`
// child's own children on Linux, so signaling the negative (process-group) pid is required.

Deno.test("[killActiveChildGroups] signals every tracked pid as a negative (process-group) target", () => {
  const signaled: number[] = [];
  killActiveChildGroups([111, 222, 333], (pid) => signaled.push(pid));
  assertEquals(signaled, [-111, -222, -333]);
});

Deno.test("[killActiveChildGroups] a throw from one pid's kill does not stop the rest", () => {
  const signaled: number[] = [];
  killActiveChildGroups([111, 222, 333], (pid) => {
    signaled.push(pid);
    if (pid === -222) throw new Error("ESRCH: No such process");
  });
  assertEquals(signaled, [-111, -222, -333]);
});

Deno.test("[killActiveChildGroups] an empty pid set signals nothing (no-op, never throws)", () => {
  const signaled: number[] = [];
  killActiveChildGroups([], (pid) => signaled.push(pid));
  assertEquals(signaled, []);
});

Deno.test("parseSummaryLine handles failed batch summaries with step counts", () => {
  const summaryLine = "FAILED | 4420 passed (966 steps) | 1 failed (1 step) | 12 ignored (1m21s)";

  assertMatch(
    summaryLine,
    /^(?:ok|FAILED)\s*\|\s*\d+\s+passed(?:\s*\(\d+\s+steps?\))?\s*\|\s*\d+\s+failed(?:\s*\(\d+\s+steps?\))?(?:\s*\|\s*\d+\s+ignored)?\s*\((?:\d+ms|\d+s|\d+m\d+s)\)$/,
  );

  assertEquals(
    parseSummaryLine(summaryLine),
    {
      passed: 4420,
      failed: 1,
      ignored: 12,
      durationSec: 81,
    },
  );
});

Deno.test("test_output_parse is the single source and test_parallel re-exports the parsers unchanged", () => {
  assertEquals(parseTapOutput, testOutputParse.parseTapOutput);
  assertEquals(extractTapFailures, testOutputParse.extractTapFailures);
  assertEquals(parseDotReporterCounts, testOutputParse.parseDotReporterCounts);
  assertEquals(parseSummaryLine, testOutputParse.parseSummaryLine);
});

// --- Batch-2 classification ---

/** The expected Batch-2 file list. Order is authoritative. */
const EXPECTED_SEQUENTIAL_FILES = [
  "packages/execution/tests/execution_loop_verification_test.ts",
  "apps/exactl/tests/review_commands_verification_test.ts",
  "apps/exactl/tests/review_lint_cli_test.ts",
  "apps/exactl/tests/review_lint_security_test.ts",

  "tests/scenario_framework/tests/unit/compiled_flow_fixture_test.ts",
  "apps/exactl/tests/exactl_all_test.ts",
  "tests/integration/openrouter_adapter_wiring_test.ts",
  "tests/integration/openrouter_live_matrix_security_test.ts",
  "tests/integration/parallel_tool_round_cutover_test.ts",
  "apps/daemon/tests/dogfood_context_child_query_test.ts",
  "apps/daemon/tests/headless_session_launcher_test.ts",
  "apps/daemon/tests/memory_maturation_cutover_live_test.ts",
  "tests/scenario_framework/tests/unit/learning_effectiveness_live_test.ts",
  "tests/security/calibration_sandbox_security_test.ts",
  "tests/scenario_framework/tests/portal_knowledge_strategies_scenario_test.ts",
  "tests/scenario_framework/tests/integration/skill_review_approve_scenario_test.ts",
  "apps/daemon/tests/deploy_workspace_test.ts",
  "apps/daemon/tests/deploy_lint_policy_offline_test.ts",
  "tests/integration/cli_commands_test.ts",
  "tests/integration/agent/mcp_handshake_test.ts",
  "tests/scenario_framework/tests/plan_amendment_scenario_test.ts",
  "tests/integration/config_cutover_daemon_boot_test.ts",
  "tests/integration/config_integrity_daemon_boot_test.ts",
  "tests/integration/execution_verification_cutover_test.ts",
  "tests/integration/openai_compatible_daemon_cutover_test.ts",
  "tests/scenario_framework/tests/integration/openai_compatible_native_test.ts",
  "tests/scenario_framework/tests/integration/scenario_bindings_test.ts",
  "tests/scenario_framework/tests/integration/operator_override_axes_test.ts",
  "tests/scenario_framework/tests/integration/flow_step_model_bindings_test.ts",
  "tests/scenario_framework/tests/integration/advanced_flow_controls_test.ts",
  "tests/scenario_framework/tests/integration/advanced_flows_cutover_test.ts",
  "tests/integration/dogfood_e2e_test.ts",
  "tests/integration/dogfood_crash_recovery_e2e_test.ts",
  "tests/integration/daemon_watcher_readiness_test.ts",
  "tests/integration/plan_execution_detection_test.ts",
  "tests/migrations/migrate_db_test.ts",
  "packages/core/tests/child_env_test.ts",
  "packages/core/tests/skills/skills_service_test.ts",
  "tests/scenario_framework/tests/unit/catalog_overlay_test.ts",
  "tests/scenario_framework/tests/unit/catalog_immutability_test.ts",
  "tests/scenario_framework/tests/unit/judge_methodology_injection_test.ts",
  "tests/scenario_framework/tests/unit/arm_isolation_test.ts",
  "tests/scenario_framework/tests/unit/persona_isolation_overlay_path_validation_security_test.ts",
  "tests/scripts/check_commit_msg_test.ts",
  "packages/ai/tests/model_resolver_determinism_test.ts",
  "packages/ai/tests/model_resolver_registry_test.ts",
  "packages/storage-sqlite/tests/test_mode_schema_test.ts",
  "tests/scenario_framework/tests/integration/foreign_skill_fallback_scenario_test.ts",
  "tests/docs/skill_folders_docs_test.ts",
  "tests/scenario_framework/tests/unit/wait_for_file_test.ts",
  "apps/exactl/tests/blueprint_commands_test.ts",
  "apps/daemon/tests/session_delegation_coordinator_test.ts",
  "packages/flow/tests/session_delegate_cycle_sequencing_test.ts",
  "apps/daemon/tests/health_check_service_test.ts",
  "apps/daemon/tests/dynamic_step_wiring_test.ts",
  "apps/daemon/tests/session_delegate_cycle_dogfood_e2e_test.ts",
  "tests/integration/agent_runner_daemon_cutover_test.ts",
  "tests/infra/build_test.ts",
  "tests/infra/exactl_edition_build_test.ts",
  "apps/daemon/tests/agent_role_cutover_e2e_test.ts",
  "tests/integration/model_registry_route_admit_live_test.ts",
  "tests/integration/model_registry_team_cost_source_test.ts",
  "tests/integration/model_registry_team_edition_sweep_test.ts",
  "tests/integration/model_registry_team_cutover_test.ts",
  "tests/integration/mcp_server_spec_compliance_cutover_test.ts",
  "tests/scripts/db_cache_schema_upgrade_test.ts",
  "tests/integration/daemon_net_policy_enforcement_test.ts",
  "tests/scenario_framework/tests/unit/assertions_evidence_test.ts",
  "tests/scenario_framework/tests/integration/self_hosted_split_bindings_test.ts",
  "tests/scenario_framework/tests/integration/binding_evidence_cli_test.ts",
  "tests/scenario_framework/tests/integration/memory_pipeline_test.ts",
  "apps/exactl/tests/commands/skill_commands_cli_test.ts",
  "packages/core/tests/skills/skill_folder_performance_test.ts",
  "packages/ai/tests/provider_factory_test.ts",
  "packages/ai/tests/provider_factory_binding_test.ts",
  "packages/ai/tests/provider_factory_compatible_config_test.ts",
  "packages/ai/tests/providers/mock_strict_env_test.ts",
  "tests/scenario_framework/tests/unit/strict_scoped_per_step_test.ts",
  "packages/lint-policy/tests/shared_tree_parity_test.ts",
  "tests/scripts/test_isolation_test.ts",
  "tests/scripts/health_lcov_task_test.ts",
  "packages/lint-policy/tests/unslop_cli_integration_test.ts",
  "packages/lint-policy/tests/lint_policy_move_equivalence_test.ts",
  "packages/lint-policy/tests/rule_ceilings_test.ts",
  "packages/lint-policy/tests/god_objects_cutover_test.ts",
  "apps/daemon/tests/watcher_test.ts",
];

Deno.test("SEQUENTIAL_FILES matches the required isolation files and order", () => {
  assertEquals(SEQUENTIAL_FILES, EXPECTED_SEQUENTIAL_FILES);
});

Deno.test("every SEQUENTIAL_TESTS entry names at least one isolation reason", () => {
  for (const test of SEQUENTIAL_TESTS) {
    assert(test.reasons.length >= 1, `${test.file} names no isolation reason`);
    assert(SequentialTestSchema.safeParse(test).success, `${test.file} fails SequentialTestSchema`);
  }
});

Deno.test("fix(test-runner): catalog overlay environment writers run in isolated processes", () => {
  const files = [
    "packages/core/tests/skills/skills_service_test.ts",
    "tests/scenario_framework/tests/unit/catalog_overlay_test.ts",
    "tests/scenario_framework/tests/unit/catalog_immutability_test.ts",
    "tests/scenario_framework/tests/unit/judge_methodology_injection_test.ts",
    "tests/scenario_framework/tests/unit/arm_isolation_test.ts",
    "tests/scenario_framework/tests/unit/persona_isolation_overlay_path_validation_security_test.ts",
  ];
  for (const file of files) {
    const entry = SEQUENTIAL_TESTS.find((test) => test.file === file);
    assert(entry?.reasons.includes(IsolationReason.processEnv), `${file} needs process environment isolation`);
  }
});

Deno.test("provider factory environment writers run in isolated processes", () => {
  const files = [
    "tests/integration/openrouter_adapter_wiring_test.ts",
    "tests/integration/openrouter_live_matrix_security_test.ts",
    "packages/ai/tests/provider_factory_test.ts",
    "packages/ai/tests/provider_factory_binding_test.ts",
    "packages/ai/tests/provider_factory_compatible_config_test.ts",
    "packages/ai/tests/providers/mock_strict_env_test.ts",
    "tests/scenario_framework/tests/unit/strict_scoped_per_step_test.ts",
  ];
  for (const file of files) {
    const entry = SEQUENTIAL_TESTS.find((test) => test.file === file);
    assert(entry?.reasons.includes(IsolationReason.processEnv), `${file} needs process environment isolation`);
  }
});

Deno.test("dogfood MCP child launches and their PATH writer run in isolated processes", () => {
  const files = [
    "apps/daemon/tests/dogfood_context_child_query_test.ts",
    "apps/daemon/tests/headless_session_launcher_test.ts",
  ];
  for (const file of files) {
    const entry = SEQUENTIAL_TESTS.find((test) => test.file === file);
    assert(entry?.reasons.includes(IsolationReason.processEnv), `${file} needs process environment isolation`);
  }
});

Deno.test("native tool round cutover boots run in isolated processes", () => {
  const entry = SEQUENTIAL_TESTS.find((test) => test.file === "tests/integration/parallel_tool_round_cutover_test.ts");
  assert(entry, "real daemon cutover boots need an isolated batch entry");
  assertArrayIncludes(entry.reasons, [IsolationReason.moduleCache], "real daemon boots need module cache isolation");
  assertArrayIncludes(entry.reasons, [IsolationReason.pressure], "real daemon boots need pressure isolation");
});

Deno.test("only the dist/bin writers are marked serializedOutput and the egress-dependent files are marked network", () => {
  const serialized = SEQUENTIAL_TESTS.filter((test) => test.serializedOutput).map((test) => test.file);
  assertEquals(serialized, ["tests/infra/build_test.ts", "tests/infra/exactl_edition_build_test.ts"]);
  const network = SEQUENTIAL_TESTS.filter((test) => test.network).map((test) => test.file);
  assertEquals(network, [
    "apps/daemon/tests/memory_maturation_cutover_live_test.ts",
    "tests/scenario_framework/tests/unit/learning_effectiveness_live_test.ts",
    "tests/security/calibration_sandbox_security_test.ts",
    "apps/daemon/tests/deploy_workspace_test.ts",
    "tests/infra/build_test.ts",
    "tests/infra/exactl_edition_build_test.ts",
    "tests/integration/model_registry_route_admit_live_test.ts",
  ]);
});

// --- container-jobs CLI and result mapping ---

Deno.test("resolveContainerJobs parses the equals and spaced forms", () => {
  assertEquals(resolveContainerJobs([`${TEST_CONTAINER_JOBS_FLAG}=6`]), 6);
  assertEquals(resolveContainerJobs([TEST_CONTAINER_JOBS_FLAG, "6"]), 6);
  assertEquals(resolveContainerJobs(["--filter", "flow"]), undefined);
});

Deno.test("resolveContainerJobs rejects zero, negative, and non-numeric values", () => {
  assertThrows(() => resolveContainerJobs([`${TEST_CONTAINER_JOBS_FLAG}=0`]), Error);
  assertThrows(() => resolveContainerJobs([`${TEST_CONTAINER_JOBS_FLAG}=-2`]), Error);
  assertThrows(() => resolveContainerJobs([`${TEST_CONTAINER_JOBS_FLAG}=abc`]), Error);
  assertThrows(() => resolveContainerJobs([`${TEST_CONTAINER_JOBS_FLAG}=1.5`]), Error);
  assertThrows(() => resolveContainerJobs([TEST_CONTAINER_JOBS_FLAG]), Error);
});

Deno.test("the --test-container-jobs flag is stripped from the shared forwarded args (Parallel and Containered Batch)", () => {
  assertEquals(stripContainerJobsArgs([TEST_CONTAINER_JOBS_FLAG, "6", "--filter", "flow"]), ["--filter", "flow"]);
  assertEquals(stripContainerJobsArgs([`${TEST_CONTAINER_JOBS_FLAG}=6`, "--parallel"]), ["--parallel"]);
});

Deno.test("the --test-serial flag is stripped from the shared forwarded args and selects serial", () => {
  assertEquals(stripTestControlArgs([TEST_SERIAL_FLAG, "--filter", "flow"]), ["--filter", "flow"]);
  assertEquals(stripTestControlArgs([TEST_CONTAINER_JOBS_FLAG, "6", TEST_SERIAL_FLAG]), []);
  assertEquals(resolveTestSerial([TEST_SERIAL_FLAG]), true);
  assertEquals(resolveTestSerial(["--filter", "flow"]), false);
});

Deno.test("IContainerRunResult maps to a TestStats row and a failure block in allFailures", () => {
  const result: IContainerRunResult = {
    testFile: "tests/x_test.ts",
    passed: 3,
    failed: 1,
    ignored: 2,
    durationSec: 4,
    exitCode: 1,
    failureDetail: "boom",
  };
  const stats = containerResultToStats(result);
  assertEquals(stats.label, "Containered Batch – x_test.ts");
  assertEquals(stats.passed, 3);
  assertEquals(stats.failed, 1);
  assertEquals(stats.ignored, 2);
  assertEquals(stats.durationSec, 4);
  assertEquals(stats.exitCode, 1);
  const block = containerResultFailureBlock(result);
  assert(block !== null && block.includes("CONTAINERED BATCH: FAILURES (1 total)") && block.includes("boom"));
  assertEquals(containerResultFailureBlock({ ...result, exitCode: 0, failed: 0 }), null);
});

Deno.test("the container env is an explicit allowlist, never Deno.env.toObject(), and omits DENO_JOBS", () => {
  const env = buildContainerEnv({
    PATH: "/host/bin",
    TZ: "UTC",
    CI: "true",
    LANG: "en_US.UTF-8",
    LC_ALL: "C",
    DENO_JOBS: "8",
    EXA_TEST_MODE: "1",
    LD_LIBRARY_PATH: "/host/lib",
    HOME: "/home/host",
  });
  assertEquals(env, {
    TZ: "UTC",
    CI: "true",
    LANG: "en_US.UTF-8",
    LC_ALL: "C",
    [TEST_CONTAINER_REPORTER_ENV]: "pretty",
  });
  assert(!("DENO_JOBS" in env), "DENO_JOBS must never be forwarded");
  assert(!("PATH" in env) && !("HOME" in env), "host PATH/HOME must not leak into the container");
});

Deno.test("the worker container env tells the driver to use the Containered Batch reporter", () => {
  assertEquals(buildContainerEnv({ PATH: "/usr/bin" })[TEST_CONTAINER_REPORTER_ENV], "pretty");
});

Deno.test("fix(live-tests): operator-only extraction is ignored in CI even when credentials exist", async () => {
  const moduleUrl = new URL("../../packages/memory/tests/extraction/llm_extractor_live_test.ts", import.meta.url).href;
  // Capture registration in a child without executing the provider-backed test body.
  const code = "Deno.test = (definition) => { console.log(definition.ignore); }; " +
    `await import(${JSON.stringify(moduleUrl)});`;
  const result = await new Deno.Command(Deno.execPath(), {
    args: ["eval", code],
    env: { CI: "true", EXA_TEST_BIND: "", DEEPSEEK_API_KEY: "registration-only-unused-key" },
    stdout: "piped",
    stderr: "piped",
  }).output();
  assertEquals(result.code, 0, new TextDecoder().decode(result.stderr));
  assertEquals(new TextDecoder().decode(result.stdout).trim(), "true");
});

Deno.test("the whole-tree ceiling guard runs with exclusive shared-path isolation", () => {
  const entry = SEQUENTIAL_TESTS.find((test) => test.file === "packages/lint-policy/tests/rule_ceilings_test.ts");
  assert(entry?.exclusive);
  assertEquals(entry?.reasons, [IsolationReason.sharedPath]);
});

Deno.test("TUI tests are excluded from deno.json, parallel runner, and coverage runner", async () => {
  const tuiTestDirs = ["apps/tui/tests/", "packages/tui/tests/"];
  const denoConfig = JSON.parse(await Deno.readTextFile("deno.json")) as { test?: { exclude?: string[] } };
  assertArrayIncludes(
    denoConfig.test?.exclude ?? [],
    tuiTestDirs,
    "deno.json test.exclude must exclude TUI test directories",
  );

  assertArrayIncludes(
    PARALLEL_IGNORE_PATHS,
    tuiTestDirs,
    "scripts/test_parallel.ts PARALLEL_IGNORE_PATHS must re-list TUI test directories",
  );
  assertEquals(
    SEQUENTIAL_FILES.filter((file) => file.startsWith("apps/tui/") || file.startsWith("packages/tui/")),
    [],
    "SEQUENTIAL_TESTS must not schedule TUI tests",
  );

  const coverageSrc = await Deno.readTextFile("scripts/measure_coverage.ts");
  for (const dir of tuiTestDirs) {
    assertStringIncludes(
      coverageSrc,
      `--ignore=${dir}`,
      `scripts/measure_coverage.ts must re-list --ignore=${dir}`,
    );
  }

  // Confirm deno test discovers zero tests under apps/tui and packages/tui.
  const probe = await new Deno.Command(Deno.execPath(), {
    args: ["test", "--allow-all", "--no-check", "--permit-no-files", "apps/tui/", "packages/tui/"],
    stdout: "piped",
    stderr: "piped",
  }).output();
  const output = new TextDecoder().decode(probe.stdout) + new TextDecoder().decode(probe.stderr);
  assertEquals(probe.code, 0, output);
  assertMatch(output, /0 passed \| 0 failed|No test modules found/);

  const unslop = JSON.parse(await Deno.readTextFile("unslop.config.json")) as {
    rules?: Record<string, { options?: { manifest?: { extraEntries?: string[] } } }>;
  };
  const extraEntries = unslop.rules?.["unused-files"]?.options?.manifest?.extraEntries ?? [];
  for (const pattern of ["packages/tui/tests/**", "apps/tui/tests/**"]) {
    assertArrayIncludes(
      extraEntries,
      [pattern],
      "unslop.config.json must keep excluded TUI tests as legacy manifest entries",
    );
  }
});
