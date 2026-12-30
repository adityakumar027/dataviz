import { PanelOptionsEditorBuilder, type StandardEditorContext } from '@grafana/data';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import 'test/standardRegistries';
import { parseTests } from 'test/testSource';
import { type PanelOptions } from 'types';

jest.mock('@grafana/i18n', () => ({ initPluginTranslations: jest.fn(), t: (key: string) => key }));

/**
 * **Each cartesian option that changes the canvas has a canvas baseline or a hover test, or is a known gap.**
 *
 * The options come from the options pane and from the field config of the module, standard and custom. Each option
 * must be in one of the four lists below. A new option that is in no list fails here, and so does an entry that names
 * a test that does not exist.
 */
const COMPONENTS = path.join(__dirname, '../lib/components');

const PANEL = ['Panel.canvas.test.tsx', 'Panel canvas renders cartesian'];
const CANDLE_FIELDS = [PANEL[0], `${PANEL[1]} candlestick draws the fields of the field pickers`];
const AXIS = ['axis.canvas.test.tsx', 'Panel canvas axis renders'];
const BARS = ['bar-parity.canvas.test.tsx', 'cartesian bars: core Bar chart parity'];
const BAR_ALIGNMENT = ['bar-alignment.canvas.test.tsx', 'cartesian bar alignment'];
const CATEGORY = ['categorical-cartesian.canvas.test.tsx', 'categorical cartesian per-field overrides'];
const FILL_BELOW = ['fill-below-to.canvas.test.tsx', 'cartesian Fill below to'];
const GRADIENT = ['gradient-mode.canvas.test.tsx', 'cartesian line gradient mode'];
const HISTOGRAM = ['histogram.canvas.test.tsx', 'cartesian histogram'];
const OPTIONS = ['annotation-options.canvas.test.tsx', 'cartesian annotation options'];
const STYLE = ['series-style.canvas.test.tsx', 'cartesian per-field series style'];
const CONSTANT = [
  'transform-constant.canvas.test.tsx',
  'cartesian Transform: Constant draws a dashed line across the plot at the first value of the field, next to a usual line',
];
const EACH_STYLE = [STYLE[0], `${STYLE[1]} draws each series with the style of its field`];
const SOFT_LIMITS = [GRADIENT[0], `${GRADIENT[1]} draws Scheme with %s`];
const AXIS_OPTION = [AXIS[0], `${AXIS[1]} draws the y-axis with $name`];
const MIN_MAX = [AXIS[0], `${AXIS[1]} value axis honors explicit Min/Max bounds`];
const UNIT = [CATEGORY[0], `${CATEGORY[1]} labels stacked bar segments with the field unit`];
const THRESHOLD_COLOR = [BARS[0], `${BARS[1]} fills each bar from its threshold step`];
const BAR_OPTION = [BARS[0], `${BARS[1]} draws %s`];
const XY_OPTION = ['scatter-number-x.canvas.test.tsx', 'scatter on a number x axis draws %s'];

/**
 * The canvas test that draws each option at a value that is not the default: the file in `src/lib/components` and
 * the full test name. A `custom.` option is a custom field config option. A `field.` option is a standard field option.
 */
