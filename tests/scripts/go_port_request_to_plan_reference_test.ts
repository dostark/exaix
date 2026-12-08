/**
 * @module GoPortRequestToPlanReferenceTest
 * @path tests/scripts/go_port_request_to_plan_reference_test.ts
 * @description Verifies the request-to-plan reference generator, its frozen checkout and the committed digests.
 * @architectural-layer Test
 */
import { assert, assertEquals } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { withTempDir } from "@exaix/testing";
import {
  REQUEST_TO_PLAN_GROUPS,
  verifyReferenceCheckout,
  writeRequestToPlanReference,
} from "../../scripts/go_port/request_to_plan_reference.ts";

const ROOT = fromFileUrl(new URL("../../", import.meta.url));
const COMMITTED_DIR = join(ROOT, "exaix-go", "internal", "core", "l0", "testdata", "reference");
const REFERENCE = "a956e0c8a413919cd0be3099eaec83e2b100b9fc";

Deno.test("go-port-request-to-plan-reference: frozen files match the pinned checkout", async () => {
  await verifyReferenceCheckout();
});

Deno.test("go-port-request-to-plan-reference: generator output is deterministic", async () => {
  await withTempDir(async (dir) => {
    const first = join(dir, "first");
    const second = join(dir, "second");
    await Deno.mkdir(first, { recursive: true });
    await Deno.mkdir(second, { recursive: true });
    await Deno.copyFile(join(COMMITTED_DIR, "manifest.json"), join(first, "manifest.json"));
    await Deno.copyFile(join(COMMITTED_DIR, "manifest.json"), join(second, "manifest.json"));
    await writeRequestToPlanReference(first);
    await writeRequestToPlanReference(second);
    for (const group of REQUEST_TO_PLAN_GROUPS) {
      const a = await Deno.readTextFile(join(first, group));
      const b = await Deno.readTextFile(join(second, group));
      assertEquals(a, b);
    }
  });
});

Deno.test("go-port-request-to-plan-reference: committed manifest matches generated digests", async () => {
  const raw = await Deno.readTextFile(join(COMMITTED_DIR, "manifest.json"));
  const parsed = JSON.parse(raw) as { reference_parent: string; files: Record<string, string> };
  assertEquals(parsed.reference_parent, REFERENCE);
  for (const group of REQUEST_TO_PLAN_GROUPS) {
    assert(typeof parsed.files[group] === "string" && parsed.files[group].length === 64, `missing ${group}`);
  }
  await withTempDir(async (dir) => {
    await Deno.copyFile(join(COMMITTED_DIR, "manifest.json"), join(dir, "manifest.json"));
    await writeRequestToPlanReference(dir);
    for (const group of REQUEST_TO_PLAN_GROUPS) {
      const generated = await Deno.readTextFile(join(dir, group));
      const committed = await Deno.readTextFile(join(COMMITTED_DIR, group));
      assertEquals(generated, committed);
    }
  });
});
