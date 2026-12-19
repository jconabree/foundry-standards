# foundry-standards

Single source of the shared standards files used by the Foundry VTT module repos: Claude rules and settings, lint/format config, CI and Dependabot config. Edit files here, then run `node tools/sync.mjs` to propagate them. Do not edit the copies in consumer repos.

## Synced files

Consumer path <- standards path:

| Consumer path                                                                       | Standards path                                |
| ----------------------------------------------------------------------------------- | --------------------------------------------- |
| `.claude/rules/<r>.md` for `foundry-api`, `security`, `code-quality`, `git-workflow`, `release-manifest`, `templates-i18n-css` | `claude/rules/<r>.md`                         |
| `.claude/settings.json`                                                             | `claude/settings.json`                        |
| `eslint.config.mjs`, `stylelint.config.mjs`, `.prettierrc.json`, `.prettierignore`, `.editorconfig` | `tooling/<same>`                              |
| `.claude/hooks/lint-on-edit.mjs`                                                    | `claude/hooks/lint-on-edit.mjs`               |
| `.claude/skills/release-prep/SKILL.md`, `.claude/skills/foundry-review/SKILL.md`, `.claude/skills/foundry-review/reference.md` | `claude/skills/<same>` |
| `.github/workflows/ci.yml`, `.github/dependabot.yml`                                | `tooling/.github/<same>`                      |

Each consumer also has a `.standards` file: one line holding the 40-character sha of the standards commit it was synced from. `tooling/.github/workflows/ci.yml` contains the literal `@STANDARDS_SHA`; sync replaces it with that sha in the consumer copy. The consumer's CI `standards` job calls the reusable workflow `.github/workflows/check-consumer.yml` at that sha, which checks out the pinned standards and runs `tools/check.mjs` against the consumer (synced files identical, `.standards` valid, `devDependencies` match `versions.json`, paths mentioned in `CLAUDE.md` exist).

## Consumers

Listed in `consumers.json`: `foundry-dnd-bridge`, `foundry-getting-lost`, `foundry-rotate-scene` and `foundry-wled`, all cloned from GitHub into temp dirs. A consumer can be marked `remote: false` (local-only) while it has no GitHub remote.

`node tools/sync.mjs` with no repo names syncs only the remote consumers; local-only consumers are reported as `skipped` and are synced only when named explicitly (`node tools/sync.mjs <dir>`). For a named local consumer, sync requires a clean tree, then creates the branch `chore/standards-<short sha>` from its `main` (not the current HEAD) and commits the synced files there; nothing is pushed.

`versions.json` holds the exact `devDependencies` spec each tool must have in consumers. A package is checked only if the consumer lists it.

## Changing a standard

1. Branch here, edit the file under `claude/` or `tooling/`, update `CHANGELOG.md`, run `npm run check`, open a PR.
2. Merge, and make sure local `main` is clean and equals `origin/main` (sync refuses otherwise, because the pinned sha must exist on GitHub).
3. Run `node tools/sync.mjs` (add `--dry-run` to preview, repo names to limit, `--co-author "<Name> <email>"` to add a commit trailer). For each remote consumer it opens or updates one PR on branch `chore/standards-<short sha>`. After that, any other open same-repo PR whose head branch is exactly `chore/standards-<7 hex>` is closed with the comment "Superseded by #N." and its branch is deleted. Sync refuses unless `HEAD` equals `origin/main` (after a fetch), so being behind is refused too. Unknown flags, a repeated or valueless `--co-author` exit with status 2.

Sync is run by the maintainer only, never against live module mounts: remote consumers use temp clones.

## Bumping tool versions

1. Dependabot opens a bump PR here (npm weekly, actions daily). It changes `package.json` and the lockfile only, so `verify` fails: the self-check requires `versions.json` to equal `package.json` `devDependencies`.
2. Update `versions.json` in the same PR and push. `verify` goes green. Merge.
3. Run `node tools/sync.mjs`. Consumer PRs update `.standards` and the synced files.
4. Consumer `devDependencies` are not changed by sync. Each consumer PR's `standards` check fails and prints the `npm install -D <pkg>@<version>` command; run it on the PR branch and push.

This set includes the six packages added with the D3 tooling: `eslint-plugin-unicorn`, `eslint-plugin-regexp`, `eslint-plugin-n`, `stylelint`, `stylelint-config-standard` and `prettier-plugin-packagejson`. Consumers must install them and define the scripts the shared config and CI expect: `lint:css` (stylelint) and, for typed-JS repos (`tsconfig.json` with `checkJs: true`), `typecheck`. The `lint-on-edit` hook runs binaries from the consumer's `node_modules/.bin`, so it needs `npm ci` to have been run; without it the hook only prints `lint-on-edit: node_modules missing; run npm ci`. Consumers' `package.json` must also have `"private": true`; otherwise `eslint-plugin-n`'s `no-unpublished-import` flags devDependency imports such as those in `eslint.config.mjs`.

Consumers' Dependabot ignores every `versions.json` package, so versions only move through this flow. These ignores also suppress Dependabot security-update PRs for those packages in consumers; security bumps go through foundry-standards (bump `versions.json` here, then sync). The self-check requires the consumer `dependabot.yml` npm `ignore` names (apart from `fvtt-types`) to equal the `versions.json` keys.

## Bumping action pins

`actions/checkout` and `actions/setup-node` are pinned by sha in `.github/workflows/verify.yml`, `.github/workflows/check-consumer.yml` and the consumer `tooling/.github/workflows/ci.yml`.

1. Dependabot bumps `verify.yml` here. `verify` fails until every pin of the same action in `tooling/.github/workflows/ci.yml` and `check-consumer.yml` equals the `verify.yml` pin (self-check).
2. Update those files in the same PR and push. Merge.
3. Run `node tools/sync.mjs`; consumers get the new pins in their `ci.yml`.

The consumer `dependabot.yml` ignores `actions/checkout`, `actions/setup-node` and `jconabree/foundry-standards` (the reusable-workflow pin is managed by sync), so consumers never get competing bump PRs for them; other actions still get Dependabot updates.

Because of that ignore:

- The consumer's own other workflows (for example the release `main.yml`) that use `actions/checkout` or `actions/setup-node` get no Dependabot bumps. Bump them by hand, to the same pins as the tooling `ci.yml`.
- Dependabot security-update PRs for those actions are suppressed in consumers too. Security bumps go through this repo (bump the pins here, then sync).

## Required status check

The consumer CI calls the reusable workflow from the caller job `standards`, and the called job is named `standards`. The check context is therefore `standards / standards`: use that as the required check in the consumer ruleset.

## Development

- `npm run check` runs the self-check (`node tools/check.mjs --self`), lint, format check, unit tests and the lint-rule fixture tests. It is what the `verify` workflow runs.
- Check a consumer checkout locally: `node tools/check.mjs <consumer-dir> --standards .`.
- `test/lint-fixtures/` holds fixtures verifying the shared ESLint config; the root `eslint.config.mjs` and friends are copies of `tooling/` so this repo lints itself with the shared config.
