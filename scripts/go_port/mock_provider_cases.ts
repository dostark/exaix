#!/usr/bin/env -S deno run -A
/**
 * @module GoPortMockProviderCases
 * @path scripts/go_port/mock_provider_cases.ts
 * @description Authored inputs for the pinned mock provider, token, pricing and rate limit oracle.
 * @architectural-layer Tooling
 * Usage: imported by the mock provider reference recorder.
 */

import type { Opt, Reason } from "@exaix/core/types";
import type { TJsonValue } from "./snapshot_manifest.ts";

type TJsonObject = Readonly<Record<string, TJsonValue>>;

/** One provider selection case: an authored config and the boot environment. */
export interface ISelectionCase {
  readonly id: string;
  readonly config: string;
  readonly env: Readonly<Record<string, string>>;
  readonly goReason?: string;
  readonly goModel?: string;
  readonly divergence?: string;
}

/** One raw fixture file. A divergence names a recorded difference that Go keeps on purpose. */
export interface IContractCase {
  readonly id: string;
  readonly raw: string;
  readonly divergence?: string;
}

/** A recording set for the unique call site check. An undefined entry has no call site. */
export interface IUniqueCase {
  readonly id: string;
  readonly sites: readonly Opt<TJsonObject, Reason.OptionalInput>[];
}

/** An input expectation checked against a prompt with no prior turn, round or tool choice. */
export interface IExpectationCase {
  readonly id: string;
  readonly expectedInput: TJsonObject;
  readonly prompt: string;
}

/** A raw judge response and the criteria that the caller requests. */
export interface IJudgeCase {
  readonly id: string;
  readonly response: string;
  readonly criteria: readonly string[];
}

/** A mock built with explicit options, and the calls made to it. */
export interface IConstructedCase {
  readonly id: string;
  readonly strategy: string;
  readonly responses?: readonly string[];
  readonly errorMessage?: string;
  readonly calls: number;
  readonly goReason?: string;
  readonly divergence?: string;
}

/** A recorded fixture before its hash is filled in by the oracle. */
export interface IAuthoredFixture {
  readonly name: string;
  readonly prompt?: string;
  readonly record: TJsonObject;
}

/** One replay scenario: fixtures, strict mode and an ordered call list. */
export interface IReplayScenario {
  readonly id: string;
  readonly strict: boolean;
  readonly patterns: boolean;
  readonly fixtures: readonly IAuthoredFixture[];
  readonly calls: readonly TJsonObject[];
}

/** One rate limiter scenario: limits, an inner provider kind and timed calls. */
export interface IRateScenario {
  readonly id: string;
  readonly compatible: boolean;
  readonly globalCapUsd?: number;
  readonly limits: Readonly<Record<string, number | null>>;
  readonly calls: readonly TJsonObject[];
}

/** The reference files this recorder owns, one per area. */
export const MOCK_PROVIDER_FIXTURES = {
  selection: "provider_selection.json",
  mock: "mock_provider.json",
  tokens: "token_measure.json",
  pricing: "provider_pricing.json",
  rate: "rate_limit.json",
} as const;

const SYSTEM = "[system]\n";

function ai(lines: readonly string[]): string {
  return `${SYSTEM}[ai]\n${lines.join("\n")}\n`;
}

const DEEPSEEK = ai(['provider = "openai-chat"', "[ai.compatible]", 'profile = "deepseek"']);
const UNPORTED = ["anthropic", "openai", "google", "ollama", "openrouter", "claude-cli", "opencode-cli", "codex-cli"];
const CAPTURE_DIVERGENCE = "Go refuses every capture request because capture is not ported.";
const DEEPSEEK_FLASH = { goModel: "deepseek-flash", divergence: "Go defaults the deepseek profile to deepseek-flash." };

