import type { YAXisOption } from 'echarts/types/src/coord/cartesian/AxisModel';
import { getTicksInRange } from 'lib/echarts/axes/yTicks';
import { type EChartsType } from 'lib/echarts/echarts';
import { MIN_PAN_DISTANCE, panValueLimits, yAxisAt } from 'lib/echarts/timePan';
import { readGridRect } from 'lib/echarts/touchNav';
import { type RefObject, useEffect, useRef } from 'react';

type Limits = { min: number; max: number };
/** The keys of a y axis that a pan changes, as the option has them. */
type AxisView = Pick<YAXisOption, 'min' | 'max'> & {
  axisTick: { customValues?: number[] };
  axisLabel: { customValues?: number[]; showMinLabel?: boolean | null; showMaxLabel?: boolean | null };
};

/** The view of `axis`, a y axis of the option that the chart draws. */
function readAxis(axis: YAXisOption): AxisView {
  const values = (part: unknown): number[] | undefined =>
    part != null && typeof part === 'object' && 'customValues' in part && Array.isArray(part.customValues)
      ? part.customValues
      : undefined;
  const { showMinLabel, showMaxLabel } = axis.axisLabel ?? {};
  return {
    min: axis.min,
    max: axis.max,
    axisTick: { customValues: values(axis.axisTick) },
    axisLabel: { customValues: values(axis.axisLabel), showMinLabel, showMaxLabel },
  };
}

/**
 * Puts `view` on y axis `index` only. `setOption` merges, so the series and the other axes do not change.
 * https://echarts.apache.org/en/option.html#yAxis.min
 */
function showAxis(chart: EChartsType, index: number, view: AxisView) {
  chart.setOption({ yAxis: [...Array.from({ length: index }, () => ({})), view] });
}

/**
 * The view of `limits` on an axis that has the ticks of `start`. The ticks of a linear axis are a fixed list for
 * one range (`getCoreYAxisTicks`), so the moved range gets the multiples of the same step. The list of a symlog
 * axis has all its ticks, so it stays. An axis with no list (bars, a log axis) gets its ticks from ECharts, which
 * also draws a label at each limit, on the label of the adjacent tick: the labels of the limits do not show.
 * https://echarts.apache.org/en/option.html#yAxis.axisLabel.showMinLabel
 */
function viewOf(start: AxisView, limits: Limits): AxisView {
  const ticks = start.axisTick.customValues ?? [];
  const step = ticks[1] - ticks[0];
  const even =
    ticks.length > 1 && ticks.every((tick, i) => i === 0 || Math.abs(tick - ticks[i - 1] - step) < step / 1e6);
  const moved = even ? getTicksInRange(limits.min, limits.max, step) : undefined;
  return {
    ...limits,
    axisTick: { customValues: moved ?? start.axisTick.customValues },
    axisLabel: {
      ...start.axisLabel,
      customValues: moved ?? start.axisLabel.customValues,
      ...(ticks.length === 0 ? { showMinLabel: false, showMaxLabel: false } : {}),
    },
  };
}

/**
 * Pan of a y axis with a drag of its labels (issue #559). Core time panels have no y-axis pan.
 * The drag moves the limits of that axis only, and the range keeps its height. A drag down shows higher values.
 * A drag shorter than `MIN_PAN_DISTANCE` px changes nothing. A double click on the labels of a moved axis puts
 * the limits from before the pan back. The press hides the tooltip (`dismissTooltip`).
 *
 * The pan is a local view of the axis, as the y range select of `useTouchGestures`: a refresh or a resize
 * draws its own y range again. It does not change the time range and asks for no data.
 *
 * `yAxesRef` has the y axes of the option that the chart draws, as a new list for each option
 * (`useChartOption`). The hook reads the axes from it, because `getOption` makes a copy of all the data.
 * A new list also tells the hook that the chart shows no pan.
 *
 * shortcut: each mouse move of a drag draws the chart again (`setOption`), which is slow with many series.
 * Use a picture of the plot during the drag, as `startRangePreview`, to make the drag fast.
 * https://echarts.apache.org/en/api.html#echartsInstance.getZr
 */
