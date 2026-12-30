import { FieldConfigProperty, PanelPlugin, type SelectFieldConfigSettings } from '@grafana/data';
import { initPluginTranslations } from '@grafana/i18n';
import { GraphThresholdsStyleMode, GraphTransform } from '@grafana/schema';
import { commonOptionsBuilder, getGraphFieldOptions } from '@grafana/ui';
import {
  cartesianOverrideOptionsWithAuto,
  cartesianSeriesTypeOptionsWithAuto,
  multiValueSeriesTypeOptionsWithAuto,
  stackSeriesName,
  stackSeriesPath,
  thresholdsCategoryName,
  thresholdsStyleModeName,
  thresholdsStyleModePath,
} from 'editor/cartesian';
import { seriesTypePath } from 'editor/constants';
import { type EChartsGraphFieldConfig, type SeriesTypeOption } from 'editor/types';
import { makeLazyPanel } from 'lib/components/LazyPanel';
import { loadCartesian } from 'lib/echarts/families/loadCartesian';
import { framesLookMultiValue } from 'lib/echarts/converters/multiValueCartesian';
import { addCartesianAnnotationOptions, addCartesianTimeZoneOption } from 'lib/grafana/editor/cartesian/annotations';
import { addCartesianBarChartOptions } from 'lib/grafana/editor/cartesian/bar-chart';
import { addCartesianBarFillOpacityOptions } from 'lib/grafana/editor/cartesian/bar-fill-opacity';
import { addCartesianBarRadiusOptions } from 'lib/grafana/editor/cartesian/bar-radius';
import { addCartesianBarAlignmentFieldConfig } from 'lib/grafana/editor/cartesian/bar-alignment';
import { addCartesianBarWidthOptions } from 'lib/grafana/editor/cartesian/bar-width';
import { addCartesianBarsIncludeZeroOptions } from 'lib/grafana/editor/cartesian/bars-include-zero';
import { addCartesianFillBelowToFieldConfig } from 'lib/grafana/editor/cartesian/fill-below-to';
import { addCartesianFillOpacityOptions } from 'lib/grafana/editor/cartesian/fill-opacity';
import {
  addCartesianHistogramFieldConfig,
  addCartesianHistogramOptions,
  hideUnreadFieldConfigInHistogram,
} from 'lib/grafana/editor/cartesian/histogram';
import { addCartesianSeriesStyleFieldConfig } from 'lib/grafana/editor/cartesian/series-style';
import { addCartesianLineWidthOptions } from 'lib/grafana/editor/cartesian/line-width';
import { addCartesianPointSizeOptions } from 'lib/grafana/editor/cartesian/point-size';
import { showIfBarOption, showIfLineOption } from 'lib/grafana/editor/cartesian/series-types';
import { addCartesianLineInterpolationFieldConfig } from 'lib/grafana/editor/cartesian/line-interpolation';
import { addCartesianLineStyleFieldConfig } from 'lib/grafana/editor/cartesian/line-style';
import { addCartesianInsertNullsFieldConfig } from 'lib/grafana/editor/cartesian/insert-nulls';
import { addCartesianSpanNullsFieldConfig } from 'lib/grafana/editor/cartesian/span-nulls';
import { addCartesianValueLabelOptions } from 'lib/grafana/editor/cartesian/value-labels';
import { addCartesianXTickLabelOptions } from 'lib/grafana/editor/cartesian/x-tick-labels';
import { addCartesianBoxplotOptions } from 'lib/grafana/editor/cartesian/boxplot';
import { addCartesianCandlestickOptions } from 'lib/grafana/editor/cartesian/candlestick';
import { addCartesianXTickRotateOptions } from 'lib/grafana/editor/cartesian/x-tick-rotate';
import { addCartesianSeriesMappingOption, addCartesianXYChartFieldConfig } from 'lib/grafana/editor/cartesian/xy-chart';
import { describeCommonOptions } from 'lib/grafana/editor/common/describe-common-options';
import { addEditorModeOption } from 'lib/grafana/editor/common/editor-mode';
import { ONE_CLICK_LINKS_OPTION, STANDARD_FIELD_OPTIONS } from 'lib/grafana/editor/common/fieldConfig';
import { addCommonLegendAndTooltip } from 'lib/grafana/editor/common/legend-and-tooltip';
import { addPerformanceOptions } from 'lib/grafana/editor/common/performance-options';
import { type PanelOptions } from 'types';
import { cartesianPresetsSupplier } from './presets';
import { cartesianSuggestionsSupplier } from './suggestions';
import { cartesianPanelChangeHandler } from './panelChange';

