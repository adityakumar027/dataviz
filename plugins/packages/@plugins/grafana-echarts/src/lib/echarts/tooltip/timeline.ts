import { timeHeader } from './timeHeader';
import { type TopLevelFormatterParams } from 'echarts/types/dist/shared';
import { fmtDuration } from 'lib/grafana/timeline/duration';
import { type TimelineLane, type TimelineModel, type TimelineSegment } from 'lib/grafana/timeline/types';
import { type TimelineTooltipContext, type TooltipModel, type TooltipRow } from 'lib/echarts/tooltip/types';

/** One drawn bar and the lane it belongs to, in series data order. */
export interface TimelineItem {
  lane: TimelineLane;
  laneIndex: number;
  segment: TimelineSegment;
}

/**
 * Per-bar tooltip for the timeline custom series, composed like core's
 * `StateTimelineTooltip` in Single mode: the start–end times in the header, the lane
 * row with the value and its colour swatch, then a "Duration" row. Status history
 * (`samples` mode) shows the sample time and the lane row only (`withDuration` false).
 * https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/state-timeline/StateTimelineTooltip.tsx
 *
 * ECharts hands back the hovered item's `dataIndex` (item trigger), which indexes
 * `items` because the series data is encoded 1:1 from it.
 * https://echarts.apache.org/en/option.html#series-custom.tooltip
 */
export function buildTimelineTooltipModel(
  items: TimelineItem[],
  ctx: TimelineTooltipContext
): (params: TopLevelFormatterParams) => TooltipModel {
  return (params) => {
    const param = Array.isArray(params) ? params[0] : params;
    const item = param?.dataIndex != null ? items[param.dataIndex] : undefined;
    if (!item) {
      return { header: { label: '', value: '' }, rows: [] };
    }
    const { lane, segment } = item;
    const source = { field: lane.field, rowIndex: segment.rowIndex };
    const valueRow = { color: segment.color, label: lane.name, value: segment.text, source };

    if (ctx.mode === 'samples') {
      return { header: timeHeader(segment.start, ctx.timeZone), rows: [valueRow], source };
    }

    return {
      // Core puts a line break after the dash.
      header: timeHeader(segment.start, ctx.timeZone, segment.end),
      rows: [valueRow, { label: 'Duration', value: fmtDuration(segment.end - segment.start) }],
      source,
    };
  };
}

/** The number of segments that start at or before `time`. A binary search, because each move searches each lane. */
function countStartedSegments(segments: TimelineSegment[], time: number): number {
  let low = 0;
  let high = segments.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (segments[middle].start <= time) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return low;
}

/**
 * The segment of a lane at `time`. Changes mode: the bar from `start` to `end`. Samples
 * mode: the cell of `cellWidth` milliseconds centred on its sample time.
 */
export function findTimelineSegment(lane: TimelineLane, time: number, cellWidth?: number): TimelineSegment | undefined {
  const { segments } = lane;
  const startedCount = countStartedSegments(segments, time);
  const started: TimelineSegment | undefined = segments[startedCount - 1];
  const upcoming: TimelineSegment | undefined = segments[startedCount];
  if (cellWidth == null) {
    return started && time < started.end ? started : undefined;
  }
  const isUpcomingNearer = upcoming && (!started || upcoming.start - time < time - started.start);
  const nearest = isUpcomingNearer ? upcoming : started;
  return nearest && Math.abs(time - nearest.start) <= cellWidth / 2 ? nearest : undefined;
}

/** One row for each lane with a segment. */
function buildLaneRows(
  model: TimelineModel,
  findSegment: (lane: TimelineLane, index: number) => TimelineSegment | undefined
): TooltipRow[] {
  return model.lanes.flatMap((lane, index) => {
    const segment = findSegment(lane, index);
    if (!segment) {
      return [];
    }
    const source = { field: lane.field, rowIndex: segment.rowIndex };
    return [{ color: segment.color, label: lane.name, value: segment.text, source }];
  });
}

/**
 * The "All" tooltip of the timeline at the pointer, as core's `StateTimelineTooltip` in Multi mode:
 * one row per lane with the state at `time`. A lane with no state there (a gap) has no row.
 * The header is the start of the state of the hovered lane, or of the first lane with a state at `time`.
 * With no state at `time`, there is no tooltip.
 * https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/state-timeline/StateTimelineTooltip.tsx
 */
export function buildTimelineMultiTooltipModel(
  model: TimelineModel,
  ctx: TimelineTooltipContext,
  cellWidth?: number
): (time: number, hoveredLane: number) => TooltipModel | null {
  return (time, hoveredLane) => {
    const segments = model.lanes.map((lane) => findTimelineSegment(lane, time, cellWidth));
    const hovered = segments[hoveredLane];
    const header = hovered ?? segments.find((segment) => segment != null);
    if (!header) {
      return null;
    }
    const rows = buildLaneRows(model, (_, index) => segments[index]);
    const source = hovered && { field: model.lanes[hoveredLane].field, rowIndex: hovered.rowIndex };
    return { header: timeHeader(header.start, ctx.timeZone), rows, source };
  };
}

/**
 * The state of a lane at `time`. The end of a state is not part of the state, so no lane has one at the right edge of
 * the plot (`rangeEnd`). The last state stays there.
 */
function findStateInRange({ segments }: TimelineLane, time: number, rangeEnd: number): TimelineSegment | undefined {
  const started: TimelineSegment | undefined = segments[countStartedSegments(segments, time) - 1];
  return started && (time < started.end || started.end >= rangeEnd) ? started : undefined;
}

/** The sample time nearest to `time` in all the lanes, at most half a `sampleInterval` away. */
function findNearestSampleTime({ lanes, sampleInterval }: TimelineModel, time: number): number | undefined {
  let nearest: number | undefined;
  for (const lane of lanes) {
    const start = findTimelineSegment(lane, time, sampleInterval)?.start;
    if (start != null && (nearest == null || Math.abs(start - time) < Math.abs(nearest - time))) {
      nearest = start;
    }
  }
  return nearest;
}

/** A cell width of 0 finds only a sample at exactly that time, so all the rows are of the sample in the header. */
const SAMPLE_TIME_ONLY = 0;

/**
 * The tooltip at the time of another panel. The rows come from the lanes and not from the tooltip of ECharts, because
 * its `axis` trigger gives the start of the nearest bar and not `time`, so a long bar would show the wrong state.
 * https://echarts.apache.org/en/option.html#tooltip.trigger
 */
export function buildTimelineSyncedTooltipModel(
  model: TimelineModel,
  time: number,
  { timeZone, rangeEnd }: { timeZone: string; rangeEnd: number }
): TooltipModel | null {
  if (model.sampleInterval == null) {
    const rows = buildLaneRows(model, (lane) => findStateInRange(lane, time, rangeEnd));
    return rows.length > 0 ? { header: timeHeader(time, timeZone), rows } : null;
  }
  const sampleTime = findNearestSampleTime(model, time);
  if (sampleTime == null) {
    return null;
  }
  const rows = buildLaneRows(model, (lane) => findTimelineSegment(lane, sampleTime, SAMPLE_TIME_ONLY));
  return { header: timeHeader(sampleTime, timeZone), rows };
}
