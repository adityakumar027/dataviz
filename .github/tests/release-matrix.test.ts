// scripts/release-matrix.sh: release-please outputs to the release build matrix.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test, type TestContext } from 'node:test';
import { DISCOVER, REPO, SCRIPTS, bash, errors, outputFile, readOutputs, tempDir, writeJson, writeText } from './helpers.ts';

const SCRIPT = join(SCRIPTS, 'release-matrix.sh');

const relationsPath = 'plugins/packages/@plugins/grafana-echarts/src/modules/relations';
const clockPath = 'plugins/packages/@plugins/grafana-clock-panel';
const config = {
	packages: {
		[relationsPath]: { component: 'grafana-relations-panel' },
		[clockPath]: { component: 'grafana-clock-panel' },
	},
};
const targets = [
	{ dir: 'plugins/packages/@plugins/grafana-echarts', pkg: '@plugins/grafana-echarts', id: 'grafana-relations-panel', script: 'build:relations', plugin_json: 'src/modules/relations/plugin.json' },
	{ dir: 'plugins/packages/@plugins/grafana-echarts', pkg: '@plugins/grafana-echarts', id: 'grafana-echarts-app', script: 'build', plugin_json: 'src/plugin.json' },
	{ dir: clockPath, pkg: 'grafana-clock-panel', id: 'grafana-clock-panel', script: 'build', plugin_json: 'src/plugin.json' },
];

// The Renderer: a release that is not a plugin, at the root path, so every commit in the repo counts for it.
const rendererConfig = { packages: { ...config.packages, '.': { component: 'grafana-echarts-renderer' } } };
const artifacts = [
	{
		dir: 'plugins/packages/@plugins/grafana-echarts',
		pkg: '@plugins/grafana-echarts',
		id: 'grafana-echarts-renderer',
		script: 'check:renderer',
		dist: 'dist-renderer',
		package_json: 'src/renderer/renderer.package.json',
	},
];
const pluginFields = { kind: 'plugin', dist: '', package_json: '', files: 'release-assets/*.zip\nrelease-assets/*.zip.sha1', notes: '' };
const rendererRelease = {
	kind: 'artifact',
	id: 'grafana-echarts-renderer',
	dir: 'plugins/packages/@plugins/grafana-echarts',
	pkg: '@plugins/grafana-echarts',
	script: 'check:renderer',
	dist: 'dist-renderer',
	package_json: 'src/renderer/renderer.package.json',
	tag: 'grafana-echarts-renderer/v0.1.0',
	sha: 'def456',
	version: '0.1.0',
	files: 'release-assets/files/*',
	notes: 'release-assets/notes/release-notes.md',
};

/**
 * release-please-action's outputs for the given releases, keyed by package path. As its setPathOutput does, the
 * root path `.` gets no prefix.
 */
function releaseOutputs(released: Record<string, { tag: string; sha: string; version: string }>): Record<string, string> {
	const outputs: Record<string, string> = {
		releases_created: String(Object.keys(released).length > 0),
		paths_released: JSON.stringify(Object.keys(released)),
	};
	for (const [path, release] of Object.entries(released)) {
		const prefix = path === '.' ? '' : `${path}--`;
		outputs[`${prefix}release_created`] = 'true';
		outputs[`${prefix}tag_name`] = release.tag;
		outputs[`${prefix}sha`] = release.sha;
		outputs[`${prefix}version`] = release.version;
	}
	return outputs;
}

