import { debug, LOG_LEVELS } from 'development';
import { type ChartContext, type EChartBuildOption } from 'lib/echarts/charts/types';
import { type EChartsType } from 'lib/echarts/echarts';
import { applyGeoView, type GeoViewState, readLiveGeoView } from 'lib/echarts/geo/liveView';
import { applyHeatmapRange, type PickedHeatmapRange, watchHeatmapRange } from 'lib/echarts/options/heatmapRange';
import { buildPanelChartOption } from 'lib/echarts/options/panelOption';
import { getPlotRect } from 'lib/echarts/plotArea';
import {
  type LiveForceLayout,
  prepareForceStart,
  readLiveForceLayout,
  restoreForcePositions,
} from 'lib/echarts/relations/options/forcePositions';
import {
  type InteractedRelationsView,
  readLiveRelationsView,
  type RelationsViewState,
} from 'lib/echarts/relations/options/view';
import { applyForceLayoutHoverFade } from 'lib/echarts/relations/forceHoverFade';
import { applyTreemapBreadcrumb, restoreTreemapRoot } from 'lib/echarts/treemapDrillDown';
import { type BrushSelection, DISABLE_TIME_BRUSH_ACTION, ENABLE_BRUSH_ACTIONS } from 'lib/echarts/timeBrush';
import { getTooltipTrigger } from 'lib/echarts/tooltip/option';
import { type TooltipSink } from 'lib/echarts/tooltip/types';
import { type ComposeOption } from 'echarts';
import type { YAXisOption } from 'echarts/types/src/coord/cartesian/AxisModel';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { type EChartsTooltipController } from '../tooltip/types';

interface Options {
  brushEnabled?: boolean;
  brushType?: BrushSelection['brushType'];
  /** True when the panel renders a Grafana DOM legend instead of ECharts' native legend. */
  isGrafanaLegend: boolean;
  /** Width in pixels that Grafana allocated to the ECharts plot. */
  plotWidth: number;
  /** Height in pixels that Grafana allocated to the ECharts plot. */
  plotHeight: number;
  /** The first pixel of the chart that the plot shows (`BaseOptionParts.plotTop`). A new value builds the option again. */
  plotTop?: number;
  /** True for a family with a layout in pixels of the plot (`ChartModule.rebuildOnResize`). */
  rebuildOnResize?: boolean;
  /** True to give the build the grid width of the last draw (`BaseOptionParts.gridWidth`). A new width builds the option again. */
  measureGrid?: boolean;
  /** True for a chart that picks its axis ticks from the plot size (`ChartModule.updateAxesOnResize`). */
  updateAxesOnResize?: boolean;
  /** The frame that the user zoomed into, for a chart with `ChartModule.getViewport` (`useFlameGraphZoom`). */
  viewRoot?: string;
  /** Receives hovered tooltip content; threaded into the option's formatters. */
  tooltipSink: TooltipSink;
  /** The time under the cursor, for a family whose tooltip needs the hovered point. */
  tooltipPointerTime?: () => number | null;
  /** Told the resolved `trigger` after each rebuild, which drives hide behavior. */
  reportTooltipTrigger: EChartsTooltipController['reportTrigger'];
  /** Keeps an interacted Relations view while empty states replace the chart. */
  relationsViewRef: RefObject<InteractedRelationsView | undefined>;
  /** Keeps the picked range of the heatmap color scale while empty states replace the chart. */
  heatmapRangeRef: RefObject<PickedHeatmapRange | undefined>;
  /** The node id of the treemap view root after a drill down (`useTreemapDrillDown`). */
  treemapRoot?: string;
  /** The live state of the chart instance that this instance replaced. */
  replacedStateRef?: RefObject<ReplacedChartState | undefined>;
  /** Gets the y axes of each option that the chart draws, as a new list (`useValueAxisPan`). */
  yAxesRef?: RefObject<YAXisOption[]>;
}

/**
 * The state that only the live chart has: the force layout, and the view after a zoom, a pan or a reset.
 * A new chart instance has none of it.
 */
export interface ReplacedChartState {
  forceLayout: LiveForceLayout;
  geoView?: GeoViewState;
  relationsView?: RelationsViewState;
}

/** Read the live state of a chart. Call it before `dispose()`, for the instance that replaces the chart. */
export function readReplacedChartState(chart: EChartsType): ReplacedChartState {
  return {
    forceLayout: readLiveForceLayout(chart),
    geoView: readLiveGeoView(chart),
    relationsView: readLiveRelationsView(chart),
  };
}

type ViewVariant = InteractedRelationsView['variant'];

