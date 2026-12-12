#!/usr/bin/env -S deno run -A
/**
 * @module GoPortRequestToPlanCollect
 * @path scripts/go_port/request_to_plan_collect.ts
 * @description Collects the request-to-plan reference cases. The recorder runs this source as the main module of a
 * pinned adapter in the verified frozen a956e0c8a snapshot, with the snapshot deno.json and frozen lockfile and its
 * package imports rewritten to snapshot files, so every import resolves to the frozen source.
 * @architectural-layer Tooling
 * Usage: not run directly; scripts/go_port/request_to_plan_reference.ts runs it inside the frozen snapshot.
 */
import { join } from "@std/path";
import { parse as yamlParse } from "@std/yaml";
import { z } from "zod";
import { PlanAdapter, PlanValidationError, PlanWriter } from "@exaix/core/planning";
import type { IAgentExecutionResult, IRequestMetadata } from "@exaix/core/planning";
import { createOutputValidator } from "@exaix/tool-runtime";
import { buildPlanValidationFeedbackPrompt, normalizeFrontmatterList } from "@exaix/request";
import { resolveSubject } from "@exaix/cli/helpers/subject_generator.ts";
import { isRequestParseRejection, RequestParser } from "@exaix/request/processing/parser.ts";
import { renderCriticalSkillsSection, renderSkillsSection } from "@exaix/core/func";
import { PORTAL_CONTEXT_KEY } from "@exaix/core";
import type { ILogEvent, JSONValue, LogMetadata, Opt, Reason } from "@exaix/core/types";
import type { IEventLogger } from "@exaix/core/logger";
import { AgentRunnerPrompts } from "../../packages/execution/src/agent_runner_prompts.ts";
import { AgentRunnerSkills } from "../../packages/execution/src/agent_runner_skills.ts";
import type { IParsedRequest } from "@exaix/execution";
import { skillMatchFixture } from "@exaix/testing";

/** One recorded fixture file and its exact bytes. */
interface IRecordedFile {
  readonly name: string;
  readonly text: string;
}

const REFERENCE = "a956e0c8a413919cd0be3099eaec83e2b100b9fc";
const SUITE = "request-to-plan-v1";
const LOCKFILE = "7dfc040c77813c791a86d7c79162438668e33a7a1688ef3cb6961bf6d5dae6ef";
const FIXED_TRACE = "12345678-1234-4123-8123-1234567890ab";
const FIXED_CREATED = "2026-12-08T10:30:00.000Z";
const PARSE_CREATED = "2026-12-08T10:30:00Z";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUS = "pending";
const PRIORITY_NORMAL = "normal";
const PRIORITY_VALUES = ["low", "normal", "high", "critical"];

type TYamlMap = Readonly<Record<string, JSONValue>>;

const YAML_MAP = z.record(z.string(), z.unknown());
const YAML_STRING = z.string();
type TFixtureValue = Record<string, JSONValue>;

interface ISplitFile {
  readonly frontmatter: TYamlMap | null;
  readonly body: string;
}

interface IMergeOptions {
  readonly agent_role?: string;
  readonly agent?: string;
  readonly priority?: string;
  readonly portal?: string;
  readonly target_branch?: string;
  readonly model?: string;
  readonly subject?: string;
  readonly skills?: readonly string[];
  readonly tags?: readonly string[];
  readonly flow?: string;
}

interface IReferenceFile {
  readonly name: string;
  readonly value: TFixtureValue;
}

interface IFormatInput {
  readonly description: string;
  readonly agent_role: string;
  readonly portal: string;
  readonly target_branch: string;
  readonly priority: string;
  readonly subject: string;
  readonly skills: readonly string[];
  readonly tags: readonly string[];
  readonly source: string;
  readonly created_by: string;
  readonly trace_id: string;
  readonly created: string;
}

interface IParseEvent {
  readonly level: string;
  readonly action: string;
}