function runReleaseMatrix(
	t: TestContext,
	outputs: Record<string, string>,
	{
		buildTargets = targets,
		releaseConfig = config,
		releaseArtifacts,
	}: { buildTargets?: unknown[]; releaseConfig?: unknown; releaseArtifacts?: unknown[] } = {}
) {
	const configFile = join(tempDir(t), 'release-please-config.json');
	writeJson(configFile, releaseConfig);
	const githubOutput = outputFile(t);
	const matrix = bash(SCRIPT, [], {
		env: {
			RELEASE_OUTPUTS: JSON.stringify(outputs),
			CONFIG: configFile,
			TARGETS: JSON.stringify(buildTargets),
			// Unset when the test gives none: the script then reads it as no artifacts.
			ARTIFACTS: releaseArtifacts === undefined ? undefined : JSON.stringify(releaseArtifacts),
			GITHUB_OUTPUT: githubOutput,
		},
	});
	const outputsWritten = readOutputs(githubOutput);
	const parse = (value: string | undefined) => (value === undefined ? undefined : JSON.parse(value));
	return {
		...matrix,
		configFile,
		releases: parse(outputsWritten.releases),
		plugins: parse(outputsWritten.plugins),
		artifacts: parse(outputsWritten.artifacts),
	};
}

describe('scripts/release-matrix.sh', () => {
	test('maps each released path to its plugin build target', (t) => {
		const matrix = runReleaseMatrix(
			t,
			releaseOutputs({
				[relationsPath]: { tag: 'grafana-relations-panel/v0.1.0', sha: 'abc123', version: '0.1.0' },
				[clockPath]: { tag: 'grafana-clock-panel/v3.3.0', sha: 'abc123', version: '3.3.0' },
			})
		);
		assert.equal(matrix.status, 0, matrix.stderr);
		assert.deepEqual(matrix.releases, [
			{
				...pluginFields,
				// Only a panel of this package has a spec: the upload fails for a glob that matches no file.
				files: `${pluginFields.files}\nrelease-assets/*.spec.json`,
				id: 'grafana-relations-panel',
				tag: 'grafana-relations-panel/v0.1.0',
				sha: 'abc123',
				version: '0.1.0',
				dir: 'plugins/packages/@plugins/grafana-echarts',
				pkg: '@plugins/grafana-echarts',
				script: 'build:relations',
			},
			{
				...pluginFields,
				id: 'grafana-clock-panel',
				tag: 'grafana-clock-panel/v3.3.0',
				sha: 'abc123',
				version: '3.3.0',
				dir: clockPath,
				pkg: 'grafana-clock-panel',
				script: 'build',
			},
		]);
		assert.deepEqual(matrix.plugins, matrix.releases);
		assert.deepEqual(matrix.artifacts, []);
	});

	test('a release of the ECharts app has no panel spec, because the app is not a panel', (t) => {
		const appPath = 'plugins/packages/@plugins/grafana-echarts';
		const matrix = runReleaseMatrix(
			t,
			releaseOutputs({ [appPath]: { tag: 'grafana-echarts-app/v0.1.0', sha: 'abc123', version: '0.1.0' } }),
			{ releaseConfig: { packages: { [appPath]: { component: 'grafana-echarts-app' } } } }
		);
		assert.equal(matrix.status, 0, matrix.stderr);
		assert.equal(matrix.releases[0].files, pluginFields.files);
	});

	test('is empty when nothing was released', (t) => {
		const matrix = runReleaseMatrix(t, releaseOutputs({}));
		assert.equal(matrix.status, 0, matrix.stderr);
		assert.deepEqual(matrix.releases, []);
		assert.deepEqual(matrix.plugins, []);
		assert.deepEqual(matrix.artifacts, []);
	});

	describe('a release that is not a plugin, at the root path', () => {
		const renderer = { releaseConfig: rendererConfig, releaseArtifacts: artifacts };

		test('released alone: reads the root outputs, which have no path prefix', (t) => {
			const matrix = runReleaseMatrix(
				t,
				releaseOutputs({ '.': { tag: 'grafana-echarts-renderer/v0.1.0', sha: 'def456', version: '0.1.0' } }),
				renderer
			);
			assert.equal(matrix.status, 0, matrix.stderr);
			assert.deepEqual(matrix.releases, [rendererRelease]);
			assert.deepEqual(matrix.artifacts, [rendererRelease]);
			assert.deepEqual(matrix.plugins, []);
		});

		test('released with a plugin: one entry in each build matrix, both in releases', (t) => {
			const matrix = runReleaseMatrix(
				t,
				releaseOutputs({
					'.': { tag: 'grafana-echarts-renderer/v0.1.0', sha: 'def456', version: '0.1.0' },
					[relationsPath]: { tag: 'grafana-relations-panel/v0.3.0', sha: 'abc123', version: '0.3.0' },
				}),
				renderer
			);
			assert.equal(matrix.status, 0, matrix.stderr);
			assert.deepEqual(
				matrix.releases.map((release: { id: string; kind: string; tag: string; sha: string }) => [release.id, release.kind, release.tag, release.sha]),
				[
					['grafana-echarts-renderer', 'artifact', 'grafana-echarts-renderer/v0.1.0', 'def456'],
					['grafana-relations-panel', 'plugin', 'grafana-relations-panel/v0.3.0', 'abc123'],
				]
			);
			assert.deepEqual(matrix.artifacts, [rendererRelease]);
			assert.deepEqual(
				matrix.plugins.map((release: { id: string }) => release.id),
				['grafana-relations-panel']
			);
		});

		test('passes the config check with nothing released', (t) => {
			const matrix = runReleaseMatrix(t, {}, renderer);
			assert.equal(matrix.status, 0, matrix.stderr);
			assert.deepEqual(matrix.releases, []);
		});

		test('fails when no package declares the release', (t) => {
			const matrix = runReleaseMatrix(t, {}, { releaseConfig: rendererConfig, releaseArtifacts: [] });
			assert.equal(matrix.status, 1);
			assert.match(errors(matrix.stdout)[0], /component 'grafana-echarts-renderer' matches no plugin that a package builds, and no plugin-ci.json release/);
		});

		test('fails when the outputs of a released path have no tag, so no job builds the default branch', (t) => {
			// What the root release looks like if it is read with a `.--` prefix.
			const outputs = { paths_released: '["."]', '.--tag_name': 'grafana-echarts-renderer/v0.1.0', '.--sha': 'def456', '.--version': '0.1.0' };
			const matrix = runReleaseMatrix(t, outputs, renderer);
			assert.equal(matrix.status, 1);
			assert.match(errors(matrix.stdout)[0], /released '\.' but its outputs have no tag_name, sha or version/);
			assert.equal(matrix.releases, undefined);
		});
	});

	test('fails for a package with no component, even when nothing was released', (t) => {
		const withUnnamed = { packages: { ...config.packages, 'plugins/packages/@plugins/unnamed': {} } };
		const matrix = runReleaseMatrix(t, releaseOutputs({}), { releaseConfig: withUnnamed });
		assert.equal(matrix.status, 1);
		assert.deepEqual(errors(matrix.stdout), [
			`::error file=${matrix.configFile}::release-please package 'plugins/packages/@plugins/unnamed' has no component (plugin id)`,
		]);
		assert.equal(matrix.releases, undefined);
	});

	test('fails for a component that no package builds, even when nothing was released', (t) => {
		const withoutClock = targets.filter((target) => target.id !== 'grafana-clock-panel');
		const matrix = runReleaseMatrix(t, releaseOutputs({}), { buildTargets: withoutClock });
		assert.equal(matrix.status, 1);
		assert.equal(errors(matrix.stdout).length, 1);
		assert.match(errors(matrix.stdout)[0], /component 'grafana-clock-panel' matches no plugin that a package builds/);
		assert.equal(matrix.releases, undefined);
	});

	test('checks the config with no release outputs at all, as the workflow does before release-please', (t) => {
		const matrix = runReleaseMatrix(t, {});
		assert.equal(matrix.status, 0, matrix.stderr);
		assert.deepEqual(matrix.releases, []);
	});
});

