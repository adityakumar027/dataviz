import { type LinkModel } from '@grafana/data';
import { debug, LOG_LEVELS } from 'development';
import { type ECElementEvent } from 'echarts/core';
import { type EChartsType } from 'lib/echarts/echarts';

import { isAnnotationGesture } from 'lib/echarts/annotationGestures';
import { ANNOTATION_MARKER_SERIES_ID } from 'lib/echarts/options/annotationMarkers';
import { isExemplarDiamond } from 'lib/echarts/options/exemplarMarkers';
import { findMark, readMarkId } from 'lib/echarts/liveMark';
import { flameGraphFrameId } from 'lib/echarts/options/flameGraph';
import { isInPlotArea, plotValueAtPixel } from 'lib/echarts/plotArea';
import { isEmptyTooltipModel } from 'lib/echarts/tooltip/model';
import { findHoveredPoint } from 'lib/echarts/tooltip/proximity';
import { treemapDrillDownNodeId } from 'lib/echarts/treemapDrillDown';
import {
  type EChartsTooltipTrigger,
  type TooltipModel,
  type TooltipSink,
  type TooltipSource,
} from 'lib/echarts/tooltip/types';
import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { openDataLink } from 'lib/grafana/dataLinks';
import { LEGEND_MARKER_ATTR, TOOLTIP_MARKER_ATTR } from './constants';
import { resolveOneClickLink } from './EChartsTooltip';
import {
  type EChartsTooltipController,
  type EChartsTooltipOptions,
  type EChartsTooltipState,
  type TooltipAnchor,
} from './types';

import { revealEdgeLabelsFor } from 'lib/echarts/extensions/reveal';
/**
 * A chart item addressed for highlight/pin: the series, the row within it, and —
 * for graph-like series (graph / sankey / chord) — which of the series' two data
 * tables that row belongs to. See {@link EChartsTooltipState.pinnedItem}.
 */
type TooltipTarget = NonNullable<EChartsTooltipState['pinnedItem']>;

/** Whether two targets address the same chart item (either may be absent). */
const isSameTarget = (a: TooltipTarget | null, b: TooltipTarget | null): boolean =>
  a?.seriesIndex === b?.seriesIndex && a?.dataIndex === b?.dataIndex && a?.dataType === b?.dataType;

/**
 * Whether a target addresses a graph-like series' *edge* table rather than its
 * nodes. Edges are the case `showTip` cannot reach; see {@link replayTip}.
 */
const isEdgeTarget = (target: TooltipTarget | null): boolean => target?.dataType === 'edge';

/** Whether a chart event comes from the annotation markers (lib/echarts/options/annotationMarkers.ts). */
const isAnnotationMarker = (params?: ECElementEvent): boolean => params?.seriesId === ANNOTATION_MARKER_SERIES_ID;

/** Whether a chart event comes from an annotation marker or a cartesian exemplar diamond. */
const isEnterableMarker = (params?: ECElementEvent): boolean =>
  isAnnotationMarker(params) || isExemplarDiamond(params?.event?.target);

const isDrillDown = (params: ECElementEvent): boolean =>
  treemapDrillDownNodeId(params) !== undefined || flameGraphFrameId(params) !== undefined;

/**
 * The box of the hovered marker element in window coordinates: its zrender bounding rect in the
 * global transform of the element, moved by the chart container.
 * https://ecomfe.github.io/zrender-doc/public/api.html#zrenderelement
 */
function markerAnchor(params: ECElementEvent, container: HTMLElement | null): TooltipAnchor | null {
  const hovered = params.event?.target;
  // A diamond is a group: the hit box and the drawn polygon. The tooltip sits under the group, as core.
  const element = isExemplarDiamond(hovered) && hovered?.parent != null ? hovered.parent : hovered;
  if (element == null || container == null) {
    return null;
  }
  const rect = element.getBoundingRect().clone();
  if (element.transform) {
    rect.applyTransform(element.transform);
  }
  const origin = container.getBoundingClientRect();
  return { x: origin.left + rect.x, y: origin.top + rect.y, width: rect.width, height: rect.height };
}

/**
 * How long (ms) an item-triggered tooltip lingers after the cursor leaves its
 * element before hiding. A short grace period prevents a flicker-to-hidden when
 * the cursor crosses the gap between two adjacent items (the next item's hover
 * cancels the pending hide). Mirrors core Grafana's ~100ms un-render defer in
 * `TooltipPlugin2`.
 */
const HIDE_DELAY_MS = 120;

/**
 * The nothing-hovered state: no content, no position, not visible, not pinned.
 * Both the hook's initial state and the shape every hide path patches back
 * toward.
 */
const HIDDEN: EChartsTooltipState = {
  model: null,
  position: null,
  anchor: null,
  visible: false,
  pinned: false,
  pinnedItem: null,
  activeSeriesIndex: null,
};

/**
 * Replay a point into ECharts as a `showTip`, so the (silent) tooltip formatter
 * re-runs and the sink receives that item's model. The pin path needs this to
 * rebuild content for a newly clicked item — proximity especially, where the
 * click often lands on empty grid rather than on an element.
 *
 * Not every coordinate system can service it. ECharts resolves an
 * index-addressed `showTip` through `findPointFromSeries`, which calls
 * `coordSys.dataToPoint(values)` with one argument, while
 * `Parallel.prototype.dataToPoint(value, dim)` also requires the dimension and
 * throws on `undefined`. (Radar escapes this by defining `getTooltipPosition`,
 * which is checked first; parallel defines neither.)
 *
 * Swallowing that leaves the pin itself intact: the hover that preceded the
 * click already put the clicked item's model in state, so the tooltip pins with
 * the right content and its data-link footer renders. Only re-pinning straight
 * from one line to another is affected — the outside-click dismiss clears the
 * model first, and with no replay to refill it that click lands unpinned. Moving
 * the cursor re-hovers and the next click pins.
 *
 * The positional form (`showTip` with x/y) is deliberately *not* used as a
 * fallback: it is a no-op for parallel. ECharts routes it through
 * `updateAxisPointer` and an axis-tooltip lookup that a parallel coordinate
 * system has nothing to answer with, so it emits nothing even when
 * `findHover` lands squarely on the polyline (verified against a live chart).
 *
 * **It also cannot address an edge.** A graph-like series (graph / sankey /
 * chord) exposes two data tables, and `dataType` picks between them — but
 * `showTip` never forwards it: `findPointFromSeries` calls `seriesModel.getData()`
 * with no argument, so it always resolves the *node* at `dataIndex` and hands
 * that element to `_showSeriesItemTooltip`. Replaying a clicked edge therefore
 * silently produces an unrelated node's tooltip. `pinWith` skips the replay for
 * edges and reuses the model the hover already produced instead.
 * (`highlight`/`downplay` do honour `payload.dataType`, so those are passed it.)
 */
/**
 * The names of the data series the option carries now, which is what a legend click changes. A cartesian series
 * carries no id in the option, so a name is the identity the option can actually give; the plugin's own series for
 * annotations, exemplars and fills carry an id of `__` and are left out, since a redraw that adds or drops one of
 * those says nothing about what the legend shows.
 */
function dataSeriesNames(chart: EChartsType): string[] {
  const series = optionSeries(chart);
  const names: string[] = [];
  for (const option of series) {
    const id = property(option, 'id');
    if (typeof id === 'string' && id.startsWith('__')) {
      continue;
    }
    names.push(String(property(option, 'name') ?? ''));
  }
  return names;
}

