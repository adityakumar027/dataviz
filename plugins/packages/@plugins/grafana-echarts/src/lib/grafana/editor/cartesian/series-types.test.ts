import {
  type DataFrame,
  type FieldConfigSource,
  FieldType,
  type PanelOptionsEditorBuilder,
  toDataFrame,
} from '@grafana/data';
// Fills the registries that Grafana fills before it loads a plugin. It must load before the cartesian module.
import 'test/standardRegistries';
import { plugin } from 'modules/cartesian/module';
import { type PanelOptions } from 'types';
import { addCartesianLineWidthOptions } from './line-width';
import { isSeriesTypesOptionShown, showIfBarOption, showIfLineFieldConfig, showIfSeriesTypes } from './series-types';

const options = (seriesType?: string) => ({ seriesType }) as PanelOptions;
const fieldConfig = (value?: string): FieldConfigSource => ({
  defaults: {},
  overrides:
    value === undefined
      ? []
      : [{ matcher: { id: 'byName', options: 'cpu' }, properties: [{ id: 'custom.seriesType', value }] }],
});
const context = { fieldConfig: fieldConfig() };

describe('isSeriesTypesOptionShown', () => {
  it('shows the option for each series type in the set, and hides it for the others', () => {
    for (const seriesType of ['line', 'bar', 'scatter', 'effectScatter', 'candlestick', 'boxplot']) {
      const shown = ['bar', 'scatter'].includes(seriesType);
      expect(isSeriesTypesOptionShown(options(seriesType), ['bar', 'scatter'], context)).toBe(shown);
    }
  });

  it('treats unset and Auto as line', () => {
    for (const seriesType of ['Auto', undefined]) {
      expect(isSeriesTypesOptionShown(options(seriesType), ['line'], context)).toBe(true);
      expect(isSeriesTypesOptionShown(options(seriesType), ['bar'], context)).toBe(false);
    }
  });

  it('reads only the set for the histogram type: a field override and a missing field config show nothing', () => {
    expect(isSeriesTypesOptionShown(options('histogram'), ['bar', 'histogram'], context)).toBe(true);
    expect(isSeriesTypesOptionShown(options('histogram'), ['bar'], context)).toBe(false);
    expect(isSeriesTypesOptionShown(options('histogram'), ['bar'], { fieldConfig: fieldConfig('bar') })).toBe(false);
    expect(isSeriesTypesOptionShown(options('histogram'), ['bar'])).toBe(false);
  });

  it('shows the option when a field override sets a series type in the set', () => {
    expect(isSeriesTypesOptionShown(options('line'), ['bar'], { fieldConfig: fieldConfig('bar') })).toBe(true);
    expect(isSeriesTypesOptionShown(options('line'), ['bar'], { fieldConfig: fieldConfig('scatter') })).toBe(false);
  });

  it('shows the option when the host gives no field config (Grafana 13.2 and older)', () => {
    expect(isSeriesTypesOptionShown(options('line'), ['bar'])).toBe(true);
    expect(isSeriesTypesOptionShown(options('line'), ['bar'], {})).toBe(true);
  });
});

describe('showIfSeriesTypes', () => {
  it('reads the context from the fourth argument', () => {
    expect(showIfBarOption(options('line'), [], [], context)).toBe(false);
    expect(showIfBarOption(options('line'), [], [], { fieldConfig: fieldConfig('bar') })).toBe(true);
  });

  it('has a length of 1, so the viz-options.json build does not read it as a condition on the data', () => {
    expect(showIfBarOption.length).toBe(1);
    expect(showIfSeriesTypes(['line']).length).toBe(1);
  });
});