export const SELECTION_CASES: readonly ISelectionCase[] = [
  { id: "no-ai-section", config: SYSTEM, env: {} },
  { id: "config-mock-pattern", config: ai(['provider = "mock"', "[ai.mock]", 'strategy = "pattern"']), env: {} },
  {
    id: "config-mock-recorded-fixtures",
    config: ai(['provider = "mock"', "[ai.mock]", 'strategy = "recorded"', 'fixtures_dir = "fixtures"']),
    env: {},
  },
  { id: "config-mock-failing", config: ai(['provider = "mock"', "[ai.mock]", 'strategy = "failing"']), env: {} },
  { id: "config-mock-slow", config: ai(['provider = "mock"', "[ai.mock]", 'strategy = "slow"']), env: {} },
  { id: "config-mock-scripted", config: ai(['provider = "mock"', "[ai.mock]", 'strategy = "scripted"']), env: {} },
  { id: "config-mock-model", config: ai(['provider = "mock"', 'model = "mock-large"']), env: {} },
  { id: "config-strict", config: ai(['provider = "mock"', "[ai.mock]", "strict = true"]), env: {} },
  {
    id: "env-strict-zero-overrides-config",
    config: ai(['provider = "mock"', "[ai.mock]", "strict = true"]),
    env: { MOCK_STRICT: "0" },
  },
  { id: "env-strict-one", config: SYSTEM, env: { MOCK_STRICT: "1" } },
  { id: "env-strict-true-word", config: SYSTEM, env: { MOCK_STRICT: "true" } },
  { id: "env-mock-over-config", config: DEEPSEEK, env: { EXA_LLM_PROVIDER: "mock" } },
  { id: "env-mixed-case-padded", config: SYSTEM, env: { EXA_LLM_PROVIDER: "  MOCK " } },
  { id: "env-empty-uses-config", config: DEEPSEEK, env: { EXA_LLM_PROVIDER: "" }, ...DEEPSEEK_FLASH },
  { id: "env-unknown-falls-back", config: DEEPSEEK, env: { EXA_LLM_PROVIDER: "nonesuch" } },
  { id: "env-unregistered-kept-type", config: SYSTEM, env: { EXA_LLM_PROVIDER: "vertex-ai" } },
  { id: "config-unregistered-kept-type", config: ai(['provider = "llamacpp"']), env: {} },
  { id: "env-model-overrides-mock", config: SYSTEM, env: { EXA_LLM_MODEL: "mock-env-model" } },
  { id: "config-deepseek", config: DEEPSEEK, env: {}, ...DEEPSEEK_FLASH },
  {
    id: "config-openai-with-model",
    config: ai(['provider = "openai-chat"', 'model = "gpt-6-luna"', "[ai.compatible]", 'profile = "openai"']),
    env: {},
  },
  {
    id: "config-compatible-model",
    config: ai(['provider = "openai-chat"', "[ai.compatible]", 'profile = "deepseek"', 'model = "deepseek-v4-pro"']),
    env: {},
  },
  {
    id: "env-model-overrides-deepseek",
    config: DEEPSEEK,
    env: { EXA_LLM_MODEL: "deepseek-v4-flash" },
    goReason: "profile_mismatch",
    divergence: "Go accepts only deepseek-flash and deepseek-v4-pro on the deepseek profile.",
  },
  { id: "env-model-selects-deepseek-pro", config: DEEPSEEK, env: { EXA_LLM_MODEL: "deepseek-v4-pro" } },
  { id: "env-openai-chat-without-profile", config: SYSTEM, env: { EXA_LLM_PROVIDER: "openai-chat" } },
  ...UNPORTED.map((name) => ({
    id: `env-unported-${name}`,
    config: SYSTEM,
    env: { EXA_LLM_PROVIDER: name },
    goReason: "provider_unsupported",
  })),
  {
    id: "config-unported-anthropic",
    config: ai(['provider = "anthropic"']),
    env: {},
    goReason: "provider_unsupported",
  },
  {
    id: "capture-with-mock",
    config: SYSTEM,
    env: { EXA_CAPTURE_FIXTURES_DIR: "captured" },
    goReason: "capture_unsupported",
    divergence: CAPTURE_DIVERGENCE,
  },
  {
    id: "capture-with-deepseek",
    config: DEEPSEEK,
    env: { EXA_CAPTURE_FIXTURES_DIR: "captured" },
    goReason: "capture_unsupported",
  },
];

/** Prompts that exercise the hash and the default pattern table. */
export const HASH_PROMPTS: readonly string[] = [
  "",
  "a",
  "Hello, world!",
  "Implement the login page with tests.",
  "Привет, мир 👋",
  "x".repeat(4096),
  "\u0000",
  "\uffff\r\n",
  "é".repeat(997),
];

export const PATTERN_PROMPTS: readonly string[] = [
  "You are the Plan Amendment specialist. Amend the plan.",
  "You are a request intent analyzer. SIMULATE_DRIFT_TRIGGER",
  "## Execution Context (SYSTEM CONTROLLED)\nSIMULATE_DRIFT_TRIGGER",
  "## Execution Context (SYSTEM CONTROLLED)\nCorrected Refactor",
  "AGENT ROLE: coder\nAVAILABLE TOOLS: read_file\nSIMULATE_DRIFT_TRIGGER",
  "AGENT ROLE: coder\nAVAILABLE TOOLS: read_file\n(amended)",
  "You are a request intent analyzer. Analyze the request.",
  "AVAILABLE TOOLS:\n- read_file",
  "You are executing a plan. Performing step 2.",
  "## Step 1\nSummarise the input.",
  "AGENT ROLE: reviewer\nAVAILABLE TOOLS: read_file\nReview the change.",
  "Implement the login page with tests.",
  "Please fix the bug in the parser.",
  "There is an issue with the build.",
  "Hello there.",
  "",
  "SIMULATE_DRIFT_TRIGGER only.",
  "Please Verify The Fix.",
  "Performing step 3: write the file.",
  "Performing step 3: review the module.",
  "AGENT ROLE: coder, AVAILABLE TOOLS: none. Performing step 1.",
  "notes\rAVAILABLE TOOLS: read_file",
  "notes\u2028AVAILABLE TOOLS: read_file",
  "##\u00a0Step 2\nwork",
  "intro\u2029## Step 3\nwork",
  "Current Step: 1\n## Step 1\nwork",
  "PLEASE FIX THE BUG.",
  "\u017ftep 1 now",
  "\u212aeep the IMPLEMENTATION",
  "STEP 12 next",
];

