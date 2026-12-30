import { type PanelModel } from '@grafana/data';
import { takeChangedFieldConfig } from 'lib/grafana/panelChange/fieldConfigWrite';
import { cartesianPanelChangeHandler } from './panelChange';

const panel = (): PanelModel => ({
  id: 1,
  type: 'grafana-echartscartesian-panel',
  options: { keep: true },
  fieldConfig: { defaults: {}, overrides: [] },
});

describe('cartesianPanelChangeHandler', () => {
  it('maps the core Time series options and overrides to the cartesian panel', () => {
    const target = panel();
    const state = target.fieldConfig;
    const options = cartesianPanelChangeHandler(
      target,
      'timeseries',
      { legend: { displayMode: 'table', placement: 'right', showLegend: true, calcs: [] } },
      {
        defaults: { unit: 'percent', custom: { drawStyle: 'bars', lineWidth: 2, fillOpacity: 30, axisLabel: 'Y' } },
        overrides: [
          { matcher: { id: 'byName', options: 'b' }, properties: [{ id: 'custom.drawStyle', value: 'line' }] },
        ],
      }
    );
    expect(options).toMatchObject({
      legend: { displayMode: 'table', placement: 'right' },
      seriesType: 'bar',
      lineWidth: 2,
      fillOpacity: 30,
      barsIncludeZero: false,
    });
    // Scenes keeps its own field config object, so the handler changes it in place.
    expect(target.fieldConfig).toBe(state);
    // The panel component applies only a write that the handler recorded.
    expect(takeChangedFieldConfig(target.fieldConfig)).toBe(true);
    expect(target.fieldConfig.defaults).toMatchObject({ unit: 'percent', custom: { axisLabel: 'Y' } });
    expect(target.fieldConfig.overrides).toEqual([
      { matcher: { id: 'byName', options: 'b' }, properties: [{ id: 'custom.seriesType', value: 'line' }] },
    ]);
  });

  it('keeps the options of a suggestion under the mapped core Time series options', () => {
    const target = panel();
    target.options = { keep: true, suggestion: 'kept', lineWidth: 99 };
    const options = cartesianPanelChangeHandler(
      target,
      'timeseries',
      { legend: { displayMode: 'table', placement: 'right', showLegend: true, calcs: [] } },
      { defaults: { custom: { drawStyle: 'bars', lineWidth: 2 } }, overrides: [] }
    );
    expect(options).toMatchObject({ keep: true, suggestion: 'kept', seriesType: 'bar', lineWidth: 2 });
  });

  // A click on a suggestion card: Grafana applies the options of the card before it calls the handler.
  it.each(['timeseries', 'barchart'])('keeps the options of a suggestion card over the ones of core %s', (type) => {
    const suggestedOptions = { seriesType: 'scatter', stacking: 'normal' };
    const target = panel();
    target.options = { ...suggestedOptions, suggestedOptions };
    const options = cartesianPanelChangeHandler(target, type, { stacking: 'none' }, { defaults: {}, overrides: [] });
    expect(options).toMatchObject(suggestedOptions);
    expect(options).not.toHaveProperty('suggestedOptions');
  });

  it.each([
    ['timeseries', 'Auto', 'line'],
    ['timeseries', 'bar', 'line'],
    ['barchart', 'Auto', 'bar'],
    ['barchart', 'line', 'bar'],
    ['barchart', 'histogram', 'bar'],
  ])('from core %s, replaces the cached series type %s with %s', (type, cached, expected) => {
    const target = panel();
    target.options = { seriesType: cached };
    const options = cartesianPanelChangeHandler(target, type, {}, { defaults: {}, overrides: [] });
    expect(options).toMatchObject({ seriesType: expected });
  });

  it.each(['histogram', 'table'])('does not save the mark of a suggestion card on a change from %s', (type) => {
    const target = panel();
    target.options = { seriesType: 'histogram', suggestedOptions: { seriesType: 'histogram' } };
    const options = cartesianPanelChangeHandler(target, type, {}, { defaults: {}, overrides: [] });
    expect(options).toEqual({ seriesType: 'histogram' });
  });

  it('turns on Histogram mode and keeps the core Histogram options and field settings', () => {
    const target = panel();
    const state = target.fieldConfig;
    const legend = { displayMode: 'table', placement: 'right', showLegend: true, calcs: [] };
    const tooltip = { mode: 'multi', sort: 'desc' };
    const fieldConfig = {
      defaults: {
        unit: 'ms',
        custom: { stacking: { mode: 'normal', group: 'A' }, fillOpacity: 40, lineWidth: 3, gradientMode: 'hue' },
      },
      overrides: [{ matcher: { id: 'byName', options: 'b' }, properties: [{ id: 'custom.fillOpacity', value: 10 }] }],
    };
    const options = cartesianPanelChangeHandler(
      target,
      'histogram',
      { bucketCount: 12, bucketSize: 5, bucketOffset: 2, combine: true, legend, tooltip, other: 1 },
      fieldConfig
    );
    expect(options).toEqual({
      keep: true,
      seriesType: 'histogram',
      bucketCount: 12,
      bucketSize: 5,
      bucketOffset: 2,
      combine: true,
      legend,
      tooltip,
    });
    expect(target.fieldConfig).toBe(state);
    expect(takeChangedFieldConfig(target.fieldConfig)).toBe(true);
    expect(target.fieldConfig).toEqual(fieldConfig);
  });

  it('clears each unset core Histogram option, and keeps the cached options that only the cartesian panel has', () => {
    const target = panel();
    target.options = {
      bucketCount: 30,
      bucketSize: 5,
      bucketOffset: 2,
      combine: true,
      barFillOpacity: 25,
      lineWidth: 6,
    };
    const options = cartesianPanelChangeHandler(
      target,
      'histogram',
      { bucketCount: 12 },
      { defaults: {}, overrides: [] }
    );
    // `toEqual` reads an option with the value `undefined` as not set.
    expect(options).toEqual({ bucketCount: 12, barFillOpacity: 25, lineWidth: 6, seriesType: 'histogram' });
  });

  it('clears each unset core Time series option, and keeps the cached options that only the cartesian panel has', () => {
    const target = panel();
    target.options = {
      stacking: 'normal',
      timezone: ['Europe/Berlin'],
      annotations: { multiLane: true },
      xField: 'Region',
      groupWidth: 0.5,
    };
    const options = cartesianPanelChangeHandler(
      target,
      'timeseries',
      {},
      { defaults: { custom: { stacking: { mode: 'none', group: 'A' } } }, overrides: [] }
    );
    expect(options).toMatchObject({ xField: 'Region', groupWidth: 0.5 });
    expect(options).toMatchObject({ stacking: undefined, timezone: undefined, annotations: undefined });
  });

  // Each core Bar chart option at a value that is not the core default.
  it('maps each core Bar chart option and field setting to the cartesian bar series', () => {
    const target = panel();
    const same = {
      xField: 'Region',
      orientation: 'vertical',
      xTickLabelMaxLength: 10,
      xTickLabelSpacing: 200,
      stacking: 'percent',
      groupWidth: 0.5,
      fullHighlight: true,
      colorByField: 'Score',
      tooltip: { mode: 'multi', sort: 'desc', hideZeros: true },
      legend: { displayMode: 'table', placement: 'right', showLegend: true, calcs: ['max'] },
      text: { valueSize: 20 },
    };
    const custom = {
      axisPlacement: 'right',
      axisLabel: 'Sales',
      axisSoftMax: 100,
      scaleDistribution: { type: 'log', log: 10 },
      hideFrom: { viz: false, legend: true, tooltip: false },
      thresholdsStyle: { mode: 'line' },
    };
    const matcher = { id: 'byName', options: 'b' };
    const options = cartesianPanelChangeHandler(
      target,
      'barchart',
      { ...same, showValue: 'always', xTickLabelRotation: -45, barWidth: 0.5, barRadius: 0.25 },
      {
        defaults: { unit: 'short', custom: { ...custom, lineWidth: 3, fillOpacity: 40 } },
        overrides: [
          {
            matcher,
            properties: [
              { id: 'custom.fillOpacity', value: 10 },
              { id: 'custom.transform', value: 'negative-Y' },
              { id: 'custom.thresholdsStyle', value: { mode: 'area' } },
            ],
          },
        ],
      }
    );
    // `barWidth` and `barRadius` have another unit in core, so they are not here.
    expect(options).toEqual({
      keep: true,
      ...same,
      seriesType: 'bar',
      showValues: 'always',
      xTickRotate: 45,
      lineWidth: 3,
      barFillOpacity: 40,
      barsIncludeZero: true,
    });
    expect(takeChangedFieldConfig(target.fieldConfig)).toBe(true);
    expect(target.fieldConfig).toEqual({
      defaults: { unit: 'short', custom },
      overrides: [
        {
          matcher,
          properties: [
            { id: 'custom.fillOpacity', value: 10 },
            { id: 'custom.transform', value: 'negative-Y' },
            { id: 'custom.thresholdsStyle.mode', value: 'area' },
          ],
        },
      ],
    });
  });

  it('does not rotate the category names of horizontal bars: core rotates the labels of the value axis', () => {
    const core = { orientation: 'horizontal', xTickLabelRotation: -45 };
    const options = cartesianPanelChangeHandler(panel(), 'barchart', core, { defaults: {}, overrides: [] });
    expect(options).toMatchObject({ orientation: 'horizontal', xTickRotate: 0 });
  });

  it('clears each unset core Bar chart option, or gives its default, over the value that Grafana cached', () => {
    const target = panel();
    target.options = {
      xField: 'Region',
      colorByField: 'Score',
      text: { valueSize: 20 },
      xTickLabelMaxLength: 10,
      barsIncludeZero: false,
      barFillOpacity: 0,
      lineWidth: 6,
      showValues: 'never',
      xTickRotate: 30,
    };
    // `toEqual` reads an option with the value `undefined` as not set.
    expect(cartesianPanelChangeHandler(target, 'barchart', {}, { defaults: {}, overrides: [] })).toEqual({
      seriesType: 'bar',
      barsIncludeZero: true,
      barFillOpacity: 80,
      lineWidth: 1,
      showValues: 'auto',
      xTickRotate: 0,
    });
  });

  it('changes nothing for another panel type', () => {
    const target = panel();
    expect(cartesianPanelChangeHandler(target, 'xychart', {}, { defaults: {}, overrides: [] })).toEqual({});
    expect(target.fieldConfig).toEqual({ defaults: {}, overrides: [] });
  });
});
