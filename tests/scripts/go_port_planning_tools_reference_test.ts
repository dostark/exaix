/**
 * @module GoPortPlanningToolsReferenceTest
 * @path tests/scripts/go_port_planning_tools_reference_test.ts
 * @description Verifies that planning-tools reference fixtures are recorded only from the verified frozen snapshot and allowed permissions.
 * @architectural-layer Test
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { withTempDir } from "@exaix/testing";
import { type IL0ReferenceRecorder, writeL0Reference } from "../../scripts/go_port/l0_reference_files.ts";
import {
  PLANNING_TOOLS_GROUPS,
  preparePlanningToolsSnapshot,
  writePlanningToolsReference,
} from "../../scripts/go_port/planning_tools_reference.ts";

const ROOT = fromFileUrl(new URL("../../", import.meta.url));
const COMMITTED_DIR = join(ROOT, "exaix-go", "internal", "core", "l0", "testdata", "reference");
const READ_TOOLS = "read_tools.json";
const READ_TOOLS_DIR = join(ROOT, "exaix-go", "internal", "broker", "testdata");
const HOST_MODULE = join(ROOT, "scripts", "go_port", "planning_tools_reference.ts");
const COLLECTOR_MODULE = join(ROOT, "scripts", "go_port", "planning_tools_collect.ts");
const MANIFEST = "manifest.json";

/** The committed copy of a recorded file. The broker package owns read_tools.json. */
function committedPath(name: string): string {
  return join(name === READ_TOOLS ? READ_TOOLS_DIR : COMMITTED_DIR, name);
}

async function recordInto(snapshot: string, target: string): Promise<void> {
  await Deno.mkdir(target, { recursive: true });
  await Deno.copyFile(join(COMMITTED_DIR, MANIFEST), join(target, MANIFEST));
  await writePlanningToolsReference(snapshot, target);
}

const GREP_VERSION_LINE = /^ {2}"grep_version": "grep \(GNU grep\) \d+(?:\.\d+)*",$/m;
const READ_TOOLS_DIGEST_LINE = /^ {4}"read_tools\.json": "[0-9a-f]+",\n/m;

function comparableReference(name: string, text: string): string {
  if (name === READ_TOOLS) {
    // Runner GNU grep versions vary. Compare recorded behavior with this version field normalized.
    assert(GREP_VERSION_LINE.test(text), "read_tools.json records a GNU grep version");
    return text.replace(GREP_VERSION_LINE, '  "grep_version": "grep (GNU grep) <version>",');
  }
  if (name === "manifest.json") {
    // The read_tools digest follows the normalized version field above.
    assert(READ_TOOLS_DIGEST_LINE.test(text), "manifest.json records the read_tools.json digest");
    return text.replace(READ_TOOLS_DIGEST_LINE, "");
  }
  return text;
}

async function entries(dir: string): Promise<string[]> {
  return (await Array.fromAsync(Deno.readDir(dir))).map((entry) => entry.name).sort();
}

Deno.test("go-port-planning-tools-reference: the frozen snapshot reproduces the committed files", async () => {
  await withTempDir(async (dir) => {
    const snapshot = join(dir, "snapshot");
    await preparePlanningToolsSnapshot(snapshot);
    for (const run of ["first", "second"]) {
      const target = join(dir, run);
      await recordInto(snapshot, target);
      for (const name of [...PLANNING_TOOLS_GROUPS, MANIFEST]) {
        assertEquals(
          comparableReference(name, await Deno.readTextFile(join(target, name))),
          comparableReference(name, await Deno.readTextFile(committedPath(name))),
          `${run} ${name}`,
        );
      }
    }
    const disallowed = [
      "--allow-run=sh",
      "--allow-run=grep,sh",
      "--allow-run",
      "--allow-net",
      "--allow-read=/etc",
      "--allow-read",
      "--allow-write=/tmp",
    ];
    for (const flag of disallowed) {
      const blocked = join(dir, `blocked-${disallowed.indexOf(flag)}`);
      await Deno.mkdir(blocked);
      const recorder: IL0ReferenceRecorder = {
        collector: COLLECTOR_MODULE,
        groups: PLANNING_TOOLS_GROUPS,
        scratchPrefix: "planning-tools-blocked-",
        permissions: [flag],
      };
      await assertRejects(
        () => writeL0Reference(snapshot, blocked, recorder),
        Error,
        "unsupported recorder permission",
      );
      assertEquals(await entries(blocked), []);
    }
    const refused = join(dir, "refused");
    await Deno.mkdir(refused);
    await Deno.writeTextFile(join(snapshot, "deno.lock"), "\n", { append: true });
    await assertRejects(() => writePlanningToolsReference(snapshot, refused), Error, "snapshot lockfile differs");
    assertEquals(await entries(refused), []);
  });
});

Deno.test("go-port-planning-tools-reference: a live checkout is refused before collection", async () => {
  await withTempDir(async (dir) => {
    await assertRejects(() => writePlanningToolsReference(ROOT, dir), Error, "snapshot HEAD differs");
    assertEquals(await entries(dir), []);
  });
});

Deno.test("go-port-planning-tools-reference: the host module imports no live TypeScript source", async () => {
  const source = await Deno.readTextFile(HOST_MODULE);
  const imports = source.split("\n").filter((line) => /^(import|export) .* from "/.test(line));
  assert(imports.length > 0, "the host module has no import statement");
  for (const line of imports) {
    assert(!/from "(@exaix\/|\.\.\/\.\.\/packages\/)/.test(line), `the host module imports live source: ${line}`);
  }
});
