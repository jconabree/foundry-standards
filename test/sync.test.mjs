import assert from 'node:assert/strict';
import {
    cpSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import nodePath from 'node:path';
import { after, describe, it } from 'node:test';
import { main, parseArgs, sync } from '../tools/sync.mjs';
import { makeConsumer, removeDir } from './helpers/make-consumer.mjs';

const { join, resolve } = nodePath;

const REAL_STANDARDS = resolve(import.meta.dirname, '..');
const LOCAL = 'foundry-local-example';
const FIXTURE_CONSUMERS = [
    { repo: 'jconabree/foundry-getting-lost', dir: 'foundry-getting-lost', remote: true },
    { repo: 'jconabree/foundry-rotate-scene', dir: 'foundry-rotate-scene', remote: true },
    { repo: 'jconabree/foundry-wled', dir: 'foundry-wled', remote: true },
    { repo: `jconabree/${LOCAL}`, dir: LOCAL, remote: false },
];
// Standards dir fixture: symlinks to the real files, but with a test consumers.json.
function makeStandards() {
    const dir = mkdtempSync(join(tmpdir(), 'standards-'));
    for (const name of readdirSync(REAL_STANDARDS)) {
        if (['consumers.json', 'node_modules', '.git'].includes(name)) continue;
        symlinkSync(join(REAL_STANDARDS, name), join(dir, name));
    }
    writeFileSync(join(dir, 'consumers.json'), JSON.stringify(FIXTURE_CONSUMERS, null, 2));
    return dir;
}
const STANDARDS = makeStandards();
const NEW_SHA = 'c'.repeat(40);
const OLD_SHA = 'd'.repeat(40);
const BRANCH = 'chore/standards-ccccccc';
const dirs = [];
const track = (d) => {
    dirs.push(d);
    return d;
};
after(() => {
    for (const dir of dirs) removeDir(dir);
    removeDir(STANDARDS);
});

const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' });

// Fake runner: records every call and simulates git/gh. Clone copies a fixture consumer into place.
function fakeRunner({
    status = '',
    cloneOverrides = {},
    originMain = NEW_SHA,
    diff = ' ci.yml | 2 +-\n',

    remoteBranch = false,
    prs = '[]',
    openPrs = '[]',

    fullDiff = 'diff --git a/x b/x\n+new line\n',
    failClone = [],
    localStatus = '',
} = {}) {
    const calls = [];
    const written = {};
    const run = async (cmd, args, opts = {}) => {
        calls.push({ cmd, args, cwd: opts.cwd, input: opts.input });
        const line = `${cmd} ${args.join(' ')}`;
        if (line === 'git status --porcelain' && opts.cwd === STANDARDS) return ok(status);
        if (line === 'git rev-parse origin/main') return ok(`${originMain}\n`);
        if (line === 'git rev-parse HEAD') return ok(`${NEW_SHA}\n`);
        if (cmd === 'gh' && args[0] === 'repo') {
            if (failClone.includes(args[2])) return { code: 1, stdout: '', stderr: 'no access' };
            cpSync(track(makeConsumer(STANDARDS, OLD_SHA, cloneOverrides)), args[3], {
                recursive: true,
            });
            written.ci = () => readFileSync(join(args[3], '.github/workflows/ci.yml'), 'utf8');
            written.read = (rel) => readFileSync(join(args[3], rel), 'utf8');
            written.pin = () => readFileSync(join(args[3], '.standards'), 'utf8');
            return ok();
        }
        if (args[0] === 'ls-remote') return ok(remoteBranch ? `abc\trefs/heads/${BRANCH}\n` : '');
        if (line.includes('diff --cached --stat')) return ok(diff);
        if (line.includes('diff --cached --name-only'))
            return ok('.github/workflows/ci.yml\n.standards\n');
        if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'list') {
            return ok(args.includes('--head') ? prs : openPrs);
        }
        if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'create')
            return ok('https://github.com/jconabree/foundry-wled/pull/12\n');
        if (line.startsWith('git diff --cached origin/main --')) return ok(fullDiff);
        if (line.endsWith('status --porcelain')) return ok(localStatus);
        if (line.endsWith('diff --cached --quiet')) return { code: 1, stdout: '', stderr: '' };
        if (line === 'git show origin/main:.standards') return ok(`${OLD_SHA}\n`);
        if (args.includes('rev-parse') && args.includes('--verify')) {
            return { code: remoteBranch ? 0 : 1, stdout: '', stderr: '' };
        }
        return ok('');
    };
    const hasCall = (pred) => calls.some(pred);
    const hasGitSub = (name) => hasCall((c) => c.cmd === 'git' && c.args.includes(name));
    const hasGhSub = (a, b) => hasCall((c) => c.cmd === 'gh' && c.args[0] === a && c.args[1] === b);
    return { run, calls, written, hasCall, hasGitSub, hasGhSub };
}

