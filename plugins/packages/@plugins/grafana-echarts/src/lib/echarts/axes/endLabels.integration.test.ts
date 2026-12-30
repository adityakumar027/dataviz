import { type EChartsOption, type GridComponentOption } from 'echarts';
import { type ValueAxisBaseOption } from 'echarts/types/src/coord/axisCommonTypes';
import { type EChartsType, init } from 'lib/echarts/echarts';
import { registerTestFamily } from 'test/registerTestFamily';
import { getHeatmapGrid, OUTER_BOUNDS_GRID } from 'lib/echarts/grid/grid';

registerTestFamily('cartesian');

const WIDTH = 400;
const GRID = getHeatmapGrid({ right: 0, bottom: 0 }, undefined);
const TOP = Number(GRID.top);
const TOUCH = 0.1;

interface Overrides {
  yAxis?: Pick<ValueAxisBaseOption, 'show' | 'inverse'>;
  axisLabel?: ValueAxisBaseOption['axisLabel'];
  grid?: GridComponentOption;
}

const getOption = (rows: number, { yAxis, axisLabel, grid }: Overrides = {}): EChartsOption => {
  const customValues = Array.from({ length: rows + 1 }, (_, i) => i);
  return {
    animation: false,
    grid: { ...GRID, ...grid },
    xAxis: { type: 'value', axisLabel: { show: false }, axisTick: { show: false } },
    yAxis: {
      type: 'value',
      min: 0,
      max: rows,
      axisTick: { show: true, customValues },
      axisLabel: {
        customValues,
        formatter: (value) => `b${value}`,
        hideOverlap: true,
        showMinLabel: true,
        showMaxLabel: true,
        ...axisLabel,
      },
      ...yAxis,
    },
    series: [{ type: 'line', data: [[0, 0]] }],
  };
};

describe('registerAxisEndLabels', () => {
  let dom: HTMLDivElement;
  let chart: EChartsType;

  beforeEach(() => {
    dom = document.createElement('div');
    document.body.appendChild(dom);
    chart = init(dom, undefined, { renderer: 'canvas', width: WIDTH, height: 300 });
  });

  afterEach(() => {
    chart.dispose();
    dom.remove();
  });

  const setOption = (option: EChartsOption) => chart.setOption(option, { notMerge: true });
  const setPlotHeight = (height: number) => chart.resize({ width: WIDTH, height: TOP + height });

  const readAxis = () => {
    const boxes = new Map<number, { top: number; bottom: number }>();
    const ticks: number[] = [];
    for (const element of chart.getZr().storage.getDisplayList(true)) {
      const text = 'text' in element.style ? String(element.style.text) : '';
      if (/^b\d+$/.test(text)) {
        const value = Number(text.slice(1));
        const { y, height } = element.getBoundingRect();
        const top = (element.getComputedTransform()?.[5] ?? 0) + y;
        const box = boxes.get(value) ?? { top, bottom: top };
        boxes.set(value, { top: Math.min(box.top, top), bottom: Math.max(box.bottom, top + height) });
      }
      if (element.anid?.startsWith('ticks_')) {
        ticks.push(Number(element.anid.slice('ticks_'.length)));
      }
    }
    const sorted = [...boxes.values()].sort((a, b) => a.top - b.top);
    return {
      labels: [...boxes.keys()].sort((a, b) => a - b),
      ticks: ticks.sort((a, b) => a - b),
      overlap: sorted.some((box, i) => i > 0 && sorted[i - 1].bottom - box.top > TOUCH),
    };
  };

  const hasEndLabels = (rows: number) => {
    const { labels, overlap } = readAxis();
    return labels[0] === 0 && labels[labels.length - 1] === rows && !overlap;
  };

  const rowCounts = Array.from({ length: 79 }, (_, i) => i + 2);
  const threeLines = (value: number) => Array.from({ length: value % 9 ? 1 : 3 }, () => `b${value}`).join('\n');

  it.each<[string, number, Overrides]>([
    ['a 20 px plot', 20, {}],
    ['a 60 px plot', 60, {}],
    ['a 270 px plot', 270, {}],
    ['a reversed axis', 140, { yAxis: { inverse: true } }],
    ['a grid with outer bounds', 140, { grid: OUTER_BOUNDS_GRID }],
    ['labels with more than one line', 140, { axisLabel: { formatter: threeLines } }],
  ])('draws both end labels and no overlap for 2 to 80 rows in %s', (_name, height, overrides) => {
    setPlotHeight(height);
    const failed = rowCounts.filter((rows) => {
      setOption(getOption(rows, overrides));
      return !hasEndLabels(rows);
    });
    expect(failed).toEqual([]);
  });

  it('draws both end labels after a resize with no new option', () => {
    setOption(getOption(59));
    const heights = Array.from({ length: 40 }, (_, i) => 20 + i * 11);
    const failed = heights.filter((height) => {
      setPlotHeight(height);
      return !hasEndLabels(59);
    });
    expect(failed).toEqual([]);
  });

  it('draws a tick for each drawn label only', () => {
    setPlotHeight(140);
    for (const rows of rowCounts) {
      setOption(getOption(rows));
      const { labels, ticks } = readAxis();
      expect(labels.length).toBeGreaterThan(1);
      expect(ticks).toEqual(labels);
    }
  });

  it('hides only the labels that overlap the last label', () => {
    setPlotHeight(79.6);
    setOption(getOption(20));
    expect(readAxis().labels).toEqual([0, 3, 6, 9, 12, 15, 20]);
  });

  it('draws the first label only when two labels do not fit', () => {
    setOption(getOption(20));
    setPlotHeight(10);
    expect(readAxis().labels).toEqual([0]);
  });

  it.each(['showMinLabel', 'showMaxLabel'])('keeps the labels of ECharts with no %s', (key) => {
    setPlotHeight(140);
    const drawn = rowCounts.filter((rows) => {
      setOption(getOption(rows, { axisLabel: { [key]: undefined } }));
      return hasEndLabels(rows);
    });
    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.length).toBeLessThan(rowCounts.length);
  });

  it('draws no labels on a hidden axis', () => {
    setOption(getOption(59));
    expect(readAxis().labels.length).toBeGreaterThan(1);
    setOption(getOption(59, { yAxis: { show: false } }));
    expect(readAxis().labels).toEqual([]);
  });
});
