import { type BusEvent, DataHoverClearEvent, DataHoverEvent, type EventBus, EventBusSrv } from '@grafana/data';
import { DashboardCursorSync } from '@grafana/schema';
import { createSeriesHoverPublisher, subscribeToSeriesHover } from './seriesHover';

const setup = (initial = DashboardCursorSync.Crosshair) => {
  const root = new EventBusSrv();
  const panel = root.newScopedBus('panel', { onlyLocal: false });
  const other = root.newScopedBus('other', { onlyLocal: false });
  const third = root.newScopedBus('third', { onlyLocal: false });
  const events: Array<DataHoverEvent | DataHoverClearEvent> = [];
  root.subscribe(DataHoverEvent, (event) => events.push(event));
  root.subscribe(DataHoverClearEvent, (event) => events.push(event));
  const setting = { sync: initial };
  const getSync = () => setting.sync;
  const calls: string[] = [];
  const unsubscribe = subscribeToSeriesHover(panel, getSync, {
    hover: (label) => calls.push(`hover ${label}`),
    clear: () => calls.push('clear'),
  });
  return { panel, other, third, events, setting, getSync, calls, unsubscribe };
};

const coreLegendEvent = (type: string, dataId: string): BusEvent => ({ type, payload: { x: 0, y: 0, dataId } });
const legendHover = (dataId: string) => coreLegendEvent(DataHoverEvent.type, dataId);
const legendClear = (dataId: string) => coreLegendEvent(DataHoverClearEvent.type, dataId);
const timeHover = () => new DataHoverEvent({ point: { time: 1000 } });

describe('createSeriesHoverPublisher', () => {
  it('publishes the label with no time, then a clear that names the label', () => {
    const { other, events, getSync } = setup();
    const publish = createSeriesHoverPublisher(other, getSync);
    publish('api');
    publish(null);

    expect(events.map(({ type, payload }) => ({ type, payload }))).toEqual([
      { type: DataHoverEvent.type, payload: { point: {}, dataId: 'api' } },
      { type: DataHoverClearEvent.type, payload: { dataId: 'api' } },
    ]);
  });

  it('tags only the clear, so that core panels keep the shared crosshair', () => {
    const { other, events, getSync } = setup();
    const publish = createSeriesHoverPublisher(other, getSync);
    publish('api');
    publish(null);

    expect(events.map(({ tags }) => tags?.has('uplot') === true)).toEqual([false, true]);
  });

  it('publishes only a change of the label, with no clear between two labels', () => {
    const { other, events, getSync } = setup();
    const publish = createSeriesHoverPublisher(other, getSync);
    for (const label of [null, 'api', 'api', 'db', 'db', null, null]) {
      publish(label);
    }

    expect(events.map(({ type, payload }) => [type, payload.dataId])).toEqual([
      [DataHoverEvent.type, 'api'],
      [DataHoverEvent.type, 'db'],
      [DataHoverClearEvent.type, 'db'],
    ]);
  });

  it('publishes nothing with the Default setting, and ends a hover from before the setting changed', () => {
    const { other, events, setting, getSync } = setup(DashboardCursorSync.Off);
    const publish = createSeriesHoverPublisher(other, getSync);
    publish('api');
    publish(null);
    expect(events).toEqual([]);

    setting.sync = DashboardCursorSync.Tooltip;
    publish('api');
    setting.sync = DashboardCursorSync.Off;
    publish('db');
    expect(events.map(({ type, payload }) => [type, payload.dataId])).toEqual([
      [DataHoverEvent.type, 'api'],
      [DataHoverClearEvent.type, 'api'],
    ]);
  });
});

describe('subscribeToSeriesHover', () => {
  it.each([DashboardCursorSync.Crosshair, DashboardCursorSync.Tooltip])(
    'gives the hover of a mark and of a legend row of another panel (setting %s)',
    (sync) => {
      const { other, calls, getSync } = setup(sync);
      const publish = createSeriesHoverPublisher(other, getSync);
      publish('api');
      publish(null);
      other.publish(legendHover('db'));
      other.publish(legendClear('db'));

      expect(calls).toEqual(['hover api', 'clear', 'hover db', 'clear']);
    }
  );

  it('ignores another panel with the Default setting, and still gives its own legend rows', () => {
    const { panel, other, calls } = setup(DashboardCursorSync.Off);
    other.publish(legendHover('api'));
    other.publish(legendClear('api'));
    expect(calls).toEqual([]);

    panel.publish(legendHover('api'));
    panel.publish(legendClear('api'));
    expect(calls).toEqual(['hover api', 'clear']);
  });

  it('ignores its own marks', () => {
    const { panel, calls, getSync } = setup();
    const publish = createSeriesHoverPublisher(panel, getSync);
    publish('api');
    publish(null);

    expect(calls).toEqual([]);
  });

  it('ends a hover of another panel also when the setting changed to Default after it', () => {
    const { other, calls, setting } = setup();
    other.publish(legendHover('api'));
    setting.sync = DashboardCursorSync.Off;
    other.publish(legendClear('api'));

    expect(calls).toEqual(['hover api', 'clear']);
  });

  it('ignores the time of a hover, and a clear with no hover before it', () => {
    const { other, calls } = setup();
    other.publish(timeHover());
    other.publish(new DataHoverClearEvent());
    other.publish(legendClear('api'));

    expect(calls).toEqual([]);
  });

  it('keeps the hover of a panel when the clear of another panel comes late', () => {
    const { other, third, calls } = setup();
    third.publish(legendHover('db'));
    other.publish(legendHover('api'));
    third.publish(legendClear('db'));
    third.publish(new DataHoverClearEvent());
    expect(calls).toEqual(['hover db', 'hover api']);

    other.publish(legendClear('api'));
    expect(calls.at(-1)).toBe('clear');
  });

  it.each(['panel', 'other'] as const)(
    'keeps a legend hover when the crosshair clear of the same panel (%s) comes late',
    (name) => {
      const { calls, ...buses } = setup();
      const bus: EventBus = buses[name];
      bus.publish(timeHover());
      bus.publish(legendHover('api'));
      bus.publish(new DataHoverClearEvent());
      bus.publish(new DataHoverClearEvent().setTags(['uplot']));
      expect(calls).toEqual(['hover api']);

      bus.publish(legendClear('api'));
      expect(calls).toEqual(['hover api', 'clear']);
    }
  );

  it('works on a bus that sets no origin, as the bus of a host with one panel', () => {
    const bus = new EventBusSrv();
    const calls: string[] = [];
    const unsubscribe = subscribeToSeriesHover(bus, () => DashboardCursorSync.Off, {
      hover: (label) => calls.push(`hover ${label}`),
      clear: () => calls.push('clear'),
    });
    bus.publish(legendHover('api'));
    bus.publish(new DataHoverClearEvent());
    expect(calls).toEqual(['hover api', 'clear']);

    unsubscribe();
    bus.publish(legendHover('db'));
    expect(calls).toHaveLength(2);
  });
});
