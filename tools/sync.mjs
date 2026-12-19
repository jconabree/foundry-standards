import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import nodePath from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkConsumer } from './check.mjs';
import { SYNCED, expectedContent } from './lib/synced-files.mjs';

const { dirname, join, resolve } = nodePath;

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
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

async function mustTrimmed(run, cmd, args, opts) {
    const out = await must(run, cmd, args, opts);
    return out.trim();
}

async function preflight(run, standardsDir) {
    const cwd = standardsDir;
    const status = await mustTrimmed(run, 'git', ['status', '--porcelain'], { cwd });
    if (status !== '') {
        throw new Error('standards checkout has uncommitted changes; commit or stash first');
    }
    await must(run, 'git', ['fetch', 'origin'], { cwd });
    const head = await mustTrimmed(run, 'git', ['rev-parse', 'HEAD'], { cwd });
    const main = await mustTrimmed(run, 'git', ['rev-parse', 'origin/main'], { cwd });
    if (head !== main) {
        throw new Error('standards HEAD does not equal origin/main; push or pull before syncing');
    }
    return head;
}

function selectConsumers(consumers, names) {
    if (!names?.length) return consumers;
    const unknown = names.filter((n) =>
        consumers.every((c) => !(c.dir === n || c.repo === n || c.repo.endsWith(`/${n}`))),
    );
    if (unknown.length > 0) throw new Error(`unknown repo: ${unknown.join(', ')}`);
    return consumers.filter((c) => names.some((n) => c.dir === n || c.repo === n));
}

async function readOldPin(git) {
    let r = '';
    try {
        r = await git(['show', 'origin/main:.standards']);
    } catch {
        // No pin on origin/main yet.
    }
    return /^[0-9a-f]{40}\n$/.test(r) ? r.trim() : undefined;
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
    const lines = [
        'Syncs shared standards files.',
        '',
        '## Changed files',
        '',
        ...files.map((f) => `- \`${f}\``),
        '',
        `Standards changes: ${link}`,
    ];
    if (mismatches.length > 0) {
        lines.push(
            '',
            '## Version mismatches (fix separately)',
            '',
            ...mismatches.map((m) => `- ${m}`),
        );
    }
    return [...lines, '', ATTRIBUTION].join('\n');
}

// Stages synced paths, returns the staged diff vs base. git is a function: (...args) => run('git', ...)
async function stage(git, paths, base) {
    await git(['add', '--', ...paths]);
    const statOutput = await git(['diff', '--cached', '--stat', base]);
    const namesOutput = await git(['diff', '--cached', '--name-only', base]);
    const stat = statOutput.trim();
    const files = namesOutput.split('\n').filter(Boolean);
    return { stat, files };
}

async function commitIfNeeded(run, gitArgs, { shortSha, coAuthor }, paths = []) {
    const quiet = await run(
        'git',
        [...gitArgs.prefix, 'diff', '--cached', '--quiet'],
        gitArgs.opts,
    );
    if (quiet.code === 0) return;
    const trailer = coAuthor ? `\n\nCo-Authored-By: ${coAuthor}` : '';
    const message = `Sync standards to ${shortSha}${trailer}`;
    const tail = paths.length > 0 ? ['--', ...paths] : [];
    await must(run, 'git', [...gitArgs.prefix, 'commit', '-m', message, ...tail], gitArgs.opts);
}

