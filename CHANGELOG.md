# Changelog

## Unreleased

- Seed shared Claude rules, settings, tooling config and lint fixtures.
- Add `tools/check.mjs` and `tools/sync.mjs`, `verify` and reusable `check-consumer` workflows, a CI `standards` job, and README/CLAUDE docs.
- Consumer Dependabot now ignores `versions.json` packages and drops the `lint-majors` group.
- Self-check keeps action pins aligned across workflows and Dependabot ignores aligned with `versions.json`; checker prints a summary line; sync skips local-only consumers unless named.
- Checker skips `CLAUDE.md` path references whose first segment is a top-level directory ignored in the consumer's `.gitignore` (e.g. `dist/`).
- This repo's Dependabot ignores `typescript` semver-major updates, like the consumer template; README documents that consumers' action ignores also need hand-bumped pins in other workflows and suppress security PRs.
- Checker skips `CLAUDE.md` backticks containing `?` or `[` (globs), and `check.mjs` rejects `--standards` without a value and `--self` with `--standards` (exit 2).
- `sync.mjs` runs `git fetch origin` in preflight, prints the full diff on `--dry-run`, reports `pr #N` for created and updated PRs, closes superseded `chore/standards-*` PRs, and rejects `--co-author` without a value (exit 2).
- `sync.mjs` requires HEAD to equal `origin/main`, only supersedes same-repo `chore/standards-<7 hex>` PRs (limit 100), and exits 2 on unknown flags or a repeated `--co-author`.
- D3 tooling and workflow: shared ESLint adds `unicorn`, `regexp` and `n` rules, strict TypeScript, and a typed-JS mode (detected from `checkJs: true` in `tsconfig.json`); new shared `stylelint.config.mjs` (module-prefix class names, `lint:css`); Prettier gains `prettier-plugin-packagejson` and Glimmer for `.hbs`.
- New `lint-on-edit` Claude hook (PostToolUse on Edit/Write/MultiEdit) running eslint, stylelint and Prettier from the consumer's `node_modules`, plus the `/release-prep` and `/foundry-review` skills (with `reference.md`).
- Checker and sync cover the new files (`stylelint.config.mjs`, the hook, the three skill files); self-check verifies JS and Markdown sync comments and `SKILL.md` frontmatter (`name`, `description`). `versions.json` and the Dependabot ignore list gain six packages; consumers need `lint:css` (and `typecheck` for typed-JS repos) scripts and installed `node_modules` for the hook.
- Tune shared ESLint unicorn rules after the foundry-rotate-scene pilot: off `no-asterisk-prefix-in-documentation-comments` and `require-css-escape` everywhere, and `no-top-level-assignment-in-function` and `no-global-object-property-assignment` for `test/**`; new good fixtures, and the fixture runner now checks `good/test` exists.
- Tune shared ESLint rules after adoption in all four module repos. Off everywhere: `unicorn/single-line-block-comment-style`, `unicorn/consistent-class-member-order`, `unicorn/prefer-private-class-fields`. Off for `test/**`: `unicorn/no-return-array-push`, `unicorn/no-this-outside-of-class`. Off for TypeScript: `@typescript-eslint/no-unnecessary-condition`, `@typescript-eslint/no-unsafe-class-instance-assignment`. Foundry globals are now declared for `src/**/*.ts`. Consumers must drop the `eslint-disable` comments this makes unused (`npm run lint:fix`, then `npm run format`, removes them).
- `/foundry-review` skips synced files and lockfiles, reads large diffs file by file, reads only the rules that match the diff, and says how to treat behaviour-neutral refactors and type-only casts.
- `/release-prep` names the release tag after the repo's existing tags (`X.Y.Z` or `vX.Y.Z`; `X.Y.Z` when there are none) instead of always adding a `v`.
- Turn off `unicorn/prefer-direct-iteration` everywhere: its autofix drops `.entries()` from values checked with `instanceof Map`, which breaks Foundry's `Collection` (it extends `Map` but iterates values). New typed-JS fixture `collection-entries.js`.