const RECORDED_AT = "2026-12-01T00:00:00.000Z";
const SITE = { scenarioId: "smoke", stepId: "plan", callIndex: 0 };
/** The strict preview keeps 120 UTF-16 units. An emoji at unit 119 has its pair split by the cut. */
const PREVIEW_UNITS_BEFORE_SPLIT = 119;
const SPLIT_PREVIEW_PROMPT = "a".repeat(PREVIEW_UNITS_BEFORE_SPLIT) + "\u{1F600} tail";
const FLOW_SITE = { scenarioId: "smoke", stepId: "plan", flowStepId: "draft", callIndex: 0 };
const JUDGE_OK = JSON.stringify({ criteriaScores: { accuracy: { score: 0.9 } }, feedback: "ok", suggestions: [] });

function fixture(name: string, record: TJsonObject, prompt: Opt<string, Reason.OptionalInput>): IAuthoredFixture {
  const preview = prompt ?? "";
  return {
    name,
    prompt,
    record: {
      promptPreview: preview,
      model: "recorded-model",
      tokens: { input: 11, output: 22 },
      recordedAt: RECORDED_AT,
      ...record,
    },
  };
}

export const REPLAY_SCENARIOS: readonly IReplayScenario[] = [
  {
    id: "hash-and-preview",
    strict: false,
    patterns: true,
    fixtures: [
      fixture("hash.json", { response: "by hash", cost_usd: 0.0123 }, "Exact recorded prompt"),
      fixture(
        "preview.json",
        { promptHash: "0000000000000000", promptPreview: "Starts with", response: "by preview" },
        undefined,
      ),
    ],
    calls: [
      { prompt: "Exact recorded prompt" },
      { prompt: "Starts with this text" },
      { prompt: "Start" },
      { prompt: "Implement the login page with tests." },
    ],
  },
  {
    id: "strict-miss",
    strict: true,
    patterns: true,
    fixtures: [fixture("one.json", { response: "only" }, "Known prompt")],
    calls: [
      { prompt: "Known prompt" },
      { prompt: "Unknown prompt" },
      { prompt: "Unknown", callSite: SITE },
      { prompt: SPLIT_PREVIEW_PROMPT },
    ],
  },
  {
    id: "no-patterns-miss",
    strict: false,
    patterns: false,
    fixtures: [fixture("one.json", { response: "only" }, "Known prompt")],
    calls: [{ prompt: "Unknown prompt" }, { prompt: "Unknown", callSite: SITE }],
  },
  {
    id: "call-site",
    strict: false,
    patterns: true,
    fixtures: [
      fixture("site.json", { response: "site reply", callSite: SITE, cost_usd: 0 }, "Site prompt"),
      fixture("flow.json", { response: "flow reply", callSite: FLOW_SITE }, "Flow prompt"),
      fixture("failure.json", {
        response: "",
        callSite: { ...SITE, callIndex: 1 },
        error: "rate limited upstream",
      }, "Failure prompt"),
      fixture("tools.json", {
        response: "with tools",
        callSite: { ...SITE, callIndex: 2 },
        toolCalls: [{ id: "call-1", name: "read_file", input: { path: "a.ts" } }],
      }, "Tools prompt"),
    ],
    calls: [
      { prompt: "Site prompt", callSite: SITE },
      { prompt: "Site prompt changed", callSite: SITE },
      { prompt: "Flow prompt", callSite: FLOW_SITE },
      { prompt: "Failure prompt", callSite: { ...SITE, callIndex: 1 } },
      { prompt: "Tools prompt", callSite: { ...SITE, callIndex: 2 } },
      { prompt: "Implement it", callSite: { ...SITE, callIndex: 9 } },
    ],
  },
  {
    id: "judge-contract",
    strict: true,
    patterns: false,
    fixtures: [
      fixture("judge-ok.json", { response: JUDGE_OK, callSite: { ...SITE, stepId: "judge" } }, "Judge prompt"),
      fixture("judge-agent.json", {
        response: "<content>not json</content>",
        callSite: { ...SITE, stepId: "judge", callIndex: 1 },
      }, "Judge prompt"),
    ],
    calls: [
      { prompt: "Judge prompt", callSite: { ...SITE, stepId: "judge" }, contract: ["accuracy"] },
      { prompt: "Judge prompt", callSite: { ...SITE, stepId: "judge" }, contract: ["accuracy", "style"] },
      { prompt: "Judge prompt", callSite: { ...SITE, stepId: "judge", callIndex: 1 }, contract: ["accuracy"] },
      { prompt: "Judge prompt", callSite: { ...SITE, stepId: "judge", callIndex: 1 } },
    ],
  },
  {
    id: "input-expectations",
    strict: true,
    patterns: false,
    fixtures: [
      fixture("includes.json", {
        response: "includes ok",
        callSite: { ...SITE, stepId: "expect" },
        expectedInput: { promptIncludes: ["login"], promptExcludes: ["password"] },
      }, "Build the login page"),
      fixture("prior.json", {
        response: "prior",
        callSite: { ...SITE, stepId: "expect", callIndex: 1 },
        expectedInput: { priorTurnResultIncludes: ["done"] },
      }, "Next turn"),
      fixture("round.json", {
        response: "round",
        callSite: { ...SITE, stepId: "expect", callIndex: 2 },
        expectedInput: {
          priorRoundCalls: [{ toolUseId: "t1", index: 0, toolName: "read_file", input: {}, resultIncludes: "x" }],
        },
      }, "Round turn"),
      fixture("parallel-on.json", {
        response: "parallel required",
        callSite: { ...SITE, stepId: "expect", callIndex: 3 },
        expectedInput: { expectedParallelDisabled: true },
      }, "Parallel turn"),
      fixture("parallel-off.json", {
        response: "parallel forbidden",
        callSite: { ...SITE, stepId: "expect", callIndex: 4 },
        expectedInput: { expectedParallelDisabled: false },
      }, "Parallel turn"),
    ],
    calls: [
      { prompt: "Build the login page", callSite: { ...SITE, stepId: "expect" } },
      { prompt: "Build the signup page", callSite: { ...SITE, stepId: "expect" } },
      { prompt: "Build the login page with password", callSite: { ...SITE, stepId: "expect" } },
      { prompt: "Next turn", callSite: { ...SITE, stepId: "expect", callIndex: 1 } },
      { prompt: "Round turn", callSite: { ...SITE, stepId: "expect", callIndex: 2 } },
      { prompt: "Parallel turn", callSite: { ...SITE, stepId: "expect", callIndex: 3 } },
      { prompt: "Parallel turn", callSite: { ...SITE, stepId: "expect", callIndex: 4 } },
    ],
  },
  {
    id: "duplicate-site-lenient",
    strict: false,
    patterns: true,
    fixtures: [
      fixture("a.json", { response: "first", callSite: SITE }, "Dup prompt"),
      fixture("b.json", { response: "second", callSite: SITE }, "Dup prompt"),
    ],
    calls: [{ prompt: "Dup prompt", callSite: SITE }],
  },
  {
    id: "duplicate-site-strict",
    strict: true,
    patterns: true,
    fixtures: [
      fixture("a.json", { response: "first", callSite: SITE }, "Dup prompt"),
      fixture("b.json", { response: "second", callSite: SITE }, "Dup prompt"),
    ],
    calls: [],
  },
];

