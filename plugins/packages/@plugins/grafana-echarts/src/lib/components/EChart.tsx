import { type AbsoluteTimeRange, type FieldConfigSource } from '@grafana/data';
import { TooltipDisplayMode } from '@grafana/schema';
import { usePanelContext } from '@grafana/ui';
import { timeAtPixel, timeAtSingleAxisPixel } from 'lib/echarts/annotationGestures';
import { isMultiValueSeriesType, isNumberXScatter } from 'lib/echarts/charts/narrowing';
import { type ChartContext, type ChartModule } from 'lib/echarts/charts/types';
import { framesHaveTimeField } from 'lib/echarts/converters/frames';
import { type EChartsType, init } from 'lib/echarts/echarts';
import { type PickedHeatmapRange } from 'lib/echarts/options/heatmapRange';
import {
  buildPanelPointerTooltip,
  buildPanelSyncedTooltip,
  hasTimeAxis,
  hasTimeBrush,
} from 'lib/echarts/options/panelOption';
import { shouldUseProximity } from 'lib/echarts/tooltip/proximity';
import { type AnnotationTooltipContent } from 'lib/echarts/tooltip/types';
import { type NavPoints } from 'lib/echarts/touchNav';
import React, {
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { type PanelOptions } from 'types';
import { type InteractedRelationsView } from 'lib/echarts/relations/options/view';
import { AnnotationEditor } from './annotations/AnnotationEditor';
import { AnnotationFormHostContext } from './annotations/annotationFormHostContext';
import { ChartCells } from './ChartCells';
import { DataLinksMenu } from './DataLinksMenu';
import { useDataLinkClicks } from './hooks/useDataLinkClicks';
import { type PlacedAnnotationDraft, useAnnotationGestures } from './hooks/useAnnotationGestures';
import { useTreemapDrillDown } from './hooks/useTreemapDrillDown';
import { useFlameGraphZoom } from './hooks/useFlameGraphZoom';
import { useBrushTimeZoom } from './hooks/useBrushTimeZoom';
import { useXYZoom } from './hooks/useXYZoom';
import { useTimeAxisPan } from './hooks/useTimeAxisPan';
import { useDoubleClickZoomOut } from './hooks/useDoubleClickZoomOut';
import { useTouchGestures } from './hooks/useTouchGestures';
import { useValueAxisPan } from './hooks/useValueAxisPan';
import type { YAXisOption } from 'echarts/types/src/coord/cartesian/AxisModel';
import { getAnnotationLaneOffset } from 'lib/echarts/charts/annotations';
import { X_AXIS_LABEL_BAND, yAxisAt } from 'lib/echarts/timePan';
import { TimeDragContext } from './TimeDragContext';
import { TimeZoomOutContext } from './TimeZoomOutContext';
import { ChartInitContext } from './chartInitContext';
import { type ReplacedChartState, readReplacedChartState, useChartOption } from './hooks/useChartOption';
import { useChartResize } from './hooks/useChartResize';
import { CURSOR_SYNC_LINE_STYLE, CURSOR_SYNC_LINE_Y_STYLE, useCursorSync } from './hooks/useCursorSync';
import { useGutterSync } from './hooks/useGutterSync';
import { useSeriesHover } from './hooks/useSeriesHover';
import { useDevicePixelRatio } from './hooks/useDevicePixelRatio';
import { useRelationsPersistence } from './hooks/useRelationsPersistence';
import { GeoRouteCrosshair } from './GeoRouteCrosshair';
import { ResetZoomButton } from './ResetZoomButton';
import { EChartsTooltip } from './tooltip/EChartsTooltip';
import { useEChartsTooltip } from './tooltip/useEChartsTooltip';

const ignoreTimeRange = () => {};

interface Props {
  chartContext: ChartContext;
  chartModule: ChartModule;
  /** True when the panel renders a Grafana DOM legend instead of ECharts' native legend. */
  isGrafanaLegend: boolean;
  onChangeTimeRange: (timeRange: AbsoluteTimeRange) => void;
  /**
   * Write-backs for interactions that are edits rather than view state — a dragged
   * node's position and, when asked for, the panned/zoomed view. Bound here rather
   * than in `Panel` because they need the live instance, which is this component's
   * state; `Panel` holds only a ref. See `useRelationsPersistence`.
   */
  onFieldConfigChange: (fieldConfig: FieldConfigSource) => void;
  onOptionsChange: (options: PanelOptions) => void;
  /** Chart-area size allocated by VizLayout. */
  width: number;
  height: number;
  /** Width of the panel: the chart area, and a legend on its right. */
  panelWidth: number;
  /**
   * Filled with the ECharts instance for the panel's siblings — the Grafana DOM
   * legend is rendered by `VizLayout`, outside this component, and its hover
   * emphasis has to dispatch onto this chart (see `useLegendHighlight`).
   */
  instanceRef?: RefObject<EChartsType | null>;
  /** Keeps an interacted Relations view while empty states replace this chart. */
  relationsViewRef: RefObject<InteractedRelationsView | undefined>;
  /** Keeps the picked range of the heatmap color scale while empty states replace this chart. */
  heatmapRangeRef: RefObject<PickedHeatmapRange | undefined>;
  /** Identifies this panel's legend container, so a press there keeps a pinned tooltip open. */
  legendMarkerId?: string;
}

/**
 * The first pixel of the chart that a window of `plotHeight` shows, for a box of `height` that is scrolled to
 * `scrollTop`, both from the edge where the chart starts. The window moves when the rows in view come to less than
 * half a panel from its edge, and then has them in its middle. Thus a scroll draws the chart again after each half
 * panel, and not at each scroll step.
 */
function getPlotTop(top: number, scrollTop: number, height: number, plotHeight: number, chartHeight: number): number {
  const last = chartHeight - plotHeight;
  const nearEdge = scrollTop < top + height / 2 || scrollTop + height > top + plotHeight - height / 2;
  const centered = Math.round(Math.min(Math.max(scrollTop - (plotHeight - height) / 2, 0), last));
  return nearEdge ? centered : Math.min(top, last);
}

/**
 * Owns the ECharts instance and its React lifecycle: init/dispose, option
 * rebuilds, resize, and the time-axis brush handler. Rendered inside
 * VizLayout's render prop so it receives the chart-area size.
 */
export const EChart: React.FC<Props> = ({
  chartContext,
  chartModule,
  isGrafanaLegend,
  onChangeTimeRange,
  onFieldConfigChange,
  onOptionsChange,
  width,
  height,
  panelWidth,
  instanceRef,
  relationsViewRef,
  heatmapRangeRef,
  legendMarkerId,
}) => {
  const panelDOMRef = useRef<HTMLDivElement>(null);
  const isPreview = chartContext.options.isPreview === true;
  // The chart instance is created on mount (see the layout effect below) and
  // held in state so the option/resize/brush hooks re-run once it exists.
  const [chart, setChart] = useState<EChartsType | null>(null);
  const resizeStrategy = useMemo(
    () => chartModule.getResizeStrategy?.(chartContext) ?? 'immediate',
    // The chart dependency recalculates the strategy when the ECharts instance changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chart, chartContext, chartModule]
  );
  const getSettledResizeOption = useCallback(
    (plotWidth: number, plotHeight: number) =>
      chartModule.getSettledResizeOption?.(chartContext, { plotWidth, plotHeight }),
    [chartContext, chartModule]
  );
  const rebuildOnResize = useMemo(
    () =>
      typeof chartModule.rebuildOnResize === 'function'
        ? chartModule.rebuildOnResize(chartContext)
        : chartModule.rebuildOnResize === true,
    [chartContext, chartModule]
  );
  const measureGrid = useMemo(() => chartModule.measureGridWidth?.(chartContext) ?? false, [chartContext, chartModule]);
  const updateAxesOnResize = useMemo(
    () =>
      typeof chartModule.updateAxesOnResize === 'function'
        ? chartModule.updateAxesOnResize(chartContext)
        : chartModule.updateAxesOnResize === true,
    [chartContext, chartModule]
  );

  const tooltipMode = chartContext.options.tooltip?.mode ?? TooltipDisplayMode.Single;

  // The drawn points of each series enabling Grafana-parity proximity hover; `undefined` for
  // the families and modes that keep ECharts' native hit-testing.
  const proximitySeries = useMemo(
    () =>
      isPreview || !shouldUseProximity(chartContext.seriesType, tooltipMode)
        ? undefined
        : chartModule.getHoverPoints?.(chartContext),
    [chartContext, chartModule, isPreview, tooltipMode]
  );

  const pointerTooltip = useMemo(
    () => (isPreview ? undefined : buildPanelPointerTooltip(chartContext)),
    [chartContext, isPreview]
  );

  // React tooltip overlay: ECharts' (invisible) tooltip formatter feeds hovered
  // content to this controller's `sink`; the controller tracks cursor/show/hide
  // and the `EChartsTooltip` renders it with `@grafana/ui`'s VizTooltip. The
  // chart mount node doubles as the coordinate origin for cursor positions.
  // `tooltipSink`/`reportTooltipTrigger` are stable across renders.
  // The y-axis pan is for a cartesian chart (issue #559). The labels of a y axis are for the pan: a click on them
  // pins no tooltip.
  const yAxesRef = useRef<YAXisOption[]>([]);
  const valuePanChart = !isPreview && chartContext.family === 'cartesian' ? chart : null;
  const onYAxisLabels = useCallback(
    (x: number, y: number) => valuePanChart !== null && yAxisAt(valuePanChart, yAxesRef.current, x, y) !== null,
    [valuePanChart]
  );
  const {
    sink: tooltipSink,
    reportTrigger: reportTooltipTrigger,
    suspendEmphasis,
    state: tooltipState,
    dismiss: dismissTooltip,
    hold: holdTooltip,
    openOneClickLink,
    getPointerOffset,
    pinAt: pinTooltipAt,
    showSynced,
    hideSynced,
  } = useEChartsTooltip(isPreview ? null : chart, panelDOMRef, {
    series: proximitySeries,
    noPinAt: onYAxisLabels,
    pointerTooltip,
    legendMarkerId,
  });
  // A theme river hovers a whole layer, so the item params cannot say which point
  // is under the cursor. Give its formatter the pointer's time instead.
  const getTooltipPointerTime = useMemo(() => {
    if (chart == null || chartContext.seriesType !== 'themeRiver') {
      return undefined;
    }
    return () => {
      const offset = getPointerOffset();
      return offset == null ? null : timeAtSingleAxisPixel(chart, offset.x, offset.y);
    };
  }, [chart, chartContext.seriesType, getPointerOffset]);

  const onChartInit = useContext(ChartInitContext);
  const devicePixelRatio = useDevicePixelRatio();
  const replacedStateRef = useRef<ReplacedChartState>(undefined);
  useLayoutEffect(() => {
    const dom = panelDOMRef.current;
    if (!dom) {
      return;
    }

    // Do not pass `useDirtyRect: true` here. It was tried and reverted: it
    // corrupts the initial draw (line paths and gridlines missing from the region
    // a resize exposes) because the resize effect below fires while the load
    // animation is still running, and zrender's dirty regions are stale by then.
    // It also measured as no gain — `setOption` runs with `notMerge`, so every
    // repaint invalidates everything and there is no partial repaint to skip.
    // See docs/performance.md and `pnpm run bench:dirty-rect`.
    // https://echarts.apache.org/en/api.html#echarts.init
    // ECharts cannot change the pixel ratio of an instance, and its default is the ratio
    // at page load. A new ratio (a browser zoom) makes a new instance, or the canvas is fuzzy.
    const instance = init(dom, undefined, { devicePixelRatio });
    onChartInit(instance);
    setChart(instance);
    if (instanceRef) {
      instanceRef.current = instance;
    }

    return () => {
      // The next instance starts from the force layout and the view of this one, also after a reset of the view.
      replacedStateRef.current = readReplacedChartState(instance);
      instance.dispose();
      setChart(null);
      if (instanceRef) {
        instanceRef.current = null;
      }
    };
  }, [instanceRef, onChartInit, devicePixelRatio]);

  const treemapRoot = useTreemapDrillDown(isPreview ? null : chart);
  const { viewRoot, resetZoom } = useFlameGraphZoom(isPreview ? null : chart);
  // A plot that is higher than the panel (`ChartModule.getViewport`) scrolls in a box as large as the panel.
  const viewport = useMemo(
    () => chartModule.getViewport?.(chartContext, viewRoot),
    [chartContext, chartModule, viewRoot]
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollbarWidth, setScrollbarWidth] = useState(0);
  // The padding that aligns the plot with the plots of the other panels of the dashboard.
  const gutter = useGutterSync(isPreview ? null : chart, scrollRef, { chartContext, width, height, panelWidth });
  // A classic scrollbar takes space in the box, so the plot is narrower by its width and the bars stay visible.
  const plotWidth = Math.max(0, width - scrollbarWidth - gutter.left - gutter.right);
  const startsAtBottom = viewport?.startsAtBottom === true;
  // With a fractional height, Chromium can scroll a `column-reverse` box 1 px past the root. The first step of the
  // mouse wheel then moves the chart and not the page.
  const boxHeight = startsAtBottom ? Math.floor(height) : height;
  const chartHeight = isPreview ? boxHeight : Math.max(boxHeight, viewport?.minHeight ?? 0);
  const scrolls = chartHeight > boxHeight;
  // A chart that is higher than three panels draws only a window of three panels around the rows in view, so the
  // size of the canvas and the frames that a draw paints do not grow with the depth of a profile. The box scrolls
  // the window, and a scroll near the edge of the window moves it.
  const plotHeight = Math.min(chartHeight, 3 * boxHeight);
  const [plotTop, setPlotTop] = useState(0);
  const plotRest = chartHeight - plotTop - plotHeight;
  const moveWindow = useCallback(() => {
    const scrollTop = scrollRef.current?.scrollTop ?? 0;
    const fromStart = startsAtBottom ? -scrollTop : scrollTop;
    setPlotTop((top) => getPlotTop(top, fromStart, boxHeight, plotHeight, chartHeight));
  }, [startsAtBottom, boxHeight, plotHeight, chartHeight]);
  // A new size or a new chart height can leave the rows in view outside the window.
  useLayoutEffect(moveWindow, [moveWindow]);
  useLayoutEffect(() => {
    const box = scrollRef.current;
    setScrollbarWidth(scrolls && box ? Math.max(0, box.offsetWidth - box.clientWidth) : 0);
  }, [width, height, scrolls]);
  const pan = useContext(TimeDragContext);
  // Add an annotation from the chart, as core Time series: ctrl/cmd + click or drag, or the
  // tooltip's "Add annotation" button. Only when the dashboard lets the user add annotations
  // and the x-axis is a time axis (candlestick and boxplot use a category axis).
  // https://grafana.com/docs/grafana/latest/dashboards/build-dashboards/annotate-visualizations/#add-annotations
  const { canAddAnnotations, onSelectRange } = usePanelContext();
  const timeAxis = useMemo(
    () => !isPreview && hasTimeBrush(chartContext, chartModule) && !isMultiValueSeriesType(chartContext.seriesType),
    [chartContext, chartModule, isPreview]
  );
  // The stream family has a time axis but no time brush.
  const isTimeChart = useMemo(
    () => !isPreview && hasTimeAxis(chartContext) && !isMultiValueSeriesType(chartContext.seriesType),
    [chartContext, isPreview]
  );
  const canAnnotate = timeAxis && canAddAnnotations?.() === true;
  const selection = useMemo(() => chartModule.getBrushSelection?.(chartContext), [chartContext, chartModule]);
  // A drag on a chart with a number x axis zooms its axes, and not the time range.
  const numberX = useMemo(
    () => isNumberXScatter(chartContext.seriesType, framesHaveTimeField(chartContext.frames)),
    [chartContext]
  );
  const zoom = useXYZoom(!isPreview && numberX && pan !== null ? chart : null, chartContext, yAxesRef);
  useChartOption(chart, chartContext, {
    // With no pan (a busy host), the brush stays for the ctrl/cmd drag of an annotation.
    brushEnabled: pan !== null || canAnnotate,
    brushType: numberX ? 'rect' : selection?.brushType,
    zoom,
    isGrafanaLegend,
    plotWidth,
    plotHeight,
    plotTop,
    rebuildOnResize: rebuildOnResize || viewport !== undefined,
    measureGrid,
    // A preview keeps its size (see `useChartResize` below).
    updateAxesOnResize: updateAxesOnResize && !isPreview,
    viewRoot,
    tooltipSink,
    tooltipPointerTime: getTooltipPointerTime,
    reportTooltipTrigger,
    suspendEmphasis,
    relationsViewRef,
    heatmapRangeRef,
    treemapRoot,
    replacedStateRef,
    yAxesRef,
  });

  useChartResize(chart, plotWidth, plotHeight, {
    enabled: !isPreview,
    strategy: resizeStrategy,
    getSettledOption: getSettledResizeOption,
  });
  const syncedTooltip = useMemo(
    () => (isTimeChart ? buildPanelSyncedTooltip(chartContext) : undefined),
    [chartContext, isTimeChart]
  );
  const cursorSyncLineRef = useRef<HTMLDivElement>(null);
  const cursorSyncLineYRef = useRef<HTMLDivElement>(null);
  // Core State timeline and Status history have no horizontal cursor (`cursor.y: false`).
  // https://github.com/grafana/grafana/blob/main/public/app/core/components/TimelineChart/timeline.ts
  const hasCursorSyncLineY = chartContext.family === 'cartesian' || chartContext.family === 'heatmap';
  useCursorSync(isTimeChart ? chart : null, panelDOMRef, cursorSyncLineRef, cursorSyncLineYRef, {
    chartContext,
    tooltip: { state: tooltipState, showSynced, hideSynced },
    syncedTooltip,
    showTooltip: tooltipMode !== TooltipDisplayMode.None,
    chartLeft: gutter.left,
    width: plotWidth,
    height: plotHeight,
  });
  // The rows of the geo route layers, for the crosshair of the dashboard hover time. Other families supply none.
  const routeTracks = useMemo(
    () => (isPreview ? [] : (chartModule.getRouteTracks?.(chartContext) ?? [])),
    [chartModule, chartContext, isPreview]
  );
  // Only a cartesian chart publishes the hovered series. Relations and multivariate only react (`useLegendHighlight`).
  useSeriesHover(!isPreview && chartContext.family === 'cartesian' ? chart : null, panelDOMRef, {
    chartModule,
    chartContext,
    pinned: tooltipState.pinned,
  });
  const [annotationDraft, setAnnotationDraft] = useState<PlacedAnnotationDraft | null>(null);
  // A chart that cannot add an annotation closes the form, for example a new chart with no time axis.
  // https://react.dev/reference/react/useState#storing-information-from-previous-renders
  if (!canAnnotate && annotationDraft != null && annotationDraft.saved == null) {
    setAnnotationDraft(null);
  }
  const annotationHost = useContext(AnnotationFormHostContext);
  const openAnnotationEditor = useCallback(
    (draft: PlacedAnnotationDraft) => {
      // A form that is busy with a save does not move.
      if (annotationHost?.busy() === true) {
        return;
      }
      dismissTooltip();
      setAnnotationDraft(draft);
    },
    [annotationHost, dismissTooltip]
  );
  const closeAnnotationEditor = useCallback(() => setAnnotationDraft(null), []);
  const annotationGestureRef = useAnnotationGestures(
    isPreview ? null : chart,
    panelDOMRef,
    canAnnotate ? openAnnotationEditor : null
  );
  // The button adds a point at the pinned cursor, as core (`u.posToVal(u.cursor.left)`). The
  // position is read from a ref, so the callback does not change on each mouse move.
  const tooltipPositionRef = useRef(tooltipState.position);
  useEffect(() => {
    tooltipPositionRef.current = tooltipState.position;
  }, [tooltipState.position]);
  const annotateFromTooltip = useCallback(() => {
    const position = tooltipPositionRef.current;
    const rect = panelDOMRef.current?.getBoundingClientRect();
    if (chart == null || position == null || rect == null) {
      return;
    }
    const time = timeAtPixel(chart, position.x - rect.left, position.y - rect.top);
    if (time != null) {
      openAnnotationEditor({ from: time, to: time, position });
    }
  }, [chart, openAnnotationEditor]);
  // The "Edit" button of an annotation tooltip opens the editor with the text and the tags of the annotation, as core.
  const editAnnotationFromTooltip = useCallback(
    ({ saved, text, tags }: AnnotationTooltipContent) => {
      const position = tooltipPositionRef.current;
      if (saved != null && position != null) {
        const { id, from, to } = saved;
        openAnnotationEditor({ from, to, position, saved: { id, description: text ?? '', tags } });
      }
    },
    [openAnnotationEditor]
  );

  // With no pan, the brush is only for an annotation drag: the handler clears the selection and does not zoom.
  useBrushTimeZoom(
    isPreview || numberX || (pan === null && !canAnnotate) ? null : chart,
    pan === null ? ignoreTimeRange : onChangeTimeRange,
    annotationGestureRef,
    selection,
    pan === null ? undefined : onSelectRange
  );
  // Pan with a drag of the x-axis labels, on the same time axes as the annotations (viz contract 26.2, rule 1).
  const axisRange = useMemo(
    () => ({ from: chartContext.timeRange.from.valueOf(), to: chartContext.timeRange.to.valueOf() }),
    [chartContext.timeRange]
  );
  // Multi-lane markers push the time labels down by a lane for each annotation frame, so the band that counts as
  // the labels has to grow with them, or a drag of the labels does not pan (issue #1081).
  const xAxisLabelBand = X_AXIS_LABEL_BAND + getAnnotationLaneOffset(chartContext);
  const tickTimes = useMemo(() => chartModule.getXTickTimes?.(chartContext), [chartModule, chartContext]);
  useTimeAxisPan(
    timeAxis && pan !== null ? chart : null,
    axisRange,
    onChangeTimeRange,
    chartContext.timeZone,
    plotWidth,
    pan ?? undefined,
    xAxisLabelBand,
    tickTimes
  );
  // Pan of a y axis with a drag of its labels (issue #559). The pan does not change the time range.
  useValueAxisPan(valuePanChart, yAxesRef, dismissTooltip);
  // A double click zooms the time range out, as core.
  const zoomOut = useContext(TimeZoomOutContext);
  useDoubleClickZoomOut(
    isTimeChart && zoomOut !== null ? chart : null,
    axisRange,
    onChangeTimeRange,
    zoomOut ?? undefined
  );
  // Touch gestures (spike): the hook takes every touch from ECharts. It is for the cartesian charts, and for each
  // chart with an ECharts brush (the time brush, the axis selection of a parallel chart). The brush calls
  // `preventDefault` on each `touchstart`, so the page does not scroll. A parallel chart has no axis selection on touch,
  // and a candlestick and a boxplot have no time range gestures on touch.
  const cartesian = chartContext.family === 'cartesian';
  const touch = !isPreview && (cartesian || timeAxis || chartContext.seriesType === 'parallel');
  // The pin navigation and the y range select are for a cartesian chart with one value for each point.
  const touchNav = cartesian && !isMultiValueSeriesType(chartContext.seriesType);
  const touchTooltip = useMemo(
    () => ({ state: tooltipState, pinAt: pinTooltipAt, dismiss: dismissTooltip, openOneClickLink }),
    [tooltipState, pinTooltipAt, dismissTooltip, openOneClickLink]
  );
  const touchTime = useMemo(
    () =>
      timeAxis && pan !== null
        ? {
            range: axisRange,
            onChangeTimeRange,
            timeZone: chartContext.timeZone,
            plotWidth,
            tickTimes,
            zoomOut,
            host: pan,
          }
        : null,
    [timeAxis, pan, axisRange, onChangeTimeRange, chartContext.timeZone, plotWidth, tickTimes, zoomOut]
  );
  // The points of the touch navigation, made on the first touch after the data changes.
  const getTouchPoints = useMemo(() => {
    let points: NavPoints | undefined;
    return () => (points ??= chartModule.getNavPoints?.(chartContext, { plotWidth: width, plotHeight: height }));
  }, [chartContext, chartModule, width, height]);
  useTouchGestures(
    touch ? chart : null,
    panelDOMRef,
    touchTooltip,
    touchTime,
    chartContext.theme,
    getTouchPoints,
    touchNav,
    xAxisLabelBand
  );
  useRelationsPersistence(isPreview ? null : chart, { chartContext, onFieldConfigChange, onOptionsChange });
  // Data links on a click of a value, for a family with no tooltip (gauge).
  const dataLinks = useMemo(() => chartModule.getDataLinks?.(chartContext), [chartModule, chartContext]);
  const { menu: dataLinksMenu, closeMenu: closeDataLinksMenu } = useDataLinkClicks(isPreview ? null : chart, dataLinks);
  // The text of the chart for assistive tools, for a family whose values are text in the core panel (gauge).
  const accessibleText = useMemo(
    () => (isPreview ? undefined : chartModule.getAccessibleText?.(chartContext)),
    [chartModule, chartContext, isPreview]
  );
  // The cells of the chart as DOM elements, for a family whose cells are DOM elements in the core panel (stat).
  const cells = useMemo(
    () => (isPreview ? undefined : chartModule.getCells?.(chartContext, { plotWidth: width, plotHeight: height })),
    [chartModule, chartContext, isPreview, width, height]
  );

  const content = (
    <>
      {/* A scroll moves the chart under the tooltip, so the tooltip closes. */}
      <div
        ref={scrollRef}
        style={{
          width,
          height: boxHeight,
          overflow: scrolls ? 'hidden auto' : undefined,
          ...(startsAtBottom && { display: 'flex', flexDirection: 'column-reverse' }),
          boxSizing: 'border-box',
          paddingLeft: gutter.left,
          paddingRight: gutter.right,
        }}
        onScroll={() => {
          dismissTooltip();
          moveWindow();
        }}
      >
        <div
          ref={panelDOMRef}
          // A vertical swipe scrolls the page. On a pinned chart with pin navigation, every drag moves the pin.
          // https://developer.mozilla.org/en-US/docs/Web/CSS/touch-action
          style={{
            width: plotWidth,
            height: plotHeight,
            // Without this, a resize near the deepest level can move the rows in view in WebKit.
            flexShrink: 0,
            // The window is at its place in the chart, and the margins make the box as high as the chart.
            marginTop: startsAtBottom ? plotRest : plotTop,
            marginBottom: startsAtBottom ? plotTop : plotRest,
            touchAction: touch ? (tooltipState.pinned && touchNav ? 'none' : 'pan-y') : undefined,
            // A gauge must draw with the same letter spacing as the canvas that measures its names.
            letterSpacing: viewport || chartContext.family === 'gauge' ? 'normal' : undefined,
          }}
          role={accessibleText === undefined ? undefined : 'img'}
          aria-label={accessibleText}
        />
      </div>
      {cells && <ChartCells cells={cells} />}
      {viewport?.isZoomed && <ResetZoomButton onClick={resetZoom} />}
      {/* Not in the scroll box, so the lines start after the padding of the box, where the chart starts. */}
      {isTimeChart && (
        <>
          <div
            ref={cursorSyncLineRef}
            style={{ ...CURSOR_SYNC_LINE_STYLE, left: gutter.left }}
            data-testid="cursor-sync-line"
          />
          {hasCursorSyncLineY && (
            <div
              ref={cursorSyncLineYRef}
              style={{ ...CURSOR_SYNC_LINE_Y_STYLE, left: gutter.left }}
              data-testid="cursor-sync-line-y"
            />
          )}
        </>
      )}
      <GeoRouteCrosshair tracks={routeTracks} chart={chart} />
      {!isPreview && (
        <EChartsTooltip
          state={tooltipState}
          dismiss={dismissTooltip}
          annotate={canAnnotate ? annotateFromTooltip : undefined}
          editAnnotation={editAnnotationFromTooltip}
          hold={holdTooltip}
          mode={tooltipMode}
          maxWidth={chartContext.options.tooltip?.maxWidth}
          maxHeight={chartContext.options.tooltip?.maxHeight}
        />
      )}
      {dataLinksMenu != null && <DataLinksMenu menu={dataLinksMenu} onClose={closeDataLinksMenu} />}
      {annotationDraft != null && (
        <AnnotationEditor
          // A new form for each annotation, so that the text of one annotation does not stay for the next.
          key={annotationDraft.saved?.id ?? 'new'}
          draft={annotationDraft}
          timeZone={chartContext.timeZone}
          dismiss={closeAnnotationEditor}
        />
      )}
    </>
  );
  // The cells are at their positions in this element.
  return cells ? <div style={{ position: 'relative' }}>{content}</div> : content;
};
