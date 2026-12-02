/**
 * @module GoPortConfigStoreReferenceTest
 * @path tests/scripts/go_port_config_store_reference_test.ts
 * @description Verifies provenance and reproducibility of the pinned configuration store capture.
 * @architectural-layer Test
 */
import { assertEquals, assertRejects } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { withTempDir } from "@exaix/testing";
import { z } from "zod";
import { argValue } from "../../scripts/go_port/cli_args.ts";
import { verifyConfigStoreSnapshot, writeConfigStoreReference } from "../../scripts/go_port/config_store_reference.ts";

const SNAPSHOT = argValue(Deno.args, "snapshot");
const CHECKOUT = fromFileUrl(new URL("../../", import.meta.url));
const REVISION = "a956e0c8a413919cd0be3099eaec83e2b100b9fc";
const LOCKFILE_SHA = "7dfc040c77813c791a86d7c79162438668e33a7a1688ef3cb6961bf6d5dae6ef";
const CASES = "cases.json";
const CASE_IDS = [
  "no-row",
  "init",
  "set-first",
  "set-second",
  "unset",
  "rollback",
  "below-min",
  "above-max",
  "empty",
  "hex",
  "underscore",
  "hex-float",
  "fraction",
  "text",
  "malformed-history",
  "missing-startup",
  "missing-store",
  "empty-root",
  "get-unregistered-existing",
  "history-unregistered-absent",
  "history-limit",
  "history-cells",
  "encoding-utf16le",
  "encoding-utf16be",
];
const Presence = z.object({ startup: z.boolean(), store: z.boolean() });
const Captures = z.array(z.object({
  id: z.string(),
  encoding: z.string().nullable(),
  commands: z.array(z.object({
    argv: z.array(z.string()),
    stdout: z.string(),
    exit_code: z.number(),
    before: Presence,
    after: Presence,
  })),
}));
const HistoryRows = z.array(z.object({ id: z.number(), value: z.string().nullable() }));
const GetValue = z.object({ value: z.union([z.string(), z.number()]) });

function jsonOutput(capture: ReadonlyMap<string, z.infer<typeof Captures>[number]>, id: string, verb: string): string {
  const item = capture.get(id)?.commands.find(({ argv }) => argv[1] === verb && argv.includes("json"));
  if (item === undefined) throw new Error("missing pinned invocation " + id + " " + verb);
  assertEquals(item.exit_code, 0);
  return item.stdout;
}

async function verifyObservations(path: string): Promise<void> {
  const cases = Captures.parse(JSON.parse(await Deno.readTextFile(path)));
  assertEquals(cases.map(({ id }) => id), CASE_IDS);
  const capture = new Map(cases.map((item) => [item.id, item]));
  for (const id of ["missing-startup", "missing-store"]) {
    const commands = capture.get(id)?.commands ?? [];
    assertEquals(commands.length, 4);
    for (const command of commands) {
      assertEquals(command.before, { startup: id === "missing-store", store: false });
      assertEquals(command.after, { startup: true, store: true });
    }
  }
  assertEquals(GetValue.parse(JSON.parse(jsonOutput(capture, "get-unregistered-existing", "get"))).value, "stored");
  assertEquals(JSON.parse(jsonOutput(capture, "history-unregistered-absent", "history")), []);
  assertEquals(GetValue.parse(JSON.parse(jsonOutput(capture, "empty-root", "get"))).value, 1500);
  assertEquals(capture.get("encoding-utf16le")?.encoding, "UTF-16le");
  assertEquals(capture.get("encoding-utf16be")?.encoding, "UTF-16be");
  const history = HistoryRows.parse(JSON.parse(jsonOutput(capture, "history-limit", "history")));
  assertEquals(history.length, 1001);
  assertEquals(history.at(0), { id: 1001, value: "1001" });
  assertEquals(history.at(-1), { id: 1, value: "1" });
  const cells = HistoryRows.parse(JSON.parse(jsonOutput(capture, "history-cells", "history")));
  assertEquals(cells.map(({ value }) => value), ["first\tsecond\n\x1b[31mthird\x1b[0m", "-", "", null]);
}

