// Keep the contract release private. Only this separate directory is for npm.
import { build } from 'esbuild';
import { mkdirSync, rmSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

import { CHART_OPTIONS_FILE } from './renderer-chart-options.mjs';
import {
  BUNDLE_FILE,
  DIST_DIR,
  LICENSE_FILE,
  ICONS_FILE,
  MANIFEST_FILE,
  RELEASE_FILES,
  TYPES_FILE,
} from './renderer-manifest.mjs';

const out = 'dist-renderer-npm';
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
const { version, license, peerDependencies } = JSON.parse(readFileSync(join(DIST_DIR, 'package.json'), 'utf8'));
peerDependencies.echarts = '~6.1.0';
const artifacts = [ICONS_FILE, CHART_OPTIONS_FILE, MANIFEST_FILE];
if (RELEASE_FILES.includes('panel-specs.json')) {
  artifacts.push('panel-specs.json');
}
for (const file of [LICENSE_FILE, `${BUNDLE_FILE}.LICENSE.txt`, ...artifacts, TYPES_FILE]) {
  copyFileSync(join(DIST_DIR, file), join(out, file));
}
copyFileSync('docs/renderer-npm.md', join(out, 'README.md'));

const pkg = {
  name: '@grafana/viz-renderer',
  version,
  license,
  repository: { type: 'git', url: 'https://github.com/grafana/dataviz.git' },
  publishConfig: { access: 'public' },
  type: 'module',
  // The echarts/ modules only define extensions. The renderer entries install them.
  sideEffects: ['./renderer.js', './standalone.js', './chunks/*.js'],
  types: './renderer.d.ts',
  exports: {
    './runtime': { types: './echarts/initializeECharts.d.ts', import: './echarts/initializeECharts.js' },
    './echarts': { types: './echarts/index.d.ts', import: './echarts/index.js' },
    './echarts/defaults': { types: './echarts/shared.d.ts', import: './echarts/shared.js' },
    ...Object.fromEntries(artifacts.map((file) => [`./artifacts/${file}`, `./${file}`])),
    '.': { types: './renderer.d.ts', import: './renderer.js' },
    './standalone': { types: './renderer.d.ts', import: './standalone.js' },
  },
  peerDependencies,
  // Standalone requires no host packages.
  peerDependenciesMeta: Object.fromEntries(Object.keys(peerDependencies).map((name) => [name, { optional: true }])),
};
writeFileSync(join(out, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');

// Keep native import() boundaries and named peer imports for the host bundler.
// The standalone entry uses the private, single-file webpack build.
await build({
  entryPoints: { renderer: 'src/renderer/index.ts' },
  outdir: out,
  chunkNames: 'chunks/[name]-[hash]',
  bundle: true,
  splitting: true,
  format: 'esm',
  target: 'es2020',
  minify: true,
  external: [...Object.keys(peerDependencies), '@emotion/*'],
  define: {
    __PLUGIN_ID__: JSON.stringify('grafana-echarts-app'),
    __RENDERER_VERSION__: JSON.stringify(version),
  },
  tsconfigRaw: { compilerOptions: { baseUrl: './src' } },
  plugins: [
    {
      name: 'renderer-adapters',
      setup(builder) {
        builder.onResolve({ filter: /^lib\/echarts\/(charts\/registry|loadFamily)$/ }, () => ({
          path: resolve('src/renderer/adapters/echarts/sharedRegistry.ts'),
        }));
        builder.onResolve({ filter: /\/(LazyPanel|GrafanaPanelServices)$/ }, ({ path }) => ({
          path: resolve('src/renderer', basename(path) + '.tsx'),
        }));
      },
    },
  ],
});
