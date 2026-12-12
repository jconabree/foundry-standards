#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkConsumer } from './check.mjs';
import { SYNCED, expectedContent } from './lib/synced-files.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TRAILER = 'Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>';
const ATTRIBUTION = '🤖 Generated with [Claude Code](https://claude.com/claude-code)';
const STANDARDS_URL = 'https://github.com/jconabree/foundry-standards';

export function execRunner(cmd, args, { cwd, input } = {}) {
    return new Promise((done) => {
        const child = execFile(cmd, args, { cwd, encoding: 'utf8' }, (err, stdout, stderr) => {
            const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
            done({ code, stdout, stderr: err && !stderr ? err.message : stderr });
        });
        child.stdin.end(input);
    });
}

async function must(run, cmd, args, opts) {
    const r = await run(cmd, args, opts);
    if (r.code !== 0) {
        throw new Error(`${cmd} ${args.join(' ')} failed: ${r.stderr.trim() || r.code}`);
    }
    return r.stdout;
}

async function preflight(run, standardsDir) {
    const cwd = standardsDir;
    if ((await must(run, 'git', ['status', '--porcelain'], { cwd })).trim() !== '') {
        throw new Error('standards checkout has uncommitted changes; commit or stash first');
    }
    const contains = await must(run, 'git', ['branch', '-r', '--contains', 'HEAD'], { cwd });
    if (!contains.split('\n').some((l) => l.trim() === 'origin/main')) {
        throw new Error('standards HEAD is not pushed to origin/main; push before syncing');
    }
    return (await must(run, 'git', ['rev-parse', 'HEAD'], { cwd })).trim();
}

function selectConsumers(consumers, names) {
    if (!names?.length) return consumers;
    const unknown = names.filter(
        (n) => !consumers.some((c) => c.dir === n || c.repo === n || c.repo.endsWith(`/${n}`)),
    );
    if (unknown.length) throw new Error(`unknown repo: ${unknown.join(', ')}`);
    return consumers.filter((c) => names.some((n) => c.dir === n || c.repo === n));
}

function readOldPin(dir) {
    try {
        const text = readFileSync(join(dir, '.standards'), 'utf8');
        return /^[0-9a-f]{40}\n$/.test(text) ? text.trim() : undefined;
    } catch {
        return undefined;
    }
}

function writeSynced(dir, standardsDir, sha) {
    const paths = ['.standards'];
    writeFileSync(join(dir, '.standards'), `${sha}\n`);
    for (const pair of SYNCED) {
        const target = join(dir, pair.consumer);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, expectedContent(standardsDir, pair, sha));
        paths.push(pair.consumer);
    }
    return paths;
}

function prBody({ files, oldPin, sha, mismatches }) {
    const link = oldPin
        ? `${STANDARDS_URL}/compare/${oldPin}...${sha}`
        : `${STANDARDS_URL}/commit/${sha}`;
    const lines = ['Syncs shared standards files.', '', '## Changed files', ''];
    lines.push(...files.map((f) => `- \`${f}\``), '', `Standards changes: ${link}`);
    if (mismatches.length) {
        lines.push('', '## Version mismatches (fix separately)', '');
        lines.push(...mismatches.map((m) => `- ${m}`));
    }
    return [...lines, '', ATTRIBUTION].join('\n');
}

// Stages synced paths, returns the staged diff vs base. git is a function: (...args) => run('git', ...)
async function stage(git, paths, base) {
    await git(['add', '--', ...paths]);
    const stat = (await git(['diff', '--cached', '--stat', base])).trim();
    const files = (await git(['diff', '--cached', '--name-only', base]))
        .split('\n')
        .filter(Boolean);
    return { stat, files };
}

async function commitIfNeeded(git, shortSha) {
    if ((await git(['status', '--porcelain'])).trim() === '') return;
    await git(['commit', '-m', `Sync standards to ${shortSha}\n\n${TRAILER}`]);
}

