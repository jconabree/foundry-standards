#!/usr/bin/env bash
# Usage: tools/test-lint-rules.sh (run `npm install` first)
# Verifies tooling/eslint.config.mjs: every bad fixture fails with its expected rule,
# every good fixture is clean. Expected rule = first line of a fixture: "// expect: <ruleId>".
set -u
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
FIX="$ROOT/test/lint-fixtures"
CONFIG="$ROOT/tooling/eslint.config.mjs"
FAILS=0; PASSES=0
TMP="$(mktemp -d)"
cleanup() { rm -rf "$TMP" "$FIX/ts/eslint.config.mjs" "$FIX/typed-js/eslint.config.mjs" "$FIX/typed-js-commented/eslint.config.mjs"; }
trap cleanup EXIT

[ -f "$CONFIG" ] || { echo "FAIL tooling/eslint.config.mjs: config not found"; exit 1; }
[ -x "$ROOT/node_modules/.bin/eslint" ] || { echo "FAIL node_modules missing: run npm install"; exit 1; }
ESLINT="$ROOT/node_modules/.bin/eslint"

# JS-only sandbox: symlink every needed dependency EXCEPT typescript-eslint, so the config
# proves it never imports typescript-eslint without a tsconfig.json.
mkdir -p "$TMP/js/node_modules/@eslint" "$TMP/js/node_modules/@eslint-community" "$TMP/js/scripts"
ln -s "$ROOT/node_modules/@eslint/js" "$TMP/js/node_modules/@eslint/js"
ln -s "$ROOT/node_modules/@eslint-community/eslint-plugin-eslint-comments" \
    "$TMP/js/node_modules/@eslint-community/eslint-plugin-eslint-comments"
ln -s "$ROOT/node_modules/globals" "$TMP/js/node_modules/globals"
for plugin in eslint-plugin-unicorn eslint-plugin-regexp eslint-plugin-n; do
    ln -s "$ROOT/node_modules/$plugin" "$TMP/js/node_modules/$plugin"
