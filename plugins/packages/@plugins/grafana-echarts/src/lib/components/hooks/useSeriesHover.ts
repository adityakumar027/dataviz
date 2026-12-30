import { DashboardCursorSync } from '@grafana/schema';
import { usePanelContext } from '@grafana/ui';
import { type ECElementEvent } from 'echarts/core';
import { type ChartContext, type ChartModule } from 'lib/echarts/charts/types';
import { type EChartsType } from 'lib/echarts/echarts';
import { createSeriesHoverPublisher } from 'lib/grafana/seriesHover';
import { type RefObject, useEffect, useRef } from 'react';

interface Options {
  chartModule: ChartModule;
  chartContext: ChartContext;
  pinned: boolean;
}

/**
 * Publishes the series of the mark under the pointer, so the other panels can emphasise it (see
 * `createSeriesHoverPublisher`). It uses the mouse events of ECharts and not `highlight`, because the tooltip and the
 * hover of another panel dispatch `highlight` too.
 * https://echarts.apache.org/en/api.html#events.Mouse%20events
 */
export function useSeriesHover(
  chart: EChartsType | null,
  containerRef: RefObject<HTMLElement | null>,
  { chartModule, chartContext, pinned }: Options
): void {
  const { eventBus, sync } = usePanelContext();
  const latest = useRef({ chartModule, chartContext, pinned, sync });
  useEffect(() => {
    latest.current = { chartModule, chartContext, pinned, sync };
  });

  // A pinned tooltip publishes nothing, so the other panels keep its series, as they keep its time (`useCursorSync`).
  // The dismiss publishes the series that is under the pointer then.
  const settleRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    settleRef.current?.();
  }, [pinned]);

  useEffect(() => {
    const container = containerRef.current;
    if (!chart || !container || eventBus == null) {
      return;
    }
    const zr = chart.getZr();
    const publish = createSeriesHoverPublisher(eventBus, () => latest.current.sync?.() ?? DashboardCursorSync.Off);
    let hovered: string | null = null;
    let touching = false;
    let scheduled = false;

    const settle = () => {
      scheduled = false;
      if (!latest.current.pinned) {
        publish(hovered);
      }
    };
    // One pointer event can call this more than one time. The microtask runs after all handlers of the event, so only
    // the last label is published.
    const hover = (label: string | null) => {
      if (touching) {
        return;
      }
      hovered = label;
      if (!scheduled) {
        scheduled = true;
        queueMicrotask(settle);
      }
    };

    // An annotation marker or an outlier has no legend row, so it names no series.
    const onMark = ({ componentType, seriesName }: ECElementEvent) => {
      const { chartModule, chartContext } = latest.current;
      const isLegendSeries =
        componentType === 'series' &&
        seriesName != null &&
        chartModule.getLegendHighlightTargets?.(chartContext, seriesName).length;
      hover(isLegendSeries ? seriesName : null);
    };
    const onLeave = () => hover(null);
    // A touch names no series, because it has no leave that ends it. `useTouchGestures` dispatches a mousemove in its
    // own `touchend` listener, so the flag ends in a timer, after all listeners.
    const onTouchStart = () => {
      touching = true;
    };
    const onTouchEnd = () => {
      setTimeout(() => {
        touching = false;
      }, 0);
    };

    settleRef.current = settle;
    // Each move starts at "no series": ZRender calls this handler first, and then ECharts sends the event of the mark.
    // If ECharts removes the mark under the pointer, there is no `mouseout`, and the series would stay hovered.
    // https://echarts.apache.org/en/api.html#echartsInstance.getZr
    // https://github.com/ecomfe/zrender/blob/master/src/Handler.ts
    zr.on('mousemove', onLeave);
    zr.on('globalout', onLeave);
    chart.on('mouseout', onLeave);
    chart.on('mouseover', onMark);
    chart.on('mousemove', onMark);
    container.addEventListener('touchstart', onTouchStart, true);
    container.addEventListener('touchend', onTouchEnd, true);
    container.addEventListener('touchcancel', onTouchEnd, true);
    return () => {
      settleRef.current = null;
      if (!chart.isDisposed()) {
        zr.off('mousemove', onLeave);
        zr.off('globalout', onLeave);
        chart.off('mouseout', onLeave);
        chart.off('mouseover', onMark);
        chart.off('mousemove', onMark);
      }
      container.removeEventListener('touchstart', onTouchStart, true);
      container.removeEventListener('touchend', onTouchEnd, true);
      container.removeEventListener('touchcancel', onTouchEnd, true);
      hovered = null;
      publish(null);
    };
  }, [chart, containerRef, eventBus]);
}
