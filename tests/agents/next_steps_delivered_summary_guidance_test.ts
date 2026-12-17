/**
 * @module NextStepsDeliveredSummaryGuidanceTest
 * @path tests/agents/next_steps_delivered_summary_guidance_test.ts
 * @description Verifies the parent and Go next-steps phase-closing skills require a plain-English
 *   Delivered Summary of phase deliverables in the phase plan at the closing commit.
 * @architectural-layer Test
 */

import { assertStringIncludes } from "@std/assert";
import { join } from "@std/path";

const PARENT_SKILL = ".copilot/skills/next-steps/SKILL.md";
const GO_SKILL = join("exaix-go", ".agents", "skills", "next-steps", "SKILL.md");

Deno.test("Agent docs: next-steps adds a Delivered Summary to the phase plan at closure", async () => {
  for (const path of [PARENT_SKILL, GO_SKILL]) {
    const md = (await Deno.readTextFile(path)).replace(/\s+/g, " ");
    for (
      const phrase of [
        "## Delivered Summary",
        "immediately after the planning-time `## Executive Summary`",
        "user-visible capabilities",
        "authority and security boundaries",
        "verification actually performed",
        "intentional non-goals or recorded divergences",
        "Do not replace the planning-time Executive Summary",
      ]
    ) {
      assertStringIncludes(md, phrase, `${path} should contain: ${phrase}`);
    }
  }
});
