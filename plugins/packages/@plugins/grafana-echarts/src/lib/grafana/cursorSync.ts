import { type BusEvent, DataHoverClearEvent, DataHoverEvent, type EventBus } from '@grafana/data';
import { DashboardCursorSync } from '@grafana/schema';
import { getPortalContainer } from '@grafana/ui';

// The shared crosshair and the shared tooltip of the dashboard (Graph tooltip). A panel publishes the time under the
// pointer as a `DataHoverEvent` on the panel event bus, and a `DataHoverClearEvent` when the pointer leaves. Core
// panels publish and receive the same events in `EventBusPlugin`, so the rules below follow what core sends.
// https://grafana.com/docs/grafana/latest/visualizations/dashboards/build-dashboards/modify-dashboard-settings/#modify-graph-tooltip-behavior
// https://github.com/grafana/grafana/blob/main/packages/grafana-data/src/events/common.ts

export interface CursorPoint {
  time: number;
  panelRelY: number;
}

export interface CursorSyncHandlers {
  /** Shows the time of another panel. */
  hover: (point: CursorPoint, sync: DashboardCursorSync) => void;
  /** Removes the time of another panel. */
  clear: () => void;
}

export interface CursorSync {
  /** Publishes the time under the pointer. */
  hover: (point: CursorPoint) => void;
  /** Publishes that the pointer left the plot. */
  clear: () => void;
  /** Gives the last time of another panel to `hover` of the handlers again, if no clear or leave ended it. */
  replay: () => void;
  dispose: () => void;
}

// Core tags the events of its uPlot panels `uplot`. Its panels ignore these events, because uPlot syncs them.
// https://github.com/grafana/grafana/blob/main/packages/grafana-ui/src/components/uPlot/plugins/EventBusPlugin.tsx
export const UPLOT_TAG = 'uplot';
// `EventBusPlugin` receives a clear through `throttleTime(50)`, before it ignores the `uplot` events. So core drops a clear
// that comes just after another one. A core panel that had a hover also answers the clear of this panel with a `uplot`
// clear, which the next core panels get first. It answers once in 100 ms, so a repeat after 60 ms gets to all of them.
const CLEAR_REPEAT_MS = 60;
const CLEAR_REPEATS = 3;

// `u-over` is the uPlot element that gets the pointer events.
// https://github.com/leeoniya/uPlot/blob/1.6.32/src/uPlot.js
function plotUnderPointer(): Element | undefined {
  return [...document.getElementsByClassName('u-over')].find((plot) => plot.matches(':hover'));
}

/**
 * A clear with a `dataId` ends the hover of a series (see `seriesHover.ts`). The time stays, because the pointer can
 * still be on the plot.
 */
export function isSeriesClear(event: BusEvent): boolean {
  const payload: unknown = event.payload;
  return payload != null && typeof payload === 'object' && 'dataId' in payload && payload.dataId != null;
}

function isUplotPlot(target: EventTarget | null): target is Element {
  return target instanceof Element && target.classList.contains('u-over');
}

// Core locks the cursor of a clicked plot only when the click pins its tooltip. It pins none when the tooltip is off, or
// when no series is near the pointer. `TooltipPlugin2` sets `pointer-events: all` and the lock together, on a direct
// child of the portal container. The rows of all tooltips are deeper, so this does not search them at each move.
// https://github.com/grafana/grafana/blob/main/packages/grafana-ui/src/components/uPlot/plugins/TooltipPlugin2.tsx
function isCoreTooltipPinned(): boolean {
  return [...getPortalContainer().children].some(
    (child) => child instanceof HTMLElement && child.style.pointerEvents === 'all'
  );
}

const HALF_HEIGHT = 0.5;

function toPanelRelY(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(value, 0), 1) : HALF_HEIGHT;
}

