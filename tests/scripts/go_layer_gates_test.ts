/**
 * @module GoLayerGatesTest
 * @path tests/scripts/go_layer_gates_test.ts
 * @description Exercises the reserved layers, the Layer 0 I/O ban and the cgo ban through the gate that owns each rule.
 * @architectural-layer Test
 */
import { assertEquals, assertNotEquals, assertNotMatch, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import { withTempDir } from "@exaix/testing";
import { checkout, copy, GO, GO_PATH, type IRun, make, run } from "./helpers/go_checkout_fixture.ts";

const MODULE = "github.com/dostark/exaix-go";
const IO_BAN = "is not allowed from list 'l0': Layer 0 must not import I/O packages. (depguard)";

interface ISeed {
  name: string;
  dir: string;
  source: string;
  detail: string;
}

/** An import seed. The compiler rejects an upward import as a cycle. The depguard linter rejects the other seeds. */
function importSeed(dir: string, imported: string, detail: string): ISeed {
  const name = `${dir} importing ${imported}`;
  return { name, dir, source: `package ${dir.split("/").at(-1)}\n\nimport _ "${imported}"\n`, detail };
}

function cycle(from: string, to: string): ISeed {
  return importSeed(from, `${MODULE}/${to}`, `import cycle not allowed in test: import stack: [${MODULE}/${from} `);
}

const lintSeeds: readonly ISeed[] = [
  cycle("internal/leaf", "internal/schemas"),
  cycle("internal/schemas", "internal/core/l0"),
  cycle("internal/core/l0", "internal/core/l1"),
  importSeed("internal/leaf", "golang.org/x/text/unicode/norm", "is not allowed from list 'leaf' (depguard)"),
  ...["os", "net", "os/exec", "syscall"].map((name) =>
    importSeed("internal/core/l0", name, `import '${name}' ${IO_BAN}`)
  ),
];

const cgoSeeds: readonly ISeed[] = [
  { name: "cgo in a windows file", dir: "cmd/exaix", source: '//go:build windows\n\npackage main\n\nimport "C"\n' },
  { name: "cgo in a cgo file", dir: "internal/platform", source: '//go:build cgo\n\npackage platform\n\nimport "C"\n' },
].map((seed) => ({ ...seed, detail: `${seed.dir}/seed.go: cgo: import "C" is forbidden` }));

const allowedSeeds: readonly ISeed[] = [
  importSeed("internal/leaf", "strings", ""),
  importSeed("internal/schemas", `${MODULE}/internal/leaf`, ""),
  importSeed("internal/core/l0", `${MODULE}/internal/schemas`, ""),
];

function plant(repo: string, seed: ISeed): Promise<void> {
  return Deno.writeTextFile(join(repo, seed.dir, "seed.go"), seed.source);
}

function lint(repo: string, dirs: readonly string[]): Promise<IRun> {
  const args = ["run", "./tools/lint", "run", ...dirs.map((dir) => `./${dir}/`)];
  return run(repo, GO, args, { PATH: GO_PATH, GOWORK: "off" });
}

function rejects(seed: ISeed, gate: (repo: string) => Promise<IRun>): void {
  Deno.test(`go-layers: ${seed.name} is rejected`, { ignore: checkout === undefined }, async () => {
    await withTempDir(async (dir) => {
      const repo = await copy(dir);
      await plant(repo, seed);
      const result = await gate(repo);
      assertNotEquals(result.code, 0, result.text);
      assertStringIncludes(result.text, seed.detail);
    });
  });
}

Deno.test("go-layercheck: the clean modules pass", { ignore: checkout === undefined }, async () => {
  await withTempDir(async (dir) => {
    const result = await make(await copy(dir), "layercheck");
    assertEquals(result.code, 0, result.text);
    assertStringIncludes(result.text, "layercheck: ok");
  });
});

for (const seed of lintSeeds) rejects(seed, (repo) => lint(repo, [seed.dir]));
for (const seed of cgoSeeds) rejects(seed, (repo) => make(repo, "layercheck"));

Deno.test("go-layers: allowed downward imports pass", { ignore: checkout === undefined }, async () => {
  await withTempDir(async (dir) => {
    const repo = await copy(dir);
    for (const seed of allowedSeeds) await plant(repo, seed);
    const layers = await make(repo, "layercheck");
    assertEquals(layers.code, 0, layers.text);
    const result = await lint(repo, allowedSeeds.map((seed) => seed.dir));
    assertNotMatch(result.text, /\((?:depguard|typecheck)\)/);
  });
});
