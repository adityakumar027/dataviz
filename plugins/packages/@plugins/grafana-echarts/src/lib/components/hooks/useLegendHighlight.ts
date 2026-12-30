import { type DataHoverClearEvent, type DataHoverEvent, type EventBus } from '@grafana/data';
import { DashboardCursorSync } from '@grafana/schema';
import { usePanelContext } from '@grafana/ui';
import { type ChartContext, type ChartModule, type LegendHighlightTarget } from 'lib/echarts/charts/types';
import { type EChartsType } from 'lib/echarts/echarts';
import { revealEdgeLabelsForLegend } from 'lib/echarts/extensions/reveal';
import { subscribeToSeriesHover } from 'lib/grafana/seriesHover';
import { type RefObject, useCallback, useEffect, useRef } from 'react';

// A target with a series name gets no index, because ECharts uses the index first.
// https://echarts.apache.org/en/api.html#action.highlight
const toQuery = (target: LegendHighlightTarget) => ('seriesName' in target ? target : { seriesIndex: 0, ...target });

/**
 * Emphasise a legend row's marks in the chart while the cursor is on that row.
 *
 * **Driven by the event bus, not by props.** `VizLegend` declares
 * `onLabelMouseOver`/`onLabelMouseOut` on its props type, but its implementation
 * destructures a fixed list that excludes them and installs its own handlers,
 * which publish {@link DataHoverEvent} / {@link DataHoverClearEvent} carrying
 * `payload.dataId = item.label`. Passing those props is therefore silently
 * ignored (verified against `@grafana/ui`'s `VizLegend.mjs`), and the bus is the
 * only channel a legend hover actually reaches the panel through — which is also
 * how core wires legend-to-viz hover sync.
 *
 * A `dataId` hover of another panel emphasises the marks of that name too, when the
 * dashboard shares the crosshair (see {@link subscribeToSeriesHover}).
 *
 * Which marks light up is the chart family's business — a relations row means
 * "this node", and its adjacency focus brings in its links — so the targets come from
 * {@link ChartModule.getLegendHighlightTargets}. A family that does not implement
 * it never subscribes.
 *
 * The chart lives in `EChart` while the legend is `VizLayout`'s sibling, so the
 * instance is reached through a ref the panel shares between them.
 * https://echarts.apache.org/en/api.html#action.highlight
 */
export function useLegendHighlight(
  chartRef: RefObject<EChartsType | null>,
  chartModule: ChartModule,
  chartContext: ChartContext,
  eventBus: EventBus,
  enabled = true
): void {
  // What is currently emphasised, so the same payload can be reverted rather than
  // recomputed — the data may have changed underneath since it was applied.
  const activeRef = useRef<{ label: string; targets: LegendHighlightTarget[] } | null>(null);
  const { sync } = usePanelContext();
  const syncRef = useRef(sync);
  useEffect(() => {
    syncRef.current = sync;
  });

  const downplay = useCallback(() => {
    const chart = chartRef.current;
    const active = activeRef.current;
    if (active == null || active.targets.length === 0) {
      return;
    }
    if (chart != null && !chart.isDisposed()) {
      for (const target of active.targets) {
        chart.dispatchAction({ type: 'downplay', ...toQuery(target) });
      }
      revealEdgeLabelsForLegend(chart.getZr(), null);
    }
    active.targets = [];
  }, [chartRef]);

  const clear = useCallback(() => {
    downplay();
    activeRef.current = null;
  }, [downplay]);

  const resolve = useCallback(
    (label: string) => {
      const chart = chartRef.current;
      if (chart == null || chart.isDisposed()) {
        return;
      }
      // A hover that moves straight from one row to the next may not emit a clear.
      downplay();
      const targets = chartModule.getLegendHighlightTargets?.(chartContext, label) ?? [];
      for (const target of targets) {
        chart.dispatchAction({ type: 'highlight', ...toQuery(target) });
      }
      // Show the hidden relations edge values of the first mark, as a hover on it does. Other charts have none.
      const [first] = targets;
      if (first != null && 'dataIndex' in first) {
        revealEdgeLabelsForLegend(chart.getZr(), {
          seriesIndex: 0,
          dataType: first.dataType,
          dataIndex: first.dataIndex[0],
        });
      }
      activeRef.current = { label, targets };
    },
    [chartRef, chartModule, chartContext, downplay]
  );

  // `chartContext` changes identity on every data/option change, so the handler is
  // reached through a ref and the subscription below is not torn down each render.
  const resolveRef = useRef(resolve);
  useEffect(() => {
    resolveRef.current = resolve;
    if (activeRef.current) {
      resolve(activeRef.current.label);
    }
    // `useChartOption` replaces the series models (`notMerge`), and ECharts keeps on the model that a series is dimmed.
    // This cleanup runs before that, so the emphasis ends on the old model. If not, the other marks stay dimmed.
    // https://github.com/apache/echarts/blob/master/src/util/states.ts
    return downplay;
  }, [resolve, downplay]);

  const supported = enabled && chartModule.getLegendHighlightTargets != null;

  useEffect(() => {
    if (!supported) {
      return;
    }
    const unsubscribe = subscribeToSeriesHover(eventBus, () => syncRef.current?.() ?? DashboardCursorSync.Off, {
      hover: (label) => resolveRef.current(label),
      clear,
    });
    return () => {
      unsubscribe();
      clear();
    };
  }, [supported, eventBus, clear]);
}
