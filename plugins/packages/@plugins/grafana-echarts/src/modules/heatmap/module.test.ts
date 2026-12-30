import {
  DataFrameType,
  DataTopic,
  FieldType,
  PanelOptionsEditorBuilder,
  type StandardEditorContext,
  toDataFrame,
} from '@grafana/data';
import { initPluginTranslations } from '@grafana/i18n';
import 'test/standardRegistries';
import { type PanelOptions } from 'types';

jest.mock('@grafana/i18n', () => ({
  initPluginTranslations: jest.fn(),
  t: (key: string) => key,
}));

describe('Heatmap plugin module', () => {
  it('initializes translations with the webpack-selected plugin ID', async () => {
    (globalThis as typeof globalThis & { __PLUGIN_ID__?: string }).__PLUGIN_ID__ = 'grafana-echarts-app';

    await import('./module');

    expect(initPluginTranslations).toHaveBeenCalledWith('grafana-echarts-app');
  });
});

describe('heatmap module', () => {
  // The showIf of an option of the heatmap plugin, from the options that its supplier adds.
  // https://github.com/grafana/grafana/blob/main/packages/grafana-data/src/panel/PanelPlugin.ts
  const showIfOf = async (path: string) => {
    const { plugin } = await import('./module');
    const builder = new PanelOptionsEditorBuilder<PanelOptions>();
    plugin.getPanelOptionsSupplier()(builder, { data: [] } as StandardEditorContext<PanelOptions>);
    return builder.getItems().find((item) => item.path === path)?.showIf!;
  };
  const options = (heatmapLayout: string, mode: string) =>
    ({ heatmapLayout, color: { mode } }) as unknown as PanelOptions;

  it('shows the heatmap color scheme in the Matrix layout for each color mode', async () => {
    const showIf = await showIfOf('heatmapColorScheme');
    expect(showIf(options('matrix', 'opacity'))).toBe(true);
    expect(showIf(options('matrix', 'scheme'))).toBe(true);
  });

  it('shows the tick alignment only for bucket rows on the Auto scale, as core', async () => {
    const showIf = await showIfOf('rowsFrame.layout');
    const binned = options('binned', 'scheme');
    expect(showIf(binned)).toBe(true);
    expect(showIf({ ...binned, calculate: true })).toBe(false);
    expect(showIf({ ...binned, rowsFrame: { yBucketScale: { type: 'linear' } } })).toBe(false);
    expect(showIf(options('matrix', 'scheme'))).toBe(false);
  });

  it('asks for the dashboard annotations, as core Heatmap', async () => {
    const { plugin } = await import('./module');
    // A Scenes dashboard removes `data.annotations` for a panel plugin with no annotation support.
    expect(plugin.dataSupport.annotations).toBe(true);
  });

  it('shows the annotation options only in the Binned layout', async () => {
    const showIf = await showIfOf('annotations');
    const annotations = [toDataFrame({ meta: { dataTopic: DataTopic.Annotations }, fields: [] })];
    expect(showIf(options('binned', 'scheme'), [], annotations)).toBe(true);
    expect(showIf(options('matrix', 'scheme'), [], annotations)).toBe(false);
  });

  it('hides the annotation options on a value x axis, which draws no annotations', async () => {
    const showIf = await showIfOf('annotations');
    const annotations = [toDataFrame({ meta: { dataTopic: DataTopic.Annotations }, fields: [] })];
    const frame = (type: FieldType) => [toDataFrame({ fields: [{ name: 'x', type, values: [1, 2] }] })];
    expect(showIf(options('binned', 'scheme'), frame(FieldType.time), annotations)).toBe(true);
    expect(showIf(options('binned', 'scheme'), frame(FieldType.number), annotations)).toBe(false);
  });

  // The chart reads the x axis of a heatmap-cells frame from `xMin`, not from another time field.
  it('hides the annotation options for heatmap cells with a number xMin and a separate time field', async () => {
    const showIf = await showIfOf('annotations');
    const annotations = [toDataFrame({ meta: { dataTopic: DataTopic.Annotations }, fields: [] })];
    const cells = (xMin: FieldType) => [
      toDataFrame({
        meta: { type: DataFrameType.HeatmapCells },
        fields: [
          { name: 'xMin', type: xMin, values: [1, 2] },
          { name: 'yMin', type: FieldType.number, values: [1, 2] },
          { name: 'count', type: FieldType.number, values: [3, 4] },
          { name: 'seen', type: FieldType.time, values: [1783137094497, 1783140694497] },
        ],
      }),
    ];
    expect(showIf(options('binned', 'scheme'), cells(FieldType.time), annotations)).toBe(true);
    expect(showIf(options('binned', 'scheme'), cells(FieldType.number), annotations)).toBe(false);
  });

  // As core, the editor shows the exemplar color when an annotation frame has the exemplar result type.
  it('shows the exemplar color only with exemplars, in the Binned layout', async () => {
    const showIf = await showIfOf('exemplars.color');
    const frame = (resultType: string) => [toDataFrame({ meta: { custom: { resultType } }, fields: [] })];
    expect(showIf(options('binned', 'scheme'), [], frame('exemplar'))).toBe(true);
    expect(showIf(options('matrix', 'scheme'), [], frame('exemplar'))).toBe(false);
    expect(showIf(options('binned', 'scheme'), [], frame('matrix'))).toBe(false);
    expect(showIf(options('binned', 'scheme'), [])).toBe(false);
  });

  it.each(['tooltip.yHistogram', 'tooltip.showColorScale'])(
    'shows %s only for the Single tooltip of the Binned layout',
    async (path) => {
      const showIf = await showIfOf(path);
      const withTooltip = (layout: string, mode: string) =>
        ({ ...options(layout, 'scheme'), tooltip: { mode } }) as PanelOptions;
      expect(showIf(withTooltip('binned', 'single'))).toBe(true);
      expect(showIf(withTooltip('binned', 'multi'))).toBe(false);
      expect(showIf(withTooltip('binned', 'none'))).toBe(false);
      expect(showIf(withTooltip('matrix', 'single'))).toBe(false);
    }
  );

  it('hides the heatmap color scheme in the Binned layout with the opacity mode', async () => {
    const showIf = await showIfOf('heatmapColorScheme');
    expect(showIf(options('binned', 'opacity'))).toBe(false);
    expect(showIf(options('binned', 'scheme'))).toBe(true);
  });
});