const EMPTY_LIST_DIVERGENCE = "Go refuses an empty reply list instead of returning no content.";

export const CONSTRUCTED_CASES: readonly IConstructedCase[] = [
  { id: "scripted-rotation", strategy: "scripted", responses: ["first", "second", "third"], calls: 4 },
  { id: "scripted-default", strategy: "scripted", calls: 2 },
  {
    id: "scripted-empty",
    strategy: "scripted",
    responses: [],
    calls: 2,
    goReason: "mock_scripted_empty",
    divergence: EMPTY_LIST_DIVERGENCE,
  },
  { id: "slow-rotation", strategy: "slow", responses: ["first", "second"], calls: 3 },
  {
    id: "slow-empty",
    strategy: "slow",
    responses: [],
    calls: 1,
    goReason: "mock_scripted_empty",
    divergence: EMPTY_LIST_DIVERGENCE,
  },
  { id: "failing-message", strategy: "failing", errorMessage: "custom failure", calls: 2 },
  { id: "failing-default", strategy: "failing", calls: 1 },
];

/** Raw fixture files for the contract validator, as JSON text. */
const VALID = {
  promptHash: "0011223344556677",
  promptPreview: "p",
  response: "r",
  model: "m",
  tokens: { input: 1, output: 2 },
  recordedAt: RECORDED_AT,
};

function variant(changes: TJsonObject, drop: readonly string[] = []): string {
  const value: Record<string, TJsonValue> = { ...VALID, ...changes };
  for (const key of drop) delete value[key];
  return JSON.stringify(value);
}

const INVALID_JSON_DIVERGENCE = "Go names its own parser detail inside the parentheses of the invalid JSON message.";
const VALID_TEXT = variant({}).slice(0, -1);

