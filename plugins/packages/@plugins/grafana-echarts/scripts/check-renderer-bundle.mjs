#!/usr/bin/env node
// The bundle checks of the Renderer (`delivery.2`, `delivery.5`, `delivery.6`, `renderer.9`, no `@grafana/runtime`
// module), and the checks of `chart-options.json` (`delivery.20`, `delivery.24`) and `panel-specs.json`
// (`delivery.46`).
// Usage: node scripts/check-renderer-bundle.mjs [--no-build]
// It builds the bundle with webpack stats, writes the manifest, then checks the files in `dist-renderer/`.
// The `delivery.6` and `delivery.2` checks compare the manifest with the functions that wrote it. So they find a
// difference only with --no-build, for example in the files of an earlier build.
// With --no-build, it checks the files that are there and skips the checks that need the stats.
// With EXPECT_VERSION set, it fails if the manifest does not have that version. The release workflow sets it to the
// version of the tag.
// See docs/renderer.md. https://webpack.js.org/api/stats/
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { gzipSync } from 'node:zlib';
import {
  BUNDLE_FILE,
  CONTRACT_DIR,
  DIST_DIR,
  ICONS_FILE,
  LICENSE_FILE,
  LICENSE_SOURCE,
  MANIFEST_FILE,
  PEER_PACKAGES,
  TYPES_FILE,
  TYPES_SOURCE,
  expectedValues,
  readTemplate,
  releaseFileProblems,
  sha256,
  templateProblems,
  writeRendererPackage,
} from './renderer-manifest.mjs';
import { scriptImports } from './bundle-imports.mjs';
import { PANEL_SPECS_FILE, panelSpecsFile, panelSpecsProblems } from './panel-specs.mjs';
import { CHART_OPTIONS_FILE, chartOptionsFile, chartOptionsProblems, coreProblems } from './renderer-chart-options.mjs';
import { iconProblems, writeIcons } from './renderer-icons.mjs';

const PACKAGE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

