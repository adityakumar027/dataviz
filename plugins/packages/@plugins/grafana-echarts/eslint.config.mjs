import { readdirSync } from 'node:fs';
import { defineConfig } from 'eslint/config';
import baseConfig from './.config/eslint.config.mjs';

const chartModules = readdirSync(new URL('./src/modules', import.meta.url), { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

const restrictedImports = [
  'moment',
  { name: '@grafana/ui/unstable', importNames: ['TableNG'], message: 'Import TableNG from @grafana/table.' },
];

const crossModuleImportRule = chartModules.map((moduleName) => ({
  files: [`src/modules/${moduleName}/**/*.{ts,tsx}`],
  rules: {
    // Keep the shared restrictions in this block: a later matching config replaces
    // the whole rule options of the base block. Dynamic import() and paths like
    // `./../stat/module` are not checked.
    'no-restricted-imports': [
      'error',
      {
        paths: restrictedImports,
        patterns: chartModules
          .filter((other) => other !== moduleName)
          .map((other) => ({
            regex: `^(?:modules/${other}(?:/|$)|(?:\\.\\./)+(?:modules/)?${other}(?:/|$))`,
            message: `Chart modules may not import from another chart module (${other}). Put shared code in src/lib.`,
          })),
      },
    ],
  },
}));

export default defineConfig([
  {
    ignores: [
      '**/logs',
      '**/*.log',
      '**/npm-debug.log*',
      '**/yarn-debug.log*',
      '**/yarn-error.log*',
      '**/.pnpm-debug.log*',
      '**/node_modules/',
      '.yarn/cache',
      '.yarn/unplugged',
      '.yarn/build-state.yml',
      '.yarn/install-state.gz',
      '**/.pnp.*',
      '**/pids',
      '**/*.pid',
      '**/*.seed',
      '**/*.pid.lock',
      '**/lib-cov',
      '**/coverage',
      '**/dist/',
      '**/dist-app/',
      '**/dist-renderer/',
      '**/dist-renderer-harness/',
      '**/dist-renderer-npm/',
      '**/artifacts/',
      '**/work/',
      '**/ci/',
      'test-results/',
      'playwright-report/',
      'blob-report/',
      'playwright/.cache/',
      'playwright/.auth/',
      '**/.idea',
      '**/.eslintcache',
      '**/pnpm-lock.yaml',
    ],
  },
  ...baseConfig,
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      // Require type-only imports to be annotated with the `type` keyword.
      // `inline-type-imports` keeps a single import statement to avoid conflicting
      // with the `no-duplicate-imports` rule.
      // https://typescript-eslint.io/rules/consistent-type-imports/
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      // The table comes from `@grafana/table`, so that its source can change in one place (grafana/dataviz#805).
      // This entry replaces the one of the base config, so the shared `restrictedImports` list is here again.
      // https://eslint.org/docs/latest/rules/no-restricted-imports
      'no-restricted-imports': [
        'error',
        {
          paths: restrictedImports,
        },
      ],
    },
  },
  ...crossModuleImportRule,
  {
    // Strict type-safety rules for production source only. Tests and test
    // helpers are excluded so fixtures can use loose types and casts.
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/**/*.test.{ts,tsx}', 'src/test/**', 'pnpm-lock.yaml'],
    rules: {
      // Ban `any`, the root cause that let untyped code slip through lint.
      // https://typescript-eslint.io/rules/no-explicit-any/
      '@typescript-eslint/no-explicit-any': 'error',
      // https://typescript-eslint.io/rules/consistent-type-assertions/
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'never' }],
      // Type-aware rules that reject values flowing in/out of `any`, which is
      // how `as any` casts leak untyped data through the codebase.
      // https://typescript-eslint.io/rules/no-unsafe-argument/
      '@typescript-eslint/no-unsafe-argument': 'error',
      // https://typescript-eslint.io/rules/no-unsafe-assignment/
      '@typescript-eslint/no-unsafe-assignment': 'error',
      // https://typescript-eslint.io/rules/no-unsafe-call/
      '@typescript-eslint/no-unsafe-call': 'error',
      // https://typescript-eslint.io/rules/no-unsafe-member-access/
      '@typescript-eslint/no-unsafe-member-access': 'error',
      // https://typescript-eslint.io/rules/no-unsafe-return/
      '@typescript-eslint/no-unsafe-return': 'error',
    },
  },
]);