const BASELINES: Record<string, string[]> = {
  seriesType: [PANEL[0], `${PANEL[1]} renders default %s series`],
  stacking: [BARS[0], `${BARS[1]} fills the axis with each stack in 100% stacking`],
  xField: [BARS[0], `${BARS[1]} draws the categories of the "X Axis" field, not of the first string field`],
  orientation: [BARS[0], `${BARS[1]} draws horizontal bars, first category at the top`],
  // In Default mode, the chart ignores the stored values of the Advanced options.
  editorMode: [
    PANEL[0],
    `${PANEL[1]} advanced options draws the value labels at the top in Default mode, with a stored position of inside`,
  ],
  showValues: [PANEL[0], `${PANEL[1]} advanced options shows value labels (Always)`],
  barFillOpacity: BAR_OPTION,
  barsIncludeZero: BAR_OPTION,
  valueLabelPosition: BAR_OPTION,
  'text.valueSize': BAR_OPTION,
  colorByField: BAR_OPTION,
  mapping: [
    XY_OPTION[0],
    'scatter on a number x axis draws the X and Y fields of each series of the Manual mapping, not the time field',
  ],
  barWidth: [PANEL[0], `${PANEL[1]} advanced options narrows the bars (bar width)`],
  groupWidth: [BARS[0], `${BARS[1]} fills the Group width of each category with a group of two bars`],
  barRadius: [PANEL[0], `${PANEL[1]} advanced options rounds the bar corners (bar radius)`],
  lineWidth: [PANEL[0], `${PANEL[1]} advanced options thickens the line (line width)`],
  fillOpacity: [PANEL[0], `${PANEL[1]} advanced options fills the area under the line (fill opacity)`],
  pointSize: [PANEL[0], `${PANEL[1]} advanced options enlarges the points (point size)`],
  'fields.open': CANDLE_FIELDS,
  'fields.high': CANDLE_FIELDS,
  'fields.low': CANDLE_FIELDS,
  'fields.close': CANDLE_FIELDS,
  boxplotShowMean: [
    PANEL[0],
    `${PANEL[1]} boxplot draws the outliers as points and the mean of each box as a marker (Show mean)`,
  ],
  bucketSize: [HISTOGRAM[0], `${HISTOGRAM[1]} draws the buckets of two fields over each other`],
  bucketCount: [HISTOGRAM[0], `${HISTOGRAM[1]} draws %s`],
  bucketOffset: [HISTOGRAM[0], `${HISTOGRAM[1]} draws %s`],
  combine: [HISTOGRAM[0], `${HISTOGRAM[1]} draws %s`],
  xTickRotate: [HISTOGRAM[0], `${HISTOGRAM[1]} rotates long bucket labels with X tick rotation -45`],
  xTickLabelSpacing: [
    'x-tick-overlap.canvas.test.tsx',
    'x labels at a narrow width draws category bars with a minimum label spacing',
  ],
  xTickLabelMaxLength: [
    'x-tick-overlap.canvas.test.tsx',
    'x labels at a narrow width cuts each rotated category label at the maximum length',
  ],
  timezone: [AXIS[0], `${AXIS[1]} time axis in the zone of the timezone option`],
  'performance.downsampling': [
    'performance.canvas.test.tsx',
    'Panel canvas performance fast path draws each point of a dense line on a narrow panel when Downsampling is off',
  ],
  'performance.showPoints': [
    'performance.canvas.test.tsx',
    'Panel canvas performance fast path keeps point markers past the threshold when Show points is Always',
  ],
  annotations: [OPTIONS[0], `${OPTIONS[1]} draws 4 px lines and a band at 0.3 opacity`],
  'annotations.multiLane': [
    OPTIONS[0],
    `${OPTIONS[1]} draws the markers of each frame in its own row, with no lines and no band`,
  ],
  'annotations.clustering': [
    OPTIONS[0],
    `${OPTIONS[1]} joins the two points that are near each other into one region marker`,
  ],
  'custom.seriesType': [CATEGORY[0], `${CATEGORY[1]} draws a line overlay over categorical bars`],
  'custom.stackSeries': [
    CATEGORY[0],
    `${CATEGORY[1]} stacks bar fields while an overridden line field stays out of the stack`,
  ],
  'custom.stackGroup': [
    'stack-groups.canvas.test.tsx',
    'cartesian stacked areas in two stack groups stacks the areas of each group with the mode normal',
  ],
  'custom.stacking': [HISTOGRAM[0], `${HISTOGRAM[1]} stacks two stacking groups of field settings on their own`],
  'custom.axisPlacement': [AXIS[0], `${AXIS[1]} two y-axis placements $name`],
  'custom.axisLabel': [AXIS[0], `${AXIS[1]} right axis name and edge points`],
  'custom.axisBorderShow': [
    HISTOGRAM[0],
    `${HISTOGRAM[1]} draws the Label and the border of the count axis with Placement %s`,
  ],
  'custom.axisCenteredZero': AXIS_OPTION,
  'custom.axisColorMode': AXIS_OPTION,
  'custom.axisGridShow': AXIS_OPTION,
  'custom.axisWidth': AXIS_OPTION,
  'custom.axisSoftMin': SOFT_LIMITS,
  'custom.axisSoftMax': SOFT_LIMITS,
  'custom.scaleDistribution': [AXIS[0], `${AXIS[1]} log axis ignores the soft max`],
  'custom.transform': CONSTANT,
  'custom.lineStyle': CONSTANT,
  'custom.spanNulls': [
    'span-nulls.canvas.test.tsx',
    'cartesian Connect null values connects the line over each null (Always)',
  ],
  'custom.insertNulls': [
    'insert-nulls.canvas.test.tsx',
    'cartesian Disconnect values breaks the line at the 80 min gap with a 30 min threshold',
  ],
  'custom.fillBelowTo': [
    FILL_BELOW[0],
    `${FILL_BELOW[1]} fills from max to min with the default opacity, and not to the axis`,
  ],
  'custom.lineInterpolation': [FILL_BELOW[0], `${FILL_BELOW[1]} steps the band with step after lines that cross`],
  'custom.barAlignment': [
    BAR_ALIGNMENT[0],
    `${BAR_ALIGNMENT[1]} draws the bars of Before, Center and After at each time`,
  ],
  'custom.barWidthFactor': [
    BAR_ALIGNMENT[0],
    `${BAR_ALIGNMENT[1]} draws the bars of a field with a bar width factor at the center of each time`,
  ],
  'custom.thresholdsStyle.mode': [PANEL[0], `${PANEL[1]} thresholds renders lines and filled regions`],
  'custom.gradientMode': [GRADIENT[0], `${GRADIENT[1]} draws the gradient of each series over the plot`],
  'custom.lineWidth': EACH_STYLE,
  'custom.fillOpacity': EACH_STYLE,
  'custom.pointSize': EACH_STYLE,
  'custom.showPoints': EACH_STYLE,
  'custom.show': XY_OPTION,
  'custom.pointShape': XY_OPTION,
  'custom.pointStrokeWidth': XY_OPTION,
  'custom.hideFrom': [STYLE[0], `${STYLE[1]} draws no line for a field with Hide in area: Viz`],
  'custom.showValues': [STYLE[0], `${STYLE[1]} draws the value at each point of a line with Show values on`],
  'field.min': MIN_MAX,
  'field.max': MIN_MAX,
  'field.unit': UNIT,
  'field.decimals': UNIT,
  'field.color': THRESHOLD_COLOR,
  'field.thresholds': THRESHOLD_COLOR,
  'field.fieldMinMax': [
    BARS[0],
    `${BARS[1]} fills each bar from its percentage threshold step in the range of its field, with Field min/max on`,
  ],
  'field.mappings': [
    BARS[0],
    `${BARS[1]} fills the bar that a value mapping matches with the mapping color, and labels it with the mapping text`,
  ],
  'field.noValue': [BARS[0], `${BARS[1]} keeps the value labels at full size when a NaN bar has a long No value text`],
  // "Fill below to" finds its field by the display name.
  'field.displayName': [
    FILL_BELOW[0],
    `${FILL_BELOW[1]} fills to the field that has the target name as its display name`,
  ],
};

