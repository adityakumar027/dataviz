// Makes the published spec of a panel from the checked-in files of `src/spec/`.
// Usage: node scripts/panel-specs.mjs <target id of plugin-ci.json> <output directory>
// The release workflow attaches the file to the release of the panel. See docs/renderer.md, Panel specs.
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { panelVersions } from './renderer-chart-options.mjs';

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
