/**
 * @module CiTestGroupsTest
 * @path tests/infra/ci_test_groups_test.ts
 * @description Proves that the parallel CI test groups run each test file of the full suite exactly once.
 * @architectural-layer Test
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { walk } from "@std/fs";
import { parse } from "@std/yaml";

const FULL_SUITE_TASK = "test_verbose";
const TEST_COMMAND = "deno test --allow-all ";
const IGNORE_FLAG = "--ignore=";
const GROUP_ARGS = "${{ matrix.args }}";
const TEST_FILE = /(?:^|\/)(?:[^/]*[._])?test\.(?:ts|tsx|mts|js|mjs|jsx)$/;

interface IStep {
  if?: string;
  run?: string;
}

interface IJob {
  strategy?: { "fail-fast"?: boolean; matrix?: { include?: { group: string; args: string }[] } };
  steps?: IStep[];
}

interface IWorkflow {
  on?: { workflow_run?: { workflows?: string[] } };
  name?: string;
  jobs: Record<string, IJob>;
}

interface IDenoConfig {
  tasks: Record<string, string>;
  test: { exclude: string[] };
}

interface ISelection {
  paths: string[];
  ignored: string[];
}

async function readWorkflow(name: string): Promise<IWorkflow> {
  return parse(await Deno.readTextFile(`.github/workflows/${name}`)) as IWorkflow;
}

async function readFullSuite(): Promise<ISelection> {
  const config = JSON.parse(await Deno.readTextFile("deno.json")) as IDenoConfig;
  const command = config.tasks[FULL_SUITE_TASK];
  assertEquals(command.slice(0, TEST_COMMAND.length), TEST_COMMAND, `${FULL_SUITE_TASK} has an unexpected form`);
  return { paths: command.slice(TEST_COMMAND.length).split(" "), ignored: config.test.exclude };
}

/** Reads one group. An --ignore flag replaces the exclusions of deno.json, as the Deno CLI does. */
function parseGroup(args: string, configured: string[]): ISelection {
  const words = args.trim().split(/\s+/);
  const ignore = words.find((word) => word.startsWith(IGNORE_FLAG));
  const paths = words.filter((word) => word !== ignore);
  assert(paths.every((path) => !path.startsWith("-")), `unexpected flag in "${args}"`);
  return { paths, ignored: ignore?.slice(IGNORE_FLAG.length).split(",") ?? configured };
}

function contains(path: string, file: string): boolean {
  return file === path || file.startsWith(path.endsWith("/") ? path : `${path}/`);
}

function selects(selection: ISelection, file: string): boolean {
  return selection.paths.some((path) => contains(path, file)) &&
    !selection.ignored.some((path) => contains(path, file));
}

async function listTestFiles(roots: string[]): Promise<string[]> {
  const files: string[] = [];
  for (const root of roots) {
    for await (const entry of walk(root, { includeDirs: false, match: [TEST_FILE], skip: [/node_modules/] })) {
      files.push(entry.path);
    }
  }
  return files;
}

async function readGroups(): Promise<{ job: IJob; groups: { group: string; args: string }[] }> {
  const job = (await readWorkflow("merge-validation.yml")).jobs["test-suite"];
  assert(job !== undefined, "merge-validation.yml has no test-suite job");
  return { job, groups: job.strategy?.matrix?.include ?? [] };
}

Deno.test("[ci_test_groups] the groups run each file of the full suite exactly once", async () => {
  const full = await readFullSuite();
  const { groups } = await readGroups();
  const selections = groups.map(({ group, args }) => ({ group, selection: parseGroup(args, full.ignored) }));
  const files = await listTestFiles(full.paths);
  assert(files.some((file) => selects(full, file)), "the full suite selects no test file");

  const wrong: string[] = [];
  for (const file of files) {
    const owners = selections.filter(({ selection }) => selects(selection, file)).map(({ group }) => group);
    const expected = selects(full, file) ? 1 : 0;
    if (owners.length !== expected) wrong.push(`${file}: expected ${expected} group(s), got [${owners.join(", ")}]`);
  }
  assertEquals(wrong, []);
});

Deno.test("[ci_test_groups] each named path exists, so a moved test file cannot leave a stale group", async () => {
  const full = await readFullSuite();
  for (const { args } of (await readGroups()).groups) {
    const { paths, ignored } = parseGroup(args, full.ignored);
    for (const path of [...paths, ...ignored]) await Deno.stat(path);
  }
});

Deno.test("[ci_test_groups] the job runs its group unconditionally and one failure does not stop the others", async () => {
  const { job } = await readGroups();
  assertEquals(job.strategy?.["fail-fast"], false);
  const step = job.steps?.find((candidate) => candidate.run?.includes(GROUP_ARGS));
  assertEquals(step?.run, `${TEST_COMMAND}${GROUP_ARGS}`);
  assertEquals(step?.if, undefined);
});

Deno.test("[ci_test_groups] a push does not repeat the suite in the edition build job", async () => {
  const steps = (await readWorkflow("code-quality.yml")).jobs["edition-build"].steps ?? [];
  const suites = steps.filter((step) => /deno task test(?::solo|:team|_verbose)?$/.test(step.run ?? ""));
  assertEquals(suites.map((step) => step.run), ["deno task test:team"], "a pull request runs the Team suite once");
  assertEquals(suites[0].if, "github.event_name == 'pull_request'");
});

Deno.test("[ci_test_groups] a failed suite still files an issue", async () => {
  const name = (await readWorkflow("merge-validation.yml")).name;
  assert(name !== undefined, "merge-validation.yml has no name");
  const watched = (await readWorkflow("file-ci-failure-issues.yml")).on?.workflow_run?.workflows ?? [];
  assertStringIncludes(watched.join("\n"), name);
});