// Panels that compile the same shared code have one config each, with the same package path.
describe('one release-please config for each plugin', () => {
	const echartsPath = 'plugins/packages/@plugins/grafana-echarts';
	const pieTarget = { ...targets[0], id: 'piechart', script: 'build:pie' };

	const relationsOutputs = releaseOutputs({ [echartsPath]: { tag: 'grafana-relations-panel/v0.4.0', sha: 'abc123', version: '0.4.0' } });
	const pieOutputs = releaseOutputs({ [echartsPath]: { tag: 'piechart/v0.3.0', sha: 'def456', version: '0.3.0' } });

	/** Runs the script with a config for the Relations panel, then one for the Pie panel, and these outputs. */
	function runBothPanels(t: TestContext, outputs: unknown[]) {
		const dir = tempDir(t);
		const configs = ['grafana-relations-panel', 'piechart'].map((component) => {
			const file = join(dir, `${component}.json`);
			writeJson(file, { packages: { [echartsPath]: { component } } });
			return file;
		});
		const githubOutput = outputFile(t);
		const matrix = bash(SCRIPT, [], {
			env: {
				RELEASE_OUTPUTS: JSON.stringify(outputs),
				CONFIG: configs.join(' '),
				TARGETS: JSON.stringify([...targets, pieTarget]),
				GITHUB_OUTPUT: githubOutput,
			},
		});
		return { matrix, githubOutput };
	}

	test('fails when the outputs are in another order than the configs, so no tag gets the build of the other panel', (t) => {
		const { matrix, githubOutput } = runBothPanels(t, [pieOutputs, relationsOutputs]);
		assert.equal(matrix.status, 1);
		assert.match(errors(matrix.stdout)[0], /released 'piechart\/v0\.3\.0', which is not a tag of component 'grafana-relations-panel'/);
		assert.equal(readOutputs(githubOutput).releases, undefined);
	});

	test('fails when a config has no outputs entry', (t) => {
		const { matrix } = runBothPanels(t, [relationsOutputs]);
		assert.equal(matrix.status, 1);
		assert.match(errors(matrix.stdout)[0], /RELEASE_OUTPUTS has 1 entries, but CONFIG names 2 configs/);
	});

	test('reads each config with the outputs of its own run', (t) => {
		const { matrix, githubOutput } = runBothPanels(t, [relationsOutputs, pieOutputs]);
		assert.equal(matrix.status, 0, matrix.stderr);
		assert.deepEqual(
			JSON.parse(readOutputs(githubOutput).plugins).map((release: { id: string; tag: string; sha: string }) => [release.id, release.tag, release.sha]),
			[
				['grafana-relations-panel', 'grafana-relations-panel/v0.4.0', 'abc123'],
				['piechart', 'piechart/v0.3.0', 'def456'],
			]
		);
	});

	// release-please has no shared config, and a merged release PR with one config's pending label stops that
	// config from opening release PRs. So the sections are copies, and no two configs have the same labels.
	// A panel config also lists feat and fix once for each commit scope its changelog shows.
	test('the configs of this repo have the same changelog sections and their own labels', () => {
		const workflow = readFileSync(join(REPO, '.github/workflows/release-please.yml'), 'utf8');
		const files = [...new Set(workflow.match(/release-please-config[\w.-]*\.json/g))];
		assert.equal(files.length, 5, files.join(' '));
		const configs = files.map((file) => JSON.parse(readFileSync(join(REPO, file), 'utf8')));
		type Section = { section: string; type: string; scope?: string };
		const unscoped = (config: Record<string, Section[]>) =>
			config['changelog-sections'].filter((entry) => !entry.scope).map(({ section, type }) => ({ section, type }));
		const scopes = (config: Record<string, Section[]>, type: string): string[] =>
			config['changelog-sections'].flatMap((entry) => (entry.scope && entry.type === type ? [entry.scope] : []));
		for (const config of configs) {
			assert.deepEqual(unscoped(config), unscoped(configs[0]));
			// A scope with feat and no fix (or the reverse) would drop half of its entries.
			assert.deepEqual(scopes(config, 'feat'), scopes(config, 'fix'));
			// The standalone build tooling ships in both panels, so each panel config shows its scope.
			if (scopes(config, 'feat').length > 0) {
				assert.ok(scopes(config, 'feat').includes('build'), 'a panel config must show the build scope');
			}
			// The title check rejects an uppercase scope, so no config lists one.
			for (const scope of scopes(config, 'feat')) {
				assert.equal(scope, scope.toLowerCase(), `the scope ${scope} must be lowercase`);
			}
			// The first entry that matches a commit wins. So the entry with no scope must come after the
			// scoped ones, or it takes every commit, and it must be hidden, or it shows every commit.
			const sections: Array<Section & { hidden?: boolean }> = config['changelog-sections'];
			for (const type of scopes(config, 'feat').length > 0 ? ['feat', 'fix'] : []) {
				const rest = sections.findIndex((entry) => !entry.scope && entry.type === type);
				const lastScoped = sections.map((entry) => Boolean(entry.scope) && entry.type === type).lastIndexOf(true);
				assert.ok(rest > lastScoped, `${type}: the entry with no scope must come after the scoped entries`);
				assert.equal(sections[rest].hidden, true, `${type}: the entry with no scope must be hidden`);
			}
		}
		for (const key of ['label', 'release-label']) {
			const labels = configs.map((config) => config[key]);
			assert.equal(new Set(labels).size, labels.length, `${key}: ${labels.join(', ')}`);
		}
	});
});

