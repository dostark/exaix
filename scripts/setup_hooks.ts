#!/usr/bin/env -S deno run -A
/**
 * @module SetupHooks
 * @path scripts/setup_hooks.ts
 * @description Configures Git hooks (like pre-commit) to run validations before commits.
 *
 * Usage:
 *   deno run -A scripts/setup_hooks.ts
 */
import { join } from "@std/path";
import { GO_PORT_TOOLING_PATTERN } from "./scoped_gates.ts";

const REPO_ROOT = Deno.cwd();

export const PRE_COMMIT_CONTENT = `#!/bin/sh
# ============================================
# Exaix Pre-commit Hook
# ============================================
# Gate 0: Block direct commits on 'main'
#         Bypass: HOOK_BYPASS_MAIN=1 git commit ...
# Gates 1-20: Format, lint, style, magic, runtime-artifacts, scenario-declarative, docs, complexity, parity, arch, event-strings, skill, manifest, md-path, agent-docs-integrity, qwen-skills-sync, event-coverage-visible
# ============================================

# --- Gate 0: Main branch guard ---
if [ "\${HOOK_BYPASS_MAIN:-}" != "1" ]; then
  BRANCH=\$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "detached")
  if [ "$BRANCH" = "main" ]; then
    if [ ! -f ".git/MERGE_HEAD" ]; then
      echo "" >&2
      echo "⚠️  Pre-commit hook: Direct commits on 'main' are blocked." >&2
      echo "" >&2
      echo "Please create a feature branch instead:" >&2
      echo "" >&2
      echo "  git checkout -b <feature-branch> main" >&2
      echo "" >&2
      echo "If this is intentional, bypass with:" >&2
      echo "" >&2
      echo "  HOOK_BYPASS_MAIN=1 git commit -m \\"...\\"" >&2
      echo "" >&2
      exit 1
    fi
  fi
fi

# A docs or exaix-go gitlink modification does not change parent TypeScript source.
# exaix-go runs its own make check pre-commit hook before the parent pointer advances.
STAGED_CHANGES=\$(git diff --cached --raw --no-abbrev --no-renames --ignore-submodules=none) || exit 1
NON_POINTER_CHANGES=\$(printf '%s\\n' "$STAGED_CHANGES" | grep -Ev '^:160000 160000 [0-9a-f]+ [0-9a-f]+ M[[:space:]](exaix-dev-docs|exaix-go)$' || true)
if [ -n "$STAGED_CHANGES" ] && [ -z "$NON_POINTER_CHANGES" ]; then
  echo "✅ Submodule pointer only (exaix-dev-docs/exaix-go); no parent code gates apply. Commit-message validation still runs."
  exit 0
fi

# A tooling-only change (Go-port scripts, their tests, or docs/Go pointers) does not
# need the whole-tree product gates. Run the scoped gates and let CI cover the rest.
STAGED_PATHS=\$(git diff --cached --name-only --diff-filter=ACMR --ignore-submodules=none) || exit 1
TOOLING_PATHS=\$(printf '%s\\n' "$STAGED_PATHS" | grep -Ev '${GO_PORT_TOOLING_PATTERN}' || true)
if [ -n "$STAGED_PATHS" ] && [ -z "$TOOLING_PATHS" ]; then
  echo "🔧 Tooling-only change: running the scoped Go-port gates."
  STAGED_TS=\$(printf '%s\\n' "$STAGED_PATHS" | grep -E '\.ts$' || true)
  STAGED_MD=\$(printf '%s\\n' "$STAGED_PATHS" | grep -E '\.md$' || true)
  if [ -n "$STAGED_TS" ]; then
    deno fmt --check $STAGED_TS || exit 1
    deno lint --rules-include=explicit-module-boundary-types $STAGED_TS || exit 1
    deno check $STAGED_TS || exit 1
    deno task check:arch || exit 1
    deno task check:unused-exports:parity:strict || exit 1
  fi
  if [ -n "$STAGED_MD" ]; then
    deno run --allow-read scripts/markdown_lint.ts $STAGED_MD || exit 1
  fi
  deno task check:optional-params:staged || exit 1
  deno task check:ste100-comments:staged || exit 1
  deno task check:md-path:staged || exit 1
  deno task check:doc-section-refs:staged || exit 1
  # The Go-port tests clone snapshots; the hook's GIT_* variables would point those clones at this repo.
  if printf '%s\\n' "$STAGED_PATHS" | grep -Eq '^scripts/go_port/'; then
    GO_PORT_TESTS=\$(ls tests/scripts/go_port_*_test.ts 2>/dev/null || true)
  else
    GO_PORT_TESTS=\$(printf '%s\\n' "$STAGED_PATHS" | grep -E '^tests/scripts/go_port_.*_test\\.ts$' || true)
  fi
  if [ -n "$GO_PORT_TESTS" ]; then
    if command -v go >/dev/null 2>&1; then
      env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE deno test --allow-all $GO_PORT_TESTS || exit 1
    else
      echo "⚠️  go is not on PATH; skipping go_port_go_stub_test.ts."
      GO_PORT_TESTS=\$(printf '%s\\n' "$GO_PORT_TESTS" | grep -v 'go_port_go_stub_test.ts' || true)
      if [ -n "$GO_PORT_TESTS" ]; then
        env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE deno test --allow-all $GO_PORT_TESTS || exit 1
      fi
    fi
  fi
  echo "✅ Tooling-only gates passed."
  exit 0
fi

# Helper for running independent read-only gates in parallel waves.
WAVE_PIDS=""
wave_wait() {
  WAVE_FAIL=0
  for pid in $WAVE_PIDS; do
    wait "$pid" || WAVE_FAIL=1
  done
  WAVE_PIDS=""
  if [ "$WAVE_FAIL" -ne 0 ]; then
    echo "❌ Error: One or more pre-commit gates failed." >&2
    exit 1
  fi
}

STAGED_ALL=\$(git diff --cached --name-only --diff-filter=ACMRD --ignore-submodules=none) || exit 1
SUBMODULE_NON_POINTER=\$(printf '%s\\n' "$STAGED_CHANGES" | grep -E '[[:space:]](exaix-dev-docs|exaix-go)$' | grep -Ev '^:160000 160000 [0-9a-f]+ [0-9a-f]+ M[[:space:]](exaix-dev-docs|exaix-go)$' || true)

# Scripts-only fast path: changes limited to scripts/, tests/scripts/, and docs/Go gitlinks.
NON_SCRIPT_PATHS=\$(printf '%s\\n' "$STAGED_ALL" | grep -Ev '^(scripts/|tests/scripts/|exaix-dev-docs$|exaix-go$)' || true)
if [ -n "$STAGED_ALL" ] && [ -z "$SUBMODULE_NON_POINTER" ] && [ -z "$NON_SCRIPT_PATHS" ]; then
  echo "🔧 Scripts-only change: running fast staged script gates in parallel."
  STAGED_TS=\$(printf '%s\\n' "$STAGED_PATHS" | grep -E '\\.ts$' || true)
  STAGED_MD=\$(printf '%s\\n' "$STAGED_PATHS" | grep -E '\\.md$' || true)
  if [ -n "$STAGED_TS" ]; then
    deno fmt --check $STAGED_TS &
    WAVE_PIDS="$WAVE_PIDS $!"
    deno check $STAGED_TS &
    WAVE_PIDS="$WAVE_PIDS $!"
    deno lint --config deno.json --rules-include=explicit-module-boundary-types $STAGED_TS &
    WAVE_PIDS="$WAVE_PIDS $!"
  fi
  if [ -n "$STAGED_MD" ]; then
    deno run --allow-read scripts/markdown_lint.ts $STAGED_MD &
    WAVE_PIDS="$WAVE_PIDS $!"
  fi
  deno task check:runtime-artifacts &
  WAVE_PIDS="$WAVE_PIDS $!"
  deno task check:optional-params:staged &
  WAVE_PIDS="$WAVE_PIDS $!"
  deno task check:ste100-comments:staged &
  WAVE_PIDS="$WAVE_PIDS $!"
  deno task check:md-path:staged &
  WAVE_PIDS="$WAVE_PIDS $!"
  deno task check:doc-section-refs:staged &
  WAVE_PIDS="$WAVE_PIDS $!"
  wave_wait
  echo "✅ Scripts-only gates passed."
  exit 0
fi

# Docs/skills-only fast path: changes limited to markdown, .copilot/, docs/, Blueprints/, Memory/Skills/, .qwen/, and gitlinks.
NON_DOC_PATHS=\$(printf '%s\\n' "$STAGED_ALL" | grep -Ev '^(\\.copilot/|docs/|Blueprints/|Memory/Skills/|\\.qwen/|README\\.md$|AGENTS\\.md$|ARCHITECTURE\\.md$|GLOSSARY\\.md$|CONTRIBUTING\\.md$|exaix-dev-docs$|exaix-go$)' || true)
HAS_ANY_TS=\$(printf '%s\\n' "$STAGED_ALL" | grep -E '\\.ts$' || true)
if [ -n "$STAGED_ALL" ] && [ -z "$SUBMODULE_NON_POINTER" ] && [ -z "$NON_DOC_PATHS" ] && [ -z "$HAS_ANY_TS" ]; then
  echo "📝 Docs/skills-only change: running fast doc and skill gates in parallel."
  STAGED_COPILOT=\$(git diff --cached --name-only --diff-filter=ACMRD | grep -E '^\\.copilot/' | grep -v 'manifest.json' || true)
  if [ -n "$STAGED_COPILOT" ]; then
    echo "🔄 .copilot/ sources changed; regenerating manifest.json..."
    deno run --allow-read --allow-write --allow-run=deno scripts/build_agents_index.ts || exit 1
    git add .copilot/manifest.json .copilot/DOCS.md
  fi
  STAGED_MD_FILES=\$(git diff --cached --name-only --diff-filter=ACMR | grep -E '\\.md$' || true)
  if [ -n "$STAGED_MD_FILES" ]; then
    deno run --allow-read scripts/markdown_lint.ts $STAGED_MD_FILES &
    WAVE_PIDS="$WAVE_PIDS $!"
  fi
  deno task check:runtime-artifacts &
  WAVE_PIDS="$WAVE_PIDS $!"
  deno task check:docs &
  WAVE_PIDS="$WAVE_PIDS $!"
  deno task docs-agent-validate &
  WAVE_PIDS="$WAVE_PIDS $!"
  deno task check:md-path:staged &
  WAVE_PIDS="$WAVE_PIDS $!"
  deno task check:doc-section-refs:staged &
  WAVE_PIDS="$WAVE_PIDS $!"
  deno task check:agent-docs-integrity &
  WAVE_PIDS="$WAVE_PIDS $!"
  deno task check:qwen-skills-sync &
  WAVE_PIDS="$WAVE_PIDS $!"
  deno task check:skill-ephemera &
  WAVE_PIDS="$WAVE_PIDS $!"
  deno task check:skill-duplication &
  WAVE_PIDS="$WAVE_PIDS $!"
  deno task check:skill-index &
  WAVE_PIDS="$WAVE_PIDS $!"
  deno task check:blueprint-integrity &
  WAVE_PIDS="$WAVE_PIDS $!"
  wave_wait
  echo "✅ Docs/skills-only gates passed."
  exit 0
fi

# Skip redundant rerun when an identical staged tree already passed pre-commit.
PRE_COMMIT_STAMP=\$(git rev-parse --git-path exaix-precommit-pass 2>/dev/null || true)
STAGED_TREE=\$(git write-tree 2>/dev/null || true)
if [ -z "\${EXAIX_HOOK_TEST_LOG:-}" ] && [ -n "$PRE_COMMIT_STAMP" ] && [ -s "$PRE_COMMIT_STAMP" ] && [ -n "$STAGED_TREE" ]; then
  if [ "$STAGED_TREE" = "\$(cat "$PRE_COMMIT_STAMP")" ]; then
    echo "✅ Pre-commit gates already passed on this staged tree. Skipping rerun."
    exit 0
  fi
fi

echo "
🔍 Running Pre-commit Gates..."

STAGED_TS_FILES=\$(printf '%s\\n' "$STAGED_PATHS" | grep -E '\\.ts$' || true)
LINT_CFG_CHANGED=\$(printf '%s\\n' "$STAGED_ALL" | grep -E '^(deno\\.json$|unslop\\.config\\.json$|packages/lint-policy/|unslop-ts$)' || true)

# Manifest auto-sync must run before parallel waves if .copilot/ changed.
STAGED_COPILOT=\$(git diff --cached --name-only --diff-filter=ACMRD | grep -E '^\\.copilot/' | grep -v 'manifest.json' || true)
if [ -n "$STAGED_COPILOT" ]; then
  echo "🔄 .copilot/ sources changed; regenerating manifest.json..."
  deno run --allow-read --allow-write --allow-run=deno scripts/build_agents_index.ts || exit 1
  git add .copilot/manifest.json .copilot/DOCS.md
fi

# Wave 1: Core format, lint, style, magic, runtime-artifacts, complexity (parallel).
if [ -n "$STAGED_TS_FILES" ] && [ -z "$LINT_CFG_CHANGED" ]; then
  deno fmt --check $STAGED_TS_FILES &
  WAVE_PIDS="$WAVE_PIDS $!"
  deno lint --config deno.json --rules-include=explicit-module-boundary-types --rules-exclude=no-import-prefix,exaix/max-cyclomatic-complexity,exaix/max-cognitive-complexity,exaix/max-function-lines $STAGED_TS_FILES &
  WAVE_PIDS="$WAVE_PIDS $!"
else
  deno task fmt:check &
  WAVE_PIDS="$WAVE_PIDS $!"
  deno task lint &
  WAVE_PIDS="$WAVE_PIDS $!"
fi
deno task check:style &
WAVE_PIDS="$WAVE_PIDS $!"
deno task check:magic &
WAVE_PIDS="$WAVE_PIDS $!"
deno task check:runtime-artifacts &
WAVE_PIDS="$WAVE_PIDS $!"
deno task check:complexity &
WAVE_PIDS="$WAVE_PIDS $!"
wave_wait

# Wave 2: Architecture, unused exports, event strings, staged ratchets, and domain-gated checks (parallel).
deno task check:arch &
WAVE_PIDS="$WAVE_PIDS $!"
deno task check:unused-exports:parity:strict &
WAVE_PIDS="$WAVE_PIDS $!"
deno task check:event-strings &
WAVE_PIDS="$WAVE_PIDS $!"
deno task check:md-path:staged &
WAVE_PIDS="$WAVE_PIDS $!"
deno task check:optional-params:staged &
WAVE_PIDS="$WAVE_PIDS $!"
deno task check:doc-section-refs:staged &
WAVE_PIDS="$WAVE_PIDS $!"
deno task check:ste100-comments:staged &
WAVE_PIDS="$WAVE_PIDS $!"

if printf '%s\\n' "$STAGED_ALL" | grep -Eq '^(packages/|apps/|exaix-team/|exaix-enterprise/|deno\\.json$)'; then
  deno task check:edition-graph &
  WAVE_PIDS="$WAVE_PIDS $!"
fi

if printf '%s\\n' "$STAGED_ALL" | grep -Eq '(^tests/|_test\\.ts$)'; then
  deno task check:test-placement &
  WAVE_PIDS="$WAVE_PIDS $!"
  deno task check:security-test-naming &
  WAVE_PIDS="$WAVE_PIDS $!"
fi

if printf '%s\\n' "$STAGED_ALL" | grep -Eq 'scenario'; then
  deno task check:scenario-declarative -- --fail &
  WAVE_PIDS="$WAVE_PIDS $!"
fi

if printf '%s\\n' "$STAGED_ALL" | grep -Eq '^packages/mcp/'; then
  deno task check:tool-result-parity &
  WAVE_PIDS="$WAVE_PIDS $!"
fi

if printf '%s\\n' "$STAGED_ALL" | grep -Eq '^(\\.copilot/|docs/|Blueprints/|Memory/Skills/|\\.qwen/|README\\.md$|AGENTS\\.md$|ARCHITECTURE\\.md$|GLOSSARY\\.md$|CONTRIBUTING\\.md$)|\\.md$'; then
  STAGED_MD_FILES=\$(git diff --cached --name-only --diff-filter=ACMR | grep -E '\\.md$' || true)
  if [ -n "$STAGED_MD_FILES" ]; then
    deno run --allow-read scripts/markdown_lint.ts $STAGED_MD_FILES &
    WAVE_PIDS="$WAVE_PIDS $!"
  fi
  deno task check:docs &
  WAVE_PIDS="$WAVE_PIDS $!"
  deno task docs-agent-validate &
  WAVE_PIDS="$WAVE_PIDS $!"
  deno task docs-bench &
  WAVE_PIDS="$WAVE_PIDS $!"
  deno task check:skill-index &
  WAVE_PIDS="$WAVE_PIDS $!"
  deno task check:blueprint-integrity &
  WAVE_PIDS="$WAVE_PIDS $!"
  deno task check:agent-docs-integrity &
  WAVE_PIDS="$WAVE_PIDS $!"
  deno task check:qwen-skills-sync &
  WAVE_PIDS="$WAVE_PIDS $!"
  deno task check:skill-ephemera &
  WAVE_PIDS="$WAVE_PIDS $!"
  deno task check:skill-duplication &
  WAVE_PIDS="$WAVE_PIDS $!"
fi

if printf '%s\\n' "$STAGED_ALL" | grep -Eq '^exaix-dev-docs/planning/'; then
  deno task check:manifests &
  WAVE_PIDS="$WAVE_PIDS $!"
fi

wave_wait

# 19. Event Coverage Visibility Check (@visible-tagged classes must hold zero coverage gaps)
deno task check:event-coverage:staged:visible
if [ $? -ne 0 ]; then
  echo "❌ Error: A staged file has an @visible-tagged coverage gap. See output above."
  echo "    Add the missing DomainEventType call, or verify by hand and adjust the class if the finding is a false positive."
  exit 1
fi

if [ -n "$PRE_COMMIT_STAMP" ] && [ -n "$STAGED_TREE" ]; then
  printf '%s\\n' "$STAGED_TREE" > "$PRE_COMMIT_STAMP"
fi

echo "✅ Pre-commit checks passed!\\n"
`;