const opts = (fake, extra = {}) => ({
    standardsDir: STANDARDS,
    umbrellaDir: track(makeConsumer(STANDARDS, OLD_SHA)),
    tmpRoot: track(makeConsumer(STANDARDS, OLD_SHA, {})),
    run: fake.run,
    repos: ['foundry-wled'],
    ...extra,
});

describe('sync', () => {
    it('current repo -> status current, no push, no pr create', async () => {
        const f = fakeRunner({ diff: '' });
        const [r] = await sync(opts(f));
        assert.equal(r.status, 'current');
        assert.equal(f.hasGitSub('push'), false);
        assert.equal(f.hasGhSub('pr', 'create'), false);
    });

    it('out of date -> pushes the branch and creates one PR', async () => {
        const f = fakeRunner();
        const [r] = await sync(opts(f, { coAuthor: 'Bot <bot@example.com>' }));
        assert.equal(r.status, 'pr');
        const push = f.calls.find((c) => c.args.includes('push'));
        assert.deepEqual(push.args.slice(-3), ['-u', 'origin', BRANCH]);
        const creates = f.calls.filter((c) => c.cmd === 'gh' && c.args[1] === 'create');
        assert.equal(creates.length, 1);
        const a = creates[0].args;
        assert.equal(a[a.indexOf('--title') + 1], 'Sync standards to ccccccc');
        assert.equal(a[a.indexOf('--base') + 1], 'main');
        const body = a[a.indexOf('--body') + 1];
        assert.match(body, /compare\/d{40}\.\.\.c{40}/);
        assert.match(body, /\.github\/workflows\/ci\.yml/);
        assert.match(
            body,
            /🤖 Generated with \[Claude Code\]\(https:\/\/claude\.com\/claude-code\)$/,
        );
        const commit = f.calls.find((c) => c.args.includes('commit'));
        assert.match(commit.args.join('\n'), /Sync standards to ccccccc/);
        assert.match(commit.args.join('\n'), /Co-Authored-By: Bot <bot@example\.com>/);
    });

    it('existing PR -> gh pr edit, no gh pr create', async () => {
        const f = fakeRunner({ remoteBranch: true, prs: '[{"number":7}]' });
        const [r] = await sync(opts(f));
        assert.equal(r.status, 'pr');
        assert.equal(f.hasGhSub('pr', 'edit'), true);
        assert.equal(f.hasGhSub('pr', 'create'), false);
        const edit = f.calls.find((c) => c.cmd === 'gh' && c.args[1] === 'edit');
        assert.match(edit.args[edit.args.indexOf('--body') + 1], /compare\/d{40}\.\.\.c{40}/);
        const pushes = f.calls.filter((x) => x.args.includes('push'));
        for (const c of pushes) {
            assert.ok(!c.args.includes('--force') && !c.args.includes('-f'));
            assert.ok(!c.args.includes('main'));
        }
        const commits = f.calls.filter((x) => x.args.includes('commit'));
        for (const c of commits) {
            assert.ok(!c.args.includes('main'));
        }
        assert.ok(
            f.calls.some((c) => c.args.includes('checkout') && c.args.includes(`origin/${BRANCH}`)),
        );
    });

    it('one repo clone fails -> failed, next repo still processed', async () => {
        const f = fakeRunner({ failClone: ['jconabree/foundry-wled'] });
        const res = await sync(opts(f, { repos: ['foundry-wled', 'foundry-rotate-scene'] }));
        assert.deepEqual(
            res.map((r) => [r.repo, r.status]),
            [
                ['jconabree/foundry-rotate-scene', 'pr'],
                ['jconabree/foundry-wled', 'failed'],
            ],
        );
        assert.match(res[1].detail, /no access/);
    });

    it('remote:false -> no gh calls, branch status, no push', async () => {
        const f = fakeRunner();
        const o = opts(f, { repos: [LOCAL] });
        cpSync(o.tmpRoot, join(o.umbrellaDir, LOCAL), { recursive: true });
        const [r] = await sync(o);
        assert.equal(r.status, 'branch');
        assert.equal(
            f.hasCall((c) => c.cmd === 'gh'),
            false,
        );
        assert.equal(f.hasGitSub('push'), false);
        assert.ok(f.calls.some((c) => c.args[0] === '-C' && c.args.includes('commit')));
    });

    it('no repo names -> remote:false consumers are skipped, remotes still synced', async () => {
        const f = fakeRunner();
        const res = await sync(opts(f, { repos: [] }));
        const local = res.find((r) => r.repo === `jconabree/${LOCAL}`);
        assert.equal(local.status, 'skipped');
        assert.equal(local.detail, 'local-only; name it explicitly');
        assert.equal(res.filter((r) => r.status === 'pr').length, 3);
        assert.equal(
            f.hasCall((c) => c.args[0] === '-C'),
            false,
        );
    });

    it('named local consumer branches from main, not current HEAD', async () => {
        const f = fakeRunner();
        const o = opts(f, { repos: [LOCAL] });
        cpSync(o.tmpRoot, join(o.umbrellaDir, LOCAL), { recursive: true });
        await sync(o);
        const co = f.calls.find((c) => c.args.includes('checkout'));
        assert.deepEqual(co.args.slice(-3), ['-b', BRANCH, 'main']);
    });

    it('local checkout with uncommitted changes -> failed, nothing written or committed', async () => {
        const f = fakeRunner({ localStatus: ' M src/x.js\n' });
        const o = opts(f, { repos: [LOCAL] });
        const [r] = await sync(o);
        assert.equal(r.status, 'failed');
        assert.match(r.detail, /uncommitted/);
        assert.equal(f.hasGitSub('commit'), false);
        assert.equal(f.hasGitSub('checkout'), false);
    });

    it('local commit is limited to synced paths', async () => {
        const f = fakeRunner();
        const o = opts(f, { repos: [LOCAL] });
        cpSync(o.tmpRoot, join(o.umbrellaDir, LOCAL), { recursive: true });
        await sync(o);
        const commit = f.calls.find((c) => c.args.includes('commit'));
        assert.ok(commit.args.includes('--'));
        assert.ok(commit.args.includes('.standards'));
    });

    it('non-JSON gh pr list output -> failed and nothing pushed', async () => {
        const f = fakeRunner({ prs: 'not json' });
        const [r] = await sync(opts(f));
        assert.equal(r.status, 'failed');
        assert.equal(f.hasGitSub('push'), false);
    });

    it('no coAuthor -> no trailer; coAuthor -> trailer', async () => {
        const f = fakeRunner();
        await sync(opts(f));
        const msg = f.calls.find((c) => c.args.includes('commit')).args.join('\n');
        assert.ok(!msg.includes('Co-Authored-By'));
    });

    it('dryRun -> no commit, push or pr calls', async () => {
        const f = fakeRunner();
        const [r] = await sync(opts(f, { dryRun: true }));
        assert.equal(r.status, 'dry-run');
        for (const s of ['commit', 'push']) assert.equal(f.hasGitSub(s), false);
        assert.equal(f.hasGhSub('pr', 'create'), false);
        assert.match(r.detail, /ci\.yml/);
    });

    it('dirty standards checkout -> throws /uncommitted/ before any clone', async () => {
        const f = fakeRunner({ status: ' M tooling/x\n' });
        await assert.rejects(sync(opts(f)), /uncommitted/);
        assert.equal(f.hasGhSub('repo', 'clone'), false);
    });

    it('HEAD behind or ahead of origin/main -> throws /does not equal/', async () => {
        const f = fakeRunner({ originMain: 'e'.repeat(40) });
        await assert.rejects(sync(opts(f)), /does not equal origin\/main/);
        assert.equal(f.hasGhSub('repo', 'clone'), false);
    });

    it('ci.yml is written with @<sha> and .standards with the sha', async () => {
        const f = fakeRunner();
        await sync(opts(f));
        const ci = f.written.ci();
        assert.ok(ci.includes(`@${NEW_SHA}`));
        assert.ok(!ci.includes('@STANDARDS_SHA'));
        assert.equal(f.written.pin(), `${NEW_SHA}\n`);
    });
});

