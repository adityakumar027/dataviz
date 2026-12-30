// Makes the published panel specs from the checked-in files of `src/spec/`: the spec of one panel for the release of
// that panel, and `panel-specs.json` of the Renderer (`delivery.45`) with its checks (`delivery.46`).
// Usage: node scripts/panel-specs.mjs <target id of plugin-ci.json> <output directory>
// The release workflow runs it for the release of a panel. `renderer-manifest.mjs` writes `panel-specs.json`, and
// `check-renderer-bundle.mjs` runs the checks. See docs/renderer.md, Panel specs.
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { chartOptionsFile, panelVersions } from './renderer-chart-options.mjs';

const require = createRequire(import.meta.url);
// https://ajv.js.org/json-schema.html#draft-2020-12
const Ajv2020 = require('ajv/dist/2020');
const CHART_ROWS = require('@grafana/viz-contract/registry/chart-types.json').charts;

export const PANEL_SPECS_FILE = 'panel-specs.json';
const readJson = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));

/**
 * The spec of the panel `sourceId` as one complete file: with the version of the panel, the version of Grafana that
 * the options come from, the ID of the released plugin, and the shared definitions. The `$ref` values do not change,
 * because a schema in `$defs` keeps its `$id`:
 * https://json-schema.org/understanding-json-schema/structuring#bundling
 */
export function completeSpec(sourceId, releasedId = sourceId) {
  const spec = readJson(`../src/spec/${sourceId}.json`);
  const common = readJson('../src/spec/grafana-common.json');
  spec['x-panel'] = {
    ...spec['x-panel'],
    id: releasedId,
    version: panelVersions()[sourceId],
    grafanaVersion: readJson('../package.json').dependencies['@grafana/data'],
  };
  spec.properties.type.const = releasedId;
  spec.$defs = { ...spec.$defs, [common.$id]: common };
  return spec;
}

/** The content of `panel-specs.json` (`delivery.45`): the complete spec of each panel of `chart-options.json`. */
export function panelSpecsFile() {
  const ids = Object.keys(chartOptionsFile().panels);
  return { panels: Object.fromEntries(ids.map((id) => [id, completeSpec(id)])) };
}

/**
 * Values that a `schema` of `chart-options.json` accepts: each value of an enum, the limits of a number, and each
 * property of an object. It throws for a schema that it cannot read.
 * It gives no key that the schema does not list. The contract permits no schema for such a key, so the schema of a
 * value map accepts each key with each value, and a spec accepts only a `ValueMappingResult`.
 * shortcut: a number has two or three values, so a spec that rejects only a value between them passes.
 */
export function sampleValues(schema) {
  if (schema.enum) {
    return schema.enum;
  }
  if (schema.anyOf) {
    return schema.anyOf.flatMap(sampleValues);
  }
  if (Array.isArray(schema.type)) {
    return schema.type.flatMap((type) => sampleValues({ ...schema, type }));
  }
  const { minimum = -1e6, maximum = 1e6 } = schema;
  switch (schema.type) {
    case 'integer':
      return [minimum, maximum];
    case 'number':
      return [minimum, (minimum + maximum) / 2 + 0.25, maximum].filter((value) => value <= maximum);
    case 'string':
      return ['', 'text'];
    case 'boolean':
      return [true, false];
    case 'null':
      return [null];
    case 'array': {
      const items = schema.items ? sampleValues(schema.items) : ['text'];
      return [[], items, ...items.map((item) => [item])];
    }
    case 'object': {
      const parts = Object.entries(schema.properties ?? {}).map(([key, part]) => [key, sampleValues(part)]);
      const required = Object.fromEntries(
        parts.filter(([key]) => schema.required?.includes(key)).map(([key, values]) => [key, values[0]])
      );
      return [required, ...parts.flatMap(([key, values]) => values.map((value) => ({ ...required, [key]: value })))];
    }
    default:
      throw new Error(`no values for the schema ${JSON.stringify(schema)}`);
  }
}

/** An object with `value` at a path with dots: `text.size` gives `{ text: { size: value } }`. */
const objectAt = (path, value) => path.split('.').reduceRight((inner, key) => ({ [key]: inner }), value);

/** The cases of `delivery.46` that `file` fails, but not the hash. An empty list means that the file is correct. */
export function panelSpecsProblems(file, chartOptions) {
  const problems = [];
  const expected = Object.keys(chartOptions.panels).sort();
  if (!isDeepStrictEqual(Object.keys(file.panels).sort(), expected)) {
    problems.push(`panels: ${Object.keys(file.panels).join(', ')}, expected ${expected.join(', ')}`);
  }
  const validators = new Map();
  for (const [id, spec] of Object.entries(file.panels)) {
    // One instance for each spec, because each spec has a schema with the `$id` of `grafana-common.json`.
    const ajv = new Ajv2020({ strict: true, allowUnionTypes: true });
    ajv.addKeyword('x-panel');
    try {
      ajv.addSchema(spec, 'spec');
      // ajv finds a broken `$ref` only in a schema that it compiles, so compile also the definitions that nothing uses.
      for (const schema of [spec, ...Object.values(spec.$defs ?? {}).filter(({ $id }) => $id)]) {
        Object.keys(schema.$defs ?? {}).forEach((name) => ajv.getSchema(`${schema.$id ?? 'spec'}#/$defs/${name}`));
      }
      validators.set(id, ajv.getSchema('spec'));
    } catch (error) {
      problems.push(`${id}: ${error.message}`);
      continue;
    }
    if (!spec.required?.includes('type')) {
      problems.push(`${id}: does not require type`);
    }
    if (spec.properties?.type?.const !== id) {
      problems.push(`${id}: accepts a type that is not the panel ID`);
    }
  }
  for (const { name, panel } of CHART_ROWS) {
    const validate = validators.get(panel);
    for (const list of validate ? ['options', 'fieldConfig'] : []) {
      for (const { path, schema } of chartOptions.charts[name][list]) {
        const rejected = sampleValues(schema).find((value) => {
          const values = objectAt(path, value);
          return !validate({ type: panel, [list]: list === 'options' ? values : { defaults: values } });
        });
        if (rejected !== undefined) {
          problems.push(`charts.${name}.${list} ${path}: the spec does not accept ${JSON.stringify(rejected)}`);
        }
      }
    }
  }
  return problems;
}

// Node runs the real path of a symlinked script, so compare with the real path of argv[1].
if (import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [id, outputDir] = process.argv.slice(2);
  const target = readJson('../plugin-ci.json').targets.find((entry) => entry.id === id);
  const sourceId = target?.sourceId ?? target?.id;
  if (!outputDir || !(sourceId in panelVersions())) {
    console.error(
      `Usage: panel-specs.mjs <target id> <output directory>. ${id} is not a panel target of plugin-ci.json`
    );
    process.exit(1);
  }
  const spec = completeSpec(sourceId, id);
  const file = join(outputDir, `${id}-${spec['x-panel'].version}.spec.json`);
  writeFileSync(file, `${JSON.stringify(spec, null, 2)}\n`);
  console.log(`Wrote ${file}`);
}
