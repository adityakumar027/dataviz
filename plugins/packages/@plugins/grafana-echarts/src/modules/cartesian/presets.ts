import {
  FieldColorModeId,
  FieldType,
  ThresholdsMode,
  type VisualizationPresetsSupplier,
  type VisualizationSuggestion,
} from '@grafana/data';
import { GraphGradientMode, LineInterpolation, StackingMode } from '@grafana/schema';
import {
  CARTESIAN_BAR_FILL_OPACITY_DEFAULT,
  CARTESIAN_BAR_RADIUS_DEFAULT,
  CARTESIAN_BAR_WIDTH_DEFAULT,
  CARTESIAN_FILL_OPACITY_DEFAULT,
  CARTESIAN_GROUP_WIDTH,
  CARTESIAN_LINE_WIDTH_DEFAULT,
  CARTESIAN_POINT_SIZE_DEFAULT,
} from 'editor/cartesian';
import { PERFORMANCE_SHOW_POINTS_DEFAULT, seriesTypePath } from 'editor/constants';
import { type EChartsGraphFieldConfig } from 'editor/types';
import { resolveMultiValueSuggestion } from 'lib/echarts/charts/fitness';
import { previewCardOptions } from 'lib/echarts/charts/suggestionCards';
import { PREVIEW_MAX_ROWS } from 'lib/echarts/charts/suggestionLimits';
import { type PanelOptions } from 'types';

// Presets for the cartesian family: the presets of core Time series and core Bar chart, with the same names and
// data rules. A bar series draws no gradient, so four core presets are left out: "Bars" and "Bars scheme" of Time
// series, "Fixed purple hue" and "Viridis hue" of Bar chart.
// https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/timeseries/presets.ts
// https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/barchart/presets.ts

type CartesianPreset = VisualizationSuggestion<PanelOptions, EChartsGraphFieldConfig>;
type FieldDefaults = NonNullable<CartesianPreset['fieldConfig']>['defaults'];

/** The number of rows from which a time series has many points, as core. */
const FEW_POINTS_THRESHOLD = 80;
/** The rows of a preview card with bars, as core. */
const TIME_BARS_PREVIEW_MAX_ROWS = 30;
const CATEGORY_BARS_PREVIEW_MAX_ROWS = 20;

/** Each preset sets all these style options, so the result does not change with the options before it. */
const BASE_OPTIONS = {
  stacking: StackingMode.None,
  lineWidth: CARTESIAN_LINE_WIDTH_DEFAULT,
  fillOpacity: CARTESIAN_FILL_OPACITY_DEFAULT,
  pointSize: CARTESIAN_POINT_SIZE_DEFAULT,
  performance: { showPoints: PERFORMANCE_SHOW_POINTS_DEFAULT },
  barFillOpacity: CARTESIAN_BAR_FILL_OPACITY_DEFAULT,
  barWidth: CARTESIAN_BAR_WIDTH_DEFAULT,
  groupWidth: CARTESIAN_GROUP_WIDTH,
  barRadius: CARTESIAN_BAR_RADIUS_DEFAULT,
  xTickLabelSpacing: 0,
} satisfies Partial<PanelOptions>;

/** `undefined` clears a field value: a field value wins over the panel option of the preset. */
const BASE_CUSTOM = {
  gradientMode: GraphGradientMode.None,
  lineInterpolation: LineInterpolation.Linear,
  lineStyle: { fill: 'solid' },
  lineWidth: undefined,
  fillOpacity: undefined,
  pointSize: undefined,
  showPoints: undefined,
  barWidthFactor: undefined,
  stackSeries: undefined,
  stackGroup: undefined,
} satisfies FieldDefaults['custom'];

