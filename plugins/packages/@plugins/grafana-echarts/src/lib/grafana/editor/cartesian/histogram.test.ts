import { FieldConfigEditorBuilder, type StandardEditorContext } from '@grafana/data';
import { ScaleDistribution } from '@grafana/schema';
import { commonOptionsBuilder } from '@grafana/ui';
import { type EChartsGraphFieldConfig } from 'editor/types';
import { fillStandardRegistries } from 'lib/grafana/registries/standardRegistries';
import { addCartesianHistogramFieldConfig, hideUnreadFieldConfigInHistogram } from './histogram';

// The Axis options in the histogram mode (#411). Grafana 13.3 and later give the panel options in the context.
// The option builders look up their editors in the standard registry. Outside Grafana it is empty.
fillStandardRegistries();
const builder = new FieldConfigEditorBuilder<EChartsGraphFieldConfig>();
commonOptionsBuilder.addAxisConfig(builder, {});
hideUnreadFieldConfigInHistogram(builder);

const context = (options: object) => ({ options, data: [] }) as StandardEditorContext<unknown>;
// Grafana 13.3 and later give the field config too, so a panel option of another series type hides.
const contextWithOverrides = (options: object) =>
  ({ options, data: [], fieldConfig: { defaults: {}, overrides: [] } }) as StandardEditorContext<unknown>;
const item = (id: string) => builder.getItems().find((entry) => entry.id === id)!;
const shown = (id: string, options?: object, config: EChartsGraphFieldConfig = {}) =>
  item(id).showIf?.(config, [], [], options && context(options)) ?? true;

describe('hideUnreadFieldConfigInHistogram', () => {
  it.each(['scaleDistribution', 'axisCenteredZero', 'axisSoftMin'])('hides %s in the histogram mode', (id) => {
    expect(shown(id, { seriesType: 'histogram' })).toBe(false);
    expect(item(id).showIfOverride?.(context({ seriesType: 'histogram' }))).toBe(false);
  });

  it.each(['scaleDistribution', 'axisCenteredZero', 'axisSoftMin'])(
    'shows %s in the other modes, and with no context',
    (id) => {
      expect(shown(id, { seriesType: 'bar' })).toBe(true);
      expect(shown(id)).toBe(true);
      expect(item(id).showIfOverride?.(context({}))).toBe(true);
    }
  );

  it('keeps the core condition of Centered zero: hidden on a log scale', () => {
    const log = { scaleDistribution: { type: ScaleDistribution.Log } };
    expect(shown('axisCenteredZero', { seriesType: 'bar' }, log)).toBe(false);
  });

  it.each([
    'axisPlacement',
    'axisLabel',
    'axisWidth',
    'axisGridShow',
    'axisColorMode',
    'axisBorderShow',
    'axisSoftMax',
  ])('shows %s in the histogram mode', (id) => expect(shown(id, { seriesType: 'histogram' })).toBe(true));
});

describe('addCartesianHistogramFieldConfig', () => {
  const configBuilder = () => {
    const configEditor = new FieldConfigEditorBuilder<EChartsGraphFieldConfig>();
    addCartesianHistogramFieldConfig(configEditor);
    return configEditor;
  };
  const configItem = (id: string) =>
    configBuilder()
      .getItems()
      .find((entry) => entry.id === id)!;
  const configShown = (id: string, options?: object, config: EChartsGraphFieldConfig = {}, withOverrides = true) =>
    configItem(id).showIf?.(
      config,
      [],
      [],
      options && (withOverrides ? contextWithOverrides(options) : context(options))
    ) ?? true;

  it('shows the Histogram stacking in the histogram mode alone', () => {
    expect(configShown('stacking', { seriesType: 'histogram' })).toBe(true);
    expect(configShown('stacking', { seriesType: 'bar' })).toBe(false);
    expect(configShown('stacking', { seriesType: 'line' })).toBe(false);
  });

  it('keeps the stacking option without a context, as Grafana 13.2 gives none', () => {
    expect(configShown('stacking')).toBe(true);
  });

  it('hides the stacking of the override picker outside the histogram', () => {
    expect(configItem('stacking').showIfOverride?.(context({ seriesType: 'histogram' }))).toBe(true);
    expect(configItem('stacking').showIfOverride?.(context({ seriesType: 'bar' }))).toBe(false);
  });

  it.each(['lineWidth', 'fillOpacity'])('keeps %s in the Graph styles category', (id) => {
    expect(configItem(id).category).toEqual(['Graph styles']);
  });

  it('hides the field Line width where the panel Line width shows', () => {
    expect(configShown('lineWidth', { seriesType: 'line' })).toBe(false);
    expect(configShown('lineWidth', { seriesType: 'bar' })).toBe(false);
    expect(configShown('lineWidth', { seriesType: 'Auto' })).toBe(false);
  });

  it('shows the field Line width in the histogram mode and in a scatter on a number x axis', () => {
    expect(configShown('lineWidth', { seriesType: 'histogram' })).toBe(true);
    expect(configShown('lineWidth', { seriesType: 'scatter' })).toBe(true);
  });

  it('hides the field Fill opacity where the panel Fill opacity shows', () => {
    expect(configShown('fillOpacity', { seriesType: 'line' })).toBe(false);
    expect(configShown('fillOpacity', { seriesType: 'Auto' })).toBe(false);
  });

  it('shows the field Fill opacity where the panel Fill opacity hides', () => {
    expect(configShown('fillOpacity', { seriesType: 'bar' })).toBe(true);
    expect(configShown('fillOpacity', { seriesType: 'histogram' })).toBe(true);
    expect(configShown('fillOpacity', { seriesType: 'scatter' })).toBe(true);
  });

  it('keeps a set field Line width shown in the line mode, as it wins over the panel option', () => {
    expect(configShown('lineWidth', { seriesType: 'line' }, { lineWidth: 4 })).toBe(true);
    expect(configShown('lineWidth', { seriesType: 'line' }, {})).toBe(false);
  });

  it('keeps a set field Fill opacity shown in the line mode, as it wins over the panel option', () => {
    expect(configShown('fillOpacity', { seriesType: 'line' }, { fillOpacity: 30 })).toBe(true);
    expect(configShown('fillOpacity', { seriesType: 'line' }, {})).toBe(false);
  });

  it('keeps the field Line width and Fill opacity without a context, as Grafana 13.2 gives none', () => {
    expect(configShown('lineWidth')).toBe(true);
    expect(configShown('fillOpacity')).toBe(true);
  });

  it('keeps the field Line width and Fill opacity when only an override sets the series type', () => {
    // The field default styles every series of the field, including the ones the override does not cover, while the
    // panel option reaches only the overridden series. Hiding it would take away the control those other series need.
    const fieldConfig = {
      defaults: {},
      overrides: [
        { matcher: { id: 'byName', options: 'A' }, properties: [{ id: 'custom.seriesType', value: 'line' }] },
      ],
    } as unknown as StandardEditorContext<unknown>['fieldConfig'];
    const shownWith = (id: string) =>
      configItem(id).showIf?.({}, [], [], { options: { seriesType: 'scatter' }, data: [], fieldConfig }) ?? true;
    expect(shownWith('lineWidth')).toBe(true);
    expect(shownWith('fillOpacity')).toBe(true);
  });

  it('keeps a field Line width and Fill opacity in the override picker in every mode', () => {
    expect(configItem('lineWidth').showIfOverride?.(context({ seriesType: 'line' }))).toBe(true);
    expect(configItem('fillOpacity').showIfOverride?.(context({ seriesType: 'line' }))).toBe(true);
  });
});
