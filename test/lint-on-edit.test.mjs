import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
    chmodSync,
    cpSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import nodePath from 'node:path';
import { after, describe, it } from 'node:test';

const { dirname, join, resolve } = nodePath;

const STANDARDS = resolve(import.meta.dirname, '..');
const HOOK = join(STANDARDS, 'claude/hooks/lint-on-edit.mjs');
const dirs = [];

function fixture({ modules = 'symlink' } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'hook-'));
    dirs.push(dir);
    writeFileSync(join(dir, 'package.json'), '{ "type": "module" }\n');
    writeFileSync(join(dir, 'module.json'), '{ "id": "fixture-mod" }\n');
    for (const f of [
        'eslint.config.mjs',
        'stylelint.config.mjs',
        '.prettierrc.json',
        '.prettierignore',
    ]) {
        cpSync(join(STANDARDS, 'tooling', f), join(dir, f));
    }
    if (modules === 'symlink') {
        symlinkSync(join(STANDARDS, 'node_modules'), join(dir, 'node_modules'));
    } else if (modules === 'stub') {
        const bin = join(dir, 'node_modules/.bin');
        mkdirSync(bin, { recursive: true });
        symlinkSync(join(STANDARDS, 'node_modules/.bin/prettier'), join(bin, 'prettier'));
        writeFileSync(join(bin, 'eslint'), '#!/bin/sh\necho boom >&2\nexit 2\n');
        chmodSync(join(bin, 'eslint'), 0o755);
        symlinkSync(
            join(STANDARDS, 'node_modules/prettier-plugin-packagejson'),
            join(dir, 'node_modules/prettier-plugin-packagejson'),
        );
    }
    mkdirSync(join(dir, '.claude/hooks'), { recursive: true });
    cpSync(HOOK, join(dir, '.claude/hooks/lint-on-edit.mjs'));
    return dir;
}