export const CONTRACT_CASES: readonly IContractCase[] = [
  { id: "valid", raw: variant({}) },
  {
    id: "valid-full",
    raw: variant({
      callSite: FLOW_SITE,
      cost_usd: 0.5,
      error: "boom",
      toolCalls: [{ id: "c", name: "n", input: {} }],
      capture: { attempts: 2, failures: ["x"] },
      expectedInput: {
        promptIncludes: ["a"],
        promptExcludes: ["b"],
        priorTurnResultIncludes: ["c"],
        priorTurnResultExcludes: ["d"],
        priorRoundCalls: [{ toolUseId: "t", index: 0, toolName: "n", input: {}, resultIncludes: "r" }],
        priorRoundArtifactIds: ["t"],
        expectedParallelDisabled: true,
      },
    }),
  },
  { id: "null", raw: "null" },
  { id: "array", raw: "[]" },
  { id: "string", raw: '"text"' },
  { id: "missing-hash", raw: variant({}, ["promptHash"]) },
  { id: "missing-preview", raw: variant({}, ["promptPreview"]) },
  { id: "missing-response", raw: variant({}, ["response"]) },
  { id: "missing-recorded-at", raw: variant({}, ["recordedAt"]) },
  { id: "missing-model", raw: variant({}, ["model"]) },
  { id: "tokens-missing-output", raw: variant({ tokens: { input: 1 } }) },
  { id: "tokens-string", raw: variant({ tokens: "1" }) },
  { id: "call-site-index-string", raw: variant({ callSite: { scenarioId: "s", stepId: "t", callIndex: "0" } }) },
  { id: "call-site-flow-number", raw: variant({ callSite: { ...SITE, flowStepId: 3 } }) },
  { id: "call-site-null", raw: variant({ callSite: null }) },
  { id: "error-empty", raw: variant({ error: "" }) },
  { id: "error-number", raw: variant({ error: 1 }) },
  { id: "cost-negative", raw: variant({ cost_usd: -1 }) },
  { id: "cost-string", raw: variant({ cost_usd: "1" }) },
  { id: "tool-calls-object", raw: variant({ toolCalls: {} }) },
  { id: "tool-calls-malformed", raw: variant({ toolCalls: [{ id: "c", name: "n" }] }) },
  { id: "expected-input-array", raw: variant({ expectedInput: [] }) },
  { id: "expected-input-unknown", raw: variant({ expectedInput: { other: [] } }) },
  { id: "expected-input-not-strings", raw: variant({ expectedInput: { promptIncludes: [1] } }) },
  { id: "expected-parallel-string", raw: variant({ expectedInput: { expectedParallelDisabled: "yes" } }) },
  { id: "round-calls-object", raw: variant({ expectedInput: { priorRoundCalls: {} } }) },
  {
    id: "round-calls-negative-index",
    raw: variant({
      expectedInput: { priorRoundCalls: [{ toolUseId: "t", index: -1, toolName: "n", input: {}, resultIncludes: "" }] },
    }),
  },
  { id: "extra-field", raw: variant({ note: "kept" }) },
  { id: "invalid-json", raw: "{", divergence: INVALID_JSON_DIVERGENCE },
  { id: "trailing-text", raw: variant({}) + " x", divergence: INVALID_JSON_DIVERGENCE },
  { id: "number", raw: "5" },
  { id: "boolean", raw: "true" },
  { id: "tokens-array", raw: variant({ tokens: [1, 2] }) },
  { id: "tokens-overflow", raw: VALID_TEXT + ',"tokens":{"input":1e400,"output":-2.5}}' },
  { id: "cost-overflow", raw: VALID_TEXT + ',"cost_usd":1e400}' },
  { id: "cost-zero", raw: variant({ cost_usd: 0 }) },
  { id: "cost-null", raw: variant({ cost_usd: null }) },
  { id: "error-null", raw: variant({ error: null }) },
  { id: "duplicate-key-last-wins", raw: VALID_TEXT + ',"error":1,"error":"later"}' },
  { id: "call-site-flow-null", raw: variant({ callSite: { ...SITE, flowStepId: null } }) },
  { id: "call-site-array", raw: variant({ callSite: [] }) },
  { id: "call-site-fraction", raw: variant({ callSite: { ...SITE, callIndex: 0.5 } }) },
  {
    id: "call-site-index-overflow",
    raw: VALID_TEXT + ',"callSite":{"scenarioId":"s","stepId":"t","callIndex":1e400}}',
  },
  { id: "tool-calls-null", raw: variant({ toolCalls: null }) },
  { id: "tool-calls-array-input", raw: variant({ toolCalls: [{ id: "c", name: "n", input: [] }] }) },
  { id: "tool-calls-null-input", raw: variant({ toolCalls: [{ id: "c", name: "n", input: null }] }) },
  { id: "tool-calls-second-bad", raw: variant({ toolCalls: [{ id: "c", name: "n", input: {} }, 3] }) },
  { id: "capture-any", raw: variant({ capture: 5 }) },
  { id: "expected-input-null", raw: variant({ expectedInput: null }) },
  { id: "expected-input-empty", raw: variant({ expectedInput: {} }) },
  {
    id: "expected-input-index-key-first",
    raw: VALID_TEXT + ',"expectedInput":{"promptIncludes":[1],"7":true,"2":true}}',
  },
  {
    id: "expected-input-duplicate-key",
    raw: VALID_TEXT + ',"expectedInput":{"promptIncludes":[1],"other":1,"promptIncludes":["a"]}}',
  },
  { id: "expected-input-proto-key", raw: VALID_TEXT + ',"expectedInput":{"__proto__":[]}}' },
  {
    id: "round-calls-integral-float",
    raw: VALID_TEXT + ',"expectedInput":{"priorRoundCalls":[' +
      '{"toolUseId":"t","index":1.0,"toolName":"n","input":{},"resultIncludes":""}]}}',
  },
  {
    id: "round-calls-fraction",
    raw: variant({
      expectedInput: {
        priorRoundCalls: [{ toolUseId: "t", index: 1.5, toolName: "n", input: {}, resultIncludes: "" }],
      },
    }),
  },
  {
    id: "round-calls-array-input",
    raw: variant({
      expectedInput: { priorRoundCalls: [{ toolUseId: "t", index: 0, toolName: "n", input: [], resultIncludes: "" }] },
    }),
  },
  {
    id: "round-calls-second-bad",
    raw: variant({
      expectedInput: {
        priorRoundCalls: [
          { toolUseId: "t", index: 0, toolName: "n", input: {}, resultIncludes: "" },
          { toolUseId: "t" },
        ],
      },
    }),
  },
  { id: "artifact-ids-not-strings", raw: variant({ expectedInput: { priorRoundArtifactIds: ["a", 1] } }) },
];

