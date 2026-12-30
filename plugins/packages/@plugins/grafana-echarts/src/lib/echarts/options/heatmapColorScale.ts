import { type GrafanaTheme2 } from '@grafana/data';
import { type GraphicComponentOption } from 'echarts';
import { type HeatmapColorScalePlacement, type HeatmapColorScaleWidth } from 'lib/echarts/options/types';

// The sizes and the tick rules are copied from core:
// https://github.com/grafana/grafana/blob/main/public/app/core/components/ColorScale/ColorScale.tsx
// The maximum length, the padding and the indent are from the panel, and the maximum column width from `VizLayout`:
// https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/heatmap/HeatmapPanel.tsx
// https://github.com/grafana/grafana/blob/main/packages/grafana-ui/src/components/VizLayout/VizLayout.tsx
export const COLOR_SCALE_THICKNESS = 9;
const MAX_LENGTH = 300;
const PADDING = 10;
const SIDE_PADDING = 8;
const LABEL_MARGIN = 8;
const BOTTOM_INDENT = 25;
const LABEL_ROW = 16;
const FONT_SIZE = 11;
const CHAR_WIDTH = 8;
const LABEL_HEIGHT = 15;
const LABEL_GAP = 36;
const VERTICAL_LABEL_GAP = 20;
const MAX_COLUMN_SHARE = 0.6;
const WIDTH_PATTERN = /^\s*(\d+(?:\.\d+)?)(px|%)\s*$/i;

export interface HeatmapColorScaleTick {
  position: number;
  label: string;
}

export interface HeatmapColorScaleLayout {
  orient: 'horizontal' | 'vertical';
  length: number;
  ticks: HeatmapColorScaleTick[];
  right: number;
  bottom: number;
}

export interface HeatmapColorScaleLayoutParams {
  placement: HeatmapColorScalePlacement;
  width?: HeatmapColorScaleWidth;
  min: number;
  max: number;
  format: (value: number) => string;
  plotWidth?: number;
  plotHeight?: number;
}

export function getColorScaleTicks(
  min: number,
  max: number,
  format: (value: number) => string,
  length: number,
  vertical: boolean
): HeatmapColorScaleTick[] {
  const span = max - min;
  const snapToInt = Number.isInteger(min) && Number.isInteger(max);
  const makeTicks = (count: number) =>
    Array.from({ length: count }, (_, i): HeatmapColorScaleTick => {
      const exact = min + (i / (count - 1)) * span;
      const value = snapToInt ? Math.round(exact) : exact;
      return { position: span > 0 ? (value - min) / span : i, label: format(value) };
    });
  const slotSize = (labelLength: number) =>
    vertical ? LABEL_HEIGHT + VERTICAL_LABEL_GAP : labelLength * CHAR_WIDTH + LABEL_GAP;

  let count = 2;
  if (length > 0 && span > 0) {
    count = Math.max(2, Math.floor(length / slotSize(Math.max(format(min).length, format(max).length))));
  }
  let ticks = makeTicks(count);
  while (count > 2) {
    const fits = count * slotSize(Math.max(...ticks.map(({ label }) => label.length))) <= length;
    const distinct = new Set(ticks.map(({ label }) => label)).size === count;
    if (fits && distinct) {
      break;
    }
    ticks = makeTicks(--count);
  }
  return ticks;
}

function getColumnWidth(width: HeatmapColorScaleWidth | undefined, fit: number, plotWidth: number | undefined) {
  const total = plotWidth ?? Infinity;
  if (typeof width === 'number' && width > 0) {
    return Math.min(width, total * MAX_COLUMN_SHARE);
  }
  const size = typeof width === 'string' ? WIDTH_PATTERN.exec(width) : null;
  const percent = size?.[2] === '%';
  if (size && (!percent || plotWidth != null)) {
    const value = Number(size[1]);
    return Math.min(percent ? (value / 100) * total : value, total);
  }
  return Math.min(fit, total * MAX_COLUMN_SHARE);
}

export function getHeatmapColorScaleLayout({
  placement,
  width,
  min,
  max,
  format,
  plotWidth,
  plotHeight,
}: HeatmapColorScaleLayoutParams): HeatmapColorScaleLayout | undefined {
  if (placement === 'none') {
    return undefined;
  }
  if (placement === 'bottom') {
    const length = Math.max(0, Math.min((plotWidth ?? Infinity) - BOTTOM_INDENT, MAX_LENGTH));
    return {
      orient: 'horizontal',
      length,
      ticks: getColorScaleTicks(min, max, format, length, false),
      right: 0,
      bottom: 2 * PADDING + COLOR_SCALE_THICKNESS + LABEL_ROW,
    };
  }
  const length = Math.max(0, Math.min(plotHeight ?? Infinity, MAX_LENGTH) - 2 * PADDING);
  const ticks = getColorScaleTicks(min, max, format, length, true);
  const labelWidth = Math.max(...ticks.map(({ label }) => label.length)) * CHAR_WIDTH;
  const fit = 2 * SIDE_PADDING + COLOR_SCALE_THICKNESS + LABEL_MARGIN + labelWidth;
  return { orient: 'vertical', length, ticks, right: getColumnWidth(width, fit, plotWidth), bottom: 0 };
}

export function getHeatmapColorScaleBarPosition(
  layout: HeatmapColorScaleLayout,
  overhang: { side: number; end: number }
): { left?: number; right?: number; top?: 'middle'; bottom?: number } {
  if (layout.orient === 'horizontal') {
    return { left: BOTTOM_INDENT - overhang.end, bottom: PADDING + LABEL_ROW - overhang.side };
  }
  return { right: layout.right - SIDE_PADDING - COLOR_SCALE_THICKNESS - overhang.side, top: 'middle' };
}

export function getHeatmapColorScaleLabels(
  layout: HeatmapColorScaleLayout,
  theme: GrafanaTheme2
): GraphicComponentOption {
  const style = {
    fill: theme.colors.text.disabled,
    fontSize: FONT_SIZE,
    fontFamily: theme.typography.fontFamily,
  };
  const group = { type: 'group', bounding: 'raw', silent: true } as const;
  const last = layout.ticks.length - 1;
  if (layout.orient === 'horizontal') {
    const y = (FONT_SIZE * theme.typography.body.lineHeight) / 2;
    return {
      ...group,
      left: BOTTOM_INDENT,
      bottom: PADDING + LABEL_ROW,
      children: layout.ticks.map(({ position, label }, i) => ({
        type: 'text',
        x: position * layout.length,
        y,
        style: {
          ...style,
          text: label,
          align: i === 0 ? 'left' : i === last ? 'right' : 'center',
          verticalAlign: 'middle',
        },
      })),
    };
  }
  return {
    ...group,
    right: layout.right - SIDE_PADDING - COLOR_SCALE_THICKNESS - LABEL_MARGIN,
    top: 'middle',
    height: layout.length,
    children: layout.ticks.map(({ position, label }, i) => ({
      type: 'text',
      x: 0,
      y: (1 - position) * layout.length + (i === 0 ? -FONT_SIZE / 2 : i === last ? FONT_SIZE / 2 : 0),
      style: { ...style, text: label, align: 'left', verticalAlign: 'middle' },
    })),
  };
}
