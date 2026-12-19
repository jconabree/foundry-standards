import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    CI_PATH,
    PIN_TOKEN,
    RULE_NAMES,
    SCOPED_RULES,
    SKILL_FILES,
    SYNCED,
    SYNC_COMMENT,
    SYNC_COMMENT_JS,
    expectedContent,
} from './lib/synced-files.mjs';

const { dirname, join, resolve } = nodePath;

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST_TOKENS = ['#{VERSION}#', '#{URL}#', '#{MANIFEST}#', '#{DOWNLOAD}#'];
const BARE_EXTENSIONS = /\.(?:js|ts|mjs|json|hbs|css|md|yml)$/;

const fail = (msg, hint) => (hint ? `${msg} — ${hint}` : msg);
const lineCount = (text) => text.split('\n').length - 1;

function readJson(path) {
    try {
        return JSON.parse(readFileSync(path, 'utf8'));
    } catch {
        return;
    }
}

function listFiles(dir) {
    return existsSync(dir)
        ? readdirSync(dir, { recursive: true, withFileTypes: true })
              .filter((e) => e.isFile())
              .map((e) => join(e.parentPath, e.name))
        : [];
}

function frontmatterProblems(lines) {
    if (lines[0] !== '---' || lines[1] !== 'paths:') return ["must start with '---' then 'paths:'"];
    const close = lines.indexOf('---', 2);
    if (close === -1) return ['frontmatter not closed'];
    const problems = [];
    if (close === 2) problems.push('frontmatter has no paths entries');
    if (lines.slice(2, close).some((l) => !/^ {2}- ".+"$/.test(l))) {
        problems.push('frontmatter has non \'  - "..."\' lines');
    }
    return problems;
}

function skillFrontmatterProblems(lines) {
    if (lines[0] !== '---') return ["must start with '---'"];
    const close = lines.indexOf('---', 1);
    if (close === -1) return ['frontmatter not closed'];
    const body = lines.slice(1, close);
    return ['name', 'description'].some((k) => body.every((l) => !l.startsWith(`${k}:`)))
        ? ['frontmatter needs name and description']
        : [];
}

function checkSyncComments(standardsDir, failures) {
    const first = 'sync comment must be the first line';
    for (const rel of [
        'tooling/eslint.config.mjs',
        'tooling/stylelint.config.mjs',
        'claude/hooks/lint-on-edit.mjs',
    ]) {
        const path = join(standardsDir, rel);
        if (existsSync(path) && readFileSync(path, 'utf8').split('\n', 1)[0] !== SYNC_COMMENT_JS) {
            failures.push(`${rel}: ${first}`);
        }
    }
    for (const file of SKILL_FILES) {
        const rel = `claude/skills/${file}`;
        const path = join(standardsDir, rel);
        if (!existsSync(path)) continue;
        const lines = readFileSync(path, 'utf8').split('\n');
        let commentLine = lines[0];
        if (file.endsWith('SKILL.md')) {
            const problems = skillFrontmatterProblems(lines);
            failures.push(...problems.map((p) => `${rel}: ${p}`));
            const close = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
            commentLine = close === -1 ? undefined : lines[close + 1];
        }
        if (commentLine !== SYNC_COMMENT) {
            failures.push(
                `${rel}: ${first}${file.endsWith('SKILL.md') ? ' (after frontmatter)' : ''}`,
            );
        }
    }
}

const PIN_RE = /uses:\s*([^\s@]+)@([0-9a-f]{40})\b/g;
const MANAGED_ACTIONS = ['actions/checkout', 'actions/setup-node', 'jconabree/foundry-standards'];
const FVTT_TYPES = '@league-of-foundry-developers/fvtt-types';
const VERIFY_PATH = '.github/workflows/verify.yml';

function pinsOf(text) {
    return text
        .matchAll(PIN_RE)
        .map((m) => [m[1], m[2]])
        .toArray();
}