done
cp "$CONFIG" "$TMP/js/eslint.config.mjs"
cp "$FIX"/bad/*.js "$FIX"/good/*.js "$TMP/js/scripts/"
# Files outside scripts/ (Node tooling): every JS/MJS/CJS file must get the shared rules too.
mkdir -p "$TMP/js/elsewhere"
cp -R "$FIX"/bad/elsewhere/. "$FIX"/good/elsewhere/. "$TMP/js/elsewhere/"
# test/ at the sandbox root: the config's test/** override only matches there (tests may import dist/).
mkdir -p "$TMP/js/test"
cp -R "$FIX"/good/test/. "$TMP/js/test/"

# TS sandbox: the real ts/ dir (tsconfig.json present) with the config copied in.
cp "$CONFIG" "$FIX/ts/eslint.config.mjs"
# Typed-JS sandboxes: tsconfig.json with checkJs true (typed) and only a commented-out checkJs (plain JS).
cp "$CONFIG" "$FIX/typed-js/eslint.config.mjs"
cp "$CONFIG" "$FIX/typed-js-commented/eslint.config.mjs"

# check <dir> <glob-args...>: runs ESLint, then asserts per file.
check() {
    local dir="$1"; shift
    local json
    json="$(cd "$dir" && "$ESLINT" . --format json 2>"$TMP/stderr")"
    if ! printf '%s' "$json" | node -e 'JSON.parse(require("fs").readFileSync(0,"utf8"))' 2>/dev/null; then
        echo "FAIL $dir: ESLint did not produce JSON: $(head -c 600 "$TMP/stderr")"
        FAILS=$((FAILS+1)); return
    fi
    local out
    out="$(printf '%s' "$json" | node --input-type=module -e '
import fs from "node:fs";
import path from "node:path";
const dir = process.argv[1];
const results = JSON.parse(fs.readFileSync(0, "utf8"));
let pass = 0, fail = 0;
const byFile = new Map(results.map((r) => [path.relative(dir, r.filePath), r.messages]));
const describe = (m) => m.map((x) => x.ruleId ?? ("null:" + x.message.slice(0, 40))).join(",") || "none";
for (const [file, messages] of byFile) {
    if (!/^(scripts|src|elsewhere|test)\//.test(file) && file !== "eslint.config.mjs") continue;
    const first = fs.existsSync(path.join(dir, file)) ? fs.readFileSync(path.join(dir, file), "utf8").split("\n")[0] : "";
    const m = /^\/\/ expect: (.+)$/.exec(first);
    const expected = m ? m[1].trim() : "no messages";
    let ok;
    if (expected === "no messages") ok = messages.length === 0;
    else if (expected === "unused-directive")
        ok = messages.some((x) => x.ruleId === null && /unused eslint-disable directive/i.test(x.message));
    else ok = messages.some((x) => x.ruleId === expected);
    if (ok) { pass++; console.log("ok   " + file + " (" + expected + ")"); }
    else { fail++; console.log("FAIL " + file + ": expected " + expected + ", got " + describe(messages)); }
}
const seen = new Set(byFile.keys());
const expectedFiles = process.argv.slice(2);
if (expectedFiles.length === 0) { fail++; console.log("FAIL no fixture files expected (fixture dirs missing?)"); }
for (const rel of expectedFiles) {
    if (!seen.has(rel)) { fail++; console.log("FAIL " + rel + ": fixture was never linted by ESLint"); }
}
console.log("#COUNTS " + pass + " " + fail);
' "$dir" "$@")"
    printf '%s\n' "$out" | grep -v '^#COUNTS'
    read -r p f < <(printf '%s\n' "$out" | sed -n 's/^#COUNTS //p')
    PASSES=$((PASSES + ${p:-0})); FAILS=$((FAILS + ${f:-0}))
}

# Expected-lint lists come from the SOURCE fixture dirs, so a missing/renamed dir fails loudly.
JS_EXPECT=(); TS_EXPECT=()
for f in "$FIX"/bad/*.js "$FIX"/good/*.js; do [ -f "$f" ] && JS_EXPECT+=("scripts/$(basename "$f")"); done
for d in bad good; do while IFS= read -r f; do JS_EXPECT+=("elsewhere/$f"); done < <(cd "$FIX/$d/elsewhere" 2>/dev/null && find . -type f | sed 's#^\./##'); done
while IFS= read -r f; do JS_EXPECT+=("test/$f"); done < <(cd "$FIX/good/test" 2>/dev/null && find . -type f | sed 's#^\./##')
for f in "$FIX"/ts/src/*.ts; do [ -f "$f" ] && TS_EXPECT+=("src/$(basename "$f")"); done
TYPED_EXPECT=(); COMMENTED_EXPECT=()
for f in "$FIX"/typed-js/scripts/*.js; do [ -f "$f" ] && TYPED_EXPECT+=("scripts/$(basename "$f")"); done
for f in "$FIX"/typed-js-commented/scripts/*.js; do [ -f "$f" ] && COMMENTED_EXPECT+=("scripts/$(basename "$f")"); done
for d in bad good good/test ts/src typed-js/scripts typed-js-commented/scripts; do
    ls "$FIX/$d" >/dev/null 2>&1 || { echo "FAIL fixture dir missing: $d"; FAILS=$((FAILS+1)); }
done

check "$TMP/js" "${JS_EXPECT[@]}"
check "$FIX/ts" "${TS_EXPECT[@]}"
check "$FIX/typed-js" "${TYPED_EXPECT[@]}"
check "$FIX/typed-js-commented" "${COMMENTED_EXPECT[@]}"

echo "PASS $PASSES"
if [ "$FAILS" -gt 0 ]; then echo "$FAILS failure(s)"; exit 1; fi
exit 0
