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
import { buildQualityGateConfig, RequestQualityGate } from "../../packages/quality-gate/src/request_quality_gate.ts";
import type { IRequestQualityAssessment } from "../../packages/schemas/src/request_quality_assessment.ts";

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

/** Keeps the deterministic fields. The assessment time and duration are dropped. */
function recorded(result: IRequestQualityAssessment): IRecordedAssessment {
  return {
    score: result.score,
    level: result.level,
    issues: result.issues.map((issue) => ({
      type: issue.type,
      description: issue.description,
      severity: issue.severity,
      suggestion: issue.suggestion,
    })),
    recommendation: result.recommendation,
    mode: String(result.metadata.mode),
  };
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
  };
  return [{ name: FILE_NAME, text: `${JSON.stringify(value, null, 2)}\n` }];
}

if (import.meta.main) console.log(JSON.stringify(await collectRequestQuality()));
