// Verify the npm runtime contracts after the build emits both entries.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { scriptImports } from './bundle-imports.mjs';

function dependencies(file) {
  const { staticImports, reexports, dynamicImports } = scriptImports(readFileSync(`dist-renderer-npm/${file}`, 'utf8'));
  return [...new Set([...staticImports, ...reexports, ...dynamicImports])].sort();
}

assert.deepEqual(dependencies('standalone.js'), [], 'Standalone must work without host packages');
// Follow static edges separately so a transitive import cannot pull series into startup.
function graph(entry, lazy) {
  const seen = new Set();
  const peers = new Set();
  function visit(file) {
    if (seen.has(file)) {
      return;
    }
    seen.add(file);
    const { staticImports, reexports, dynamicImports } = scriptImports(
      readFileSync(join('dist-renderer-npm', file), 'utf8')
    );
    for (const name of [...staticImports, ...reexports, ...(lazy ? dynamicImports : [])]) {
      assert.ok(name, 'Chunk imports must have literal paths');
      if (name.startsWith('.')) {
        visit(join(dirname(file), name));
      } else {
        peers.add(name);
      }
    }
  }
  visit(entry);
  return peers;
}
assert.ok(!graph('renderer.js', false).has('echarts/charts'), 'Series must load on demand');
const shared = [...graph('renderer.js', true)].sort();
assert.deepEqual(
  shared.filter((name) => name.startsWith('echarts')),
  ['echarts/charts', 'echarts/components', 'echarts/core', 'echarts/features', 'echarts/renderers']
);

// The preset and individual extensions must work without the React renderer.
const extensions = await import('../dist-renderer-npm/echarts/index.js');
const manifest = JSON.parse(readFileSync('dist-renderer-npm/package.json', 'utf8'));
const preset = await import(`../dist-renderer-npm/${manifest.exports['./echarts/defaults'].import}`);
const runtime = manifest.exports['./runtime'];
assert.deepEqual(dependencies(runtime.import), [], 'Runtime must work without host packages');
const { initializeECharts } = await import(`../dist-renderer-npm/${runtime.import}`);
assert.equal(typeof initializeECharts, 'function');
assert.equal(extensions.initializeECharts, undefined);
assert.deepEqual(preset.defaultExtensions, [extensions.registerEdgeLabels]);
