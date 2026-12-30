import { type AbsoluteTimeRange, type GrafanaTheme2 } from '@grafana/data';
import { type EChartsType } from 'lib/echarts/echarts';
import { isInPlotArea } from 'lib/echarts/plotArea';
import { isOnXAxisLabels, MIN_PAN_DISTANCE, msPerPixel, panTimeRange, X_AXIS_LABEL_BAND } from 'lib/echarts/timePan';
import {
  type AxisLimits,
  dragAxis,
  type Gesture,
  isDoubleTap,
  isRangeChange,
  lockGesture,
  sameLimits,
  selectionRect,
  STEP_PX,
  type Tap,
} from 'lib/echarts/touchGesture';
import {
  type NavPoints,
  type NavTarget,
  type Px,
  type Rect,
  drawOverlay,
  type DragLine,
  drawDragLine,
  pinchTimeRange,
  readGridRect,
  readNavGrid,
  stepAcross,
} from 'lib/echarts/touchNav';
import { recordRangeChange, undoRangeChange } from 'lib/grafana/time/rangeUndo';
import { zoomOutTimeRange } from 'lib/grafana/time/zoomOut';
import { type RefObject, useEffect, useRef } from 'react';
import { type EChartsTooltipController } from '../tooltip/types';
import { CROSSHAIR_COLOR } from 'lib/echarts/tooltip/option';
import { type TimeDrag } from '../TimeDragContext';
import { type RangePreview, startRangePreview } from './rangePreview';
import { showAxisRange } from './useTimeAxisPan';

/** A press without a move for this long arms the range tools and shows their outline. */
const LONG_PRESS_MS = 400;

export interface TouchTime {
  range: AbsoluteTimeRange;
  onChangeTimeRange: (timeRange: AbsoluteTimeRange) => void;
  timeZone: string;
  plotWidth: number;
  /** The host's zoom out (`TimeZoomOutContext`) for a double tap with nothing to undo. `null`: no zoom out. */
  zoomOut?: (() => void) | null;
  /** The pan of a host (`TimeDragContext`). The pan and the pinch stop at the ends of `host.bounds`. */
  host?: TimeDrag;
}

/**
 * Touch gestures for a cartesian chart, and for a chart with an ECharts brush (spike). The hook owns every touch on the chart, so ECharts gets
 * no touch: no brush zoom, no axis pan. The exception is a touch on an element that ECharts drags. A tap and a scrub reach the tooltip as a ZRender mouse move and
 * click, the same path as a mouse. The hook has the listeners and the drawing. The decisions are in
 * `lib/echarts/touchGesture`.
 *
 * - Tap: pin the tooltip at the finger. A tap on a pinned chart pins again at the new point.
 * - Double tap: undo the last range change of a gesture, else zoom out.
 * - Unpinned horizontal drag: the tooltip follows the finger, and pins on release.
 *   Unpinned vertical drag: the page scrolls (`touch-action: pan-y` on the container).
 * - Pinned drag along the data axis: the pin follows the finger along the pinned series.
 *   Pinned drag across it: the pin moves to the next series at the same point, each `STEP_PX`.
 * - Long press: an outline shows what a drag does. On the x-axis labels, a drag pans the time range.
 *   On the plot, a horizontal drag selects a time range and a vertical drag selects a y range.
 * - Pinch (with `time`): zoom and pan the time range. A picture of the chart shows the range during the pinch
 *   (`startRangePreview`), and the dashboard gets it on release.
 *
 * https://developer.mozilla.org/en-US/docs/Web/API/Touch_events
 * https://echarts.apache.org/en/api.html#echartsInstance.getZr
 */
