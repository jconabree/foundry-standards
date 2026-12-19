# foundry-standards

Source of truth for shared Claude rules, lint/format config and CI files used by the Foundry VTT module repos. Consumers and the synced file list are in `consumers.json` and `README.md`.

- Edit shared files here only; never in consumer repos. Propagate with `tools/sync`.
- The root `eslint.config.mjs`, `.prettierrc.json`, `.prettierignore`, `.editorconfig` must stay identical to their `tooling/` copies.
- `versions.json` must match `package.json` `devDependencies` exactly.
- `npm run check` must exit 0 before every commit.
- Never commit to `main` once the repo is published; use a branch per change.

## Commands

- `npm run check`: self-check, lint, format check, tests, lint-rule fixtures. Must exit 0.
- `node tools/check.mjs --self`: validates this repo (rules, `versions.json` vs `package.json`, `PIN_TOKEN` in `tooling/.github/workflows/ci.yml`).
- `node tools/check.mjs <consumer-dir> --standards .`: checks a consumer checkout.
- `node tools/sync.mjs [repo...] [--dry-run] [--co-author "<Name> <email>"]`: propagates to consumers. With no repo names, `remote: false` consumers are skipped; name them explicitly. A named local consumer gets its branch from `main` after a clean-tree check.

## Layout

- `claude/`: rules, `settings.json`, `hooks/lint-on-edit.mjs` and `skills/` (`release-prep`, `foundry-review`) synced to consumers' `.claude/`.
- `tooling/`: ESLint/stylelint/Prettier/editor config and `.github/` files synced to consumers.
- `.github/`: this repo's own `verify` and reusable `check-consumer` workflows and Dependabot config (not synced).
- `tools/`: `check.mjs`, `sync.mjs`, `lib/synced-files.mjs` (the file map).
- `consumers.json`, `versions.json`, `test/`.

## Sync safety

- Never edit consumer copies of synced files; change them here and sync.
- Never run sync against live mounts: the module repo folders are bind-mounted into the user's live Foundry. Sync uses temp clones for remote consumers.
- Sync is run by the controller or user only, never by implementer agents. It needs `gh` and pushes branches and PRs.
- A Dependabot bump PR here must also update `versions.json`.