function checkActionPins(standardsDir, failures) {
    const verify = join(standardsDir, VERIFY_PATH);
    if (!existsSync(verify)) {
        failures.push(`${VERIFY_PATH} missing`);
        return;
    }
    const expected = new Map(pinsOf(readFileSync(verify, 'utf8')));
    const others = [`tooling/${CI_PATH}`, '.github/workflows/check-consumer.yml'];
    for (const rel of others) {
        const path = join(standardsDir, rel);
        if (!existsSync(path)) continue;
        const pins = pinsOf(readFileSync(path, 'utf8'));
        for (const [action, sha] of pins) {
            if (expected.get(action) !== sha) {
                failures.push(
                    fail(
                        `${action} pin in ${rel} (${sha}) differs from ${VERIFY_PATH} (${expected.get(action) ?? 'none'})`,
                        `bump ${rel} to the same pin in the same PR`,
                    ),
                );
            }
        }
    }
}

function ignoresByEcosystem(text) {
    const result = {};
    for (const block of text.split(/^ {2}- (?=package-ecosystem:)/m).slice(1)) {
        const eco = /^package-ecosystem:\s*'?([\w-]+)'?/.exec(block)?.[1];
        const names = block
            .matchAll(/dependency-name:\s*'?([^'\s]+)'?/g)
            .map((m) => m[1])
            .toArray();
        if (eco) result[eco] = new Set(names);
    }
    return result;
}

function checkDependabot(standardsDir, versions, failures) {
    const rel = 'tooling/.github/dependabot.yml';
    const path = join(standardsDir, rel);
    if (!existsSync(path)) return;
    const ignores = ignoresByEcosystem(readFileSync(path, 'utf8'));
    if (versions) {
        const npm = ignores.npm ?? new Set();
        npm.delete(FVTT_TYPES);
        const keys = new Set(Object.keys(versions));
        const missing = [...keys].filter((k) => !npm.has(k));
        const extra = [...npm].filter((k) => !keys.has(k));
        if (missing.length > 0 || extra.length > 0) {
            failures.push(
                fail(
                    `${rel} npm ignore differs from versions.json (missing: ${missing.join(', ') || 'none'}; extra: ${extra.join(', ') || 'none'})`,
                    'keep the ignore list equal to the versions.json keys',
                ),
            );
        }
    }
    const actions = ignores['github-actions'] ?? new Set();
    const missing = MANAGED_ACTIONS.filter((a) => !actions.has(a));
    if (missing.length > 0) {
        failures.push(`${rel} github-actions ignore is missing: ${missing.join(', ')}`);
    }
}

// Orders [name, version] entries by name; used only to compare two lists consistently.
function byName([a], [b]) {
    if (a === b) return 0;
    return a < b ? -1 : 1;
}

export function checkStandards(standardsDir) {
    const failures = [];
    const versions = readJson(join(standardsDir, 'versions.json'));
    const pkg = readJson(join(standardsDir, 'package.json'));
    if (!versions) failures.push('versions.json is missing or not valid JSON');
    if (!pkg) failures.push('package.json is missing or not valid JSON');
    if (versions && pkg) {
        const a = JSON.stringify(Object.entries(pkg.devDependencies ?? {}).toSorted(byName));
        const b = JSON.stringify(Object.entries(versions).toSorted(byName));
        if (a !== b) {
            failures.push(
                fail(
                    'package.json devDependencies differ from versions.json',
                    'update versions.json and package.json together',
                ),
            );
        }
    }

    for (const rule of RULE_NAMES) {
        const rel = `claude/rules/${rule}.md`;
        const path = join(standardsDir, rel);
        if (!existsSync(path)) {
            failures.push(`${rel} missing`);
            continue;
        }
        const text = readFileSync(path, 'utf8');
        const lines = text.split('\n');
        if (lineCount(text) > 100) failures.push(`${rel} has ${lineCount(text)} lines (max 100)`);
        let commentLine = lines[0];
        if (SCOPED_RULES.includes(rule)) {
            const problems = frontmatterProblems(lines);
            failures.push(...problems.map((p) => `${rel}: ${p}`));
            const close = problems.length === 0 ? lines.indexOf('---', 2) : -1;
            commentLine = close === -1 ? undefined : lines[close + 1];
        } else if (lines[0] === '---') {
            failures.push(`${rel}: must not start with frontmatter`);
        }
        if (commentLine !== SYNC_COMMENT) {
            failures.push(
                `${rel}: sync comment must be the first line (after frontmatter in scoped rules)`,
            );
        }
    }

    const settings = join(standardsDir, 'claude/settings.json');
    if (!existsSync(settings)) failures.push('claude/settings.json missing');
    else if (!readJson(settings)) failures.push('claude/settings.json is not valid JSON');

    const ci = join(standardsDir, 'tooling', CI_PATH);
    if (!existsSync(ci)) failures.push(`tooling/${CI_PATH} missing`);
    else if (!readFileSync(ci, 'utf8').includes(PIN_TOKEN)) {
        failures.push(`tooling/${CI_PATH} does not contain ${PIN_TOKEN}`);
    }
    for (const pair of SYNCED) {
        if (!existsSync(join(standardsDir, pair.standards)))
            failures.push(`${pair.standards} missing`);
    }
    checkSyncComments(standardsDir, failures);
    checkActionPins(standardsDir, failures);
    checkDependabot(standardsDir, versions, failures);
    return failures;
}