const PRE_PUSH_CONTENT = `#!/bin/sh
# ============================================
# Exaix Pre-push Hook
# ============================================
# Runs on \`git push\` to any remote.
# Ensures the codebase passes type checking and
# security regression tests before code leaves the local machine.
# ============================================

echo "
🚀 Running Pre-push Gates..."

# Capture the ref list once from stdin so both pointer-only detection and submodule checks can read it.
PRE_PUSH_REFS=$(mktemp)
cat > "$PRE_PUSH_REFS"

# Detect when every pushed commit only modifies exaix-dev-docs/exaix-go gitlinks.
# Submodule push safety still runs, while parent TS type-checking, manifest regen, and Deno security tests are skipped.
POINTER_ONLY_PUSH=1
PUSHED_ANY_REF=0
while read LOCAL_REF LOCAL_SHA REMOTE_REF REMOTE_SHA; do
  if [ -z "$LOCAL_SHA" ] || [ "$LOCAL_SHA" = "0000000000000000000000000000000000000000" ]; then
    continue
  fi
  PUSHED_ANY_REF=1
  DIFF_BASE="$REMOTE_SHA"
  if [ "$REMOTE_SHA" = "0000000000000000000000000000000000000000" ]; then
    DIFF_BASE=""
    for candidate in origin/main main origin/go-port go-port; do
      if git rev-parse --verify --quiet "$candidate" >/dev/null 2>&1; then
        DIFF_BASE=$(git merge-base "$candidate" "$LOCAL_SHA" 2>/dev/null || true)
        if [ -n "$DIFF_BASE" ]; then
          break
        fi
      fi
    done
  fi
  if [ -z "$DIFF_BASE" ]; then
    POINTER_ONLY_PUSH=0
    break
  fi
  PUSH_CHANGES=$(git diff --raw --no-abbrev --no-renames --ignore-submodules=none "$DIFF_BASE".."$LOCAL_SHA" 2>/dev/null || true)
  if [ -z "$PUSH_CHANGES" ]; then
    continue
  fi
  NON_POINTER=$(printf '%s\\n' "$PUSH_CHANGES" | grep -Ev '^:160000 160000 [0-9a-f]+ [0-9a-f]+ M[[:space:]](exaix-dev-docs|exaix-go)$' || true)
  if [ -n "$NON_POINTER" ]; then
    POINTER_ONLY_PUSH=0
    break
  fi
done < "$PRE_PUSH_REFS"
if [ "$PUSHED_ANY_REF" -eq 0 ]; then
  POINTER_ONLY_PUSH=0
fi

# 1. Manifest Auto-Sync (skipped for exaix-dev-docs/exaix-go gitlink-only pushes)
#    Regenerate the documentation manifest before pushing code.
if [ "$POINTER_ONLY_PUSH" -eq 0 ]; then
MANIFEST_BACKUP=$(mktemp)
cp .copilot/manifest.json "$MANIFEST_BACKUP" 2>/dev/null || true

echo "🔄 Regenerating .copilot/manifest.json before push..."
deno run --allow-read --allow-write --allow-run=deno scripts/build_agents_index.ts
if [ $? -ne 0 ]; then
  echo "❌ Error: Failed to regenerate .copilot/manifest.json."
  rm -f "$MANIFEST_BACKUP" "$PRE_PUSH_REFS"
  exit 1
fi

MANIFEST_SUBSTANTIVE_CHANGED=$(deno eval '
const [beforePath, afterPath] = Deno.args;

function normalize(obj) {
  const copy = JSON.parse(JSON.stringify(obj));
  delete copy.generated_at;
  if (Array.isArray(copy.docs)) {
    copy.docs.sort((a, b) => String(a.path).localeCompare(String(b.path)));
    for (const doc of copy.docs) {
      if (Array.isArray(doc.chunks)) doc.chunks.sort();
    }
  }
  return copy;
}

let before = {};
try {
  before = JSON.parse(Deno.readTextFileSync(beforePath));
} catch {
  before = {};
}

const after = JSON.parse(Deno.readTextFileSync(afterPath));
const isSame = JSON.stringify(normalize(before)) === JSON.stringify(normalize(after));
console.log(isSame ? "0" : "1");
' "$MANIFEST_BACKUP" .copilot/manifest.json)

if [ "$MANIFEST_SUBSTANTIVE_CHANGED" = "0" ]; then
  if [ -f "$MANIFEST_BACKUP" ]; then
    mv "$MANIFEST_BACKUP" .copilot/manifest.json
  fi
  git restore --staged .copilot/manifest.json 2>/dev/null || true
  echo "ℹ️ Only .copilot/manifest.json generated_at changed; skipping amend."
else
  git add .copilot/manifest.json .copilot/DOCS.md
  echo "🔁 .copilot/manifest.json changed; amending current commit to include the updated manifest..."
  git commit --amend --no-edit
  if [ $? -ne 0 ]; then
    echo "❌ Error: Failed to amend the current commit with .copilot/manifest.json."
    rm -f "$MANIFEST_BACKUP" "$PRE_PUSH_REFS"
    exit 1
  fi
fi

rm -f "$MANIFEST_BACKUP"
fi

# 2. Submodule Safety Check
#    For each submodule whose pointer changed in this push, ensure it is
#    committed and pushed to its own remote before the parent repo is pushed —
#    otherwise CI (which fetches both exaix-dev-docs and exaix-team on every
#    run) would resolve a gitlink pointing at a commit that doesn't exist yet.
#    exaix-enterprise is deliberately excluded: CI never fetches it, so this
#    check does not apply.

# git exports GIT_DIR (and related variables) to a hook that runs in a linked worktree.
# Left set, a git call inside the submodule reads the parent tree instead of the submodule.
submodule_git() {
  env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE git "$@"
}

check_and_push_submodule() {
  SUBMODULE_NAME="$1"
  # An initialized submodule's ".git" is a FILE (a gitlink pointing at the real
  # gitdir under .git/modules/), not a directory — "-d" here always evaluated
  # false and silently skipped this whole check. "-e" covers both the gitlink
  # file (initialized) and an absent/uninitialized submodule correctly.
  if [ ! -e "$SUBMODULE_NAME/.git" ]; then
    return 0
  fi

  SUBMODULE_CHANGED=0
  while read LOCAL_REF LOCAL_SHA REMOTE_REF REMOTE_SHA; do
    if [ "$LOCAL_SHA" = "0000000000000000000000000000000000000000" ]; then
      continue
    fi

    if [ "$REMOTE_SHA" = "0000000000000000000000000000000000000000" ]; then
      CHANGED_SUBMODULE=$(git diff-tree --no-commit-id --name-only --submodule=log -r "$LOCAL_SHA" -- "$SUBMODULE_NAME" 2>/dev/null || true)
    else
      CHANGED_SUBMODULE=$(git diff --name-only --submodule=log "$REMOTE_SHA".."$LOCAL_SHA" -- "$SUBMODULE_NAME" 2>/dev/null || true)
    fi

    if [ -n "$CHANGED_SUBMODULE" ]; then
      SUBMODULE_CHANGED=1
      break
    fi
  done < "$PRE_PUSH_REFS"

  if [ "$SUBMODULE_CHANGED" -eq 1 ]; then
    echo "🔐 Detected $SUBMODULE_NAME submodule pointer change in the parent repo."
    cd "$SUBMODULE_NAME" || exit 1

    if [ -n "$(submodule_git status --porcelain)" ]; then
      echo "❌ $SUBMODULE_NAME has uncommitted changes. Commit or stash them before pushing the parent repo."
      exit 1
    fi

    UPSTREAM=$(submodule_git rev-parse --abbrev-ref --symbolic-full-name @{u} 2>/dev/null || true)
    if [ -z "$UPSTREAM" ]; then
      echo "❌ $SUBMODULE_NAME has no upstream branch configured. Push it manually before pushing the parent repo."
      exit 1
    fi

    AHEAD_BEHIND=$(submodule_git rev-list --left-right --count "$UPSTREAM...HEAD" 2>/dev/null || echo "0 0")
    AHEAD=$(echo "$AHEAD_BEHIND" | awk '{print $1}')

    if [ "$AHEAD" -gt 0 ]; then
      echo "🔁 Pushing $SUBMODULE_NAME submodule to its upstream branch ($UPSTREAM)..."
      submodule_git push
      if [ $? -ne 0 ]; then
        echo "❌ Failed to push $SUBMODULE_NAME. Push the submodule first before pushing the parent repo."
        exit 1
      fi
    else
      echo "✅ $SUBMODULE_NAME submodule is already pushed to upstream."
    fi

    cd - >/dev/null || exit 1
  fi
}

check_and_push_submodule exaix-dev-docs
check_and_push_submodule exaix-team

rm -f "$PRE_PUSH_REFS"

if [ "$POINTER_ONLY_PUSH" -eq 1 ]; then
  echo "✅ Submodule pointer only (exaix-dev-docs/exaix-go); skipping parent TS type-check and Deno security tests."
  exit 0
fi

# 3. Full Type Check (all source AND test files)
#    The pre-push hook checks all packages, apps, and tests.
#    This catches TS errors across the entire codebase.
deno check packages/ apps/ tests/
if [ $? -ne 0 ]; then
  echo "❌ Error: Type checking failed."
  exit 1
fi

# 4. Security Regression Tests (always run — small, fast, critical)
#    Select by filename (tests/**/*_security_test.ts), not --filter: the filter still loads
#    every test module under tests/, while the glob loads only the security files. The type
#    check above already validated the tree, so --no-check skips a redundant pass.
#    git sets GIT_DIR/GIT_WORK_TREE/GIT_INDEX_FILE in a hook's environment; left set,
#    they leak into deno test's spawned children and corrupt any test that creates its
#    own temp git repo, making its raw git commands operate on THIS repo instead.
env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE deno test --allow-all --no-check "tests/**/*_security_test.ts"
if [ $? -ne 0 ]; then
  echo "❌ Error: Security regression tests failed."
  exit 1
fi

echo "✅ Pre-push checks passed!
"
`;

