import { PanelOptionsEditorBuilder, type StandardEditorContext } from '@grafana/data';
import { initPluginTranslations } from '@grafana/i18n';
import 'test/standardRegistries';
import { type PanelOptions } from 'types';

jest.mock('@grafana/i18n', () => ({
  initPluginTranslations: jest.fn(),
  t: (key: string) => key,
}));

describe('Hierarchy plugin module', () => {
  it('initializes translations with the webpack-selected plugin ID', async () => {
    (globalThis as typeof globalThis & { __PLUGIN_ID__?: string }).__PLUGIN_ID__ = 'grafana-echarts-app';

    await import('./module');

    expect(initPluginTranslations).toHaveBeenCalledWith('grafana-echarts-app');
  });

  it.each([
    ['treemap', ['hierarchyLeafDepth', 'sort']],
    ['sunburst', ['sort']],
    ['flamegraph', ['flameGraphDirection', 'flameGraphSymbolLabel', 'flameGraphTextAlign']],
  ])('shows for a %s only the layout options that it reads', async (seriesType, shown) => {
    const { plugin } = await import('./module');
    const builder = new PanelOptionsEditorBuilder<PanelOptions>();
    plugin.getPanelOptionsSupplier()(builder, { data: [] } as StandardEditorContext<PanelOptions>);
    const paths = builder
      .getItems()
      .filter(({ path }) =>
        ['hierarchyLeafDepth', 'sort', 'flameGraphDirection', 'flameGraphSymbolLabel', 'flameGraphTextAlign'].includes(
          path
        )
      )
      .filter(({ showIf }) => showIf?.({ seriesType } as PanelOptions))
      .map(({ path }) => path);
    expect(paths).toEqual(shown);
  });
});
