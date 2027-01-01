/**
 * @module WindowsPathSeparatorTest
 * @path tests/scripts/windows_path_separator_test.ts
 * @description Verifies gate scripts normalize Windows path separators so repo-relative
 * paths compare equal to forward-slash headers and manifest entries on every platform.
 */

import { assertEquals } from "@std/assert";
import { toPosixPath as agentsIndexToPosixPath } from "../../scripts/build_agents_index.ts";
import { toPosixPath as archToPosixPath } from "../../scripts/validate_architecture.ts";
import { normalizeManifest } from "../../scripts/verify_manifest_fresh.ts";

Deno.test("fix(ci): gate scripts normalize windows separators in repo-relative paths", () => {
  assertEquals(agentsIndexToPosixPath("packages\\ai\\mod.ts"), "packages/ai/mod.ts");
  assertEquals(archToPosixPath("packages\\ai\\src\\llm_client.ts"), "packages/ai/src/llm_client.ts");
  assertEquals(archToPosixPath("already/posix.ts"), "already/posix.ts");
});

Deno.test("fix(ci): manifest comparison treats windows-separator paths as equal", () => {
  const windows = normalizeManifest({ docs: [{ path: ".copilot\\skills\\x\\SKILL.md" }] });
  const posix = normalizeManifest({ docs: [{ path: ".copilot/skills/x/SKILL.md" }] });
  assertEquals(windows, posix);
});
