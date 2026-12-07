#!/usr/bin/env -S deno run -A
/**
 * @module GoPortCompatibleChatCases
 * @path scripts/go_port/compatible_chat_cases.ts
 * @description Authored cases for the pinned compatible chat oracle.
 * @architectural-layer Tooling
 * Usage: imported by the compatible chat reference recorder.
 */
import type { TJsonValue } from "./snapshot_manifest.ts";

type TRemoteProfile = "openai" | "deepseek";
type TPermission = "net" | "env";
type TGoReason = "profile_mismatch" | "profile_unsupported";
type TProfile = TRemoteProfile | "local-test" | "self-hosted";

export interface IRouteCase {
  readonly id: string;
  readonly profile: TProfile;
  readonly endpoint?: string;
  readonly model?: string;
  readonly compatibleModel?: string;
  readonly baseURL?: string;
  readonly allowLoopback?: boolean;
  readonly maxResponseBytes?: number;
  readonly keyEnv?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly permission?: TPermission;
  readonly noKey?: boolean;
  readonly goReason?: TGoReason;
  readonly goModel?: string;
  readonly divergence?: string;
}

export const COMPATIBLE_CHAT_FIXTURE = "compatible_chat.json";

const LOCAL = "http://127.0.0.1:43210/v1/chat/completions";
const DEEPSEEK = "https://api.deepseek.com";
const DEEPSEEK_FLASH = "deepseek-flash";
const DEEPSEEK_DIVERGENCE = "Go defaults the deepseek profile to deepseek-flash.";
const DEEPSEEK_MODELS_DIVERGENCE = "Go accepts only deepseek-flash and deepseek-v4-pro on the deepseek profile.";
const LOCAL_MODEL = "compat-fixture-v1";

function local(id: string, changes: Partial<IRouteCase> = {}): IRouteCase {
  return { id, profile: "local-test", endpoint: LOCAL, allowLoopback: true, ...changes };
}

function remoteRoutes(profile: TRemoteProfile, host: string): IRouteCase[] {
  const flash = profile === "deepseek" ? { goModel: DEEPSEEK_FLASH, divergence: DEEPSEEK_DIVERGENCE } : {};
  return ["", "/v1", "/v1/chat/completions"].map((path, index) => ({
    id: `${profile}-endpoint-${index}`,
    profile,
    endpoint: `https://${host}${path}`,
    ...flash,
  }));
}

export const ROUTE_CASES: readonly IRouteCase[] = [
  local("local-defaults"),
  local("local-explicit", { model: LOCAL_MODEL, compatibleModel: LOCAL_MODEL, baseURL: LOCAL, maxResponseBytes: 1024 }),
  local("local-default-port", { endpoint: "http://127.0.0.1:00080/v1/chat/completions" }),
  local("local-port-ceiling", { endpoint: "http://127.0.0.1:65535/v1/chat/completions" }),
  local("local-opt-in-required", { allowLoopback: false }),
  local("local-opt-in-omitted", { allowLoopback: undefined }),
  local("local-endpoint-omitted", { endpoint: undefined }),
  local("local-wrong-host", { endpoint: LOCAL.replace("127.0.0.1", "localhost") }),
  local("local-other-loopback", { endpoint: LOCAL.replace("127.0.0.1", "127.0.0.2") }),
  local("local-zero-port", {
    endpoint: LOCAL.replace("43210", "0"),
    goReason: "profile_mismatch",
    divergence: "The broker requires a connectable nonzero port.",
  }),
  local("local-plus-port", { endpoint: LOCAL.replace("43210", "+43210") }),
  local("local-implicit-port", { endpoint: LOCAL.replace(":43210", "") }),
  local("local-outside-port-range", { endpoint: LOCAL.replace("43210", "65536") }),
  local("local-https", { endpoint: LOCAL.replace("http:", "https:") }),
  local("local-user-info", { endpoint: LOCAL.replace("127.0.0.1", "fixture@127.0.0.1") }),
  local("local-query", { endpoint: LOCAL + "?" }),
  local("local-fragment", { endpoint: LOCAL + "#" }),
  local("local-encoded-path", { endpoint: LOCAL.replace("chat/", "chat%2f") }),
  local("local-model-mismatch", { model: "different-model" }),
  local("local-compatible-model-mismatch", { compatibleModel: "different-model" }),
  local("local-net-refused", { permission: "net" }),
  local("local-env-refused", { permission: "env" }),
  local("local-credential-missing", { noKey: true }),
  local("local-base-url-mismatch", {
    baseURL: LOCAL.replace("43210", "43211"),
    goReason: "profile_mismatch",
    divergence: "The startup base URL must match the compatible endpoint.",
  }),
  local("local-key-override", {
    keyEnv: "FIXTURE_OTHER_KEY",
    goReason: "profile_mismatch",
    divergence: "The broker accepts only the fixed credential reference.",
  }),
  local("local-custom-headers", {
    headers: { "x-fixture": "fixture" },
    goReason: "profile_mismatch",
    divergence: "The broker supplies the outbound headers.",
  }),
  ...remoteRoutes("openai", "api.openai.com"),
  ...remoteRoutes("deepseek", "api.deepseek.com"),
  { id: "openai-wrong-host", profile: "openai", endpoint: "https://fixture.invalid" },
  { id: "deepseek-wrong-port", profile: "deepseek", endpoint: "https://api.deepseek.com:444" },
  {
    id: "remote-credential-missing",
    profile: "deepseek",
    endpoint: DEEPSEEK,
    noKey: true,
    goModel: DEEPSEEK_FLASH,
    divergence: DEEPSEEK_DIVERGENCE,
  },
  { id: "deepseek-pro-model", profile: "deepseek", endpoint: DEEPSEEK, compatibleModel: "deepseek-v4-pro" },
  {
    id: "deepseek-legacy-flash",
    profile: "deepseek",
    endpoint: DEEPSEEK,
    compatibleModel: "deepseek-v4-flash",
    goReason: "profile_mismatch",
    divergence: DEEPSEEK_MODELS_DIVERGENCE,
  },
  {
    id: "self-hosted-out-of-scope",
    profile: "self-hosted",
    endpoint: "https://fixture.invalid/v1/chat/completions",
    compatibleModel: "fixture-model",
    model: "fixture-model",
    goReason: "profile_unsupported",
    divergence: "The Go phase reserves the self-hosted profile for later work.",
  },
];