const COMMIT_MSG_CONTENT = `#!/bin/sh
# Exaix Commit-msg Hook
echo "\n🔍 Validating Commit Message Structure..."

# Run the validation script pointing to the commit message file
deno task check:commit-msg "$1"
if [ $? -ne 0 ]; then
  echo "❌ Error: Invalid commit message format. Commit blocked."
  exit 1
fi

echo "✅ Commit message valid!\n"
`;

const PRE_MERGE_COMMIT_CONTENT = `#!/bin/sh
# ============================================
# Exaix Pre-merge-commit Hook
# ============================================
# Regenerates .copilot/manifest.json before creating merge commits.
# ============================================

echo "
🔄 Running Pre-merge-commit hook..."

deno run --allow-read --allow-write --allow-run=deno scripts/build_agents_index.ts
if [ $? -ne 0 ]; then
  echo "❌ Error: Failed to regenerate .copilot/manifest.json for merge commit."
  exit 1
fi

git add .copilot/manifest.json .copilot/DOCS.md

echo "✅ .copilot/manifest.json regenerated and staged for merge commit.\n"
`;

const PRE_REBASE_CONTENT = `#!/bin/sh
# Exaix Pre-rebase Guard
# Blocks rebase if the working tree is dirty to prevent data loss.
# Bypass: HOOK_BYPASS_REBASE=1 git rebase ...

if [ "\${HOOK_BYPASS_REBASE:-}" = "1" ]; then
  exit 0
fi

DIRTY=\$(git status --porcelain 2>/dev/null || echo "")

if [ -n "$DIRTY" ]; then
  echo "" >&2
  echo "⚠️  Pre-rebase hook: Uncommitted changes detected." >&2
  echo "" >&2
  echo "Rebasing with a dirty working tree can destroy uncommitted work." >&2
  echo "" >&2
  echo "Options:" >&2
  echo "" >&2
  echo "  1. Commit first (recommended):" >&2
  echo "     git add -A && git commit -m \\"WIP: <description>\\"" >&2
  echo "" >&2
  echo "  2. Stash first:" >&2
  echo "     git stash push -m \\"WIP: <description>\\"" >&2
  echo "" >&2
  echo "  3. Bypass (danger):" >&2
  echo "     HOOK_BYPASS_REBASE=1 git rebase <target>" >&2
  echo "" >&2
  echo "Changed files:" >&2
  echo "$DIRTY" >&2
  echo "" >&2
  exit 1
fi
`;

