import { PanelPlugin, type SelectFieldConfigSettings } from '@grafana/data';
import { initPluginTranslations } from '@grafana/i18n';
import { commonOptionsBuilder } from '@grafana/ui';
import {
  FLAME_GRAPH_DIRECTION_DEFAULT,
  FLAME_GRAPH_SYMBOL_LABEL_DEFAULT,
  FLAME_GRAPH_TEXT_ALIGN_DEFAULT,
  flameGraphDirectionOptions,
  flameGraphSymbolLabelOptions,
  flameGraphTextAlignOptions,
  HIERARCHY_LEAF_DEPTH_DEFAULT,
  hierarchySeriesTypeOptions,
  seriesTypePath,
} from 'editor/constants';
import {
  PIE_LABELS_DEFAULT,
  PIE_SORT_DEFAULT,
  pieLabelOptions,
  pieLabelsPath,
  pieSortOptions,
  pieSortPath,
} from 'editor/pie';
import { type EChartsFieldConfig, type PieLabel } from 'editor/types';
import { makeLazyPanel } from 'lib/components/LazyPanel';
import { loadHierarchy } from 'lib/echarts/families/loadHierarchy';
import { describeCommonOptions } from 'lib/grafana/editor/common/describe-common-options';
import { STANDARD_FIELD_OPTIONS } from 'lib/grafana/editor/common/fieldConfig';
import { addStandardDataReduceOptions } from 'lib/grafana/editor/common/standardReducer';
import { type PanelOptions } from 'types';
import { hierarchySuggestionsSupplier } from './suggestions';

// Initialize i18n before the option builders below call `t()`. Every module is
// its own webpack entry (see getEntries in .config/bundler/utils.ts), so
// Grafana can load this panel without any other module having run.
declare const __PLUGIN_ID__: string;

initPluginTranslations(__PLUGIN_ID__);

// Hierarchy family panel: a value-weighted tree rendered as a treemap (nested
// rectangles), sunburst (radial rings) or flame graph (rows). The variants share the same tree
// model, reconstructed from a flame-graph nested-set frame or a flat categorical
// frame (see echarts/converters/hierarchy.ts). The panel-level `seriesType`
// picks the render variant.
export const plugin = new PanelPlugin<PanelOptions, EChartsFieldConfig>(makeLazyPanel('hierarchy', loadHierarchy))
  .useFieldConfig({
    standardOptions: STANDARD_FIELD_OPTIONS,
    // Register `custom.hideFrom` so Grafana keeps the legend visibility override
    // (it skips unregistered override properties). The chart reads the hidden
    // top-level nodes by name (see `lib/grafana/fields/seriesConfig.ts`).
    // https://grafana.com/docs/grafana/latest/panels-visualizations/configure-legend/
    useCustomConfig: (builder) => {
      commonOptionsBuilder.addHideFrom(builder);
    },
  })
  .setPanelOptions((builder) => {
    // Panel-level render variant: treemap, sunburst or flame graph.
    builder.addRadio({
      path: seriesTypePath,
      name: 'Chart type',
      description: 'The chart that shows the hierarchy.',
      category: ['Hierarchy'],
      defaultValue: 'treemap',
      settings: {
        options: hierarchySeriesTypeOptions,
      },
    });

    // The levels of a flat frame (see `frameToHierarchy`). A flame graph frame has its own levels.
    // https://grafana.com/developers/plugin-tools/how-to-guides/panel-plugins/add-panel-options
    builder.addStringArray({
      path: 'hierarchyLevels',
      name: 'Levels',
      description:
        'The fields or labels that make the levels, top level first. Empty: each text field is a level, in field order.',
      category: ['Hierarchy'],
      defaultValue: [],
      settings: { placeholder: 'Field or label name' },
    });

    // The treemap shows this number of levels, and a click on a parent shows the levels below it.
    // The sunburst shows all levels: it has no drill down.
    builder.addNumberInput({
      path: 'hierarchyLeafDepth',
      name: 'Levels shown',
      description:
        'The number of levels that the treemap shows at one time. Click a parent to see the levels below it.',
      category: ['Hierarchy'],
      defaultValue: HIERARCHY_LEAF_DEPTH_DEFAULT,
      settings: { integer: true, min: 1, max: 10 },
      showIf: (options) => options.seriesType !== 'sunburst' && options.seriesType !== 'flamegraph',
    });

    builder.addRadio({
      path: 'flameGraphDirection',
      name: 'Direction',
      description: 'Root at top: as core Flame graph. Root at bottom: the classic flame graph.',
      category: ['Hierarchy'],
      defaultValue: FLAME_GRAPH_DIRECTION_DEFAULT,
      settings: { options: flameGraphDirectionOptions },
      showIf: (options) => options.seriesType === 'flamegraph',
    });

    // The same paths, values and defaults as the pie options: one option shape for Sort and Labels in the plugin.
    builder.addSelect({
      path: pieSortPath,
      name: 'Sort',
      description: 'Descending: the largest node is first. None: the nodes keep the order of the data on each refresh.',
      category: ['Hierarchy'],
      defaultValue: PIE_SORT_DEFAULT,
      settings: { options: pieSortOptions },
      showIf: (options) => options.seriesType !== 'flamegraph',
    });
    // Both generic arguments are necessary: see `addPieLabelOptions`.
    builder.addMultiSelect<PieLabel, SelectFieldConfigSettings<PieLabel>>({
      path: pieLabelsPath,
      name: 'Labels',
      description: 'The text on each node. The value has the unit of the field. The percent is the share of the total.',
      category: ['Hierarchy'],
      defaultValue: PIE_LABELS_DEFAULT,
      settings: { options: pieLabelOptions },
    });

    builder.addRadio({
      path: 'flameGraphSymbolLabel',
      name: 'Symbol label',
      description:
        'Full: the symbol with its import path. Name: the symbol without it. The tooltip always shows the full symbol.',
      category: ['Hierarchy'],
      defaultValue: FLAME_GRAPH_SYMBOL_LABEL_DEFAULT,
      settings: { options: flameGraphSymbolLabelOptions },
      showIf: (options) => options.seriesType === 'flamegraph',
    });

    builder.addRadio({
      path: 'flameGraphTextAlign',
      name: 'Text align',
      description:
        'The part of a long name that a narrow frame shows. Left: the start. Right: the end, without the value and percent.',
      category: ['Hierarchy'],
      defaultValue: FLAME_GRAPH_TEXT_ALIGN_DEFAULT,
      settings: { options: flameGraphTextAlignOptions },
      showIf: (options) => options.seriesType === 'flamegraph',
    });

    // The standard Value options (Show, Limit, Calculation, Fields), with the default calculation of core
    // Stat: the last value that is not null. `frameToHierarchy` applies them to the flat frames.
    // https://grafana.com/docs/grafana/latest/panels-visualizations/visualizations/stat/#value-options
    addStandardDataReduceOptions(builder);

    commonOptionsBuilder.addLegendOptions(builder);
    // `singleOnly`: a hierarchy hover is always one node, so "All" has nothing to
    // list. Note `hierarchyChartModule` does *not* set `singleTooltipOnly`, so a
    // dashboard saved with `multi` before this still builds an axis trigger; see
    // `ChartModule.singleTooltipOnly`.
    commonOptionsBuilder.addTooltipOptions(builder, true);
    describeCommonOptions(builder);

    return builder;
  })
  // Advertise fitness for numeric/instant data (flat categorical path).
  .setSuggestionsSupplier(hierarchySuggestionsSupplier);
