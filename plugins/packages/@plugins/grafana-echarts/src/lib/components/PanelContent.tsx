import { LoadingState } from '@grafana/data';
import { useTheme2 } from '@grafana/ui';
import { seriesTypePath } from 'editor/constants';
import { resolveSeriesType } from 'lib/echarts/charts/autoSeriesType';
import { resolveChartModule } from 'lib/echarts/charts/registry';
import { type ChartContext } from 'lib/echarts/charts/types';
import { type PickedHeatmapRange } from 'lib/echarts/options/heatmapRange';
import { isLegendVisible, resolveLegendOptions } from 'lib/echarts/options/legend';
import { resolveTimeZone } from 'lib/grafana/editor/cartesian/TimeZoneEditor';
import { isSeriesTypesOptionShown } from 'lib/grafana/editor/cartesian/series-types';
import { applySeriesMapping } from 'lib/grafana/fields/seriesMapping';
import { applyXField } from 'lib/grafana/fields/xField';
import { getRepresentativeFormatter } from 'lib/grafana/formatter';
import { insertNullRows } from 'lib/grafana/insertNulls';
import React, { type RefObject, useMemo, useState } from 'react';
import { type InteractedRelationsView } from 'lib/echarts/relations/options/view';
import { ChartContent } from './ChartContent';
import { DataIssueView } from './DataIssueView';
import { resolveTimelineIndex } from './ChartTimeSlider';
import { usePagination } from './hooks/usePagination';
import { type PanelComponentProps } from './types';

interface Props extends PanelComponentProps {
  relationsViewRef: RefObject<InteractedRelationsView | undefined>;
  heatmapRangeRef: RefObject<PickedHeatmapRange | undefined>;
}

