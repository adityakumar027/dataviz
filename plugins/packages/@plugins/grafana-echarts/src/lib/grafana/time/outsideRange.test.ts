import { type AbsoluteTimeRange, dateTime, type TimeRange } from '@grafana/data';
import { findOutsideDataRange, type TimeSpan } from './outsideRange';

const timeRange: TimeRange = { from: dateTime(1000), to: dateTime(2000), raw: { from: 'now-1s', to: 'now' } };
const point = (time: number): TimeSpan => [time, time];

describe('findOutsideDataRange', () => {
  it.each<[string, TimeSpan[], AbsoluteTimeRange]>([
    ['points before the range', [point(100), point(400)], { from: 100, to: 400 }],
    ['points after the range', [point(2001), point(2600)], { from: 2001, to: 2600 }],
    ['spans in any order', [point(700), point(800), point(200), point(300)], { from: 200, to: 800 }],
    ['a span that ends at the start of the range', [[500, 1000]], { from: 500, to: 1000 }],
    ['a span that starts at the end of the range', [[2000, 2500]], { from: 2000, to: 2500 }],
  ])('gives the range of %s', (_, spans, expected) => {
    expect(findOutsideDataRange(spans, timeRange)).toEqual(expected);
  });

  it.each<[string, TimeSpan, AbsoluteTimeRange]>([
    ['one point', point(400), { from: -100, to: 900 }],
    ['a span of 1 ms', [400, 401], { from: -100, to: 901 }],
  ])('keeps the width of the time range around %s', (_, span, expected) => {
    expect(findOutsideDataRange([span], timeRange)).toEqual(expected);
  });

  it.each<[string, TimeSpan[]]>([
    ['there is no data', []],
    ['a point is in the range', [point(100), point(1500)]],
    ['a point is at the start of the range', [point(100), point(1000)]],
    ['a point is at the end of the range', [point(2000), point(2500)]],
    ['a span goes across the range', [[500, 2500]]],
    ['the data is on both sides of the range', [point(500), point(2500)]],
  ])('gives nothing when %s', (_, spans) => {
    expect(findOutsideDataRange(spans, timeRange)).toBeUndefined();
  });

  it('reads more spans than a function call takes arguments', () => {
    const spans = Array.from({ length: 300_000 }, (_, i) => point(i / 1000));

    expect(findOutsideDataRange(spans, timeRange)).toEqual({ from: 0, to: 299.999 });
  });
});
