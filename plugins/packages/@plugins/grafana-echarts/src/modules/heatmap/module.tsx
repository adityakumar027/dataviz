import { FieldConfigProperty, PanelPlugin, type SelectFieldConfigSettings } from '@grafana/data';
import { initPluginTranslations } from '@grafana/i18n';
import { commonOptionsBuilder } from '@grafana/ui';
import { cartesianOverrideOptions } from 'editor/cartesian';
import { heatmapLegendCategoryName, seriesCategoryName } from 'editor/constants';
import { type EChartsFieldConfig } from 'editor/types';
import { makeLazyPanel } from 'lib/components/LazyPanel';
import { loadHeatmap } from 'lib/echarts/families/loadHeatmap';
import { addCartesianAnnotationOptions } from 'lib/grafana/editor/cartesian/annotations';
import { ONE_CLICK_LINKS_OPTION, STANDARD_FIELD_OPTIONS } from 'lib/grafana/editor/common/fieldConfig';
import { addCommonLegendAndTooltip } from 'lib/grafana/editor/common/legend-and-tooltip';
import { ColorScaleWidthEditor } from 'lib/grafana/editor/heatmap/ColorScaleWidthEditor';
import {
  addCoreHeatmapExemplarOptions,
  addCoreHeatmapOptions,
  addCoreHeatmapTooltipOptions,
} from 'lib/grafana/editor/heatmap/core-options';
import { preloadHeatmapCalculator } from 'lib/grafana/heatmap/calculate';
import { frameXIsTime } from 'lib/grafana/heatmap/xField';
import { heatmapColorSchemeDefault, heatmapLayoutDefault } from 'lib/echarts/options/constants';
import { type HeatmapColorScheme } from 'lib/echarts/options/types';
import { heatmapColorSchemeOptions, heatmapLayoutOptions } from 'modules/heatmap/constants';
import { type PanelOptions } from 'types';
import { heatmapPanelChangeHandler } from './panelChange';
import { heatmapSuggestionsSupplier } from './suggestions';

// Initialize i18n before the option builders below call `t()`. Every module is
// its own webpack entry (see getEntries in .config/bundler/utils.ts), so
// Grafana can load this panel without any other module having run.
declare const __PLUGIN_ID__: string;

initPluginTranslations(__PLUGIN_ID__);