/** Options that change the canvas and have no baseline. Remove an entry when its baseline is added. */
const KNOWN_GAPS: string[] = [];

const HOVER = ['integration-tests/bars/hover.integration.test.tsx', 'bar hover and legend'];

/**
 * Options that change the canvas only on a hover: the highlight of a bar, and the crosshair. A baseline is a paint
 * with no pointer, so each option has an integration test that asserts the drawn primitives after a hover: the file
 * in `src/lib/components` and the full test name.
 */
const HOVER_TESTS: Record<string, string[]> = {
  fullHighlight: [HOVER[0], `${HOVER[1]} draws a band over the hovered category with "Highlight full area on hover"`],
  'tooltip.mode': [
    HOVER[0],
    `${HOVER[1]} strokes the vertical crosshair line at the hovered time with the tooltip mode %s`,
  ],
};

const LEGEND = 'The Grafana legend is DOM, not canvas.';
const TOOLTIP = 'The tooltip is DOM, not canvas.';

/** Options that do not change the canvas, and the reason. */
const NOT_ON_CANVAS: Record<string, string> = {
  'fields.volume': 'The candlestick does not draw the volume yet (#491).',
  'animation.enabled': 'The animation changes only the frames before the last frame.',
  'legend.showLegend': LEGEND,
  'legend.displayMode': LEGEND,
  'legend.placement': LEGEND,
  'legend.width': LEGEND,
  'legend.overflow': LEGEND,
  'legend.limit': LEGEND,
  'legend.calcs': LEGEND,
  'legend.enableFacetedFilter': LEGEND,
  'tooltip.sort': TOOLTIP,
  'tooltip.hideZeros': TOOLTIP,
  'tooltip.maxWidth': TOOLTIP,
  'tooltip.maxHeight': TOOLTIP,
  'field.links': TOOLTIP,
  'field.filterable': TOOLTIP,
};

/** Every panel option path, every custom field config id (`custom.<path>`), and every standard field option as `field.<id>`. */
const registeredOptions = async () => {
  const { plugin } = await import('modules/cartesian/module');
  // https://github.com/grafana/grafana/blob/main/packages/grafana-data/src/panel/PanelPlugin.ts
  const builder = new PanelOptionsEditorBuilder<PanelOptions>();
  plugin.getPanelOptionsSupplier()(builder, { data: [] } as StandardEditorContext<PanelOptions>);
  const fieldConfig = plugin.fieldConfigRegistry.list().map((item) => (item.isCustom ? item.id : `field.${item.id}`));
  return [...new Set([...builder.getItems().map((item) => item.path), ...fieldConfig])];
};

describe('cartesian option baselines', () => {
  it('has each option in one list, and no entry for an option that the editor does not have', async () => {
    const lists = [BASELINES, HOVER_TESTS, NOT_ON_CANVAS].flatMap(Object.keys);
    const listed = [...lists, ...KNOWN_GAPS];
    expect((await registeredOptions()).sort()).toEqual(listed.sort());
  });

  it.each([
    ...Object.entries(BASELINES).map((entry) => [...entry, true] as const),
    ...Object.entries(HOVER_TESTS).map((entry) => [...entry, false] as const),
  ])(
    '%s cites a test of its kind that exists, in a file that names the option',
    (option, [file, testName], snapshot) => {
      const tests = parseTests(path.join(COMPONENTS, file)).filter(
        (test) => test.snapshot === snapshot && !test.skipped
      );
      expect(tests.map((test) => test.fullName)).toContain(testName);
      // shortcut: this finds only a citation of a file that never names the option, upgrade when `parseTests` gives the test body.
      expect(readFileSync(path.join(COMPONENTS, file), 'utf8')).toContain(option.split('.').pop());
    }
  );
});
