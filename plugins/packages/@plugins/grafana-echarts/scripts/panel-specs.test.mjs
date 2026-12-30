// Tests of the published panel specs. Run: node --test 'scripts/*.test.mjs' (`pnpm run test:ci` runs it after Jest).
// https://nodejs.org/api/test.html
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { completeSpec } from './panel-specs.mjs';
import { panelVersions } from './renderer-chart-options.mjs';

const require = createRequire(import.meta.url);
// https://ajv.js.org/json-schema.html#draft-2020-12
const Ajv2020 = require('ajv/dist/2020');

const readJson = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const PIE = 'grafana-echartsparttowhole-panel';

/** The errors of a panel for `spec`. `shared` has the files that the spec points to. */
function specErrors(spec, panel, shared = []) {
  const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
  ajv.addKeyword('x-panel');
  shared.forEach((schema) => ajv.addSchema(schema));
  const validate = ajv.compile(spec);
  validate(panel);
  return (validate.errors ?? []).map(({ instancePath, keyword, params }) => ({ instancePath, keyword, params }));
}

describe('a complete spec', () => {
  for (const [id, version] of Object.entries(panelVersions())) {
    test(`of ${id} has the versions, and gives the same errors as the two files`, () => {
      const source = readJson(`../src/spec/${id}.json`);
      const common = readJson('../src/spec/grafana-common.json');
      const spec = completeSpec(id);
      const grafanaVersion = require('@grafana/data/package.json').version;
      assert.deepEqual(spec['x-panel'], { ...source['x-panel'], version, grafanaVersion });

      const correct = { type: id, fieldConfig: { defaults: { color: { mode: 'fixed', fixedColor: 'red' } } } };
      assert.deepEqual(specErrors(spec, correct), []);
      assert.deepEqual(specErrors(source, correct, [common]), []);

      const wrong = {
        type: 'stat',
        options: { noSuchOption: true },
        fieldConfig: {
          defaults: { color: { mode: 'palete-classic' }, mappings: [{ type: 'value', options: { 9: { txt: 'x' } } }] },
        },
      };
      const errors = specErrors(spec, wrong);
      assert.ok(errors.some(({ instancePath }) => instancePath === '/fieldConfig/defaults/color/mode'));
      assert.deepEqual(errors, specErrors(source, wrong, [common]));
    });
  }

  test('of a panel with a different released ID accepts only the released ID', () => {
    const spec = completeSpec(PIE, 'piechart');
    assert.equal(spec['x-panel'].id, 'piechart');
    assert.deepEqual(specErrors(spec, { type: 'piechart' }), []);
    assert.deepEqual(
      specErrors(spec, { type: PIE }).map(({ instancePath, keyword }) => `${instancePath} ${keyword}`),
      ['/type const']
    );
  });
});

describe('the command line', () => {
  /** Runs the script for `target`. Gives the result and the content of each file that it wrote. */
  const run = (t, target) => {
    const dir = mkdtempSync(join(tmpdir(), 'panel-specs-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const script = fileURLToPath(new URL('./panel-specs.mjs', import.meta.url));
    const { status, stderr } = spawnSync(process.execPath, [script, target, dir], { encoding: 'utf8' });
    const files = readdirSync(dir).map((name) => [name, JSON.parse(readFileSync(join(dir, name), 'utf8'))]);
    return { status, stderr, files };
  };

  for (const [target, sourceId] of [
    ['grafana-relations-panel', 'grafana-relations-panel'],
    ['piechart', PIE],
  ]) {
    test(`writes the spec of ${target}`, (t) => {
      const { status, stderr, files } = run(t, target);
      assert.equal(status, 0, stderr);
      const name = `${target}-${panelVersions()[sourceId]}.spec.json`;
      assert.deepEqual(files, [[name, completeSpec(sourceId, target)]]);
    });
  }

  for (const target of ['no-such-panel', 'grafana-echarts-app']) {
    test(`fails for ${target}, which has no spec`, (t) => {
      const { status, stderr, files } = run(t, target);
      assert.equal(status, 1);
      assert.match(stderr, new RegExp(`${target} is not a panel target of plugin-ci.json`));
      assert.deepEqual(files, []);
    });
  }
});
