import { type AbsoluteTimeRange } from '@grafana/data';
import { type ComposeOption } from 'echarts';
import type { XAXisOption } from 'echarts/types/src/coord/cartesian/AxisModel';
import { type EChartsType } from 'lib/echarts/echarts';
import { isOnXAxisLabels, MIN_PAN_DISTANCE, msPerPixel, panTimeRange, X_AXIS_LABEL_BAND } from 'lib/echarts/timePan';
import { useEffect, useRef } from 'react';
import { type TimeDrag } from '../TimeDragContext';
import { type RangePreview, rangeTicks, startRangePreview } from './rangePreview';

/**
 * Moves the x axes only. `setOption` merges, so the series and the y axes do not change.
 * The ticks are a fixed list for one range (`getTimeXTicks`), so the moved range gets its own list.
 * https://echarts.apache.org/en/option.html#xAxis.min
 */
export function showAxisRange(
  chart: EChartsType,
  { from, to }: AbsoluteTimeRange,
  timeZone: string,
  plotWidth: number
) {
  const ticks = rangeTicks({ from, to }, timeZone, plotWidth);
  // The edge labels of the last range do not stay hidden.
  const axisLabel = { showMinLabel: undefined, showMaxLabel: undefined, ...ticks.axisLabel };
  // The hidden x axes of "Bar alignment" (`getBarAlignmentAxes`) have the range of the first x axis.
  const option: ComposeOption<XAXisOption> = chart.getOption();
  const hidden = (Array.isArray(option.xAxis) ? option.xAxis : []).slice(1).map(() => ({ min: from, max: to }));
  chart.setOption({ xAxis: [{ min: from, max: to, ...ticks, axisLabel }, ...hidden] });
}

/**
 * Pan with a drag of the x-axis labels, as core time panels (viz contract 26.1).
 * A picture of the chart shows the moved range during the drag (`startRangePreview`), so the chart does not draw
 * again on each move. For a `host`, the range stops at the ends of `host.bounds`.
 * On release, a drag of `MIN_PAN_DISTANCE` px or more puts the new range on the x axis and gives it to
 * `onChangeTimeRange`. A shorter drag changes nothing. The brush zoom stays in the plot area.
 *
 * `range` is the range that the x axis shows. The handlers read the latest `range`, `onChangeTimeRange` and `host`
 * through refs, so a new prop does not bind the listeners again.
 * https://echarts.apache.org/en/api.html#echartsInstance.getZr
 */
export function useTimeAxisPan(
  chart: EChartsType | null,
  range: AbsoluteTimeRange,
  onChangeTimeRange: (timeRange: AbsoluteTimeRange) => void,
  timeZone: string,
  plotWidth: number,
  host?: TimeDrag,
  /** The px under the grid that hold the x-axis labels: `X_AXIS_LABEL_BAND` plus the lane offset. */
  labelBand: number = X_AXIS_LABEL_BAND
): void {
  const latest = useRef({ range, onChangeTimeRange, timeZone, plotWidth, host, labelBand });
  useEffect(() => {
    latest.current = { range, onChangeTimeRange, timeZone, plotWidth, host, labelBand };
  }, [range, onChangeTimeRange, timeZone, plotWidth, host, labelBand]);
  // True when the x axis shows a pan that the host has to answer. The host passes a null `chart` until then.
  const awaitsHost = useRef(false);
  // The host gave its answer. If it drew no new range, the x axis goes back. The effect runs after each render:
  // the host can give its answer in the render of the request, and then `chart` is never null.
  useEffect(() => {
    if (chart && awaitsHost.current) {
      awaitsHost.current = false;
      showAxisRange(chart, range, timeZone, plotWidth);
    }
  });

  useEffect(() => {
    if (!chart) {
      return;
    }
    const zr = chart.getZr();
    let endDrag: (() => void) | undefined;

    const showRange = (shown: AbsoluteTimeRange) =>
      showAxisRange(chart, shown, latest.current.timeZone, latest.current.plotWidth);

    const onHover = (event: { offsetX: number; offsetY: number }) => {
      if (endDrag === undefined && isOnXAxisLabels(chart, event.offsetX, event.offsetY, latest.current.labelBand)) {
        zr.setCursorStyle('grab');
      }
    };

    const onDown = (event: { offsetX: number; offsetY: number; event?: Event }) => {
      // Only the main button pans. The other buttons are for the context menu of the browser.
      const otherButton = event.event instanceof MouseEvent && event.event.button !== 0;
      if (
        endDrag !== undefined ||
        otherButton ||
        !isOnXAxisLabels(chart, event.offsetX, event.offsetY, latest.current.labelBand)
      ) {
        return;
      }
      const perPixel = msPerPixel(chart, event.offsetX);
      if (perPixel === null) {
        return;
      }
      // No text selection during the drag, as core.
      if (event.event instanceof Event) {
        event.event.preventDefault();
      }
      const { range: start, host } = latest.current;
      const rangeAt = (dragPixels: number) => panTimeRange(start, dragPixels, perPixel, host?.bounds);
      // The drag goes on outside the chart, as core, so the listeners are on the document and use `clientX`.
      const downClientX = event.event instanceof MouseEvent ? event.event.clientX : event.offsetX;
      zr.setCursorStyle('grabbing');

      let preview: RangePreview | null | undefined;
      const onMove = (e: MouseEvent) => {
        preview ??= startRangePreview(
          chart,
          start,
          latest.current.timeZone,
          latest.current.plotWidth,
          latest.current.labelBand
        );
        preview?.show(rangeAt(e.clientX - downClientX));
      };
      const onUp = (e: MouseEvent) => {
        const dragPixels = e.clientX - downClientX;
        endDrag?.();
        const current = latest.current.range;
        // A host that drew a new range during the drag keeps that range. The chart shows it already.
        if (Math.abs(dragPixels) >= MIN_PAN_DISTANCE && !(host && current !== start)) {
          // The x axis shows the new range until the dashboard has the data.
          showRange(rangeAt(dragPixels));
          awaitsHost.current = host !== undefined && host.bounds === undefined;
          latest.current.onChangeTimeRange(rangeAt(dragPixels));
        }
      };
      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
      endDrag = () => {
        preview?.clear();
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        endDrag = undefined;
        if (!chart.isDisposed()) {
          zr.setCursorStyle('grab');
        }
      };
    };

    zr.on('mousemove', onHover);
    zr.on('mousedown', onDown);
    return () => {
      endDrag?.();
      // A disposed chart has no listeners (see `useBrushTimeZoom`).
      if (!chart.isDisposed()) {
        zr.off('mousemove', onHover);
        zr.off('mousedown', onDown);
      }
    };
  }, [chart]);
}
