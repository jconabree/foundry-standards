import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import nodePath from 'node:path';
import { after, describe, it } from 'node:test';
import { checkConsumer, checkStandards } from '../tools/check.mjs';
import { makeConsumer, removeDir } from './helpers/make-consumer.mjs';

const { join, resolve } = nodePath;

const STANDARDS = resolve(import.meta.dirname, '..');
const SHA = 'a'.repeat(40);
const OTHER_SHA = 'b'.repeat(40);
const dirs = [];
const execHead = () =>
    spawnSync('git', ['-C', STANDARDS, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();

function consumer(overrides) {
    const dir = makeConsumer(STANDARDS, SHA, overrides);
    dirs.push(dir);
    return dir;
}
const run = (overrides, opts = {}) =>
    checkConsumer(consumer(overrides), { standardsDir: STANDARDS, ...opts });
const pkg = (devDependencies) => JSON.stringify({ scripts: { lint: 'x' }, devDependencies });

function standardsCopy() {
    const dir = mkdtempSync(join(tmpdir(), 'standards-'));
    dirs.push(dir);
    for (const p of ['claude', 'tooling', '.github', 'package.json', 'versions.json']) {
        cpSync(join(STANDARDS, p), join(dir, p), { recursive: true });
    }
    return dir;
}

after(() => {
    for (const dir of dirs) removeDir(dir);
});

describe('checkConsumer', () => {
    it('clean consumer has no failures', () => {
        const r = run({});
        assert.deepEqual(r.failures, []);
        assert.deepEqual(r.warnings, []);
    });

    it('reports always-loaded lines', () => {
        assert.ok(run({}).alwaysLoadedLines > 0);
    });

    it('flags a drifted rule file', () => {
        const rule = readFileSync(join(STANDARDS, 'claude/rules/security.md'), 'utf8');
        const r = run({ '.claude/rules/security.md': `${rule}\nextra\n` });
        assert.match(r.failures.join('\n'), /\.claude\/rules\/security\.md differs/);
    });

    it('flags a missing synced file', () => {
        const r = run({ 'eslint.config.mjs': null });
        assert.match(r.failures.join('\n'), /eslint\.config\.mjs missing/);
    });

    it('flags ci.yml pinned to another sha', () => {
        const ci = readFileSync(join(STANDARDS, 'tooling/.github/workflows/ci.yml'), 'utf8');
        const r = run({
            '.github/workflows/ci.yml': ci.replaceAll('@STANDARDS_SHA', () => `@${OTHER_SHA}`),
        });
        assert.match(r.failures.join('\n'), /ci\.yml differs/);
    });

    it('reports ci pin, .standards and files disagreeing as separate failures', () => {
        const ci = readFileSync(join(STANDARDS, 'tooling/.github/workflows/ci.yml'), 'utf8');
        const rule = readFileSync(join(STANDARDS, 'claude/rules/security.md'), 'utf8');
        const r = run({
            '.standards': `${OTHER_SHA}\n`,
            '.claude/rules/security.md': `${rule}x`,
            '.github/workflows/ci.yml': ci.replaceAll('@STANDARDS_SHA', () => `@${SHA}`),
        });
        assert.ok(r.failures.some((f) => /ci\.yml differs/.test(f)));
        assert.ok(r.failures.some((f) => /security\.md differs/.test(f)));
        assert.ok(r.failures.length >= 2);
    });

    it('flags a missing .standards', () => {
        assert.match(run({ '.standards': null }).failures.join('\n'), /\.standards missing/);
    });

    it('flags a malformed .standards', () => {
        assert.match(run({ '.standards': 'abc\n' }).failures.join('\n'), /not a 40-hex commit/);
    });

    it('flags .standards without trailing newline', () => {
        assert.match(run({ '.standards': SHA }).failures.join('\n'), /not a 40-hex commit/);
    });

    it('flags a wrong eslint version with an install hint', () => {
        const { eslint } = JSON.parse(readFileSync(join(STANDARDS, 'versions.json'), 'utf8'));
        const r = run({ 'package.json': pkg({ eslint: '10.15.0' }) });
        const f = r.failures.find((x) => x.includes(`eslint 10.15.0 ≠ ${eslint}`));
        assert.ok(f);
        assert.ok(f.includes(`npm install -D eslint@${eslint}`));
    });

    it('checks typescript only when listed', () => {
        assert.ok(run({}).failures.every((f) => !/typescript/.test(f)));
        const r = run({ 'package.json': pkg({ typescript: '6.0.3' }) });
        assert.match(r.failures.join('\n'), /typescript 6\.0\.3 ≠ ~6\.0\.3/);
    });

    it('accepts a file under src/scripts mentioned by bare name', () => {
        const r = run({
            'CLAUDE.md': 'See `writer.ts`.\n',
            'src/scripts/writer.ts': '',
        });
        assert.deepEqual(r.failures, []);
    });

    it('flags a truly missing path', () => {
        const r = run({ 'CLAUDE.md': 'See `gone.ts`.\n' });
        assert.match(r.failures.join('\n'), /references missing path: gone\.ts/);
    });

    it('skips paths under a gitignored top-level directory', () => {
        const r = run({
            'CLAUDE.md': 'Built to `dist/scripts/module.js` and `dist/`.\n',
            '.gitignore': '# build\n/dist\n',
        });
        assert.deepEqual(r.failures, []);
        const r2 = run({
            'CLAUDE.md': 'Built to `dist/scripts/module.js`.\n',
            '.gitignore': 'dist/\n',
        });
        assert.deepEqual(r2.failures, []);
    });

    it('flags an ignored-dir path when .gitignore lacks the entry', () => {
        const r = run({ 'CLAUDE.md': 'Built to `dist/scripts/module.js`.\n' });
        assert.match(r.failures.join('\n'), /references missing path: dist\/scripts\/module\.js/);
    });

    it('still flags a missing path outside the ignored directories', () => {
        const r = run({ 'CLAUDE.md': 'See `src/gone.ts`.\n', '.gitignore': 'dist/\n' });
        assert.match(r.failures.join('\n'), /references missing path: src\/gone\.ts/);
    });

    it('skips non-path backticks', () => {
        const md =
            'x `/json/list` `a b.ts` `npm run lint` `https://x.io/a.js` `src/*.js` `<a>.js` `{a}.js`\n';
        assert.deepEqual(run({ 'CLAUDE.md': md }).failures, []);
    });

    it('skips backticks with ? or [ glob characters', () => {
        const md = 'x `src/a?.js` `src/[ab].js` `lang/en?.json`\n';
        assert.deepEqual(run({ 'CLAUDE.md': md }).failures, []);
    });

    it('flags an unknown npm script', () => {
        assert.match(
            run({ 'CLAUDE.md': 'Run `npm run nope`.\n' }).failures.join('\n'),
            /npm run nope/,
        );
    });

    it('flags CLAUDE.md of 200 lines or more and a missing one', () => {
        assert.match(
            run({ 'CLAUDE.md': 'x\n'.repeat(200) }).failures.join('\n'),
            /CLAUDE\.md has 200 lines/,
        );
        assert.match(run({ 'CLAUDE.md': null }).failures.join('\n'), /CLAUDE\.md missing/);
    });

    it('flags invalid JSON and missing manifest tokens', () => {
        assert.match(
            run({ 'languages/en.json': '{' }).failures.join('\n'),
            /languages\/en\.json is not valid JSON/,
        );
        assert.match(
            run({ 'module.json': '{}' }).failures.join('\n'),
            /module\.json missing token #\{VERSION\}#/,
        );
    });

    it('warns when the pin is not standards HEAD', () => {
        const r = run({}, { standardsHead: OTHER_SHA });
        assert.deepEqual(r.failures, []);
        assert.match(
            r.warnings.join('\n'),
            new RegExp(`pin ${SHA} is not standards HEAD ${OTHER_SHA} — run tools/sync`),
        );
    });
});

describe('checkStandards', () => {
    it('passes on the real repo', () => {
        assert.deepEqual(checkStandards(STANDARDS), []);
    });

    it('flags bad scoped frontmatter', () => {
        const dir = standardsCopy();
        writeFileSync(
            join(dir, 'claude/rules/release-manifest.md'),
            '---\npaths:\n  - bad\n---\nx\n',
        );
        assert.match(checkStandards(dir).join('\n'), /frontmatter/);
    });

    it('flags a rule without the sync comment or over 100 lines', () => {
        const dir = standardsCopy();
        writeFileSync(join(dir, 'claude/rules/security.md'), 'x\n'.repeat(101));
        const f = checkStandards(dir).join('\n');
        assert.match(f, /security\.md.*sync comment/);
        assert.match(f, /security\.md has 101 lines/);
    });

    it('flags SKILL.md without name or description', () => {
        const dir = standardsCopy();
        const file = join(dir, 'claude/skills/release-prep/SKILL.md');
        const text = readFileSync(file, 'utf8').replace(/^description:.*\n/m, '');
        writeFileSync(file, text);
        assert.match(
            checkStandards(dir).join('\n'),
            /release-prep\/SKILL\.md: frontmatter needs name and description/,
        );
    });

    for (const [rel, re] of [
        [
            'claude/hooks/lint-on-edit.mjs',
            /claude\/hooks\/lint-on-edit\.mjs: sync comment must be the first line/,
        ],
        [
            'tooling/stylelint.config.mjs',
            /tooling\/stylelint\.config\.mjs: sync comment must be the first line/,
        ],
        [
            'claude/skills/foundry-review/reference.md',
            /reference\.md: sync comment must be the first line/,
        ],
        [
            'claude/skills/foundry-review/SKILL.md',
            /foundry-review\/SKILL\.md: sync comment must be the first line/,
        ],
    ]) {
        it(`flags synced file without its sync comment: ${rel}`, () => {
            const dir = standardsCopy();
            const file = join(dir, rel);
            const text = readFileSync(file, 'utf8');
            writeFileSync(file, text.replace(/^.*Managed by jconabree.*\n/m, ''));
            assert.match(checkStandards(dir).join('\n'), re);
        });
    }

    it('flags a missing synced skill in a consumer', () => {
        const r = run({ '.claude/skills/foundry-review/reference.md': null });
        assert.match(r.failures.join('\n'), /reference\.md missing/);
    });

    it('flags package.json out of step with versions.json', () => {
        const dir = standardsCopy();
        const p = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
        p.devDependencies.eslint = '10.99.0';
        writeFileSync(join(dir, 'package.json'), JSON.stringify(p));
        assert.match(checkStandards(dir).join('\n'), /versions\.json/);
    });

    it('flags unparsable settings.json and ci.yml without the pin token', () => {
        const dir = standardsCopy();
        writeFileSync(join(dir, 'claude/settings.json'), '{');
        writeFileSync(join(dir, 'tooling/.github/workflows/ci.yml'), 'name: CI\n');
        const f = checkStandards(dir).join('\n');
        assert.match(f, /settings\.json is not valid JSON/);
        assert.match(f, /@STANDARDS_SHA/);
    });
});

const edit = (dir, rel, fn) => {
    const p = join(dir, rel);
    writeFileSync(p, fn(readFileSync(p, 'utf8')));
};

describe('checkStandards action pins and ignores', () => {
    const ciPath = 'tooling/.github/workflows/ci.yml';

    it('flags ci.yml pin differing from verify.yml', () => {
        const dir = standardsCopy();
        edit(dir, ciPath, (t) =>
            t.replaceAll(
                /actions\/checkout@[0-9a-f]{40}/g,
                () => `actions/checkout@${'e'.repeat(40)}`,
            ),
        );
        assert.match(
            checkStandards(dir).join('\n'),
            /actions\/checkout pin in tooling\/\.github\/workflows\/ci\.yml/,
        );
    });

    it('flags check-consumer.yml pin differing from verify.yml', () => {
        const dir = standardsCopy();
        edit(dir, '.github/workflows/check-consumer.yml', (t) =>
            t.replaceAll(
                /actions\/setup-node@[0-9a-f]{40}/g,
                () => `actions/setup-node@${'e'.repeat(40)}`,
            ),
        );
        assert.match(
            checkStandards(dir).join('\n'),
            /actions\/setup-node pin in \.github\/workflows\/check-consumer\.yml/,
        );
    });

    it('flags dependabot npm ignore list differing from versions.json', () => {
        const dir = standardsCopy();
        edit(dir, 'tooling/.github/dependabot.yml', (t) =>
            t.replace("      - dependency-name: 'globals'\n", ''),
        );
        assert.match(checkStandards(dir).join('\n'), /dependabot\.yml npm ignore.*globals/);
    });

    it('flags missing github-actions ignore', () => {
        const dir = standardsCopy();
        edit(dir, 'tooling/.github/dependabot.yml', (t) =>
            t.replace("      - dependency-name: 'actions/setup-node'\n", ''),
        );
        assert.match(checkStandards(dir).join('\n'), /github-actions ignore.*actions\/setup-node/);
    });
});

const cli = (dir) =>
    spawnSync('node', [join(STANDARDS, 'tools/check.mjs'), dir, '--standards', STANDARDS], {
        encoding: 'utf8',
    });

describe('check CLI summary line', () => {
    it('prints OK <dir> after the always-loaded line when clean', () => {
        const dir = makeConsumer(STANDARDS, execHead());
        dirs.push(dir);
        const r = cli(dir);
        const lines = r.stdout.trim().split('\n');
        assert.match(lines.at(-2), /^always-loaded lines: \d+$/);
        assert.equal(lines.at(-1), `OK ${dir}`);
        assert.equal(r.status, 0);
    });

    it('prints N failure(s) when failing', () => {
        const dir = consumer({ 'eslint.config.mjs': null, '.standards': null });
        const r = cli(dir);
        assert.match(r.stdout.trim().split('\n').at(-1), /^\d+ failure\(s\)$/);
        assert.equal(r.status, 1);
    });
});

const cliArgs = (...args) =>
    spawnSync('node', [join(STANDARDS, 'tools/check.mjs'), ...args], { encoding: 'utf8' });

describe('check CLI usage errors', () => {
    it('--standards without a value -> usage error, exit 2', () => {
        const r = cliArgs('somedir', '--standards');
        assert.equal(r.status, 2);
        assert.match(r.stderr, /usage/);
    });

    it('--standards followed by another flag -> usage error, exit 2', () => {
        const r = cliArgs('--standards', '--self');
        assert.equal(r.status, 2);
        assert.match(r.stderr, /usage/);
    });

    it('--self combined with --standards -> usage error, exit 2', () => {
        const r = cliArgs('--self', '--standards', STANDARDS);
        assert.equal(r.status, 2);
        assert.match(r.stderr, /usage/);
    });
});