Deno.test("config store reference refuses a mismatched pin", async () => {
  const manifest = { parent: REVISION, lockfiles: { "deno.lock": LOCKFILE_SHA }, submodules: {}, content_hash: "" };
  await assertRejects(
    () => verifyConfigStoreSnapshot(".", { ...manifest, parent: "different" }),
    Error,
    "config store reference revision differs",
  );
  await assertRejects(
    () => verifyConfigStoreSnapshot(".", { ...manifest, lockfiles: { "deno.lock": "different" } }),
    Error,
    "config store reference lockfile pin differs",
  );
});

Deno.test("config store reference refuses to run from a different checkout", async () => {
  await withTempDir(async (dir) => {
    const target = join(dir, "reference");
    await assertRejects(() => writeConfigStoreReference(CHECKOUT, target), Error, "snapshot HEAD differs");
    assertEquals(Array.from(Deno.readDirSync(dir)), []);
  });
});

Deno.test({
  name: "config store reference records byte-identical pinned invocations",
  ignore: SNAPSHOT === undefined,
  async fn(): Promise<void> {
    if (SNAPSHOT === undefined) throw new Error("supply --snapshot=<verified checkout>");
    await withTempDir(async (dir) => {
      const first = join(dir, "first");
      const second = join(dir, "second");
      const generation = await writeConfigStoreReference(SNAPSHOT, first);
      assertEquals(await writeConfigStoreReference(SNAPSHOT, second), generation);
      const names = Array.from(Deno.readDirSync(first), (entry) => entry.name).sort();
      assertEquals(Array.from(Deno.readDirSync(second), (entry) => entry.name).sort(), names);
      for (const name of names) {
        assertEquals(await Deno.readFile(join(first, name)), await Deno.readFile(join(second, name)), name);
      }
      await verifyObservations(join(first, CASES));
      await Deno.writeTextFile(join(first, CASES), "changed");
      await assertRejects(
        () => writeConfigStoreReference(SNAPSHOT, first),
        Error,
        "existing config store generation differs",
      );
      assertEquals(await Deno.readTextFile(join(first, CASES)), "changed");
    });
  },
});

const LIVE_BINARY = argValue(Deno.args, "live-with");
const LiveReceipt = z.object({
  id: z.number().int(),
  baseline: z.string().regex(/^[0-9a-f]{64}$/),
  wal_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  committed_frames: z.number().int().positive(),
  get: z.string(),
  history: z.string(),
});

Deno.test({
  name: "live configuration reference reads the pinned commit without publishing fixtures",
  ignore: SNAPSHOT === undefined || LIVE_BINARY === undefined,
  async fn(): Promise<void> {
    if (SNAPSHOT === undefined || LIVE_BINARY === undefined) throw new Error("supply the snapshot and Go binary");
    await withTempDir(async (dir) => {
      const target = join(dir, "must-stay-absent");
      const command = await new Deno.Command(Deno.execPath(), {
        args: [
          "run",
          "-A",
          "--cached-only",
          "--frozen",
          join(CHECKOUT, "scripts/go_port/config_store_reference.ts"),
          "--snapshot=" + SNAPSHOT,
          "--live-with=" + LIVE_BINARY,
          "--target=" + target,
        ],
        stdout: "piped",
        stderr: "piped",
        signal: AbortSignal.timeout(90_000),
      }).output();
      const decode = new TextDecoder();
      assertEquals(command.code, 0, decode.decode(command.stderr));
      const receipt = LiveReceipt.parse(JSON.parse(decode.decode(command.stdout)));
      assertEquals(receipt.id, 2);
      assertEquals(receipt.get, "2500\n");
      assertEquals(HistoryRows.parse(JSON.parse(receipt.history)), [
        { id: receipt.id, value: "2500" },
        { id: 1, value: "1500" },
      ]);
      await assertRejects(() => Deno.lstat(target), Deno.errors.NotFound);
    });
  },
});
