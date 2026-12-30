import { type GeoRoute } from 'lib/grafana/geo/route';
import { buildRouteTextSeries } from './route';

const style = {
  fontSize: 12,
  fontFamily: 'Inter',
  textAlign: 'center',
  textBaseline: 'middle',
  offsetX: 3,
  offsetY: -4,
};

const route = (lonLats: Array<[number, number]>, label?: string): GeoRoute => ({
  points: lonLats.map((lonLat) => ({ lonLat, color: '#fff', width: 2 })),
  segments: false,
  arrow: 0,
  layerIndex: 0,
  text: label ? { label, color: '#0f0', style: style as NonNullable<GeoRoute['text']>['style'] } : undefined,
});

// OpenLayers draws the text of a line style at `LineString.getFlatMidpoint`.
describe('buildRouteTextSeries', () => {
  it('draws the text at half of the length of the line, in the fixed color at the px offset', () => {
    // On the equator the projected length is linear in the longitude: 10 + 30 degrees, so the half is at 20.
    const [series] = buildRouteTextSeries(
      route(
        [
          [0, 0],
          [10, 0],
          [40, 0],
        ],
        'Route 66'
      ),
      5
    );
    const [point] = series.data as Array<{ name: string; value: number[] }>;

    expect(point.name).toBe('Route 66');
    expect(point.value.map((v) => Math.round(v))).toEqual([20, 0]);
    expect(series).toMatchObject({ z: 5, symbolSize: 0, label: { color: '#0f0', position: [3, -4], fontSize: 12 } });
  });

  it('gives no series with no text or no line', () => {
    expect(
      buildRouteTextSeries(
        route([
          [0, 0],
          [10, 0],
        ]),
        5
      )
    ).toEqual([]);
    expect(buildRouteTextSeries(route([], 'Route 66'), 5)).toEqual([]);
  });
});