/** The one `new Function` that is known: the JSON fallback of the ECharts geo loader, after a `JSON.parse` test. */
const KNOWN_NEW_FUNCTION = /new Function\("return \("\+/y;

const failures = [];
const check = (rule, ok, text) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${rule}: ${text}`);
  if (!ok) {
    failures.push(rule);
  }
};

/**
 * Builds the bundle and returns the webpack stats, or null when the build fails. It does not exit, because
 * `process.exit` skips the `finally` that deletes the stats folder.
 */
function build() {
  const dir = mkdtempSync(join(tmpdir(), 'renderer-stats-'));
  const statsPath = join(dir, 'stats.json');
  try {
    const result = spawnSync('pnpm', ['exec', 'webpack', '-c', './webpack.renderer.config.ts', `--json=${statsPath}`], {
      cwd: PACKAGE_DIR,
      stdio: 'inherit',
    });
    // With --json, webpack prints no errors, so print the errors of the stats.
    let stats;
    try {
      stats = readJson(statsPath);
    } catch {
      console.error(`webpack wrote no stats (exit ${result.status})`);
      return null;
    }
    if (result.status !== 0 || stats.errors.length > 0) {
      stats.errors.forEach((error) => console.error(error.message));
      console.error(`webpack failed (exit ${result.status})`);
      return null;
    }
    // The bundle always has echarts. Without it, the checks of the bundled modules pass with no modules.
    if (!modulePaths(stats).some((path) => packageOf(path)?.name === 'echarts')) {
      console.error('webpack stats list no module of echarts, so the checks of the bundled modules cannot run');
      return null;
    }
    return stats;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The file paths of all the modules in the stats, with the modules that webpack joined. */
function modulePaths(stats) {
  const paths = [];
  const walk = (modules = []) =>
    modules.forEach((module) => {
      // A joined module has the name `<first module> + <n> modules`.
      paths.push(module.name.split(' + ')[0]);
      walk(module.modules);
    });
  walk(stats.modules);
  return paths;
}

/** The package of a path in `node_modules`, and the path in the package. */
function packageOf(path) {
  const i = path.lastIndexOf('node_modules/');
  if (i < 0) {
    return undefined;
  }
  const match = /^((?:@[^/]+\/)?[^/]+)\/(.*)$/.exec(path.slice(i + 'node_modules/'.length));
  return match ? { name: match[1], file: match[2] } : undefined;
}

const packageName = (specifier) => specifier.match(/^((?:@[^/]+\/)?[^/]+)/)[1];

const noBuild = process.argv.includes('--no-build');
const stats = noBuild ? undefined : build();
if (stats === null) {
  process.exit(1);
}
if (!noBuild) {
  writeRendererPackage();
  writeIcons();
}

const bundlePath = join(DIST_DIR, BUNDLE_FILE);
const code = readFileSync(bundlePath, 'utf8');
const manifest = readJson(join(DIST_DIR, MANIFEST_FILE));
const packageJson = readJson(join(DIST_DIR, 'package.json'));
const expected = expectedValues();

// contract-rule: delivery.6. The manifest hash is the hash of the bundle.
const hash = sha256(bundlePath);
check('delivery.6', manifest.sha256 === hash, `manifest sha256 ${manifest.sha256}, bundle sha256 ${hash}`);

// delivery.2: the manifest fields have the values of their sources.
for (const field of ['version', 'contractVersion', 'specVersions']) {
  const ok = isDeepStrictEqual(manifest[field], expected[field]);
  check(
    'delivery.2',
    ok,
    `manifest ${field} ${JSON.stringify(manifest[field])}, expected ${JSON.stringify(expected[field])}`
  );
}
check('delivery.2', packageJson.version === manifest.version, `package.json version ${packageJson.version}`);
// A release build: the manifest has the version of the tag.
const expectVersion = process.env.EXPECT_VERSION;
if (expectVersion) {
  check(
    'release',
    manifest.version === expectVersion,
    `manifest version ${manifest.version}, EXPECT_VERSION ${expectVersion}`
  );
}

// `dist-renderer/` is the release: each release file, and no other file.
const fileProblems = releaseFileProblems(readdirSync(DIST_DIR));
check(
  'release',
  fileProblems.length === 0,
  `dist-renderer/ ${fileProblems.join('; ') || 'has the release files only'}`
);
for (const [file, source] of [
  [TYPES_FILE, TYPES_SOURCE],
  [LICENSE_FILE, LICENSE_SOURCE],
]) {
  const path = join(DIST_DIR, file);
  const same = !fileProblems.includes(`${file} is missing`) && sha256(path) === sha256(source);
  check('release', same, `${file} ${same ? 'is' : 'is not'} a copy of its source`);
}
// renderer.9: each peer range of the checked-in `src/renderer/renderer.package.json` accepts the version in the
// package `package.json`.
const problems = templateProblems();
check('renderer.9', problems.length === 0, `renderer.package.json ${problems.join('; ') || 'agrees with its sources'}`);

// contract-rule: renderer.9. The bundle imports only the peers, and the generated package.json lists each one.
// The bundle imports react, so no imports means that the scan did not find them.
const { staticImports, reexports, dynamicImports } = scriptImports(code);
const imports = [...staticImports, ...reexports];
const notPeers = imports.filter(
  (specifier) => !Object.hasOwn(packageJson.peerDependencies ?? {}, packageName(specifier))
);
check(
  'renderer.9',
  imports.length > 0 && notPeers.length === 0,
  imports.length === 0
    ? 'found no bare imports in the bundle'
    : `bare imports ${imports.join(', ')}${notPeers.length ? `; not peers: ${notPeers.join(', ')}` : ''}`
);
check(
  'renderer.9',
  isDeepStrictEqual(packageJson.peerDependencies, readTemplate().peerDependencies),
  `peerDependencies ${JSON.stringify(packageJson.peerDependencies)} are those of renderer.package.json`
);
// A dynamic import loads a file, which the sandbox cannot do (`renderer.7`).
const computedImports = dynamicImports.filter((specifier) => specifier === null).length;
check(
  'renderer.9',
  dynamicImports.length === 0,
  `${dynamicImports.length} dynamic imports${computedImports ? `, ${computedImports} with a computed target` : ''}`
);

// contract-rule: delivery.5. Report the gzip size. Fail only when the contract gives a limit.
const gzipBytes = gzipSync(readFileSync(bundlePath)).length;
const limit = readJson(join(CONTRACT_DIR, 'registry/constants.json')).maxBundleGzipBytes.value;
const sizeText = `gzip size ${gzipBytes} bytes (${(gzipBytes / 1024).toFixed(1)} KiB)`;
if (typeof limit === 'number') {
  check('delivery.5', gzipBytes <= limit, `${sizeText}, maxBundleGzipBytes ${limit}`);
} else {
  check('delivery.5', true, `${sizeText}, maxBundleGzipBytes has no value, so the size only reports`);
}

// contract-rule: delivery.9. `icons.json` is next to the manifest, with `<dir>/<name>` keys and SVG values.
const iconsPath = join(DIST_DIR, ICONS_FILE);
const iconIssues = iconProblems(readJson(iconsPath));
check(
  'delivery.9',
  iconIssues.length === 0,
  `${ICONS_FILE} ${iconIssues.join('; ') || 'has the shape of the contract'}`
);

// contract-rule: delivery.11. Report the gzip size of `icons.json`. It never fails, and `delivery.5` does not count it.
const iconsGzipBytes = gzipSync(readFileSync(iconsPath)).length;
check(
  'delivery.11',
  true,
  `${ICONS_FILE} gzip size ${iconsGzipBytes} bytes (${(iconsGzipBytes / 1024).toFixed(1)} KiB), not in maxBundleGzipBytes`
);

// contract-rule: delivery.21. The manifest has the hash of `chart-options.json` (a case of `delivery.20`).
const chartOptionsPath = join(DIST_DIR, CHART_OPTIONS_FILE);
const chartOptionsHash = sha256(chartOptionsPath);
check(
  'delivery.21',
  manifest.chartOptionsSha256 === chartOptionsHash,
  `manifest chartOptionsSha256 ${manifest.chartOptionsSha256}, ${CHART_OPTIONS_FILE} sha256 ${chartOptionsHash}`
);
// contract-rule: delivery.20. The file validates against its schema, each default validates, the file follows
// `delivery.17`, and the charts are the rows of `chart-types.json`.
// contract-rule: delivery.23. `panels` has the version of the panel of each chart.
// contract-rule: delivery.24. `panels` has exactly those panels. The versions come from the sources that wrote
// them, so this check cannot find a wrong version. `check-panel-versions.mjs` compares them with the built
// `plugin.json` files, in the `Plugin CI` workflow.
const chartOptions = readJson(chartOptionsPath);
const chartOptionsIssues = chartOptionsProblems(chartOptions);
check(
  'delivery.20',
  chartOptionsIssues.length === 0,
  `${CHART_OPTIONS_FILE} ${chartOptionsIssues.join('; ') || 'obeys the contract'}`
);
// contract-rule: delivery.26. Each `core` follows the limits.
// contract-rule: delivery.27. The core panel of the chart has an option at each `core`, and the option accepts each
// value of the `schema`. The check does not know the meaning of a value (`delivery.25`).
const coreIssues = coreProblems(chartOptions);
check(
  'delivery.27',
  coreIssues.length === 0,
  `${CHART_OPTIONS_FILE} core ${coreIssues.join('; ') || 'agrees with the core panels'}`
);
// The file has the checked-in `src/renderer/chartOptions.json`, which the Jest check of `delivery.19` reads.
const sameCharts = isDeepStrictEqual(chartOptions, chartOptionsFile());
check(
  'delivery.16',
  sameCharts,
  `${CHART_OPTIONS_FILE} ${sameCharts ? 'has' : 'does not have'} the charts of src/renderer/chartOptions.json`
);

// contract-rule: delivery.46. Each spec is complete, accepts only its panel, and accepts the options of its charts.
const panelSpecsPath = join(DIST_DIR, PANEL_SPECS_FILE);
const panelSpecs = readJson(panelSpecsPath);
const panelSpecsIssues = panelSpecsProblems(panelSpecs, chartOptions);
check(
  'delivery.46',
  panelSpecsIssues.length === 0,
  `${PANEL_SPECS_FILE} ${panelSpecsIssues.join('; ') || 'obeys the contract'}`
);
const panelSpecsHash = sha256(panelSpecsPath);
check(
  'delivery.46',
  manifest.panelSpecsSha256 === panelSpecsHash,
  `manifest panelSpecsSha256 ${manifest.panelSpecsSha256}, ${PANEL_SPECS_FILE} sha256 ${panelSpecsHash}`
);
// contract-rule: delivery.45. The file has the checked-in specs of `src/spec/`, which the Jest tests read.
const sameSpecs = isDeepStrictEqual(panelSpecs, panelSpecsFile());
check(
  'delivery.45',
  sameSpecs,
  `${PANEL_SPECS_FILE} ${sameSpecs ? 'has' : 'does not have'} the specs of src/spec/, ${gzipSync(readFileSync(panelSpecsPath)).length} bytes with gzip`
);

// The bundle uses no eval. The sandbox test excuses an eval report only for the peer probe of the App.
const evals = code.match(/(?<![\w$.])eval\s*\(/g) ?? [];
const newFunctions = [...code.matchAll(/new Function\s*\(/g)].filter((match) => {
  KNOWN_NEW_FUNCTION.lastIndex = match.index;
  return !KNOWN_NEW_FUNCTION.test(code);
});
check(
  'renderer.6',
  evals.length === 0 && newFunctions.length === 0,
  `${evals.length} eval calls, ${newFunctions.length} unknown new Function calls`
);

if (stats) {
  const packages = modulePaths(stats).map(packageOf).filter(Boolean);
  // renderer.9: the bundle has no copy of a peer.
  const peerCopies = [...new Set(packages.filter((p) => PEER_PACKAGES.includes(p.name)).map((p) => p.name))];
  check('renderer.9', peerCopies.length === 0, `bundled peer packages: ${peerCopies.join(', ') || 'none'}`);
  // Decision 4: no `@grafana/runtime` module. `webpack.renderer.config.ts` replaces the Grafana services.
  const runtime = [...new Set(packages.filter((p) => p.name === '@grafana/runtime').map((p) => p.file))];
  check('decision 4', runtime.length === 0, `@grafana/runtime modules: ${runtime.join(', ') || 'none'}`);
} else {
  console.log('skip renderer.9 (bundled peers), decision 4 (@grafana/runtime modules): --no-build has no stats');
}

if (failures.length > 0) {
  console.error(`${failures.length} checks failed`);
  process.exit(1);
}
