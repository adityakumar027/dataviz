import { type BusEvent, DataHoverClearEvent, DataHoverEvent, type EventBus, EventBusSrv } from '@grafana/data';
import { DashboardCursorSync } from '@grafana/schema';
import { connectCursorSync } from './cursorSync';

const FRAME_MS = 16;
const CLEAR_REPEAT_MS = 60;
const HALF_HEIGHT = 0.5;
const PLOT = { top: 100, height: 200 };

const at = (time: number, panelRelY = HALF_HEIGHT) => ({ time, panelRelY });

const setup = (initial = DashboardCursorSync.Tooltip) => {
  const root = new EventBusSrv();
  const panel = root.newScopedBus('panel', { onlyLocal: false });
  const other = root.newScopedBus('other', { onlyLocal: false });
  const third = root.newScopedBus('third', { onlyLocal: false });
  const seen: Array<{ type: string; time?: number | null; origin?: EventBus }> = [];
  const points: Array<DataHoverEvent['payload']['point']> = [];
  root.subscribe(DataHoverEvent, (event) => {
    seen.push({ type: 'hover', time: event.payload.point.time, origin: event.origin });
    points.push(event.payload.point);
  });
  root.subscribe(DataHoverClearEvent, (event) => seen.push({ type: 'clear', origin: event.origin }));
  const handlers = { hover: jest.fn(), clear: jest.fn() };
  let mode = initial;
  const cursorSync = connectCursorSync(panel, () => mode, handlers);
  const published = () => seen.filter((event) => event.origin === panel).map(({ type, time }) => ({ type, time }));
  const setMode = (next: DashboardCursorSync) => (mode = next);
  return { cursorSync, handlers, other, third, published, points, setMode };
};

const hover = (time: number, tags: string[] = [], panelRelY?: number | null) =>
  new DataHoverEvent({ point: panelRelY === undefined ? { time } : { time, panelRelY } }).setTags(tags);
const clear = (tags: string[] = []) => new DataHoverClearEvent().setTags(tags);

const hoverUplotPlot = () => {
  const plot = document.createElement('div');
  plot.className = 'u-over';
  jest.spyOn(plot, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, PLOT.top, 300, PLOT.height));
  document.body.append(plot);
  jest.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, selector: string) {
    return selector === ':hover' && this === plot;
  });
  return plot;
};

// Core publishes the first hover of a move in the pointer event on its plot.
const moveOnPlot = (panel: EventBus, time: number, panelRelY?: number) => {
  window.addEventListener('mousemove', () => panel.publish(hover(time, ['uplot'], panelRelY)), { once: true });
  window.dispatchEvent(new MouseEvent('mousemove'));
};

const pointerAt = (target: Element, relY: number, type = 'mousemove') =>
  target.dispatchEvent(new MouseEvent(type, { clientY: PLOT.top + relY * PLOT.height, bubbles: true }));

const leavePlot = (plot: Element) => {
  plot.remove();
  plot.dispatchEvent(new MouseEvent('mouseleave'));
};

// The tooltip of a core panel in the portal container. Core locks its cursor only while `pointer-events` is `all`.
const showCoreTooltip = (pointerEvents: 'all' | 'none') => {
  const tooltip = document.createElement('div');
  tooltip.style.pointerEvents = pointerEvents;
  document.body.append(tooltip);
  return tooltip;
};

