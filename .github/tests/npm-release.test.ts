import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { SCRIPTS, bash, git, tempDir, writeJson, writeText } from './helpers.ts';

function setup(t: TestContext) {
	const cwd = tempDir(t);
	git(cwd, 'init', '-q', '-b', 'main');
	const commit = (version: string) => {
		writeJson(join(cwd, 'plugins/packages/@grafana/table/package.json'), { name: '@grafana/table', version });
		writeJson(join(cwd, 'plugins/packages/@grafana/viz-ui/package.json'), { name: '@grafana/viz-ui', version });
		git(cwd, 'add', '.');
		git(cwd, 'commit', '-qm', version);
		return git(cwd, 'rev-parse', 'HEAD');
	};
	const checkout = (tag: string, name = '@grafana/table', dryRun = false) =>
		bash(join(SCRIPTS, 'npm-release.sh'), ['prepare'], {
			cwd,
			env: { TAG: tag, PACKAGE: name, DRY_RUN: String(dryRun), GITHUB_OUTPUT: join(cwd, 'output') },
		});
	return { cwd, commit, checkout };
}

test('Viz UI publishes only from a matching release tag and allows previews on main', (t) => {
	const { cwd, commit, checkout } = setup(t);
	const name = '@grafana/viz-ui';
	commit('0.0.0');
	assert.notEqual(checkout('', name).status, 0);
	assert.equal(checkout('', name, true).status, 0);
	const sha = commit('0.1.0');
	git(cwd, 'tag', 'grafana-viz-ui/v0.1.0');
	commit('0.1.1');
	const result = checkout('grafana-viz-ui/v0.1.0', name);
	assert.equal(result.status, 0, result.stderr);
	assert.equal(git(cwd, 'rev-parse', 'HEAD'), sha);
	assert.match(readFileSync(join(cwd, 'output'), 'utf8'), /workspace=@grafana\/viz-ui\nversion=0\.1\.0\n$/);
});

test('Table publication checks out the release even after main advances', (t) => {
	const { cwd, commit, checkout } = setup(t);
	const sha = commit('0.1.1');
	git(cwd, 'tag', 'grafana-table/v0.1.1');
	commit('0.1.2');
	const result = checkout('grafana-table/v0.1.1');
	assert.equal(result.status, 0, result.stderr);
	assert.equal(git(cwd, 'rev-parse', 'HEAD'), sha);
});

test('Table publication rejects other refs, unrelated package tags, missing tags and version mismatches', (t) => {
	const { cwd, commit, checkout } = setup(t);
	commit('0.1.1');
	git(cwd, 'tag', 'grafana-viz-ui/v0.1.1');
	git(cwd, 'tag', 'grafana-table/v0.1.2');
	for (const tag of ['main', 'grafana-viz-ui/v0.1.1', 'grafana-table/v0.1.1', 'grafana-table/v0.1.2']) {
		assert.notEqual(checkout(tag).status, 0, tag);
	}
});

test('Table publication rejects tags outside main', (t) => {
	const { cwd, commit, checkout } = setup(t);
	const main = commit('0.1.1');
	git(cwd, 'switch', '-c', 'other');
	commit('0.1.2');
	git(cwd, 'tag', 'grafana-table/v0.1.2');
	git(cwd, 'switch', 'main');
	assert.notEqual(checkout('grafana-table/v0.1.2').status, 0);
	assert.equal(git(cwd, 'rev-parse', 'HEAD'), main);
});

test('manual publication rejects a prerelease version on main', (t) => {
	const { commit, checkout } = setup(t);
	commit('0.2.0-beta.1');
	assert.notEqual(checkout('').status, 0);
});

test('manual publication selects the workspace and version on main only for an allowed package', (t) => {
	const { cwd, commit, checkout } = setup(t);
	commit('0.1.1');
	assert.notEqual(checkout('', '').status, 0);
	assert.notEqual(checkout('', '@grafana/unknown').status, 0);
	assert.equal(checkout('').status, 0);
	assert.equal(readFileSync(join(cwd, 'output'), 'utf8'), 'workspace=@grafana/table\nversion=0.1.1\n');
});