const preset = (
  name: string,
  description: string,
  options: Partial<PanelOptions>,
  { custom, ...defaults }: FieldDefaults,
  maxRows = PREVIEW_MAX_ROWS
): CartesianPreset => ({
  name,
  description,
  options: { ...BASE_OPTIONS, ...options },
  fieldConfig: { defaults: { ...defaults, custom: { ...BASE_CUSTOM, ...custom } }, overrides: [] },
  // The shared card options hide the points. `auto` shows them, but not for many points in total, so a card stays cheap.
  cardOptions: previewCardOptions({
    maxRows,
    options: {
      performance: { showPoints: options.performance?.showPoints === 'never' ? 'never' : 'auto', downsampling: true },
    },
  }),
});

const line = (name: string, description: string, options: Partial<PanelOptions>, defaults: FieldDefaults) =>
  preset(name, description, { [seriesTypePath]: 'line', ...options }, defaults);

/** The color scheme of a preset for one series, as core. */
const color = (mode: FieldColorModeId) => ({ mode, seriesBy: 'last' as const });
const PALETTE = color(FieldColorModeId.PaletteClassic);
const PALETTE_BY_MAX = { mode: FieldColorModeId.PaletteClassic, seriesBy: 'max' as const };

const singleFill = line(
  'Single fill',
  'Line with a fill that fades out, points of 4 px',
  { fillOpacity: 27, pointSize: 4 },
  { color: PALETTE, custom: { gradientMode: GraphGradientMode.Opacity } }
);

const smoothScheme = line(
  'Smooth scheme',
  'Smooth line and fill with a blue, yellow and red gradient by value',
  { lineWidth: 2, fillOpacity: 19, pointSize: 5, performance: { showPoints: 'never' } },
  {
    color: color(FieldColorModeId.ContinuousBlYlRd),
    custom: { gradientMode: GraphGradientMode.Scheme, lineInterpolation: LineInterpolation.Smooth },
  }
);

const dashedThreshold = line(
  'Dashed threshold',
  'Dashed line and fill with the colors of the thresholds',
  { fillOpacity: 39, pointSize: 5, performance: { showPoints: 'never' } },
  {
    color: color(FieldColorModeId.Thresholds),
    custom: { gradientMode: GraphGradientMode.Scheme, lineStyle: { fill: 'dash', dash: [10, 10] } },
  }
);

const stepFill = line(
  'Step fill',
  'Step line with a fill that fades out',
  { lineWidth: 2, fillOpacity: 25, pointSize: 5, performance: { showPoints: 'never' } },
  {
    color: PALETTE,
    custom: { gradientMode: GraphGradientMode.Opacity, lineInterpolation: LineInterpolation.StepBefore },
  }
);

const lineFill = line(
  'Line fill',
  'Line with a fill that fades out, points of 5 px',
  { fillOpacity: 27, pointSize: 5 },
  { color: PALETTE, custom: { gradientMode: GraphGradientMode.Opacity } }
);

const lineHue = line(
  'Line hue',
  'Line and strong fill with a gradient of hues',
  { fillOpacity: 57, pointSize: 5 },
  { color: PALETTE, custom: { gradientMode: GraphGradientMode.Hue } }
);

const lineScheme = line(
  'Line scheme',
  'Line and light fill with a green, yellow and red gradient by value',
  { lineWidth: 2, fillOpacity: 17, pointSize: 3 },
  { color: color(FieldColorModeId.ContinuousGrYlRd), custom: { gradientMode: GraphGradientMode.Scheme } }
);

const thresholdScheme = line(
  'Threshold scheme',
  'Line and fill in green, yellow from 40% and red from 60%. It replaces the thresholds',
  { fillOpacity: 27, pointSize: 3 },
  {
    color: color(FieldColorModeId.Thresholds),
    custom: { gradientMode: GraphGradientMode.Scheme },
    thresholds: {
      mode: ThresholdsMode.Percentage,
      steps: [
        { value: -Infinity, color: 'green' },
        { value: 40, color: '#EAB839' },
        { value: 60, color: 'red' },
      ],
    },
  }
);

const linesWithPoints = line(
  'Lines with points',
  'Thin lines with a small point at each value',
  { pointSize: 1, performance: { showPoints: 'always' } },
  { color: PALETTE_BY_MAX }
);

