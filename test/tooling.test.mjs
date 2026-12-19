import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
    cpSync,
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
import { pathToFileURL } from 'node:url';

const { join, resolve } = nodePath;

const STANDARDS = resolve(import.meta.dirname, '..');
const BIN = join(STANDARDS, 'node_modules/.bin');
const FIXTURES = join(STANDARDS, 'test/style-fixtures');
const dirs = [];

function project({ fixtures = true, moduleJson = true } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'tooling-'));
    dirs.push(dir);
    symlinkSync(join(STANDARDS, 'node_modules'), join(dir, 'node_modules'));
    for (const f of ['stylelint.config.mjs', '.prettierrc.json', '.prettierignore']) {
        cpSync(join(STANDARDS, 'tooling', f), join(dir, f));
    }
    if (fixtures) cpSync(FIXTURES, dir, { recursive: true });
    else if (moduleJson) writeFileSync(join(dir, 'module.json'), '{ "id": "fixture-mod" }\n');
    return dir;
}
const run = (dir, bin, args) => spawnSync(join(BIN, bin), args, { cwd: dir, encoding: 'utf8' });
const output = (r) => `${r.stdout}${r.stderr}`;

after(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

// The config reads module.json beside itself, so import it from a prepared copy.
const { classPattern } = await import(pathToFileURL(join(project(), 'stylelint.config.mjs')).href);

describe('classPattern', () => {
    const pattern = classPattern('foundry-getting-lost');
    for (const name of ['fgl-button', 'foundry-getting-lost-x', 'active', 'window-content']) {
        it(`matches ${name}`, () => assert.match(name, pattern));
    }
    for (const name of ['button', 'vertical', 'fglbutton']) {
        it(`rejects ${name}`, () => assert.doesNotMatch(name, pattern));
    }
});

describe('stylelint', () => {
    it('flags un-namespaced class', () => {
        const r = run(project(), 'stylelint', ['styles/bad.css']);
        assert.equal(r.status, 2, output(r));
        assert.match(output(r), /selector-class-pattern/u);
    });

    it('passes namespaced class', () => {
        const r = run(project(), 'stylelint', ['styles/good.css']);
        assert.equal(r.status, 0, output(r));
    });

    it('no css files passes', () => {
        const r = run(project({ fixtures: false }), 'stylelint', [
            'styles/**/*.css',
            'src/**/*.css',
            '--allow-empty-input',
        ]);
        assert.equal(r.status, 0, output(r));
    });

    it('missing module.json fails loudly', () => {
        const dir = project({ fixtures: false, moduleJson: false });
        mkdirSync(join(dir, 'styles'));
        writeFileSync(join(dir, 'styles/a.css'), '.fm-a {\n    color: red;\n}\n');
        const r = run(dir, 'stylelint', ['styles/a.css']);
        assert.notEqual(r.status, 0);
        assert.match(output(r), /stylelint\.config\.mjs: module\.json/u);
    });
});

describe('prettier', () => {
    it('formats hbs with glimmer', () => {
        const dir = project();
        assert.equal(run(dir, 'prettier', ['--check', 'templates/formatted.hbs']).status, 0);
        assert.equal(run(dir, 'prettier', ['--check', 'templates/unformatted.hbs']).status, 1);
        assert.equal(run(dir, 'prettier', ['--write', 'templates/unformatted.hbs']).status, 0);
        assert.equal(
            readFileSync(join(dir, 'templates/unformatted.hbs'), 'utf8'),
            readFileSync(join(dir, 'templates/formatted.hbs'), 'utf8'),
        );
    });

    it('sorts package.json', () => {
        const dir = project({ fixtures: false });
        writeFileSync(
            join(dir, 'package.json'),
            JSON.stringify({ scripts: { a: 'b' }, name: 'x' }),
        );
        const r = run(dir, 'prettier', ['--write', 'package.json']);
        assert.equal(r.status, 0, output(r));
        const text = readFileSync(join(dir, 'package.json'), 'utf8');
        const keys = Object.keys(JSON.parse(text));
        assert.ok(keys.indexOf('name') < keys.indexOf('scripts'), keys.join(','));
    });
});