/** The series the option carries, as far as they can be read back. */
function optionSeries(chart: EChartsType): unknown[] {
  try {
    const series: unknown = chart.getOption()?.series;
    return Array.isArray(series) ? series : [];
  } catch {
    // A disposed instance, or an option that is not built yet.
    return [];
  }
}

/** A property of one series of the option, which ECharts types as `any`. */
function property(option: unknown, key: string): unknown {
  if (typeof option !== 'object' || option === null || !(key in option)) {
    return undefined;
  }
  const record: Record<string, unknown> = { ...option };
  return record[key];
}

/** The name of the series at an option index, or null when that index holds none. */
function seriesNameAt(chart: EChartsType, seriesIndex: number | undefined): string | null {
  if (seriesIndex == null) {
    return null;
  }
  const name = property(optionSeries(chart)[seriesIndex], 'name');
  return typeof name === 'string' ? name : null;
}

function sameNames(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((name, index) => name === b[index]);
}

function replayTip(chart: EChartsType, target: TooltipTarget) {
  try {
    chart.dispatchAction({ type: 'showTip', seriesIndex: target.seriesIndex, dataIndex: target.dataIndex });
  } catch (e) {
    // Coordinate system can't resolve a bare (seriesIndex, dataIndex); see above.
    // Parallel chart throws this when pinning a tooltip when one is already pinned
    debug('Coordinate system cannot resolve', LOG_LEVELS.warn, {
      seriesIndex: target.seriesIndex,
      dataIndex: target.dataIndex,
      e,
    });
  }
}

/**
 * rAF (requestAnimationFrame) state.
 * State written at mouse-move frequency but rendered at most once per animation
 * frame. `latestRef` is the live truth the event handlers read and patch through
 * `update`; `state` is what React renders, set from a coalesced frame so a burst
 * of moves costs one render.
 */
function useRafState<T>(initial: T) {
  const [state, setState] = useState<T>(initial);
  const latestRef = useRef<T>(initial);
  // A boolean gate (not the frame id) so a coalesced flush is tracked correctly
  // even if `requestAnimationFrame` runs its callback synchronously; the id is
  // kept only so it can be cancelled on unmount.
  const flushScheduledRef = useRef(false);
  const rafIdRef = useRef<number | null>(null);

  const update = useCallback((patch: Partial<T>) => {
    latestRef.current = { ...latestRef.current, ...patch };
    if (flushScheduledRef.current) {
      return;
    }
    flushScheduledRef.current = true;
    rafIdRef.current = requestAnimationFrame(() => {
      flushScheduledRef.current = false;
      rafIdRef.current = null;
      setState(latestRef.current);
    });
  }, []);

  // Cancelling the pending frame belongs to this hook, not to whichever effect
  // happens to schedule one: an effect that early-returns (as the chart effect
  // does while `chart` is null) would never run its cleanup, leaking a frame
  // scheduled before the chart existed.
  useEffect(
    () => () => {
      if (rafIdRef.current != null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      flushScheduledRef.current = false;
    },
    []
  );

  return { state, latestRef, update };
}

/**
 * While pinned, dismiss on a click outside the tooltip, on Escape, or when the
 * chart scrolls away underneath it. Clicks inside the tooltip (data links,
 * ad-hoc filter buttons) are ignored so the pinned tooltip stays interactive.
 */
/** Whether a press landed in the legend of this panel, which changes series visibility instead of dismissing. */
function isOwnLegendPress(target: Element, legendMarkerId: string | undefined): boolean {
  const marker = target.closest(`[${LEGEND_MARKER_ATTR}]`);
  if (marker == null) {
    return false;
  }
  // Without an id there is nothing to compare against, so any marked legend counts.
  return legendMarkerId == null || marker.getAttribute(LEGEND_MARKER_ATTR) === legendMarkerId;
}

function usePinnedDismiss(
  pinned: boolean,
  dismiss: () => void,
  containerRef: RefObject<HTMLElement | null>,
  legendMarkerId?: string
) {
  useEffect(() => {
    if (!pinned) {
      return;
    }
    const onDocMouseDown = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest(`[${TOOLTIP_MARKER_ATTR}]`)) {
        return;
      }
      // A legend click changes which series are visible, not where the cursor is, so it keeps the pin. The panel
      // legend is DOM (`VizLegend`), not the ECharts one, so the press target is the only thing that can say so.
      if (target instanceof Element && isOwnLegendPress(target, legendMarkerId)) {
        return;
      }
      dismiss();
    };
    // A touch has no compatibility `mousedown` (the touch gestures cancel it), so a touch outside also dismisses.
    // A touch on the chart itself moves the pin (`useTouchGestures`).
    const onDocTouchStart = (event: TouchEvent) => {
      const target = event.target;
      if (target instanceof Node && containerRef.current?.contains(target)) {
        return;
      }
      if (target instanceof Element && target.closest(`[${TOOLTIP_MARKER_ATTR}]`)) {
        return;
      }
      if (target instanceof Element && isOwnLegendPress(target, legendMarkerId)) {
        return;
      }
      dismiss();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        dismiss();
      }
    };
    // A pinned tooltip is positioned in viewport coordinates, so once the chart
    // scrolls it no longer points at the datapoint it describes. Only scrolls of
    // an *ancestor* of the chart move it: this deliberately ignores scrolling
    // within the tooltip's own content, which stays open (mirrors core's
    // `e.target.contains(plot.root)` test).
    const onScroll = (event: Event) => {
      const target = event.target;
      const container = containerRef.current;
      if (container != null && target instanceof Node && target.contains(container)) {
        dismiss();
      }
    };
    // Capture phase so an outside press dismisses before other handlers act on
    // it, and so scrolls of nested containers (which do not bubble) are seen.
    document.addEventListener('mousedown', onDocMouseDown, true);
    document.addEventListener('touchstart', onDocTouchStart, true);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown, true);
      document.removeEventListener('touchstart', onDocTouchStart, true);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [pinned, dismiss, containerRef, legendMarkerId]);
}

/**
 * Bridges ECharts hover into React tooltip state. ECharts' (invisible) tooltip
 * `formatter` pushes the hovered {@link TooltipModel} through {@link
 * EChartsTooltipController.sink}; this hook tracks the cursor (via ZRender mouse
 * events) and show/hide/pin, and exposes the state the `EChartsTooltip` overlay
 * renders. It imports nothing from `@grafana/ui` — presentation lives in the
 * overlay component — keeping the ECharts↔React bridge small.
 *
 * Show/hide model:
 * - `sink` → show (and update content); cancels any pending hide.
 * - ZRender `mousemove` → track cursor position, and in proximity mode resolve
 *   which point is hovered (see below).
 * - `mouseout` → hide after {@link HIDE_DELAY_MS}, but only for item-triggered
 *   tooltips; axis ("All") tooltips persist across the whole grid and hide only
 *   on `globalout`. Skipped entirely in proximity mode, where `mousemove` owns
 *   show *and* hide.
 * - ZRender `globalout` (cursor leaves the canvas) → hide immediately.
 * - The tooltip of an annotation marker, and of a cartesian exemplar, hides after {@link HIDE_DELAY_MS} in each
 *   case, and `hold` keeps it open while the pointer is on it, so the user can use it without a pin, as core.
 * A pinned tooltip ignores all hover updates until dismissed.
 *
 * Proximity mode: when {@link EChartsTooltipOptions.series} is supplied, hover
 * is resolved by {@link findHoveredPoint} instead of ECharts' hit-testing, so
 * the tooltip appears when the cursor is merely *near* a series — core Grafana's
 * behaviour — rather than only when it is on a symbol or the line stroke. The
 * resolved point is replayed into ECharts as a `showTip` action, which runs the
 * usual `tooltip.formatter` and so reaches this hook's `sink` through exactly
 * the same path as a native hover.
 */