const STACKED_LINE_OPTIONS: Partial<PanelOptions> = {
  lineWidth: 2,
  fillOpacity: 50,
  pointSize: 1,
  performance: { showPoints: 'always' },
};

const stackedLines = line(
  'Stacked lines',
  'Filled lines, stacked',
  { ...STACKED_LINE_OPTIONS, stacking: StackingMode.Normal },
  { color: PALETTE_BY_MAX }
);

const stackedPercent = line(
  'Stacked 100%',
  'Filled lines, stacked as a share of the total',
  { ...STACKED_LINE_OPTIONS, stacking: StackingMode.Percent },
  { color: PALETTE_BY_MAX }
);

const stackedBars = preset(
  'Stacked bars',
  'Wide bars, stacked',
  { [seriesTypePath]: 'bar', stacking: StackingMode.Normal, barFillOpacity: 68, barWidth: 90 },
  { color: PALETTE_BY_MAX },
  TIME_BARS_PREVIEW_MAX_ROWS
);

// The core presets also set the X axis to a field named `time` and the bar width to 0.95. The X axis is not a style.
// Here `barWidth` is a percent of the category, so with 95 a group of bars does not fit. The automatic width is 97%
// of the slot of a bar.
const PALETTE_CLASSIC_OPTIONS: Partial<PanelOptions> = {
  [seriesTypePath]: 'bar',
  lineWidth: 0,
  barFillOpacity: 100,
  groupWidth: 0.8,
  // Core sets 0.05 of the bar width. This option is in px: 2 px is that share of a bar of 40 px.
  barRadius: 2,
  xTickLabelSpacing: 100,
};

const paletteClassic = preset(
  'Palette classic',
  'Solid bars with no border, in the colors of the classic palette',
  PALETTE_CLASSIC_OPTIONS,
  { color: { mode: FieldColorModeId.PaletteClassic } },
  CATEGORY_BARS_PREVIEW_MAX_ROWS
);

const paletteClassicStacked = preset(
  'Palette classic stacked',
  'Solid stacked bars with no border, in the colors of the classic palette',
  { ...PALETTE_CLASSIC_OPTIONS, stacking: StackingMode.Normal },
  { color: { mode: FieldColorModeId.PaletteClassic } },
  CATEGORY_BARS_PREVIEW_MAX_ROWS
);

/** Each preset. `chart-options.json` of the Renderer lists them, because its build has no data (`delivery.39`). */
export const CARTESIAN_PRESETS = [
  singleFill,
  smoothScheme,
  dashedThreshold,
  stepFill,
  lineFill,
  lineHue,
  lineScheme,
  thresholdScheme,
  linesWithPoints,
  stackedLines,
  stackedPercent,
  stackedBars,
  paletteClassic,
  paletteClassicStacked,
];

export const cartesianPresetsSupplier: VisualizationPresetsSupplier<PanelOptions, EChartsGraphFieldConfig> = ({
  dataSummary,
}) => {
  // A preset sets the series type, so it would replace a candlestick or a box plot with lines.
  if (
    !dataSummary?.hasData ||
    !dataSummary.hasFieldType(FieldType.number) ||
    resolveMultiValueSuggestion(dataSummary)
  ) {
    return [];
  }
  if (dataSummary.hasFieldType(FieldType.time)) {
    const fewPoints = dataSummary.rowCountMax < FEW_POINTS_THRESHOLD;
    if (dataSummary.frameCount === 1) {
      return fewPoints
        ? [singleFill, smoothScheme, dashedThreshold, stepFill]
        : [lineFill, lineHue, lineScheme, thresholdScheme];
    }
    return [linesWithPoints, stackedLines, fewPoints ? stackedBars : stackedPercent];
  }
  // With no time field, the categories come from a string field.
  if (dataSummary.hasFieldType(FieldType.string)) {
    return dataSummary.fieldCountByType(FieldType.number) > 1
      ? [paletteClassic, paletteClassicStacked]
      : [paletteClassic];
  }
  return [];
};
