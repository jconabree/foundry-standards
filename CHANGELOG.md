# Changelog

## Unreleased

- Seed shared Claude rules, settings, tooling config and lint fixtures.
- Add `tools/check.mjs` and `tools/sync.mjs`, `verify` and reusable `check-consumer` workflows, a CI `standards` job, and README/CLAUDE docs.
- Consumer Dependabot now ignores `versions.json` packages and drops the `lint-majors` group.
- Self-check keeps action pins aligned across workflows and Dependabot ignores aligned with `versions.json`; checker prints a summary line; sync skips local-only consumers unless named.
