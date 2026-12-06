/**
 * @module GoPortCompatibleChatReferenceTest
 * @path tests/scripts/go_port_compatible_chat_reference_test.ts
 * @description Verifies regeneration of the pinned compatible chat fixture.
 * @architectural-layer Test
 */
import { assertEquals, assertRejects } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { withTempDir } from "@exaix/testing";
import {
  prepareCompatibleChatSnapshot,
  writeCompatibleChatReference,
} from "../../scripts/go_port/compatible_chat_reference.ts";

import { writeCoreL0Reference } from "../../scripts/go_port/core_l0_reference.ts";

const ROOT = fromFileUrl(new URL("../../", import.meta.url));
const FIXTURES = join(ROOT, "exaix-go", "internal", "core", "l0", "testdata", "reference");
const MANIFEST = "manifest.json";
const COMPATIBLE = "compatible_chat.json";

Deno.test("compatible chat reference regenerates the exact fixture and preserves the other files", async () => {
  await withTempDir(async (dir) => {
    const snapshot = join(dir, "snapshot");
    const target = join(dir, "reference");
    await Deno.mkdir(target);
    const files = await Array.fromAsync(Deno.readDir(FIXTURES));
    for (const file of files) {
      if (file.name !== COMPATIBLE) await Deno.copyFile(join(FIXTURES, file.name), join(target, file.name));
    }
    const manifestPath = join(target, MANIFEST);
    const manifest = JSON.parse(await Deno.readTextFile(manifestPath));
    delete manifest.files[COMPATIBLE];
    await Deno.writeTextFile(manifestPath, JSON.stringify(manifest));

    await prepareCompatibleChatSnapshot(snapshot);
    await writeCompatibleChatReference(snapshot, target);
    await writeCompatibleChatReference(snapshot, target);
    for (const file of files) {
      assertEquals(await Deno.readFile(join(target, file.name)), await Deno.readFile(join(FIXTURES, file.name)));
    }
    assertEquals((await Array.fromAsync(Deno.readDir(target))).length, files.length);

    await writeCoreL0Reference(ROOT, target);
    const regenerated = JSON.parse(await Deno.readTextFile(manifestPath));
    const committed = JSON.parse(await Deno.readTextFile(join(FIXTURES, MANIFEST)));
    assertEquals(regenerated.files[COMPATIBLE], committed.files[COMPATIBLE]);
    assertEquals(await Deno.readFile(join(target, COMPATIBLE)), await Deno.readFile(join(FIXTURES, COMPATIBLE)));

    await Deno.writeTextFile(join(snapshot, "deno.lock"), "\n", { append: true });
    await assertRejects(() => writeCompatibleChatReference(snapshot, target), Error, "snapshot lockfile differs");
  });
});

Deno.test("compatible chat reference refuses a different snapshot before using the target", async () => {
  await assertRejects(() => writeCompatibleChatReference(ROOT, ROOT), Error, "snapshot HEAD differs");
});
