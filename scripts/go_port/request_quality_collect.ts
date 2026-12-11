#!/usr/bin/env -S deno run -A
/**
 * @module GoPortRequestQualityCollect
 * @path scripts/go_port/request_quality_collect.ts
 * @description Collects the request quality reference cases: the kept heuristic assessment of a body corpus and the
 * kept quality gate assessment without a provider for each mode and gate option. The recorder runs this source as the
 * main module of a pinned adapter in the verified frozen a956e0c8a snapshot, with its package imports rewritten to
 * snapshot files, so every import resolves to the frozen source.
 * @architectural-layer Tooling
 * Usage: not run directly; scripts/go_port/request_quality_reference.ts runs it inside the frozen snapshot.
 */
import { assessHeuristic } from "../../packages/quality-gate/src/heuristic_assessor.ts";
import { LlmQualityAssessor } from "../../packages/quality-gate/src/llm_assessor.ts";
import { enrichRequest } from "../../packages/quality-gate/src/request_enricher_llm.ts";
import { buildQualityGateConfig, RequestQualityGate } from "../../packages/quality-gate/src/request_quality_gate.ts";
import {
  type IRequestQualityAssessment,
  type IRequestQualityIssue,
  RequestQualityAssessmentSchema,
  RequestQualityIssueSeverity,
  RequestQualityIssueType,
} from "../../packages/schemas/src/request_quality_assessment.ts";
import { OutputValidator } from "../../packages/tool-runtime/src/output_validator.ts";

/** One recorded fixture file and its exact bytes. */
interface IRecordedFile {
  readonly name: string;
  readonly text: string;
}

const REFERENCE = "a956e0c8a413919cd0be3099eaec83e2b100b9fc";
const SUITE = "request-quality-v1";
const LOCKFILE = "7dfc040c77813c791a86d7c79162438668e33a7a1688ef3cb6961bf6d5dae6ef";
const FILE_NAME = "request_quality.json";

/** The body corpus: every heuristic issue and bonus, line terminators, whitespace and case-folding probes. */
const BODIES: ReadonlyArray<readonly [string, string]> = [
  ["empty", ""],
  ["whitespace-only", "  \n\t\u3000 "],
  ["question-word", "Why?"],
  ["short-verb", "Fix it"],
  ["no-verb", "The login page looks strange on small phones today."],
  ["questions-only", "Why does the parser fail on long lines? Can we avoid it?"],
  ["questions-and-exclamation", "Is the cache broken! Why is it slow? Nobody knows."],
  ["no-specific-nouns", "Create a nicer welcome message for new visitors of the site."],
  ["file-reference-path", "Fix the crash in src/parser/main.ts when the input is empty."],
  ["file-reference-backtick", "Update `config.toml` so the cache stays enabled after restart."],
  ["acceptance-keywords", "Implement retry logic for uploads. It must retry three times and should log each failure."],
  ["bullet-list", "Refactor the upload module:\n- split the reader\n- rename the writer"],
  ["numbered-list", "Write cases for the parser:\n1. empty input\n2) very long input"],
  ["unicode-bullets", "Change the menu:\n\u2022 move the help item\n\u2022 hide the beta item"],
  ["bullet-across-lines", "Remove dead code\n-\nthe old reader\n*\nthe old writer"],
  ["technical-terms", "Add an API endpoint that returns JSON for every order."],
  ["context-heading", "## Context\nThe exporter drops rows.\n\nFix the exporter so that no rows are dropped."],
  ["context-colon", "Background: users lose drafts when the tab closes.\nCreate an autosave for drafts."],
  [
    "full-marks",
    "## Context\nUploads fail on slow links.\n\nImplement resumable uploads in src/upload/client.ts using the HTTP API:\n" +
    "- keep a JSON progress file\n- retry each chunk\n\nThe upload must resume after a restart.",
  ],
  ["crlf-list", "Refactor the upload module:\r\n- split the reader\r\n- rename the writer\r\nSee src/reader/mod.go"],
  ["line-separator-list", "\u3000\u00a0Fix the API timeout\u2028- retry once\u2028- log the failure\u00a0"],
  ["supplementary-plane", "\u{1F600}\u{1F600}\u{1F600}\u{1F600}\u{1F600}\u{1F600}\u{1F600}\u{1F600}\u{1F600} fix"],
  ["next-line-kept", "\u0085Fix the bug\u0085"],
  ["dotted-capital-i", "\u0130mplement a cache for the API layer."],
  ["long-s-folding", "Fix the j\u017Fon export of the report screen."],
  ["kelvin-folding", "Fix the doc\u212Aer image for the worker pods."],
];

