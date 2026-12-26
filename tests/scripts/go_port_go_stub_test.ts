/**
 * @module GoPortGoStubTest
 * @path tests/scripts/go_port_go_stub_test.ts
 * @description Runs the exaix-go module, role dispatch and separate-module internal boundary with the pinned Go toolchain.
 * @architectural-layer Test
 * @dependencies [@std/assert, @std/path]
 * @related-files [scripts/go_port/scenario_baseline.ts]
 */

import { assertEquals, assertStringIncludes } from "@std/assert";
import { fromFileUrl, join } from "@std/path";

import { goCheckout } from "../../scripts/go_port/checkout.ts";

const REPO_ROOT = fromFileUrl(new URL("../../", import.meta.url));
const checkout = await goCheckout(REPO_ROOT, Deno.env.get("EXAIX_REQUIRE_GO") === "1");
const GO_ROOT = checkout ?? join(REPO_ROOT, "exaix-go");
const GO = Deno.env.get("GO_BIN") ?? "go";
const GO_VERSION = "go1.27.5";

interface IRun {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

async function run(cwd: string, args: readonly string[]): Promise<IRun> {
  const result = await new Deno.Command(GO, {
    args: [...args],
    cwd,
    env: { ...Deno.env.toObject(), GOWORK: "off", GOTOOLCHAIN: "local" },
    stdout: "piped",
    stderr: "piped",
  }).output();
  const decoder = new TextDecoder();
  return { code: result.code, stdout: decoder.decode(result.stdout), stderr: decoder.decode(result.stderr) };
}

Deno.test("go-module-build: the root module builds with GOWORK=off", {
  ignore: checkout === undefined,
}, async () => {
  const root = await run(GO_ROOT, ["build", "-buildvcs=false", "./..."]);
  assertEquals(root.code, 0, root.stderr);
});

Deno.test(
  "go-role-dispatch: a known role reaches its handler and an unknown role fails",
  { ignore: checkout === undefined },
  async () => {
    const known = await run(GO_ROOT, ["run", "./cmd/exaix", "daemon"]);
    assertEquals(known.code, 1);
    assertStringIncludes(known.stderr, "daemon error: read_missing");
    const unknown = await run(GO_ROOT, ["run", "./cmd/exaix", "unknown"]);
    assertEquals(unknown.code, 1);
    assertStringIncludes(unknown.stderr, "unknown role");
    const version = await run(GO_ROOT, ["version"]);
    assertStringIncludes(version.stdout, GO_VERSION);
  },
);

Deno.test(
  "go-internal-boundary: a separate module cannot import internal",
  { ignore: checkout === undefined },
  async () => {
    const dir = await Deno.makeTempDir({ prefix: "go_boundary_" });
    try {
      await Deno.writeTextFile(
        join(dir, "go.mod"),
        `module example.com/boundary\n\ngo 1.27.5\n\nrequire github.com/dostark/exaix-go v0.0.0\nreplace github.com/dostark/exaix-go => ${GO_ROOT}\n`,
      );
      await Deno.writeTextFile(
        join(dir, "main.go"),
        'package main\n\nimport _ "github.com/dostark/exaix-go/internal/platform"\n\nfunc main() {}\n',
      );
      const result = await run(dir, ["build", "./..."]);
      assertEquals(result.code, 1);
      assertStringIncludes(result.stderr, "internal");
    } finally {
      await Deno.remove(dir, { recursive: true });
    }
  },
);

Deno.test(
  "go-gate-topology: the edition boundary runs in a pinned Go workflow",
  { ignore: checkout === undefined },
  async () => {
    const workflow = await Deno.readTextFile(join(GO_ROOT, ".github", "workflows", "go.yml"));
    const makefile = await Deno.readTextFile(join(GO_ROOT, "Makefile"));
    assertStringIncludes(workflow, 'go-version: "1.27.5"');
    assertStringIncludes(workflow, "GOTOOLCHAIN: local");
    assertStringIncludes(workflow, "fetch-depth: 0");
    assertStringIncludes(workflow, "run: make ci-gates");
    assertStringIncludes(workflow, "run: make ci-test");
    const checkTargets = makefile.split("\n").find((line) => line.startsWith("CHECK_TARGETS :=")) ?? "";
    const stepTargets = makefile.split("\n").find((line) => line.startsWith("STEP_STATIC_TARGETS :=")) ?? "";
    const combinedTargets = `${stepTargets} ${checkTargets}`;
    for (
      const target of ["check-index", "fmt", "layercheck", "vet", "tidy", "lint", "test", "build"]
    ) assertStringIncludes(combinedTargets, target);
    assertStringIncludes(makefile, "$(CHECK_TARGETS)");
    for (
      const command of [
        "vet ./...",
        "-race",
        "ci-gates: vuln $(STEP_STATIC_TARGETS) build-all",
        "$(MAKE) test RACE=1",
        "$(GO) test -timeout 20m",
        "list ./...",
        // The same pattern selects one half of the CLI tests and skips the other half.
        "-run '$(CLI_SPLIT)' ./cmd/exaix",
        "-skip '$(CLI_SPLIT)' ./cmd/exaix",
        "mod tidy -diff",
        "mod verify",
        "tools/lint",
        "tools/layercheck",
        "./cmd/exaix",
      ]
    ) assertStringIncludes(makefile, command);
  },
);
