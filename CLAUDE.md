# foundry-standards

Source of truth for shared Claude rules, lint/format config and CI files used by the Foundry VTT module repos. Consumers and the synced file list are in `consumers.json` and `README.md`.

- Edit shared files here only; never in consumer repos. Propagate with `tools/sync`.
- The root `eslint.config.mjs`, `.prettierrc.json`, `.prettierignore`, `.editorconfig` must stay identical to their `tooling/` copies.
- `versions.json` must match `package.json` `devDependencies` exactly.
- `npm run check` must exit 0 before every commit.
- Never commit to `main` once the repo is published; use a branch per change.