interface ISkillJournalRow {
  readonly skill_ids?: JSONValue;
}

function makeParserLogger(events: IParseEvent[]): IEventLogger {
  const record = (level: string) =>
  (
    action: string,
    _target: string | null,
    _payload: Opt<LogMetadata, Reason.OptionalInput> = undefined,
    _traceId: Opt<string, Reason.TraceAbsent> = undefined,
  ) => {
    events.push({ level, action });
    return Promise.resolve();
  };
  const logger: IEventLogger = {
    log: (_event: ILogEvent) => Promise.resolve(),
    info: record("info"),
    warn: record("warn"),
    error: record("error"),
    fatal: record("error"),
    debug: record("debug"),
    child: () => logger,
  };
  return logger;
}

/** Mirrors the frozen BaseCommand.serializeFrontmatter. */
function serializeFrontmatter(frontmatter: Readonly<Record<string, string | boolean | number>>): string {
  const lines = ["---"];
  for (const [key, rawValue] of Object.entries(frontmatter)) {
    const value = String(rawValue);
    const needsQuotes = YAML_STRING.safeParse(rawValue).success && (value.includes(":") || UUID_PATTERN.test(value));
    lines.push(needsQuotes ? `${key}: "${value}"` : `${key}: ${value}`);
  }
  lines.push("---");
  return lines.join("\n");
}

/** Mirrors the frozen RequestCreateHandler formatting order for the fields this phase keeps. */
function formatRequestFile(input: IFormatInput): { filename: string; content: string } {
  const fields: Record<string, string | boolean | number> = {
    trace_id: input.trace_id,
    created: input.created,
    status: STATUS,
    priority: input.priority,
    agent_role: input.agent_role,
    source: input.source,
    created_by: input.created_by,
    subject: input.subject,
  };
  if (input.portal) fields.portal = input.portal;
  if (input.target_branch) fields.target_branch = input.target_branch;
  if (input.skills.length > 0) fields.skills = JSON.stringify(input.skills);
  if (input.tags.length > 0) fields.tags = JSON.stringify(input.tags);
  const frontmatter = serializeFrontmatter(fields);
  const content = `${frontmatter}\n\n# Request\n\n${input.description.trim()}\n`;
  return { filename: `request-${input.trace_id.slice(0, 8)}.md`, content };
}

function parseYamlMap(text: string): TYamlMap | null {
  try {
    const parsed = YAML_MAP.safeParse(yamlParse(text));
    // SAFETY: YAML parses to JSON-compatible values, and the record must be a mapping, as the frozen reference requires.
    return parsed.success ? parsed.data as TYamlMap : null;
  } catch {
    return null;
  }
}

/** Mirrors the frozen splitFileFrontmatter. */
function splitFileFrontmatter(content: string): ISplitFile {
  const match = content.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
  if (!match) return { frontmatter: null, body: content };
  const frontmatter = parseYamlMap(match[1]);
  if (!frontmatter) return { frontmatter: null, body: content };
  return { frontmatter, body: match[2] ?? "" };
}

/** Mirrors the frozen mergeFileFrontmatterIntoOptions for the fields this phase keeps. */
function mergeFileFrontmatter(frontmatter: TYamlMap, options: IMergeOptions): IMergeOptions {
  const priority = PRIORITY_VALUES.find((candidate) => candidate === frontmatter.priority);
  const flow = options.flow ?? stringValue(frontmatter, "flow");
  const agentRole = flow ? undefined : options.agent_role ?? options.agent ?? stringValue(frontmatter, "agent_role");
  return {
    ...options,
    agent_role: agentRole,
    agent: flow ? undefined : options.agent,
    priority: options.priority ?? priority,
    portal: options.portal ?? stringValue(frontmatter, "portal"),
    target_branch: options.target_branch ?? stringValue(frontmatter, "target_branch"),
    model: options.model ?? stringValue(frontmatter, "model"),
    subject: options.subject ?? stringValue(frontmatter, "subject"),
    // SAFETY: the frozen reference passes the raw YAML values through the same cast, and normalizeFrontmatterList stringifies each list entry.
    skills: options.skills ?? normalizeFrontmatterList(frontmatter.skills as string | string[] | undefined),
    // SAFETY: as for skills above.
    tags: options.tags ?? normalizeFrontmatterList(frontmatter.tags as string | string[] | undefined),
    flow,
  };
}