describe('connectCursorSync', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    document.body.replaceChildren();
  });

  describe('publish', () => {
    it('publishes the last hovered time once in each animation frame', () => {
      const { cursorSync, published } = setup();
      cursorSync.hover(at(1));
      cursorSync.hover(at(2));
      cursorSync.hover(at(3));
      expect(published()).toEqual([]);

      jest.advanceTimersByTime(FRAME_MS);
      expect(published()).toEqual([{ type: 'hover', time: 3 }]);
    });

    it('publishes the height of the pointer with its time', () => {
      const { cursorSync, points } = setup();
      cursorSync.hover(at(1, 0.3));
      jest.advanceTimersByTime(FRAME_MS);

      expect(points).toEqual([{ time: 1, panelRelY: 0.3 }]);
    });

    it('publishes one clear after a hover, and no hover after the clear', () => {
      const { cursorSync, published } = setup();
      cursorSync.hover(at(1));
      jest.advanceTimersByTime(FRAME_MS);
      cursorSync.hover(at(2));
      cursorSync.clear();
      cursorSync.clear();
      jest.advanceTimersByTime(FRAME_MS);

      expect(published()).toEqual([{ type: 'hover', time: 1 }, { type: 'clear' }]);
    });

    it('publishes no clear when no hover was published', () => {
      const { cursorSync, published } = setup();
      cursorSync.hover(at(1));
      cursorSync.clear();
      jest.advanceTimersByTime(FRAME_MS);

      expect(published()).toEqual([]);
    });

    it('publishes nothing when the dashboard does not share the crosshair', () => {
      const { cursorSync, published } = setup(DashboardCursorSync.Off);
      cursorSync.hover(at(1));
      jest.advanceTimersByTime(FRAME_MS);
      cursorSync.clear();

      expect(published()).toEqual([]);
    });

    it('publishes a clear and stops to listen when it is disposed', () => {
      const { cursorSync, handlers, other, published } = setup();
      cursorSync.hover(at(1));
      jest.advanceTimersByTime(FRAME_MS);
      cursorSync.dispose();
      other.publish(hover(2));

      expect(published()).toEqual([{ type: 'hover', time: 1 }, { type: 'clear' }]);
      expect(handlers.hover).not.toHaveBeenCalled();
    });

    it('publishes the clear three times again, each after the clear window of core panels', () => {
      const { cursorSync, other, published } = setup();
      cursorSync.hover(at(1));
      jest.advanceTimersByTime(FRAME_MS);
      cursorSync.clear();
      // A hover that ends before its frame publishes nothing, so it does not stop the repeats.
      cursorSync.hover(at(2));
      cursorSync.clear();
      other.publish(hover(5, ['uplot']));
      jest.advanceTimersByTime(CLEAR_REPEAT_MS);
      expect(published()).toEqual([{ type: 'hover', time: 1 }, { type: 'clear' }, { type: 'clear' }]);

      jest.advanceTimersByTime(10 * CLEAR_REPEAT_MS);
      expect(published()).toHaveLength(5);
    });

    it('does not publish the clear again while the pointer is on a core panel', () => {
      hoverUplotPlot();
      const { cursorSync, other, published } = setup();
      moveOnPlot(other, 5);
      cursorSync.hover(at(1));
      jest.advanceTimersByTime(FRAME_MS);
      cursorSync.clear();
      jest.advanceTimersByTime(10 * CLEAR_REPEAT_MS);

      expect(published()).toEqual([{ type: 'hover', time: 1 }, { type: 'clear' }]);
    });

    it('does not publish the clear again when the panel or another panel shows a new time', () => {
      const { cursorSync, other, published } = setup();
      cursorSync.hover(at(1));
      jest.advanceTimersByTime(FRAME_MS);
      cursorSync.clear();
      cursorSync.hover(at(2));
      jest.advanceTimersByTime(CLEAR_REPEAT_MS);
      cursorSync.clear();
      other.publish(hover(5));
      jest.advanceTimersByTime(CLEAR_REPEAT_MS);

      expect(published()).toEqual([
        { type: 'hover', time: 1 },
        { type: 'clear' },
        { type: 'hover', time: 2 },
        { type: 'clear' },
      ]);
    });
  });

  describe('receive', () => {
    it('gives the time of another panel with the dashboard setting', () => {
      const { handlers, other } = setup(DashboardCursorSync.Crosshair);
      other.publish(hover(5));

      expect(handlers.hover).toHaveBeenCalledWith(at(5), DashboardCursorSync.Crosshair);
    });

    it.each([
      ['inside the plot', 0.3, 0.3],
      ['on the top edge', 0, 0],
      ['above the plot', -0.1, 0],
      ['below the plot', 1.1, 1],
      ['null', null, HALF_HEIGHT],
      ['not a number', NaN, HALF_HEIGHT],
    ])('gives the height of another panel, which is %s', (_, panelRelY, expected) => {
      const { handlers, other } = setup();
      other.publish(hover(5, [], panelRelY));

      expect(handlers.hover).toHaveBeenCalledWith(at(5, expected), DashboardCursorSync.Tooltip);
    });

    it('ignores its own events', () => {
      const { cursorSync, handlers } = setup();
      cursorSync.hover(at(1));
      jest.advanceTimersByTime(FRAME_MS);
      cursorSync.clear();

      expect(handlers.hover).not.toHaveBeenCalled();
      expect(handlers.clear).not.toHaveBeenCalled();
    });

    it('ignores a hover with no time, as the hover of a legend row', () => {
      const { handlers, other } = setup();
      const legendHover: BusEvent = { type: DataHoverEvent.type, payload: { dataId: 'cpu' } };
      other.publish(legendHover);

      expect(handlers.hover).not.toHaveBeenCalled();
    });

    it('ignores the hover of another panel when the dashboard does not share the crosshair', () => {
      const { handlers, other, setMode } = setup();
      setMode(DashboardCursorSync.Off);
      other.publish(hover(5));

      expect(handlers.hover).not.toHaveBeenCalled();
    });

    it('ends a hover only with a clear from the panel of the hover', () => {
      const { handlers, other, third } = setup();
      other.publish(hover(5));
      third.publish(clear());
      expect(handlers.clear).not.toHaveBeenCalled();

      other.publish(clear());
      expect(handlers.clear).toHaveBeenCalledTimes(1);
    });

    it('keeps the time of a panel when a clear names a series', () => {
      const { handlers, other } = setup();
      other.publish(hover(5));
      other.publish({ type: DataHoverClearEvent.type, payload: { dataId: 'cpu' } });
      expect(handlers.clear).not.toHaveBeenCalled();

      other.publish(clear());
      expect(handlers.clear).toHaveBeenCalledTimes(1);
    });

    it('ignores a uPlot event when the pointer is not on a uPlot plot', () => {
      const { handlers, other, third } = setup();
      third.publish(hover(5));
      other.publish(hover(6, ['uplot']));
      other.publish(clear(['uplot']));

      expect(handlers.hover.mock.calls).toEqual([[at(5), DashboardCursorSync.Tooltip]]);
      expect(handlers.clear).not.toHaveBeenCalled();
    });

    it('follows a uPlot hover while the pointer is on a uPlot plot', () => {
      const plot = hoverUplotPlot();
      const { handlers, other, third } = setup();
      other.publish(hover(6, ['uplot']));
      // The late clear of the last core panel.
      third.publish(clear(['uplot']));
      expect(handlers.hover).toHaveBeenCalledWith(at(6), DashboardCursorSync.Tooltip);
      expect(handlers.clear).not.toHaveBeenCalled();

      plot.remove();
      third.publish(clear(['uplot']));
      expect(handlers.clear).toHaveBeenCalledTimes(1);
    });

    it('ignores the late hover of a core panel when the pointer is on the uPlot plot of another panel', () => {
      const { handlers, other } = setup();
      hoverUplotPlot();
      moveOnPlot(other, 5);
      hoverUplotPlot();
      other.publish(hover(6, ['uplot']));

      expect(handlers.hover.mock.calls).toEqual([[at(5), DashboardCursorSync.Tooltip]]);
    });

    it('keeps a uPlot hover after a clear of its panel while the pointer is on its plot, as core keeps its cursors', () => {
      hoverUplotPlot();
      const { cursorSync, handlers, other } = setup();
      moveOnPlot(other, 5);
      other.publish(clear(['uplot']));
      cursorSync.replay();

      expect(handlers.hover.mock.calls).toEqual([
        [at(5), DashboardCursorSync.Tooltip],
        [at(5), DashboardCursorSync.Tooltip],
      ]);
      expect(handlers.clear).not.toHaveBeenCalled();
    });

    it('keeps the newer uPlot hover after a late clear of its panel', () => {
      hoverUplotPlot();
      const { handlers, other } = setup();
      moveOnPlot(other, 5);
      other.publish(clear(['uplot']));
      other.publish(hover(6, ['uplot']));
      other.publish(clear(['uplot']));

      expect(handlers.hover.mock.calls).toEqual([
        [at(5), DashboardCursorSync.Tooltip],
        [at(6), DashboardCursorSync.Tooltip],
      ]);
      expect(handlers.clear).not.toHaveBeenCalled();
    });

    it('ends a uPlot hover with a clear of its panel when the pointer is not on its plot', () => {
      const plot = hoverUplotPlot();
      const { handlers, other } = setup();
      moveOnPlot(other, 5);
      plot.remove();
      other.publish(clear(['uplot']));

      expect(handlers.clear).toHaveBeenCalledTimes(1);
    });

    it('ends a uPlot hover that its panel cleared when the pointer leaves the plot, also with no clear for the leave', () => {
      const plot = hoverUplotPlot();
      const { cursorSync, handlers, other } = setup();
      moveOnPlot(other, 5);
      other.publish(clear(['uplot']));
      leavePlot(plot);
      expect(handlers.clear).toHaveBeenCalledTimes(1);

      cursorSync.replay();
      expect(handlers.hover).toHaveBeenCalledTimes(1);
      expect(handlers.clear).toHaveBeenCalledTimes(1);
    });

    it('ends a cleared uPlot hover once when core also publishes a clear for the leave', () => {
      const plot = hoverUplotPlot();
      const { handlers, other } = setup();
      moveOnPlot(other, 5);
      other.publish(clear(['uplot']));
      plot.remove();
      other.publish(clear(['uplot']));
      plot.dispatchEvent(new MouseEvent('mouseleave'));

      expect(handlers.clear).toHaveBeenCalledTimes(1);
    });

    it('ends a cleared uPlot hover once when a replay ends it before the leave', () => {
      const plot = hoverUplotPlot();
      const { cursorSync, handlers, other, setMode } = setup();
      moveOnPlot(other, 5);
      other.publish(clear(['uplot']));
      setMode(DashboardCursorSync.Off);
      cursorSync.replay();
      leavePlot(plot);

      expect(handlers.clear).toHaveBeenCalledTimes(1);
    });

    it('does not end a uPlot hover at a leave of the plot after a newer hover of its panel', () => {
      const plot = hoverUplotPlot();
      const { handlers, other } = setup();
      moveOnPlot(other, 5);
      other.publish(clear(['uplot']));
      moveOnPlot(other, 6);
      leavePlot(plot);

      expect(handlers.hover.mock.calls).toEqual([
        [at(5), DashboardCursorSync.Tooltip],
        [at(6), DashboardCursorSync.Tooltip],
      ]);
      expect(handlers.clear).not.toHaveBeenCalled();
    });

    it('ends a cleared uPlot hover at the leave, also after a hover that core publishes late', () => {
      const plot = hoverUplotPlot();
      const { cursorSync, handlers, other } = setup();
      moveOnPlot(other, 5);
      other.publish(clear(['uplot']));
      other.publish(hover(6, ['uplot']));
      leavePlot(plot);
      expect(handlers.clear).toHaveBeenCalledTimes(1);

      cursorSync.replay();
      expect(handlers.hover.mock.calls).toEqual([
        [at(5), DashboardCursorSync.Tooltip],
        [at(6), DashboardCursorSync.Tooltip],
      ]);
      expect(handlers.clear).toHaveBeenCalledTimes(1);
    });

    it('does not end a uPlot hover at a leave of the plot when a click pinned the core tooltip after a late hover', () => {
      const plot = hoverUplotPlot();
      const { handlers, other } = setup();
      moveOnPlot(other, 5);
      other.publish(clear(['uplot']));
      other.publish(hover(6, ['uplot']));
      pointerAt(plot, HALF_HEIGHT, 'click');
      showCoreTooltip('all');
      leavePlot(plot);

      expect(handlers.hover).toHaveBeenLastCalledWith(at(6), DashboardCursorSync.Tooltip);
      expect(handlers.clear).not.toHaveBeenCalled();
    });

    it('ends a uPlot hover at the leave after a click that closed the pinned core tooltip', () => {
      const plot = hoverUplotPlot();
      const { handlers, other } = setup();
      moveOnPlot(other, 5);
      pointerAt(plot, HALF_HEIGHT, 'click');
      showCoreTooltip('all');
      other.publish(clear(['uplot']));
      pointerAt(plot, HALF_HEIGHT, 'click');
      leavePlot(plot);

      expect(handlers.clear).toHaveBeenCalledTimes(1);
    });

    it('does not end the hover of another panel at a leave of the plot that core cleared', () => {
      const plot = hoverUplotPlot();
      const { handlers, other, third } = setup();
      moveOnPlot(other, 5);
      other.publish(clear(['uplot']));
      third.publish(hover(6));
      leavePlot(plot);

      expect(handlers.hover).toHaveBeenLastCalledWith(at(6), DashboardCursorSync.Tooltip);
      expect(handlers.clear).not.toHaveBeenCalled();
    });

    it('does not end a uPlot hover at a leave of the plot after a clear of another panel', () => {
      const plot = hoverUplotPlot();
      const { handlers, other, third } = setup();
      moveOnPlot(other, 5);
      third.publish(clear(['uplot']));
      leavePlot(plot);

      expect(handlers.hover).toHaveBeenCalledWith(at(5), DashboardCursorSync.Tooltip);
      expect(handlers.clear).not.toHaveBeenCalled();
    });

    it('does not end a uPlot hover at a leave of the plot after dispose', () => {
      const plot = hoverUplotPlot();
      const { cursorSync, handlers, other } = setup();
      moveOnPlot(other, 5);
      other.publish(clear(['uplot']));
      cursorSync.dispose();
      leavePlot(plot);

      expect(handlers.hover).toHaveBeenCalledWith(at(5), DashboardCursorSync.Tooltip);
      expect(handlers.clear).not.toHaveBeenCalled();
    });
  });

  describe('height of the pointer on a core panel', () => {
    const heights = ({ hover: { mock } }: ReturnType<typeof setup>['handlers']) =>
      mock.calls.map(([{ panelRelY }]) => panelRelY);

    it('follows a vertical move, for which core publishes no hover', () => {
      const plot = hoverUplotPlot();
      const { handlers, other } = setup();
      moveOnPlot(other, 5, 0.3);
      pointerAt(plot, 0.7);

      expect(handlers.hover.mock.calls).toEqual([
        [at(5, 0.3), DashboardCursorSync.Tooltip],
        [at(5, 0.7), DashboardCursorSync.Tooltip],
      ]);
    });

    it('keeps the height of the pointer when core publishes an older height from its timer', () => {
      const plot = hoverUplotPlot();
      const { handlers, other } = setup();
      moveOnPlot(other, 5, 0.3);
      pointerAt(plot, 0.7);
      other.publish(hover(6, ['uplot'], 0.4));

      expect(handlers.hover).toHaveBeenLastCalledWith(at(6, 0.7), DashboardCursorSync.Tooltip);
    });

    it('keeps the height of a click that pins the core tooltip, until the tooltip closes', () => {
      const plot = hoverUplotPlot();
      const { handlers, other } = setup();
      moveOnPlot(other, 5, 0.3);
      pointerAt(plot, 0.3, 'click');
      const tooltip = showCoreTooltip('all');
      pointerAt(plot, 0.7);
      pointerAt(tooltip, 0.7, 'click');
      other.publish(hover(6, ['uplot'], 0.2));
      pointerAt(plot, 0.6);
      expect(heights(handlers)).toEqual([0.3, 0.3]);

      tooltip.remove();
      pointerAt(plot, 0.8);
      expect(heights(handlers)).toEqual([0.3, 0.3, 0.8]);
    });

    it.each([
      ['the tooltip of the core panel is off', () => {}],
      ['no series is near the pointer, so the core tooltip is not pinned', () => showCoreTooltip('none')],
    ])('follows a vertical move after a click when %s', (_, showTooltip) => {
      const plot = hoverUplotPlot();
      const { handlers, other } = setup(DashboardCursorSync.Crosshair);
      moveOnPlot(other, 5, 0.3);
      showTooltip();
      pointerAt(plot, 0.3, 'click');
      pointerAt(plot, 0.75);

      expect(handlers.hover.mock.calls).toEqual([
        [at(5, 0.3), DashboardCursorSync.Crosshair],
        [at(5, 0.75), DashboardCursorSync.Crosshair],
      ]);
    });

    it('keeps the height of a click that pins the core tooltip before core publishes its first hover', () => {
      const plot = hoverUplotPlot();
      const { handlers, other } = setup();
      pointerAt(plot, 0.3);
      pointerAt(plot, 0.3, 'click');
      showCoreTooltip('all');
      pointerAt(plot, 0.7);
      other.publish(hover(5, ['uplot'], 0.3));
      pointerAt(plot, 0.8);

      expect(heights(handlers)).toEqual([0.3]);
    });

    it('ignores a move on an element in the plot, as core does for an annotation marker', () => {
      const plot = hoverUplotPlot();
      const marker = plot.appendChild(document.createElement('div'));
      const { handlers, other } = setup();
      moveOnPlot(other, 5, 0.3);
      pointerAt(marker, 0.7);
      pointerAt(marker, 0.7, 'click');
      pointerAt(plot, 0.6);

      expect(heights(handlers)).toEqual([0.3, 0.6]);
    });

    it('uses the height of the hover until the pointer moves on the plot', () => {
      const plot = hoverUplotPlot();
      const { handlers, other } = setup();
      other.publish(hover(5, ['uplot'], 0.3));
      pointerAt(plot, 0.7);

      expect(heights(handlers)).toEqual([0.3, 0.7]);
    });

    it('has the height of a pointer at rest when core publishes the first hover of its panel from its timer', () => {
      const plot = hoverUplotPlot();
      const { handlers, other } = setup();
      pointerAt(plot, 0.7);
      other.publish(hover(5, ['uplot'], HALF_HEIGHT));

      expect(heights(handlers)).toEqual([0.7]);
    });

    it('keeps a pinned hover while the pointer is on a uPlot plot that is not on the bus, as a Histogram', () => {
      const plot = hoverUplotPlot();
      const { handlers, other } = setup();
      moveOnPlot(other, 5, 0.3);
      pointerAt(plot, 0.3);
      pointerAt(plot, 0.3, 'click');
      showCoreTooltip('all');
      const histogram = hoverUplotPlot();
      pointerAt(histogram, 0.7);

      expect(heights(handlers)).toEqual([0.3, 0.3]);
      expect(handlers.clear).not.toHaveBeenCalled();
    });

    it('follows the pointer on another core panel while the tooltip of the first one is pinned', () => {
      const plot = hoverUplotPlot();
      const { handlers, other, third } = setup();
      moveOnPlot(other, 5, 0.3);
      pointerAt(plot, 0.3, 'click');
      showCoreTooltip('all');
      const next = hoverUplotPlot();
      pointerAt(next, 0.6);
      third.publish(hover(6, ['uplot'], 0.4));
      pointerAt(next, 0.8);

      expect(heights(handlers)).toEqual([0.3, 0.6, 0.8]);
    });

    it('follows again after the clear of a dismissed pin', () => {
      const plot = hoverUplotPlot();
      const { handlers, other } = setup();
      moveOnPlot(other, 5, 0.3);
      pointerAt(plot, 0.3, 'click');
      const tooltip = showCoreTooltip('all');
      pointerAt(plot, 0.5);
      tooltip.remove();
      other.publish(clear(['uplot']));
      other.publish(hover(6, ['uplot'], 0.4));
      pointerAt(plot, 0.7);

      expect(heights(handlers)).toEqual([0.3, 0.3, 0.7]);
    });

    it('has the height of the pointer after core cleared its hover between two heatmap cells', () => {
      const plot = hoverUplotPlot();
      const { handlers, other } = setup();
      moveOnPlot(other, 5, 0.3);
      other.publish(clear(['uplot']));
      pointerAt(plot, 0.7);
      expect(heights(handlers)).toEqual([0.3, 0.7]);

      other.publish(hover(5, ['uplot'], 0.6));
      expect(heights(handlers)).toEqual([0.3, 0.7, 0.7]);
    });

    it('does not move the height of a panel that published after the core panel', () => {
      const plot = hoverUplotPlot();
      const { handlers, other, third } = setup();
      moveOnPlot(other, 5, 0.3);
      third.publish(hover(6));
      pointerAt(plot, 0.7);

      expect(heights(handlers)).toEqual([0.3, HALF_HEIGHT]);
    });

    it('clears the hover at the next move when the dashboard does not share the crosshair now', () => {
      const plot = hoverUplotPlot();
      const { handlers, other, setMode } = setup();
      moveOnPlot(other, 5, 0.3);
      setMode(DashboardCursorSync.Off);
      pointerAt(plot, 0.7);

      expect(heights(handlers)).toEqual([0.3]);
      expect(handlers.clear).toHaveBeenCalledTimes(1);
    });

    it('stops to follow the pointer and removes its window listeners when it is disposed', () => {
      const added = jest.spyOn(window, 'addEventListener');
      const removed = jest.spyOn(window, 'removeEventListener');
      const plot = hoverUplotPlot();
      const { cursorSync, handlers, other } = setup();
      const listeners = [...added.mock.calls];
      moveOnPlot(other, 5, 0.3);
      cursorSync.dispose();
      pointerAt(plot, 0.7);

      expect(heights(handlers)).toEqual([0.3]);
      expect(listeners).not.toHaveLength(0);
      expect(removed.mock.calls).toEqual(listeners);
    });
  });

  describe('replay', () => {
    it('gives the last time of another panel again, with the dashboard setting of now', () => {
      const { cursorSync, handlers, other, setMode } = setup();
      other.publish(hover(5));
      other.publish(hover(6));
      setMode(DashboardCursorSync.Crosshair);
      cursorSync.replay();

      expect(handlers.hover.mock.calls).toEqual([
        [at(5), DashboardCursorSync.Tooltip],
        [at(6), DashboardCursorSync.Tooltip],
        [at(6), DashboardCursorSync.Crosshair],
      ]);
    });

    it('gives the height of the pointer on a core panel', () => {
      const plot = hoverUplotPlot();
      const { cursorSync, handlers, other } = setup();
      moveOnPlot(other, 5, 0.3);
      pointerAt(plot, 0.7);
      cursorSync.replay();

      expect(handlers.hover).toHaveBeenLastCalledWith(at(5, 0.7), DashboardCursorSync.Tooltip);
      expect(handlers.hover).toHaveBeenCalledTimes(3);
    });

    it('gives nothing after the clear of the other panel, or before a hover', () => {
      const { cursorSync, handlers, other } = setup();
      cursorSync.replay();
      other.publish(hover(5));
      other.publish(clear());
      cursorSync.replay();

      expect(handlers.hover).toHaveBeenCalledTimes(1);
      expect(handlers.clear).toHaveBeenCalledTimes(1);
    });

    it('removes the time when the dashboard does not share the crosshair now', () => {
      const { cursorSync, handlers, other, setMode } = setup();
      other.publish(hover(5));
      setMode(DashboardCursorSync.Off);
      cursorSync.replay();
      setMode(DashboardCursorSync.Tooltip);
      cursorSync.replay();

      expect(handlers.hover).toHaveBeenCalledTimes(1);
      expect(handlers.clear).toHaveBeenCalledTimes(1);
    });

    it('removes a uPlot time when the pointer is not on a uPlot plot now', () => {
      const plot = hoverUplotPlot();
      const { cursorSync, handlers, other } = setup();
      other.publish(hover(6, ['uplot']));
      cursorSync.replay();
      plot.remove();
      cursorSync.replay();

      expect(handlers.hover.mock.calls).toEqual([
        [at(6), DashboardCursorSync.Tooltip],
        [at(6), DashboardCursorSync.Tooltip],
      ]);
      expect(handlers.clear).toHaveBeenCalledTimes(1);
    });
  });
});
