import { DataHoverClearEvent, DataHoverEvent, EventBusSrv } from '@grafana/data';
import { DashboardCursorSync } from '@grafana/schema';
import { type PanelContext, PanelContextProvider } from '@grafana/ui';
import { act, render, screen } from '@testing-library/react';
import { type EChartsType } from 'lib/echarts/echarts';
import { type RouteTrack } from 'lib/grafana/geo/routeTrack';
import React from 'react';
import { GeoRouteCrosshair } from './GeoRouteCrosshair';

// The crosshair of the core route layer: a `DataHoverEvent` with a time shows it at the route point of that time.
// https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/geomap/layers/data/routeLayer.tsx

const track: RouteTrack = {
  times: [1000, 2000],
  positions: [
    [10, 20],
    [30, 40],
  ],
  radius: 5,
};

/** A chart that places `[lon, lat]` at `scale` px for each degree, and the listeners of its `finished` event. */
function fakeChart() {
  const listeners = new Set<() => void>();
  const view = { scale: 2 };
  const chart = {
    isDisposed: () => false,
    convertToPixel: (_finder: unknown, [lon, lat]: number[]) => [lon * view.scale, lat * view.scale],
    on: (_event: string, listener: () => void) => listeners.add(listener),
    off: (_event: string, listener: () => void) => listeners.delete(listener),
  };
  const redraw = () => act(() => listeners.forEach((listener) => listener()));
  return { chart: chart as unknown as EChartsType, view, redraw, listeners };
}

/** The panel context of a dashboard with the shared crosshair on. */
const sharedCrosshair = (eventBus: EventBusSrv) => {
  const value = { eventBus, sync: () => DashboardCursorSync.Crosshair } as unknown as PanelContext;
  return function SharedCrosshair({ children }: React.PropsWithChildren) {
    return <PanelContextProvider value={value}>{children}</PanelContextProvider>;
  };
};

const hover = (bus: EventBusSrv, point: Record<string, number>) =>
  act(() => bus.publish(new DataHoverEvent({ point })));

const crosshairParts = () => Array.from(screen.getByTestId('geo-route-crosshair').children);

describe('GeoRouteCrosshair', () => {
  it('draws the circle and the two lines at the route point of the hover time', () => {
    const bus = new EventBusSrv();
    render(<GeoRouteCrosshair tracks={[track]} chart={fakeChart().chart} />, {
      wrapper: sharedCrosshair(bus),
    });
    expect(screen.queryByTestId('geo-route-crosshair')).toBeNull();

    hover(bus, { time: 1900 });
    const [horizontal, vertical, circle] = crosshairParts();
    expect(horizontal).toHaveStyle({ top: '80px' });
    expect(vertical).toHaveStyle({ left: '60px' });
    expect(circle).toHaveStyle({ left: '55px', top: '75px', width: '10px', height: '10px' });
  });

  it('removes the crosshair on DataHoverClearEvent, and ignores a hover with no time', () => {
    const bus = new EventBusSrv();
    render(<GeoRouteCrosshair tracks={[track]} chart={fakeChart().chart} />, {
      wrapper: sharedCrosshair(bus),
    });

    hover(bus, { lat: 1, lon: 2 });
    expect(screen.queryByTestId('geo-route-crosshair')).toBeNull();

    hover(bus, { time: 1000 });
    expect(screen.getByTestId('geo-route-crosshair')).toBeInTheDocument();
    act(() => bus.publish(new DataHoverClearEvent()));
    expect(screen.queryByTestId('geo-route-crosshair')).toBeNull();
  });

  it('ignores the hover that a core time series publishes after its clear, when the pointer left the plot', () => {
    const plot = document.createElement('div');
    plot.className = 'u-over';
    const onPlot = jest.spyOn(plot, 'matches').mockReturnValue(true);
    document.body.append(plot);
    const bus = new EventBusSrv();
    render(<GeoRouteCrosshair tracks={[track]} chart={fakeChart().chart} />, {
      wrapper: sharedCrosshair(bus),
    });
    const publishHover = () => act(() => bus.publish(new DataHoverEvent({ point: { time: 1000 } }).setTags(['uplot'])));

    publishHover();
    expect(screen.getByTestId('geo-route-crosshair')).toBeInTheDocument();
    onPlot.mockReturnValue(false);
    act(() => bus.publish(new DataHoverClearEvent().setTags(['uplot'])));
    publishHover();
    expect(screen.queryByTestId('geo-route-crosshair')).toBeNull();
    plot.remove();
  });

  it('removes the crosshair when the data changes: it refers to a row of the previous data', () => {
    const bus = new EventBusSrv();
    const { chart } = fakeChart();
    const { rerender } = render(<GeoRouteCrosshair tracks={[track]} chart={chart} />, {
      wrapper: sharedCrosshair(bus),
    });
    hover(bus, { time: 1000 });

    rerender(<GeoRouteCrosshair tracks={[{ ...track }]} chart={chart} />);
    expect(screen.queryByTestId('geo-route-crosshair')).toBeNull();
  });

  it('moves the crosshair with the map when the chart draws again, and not after the hover ends', () => {
    const bus = new EventBusSrv();
    const { chart, view, redraw } = fakeChart();
    render(<GeoRouteCrosshair tracks={[track]} chart={chart} />, { wrapper: sharedCrosshair(bus) });
    hover(bus, { time: 1000 });
    expect(crosshairParts()[2]).toHaveStyle({ left: '15px', top: '35px' });

    // A zoom to the double scale.
    view.scale = 4;
    redraw();
    expect(crosshairParts()[2]).toHaveStyle({ left: '35px', top: '75px' });

    act(() => bus.publish(new DataHoverClearEvent()));
    redraw();
    expect(screen.queryByTestId('geo-route-crosshair')).toBeNull();
  });

  it('stops listening to the chart and the event bus when it unmounts', () => {
    const bus = new EventBusSrv();
    const { chart, listeners } = fakeChart();
    const { unmount } = render(<GeoRouteCrosshair tracks={[track]} chart={chart} />, {
      wrapper: sharedCrosshair(bus),
    });
    expect(listeners.size).toBe(1);

    unmount();
    expect(listeners.size).toBe(0);
  });
});