/** Return the Relations variants that own a roamable view. */
function getViewVariant(chartContext: ChartContext): ViewVariant | undefined {
  return chartContext.seriesType === 'graph' || chartContext.seriesType === 'sankey'
    ? chartContext.seriesType
    : undefined;
}

/** The geo view options: a change of them gives the start view again. */
function getGeoViewKey(chartContext: ChartContext): string | undefined {
  return chartContext.family === 'geo' ? JSON.stringify(chartContext.options.view ?? null) : undefined;
}

/** The start and end value of the heatmap color scale: a change of them gives the full scale again. */
function getHeatmapRangeKey({ seriesType, options }: ChartContext): string | undefined {
  return seriesType === 'heatmap' ? JSON.stringify([options.color?.min, options.color?.max]) : undefined;
}

/** Apply only the transient view to the newly built first series. */
function applyRelationsView(option: EChartBuildOption, view: RelationsViewState): void {
  const first = Array.isArray(option.series) ? option.series[0] : option.series;
  if (first == null || (first.type !== 'graph' && first.type !== 'sankey')) {
    return;
  }
  if (view.zoom != null) {
    first.zoom = view.zoom;
  }
  if (view.center != null) {
    first.center = view.center;
  }
}

/** The axis components of the charts with `ChartModule.updateAxesOnResize`. */
const AXIS_KEYS = ['xAxis', 'yAxis', 'singleAxis'];

/** The y axes of `option`, as a new list. */
function listYAxes(option: ComposeOption<YAXisOption> | null): YAXisOption[] {
  const yAxis = option?.yAxis;
  return Array.isArray(yAxis) ? [...yAxis] : [];
}

/**
 * Rebuild the panel's ECharts option and push it to the instance whenever the
 * chart context changes.
 *
 * `chartContext` is memoized upstream (Panel.tsx), so this effect — and the
 * option build inside it — skips incidental hover, legend, and size re-renders.
 * With `rebuildOnResize`, a new plot size also builds the option again. With `measureGrid`, so does a
 * new grid width after a draw. With `updateAxesOnResize`, a new plot size replaces only the axes.
 * Building in an effect rather than a `useMemo` keeps the work off the render path.
 */