// Exercise the same metadata handoff as the release workflow, with only pnpm replaced.
test('preserves discovered standalone arguments through the release build', (t) => {
  const discovery = bash(DISCOVER, ['plugins/packages/@plugins']);
  assert.equal(discovery.status, 0, discovery.stderr);
  const matrix = runReleaseMatrix(t, releaseOutputs({
    [relationsPath]: { tag: 'grafana-relations-panel/v0.1.0', sha: 'abc123', version: '0.1.0' },
  }), { buildTargets: JSON.parse(discovery.stdout).targets });
  assert.equal(matrix.status, 0, matrix.stderr);
  const release = matrix.releases[0];
  assert.deepEqual(release.args, ['grafana-relations-panel']);
  const root = tempDir(t);
  const log = join(root, 'pnpm.log');
  writeText(join(root, 'pnpm'), '#!/usr/bin/env bash\nprintf "%s\\n" "$*" >> "$PNPM_LOG"\n', { executable: true });
  const build = bash(join(SCRIPTS, 'build-target.sh'), [], { env: {
    PATH: `${root}:${process.env.PATH}`, PNPM_LOG: log,
    PKG: release.pkg, SCRIPT: release.script, SCRIPT_ARGS: JSON.stringify(release.args),
  } });
  assert.equal(build.status, 0, build.stderr);
  assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), [
    'run build --filter @plugins/grafana-echarts^... --summarize',
    '--filter @plugins/grafana-echarts run build:standalone grafana-relations-panel',
  ]);
});

test('preserves positional arguments for artifact releases', (t) => {
  const matrix = runReleaseMatrix(t, releaseOutputs({
    '.': { tag: 'grafana-echarts-renderer/v0.1.0', sha: 'def456', version: '0.1.0' },
  }), { releaseConfig: rendererConfig, releaseArtifacts: [{ ...artifacts[0], args: ['--profile'] }] });
  assert.equal(matrix.status, 0, matrix.stderr);
  assert.deepEqual(matrix.artifacts[0].args, ['--profile']);
});

// Unregistered packages must not reach signing, attachment, or catalog publishing.
test('rejects outputs from a release-disabled package', (t) => {
	const matrix = runReleaseMatrix(t, { paths_released: JSON.stringify(['disabled/pie']) });
	assert.notEqual(matrix.status, 0);
	assert.ok(matrix.stdout.includes("release-please reported unregistered package 'disabled/pie'"), matrix.stdout);
	assert.equal(matrix.releases, undefined);
});
