#!/usr/bin/env node
// Writes the manifest (`delivery.2`), `chart-options.json` (`delivery.16`) and `panel-specs.json` (`delivery.45`), and
// copies `src/renderer/renderer.package.json` (`renderer.9`), with the Renderer version, next to the Renderer bundle.
// It also copies the license and the types of the contract, so `dist-renderer/` has each file of a release.
// Run it after the bundle build: `pnpm run build:renderer` runs both. See docs/renderer.md.
import { createHash } from 'node:crypto';
import { copyFileSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { satisfies } from 'semver';
import { PANEL_SPECS_FILE, panelSpecsFile } from './panel-specs.mjs';
import { CHART_OPTIONS_FILE, chartOptionsFile } from './renderer-chart-options.mjs';

const PACKAGE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

/** The directory of the installed viz contract package (`@grafana/viz-contract`). */
export const CONTRACT_DIR = dirname(createRequire(import.meta.url).resolve('@grafana/viz-contract/package.json'));

/** The output directory: `RENDERER_DIST_DIR` of `webpack.renderer.config.ts`. */
export const DIST_DIR = join(PACKAGE_DIR, 'dist-renderer');
export const BUNDLE_FILE = 'renderer.js';
export const MANIFEST_FILE = 'renderer.manifest.json';
/** The SVG of each icon, for the icon cache of the App (`delivery.9`). `renderer-icons.mjs` writes it. */
export const ICONS_FILE = 'icons.json';
/** The types of the module: a copy of `renderer-api.d.ts` of the installed contract. */
export const TYPES_FILE = 'renderer.d.ts';
export const TYPES_SOURCE = join(CONTRACT_DIR, 'renderer-api.d.ts');
export const LICENSE_FILE = 'LICENSE';
export const LICENSE_SOURCE = join(PACKAGE_DIR, LICENSE_FILE);

/** The files of a release: all of `dist-renderer/`. A consumer needs no file from another place. */
export const RELEASE_FILES = [
  BUNDLE_FILE,
  // The license comments of the bundled packages. Webpack moves them out of the bundle into this file.
  // https://webpack.js.org/plugins/terser-webpack-plugin/#extractcomments
  `${BUNDLE_FILE}.LICENSE.txt`,
  MANIFEST_FILE,
  'package.json',
  ICONS_FILE,
  CHART_OPTIONS_FILE,
  PANEL_SPECS_FILE,
  TYPES_FILE,
  LICENSE_FILE,
];

/**
 * The version of the Renderer. release-please writes this file in a release PR, with a newline at the end
 * (`.github/actions/RELEASES.md`). The webpack configuration, `jest-setup.js` and `index.test.ts` read it too.
 */
export const VERSION_FILE = join(PACKAGE_DIR, 'src/renderer/version.txt');
export function readVersion(text = readFileSync(VERSION_FILE, 'utf8')) {
  const version = text.trim();
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
    throw new Error(`src/renderer/version.txt: ${JSON.stringify(version)} is not a version`);
  }
  return version;
}

/** The names that are missing from a list of the files in `dist-renderer/`, and the names that a release does not have. */
export function releaseFileProblems(names) {
  const missing = RELEASE_FILES.filter((name) => !names.includes(name));
  const extra = names.filter((name) => !RELEASE_FILES.includes(name));
  return [...missing.map((name) => `${name} is missing`), ...extra.map((name) => `${name} is not a release file`)];
}

/**
 * The checked-in `package.json` of the Renderer, without `version`. The build copies it next to the bundle and adds
 * the version of `src/renderer/version.txt`.
 */
export const PACKAGE_TEMPLATE = join(PACKAGE_DIR, 'src/renderer/renderer.package.json');
export const readTemplate = () => readJson(PACKAGE_TEMPLATE);

/**
 * The packages that the App gives (`renderer.9`): the `peerDependencies` of the template. The bundle imports them with
 * bare specifiers, and the bundle check fails if it imports another package.
 */
export const PEER_PACKAGES = Object.keys(readTemplate().peerDependencies);

export const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

