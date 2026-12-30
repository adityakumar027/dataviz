import { DashboardCursorSync } from '@grafana/schema';
import { usePanelContext } from '@grafana/ui';
import { type EChartsType } from 'lib/echarts/echarts';
import { readTimePlot } from 'lib/echarts/timePlot';
import { CROSSHAIR_COLOR } from 'lib/echarts/tooltip/option';
import { type SyncedTooltip } from 'lib/echarts/tooltip/types';
import { connectCursorSync, type CursorPoint, type CursorSync } from 'lib/grafana/cursorSync';
import { type CSSProperties, type RefObject, useEffect, useRef } from 'react';
import { type EChartsTooltipController } from '../tooltip/types';

// Core keeps this space for the scrollbars when it checks that the plot is in the window (`scrollbarWidth`).
// https://github.com/grafana/grafana/blob/main/packages/grafana-ui/src/components/uPlot/plugins/TooltipPlugin2.tsx
const SCROLLBAR_WIDTH = 16;

// The lines at the time of another panel. They are DOM elements, as the cursor of uPlot, so a move does not draw the
// chart again.
const dashedLine = (direction: 'bottom' | 'right'): CSSProperties => ({
  position: 'absolute',
  top: 0,
  left: 0,
  display: 'none',
  pointerEvents: 'none',
  willChange: 'transform',
  backgroundImage: `repeating-linear-gradient(to ${direction}, ${CROSSHAIR_COLOR} 0 4px, transparent 4px 6px)`,
});

export const CURSOR_SYNC_LINE_STYLE: CSSProperties = { ...dashedLine('bottom'), width: 1 };
export const CURSOR_SYNC_LINE_Y_STYLE: CSSProperties = { ...dashedLine('right'), height: 1 };

interface Options {
  chartContext: unknown;
  tooltip: Pick<EChartsTooltipController, 'state' | 'showSynced' | 'hideSynced'>;
  syncedTooltip?: SyncedTooltip;
  showTooltip: boolean;
  /** The left edge of the chart in the panel: the padding that aligns the plot with its column (`useGutterSync`). */
  chartLeft: number;
  /** The size of the chart. */
  width: number;
  height: number;
}

/**
 * Connects the chart to the shared crosshair and the shared tooltip of the dashboard (see `connectCursorSync`). The
 * pointer on the plot publishes its time. The time of another panel draws the lines, and in Shared tooltip mode also
 * the tooltip with the rows of `syncedTooltip`. The hover of this panel and a pinned tooltip come first.
 */
