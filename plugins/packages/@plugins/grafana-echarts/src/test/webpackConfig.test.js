const fs = require('fs');
const path = require('path');

const targets = require('../../plugin-ci.json').targets.filter((target) => target.standalone);

const config = require('../../webpack.config').default;

const pluginsNamed = (plugins, name) => plugins.filter((plugin) => plugin?.constructor.name === name);

// Reads every file as usual, except the Relations package.json, which gets a
// version the echarts package.json does not have.
const withRelationsVersion = (version) => {
  const relationsPackagePath = path.resolve(process.cwd(), 'src/modules/relations/package.json');
  const readFileSync = fs.readFileSync;
  return jest.spyOn(fs, 'readFileSync').mockImplementation((filePath, ...options) => {
    if (filePath === relationsPackagePath) {
      return JSON.stringify({ name: 'grafana-relations-panel', version });
    }
    return readFileSync(filePath, ...options);
  });
};

describe('webpack configuration', () => {
  it.each(targets)('builds $id with its own entry, identity, and version', async (target) => {
    const directory = path.dirname(target.pluginJson);
    const { version } = require(path.resolve(directory, 'package.json'));
    for (const selector of [target.id, target.standalone.key]) {
      const standalone = await config({ production: true, standalone: selector });
      expect(standalone.entry).toEqual({ module: path.resolve(directory, 'module.tsx') });
      expect(standalone.output).toEqual(
        expect.objectContaining({
          filename: '[name].js',
          publicPath: `public/plugins/${target.id}/`,
          uniqueName: target.id,
        })
      );
      const [copy] = pluginsNamed(standalone.plugins, 'CopyPlugin');
      const source = JSON.parse(fs.readFileSync(target.pluginJson, 'utf8'));
      const manifest = JSON.parse(copy.patterns[0].transform());
      expect(manifest).toEqual({
        ...source,
        id: target.id,
        name: target.manifest?.name ?? source.name,
        info: { ...source.info, description: target.manifest?.description ?? source.info?.description },
      });
      expect(JSON.parse(fs.readFileSync(target.pluginJson, 'utf8'))).toEqual(source);
      const [banner] = pluginsNamed(standalone.plugins, 'BannerPlugin');
      expect(banner.options.banner).toBe(`/* [create-plugin] plugin: ${target.id}@${version} */`);
    }
  });

  it('accepts a new standalone target from metadata without webpack changes', async () => {
    const read = fs.readFileSync;
    const exists = fs.existsSync;
    const root = process.cwd();
    const metadata = JSON.parse(read(path.join(root, 'plugin-ci.json'), 'utf8'));
    metadata.targets.push({
      id: 'grafana-future-panel',
      pluginJson: 'src/modules/future/plugin.json',
      standalone: { key: 'future', readme: 'modules/future/README.md' },
    });
    const readSpy = jest.spyOn(fs, 'readFileSync').mockImplementation((file, ...options) => {
      if (file === path.join(root, 'plugin-ci.json')) {
        return JSON.stringify(metadata);
      }
      if (file === path.join(root, 'src/modules/future/plugin.json')) {
        return JSON.stringify({
          id: 'grafana-future-panel',
          type: 'panel',
          name: 'Source panel',
          info: { description: 'Source description' },
        });
      }
      if (file === path.join(root, 'src/modules/future/package.json')) {
        return JSON.stringify({ version: '4.5.6' });
      }
      return read(file, ...options);
    });
    const existsSpy = jest
      .spyOn(fs, 'existsSync')
      .mockImplementation((file) => String(file).includes('/modules/future/') || exists(file));
    try {
      const standalone = await config({ production: true, standalone: 'future' });
      expect(standalone.entry.module).toBe(path.join(root, 'src/modules/future/module.tsx'));
      expect(standalone.output.uniqueName).toBe('grafana-future-panel');
      const [copy] = pluginsNamed(standalone.plugins, 'CopyPlugin');
      expect(copy.patterns[0]).toEqual({
        from: 'modules/future/plugin.json',
        to: 'plugin.json',
        transform: expect.any(Function),
      });
      const [banner] = pluginsNamed(standalone.plugins, 'BannerPlugin');
      expect(banner.options.banner).toContain('grafana-future-panel@4.5.6');
    } finally {
      readSpy.mockRestore();
      existsSpy.mockRestore();
    }
  });

  it.each(targets)('isolates $id publishing output', async (target) => {
    const output = path.posix.join(path.posix.dirname(target.pluginJson), 'dist');
    const standalone = await config({ production: true, standalone: target.id, output });
    expect(standalone.output.path).toBe(path.resolve(output));
    const [variables] = pluginsNamed(standalone.plugins, 'ReplaceInFilePlugin');
    expect(variables.options[0].dir).toBe(output);
    await expect(config({ production: true, standalone: target.id, output: 'src/modules/other/dist' })).rejects.toThrow(
      'Standalone output must'
    );
  });

  it('rejects unsupported standalone targets', async () => {
    await expect(config({ production: true, standalone: 'unknown' })).rejects.toThrow(
      'Unsupported standalone target "unknown".'
    );
  });

  it('keeps source panel entries in the app build', async () => {
    const defaultConfig = await config({ production: true });

    expect(Object.keys(defaultConfig.entry).sort()).toEqual([
      'module',
      'modules/cartesian/module',
      'modules/gauge/module',
      'modules/geo/module',
      'modules/heatmap/module',
      'modules/hierarchy/module',
      'modules/multivariate/module',
      'modules/part-to-whole/module',
      'modules/relations/module',
      'modules/stat/module',
      'modules/state-timeline/module',
      'modules/status-history/module',
      'modules/stream/module',
    ]);
    expect(defaultConfig.output).toEqual(
      expect.objectContaining({
        publicPath: 'public/plugins/grafana-echarts-app/',
        uniqueName: 'grafana-echarts-app',
      })
    );
  });

  it('copies only Relations release files in standalone mode', async () => {
    const standalone = await config({ production: true, standalone: 'relations' });
    const copyPlugins = pluginsNamed(standalone.plugins ?? [], 'CopyPlugin');

    expect(copyPlugins).toHaveLength(1);
    expect(copyPlugins[0]).toEqual(
      expect.objectContaining({
        patterns: [
          { from: 'modules/relations/plugin.json', to: 'plugin.json', transform: expect.any(Function) },
          { from: 'modules/relations/img/logo.svg', to: 'img/logo.svg' },
          { from: 'modules/relations/img/relations-presets.png', to: 'img/relations-presets.png' },
          { from: 'modules/relations/img/relations-timeline.png', to: 'img/relations-timeline.png' },
          { from: 'README.md', to: '.', force: true },
          { from: 'modules/relations/CHANGELOG.md', to: '.', force: true },
          { from: '../LICENSE', to: '.' },
        ],
      })
    );
  });

  it('versions the standalone Relations build from its own package.json', async () => {
    const readFileSpy = withRelationsVersion('9.8.7');
    try {
      const standalone = await config({ production: true, standalone: 'relations' });
      const [banner] = pluginsNamed(standalone.plugins ?? [], 'BannerPlugin');
      const [replaceInFile] = pluginsNamed(standalone.plugins ?? [], 'ReplaceInFilePlugin');
      const versionRule = replaceInFile.options[0].rules.find((rule) => '%VERSION%'.match(rule.search));

      expect(banner.options.banner).toBe('/* [create-plugin] plugin: grafana-relations-panel@9.8.7 */');
      expect(versionRule.replace).toBe('9.8.7');
    } finally {
      readFileSpy.mockRestore();
    }
  });

  it('leaves the standalone Relations files out of the app build', async () => {
    // The entry that the scaffold discovers when the Relations `build` script left dist/ behind
    // (cd.yml builds the panel from its directory). Mocked, so the test never writes to that directory.
    const relationsDistModule = path.resolve(process.cwd(), 'src/modules/relations/dist/module.js');
    let isolatedConfig;
    jest.isolateModules(() => {
      jest.doMock('../../.config/bundler/utils.ts', () => {
        const actual = jest.requireActual('../../.config/bundler/utils.ts');
        return {
          ...actual,
          getEntries: async () => ({
            ...(await actual.getEntries()),
            'modules/relations/dist/module': relationsDistModule,
          }),
        };
      });
      isolatedConfig = require('../../webpack.config').default;
    });

    const defaultConfig = await isolatedConfig({ production: true });
    const [copyPlugin] = pluginsNamed(defaultConfig.plugins ?? [], 'CopyPlugin');
    const jsonPattern = copyPlugin.patterns.find((pattern) => pattern.from === '**/*.json');

    expect(Object.values(defaultConfig.entry)).not.toContain(relationsDistModule);
    expect(Object.keys(defaultConfig.entry)).toContain('modules/relations/module');
    expect(jsonPattern.globOptions.ignore).toEqual([
      'modules/relations/package.json',
      'modules/relations/dist/**',
      'modules/relations/src/**',
      'modules/part-to-whole/package.json',
      'modules/part-to-whole/dist/**',
      'modules/part-to-whole/src/**',
    ]);
  });

  // The echarts chunk is loaded by each panel. An ECharts module that only the geo basemap chunk uses stays out.
  it('keeps the ECharts modules that only the geo basemap uses out of the echarts chunk', async () => {
    const { GEO_BASEMAP_CHUNK } = require('../../webpack.config');
    const defaultConfig = await config({ production: true });
    const test = defaultConfig.optimization.splitChunks.cacheGroups.echarts.test;
    const echartsModule = { nameForCondition: () => '/x/node_modules/echarts/lib/coord/geo/Geo.js' };
    const ownModule = { nameForCondition: () => '/x/src/lib/echarts/geo/basemap.ts' };
    const usedBy = (...names) => ({ chunkGraph: { getModuleChunksIterable: () => names.map((name) => ({ name })) } });

    expect(test(echartsModule, usedBy(GEO_BASEMAP_CHUNK))).toBe(false);
    expect(test(echartsModule, usedBy(GEO_BASEMAP_CHUNK, undefined))).toBe(true);
    expect(test(echartsModule, usedBy('family-heatmap', 'family-geo'))).toBe(false);
    expect(test(echartsModule, usedBy('family-cartesian', undefined))).toBe(true);
    expect(test(echartsModule, usedBy(undefined))).toBe(true);
    expect(test(ownModule, usedBy(undefined))).toBe(false);
    // The chunk name of the basemap import must be the name that the test skips.
    const geoModule = require('fs').readFileSync(path.resolve(__dirname, '../modules/geo/module.tsx'), 'utf8');
    expect(geoModule).toContain(`webpackChunkName: "${GEO_BASEMAP_CHUNK}"`);
  });
});
