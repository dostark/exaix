#!/usr/bin/env -S deno run -A
/**
 * @module GoPortPlanningToolsCollect
 * @path scripts/go_port/planning_tools_collect.ts
 * @description Collects planning-tools reference cases inside a verified frozen a956e0c8a snapshot.
 * @architectural-layer Tooling
 * Usage: not run directly; scripts/go_port/planning_tools_reference.ts runs it inside the frozen snapshot.
 */
import { expandGlob } from "@std/fs";
import { join, relative } from "@std/path";
import { stringify as stringifyYaml } from "@std/yaml";
import {
  MemoryScope,
  MockStrategy,
  PortalOperation,
  ProviderType,
  SkillMatchSource,
  SkillRootKind,
  ToolName,
  ToolsRoundLoop,
  ToolsRoundMode,
} from "@exaix/core";
import type { ILogEvent, IToolResult, JSONValue, LogMetadata, Opt, Reason } from "@exaix/core/types";
import type { IEventLogger } from "@exaix/core/logger";
import { AiTokenEstimatorTokenizer, extractKeywords, renderSkillEntry } from "@exaix/core/func";
import { ConfigSchema } from "../../packages/schemas/src/config.ts";
import { resolveToolsRoundPolicy } from "../../packages/schemas/src/tools_round_policy.ts";
import type { IPortalPermissions } from "../../packages/schemas/src/portal_permissions.ts";
import { readOnlyEditorTools } from "../../packages/tool-runtime/src/tool_schemas.ts";
import { canonicalizeForRegistry } from "../../packages/tool-runtime/src/tool_call_canonicalizer.ts";
import { ToolRegistry } from "../../packages/tool-runtime/src/tool_registry.ts";
import { resolveEffectiveSkillTools } from "../../packages/execution/src/skill_tools_derivation.ts";
import { parseSkillSnapshot, SkillsService, skillToContextEntry } from "@exaix/core/skills";
import { buildNativeToolDefinitions } from "../../packages/execution/src/native_tool_turns.ts";
import { PlanningToolLoop } from "../../packages/execution/src/planning_tool_loop.ts";
import { RequestAnalyzer } from "../../packages/request/src/analysis/analyzer.ts";
import { analyzeHeuristic } from "../../packages/request/src/analysis/heuristic.ts";
import { LlmAnalyzer } from "../../packages/request/src/analysis/llm.ts";
import { saveAnalysis } from "../../packages/request/src/analysis/persistence.ts";
import { applyAnalysisToRequest } from "../../packages/request/src/common.ts";
import { createOutputValidator } from "../../packages/tool-runtime/src/output_validator.ts";
import { type IRequestAnalysis, RequestAnalysisCoreSchema } from "../../packages/schemas/src/request_analysis.ts";
import { AnalysisMode, type EnhancedRequest, type IRequestAnalysisContext } from "@exaix/core/types";
import { checkPortalOperationAllowed } from "../../packages/portal/src/portal_permissions.ts";
import { buildOpenAiMessages } from "../../packages/ai/src/provider_common_utils.ts";
import type { OpenAIResponse } from "../../packages/ai/src/provider_common_utils.ts";
import type {
  IModelOptions,
  IModelProvider,
  INativeConversationSnapshot,
  IProviderToolRound,
  IProviderTurn,
} from "../../packages/ai/src/types.ts";
import { ensureProviderRegistryInitialized } from "../../packages/ai/src/provider_factory.ts";
import { ProviderRegistry } from "../../packages/ai/src/provider_registry.ts";
import { assistantArtifactOf, type IGenerateResult, type IProviderToolCall } from "@exaix/ai/providers";
import {
  hashPrompt,
  type IRecordedResponse,
  MockLLMProvider,
} from "../../packages/ai/src/providers/mock_llm_provider.ts";
import {
  createCompatibleChatRequestInit,
  validateCompatibleResponse,
} from "../../packages/ai-openai/src/compatible_chat.ts";
import {
  OPENAI_CHAT_PROVIDER_METADATA,
  OpenAICompatibleProviderFactory,
} from "../../packages/ai-openai/src/compatible_factory.ts";

const REFERENCE = "a956e0c8a413919cd0be3099eaec83e2b100b9fc";
const SUITE = "planning-tools-v1";
const LOCKFILE = "7dfc040c77813c791a86d7c79162438668e33a7a1688ef3cb6961bf6d5dae6ef";
const SCHEMA_VERSION = 1;
const FIXTURE_ROOT_PLACEHOLDER = "<fixture_root>";
const TRACE_ID = "11111111-1111-4111-8111-111111111111";
const API_KEY = "sk-fixture-key";
const MODEL_GPT5 = "gpt-5.2-pro";
const MODEL_DEEPSEEK = "deepseek-chat";
const PORTAL_ALIAS = "docs";
const INVALID_UTF8_BYTES = new Uint8Array([0x68, 0x69, 0xff, 0xfe, 0x0a]);
const TEST_CAP_WORDS = 40;
const TEST_CAP_LIMIT = 12;
const TEST_FALLBACK_LIMIT = 5;

interface IRecordedFile {
  readonly name: string;
  readonly text: string;
}

interface IJournalRow {
  readonly level: string;
  readonly action: string;
  readonly target: string | null;
  readonly payload: JSONValue;
  readonly traceId: string | null;
}

function registerProviders(): void {
  ensureProviderRegistryInitialized();
  if (!ProviderRegistry.getSupportedProviders().includes(ProviderType.OPENAI_CHAT)) {
    ProviderRegistry.registerWithMetadata(
      ProviderType.OPENAI_CHAT,
      new OpenAICompatibleProviderFactory(),
      {
        ...OPENAI_CHAT_PROVIDER_METADATA,
        capabilities: [...OPENAI_CHAT_PROVIDER_METADATA.capabilities],
        strengths: [...OPENAI_CHAT_PROVIDER_METADATA.strengths],
      },
    );
  }
}

function makeLogger(rows: IJournalRow[]): IEventLogger {
  const push = (level: string) =>
  (
    action: string,
    target: string | null,
    payload: Opt<LogMetadata, Reason.OptionalInput> = undefined,
    traceId: Opt<string, Reason.TraceAbsent> = undefined,
  ) => {
    rows.push({
      level,
      action,
      target,
      payload: payload === undefined ? null : JSON.parse(JSON.stringify(payload)),
      traceId: traceId ?? null,
    });
    return Promise.resolve();
  };
  const logger: IEventLogger = {
    log: (_event: ILogEvent) => Promise.resolve(),
    info: push("info"),
    warn: push("warn"),
    error: push("error"),
    fatal: push("error"),
    debug: push("debug"),
    child: () => logger,
  };
  return logger;
}

function isJsonString(value: unknown): value is string {
  return typeof value === "string";
}

function isJsonRecord(value: unknown): value is Record<string, JSONValue> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function sanitizeValue(value: JSONValue, fixtureRoot: string): JSONValue {
  if (isJsonString(value)) {
    return value.replaceAll(fixtureRoot, FIXTURE_ROOT_PLACEHOLDER);
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, fixtureRoot));
  }
  if (isJsonRecord(value)) {
    const out: Record<string, JSONValue> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = sanitizeValue(v, fixtureRoot);
    }
    return out;
  }
  return value;
}

type TCompatibleProfile = "deepseek" | "openai";

function jsonClone<T>(value: T): JSONValue {
  return JSON.parse(JSON.stringify(value));
}

function header(name: string, body: Record<string, JSONValue>): IRecordedFile {
  return {
    name,
    text: `${
      JSON.stringify(
        {
          schema_version: SCHEMA_VERSION,
          suite: SUITE,
          reference: REFERENCE,
          lockfile: LOCKFILE,
          ...body,
        },
        null,
        2,
      )
    }\n`,
  };
}