function checkSyncedFiles(dir, standardsDir, sha, failures) {
    for (const pair of SYNCED) {
        const path = join(dir, pair.consumer);
        if (!existsSync(path)) {
            failures.push(fail(`${pair.consumer} missing`, 'run tools/sync'));
            continue;
        }
        // Without a valid pin the ci.yml comparison uses the unreplaced token, so it reports as differing.
        const expected = expectedContent(standardsDir, pair, sha ?? PIN_TOKEN.slice(1));
        if (!readFileSync(path).equals(expected)) {
            failures.push(
                fail(`${pair.consumer} differs from ${pair.standards}`, 'run tools/sync'),
            );
        }
    }
}

function readPin(dir, failures) {
    const path = join(dir, '.standards');
    if (!existsSync(path)) {
        failures.push(fail('.standards missing', 'run tools/sync'));
        return;
    }
    const text = readFileSync(path, 'utf8');
    if (!/^[0-9a-f]{40}\n$/.test(text)) {
        failures.push(
            fail('.standards is not a 40-hex commit sha plus trailing newline', 'run tools/sync'),
        );
        return;
    }
    return text.trim();
}

function checkVersions(dir, standardsDir, failures) {
    const pkg = readJson(join(dir, 'package.json'));
    const versions = readJson(join(standardsDir, 'versions.json'));
    if (!pkg || !versions) return;
    for (const [name, spec] of Object.entries(versions)) {
        const actual = pkg.devDependencies?.[name];
        if (actual !== undefined && actual !== spec) {
            failures.push(fail(`${name} ${actual} ≠ ${spec}`, `npm install -D ${name}@${spec}`));
        }
    }
}