export function useChartOption(
  chart: EChartsType | null,
  chartContext: ChartContext,
  {
    brushEnabled = true,
    brushType = 'lineX',
    isGrafanaLegend,
    plotWidth,
    plotHeight,
    plotTop = 0,
    rebuildOnResize = false,
    measureGrid = false,
    updateAxesOnResize = false,
    viewRoot,
    tooltipSink,
    tooltipPointerTime,
    reportTooltipTrigger,
    relationsViewRef,
    heatmapRangeRef,
    treemapRoot,
    replacedStateRef,
    yAxesRef,
  }: Options
): void {
  // ECharts calculates the grid in its layout, so the width is known only after a draw. Whole pixels, so a
  // build that moves the grid by a part of a pixel does not start one more build.
  const [measuredGridWidth, setGridWidth] = useState<number>();
  useEffect(() => {
    if (!chart || !measureGrid) {
      return undefined;
    }
    const measure = () => {
      const width = getPlotRect(chart)?.width;
      setGridWidth(width == null ? undefined : Math.round(width));
    };
    // https://echarts.apache.org/en/api.html#events.finished
    chart.on('finished', measure);
    return () => {
      // A disposed chart has no listeners (see `useBrushTimeZoom`).
      if (!chart.isDisposed()) {
        chart.off('finished', measure);
      }
    };
  }, [chart, measureGrid]);
  const gridWidth = measureGrid ? measuredGridWidth : undefined;
  // A new size runs the build effect only for a family with a layout in pixels.
  const sizeKey = rebuildOnResize ? `${plotWidth}x${plotHeight}x${gridWidth}` : undefined;
  // The plot size of the axes that the chart has.
  const axesSize = useRef({ plotWidth, plotHeight });
  const [fontLoadVersion, setFontLoadVersion] = useState(0);
  const optionsRef = useRef({
    isGrafanaLegend,
    plotWidth,
    plotHeight,
    gridWidth,
    plotTop,
    viewRoot,
    tooltipSink,
    tooltipPointerTime,
    reportTooltipTrigger,
  });
  const brushChart = useRef<EChartsType | null>(null);
  const cursorAction = brushEnabled ? ENABLE_BRUSH_ACTIONS[brushType] : DISABLE_TIME_BRUSH_ACTION;
  const brushAction = useRef(cursorAction);
  // A refresh can disable the brush without rebuilding the chart option.
  useEffect(() => {
    brushAction.current = cursorAction;
    if (chart && chart === brushChart.current) {
      chart.dispatchAction(cursorAction);
    }
  }, [chart, cursorAction]);
  const variant = getViewVariant(chartContext);
  // The geo view after a zoom or a pan of the user, with the view options that it is for. Core Geomap keeps the
  // OpenLayers view across data updates.
  const geoViewRef = useRef<{ key: string; view: GeoViewState } | undefined>(undefined);
  const geoViewKey = getGeoViewKey(chartContext);
  useEffect(() => {
    optionsRef.current = {
      isGrafanaLegend,
      plotWidth,
      plotHeight,
      gridWidth,
      plotTop,
      viewRoot,
      tooltipSink,
      tooltipPointerTime,
      reportTooltipTrigger,
    };
  }, [
    gridWidth,
    isGrafanaLegend,
    plotHeight,
    plotTop,
    plotWidth,
    reportTooltipTrigger,
    tooltipSink,
    tooltipPointerTime,
    viewRoot,
  ]);

  // A size measured before its font loads uses the fallback font. Draw the panel again when the document
  // loads a font, so the fitted text uses the loaded font.
  useEffect(() => {
    const fonts = typeof document === 'undefined' ? undefined : document.fonts;
    if (!fonts?.addEventListener) {
      return;
    }
    const onFontsLoaded = () => setFontLoadVersion((version) => version + 1);
    fonts.addEventListener('loadingdone', onFontsLoaded);
    return () => fonts.removeEventListener('loadingdone', onFontsLoaded);
  }, []);

  useEffect(() => {
    if (relationsViewRef.current?.variant !== variant) {
      relationsViewRef.current = undefined;
    }
    if (!chart || variant == null) {
      return;
    }

    const event = `${variant}roam`;
    const markInteracted = () => {
      if (!chart.isDisposed()) {
        relationsViewRef.current = { variant, view: readLiveRelationsView(chart) };
      }
    };
    chart.on(event, markInteracted);

    return () => {
      if (!chart.isDisposed()) {
        chart.off(event, markInteracted);
      }
    };
  }, [chart, relationsViewRef, variant]);

  useEffect(() => {
    if (!chart || geoViewKey == null) {
      return;
    }
    // https://echarts.apache.org/en/api.html#events.geoRoam
    const markInteracted = () => {
      const view = chart.isDisposed() ? undefined : readLiveGeoView(chart);
      if (view) {
        geoViewRef.current = { key: geoViewKey, view };
      }
    };
    chart.on('georoam', markInteracted);
    return () => {
      if (!chart.isDisposed()) {
        chart.off('georoam', markInteracted);
      }
    };
  }, [chart, geoViewKey]);

  const heatmapRangeKey = getHeatmapRangeKey(chartContext);
  useEffect(() => {
    if (heatmapRangeRef.current?.key !== heatmapRangeKey) {
      heatmapRangeRef.current = undefined;
    }
    if (!chart || heatmapRangeKey == null) {
      return;
    }
    return watchHeatmapRange(chart, (range) => {
      heatmapRangeRef.current = range && { key: heatmapRangeKey, range };
    });
  }, [chart, heatmapRangeKey, heatmapRangeRef]);

  useEffect(() => {
    if (!chart) {
      return;
    }

    const current = optionsRef.current;
    // A new chart instance has no live state, so it gets the state of the instance that it replaced.
    const replaced = replacedStateRef?.current;
    const interacted = relationsViewRef.current;
    if (interacted != null && interacted.variant !== variant) {
      relationsViewRef.current = undefined;
    } else if (interacted != null) {
      const liveView = readLiveRelationsView(chart) ?? replaced?.relationsView;
      if (liveView != null) {
        interacted.view = liveView;
      }
    }
    const option = buildPanelChartOption(chartContext, current);
    brushChart.current = option && 'brush' in option ? chart : null;
    axesSize.current = current;
    if (yAxesRef) {
      yAxesRef.current = listYAxes(option);
    }

    // Nothing to draw from this data: clear the canvas and leave the panel empty
    // rather than throwing, which would replace the panel with an error boundary.
    // A response the family cannot *read* throws from inside the build instead, so
    // the user sees a message rather than a blank panel — see `buildPanelChartOption`.
    if (!option) {
      debug('No echart option', LOG_LEVELS.debug, chartContext);
      chart.clear();
      return;
    }

    applyTreemapBreadcrumb(option, treemapRoot);

    const retained = relationsViewRef.current;
    if (retained != null && retained.variant === variant && retained.view != null) {
      applyRelationsView(option, retained.view);
    }
    // Keep the geo view of the user while the view options are the same. The live view also has a reset and the
    // view after a resize, which set the start view again.
    const geoView = geoViewRef.current;
    if (geoView != null && geoView.key !== geoViewKey) {
      geoViewRef.current = undefined;
    } else if (geoView != null) {
      applyGeoView(option, readLiveGeoView(chart) ?? replaced?.geoView ?? geoView.view);
    }

    // `notMerge` makes a new color scale. Give it the range that the user picked.
    if (heatmapRangeRef.current) {
      applyHeatmapRange(option, heatmapRangeRef.current.range);
    }

    // A new option with the same nodes, for example after a zoom or an option change, keeps the force layout.
    const liveForceLayout = readLiveForceLayout(chart);
    const forceLayout = liveForceLayout.positions.size === 0 && replaced ? replaced.forceLayout : liveForceLayout;
    const keepForceLayout = prepareForceStart(option, forceLayout, {
      isPreview: chartContext.options?.isPreview === true,
    });

    // `notMerge` replaces the previous option outright (removing any components
    // the new option omits) instead of merging into it. This effect rebuilds the
    // whole option on every change and the panel switches across chart families
    // with different structures (grid/axes, visualMap, radar), so a merge would
    // leave stale components behind. Replacing in place also keeps the instance
    // warm for transitions, unlike a full chart.clear() + setOption reset.
    // https://echarts.apache.org/en/api.html#echartsInstance.setOption
    // `lazyUpdate` delays the layout until the positions are on the new series model. With a brush, it leaves
    // the update to the brush action below. Without it, `setOption` and the action each update and paint
    // the chart, which draws each element two times.
    const lazyUpdate = keepForceLayout || brushChart.current != null;
    chart.setOption(option, lazyUpdate ? { notMerge: true, lazyUpdate: true } : { notMerge: true });
    if (keepForceLayout) {
      restoreForcePositions(chart, option, forceLayout.positions);
    }
    applyForceLayoutHoverFade(chart, option);

    // `notMerge` recreates the brush component, so arm it after each brush rebuild.
    // Removing the component disposes its controller and releases the pan mutex.
    if (brushChart.current) {
      // `flush` paints in this task, as `setOption` does when it runs the update.
      // https://echarts.apache.org/en/api.html#echartsInstance.dispatchAction
      chart.dispatchAction(brushAction.current, { flush: true });
    }
    // `notMerge` also resets the treemap view root, so set the drilled-down root again.
    if (treemapRoot != null) {
      restoreTreemapRoot(chart, option, treemapRoot);
    }
    // Tell the tooltip controller the resolved trigger so it hides item tooltips
    // on `mouseout` but keeps axis ("All") tooltips open across the grid.
    current.reportTooltipTrigger(getTooltipTrigger(option));
    // `tooltipSink`/`reportTooltipTrigger` are stable (see useEChartsTooltip), so
    // this effect still only re-runs on chart, context, size, or legend changes.
  }, [
    chart,
    chartContext,
    fontLoadVersion,
    geoViewKey,
    heatmapRangeRef,
    isGrafanaLegend,
    plotTop,
    relationsViewRef,
    yAxesRef,
    tooltipSink,
    reportTooltipTrigger,
    replacedStateRef,
    sizeKey,
    treemapRoot,
    variant,
    viewRoot,
  ]);

  // A new size gets the axes of a new option, and the series stay. The effect above has already set the axes when
  // it ran for this size.
  // shortcut: this builds the full option to get its axes, so it converts the data again. Build only the axes if a
  // resize with many points is slow.
  useEffect(() => {
    const { plotWidth: width, plotHeight: height } = axesSize.current;
    if (!chart || !updateAxesOnResize || (width === plotWidth && height === plotHeight)) {
      return;
    }
    axesSize.current = { plotWidth, plotHeight };
    const option = buildPanelChartOption(chartContext, optionsRef.current);
    if (!option) {
      return;
    }
    if (yAxesRef) {
      yAxesRef.current = listYAxes(option);
    }
    const axes = Object.fromEntries(Object.entries(option).filter(([key]) => AXIS_KEYS.includes(key)));
    // `replaceMerge` removes the keys that the new axes do not have, for example `showMinLabel`. `lazyUpdate` leaves
    // the draw to `useChartResize`, which runs after this effect.
    // https://echarts.apache.org/en/api.html#echartsInstance.setOption
    chart.setOption(axes, { replaceMerge: Object.keys(axes), lazyUpdate: true });
  }, [chart, chartContext, plotWidth, plotHeight, updateAxesOnResize, yAxesRef]);
}
