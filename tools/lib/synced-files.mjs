import { readFileSync } from 'node:fs';
import nodePath from 'node:path';

const { join } = nodePath;

export const RULE_NAMES = [
    'foundry-api',
    'security',
    'code-quality',
    'git-workflow',
    'release-manifest',
    'templates-i18n-css',
];
export const SCOPED_RULES = ['release-manifest', 'templates-i18n-css'];
export const CI_PATH = '.github/workflows/ci.yml';
export const PIN_TOKEN = '@STANDARDS_SHA';
export const SYNC_COMMENT =
    '<!-- Managed by jconabree/foundry-standards. Edit there, then run tools/sync. Do not edit this copy. -->';
export const SYNC_COMMENT_JS =
    '// Managed by jconabree/foundry-standards. Edit there, then run tools/sync. Do not edit this copy.';
export const SKILL_FILES = [
    'release-prep/SKILL.md',
    'foundry-review/SKILL.md',
    'foundry-review/reference.md',
];

export const SYNCED = Object.freeze([
    ...RULE_NAMES.map((r) => ({
        consumer: `.claude/rules/${r}.md`,
        standards: `claude/rules/${r}.md`,
    })),
    { consumer: '.claude/settings.json', standards: 'claude/settings.json' },
    ...['eslint.config.mjs', '.prettierrc.json', '.prettierignore', '.editorconfig'].map((f) => ({
        consumer: f,
        standards: `tooling/${f}`,
    })),
    { consumer: 'stylelint.config.mjs', standards: 'tooling/stylelint.config.mjs' },
    { consumer: '.claude/hooks/lint-on-edit.mjs', standards: 'claude/hooks/lint-on-edit.mjs' },
    ...SKILL_FILES.map((f) => ({
        consumer: `.claude/skills/${f}`,
        standards: `claude/skills/${f}`,
    })),
    { consumer: CI_PATH, standards: `tooling/${CI_PATH}` },
    { consumer: '.github/dependabot.yml', standards: 'tooling/.github/dependabot.yml' },
]);

export function expectedContent(standardsDir, pair, sha) {
    const bytes = readFileSync(join(standardsDir, pair.standards));
    return pair.consumer === CI_PATH
        ? Buffer.from(bytes.toString('utf8').replaceAll(PIN_TOKEN, () => `@${sha}`))
        : bytes;
}
