import { type AbsoluteTimeRange, type TimeRange } from '@grafana/data';

export type TimeSpan = [start: number, end: number];

const SHORTEST_RANGE_MS = 1;

export function findOutsideDataRange(spans: TimeSpan[], timeRange: TimeRange): AbsoluteTimeRange | undefined {
  const min = timeRange.from.valueOf();
  const max = timeRange.to.valueOf();
  const isBefore = ([start, end]: TimeSpan) => end < min || (end === min && start < end);
  const isAfter = ([start, end]: TimeSpan) => start > max || (start === max && start < end);
  if (spans.length === 0 || !(spans.every(isBefore) || spans.every(isAfter))) {
    return undefined;
  }

  let from = Infinity;
  let to = -Infinity;
  for (const [start, end] of spans) {
    from = Math.min(from, start);
    to = Math.max(to, end);
  }
  const pad = to - from > SHORTEST_RANGE_MS ? 0 : (max - min) / 2;
  return { from: from - pad, to: to + pad };
}