/** Call sites for the key and the description. Raw JSON keeps the number forms. */
export const CALL_SITE_CASES: readonly string[] = [
  JSON.stringify(SITE),
  JSON.stringify(FLOW_SITE),
  '{"scenarioId":"smoke","stepId":"plan","flowStepId":"","callIndex":3}',
  '{"scenarioId":"a::b","stepId":"","callIndex":-0}',
  '{"scenarioId":"s","stepId":"t","callIndex":0.5}',
  '{"scenarioId":"s","stepId":"t","callIndex":1e21}',
  '{"scenarioId":"s","stepId":"t","callIndex":-1e-7}',
  '{"scenarioId":"s","stepId":"t","callIndex":123456789012345680000}',
  '{"scenarioId":"s","stepId":"t","callIndex":1e400}',
];

/** Recording sets for the unique call site check. A null entry is a recording without a call site. */
export const UNIQUE_CASES: readonly IUniqueCase[] = [
  { id: "distinct", sites: [SITE, { ...SITE, callIndex: 1 }, FLOW_SITE, undefined, undefined] },
  { id: "duplicate", sites: [SITE, undefined, { ...SITE }] },
  { id: "duplicate-flow", sites: [FLOW_SITE, SITE, { ...FLOW_SITE }] },
  { id: "empty-flow-equals-absent", sites: [SITE, { ...SITE, flowStepId: "" }] },
  { id: "first-duplicate-wins", sites: [SITE, FLOW_SITE, FLOW_SITE, SITE] },
];

/** Input expectations checked against a prompt with no prior turn, round or tool choice. */
export const EXPECTATION_CASES: readonly IExpectationCase[] = [
  { id: "none", expectedInput: {}, prompt: "anything" },
  { id: "includes", expectedInput: { promptIncludes: ["login", "page"] }, prompt: "Build the login page" },
  { id: "includes-missing", expectedInput: { promptIncludes: ["login", "signup"] }, prompt: "Build the login page" },
  { id: "includes-empty-needle", expectedInput: { promptIncludes: [""] }, prompt: "" },
  { id: "excludes", expectedInput: { promptExcludes: ["password"] }, prompt: "Build the login page" },
  { id: "excludes-present", expectedInput: { promptExcludes: ["x", "pass"] }, prompt: "password" },
  { id: "include-before-exclude", expectedInput: { promptIncludes: ["q"], promptExcludes: ["p"] }, prompt: "p" },
  { id: "unicode", expectedInput: { promptIncludes: ["мир 👋"] }, prompt: "Привет, мир 👋" },
  { id: "quote-in-needle", expectedInput: { promptIncludes: ['say "hi"'] }, prompt: "hello" },
  { id: "prior-includes", expectedInput: { priorTurnResultIncludes: ["done"] }, prompt: "p" },
  { id: "prior-includes-empty", expectedInput: { priorTurnResultIncludes: [] }, prompt: "p" },
  { id: "prior-excludes-only", expectedInput: { priorTurnResultExcludes: ["x"] }, prompt: "p" },
  { id: "round-calls-empty", expectedInput: { priorRoundCalls: [] }, prompt: "p" },
  { id: "artifact-ids-empty", expectedInput: { priorRoundArtifactIds: [] }, prompt: "p" },
  { id: "parallel-required", expectedInput: { expectedParallelDisabled: true }, prompt: "p" },
  { id: "parallel-forbidden", expectedInput: { expectedParallelDisabled: false }, prompt: "p" },
  {
    id: "prompt-before-prior",
    expectedInput: { promptIncludes: ["zzz"], priorTurnResultIncludes: ["done"] },
    prompt: "p",
  },
  {
    id: "prior-before-round",
    expectedInput: { priorTurnResultIncludes: ["done"], priorRoundCalls: [] },
    prompt: "p",
  },
  {
    id: "round-before-artifact",
    expectedInput: { priorRoundArtifactIds: [], priorRoundCalls: [], expectedParallelDisabled: true },
    prompt: "p",
  },
  {
    id: "artifact-before-parallel",
    expectedInput: { priorRoundArtifactIds: ["t"], expectedParallelDisabled: true },
    prompt: "p",
  },
];