function packFixture(t: TestContext, cwd: string, manifest: { name: string; version: string }) {
	writeText(join(cwd, 'pnpm'), '#!/bin/bash\nif [[ $1 == pack ]]; then cp "$RUNNER_TEMP/fixture.tgz" "$3/"; fi\n', {
		executable: true,
	});
	return function pack(overrides = {}) {
		const dir = tempDir(t);
		writeJson(join(cwd, 'package/package.json'), { ...manifest, ...overrides });
		execFileSync('tar', ['-czf', join(dir, 'fixture.tgz'), 'package'], { cwd });
		return bash(join(SCRIPTS, 'npm-release.sh'), ['pack'], {
			cwd,
			env: { PACKAGE: manifest.name, EXPECTED_VERSION: manifest.version, RUNNER_TEMP: dir, PATH: cwd + ':' + process.env.PATH },
		});
	};
}

test('publication checks the packed identity, repository and build outputs', (t) => {
	const cwd = tempDir(t);
	const manifest = {
		name: '@grafana/table',
		version: '0.1.1',
		repository: { url: 'https://github.com/grafana/dataviz.git' },
	};
	writeText(join(cwd, 'packages/@grafana/table/package.json'), '{}');
	const pack = packFixture(t, cwd, manifest);
	writeText(join(cwd, 'package/dist/index.js'), '');
	assert.notEqual(pack().status, 0);
	writeText(join(cwd, 'package/dist/index.d.ts'), '');
	const result = pack();
	assert.equal(result.status, 0, result.stderr);
	for (const override of [{ name: 'other' }, { version: '0.1.2' }, { private: true }, { repository: { url: 'other' } }]) {
		assert.notEqual(pack(override).status, 0);
	}
});

test('renderer publication uses the private release version and requires a matching live tag', (t) => {
	const { cwd, commit, checkout } = setup(t);
	const name = '@grafana/viz-renderer';
	writeText(join(cwd, 'plugins/packages/@plugins/grafana-echarts/src/renderer/version.txt'), '0.30.0\n');
	commit('0.1.0');
	git(cwd, 'tag', 'grafana-echarts-renderer/v0.30.0');
	git(cwd, 'tag', 'grafana-echarts-renderer/v0.29.0');
	assert.notEqual(checkout('', name).status, 0);
	assert.notEqual(checkout('grafana-echarts-renderer/v0.29.0', name).status, 0);
	assert.equal(checkout('grafana-echarts-renderer/v0.30.0', name).status, 0);
	assert.equal(readFileSync(join(cwd, 'output'), 'utf8'), 'workspace=@plugins/grafana-echarts\nversion=0.30.0\n');
});

test('a renderer dry run accepts an empty tag on main', (t) => {
	const { cwd, commit, checkout } = setup(t);
	writeText(join(cwd, 'plugins/packages/@plugins/grafana-echarts/src/renderer/version.txt'), '0.30.0\n');
	commit('0.1.0');
	const result = checkout('', '@grafana/viz-renderer', true);
	assert.equal(result.status, 0, result.stderr);
});

test('renderer publication packs the complete staged directory and checks export targets', (t) => {
	const cwd = tempDir(t);
	const staged = join(cwd, 'packages/@plugins/grafana-echarts/dist-renderer-npm');
	const manifest = {
		name: '@grafana/viz-renderer',
		version: '0.30.0',
		repository: { url: 'https://github.com/grafana/dataviz.git' },
		exports: { '.': { import: './renderer.js', types: './renderer.d.ts' }, './artifacts/icons.json': './icons.json' },
	};
	const pack = packFixture(t, cwd, manifest);
	writeJson(join(staged, 'package.json'), manifest);
	for (const root of [staged, join(cwd, 'package')]) {
		writeText(join(root, 'renderer.js'), '');
		writeText(join(root, 'icons.json'), '{}');
	}
	assert.match(pack().stdout, /Missing renderer.d.ts/);
	for (const root of [staged, join(cwd, 'package')]) {
		writeText(join(root, 'renderer.d.ts'), '');
	}
	const chunk = 'chunks/family-abc123.js';
	writeText(join(staged, chunk), '');
	assert.notEqual(pack().status, 0);
	writeText(join(cwd, 'package', chunk), '');
	const result = pack();
	assert.equal(result.status, 0, result.stdout + result.stderr);
	writeText(join(cwd, 'package/unexpected.js'), '');
	assert.notEqual(pack().status, 0);
});
