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
import { MockStrategy, PortalOperation, ProviderType, ToolName, ToolsRoundLoop, ToolsRoundMode } from "@exaix/core";
import type { ILogEvent, IToolResult, JSONValue, LogMetadata, Opt, Reason } from "@exaix/core/types";
import type { IEventLogger } from "@exaix/core/logger";
import { AiTokenEstimatorTokenizer } from "../../packages/core/src/func/tokenizer.ts";
import { ConfigSchema } from "../../packages/schemas/src/config.ts";
import { resolveToolsRoundPolicy } from "../../packages/schemas/src/tools_round_policy.ts";
import type { IPortalPermissions } from "../../packages/schemas/src/portal_permissions.ts";
import { readOnlyEditorTools } from "../../packages/tool-runtime/src/tool_schemas.ts";
import { canonicalizeForRegistry } from "../../packages/tool-runtime/src/tool_call_canonicalizer.ts";
import { ToolRegistry } from "../../packages/tool-runtime/src/tool_registry.ts";
import { resolveEffectiveSkillTools } from "../../packages/execution/src/skill_tools_derivation.ts";
import { buildNativeToolDefinitions } from "../../packages/execution/src/native_tool_turns.ts";
import { PlanningToolLoop } from "../../packages/execution/src/planning_tool_loop.ts";
import { checkPortalOperationAllowed } from "../../packages/portal/src/portal_permissions.ts";
import { buildOpenAiMessages } from "../../packages/ai/src/provider_common_utils.ts";
import type { OpenAIResponse } from "../../packages/ai/src/provider_common_utils.ts";
import type { IGenerateResult, IProviderToolCall } from "../../packages/ai/src/providers/common.ts";
import type {
  IModelOptions,
  INativeConversationSnapshot,
  IProviderToolRound,
  IProviderTurn,
} from "../../packages/ai/src/types.ts";
import { ensureProviderRegistryInitialized } from "../../packages/ai/src/provider_factory.ts";
import { ProviderRegistry } from "../../packages/ai/src/provider_registry.ts";
import {
  hashPrompt,
  type IRecordedResponse,
  MockLLMProvider,
} from "../../packages/ai/src/providers/mock_llm_provider.ts";
import { assistantArtifactOf } from "../../packages/ai/src/providers/mock_llm_fixture_contract.ts";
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

function sanitizeValue(value: JSONValue, fixtureRoot: string): JSONValue {
  if (typeof value === "string") {
    return value.replaceAll(fixtureRoot, FIXTURE_ROOT_PLACEHOLDER);
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, fixtureRoot));
  }
  if (value !== null && typeof value === "object") {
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
  const assertWithinPortal = Reflect.get(loop, "assertWithinPortal") as (
    params: Record<string, JSONValue>,
    alias: string,
    root: string,
  ) => Promise<string | undefined>;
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
  if (cloned && typeof cloned === "object" && !Array.isArray(cloned) && cloned.data) {
    if (tool === ToolName.LIST_DIRECTORY && typeof cloned.data === "object" && !Array.isArray(cloned.data)) {
      const entries = cloned.data.entries;
      if (Array.isArray(entries)) {
        entries.sort((a, b) => {
          const left = String((a as Record<string, JSONValue>).name ?? "");
          const right = String((b as Record<string, JSONValue>).name ?? "");
          return left < right ? -1 : left > right ? 1 : 0;
        });
      }
    } else if (tool === ToolName.SEARCH_FILES && typeof cloned.data === "object" && !Array.isArray(cloned.data)) {
      const files = cloned.data.files;
      if (Array.isArray(files)) {
        files.sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
      }
    } else if (tool === ToolName.GREP_SEARCH && Array.isArray(cloned.data)) {
      cloned.data.sort((a, b) => {
        const left = a as Record<string, JSONValue>;
        const right = b as Record<string, JSONValue>;
        const lf = String(left.file ?? "");
        const rf = String(right.file ?? "");
        if (lf !== rf) return lf < rf ? -1 : 1;
        return Number(left.line ?? 0) - Number(right.line ?? 0);
      });
    }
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
  ];
  await Deno.stdout.write(new TextEncoder().encode(JSON.stringify(files)));
}

await main();