describe('sync nested paths', () => {
    it('creates .claude/hooks and .claude/skills files missing from the consumer', async () => {
        const f = fakeRunner({
            cloneOverrides: {
                '.claude/hooks/lint-on-edit.mjs': null,
                '.claude/skills/foundry-review/reference.md': null,
            },
        });
        await sync(opts(f));
        for (const rel of [
            '.claude/hooks/lint-on-edit.mjs',
            '.claude/skills/foundry-review/reference.md',
        ]) {
            const std = rel.replace('.claude/', 'claude/');
            assert.equal(f.written.read(rel), readFileSync(join(REAL_STANDARDS, std), 'utf8'));
        }
    });
});

describe('sync preflight fetch', () => {
    it('runs git fetch origin before checking origin/main contains HEAD', async () => {
        const f = fakeRunner();
        await sync(opts(f));
        const idx = (pred) => f.calls.findIndex(pred);
        const fetch = idx((c) => c.cmd === 'git' && c.args.join(' ') === 'fetch origin');
        const contains = idx((c) => c.args.join(' ') === 'rev-parse origin/main');
        assert.ok(fetch >= 0 && fetch < contains);
        assert.equal(f.calls[fetch].cwd, STANDARDS);
    });

    it('fetch failure -> throws before any clone', async () => {
        const f = fakeRunner();
        const run = (cmd, args, o) =>
            args.join(' ') === 'fetch origin'
                ? { code: 1, stdout: '', stderr: 'offline' }
                : f.run(cmd, args, o);
        await assert.rejects(sync(opts(f, { run })), /offline/);
        assert.equal(f.hasGhSub('repo', 'clone'), false);
    });
});

