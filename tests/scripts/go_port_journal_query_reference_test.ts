/**
 * @module GoPortJournalQueryReferenceTest
 * @path tests/scripts/go_port_journal_query_reference_test.ts
 * @description Checks provenance and reproducibility of the pinned journal query capture.
 * @architectural-layer Test
 */
import { assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { withTempDir } from "@exaix/testing";
import { z } from "zod";
import { argValue } from "../../scripts/go_port/cli_args.ts";
import {
  verifyJournalQuerySnapshot,
  writeJournalQueryReference,
} from "../../scripts/go_port/journal_query_reference.ts";

const SNAPSHOT = argValue(Deno.args, "snapshot");
const FILES = ["manifest.json", "query_cases.json", "query_journal.db"];
const REVISION = "a956e0c8a413919cd0be3099eaec83e2b100b9fc";
const LOCKFILE_SHA = "7dfc040c77813c791a86d7c79162438668e33a7a1688ef3cb6961bf6d5dae6ef";
const CaptureSchema = z.array(z.object({
  id: z.string(),
  pinned: z.object({ stdout: z.string(), stderr: z.string(), exit_code: z.number() }),
}));

Deno.test("journal query reference rejects a different revision or lockfile pin", async () => {
  const manifest = { parent: REVISION, lockfiles: { "deno.lock": LOCKFILE_SHA }, submodules: {}, content_hash: "" };
  await assertRejects(
    () => verifyJournalQuerySnapshot(".", { ...manifest, parent: "a different commit" }),
    Error,
    "journal query reference revision differs",
  );
  await assertRejects(
    () => verifyJournalQuerySnapshot(".", { ...manifest, lockfiles: { "deno.lock": "a different digest" } }),
    Error,
    "journal query reference lockfile pin differs",
  );
});

Deno.test({
  name: "journal query reference records byte-identical pinned CLI captures",
  ignore: SNAPSHOT === undefined,
  async fn(): Promise<void> {
    if (SNAPSHOT === undefined) throw new Error("supply --snapshot=<verified checkout>");
    await withTempDir(async (dir) => {
      const first = join(dir, "first");
      const second = join(dir, "second");
      const firstDigest = await writeJournalQueryReference(SNAPSHOT, first);
      assertEquals(await writeJournalQueryReference(SNAPSHOT, second), firstDigest);
      const names = Array.from(Deno.readDirSync(first), (entry) => entry.name).sort();
      assertEquals(names, FILES);
      for (const name of names) {
        assertEquals(await Deno.readFile(join(first, name)), await Deno.readFile(join(second, name)), name);
      }
      const captured = CaptureSchema.parse(JSON.parse(await Deno.readTextFile(join(first, "query_cases.json"))));
      const pinned = new Map(captured.map((item) => [item.id, item.pinned]));
      assertEquals(pinned.get("wait.timestamp"), {
        stdout: "Journal event present: plan.approved\n",
        stderr: "",
        exit_code: 0,
      });
      assertEquals(pinned.get("wait.legacy-timestamp"), {
        stdout: "",
        stderr: "Timeout after 1s waiting for journal event: legacy.clock\n",
        exit_code: 124,
      });
      assertEquals(pinned.get("wait.two-events"), {
        stdout: '{"type":"journal.event","action_type":"daemon.ready"}\n',
        stderr: "",
        exit_code: 0,
      });
      await Deno.writeTextFile(join(first, "query_cases.json"), "changed");
      await assertRejects(
        () => writeJournalQueryReference(SNAPSHOT, first),
        Error,
        "existing journal query generation differs",
      );
      assertEquals(await Deno.readTextFile(join(first, "query_cases.json")), "changed");
    });
  },
});