/** The TOML form of the quality gate options. */
type GateTomlConfig = Parameters<typeof buildQualityGateConfig>[0];

/** The quality gate options recorded for each gate body, in TOML key form. */
const GATE_CONFIGS: ReadonlyArray<readonly [string, GateTomlConfig]> = [
  ["defaults", {}],
  ["heuristic", { mode: "heuristic" }],
  ["llm-without-provider", { mode: "llm" }],
  ["unknown-mode", { mode: "bogus" }],
  ["disabled", { enabled: false }],
  ["block-unactionable", { block_unactionable: true }],
  ["no-auto-enrich", { auto_enrich: false }],
  ["low-thresholds", { mode: "heuristic", thresholds: { minimum: 10, enrichment: 25, proceed: 30 } }],
  ["high-thresholds", { mode: "heuristic", thresholds: { minimum: 40, enrichment: 60, proceed: 90 } }],
];

/** The bodies that span the score bands for the gate cases. */
const GATE_BODIES: readonly string[] = [
  "question-word",
  "short-verb",
  "no-specific-nouns",
  "file-reference-path",
  "technical-terms",
  "full-marks",
];

/** The bodies that exercise the D-275-16 replacement patterns in the assessor prompt. */
const ASSESSOR_PROMPT_BODIES: ReadonlyArray<readonly [string, string]> = [
  ["dollar-ampersand", "Fix the parser and keep $& in the error message."],
  ["dollar-dollar", "Fix the report so it prints $$ instead of the matched text."],
  ["dollar-backtick", "Document $` in the prompt template guide."],
  ["dollar-quote", "Document $' in the prompt template guide."],
  ["request-text-placeholder", "Replace {requestText} only once in the template."],
  ["replacement-mix", "Keep $&, $$, $`, $' and {requestText} literal in the assessor prompt."],
];

/** The valid assessment that the capturing provider returns, so the assessor runs its normal path. */
const VALID_ASSESSMENT_RESPONSE = JSON.stringify({
  score: 72,
  level: "good",
  issues: [],
  recommendation: "proceed",
});

/** The enricher prompt cases: the two kept issue sets and the D-275-16 replacement patterns. */
const ENRICHER_CASES: ReadonlyArray<readonly [string, string, ReadonlyArray<IRequestQualityIssue>]> = [
  [
    "enricher-prompt-missing-context",
    "Update the uploader so the progress bar stops at the end.",
    [{
      type: RequestQualityIssueType.MISSING_CONTEXT,
      description: "The request names no file.",
      severity: RequestQualityIssueSeverity.MAJOR,
      suggestion: "Name the uploader file.",
    }],
  ],
  [
    "enricher-prompt-vague-ambiguous",
    "Fix the thing in the API.",
    [
      {
        type: RequestQualityIssueType.VAGUE,
        description: "The change is not specific.",
        severity: RequestQualityIssueSeverity.MAJOR,
        suggestion: "State the change in one sentence.",
      },
      {
        type: RequestQualityIssueType.AMBIGUOUS,
        description: "Two endpoints match the request.",
        severity: RequestQualityIssueSeverity.BLOCKER,
        suggestion: "Name one endpoint.",
      },
    ],
  ],
  [
    "enricher-prompt-dollar-ampersand",
    "Fix the parser and keep $& in the error message.",
    [{
      type: RequestQualityIssueType.MISSING_CONTEXT,
      description: "The request names no file.",
      severity: RequestQualityIssueSeverity.MAJOR,
      suggestion: "Name the parser file.",
    }],
  ],
  [
    "enricher-prompt-issues-placeholder",
    "Fix the parser and keep {issues} literal in the prompt.",
    [{
      type: RequestQualityIssueType.MISSING_CONTEXT,
      description: "The request names no file.",
      severity: RequestQualityIssueSeverity.MAJOR,
      suggestion: "Name the parser file.",
    }],
  ],
];

