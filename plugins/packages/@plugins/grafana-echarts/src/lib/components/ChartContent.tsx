import { VizLayout } from '@grafana/ui';
import { type EChartsType } from 'lib/echarts/echarts';
import { getPanelOutsideDataRange } from 'lib/echarts/options/panelOption';
import React, { useContext, useEffect, useId, useMemo, useRef } from 'react';
import { ChartReportContext } from './chartReportContext';
import { ChartNotices } from './ChartNotices';
import { ChartTimeSlider, TIME_SLIDER_HEIGHT } from './ChartTimeSlider';
import { ChartZoomControls } from './ChartZoomControls';
import { GeoMarkersLegend } from './GeoMarkersLegend';
import { LEGEND_MARKER_ATTR } from './tooltip/constants';
import { EChart } from './EChart';
import { useGeoInstanceState } from './hooks/useGeoInstanceState';
import { useLegend } from './hooks/useLegend';
import { useLegendHighlight } from './hooks/useLegendHighlight';
import { usePanelNotices } from './hooks/usePanelNotices';
import { OutsideDataMessage } from './OutsideDataMessage';
import { type ChartContentProps } from './types';

export const ChartContent: React.FC<ChartContentProps> = ({
  chartModule,
  chartContext,
  resolvedLegend,
  isVizLegend,
  seriesType,
  timeline,
  selectedTime,
  onSelectTime,
  width,
  height,
  fieldConfig,
  timeZone,
  eventBus,
  onChangeTimeRange,
  onFieldConfigChange,
  onOptionsChange,
  relationsViewRef,
  heatmapRangeRef,
}) => {
  const isPreview = chartContext.options.isPreview === true;
  const outsideDataRange = useMemo(
    () => (isPreview ? undefined : getPanelOutsideDataRange(chartContext)),
    [chartContext, isPreview]
  );
  // Advisories for renders where the chart had to change the data to draw it
  // (e.g. the sankey cycle policy). Most families supply none.
  const notices = useMemo(() => chartModule.getNotices?.(chartContext) ?? [], [chartModule, chartContext]);
  // Hosts with `PanelContext.notices` show the notices in the panel header. `ChartNotices`
  // is the fallback for hosts without the API.
  const hostNotices = usePanelNotices(notices);

  // The roam action the corner zoom buttons dispatch, or `undefined` for a family or a
  // render with no zoomable view. Only relations supplies one — see `ChartZoomControls`
  // for why zoom is buttons rather than the scroll wheel.
  const zoomAction = useMemo(
    () => (isPreview ? undefined : chartModule.getZoomAction?.(chartContext)),
    [chartModule, chartContext, isPreview]
  );

  // The legends of the geo map layers, drawn over the chart. Other families supply none.
  const markerLegends = useMemo(
    () => (isPreview ? [] : (chartModule.getMarkerLegends?.(chartContext) ?? [])),
    [chartModule, chartContext, isPreview]
  );

  // The legend is `VizLayout`'s sibling, not `EChart`'s child, so its hover
  // emphasis reaches the chart through this ref rather than through the chart
  // instance state `EChart` keeps for its own hooks.
  const chartInstanceRef = useRef<EChartsType | null>(null);
  useLegendHighlight(chartInstanceRef, chartModule, chartContext, eventBus, !isPreview);
  useGeoInstanceState(chartInstanceRef, isPreview ? undefined : chartContext.family);

  // Identifies this panel's legend for the tooltip: a press there changes series visibility, so the pin stays.
  const legendMarkerId = useId();

  const { items: legendItems, renderLegend } = useLegend({
    chartModule,
    chartContext,
    resolvedLegend,
    isVizLegend,
    seriesType,
    fieldConfig,
    onFieldConfigChange,
    eventBus,
  });

  // The chart report of the Renderer reads the legend items and the chart of this draw (`renderer.102`).
  const onReportSource = useContext(ChartReportContext);
  const legendShown = legendItems.length > 0;
  useEffect(() => {
    onReportSource({ chart: chartInstanceRef, chartModule, chartContext, legendShown });
  }, [onReportSource, chartModule, chartContext, legendShown]);

  return (
    <VizLayout
      width={width}
      height={height}
      // The marker lets the tooltip tell a press on the legend from one on the plot, which keeps a pinned tooltip
      // open across a legend click. The legend is DOM (`VizLegend`), so this wrapper is the only place to put it.
      legend={legendItems.length > 0 ? <div {...{ [LEGEND_MARKER_ATTR]: legendMarkerId }}>{renderLegend()}</div> : null}
    >
      {(vizWidth: number, vizHeight: number) => {
        // The slider is the one piece of chrome that takes layout rather than overlaying the
        // plot, so the chart gets what is left. An explicit pixel height rather than
        // `flex: 1`: `EChart` pushes the same number into ECharts, which cannot read a
        // solved flex box.
        const chartHeight = vizHeight - (timeline != null ? TIME_SLIDER_HEIGHT : 0);
        return (
          <div style={{ width: vizWidth, height: vizHeight, display: 'flex', flexDirection: 'column' }}>
            {/* Positioned so the fallback `ChartNotices` badge can pin itself to the
                *chart's* corner — the corner controls anchor to the reduced box, so the
                zoom buttons and the slider cannot collide. */}
            <div style={{ position: 'relative', width: vizWidth, height: chartHeight }}>
              <EChart
                chartContext={chartContext}
                chartModule={chartModule}
                isGrafanaLegend={isVizLegend}
                onChangeTimeRange={onChangeTimeRange}
                onFieldConfigChange={onFieldConfigChange}
                onOptionsChange={onOptionsChange}
                width={vizWidth}
                height={chartHeight}
                panelWidth={width}
                instanceRef={chartInstanceRef}
                legendMarkerId={legendMarkerId}
                relationsViewRef={relationsViewRef}
                heatmapRangeRef={heatmapRangeRef}
              />
              {hostNotices === undefined && <ChartNotices notices={notices} />}
              <GeoMarkersLegend legends={markerLegends} />
              {outsideDataRange && (
                <OutsideDataMessage dataRange={outsideDataRange} onChangeTimeRange={onChangeTimeRange} />
              )}
              <ChartZoomControls
                action={zoomAction}
                chartRef={chartInstanceRef}
                width={vizWidth}
                height={chartHeight}
              />
            </div>
            <ChartTimeSlider timeline={timeline} selected={selectedTime} onSelect={onSelectTime} timeZone={timeZone} />
          </div>
        );
      }}
    </VizLayout>
  );
};
