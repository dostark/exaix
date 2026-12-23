/**
 * @module CheckStepBoundaryTest
 * @path tests/scripts/check_step_boundary_test.ts
 * @description Verifies scripts/check_step_boundary.ts validates step completion markers,
 *   evidence paths, topological depends_on ordering, and optional clean-worktree state.
 * @architectural-layer Unit
 * @dependencies [@std/assert, @std/path, @exaix/testing]
 * @related-files [scripts/check_step_boundary.ts]
 */

import { assertEquals, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import { withTempDir } from "@exaix/testing";
import { checkStepBoundary } from "../../scripts/check_step_boundary.ts";

function buildPlan(stepSection: string): string {
  return `---
status: READY_FOR_IMPLEMENTATION
version: "0.1"
---

## Implementation Plan

${stepSection}
`;
}

Deno.test("[check_step_boundary] completed topological step with valid markers passes", async () => {
  await withTempDir(async (dir) => {
    const planPath = join(dir, "phase-999-test.md");
    const plan = buildPlan(`### Step 2 — Wire feature

**Planned Tests.**

- ✅ \`internal/core/l0/foo_test.go:TestFoo\` → \`exaix-go/internal/core/l0/foo_test.go\`

**Success Criteria.**

- ✅ Behavior holds. → \`exaix-go\`
- ⚠️ deferred Later integration → \`FooSymbol\`

\`\`\`yaml
# step-manifest
step: 2
title: "Wire feature"
depends_on: [1]
\`\`\`
`);
    await Deno.writeTextFile(planPath, plan);
    const result = await checkStepBoundary({ planPath, step: 2 });
    assertEquals(result.ok, true);
    assertEquals(result.errors, []);
    assertEquals(result.checkedCount, 2);
    assertEquals(result.deferredCount, 1);
  }, { prefix: "csb-pass-" });
});

Deno.test("[check_step_boundary] open checkboxes in target step fail", async () => {
  await withTempDir(async (dir) => {
    const planPath = join(dir, "phase-999-test.md");
    const plan = buildPlan(`### Step 1 — First slice

**Planned Tests.**

- ✅ \`TestA\` → \`exaix-go/a_test.go\`
- [ ] \`TestB\`

**Success Criteria.**

- [ ] Criterion open

\`\`\`yaml
# step-manifest
step: 1
depends_on: []
\`\`\`
`);
    await Deno.writeTextFile(planPath, plan);
    const result = await checkStepBoundary({ planPath, step: 1 });
    assertEquals(result.ok, false);
    assertEquals(result.openCount, 2);
    assertStringIncludes(result.errors[0], "open checkbox");
  }, { prefix: "csb-open-" });
});

Deno.test("[check_step_boundary] non-topological depends_on fails unless explicitly allowed", async () => {
  await withTempDir(async (dir) => {
    const planPath = join(dir, "phase-999-test.md");
    const plan = buildPlan(`### Step 4 — Circuit breaker

**Success Criteria.**

- ✅ Circuit opens. → \`exaix-go\`

\`\`\`yaml
# step-manifest
step: 4
depends_on: [1, 2, 7]
\`\`\`
`);
    await Deno.writeTextFile(planPath, plan);

    const strictResult = await checkStepBoundary({ planPath, step: 4 });
    assertEquals(strictResult.ok, false);
    assertStringIncludes(strictResult.errors[0], "non-topological");

    const relaxedResult = await checkStepBoundary({
      planPath,
      step: 4,
      allowNonTopological: true,
    });
    assertEquals(relaxedResult.ok, true);
  }, { prefix: "csb-topo-" });
});

Deno.test("[check_step_boundary] missing step number fails", async () => {
  await withTempDir(async (dir) => {
    const planPath = join(dir, "phase-999-test.md");
    const plan = buildPlan(`### Step 1 — Only step

- ✅ Done → \`exaix-go\`
`);
    await Deno.writeTextFile(planPath, plan);
    const result = await checkStepBoundary({ planPath, step: 3 });
    assertEquals(result.ok, false);
    assertStringIncludes(result.errors[0], "Step 3 not found");
  }, { prefix: "csb-missing-" });
});

Deno.test("[check_step_boundary] checked criterion without path fails", async () => {
  await withTempDir(async (dir) => {
    const planPath = join(dir, "phase-999-test.md");
    const plan = buildPlan(`### Step 1 — Missing path

- ✅ Done without arrow path

\`\`\`yaml
# step-manifest
step: 1
depends_on: []
\`\`\`
`);
    await Deno.writeTextFile(planPath, plan);
    const result = await checkStepBoundary({ planPath, step: 1 });
    assertEquals(result.ok, false);
    assertStringIncludes(result.errors[0], "missing evidence path");
  }, { prefix: "csb-nopath-" });
});