export function useValueAxisPan(
  chart: EChartsType | null,
  yAxesRef: RefObject<YAXisOption[]>,
  dismissTooltip: () => void
): void {
  const latest = useRef(dismissTooltip);
  useEffect(() => {
    latest.current = dismissTooltip;
  }, [dismissTooltip]);

  useEffect(() => {
    if (!chart) {
      return;
    }
    const zr = chart.getZr();
    let endDrag: (() => void) | undefined;
    // The moved axes: the list of the option that has the pan, the view from before the first pan, and the view
    // of the last pan.
    const panned = new Map<number, { axes: YAXisOption[]; before: AxisView; shown: AxisView }>();
    // The entry of an axis that still shows its pan. A new option draws its own limits.
    const shownPan = (index: number) => {
      const entry = panned.get(index);
      return entry?.axes === yAxesRef.current ? entry : undefined;
    };
    const axisAt = (event: { offsetX: number; offsetY: number }) =>
      yAxisAt(chart, yAxesRef.current, event.offsetX, event.offsetY);

    const onHover = (event: { offsetX: number; offsetY: number }) => {
      if (endDrag === undefined && axisAt(event) !== null) {
        zr.setCursorStyle('grab');
      }
    };

    const onDown = (event: { offsetX: number; offsetY: number; event?: Event }) => {
      // Only the main button pans. The other buttons are for the context menu of the browser.
      const mainButton = !(event.event instanceof MouseEvent) || event.event.button === 0;
      const index = endDrag === undefined && mainButton ? axisAt(event) : null;
      if (index === null) {
        return;
      }
      const axes = yAxesRef.current;
      const entry = shownPan(index);
      const start = entry?.shown ?? readAxis(axes[index]);
      // The step of the ticks is from the view before the first pan: a moved range can have less than two ticks.
      const before = entry?.before ?? start;
      // An axis that fits the data has no number limits in the option: the limits are the values at the grid edges.
      const valueAt = (px: number) => Number(chart.convertFromPixel({ yAxisIndex: index }, px));
      const grid = typeof start.min === 'number' && typeof start.max === 'number' ? null : readGridRect(chart);
      let shown: Limits = grid
        ? { min: valueAt(grid.y + grid.height), max: valueAt(grid.y) }
        : { min: Number(start.min), max: Number(start.max) };
      if (!Number.isFinite(shown.min) || !Number.isFinite(shown.max)) {
        return;
      }
      // No text selection during the drag, as the x pan.
      if (event.event instanceof Event) {
        event.event.preventDefault();
      }
      // An open tooltip is on the plot during the drag.
      latest.current();
      // The drag goes on outside the chart, as the x pan, so the listeners are on the document and use `clientY`.
      const downClientY = event.event instanceof MouseEvent ? event.event.clientY : event.offsetY;
      let shownDrag = 0;
      let moved = false;
      zr.setCursorStyle('grabbing');

      // The axis shows the last move, so each move is a pan of the shown limits by the px since that move.
      const onMove = (e: MouseEvent) => {
        // A new option during the drag (a refresh) draws its own range. The limits of the drag are for the old
        // data, so the drag stops.
        if (yAxesRef.current !== axes) {
          endDrag?.();
          return;
        }
        const dragPixels = e.clientY - downClientY;
        // A move along x only draws nothing.
        const next = dragPixels === shownDrag ? null : panValueLimits(chart, index, shown, dragPixels - shownDrag);
        if (next) {
          [shown, shownDrag, moved] = [next, dragPixels, true];
          showAxis(chart, index, viewOf(before, next));
        }
      };
      const onUp = (e: MouseEvent) => {
        onMove(e);
        if (endDrag === undefined) {
          return;
        }
        endDrag();
        if (Math.abs(shownDrag) < MIN_PAN_DISTANCE) {
          // A click did not move the axis, so it draws nothing.
          if (moved) {
            showAxis(chart, index, start);
          }
          return;
        }
        // A second pan keeps the view from before the first pan.
        panned.set(index, { axes, before, shown: viewOf(before, shown) });
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
      endDrag = () => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        endDrag = undefined;
        if (!chart.isDisposed()) {
          zr.setCursorStyle('grab');
        }
      };
    };

    const onDoubleClick = (event: { offsetX: number; offsetY: number }) => {
      const index = axisAt(event);
      const entry = index === null ? undefined : shownPan(index);
      if (index !== null && entry) {
        showAxis(chart, index, entry.before);
        panned.delete(index);
      }
    };

    zr.on('mousemove', onHover);
    zr.on('mousedown', onDown);
    zr.on('dblclick', onDoubleClick);
    return () => {
      endDrag?.();
      // A disposed chart has no listeners (see `useBrushTimeZoom`).
      if (!chart.isDisposed()) {
        zr.off('mousemove', onHover);
        zr.off('mousedown', onDown);
        zr.off('dblclick', onDoubleClick);
      }
    };
  }, [chart, yAxesRef]);
}