async function syncRemote(ctx, consumer) {
    const { run, standardsDir, sha, branch, shortSha, dryRun, root } = ctx;
    const cwd = join(root, consumer.dir);
    const git = (args) => must(run, 'git', args, { cwd });
    await must(run, 'gh', ['repo', 'clone', consumer.repo, cwd]);
    const remote = await git(['ls-remote', '--heads', 'origin', branch]);
    if (remote.trim() !== '') await git(['checkout', '-B', branch, `origin/${branch}`]);
    else await git(['checkout', '-b', branch, 'origin/main']);
    const oldPin = readOldPin(cwd);
    const paths = writeSynced(cwd, standardsDir, sha);
    const { stat, files } = await stage(git, paths, 'origin/main');
    if (stat === '') return { status: 'current', detail: 'already in sync' };
    if (dryRun) return { status: 'dry-run', detail: stat };
    await commitIfNeeded(git, shortSha);
    await git(['push', '-u', 'origin', branch]);
    const mismatches = checkConsumer(cwd, { standardsDir }).failures.filter((f) =>
        f.includes('npm install -D'),
    );
    const body = prBody({ files, oldPin, sha, mismatches });
    const list = JSON.parse(
        await must(run, 'gh', ['pr', 'list', '--head', branch, '--json', 'number'], { cwd }),
    );
    if (list.length > 0) {
        const n = String(list[0].number);
        await must(run, 'gh', ['pr', 'edit', n, '--body', body], { cwd });
        return { status: 'pr', detail: `updated PR #${n}` };
    }
    const url = await must(
        run,
        'gh',
        [
            'pr',
            'create',
            '--base',
            'main',
            '--head',
            branch,
            '--title',
            `Sync standards to ${shortSha}`,
            '--body',
            body,
        ],
        { cwd },
    );
    return { status: 'pr', detail: url.trim() || 'created PR' };
}

async function syncLocal(ctx, consumer) {
    const { run, standardsDir, sha, branch, shortSha, dryRun, umbrellaDir } = ctx;
    const cwd = join(umbrellaDir, consumer.dir);
    const git = (args) => must(run, 'git', ['-C', cwd, ...args]);
    if (dryRun) return { status: 'dry-run', detail: `would commit ${branch} in ${cwd}` };
    const exists = await run('git', ['-C', cwd, 'rev-parse', '--verify', '--quiet', branch]);
    await git(exists.code === 0 ? ['checkout', branch] : ['checkout', '-b', branch]);
    const paths = writeSynced(cwd, standardsDir, sha);
    const { stat } = await stage(git, paths, 'HEAD');
    if (stat === '') return { status: 'current', detail: 'already in sync' };
    await commitIfNeeded(git, shortSha);
    return { status: 'branch', detail: `committed on ${branch} (not pushed)` };
}

export async function sync({ standardsDir, repos, dryRun = false, run, tmpRoot, umbrellaDir }) {
    const consumers = JSON.parse(readFileSync(join(standardsDir, 'consumers.json'), 'utf8'));
    const selected = selectConsumers(consumers, repos);
    const sha = await preflight(run, standardsDir);
    const root = tmpRoot ?? mkdtempSync(join(tmpdir(), 'standards-sync-'));
    const ctx = {
        run,
        standardsDir,
        sha,
        shortSha: sha.slice(0, 7),
        branch: `chore/standards-${sha.slice(0, 7)}`,
        dryRun,
        root,
        umbrellaDir,
    };
    const results = [];
    for (const consumer of selected) {
        try {
            const r = await (consumer.remote ? syncRemote : syncLocal)(ctx, consumer);
            results.push({ repo: consumer.repo, ...r });
        } catch (err) {
            results.push({ repo: consumer.repo, status: 'failed', detail: err.message });
        }
    }
    if (!tmpRoot) rmSync(root, { recursive: true, force: true });
    return results;
}

async function main(argv) {
    const args = argv.slice(2);
    const dryRun = args.includes('--dry-run');
    const repos = args.filter((a) => !a.startsWith('--'));
    try {
        const results = await sync({
            standardsDir: ROOT,
            umbrellaDir: resolve(ROOT, '..'),
            repos,
            dryRun,
            run: execRunner,
        });
        for (const r of results) {
            process.stdout.write(`${r.repo} | ${r.status} | ${r.detail.replaceAll('\n', '; ')}\n`);
        }
        return results.some((r) => r.status === 'failed') ? 1 : 0;
    } catch (err) {
        process.stderr.write(`${err.message}\n`);
        return 1;
    }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    process.exitCode = await main(process.argv);
}