function stringValue(value: TYamlMap, key: string): string | undefined {
  const field = YAML_STRING.safeParse(value[key]);
  return field.success ? field.data : undefined;
}

function subjectCases(): IReferenceFile {
  const long = "Deploy the request to plan factory slice on the Solo Linux profile with a bounded prompt";
  const cases = [
    {
      explicit: "  Explicit subject  ",
      description: "ignored",
      expected: resolveSubject({ explicit: "  Explicit subject  ", description: "ignored" }),
    },
    {
      explicit: "",
      description: "## Fix the login bug\nmore detail",
      expected: resolveSubject({ description: "## Fix the login bug\nmore detail" }),
    },
    {
      explicit: "",
      description: "\n\n  1. First line only\nsecond",
      expected: resolveSubject({ description: "\n\n  1. First line only\nsecond" }),
    },
    { explicit: "", description: long, expected: resolveSubject({ description: long }) },
    { explicit: "", description: "", expected: resolveSubject({ description: "" }) },
  ];
  return {
    name: "request_file.json",
    value: { schema_version: 1, suite: SUITE, reference: REFERENCE, lockfile: LOCKFILE, subjects: cases },
  };
}

function splitCases(frontmatter: IReferenceFile): IReferenceFile {
  const inputs = [
    "plain prose only\n",
    "---\ntrace_id: trace-1\nagent_role: coder\n---\n\nbody\n",
    "---\ntrace_id: [unclosed\n---\nbody",
    "---\n- one\n- two\n---\nbody",
    "---\ntrace_id: trace-1\n---",
  ];
  const cases = inputs.map((input) => {
    const split = splitFileFrontmatter(input);
    return { input, frontmatter: split.frontmatter, body: split.body };
  });
  return { name: "request_file.json", value: { ...frontmatter.value, split: cases } };
}

function formatCases(split: IReferenceFile): IReferenceFile {
  const inputs: IFormatInput[] = [
    {
      description: "Add the request command",
      agent_role: "coder",
      portal: "",
      target_branch: "",
      priority: PRIORITY_NORMAL,
      subject: "Add the request command",
      skills: [],
      tags: [],
      source: "cli",
      created_by: "operator",
      trace_id: FIXED_TRACE,
      created: FIXED_CREATED,
    },
    {
      description: "  Keep the body  ",
      agent_role: "reviewer",
      portal: "docs",
      target_branch: "feat/phase-261",
      priority: "high",
      subject: "Review: the plan",
      skills: ["go-development", "go-test-development"],
      tags: ["go-port", "phase-261"],
      source: "file",
      created_by: "operator",
      trace_id: FIXED_TRACE,
      created: FIXED_CREATED,
    },
  ];
  const cases = inputs.map((input) => ({ input, ...formatRequestFile(input) }));
  return { name: "request_file.json", value: { ...split.value, format: jsonOf(cases) } };
}

function mergeCases(format: IReferenceFile): IReferenceFile {
  const cases = [
    {
      frontmatter: {
        agent_role: "reviewer",
        priority: "high",
        skills: "go-development, go-test-development",
        tags: ["file-tag"],
      },
      options: {},
      expected: jsonOf(mergeFileFrontmatter(
        { agent_role: "reviewer", priority: "high", skills: "go-development, go-test-development", tags: ["file-tag"] },
        {},
      )),
    },
    {
      frontmatter: { agent_role: "reviewer", priority: "low", flow: "ship" },
      options: { agent_role: "coder", priority: "critical" },
      expected: mergeFileFrontmatter({ agent_role: "reviewer", priority: "low", flow: "ship" }, {
        agent_role: "coder",
        priority: "critical",
      }),
    },
  ];
  return { name: "request_file.json", value: { ...format.value, merge: jsonOf(cases) } };
}

