/**
 * @module GoPortScenarioRunnerExportTest
 * @path tests/scripts/go_port_scenario_runner_export_test.ts
 * @description Verifies that the ci-smoke export is rebuilt from the pinned git tree into the committed manifest,
 * holds only the listed data files, and is never written inside the repository.
 * @architectural-layer Test
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { walk } from "@std/fs";
import { fromFileUrl, join, relative } from "@std/path";
import { withTempDir } from "@exaix/testing";
import { writeCiSmokeExport } from "../../scripts/go_port/scenario_runner_export.ts";
import {
  prepareScenarioRunnerSnapshot,
  writeScenarioRunnerReference,
} from "../../scripts/go_port/scenario_runner_reference.ts";

const ROOT = fromFileUrl(new URL("../../", import.meta.url));
const TESTDATA = join(ROOT, "exaix-go", "tools", "scenariorun", "testdata");
const REFERENCE = join(TESTDATA, "reference");
const COMMITTED = join(TESTDATA, "ci_smoke_export.json");
const EXECUTE_BITS = 0o111;

Deno.test("go-port-scenario-runner-export: the pinned tree reproduces the committed manifest", async () => {
  await withTempDir(async (dir) => {
    const exportDir = join(dir, "export");
    const manifestPath = join(dir, "ci_smoke_export.json");
    await writeCiSmokeExport(ROOT, exportDir, REFERENCE, manifestPath);
    assertEquals(await Deno.readTextFile(manifestPath), await Deno.readTextFile(COMMITTED));
    const manifest = JSON.parse(await Deno.readTextFile(manifestPath));
    const listed = manifest.files.map((file: { export_path: string }) => file.export_path).sort();
    const found: string[] = [];
    for await (const entry of walk(exportDir, { includeDirs: false, followSymlinks: false })) {
      assert(entry.isFile, `${entry.path} is not a regular file`);
      assertEquals(((await Deno.stat(entry.path)).mode ?? 0) & EXECUTE_BITS, 0, `${entry.path} is executable`);
      found.push(relative(exportDir, entry.path));
    }
    assertEquals(found.sort(), listed);
  });
});

Deno.test("go-port-scenario-runner-export: an export directory inside the repository is refused", async () => {
  await withTempDir(async (dir) => {
    const inside = join(ROOT, "exaix-go", "tools", "scenariorun", "testdata", "refused-export");
    await assertRejects(
      () => writeCiSmokeExport(ROOT, inside, REFERENCE, join(dir, "manifest.json")),
      Error,
      "inside the repository",
    );
    await assertRejects(() => Deno.stat(inside), Deno.errors.NotFound);
    const occupied = join(dir, "occupied");
    await Deno.mkdir(occupied);
    await Deno.writeTextFile(join(occupied, "stale.md"), "stale\n");
    await assertRejects(
      () => writeCiSmokeExport(ROOT, occupied, REFERENCE, join(dir, "manifest.json")),
      Error,
      "not empty",
    );
  });
});

Deno.test("go-port-scenario-runner-export: a scenario selection exports a scratch pack", async () => {
  await withTempDir(async (dir) => {
    const snapshot = join(dir, "snapshot");
    await prepareScenarioRunnerSnapshot(snapshot);
    const selected = ["planning-read-only-tools", "tool-aliasing", "skill-engine-trigger-matching"];
    const reference = join(dir, "reference");
    await Deno.mkdir(reference);
    await writeScenarioRunnerReference(snapshot, reference, selected);
    const cases = JSON.parse(await Deno.readTextFile(join(reference, "ci_smoke_cases.json"))).cases;
    await Deno.writeTextFile(
      join(reference, "baseline.json"),
      `${JSON.stringify({ verdicts: selected.map((id) => ({ id, verdict: "pass" })) }, null, 2)}\n`,
    );

    const beforeCommitted = await Deno.readTextFile(COMMITTED);
    const exportDir = join(dir, "export");
    const manifestPath = join(dir, "export.json");
    await writeCiSmokeExport(ROOT, exportDir, reference, manifestPath, selected);
    const manifest = JSON.parse(await Deno.readTextFile(manifestPath));
    assertEquals(manifest.selection, {
      profile: "ci-smoke",
      edition: "solo",
      rule: `scenarios: ${selected.join(",")}`,
    });
    assertEquals(
      manifest.cases,
      selected.map((id) => ({ id, verdict: "pass" })),
    );
    const scenarioFiles: string[] = [];
    for await (const entry of walk(exportDir, { includeDirs: false, followSymlinks: false })) {
      const name = relative(exportDir, entry.path);
      if (name.startsWith("scenarios/") && name.endsWith(".yaml")) scenarioFiles.push(name);
    }
    assertEquals(
      scenarioFiles.sort(),
      cases.map((entry: { scenario_path: string }) => entry.scenario_path).sort(),
    );
    assertEquals(await Deno.readTextFile(COMMITTED), beforeCommitted);
    await assertRejects(
      () =>
        writeCiSmokeExport(
          ROOT,
          join(dir, "refused-export"),
          reference,
          join(dir, "refused.json"),
          ["unknown-scenario"],
        ),
      Error,
      "unknown scenario",
    );
  });
});
