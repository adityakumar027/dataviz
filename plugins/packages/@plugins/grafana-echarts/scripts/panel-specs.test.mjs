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
import { completeSpec, panelSpecsFile, panelSpecsProblems, sampleValues } from './panel-specs.mjs';
import { chartOptionsFile, panelVersions } from './renderer-chart-options.mjs';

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

      // The check of `delivery.46` tries only an empty value map (`sampleValues`), so this one has a value.
      const mappings = [{ type: 'value', options: { 0: { text: 'Down' } } }];
      const correct = {
        type: id,
        fieldConfig: { defaults: { color: { mode: 'fixed', fixedColor: 'red' }, mappings } },
      };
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

describe('panel-specs.json', () => {
  const chartOptions = chartOptionsFile();
  const STAT = 'grafana-echartsstat-panel';
  /** The problems of the file after `change`, which gets a copy. */
  const problemsAfter = (change) => {
    const file = structuredClone(panelSpecsFile());
    change(file.panels);
    return panelSpecsProblems(file, chartOptions);
  };

  test('has the complete spec of each panel, and obeys the contract', () => {
    const { panels } = panelSpecsFile();
    assert.deepEqual(Object.keys(panels).sort(), Object.keys(panelVersions()).sort());
    assert.deepEqual(panels[STAT], completeSpec(STAT));
    assert.deepEqual(panelSpecsProblems({ panels }, chartOptions), []);
  });

  for (const [name, change, problem] of [
    ['a missing panel', (panels) => delete panels[STAT], /^panels: .*, expected .*grafana-echartsstat-panel/],
    ['a panel that has no chart', (panels) => (panels['other-panel'] = panels[STAT]), /^panels: .*other-panel/],
    [
      'a spec that is not a JSON Schema',
      (panels) => (panels[STAT].properties.options.type = 'objekt'),
      /^grafana-echartsstat-panel: schema is invalid/,
    ],
    [
      // Nothing uses the definition, but another validator can read it.
      'a reference to no place in the spec',
      (panels) => (panels[STAT].$defs.unused = { $ref: 'grafana-common.json#/$defs/none' }),
      /^grafana-echartsstat-panel: can't resolve reference grafana-common.json#\/\$defs\/none /,
    ],
    [
      'a reference to no place in the shared definitions',
      (panels) => (panels[STAT].$defs['grafana-common.json'].$defs.unused = { $ref: '#/$defs/none' }),
      /^grafana-echartsstat-panel: can't resolve reference #\/\$defs\/none from id grafana-common.json$/,
    ],
    [
      'a reference to another file',
      (panels) => delete panels[STAT].$defs['grafana-common.json'],
      /^grafana-echartsstat-panel: can't resolve reference grafana-common.json#/,
    ],
    ['a spec that accepts no type', (panels) => delete panels[STAT].required, /: does not require type$/],
    [
      'a spec that accepts the type of another panel',
      (panels) => (panels[STAT].properties.type = { enum: [STAT, 'stat'] }),
      /: accepts a type that is not the panel ID$/,
    ],
    [
      'a panel option with fewer values than chart-options.json',
      (panels) => panels[STAT].properties.options.properties.colorMode.enum.pop(),
      /^charts\.stat\.options colorMode: the spec does not accept "/,
    ],
    [
      'a field option with a limit that chart-options.json does not have',
      (panels) => (panels[STAT].$defs.fieldOptions.properties.min = { type: 'number', maximum: 10 }),
      /^charts\.stat\.fieldConfig min: the spec does not accept 1000000$/,
    ],
  ]) {
    test(`fails for ${name}`, () => {
      const problems = problemsAfter(change);
      assert.ok(problems.length > 0);
      assert.match(problems[0], problem);
    });
  }

  test('the values of the check are values of each schema in chart-options.json', () => {
    const ajv = new Ajv2020({ strict: false });
    for (const { options, fieldConfig } of Object.values(chartOptions.charts)) {
      for (const { path, schema } of [...options, ...fieldConfig]) {
        const values = sampleValues(schema);
        assert.ok(values.length > 0, path);
        values.forEach((value) => assert.ok(ajv.validate(schema, value), `${path} ${JSON.stringify(value)}`));
      }
    }
  });

  test('a schema that the check cannot read throws, so no option passes unchecked', () => {
    assert.throws(() => sampleValues({ const: 1 }), /no values for the schema {"const":1}/);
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
