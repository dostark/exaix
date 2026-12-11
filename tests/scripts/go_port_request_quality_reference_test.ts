/**
 * @module GoPortRequestQualityReferenceTest
 * @path tests/scripts/go_port_request_quality_reference_test.ts
 * @description Verifies that the request quality reference is recorded only from the verified frozen snapshot.
 * @architectural-layer Test
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { withTempDir } from "@exaix/testing";
import {
  prepareRequestQualitySnapshot,
  REQUEST_QUALITY_GROUPS,
  writeRequestQualityReference,
} from "../../scripts/go_port/request_quality_reference.ts";

const ROOT = fromFileUrl(new URL("../../", import.meta.url));
const COMMITTED_DIR = join(ROOT, "exaix-go", "internal", "core", "l0", "testdata", "reference");
const HOST_MODULE = join(ROOT, "scripts", "go_port", "request_quality_reference.ts");
const MANIFEST = "manifest.json";

async function recordInto(snapshot: string, target: string): Promise<void> {
  await Deno.mkdir(target, { recursive: true });
  await Deno.copyFile(join(COMMITTED_DIR, MANIFEST), join(target, MANIFEST));
  await writeRequestQualityReference(snapshot, target);
}

async function entries(dir: string): Promise<string[]> {
  return (await Array.fromAsync(Deno.readDir(dir))).map((entry) => entry.name).sort();
}

Deno.test("go-port-request-quality-reference: the frozen snapshot reproduces the committed file", async () => {
  await withTempDir(async (dir) => {
    const snapshot = join(dir, "snapshot");
    await prepareRequestQualitySnapshot(snapshot);
    for (const run of ["first", "second"]) {
      const target = join(dir, run);
      await recordInto(snapshot, target);
      for (const name of [...REQUEST_QUALITY_GROUPS, MANIFEST]) {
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
    await assertRejects(() => writeRequestQualityReference(snapshot, refused), Error, "snapshot lockfile differs");
    assertEquals(await entries(refused), []);
  });
});

Deno.test("go-port-request-quality-reference: a live checkout is refused before collection", async () => {
  await withTempDir(async (dir) => {
    await assertRejects(() => writeRequestQualityReference(ROOT, dir), Error, "snapshot HEAD differs");
    assertEquals(await entries(dir), []);
  });
});

Deno.test("go-port-request-quality-reference: the host module imports no live TypeScript source", async () => {
  const source = await Deno.readTextFile(HOST_MODULE);
  const imports = source.split("\n").filter((line) => /^(import|export) .* from "/.test(line));
  assert(imports.length > 0, "the host module has no import statement");
  for (const line of imports) {
    assert(!/from "(@exaix\/|\.\.\/\.\.\/packages\/)/.test(line), `the host module imports live source: ${line}`);
  }
});