async function parseCases(merge: IReferenceFile): Promise<IReferenceFile> {
  const dir = await Deno.makeTempDir({ prefix: "request_to_plan_reference_" });
  const events: IParseEvent[] = [];
  const parser = new RequestParser(makeParserLogger(events));
  const inputs = [
    `---\ntrace_id: ${FIXED_TRACE}\ncreated: ${PARSE_CREATED}\nstatus: unknown\npriority: high\nagent_role: coder\nsource: cli\ncreated_by: operator\nsubject: Test\nskills: "go-development, go-test-development"\ntags: ["a", "b"]\n---\n\n# Request\n\nBody\n`,
    "---\ntrace_id: trace-2\nstatus: planned\nacceptance_criteria: not-a-list\nexpected_outcomes: 42\nscope: [bad]\n---\nbody",
    "---\ntrace_id: trace-3\neffort: extreme\n---\nbody",
    "---\ntrace_id: trace-4\nthinking: maybe\n---\nbody",
    "---\nstatus: pending\n---\nbody",
    "no frontmatter\n",
    "---\ntrace_id: trace-5\n---\n",
  ];
  const cases = [];
  for (const [index, input] of inputs.entries()) {
    const path = join(dir, `request-${index}.md`);
    await Deno.writeTextFile(path, input);
    events.length = 0;
    const result = await parser.parse(path);
    if (result === null || isRequestParseRejection(result)) {
      cases.push({ input, ok: false, rejected: result === null ? null : result.field, events: [...events] });
      continue;
    }
    cases.push({
      input,
      ok: true,
      frontmatter: result.frontmatter,
      body: result.body,
      events: [...events],
    });
  }
  await Deno.remove(dir, { recursive: true });
  return { name: "request_file.json", value: { ...merge.value, parse: jsonOf(cases) } };
}

async function promptCases(): Promise<IReferenceFile> {
  const adapter = new PlanAdapter();
  const schemaInstructions = adapter.getSchemaInstructions();
  const feedback = [
    buildPlanValidationFeedbackPrompt("Do the task.", "title is required", '{"description":"x"}'),
    buildPlanValidationFeedbackPrompt("  Another task.  ", "steps is required", "<plan></plan>"),
  ];
  const criticalContext = renderCriticalSkillsSection({
    matched: [
      skillMatchFixture({
        skillId: "critical-skill",
        name: "Critical",
        description: "Critical skill.",
        critical: true,
        content: "Critical body.",
      }),
    ],
    totalAvailable: 1,
    retrievalLatencyMs: 0,
  });
  const skillsContext = renderSkillsSection({
    matched: [
      skillMatchFixture({
        skillId: "normal-skill",
        name: "Normal",
        description: "Normal skill.",
        content: "Normal body.",
      }),
    ],
    totalAvailable: 1,
    retrievalLatencyMs: 0,
  });
  const prompts = new AgentRunnerPrompts({
    planAdapter: adapter,
    config: undefined,
    skills: { matchAndApplySkills: () => Promise.resolve({ skillIds: [], skillsContext: null }) },
    selectedModel: () => ({ provider: "mock", model: "mock-model" }),
    planningEngaged: () => false,
    journal: () => {},
  });
  const request: IParsedRequest = {
    userPrompt: "Do the task.",
    context: { [PORTAL_CONTEXT_KEY]: "Portal names: docs/README.md" },
    skills: [],
  };
  const plain = (await prompts.constructPrompt({ systemPrompt: "You are a planner." }, request)).prompt;
  return {
    name: "planning_prompt.json",
    value: {
      schema_version: 1,
      suite: SUITE,
      reference: REFERENCE,
      lockfile: LOCKFILE,
      schema_instructions: schemaInstructions,
      feedback,
      segment_order: ["system", "acceptance_criteria", "skills", "portal_knowledge", "memory", "task"],
      critical_skills: criticalContext,
      skills: skillsContext,
      plain_prompt: plain,
    },
  };
}

