import { FieldColorModeId, FieldConfigProperty, PanelPlugin } from '@grafana/data';
import { initPluginTranslations } from '@grafana/i18n';
import { type EChartsTimelineFieldConfig } from 'editor/types';
import { makeLazyPanel } from 'lib/components/LazyPanel';
import { loadTimeline } from 'lib/echarts/families/loadTimeline';
import { ONE_CLICK_LINKS_OPTION, STANDARD_FILTERABLE_OPTION } from 'lib/grafana/editor/common/fieldConfig';
import { addCommonLegendAndTooltip } from 'lib/grafana/editor/common/legend-and-tooltip';
import {
  addAlignValueOption,
  addFillOpacityFieldOption,
  addLineWidthFieldOption,
  addMergeValuesOption,
  addNullsFieldOptions,
  addPerPageOption,
  addRowHeightOption,
  addShowValueOption,
} from 'lib/grafana/editor/timeline/core-options';
import { type PanelOptions } from 'types';
import { stateTimelineSuggestionsSupplier } from './suggestions';

const category = ['State timeline'];

declare const __PLUGIN_ID__: string;

initPluginTranslations(__PLUGIN_ID__);

// State timeline panel: one lane per value field, one bar per state, drawn by the
// timeline family (`lib/echarts/charts/timeline.ts`) with an ECharts `custom` series.
// Options, paths and defaults are core's state timeline ones:
// https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/state-timeline/module.tsx
export const plugin = new PanelPlugin<PanelOptions, EChartsTimelineFieldConfig>(makeLazyPanel('timeline', loadTimeline))
  .useFieldConfig({
    standardOptions: {
      // Core's default: a continuous green-yellow-red scheme, with value mappings for states.
      [FieldConfigProperty.Color]: {
        settings: { byValueSupport: true },
        defaultValue: { mode: FieldColorModeId.ContinuousGrYlRd },
      },
      [FieldConfigProperty.Filterable]: STANDARD_FILTERABLE_OPTION,
      [FieldConfigProperty.Links]: ONE_CLICK_LINKS_OPTION,
    },
    useCustomConfig: (builder) => {
      addLineWidthFieldOption(builder, category);
      addFillOpacityFieldOption(builder, category);
      addNullsFieldOptions(builder, category);
    },
  })
  .setPanelOptions((builder) => {
    addMergeValuesOption(builder, category);
    addShowValueOption(builder, category);
    addAlignValueOption(builder, category);
    addRowHeightOption(builder, category);
    addPerPageOption(builder, category);
    // Legend calcs are off: the legend lists states, as core's (`addLegendOptions(builder, false)`).
    addCommonLegendAndTooltip(builder, { includeLegendCalcs: false });
    return builder;
  })
  .setSuggestionsSupplier(stateTimelineSuggestionsSupplier);
