/**
 * @module GoPortScenarioRunnerReferenceTest
 * @path tests/scripts/go_port_scenario_runner_reference_test.ts
 * @description Verifies that the scenario-runner reference is recorded only from the verified frozen snapshot and
 * that the analysis-disabled baseline is read from the runner's own run manifests.
 * @architectural-layer Test
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { withTempDir } from "@exaix/testing";
import {
  prepareScenarioRunnerSnapshot,
  readBaselineVerdicts,
  SCENARIO_RUNNER_GROUPS,
  writeScenarioRunnerReference,
} from "../../scripts/go_port/scenario_runner_reference.ts";

const ROOT = fromFileUrl(new URL("../../", import.meta.url));
const COMMITTED_DIR = join(ROOT, "exaix-go", "tools", "scenariorun", "testdata", "reference");
const HOST_MODULE = join(ROOT, "scripts", "go_port", "scenario_runner_reference.ts");
const MANIFEST = "manifest.json";
const BASELINE = "baseline.json";
const RUN_MANIFEST = "run-manifest.json";

async function recordInto(snapshot: string, target: string, scenarios?: readonly string[]): Promise<void> {
  await Deno.mkdir(target, { recursive: true });
  await Deno.copyFile(join(COMMITTED_DIR, MANIFEST), join(target, MANIFEST));
  await writeScenarioRunnerReference(snapshot, target, scenarios);
}

async function entries(dir: string): Promise<string[]> {
  return (await Array.fromAsync(Deno.readDir(dir))).map((entry) => entry.name).sort();
}

async function writeRunManifest(output: string, id: string, outcome: string): Promise<void> {
  await Deno.mkdir(join(output, id), { recursive: true });
  await Deno.writeTextFile(join(output, id, RUN_MANIFEST), JSON.stringify({ scenarioId: id, outcome }));
}

Deno.test("go-port-scenario-runner-reference: the frozen snapshot reproduces the committed files", async () => {
  await withTempDir(async (dir) => {
    const snapshot = join(dir, "snapshot");
    await prepareScenarioRunnerSnapshot(snapshot);
    for (const run of ["first", "second"]) {
      const target = join(dir, run);
      await recordInto(snapshot, target);
      for (const name of [...SCENARIO_RUNNER_GROUPS, MANIFEST]) {
        assertEquals(
          await Deno.readTextFile(join(target, name)),
          await Deno.readTextFile(join(COMMITTED_DIR, name)),
          `${run} ${name}`,
        );
      }
    }
    const refused = join(dir, "refused");
    await Deno.mkdir(refused);
    await Deno.writeTextFile(join(snapshot, "deno.lock"), "\n", { append: true });
    await assertRejects(() => writeScenarioRunnerReference(snapshot, refused), Error, "snapshot lockfile differs");
    assertEquals(await entries(refused), []);
  });
});

Deno.test("go-port-scenario-runner-reference: a live checkout is refused before collection", async () => {
  await withTempDir(async (dir) => {
    await assertRejects(() => writeScenarioRunnerReference(ROOT, dir), Error, "snapshot HEAD differs");
    assertEquals(await entries(dir), []);
  });
});

Deno.test("go-port-scenario-runner-reference: the host module imports no live TypeScript source", async () => {
  const source = await Deno.readTextFile(HOST_MODULE);
  const imports = source.split("\n").filter((line) => /^(import|export) .* from "/.test(line));
  assert(imports.length > 0, "the host module has no import statement");
  for (const line of imports) {
    assert(
      !/from "(@exaix\/|\.\.\/\.\.\/(packages|tests)\/)/.test(line),
      `the host module imports live source: ${line}`,
    );
  }
});

Deno.test("go-port-scenario-runner-reference: the baseline reads one verdict per run manifest", async () => {
  await withTempDir(async (dir) => {
    await writeRunManifest(dir, "b-smoke", "scenario-failure");
    await writeRunManifest(dir, "a-smoke", "success");
    assertEquals(await readBaselineVerdicts(dir), [
      { id: "a-smoke", verdict: "pass" },
      { id: "b-smoke", verdict: "fail" },
    ]);
    const empty = join(dir, "empty");
    await Deno.mkdir(empty);
    await assertRejects(() => readBaselineVerdicts(empty), Error, `no ${RUN_MANIFEST}`);
  });
});

Deno.test("go-port-scenario-runner-reference: the committed baseline lists only pass verdicts", async () => {
  const baseline = JSON.parse(await Deno.readTextFile(join(COMMITTED_DIR, BASELINE)));
  assert(baseline.verdicts.length > 0, "the committed baseline has no verdict");
  for (const verdict of baseline.verdicts) assertEquals(verdict.verdict, "pass", verdict.id);
});

Deno.test("go-port-scenario-runner-reference: a scenario selection records only the listed cases", async () => {
  await withTempDir(async (dir) => {
    const before = new Map<string, string>();
    for (const name of await entries(COMMITTED_DIR)) {
      before.set(name, await Deno.readTextFile(join(COMMITTED_DIR, name)));
    }
    const snapshot = join(dir, "snapshot");
    await prepareScenarioRunnerSnapshot(snapshot);
    const selected = ["planning-read-only-tools", "tool-aliasing", "skill-engine-trigger-matching"];
    const target = join(dir, "selection");
    await recordInto(snapshot, target, selected);

    const cases = JSON.parse(await Deno.readTextFile(join(target, "ci_smoke_cases.json")));
    assertEquals(cases.cases.map((entry: { id: string }) => entry.id), selected);
    const catalog = JSON.parse(await Deno.readTextFile(join(target, "catalog.json")));
    assertEquals(catalog.selected, selected);
    assert(catalog.entries.length > selected.length, "the catalog lost its unselected entries");
    for (const name of ["schema_cases.json", "criterion_cases.json", "scoring_cases.json"]) {
      assertEquals(await Deno.readTextFile(join(target, name)), before.get(name));
    }

    const refused = join(dir, "refused");
    await Deno.mkdir(refused);
    await assertRejects(
      () => writeScenarioRunnerReference(snapshot, refused, ["planning-read-only-tools", "unknown-scenario"]),
      Error,
      "unknown scenario",
    );
    assertEquals(await entries(refused), []);

    for (const name of await entries(COMMITTED_DIR)) {
      assertEquals(await Deno.readTextFile(join(COMMITTED_DIR, name)), before.get(name), name);
    }
  });
});