/** The assessor parser cases: valid shapes, every LLM-only issue type, malformed JSON and wrong shapes. */
const PARSER_RESPONSES: ReadonlyArray<readonly [string, string]> = [
  [
    "valid-proceed",
    JSON.stringify({ score: 72, level: "good", issues: [], recommendation: "proceed" }),
  ],
  [
    "valid-enriched",
    JSON.stringify({
      score: 60,
      level: "acceptable",
      issues: [{
        type: "ambiguous",
        description: "The request names two possible targets.",
        severity: "major",
        suggestion: "Name one target.",
      }],
      recommendation: "auto-enrich",
      enrichedBody: "Update src/parser.go and keep one target.",
    }),
  ],
  [
    "llm-issue-conflicting",
    JSON.stringify({
      score: 45,
      level: "poor",
      issues: [{
        type: "conflicting",
        description: "The request asks for both a fixed and a relative path.",
        severity: "blocker",
        suggestion: "Choose one path form.",
      }],
      recommendation: "needs-clarification",
    }),
  ],
  [
    "llm-issue-too-broad",
    JSON.stringify({
      score: 40,
      level: "poor",
      issues: [{
        type: "too_broad",
        description: "The request covers the whole application.",
        severity: "major",
        suggestion: "Limit the change to one module.",
      }],
      recommendation: "needs-clarification",
    }),
  ],
  [
    "llm-issue-no-acceptance-criteria",
    JSON.stringify({
      score: 55,
      level: "acceptable",
      issues: [{
        type: "no_acceptance_criteria",
        description: "The request has no way to check the result.",
        severity: "major",
        suggestion: "State the expected output.",
      }],
      recommendation: "auto-enrich",
    }),
  ],
  ["malformed-json", "not a json object"],
  [
    "wrong-shape-missing-score",
    JSON.stringify({ level: "good", issues: [], recommendation: "proceed" }),
  ],
  [
    "wrong-shape-score-range",
    JSON.stringify({ score: 101, level: "excellent", issues: [], recommendation: "proceed" }),
  ],
  [
    "wrong-shape-level",
    JSON.stringify({ score: 72, level: "great", issues: [], recommendation: "proceed" }),
  ],
  [
    "wrong-shape-recommendation",
    JSON.stringify({ score: 72, level: "good", issues: [], recommendation: "ship-it" }),
  ],
  [
    "wrong-shape-issue-type",
    JSON.stringify({
      score: 72,
      level: "good",
      issues: [{
        type: "unknown_issue",
        description: "A description",
        severity: "major",
        suggestion: "A suggestion",
      }],
      recommendation: "proceed",
    }),
  ],
  [
    "wrong-shape-issue-empty-description",
    JSON.stringify({
      score: 72,
      level: "good",
      issues: [{ type: "vague", description: "", severity: "major", suggestion: "A suggestion" }],
      recommendation: "proceed",
    }),
  ],
];

interface IRecordedAssessment {
  readonly score: number;
  readonly level: string;
  readonly issues: ReadonlyArray<Readonly<Record<string, string>>>;
  readonly recommendation: string;
  readonly mode: string;
}

interface IRecordedGateCase {
  readonly id: string;
  readonly config: GateTomlConfig;
  readonly body: string;
  readonly result: IRecordedAssessment;
}

interface IRecordedAssessorPromptCase {
  readonly id: string;
  readonly body: string;
  readonly prompt: string;
}

interface IRecordedAssessorResult {
  readonly score: number;
  readonly level: string;
  readonly issues: ReadonlyArray<Readonly<Record<string, string>>>;
  readonly recommendation: string;
  readonly enrichedBody?: string;
}

interface IRecordedAssessorParseCase {
  readonly id: string;
  readonly response: string;
  readonly valid: boolean;
  readonly result?: IRecordedAssessorResult;
}

interface IRecordedEnricherPromptCase {
  readonly id: string;
  readonly body: string;
  readonly issues: ReadonlyArray<Readonly<IRequestQualityIssue>>;
  readonly prompt: string;
}

/** Captures every prompt of the kept assessor, so the Go prompt builder can replay it. */
class CapturingProvider {
  readonly id = "capture";
  readonly prompts: string[] = [];

  constructor(private readonly content: string) {}

  generate(prompt: string): Promise<{
    content: string;
    usage: { promptTokens: number; completionTokens: number; totalTokens: number };
    model: string;
    provider: string;
  }> {
    this.prompts.push(prompt);
    return Promise.resolve({
      content: this.content,
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      model: this.id,
      provider: this.id,
    });
  }
}