function buildRoundPolicyCases(): JSONValue[] {
  const cases: Array<{
    readonly id: string;
    readonly tools: Record<string, JSONValue>;
    readonly planning: Record<string, JSONValue>;
    readonly overrides: ReadonlyArray<
      { readonly key: string; readonly value: string | number | boolean | null; readonly swap_class: string }
    >;
    readonly loop: ToolsRoundLoop;
  }> = [
    { id: "planning_defaults", tools: {}, planning: {}, overrides: [], loop: ToolsRoundLoop.PLANNING },
    { id: "react_defaults", tools: {}, planning: {}, overrides: [], loop: ToolsRoundLoop.REACT },
    {
      id: "planning_off",
      tools: { parallel_calls: ToolsRoundMode.OFF },
      planning: { max_tool_calls_per_round: 4, max_tool_result_tokens: 1800 },
      overrides: [],
      loop: ToolsRoundLoop.PLANNING,
    },
    {
      id: "react_off",
      tools: { parallel_calls: ToolsRoundMode.OFF, max_calls_per_turn: 6, max_concurrent_calls: 3 },
      planning: {},
      overrides: [],
      loop: ToolsRoundLoop.REACT,
    },
    {
      id: "planning_custom_caps",
      tools: {
        parallel_calls: ToolsRoundMode.AUTO,
        max_calls_per_turn: 4,
        max_concurrent_calls: 2,
        max_response_calls: 16,
        max_call_argument_bytes: 32768,
        max_round_replay_bytes: 524288,
        max_result_tokens: 1200,
      },
      planning: { max_tool_calls_per_round: 5, max_tool_result_tokens: 1500 },
      overrides: [],
      loop: ToolsRoundLoop.PLANNING,
    },
    {
      id: "planning_with_overrides",
      tools: { parallel_calls: ToolsRoundMode.AUTO, max_response_calls: 64 },
      planning: { max_tool_calls_per_round: 3, max_tool_result_tokens: 2000 },
      overrides: [
        { key: "tools.parallel_calls", value: ToolsRoundMode.OFF, swap_class: "hot" },
        { key: "tools.max_response_calls", value: 32, swap_class: "hot" },
      ],
      loop: ToolsRoundLoop.PLANNING,
    },
    {
      id: "response_ceiling_refusal_planning",
      tools: { max_calls_per_turn: 2, max_response_calls: 64 },
      planning: { max_tool_calls_per_round: 4 },
      overrides: [{ key: "tools.max_response_calls", value: 2, swap_class: "hot" }],
      loop: ToolsRoundLoop.PLANNING,
    },
    {
      id: "response_ceiling_refusal_react",
      tools: { max_calls_per_turn: 5, max_response_calls: 64 },
      planning: { max_tool_calls_per_round: 2 },
      overrides: [{ key: "tools.max_response_calls", value: 3, swap_class: "hot" }],
      loop: ToolsRoundLoop.REACT,
    },
  ];
  return cases.map((entry) => {
    const cfg = ConfigSchema.parse({
      system: { root: "." },
      tools: entry.tools,
      planning: entry.planning,
    });
    // SAFETY: ConfigSchema has parsed tools into JSON values and jsonClone copies them.
    const effectiveTools: Record<string, JSONValue> = jsonClone(cfg.tools) as Record<string, JSONValue>;
    for (const ov of entry.overrides) {
      if (ov.key.startsWith("tools.") && ov.value !== null) {
        effectiveTools[ov.key.slice("tools.".length)] = ov.value;
      }
    }
    const planningCap = cfg.planning!.max_tool_calls_per_round;
    try {
      const policy = resolveToolsRoundPolicy(cfg, entry.overrides, entry.loop, planningCap);
      return {
        id: entry.id,
        tools: effectiveTools,
        planning: jsonClone(cfg.planning),
        overrides: jsonClone(entry.overrides),
        loop: entry.loop,
        expected: jsonClone(policy),
        error: null,
      };
    } catch (err) {
      return {
        id: entry.id,
        tools: effectiveTools,
        planning: jsonClone(cfg.planning),
        overrides: jsonClone(entry.overrides),
        loop: entry.loop,
        expected: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });
}

function buildSkillToolsCases(): JSONValue[] {
  const cases: Array<{
    readonly id: string;
    readonly matched: Array<string[] | undefined>;
    readonly permitted: string[] | undefined;
  }> = [
    { id: "empty_unrestricted", matched: [], permitted: undefined },
    {
      id: "union_dedup_unrestricted",
      matched: [["read_file", "search_text"], ["search_text", "list_directory"]],
      permitted: undefined,
    },
    { id: "empty_permitted_fail_closed", matched: [["read_file"]], permitted: [] },
    {
      id: "narrow_by_permitted",
      matched: [["read_file", "write_file", "search_text"]],
      permitted: ["read_file", "search_text"],
    },
    {
      id: "undefined_entries_skipped",
      matched: [undefined, ["read_file"], []],
      permitted: ["read_file", "list_directory"],
    },
    { id: "no_overlap", matched: [["write_file"]], permitted: ["read_file"] },
  ];
  return cases.map((entry) => ({
    id: entry.id,
    matched_skill_tools: entry.matched.map((list) => list ?? null),
    permitted_tools: entry.permitted ?? null,
    permitted_declared: entry.permitted !== undefined,
    expected: resolveEffectiveSkillTools(entry.matched, entry.permitted),
  }));
}

function buildPortalOperationCases(): JSONValue[] {
  const basePortal: IPortalPermissions = {
    alias: "docs",
    target_path: "/portals/docs",
    default_branch: "main",
    agents_allowed: ["*"],
    operations: [PortalOperation.READ, PortalOperation.WRITE, PortalOperation.GIT],
  };
  const readOnlyPortal: IPortalPermissions = {
    alias: "readonly",
    target_path: "/portals/ro",
    default_branch: "main",
    agents_allowed: ["planner", "reviewer"],
    operations: [PortalOperation.READ],
  };
  const emptyAgentsPortal: IPortalPermissions = {
    alias: "locked",
    target_path: "/portals/locked",
    default_branch: "main",
    agents_allowed: [],
    operations: [PortalOperation.READ],
  };
  const emptyOpsPortal: IPortalPermissions = {
    alias: "noops",
    target_path: "/portals/noops",
    default_branch: "main",
    agents_allowed: ["*"],
    operations: [],
  };
  const dupFirst: IPortalPermissions = {
    alias: "dup",
    target_path: "/portals/dup1",
    default_branch: "main",
    agents_allowed: ["planner"],
    operations: [PortalOperation.READ],
  };
  const dupSecond: IPortalPermissions = {
    alias: "dup",
    target_path: "/portals/dup2",
    default_branch: "main",
    agents_allowed: ["reviewer"],
    operations: [PortalOperation.WRITE],
  };
  const portals = [basePortal, readOnlyPortal, emptyAgentsPortal, emptyOpsPortal, dupFirst, dupSecond];
  const queries: Array<
    { readonly id: string; readonly alias: string; readonly role: string; readonly op: PortalOperation }
  > = [
    { id: "unknown_portal", alias: "missing", role: "planner", op: PortalOperation.READ },
    { id: "wildcard_read", alias: "docs", role: "planner", op: PortalOperation.READ },
    { id: "wildcard_write", alias: "docs", role: "planner", op: PortalOperation.WRITE },
    { id: "wildcard_git", alias: "docs", role: "planner", op: PortalOperation.GIT },
    { id: "explicit_agent_read_allowed", alias: "readonly", role: "planner", op: PortalOperation.READ },
    { id: "explicit_agent_denied", alias: "readonly", role: "coder", op: PortalOperation.READ },
    { id: "restricted_write_denied", alias: "readonly", role: "planner", op: PortalOperation.WRITE },
    { id: "restricted_git_denied", alias: "readonly", role: "planner", op: PortalOperation.GIT },
    { id: "empty_agents_denied", alias: "locked", role: "planner", op: PortalOperation.READ },
    { id: "empty_ops_denied", alias: "noops", role: "planner", op: PortalOperation.READ },
    { id: "duplicate_alias_last_wins_denied", alias: "dup", role: "planner", op: PortalOperation.READ },
    { id: "duplicate_alias_last_wins_allowed", alias: "dup", role: "reviewer", op: PortalOperation.WRITE },
  ];
  return queries.map((q) => {
    const res = checkPortalOperationAllowed(portals, q.alias, q.role, q.op);
    return {
      id: q.id,
      portals: jsonClone(portals),
      alias: q.alias,
      agent_role: q.role,
      operation: q.op,
      allowed: res.allowed,
      reason: res.reason ?? null,
    };
  });
}

function buildCanonicalizeCases(registry: ToolRegistry): JSONValue[] {
  const cases: Array<{ readonly id: string; readonly name: string; readonly params: Record<string, JSONValue> }> = [
    { id: "canonical_read_file", name: ToolName.READ_FILE, params: { path: "src/alpha.ts" } },
    { id: "alias_file_read_param", name: "file_read", params: { file_path: "src/alpha.ts" } },
    { id: "alias_grep_query", name: "grep", params: { query: "alpha", directory: "src" } },
    { id: "canonical_wins_over_alias", name: ToolName.READ_FILE, params: { path: "keep.ts", file_path: "drop.ts" } },
    { id: "unknown_tool_unchanged", name: "custom_unknown_tool", params: { foo: "bar" } },
  ];
  return cases.map((c) => ({
    id: c.id,
    name: c.name,
    params: c.params,
    result: jsonClone(canonicalizeForRegistry(registry, c.name, c.params)),
  }));
}

async function buildConfinementAndCapCases(
  registry: ToolRegistry,
  fixtureRoot: string,
): Promise<{ readonly confinement: JSONValue[]; readonly tokenCap: JSONValue[] }> {
  const tokenizer = new AiTokenEstimatorTokenizer();
  const loop = new PlanningToolLoop({
    toolRegistry: registry,
    tokenizer,
    modelId: MODEL_GPT5,
    generate: () => Promise.reject(new Error("unused")),
  });
  // SAFETY: PlanningToolLoop declares assertWithinPortal with the params, alias, and root signature cast here.
  const assertWithinPortal = Reflect.get(loop, "assertWithinPortal") as (
    params: Record<string, JSONValue>,
    alias: string,
    root: string,
  ) => Promise<string | undefined>;
  // SAFETY: PlanningToolLoop declares capToTokenLimit with the text and maxTokens signature cast here.
  const capToTokenLimit = Reflect.get(loop, "capToTokenLimit") as (
    text: string,
    maxTokens: number,
  ) => Promise<string>;

  const confinementInputs: Array<
    { readonly id: string; readonly tool: string; readonly params: Record<string, JSONValue> }
  > = [
    { id: "relative_ok", tool: ToolName.READ_FILE, params: { path: "src/alpha.ts" } },
    { id: "alias_match_ok", tool: ToolName.READ_FILE, params: { path: `@${PORTAL_ALIAS}/src/alpha.ts` } },
    { id: "alias_root_ok", tool: ToolName.LIST_DIRECTORY, params: { path: `@${PORTAL_ALIAS}` } },
    { id: "alias_mismatch_denied", tool: ToolName.READ_FILE, params: { path: "@other/src/alpha.ts" } },
    { id: "absolute_denied", tool: ToolName.READ_FILE, params: { path: "/etc/passwd" } },
    { id: "traversal_denied", tool: ToolName.READ_FILE, params: { path: "../escape.txt" } },
    { id: "alias_traversal_denied", tool: ToolName.READ_FILE, params: { path: `@${PORTAL_ALIAS}/../../escape.txt` } },
    { id: "search_pattern_unconfined", tool: ToolName.GREP_SEARCH, params: { pattern: "/etc/passwd", path: "src" } },
    { id: "directory_traversal_denied", tool: ToolName.SEARCH_FILES, params: { pattern: "*.ts", directory: "../out" } },
  ];
  const confinement: JSONValue[] = [];
  for (const entry of confinementInputs) {
    const denied = await assertWithinPortal.call(loop, entry.params, PORTAL_ALIAS, fixtureRoot);
    confinement.push({
      id: entry.id,
      tool: entry.tool,
      portal_alias: PORTAL_ALIAS,
      params: entry.params,
      denied: denied ?? null,
    });
  }

  const longText = Array.from({ length: TEST_CAP_WORDS }, (_, i) => `word${i}`).join(" ");
  const unknownLoop = new PlanningToolLoop({
    toolRegistry: registry,
    tokenizer: {
      countTokens: () => Promise.reject(new Error("unknown model")),
      countTokensBatch: () => Promise.reject(new Error("unknown model")),
    },
    modelId: "unknown-model-id",
    generate: () => Promise.reject(new Error("unused")),
  });
  // SAFETY: PlanningToolLoop.capToTokenLimit keeps the same signature on unknownLoop.
  const unknownCap = Reflect.get(unknownLoop, "capToTokenLimit") as (
    text: string,
    maxTokens: number,
  ) => Promise<string>;
  const tokenCap: JSONValue[] = [
    {
      id: "under_limit",
      model: MODEL_GPT5,
      max_tokens: 50,
      text: "short tool output",
      capped: await capToTokenLimit.call(loop, "short tool output", 50),
    },
    {
      id: "over_limit_o200k",
      model: MODEL_GPT5,
      max_tokens: TEST_CAP_LIMIT,
      text: longText,
      capped: await capToTokenLimit.call(loop, longText, TEST_CAP_LIMIT),
    },
    {
      id: "fallback_chars_per_token",
      model: "unknown-model-id",
      max_tokens: TEST_FALLBACK_LIMIT,
      text: "abcdefghijklmnopqrstuvwxyz0123456789",
      capped: await unknownCap.call(unknownLoop, "abcdefghijklmnopqrstuvwxyz0123456789", TEST_FALLBACK_LIMIT),
    },
  ];
  return { confinement, tokenCap };
}

async function runPlanningLoopScenario(
  registry: ToolRegistry,
  fixtureRoot: string,
  spec: {
    readonly id: string;
    readonly providerId: string;
    readonly maxRounds: number;
    readonly maxToolCallsPerRound: number;
    readonly baseOptions: IModelOptions;
    readonly replies: readonly IGenerateResult[];
  },
): Promise<JSONValue> {
  const tokenizer = new AiTokenEstimatorTokenizer();
  const rows: IJournalRow[] = [];
  const rounds: JSONValue[] = [];
  let replyIndex = 0;
  let callIndex = 0;
  const loop = new PlanningToolLoop({
    toolRegistry: registry,
    tokenizer,
    modelId: MODEL_GPT5,
    providerId: spec.providerId,
    logger: makeLogger(rows),
    generate: (prompt: string, options: IModelOptions) => {
      rounds.push({
        prompt: prompt.replaceAll(fixtureRoot, FIXTURE_ROOT_PLACEHOLDER),
        options: sanitizeValue(jsonClone(options), fixtureRoot),
      });
      const reply = spec.replies[replyIndex++];
      if (!reply) throw new Error(`missing scripted reply ${replyIndex}`);
      const hydrated: IGenerateResult = reply.toolCalls && !reply.nativeAssistantReplay
        ? { ...reply, nativeAssistantReplay: assistantArtifactOf(reply.toolCalls) }
        : reply;
      return Promise.resolve(hydrated);
    },
  });
  const allowedTools = new Set([
    ToolName.READ_FILE,
    ToolName.LIST_DIRECTORY,
    ToolName.SEARCH_FILES,
    ToolName.GREP_SEARCH,
  ]);
  const outcome = await loop.run({
    prompt: "Plan a change to src/alpha.ts.",
    baseOptions: spec.baseOptions,
    nextCallSite: () => ({ scenarioId: spec.id, stepId: "plan", callIndex: callIndex++ }),
    portalAlias: PORTAL_ALIAS,
    portalRoot: fixtureRoot,
    allowedTools,
    maxRounds: spec.maxRounds,
    maxToolResultTokens: 2000,
    maxToolCallsPerRound: spec.maxToolCallsPerRound,
    traceId: TRACE_ID,
  });
  return {
    id: spec.id,
    provider_id: spec.providerId,
    max_rounds: spec.maxRounds,
    max_tool_calls_per_round: spec.maxToolCallsPerRound,
    base_options: jsonClone(spec.baseOptions),
    scripted_replies: jsonClone(spec.replies),
    observed_rounds: rounds,
    result: sanitizeValue(jsonClone(outcome), fixtureRoot),
    journal_rows: sanitizeValue(jsonClone(rows), fixtureRoot),
  };
}

async function buildPlanningLoopFile(registry: ToolRegistry, fixtureRoot: string): Promise<IRecordedFile> {
  const planJson = JSON.stringify({
    description: "Plan ready",
    steps: [{ step: 1, title: "Edit", description: "Update alpha." }],
  });
  const planSchema = { type: "object", properties: { description: { type: "string" } }, required: ["description"] };
  const scenarios = [
    await runPlanningLoopScenario(registry, fixtureRoot, {
      id: "mock_two_rounds_success",
      providerId: ProviderType.MOCK,
      maxRounds: 3,
      maxToolCallsPerRound: 3,
      baseOptions: { traceId: TRACE_ID },
      replies: [
        {
          content: "",
          model: MODEL_GPT5,
          provider: ProviderType.MOCK,
          usage: { promptTokens: 40, completionTokens: 12, totalTokens: 52 },
          toolCalls: [{ id: "call_1", name: ToolName.READ_FILE, input: { path: "src/alpha.ts" } }],
        },
        {
          content: planJson,
          model: MODEL_GPT5,
          provider: ProviderType.MOCK,
          usage: { promptTokens: 80, completionTokens: 24, totalTokens: 104 },
        },
      ],
    }),
    await runPlanningLoopScenario(registry, fixtureRoot, {
      id: "mock_duplicate_calls_in_one_round",
      providerId: ProviderType.MOCK,
      maxRounds: 3,
      maxToolCallsPerRound: 3,
      baseOptions: { traceId: TRACE_ID },
      replies: [
        {
          content: "",
          model: MODEL_GPT5,
          provider: ProviderType.MOCK,
          usage: { promptTokens: 40, completionTokens: 16, totalTokens: 56 },
          toolCalls: [
            { id: "dup_1", name: ToolName.READ_FILE, input: { path: "src/alpha.ts" } },
            { id: "dup_2", name: ToolName.READ_FILE, input: { path: "src/alpha.ts" } },
          ],
        },
        {
          content: planJson,
          model: MODEL_GPT5,
          provider: ProviderType.MOCK,
          usage: { promptTokens: 90, completionTokens: 20, totalTokens: 110 },
        },
      ],
    }),
    await runPlanningLoopScenario(registry, fixtureRoot, {
      id: "mock_json_schema_forces_final_round",
      providerId: ProviderType.MOCK,
      maxRounds: 3,
      maxToolCallsPerRound: 3,
      baseOptions: { traceId: TRACE_ID, jsonSchema: planSchema },
      replies: [
        {
          content: "Draft without tool calls",
          model: MODEL_GPT5,
          provider: ProviderType.MOCK,
          usage: { promptTokens: 30, completionTokens: 10, totalTokens: 40 },
        },
        {
          content: planJson,
          model: MODEL_GPT5,
          provider: ProviderType.MOCK,
          usage: { promptTokens: 50, completionTokens: 22, totalTokens: 72 },
        },
      ],
    }),
    await runPlanningLoopScenario(registry, fixtureRoot, {
      id: "mock_refused_calls_and_caps",
      providerId: ProviderType.MOCK,
      maxRounds: 2,
      maxToolCallsPerRound: 2,
      baseOptions: { traceId: TRACE_ID },
      replies: [
        {
          content: "",
          model: MODEL_GPT5,
          provider: ProviderType.MOCK,
          usage: { promptTokens: 45, completionTokens: 18, totalTokens: 63 },
          toolCalls: [
            { id: "bad_tool", name: "write_file", input: { path: "src/alpha.ts", content: "x" } },
            { id: "escape_path", name: ToolName.READ_FILE, input: { path: "../secret.txt" } },
            { id: "over_cap", name: ToolName.READ_FILE, input: { path: "src/alpha.ts" } },
          ],
        },
        {
          content: planJson,
          model: MODEL_GPT5,
          provider: ProviderType.MOCK,
          usage: { promptTokens: 95, completionTokens: 25, totalTokens: 120 },
        },
      ],
    }),
    await runPlanningLoopScenario(registry, fixtureRoot, {
      id: "mock_empty_final_and_refusal",
      providerId: ProviderType.MOCK,
      maxRounds: 2,
      maxToolCallsPerRound: 2,
      baseOptions: { traceId: TRACE_ID },
      replies: [
        {
          content: "",
          model: MODEL_GPT5,
          provider: ProviderType.MOCK,
          usage: { promptTokens: 30, completionTokens: 10, totalTokens: 40 },
          toolCalls: [{ id: "ok_1", name: ToolName.READ_FILE, input: { path: "src/alpha.ts" } }],
        },
        {
          content: "",
          model: MODEL_GPT5,
          provider: ProviderType.MOCK,
          stop_reason: "refusal",
          usage: { promptTokens: 60, completionTokens: 0, totalTokens: 60 },
        },
      ],
    }),
    await runPlanningLoopScenario(registry, fixtureRoot, {
      id: "openai_chat_native_conversation_two_rounds",
      providerId: ProviderType.OPENAI_CHAT,
      maxRounds: 3,
      maxToolCallsPerRound: 3,
      baseOptions: { traceId: TRACE_ID },
      replies: [
        {
          content: "Inspecting alpha first.",
          model: MODEL_DEEPSEEK,
          provider: ProviderType.OPENAI_CHAT,
          usage: { promptTokens: 50, completionTokens: 15, totalTokens: 65 },
          toolCalls: [{
            id: "call_native_1",
            name: ToolName.READ_FILE,
            input: { path: "src/alpha.ts" },
            reasoningContent: "Need to inspect alpha.",
          }],
        },
        {
          content: planJson,
          model: MODEL_DEEPSEEK,
          provider: ProviderType.OPENAI_CHAT,
          usage: { promptTokens: 110, completionTokens: 28, totalTokens: 138 },
        },
      ],
    }),
  ];
  return header("planning_loop.json", { scenarios });
}

function buildCompatibleChatToolsFile(): IRecordedFile {
  const defs = buildNativeToolDefinitions(readOnlyEditorTools()).slice(0, 2);
  const sampleRound: IProviderToolRound = {
    assistant: {
      provider: ProviderType.OPENAI_CHAT,
      assistantContent: "Checking the file.",
      reasoningContent: "Inspect alpha first.",
      reasoningDetails: [{ type: "reasoning", text: "step 1" }],
      toolCalls: [{
        id: "call_1",
        type: "function",
        function: { name: ToolName.READ_FILE, arguments: '{"path":"src/alpha.ts"}' },
      }],
    },
    calls: [{
      toolUseId: "call_1",
      toolName: ToolName.READ_FILE,
      index: 0,
      toolInput: { path: "src/alpha.ts" },
      toolResultContent: '{"content":"export const alpha = 1;\\n"}',
      toolResultIsError: false,
    }],
  };
  const legacyTurn: IProviderTurn = {
    toolUseId: "turn_1",
    toolName: ToolName.READ_FILE,
    toolInput: { path: "src/alpha.ts" },
    toolResultContent: '{"content":"ok"}',
    toolResultIsError: false,
    reasoningContent: "Checking.",
  };
  const nativeRounds: INativeConversationSnapshot = {
    initialPrompt: "Plan alpha.",
    turns: [],
    rounds: [sampleRound],
    roundInstruction: "Return final plan.",
  };
  const nativeTurns: INativeConversationSnapshot = {
    initialPrompt: "Plan alpha.",
    turns: [legacyTurn],
    roundInstruction: "Continue.",
  };

  const messageCases: JSONValue[] = [
    {
      id: "plain_prompt",
      messages: jsonClone(buildOpenAiMessages("Plan alpha.")),
    },
    {
      id: "prior_turn",
      messages: jsonClone(buildOpenAiMessages("Plan alpha.", legacyTurn)),
    },
    {
      id: "prior_round",
      messages: jsonClone(buildOpenAiMessages("Plan alpha.", undefined, undefined, sampleRound)),
    },
    {
      id: "native_rounds",
      messages: jsonClone(buildOpenAiMessages("Plan alpha.", undefined, nativeRounds)),
    },
    {
      id: "native_turns",
      messages: jsonClone(buildOpenAiMessages("Plan alpha.", undefined, nativeTurns)),
    },
  ];

  const requestInputs: Array<{
    readonly id: string;
    readonly profile: TCompatibleProfile;
    readonly model: string;
    readonly prompt: string;
    readonly options: IModelOptions;
  }> = [
    {
      id: "deepseek_round_1_auto",
      profile: "deepseek",
      model: MODEL_DEEPSEEK,
      prompt: "Plan alpha.",
      options: { tools: defs, toolChoice: { type: "auto", disable_parallel_tool_use: true } },
    },
    {
      id: "openai_round_1_auto_disable_parallel",
      profile: "openai",
      model: MODEL_GPT5,
      prompt: "Plan alpha.",
      options: { tools: defs, toolChoice: { type: "auto", disable_parallel_tool_use: true } },
    },
    {
      id: "deepseek_native_round_2_none",
      profile: "deepseek",
      model: MODEL_DEEPSEEK,
      prompt: "Plan alpha.",
      options: { tools: defs, toolChoice: { type: "none" }, nativeConversation: nativeRounds },
    },
  ];
  const requests: JSONValue[] = requestInputs.map((entry) => {
    const built = createCompatibleChatRequestInit(API_KEY, entry.model, entry.prompt, entry.options, entry.profile);
    return {
      id: entry.id,
      profile: entry.profile,
      model: entry.model,
      body: JSON.parse(String(built.init.body)),
    };
  });

  const validToolCallResponse: Record<string, JSONValue> = {
    model: MODEL_DEEPSEEK,
    choices: [{
      message: {
        role: "assistant",
        content: "Reading alpha now.",
        reasoning_content: "Need file bytes.",
        reasoning_details: [{ type: "reasoning", summary: "read" }],
        tool_calls: [{
          id: "call_raw_1",
          type: "function",
          function: { name: ToolName.READ_FILE, arguments: '{ "path" : "src/alpha.ts" }' },
        }],
      },
      finish_reason: "tool_calls",
    }],
    usage: { prompt_tokens: 40, completion_tokens: 15, total_tokens: 55 },
  };
  // SAFETY: the fixture response sets choices to an array of JSON objects. This reads the first choice.
  const validToolCallChoice = (validToolCallResponse.choices as JSONValue[])[0] as Record<string, JSONValue>;
  const responseCases: Array<{
    readonly id: string;
    readonly profile: TCompatibleProfile;
    readonly options: IModelOptions;
    readonly response: Record<string, JSONValue>;
  }> = [
    {
      id: "valid_tool_calls_with_raw_args_and_reasoning",
      profile: "deepseek",
      options: { tools: defs, toolChoice: { type: "auto" } },
      response: validToolCallResponse,
    },
    {
      id: "valid_stop_final",
      profile: "openai",
      options: { tools: defs, toolChoice: { type: "none" } },
      response: {
        model: MODEL_GPT5,
        choices: [{ message: { role: "assistant", content: "Final plan text." }, finish_reason: "stop" }],
        usage: { prompt_tokens: 60, completion_tokens: 20, total_tokens: 80 },
      },
    },
    {
      id: "refusal_rejected",
      profile: "openai",
      options: { tools: defs, toolChoice: { type: "auto" } },
      response: {
        model: MODEL_GPT5,
        choices: [{
          message: { role: "assistant", content: null, refusal: "Cannot comply." },
          finish_reason: "stop",
        }],
        usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 },
      },
    },
    {
      id: "mismatch_calls_with_stop_finish",
      profile: "deepseek",
      options: { tools: defs, toolChoice: { type: "auto" } },
      response: {
        ...validToolCallResponse,
        choices: [{ ...validToolCallChoice, finish_reason: "stop" }],
      },
    },
    {
      id: "mismatch_no_calls_with_tool_calls_finish",
      profile: "deepseek",
      options: { tools: defs, toolChoice: { type: "auto" } },
      response: {
        model: MODEL_DEEPSEEK,
        choices: [{ message: { role: "assistant", content: "No calls." }, finish_reason: "tool_calls" }],
        usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 },
      },
    },
    {
      id: "unadvertised_tool_rejected",
      profile: "deepseek",
      options: { tools: defs, toolChoice: { type: "auto" } },
      response: {
        model: MODEL_DEEPSEEK,
        choices: [{
          message: {
            role: "assistant",
            content: null,
            tool_calls: [{ id: "call_bad", type: "function", function: { name: "write_file", arguments: "{}" } }],
          },
          finish_reason: "tool_calls",
        }],
        usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 },
      },
    },
    {
      id: "tool_choice_none_with_call_rejected",
      profile: "deepseek",
      options: { tools: defs, toolChoice: { type: "none" } },
      response: validToolCallResponse,
    },
  ];
  const responses: JSONValue[] = responseCases.map((entry) => {
    try {
      const wireResponse: OpenAIResponse = JSON.parse(JSON.stringify(entry.response));
      const validated = validateCompatibleResponse(
        wireResponse,
        ProviderType.OPENAI_CHAT,
        65536,
        entry.options,
        entry.profile,
      );
      return {
        id: entry.id,
        profile: entry.profile,
        input: jsonClone(entry.response),
        validated: jsonClone(validated),
        error: null,
      };
    } catch (err) {
      return {
        id: entry.id,
        profile: entry.profile,
        input: jsonClone(entry.response),
        validated: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });
  return header("compatible_chat_tools.json", {
    messages: messageCases,
    requests,
    responses,
  });
}

async function buildMockToolCallsFile(scratch: string): Promise<IRecordedFile> {
  const prompt = "planning round 1 prompt";
  const callSite = { scenarioId: "plan-tools", stepId: "round-1", callIndex: 0 };
  const toolCall: IProviderToolCall = { id: "toolu_01", name: ToolName.READ_FILE, input: { path: "src/alpha.ts" } };
  const secondCall: IProviderToolCall = {
    id: "toolu_02",
    name: ToolName.LIST_DIRECTORY,
    input: { path: "src" },
  };
  const recordingOne: IRecordedResponse = {
    promptHash: hashPrompt(prompt),
    promptPreview: "planning round 1",
    response: "",
    model: "mock:gpt-5.2-pro",
    tokens: { input: 100, output: 0 },
    recordedAt: "2026-09-23T00:00:00.000Z",
    callSite,
    toolCalls: [toolCall],
  };
  const recordingMulti: IRecordedResponse = {
    ...recordingOne,
    callSite: { scenarioId: "plan-tools", stepId: "round-multi", callIndex: 1 },
    toolCalls: [toolCall, secondCall],
  };
  const defs = buildNativeToolDefinitions(readOnlyEditorTools()).slice(0, 2);
  const provider = new MockLLMProvider(MockStrategy.RECORDED, { recordings: [recordingOne, recordingMulti] });
  const withTools = await provider.generate(prompt, { callSite, tools: defs });
  const withoutTools = await provider.generate(prompt, { callSite });
  const multiTools = await provider.generate(prompt, {
    callSite: recordingMulti.callSite,
    tools: defs,
  });

  const corruptDir = join(scratch, "mock-corrupt");
  await Deno.mkdir(corruptDir, { recursive: true });
  await Deno.writeTextFile(
    join(corruptDir, "bad.json"),
    JSON.stringify({
      promptHash: "x",
      promptPreview: "corrupt",
      response: "",
      model: "mock:gpt-5.2-pro",
      tokens: { input: 1, output: 1 },
      recordedAt: "2026-09-23T00:00:00.000Z",
      callSite,
      toolCalls: [{ id: 5 }],
    }),
  );
  let corruptError: string | null = null;
  try {
    new MockLLMProvider(MockStrategy.RECORDED, { fixtureDir: corruptDir });
  } catch (err) {
    corruptError = (err instanceof Error ? err.message : String(err)).replaceAll(corruptDir, "<corrupt_dir>");
  }

  return header("mock_tool_calls.json", {
    cases: [
      { id: "replayed_with_tools", recording: jsonClone(recordingOne), with_tools: true, result: jsonClone(withTools) },
      {
        id: "omitted_without_tools",
        recording: jsonClone(recordingOne),
        with_tools: false,
        result: jsonClone(withoutTools),
      },
      {
        id: "multiple_tool_calls",
        recording: jsonClone(recordingMulti),
        with_tools: true,
        result: jsonClone(multiTools),
      },
    ],
    corrupt_error: corruptError,
  });
}

const SKILL_MATCH_DEFAULTS = {
  max_per_request: 5,
  match_threshold: 0.3,
  keyword_match_saturation: 2,
  context_budget_chars: 32000,
  fallback_min_word_chars: 4,
  fallback_max_keywords: 32,
};

const SKILL_MATCH_CONTEXT = {
  portal: null,
  traceId: "00000000-0000-4000-8000-000000000263",
  requestId: null,
  flowId: null,
  flowStepId: null,
  agentRole: "system",
  configGeneration: "static",
};

interface ISkillMatchSeed {
  readonly name: string;
  readonly title?: string;
  readonly description: string;
  readonly instructions: string;
  readonly triggers?: {
    readonly keywords?: string[];
    readonly task_types?: string[];
    readonly file_patterns?: string[];
    readonly tags?: string[];
  };
}

interface ISkillMatchSettings {
  readonly max_per_request: number;
  readonly match_threshold: number;
  readonly keyword_match_saturation: number;
  readonly context_budget_chars: number;
  readonly fallback_min_word_chars: number;
  readonly fallback_max_keywords: number;
}

interface ISkillMatchCase {
  readonly id: string;
  readonly skills: readonly ISkillMatchSeed[];
  readonly settings: Partial<ISkillMatchSettings>;
  readonly request: {
    readonly text: string;
    readonly tags?: string[];
    readonly task_type?: string;
    readonly file_paths?: string[];
  };
}

const SKILL_MATCH_CASES: readonly ISkillMatchCase[] = [
  {
    id: "keyword_saturation_and_order",
    skills: [
      {
        name: "alpha-skill",
        description: "Alpha skill",
        instructions: "Use alpha carefully.",
        triggers: { keywords: ["alpha", "beta"] },
      },
      {
        name: "beta-skill",
        description: "Beta skill",
        instructions: "Use beta carefully.",
        triggers: { keywords: ["alpha", "gamma"] },
      },
    ],
    settings: {},
    request: { text: "Implement the alpha workflow" },
  },
  {
    id: "task_file_tag_and_body_scores",
    skills: [
      {
        name: "all-channels",
        description: "Matches every trigger field",
        instructions: "Follow all channels.",
        triggers: {
          keywords: ["migration", "schema"],
          task_types: ["feature"],
          file_patterns: ["*.go", "src/**/*.ts"],
          tags: ["database"],
        },
      },
      {
        name: "file-pattern-suffix",
        description: "Matches a suffix pattern only",
        instructions: "Check suffix patterns.",
        triggers: { file_patterns: ["*.ts"] },
      },
      {
        name: "tag-only",
        description: "Matches a tag only",
        instructions: "Check tags.",
        triggers: { tags: ["database"] },
      },
    ],
    settings: {},
    request: {
      text: "Plan a schema migration for the database layer",
      tags: ["database"],
      task_type: "feature",
      file_paths: ["src/alpha.ts", "internal/main.go"],
    },
  },
  {
    id: "threshold_filters_weak_match",
    skills: [
      {
        name: "weak-match",
        description: "One keyword out of two and an unmatched task type",
        instructions: "Weakly matches.",
        triggers: { keywords: ["alpha", "beta"], task_types: ["feature"] },
      },
    ],
    settings: { match_threshold: 0.35 },
    request: { text: "alpha only", task_type: "bugfix" },
  },
  {
    id: "threshold_accepts_weak_match",
    skills: [
      {
        name: "weak-match",
        description: "One keyword out of two and an unmatched task type",
        instructions: "Weakly matches.",
        triggers: { keywords: ["alpha", "beta"], task_types: ["feature"] },
      },
    ],
    settings: { match_threshold: 0.1 },
    request: { text: "alpha only", task_type: "bugfix" },
  },
  {
    id: "confidence_ties_keep_catalog_order",
    skills: [
      {
        name: "tie-c",
        description: "Third tie",
        instructions: "Third tie.",
        triggers: { tags: ["tie"] },
      },
      {
        name: "tie-a",
        description: "First tie",
        instructions: "First tie.",
        triggers: { tags: ["tie"] },
      },
      {
        name: "tie-b",
        description: "Second tie",
        instructions: "Second tie.",
        triggers: { tags: ["tie"] },
      },
    ],
    settings: {},
    request: { text: "no matching keyword here", tags: ["tie"] },
  },
  {
    id: "max_per_request_cut",
    skills: [
      {
        name: "cut-a",
        description: "First cut",
        instructions: "First cut.",
        triggers: { tags: ["cut"] },
      },
      {
        name: "cut-b",
        description: "Second cut",
        instructions: "Second cut.",
        triggers: { tags: ["cut"] },
      },
      {
        name: "cut-c",
        description: "Third cut",
        instructions: "Third cut.",
        triggers: { tags: ["cut"] },
      },
    ],
    settings: { max_per_request: 2 },
    request: { text: "no matching keyword here", tags: ["cut"] },
  },
  {
    id: "context_budget_skips_large_match",
    skills: [
      {
        name: "oversized-first",
        description: "Ranks first but cannot fit the budget",
        instructions: "x".repeat(2500),
        triggers: { tags: ["budget-probe"] },
      },
      {
        name: "small-second",
        description: "Ranks lower but fits the budget",
        instructions: "A short instruction block that fits comfortably.",
        triggers: { tags: ["budget-probe"], file_patterns: ["*.no-such-extension"] },
      },
    ],
    settings: { context_budget_chars: 2000 },
    request: { text: "budgetprobe", tags: ["budget-probe"] },
  },
  {
    id: "zero_matches_journal",
    skills: [
      {
        name: "no-match",
        description: "Unrelated skill",
        instructions: "Nothing matches.",
        triggers: { keywords: ["unrelated"], tags: ["other"] },
      },
    ],
    settings: {},
    request: { text: "completely different words", tags: ["absent"] },
  },
  {
    id: "fallback_description_match",
    skills: [
      {
        name: "changelog-writer",
        description: "Compose changelog entries from merged commits",
        instructions: "Write the changelog from merged commits.",
      },
    ],
    settings: {},
    request: { text: "Draft changelog for the merged commits" },
  },
  {
    id: "explicit_empty_triggers_do_not_match",
    skills: [
      {
        name: "explicit-empty",
        description: "Compose changelog entries from merged commits",
        instructions: "Never matches without authored keywords.",
        triggers: {},
      },
    ],
    settings: {},
    request: { text: "Draft changelog for the merged commits" },
  },
];

async function writeSkillMatchSeed(root: string, seed: ISkillMatchSeed): Promise<void> {
  const dir = join(root, seed.name);
  await Deno.mkdir(dir, { recursive: true });
  await Deno.writeTextFile(
    join(dir, "SKILL.md"),
    `---\nname: ${seed.name}\ndescription: ${JSON.stringify(seed.description)}\n---\n${seed.instructions}\n`,
  );
  if (seed.triggers !== undefined || seed.title !== undefined) {
    const sidecar: Record<string, JSONValue> = {};
    if (seed.title !== undefined) sidecar.title = seed.title;
    if (seed.triggers !== undefined) sidecar.triggers = jsonClone(seed.triggers);
    await Deno.writeTextFile(join(dir, "exaix.yaml"), stringifyYaml(sidecar));
  }
}

function effectiveSkillMatchSettings(
  overrides: Partial<ISkillMatchSettings>,
): ISkillMatchSettings {
  return { ...SKILL_MATCH_DEFAULTS, ...overrides };
}

async function recordSkillMatchCase(
  scratch: string,
  matchCase: ISkillMatchCase,
): Promise<JSONValue> {
  const settings = effectiveSkillMatchSettings(matchCase.settings);
  const dir = join(scratch, `skill-match-${matchCase.id}`);
  await Deno.mkdir(dir, { recursive: true });
  for (const seed of matchCase.skills) await writeSkillMatchSeed(dir, seed);
  const rows: IJournalRow[] = [];
  const service = new SkillsService(
    { blueprintSkillsDir: dir },
    // SAFETY: SkillsService accepts an undefined root service in this reference fixture.
    undefined as never,
    {
      maxSkillsPerRequest: settings.max_per_request,
      matchThreshold: settings.match_threshold,
      keywordMatchSaturation: settings.keyword_match_saturation,
      skillContextBudget: settings.context_budget_chars,
    },
    makeLogger(rows),
  );
  const request: Record<string, JSONValue> = {
    requestText: matchCase.request.text,
    keywords: extractKeywords(matchCase.request.text),
    contextBudgetChars: settings.context_budget_chars,
  };
  if (matchCase.request.tags !== undefined) request.tags = jsonClone(matchCase.request.tags);
  if (matchCase.request.task_type !== undefined) request.taskType = matchCase.request.task_type;
  if (matchCase.request.file_paths !== undefined) request.filePaths = jsonClone(matchCase.request.file_paths);
  // SAFETY: the fixture request and skill context contain the fields that SkillsService reads.
  const result = await service.matchSkills(request as never, SKILL_MATCH_CONTEXT as never);
  // SAFETY: listSkills ignores its root argument and this fixed skill context matches the schema.
  const loaded = await service.listSkills(undefined, SKILL_MATCH_CONTEXT as never);
  const loadedByName = new Map(loaded.map((skill) => [skill.name, skill]));
  const eventRow = rows.find((row) => row.action === "skills.match_completed");
  // SAFETY: the skills.match_completed logger payload is the JSON object recorded above.
  const payload = eventRow?.payload as Record<string, JSONValue> | null | undefined;
  if (!payload) throw new Error(`${matchCase.id}: missing skills.match_completed row`);
  const expectedMatches = result.matches.map((match) => ({
    skill_id: match.skillId,
    confidence: match.confidence,
    triggers_source: match.triggersSource,
    matched_triggers: jsonClone(match.matchedTriggers),
  }));
  const skills: JSONValue[] = [];
  const sortedSeeds = [...matchCase.skills].sort((left, right) =>
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0
  );
  for (const seed of sortedSeeds) {
    const loadedSkill = loadedByName.get(seed.name);
    if (!loadedSkill) throw new Error(`${matchCase.id}: missing loaded skill ${seed.name}`);
    const blockLength = renderSkillEntry(
      skillToContextEntry(loadedSkill, {
        confidence: 0,
        source: SkillMatchSource.MATCHED,
        matchedTriggers: {},
      }),
      true,
    ).length;
    const row: Record<string, JSONValue> = {
      name: seed.name,
      description: seed.description,
      instructions: seed.instructions,
      block_length: blockLength,
    };
    if (seed.title !== undefined) row.title = seed.title;
    if (seed.triggers !== undefined) row.triggers = jsonClone(seed.triggers);
    skills.push(row);
  }
  return {
    id: matchCase.id,
    skills,
    settings: jsonClone(settings),
    request: jsonClone(matchCase.request),
    expected: {
      matches: expectedMatches,
      total_available: result.totalAvailable,
      budget_truncated: payload.budget_truncated,
      event: {
        matched_skill_ids: payload.matched_skill_ids,
        matched_count: payload.matched_count,
        confidence_by_name: payload.confidence_by_name,
        triggers_source_by_name: payload.triggers_source_by_name,
        total_available: payload.total_available,
        max_per_request: payload.max_per_request,
        budget_truncated: payload.budget_truncated,
      },
    },
  };
}

function buildExtractKeywordsCases(): JSONValue[] {
  const cases: Array<{ id: string; text: string; min_length?: number }> = [
    { id: "empty", text: "" },
    { id: "stop_words_and_short_words", text: "The quick a an to for of and implement" },
    { id: "case_punctuation_and_repeats", text: "Alpha, ALPHA; beta_beta gamma-42 delta!" },
    { id: "custom_min_length_two", text: "go is an ok language", min_length: 2 },
    { id: "custom_min_length_five", text: "alpha bravo charlie delta" },
    { id: "non_ascii_splits_words", text: "日本語 alpha コード beta" },
  ];
  return cases.map((testCase) => ({
    id: testCase.id,
    text: testCase.text,
    min_length: testCase.min_length ?? 3,
    expected: extractKeywords(testCase.text, testCase.min_length ?? 3),
  }));
}

async function fallbackKeywordsOf(
  name: string,
  description: string,
  limits: { minWordChars: number; maxKeywords: number },
): Promise<string[]> {
  const rootContext = {
    rootKind: SkillRootKind.BLUEPRINT,
    name,
    path: name,
    project: null,
    // SAFETY: the fixture skill root uses the user source literal expected by parseSkillSnapshot.
    source: "user" as never,
    scope: MemoryScope.GLOBAL,
  };
  const skill = await parseSkillSnapshot(
    {
      skill_md: `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n# ${name}\n\nBody.\n`,
      exaix_yaml: null,
      references: [],
    },
    rootContext,
    limits,
  );
  return skill.triggers.keywords ?? [];
}

async function buildFallbackKeywordsCases(): Promise<JSONValue[]> {
  const cases: Array<{
    id: string;
    name: string;
    description: string;
    min_word_chars: number;
    max_keywords: number;
  }> = [
    {
      id: "name_then_description_order_and_stopwords",
      name: "release-notes",
      description: "Draft the release notes using the changelog and the commit history, about 2024's v2.",
      min_word_chars: 4,
      max_keywords: 32,
    },
    {
      id: "name_terms_keep_short_words",
      name: "qa-tool",
      description: "A qa run for web ui",
      min_word_chars: 4,
      max_keywords: 32,
    },
    {
      id: "nfkc_case_and_repeats",
      name: "code-review",
      description: "ＲＥＶＩＥＷ Review REVIEW code, CODE! Review.",
      min_word_chars: 4,
      max_keywords: 32,
    },
    {
      id: "non_ascii_and_punctuation",
      name: "lint-check",
      description: "日本語 コード lint/format_rules; deploy-pipeline",
      min_word_chars: 4,
      max_keywords: 32,
    },
    {
      id: "custom_limits",
      name: "tiny",
      description: "alpha bravo charlie delta echo foxtrot golf hotel india",
      min_word_chars: 5,
      max_keywords: 3,
    },
    {
      id: "description_cap_default",
      name: "many",
      description: Array.from({ length: 40 }, (_, index) => `word${String.fromCharCode(97 + (index % 26))}${index}`)
        .join(
          " ",
        ),
      min_word_chars: 4,
      max_keywords: 32,
    },
    {
      id: "no_useful_words",
      name: "the-and",
      description: "the and for with",
      min_word_chars: 4,
      max_keywords: 32,
    },
  ];
  const out: JSONValue[] = [];
  for (const testCase of cases) {
    const limits = { minWordChars: testCase.min_word_chars, maxKeywords: testCase.max_keywords };
    out.push({
      ...testCase,
      expected: await fallbackKeywordsOf(testCase.name, testCase.description, limits),
    });
  }
  return out;
}

async function buildSkillMatchFile(scratch: string): Promise<IRecordedFile> {
  const match: JSONValue[] = [];
  for (const matchCase of SKILL_MATCH_CASES) {
    match.push(await recordSkillMatchCase(scratch, matchCase));
  }
  return header("skill_match.json", {
    extract_keywords: buildExtractKeywordsCases(),
    fallback_keywords: await buildFallbackKeywordsCases(),
    match,
  });
}

async function createFixtureTree(root: string): Promise<void> {
  await Deno.mkdir(join(root, "src", "nested"), { recursive: true });
  await Deno.mkdir(join(root, "docs"), { recursive: true });
  await Deno.mkdir(join(root, "node_modules", "pkg"), { recursive: true });
  await Deno.writeTextFile(join(root, "src", "alpha.ts"), "export const alpha = 1;\nexport const beta = 2;\n");
  await Deno.writeTextFile(join(root, "src", "beta.js"), "export const beta = 'hello';\n");
  await Deno.writeTextFile(join(root, "src", "nested", "gamma.ts"), "export const gamma = alpha + beta;\n");
  await Deno.writeTextFile(join(root, "docs", "readme.md"), "# Fixture Docs\nalpha beta\n");
  await Deno.writeTextFile(join(root, "node_modules", "pkg", "ignored.ts"), "export const alpha = 999;\n");
  await Deno.writeFile(join(root, "src", "bad_utf8.txt"), INVALID_UTF8_BYTES);
}

async function readGrepVersion(): Promise<string> {
  const out = await new Deno.Command("grep", { args: ["--version"], stdout: "piped", stderr: "piped" }).output();
  if (!out.success) throw new Error("grep --version failed");
  return new TextDecoder().decode(out.stdout).split("\n")[0].trim();
}

function normalizeReadToolResult(tool: string, result: IToolResult, fixtureRoot: string): JSONValue {
  const cloned = sanitizeValue(jsonClone(result), fixtureRoot);
  if (!isJsonRecord(cloned) || !cloned.data) return cloned;
  if (tool === ToolName.LIST_DIRECTORY && isJsonRecord(cloned.data)) {
    const entries = cloned.data.entries;
    if (Array.isArray(entries)) {
      entries.sort((a, b) => {
        const leftValue = isJsonRecord(a) ? a.name : undefined;
        const rightValue = isJsonRecord(b) ? b.name : undefined;
        const left = String(leftValue ?? "");
        const right = String(rightValue ?? "");
        return left < right ? -1 : left > right ? 1 : 0;
      });
    }
  } else if (tool === ToolName.SEARCH_FILES && isJsonRecord(cloned.data)) {
    const files = cloned.data.files;
    if (Array.isArray(files)) {
      files.sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
    }
  } else if (tool === ToolName.GREP_SEARCH && Array.isArray(cloned.data)) {
    cloned.data.sort((a, b) => {
      const left = isJsonRecord(a) ? a : {};
      const right = isJsonRecord(b) ? b : {};
      const lf = String(left.file ?? "");
      const rf = String(right.file ?? "");
      if (lf !== rf) return lf < rf ? -1 : 1;
      return Number(left.line ?? 0) - Number(right.line ?? 0);
    });
  }
  return cloned;
}

async function buildReadToolsFile(registry: ToolRegistry, fixtureRoot: string): Promise<IRecordedFile> {
  const grepVersion = await readGrepVersion();
  const toolSpecs: Array<{ readonly id: string; readonly tool: string; readonly params: Record<string, JSONValue> }> = [
    { id: "read_alpha", tool: ToolName.READ_FILE, params: { path: "src/alpha.ts" } },
    { id: "read_invalid_utf8", tool: ToolName.READ_FILE, params: { path: "src/bad_utf8.txt" } },
    { id: "list_root", tool: ToolName.LIST_DIRECTORY, params: { path: "." } },
    { id: "list_src", tool: ToolName.LIST_DIRECTORY, params: { path: "src" } },
    { id: "search_files_ts", tool: ToolName.SEARCH_FILES, params: { pattern: "**/*.ts", path: "." } },
    { id: "grep_literal_alpha", tool: ToolName.GREP_SEARCH, params: { pattern: "alpha", path: "." } },
    { id: "grep_bre_group", tool: ToolName.GREP_SEARCH, params: { pattern: "\\(alpha\\|beta\\)", path: "src" } },
    { id: "grep_invalid_pattern", tool: ToolName.GREP_SEARCH, params: { pattern: "[unclosed", path: "src" } },
  ];
  const toolCalls: JSONValue[] = [];
  for (const spec of toolSpecs) {
    const res = await registry.execute(spec.tool, spec.params);
    toolCalls.push({
      id: spec.id,
      tool: spec.tool,
      params: spec.params,
      result: normalizeReadToolResult(spec.tool, res, fixtureRoot),
    });
  }

  const globPatterns = [
    "src/*.ts",
    "src/?????.ts",
    "src/[ab]*.{ts,js}",
    "**/*.ts",
    "src/{alpha.ts,beta.js}",
    "src/{alpha.ts,{beta.js,nested/gamma.ts}}",
    "src/@(alpha|beta).ts",
    "src/!(beta).ts",
    "src/+(alpha).ts",
    "src/*(alpha).ts",
    "src/?(alpha).ts",
  ];
  const globDialect: JSONValue[] = [];
  for (const pattern of globPatterns) {
    try {
      const matches: string[] = [];
      for await (const entry of expandGlob(join(fixtureRoot, pattern))) {
        matches.push(relative(fixtureRoot, entry.path).replaceAll("\\", "/"));
      }
      matches.sort();
      globDialect.push({ pattern, matches, error: null });
    } catch (err) {
      globDialect.push({
        pattern,
        matches: null,
        error: (err instanceof Error ? err.message : String(err)).replaceAll(fixtureRoot, FIXTURE_ROOT_PLACEHOLDER),
      });
    }
  }

  return header("read_tools.json", {
    grep_version: grepVersion,
    fixture_root_placeholder: FIXTURE_ROOT_PLACEHOLDER,
    tool_calls: toolCalls,
    glob_dialect: globDialect,
  });
}

const ANALYSIS_FIXED_NOW = "2026-12-16T10:00:00.000Z";
const ANALYSIS_FIXED_NOW_MS = Date.parse(ANALYSIS_FIXED_NOW);

type TAnalysisReplyKind = "content" | "error";

interface IAnalysisScriptedReply {
  readonly kind: TAnalysisReplyKind;
  readonly content?: string;
  readonly message?: string;
}

interface IAnalysisCallRecord {
  readonly prompt: string;
  readonly options: {
    readonly temperature: number | null;
    readonly max_tokens: number | null;
    readonly thinking: JSONValue;
    readonly json_schema: boolean;
  };
}

interface IAnalysisModeSpec {
  readonly id: string;
  readonly mode: string;
  readonly actionability_threshold: number;
  readonly text?: string;
  readonly text_repeat?: { readonly char: string; readonly count: number; readonly suffix: string };
  readonly context: { readonly agent_role?: string; readonly priority?: string };
  readonly responses: readonly IAnalysisScriptedReply[];
  readonly silent_provider?: boolean;
}

function analysisScriptedProvider(
  replies: readonly IAnalysisScriptedReply[],
): { provider: IModelProvider; calls: IAnalysisCallRecord[] } {
  const calls: IAnalysisCallRecord[] = [];
  const queue = replies.map((reply) => ({ ...reply }));
  const provider: IModelProvider = {
    id: "scripted-analysis",
    generate: (
      prompt: string,
      options?: Opt<IModelOptions, Reason.OptionalInput>,
    ): Promise<IGenerateResult> => {
      calls.push({
        prompt,
        options: {
          temperature: options?.temperature ?? null,
          max_tokens: options?.max_tokens ?? null,
          thinking: options?.thinking === undefined ? null : jsonClone(options.thinking),
          json_schema: options?.jsonSchema !== undefined,
        },
      });
      const reply = queue.shift();
      if (!reply) return Promise.reject(new Error("scripted analysis provider has no reply"));
      if (reply.kind === "error") return Promise.reject(new Error(reply.message ?? "provider error"));
      return Promise.resolve({
        content: reply.content ?? "",
        usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
        model: "scripted-analysis",
        provider: "scripted-analysis",
        cost_usd: 0,
      });
    },
  };
  return { provider, calls };
}

function analysisModeOf(mode: string): AnalysisMode {
  switch (mode) {
    case "heuristic":
      return AnalysisMode.HEURISTIC;
    case "llm":
      return AnalysisMode.LLM;
    case "hybrid":
      return AnalysisMode.HYBRID;
    default:
      throw new Error(`unknown analysis mode ${mode}`);
  }
}

function analysisContextObject(context: { agent_role?: string; priority?: string }): IRequestAnalysisContext {
  const out: IRequestAnalysisContext = {};
  if (context.agent_role !== undefined) out.agentRole = context.agent_role;
  if (context.priority !== undefined) out.priority = context.priority;
  return out;
}

function validAnalysisCoreJson(overrides: Record<string, JSONValue> = {}): string {
  return JSON.stringify({
    goals: [{ description: "Implement the feature", explicit: true, priority: 1 }],
    requirements: [{ description: "Add the unit tests", confidence: 0.9, type: "functional", explicit: true }],
    constraints: ["No new dependencies"],
    acceptanceCriteria: ["The tests pass"],
    ambiguities: [],
    actionabilityScore: 85,
    complexity: "medium",
    taskType: "feature",
    tags: ["implement"],
    referencedFiles: [],
    ...overrides,
  });
}

async function withFixedAnalysisClock<T>(fn: () => Promise<T>): Promise<T> {
  const realNow = Date.now;
  Date.now = () => ANALYSIS_FIXED_NOW_MS;
  try {
    return await fn();
  } finally {
    Date.now = realNow;
  }
}

function fixedAnalysisResult<T>(value: T): T {
  // SAFETY: the JSON round-trip keeps the analysis shape and only metadata.analyzedAt is replaced.
  const cloned = JSON.parse(JSON.stringify(value)) as T & { metadata?: { analyzedAt?: string } };
  if (cloned.metadata !== undefined) {
    cloned.metadata.analyzedAt = ANALYSIS_FIXED_NOW;
  }
  return cloned;
}

function analysisHeuristicSnapshot(partial: Partial<IRequestAnalysis>, score: number): JSONValue {
  return {
    // SAFETY: complexity is a string field on the analysis record and JSONValue accepts it.
    complexity: (partial.complexity ?? "") as JSONValue,
    // SAFETY: taskType is a string field on the analysis record and JSONValue accepts it.
    task_type: (partial.taskType ?? "") as JSONValue,
    referenced_files: jsonClone(partial.referencedFiles ?? []),
    ambiguities: jsonClone(partial.ambiguities ?? []),
    tags: jsonClone(partial.tags ?? []),
    constraints: jsonClone(partial.constraints ?? []),
    actionability_score: score,
  };
}

async function captureAnalysisPrompts(
  text: string,
  context: IRequestAnalysisContext,
  firstReply: string,
): Promise<{ analysis_prompt: string; review_prompt: string }> {
  const { provider, calls } = analysisScriptedProvider([
    { kind: "content", content: firstReply },
    { kind: "content", content: firstReply },
  ]);
  const analyzer = new LlmAnalyzer(provider, createOutputValidator({ autoRepair: false }));
  await analyzer.analyze(text, context);
  if (calls.length < 2) throw new Error("prompt capture expected an analysis and a reviewer call");
  return { analysis_prompt: calls[0].prompt, review_prompt: calls[1].prompt };
}

async function recordHeuristicReferenceCases(): Promise<JSONValue[]> {
  const cases: ReadonlyArray<{ readonly id: string; readonly text: string }> = [
    { id: "simple_bugfix", text: "Fix the login bug." },
    { id: "verb_tie_keeps_kept_order", text: "New fix for the parser." },
    { id: "longest_matching_verb_wins", text: "Add tests for the parser." },
    { id: "refactor", text: "Refactor the authentication module." },
    { id: "docs_and_file_ref", text: "Document `src/services/api.ts` in the README." },
    { id: "analysis", text: "Investigate the failing job." },
    { id: "feature", text: "Implement a webhook notification." },
    { id: "unknown_task_type", text: "Ship the release." },
    { id: "epic_keyword", text: "Phase 1: design. Phase 2: build." },
    { id: "medium_by_bullets", text: "Plan the work:\n- one\n- two\n- three" },
    {
      id: "complex_by_bullets",
      text:
        "Plan the work:\n1. one\n2. two\n3. three\n4. four\n5. five\n6. six\n7. seven\n8. eight\n9. nine\n10. ten\n11. eleven",
    },
    { id: "complex_by_files", text: "Touch src/a/x.ts src/b/y.ts src/c/z.ts src/d/w.ts src/e/v.ts src/f/u.ts." },
    { id: "questions_and_hedging", text: "Maybe perhaps possibly it should make that? What? Why?" },
    {
      id: "file_refs_and_domains",
      text: "Update `src/services/foo.ts`, src/schemas/bar.ts and src/shared/schemas/baz.ts.",
    },
    { id: "empty", text: "" },
  ];
  const out: JSONValue[] = [];
  for (const testCase of cases) {
    const partial = analyzeHeuristic(testCase.text);
    const complete = await new RequestAnalyzer({ mode: AnalysisMode.HEURISTIC }).analyze(testCase.text);
    out.push({
      id: testCase.id,
      text: testCase.text,
      expected: analysisHeuristicSnapshot(partial, complete.actionabilityScore),
    });
  }
  return out;
}

function buildFileReferenceCases(): JSONValue[] {
  const cases: ReadonlyArray<{ readonly id: string; readonly text: string }> = [
    { id: "adjacent_refs_keep_leading_space_boundary", text: "src/a.ts src/b.ts" },
    { id: "punctuation_and_quotes", text: "Open (src/a.ts), 'src/b.ts' and \"src/c.ts\"!" },
    { id: "line_start_and_end_of_line", text: "first line\nsrc/a.ts\ntrailing text" },
    { id: "reject_unterminated_lookahead", text: "src/a.tsX and src/b.ts-" },
    { id: "normalize_schema_prefixes", text: "src/shared/schemas/a.ts src/schemas/b.ts other/c.ts" },
    { id: "duplicates_keep_first_order", text: "src/a.ts then src/a.ts and src/b.ts" },
  ];
  return cases.map((testCase) => ({
    id: testCase.id,
    text: testCase.text,
    expected: jsonClone(analyzeHeuristic(testCase.text).referencedFiles ?? []),
  }));
}

function buildParseAnalysisCases(): JSONValue[] {
  const cases: ReadonlyArray<{ readonly id: string; readonly content: string }> = [
    { id: "valid_full", content: validAnalysisCoreJson() },
    {
      id: "valid_defaults_and_unknown_members",
      content: JSON.stringify({
        goals: [{ description: "Goal", explicit: true, priority: 1 }],
        requirements: [{ description: "Req", confidence: 0.5 }],
        constraints: [],
        acceptanceCriteria: [],
        ambiguities: [{ description: "Unclear", impact: "medium" }],
        actionabilityScore: 60,
        complexity: "simple",
        taskType: "test",
        tags: [],
        referencedFiles: [],
        extra: "stripped",
      }),
    },
    { id: "invalid_json", content: "not json" },
    {
      id: "invalid_schema",
      content: JSON.stringify({ ...JSON.parse(validAnalysisCoreJson()), actionabilityScore: 101 }),
    },
  ];
  return cases.map((testCase) => {
    let ok = false;
    let expected = "";
    try {
      const parsed = RequestAnalysisCoreSchema.safeParse(JSON.parse(testCase.content.trim()));
      if (parsed.success) {
        ok = true;
        expected = JSON.stringify(parsed.data, null, 2);
      }
    } catch {
      ok = false;
    }
    return { id: testCase.id, content: testCase.content, ok, expected_json: expected };
  });
}

async function buildPromptContextCases(): Promise<JSONValue[]> {
  const firstReply = validAnalysisCoreJson();
  const withRole = await captureAnalysisPrompts(
    "Implement the cache layer in src/services/cache.ts.",
    { agentRole: "coder", priority: "high" },
    firstReply,
  );
  const empty = await captureAnalysisPrompts("Fix the bug.", {}, firstReply);
  const memoryText = "Known project files: src/memory.ts\nPrefer concise plans.";
  const withoutMemory = await captureAnalysisPrompts(
    "Implement the cache layer in src/services/cache.ts.",
    { agentRole: "coder", priority: "normal" },
    firstReply,
  );
  const memory: EnhancedRequest = {
    originalRequest: "Implement the cache layer in src/services/cache.ts.",
    memories: [],
    memoryContext: memoryText,
    metadata: { memoriesRetrieved: 0, searchTime: 0 },
  };
  const withMemory = await captureAnalysisPrompts(
    "Implement the cache layer in src/services/cache.ts.",
    { agentRole: "coder", priority: "normal", memories: memory },
    firstReply,
  );
  return [
    {
      id: "agent_role_and_priority",
      text: "Implement the cache layer in src/services/cache.ts.",
      context: { agent_role: "coder", priority: "high" },
      first_reply: firstReply,
      expected: jsonClone(withRole),
    },
    {
      id: "empty_context",
      text: "Fix the bug.",
      context: {},
      first_reply: firstReply,
      expected: jsonClone(empty),
    },
    {
      id: "memory_deferred",
      text: "Implement the cache layer in src/services/cache.ts.",
      context: { agent_role: "coder", priority: "normal" },
      memory_text: memoryText,
      first_reply: firstReply,
      expected: jsonClone(withoutMemory),
      kept_with_memory: jsonClone(withMemory),
      divergence: "The kept prompts include session memory; Go defers the memory text in Phase 263.",
    },
  ];
}

async function buildFallbackCases(): Promise<JSONValue[]> {
  const cases: ReadonlyArray<{ readonly id: string; readonly text: string }> = [
    { id: "short_request", text: "Add caching." },
    {
      id: "long_request",
      text: "Implement the cache layer and update every caller across the repository with tests and documentation.",
    },
  ];
  const out: JSONValue[] = [];
  for (const testCase of cases) {
    const { provider } = analysisScriptedProvider([{ kind: "error", message: "network error" }]);
    // SAFETY: the scripted provider and validator match the LlmAnalyzer constructor contracts.
    const analyzer = new LlmAnalyzer(provider as never, createOutputValidator({ autoRepair: false }) as never);
    // SAFETY: the fallback case passes an empty analysis context that analyze reads safely.
    const result = fixedAnalysisResult(await analyzer.analyze(testCase.text, {} as never));
    out.push({ id: testCase.id, text: testCase.text, expected_json: JSON.stringify(result, null, 2) });
  }
  return out;
}

async function buildCompleteAnalysisCases(): Promise<JSONValue[]> {
  const cases: ReadonlyArray<{ readonly id: string; readonly text: string }> = [
    { id: "simple_goal_fallback", text: "Implement the login page with tests." },
    { id: "frontmatter_heading_skipped", text: "---\n# Heading\n\nImplement the cache layer.\n" },
    { id: "low_actionability", text: "Phase 1: maybe fix the thing? It should work? Could add tests?" },
    { id: "empty", text: "" },
  ];
  const out: JSONValue[] = [];
  for (const testCase of cases) {
    const analyzer = new RequestAnalyzer({ mode: AnalysisMode.HEURISTIC });
    const result = fixedAnalysisResult(await analyzer.analyze(testCase.text));
    out.push({ id: testCase.id, text: testCase.text, expected_json: JSON.stringify(result, null, 2) });
  }
  return out;
}

async function buildMergeFileRefCases(): Promise<JSONValue[]> {
  const cases: ReadonlyArray<{ readonly id: string; readonly text: string; readonly llmFiles: string[] }> = [
    { id: "merge_keeps_both", text: "Implement caching in src/services/cache.ts.", llmFiles: ["tests/llm.ts"] },
    {
      id: "merge_deduplicates",
      text: "Implement caching in src/services/cache.ts.",
      llmFiles: ["src/services/cache.ts"],
    },
  ];
  const out: JSONValue[] = [];
  for (const testCase of cases) {
    const reply = validAnalysisCoreJson({ referencedFiles: jsonClone(testCase.llmFiles) });
    const { provider } = analysisScriptedProvider([
      { kind: "content", content: reply },
      { kind: "content", content: reply },
    ]);
    const analyzer = new RequestAnalyzer(
      { mode: AnalysisMode.LLM },
      provider,
      createOutputValidator({ autoRepair: false }),
    );
    const result = await analyzer.analyze(testCase.text, {});
    const heuristic = analyzeHeuristic(testCase.text);
    out.push({
      id: testCase.id,
      text: testCase.text,
      llm_referenced_files: jsonClone(testCase.llmFiles),
      heuristic_referenced_files: jsonClone(heuristic.referencedFiles ?? []),
      expected_referenced_files: jsonClone(result.referencedFiles),
    });
  }
  return out;
}

async function buildSaveAnalysisFixture(scratch: string): Promise<JSONValue> {
  const reply = validAnalysisCoreJson({
    goals: [{ description: "Implement caching", explicit: true, priority: 1 }],
    ambiguities: [{
      description: "Cache scope unclear",
      impact: "medium",
      interpretations: ["per-request"],
      clarificationQuestion: "Should the cache be shared?",
    }],
    actionabilityScore: 80,
    complexity: "medium",
    taskType: "feature",
    tags: ["implement", "cache"],
    referencedFiles: ["src/cache.ts"],
  });
  const { provider } = analysisScriptedProvider([
    { kind: "content", content: reply },
    { kind: "content", content: reply },
  ]);
  const analyzer = new RequestAnalyzer(
    { mode: AnalysisMode.LLM },
    provider,
    createOutputValidator({ autoRepair: false }),
  );
  const result = fixedAnalysisResult(await analyzer.analyze("Implement caching in src/cache.ts.", {}));
  const requestPath = join(scratch, "saved-analysis.md");
  await saveAnalysis(requestPath, result);
  const saved = await Deno.readTextFile(join(scratch, "saved-analysis_analysis.json"));
  return { analysis: jsonClone(result), expected_json: saved };
}

interface IAnalysisRequestProbe {
  readonly text: string;
  tags?: string[];
  taskType?: string;
  filePaths?: string[];
  readonly context: { analysis?: IRequestAnalysis };
}

async function buildApplyAnalysisCases(): Promise<JSONValue[]> {
  const specs: ReadonlyArray<{
    readonly id: string;
    readonly text: string;
    readonly tags: string[];
    readonly task_type: string;
    readonly file_paths: string[];
  }> = [
    {
      id: "union_frontmatter_and_analysis_tags",
      text: "Implement the login feature in src/app/login.ts.",
      tags: ["frontend"],
      task_type: "",
      file_paths: ["old.ts"],
    },
    {
      id: "deduplicate_existing_tags",
      text: "Refactor the cache in src/services/cache.ts.",
      tags: ["refactor", "existing"],
      task_type: "feature",
      file_paths: [],
    },
  ];
  const out: JSONValue[] = [];
  for (const spec of specs) {
    const analyzer = new RequestAnalyzer({ mode: AnalysisMode.HEURISTIC });
    const analysis = fixedAnalysisResult(await analyzer.analyze(spec.text));
    const request: IAnalysisRequestProbe = {
      text: spec.text,
      tags: [...spec.tags],
      taskType: spec.task_type,
      filePaths: [...spec.file_paths],
      context: {},
    };
    // SAFETY: the probe request object contains every field that applyAnalysisToRequest reads.
    applyAnalysisToRequest(request as never, analysis);
    out.push({
      id: spec.id,
      request: {
        text: spec.text,
        tags: jsonClone(spec.tags),
        task_type: spec.task_type,
        file_paths: jsonClone(spec.file_paths),
      },
      analysis_json: JSON.stringify(analysis, null, 2),
      expected: {
        tags: jsonClone(request.tags ?? []),
        task_type: request.taskType ?? "",
        file_paths: jsonClone(request.filePaths ?? []),
      },
    });
  }
  return out;
}

function modeFixtureText(spec: IAnalysisModeSpec): string {
  if (spec.text !== undefined) return spec.text;
  if (!spec.text_repeat) throw new Error(`${spec.id}: text or text_repeat is required`);
  return `${spec.text_repeat.char.repeat(spec.text_repeat.count)}${spec.text_repeat.suffix}`;
}

async function recordAnalysisModeCase(spec: IAnalysisModeSpec): Promise<JSONValue> {
  const text = modeFixtureText(spec);
  const context = analysisContextObject(spec.context);
  let provider: IModelProvider;
  let calls: IAnalysisCallRecord[] = [];
  if (spec.silent_provider) {
    provider = {
      id: "silent",
      generate: () => Promise.reject(new Error("provider error")),
    };
  } else {
    const scripted = analysisScriptedProvider(spec.responses);
    provider = scripted.provider;
    calls = scripted.calls;
  }
  const analyzer = new RequestAnalyzer(
    { mode: analysisModeOf(spec.mode), actionabilityThreshold: spec.actionability_threshold },
    provider,
    createOutputValidator({ autoRepair: false }),
  );
  const result = fixedAnalysisResult(await analyzer.analyze(text, context));
  const out: Record<string, JSONValue> = {
    id: spec.id,
    mode: spec.mode,
    actionability_threshold: spec.actionability_threshold,
    context: jsonClone(spec.context),
    responses: jsonClone(spec.responses),
    expected_json: JSON.stringify(result, null, 2),
    calls: jsonClone(calls),
  };
  if (spec.text !== undefined) out.text = spec.text;
  else out.text_repeat = jsonClone(spec.text_repeat!);
  if (spec.silent_provider) {
    out.divergence = "Go refuses a prompt above leaf.MaxPlanningPromptBytes before provider send; kept calls generate.";
  }
  return out;
}

async function buildRequestAnalysisFile(scratch: string): Promise<IRecordedFile> {
  return await withFixedAnalysisClock(async () => {
    const heuristic = await recordHeuristicReferenceCases();
    const parseAnalysis = buildParseAnalysisCases();
    const prompts = await buildPromptContextCases();
    const fallback = await buildFallbackCases();
    const complete = await buildCompleteAnalysisCases();
    const mergeFileRefs = await buildMergeFileRefCases();
    const saveAnalysisFixture = await buildSaveAnalysisFixture(scratch);
    const applyAnalysis = await buildApplyAnalysisCases();

    const validFirst = validAnalysisCoreJson();
    const reviewerReply = validAnalysisCoreJson({
      goals: [{ description: "Refined goal from reviewer", explicit: true, priority: 1 }],
      actionabilityScore: 80,
      complexity: "medium",
      taskType: "refactor",
      tags: ["refactor"],
      referencedFiles: ["tests/reviewer.ts"],
    });
    const modeSpecs: readonly IAnalysisModeSpec[] = [
      {
        id: "heuristic_mode",
        mode: "heuristic",
        actionability_threshold: 60,
        text: "Refactor the cache service in src/services/cache.ts.",
        context: { agent_role: "coder", priority: "high" },
        responses: [],
      },
      {
        id: "llm_valid_with_reviewer",
        mode: "llm",
        actionability_threshold: 60,
        text: "Implement caching in src/services/cache.ts.",
        context: { priority: "normal" },
        responses: [{ kind: "content", content: validFirst }, { kind: "content", content: reviewerReply }],
      },
      {
        id: "llm_valid_invalid_reviewer",
        mode: "llm",
        actionability_threshold: 60,
        text: "Implement caching in src/services/cache.ts.",
        context: {},
        responses: [{ kind: "content", content: validFirst }, { kind: "content", content: "not json" }],
      },
      {
        id: "llm_valid_failed_reviewer",
        mode: "llm",
        actionability_threshold: 60,
        text: "Implement caching in src/services/cache.ts.",
        context: {},
        responses: [{ kind: "content", content: validFirst }, { kind: "error", message: "reviewer failed" }],
      },
      {
        id: "llm_invalid_first_reply",
        mode: "llm",
        actionability_threshold: 60,
        text: "Implement caching in src/services/cache.ts.",
        context: {},
        responses: [{ kind: "content", content: "not json" }],
      },
      {
        id: "llm_provider_error",
        mode: "llm",
        actionability_threshold: 60,
        text: "Implement caching in src/services/cache.ts.",
        context: {},
        responses: [{ kind: "error", message: "network error" }],
      },
      {
        id: "hybrid_above_threshold",
        mode: "hybrid",
        actionability_threshold: 60,
        text: "Fix the parser in src/parser.ts.",
        context: {},
        responses: [],
      },
      {
        id: "hybrid_below_threshold_llm",
        mode: "hybrid",
        actionability_threshold: 60,
        text: "Phase 1: maybe fix the thing? It should work? Could add tests?",
        context: { agent_role: "coder", priority: "critical" },
        responses: [{ kind: "content", content: validFirst }, { kind: "content", content: reviewerReply }],
      },
      {
        id: "llm_prompt_too_large",
        mode: "llm",
        actionability_threshold: 60,
        text_repeat: { char: "x", count: 262200, suffix: " implement" },
        context: {},
        responses: [],
        silent_provider: true,
      },
    ];
    const modes: JSONValue[] = [];
    for (const spec of modeSpecs) modes.push(await recordAnalysisModeCase(spec));

    return header("request_analysis.json", {
      fixed_now: ANALYSIS_FIXED_NOW,
      heuristic,
      file_references: buildFileReferenceCases(),
      parse_analysis: parseAnalysis,
      prompts,
      fallback,
      complete,
      merge_file_refs: mergeFileRefs,
      save_analysis: saveAnalysisFixture,
      apply_analysis: applyAnalysis,
      modes,
    });
  });
}

async function main(): Promise<void> {
  registerProviders();
  const scratch = Deno.env.get("TMPDIR");
  if (!scratch) throw new Error("TMPDIR is required");
  const fixtureRoot = join(scratch, "fixture-portal");
  await createFixtureTree(fixtureRoot);
  const config = ConfigSchema.parse({ system: { root: fixtureRoot } });
  const registry = new ToolRegistry({ config, baseDir: fixtureRoot });

  const catalog = readOnlyEditorTools();
  const nativeDefinitions = buildNativeToolDefinitions(catalog);
  const { confinement, tokenCap } = await buildConfinementAndCapCases(registry, fixtureRoot);
  const planningToolsFile = header("planning_tools.json", {
    catalog: jsonClone(catalog),
    native_definitions: jsonClone(nativeDefinitions),
    round_policy: buildRoundPolicyCases(),
    skill_tools: buildSkillToolsCases(),
    portal_operation: buildPortalOperationCases(),
    canonicalize: buildCanonicalizeCases(registry),
    confinement,
    token_cap: tokenCap,
  });

  const files: IRecordedFile[] = [
    planningToolsFile,
    await buildPlanningLoopFile(registry, fixtureRoot),
    buildCompatibleChatToolsFile(),
    await buildMockToolCallsFile(scratch),
    await buildReadToolsFile(registry, fixtureRoot),
    await buildSkillMatchFile(scratch),
    await buildRequestAnalysisFile(scratch),
  ];
  await Deno.stdout.write(new TextEncoder().encode(JSON.stringify(files)));
}

await main();
