/**
 * @module GoPortLeafVocabularyTest
 * @path tests/scripts/go_port_leaf_vocabulary_test.ts
 * @description Compares every exported value of the Go leaf core vocabulary with the frozen TypeScript reference.
 * @architectural-layer Test
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { join, toFileUrl } from "@std/path";
import type { JSONValue } from "@exaix/core/types";
import { withTempDir } from "@exaix/testing";
import { prepareCompatibleChatSnapshot } from "../../scripts/go_port/compatible_chat_reference.ts";
import { runPinnedAdapter } from "../../scripts/go_port/core_l1_adapter.ts";
import { checkout, copy, GO, GO_PATH, run } from "./helpers/go_checkout_fixture.ts";

const LEAF = join("internal", "leaf");
const ENUM_FILES = ["core_enums.go", "kept_config.go", "kept_protocol.go", "kept_workflow.go"];
// Go retired <thought>/<content> XML scraping in favor of Surface A structured JSON output.
const SUPERSEDED_SURFACE_A_KEYS = new Set([
  "PlanningToolsExploreRoundInstruction",
  "PlanningToolsFinalRoundInstruction",
]);
const VALUE_MODULES = ["types/constants", "types/tool_aliases"];
const ENUM_MODULES = [
  "types/actor",
  "types/enums",
  "types/portal",
  "types/request",
  "status/memory_status",
  "status/plan_status",
  "status/request_status",
];

/** Maps ANALYZER_VERSION and AnalyzerVersion to one key. */
const key = (name: string): string => name.replaceAll("_", "").toLowerCase();

function matches(source: string, pattern: RegExp): string[] {
  return [...source.matchAll(pattern)].map((match) => match[1]);
}

/** Returns a Go program that prints each exported constant, value function and enum of the core and kept files. */
async function dumpProgram(repo: string): Promise<{ names: string[]; source: string }> {
  const constants = await Deno.readTextFile(join(repo, LEAF, "core_constants.go"));
  const enumSources = await Promise.all(ENUM_FILES.map((name) => Deno.readTextFile(join(repo, LEAF, name))));
  const enums = enumSources.join("\n");
  const entries = new Map<string, string>();
  for (const name of matches(constants, /^\t([A-Z]\w*)\s*=/gm)) entries.set(name, `leaf.${name}`);
  for (const name of matches(constants, /^func ([A-Z]\w*)\(\) /gm)) entries.set(name, `leaf.${name}()`);
  for (const name of matches(enums, /^type (\w+) string$/gm)) {
    const members = matches(enums, new RegExp(`^\\t(\\w+)\\s+${name}\\s+=`, "gm"));
    entries.set(name, `[]leaf.${name}{${members.map((member) => `leaf.${member}`).join(", ")}}`);
  }
  const rows = [...entries].map(([name, value]) => `\t\t"${name}": ${value},`).join("\n");
  const source = `package main

import (
	"encoding/json"
	"os"

	"github.com/dostark/exaix-go/internal/leaf"
)

func main() {
	if err := json.NewEncoder(os.Stdout).Encode(map[string]any{
${rows}
	}); err != nil {
		panic(err)
	}
}
`;
  return { names: [...entries.keys()], source };
}

/** Returns the source of the adapter that prints every data export of the reference modules. */
function referenceAdapter(snapshot: string): string {
  const alias = (name: string) => name.slice(name.indexOf("/") + 1);
  const spread = (names: readonly string[]) => names.map((name) => `...${alias(name)}`).join(", ");
  const imports = [...VALUE_MODULES, ...ENUM_MODULES].map((name) => {
    const url = toFileUrl(join(snapshot, "packages", "core", "src", `${name}.ts`)).href;
    return `import * as ${alias(name)} from "${url}";`;
  });
  return `${imports.join("\n")}
const key = ${key.toString()};
const plain = (_name, value) => value instanceof RegExp ? value.source : value instanceof Set ? [...value] : value;
const enumNames = new Set(Object.keys({ ${spread(ENUM_MODULES)} }));
const values = {};
for (const [name, value] of Object.entries({ ${spread([...VALUE_MODULES, ...ENUM_MODULES])} })) {
  if (typeof value === "function") continue;
  values[key(name)] = enumNames.has(name) && !Array.isArray(value) ? Object.values(value) : value;
}
console.log(JSON.stringify(values, plain));
`;
}

function withoutNulls(text: string): Record<string, JSONValue> {
  return JSON.parse(text, (_name, value) => value === null ? undefined : value);
}

Deno.test("go-port-leaf-vocabulary: each Go core value matches the frozen TypeScript reference", {
  ignore: checkout === undefined,
}, async () => {
  await withTempDir(async (dir) => {
    const repo = await copy(dir);
    const program = await dumpProgram(repo);
    assert(
      program.names.includes("AnalyzerVersion") && program.names.includes("PlanStatus"),
      "the scan found no names",
    );
    await Deno.mkdir(join(repo, "cmd", "vocabularydump"));
    await Deno.writeTextFile(join(repo, "cmd", "vocabularydump", "main.go"), program.source);
    const dump = await run(repo, GO, ["run", "./cmd/vocabularydump"], { PATH: GO_PATH, GOWORK: "off" });
    assertEquals(dump.code, 0, dump.text);

    const snapshot = join(dir, "snapshot");
    await prepareCompatibleChatSnapshot(snapshot);
    const reference = withoutNulls(
      await runPinnedAdapter(snapshot, referenceAdapter(snapshot), "{}", {}, ["--cached-only"]),
    );
    const go = withoutNulls(dump.text);
    const exploreInst = String(go["PlanningToolsExploreRoundInstruction"] ?? "");
    const finalInst = String(go["PlanningToolsFinalRoundInstruction"] ?? "");
    assert(
      !exploreInst.includes("<content>") && !finalInst.includes("<thought>"),
      "Go planning instructions must not revert to XML tags",
    );
    assertStringIncludes(finalInst, "Surface A", "Go final planning instruction must reference Surface A");
    for (const superseded of SUPERSEDED_SURFACE_A_KEYS) {
      delete go[superseded];
    }
    const expected = Object.fromEntries(
      program.names
        .filter((name) => !SUPERSEDED_SURFACE_A_KEYS.has(name))
        .map((name) => [name, reference[key(name)]]),
    );
    assertEquals(go, expected);
  });
});