describe('sync dry-run diff', () => {
    it('returns the full staged diff of synced paths plus the stat row', async () => {
        const f = fakeRunner({ fullDiff: 'diff --git a/ci b/ci\n+pinned\n' });
        const [r] = await sync(opts(f, { dryRun: true }));
        assert.equal(r.status, 'dry-run');
        assert.match(r.detail, /ci\.yml/);
        assert.match(r.diff, /\+pinned/);
        const call = f.calls.find((c) =>
            c.args.join(' ').startsWith('diff --cached origin/main --'),
        );
        assert.ok(call.args.includes('.standards'));
        assert.ok(call.args.includes('.github/workflows/ci.yml'));
    });
});

describe('sync PR summary and superseding', () => {
    it('created PR -> detail "pr #N" parsed from URL, url kept', async () => {
        const f = fakeRunner();
        const [r] = await sync(opts(f));
        assert.equal(r.detail, 'pr #12');
        assert.equal(r.url, 'https://github.com/jconabree/foundry-wled/pull/12');
    });

    it('updated PR -> detail mentions pr #N', async () => {
        const f = fakeRunner({ remoteBranch: true, prs: '[{"number":7}]' });
        const [r] = await sync(opts(f));
        assert.match(r.detail, /^pr #7\b/);
        assert.match(r.url, /\/pull\/7$/);
    });

    it('closes older chore/standards-* PRs, never the current one or unrelated ones', async () => {
        const open = [
            { number: 12, headRefName: BRANCH, isCrossRepository: false },
            { number: 5, headRefName: 'chore/standards-aaaaaaa', isCrossRepository: false },
            { number: 6, headRefName: 'feature/x', isCrossRepository: false },
            { number: 8, headRefName: 'chore/standards-docs', isCrossRepository: false },
            { number: 9, headRefName: 'chore/standards-bbbbbbb', isCrossRepository: true },
        ];
        const f = fakeRunner({ openPrs: JSON.stringify(open) });
        const [r] = await sync(opts(f));
        assert.equal(r.detail, 'pr #12');
        const closes = f.calls.filter((c) => c.cmd === 'gh' && c.args[1] === 'close');
        assert.equal(closes.length, 1);
        assert.deepEqual(closes[0].args, [
            'pr',
            'close',
            '5',
            '--comment',
            'Superseded by #12.',
            '--delete-branch',
        ]);
    });

    it('lists with --limit 100 and requests isCrossRepository', async () => {
        const f = fakeRunner();
        await sync(opts(f));
        const l = f.calls.find((c) => c.cmd === 'gh' && c.args.includes('--state'));
        assert.equal(l.args[l.args.indexOf('--limit') + 1], '100');
        assert.match(l.args[l.args.indexOf('--json') + 1], /isCrossRepository/);
    });

    it('close failure -> repo still pr, with a note', async () => {
        const open = [{ number: 5, headRefName: 'chore/standards-aaaaaaa' }];
        const f = fakeRunner({ openPrs: JSON.stringify(open) });
        const run = (cmd, args, o) =>
            args[1] === 'close' ? { code: 1, stdout: '', stderr: 'nope' } : f.run(cmd, args, o);
        const [r] = await sync(opts(f, { run }));
        assert.equal(r.status, 'pr');
        assert.match(r.detail, /could not close #5/);
    });
});

describe('sync CLI arguments', () => {
    it('parses flags and repo names', () => {
        assert.deepEqual(parseArgs(['a', '--dry-run', '--co-author', 'B <b@x>', 'c']), {
            dryRun: true,
            coAuthor: 'B <b@x>',
            repos: ['a', 'c'],
        });
    });

    it('--co-author without a value throws a usage error', () => {
        assert.throws(() => parseArgs(['--co-author']), /--co-author requires a value/);
        assert.throws(() => parseArgs(['--co-author', '--dry-run']), /requires a value/);
    });

    it('repeated --co-author throws a usage error', () => {
        assert.throws(() => parseArgs(['--co-author', 'a', '--co-author', 'b']), /more than once/);
    });

    it('unknown option throws a usage error', () => {
        assert.throws(() => parseArgs(['--nope']), /unknown option/);
    });

    it('main prints the dry-run diff', async () => {
        const chunks = [];
        const orig = process.stdout.write;
        process.stdout.write = (c) => (chunks.push(String(c)), true);
        try {
            await main(['node', 'sync.mjs'], {
                syncFn: async () => [
                    {
                        repo: 'r/x',
                        status: 'dry-run',
                        detail: 'a | 1\nb',
                        diff: 'diff --git a b\n+hi',
                    },
                ],
            });
        } finally {
            process.stdout.write = orig;
        }
        const out = chunks.join('');
        assert.match(out, /^r\/x \| dry-run \| a \| 1; b\n/);
        assert.match(out, /diff --git a b\n\+hi\n$/);
    });

    it('main returns 2 on usage error without running sync', async () => {
        let isCalled = false;
        const code = await main(['node', 'sync.mjs', '--co-author'], {
            syncFn: async () => {
                isCalled = true;
                return [];
            },
        });
        assert.equal(code, 2);
        assert.equal(isCalled, false);
    });

    it('main passes parsed args to sync and returns 0', async () => {
        let seen;
        const code = await main(['node', 'sync.mjs', 'wled', '--dry-run'], {
            syncFn: async (o) => {
                seen = o;
                return [];
            },
        });
        assert.equal(code, 0);
        assert.deepEqual([seen.repos, seen.dryRun, seen.coAuthor], [['wled'], true, undefined]);
    });
});