export const PanelContent: React.FC<Props> = ({
  family,
  options,
  data,
  width,
  height,
  fieldConfig,
  timeZone: dashboardTimeZone,
  eventBus,
  timeRange,
  onChangeTimeRange,
  onFieldConfigChange,
  onOptionsChange,
  replaceVariables,
  id,
  title,
  isRenderer,
  relationsViewRef,
  heatmapRangeRef,
}) => {
  const theme = useTheme2();
  // The "Time zone" option of the cartesian panel replaces the dashboard time zone for the axis and the tooltip.
  // Only that panel has the editor of the option, so each other panel keeps the dashboard time zone.
  const timeZone = resolveTimeZone(family, options.timezone, dashboardTimeZone);
  // Panel-level series type may be `'Auto'`/unset (e.g. a freshly added panel).
  // Resolve it to a concrete type once — from the data and scoped to this panel's
  // family — so both the chart module and the ChartContext below see a real
  // series type (downstream axis/build code throws on a non-concrete one).
  const rawSeriesType = options[seriesTypePath];
  const seriesType = useMemo(
    () => resolveSeriesType(rawSeriesType, data.series, family),
    [rawSeriesType, data.series, family]
  );

  const chartModule = useMemo(() => resolveChartModule(seriesType), [seriesType]);

  const resolvedLegend = useMemo(() => resolveLegendOptions(chartModule, options), [chartModule, options]);

  const isVizLegend = isLegendVisible(resolvedLegend);

  const formatValue = useMemo(
    () => getRepresentativeFormatter(data.series, theme, timeZone),
    [data.series, theme, timeZone]
  );

  // The refIds of the panel queries. The geo layers filter by them (`getLayerFrames`).
  const queryRefIds = useMemo(() => data.request?.targets?.map((t) => t.refId), [data.request]);

  // Everything but the time selection. Split out because the selection is only meaningful
  // against the timeline below, so a context carrying both would be circular — and would
  // rebuild the whole stop list on every scrub.
  // "Disconnect values" of the cartesian panel. The timeline panels apply theirs in `prepareTimeline`.
  // "X Axis" applies when the editor shows it: a bar panel, or a bar field override.
  const xField = isSeriesTypesOptionShown(options, ['bar'], { fieldConfig }) ? options.xField : undefined;
  // "Series mapping" applies to a scatter panel.
  const { mapping, series } = options;
  const { frames, seriesNames } = useMemo(
    () =>
      family === 'cartesian'
        ? applySeriesMapping(
            insertNullRows(applyXField(data.series, xField, theme, timeZone)),
            seriesType,
            { mapping, series },
            fieldConfig
          )
        : { frames: data.series },
    [family, data.series, xField, theme, timeZone, seriesType, mapping, series, fieldConfig]
  );

  // "Page size" of the timeline panels: the frames of the selected page, and the page buttons.
  const isTimeline = family === 'timeline' || family === 'status-history';
  const pagination = usePagination(frames, isTimeline ? options.perPage : undefined);

  const baseContext: ChartContext = useMemo(
    () => ({
      frames: pagination.frames,
      seriesNames,
      annotations: data.annotations,
      queryRefIds,
      theme,
      timeZone,
      timeRange,
      options,
      seriesType,
      family,
      panelTitle: title,
      formatValue,
      fieldConfig,
      replaceVariables,
      isRenderer,
    }),
    [
      pagination.frames,
      seriesNames,
      data.annotations,
      queryRefIds,
      theme,
      timeZone,
      timeRange,
      options,
      seriesType,
      family,
      title,
      formatValue,
      fieldConfig,
      replaceVariables,
      isRenderer,
    ]
  );

  // The stops this render can be stepped through, or `null` for no slider. Relations can
  // supply them for both panels and preset previews. See `ChartModule.getTimeline`.
  const timeline = useMemo(() => chartModule.getTimeline?.(baseContext) ?? null, [chartModule, baseContext]);

  /**
   * The selected timestamp: **transient panel state**, never a saved option — scrubbing a
   * dashboard somebody is only reading must not mark it dirty. That is the line
   * `useRelationsPersistence` draws between an edit and a view.
   *
   * A timestamp rather than an index, re-clamped every render, because the dashboard
   * refreshes underneath it; see `resolveTimelineIndex`.
   */
  const [pickedTime, setPickedTime] = useState<number | null>(null);
  const selectedTime = timeline != null ? timeline[resolveTimelineIndex(timeline, pickedTime)] : null;

  const chartContext: ChartContext = useMemo(() => ({ ...baseContext, selectedTime }), [baseContext, selectedTime]);

  // Some Grafana responses still use the legacy singular error field.
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  const hasQueryError = data.state === LoadingState.Error || data.error != null || (data.errors?.length ?? 0) > 0;
  const dataIssue = useMemo(() => {
    if (data.state === LoadingState.Loading || hasQueryError) {
      return undefined;
    }
    return chartModule.getDataIssue?.(chartContext);
  }, [chartModule, chartContext, data.state, hasQueryError]);

  if (dataIssue != null) {
    const issueView = <DataIssueView data={data} panelId={id} fieldConfig={fieldConfig} message={dataIssue.message} />;
    // The issue can be of one page only, for example a lane with only null values. The page buttons stay, so
    // the user can go to a page that has data.
    return pagination.element ? (
      <>
        <div style={{ width, height: height - pagination.height }}>{issueView}</div>
        {pagination.element}
      </>
    ) : (
      issueView
    );
  }

  return (
    <>
      <ChartContent
        chartModule={chartModule}
        chartContext={chartContext}
        resolvedLegend={resolvedLegend}
        isVizLegend={isVizLegend}
        seriesType={seriesType}
        timeline={timeline}
        selectedTime={selectedTime}
        onSelectTime={setPickedTime}
        width={width}
        // The page buttons are below the chart and take their height from it, as core.
        height={height - pagination.height}
        fieldConfig={fieldConfig}
        timeZone={timeZone}
        eventBus={eventBus}
        onChangeTimeRange={onChangeTimeRange}
        onFieldConfigChange={onFieldConfigChange}
        onOptionsChange={onOptionsChange}
        relationsViewRef={relationsViewRef}
        heatmapRangeRef={heatmapRangeRef}
      />
      {pagination.element}
    </>
  );
};