export function useTouchGestures(
  chart: EChartsType | null,
  containerRef: RefObject<HTMLElement | null>,
  tooltip: Pick<EChartsTooltipController, 'state' | 'pinAt' | 'dismiss' | 'openOneClickLink'>,
  time: TouchTime | null,
  theme: GrafanaTheme2,
  /** The points that the series draw (`ChartModule.getNavPoints`). A function, so a chart with no touch pays nothing. */
  getPoints: () => NavPoints | undefined,
  /**
   * True for a chart with the pin navigation and the y range select: a cartesian chart with one value for each
   * point. With `false`, a drag on a pinned chart is the drag of a chart with no pin.
   */
  nav: boolean,
  /** The px under the grid that hold the x-axis labels: `X_AXIS_LABEL_BAND` plus the lane offset. */
  labelBand: number = X_AXIS_LABEL_BAND
): void {
  const latest = useRef({ tooltip, time, theme, getPoints, nav, labelBand });
  useEffect(() => {
    latest.current = { tooltip, time, theme, getPoints, nav, labelBand };
  }, [tooltip, time, theme, getPoints, nav, labelBand]);
  // True when the x axis shows a range that a host with no bounds has to answer. `time` is null until the host has
  // its answer. If the host drew no new range, the x axis goes back (see `useTimeAxisPan`).
  const awaitsHost = useRef(false);
  useEffect(() => {
    if (chart && time && awaitsHost.current) {
      awaitsHost.current = false;
      showAxisRange(chart, time.range, time.timeZone, time.plotWidth);
    }
  });
  // A touch gives no `globalout`, so the crosshair of a touch pin stays when the pin goes (a touch outside the
  // chart, a double tap). Hide it then, as the crosshair of the mouse hides when the mouse leaves the chart.
  // https://echarts.apache.org/en/api.html#action.axisPointer.updateAxisPointer
  const touchPin = useRef(false);
  const pinned = tooltip.state.pinned;
  useEffect(() => {
    if (!pinned && touchPin.current && chart && !chart.isDisposed()) {
      touchPin.current = false;
      chart.dispatchAction({ type: 'updateAxisPointer', currTrigger: 'leave' });
    }
  }, [pinned, chart]);

  useEffect(() => {
    const dom = containerRef.current;
    if (!chart || !dom) {
      return;
    }
    const zr = chart.getZr();
    let gesture: Gesture | null = null;
    let pressTimer: ReturnType<typeof setTimeout> | undefined;
    let lastTap: Tap | null = null;
    // The limits of the y axes before a y select, and the limits that the select gave them, for the restore on a
    // double tap. `undefined` when no select zoomed the y axes.
    let yZoom: { before: AxisLimits[]; set: AxisLimits[] } | undefined;
    /** The limits of each y axis in the option of the chart. */
    const yLimits = (): AxisLimits[] => {
      const y: unknown = chart.getOption().yAxis;
      return (Array.isArray(y) ? y : []).map((axis: unknown) =>
        axis != null && typeof axis === 'object'
          ? { min: 'min' in axis ? axis.min : undefined, max: 'max' in axis ? axis.max : undefined }
          : { min: undefined, max: undefined }
      );
    };
    /** Pin the tooltip, and record that a touch made the pin. */
    const pinAt: EChartsTooltipController['pinAt'] = (target, px) => {
      touchPin.current = true;
      latest.current.tooltip.pinAt(target, px);
    };

    const offset = (t: Touch): Px => {
      const rect = dom.getBoundingClientRect();
      return [t.clientX - rect.left, t.clientY - rect.top];
    };
    // A ZRender mouse move at a canvas pixel. It runs the hover handlers of ECharts and the tooltip. A tap pins with
    // `pinAt`, not a ZRender click: the click needs a `mousedown`, which starts the brush and the axis pan.
    // https://ecomfe.github.io/zrender-doc/public/api.html#zrenderhandler
    const dispatch = (name: 'mousemove' | 'mouseout', [x, y]: Px) => {
      const noop = () => {};
      zr.handler.dispatch(name, {
        zrX: x,
        zrY: y,
        offsetX: x,
        offsetY: y,
        preventDefault: noop,
        stopPropagation: noop,
        stopImmediatePropagation: noop,
      });
    };
    const pinnedTarget = (): NavTarget | null => {
      const { pinned, pinnedItem } = latest.current.tooltip.state;
      return latest.current.nav && pinned && pinnedItem?.seriesIndex != null && pinnedItem.dataIndex != null
        ? { seriesIndex: pinnedItem.seriesIndex, dataIndex: pinnedItem.dataIndex }
        : null;
    };
    const changeRange = (range: AbsoluteTimeRange) => {
      const t = latest.current.time;
      if (t) {
        awaitsHost.current = t.host !== undefined && t.host.bounds === undefined;
        recordRangeChange(t.range, range);
        t.onChangeTimeRange(range);
      }
    };
    // A pan and a pinch show the range on a picture of the chart, so the chart does not draw again on each move.
    let preview: RangePreview | null | undefined;
    const showPreview = (t: TouchTime, range: AbsoluteTimeRange) => {
      preview ??= startRangePreview(chart, t.range, t.timeZone, t.plotWidth, latest.current.labelBand);
      preview?.show(range);
    };
    const endPreview = () => {
      preview?.clear();
      preview = undefined;
    };
    /** The release of a pan or a pinch: the x axis shows the range until the dashboard has the data. */
    const commitRange = (t: TouchTime, range: AbsoluteTimeRange) => {
      showAxisRange(chart, range, t.timeZone, t.plotWidth);
      changeRange(range);
    };
    const valueAt = (axis: { xAxisIndex: number } | { yAxisIndex: number }, px: number): number | null => {
      const v: unknown = chart.convertFromPixel(axis, px);
      return typeof v === 'number' && Number.isFinite(v) ? v : null;
    };
    // While a drag goes on, the crosshair is one line that moves with the drag.
    let dragLine: DragLine | null = null;
    // Move the crosshair to the pinned item: the ECharts crosshair follows only mouse events, so it stays where the
    // tap put it. The pinned tooltip ignores the content that this gives.
    // https://echarts.apache.org/en/api.html#action.axisPointer.updateAxisPointer
    const pointAt = (target: NavTarget) => {
      const px = readNavGrid(chart, latest.current.getPoints()).pixel(target);
      if (px && dragLine) {
        dragLine.move(px);
      } else if (px) {
        chart.dispatchAction({ type: 'updateAxisPointer', x: px[0], y: px[1] });
      }
    };
    const clearGesture = () => {
      clearTimeout(pressTimer);
      endPreview();
      if (dragLine) {
        dragLine.clear();
        dragLine = null;
        if (gesture?.kind === 'along' || gesture?.kind === 'across') {
          pointAt(gesture.pinned);
        }
      }
      if (gesture?.kind === 'armed' || gesture?.kind === 'pan' || gesture?.kind === 'select') {
        gesture.clear();
      }
      if (gesture?.kind === 'select') {
        gesture.clearSelection?.();
      }
    };

    const onLongPress = () => {
      const g = gesture;
      const grid = readGridRect(chart);
      if (g?.kind !== 'pending' || !grid) {
        return;
      }
      const [x, y] = g.start;
      const t = latest.current.time;
      let rect: Rect | null = null;
      let region: 'xband' | 'plot' = 'plot';
      if (t && isOnXAxisLabels(chart, x, y, latest.current.labelBand)) {
        rect = { x: grid.x, y: grid.y + grid.height, width: grid.width, height: latest.current.labelBand };
        region = 'xband';
      } else if (isInPlotArea(chart, x, y)) {
        rect = grid;
      }
      if (!rect) {
        return;
      }
      latest.current.tooltip.dismiss();
      // A short pulse where the platform has one (not iOS Safari).
      navigator.vibrate?.(10);
      const clear = drawOverlay(chart, rect, { stroke: latest.current.theme.colors.primary.border });
      gesture = { kind: 'armed', start: g.start, region, clear, grid };
    };

    /** What the chart gives to `lockGesture`. The points are made only for a drag that needs them. */
    const lockFacts = (g: Extract<Gesture, { kind: 'pending' | 'armed' }>) => {
      const pinned = g.kind === 'pending' ? g.pinned : null;
      const points = g.kind === 'armed' || pinned ? latest.current.getPoints() : undefined;
      return {
        msPerPx: g.kind === 'armed' && latest.current.time ? msPerPixel(chart, g.start[0]) : null,
        horizontalBars: points?.horizontal === true,
        ySelect: latest.current.nav,
        pinnedPx: pinned ? readNavGrid(chart, points).pixel(pinned) : null,
      };
    };

    const startPinch = (a: Touch, b: Touch): Gesture => {
      const t = latest.current.time;
      const [ax] = offset(a);
      const [bx] = offset(b);
      const m0 = (ax + bx) / 2;
      const perPx = t ? msPerPixel(chart, m0) : null;
      const anchor = valueAt({ xAxisIndex: 0 }, m0);
      if (perPx === null || anchor === null) {
        return { kind: 'ignore' };
      }
      latest.current.tooltip.dismiss();
      return { kind: 'pinch', d0: Math.max(1, distance(a, b)), m0, anchorMs: anchor, msPerPx: perPx };
    };

    /** True when the touch is on an element that ECharts drags, or on a child of one, as the drag of ZRender finds it. */
    const isOnDraggable = (t: Touch): boolean => {
      const [x, y] = offset(t);
      // https://ecomfe.github.io/zrender-doc/public/api.html#zrenderfindhover
      const hit = zr.findHover(x, y)?.target;
      for (let el: typeof hit | NonNullable<typeof hit>['parent'] = hit; el; el = el.parent) {
        if (el.draggable) {
          return true;
        }
      }
      return false;
    };

    const onStart = (e: TouchEvent) => {
      if (gesture?.kind === 'echarts') {
        return;
      }
      if (e.touches.length === 1 && isOnDraggable(e.touches[0])) {
        clearGesture();
        gesture = { kind: 'echarts', id: e.touches[0].identifier };
        // ECharts gets the touch, and the page does not scroll during the drag.
        e.preventDefault();
        return;
      }
      // ECharts gets no other touch: its brush and axis pan are mouse gestures.
      e.stopPropagation();
      clearGesture();
      if (e.touches.length === 2) {
        gesture = startPinch(e.touches[0], e.touches[1]);
      } else if (e.touches.length === 1) {
        gesture = { kind: 'pending', start: offset(e.touches[0]), pinned: pinnedTarget() };
        pressTimer = setTimeout(onLongPress, LONG_PRESS_MS);
      } else {
        gesture = { kind: 'ignore' };
      }
    };

    const onMove = (e: TouchEvent) => {
      if (gesture?.kind === 'echarts') {
        return;
      }
      e.stopPropagation();
      const g = gesture;
      if (g == null || g.kind === 'ignore') {
        return;
      }
      if (g.kind === 'pinch') {
        e.preventDefault();
        const t = latest.current.time;
        if (e.touches.length < 2 || !t) {
          return;
        }
        const [ax] = offset(e.touches[0]);
        const [bx] = offset(e.touches[1]);
        const scale = distance(e.touches[0], e.touches[1]) / g.d0;
        g.range = pinchTimeRange(t.range, g.anchorMs, g.msPerPx, scale, (ax + bx) / 2 - g.m0, t.host?.bounds);
        if (g.range.to - g.range.from >= 1) {
          showPreview(t, g.range);
        }
        return;
      }
      const p = offset(e.touches[0]);
      if (g.kind === 'pending' || g.kind === 'armed') {
        const axis = dragAxis(g.start, p);
        if (axis === null) {
          if (g.kind === 'armed') {
            e.preventDefault();
          }
          return;
        }
        clearTimeout(pressTimer);
        const locked = lockGesture(g, axis, lockFacts(g));
        gesture = locked;
        // A chart with no pin navigation scrubs with a pin. The pin goes, so the tooltip follows the finger.
        if (locked.kind === 'scrub' && latest.current.tooltip.state.pinned) {
          latest.current.tooltip.dismiss();
        }
        // The chart has no use for the drag, so the outline of the long press goes.
        if (g.kind === 'armed' && locked.kind === 'ignore') {
          g.clear();
        }
        // Until the finger lifts, the crosshair shows only the line that moves with the drag.
        if (locked.kind === 'scrub' || locked.kind === 'along' || locked.kind === 'across') {
          dragLine = drawDragLine(chart, axis === 'x' ? 'vertical' : 'horizontal', { stroke: CROSSHAIR_COLOR });
          if (locked.kind !== 'scrub') {
            pointAt(locked.pinned);
          }
        }
      }
      const cur = gesture;
      if (cur == null || cur.kind === 'ignore' || cur.kind === 'pinch' || cur.kind === 'pending') {
        return;
      }
      e.preventDefault();
      switch (cur.kind) {
        case 'scrub':
          cur.last = p;
          dispatch('mousemove', p);
          // The mouse move shows the full ECharts crosshair; the drag line hides it again.
          dragLine?.move(p);
          return;
        case 'pan': {
          const t = latest.current.time;
          if (t) {
            cur.range = panTimeRange(t.range, p[0] - cur.start[0], cur.perPx, t.host?.bounds);
            if (!preview) {
              // The outline of the long press is not a part of the picture.
              cur.clear();
              zr.flush();
            }
            showPreview(t, cur.range);
          }
          return;
        }
        case 'select':
          cur.last = p;
          cur.clearSelection?.();
          cur.clearSelection = drawSelection(cur);
          return;
        case 'along': {
          const grid = readNavGrid(chart, latest.current.getPoints());
          const delta = p[grid.along] - cur.start[grid.along];
          movePin(grid, cur, grid.nearest(cur.pinned.seriesIndex, cur.startPx[grid.along] + delta));
          return;
        }
        case 'across': {
          const grid = readNavGrid(chart, latest.current.getPoints());
          const cross = grid.along === 0 ? 1 : 0;
          const steps = Math.trunc((p[cross] - cur.start[cross]) / STEP_PX);
          let next: NavTarget | null = cur.pinned;
          for (let i = cur.steps; i !== steps && next != null; i += Math.sign(steps - i)) {
            next = stepAcross(grid, next, steps > i ? 1 : -1) ?? next;
          }
          cur.steps = steps;
          movePin(grid, cur, next);
          return;
        }
      }
    };

    const drawSelection = (g: Extract<Gesture, { kind: 'select' }>) => {
      const { colors } = latest.current.theme;
      // The same colors as the mouse brush (`getTimeBrushOption`).
      return drawOverlay(chart, selectionRect(g), { stroke: colors.border.strong, fill: colors.action.selected });
    };

    const endSelect = (g: Extract<Gesture, { kind: 'select' }>) => {
      const rect = selectionRect(g);
      // A band shorter than `MIN_PAN_DISTANCE` on the axis of the selection selects nothing.
      if ((g.axis === 'x' ? rect.width : rect.height) < MIN_PAN_DISTANCE) {
        return;
      }
      if (g.axis === 'x') {
        const from = valueAt({ xAxisIndex: 0 }, rect.x);
        const to = valueAt({ xAxisIndex: 0 }, rect.x + rect.width);
        if (from !== null && to !== null && to > from) {
          changeRange({ from: Math.round(from), to: Math.round(to) });
        }
        return;
      }
      // Each y axis gets the values of the band on its own scale, so a chart with two y axes zooms both.
      const now = yLimits();
      const set: Array<{ min: number; max: number }> = [];
      for (let yAxisIndex = 0; yAxisIndex < now.length; yAxisIndex++) {
        const max = valueAt({ yAxisIndex }, rect.y);
        const min = valueAt({ yAxisIndex }, rect.y + rect.height);
        if (min === null || max === null || max <= min) {
          return;
        }
        set.push({ min, max });
      }
      if (set.length > 0) {
        // A local view of the y axes: a refresh or a resize draws its own y range again. A second
        // select on this view keeps the limits from before the first select.
        yZoom = { before: yZoom && sameLimits(now, yZoom.set) ? yZoom.before : now, set };
        chart.setOption({ yAxis: set });
      }
    };

    const onDoubleTap = (p: Px) => {
      if (!isInPlotArea(chart, p[0], p[1])) {
        return;
      }
      latest.current.tooltip.dismiss();
      const zoom = yZoom;
      yZoom = undefined;
      // After a refresh or a resize, the y axes have their own limits again. The limits from before the
      // select are for the old data, so the double tap does not restore them.
      if (zoom && sameLimits(yLimits(), zoom.set)) {
        chart.setOption({ yAxis: zoom.before });
        return;
      }
      const t = latest.current.time;
      if (!t) {
        return;
      }
      const previous = undoRangeChange(t.range);
      if (previous) {
        t.onChangeTimeRange(previous);
      } else if (t.zoomOut) {
        t.zoomOut();
      } else if (t.zoomOut === undefined) {
        t.onChangeTimeRange(zoomOutTimeRange(t.range));
      }
    };

    const movePin = (grid: ReturnType<typeof readNavGrid>, g: { pinned: NavTarget }, next: NavTarget | null) => {
      const px = next && grid.pixel(next);
      if (next && px && (next.seriesIndex !== g.pinned.seriesIndex || next.dataIndex !== g.pinned.dataIndex)) {
        g.pinned = next;
        pinAt(next, px);
        pointAt(next);
      }
    };

    /** The end of a touch that ECharts has. Returns true while ECharts has the touch. */
    const endOfEChartsTouch = (e: TouchEvent): boolean => {
      const g = gesture;
      if (g?.kind !== 'echarts') {
        return false;
      }
      // Not `touches`: that list has each finger on the screen, and a finger outside the chart ends on its own target.
      // https://developer.mozilla.org/en-US/docs/Web/API/TouchEvent/changedTouches
      if (Array.from(e.changedTouches).some((t) => t.identifier === g.id)) {
        gesture = null;
      }
      return true;
    };

    const onEnd = (e: TouchEvent) => {
      if (endOfEChartsTouch(e)) {
        return;
      }
      e.stopPropagation();
      const g = gesture;
      if (g == null) {
        return;
      }
      // No compatibility mouse events: ECharts would brush, and the pin would close on the `mousedown`.
      if (e.cancelable) {
        e.preventDefault();
      }
      if (g.kind === 'pinch') {
        const t = latest.current.time;
        endPreview();
        if (t && g.range && isRangeChange(t.range, g.range, g.msPerPx)) {
          commitRange(t, g.range);
        }
        gesture = e.touches.length > 0 ? { kind: 'ignore' } : null;
        return;
      }
      if (e.touches.length > 0) {
        return;
      }
      clearGesture();
      gesture = null;
      if (g.kind === 'pending') {
        const tap = { at: Date.now(), p: g.start };
        const double = isDoubleTap(lastTap, tap);
        lastTap = tap;
        if (double) {
          lastTap = null;
          onDoubleTap(g.start);
          return;
        }
        if (latest.current.tooltip.state.pinned) {
          latest.current.tooltip.dismiss();
        }
        dispatch('mousemove', g.start);
        if (latest.current.tooltip.openOneClickLink()) {
          dispatch('mouseout', g.start);
          return;
        }
        pinAt(null, g.start);
      } else if (g.kind === 'scrub') {
        // Both crosshair lines again, at the finger, as after a tap.
        dispatch('mousemove', g.last);
        pinAt(null, g.last);
      } else if (g.kind === 'pan') {
        const t = latest.current.time;
        if (t && g.range && isRangeChange(t.range, g.range, g.perPx)) {
          commitRange(t, g.range);
        }
      } else if (g.kind === 'select') {
        endSelect(g);
      }
    };

    const onCancel = (e: TouchEvent) => {
      if (endOfEChartsTouch(e)) {
        return;
      }
      e.stopPropagation();
      clearGesture();
      gesture = null;
    };

    // Capture on the container, so ZRender's own touch listeners on the canvas root get nothing.
    // Not passive, because a pinned drag and a pinch call `preventDefault` to stop the page scroll.
    const options = { capture: true, passive: false };
    dom.addEventListener('touchstart', onStart, options);
    dom.addEventListener('touchmove', onMove, options);
    dom.addEventListener('touchend', onEnd, options);
    dom.addEventListener('touchcancel', onCancel, options);
    return () => {
      clearGesture();
      dom.removeEventListener('touchstart', onStart, options);
      dom.removeEventListener('touchmove', onMove, options);
      dom.removeEventListener('touchend', onEnd, options);
      dom.removeEventListener('touchcancel', onCancel, options);
    };
  }, [chart, containerRef]);
}

function distance(a: Touch, b: Touch): number {
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
}