export async function installHooks(): Promise<void> {
  console.log("🛠️ Installing Exaix Git Hooks...");

  const gitResult = await new Deno.Command("git", {
    args: ["rev-parse", "--path-format=absolute", "--git-path", "hooks"],
    cwd: REPO_ROOT,
    env: { LD_LIBRARY_PATH: "" },
  }).output();
  if (!gitResult.success) {
    throw new Error(`Cannot resolve Git hooks: ${new TextDecoder().decode(gitResult.stderr).trim()}`);
  }
  const hooksDir = new TextDecoder().decode(gitResult.stdout).trim();
  try {
    const stats = await Deno.stat(hooksDir);
    if (!stats.isDirectory) {
      console.error("❌ Error: .git/hooks directory not found. Are you in a git repository?");
      Deno.exit(1);
    }
  } catch (_e) {
    console.error("❌ Error: .git/hooks directory not found. Are you in a git repository?");
    Deno.exit(1);
  }

  const preCommitPath = join(hooksDir, "pre-commit");
  const prePushPath = join(hooksDir, "pre-push");
  const commitMsgPath = join(hooksDir, "commit-msg");
  const preMergeCommitPath = join(hooksDir, "pre-merge-commit");
  const preRebasePath = join(hooksDir, "pre-rebase");

  await Deno.writeTextFile(preCommitPath, PRE_COMMIT_CONTENT);
  await Deno.writeTextFile(prePushPath, PRE_PUSH_CONTENT);
  await Deno.writeTextFile(commitMsgPath, COMMIT_MSG_CONTENT);
  await Deno.writeTextFile(preMergeCommitPath, PRE_MERGE_COMMIT_CONTENT);
  await Deno.writeTextFile(preRebasePath, PRE_REBASE_CONTENT);

  // Make them executable
  if (Deno.build.os !== "windows") {
    await Deno.chmod(preCommitPath, 0o755);
    await Deno.chmod(prePushPath, 0o755);
    await Deno.chmod(commitMsgPath, 0o755);
    await Deno.chmod(preMergeCommitPath, 0o755);
    await Deno.chmod(preRebasePath, 0o755);
  }

  console.log(`✅ Hooks installed successfully in ${hooksDir}`);
  console.log(
    "   - pre-commit: Gate 0 (main branch guard) + full tree gates, with a file-scoped fast path for Go-port tooling (scripts/go_port, tests/scripts/go_*, tests/scripts/helpers/go_*) and the docs and Go pointers",
  );
  console.log("   - pre-push: regenerate .copilot/manifest.json, type-check, security tests");
  console.log("   - pre-merge-commit: regenerate .copilot/manifest.json for merge commits");
  console.log(
    "   - commit-msg: structured commit message validation + plan-step gate " +
      "(when a `plan:` field is present: ✅/deferred paths staged+backticked, ledger rows, " +
      "no open `- [ ]`, item lines in the plan-doc diff, submodule/parent in sync)",
  );
  console.log("   - pre-rebase: blocks rebase with dirty working tree");
}

if (import.meta.main) {
  await installHooks();
}
