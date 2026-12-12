# foundry-standards

Single source of the shared standards files used by the Foundry VTT module repos. Edit files here, then run `tools/sync` to propagate them. Do not edit the copies in consumer repos.

## Synced files

Consumer path <- standards path:

- `.claude/rules/<r>.md` <- `claude/rules/<r>.md` for `foundry-api`, `security`, `code-quality`, `git-workflow`, `release-manifest`, `templates-i18n-css`
- `.claude/settings.json` <- `claude/settings.json`
- `eslint.config.mjs`, `.prettierrc.json`, `.prettierignore`, `.editorconfig` <- `tooling/<same>`
- `.github/workflows/ci.yml`, `.github/dependabot.yml` <- `tooling/.github/<same>`

`tooling/.github/workflows/ci.yml` contains `@STANDARDS_SHA`, replaced in consumers by the pinned sha from `.standards`.

## Consumers

Listed in `consumers.json`. `versions.json` holds the exact `devDependencies` specs consumers must use.

## Development

- `npm run check` runs lint, format check, unit tests and the lint-rule fixture tests.
- `test/lint-fixtures/` holds fixtures verifying the shared ESLint config; the root `eslint.config.mjs` and friends are copies of `tooling/` so this repo lints itself with the shared config.