function pathExists(dir, token) {
    if (/[*?[]/.test(token)) return false;
    if (existsSync(join(dir, token))) return true;
    if (token.includes('/')) return false;
    return ['src', 'scripts'].some((root) =>
        listFiles(join(dir, root)).some((f) => f.endsWith(`/${token}`)),
    );
}

function ignoredTopLevel(dir) {
    const file = join(dir, '.gitignore');
    if (!existsSync(file)) return new Set();
    const names = readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#') && !l.startsWith('!') && !l.includes('*'))
        .map((l) => l.replace(/^\//, '').replace(/\/$/, ''))
        .filter((l) => l && !l.includes('/'));
    return new Set(names);
}

const NON_PATH_PATTERNS = [
    /[ <{#]/,
    /^(?:http|foundry\.|game\.|~|@|\/json\/)/,
    /\.(?:com|org)\//,
    /[*?[]/,
];

function isCandidatePath(t) {
    const excluded =
        t === '' || t.startsWith('npm run') || NON_PATH_PATTERNS.some((re) => re.test(t));
    return !excluded && (t.includes('/') || BARE_EXTENSIONS.test(t));
}

function checkGuidance(dir, failures) {
    const path = join(dir, 'CLAUDE.md');
    if (!existsSync(path)) {
        failures.push('CLAUDE.md missing');
        return 0;
    }
    const text = readFileSync(path, 'utf8');
    const lines = lineCount(text);
    if (lines >= 200) failures.push(`CLAUDE.md has ${lines} lines (must be < 200)`);
    const ignored = ignoredTopLevel(dir);
    const spans = new Set(text.matchAll(/`([^`]*)`/g).map((m) => m[1]));
    for (const t of spans) {
        if (isCandidatePath(t) && !ignored.has(t.split('/', 1)[0]) && !pathExists(dir, t))
            failures.push(`CLAUDE.md references missing path: ${t}`);
    }
    const scripts = readJson(join(dir, 'package.json'))?.scripts;
    if (!scripts) return lines;
    const names = new Set(
        text.matchAll(/npm run ([\w:.-]+)/g).map((m) => m[1].replace(/[.:-]+$/, '')),
    );
    for (const name of names) {
        if (!Object.hasOwn(scripts, name))
            failures.push(`CLAUDE.md mentions 'npm run ${name}' not in package.json scripts`);
    }
    return lines;
}

function checkJson(dir, failures) {
    const langDirs = ['languages', 'src/languages'].map((d) => join(dir, d));
    const files = ['module.json', 'package.json'].map((f) => join(dir, f));
    for (const d of langDirs) {
        if (existsSync(d) && statSync(d).isDirectory()) {
            files.push(
                ...readdirSync(d)
                    .filter((f) => f.endsWith('.json'))
                    .map((f) => join(d, f)),
            );
        }
    }
    for (const f of files) {
        const rel = f.slice(dir.length + 1);
        if (!existsSync(f)) {
            if (rel === 'module.json') failures.push('module.json missing');
        } else if (readJson(f) === undefined) failures.push(`${rel} is not valid JSON`);
    }
    const manifest = join(dir, 'module.json');
    if (!existsSync(manifest)) return;
    const text = readFileSync(manifest, 'utf8');
    for (const tok of MANIFEST_TOKENS)
        if (!text.includes(tok)) failures.push(`module.json missing token ${tok}`);
}

export function checkConsumer(consumerDir, { standardsDir, standardsHead } = {}) {
    const dir = resolve(consumerDir);
    const failures = [];
    const warnings = [];
    const sha = readPin(dir, failures);
    checkSyncedFiles(dir, standardsDir, sha, failures);
    if (sha && standardsHead && sha !== standardsHead) {
        warnings.push(`pin ${sha} is not standards HEAD ${standardsHead} — run tools/sync`);
    }
    checkVersions(dir, standardsDir, failures);
    const claudeLines = checkGuidance(dir, failures);
    checkJson(dir, failures);
    let alwaysLoadedLines = claudeLines;
    const alwaysLoaded = RULE_NAMES.filter((r) => !SCOPED_RULES.includes(r));
    for (const rule of alwaysLoaded) {
        const p = join(dir, `.claude/rules/${rule}.md`);
        if (existsSync(p)) alwaysLoadedLines += lineCount(readFileSync(p, 'utf8'));
    }
    return { failures, warnings, alwaysLoadedLines };
}

function gitHead(dir) {
    try {
        return execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();
    } catch {
        return;
    }
}

const out = (line) => process.stdout.write(`${line}\n`);

const USAGE = 'usage: node tools/check.mjs <consumer-dir> [--standards <dir>] | --self\n';

function main(argv) {
    const args = argv.slice(2);
    const si = args.indexOf('--standards');
    if (si !== -1 && (args[si + 1] === undefined || args[si + 1].startsWith('--'))) {
        process.stderr.write(`--standards requires a directory\n${USAGE}`);
        return 2;
    }
    if (si !== -1 && args.includes('--self')) {
        process.stderr.write(`--self cannot be combined with --standards\n${USAGE}`);
        return 2;
    }
    const standardsDir = si === -1 ? ROOT : resolve(args[si + 1]);
    const rest = args.filter((_, i) => si === -1 || (i !== si && i !== si + 1));
    if (rest.includes('--self')) {
        const failures = checkStandards(ROOT);
        for (const f of failures) out(`FAIL: ${f}`);
        if (failures.length === 0) out('OK standards self-check');
        return failures.length === 0 ? 0 : 1;
    }
    if (rest.length !== 1) {
        process.stderr.write(USAGE);
        return 2;
    }
    const result = checkConsumer(rest[0], { standardsDir, standardsHead: gitHead(standardsDir) });
    for (const f of result.failures) out(`FAIL: ${f}`);
    for (const w of result.warnings) out(`WARN: ${w}`);
    out(`always-loaded lines: ${result.alwaysLoadedLines}`);
    const n = result.failures.length;
    out(n === 0 ? `OK ${resolve(rest[0])}` : `${n} failure(s)`);
    return result.failures.length === 0 ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    // eslint-disable-next-line unicorn/no-top-level-side-effects -- entry-point guard: run main() only when executed directly
    process.exitCode = main(process.argv);
}
