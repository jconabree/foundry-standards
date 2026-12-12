import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { checkConsumer, checkStandards } from '../tools/check.mjs';
import { makeConsumer, removeDir } from './helpers/make-consumer.mjs';

const STANDARDS = resolve(import.meta.dirname, '..');
const SHA = 'a'.repeat(40);
const OTHER_SHA = 'b'.repeat(40);
const dirs = [];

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
    for (const p of ['claude', 'tooling', 'package.json', 'versions.json']) {
        cpSync(join(STANDARDS, p), join(dir, p), { recursive: true });
    }
    return dir;
}

after(() => dirs.forEach(removeDir));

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
            '.github/workflows/ci.yml': ci.replaceAll('@STANDARDS_SHA', `@${OTHER_SHA}`),
        });
        assert.match(r.failures.join('\n'), /ci\.yml differs/);
    });

    it('reports ci pin, .standards and files disagreeing as separate failures', () => {
        const ci = readFileSync(join(STANDARDS, 'tooling/.github/workflows/ci.yml'), 'utf8');
        const rule = readFileSync(join(STANDARDS, 'claude/rules/security.md'), 'utf8');
        const r = run({
            '.standards': `${OTHER_SHA}\n`,
            '.claude/rules/security.md': `${rule}x`,
            '.github/workflows/ci.yml': ci.replaceAll('@STANDARDS_SHA', `@${SHA}`),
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
        const r = run({ 'package.json': pkg({ eslint: '10.15.0' }) });
        const f = r.failures.find((x) => /eslint 10\.15\.0 ≠ 10\.16\.0/.test(x));
        assert.ok(f);
        assert.match(f, /npm install -D eslint@10\.16\.0/);
    });

    it('checks typescript only when listed', () => {
        assert.ok(!run({}).failures.some((f) => /typescript/.test(f)));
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

    it('skips non-path backticks', () => {
        const md =
            'x `/json/list` `a b.ts` `npm run lint` `https://x.io/a.js` `src/*.js` `<a>.js` `{a}.js`\n';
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