function write(dir, rel, text) {
    const file = join(dir, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    return file;
}

function runHook(dir, input, env) {
    const stdin = typeof input === 'string' ? input : JSON.stringify(input);
    const r = spawnSync('node', [join(dir, '.claude/hooks/lint-on-edit.mjs')], {
        cwd: dir,
        input: stdin,
        encoding: 'utf8',
        env: {
            ...process.env,
            CLAUDE_PROJECT_DIR: undefined,
            ...(env ?? { CLAUDE_PROJECT_DIR: dir }),
        },
    });
    return { code: r.status, stderr: r.stderr };
}
const edit = (file) => ({ tool_name: 'Edit', tool_input: { file_path: file } });

after(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe('lint-on-edit', () => {
    it('starts with the sync comment', () => {
        assert.equal(
            readFileSync(HOOK, 'utf8').split('\n', 1)[0],
            '// Managed by jconabree/foundry-standards. Edit there, then run tools/sync. Do not edit this copy.',
        );
    });

    it('formatting-only issue is fixed', () => {
        const dir = fixture();
        const file = write(dir, 'scripts/a.js', 'const a  =  1;\nexport default a;\n');
        const r = runHook(dir, edit(file));
        assert.equal(r.code, 0, r.stderr);
        assert.equal(r.stderr, '');
        assert.equal(readFileSync(file, 'utf8'), 'const a = 1;\nexport default a;\n');
    });

    it('remaining eslint error reported', () => {
        const dir = fixture();
        const file = write(dir, 'scripts/b.js', 'console.log(1);\n');
        const r = runHook(dir, edit(file));
        assert.equal(r.code, 2, r.stderr);
        assert.match(r.stderr, /^scripts\/b\.js:1:1 no-console /mu);
    });

    it('syntax error is reported', () => {
        const dir = fixture();
        const file = write(dir, 'scripts/c.js', 'const = ;\n');
        const r = runHook(dir, edit(file));
        assert.equal(r.code, 2, r.stderr);
        assert.match(r.stderr, /^scripts\/c\.js:\d+:\d+ /mu);
    });

    it('un-namespaced css class reported', () => {
        const dir = fixture();
        const file = write(dir, 'styles/x.css', '.button { color: red; }\n');
        const r = runHook(dir, edit(file));
        assert.equal(r.code, 2, r.stderr);
        assert.match(r.stderr, /^styles\/x\.css:1:1 selector-class-pattern /mu);
    });

    it('invalid json reported', () => {
        const dir = fixture();
        const file = write(dir, 'data.json', '{ "a": }\n');
        const r = runHook(dir, edit(file));
        assert.equal(r.code, 2, r.stderr);
        assert.match(r.stderr, /^data\.json:\d+:\d+ \S+ /u);
    });

    it('json with a comment is reported', () => {
        const dir = fixture();
        const file = write(dir, 'module.json', '{ "id": "x" // c\n}\n');
        const r = runHook(dir, edit(file));
        assert.equal(r.code, 2, r.stderr);
        assert.match(r.stderr, /^module\.json:\d+:\d+ json /mu);
    });

    it('tsconfig json comments are allowed', () => {
        const dir = fixture();
        const file = write(dir, 'tsconfig.json', '{\n  // comment\n  "compilerOptions": {}\n}\n');
        const r = runHook(dir, edit(file));
        assert.equal(r.code, 0, r.stderr);
        assert.equal(r.stderr, '');
    });

    it('skipped paths', () => {
        const dir = fixture();
        const text = 'const a  =  1;\n';
        const files = ['dist/x.js', 'node_modules/x.js', '.git/x.js', 'notes.txt'].map((rel) =>
            write(dir, rel, text),
        );
        const outside = join(tmpdir(), `hook-outside-${process.pid}.js`);
        writeFileSync(outside, text);
        files.push(outside);
        try {
            for (const file of files) {
                const r = runHook(dir, edit(file));
                assert.equal(r.code, 0, `${file}: ${r.stderr}`);
                assert.equal(r.stderr, '');
                assert.equal(readFileSync(file, 'utf8'), text);
            }
        } finally {
            rmSync(outside, { force: true });
        }
    });

    it('node_modules missing', () => {
        const dir = fixture({ modules: 'none' });
        const file = write(dir, 'scripts/a.js', 'const a = 1;\n');
        const r = runHook(dir, edit(file));
        assert.equal(r.code, 0);
        assert.equal(r.stderr, 'lint-on-edit: node_modules missing; run npm ci\n');
    });

    it('tool crash is non-blocking', () => {
        const dir = fixture({ modules: 'stub' });
        const file = write(dir, 'scripts/a.js', 'const a = 1;\n');
        const r = runHook(dir, edit(file));
        assert.equal(r.code, 0, r.stderr);
        const lines = r.stderr.trimEnd().split('\n');
        assert.equal(lines.length, 1, r.stderr);
        assert.match(lines[0], /eslint/u);
    });

    it('over 20 problems truncated', () => {
        const dir = fixture();
        const file = write(dir, 'scripts/d.js', 'console.log(1);\n'.repeat(25));
        const r = runHook(dir, edit(file));
        assert.equal(r.code, 2, r.stderr);
        const lines = r.stderr.trimEnd().split('\n');
        assert.equal(lines.length, 21, r.stderr);
        assert.equal(lines.at(-1), '… 5 more');
    });

    it('bad input is ignored', () => {
        const dir = fixture();
        const gone = join(dir, 'scripts/gone.js');
        for (const input of ['not json', '{}', edit(gone)]) {
            const r = runHook(dir, input);
            assert.equal(r.code, 0, r.stderr);
            assert.equal(r.stderr, '');
        }
        assert.equal(existsSync(gone), false);
    });

    it('relative path and unset env', () => {
        const dir = fixture();
        write(dir, 'scripts/b.js', 'console.log(1);\n');
        const r = runHook(dir, edit('scripts/b.js'), {});
        assert.equal(r.code, 2, r.stderr);
        assert.match(r.stderr, /^scripts\/b\.js:1:1 no-console /mu);
        const outside = runHook(dir, edit('../outside.js'), {});
        assert.equal(outside.code, 0);
        assert.equal(outside.stderr, '');
    });
});