export const TRACE_ID = "compatible-chat-reference";
export const FIXTURE_KEY = "synthetic-compatible-chat-key";
export const PROMPT = 'Say "<hello> & café ☃"\nwith a tab\tand line separators\u2028\u2029.';
const USAGE = { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 };
const ASSISTANT = { role: "assistant", content: "fixture answer" };
const RESPONSE_MODEL = "compat-fixture-v1";

function reply(message: TJsonValue, usage: TJsonValue = USAGE, reason = "stop"): string {
  return JSON.stringify({ model: RESPONSE_MODEL, choices: [{ message, finish_reason: reason }], usage });
}

export const VALID_REPLY = reply(ASSISTANT, {
  ...USAGE,
  prompt_tokens_details: { cached_tokens: 2 },
  completion_tokens_details: { reasoning_tokens: 3 },
});

export const RESPONSE_CASES = [
  { id: "valid", raw: VALID_REPLY, go: "accepted" },
  { id: "extra-metadata", raw: VALID_REPLY.replace("{", '{"fixture":true,'), go: "accepted" },
  { id: "null-content", raw: reply({ ...ASSISTANT, content: null }), go: "response_invalid" },
  { id: "omitted-content", raw: reply({ role: "assistant" }), go: "response_invalid" },
  { id: "blank-content", raw: reply({ ...ASSISTANT, content: " \n" }), go: "response_invalid" },
  { id: "wrong-role", raw: reply({ ...ASSISTANT, role: "user" }), go: "response_invalid" },
  { id: "refusal", raw: reply({ ...ASSISTANT, refusal: "fixture refusal" }), go: "response_invalid" },
  { id: "length-finish", raw: reply(ASSISTANT, USAGE, "length"), go: "response_invalid" },
  { id: "tool-finish", raw: reply(ASSISTANT, USAGE, "tool_calls"), go: "response_invalid" },
  {
    id: "missing-usage",
    raw: JSON.stringify({ model: RESPONSE_MODEL, choices: [{ message: ASSISTANT, finish_reason: "stop" }] }),
    go: "response_invalid",
  },
  { id: "null-usage", raw: reply(ASSISTANT, null), go: "response_invalid" },
  { id: "wrong-total", raw: reply(ASSISTANT, { ...USAGE, total_tokens: 19 }), go: "response_invalid" },
  { id: "negative-usage", raw: reply(ASSISTANT, { ...USAGE, completion_tokens: -1 }), go: "response_invalid" },
  { id: "fractional-usage", raw: reply(ASSISTANT, { ...USAGE, completion_tokens: 0.1 }), go: "response_invalid" },
  {
    id: "cache-exceeds-parent",
    raw: reply(ASSISTANT, { ...USAGE, prompt_tokens_details: { cached_tokens: 12 } }),
    go: "response_invalid",
  },
  {
    id: "reasoning-exceeds-parent",
    raw: reply(ASSISTANT, { ...USAGE, completion_tokens_details: { reasoning_tokens: 8 } }),
    go: "response_invalid",
  },
  {
    id: "unsafe-integer",
    raw: reply(ASSISTANT, { prompt_tokens: 2 ** 53, completion_tokens: 0, total_tokens: 2 ** 53 }),
    go: "response_invalid",
  },
  {
    id: "duplicate-member",
    raw: VALID_REPLY.replace("{", '{"model":"duplicate",'),
    go: "response_invalid",
    divergence: "Go rejects repeated JSON object members.",
  },
  { id: "invalid-json", raw: "{", go: "response_invalid" },
  { id: "trailing-json", raw: VALID_REPLY + " {}", go: "response_invalid" },
  { id: "over-configured-limit", raw: VALID_REPLY, maxResponseBytes: 64, go: "response_too_large" },
];
