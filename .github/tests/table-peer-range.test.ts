// The @grafana/ui peer ranges of @grafana/table and of the Renderer (#830).
// The table of @grafana/ui 13.4.0 does not build: nine of its TableNG files
// import @grafana/data/internal, and @grafana/data does not export it. After
// #670 each Renderer bundle imports TableNG, so the Renderer fails with 13.4
// too, for a chart as well. A `^13.3.0` range accepts 13.4.0, so an install
// gives no warning; the ranges are written out here so that widening one back
// to 13.4 fails this test. Remove it when the table builds with 13.4 (#665).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { REPO } from './helpers.ts';

const TABLE = join(REPO, 'plugins/packages/@grafana/table/package.json');
const RENDERER = join(REPO, 'plugins/packages/@plugins/grafana-echarts/src/renderer/renderer.package.json');

const TABLE_RANGE = '>=13.3.0 <13.4.0';
const RENDERER_RANGE = '>=13.3.0 <13.4.0';

/** The peer ranges of a package.json. */
function peers(path: string): Record<string, string> {
	return JSON.parse(readFileSync(path, 'utf8')).peerDependencies as Record<string, string>;
}

describe('the @grafana/ui peer ranges', () => {
	test('@grafana/table accepts 13.3 and not 13.4', () => {
		assert.equal(peers(TABLE)['@grafana/ui'], TABLE_RANGE);
	});

	test('the Renderer accepts 13.3 and not 13.4 for @grafana/ui and @grafana/data', () => {
		const range = peers(RENDERER);
		assert.equal(range['@grafana/ui'], RENDERER_RANGE);
		assert.equal(range['@grafana/data'], RENDERER_RANGE);
	});
});
