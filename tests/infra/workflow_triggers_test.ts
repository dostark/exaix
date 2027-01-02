/**
 * @module WorkflowTriggersTest
 * @path tests/infra/workflow_triggers_test.ts
 * @description Verifies that branch-scoped CI and failure reporting target main.
 */

import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { parse } from "@std/yaml";

const WORKFLOWS_DIR = ".github/workflows";
const MAIN_BRANCH = "main";
const BRANCH_EVENTS = ["push", "pull_request"] as const;
const TEAM_TEST_COMMAND = "deno task test:team";
const MAIN_TRIGGERED_WORKFLOWS = ["code-quality.yml", "pr-validation.yml", "merge-validation.yml"];
const FAILURE_ISSUES_WORKFLOW = "file-ci-failure-issues.yml";

interface IBranchTrigger {
  branches?: string[];
}

interface IWorkflowStep {
  run?: string;
}

interface IWorkflowJob {
  steps?: IWorkflowStep[];
}

interface IWorkflow {
  on?: Record<string, IBranchTrigger | null>;
  jobs?: Record<string, IWorkflowJob>;
}

interface IBranchListing {
  workflow: string;
  event: string;
  branches: string[];
}

async function readWorkflows(): Promise<Map<string, IWorkflow>> {
  const workflows = new Map<string, IWorkflow>();
  for await (const entry of Deno.readDir(WORKFLOWS_DIR)) {
    if (!entry.isFile || !entry.name.endsWith(".yml")) continue;
    const text = await Deno.readTextFile(join(WORKFLOWS_DIR, entry.name));
    workflows.set(entry.name, parse(text) as IWorkflow);
  }
  return workflows;
}

function listBranchTriggers(workflows: Map<string, IWorkflow>): IBranchListing[] {
  const listings: IBranchListing[] = [];
  for (const [workflow, definition] of workflows) {
    for (const event of BRANCH_EVENTS) {
      const branches = definition.on?.[event]?.branches;
      if (branches !== undefined) listings.push({ workflow, event, branches });
    }
  }
  return listings;
}

Deno.test("workflow triggers: branch-scoped push and pull request validation target main", async () => {
  const listings = listBranchTriggers(await readWorkflows());
  const validationTriggers = listings.filter((listing) => MAIN_TRIGGERED_WORKFLOWS.includes(listing.workflow));
  const triggered = new Set(validationTriggers.map((listing) => listing.workflow));
  for (const workflow of MAIN_TRIGGERED_WORKFLOWS) {
    assert(triggered.has(workflow), `${workflow} has no ${MAIN_BRANCH} push/pull_request trigger`);
  }
  for (const listing of validationTriggers) {
    assertEquals(
      listing.branches,
      [MAIN_BRANCH],
      `${listing.workflow} ${listing.event} lists an unexpected branch set`,
    );
  }
});

Deno.test("workflow triggers: issue filing watches only runs on main", async () => {
  const workflow = (await readWorkflows()).get(FAILURE_ISSUES_WORKFLOW);
  assertEquals(workflow?.on?.workflow_run?.branches, [MAIN_BRANCH]);
});

Deno.test("workflow triggers: the Team test step remains in code-quality", async () => {
  const workflow = (await readWorkflows()).get("code-quality.yml");
  assert(workflow !== undefined, "code-quality.yml is missing");
  const runs = Object.values(workflow.jobs ?? {})
    .flatMap((job) => job.steps ?? [])
    .map((step) => step.run ?? "");
  assert(
    runs.some((run) => run.includes(TEAM_TEST_COMMAND)),
    `code-quality.yml has no step running "${TEAM_TEST_COMMAND}"`,
  );
});