export function useEChartsTooltip(
  chart: EChartsType | null,
  containerRef: RefObject<HTMLElement | null>,
  { series, hoverProximity, noPinAt, pointerTooltip, legendMarkerId }: EChartsTooltipOptions = {}
): EChartsTooltipController {
  const { state, latestRef, update: patchState } = useRafState<EChartsTooltipState>(HIDDEN);

  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const triggerRef = useRef<EChartsTooltipTrigger>(undefined);

  // Proximity inputs are read through a ref so a new `series` array identity (a
  // fresh one is built on every data change) doesn't re-bind the ZRender
  // listeners below.
  const proximityRef = useRef({ series, hoverProximity, noPinAt });
  useEffect(() => {
    proximityRef.current = { series, hoverProximity, noPinAt };
  }, [series, hoverProximity, noPinAt]);

  const pointerTooltipRef = useRef(pointerTooltip);
  useEffect(() => {
    pointerTooltipRef.current = pointerTooltip;
  }, [pointerTooltip]);

  // The point last replayed into ECharts, so an unchanged hover doesn't
  // re-dispatch. `showTip` re-runs the formatter every time it is called, which
  // would otherwise push an identical model on every mouse move.
  const lastHitRef = useRef<TooltipTarget | null>(null);

  // The most recent model the (invisible) ECharts formatter produced, kept even
  // while pinned. Re-pinning onto an item that `showTip` cannot address — an edge
  // of a graph-like series — restores content from here instead. See `pinWith`.
  const liveModelRef = useRef<TooltipModel | null>(null);

  // The series the pin shows, by the name the option carries, recorded whenever its item is known: a legend click
  // can drop that series and a name says so. See the resume path of `suspendEmphasis`.
  const pinnedSeriesNameRef = useRef<string | null>(null);
  // The row the pin sits on. An axis pin aggregates every visible series there, so it can be replayed even when the
  // mark it was anchored to has gone.
  const pinnedDataIndexRef = useRef<number | null>(null);
  // `suspendEmphasis` is built before these exist and reads them when the draw resumes.
  const dismissRef = useRef<() => void>(() => {});
  const refreshPinnedRef = useRef<(whenUnchanged: 'dismiss' | 'keep') => void>(() => {});

  // New data invalidates the cached indices — the same `dataIndex` now points at
  // a different point, so the dedupe above must not suppress the next dispatch.
  // The last hit stays, so the next dispatch also ends the emphasis of its line.
  const isStaleHitRef = useRef(false);
  useEffect(() => {
    isStaleHitRef.current = true;
  }, [series]);

  // The live cursor and proximity hit, tracked on every move *including while
  // pinned*. A pinned tooltip freezes what it renders, but clicking another
  // point has to re-pin onto that point — which needs where the cursor actually
  // is now, not where the frozen pin sits.
  const livePositionRef = useRef<EChartsTooltipState['position']>(null);
  // The same cursor in the canvas' own coordinates, which is what chart pixel
  // conversions take. Kept beside the window position because the overlay needs
  // one and a tooltip formatter needs the other.
  const liveOffsetRef = useRef<{ x: number; y: number } | null>(null);
  // Whether a new option shows the pointer tooltip again at `liveOffsetRef`. Each pointer move sets it. A dismiss and a
  // touch pin clear it, and keep the offset: a click on a pinned chart dismisses on `mousedown`, then pins at the offset.
  const hoverActiveRef = useRef(false);
  // The box of the hovered annotation marker, also while pinned, so a click can re-pin onto it.
  const liveAnchorRef = useRef<TooltipAnchor | null>(null);
  const liveHitRef = useRef<TooltipTarget | null>(null);
  const liveSourceRef = useRef<TooltipSource | undefined>(undefined);
  // Whether the pointer is on an exemplar marker. The marker is in the plot, and ECharts gives its tooltip.
  const onExemplarRef = useRef(false);
  // Whether a click on the hovered mark drills down instead of pinning.
  const drillDownHoverRef = useRef(false);

  const update = useCallback(
    (patch: Partial<EChartsTooltipState>) => {
      const next = { ...latestRef.current, ...patch };
      patchState({ ...patch, oneClick: drillDownHoverRef.current ? undefined : resolveOneClickLink(next) });
    },
    [latestRef, patchState]
  );

  // The pin function of the bound listeners, for `pinAt`.
  const pinWithRef = useRef<((item: EChartsTooltipState['pinnedItem']) => void) | null>(null);
  const showPointerTooltipRef = useRef<(() => void) | null>(null);

  // The mark the cursor is on right now (`null` for none), written by the hover handlers
  // and read once the whole event has been dispatched — see `settleFocus`.
  const hoveredRef = useRef<TooltipTarget | null>(null);

  const cancelHide = useCallback(() => {
    if (hideTimerRef.current != null) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleHide = useCallback(() => {
    // A pending hide keeps its time: a move across data elements does not delay the hide of a marker tooltip.
    if (hideTimerRef.current != null) {
      return;
    }
    hideTimerRef.current = setTimeout(() => {
      hideTimerRef.current = null;
      update({ visible: false });
    }, HIDE_DELAY_MS);
  }, [update]);

  /**
   * True while the tooltip shows an annotation, or a cartesian exemplar: the pointer can go onto that tooltip
   * (`hold`), as core. A heatmap exemplar tooltip stays at the cursor, so this is false for it.
   */
  const showsEnterableMarker = useCallback(() => {
    const current = latestRef.current;
    return current.visible && (current.model?.annotation != null || current.model?.exemplar?.enterable === true);
  }, [latestRef]);

  /** True while a cartesian exemplar tooltip is open and the pointer is not on the diamond. */
  const keepsCartesianExemplarTooltip = useCallback(
    () => latestRef.current.visible && latestRef.current.model?.exemplar?.enterable === true && !onExemplarRef.current,
    [latestRef]
  );

  // The pointer is on the tooltip (`held`), or left it. The tooltip of an annotation, and of a cartesian exemplar,
  // is under its marker and stays open while the pointer is on it, as core. A pinned tooltip stays.
  const hold = useCallback<EChartsTooltipController['hold']>(
    (held) => {
      if (held) {
        cancelHide();
      } else if (!latestRef.current.pinned) {
        scheduleHide();
      }
    },
    [cancelHide, latestRef, scheduleHide]
  );

  const getHoveredLink = useCallback(
    () => (hideTimerRef.current == null ? latestRef.current.oneClick?.link : undefined),
    [latestRef]
  );

  /**
   * Move the emphasised datapoint to `hit` (or clear it), returning whether it
   * actually changed so callers can skip redundant work.
   *
   * ECharts' `highlight` action applies the series' `emphasis` state to that
   * point, which enlarges the symbol in the series colour — and, for a dense
   * line whose symbols aren't rendered, creates one on the fly. That is the
   * marker core draws on the focused point. `downplay` reverts the previous one;
   * without it the emphasis would accumulate across every point hovered.
   *
   * `dataType` rides along because both actions honour it — ECharts' state
   * handler resolves `seriesModel.getData(payload.dataType)` — so a hovered edge
   * emphasises that edge rather than the node sharing its index.
   */
  const focusPoint = useCallback(
    (hit: TooltipTarget | null): boolean => {
      const previous = lastHitRef.current;
      const next =
        hit == null ? null : { seriesIndex: hit.seriesIndex, dataIndex: hit.dataIndex, dataType: hit.dataType };
      if (isSameTarget(previous, next) && (next == null || !isStaleHitRef.current)) {
        return false;
      }
      isStaleHitRef.current = false;
      lastHitRef.current = next;

      if (chart != null && !chart.isDisposed()) {
        if (previous != null) {
          chart.dispatchAction({ type: 'downplay', ...previous });
        }
        if (next != null) {
          chart.dispatchAction({ type: 'highlight', ...next });
        }
      }
      update({ activeSeriesIndex: next?.seriesIndex ?? null });
      return true;
    },
    [chart, update]
  );

  /**
   * End the emphasis of the hovered or pinned mark before a new option, and return the function that starts it again
   * after the draw. ECharts keeps on the series model that the other marks are dimmed, and `notMerge` replaces the
   * models. Without this, nothing can restore those marks when the pointer leaves or the pin closes.
   * https://github.com/apache/echarts/blob/master/src/util/states.ts
   */
  const suspendEmphasis = useCallback<EChartsTooltipController['suspendEmphasis']>(() => {
    const { pinned, pinnedItem } = latestRef.current;
    // Which data series the chart drew before this rebuild. A legend click changes that set; an ordinary data update
    // does not, and neither does a redraw that only adds or drops the plugin's own annotation or exemplar series.
    const seriesBefore = chart == null || chart.isDisposed() ? null : dataSeriesNames(chart);
    // A mark under the pointer wins over the nearest point, as in `settleFocus`.
    const mark = pinned ? pinnedItem : hoveredRef.current?.dataIndex != null ? hoveredRef.current : lastHitRef.current;
    const id = chart == null || chart.isDisposed() || mark == null ? undefined : readMarkId(chart, mark);
    if (chart == null || mark?.dataIndex == null || id == null) {
      return () => {};
    }
    const { dataIndex, dataType } = mark;
    chart.dispatchAction({ type: 'downplay', seriesIndex: mark.seriesIndex, dataIndex, dataType });
    return () => {
      const found = findMark(chart, id, dataIndex);
      const next = found && { ...found, dataType };
      if (next) {
        chart.dispatchAction({ type: 'highlight', ...next });
      }
      revealEdgeLabelsFor(chart.getZr(), next ?? null);
      if (pinned) {
        // A pin whose mark is gone has no item. Its old index can belong to another mark after the next refresh.
        if (!isSameTarget(next ?? null, mark)) {
          update({ pinnedItem: next ?? null });
        }
        // The panel legend is DOM: a click writes field config and the chart is rebuilt without the hidden series,
        // which emits no `legendselectchanged`. Now that the item has been found again by series id, the pin either
        // goes, because the series it shows is the one that went, or refreshes its rows against the series the chart
        // draws now.
        const seriesAfter = seriesBefore == null ? null : dataSeriesNames(chart);
        if (seriesBefore != null && seriesAfter != null && !sameNames(seriesBefore, seriesAfter)) {
          const pinnedSeries = pinnedSeriesNameRef.current;
          // An item pin shows one series, so it goes when that series is no longer drawn. An axis pin shows every
          // visible series at that point, so it stays and drops the row the chart no longer draws.
          if (triggerRef.current === 'axis' || pinnedSeries == null || seriesAfter.includes(pinnedSeries)) {
            refreshPinnedRef.current('keep');
          } else {
            dismissRef.current();
          }
        }
        return;
      }
      // The action owns this emphasis, so a `mouseout` does not end it. `focusPoint` ends the emphasis of the last hit.
      lastHitRef.current = next ?? null;
      if (hoveredRef.current != null) {
        hoveredRef.current = next ?? null;
      }
    };
  }, [chart, latestRef, update]);

  /**
   * The entry point ECharts' invisible `tooltip.formatter` calls with the hovered
   * content: adopts the model and shows the tooltip, cancelling any pending hide.
   * Ignored while pinned, so a hover elsewhere cannot overwrite frozen content.
   */
  const sink = useCallback<TooltipSink>(
    (model) => {
      // Recorded before the pinned check: ECharts keeps hit-testing and running
      // its formatter while the React tooltip is frozen, so this stays the
      // last-hovered item's content — which is what `pinWith` re-pins from when
      // the click lands on an item `showTip` cannot replay.
      liveModelRef.current = model;
      if (latestRef.current.pinned) {
        return;
      }
      cancelHide();
      update({ model, visible: true, synced: false });
    },
    [cancelHide, latestRef, update]
  );

  const showSynced = useCallback<EChartsTooltipController['showSynced']>(
    (model, position) => {
      if (latestRef.current.pinned) {
        return;
      }
      cancelHide();
      update({ model, position, anchor: null, visible: true, synced: true, activeSeriesIndex: null });
    },
    [cancelHide, latestRef, update]
  );

  const hideSynced = useCallback(() => {
    if (latestRef.current.synced) {
      update({ visible: false, synced: false });
    }
  }, [latestRef, update]);

  /**
   * Records whether the panel's tooltip is item- or axis-triggered, which the
   * hover handlers below branch on. Pushed in by `useChartOption` after each
   * option rebuild, since ECharts exposes no accessor for the resolved trigger.
   */
  const reportTrigger = useCallback((trigger: EChartsTooltipTrigger) => {
    triggerRef.current = trigger;
    if (hoverActiveRef.current) {
      showPointerTooltipRef.current?.();
    }
  }, []);

  const dismiss = useCallback(() => {
    cancelHide();
    hoverActiveRef.current = false;
    // Read before `focusPoint` clears it, so the pin's own downplay below can tell whether
    // this already covered it.
    const focused = lastHitRef.current;
    // Drop the emphasis and forget the replayed point, so the next move over the
    // same datapoint re-shows the tooltip instead of being deduped away.
    focusPoint(null);
    const { pinnedItem } = latestRef.current;
    if (chart != null && !chart.isDisposed()) {
      /**
       * The **pin's own** emphasis, which `focusPoint` above does not always own: a pin made
       * by the ZRender canvas click never went through it, because ECharts reports no element
       * for that click, so `pinWith` has nothing to focus and `settleFocus` re-asserts the
       * highlight straight from `pinnedItem` instead. Without this the pin's adjacency fade
       * outlives it — a later hover only *moves* a blur, so nothing else ends one.
       *
       * Skipped when `focusPoint` already downplayed this mark, which is the other pin path.
       */
      if (pinnedItem?.seriesIndex != null && !isSameTarget(pinnedItem, focused)) {
        chart.dispatchAction({
          type: 'downplay',
          seriesIndex: pinnedItem.seriesIndex,
          dataIndex: pinnedItem.dataIndex,
          dataType: pinnedItem.dataType,
        });
      }
      // Nothing is focused now, so a hidden edge value revealed by the pin goes back — the
      // hover handlers own this the rest of the time, but a dismiss can arrive (Escape, an
      // outside click) with no chart event behind it.
      revealEdgeLabelsFor(chart.getZr(), null);
    }
    pinnedSeriesNameRef.current = null;
    pinnedDataIndexRef.current = null;
    update({
      pinned: false,
      pinnedItem: null,
      visible: false,
      model: null,
      anchor: null,
      itemSource: liveSourceRef.current,
    });
  }, [cancelHide, chart, focusPoint, latestRef, update]);

  /**
   * Re-run the formatter for the pinned point, so its rows follow the series the chart draws now. A legend click that
   * comes from the panel legend removes the series from the option instead of emitting `legendselectchanged`, and a
   * `showTip` for a series that is gone shows nothing, which closes the pin rather than freezing rows the chart has
   * dropped.
   */
  const refreshPinned = useCallback(
    (whenUnchanged: 'dismiss' | 'keep') => {
      const { pinned, pinnedItem } = latestRef.current;
      if (!pinned || chart == null || chart.isDisposed()) {
        return;
      }
      // An axis pin aggregates every visible series at its row, so when the mark it was anchored to has gone it is
      // still replayable from the row itself.
      const target =
        pinnedItem ??
        (triggerRef.current === 'axis' && pinnedDataIndexRef.current != null
          ? { seriesIndex: 0, dataIndex: pinnedDataIndexRef.current }
          : null);
      if (target == null) {
        return;
      }
      const before = liveModelRef.current;
      replayTip(chart, target);
      const refreshed = liveModelRef.current;
      // `showTip` does not always run the formatter, and a hover can replace the model between the two reads, so only
      // a model this replay produced counts as something to show.
      if (refreshed == null || isEmptyTooltipModel(refreshed)) {
        dismiss();
        return;
      }
      if (refreshed === before) {
        // An ECharts-drawn legend says the selection changed, so an unchanged model means there is nothing to show.
        // A rebuild is not so certain: an axis tooltip can keep the same rows, so the pin stays where it is.
        if (whenUnchanged === 'dismiss') {
          dismiss();
        }
        return;
      }
      update({ model: refreshed, visible: true });
    },
    [chart, dismiss, latestRef, update]
  );

  // `suspendEmphasis` runs before both of these exist, so it reaches them through refs when a draw resumes.
  useEffect(() => {
    dismissRef.current = dismiss;
    refreshPinnedRef.current = refreshPinned;
  }, [dismiss, refreshPinned]);

  useEffect(() => {
    if (!chart) {
      return;
    }
    const zr = chart.getZr();

    /**
     * Move the emphasis from `previous` to `next`, either of which may be nothing.
     *
     * Both actions matter. `highlight` alone usually strips the emphasis from wherever it
     * was — `blurSeries` traverses the whole series group and resets every element's state
     * before un-blurring the new focus set — but it returns early for a series that sets no
     * `emphasis.focus`, and there is nothing to highlight at all when `next` is nothing. So
     * the outgoing mark is downplayed explicitly, which covers both. Re-lighting the mark
     * that already has it is skipped rather than special-cased away, since a downplay of the
     * incoming mark would drop the very emphasis being asserted.
     */
    const applyFocus = (next: TooltipTarget | null, previous: TooltipTarget | null) => {
      if (chart.isDisposed()) {
        return;
      }
      if (previous?.seriesIndex != null && !isSameTarget(previous, next)) {
        chart.dispatchAction({
          type: 'downplay',
          seriesIndex: previous.seriesIndex,
          dataIndex: previous.dataIndex,
          dataType: previous.dataType,
        });
      }
      if (next?.seriesIndex != null) {
        chart.dispatchAction({
          type: 'highlight',
          seriesIndex: next.seriesIndex,
          dataIndex: next.dataIndex,
          dataType: next.dataType,
        });
      }
    };

    /**
     * Put the emphasis back on the pinned mark, because **the cursor keeps taking it away**.
     * A pinned tooltip freezes its content and position, and its emphasis is part of what it
     * froze: the panel must not show one node's tooltip beside another node's neighbourhood.
     * Measured on a pinned four-node graph, hovering a non-neighbour reproduced the
     * *unpinned* hover state exactly while the tooltip still named the pinned node.
     *
     * Two ECharts behaviours fight this, both in `echarts/lib/util/states.js` and both
     * reached from `bindMouseEvent`'s ZRender listeners rather than from any action, so
     * neither is visible to this hook's state:
     *
     * - **`mouseout` erases the fade.** `handleGlobalMouseOutForHighDown` opens with an
     *   unconditional `allLeaveBlur(api)`. It has no notion of a highlight that came from
     *   `dispatchAction` rather than from the cursor, so leaving *any* element clears it.
     * - **`mouseover` moves the fade.** `handleGlobalMouseOverForHighDown` calls
     *   `blurSeries(hovered…)` and emphasises the hovered element.
     *
     * Unpinned, both of those are simply the hover behaviour, and nothing here competes with
     * them: a fade that follows the cursor is what a cursor is for.
     *
     * **Deferred to a microtask, which is the fix for the flicker rather than a detail of
     * it.** This has to land after ECharts' handler, and it used to wait a frame to be sure
     * of that — but ZRender paints on a frame too, and it gets there first, so every
     * corrected hover was drawn wrong once before it was drawn right. A microtask runs after
     * every handler of the same DOM event (ECharts binds `bindMouseEvent` at init and the
     * instance-level listeners this hook uses before it, so its handler has certainly run)
     * and still before the frame, so the wrong state is never painted. It also coalesces the
     * pair of events a move between two marks emits — `mouseout` of the old and `mouseover`
     * of the new, dispatched together — into the single question "what is hovered now".
     */
    let settleScheduled = false;
    const scheduleSettle = () => {
      if (settleScheduled) {
        return;
      }
      settleScheduled = true;
      queueMicrotask(() => {
        settleScheduled = false;
        if (chart.isDisposed()) {
          return;
        }
        settleFocus();
      });
    };

    const settleFocus = () => {
      // A graph's hidden edge values belong to whichever mark is focused, and this is the one
      // place that knows both halves of that — the cursor, and a pin that outranks it. A
      // no-op for every chart with no hidden edge values, which is most of them. A hovered
      // legend row replaces these values until its hover ends (`revealEdgeLabelsForLegend`).
      revealEdgeLabelsFor(zr, latestRef.current.pinned ? latestRef.current.pinnedItem : hoveredRef.current);
      const { pinned, pinnedItem } = latestRef.current;
      const hovered = hoveredRef.current;
      if (!pinned && !inProximityMode() && hovered != null && lastHitRef.current != null) {
        // An action owns the emphasis of the last hit (`suspendEmphasis`), so the emphasis of ECharts does not replace it.
        focusPoint(hovered);
      }
      // ECharts ends the emphasis of a line when the cursor leaves the stroke, but the tooltip still shows the nearest
      // point of the line. A point under the cursor wins over it.
      const isOnOtherPoint = hovered?.dataIndex != null && !isSameTarget(hovered, lastHitRef.current);
      const focused = isOnOtherPoint ? null : lastHitRef.current;
      if (!pinned && focused == null) {
        // Nobody is competing with the cursor, so ECharts' own hover emphasis is the
        // behaviour — and the only behaviour, since nothing was dispatched to contradict it.
        return;
      }
      // The pin owns the emphasis for as long as it lasts, so whatever the cursor just took
      // goes straight back. So does the proximity-focused point, when the cursor is on no other point.
      applyFocus(pinned ? pinnedItem : focused, hovered);
    };

    const showPointerTooltip = () => {
      const resolve = pointerTooltipRef.current;
      const offset = liveOffsetRef.current;
      if (resolve == null || offset == null || onExemplarRef.current || latestRef.current.pinned) {
        return;
      }
      const value = plotValueAtPixel(chart, offset.x, offset.y);
      // https://echarts.apache.org/en/api.html#echartsInstance.convertToPixel
      const xToPixel = (x: number) => Number(chart.convertToPixel({ xAxisIndex: 0 }, x));
      const model = value ? resolve(value[0], value[1], xToPixel) : null;
      // The pointer can be on its way from a cartesian exemplar to its tooltip, also over a line of the plot.
      if (keepsCartesianExemplarTooltip()) {
        scheduleHide();
        return;
      }
      // The pointer can be on its way from a marker to the tooltip of its annotation.
      if (model == null && showsEnterableMarker()) {
        scheduleHide();
        return;
      }
      cancelHide();
      if (model == null || isEmptyTooltipModel(model)) {
        update({ visible: false });
        return;
      }
      update({ model, visible: true, synced: false });
    };

    // The mark under the pointer in the last move. The chart `mousemove` comes after the ZRender `mousemove`.
    let movedItem: ECElementEvent | null = null;

    /**
     * End the hover of a mark whose `mouseout` did not come: a new option replaced its element, or a resize made ZRender
     * forget it (`Handler.resize`). It runs after all handlers of a move, as `settleFocus`.
     */
    const checkHovered = () => {
      if (chart.isDisposed() || hoveredRef.current == null || isSameTarget(hoveredRef.current, movedItem)) {
        return;
      }
      onMouseOut();
      // ZRender sends no `mouseover` for an element that stays under the pointer and has a new index.
      if (movedItem != null) {
        onMouseOver(movedItem);
      }
    };

    /**
     * ZRender `mousemove`: tracks the cursor in window coordinates so the overlay
     * can follow it, and in proximity mode also resolves the nearest point and
     * replays it into ECharts — making this handler the owner of show, hide and
     * emphasis for proximity charts.
     */
    const onMove = (event: { offsetX: number; offsetY: number; target?: { name?: string } }) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) {
        return;
      }
      const position = { x: rect.left + event.offsetX, y: rect.top + event.offsetY };
      livePositionRef.current = position;
      liveOffsetRef.current = { x: event.offsetX, y: event.offsetY };
      hoverActiveRef.current = true;
      onExemplarRef.current = isExemplarDiamond(event.target);

      movedItem = null;
      if (hoveredRef.current != null) {
        queueMicrotask(checkHovered);
      }

      const { series: seriesPoints, hoverProximity: proximity } = proximityRef.current;
      // ZRender offsets are already relative to the canvas, which is the
      // coordinate space the chart's pixel conversions use. An exemplar marker comes before
      // the point of a line near it, as in core, where the marker is an element over the plot.
      const hit =
        seriesPoints != null && seriesPoints.length > 0 && !onExemplarRef.current
          ? findHoveredPoint(chart, { x: event.offsetX, y: event.offsetY }, seriesPoints, {
              hoverProximity: proximity,
            })
          : null;
      // Only the index pair: `pinnedItem` is built from this, and the proximity
      // `distance` is an internal detail that has no business in tooltip state.
      liveHitRef.current = hit == null ? null : { seriesIndex: hit.seriesIndex, dataIndex: hit.dataIndex };

      // Pinned: content, position and the active point all stay frozen. Only the
      // live refs above keep tracking, so a click can re-pin onto a new point.
      if (latestRef.current.pinned) {
        return;
      }

      update({ position });

      showPointerTooltip();

      if (seriesPoints == null || seriesPoints.length === 0) {
        // Not a proximity-capable chart; ECharts' own hit-testing drives `sink`.
        return;
      }

      // Axis-triggered ("All") tooltips list every series and are shown/hidden by
      // ECharts itself across the whole grid, so proximity must not drive
      // visibility here — core keeps the All tooltip up even with no series in
      // the focus band. It only decides which row is emphasised.
      const axisTriggered = triggerRef.current === 'axis';

      if (hit == null) {
        focusPoint(null);
        // No point is hit on an exemplar marker, or on an annotation marker (it is under the
        // plot). Its item tooltip still shows: ECharts runs it after this handler (this hook binds before the first
        // `setOption`), so its `sink` comes after the hide below.
        if (axisTriggered) {
          return;
        }
        // The pointer can be on its way from a marker to the tooltip of its annotation, or of a cartesian
        // exemplar, so that tooltip hides after the delay.
        if (showsEnterableMarker()) {
          scheduleHide();
          return;
        }
        // Nothing within the focus band. Core shows no Single tooltip here, and
        // hiding immediately (rather than after HIDE_DELAY_MS) is right because
        // the cursor is still inside the plot — there is no gap to bridge.
        cancelHide();
        update({ visible: false });
        return;
      }

      // The pointer can be on its way from a cartesian exemplar to its tooltip, also over a line of the plot.
      if (keepsCartesianExemplarTooltip()) {
        scheduleHide();
        return;
      }

      const changed = focusPoint(hit);
      if (axisTriggered || !changed) {
        // Either ECharts owns the content, or the same point is still hovered
        // and the position update above is all that's needed.
        return;
      }
      // Runs `tooltip.formatter` synchronously, so `sink` fires before this
      // returns and shows the tooltip.
      chart.dispatchAction({ type: 'showTip', seriesIndex: hit.seriesIndex, dataIndex: hit.dataIndex });
    };

    /**
     * ZRender `globalout` (the cursor left the canvas entirely): hides at once,
     * with no grace period, since there is no adjacent element the cursor could be
     * crossing toward. The only hide path for axis ("All") tooltips.
     */
    const onGlobalOut = () => {
      hoveredRef.current = null;
      liveOffsetRef.current = null;
      if (latestRef.current.pinned) {
        // Leaving the canvas is a `mouseout` of whatever element the cursor was on,
        // so the pinned emphasis has just been cleared here too.
        scheduleSettle();
        return;
      }
      focusPoint(null);
      // The tooltip of an annotation, and of a cartesian exemplar, is over the canvas, so a move onto it also
      // leaves the canvas. It hides after the delay, and `hold` cancels the hide when the pointer is on the tooltip.
      if (showsEnterableMarker()) {
        scheduleHide();
        return;
      }
      cancelHide();
      update({ visible: false });
    };

    /**
     * Whether this chart resolves hover by proximity rather than by ECharts'
     * element hit-testing — read live from the ref, because `series` arrives after
     * the listeners below are bound and changes on every data update.
     */
    const inProximityMode = () => {
      const { series: seriesPoints } = proximityRef.current;
      return seriesPoints != null && seriesPoints.length > 0;
    };

    /**
     * Chart `mouseout` (the cursor left a series element): schedules the deferred
     * hide for item-triggered tooltips. A no-op for axis tooltips and in proximity
     * mode, where `globalout` and `onMove` respectively own hiding instead.
     */
    const onMouseOut = (params?: ECElementEvent) => {
      drillDownHoverRef.current = false;
      // Nothing is hovered *yet*; a move onto an adjacent mark reports its `mouseover`
      // in this same dispatch, and `settleFocus` reads the ref once both have run.
      hoveredRef.current = null;
      liveSourceRef.current = undefined;
      scheduleSettle();
      if (isEnterableMarker(params)) {
        liveAnchorRef.current = null;
      }
      if (latestRef.current.pinned) {
        // The pin owns the emphasis, and ECharts has just cleared it — see `settleFocus`.
        // Everything below is hide behaviour, which a pinned tooltip has none of.
        return;
      }
      // A marker tooltip hides after the delay in each mode. A hover of a data point in
      // the same dispatch shows its own tooltip and cancels the hide.
      if (isEnterableMarker(params)) {
        scheduleHide();
        return;
      }
      // Without proximity, ECharts' own element hit-testing owns which item is
      // hovered (e.g. bars), so leaving an element clears the active row it drove.
      // It also ends the highlight of a click that opened no pin (see `pinWith`).
      if (!inProximityMode()) {
        focusPoint(null);
        update({ activeSeriesIndex: null, itemSource: undefined });
      }
      // Axis-triggered ("All") tooltips stay open across the whole grid; ECharts
      // fires `mouseout` when the cursor leaves each series element, which is not
      // a leave of the tooltip. Only `globalout` hides those.
      if (triggerRef.current === 'axis') {
        return;
      }
      // In proximity mode `mousemove` decides visibility on every move, so this
      // element-level leave says nothing useful — the cursor has left a symbol
      // but is very likely still within the focus band of the same line.
      if (inProximityMode()) {
        return;
      }
      scheduleHide();
    };

    /**
     * Chart `mouseover` (the cursor entered a series element): cancels a pending
     * hide so moving between adjacent items never flickers, and outside proximity
     * mode marks the entered series as the active (bold) row.
     */
    const onMouseOver = (params: ECElementEvent) => {
      // ECharts has just moved the emphasis and the adjacency fade onto this mark, which
      // stands unless a pin outranks it — recorded for `settleFocus` to answer that.
      hoveredRef.current = {
        seriesIndex: params.seriesIndex,
        dataIndex: params.dataIndex,
        dataType: params.dataType,
      };
      // A click that drills down (`useTreemapDrillDown`, `useFlameGraphZoom`) does not pin.
      drillDownHoverRef.current = isDrillDown(params);
      scheduleSettle();
      if (isEnterableMarker(params)) {
        liveAnchorRef.current = markerAnchor(params, containerRef.current);
      }
      if (latestRef.current.pinned) {
        return;
      }
      // A data element does not keep a marker tooltip open, as core `AnnotationMarker`: the tooltip of
      // the element cancels the hide when it shows (`sink`), and a Hidden panel tooltip shows none.
      if (
        (latestRef.current.model?.annotation == null && latestRef.current.model?.exemplar?.enterable !== true) ||
        isEnterableMarker(params)
      ) {
        cancelHide();
      }
      if (isEnterableMarker(params)) {
        update({ anchor: liveAnchorRef.current });
      }
      // Native hit-testing families (bars, and anything with proximity off) get
      // their active/bold row from the element actually under the cursor, so the
      // hovered item — not the vertically-nearest one — is the one emphasised.
      if (!inProximityMode() && params.seriesIndex != null) {
        update({ activeSeriesIndex: params.seriesIndex });
      }
    };

    const onItemMove = (params: ECElementEvent & { info?: TooltipSource }) => {
      movedItem = params;
      onItemPointer(params);
    };

    const onItemPointer = ({ info: itemSource }: ECElementEvent & { info?: TooltipSource }) => {
      liveSourceRef.current = itemSource;
      if (!latestRef.current.pinned) {
        update({ itemSource });
      }
    };

    // Click pins the current tooltip (freezes content + position and enables
    // interaction). Unpinning is handled by the outside-click / Escape effect
    // below. A drag still brushes the time axis (ZRender only synthesizes
    // `click` on a press without movement).
    //
    // Two click sources cooperate:
    // - the element-level chart `click` carries the clicked item's
    //   `seriesIndex`/`dataIndex`, recorded so the overlay can pick that row's
    //   footer source in "All" tooltips (core's hovered-series footer);
    // - the ZRender canvas `click` catches empty-grid clicks, so an axis
    //   tooltip can be pinned anywhere on the plot.
    // On an element click both fire; whichever runs first pins, and the element
    // handler still records the item on the same tick.
    const pinWith = (pinnedItem: EChartsTooltipState['pinnedItem'], byMouse = false) => {
      // In proximity mode the click often lands on empty grid *near* a line, so
      // ECharts reports no element and `pinnedItem` is null — the
      // proximity-focused point is the one the user meant, and pinning it is
      // what lets the footer resolve.
      const target = pinnedItem ?? liveHitRef.current;

      // Re-pin, not just "pin": the previous pin (if any) was dismissed by the
      // outside-click handler on mousedown, so content, position and the active
      // point all have to be rebuilt for the newly clicked item rather than
      // reused. Clearing `pinned` first lets `sink` accept the replayed content.
      latestRef.current = { ...latestRef.current, pinned: false };

      // The frozen position belongs to the old pin; the cursor is what the new
      // one should sit beside.
      if (livePositionRef.current != null) {
        // A move onto the tooltip leaves the canvas and clears `liveAnchorRef`. A return to the same
        // marker fires no new `mouseover`, so the pin keeps the anchor the hover already stored.
        update({
          position: livePositionRef.current,
          anchor: liveAnchorRef.current ?? latestRef.current.anchor,
        });
      }

      // ECharts gives the tooltip of an exemplar marker, and of an annotation marker, which is out of the plot.
      const offset = liveOffsetRef.current;
      const isInPlot = offset != null && !onExemplarRef.current && isInPlotArea(chart, offset.x, offset.y);
      if (pointerTooltipRef.current != null && isInPlot) {
        // The ZRender click gives no target for a bar, and the one-click link needs its series.
        focusPoint(target ?? hoveredRef.current);
        showPointerTooltip();
      } else if (target?.seriesIndex != null && !chart.isDisposed()) {
        // Re-asserting the highlight makes the marker owned by the (persistent)
        // action rather than ZRender's element hover, which clears as soon as
        // the cursor leaves the symbol.
        focusPoint(target);
        chart.dispatchAction({
          type: 'highlight',
          seriesIndex: target.seriesIndex,
          dataIndex: target.dataIndex,
          dataType: target.dataType,
        });
        if (isEdgeTarget(target)) {
          // `showTip` cannot address an edge — it would resolve the node at the
          // same `dataIndex` and pin a tooltip for an unrelated node (see
          // `replayTip`). The hover that preceded this click already pushed the
          // edge's own model through `sink`, so re-pin from that instead.
          if (liveModelRef.current != null) {
            update({ model: liveModelRef.current, visible: true });
          }
        } else {
          // Runs `tooltip.formatter` synchronously, so `sink` has refreshed the
          // model by the time this returns.
          replayTip(chart, target);
        }
      }

      // Nothing resolved to show (e.g. a click on empty grid after the previous
      // pin was dismissed): stay unpinned rather than freezing a stale tooltip.
      // An empty model (a mark with `hideFrom.tooltip`) also stays unpinned: the pin
      // draws nothing, and it stops each hover tooltip until a click in another place.
      const cur = latestRef.current;
      if (!cur.visible || cur.model == null || isEmptyTooltipModel(cur.model) || (byMouse && cur.oneClick)) {
        return;
      }
      cancelHide();
      update({ pinned: true, pinnedItem: target });
      pinnedSeriesNameRef.current = seriesNameAt(chart, target?.seriesIndex);
      pinnedDataIndexRef.current = target?.dataIndex ?? null;
      // The pin is the focused mark now, and asserting it re-applies element states — which
      // is what would otherwise drop a hidden edge value the hover had revealed, with no
      // event left to put it back until the cursor moves. See `settleFocus`.
      scheduleSettle();
    };

    // The one-click link at the press. The click opens it and does not pin, as core `TooltipPlugin2`. The chart `click`
    // and the ZRender `click` both fire for one click of the user, so only the ZRender `click` opens it.
    // https://github.com/grafana/grafana/blob/main/packages/grafana-ui/src/components/uPlot/plugins/TooltipPlugin2.tsx
    let pressedLink: LinkModel | undefined;
    const onZrMouseDown = () => {
      pressedLink = getHoveredLink();
    };

    /**
     * Chart `click` (an element was clicked): pins the tooltip onto that item,
     * unless the ZRender click already pinned this same user click — in which case
     * it only contributes the `seriesIndex`/`dataIndex` ZRender could not report.
     */
    const onChartClick = (params: ECElementEvent) => {
      // A ctrl/cmd click adds an annotation (`useAnnotationGestures`) and does not pin, as core.
      if (isAnnotationGesture(params.event?.event) || isDrillDown(params) || pressedLink) {
        return;
      }
      const cur = latestRef.current;
      // The ZRender click runs first and may already have pinned this same user
      // click, from the proximity-focused point — which outranks whichever
      // element ECharts happened to hit. Only record the element it found.
      if (cur.pinned) {
        if (cur.pinnedItem == null) {
          const item = { seriesIndex: params.seriesIndex, dataIndex: params.dataIndex, dataType: params.dataType };
          update({ pinnedItem: item });
          // The canvas click pinned before ECharts reported an element, so the series is recorded here instead.
          pinnedSeriesNameRef.current = seriesNameAt(chart, item.seriesIndex);
          pinnedDataIndexRef.current = item.dataIndex;
        }
        return;
      }
      // `dataType` is what makes a clicked edge distinguishable from the node at
      // the same `dataIndex`; without it the pin resolves the wrong item.
      pinWith({ seriesIndex: params.seriesIndex, dataIndex: params.dataIndex, dataType: params.dataType }, true);
    };

    const onZrClick = (event?: {
      offsetX?: number;
      offsetY?: number;
      event?: Pick<MouseEvent, 'ctrlKey' | 'metaKey'>;
    }) => {
      if (isAnnotationGesture(event?.event) || drillDownHoverRef.current) {
        return;
      }
      if (pressedLink) {
        openDataLink(pressedLink, event?.event);
        return;
      }
      // A click on the y-axis labels is for the pan of that axis. It pins no tooltip.
      if (
        event?.offsetX != null &&
        event.offsetY != null &&
        proximityRef.current.noPinAt?.(event.offsetX, event.offsetY)
      ) {
        return;
      }
      // Both clicks fire for a click on an element and the order is not
      // guaranteed. If the element handler already pinned this same user click,
      // leave it alone: it knows the `seriesIndex`/`dataIndex`/`dataType` ZRender
      // cannot report, and re-pinning here would discard them. Mirrors the
      // `cur.pinned` guard in `onChartClick`.
      if (latestRef.current.pinned) {
        return;
      }
      pinWith(null, true);
    };

    /**
     * A series hover of another panel or of a legend row ended (`useLegendHighlight`). That also ends the emphasis of
     * the pinned point in the series, so give it back.
     * https://echarts.apache.org/en/api.html#events.downplay
     */
    const onSeriesDownplay = (event: unknown) => {
      if (latestRef.current.pinned && event != null && typeof event === 'object' && 'seriesName' in event) {
        scheduleSettle();
      }
    };

    /**
     * A legend click changes which series are visible. Keep the pin on the same point and re-run the formatter, so
     * the rows follow the visible series instead of the ones the chart drew when the tooltip was pinned. When
     * nothing is left to show, the pin goes rather than freezing values the chart no longer draws.
     */
    const onLegendSelectChanged = () => refreshPinned('dismiss');

    pinWithRef.current = pinWith;
    showPointerTooltipRef.current = showPointerTooltip;
    zr.on('mousemove', onMove);
    zr.on('globalout', onGlobalOut);
    zr.on('mousedown', onZrMouseDown);
    zr.on('click', onZrClick);
    chart.on('mouseout', onMouseOut);
    chart.on('mouseover', onMouseOver);
    chart.on('mousemove', onItemMove);
    chart.on('mousedown', onItemPointer);
    chart.on('click', onChartClick);
    chart.on('downplay', onSeriesDownplay);
    chart.on('legendselectchanged', onLegendSelectChanged);

    return () => {
      pinWithRef.current = null;
      showPointerTooltipRef.current = null;
      // On unmount EChart disposes the instance in its layout-effect cleanup,
      // which drops zr/instance listeners; guard against a disposed instance.
      // https://echarts.apache.org/en/api.html#echartsInstance.isDisposed
      if (!chart.isDisposed()) {
        zr.off('mousemove', onMove);
        zr.off('globalout', onGlobalOut);
        zr.off('mousedown', onZrMouseDown);
        zr.off('click', onZrClick);
        chart.off('mouseout', onMouseOut);
        chart.off('mouseover', onMouseOver);
        chart.off('mousemove', onItemMove);
        chart.off('mousedown', onItemPointer);
        chart.off('click', onChartClick);
        chart.off('downplay', onSeriesDownplay);
        chart.off('legendselectchanged', onLegendSelectChanged);
      }
      cancelHide();
    };
  }, [
    chart,
    containerRef,
    cancelHide,
    dismiss,
    focusPoint,
    refreshPinned,
    getHoveredLink,
    latestRef,
    scheduleHide,
    showsEnterableMarker,
    keepsCartesianExemplarTooltip,
    update,
  ]);

  usePinnedDismiss(state.pinned, dismiss, containerRef, legendMarkerId);

  // The same path as a click at `offset`. With no `target`, the click pins the hovered item, as `onChartClick`.
  const pinAt = useCallback<EChartsTooltipController['pinAt']>(
    (target, [x, y]) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (rect == null) {
        return;
      }
      livePositionRef.current = { x: rect.left + x, y: rect.top + y };
      liveOffsetRef.current = { x, y };
      hoverActiveRef.current = false;
      if (target != null) {
        liveAnchorRef.current = null;
        onExemplarRef.current = false;
        liveHitRef.current = target;
      }
      pinWithRef.current?.(target ?? liveHitRef.current ?? hoveredRef.current);
    },
    [containerRef]
  );

  const openOneClickLink = useCallback(() => {
    const link = getHoveredLink();
    if (link) {
      openDataLink(link);
    }
    return link !== undefined;
  }, [getHoveredLink]);

  const getPointerOffset = useCallback(() => liveOffsetRef.current, []);

  return {
    state,
    sink,
    reportTrigger,
    suspendEmphasis,
    dismiss,
    hold,
    getPointerOffset,
    pinAt,
    openOneClickLink,
    showSynced,
    hideSynced,
  };
}