/** Judge responses and requested criteria for the response contract. */
export const JUDGE_CASES: readonly IJudgeCase[] = [
  { id: "ok", response: JUDGE_OK, criteria: ["accuracy"] },
  { id: "ok-no-criteria", response: JUDGE_OK, criteria: [] },
  { id: "missing-criterion", response: JUDGE_OK, criteria: ["accuracy", "style"] },
  { id: "inherited-names", response: JUDGE_OK, criteria: ["toString", "__proto__", "constructor", "hasOwnProperty"] },
  { id: "not-json", response: "<content>not json</content>", criteria: ["accuracy"] },
  { id: "empty", response: "", criteria: [] },
  { id: "padded", response: " \n" + JUDGE_OK + "\t", criteria: ["accuracy"] },
  { id: "array", response: "[]", criteria: [] },
  { id: "null", response: "null", criteria: [] },
  {
    id: "extra-fields",
    response: '{"criteriaScores":{"a":{"score":1,"why":"x"}},"feedback":"","suggestions":["s"],"x":1}',
    criteria: ["a"],
  },
  {
    id: "score-high",
    response: '{"criteriaScores":{"a":{"score":1.5}},"feedback":"","suggestions":[]}',
    criteria: ["a"],
  },
  {
    id: "score-negative-zero",
    response: '{"criteriaScores":{"a":{"score":-0}},"feedback":"","suggestions":[]}',
    criteria: ["a"],
  },
  {
    id: "score-string",
    response: '{"criteriaScores":{"a":{"score":"0.5"}},"feedback":"","suggestions":[]}',
    criteria: ["a"],
  },
  {
    id: "score-overflow",
    response: '{"criteriaScores":{"a":{"score":1e400}},"feedback":"","suggestions":[]}',
    criteria: ["a"],
  },
  { id: "score-missing", response: '{"criteriaScores":{"a":{}},"feedback":"","suggestions":[]}', criteria: ["a"] },
  { id: "scores-array", response: '{"criteriaScores":[],"feedback":"","suggestions":[]}', criteria: [] },
  { id: "feedback-missing", response: '{"criteriaScores":{},"suggestions":[]}', criteria: [] },
  { id: "suggestions-number", response: '{"criteriaScores":{},"feedback":"","suggestions":[1]}', criteria: [] },
  {
    id: "duplicate-key",
    response: '{"criteriaScores":{"a":{"score":2},"a":{"score":0.1}},"feedback":"","suggestions":[]}',
    criteria: ["a"],
  },
  {
    id: "proto-key",
    response: '{"criteriaScores":{"__proto__":{"score":0.5}},"feedback":"","suggestions":[]}',
    criteria: ["b"],
  },
  {
    id: "proto-key-score",
    response: '{"criteriaScores":{"__proto__":{"score":0.5,"extra":1}},"feedback":"","suggestions":[]}',
    criteria: ["score"],
  },
  {
    id: "proto-key-inherited",
    response: '{"criteriaScores":{"__proto__":{"score":0.5}},"feedback":"","suggestions":[]}',
    criteria: ["toString", "__proto__"],
  },
  {
    id: "proto-key-extra",
    response: '{"criteriaScores":{"__proto__":{"score":0.5,"extra":1}},"feedback":"","suggestions":[]}',
    criteria: ["extra"],
  },
  { id: "trailing-text", response: JUDGE_OK + " x", criteria: [] },
];

/** Model ids for the encoding rule and texts for the count. */
export const TOKEN_MODELS: readonly string[] = [
  "deepseek-v4-pro",
  "gpt-6-luna",
  "mock-model",
  "compat-fixture-v1",
  "gpt-5-mini",
  "gpt-4o",
  "gpt-4o-2024-08-06",
  "o1-mini",
  "o3",
  "gpt-4",
  "gpt-4-0613",
  "gpt-3.5-turbo",
  "text-davinci-003",
  "davinci",
  "code-davinci-edit-001",
  "gpt-oss-20b",
  "ft:gpt-4o-mini:org",
  "claude-sonnet-5",
  "gemini-3.8-flash",
];

export const TOKEN_TEXTS: readonly string[] = [
  "",
  "Hello, world!",
  "Implement the login page with tests.",
  "Привет, мир 👋",
  "<|endoftext|> literal",
  'if (a < b && c > d) { return "x&y"; }\n\ttabbed line',
];

export const COUNT_MODELS: readonly string[] = [
  "deepseek-v4-pro",
  "gpt-6-luna",
  "compat-fixture-v1",
  "gpt-4",
  "claude-sonnet-5",
  "gemini-3.8-flash",
];

export const PROJECTION_PROMPTS: readonly string[] = [
  "Hello, world!",
  "Plan: <step> & \"quoted\" 'single'\nline two sep",
  "Привет, мир 👋 ".repeat(20),
];

