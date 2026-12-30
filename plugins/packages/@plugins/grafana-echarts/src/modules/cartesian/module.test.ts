import { FieldConfigProperty, type StandardEditorContext } from '@grafana/data';
import { initPluginTranslations } from '@grafana/i18n';
import { fillStandardRegistries } from 'lib/grafana/registries/standardRegistries';

jest.mock('@grafana/i18n', () => ({
  initPluginTranslations: jest.fn(),
  t: (key: string) => key,
}));

describe('Cartesian plugin module', () => {
  it('initializes translations with the webpack-selected plugin ID', async () => {
    (globalThis as typeof globalThis & { __PLUGIN_ID__?: string }).__PLUGIN_ID__ = 'grafana-echarts-app';

    await import('./module');

    expect(initPluginTranslations).toHaveBeenCalledWith('grafana-echarts-app');
  });

  it('asks for the dashboard annotations, as core Time series', async () => {
    (globalThis as typeof globalThis & { __PLUGIN_ID__?: string }).__PLUGIN_ID__ = 'grafana-echarts-app';
    const { plugin } = await import('./module');

    // A Scenes dashboard removes `data.annotations` for a panel plugin with no annotation support.
    expect(plugin.dataSupport.annotations).toBe(true);
  });

  it('shows the One click switch of the data links, as core Time series and XY chart', async () => {
    (globalThis as typeof globalThis & { __PLUGIN_ID__?: string }).__PLUGIN_ID__ = 'grafana-echarts-app';
    fillStandardRegistries();
    const { plugin } = await import('./module');

    expect(plugin.fieldConfigRegistry.get(FieldConfigProperty.Links).settings).toMatchObject({ showOneClick: true });
  });

  // The "Add override property" picker (#429). Grafana 13.3 gives the panel options to `showIfOverride`.
  describe('override picker', () => {
    const hiddenIn = async (seriesType: string) => {
      (globalThis as typeof globalThis & { __PLUGIN_ID__?: string }).__PLUGIN_ID__ = 'grafana-echarts-app';
      // The option builders look up their editors in the standard registry. Outside Grafana it is empty.
      fillStandardRegistries();
      const { plugin } = await import('./module');
      const context = { options: { seriesType }, data: [] } as unknown as StandardEditorContext<unknown>;
      return plugin.fieldConfigRegistry
        .list()
        .filter((item) => item.showIfOverride?.(context) === false)
        .map((item) => item.id)
        .sort();
    };

    it('hides the options that the histogram does not read', async () => {
      expect(await hiddenIn('histogram')).toEqual(
        [
          'axisCenteredZero',
          'axisSoftMin',
          'barAlignment',
          'barWidthFactor',
          'fillBelowTo',
          'insertNulls',
          'lineInterpolation',
          'lineStyle',
          'pointShape',
          'pointSize',
          'pointStrokeWidth',
          'scaleDistribution',
          'seriesType',
          'show',
          'showPoints',
          'showValues',
          'spanNulls',
          'stackGroup',
          'stackSeries',
          'thresholdsStyle.mode',
          'transform',
        ].map((path) => `custom.${path}`)
      );
    });

    it.each(['bar', 'line', 'Auto'])('hides no option for %s', async (seriesType) => {
      expect(await hiddenIn(seriesType)).toEqual([]);
    });
  });
});
