#!/usr/bin/env -S deno run -A
/**
 * @module GoPortCompatibleChatOracle
 * @path scripts/go_port/compatible_chat_oracle.ts
 * @description Runs the frozen factory, chat codec and trace decorator in a separate process with synthetic bindings.
 * @architectural-layer Tooling
 * Usage: imported by the compatible chat reference recorder.
 */

/** Code executed with the pinned snapshot's frozen config and isolated environment. */
export const COMPATIBLE_CHAT_ORACLE = `
const [, requestPath] = Deno.args;
const fixture = JSON.parse(await Deno.readTextFile(requestPath));
const {
  OpenAICompatibleProviderFactory,
} = await import(new URL("packages/ai-openai/src/compatible_factory.ts", fixture.root));
const {
  createCompatibleChatRequestInit,
  validateCompatibleResponse,
} = await import(new URL("packages/ai-openai/src/compatible_chat.ts", fixture.root));
const { TracedProvider } = await import(new URL("packages/ai/src/traced_provider.ts", fixture.root));
const { getProviderFailureReason } = await import(new URL("packages/ai/src/errors.ts", fixture.root));
const {
  OPENAI_COMPATIBLE_PROFILE_DEFAULTS: defaults,
  OPENAI_COMPATIBLE_MAX_RESPONSE_BYTES: responseLimit,
  SecureCredentialStore,
} = await import(new URL("packages/core/mod.ts", fixture.root));

const keyNames = new Set(["EXA_COMPAT_TEST_API_KEY", "DEEPSEEK_API_KEY", "OPENAI_API_KEY"]);
let keyAvailable = true;
let credentialCalls = [];
Object.defineProperty(Deno.env, "get", {
  value(name) {
    if (!keyNames.has(name)) return undefined;
    credentialCalls.push({ source: "environment", name });
    return keyAvailable ? fixture.key : undefined;
  },
});
SecureCredentialStore.get = (name) => {
  credentialCalls.push({ source: "store", name });
  return Promise.resolve(undefined);
};
Object.defineProperty(performance, "now", { value: () => 1 });

let responseSource;
Object.defineProperty(globalThis, "fetch", {
  value(url, options) {
    if (responseSource === undefined) throw new Error("unexpected fetch outside a scripted reply");
    if (new Headers(options?.headers).get("authorization") !== "Bearer " + fixture.key) {
      throw new Error("unexpected credential in scripted request");
    }
    const response = new Response(responseSource, { headers: { "content-type": "application/json" } });
    return Promise.resolve(response);
  },
});

function reason(error) {
  const code = getProviderFailureReason(error);
  if (!code) throw error;
  return code;
}

function providerOptions(entry, logger) {
  return {
    model: entry.model ?? defaults[entry.profile].model,
    compatible: {
      profile: entry.profile,
      endpoint: entry.endpoint,
      model: entry.compatibleModel,
      allow_insecure_loopback: entry.allowLoopback ?? false,
      key_env: entry.keyEnv,
      headers: entry.headers,
      max_response_bytes: entry.maxResponseBytes ?? responseLimit,
      max_tool_argument_bytes: 65536,
      max_history_bytes: responseLimit,
    },
    logger,
  };
}

async function observeFactory(entry, enforceFixtureRefusals) {
  const permissions = [];
  credentialCalls = [];
  keyAvailable = !enforceFixtureRefusals || !entry.noKey;
  const factory = new OpenAICompatibleProviderFactory((kind, value) => {
    permissions.push({ kind, value });
    return Promise.resolve(enforceFixtureRefusals && entry.permission === kind ? "denied" : "granted");
  });
  const result = await factory.create(providerOptions(entry)).then((provider) => {
    const endpoint = Reflect.get(provider, "baseUrl");
    return { endpoint, origin: new URL(endpoint).origin, provider_id: provider.id, model: Reflect.get(provider, "model") };
  }, (error) => ({ reason: reason(error) }));
  return { ...result, permissions, credentials: credentialCalls };
}

async function generate(raw, maxResponseBytes) {
  const events = [];
  const event = (action, target, payload, traceId) => {
    events.push({ action, target, payload, traceId });
    return Promise.resolve();
  };
  const logger = {
    info: event,
    warn: event,
    debug: () => Promise.resolve(),
    log: (record) => {
      events.push(record);
      return Promise.resolve();
    },
  };
  const entry = { ...fixture.routes[0], maxResponseBytes };
  keyAvailable = true;
  const factory = new OpenAICompatibleProviderFactory(() => Promise.resolve("granted"));
  const provider = new TracedProvider(await factory.create(providerOptions(entry)), logger);
  responseSource = raw;
  try {
    await provider.generate(fixture.prompt, { traceId: fixture.trace });
    return { events };
  } catch (error) {
    return { error_name: error.name, events };
  } finally {
    responseSource = undefined;
  }
}

async function observeResponse(entry) {
  if (entry.maxResponseBytes !== undefined) {
    const outcome = await generate(entry.raw, entry.maxResponseBytes);
    if (!outcome.error_name) throw new Error("frozen provider accepted the oversized case");
    return { id: entry.id, ...entry, reference: { reason: outcome.error_name } };
  }
  let reference;
  try {
    const raw = JSON.parse(entry.raw);
    reference = { value: validateCompatibleResponse(raw, "compatible-fixture", 65536) };
  } catch (error) {
    reference = { reason: error instanceof SyntaxError ? "syntax" : reason(error) };
  }
  return { ...entry, reference };
}

const routes = [];
for (const entry of fixture.routes) {
  routes.push({ id: entry.id, qualified: await observeFactory(entry, false), observed: await observeFactory(entry, true) });
}
const profiles = ["local-test", "openai", "deepseek"];
const requests = profiles.flatMap((profile) => [undefined, { max_tokens: 19, temperature: 0.25 }].map((options) => ({
  profile, prompt: fixture.prompt, options,
  body: createCompatibleChatRequestInit("", defaults[profile].model, fixture.prompt, options, profile).init.body,
})));
const responses = [];
for (const entry of fixture.responses) responses.push(await observeResponse(entry));
const traces = {
  success: await generate(fixture.valid_reply),
  failure: await generate(fixture.invalid_reply),
};
console.log(JSON.stringify({ routes, requests, responses, traces, response_limit: responseLimit }));
`;