async function skillCases(): Promise<IReferenceFile> {
  const rows: Array<{ pinned: string[]; matched: string[]; defaults: string[]; expected: string[] }> = [];
  const make = (matches: readonly string[]) => {
    const journal: ISkillJournalRow[] = [];
    const deps = {
      skillsService: {
        forContext: () => ({
          matchSkills: () =>
            Promise.resolve({
              matches: matches.map((skillId) => ({ skillId, confidence: 0.8, matchedTriggers: {} })),
              totalAvailable: matches.length,
            }),
          getSkill: () => Promise.resolve(null),
        }),
        currentConfigGeneration: () => "gen-1",
      },
      disableSkills: false,
      contextBudgetChars: () => undefined,
      journal: { record: (_action: string, _target: string, payload: ISkillJournalRow) => journal.push(payload) },
    };
    // SAFETY: the stub implements every member that matchAndApplySkills reads.
    const skills = new AgentRunnerSkills(deps as never);
    return { skills, journal };
  };
  const cases = [
    { pinned: ["pinned-skill"], matched: [], defaults: [] },
    { pinned: [], matched: ["matched-skill"], defaults: [] },
    { pinned: [], matched: [], defaults: ["default-skill"] },
  ];
  for (const item of cases) {
    const { skills, journal } = make(item.matched);
    const blueprint = { systemPrompt: "prompt", defaultSkills: item.defaults };
    const request: IParsedRequest = { userPrompt: "task", context: {}, skills: item.pinned };
    // SAFETY: matchAndApplySkills reads only systemPrompt and defaultSkills from the blueprint.
    await skills.matchAndApplySkills(blueprint as never, request, "coder");
    const row = journal.find((entry) => Array.isArray(entry.skill_ids));
    rows.push({ ...item, expected: row && Array.isArray(row.skill_ids) ? row.skill_ids.map(String) : [] });
  }
  return {
    name: "planning_prompt.json",
    value: { schema_version: 1, suite: SUITE, reference: REFERENCE, skills_precedence: rows },
  };
}

function parsePlanCases(): IReferenceFile {
  const adapter = new PlanAdapter();
  const inputs = [
    '{"title":"Plan","description":"Do it.","steps":[{"step":1,"title":"One","description":"First.","successCriteria":["done"]}]}',
    '```json\n{"title":"Fenced","description":"Do it.","steps":[{"step":1,"title":"One","description":"First."}]}\n```',
    '<plan><title>XML Plan</title><description>Do it.</description><step number="1"><title>One</title><description>First.</description><tool>run_command</tool><params><command>echo hi</command></params></step></plan>',
    '{"description":"TOML blocks.","steps":[{"step":1,"title":"One","description":"First.","actions":"TOML_BLOCK:1"}]}\n\n```toml\n# TOML_BLOCK:1\ntool = "write_file"\ndescription = "Add the handler"\n[params]\npath = "src/api.ts"\ncontent = \'\'\'\nexport const x = 1;\n\'\'\'\n```',
    '{"description":"Missing steps"}',
    '{"title":"No description"}',
    "not json at all",
    "<plan><description>No steps.</description></plan>",
  ];
  const cases = [];
  for (const input of inputs) {
    try {
      const plan = adapter.parse(input);
      cases.push({ input, ok: true, plan });
    } catch (error) {
      const message = error instanceof PlanValidationError ? error.message : String(error);
      cases.push({ input, ok: false, error: message });
    }
  }
  return {
    name: "plan_parse.json",
    value: { schema_version: 1, suite: SUITE, reference: REFERENCE, parse: jsonOf(cases) },
  };
}

