# Changelog

## Unreleased

- Seed shared Claude rules, settings, tooling config and lint fixtures.
- Add `tools/check.mjs` and `tools/sync.mjs`, `verify` and reusable `check-consumer` workflows, a CI `standards` job, and README/CLAUDE docs.
- Consumer Dependabot now ignores `versions.json` packages and drops the `lint-majors` group.
- Self-check keeps action pins aligned across workflows and Dependabot ignores aligned with `versions.json`; checker prints a summary line; sync skips local-only consumers unless named.
- Checker skips `CLAUDE.md` path references whose first segment is a top-level directory ignored in the consumer's `.gitignore` (e.g. `dist/`).
- This repo's Dependabot ignores `typescript` semver-major updates, like the consumer template; README documents that consumers' action ignores also need hand-bumped pins in other workflows and suppress security PRs.
- Checker skips `CLAUDE.md` backticks containing `?` or `[` (globs), and `check.mjs` rejects `--standards` without a value and `--self` with `--standards` (exit 2).