// Heatmap family panel: renders Grafana heatmap frames as ECharts
// cells. The family is fixed to `heatmap`; the shared Panel resolves the
// composite heatmap chart module.
//
// This is the one composite panel, so it is the only place cross-family mixing
// is allowed: a numeric frame whose field is overridden to a cartesian type
// (line/bar/scatter) via the per-field override below is drawn as a cartesian
// overlay on top of the heatmap cells (see `frameHasCartesianOverride`).
export const plugin = new PanelPlugin<PanelOptions, EChartsFieldConfig>(
  // Load core's heatmap transformer with the panel chunk, for "Calculate from data".
  makeLazyPanel('heatmap', loadHeatmap, preloadHeatmapCalculator)
)
  .useFieldConfig({
    standardOptions: { ...STANDARD_FIELD_OPTIONS, [FieldConfigProperty.Links]: ONE_CLICK_LINKS_OPTION },
    // Per-field series type override, scoped to cartesian types. Overriding a
    // numeric frame's field to line/bar/scatter promotes it from a heatmap
    // bucket row to a cartesian overlay drawn over the cells — the sanctioned
    // cross-family (heatmap + line) mix that only this composite panel owns.
    useCustomConfig: (builder) => {
      builder.addSelect({
        path: 'seriesType',
        name: 'Series type',
        description: 'Draw matching fields as a cartesian overlay on the heatmap (cartesian types only).',
        hideFromDefaults: true,
        settings: {
          options: cartesianOverrideOptions,
          allowCustomValue: false,
          isClearable: true,
        },
      });

      // Register `custom.hideFrom` so the legend visibility toggle's `byName`
      // override is applied by Grafana. Only the cartesian overlay series carry
      // legend items; the chart strips overlay fields flagged `hideFrom.viz`
      // (see `lib/grafana/fields/seriesConfig.ts`).
      commonOptionsBuilder.addHideFrom(builder);
    },
  })
  .setPanelOptions((builder) => {
    // Heatmap coordinate model: `binned` (continuous interval cells, the
    // dataplane default) vs `matrix` (categorical grid via native ECharts heatmap).
    builder.addRadio({
      path: 'heatmapLayout',
      name: 'Layout',
      description:
        'Binned draws dataplane heatmap frames as interval cells on continuous axes; Matrix draws a category × category grid.',
      defaultValue: heatmapLayoutDefault,
      settings: {
        options: heatmapLayoutOptions,
      },
      category: [seriesCategoryName],
    });

    builder.addSelect<HeatmapColorScheme, SelectFieldConfigSettings<HeatmapColorScheme>>({
      path: 'heatmapColorScheme',
      name: 'Heatmap color scheme',
      description: 'The colors of the cells. A gradient has no steps. Each other scheme is a scheme of core Heatmap.',
      defaultValue: heatmapColorSchemeDefault,
      settings: {
        options: heatmapColorSchemeOptions,
      },
      category: [seriesCategoryName],
      // Binned opacity mode colors cells from a single fill instead. Matrix never reads color.mode.
      showIf: (options) => options.heatmapLayout === 'matrix' || options.color?.mode !== 'opacity',
    });

    addCoreHeatmapOptions(builder);

    // Placement of the ECharts visualMap (the heatmap cell color scale). Grouped
    // separately from the Grafana DOM "Legend" (which governs overlay series).
    builder.addRadio({
      path: 'heatmapColorScale.placement',
      name: 'Placement',
      description: 'Where to render the heatmap color scale (the ECharts visualMap legend).',
      defaultValue: 'right',
      settings: {
        options: [
          { value: 'right', label: 'Right' },
          { value: 'bottom', label: 'Bottom' },
          { value: 'none', label: 'None' },
        ],
      },
      category: [heatmapLegendCategoryName],
    });
    builder.addCustomEditor({
      id: 'heatmapColorScale.width',
      path: 'heatmapColorScale.width',
      name: 'Width',
      description: 'The width of the color scale on the right, in pixels or in percent of the panel width.',
      category: [heatmapLegendCategoryName],
      showIf: (options) => (options.heatmapColorScale?.placement ?? 'right') === 'right',
      editor: ColorScaleWidthEditor,
    });

    // @todo We only need this in a somewhat edge-case situation, so it really sucks that we always have to display the
    // legend in the editor UI because the field config is applied to the data frame after the panel options are already
    // built. So we don't have the field config override that we want to know if a field has been selected to render as a cartesian series.
    addCommonLegendAndTooltip(builder);
    addCoreHeatmapTooltipOptions(builder);

    addCoreHeatmapExemplarOptions(builder);

    // Core "Annotations" options. Only the Binned layout with a time x axis draws annotations: each
    // frame has a time x field, as `frameToBinnedHeatmap` reads it.
    // shortcut: an overlay frame is read as a cell frame, so one with a first field that is not time hides
    // the options; filter with `frameHasCartesianOverride` if that occurs (it adds 4 KB to this entry file).
    addCartesianAnnotationOptions(
      builder,
      (options, data) => options.heatmapLayout !== 'matrix' && (data ?? []).every(frameXIsTime)
    );

    return builder;
  })
  // Receive the dashboard annotations in `data.annotations`, as core Heatmap. Without this, a Scenes
  // dashboard removes them before the panel renders (`VizPanel` reads `plugin.dataSupport`).
  // https://github.com/grafana/grafana/blob/main/packages/grafana-data/src/panel/PanelPlugin.ts
  .setDataSupport({ annotations: true })
  // Best fit whenever the data is tagged as a Grafana heatmap frame (opts in
  // via `"suggestions": true` in plugin.json).
  .setSuggestionsSupplier(heatmapSuggestionsSupplier)
  // A change from core Heatmap keeps the core options that this panel reads.
  .setPanelChangeHandler(heatmapPanelChangeHandler);
