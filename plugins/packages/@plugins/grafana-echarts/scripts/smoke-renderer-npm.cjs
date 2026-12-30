// Bundle the packed README example as a host would. Never resolve a workspace entry.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { join, resolve } = require('node:path');
const { chromium } = require('@playwright/test');
const webpack = require('webpack');
require('ts-node').register({
  transpileOnly: true,
  skipProject: true,
  compilerOptions: { module: 'commonjs', target: 'es2022', esModuleInterop: true },
});
const harness = require('../webpack.renderer-harness.config.ts').default;

async function smoke(dir) {
  const [archive] = JSON.parse(
    execFileSync('npm', ['pack', './dist-renderer-npm', '--ignore-scripts', '--json', '--pack-destination', dir], {
      encoding: 'utf8',
    })
  );
  const pkg = join(dir, 'node_modules/@grafana/viz-renderer');
  mkdirSync(pkg, { recursive: true });
  execFileSync('tar', ['-xzf', join(dir, archive.filename), '--strip-components=1', '-C', pkg]);
  const notice = 'renderer.js.LICENSE.txt';
  assert.deepEqual(readFileSync(join(pkg, notice)), readFileSync(join('dist-renderer', notice)));
  const consumer = join(dir, 'consumer.mts');
  const fromConsumer = createRequire(consumer);
  const manifest = JSON.parse(readFileSync('dist-renderer/renderer.manifest.json', 'utf8'));
  assert.throws(() => fromConsumer.resolve('@grafana/viz-renderer/icons.json'), {
    code: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
  });
  const artifacts = ['icons.json', 'chart-options.json', 'renderer.manifest.json'];
  if ('panelSpecsSha256' in manifest) {
    artifacts.push('panel-specs.json');
  }
  for (const file of artifacts) {
    const exported = fromConsumer.resolve(`@grafana/viz-renderer/artifacts/${file}`);
    assert.deepEqual(readFileSync(exported), readFileSync(join('dist-renderer', file)));
  }
  writeFileSync(
    consumer,
    `
    import { render } from '@grafana/viz-renderer';
    import { render as standalone } from '@grafana/viz-renderer/standalone';
    import { initializeECharts } from '@grafana/viz-renderer/runtime';
    import { registerHeatmapCellsShape } from '@grafana/viz-renderer/echarts';
    import * as core from 'echarts/core';
    import { defaultModules, defaultExtensions } from '@grafana/viz-renderer/echarts/defaults';
    initializeECharts(core, defaultModules, defaultExtensions).register(registerHeatmapCellsShape);
    const draw: typeof render = standalone;
    const chart = draw(document.body, {}, { onState: state => console.log(state) });
    chart.update({});
    chart.destroy();
  `
  );
  execFileSync(
    process.execPath,
    [require.resolve('typescript/bin/tsc'), '--strict', '--noEmit', '--module', 'nodenext', consumer],
    { stdio: 'inherit' }
  );
  const example = readFileSync(join(pkg, 'README.md'), 'utf8')
    .split('```js\n')
    .find((block) => block.startsWith('import { render }'))
    .split('```')[0];
  const browser = await chromium.launch();
  try {
    for (const standalone of [false, true]) {
      const entry = join(dir, 'app.mjs');
      const host = `
        import * as core from 'echarts/core';
        import { initializeECharts } from '@grafana/viz-renderer/runtime';
        import { registerHeatmapCellsShape } from '@grafana/viz-renderer/echarts';
        const { register } = initializeECharts(core, []);
        register(registerHeatmapCellsShape);
        window.series = () => core.getInstanceByDom(container.querySelector('[_echarts_instance_]'))?.getOption().series[0];
        window.hasSeries = name => !!core.ComponentModel.getClass('series', name);
      `;
      const source = standalone ? example : example.replace('viz-renderer/standalone', 'viz-renderer') + host;
      const target = standalone ? '@grafana/viz-renderer/standalone' : '@grafana/viz-renderer';
      writeFileSync(
        entry,
        source +
          `
        import { version, specVersions, optionalControls } from '${target}';
        window.contract = { version, specVersions, optionalControls };
        window.changeChart = () => chart.update({ ...spec, panel: { type: 'grafana-echartsgauge-panel' } });
        window.destroyChart = () => chart.destroy();
      `
      );
      const base = harness();
      const output = { ...base.output, asyncChunks: true, path: join(dir, 'out'), filename: 'app.js' };
      await new Promise((done, fail) =>
        webpack({ ...base, mode: 'development', devtool: false, entry, output }, (error, stats) => {
          if (error || stats.hasErrors()) {
            fail(error || new Error(stats.toString({ all: false, errors: true })));
          } else {
            done();
          }
        })
      );
      const page = await browser.newPage();
      const scripts = [];
      const pageErrors = [];
      page.on('pageerror', (error) => pageErrors.push(error));
      await page.route('**/*', (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path === '/') {
          return route.fulfill({
            contentType: 'text/html',
            body: '<meta charset="utf-8"><body><script src="/app.js"></script></body>',
          });
        }
        if (!/^\/[\w.-]+\.js$/.test(path)) {
          return route.abort();
        }
        scripts.push(path);
        return route.fulfill({ path: join(output.path, path) });
      });
      // Freeze React's clock so a Suspense retry timer cannot hide a blank first paint.
      // Chunk downloads and the browser's task queue still run in real time.
      await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
      await page.clock.pauseAt(new Date('2026-01-01T00:00:10Z'));
      await page.goto('http://localhost/');
      await page.waitForSelector('[data-viz-state="ready"]', { timeout: 15000 });
      assert.deepEqual(await page.evaluate(() => window.contract), {
        version: JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')).version,
        specVersions: JSON.parse(readFileSync('src/renderer/specVersions.json', 'utf8')),
        optionalControls: [],
      });
      if (standalone) {
        assert.deepEqual(scripts, ['/app.js']);
      } else {
        assert.ok(scripts.length > 1);
        assert.ok(!scripts.some((path) => path.includes('gauge-')));
        assert.ok(await page.evaluate(() => window.hasSeries('line') && !window.hasSeries('gauge')));
        await page.evaluate(() => window.changeChart());
        await page.waitForFunction(() => window.hasSeries('gauge') && window.series()?.type === 'gauge');
      }
      await page.evaluate(() => window.destroyChart());
      assert.equal(await page.locator('canvas').count(), 0);
      await page.close();
      assert.deepEqual(pageErrors, []);
    }
  } finally {
    await browser.close();
  }
}

const dir = mkdtempSync(resolve('node_modules/.renderer-'));
smoke(dir).finally(() => rmSync(dir, { recursive: true, force: true }));
