/**
 * @module GoPortMockProviderReferenceTest
 * @path tests/scripts/go_port_mock_provider_reference_test.ts
 * @description Verifies regeneration of the pinned provider selection, mock, token, pricing and rate limit fixtures.
 * @architectural-layer Test
 */
import { assertEquals, assertRejects } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { withTempDir } from "@exaix/testing";
import { MOCK_PROVIDER_FIXTURES } from "../../scripts/go_port/mock_provider_cases.ts";
import {
  prepareMockProviderSnapshot,
  writeMockProviderReference,
} from "../../scripts/go_port/mock_provider_reference.ts";
import { writeCoreL0Reference } from "../../scripts/go_port/core_l0_reference.ts";

const ROOT = fromFileUrl(new URL("../../", import.meta.url));
const FIXTURES = join(ROOT, "exaix-go", "internal", "core", "l0", "testdata", "reference");
const MANIFEST = "manifest.json";
const OWNED = new Set<string>(Object.values(MOCK_PROVIDER_FIXTURES));

Deno.test("mock provider reference regenerates the exact fixtures and preserves the other files", async () => {
  await withTempDir(async (dir) => {
    const snapshot = join(dir, "snapshot");
    const target = join(dir, "reference");
    await Deno.mkdir(target);
    const files = await Array.fromAsync(Deno.readDir(FIXTURES));
    for (const file of files) {
      if (!OWNED.has(file.name)) await Deno.copyFile(join(FIXTURES, file.name), join(target, file.name));
    }
    const manifestPath = join(target, MANIFEST);
    const manifest = JSON.parse(await Deno.readTextFile(manifestPath));
    for (const name of OWNED) delete manifest.files[name];
    await Deno.writeTextFile(manifestPath, JSON.stringify(manifest));

    await prepareMockProviderSnapshot(snapshot);
    await writeMockProviderReference(snapshot, target);
    await writeMockProviderReference(snapshot, target);
    for (const file of files) {
      assertEquals(await Deno.readFile(join(target, file.name)), await Deno.readFile(join(FIXTURES, file.name)));
    }
    assertEquals((await Array.fromAsync(Deno.readDir(target))).length, files.length);

    await writeCoreL0Reference(ROOT, target);
    for (const file of files) {
      assertEquals(await Deno.readFile(join(target, file.name)), await Deno.readFile(join(FIXTURES, file.name)));
    }

    await Deno.writeTextFile(join(snapshot, "deno.lock"), "\n", { append: true });
    await assertRejects(() => writeMockProviderReference(snapshot, target), Error, "snapshot lockfile differs");
  });
});

Deno.test("mock provider reference refuses a different snapshot before using the target", async () => {
  await assertRejects(() => writeMockProviderReference(ROOT, ROOT), Error, "snapshot HEAD differs");
});
