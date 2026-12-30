// Use the panel bundler to verify the public entry with and without one extension.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import webpack from 'webpack';

const typescript = {
  resolve: {
    extensions: ['.ts', '.js'],
    modules: [resolve('src/lib/echarts'), resolve('node_modules'), 'node_modules'],
  },
  module: {
    rules: [{ test: /\.ts$/, loader: 'swc-loader', options: { jsc: { parser: { syntax: 'typescript' } } } }],
  },
};

test('the shared preset only imports common ECharts components, features and renderers', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'echarts-shared-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const stats = await promisify(webpack)({
    ...typescript,
    mode: 'production',
    entry: resolve('src/lib/echarts/extensions/shared.ts'),
    output: { path: dir, library: { type: 'commonjs2' } },
    externals: [
      ({ request }, callback) => {
        if (!/^echarts(\/|$)/.test(request)) {
          return callback();
        }
        if (!['echarts/components', 'echarts/features', 'echarts/renderers'].includes(request)) {
          return callback(new Error(`Keep ${request} out of the shared preset`));
        }
        return callback(null, request);
      },
    ],
  });
  assert.equal(stats.hasErrors(), false, stats.toString({ all: false, errors: true }));
});

test('a custom ECharts initializer bundles only the selected Grafana extensions', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'echarts-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const entry = {};
  for (const name of ['bare', 'heatmap']) {
    entry[name] = join(dir, name + '.mjs');
    const heatmap = name === 'heatmap' ? "export { registerHeatmapCellsShape } from 'extensions/index.ts';" : '';
    writeFileSync(entry[name], `export { initializeECharts } from 'extensions/initializeECharts.ts'; ${heatmap}`);
  }

  const stats = await promisify(webpack)({
    mode: 'production',
    entry,
    output: { path: dir, filename: '[name].js', library: { type: 'commonjs2' } },
    ...typescript,
    plugins: [
      new webpack.NormalModuleReplacementPlugin(/^echarts(\/|$)/, ({ request }) => {
        throw new Error(`The initializer must not import ${request}`);
      }),
    ],
  });
  assert.equal(stats.hasErrors(), false, stats.toString({ all: false, errors: true }));
  const ids = (name) => readFileSync(join(dir, name + '.js'), 'utf8').match(/@grafana\/[a-z-]+/g) ?? [];
  assert.deepEqual(ids('bare'), ['@grafana/echarts-initializer']);
  assert.deepEqual(ids('heatmap').sort(), ['@grafana/echarts-initializer', '@grafana/heatmap-cells']);
});