export function connectCursorSync(
  eventBus: EventBus,
  getSync: () => DashboardCursorSync,
  handlers: CursorSyncHandlers
): CursorSync {
  // The panel event bus sets `origin` (`ScopedEventBus`). The set also finds the events of the panel on a bus that
  // does not set it.
  const own = new WeakSet<BusEvent>();
  // The last hover of another panel, until a clear or a leave ends it. Only a `uplot` hover has a plot.
  let source: { origin: BusEvent['origin']; plot: Element | undefined; point: CursorPoint } | null = null;
  // The plot of each core panel that had a hover.
  const plots = new Map<BusEvent['origin'], Element>();
  let corePointer: { plot: Element; panelRelY: number } | undefined;
  let clickedPlot: Element | undefined;
  let leavePlot: Element | undefined;
  let frame = 0;
  let pending: CursorPoint | null = null;
  let published = false;
  let repeat: ReturnType<typeof setTimeout> | undefined;

  const isOwn = (event: BusEvent) => own.has(event) || event.origin === eventBus;

  const publish = (event: BusEvent) => {
    own.add(event);
    eventBus.publish(event);
  };

  // One event in each animation frame, with the last time. The screen shows no time between two frames.
  const flush = () => {
    frame = 0;
    if (pending != null) {
      published = true;
      clearTimeout(repeat);
      publish(new DataHoverEvent({ point: { ...pending } }));
    }
  };

  // A core panel under the pointer sets the cursors of all core panels, so it needs no clear of this panel.
  const repeatClear = (left: number) => {
    const plot = plotUnderPointer();
    if (left > 0 && !(plot && [...plots.values()].includes(plot))) {
      publish(new DataHoverClearEvent());
      repeat = setTimeout(repeatClear, CLEAR_REPEAT_MS, left - 1);
    }
  };

  const clear = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    pending = null;
    if (published) {
      published = false;
      publish(new DataHoverClearEvent());
      repeat = setTimeout(repeatClear, CLEAR_REPEAT_MS, CLEAR_REPEATS);
    }
  };

  // A `uplot` hover is real only while the pointer is on the plot of its panel. uPlot keeps the last pointer event
  // (`cursor.event`), so a core panel that had a hover publishes again the time that it gets from the bus. Core also
  // publishes the last hover of a panel after its clear, because `EventBusPlugin` throttles the two apart.
  const isReal = (uplot: boolean, origin: BusEvent['origin']) => {
    if (!uplot) {
      return true;
    }
    const plot = plotUnderPointer();
    return plot != null && plot === (plots.get(origin) ?? plot);
  };

  const endOnLeave = (plot?: Element) => {
    leavePlot?.removeEventListener('mouseleave', end);
    leavePlot = plot;
    plot?.addEventListener('mouseleave', end);
  };

  const end = () => {
    endOnLeave();
    source = null;
    handlers.clear();
  };

  // The same rules as for a new hover: the dashboard setting can change, and the pointer can leave the uPlot plot.
  const replay = () => {
    if (source == null) {
      return;
    }
    const sync = getSync();
    if (sync === DashboardCursorSync.Off || !isReal(source.plot != null, source.origin)) {
      end();
      return;
    }
    handlers.hover(source.point, sync);
  };

  const isLocked = (plot: Element) => plot === clickedPlot && isCoreTooltipPinned();

  const followCorePointer = ({ target, clientY }: MouseEvent) => {
    if (!isUplotPlot(target) || isLocked(target)) {
      return;
    }
    const { top, height } = target.getBoundingClientRect();
    corePointer = { plot: target, panelRelY: toPanelRelY((clientY - top) / height) };
    if (source?.plot && !isLocked(source.plot)) {
      source.point = { ...source.point, panelRelY: corePointer.panelRelY };
      replay();
    }
  };

  const keepClickedPlot = ({ target }: MouseEvent) => {
    if (isUplotPlot(target)) {
      // This click can pin the tooltip, and a leave does not end a pinned hover.
      if (!isLocked(target)) {
        endOnLeave();
      }
      clickedPlot = target;
    }
  };

  window.addEventListener('mousemove', followCorePointer, true);
  window.addEventListener('click', keepClickedPlot, true);

  const hovers = eventBus.getStream(DataHoverEvent).subscribe((event) => {
    const time = event.payload?.point?.time;
    const panelRelY = toPanelRelY(event.payload?.point?.panelRelY);
    const uplot = event.tags?.has(UPLOT_TAG) === true;
    // A hover of core does not name its plot. Core publishes the first hover of a move in the pointer event on the plot,
    // and the next ones from a timer.
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    const plot = uplot && window.event?.type === 'mousemove' ? plotUnderPointer() : undefined;
    if (plot) {
      plots.set(event.origin, plot);
    }
    if (isOwn(event) || typeof time !== 'number' || !Number.isFinite(time) || !isReal(uplot, event.origin)) {
      return;
    }
    // Another panel has the pointer, so a repeated clear of this panel must not remove its time in core panels.
    clearTimeout(repeat);
    const sync = getSync();
    if (sync !== DashboardCursorSync.Off) {
      if (plot) {
        corePointer = { plot, panelRelY };
      }
      const hovered = uplot ? plotUnderPointer() : undefined;
      // `EventBusPlugin` can publish a hover from its timer after a later clear, while the core cursor is still locked.
      // Only a hover in a new move shows that core publishes a clear for the next leave.
      if (plot || hovered !== leavePlot) {
        endOnLeave();
      }
      const followed = corePointer?.plot === hovered ? corePointer : undefined;
      const point = { time, panelRelY: followed?.panelRelY ?? panelRelY };
      source = { origin: event.origin, plot: hovered, point };
      handlers.hover(point, sync);
    }
  });

  // A clear ends only the hover of its panel, because `EventBusPlugin` throttles the clear: the clear of the last panel
  // can come after the first hover of the next panel. Each clear ends a `uplot` hover only when it is no longer real.
  const clears = eventBus.getStream(DataHoverClearEvent).subscribe((event) => {
    if (isOwn(event) || source == null) {
      return;
    }
    if (!isReal(source.plot != null, source.origin)) {
      end();
    } else if (event.origin === source.origin && !isSeriesClear(event)) {
      if (source.plot) {
        endOnLeave(plotUnderPointer());
      } else {
        end();
      }
    }
  });

  return {
    hover: (point) => {
      if (getSync() === DashboardCursorSync.Off) {
        return;
      }
      pending = point;
      frame ||= requestAnimationFrame(flush);
    },
    clear,
    replay,
    dispose: () => {
      clear();
      endOnLeave();
      window.removeEventListener('mousemove', followCorePointer, true);
      window.removeEventListener('click', keepClickedPlot, true);
      hovers.unsubscribe();
      clears.unsubscribe();
    },
  };
}