async function syncRemote(ctx, consumer) {
    const { run, standardsDir, sha, branch, shortSha, dryRun, root } = ctx;
    const cwd = join(root, consumer.dir);
    const git = (args) => must(run, 'git', args, { cwd });
    await must(run, 'gh', ['repo', 'clone', consumer.repo, cwd]);
    const remote = await git(['ls-remote', '--heads', 'origin', branch]);
    const isNewBranch = remote.trim() === '';
    await git([
        'checkout',
        isNewBranch ? '-b' : '-B',
        branch,
        isNewBranch ? 'origin/main' : `origin/${branch}`,
    ]);
    const oldPin = await readOldPin(git);
    const paths = writeSynced(cwd, standardsDir, sha);
    const { stat, files } = await stage(git, paths, 'origin/main');
    if (stat === '') return { status: 'current', detail: 'already in sync' };
    if (dryRun) {
        const diff = await git(['diff', '--cached', 'origin/main', '--', ...paths]);
        return { status: 'dry-run', detail: stat, diff };
    }
    await commitIfNeeded(run, { prefix: [], opts: { cwd } }, ctx);
    const mismatches = checkConsumer(cwd, { standardsDir }).failures.filter((f) =>
        f.includes('npm install -D'),
    );
    const body = prBody({ files, oldPin, sha, mismatches });
    // Parse before pushing so unusable gh output fails the repo without leaving a pushed branch.
    const list = JSON.parse(
        await must(run, 'gh', ['pr', 'list', '--head', branch, '--json', 'number'], { cwd }),
    );
    await git(['push', '-u', 'origin', branch]);
    let number;
    let url;
    let isCreated = false;
    if (list.length > 0) {
        number = String(list[0].number);
        await must(run, 'gh', ['pr', 'edit', number, '--body', body], { cwd });
        url = `https://github.com/${consumer.repo}/pull/${number}`;
    } else {
        url = await mustTrimmed(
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
        number = /\/pull\/(\d+)/.exec(url)?.[1];
        isCreated = true;
    }
    if (!number) return { status: 'pr', detail: 'pr created', url };
    const warnings = await supersedeOlder(run, cwd, branch, number);
    const detail = `pr #${number}${isCreated ? '' : ' (updated)'}${warnings}`;
    return { status: 'pr', detail, url };
}

// Closes other open chore/standards-* PRs in the consumer. Never throws: the current PR already exists.
async function supersedeOlder(run, cwd, branch, number) {
    try {
        const open = JSON.parse(
            await must(
                run,
                'gh',
                [
                    'pr',
                    'list',
                    '--state',
                    'open',
                    '--limit',
                    '100',
                    '--json',
                    'number,headRefName,isCrossRepository',
                ],
                { cwd },
            ),
        );
        const stale = open.filter(
            (p) =>
                /^chore\/standards-[0-9a-f]{7}$/.test(p.headRefName) &&
                !p.isCrossRepository &&
                p.headRefName !== branch &&
                String(p.number) !== number,
        );
        const failed = [];
        for (const p of stale) {
            const r = await run(
                'gh',
                [
                    'pr',
                    'close',
                    String(p.number),
                    '--comment',
                    `Superseded by #${number}.`,
                    '--delete-branch',
                ],
                { cwd },
            );
            if (r.code !== 0) failed.push(`#${p.number}`);
        }
        return failed.length > 0 ? ` (could not close ${failed.join(', ')})` : '';
    } catch (error) {
        return ` (could not list older PRs: ${error.message})`;
    }
}

async function syncLocal(ctx, consumer) {
    const { run, standardsDir, sha, branch, dryRun, umbrellaDir } = ctx;
    const cwd = join(umbrellaDir, consumer.dir);
    if (dryRun) return { status: 'dry-run', detail: `would commit ${branch} in ${cwd}` };
    const git = (args) => must(run, 'git', ['-C', cwd, ...args]);
    const status = await git(['status', '--porcelain']);
    if (status.trim() !== '') {
        throw new Error(`${cwd} has uncommitted or staged changes; commit or stash first`);
    }
    const exists = await run('git', ['-C', cwd, 'rev-parse', '--verify', '--quiet', branch]);
    await git(exists.code === 0 ? ['checkout', branch] : ['checkout', '-b', branch, 'main']);
    const paths = writeSynced(cwd, standardsDir, sha);
    const { stat } = await stage(git, paths, 'HEAD');
    if (stat === '') return { status: 'current', detail: 'already in sync' };
    await commitIfNeeded(run, { prefix: ['-C', cwd] }, ctx, paths);
    return { status: 'branch', detail: `committed on ${branch} (not pushed)` };
}

export async function sync({
    standardsDir,
    repos,
    dryRun = false,
    run,
    tmpRoot,
    umbrellaDir,
    coAuthor,
}) {
    const consumers = JSON.parse(readFileSync(join(standardsDir, 'consumers.json'), 'utf8'));
    const isNamed = repos?.length > 0;
    const selected = selectConsumers(consumers, repos).filter((c) => isNamed || c.remote);
    const skipped = isNamed
        ? []
        : consumers
              .filter((c) => !c.remote)
              .map((c) => ({
                  repo: c.repo,
                  status: 'skipped',
                  detail: 'local-only; name it explicitly',
              }));
    const sha = await preflight(run, standardsDir);
    const root = tmpRoot ?? mkdtempSync(join(tmpdir(), 'standards-sync-'));
    const ctx = {
        run,
        standardsDir,
        sha,
        shortSha: sha.slice(0, 7),
        branch: `chore/standards-${sha.slice(0, 7)}`,
        dryRun,
        coAuthor,
        root,
        umbrellaDir,
    };
    const results = [];
    for (const consumer of selected) {
        try {
            const r = await (consumer.remote ? syncRemote : syncLocal)(ctx, consumer);
            results.push({ repo: consumer.repo, ...r });
        } catch (error) {
            results.push({ repo: consumer.repo, status: 'failed', detail: error.message });
        }
    }
    if (!tmpRoot) rmSync(root, { recursive: true, force: true });
    return [...results, ...skipped];
}

export function parseArgs(args) {
    const flagValue = (name) => {
        const i = args.indexOf(name);
        if (i === -1) return { i };
        const v = args[i + 1];
        if (v === undefined || v.startsWith('--')) throw new UsageError(`${name} requires a value`);
        return { i, v };
    };
    const { i: ci, v: coAuthor } = flagValue('--co-author');
    if (args.filter((a) => a === '--co-author').length > 1) {
        throw new UsageError('--co-author given more than once');
    }
    const known = new Set(['--dry-run', '--co-author']);
    const unknown = args.filter((a) => a.startsWith('--') && !known.has(a));
    if (unknown.length > 0) throw new UsageError(`unknown option: ${unknown.join(', ')}`);
    return {
        dryRun: args.includes('--dry-run'),
        coAuthor,
        repos: args.filter((a, i) => !a.startsWith('--') && (ci === -1 || i !== ci + 1)),
    };
}

class UsageError extends Error {}

const USAGE = 'usage: node tools/sync.mjs [repo...] [--dry-run] [--co-author "Name <email>"]\n';

export async function main(argv, { syncFn = sync } = {}) {
    let parsed;
    try {
        parsed = parseArgs(argv.slice(2));
    } catch (error) {
        if (!(error instanceof UsageError)) throw error;
        process.stderr.write(`${error.message}\n${USAGE}`);
        return 2;
    }
    try {
        const results = await syncFn({
            standardsDir: ROOT,
            umbrellaDir: resolve(ROOT, '..'),
            ...parsed,
            run: execRunner,
        });
        for (const r of results) {
            const url = r.url ? ` | ${r.url}` : '';
            process.stdout.write(
                `${r.repo} | ${r.status} | ${r.detail.replaceAll('\n', '; ')}${url}\n`,
            );
            if (r.diff) process.stdout.write(r.diff.replace(/\n?$/, '\n'));
        }
        return results.some((r) => r.status === 'failed') ? 1 : 0;
    } catch (error) {
        process.stderr.write(`${error.message}\n`);
        return 1;
    }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    // eslint-disable-next-line unicorn/no-top-level-side-effects -- entry-point guard: run main() only when executed directly
    process.exitCode = await main(process.argv);
}