function xmlTagCases(): IReferenceFile {
  const validator = createOutputValidator();
  const inputs = [
    '<thought>think</thought>\n<content>{"a":1}</content>',
    "<THOUGHT>upper</THOUGHT><CONTENT>body</CONTENT>",
    "raw content only",
    "<thought>only thought</thought>",
    "",
  ];
  return {
    name: "plan_parse.json",
    value: {
      schema_version: 1,
      suite: SUITE,
      reference: REFERENCE,
      xml_tags: jsonOf(inputs.map((input) => ({ input, result: validator.parseXMLTags(input) }))),
    },
  };
}

async function renderCases(): Promise<IReferenceFile> {
  const adapter = new PlanAdapter();
  const dir = await Deno.makeTempDir({ prefix: "request_to_plan_render_" });
  const planInputs = [
    '{"title":"Execution","description":"Do the work.","estimatedDuration":"10m","risks":["risk one"],"steps":[{"step":1,"title":"One","description":"First.","successCriteria":["done"],"rollback":"revert"},{"step":2,"title":"Two","description":"Second.","dependencies":[1]}]}',
    '{"subject":"Security Audit","description":"Audit of the authentication system","steps":[{"step":1,"title":"Initial Scan","description":"Scan all entry points"}],"security":{"executiveSummary":"Found one critical vulnerability.","findings":[{"title":"Hardcoded Credentials","severity":"CRITICAL","location":"src/auth.ts:45","description":"Admin password is hardcoded.","impact":"Full system compromise.","remediation":"Use environment variables.","codeExample":"const pass = \'admin123\';"}],"recommendations":["Rotate all passwords"],"compliance":["SOC2 Section 4.5"]}}',
  ];
  const cases = [];
  for (const [index, content] of planInputs.entries()) {
    const plan = adapter.parse(content);
    const markdown = adapter.toMarkdown(plan);
    const metadata: IRequestMetadata = {
      requestId: `request-${index}`,
      traceId: FIXED_TRACE,
      createdAt: new Date(FIXED_CREATED),
      contextFiles: ["src/main.go"],
      contextWarnings: [],
      agentRole: "coder",
      subject: "Keep the request subject",
    };
    const result: IAgentExecutionResult = { thought: "Reasoning.", content, raw: content };
    const written = await new PlanWriter({
      plansDirectory: dir,
      includeReasoning: true,
      generateWikiLinks: true,
      runtimeRoot: dir,
    }).writePlan(result, metadata);
    cases.push({ plan, markdown, view: written.content });
  }
  await Deno.remove(dir, { recursive: true });
  return {
    name: "plan_render.json",
    value: { schema_version: 1, suite: SUITE, reference: REFERENCE, lockfile: LOCKFILE, render: jsonOf(cases) },
  };
}

function jsonOf<T>(value: T): JSONValue {
  return JSON.parse(JSON.stringify(value));
}

function encode(value: TFixtureValue): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

/** Collects every request-to-plan group and encodes it exactly as the committed fixture bytes. */
async function collectRequestToPlan(): Promise<IRecordedFile[]> {
  return (await collect()).map((file) => ({ name: file.name, text: encode(file.value) }));
}

async function collect(): Promise<IReferenceFile[]> {
  const requests = await parseCases(mergeCases(formatCases(splitCases(subjectCases()))));
  const prompt = await promptCases();
  const skill = await skillCases();
  const planning = { ...prompt, value: { ...prompt.value, ...skill.value } };
  const parse = xmlTagCases();
  const planParse = { ...parse, value: { ...parse.value, ...parsePlanCases().value } };
  const render = await renderCases();
  return [requests, planning, planParse, render];
}

if (import.meta.main) console.log(JSON.stringify(await collectRequestToPlan()));
