#!/usr/bin/env -S deno run -A
/**
 * @module GoPortMockProviderOracle
 * @path scripts/go_port/mock_provider_oracle.ts
 * @description Runs the frozen provider selection, mock provider, token counter, pricing rule and rate limiter in a separate process.
 * @architectural-layer Tooling
 * Usage: imported by the mock provider reference recorder.
 */

/** Code executed with the pinned snapshot's frozen config and isolated environment. */
export const MOCK_PROVIDER_ORACLE = `
const [, requestPath] = Deno.args;
const fixture = JSON.parse(await Deno.readTextFile(requestPath));
const load = (path) => import(new URL(path, fixture.root));

let env = {};
const SELECTION_ENV = new Set(["EXA_LLM_PROVIDER", "EXA_LLM_MODEL", "EXA_LLM_BASE_URL", "EXA_LLM_ENDPOINT",
  "EXA_LLM_TIMEOUT_MS", "MOCK_STRICT", "EXA_CAPTURE_FIXTURES_DIR", "EXA_TEST_ENABLE_PAID_LLM"]);
const realGet = Deno.env.get.bind(Deno.env);
Object.defineProperty(Deno.env, "get", { value: (name) => SELECTION_ENV.has(name) ? env[name] : realGet(name) });
let warnings = [];
console.warn = (...parts) => warnings.push(parts.map(String).join(" "));
let nowMs = 0;
Object.defineProperty(Date, "now", { value: () => nowMs });
Object.defineProperty(performance, "now", { value: () => 1 });

await load("apps/common/registry_bootstrap.ts");
const { ConfigSchema } = await load("packages/schemas/src/config.ts");
const { ProviderFactory, ensureProviderRegistryInitialized, ProviderRegistry } = await load("packages/ai/src/provider_factory.ts")
  .then(async (factory) => ({ ...factory, ...(await load("packages/ai/src/provider_registry.ts")) }));
const { MockLLMProvider, hashPrompt } = await load("packages/ai/src/providers/mock_llm_provider.ts");
const {
  validateRecordedResponse, callSiteKey, describeCallSite, assertUniqueCallSites, assertExpectedInput,
  assertResponseContract,
} = await load("packages/ai/src/providers/mock_llm_fixture_contract.ts");
const { MockProviderFactory } = await load("packages/ai/src/factories/mock_factory.ts");
const { TracedProvider } = await load("packages/ai/src/traced_provider.ts");
const { RateLimitedProvider } = await load("packages/ai/src/rate_limited_provider.ts");
const { priceCompatibleUsage } = await load("packages/ai/src/compatible_usage.ts");
const { measureOpenAiChatProjection } = await load("packages/ai/src/native_conversation_budget.ts");
const { getProviderFailureReason } = await load("packages/ai/src/errors.ts");
const aiConstants = await load("packages/ai/src/constants.ts");
const core = await load("packages/core/src/types/constants.ts");
const { AiTokenEstimatorTokenizer } = await load("packages/core/src/func/tokenizer.ts");
const { createCompatibleChatRequestInit } = await load("packages/ai-openai/src/compatible_chat.ts");
const { DefaultModelRegistry } = await load("packages/model-registry/src/default_model_registry.ts");
const { STATIC_OVERLAY } = await load("packages/model-registry/src/static_overlay.ts");
const { getOpenAIEncoding } = await import("npm:ai-token-estimator@1.7.1");
ensureProviderRegistryInitialized();

function failure(error) {
  return { reason: getProviderFailureReason(error) ?? null, error_name: error.name, error: error.message };
}

async function observeSelection(entry) {
  env = entry.env;
  warnings = [];
  const config = ConfigSchema.parse(entry.config);
  try {
    const options = ProviderFactory["resolveOptions"](config);
    const info = ProviderFactory["buildProviderInfo"](options);
    const result = {
      provider: options.provider,
      model: options.model,
      source: info.source,
      provider_id: info.id,
      fell_back: warnings.length > 0,
      mock: { strategy: options.mockStrategy, fixtures_dir: options.mockFixturesDir ?? null, strict: options.mockStrict },
      warnings,
    };
    if (options.captureFixturesDir) {
      result.capture = await ProviderFactory["createAndWrap"](config, options).then(
        (provider) => ({ created: provider.id }),
        failure,
      );
    }
    return result;
  } catch (error) {
    return failure(error);
  }
}

async function generateOrFail(provider, prompt, options) {
  warnings = [];
  try {
    const result = await provider.generate(prompt, options);
    return { result, warnings };
  } catch (error) {
    return { ...failure(error), warnings };
  }
}

async function observeStrategies() {
  const strategies = ["recorded", "scripted", "pattern", "failing", "slow"];
  const observed = [];
  for (const strategy of strategies) {
    const provider = await new MockProviderFactory().create({
      provider: "mock", model: "mock-model", mockStrategy: strategy, mockStrict: false,
    });
    const calls = [];
    for (const prompt of fixture.strategy_prompts) calls.push(await generateOrFail(provider, prompt, { traceId: "t" }));
    observed.push({ strategy, provider_id: provider.id, calls });
  }
  return observed;
}

async function observeConstructed() {
  const observed = [];
  for (const entry of fixture.constructed_cases) {
    const options = { delayMs: 0 };
    if (entry.responses !== undefined) options.responses = [...entry.responses];
    if (entry.errorMessage !== undefined) options.errorMessage = entry.errorMessage;
    const provider = new MockLLMProvider(entry.strategy, options);
    const calls = [];
    for (let call = 0; call < entry.calls; call++) calls.push(await generateOrFail(provider, "Hello there.", { traceId: "t" }));
    observed.push({ id: entry.id, calls });
  }
  return observed;
}

function recordingsOf(scenario) {
  return [...scenario.fixtures].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0).map((entry) => {
    const record = { ...entry.record };
    if (entry.prompt !== undefined) record.promptHash = hashPrompt(entry.prompt);
    return { name: entry.name, record: validateRecordedResponse(record, "fixtures/" + entry.name) };
  });
}

async function observeReplay(scenario) {
  const recordings = recordingsOf(scenario);
  let provider;
  try {
    provider = new MockLLMProvider("recorded", {
      recordings: recordings.map((entry) => entry.record),
      strictRecordings: scenario.strict,
      ...(scenario.patterns ? {} : { patterns: [] }),
    });
  } catch (error) {
    return { id: scenario.id, strict: scenario.strict, patterns: scenario.patterns, fixtures: recordings, construct: failure(error) };
  }
  const calls = [];
  for (const call of scenario.calls) {
    const options = {
      traceId: "t",
      ...(call.callSite ? { callSite: call.callSite } : {}),
      ...(call.contract ? { responseContract: { kind: "judge-json", criteria: call.contract } } : {}),
    };
    const outcome = await generateOrFail(provider, call.prompt, options);
    calls.push({ ...call, ...outcome });
  }
  return {
    id: scenario.id,
    strict: scenario.strict,
    patterns: scenario.patterns,
    fixtures: recordings,
    calls,
    drift: provider.driftReports,
    summary: provider.reportDrift(),
  };
}

// Parses like the kept fixture loader, which wraps a parse failure in the same message.
function observeContract(entry) {
  const path = "fixtures/" + entry.id + ".json";
  try {
    let parsed;
    try {
      parsed = JSON.parse(entry.raw);
    } catch (parseError) {
      return { ...entry, valid: false, error: \`Corrupt fixture file "\${path}": invalid JSON (\${parseError.message}).\`, json_error: true };
    }
    validateRecordedResponse(parsed, path);
    return { ...entry, valid: true };
  } catch (error) {
    return { ...entry, valid: false, error: error.message };
  }
}

const ASSERTION_RECORDING = {
  promptHash: "0011223344556677", promptPreview: "p", response: "r", model: "m", tokens: { input: 1, output: 2 },
  recordedAt: "2026-12-01T00:00:00.000Z",
};
const EXPECTATION_WHERE = "call site smoke/expect#0";
const JUDGE_SITE = { scenarioId: "smoke", stepId: "judge", callIndex: 0 };

function thrown(run) {
  try {
    run();
    return null;
  } catch (error) {
    return { error_name: error.name, error: error.message };
  }
}

function observeAssertions() {
  return {
    where: EXPECTATION_WHERE,
    judge_site: JUDGE_SITE,
    call_sites: fixture.call_site_cases.map((raw) => {
      const site = JSON.parse(raw);
      return { raw, key: callSiteKey(site), description: describeCallSite(site) };
    }),
    unique: fixture.unique_cases.map((entry) => ({
      id: entry.id,
      sites: entry.sites.map((site) => site ?? null),
      outcome: thrown(() => assertUniqueCallSites(entry.sites.map((site) =>
        site ? { ...ASSERTION_RECORDING, callSite: site } : { ...ASSERTION_RECORDING }
      ))),
    })),
    expectations: fixture.expectation_cases.map((entry) => ({
      ...entry,
      outcome: thrown(() => assertExpectedInput(
        { ...ASSERTION_RECORDING, expectedInput: entry.expectedInput }, entry.prompt, undefined, EXPECTATION_WHERE,
      )),
    })),
    judge: fixture.judge_cases.map((entry) => ({
      ...entry,
      outcome: thrown(() => assertResponseContract(
        { ...ASSERTION_RECORDING, response: entry.response }, { kind: "judge-json", criteria: entry.criteria }, JUDGE_SITE,
      )),
    })),
  };
}

async function traced(inner, prompt) {
  const events = [];
  const record = (action, target, payload, traceId) => {
    events.push({ action, target, payload, traceId });
    return Promise.resolve();
  };
  const logger = {
    info: record, warn: record, debug: () => Promise.resolve(),
    log: (entry) => { events.push(entry); return Promise.resolve(); },
  };
  await new TracedProvider(inner, logger).generate(prompt, { traceId: "trace-1" }).catch(() => {});
  return events;
}

async function observeMock() {
  const hashes = fixture.hash_prompts.map((prompt) => ({ prompt, hash: hashPrompt(prompt) }));
  const patternProvider = new MockLLMProvider("pattern", { id: "mock-pattern-mock-model" });
  const patterns = [];
  for (const prompt of fixture.pattern_prompts) patterns.push({ prompt, ...(await generateOrFail(patternProvider, prompt)) });
  const replays = [];
  for (const scenario of fixture.replay_scenarios) replays.push(await observeReplay(scenario));
  const costed = (cost) => new MockLLMProvider("recorded", {
    id: "mock-recorded-mock-model",
    recordings: [{
      promptHash: hashPrompt("Traced prompt"), promptPreview: "", response: "costed", model: "recorded-model",
      tokens: { input: 1, output: 2 }, recordedAt: "2026-12-01T00:00:00.000Z", ...(cost === undefined ? {} : { cost_usd: cost }),
    }],
  });
  return {
    constants: {
      mock_delay_ms: core.MOCK_DELAY_MS,
      mock_input_tokens: core.MOCK_INPUT_TOKENS,
      mock_output_tokens: core.MOCK_OUTPUT_TOKENS,
      mock_model: core.DEFAULT_MOCK_MODEL,
      drift_recapture_threshold: aiConstants.DEFAULT_FIXTURE_DRIFT_RECAPTURE_THRESHOLD,
      provider_id_mock_prefix: aiConstants.PROVIDER_ID_MOCK_PREFIX,
    },
    hashes,
    patterns,
    strategies: await observeStrategies(),
    constructed: await observeConstructed(),
    replays,
    contract: fixture.contract_cases.map(observeContract),
    assertions: observeAssertions(),
    traced: {
      pattern: await traced(patternProvider, "Implement the login page with tests."),
      recorded_cost: await traced(costed(0.0123), "Traced prompt"),
      recorded_zero_cost: await traced(costed(0), "Traced prompt"),
      recorded_no_cost: await traced(costed(undefined), "Traced prompt"),
    },
  };
}

const PROFILE_MODELS = { deepseek: "deepseek-v4-pro", openai: "gpt-6-luna", "local-test": "compat-fixture-v1" };

async function observeTokens() {
  const tokenizer = new AiTokenEstimatorTokenizer();
  const encodings = fixture.token_models.map((model) => {
    try {
      return { model, encoding: getOpenAIEncoding({ model }) };
    } catch (error) {
      return { model, error: error.message };
    }
  });
  const counts = [];
  for (const model of fixture.count_models) {
    for (const text of fixture.token_texts) counts.push({ model, text, tokens: await tokenizer.countTokens(text, model) });
  }
  const projections = [];
  for (const [profile, model] of Object.entries(PROFILE_MODELS)) {
    for (const prompt of fixture.projection_prompts) {
      for (const options of [undefined, { max_tokens: 19, temperature: 0.25 }]) {
        const body = createCompatibleChatRequestInit("", model, prompt, options, profile).init.body;
        const projection = JSON.parse(body);
        const tools = projection.tools ?? [];
        const measured = await measureOpenAiChatProjection(tokenizer, model, projection.messages, tools, prompt, options);
        projections.push({
          profile, model, prompt, options: options ?? null, body,
          projection: JSON.stringify({ messages: projection.messages, tools }),
          prompt_tokens: await tokenizer.countTokens(prompt, model),
          projection_tokens: await tokenizer.countTokens(JSON.stringify({ messages: projection.messages, tools }), model),
          total_tokens: measured.totalTokens,
        });
      }
    }
  }
  return {
    constants: {
      chars_per_token: core.TOKEN_ESTIMATION_CHARS_PER_TOKEN,
      max_tokens: core.TOKEN_ESTIMATION_MAX_TOKENS,
    },
    encodings,
    counts,
    projections,
  };
}

async function observePricing() {
  const registry = new DefaultModelRegistry({});
  const lookup = async (provider, model) =>
    STATIC_OVERLAY[provider + ":" + model] ? await registry.getModelPricing(provider, model) : { provider, model, provenance: "unknown" };
  const prices = [];
  for (const route of fixture.pricing_routes) {
    const pricing = await lookup(route.profile, route.lookup);
    for (const usage of fixture.pricing_usages) {
      prices.push({ ...route, usage, pricing, result: priceCompatibleUsage(route.profile, route.model, usage, pricing) });
    }
  }
  const inner = (result) => ({ id: "openai-chat-deepseek-v4-pro", generate: () => Promise.resolve(result) });
  const usage = { promptTokens: 1000, completionTokens: 500, totalTokens: 1500, cacheReadTokens: 400 };
  const base = { content: "ok", usage, model: "deepseek-v4-pro", provider: "openai-chat-deepseek-v4-pro" };
  return {
    unpriced_profiles: core.OPENAI_COMPATIBLE_UNPRICED_PROFILES,
    overlay: STATIC_OVERLAY,
    prices,
    traced: {
      priced: await traced(inner({ ...base, costStatus: "estimated", cost_usd: 0.0012345 }), "Priced prompt"),
      unknown: await traced(inner({ ...base, costStatus: "unknown" }), "Unknown prompt"),
    },
  };
}

function rateReason(error) {
  const code = getProviderFailureReason(error);
  if (code) return code;
  if (error.message.includes("calls per minute")) return "calls_per_minute_exceeded";
  if (error.message.includes("tokens per hour")) return "tokens_per_hour_exceeded";
  if (error.message.includes("Cost limit exceeded")) return "budget_exceeded";
  if (error.message.startsWith("Global or service cost budget exceeded")) return "budget_exceeded";
  if (error.message === "inner failure") return "inner_failure";
  throw error;
}

async function observeRate(scenario) {
  nowMs = 0;
  let current = {};
  const inner = scenario.compatible
    ? {
      id: "openai-chat-deepseek-v4-pro",
      callCapabilities: { profile: "deepseek" },
      measureInputTokens: () => Promise.resolve({ totalTokens: current.tokens }),
      estimateCallCost: () => Promise.resolve(current.price),
    }
    : { id: "mock-pattern-mock-model" };
  inner.generate = () => {
    if (current.fail) return Promise.reject(new Error("inner failure"));
    const cost = current.unknownCost ? { costStatus: "unknown" } : current.price === undefined ? {} : { costStatus: "estimated", cost_usd: current.price };
    return Promise.resolve({ content: "ok", usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 }, model: "m", provider: inner.id, ...cost });
  };
  const limit = (value) => value === null ? Infinity : value;
  const ledger = { charged: 0, open: new Map(), next: 0 };
  const globalBudget = scenario.globalCapUsd === undefined ? {} : {
    globalBudget: () => Promise.resolve(true),
    globalCapUsd: scenario.globalCapUsd,
    costTracker: {
      reserveDailyBudget: ({ estimatedUsd, globalCapUsd }) => {
        const open = [...ledger.open.values()].reduce((sum, value) => sum + value, 0);
        if (ledger.charged + open + estimatedUsd > globalCapUsd) return Promise.resolve({ allowed: false });
        const reservationId = "r" + ledger.next++;
        ledger.open.set(reservationId, estimatedUsd);
        return Promise.resolve({ allowed: true, reservationId });
      },
      settleDailyBudget: (id, actual) => { ledger.open.delete(id); ledger.charged += actual; return Promise.resolve(); },
      releaseDailyBudget: (id) => { ledger.open.delete(id); return Promise.resolve(); },
      isWithinBudget: () => Promise.resolve(true),
      trackGeneration: () => Promise.resolve(),
      recordUnpricedGeneration: () => Promise.resolve(),
    },
  };
  const provider = new RateLimitedProvider(inner, {
    maxCallsPerMinute: limit(scenario.limits.maxCallsPerMinute),
    maxTokensPerHour: limit(scenario.limits.maxTokensPerHour),
    maxCostPerDay: limit(scenario.limits.maxCostPerDay),
    costPer1kTokens: scenario.limits.costPer1kTokens,
    ...globalBudget,
  });
  const calls = [];
  for (const call of scenario.calls) {
    current = call;
    nowMs = call.at;
    const outcome = await provider.generate(call.prompt ?? "p", {}).then(() => ({ outcome: "ok" }), (error) => ({ outcome: rateReason(error) }));
    calls.push({
      ...call, ...outcome,
      calls_this_minute: provider.callsThisMinute,
      tokens_this_hour: provider.tokensThisHour,
      cost_this_day: provider.costThisDay,
      ...(scenario.globalCapUsd === undefined ? {} : { charged: ledger.charged, open: ledger.open.size }),
    });
  }
  return { ...scenario, compatible_policy: provider.id === inner.id, calls };
}

async function observeRates() {
  const scenarios = [];
  for (const scenario of fixture.rate_scenarios) scenarios.push(await observeRate(scenario));
  return {
    constants: {
      window_minute_ms: core.RATE_LIMIT_WINDOW_MINUTE_MS,
      window_hour_ms: core.RATE_LIMIT_WINDOW_HOUR_MS,
      window_day_ms: core.RATE_LIMIT_WINDOW_DAY_MS,
      chars_per_token: core.TOKEN_ESTIMATION_CHARS_PER_TOKEN,
      max_tokens: core.TOKEN_ESTIMATION_MAX_TOKENS,
    },
    scenarios,
  };
}

const selection = [];
for (const entry of fixture.selection) selection.push({ id: entry.id, reference: await observeSelection(entry) });
env = {};
console.log(JSON.stringify({
  registered_providers: ProviderRegistry.getSupportedProviders(),
  selection,
  mock: await observeMock(),
  tokens: await observeTokens(),
  pricing: await observePricing(),
  rate: await observeRates(),
}));
`;