function recordedIssueFields(issues: ReadonlyArray<Readonly<IRequestQualityIssue>>): ReadonlyArray<
  Readonly<Record<string, string>>
> {
  return issues.map((issue) => ({
    type: issue.type,
    description: issue.description,
    severity: issue.severity,
    suggestion: issue.suggestion,
  }));
}

/** Keeps the deterministic fields. The assessment time and duration are dropped. */
function recorded(result: IRequestQualityAssessment): IRecordedAssessment {
  return {
    score: result.score,
    level: result.level,
    issues: recordedIssueFields(result.issues),
    recommendation: result.recommendation,
    mode: String(result.metadata.mode),
  };
}

/** Records the assessor prompt and parser cases. The metadata fields are injected after validation. */
async function assessorCases(): Promise<{
  prompts: IRecordedAssessorPromptCase[];
  parse: IRecordedAssessorParseCase[];
}> {
  const provider = new CapturingProvider(VALID_ASSESSMENT_RESPONSE);
  const assessor = new LlmQualityAssessor(provider, new OutputValidator());
  const prompts: IRecordedAssessorPromptCase[] = [];
  for (const [id, body] of [...BODIES, ...ASSESSOR_PROMPT_BODIES]) {
    provider.prompts.length = 0;
    await assessor.assess(body);
    if (provider.prompts.length !== 1) throw new Error(`assessor calls for ${id}: ${provider.prompts.length}`);
    prompts.push({ id, body, prompt: provider.prompts[0] });
  }

  const validator = new OutputValidator();
  const schema = RequestQualityAssessmentSchema.omit({ metadata: true });
  const parse = PARSER_RESPONSES.map(([id, response]): IRecordedAssessorParseCase => {
    const validation = validator.validate(response, schema);
    if (!validation.success || !validation.value) return { id, response, valid: false };
    return {
      id,
      response,
      valid: true,
      result: {
        score: validation.value.score,
        level: validation.value.level,
        issues: recordedIssueFields(validation.value.issues),
        recommendation: validation.value.recommendation,
        ...(validation.value.enrichedBody === undefined ? {} : { enrichedBody: validation.value.enrichedBody }),
      },
    };
  });
  return { prompts, parse };
}

/** Records the kept enricher prompt for the two issue sets and the D-275-16 replacement patterns. */
async function enricherCases(): Promise<IRecordedEnricherPromptCase[]> {
  const provider = new CapturingProvider("Enriched request body.");
  const prompts: IRecordedEnricherPromptCase[] = [];
  for (const [id, body, issues] of ENRICHER_CASES) {
    provider.prompts.length = 0;
    await enrichRequest(provider, body, [...issues]);
    if (provider.prompts.length !== 1) throw new Error(`enricher calls for ${id}: ${provider.prompts.length}`);
    prompts.push({ id, body, issues, prompt: provider.prompts[0] });
  }
  return prompts;
}

function bodyOf(id: string): string {
  const found = BODIES.find(([name]) => name === id);
  if (!found) throw new Error(`unknown body ${id}`);
  return found[1];
}

async function gateCases(): Promise<IRecordedGateCase[]> {
  const cases: IRecordedGateCase[] = [];
  for (const [configId, config] of GATE_CONFIGS) {
    const gate = new RequestQualityGate(buildQualityGateConfig(config));
    for (const bodyId of GATE_BODIES) {
      const result = await gate.assess(bodyOf(bodyId));
      cases.push({ id: `${configId}/${bodyId}`, config, body: bodyOf(bodyId), result: recorded(result) });
    }
  }
  return cases;
}

/** Collects the request quality file and encodes it exactly as the committed fixture bytes. */
async function collectRequestQuality(): Promise<IRecordedFile[]> {
  const value = {
    schema_version: 1,
    suite: SUITE,
    reference: REFERENCE,
    lockfile: LOCKFILE,
    heuristic: BODIES.map(([id, body]) => ({ id, body, result: recorded(assessHeuristic(body)) })),
    gate: await gateCases(),
    assessor: await assessorCases(),
    enricher: { prompts: await enricherCases() },
  };
  return [{ name: FILE_NAME, text: `${JSON.stringify(value, null, 2)}\n` }];
}

if (import.meta.main) console.log(JSON.stringify(await collectRequestQuality()));