/** Usage records for the pricing rule. */
export const PRICING_USAGES: readonly Readonly<Record<string, number>>[] = [
  { promptTokens: 1000, completionTokens: 500, totalTokens: 1500 },
  { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
  { promptTokens: 1000, completionTokens: 500, totalTokens: 1500, cacheReadTokens: 400 },
  { promptTokens: 1000, completionTokens: 500, totalTokens: 1500, cacheCreationTokens: 300 },
  { promptTokens: 1000, completionTokens: 500, totalTokens: 1500, cacheReadTokens: 700, cacheCreationTokens: 400 },
  { promptTokens: 123456, completionTokens: 7890, totalTokens: 131346, cacheReadTokens: 1000 },
];

export const PRICING_ROUTES: readonly { readonly profile: string; readonly model: string; readonly lookup: string }[] =
  [
    { profile: "deepseek", model: "deepseek-v4-pro", lookup: "deepseek-v4-pro" },
    { profile: "openai", model: "gpt-6-luna", lookup: "gpt-6-luna" },
    { profile: "openai", model: "gpt-5-mini", lookup: "gpt-5-mini" },
    { profile: "openai", model: "gpt-6-luna-2026", lookup: "gpt-6-luna" },
    { profile: "deepseek", model: "deepseek-v4-flash", lookup: "deepseek-v4-flash" },
    { profile: "local-test", model: "compat-fixture-v1", lookup: "compat-fixture-v1" },
  ];

export const RATE_SCENARIOS: readonly IRateScenario[] = [
  {
    id: "calls-per-minute",
    compatible: false,
    limits: { maxCallsPerMinute: 2, maxTokensPerHour: null, maxCostPerDay: null, costPer1kTokens: 0 },
    calls: [
      { at: 0, prompt: "a" },
      { at: 10, prompt: "a" },
      { at: 20, prompt: "a" },
      { at: 60_000, prompt: "a" },
      { at: 60_001, prompt: "a" },
    ],
  },
  {
    id: "tokens-per-hour",
    compatible: false,
    limits: { maxCallsPerMinute: null, maxTokensPerHour: 100, maxCostPerDay: null, costPer1kTokens: 0 },
    calls: [
      { at: 0, prompt: "x".repeat(200) },
      { at: 1, prompt: "x".repeat(200) },
      { at: 2, prompt: "x" },
      { at: 3_600_000, prompt: "x" },
      { at: 3_600_001, prompt: "x".repeat(400) },
    ],
  },
  {
    id: "estimate-cap-and-utf16",
    compatible: false,
    limits: { maxCallsPerMinute: null, maxTokensPerHour: 2001, maxCostPerDay: null, costPer1kTokens: 0 },
    calls: [
      { at: 0, prompt: "x".repeat(100_000) },
      { at: 1, prompt: "👋👋" },
      { at: 2, prompt: "x" },
    ],
  },
  {
    id: "failure-rolls-back",
    compatible: false,
    limits: { maxCallsPerMinute: 1, maxTokensPerHour: 10, maxCostPerDay: null, costPer1kTokens: 0 },
    calls: [
      { at: 0, prompt: "x".repeat(40), fail: true },
      { at: 1, prompt: "x".repeat(40) },
      { at: 2, prompt: "x" },
    ],
  },
  {
    id: "calls-before-tokens",
    compatible: false,
    limits: { maxCallsPerMinute: 1, maxTokensPerHour: 1, maxCostPerDay: null, costPer1kTokens: 0 },
    calls: [{ at: 0, prompt: "x" }, { at: 1, prompt: "x".repeat(40) }],
  },
  {
    id: "compatible-priced",
    compatible: true,
    limits: { maxCallsPerMinute: null, maxTokensPerHour: 100_000, maxCostPerDay: 1, costPer1kTokens: 0 },
    calls: [
      { at: 0, tokens: 1000, price: 0.25 },
      { at: 1, tokens: 1000, price: 0.25, fail: true },
      { at: 2, tokens: 1000, price: 0.25 },
      { at: 3, tokens: 1000, price: 0.25 },
      { at: 4, tokens: 1000, price: 0.25 },
      { at: 5, tokens: 1000, price: 0.25 },
    ],
  },
  {
    id: "compatible-calls-before-pricing",
    compatible: true,
    limits: { maxCallsPerMinute: 1, maxTokensPerHour: null, maxCostPerDay: 1, costPer1kTokens: 0 },
    calls: [{ at: 0, tokens: 10, price: 0.01 }, { at: 1, tokens: 10 }],
  },
  {
    id: "compatible-tokens-before-cost-without-global-budget",
    compatible: true,
    limits: { maxCallsPerMinute: null, maxTokensPerHour: 500, maxCostPerDay: 0.3, costPer1kTokens: 0 },
    calls: [{ at: 0, tokens: 1000, price: 0.5 }],
  },
  {
    id: "compatible-global-budget-before-tokens",
    compatible: true,
    globalCapUsd: 0.3,
    limits: { maxCallsPerMinute: null, maxTokensPerHour: 500, maxCostPerDay: 0.3, costPer1kTokens: 0 },
    calls: [
      { at: 0, tokens: 1000, price: 0.5 },
      { at: 1, tokens: 1000, price: 0.1 },
      { at: 2, tokens: 100, price: 0.1 },
      { at: 3, tokens: 100, price: 0.2 },
      { at: 4, tokens: 100, price: 0.05 },
    ],
  },
  {
    id: "compatible-pricing-unavailable",
    compatible: true,
    limits: { maxCallsPerMinute: 1, maxTokensPerHour: 1, maxCostPerDay: 1, costPer1kTokens: 0 },
    calls: [{ at: 0, tokens: 1000 }, { at: 1, tokens: 1000 }],
  },
  {
    id: "compatible-unpriced-success-closes-day",
    compatible: true,
    limits: { maxCallsPerMinute: null, maxTokensPerHour: null, maxCostPerDay: 1, costPer1kTokens: 0 },
    calls: [
      { at: 0, tokens: 10, price: 0.01, unknownCost: true },
      { at: 1, tokens: 10, price: 0.01 },
      { at: 86_400_001, tokens: 10, price: 0.01 },
    ],
  },
  {
    id: "compatible-no-cap",
    compatible: true,
    limits: { maxCallsPerMinute: null, maxTokensPerHour: 15, maxCostPerDay: null, costPer1kTokens: 0 },
    calls: [{ at: 0, tokens: 10 }, { at: 1, tokens: 10 }],
  },
];
