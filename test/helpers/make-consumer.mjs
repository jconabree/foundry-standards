import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import nodePath from 'node:path';
import { SYNCED, expectedContent } from '../../tools/lib/synced-files.mjs';

const { dirname, join } = nodePath;

const TS_PACKAGES = new Set(['typescript', 'typescript-eslint']);

// Builds a temp dir that is a valid, clean consumer. overrides: relative path -> content, or null to delete.
export function makeConsumer(standardsDir, sha, overrides = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'consumer-'));
    const versions = JSON.parse(readFileSync(join(standardsDir, 'versions.json'), 'utf8'));
    const devDependencies = Object.fromEntries(
        Object.entries(versions).filter(([k]) => !TS_PACKAGES.has(k)),
    );
    const files = new Map();
    for (const pair of SYNCED) files.set(pair.consumer, expectedContent(standardsDir, pair, sha));
    files.set('.standards', `${sha}\n`);
    files.set('CLAUDE.md', '# Module\n\nRun `npm run lint`. See `module.json`.\n');
    files.set(
        'package.json',
        JSON.stringify({ name: 'm', scripts: { lint: 'eslint .' }, devDependencies }, null, 2),
    );
    files.set(
        'module.json',
        '{"version":"#{VERSION}#","url":"#{URL}#","manifest":"#{MANIFEST}#","download":"#{DOWNLOAD}#"}',
    );
    files.set('languages/en.json', '{}');
    for (const [rel, content] of Object.entries(overrides)) {
        if (content === null) files.delete(rel);
        else files.set(rel, content);
    }
    for (const [rel, content] of files) {
        mkdirSync(dirname(join(dir, rel)), { recursive: true });
        writeFileSync(join(dir, rel), content);
    }
    return dir;
}

export function removeDir(dir) {
    rmSync(dir, { recursive: true, force: true });
}