export function useCursorSync(
  chart: EChartsType | null,
  containerRef: RefObject<HTMLElement | null>,
  lineRef: RefObject<HTMLElement | null>,
  lineYRef: RefObject<HTMLElement | null>,
  { chartContext, tooltip, syncedTooltip, showTooltip, chartLeft, width, height }: Options
): void {
  const { eventBus, sync } = usePanelContext();
  const latest = useRef({ tooltip, syncedTooltip, showTooltip, sync, chartLeft });
  useEffect(() => {
    latest.current = { tooltip, syncedTooltip, showTooltip, sync, chartLeft };
  });
  const connection = useRef<{ cursorSync: CursorSync; redraw: () => void } | null>(null);

  // New data, a new size or a new alignment moves the time axis. The panel publishes the time under its pointer again,
  // as core does after new data, and draws the last time of the other panel again. The effects of `useChartOption` and
  // `useChartResize` run before this effect, so the chart has the new axis.
  useEffect(() => {
    connection.current?.redraw();
  }, [chart, chartContext, chartLeft, width, height]);

  // A pinned tooltip publishes no move, so the other panels keep its time, as with the cursor lock of core. The
  // dismiss removes that time.
  const pinned = tooltip.state.pinned;
  useEffect(() => {
    if (!pinned) {
      connection.current?.cursorSync.clear();
    }
  }, [pinned]);

  useEffect(() => {
    const line = lineRef.current;
    const lineY = lineYRef.current;
    const container = containerRef.current;
    if (!chart || !line || !container || eventBus == null) {
      return;
    }
    // https://echarts.apache.org/en/api.html#echartsInstance.getZr
    const zr = chart.getZr();
    // The pointer on the chart, in panel pixels, because a new alignment moves the chart under a pointer at rest.
    // `null` when the pointer is not on the chart.
    let pointer: { x: number; y: number } | null = null;
    const isPinned = () => latest.current.tooltip.state.pinned;

    const hide = () => {
      line.style.display = 'none';
      if (lineY) {
        lineY.style.display = 'none';
      }
      latest.current.tooltip.hideSynced();
    };

    const show = ({ time, panelRelY }: CursorPoint, mode: DashboardCursorSync) => {
      if (pointer != null || isPinned() || chart.isDisposed()) {
        return;
      }
      const plot = readTimePlot(chart);
      // In whole pixels, as the rectangle, so the first and the last time of the axis are in the plot.
      // https://echarts.apache.org/en/api.html#echartsInstance.convertToPixel
      const x = plot ? Math.round(plot.timeToX(time)) : NaN;
      if (!plot || Number.isNaN(x) || x < plot.rect.x || x > plot.rect.x + plot.rect.width) {
        hide();
        return;
      }
      const { rect } = plot;
      const y = rect.y + Math.round(panelRelY * rect.height);
      line.style.height = `${rect.height}px`;
      line.style.transform = `translate(${x}px, ${rect.y}px)`;
      line.style.display = 'block';
      if (lineY) {
        lineY.style.width = `${rect.width}px`;
        lineY.style.transform = `translate(${rect.x}px, ${y}px)`;
        lineY.style.display = 'block';
      }

      // As core, the synced tooltip shows only when all of the plot is in the window (`plotVisible`).
      const box = container.getBoundingClientRect();
      const left = box.left + rect.x;
      const top = box.top + rect.y;
      const visible =
        left >= 0 &&
        top >= 0 &&
        left + rect.width <= window.innerWidth - SCROLLBAR_WIDTH &&
        top + rect.height <= window.innerHeight - SCROLLBAR_WIDTH;
      const { tooltip, syncedTooltip, showTooltip } = latest.current;
      const model =
        mode === DashboardCursorSync.Tooltip && showTooltip && visible ? syncedTooltip?.(time, plot.timeToX) : null;
      if (model) {
        tooltip.showSynced(model, { x: box.left + x, y: box.top + y });
      } else {
        tooltip.hideSynced();
      }
    };

    const cursorSync = connectCursorSync(eventBus, () => latest.current.sync?.() ?? DashboardCursorSync.Off, {
      hover: show,
      clear: hide,
    });

    const publish = () => {
      if (pointer == null || isPinned()) {
        return;
      }
      const plot = readTimePlot(chart);
      const time = plot?.timeAt(pointer.x - latest.current.chartLeft, pointer.y);
      if (time == null || plot == null) {
        cursorSync.clear();
      } else {
        cursorSync.hover({ time, panelRelY: (pointer.y - plot.rect.y) / plot.rect.height });
      }
    };
    connection.current = {
      cursorSync,
      redraw: () => {
        publish();
        cursorSync.replay();
      },
    };

    const onMove = (event: { offsetX: number; offsetY: number; zrByTouch?: boolean }) => {
      // A touch that scrolls the dashboard also comes here as a move, and no `globalout` removes its time.
      // https://github.com/ecomfe/zrender/blob/master/src/dom/HandlerProxy.ts
      if (event.zrByTouch) {
        return;
      }
      pointer = { x: event.offsetX + latest.current.chartLeft, y: event.offsetY };
      hide();
      publish();
    };
    const onOut = () => {
      pointer = null;
      if (!isPinned()) {
        cursorSync.clear();
      }
    };
    // A touch gives no `globalout`. Clear the pointer in a timer after the touch gestures end: `useTouchGestures`
    // dispatches a synthetic mousemove in its own `touchend` listener, and a timer runs after all listeners of the
    // event, where a microtask runs after each listener before that mousemove.
    const onTouchEnd = () => {
      setTimeout(() => {
        pointer = null;
      }, 0);
    };
    // As core, a scroll that moves the panel hides the synced tooltip, because the tooltip does not move with the
    // panel. The lines are in the panel, so they stay. A scroll of another element, as a log panel, changes nothing.
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && event.target.contains(container)) {
        latest.current.tooltip.hideSynced();
      }
    };

    zr.on('mousemove', onMove);
    zr.on('globalout', onOut);
    container.addEventListener('touchend', onTouchEnd, true);
    container.addEventListener('touchcancel', onTouchEnd, true);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      if (!chart.isDisposed()) {
        zr.off('mousemove', onMove);
        zr.off('globalout', onOut);
      }
      container.removeEventListener('touchend', onTouchEnd, true);
      container.removeEventListener('touchcancel', onTouchEnd, true);
      window.removeEventListener('scroll', onScroll, true);
      cursorSync.dispose();
      connection.current = null;
      hide();
    };
  }, [chart, containerRef, eventBus, lineRef, lineYRef]);
}