// Initialize i18n before the option builders below call `t()`. Every module is
// its own webpack entry (see getEntries in .config/bundler/utils.ts), so
// Grafana can load this panel without any other module having run.
declare const __PLUGIN_ID__: string;

initPluginTranslations(__PLUGIN_ID__);

// Cartesian family panel: line/bar/scatter on a time/value grid.
// The family is fixed by this nested plugin's identity, so the panel-level
// picker only offers cartesian render types. Which family fits the data is advertised via the Suggestions
// supplier below.
//
// This panel is cartesian-only: mixing stays within the family via the
// per-field override below (e.g. one field as `bar`, others as `line`).
// Cross-family mixing (e.g. heatmap + line) is reserved for the composite
// heatmap panel, so heatmap frames never route here.
export const plugin = new PanelPlugin<PanelOptions, EChartsGraphFieldConfig>(makeLazyPanel('cartesian', loadCartesian))
  // Standard field config options (Color scheme, Unit, Decimals, Min, Max,
  // Display name, No value, Thresholds, Value mappings, Data links). Grafana
  // includes the full set by default and applies them to every field in
  // `data.series` before the panel renders; here we customize Color, and data links have the One click switch, as
  // core Time series and XY chart.
  // https://grafana.com/docs/grafana/latest/panels-visualizations/configure-data-links/
  .useFieldConfig({
    standardOptions: { ...STANDARD_FIELD_OPTIONS, [FieldConfigProperty.Links]: ONE_CLICK_LINKS_OPTION },
    // Per-field series type override. Combined with Grafana field overrides
    // (by name, regex, type, or query), this lets a single panel mix cartesian
    // types, e.g. drawing one field as `bar` and another as `line`. Unset
    // fields fall back to the panel-level series type.
    useCustomConfig: (builder) => {
      builder.addSelect<SeriesTypeOption, SelectFieldConfigSettings<SeriesTypeOption>>({
        path: seriesTypePath,
        defaultValue: 'Auto',
        name: 'Series type',
        description: 'Sets series renderer (bar, line, scatter)',
        hideFromDefaults: true,
        settings: {
          options: cartesianOverrideOptionsWithAuto,
          allowCustomValue: false,
          isClearable: true,
        },
      });

      // Per-field stack override. Only meaningful when the field renders as a
      // bar, or as a line on a time axis, so it is shown only when this field's
      // Series type override is `bar` or `line`.
      // Grafana field-config `showIf` only sees this field's custom config, not
      // the panel-level series type.
      // No default: Grafana writes a field default into every field, and this
      // override would then always beat the panel-level Stacking option.
      builder.addBooleanSwitch({
        path: stackSeriesPath,
        name: stackSeriesName,
        category: ['Bar chart'],
        description: 'Stack this field with the other stacked series of its type: bar, or line on a time axis.',
        showIf: (config) => config.seriesType === 'bar' || config.seriesType === 'line',
      });

      // Core `custom.stacking.group`: a field stacks only with the fields of the same group. Read back in
      // `getFieldStackId`. No default, as the Stacking switch above.
      // https://grafana.com/docs/grafana/latest/panels-visualizations/visualizations/time-series/#stack-series
      builder.addTextInput({
        path: 'stackGroup',
        name: 'Stack group',
        category: ['Bar chart'],
        description: 'Stack this field only with the stacked fields of the same group. Empty is the group A.',
        settings: { placeholder: 'A' },
      });

      // The standard "Axis" field config of core Time series and Bar chart:
      // placement, label, width, grid lines, color, border, scale, centered zero
      // and soft min/max. Read back in `buildCartesianYAxes`. Fields are grouped
      // onto one y-axis per distinct unit, so the first field of a unit sets it.
      // https://grafana.com/developers/plugin-tools/how-to-guides/panel-plugins/custom-panel-option-editors
      commonOptionsBuilder.addAxisConfig(builder, {});
      // Core "Transform: Negative Y": the series draws below zero, and its
      // tooltip and value labels keep the field value. See `isNegativeY`.
      // Core "Transform: Constant": a line or point series draws one line across
      // the plot at its first value. See `isConstant`.
      builder.addSelect({
        path: 'transform',
        name: 'Transform',
        category: ['Graph styles'],
        settings: {
          options: [
            {
              value: GraphTransform.Constant,
              label: 'Constant',
              description: 'Show the first value as a constant line',
            },
            {
              value: GraphTransform.NegativeY,
              label: 'Negative Y',
              description: 'Flip the results to negative values on the y axis',
            },
          ],
          isClearable: true,
        },
        hideFromDefaults: true,
      });

      // Core "Line style" of line series: Solid, Dash or Dots.
      addCartesianLineStyleFieldConfig(builder);

      // Core "Connect null values" of line series: Never, Always or a gap threshold.
      addCartesianSpanNullsFieldConfig(builder);

      // Core "Disconnect values" of line series: Never or a gap threshold.
      addCartesianInsertNullsFieldConfig(builder);

      // Core "Fill below to" of line series: the fill stops at another series. Override only.
      addCartesianFillBelowToFieldConfig(builder);

      // Core "Line interpolation" of line series: Linear, Smooth, Step before or Step after.
      addCartesianLineInterpolationFieldConfig(builder);

      // Core "Bar alignment" of bar series on a time axis: Before, Center or After.
      addCartesianBarAlignmentFieldConfig(builder);

      // Threshold display (writes the custom `thresholdsStyle.mode` field
      // config; read back in `attachThresholdMarks`). The standard Thresholds
      // section already edits the step values; this chooses how they render as
      // ECharts markLine/markArea overlays. Grouped with the standard Thresholds
      // category so it sits beside the steps editor. The option list is Grafana's
      // own `graphFieldOptions.thresholdsDisplayModes` (used by the core time
      // series panel), which omits the schema value `series`, which core does
      // not draw. `getGraphFieldOptions()` is called (rather than the deprecated
      // `graphFieldOptions` constant) so its translated labels load correctly.
      builder.addSelect({
        path: thresholdsStyleModePath,
        name: thresholdsStyleModeName,
        category: [thresholdsCategoryName],
        defaultValue: GraphThresholdsStyleMode.Off,
        settings: {
          options: getGraphFieldOptions().thresholdsDisplayModes,
        },
      });

      // Core Histogram field settings: Stacking, Line width and Fill opacity.
      addCartesianHistogramFieldConfig(builder);

      // Core Time series Gradient mode, and Point size and Show points per field (overrides only).
      addCartesianSeriesStyleFieldConfig(builder);

      // Core XY chart Show, Point shape and Point stroke width of a scatter on a number x axis.
      addCartesianXYChartFieldConfig(builder);

      // Register the standard `custom.hideFrom` field config ("Hide in area"
      // switches). Required so the legend visibility toggle's `byName` override
      // is applied by Grafana's field-override engine (unregistered override
      // properties are skipped); the chart then strips fields flagged
      // `hideFrom.viz`. See `lib/grafana/fields/seriesConfig.ts`.
      commonOptionsBuilder.addHideFrom(builder);

      // The histogram mode does not read some options, such as the log axis and the Series type. It runs
      // last, so it sees every option. See `getCountAxisField`.
      hideUnreadFieldConfigInHistogram(builder);
    },
  })
  .setPanelOptions((builder) => {
    // Editor mode (Default / Advanced) — tiers the editor surface. Registered
    // first so it renders at the top. The core-parity controls below are always
    // shown, including the bar/line geometry, tick rotation and Show points (#404).
    // The ECharts-only options (value-label position, Downsampling, Animation) gate
    // on Advanced via `showIf: isAdvancedEditorMode`. See docs/options-modes.md.
    addEditorModeOption(builder);

    // Panel-level series type: the base render type applied to every field (the
    // per-field override above can still switch individual single-value fields).
    // 'Auto' resolves the best type from the data (see `resolveAutoSeriesType`).
    // Options are data-aware: when the frames are shaped for a multi-value type
    // (candlestick OHLC / boxplot five-number summary) only candlestick/boxplot/histogram
    // are offered; otherwise every render type. The two lists have `histogram`: it needs only number fields. This is the only
    // control that writes the panel-level `options.seriesType`, so it also lets a
    // provisioned candlestick/boxplot panel switch to another cartesian type.
    builder.addSelect<SeriesTypeOption, SelectFieldConfigSettings<SeriesTypeOption>>({
      path: seriesTypePath,
      name: 'Series type',
      description: 'Base render type for the panel. Auto picks the best fit from the data.',
      defaultValue: 'Auto',

      settings: {
        options: cartesianSeriesTypeOptionsWithAuto,
        getOptions: (context) =>
          Promise.resolve(
            framesLookMultiValue(context.data)
              ? multiValueSeriesTypeOptionsWithAuto
              : cartesianSeriesTypeOptionsWithAuto
          ),
        allowCustomValue: false,
      },
    });

    // Core XY chart option: Series mapping of a scatter.
    addCartesianSeriesMappingOption(builder);

    // Core Bar chart options: Stacking, Orientation, full-area hover highlight
    // and "Color by field".
    addCartesianBarChartOptions(builder);

    // Core Histogram options: the bucket options of the `histogram` series type.
    addCartesianHistogramOptions(builder);
    addCartesianBoxplotOptions(builder); // mean marker (boxplot)
    addCartesianCandlestickOptions(builder); // field pickers (candlestick)

    // Value labels — Default-tier "Show values" (Bar-chart parity) + Advanced
    // placement. Rendered by `getCartesianValueLabel`.
    addCartesianValueLabelOptions(builder);

    // Core-parity geometry / style options (Default tier). Each builder omits its
    // ECharts key at the default so untouched panels render identically.
    addCartesianBarWidthOptions(builder); // series.barWidth (bar)
    addCartesianBarRadiusOptions(builder); // itemStyle.borderRadius (bar)
    addCartesianBarsIncludeZeroOptions(builder); // yAxis.scale (bar)
    addCartesianBarFillOpacityOptions(builder); // itemStyle color alpha (bar)
    addCartesianLineWidthOptions(builder); // lineStyle.width (line)
    addCartesianFillOpacityOptions(builder); // areaStyle.opacity (line → area)
    addCartesianPointSizeOptions(builder); // symbolSize / showSymbol (line/scatter)
    addCartesianXTickRotateOptions(builder); // xAxis.axisLabel.rotate
    addCartesianXTickLabelOptions(builder); // xAxis.axisLabel formatter / interval

    // Standard Core Grafana "Legend" (Visibility, Mode, Placement, Width, Limit,
    // Values) + "Tooltip" options, registered in their own categories.
    addCommonLegendAndTooltip(builder);
    // Core Time series "Series visibility": the legend filter by series name or label (`LegendSeriesFilter`).
    // https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/timeseries/module.tsx
    builder.addBooleanSwitch({
      path: 'legend.enableFacetedFilter',
      name: 'Series visibility',
      category: ['Legend'],
      description: 'Enable filter to display series based on labels or names',
      showIf: (options) => options.legend.showLegend,
    });
    // "Text size > Value" sets the bar value label size; unset fits the bars.
    commonOptionsBuilder.addTextSizeOptions(builder, { withTitle: false, withValue: true });
    // Only bar labels read the value size (`converters/cartesianValues.ts`). `addTextSizeOptions` takes no `showIf`.
    const valueSize = builder.getItems().find((item) => item.path === 'text.valueSize');
    if (valueSize) {
      valueSize.showIf = showIfBarOption;
    }
    describeCommonOptions(builder);

    // Performance overrides: Show points (Default tier, core parity), and the
    // Advanced-gated Downsampling / Animation. ECharts' big-data levers are auto-tuned above density
    // thresholds; these let power users override the auto behavior. Cartesian
    // only — the time-series fast path doesn't apply to the other families, which
    // register the shared animation switch on its own via `addAnimationOption`.
    addPerformanceOptions(builder, showIfLineOption);

    // Core "Annotations" options: multi-row markers, and hide the lines and bands.
    addCartesianAnnotationOptions(builder);

    // Core "Axis > Time zone" of Time series: the chart uses it in place of the dashboard time zone.
    addCartesianTimeZoneOption(builder);

    return builder;
  })
  // Advertise fitness for the current data shape (opts in via
  // `"suggestions": true` in plugin.json).
  .setSuggestionsSupplier(cartesianSuggestionsSupplier)
  // The presets of core Time series and core Bar chart, in the panel editor (`presets.ts`).
  .setPresetsSupplier(cartesianPresetsSupplier)
  // Receive the dashboard annotations in `data.annotations`. Without this, a Scenes dashboard
  // removes them before the panel renders (`VizPanel` reads `plugin.dataSupport`).
  // https://github.com/grafana/grafana/blob/main/packages/grafana-data/src/panel/PanelPlugin.ts
  .setDataSupport({ annotations: true })
  // A switch from core Time series, Bar chart or Histogram keeps its options and field overrides (`panelChange.ts`).
  .setPanelChangeHandler(cartesianPanelChangeHandler);