/** The values that the manifest and the generated `package.json` must have, from their sources. */
export function expectedValues() {
  const pkg = readJson(join(PACKAGE_DIR, 'package.json'));
  // The version of each peer that the bundle was built and tested against.
  const installedPeers = Object.fromEntries(
    PEER_PACKAGES.map((name) => {
      const version = pkg.dependencies[name];
      if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) {
        throw new Error(`package.json: dependency ${name} must have an exact version, not ${version}`);
      }
      return [name, version];
    })
  );
  return {
    // The same file as `__RENDERER_VERSION__` of the bundle, so the manifest and the `version` export agree.
    version: readVersion(),
    contractVersion: readJson(join(CONTRACT_DIR, 'package.json')).version,
    // `parseSpec.ts` reads the same file, so the manifest and the `specVersions` export agree.
    specVersions: readJson(join(PACKAGE_DIR, 'src/renderer/specVersions.json')),
    license: pkg.license,
    exports: {
      '.': `./${BUNDLE_FILE}`,
      [`./${MANIFEST_FILE}`]: `./${MANIFEST_FILE}`,
      [`./${ICONS_FILE}`]: `./${ICONS_FILE}`,
    },
    installedPeers,
  };
}

/**
 * True when a range accepts an exact version. Any range that `semver` reads works: a caret range, or a range such as
 * `>=13.3.0 <13.4.0` where a later release of a peer does not build.
 */
export function rangeAccepts(range, version) {
  return typeof range === 'string' && satisfies(version, range);
}

/** The fields of the template that differ from their sources. An empty list means that the template is correct. */
export function templateProblems(template = readTemplate(), expected = expectedValues()) {
  const problems = [];
  if (Object.hasOwn(template, 'version')) {
    problems.push('version: remove it, because the build adds the version of src/renderer/version.txt');
  }
  if (template.private !== true) {
    problems.push(`private: must be true, not ${JSON.stringify(template.private)}`);
  }
  for (const field of ['license', 'exports']) {
    if (!isDeepStrictEqual(template[field], expected[field])) {
      problems.push(`${field}: ${JSON.stringify(template[field])}, expected ${JSON.stringify(expected[field])}`);
    }
  }
  // The range is a promise to the App, so a person sets its lowest version. It only has to accept the installed
  // version: a Renovate bump of package.json inside the range passes and does not raise the minimum for the App.
  for (const [name, version] of Object.entries(expected.installedPeers)) {
    const range = template.peerDependencies?.[name];
    if (!rangeAccepts(range, version)) {
      problems.push(
        `peerDependencies.${name}: ${JSON.stringify(range)} does not accept ${version} of package.json. ` +
          `Set a range that accepts it, for example ${JSON.stringify(`^${version}`)}.`
      );
    }
  }
  return problems;
}

/**
 * Writes `chart-options.json`, `panel-specs.json`, the manifest and the `package.json`, copies the types and the
 * license, and returns the manifest and the `package.json`.
 * It throws when the template differs from its sources.
 */
export function writeRendererPackage() {
  const expected = expectedValues();
  const template = readTemplate();
  const problems = templateProblems(template, expected);
  if (problems.length > 0) {
    throw new Error(`src/renderer/renderer.package.json:\n  ${problems.join('\n  ')}`);
  }
  const { version, contractVersion, specVersions } = expected;
  // `delivery.16`: `chart-options.json` is next to the manifest, and the manifest has its hash (`delivery.21`).
  const chartOptionsPath = join(DIST_DIR, CHART_OPTIONS_FILE);
  writeFileSync(chartOptionsPath, `${JSON.stringify(chartOptionsFile(), null, 2)}\n`);
  // `delivery.45`: the same for `panel-specs.json`. With no indents, because mcp-grafana has the file in its binary.
  const panelSpecsPath = join(DIST_DIR, PANEL_SPECS_FILE);
  writeFileSync(panelSpecsPath, `${JSON.stringify(panelSpecsFile())}\n`);
  const manifest = {
    version,
    sha256: sha256(join(DIST_DIR, BUNDLE_FILE)),
    chartOptionsSha256: sha256(chartOptionsPath),
    panelSpecsSha256: sha256(panelSpecsPath),
    contractVersion,
    specVersions,
  };
  // Not a workspace package: `private` stops a publish by mistake.
  const { name, ...rest } = template;
  const packageJson = { name, version, ...rest };
  writeFileSync(join(DIST_DIR, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(join(DIST_DIR, 'package.json'), `${JSON.stringify(packageJson, null, 2)}\n`);
  copyFileSync(TYPES_SOURCE, join(DIST_DIR, TYPES_FILE));
  copyFileSync(LICENSE_SOURCE, join(DIST_DIR, LICENSE_FILE));
  return { manifest, packageJson };
}

// Node runs the real path of a symlinked script, so compare with the real path of argv[1].
if (import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const { manifest } = writeRendererPackage();
  console.log(`${MANIFEST_FILE}: version ${manifest.version}, sha256 ${manifest.sha256}`);
}
