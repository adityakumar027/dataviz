import { type BusEvent, DataHoverClearEvent, DataHoverEvent, type EventBus } from '@grafana/data';
import { DashboardCursorSync } from '@grafana/schema';
import { isSeriesClear, UPLOT_TAG } from './cursorSync';

// The shared series of the dashboard (Graph tooltip). A panel publishes the series under the pointer as a
// `DataHoverEvent` with its legend label in `dataId`, as core `VizLegend` does for a legend row, and a
// `DataHoverClearEvent` when the pointer leaves the mark.
// https://grafana.com/docs/grafana/latest/visualizations/dashboards/build-dashboards/modify-dashboard-settings/#modify-graph-tooltip-behavior
// https://github.com/grafana/grafana/blob/main/packages/grafana-data/src/events/common.ts
// https://github.com/grafana/grafana/blob/main/packages/grafana-ui/src/components/VizLegend/VizLegend.tsx

export interface SeriesHoverHandlers {
  /** Shows the series with this legend label. */
  hover: (label: string) => void;
  /** Removes the series of the last hover. */
  clear: () => void;
}

// The hovers of a mark. The panel of the mark ignores them, because ECharts emphasises that mark itself. A legend row
// of the panel has the same origin, and its hover must emphasise the series.
const markHovers = new WeakSet<BusEvent>();

/** Returns the function that publishes the label of the hovered series, or `null` when no series is hovered. */
export function createSeriesHoverPublisher(eventBus: EventBus, getSync: () => DashboardCursorSync) {
  let published: string | null = null;

  return (label: string | null) => {
    const next = getSync() === DashboardCursorSync.Off ? null : label;
    if (next === published) {
      return;
    }
    const previous = published;
    published = next;
    if (next != null) {
      // The hover has no time, so a core panel does not move its crosshair.
      const event = new DataHoverEvent({ point: {}, dataId: next });
      markHovers.add(event);
      eventBus.publish(event);
    } else {
      // The pointer can still be on the plot. Core removes the shared crosshair at each clear without this tag.
      // https://github.com/grafana/grafana/blob/main/packages/grafana-ui/src/components/uPlot/plugins/EventBusPlugin.tsx
      eventBus.publish({
        type: DataHoverClearEvent.type,
        payload: { dataId: previous },
        tags: new Set([UPLOT_TAG]),
      });
    }
  };
}

/**
 * Receives the hovers of marks and legend rows. The legend rows of this panel count with each dashboard setting. The
 * hovers of another panel count only with a shared setting. This side must check the setting too, because core
 * publishes its legend rows with each setting, and a dashboard has one event bus.
 */
export function subscribeToSeriesHover(
  eventBus: EventBus,
  getSync: () => DashboardCursorSync,
  handlers: SeriesHoverHandlers
): () => void {
  // The panels that publish a time. `cursorSync.ts` repeats the clear of the time and core throttles it, so it can come
  // when the pointer is already on a legend row of the same panel. Such a clear must not end the series.
  const timePanels = new WeakSet<EventBus>();
  // The panel of the last hover. A late clear can also come from the panel before it, so only its own clear ends it.
  let source: { origin: BusEvent['origin'] } | null = null;

  const hovers = eventBus.subscribe(DataHoverEvent, (event) => {
    const { origin, payload } = event;
    if (origin != null && payload?.point?.time != null) {
      timePanels.add(origin);
    }
    const isOwnMark = origin === eventBus && markHovers.has(event);
    const isOtherPanel = origin != null && origin !== eventBus;
    if (payload?.dataId == null || isOwnMark || (isOtherPanel && getSync() === DashboardCursorSync.Off)) {
      return;
    }
    source = { origin };
    handlers.hover(payload.dataId);
  });

  const clears = eventBus.subscribe(DataHoverClearEvent, (event) => {
    const { origin } = event;
    const isTimeClear = !isSeriesClear(event) && origin != null && timePanels.has(origin);
    if (source == null || source.origin !== origin || isTimeClear) {
      return;
    }
    source = null;
    handlers.clear();
  });

  return () => {
    hovers.unsubscribe();
    clears.unsubscribe();
  };
}
