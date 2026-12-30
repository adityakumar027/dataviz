import {
  createTheme,
  type DataFrame,
  type FieldConfigSource,
  FieldType,
  type LinkModel,
  toDataFrame,
} from '@grafana/data';
import { TooltipDisplayMode } from '@grafana/schema';
import { SeriesVisibilityChangeMode } from '@grafana/ui';
import { screen } from '@testing-library/react';
import { type EChartsType } from 'echarts';
import { type SeriesType } from 'editor/types';
import { toggleSeriesVisibilityConfig } from 'lib/grafana/fields/seriesConfig';
import { clickAt, dispatch, renderTooltipPanel, tooltipEl, tooltipText } from 'test/tooltipPointer';
import { type PanelOptions } from 'types';

const theme = createTheme();
const palette = theme.visualization.palette.map((name) => theme.visualization.getColorByName(name));

const withLinks = (frame: DataFrame, links: Record<string, { title: string; oneClick?: boolean }>): DataFrame => {
  for (const field of frame.fields) {
    const link = links[field.name];
    if (link) {
      const href = `http://example.com/${field.name}`;
      field.config = { ...field.config, links: [{ title: link.title, url: href, oneClick: link.oneClick }] };
      field.getLinks = () => [{ ...link, href, target: '_blank', origin: field } as LinkModel];
    }
  }
  return frame;
};

const xyFrame = () =>
  toDataFrame({
    fields: [
      { name: 'host', type: FieldType.string, values: ['web-1', 'web-2', 'web-3'] },
      { name: 'duration', type: FieldType.number, values: [1, 2, 10], config: { unit: 'ms', decimals: 1 } },
      { name: 'size', type: FieldType.number, values: [5, 8, 30] },
      { name: 'count', type: FieldType.number, values: [12, 9, 22] },
    ],
  });

const renderPanel = (
  frame: DataFrame,
  options: Partial<PanelOptions> = {},
  fieldConfig?: FieldConfigSource,
  seriesType: SeriesType = 'scatter'
) =>
  renderTooltipPanel({
    frames: [frame],
    seriesType,
    family: 'cartesian',
    options: { animation: { enabled: false }, ...options },
    fieldConfig,
  });

const hover = async (chart: EChartsType, seriesIndex: number, point: [number, number]) => {
  const [x, y] = chart.convertToPixel({ seriesIndex }, point);
  await dispatch(chart, 'mousemove', x, y);
  return [x, y] as const;
};

const headerMarkers = () =>
  [...(tooltipEl()?.querySelectorAll<HTMLElement>('div') ?? [])]
    .filter((div) => div.style.backgroundColor !== '' && div.childElementCount === 0)
    .map((div) => `${div.style.backgroundColor} ${getComputedStyle(div).width}`);

const rgb = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `rgb(${r}, ${g}, ${b})`;
};

describe('scatter on a number x axis: tooltip of a point (#1067)', () => {
  let opened: string[];
  const onDocumentClick = (event: MouseEvent) => {
    if (event.target instanceof HTMLAnchorElement) {
      opened.push(`${event.target.host}${event.target.pathname}`);
      event.preventDefault();
    }
  };
  beforeEach(() => {
    opened = [];
    document.addEventListener('click', onDocumentClick);
  });
  afterEach(() => document.removeEventListener('click', onDocumentClick));

  it('shows the series name with the point color, then X, Y and the other fields of the row', async () => {
    const chart = await renderPanel(xyFrame());
    await hover(chart, 1, [10, 22]);
    expect(tooltipText()).toBe('countduration10.0 mscount22hostweb-3');
    expect(headerMarkers()).toEqual([`${rgb(palette[1])} 8px`]);
  });

  it('draws the All mode as Single', async () => {
    const chart = await renderPanel(xyFrame(), {
      tooltip: { mode: TooltipDisplayMode.Multi },
    } as Partial<PanelOptions>);
    await hover(chart, 0, [10, 30]);
    expect(tooltipText()).toBe('sizeduration10.0 mssize30hostweb-3');
  });

  it('shows the data links of the Y field only in the pinned footer', async () => {
    const frame = withLinks(xyFrame(), {
      host: { title: 'HostLink' },
      duration: { title: 'XLink' },
      size: { title: 'SizeLink' },
      count: { title: 'CountLink' },
    });
    const chart = await renderPanel(frame);
    const [x, y] = await hover(chart, 1, [10, 22]);
    expect(screen.queryByText('CountLink')).toBeNull();
    await clickAt(chart, x, y);
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
    expect(screen.getByText('CountLink')).toBeInTheDocument();
    expect(['HostLink', 'XLink', 'SizeLink'].map((title) => screen.queryByText(title))).toEqual([null, null, null]);
  });

  it('opens a one-click link of the Y field on a click and does not pin, as core', async () => {
    const chart = await renderPanel(withLinks(xyFrame(), { count: { title: 'CountOne', oneClick: true } }));
    const [x, y] = await hover(chart, 1, [10, 22]);
    expect(tooltipText()).toContain('Click to open CountOne');
    await clickAt(chart, x, y);
    expect(opened).toEqual(['example.com/count']);
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();

    const [sx, sy] = await hover(chart, 0, [10, 30]);
    expect(tooltipText()).not.toContain('Click to open');
    await clickAt(chart, sx, sy);
    expect(opened).toEqual(['example.com/count']);
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });

  it('keeps the X row and the other fields after a legend click that hides all the series but one', async () => {
    const onlyCount = toggleSeriesVisibilityConfig(
      { defaults: {}, overrides: [] },
      'count',
      SeriesVisibilityChangeMode.ToggleSelection,
      ['size', 'count']
    );
    const chart = await renderPanel(xyFrame(), {}, onlyCount);
    await hover(chart, 0, [10, 22]);
    expect(tooltipText()).toBe('countduration10.0 mscount22hostweb-3');
  });

  it('opens a one-click link on a line of a time axis too', async () => {
    const start = 1783140694497;
    const frame = withLinks(
      toDataFrame({
        fields: [
          { name: 'time', type: FieldType.time, values: [start, start + 600_000, start + 1_200_000] },
          { name: 'value', type: FieldType.number, values: [1, 5, 3] },
        ],
      }),
      { value: { title: 'ValueOne', oneClick: true } }
    );
    const chart = await renderPanel(frame, {}, undefined, 'line');
    const [x, y] = await hover(chart, 0, [start + 600_000, 5]);
    expect(tooltipText()).toContain('Click to open ValueOne');
    await clickAt(chart, x, y);
    expect(opened).toEqual(['example.com/value']);
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
  });
});