describe('showIfLineFieldConfig', () => {
  it('shows only for a field that draws as a line', () => {
    for (const seriesType of [undefined, 'Auto', 'line']) {
      expect(showIfLineFieldConfig({ seriesType })).toBe(true);
    }
    for (const seriesType of ['bar', 'scatter']) {
      expect(showIfLineFieldConfig({ seriesType })).toBe(false);
    }
  });

  it('hides for the panel series type histogram, when the host gives the panel options', () => {
    expect(showIfLineFieldConfig({}, [], [], { options: options('histogram') })).toBe(false);
    expect(showIfLineFieldConfig({}, [], [], { options: options('line') })).toBe(true);
  });
});

describe('addCartesianLineWidthOptions', () => {
  it('hides the panel Line width for a histogram: the field Line width sets the border of the bars', () => {
    let showIf: (options: PanelOptions) => boolean = () => true;
    addCartesianLineWidthOptions({
      addNumberInput: (item: { showIf: typeof showIf }) => (showIf = item.showIf),
    } as unknown as PanelOptionsEditorBuilder<PanelOptions>);
    expect(showIf(options('bar'))).toBe(true);
    expect(showIf(options('histogram'))).toBe(false);
  });
});

describe('XY chart field settings', () => {
  const shown = (id: string, config: object, panelOptions?: PanelOptions, frames: DataFrame[] = []) =>
    plugin.fieldConfigRegistry.get(id).showIf!(
      config,
      frames,
      [],
      panelOptions && { data: frames, options: panelOptions }
    );
  const timeFrame = toDataFrame({ fields: [{ name: 'time', type: FieldType.time, values: [1] }] });

  it('shows Show only for a scatter panel with no time field, or when the host gives no panel options', () => {
    expect(shown('custom.show', {}, options('scatter'))).toBe(true);
    expect(shown('custom.show', {}, options('effectScatter'))).toBe(true);
    expect(shown('custom.show', {})).toBe(true);
    expect(shown('custom.show', {}, options('line'))).toBe(false);
    expect(shown('custom.show', {}, options())).toBe(false);
    expect(shown('custom.show', {}, options('scatter'), [timeFrame])).toBe(false);
  });

  it('shows Show for data with a time field when the Manual mapping draws on a number x axis', () => {
    const manual = (x: string): PanelOptions => ({
      ...options('scatter'),
      mapping: 'manual',
      series: [
        {
          frame: { matcher: { id: 'byIndex', options: 0 } },
          x: { matcher: { id: 'byName', options: x } },
          y: { matcher: { id: 'byName', options: 'b' } },
        },
      ],
    });
    const frame = toDataFrame({
      fields: [
        { name: 'time', type: FieldType.time, values: [1] },
        { name: 'a', type: FieldType.number, values: [1] },
        { name: 'b', type: FieldType.number, values: [1] },
      ],
    });
    expect(shown('custom.show', {}, manual('a'), [frame])).toBe(true);
    expect(shown('custom.show', {}, manual('time'), [frame])).toBe(false);
  });

  it('hides the point settings for Lines, and shows Line style for a scatter field that has a line', () => {
    for (const id of ['custom.pointShape', 'custom.pointStrokeWidth']) {
      expect(shown(id, { show: 'lines' }, options('scatter'))).toBe(false);
      expect(shown(id, { show: 'points+lines' }, options('scatter'))).toBe(true);
    }
    expect(shown('custom.lineStyle', { seriesType: 'scatter', show: 'lines' }, options('scatter'))).toBe(true);
    expect(shown('custom.lineStyle', { seriesType: 'scatter', show: 'points' }, options('scatter'))).toBe(false);
  });
});

// The registered settings of the plugin, so a setting that does not use `showIfLineFieldConfig` fails here.
describe.each(['custom.lineStyle', 'custom.spanNulls', 'custom.lineInterpolation'])('%s', (id) => {
  it('hides in the defaults of a histogram panel, and shows for a line panel', () => {
    const showIf = plugin.fieldConfigRegistry.get(id).showIf!;
    expect(showIf({}, [], [], { data: [], options: options('histogram') })).toBe(false);
    expect(showIf({}, [], [], { data: [], options: options('line') })).toBe(true);
  });
});
