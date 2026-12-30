import { createTheme, FieldColorModeId, FieldType, getDisplayProcessor, toDataFrame } from '@grafana/data';
import { SortOrder } from '@grafana/schema';
import { type HierarchyData, type HierarchyNode } from 'lib/echarts/converters/hierarchy';
import { type HierarchyTreeItem } from 'lib/echarts/tooltip/types';
import { type PanelOptions } from 'types';
import { getFlameGraphSeries, getFlameGraphViewport } from './flameGraph';
import { getPackageColor } from './flameGraphColors';
import { type HierarchySeriesContext, makeHierarchyColorResolver } from './hierarchy';

const theme = createTheme();

/** The value field with a color scheme, as the panel gets it from Grafana. */
const valueField = (color: { mode: FieldColorModeId; fixedColor?: string }) => {
  const config = { min: 0, max: 100, color };
  const [field] = toDataFrame({ fields: [{ name: 'value', type: FieldType.number, values: [0, 100], config }] }).fields;
  return { ...field, display: getDisplayProcessor({ field, theme }) };
};

const node = (name: string, value: number | null, children?: HierarchyNode[]) => ({ name, value, children });
const chain = (levels: number) =>
  Array.from({ length: levels - 1 }).reduce<HierarchyNode>((child) => node('call', 1, [child]), node('leaf', 1));

const profile: HierarchyData = {
  roots: [node('total', 100, [node('render', 60, [node('draw', 40)]), node('io', 30), node('idle', 0)])],
};

const rootAtBottom = { options: { flameGraphDirection: 'rootAtBottom' } as PanelOptions };

interface DrawnRect {
  shape: { x: number; y: number; width: number };
  style: { fill: string; opacity: number };
}

function draw(
  { roots }: HierarchyData,
  overrides: Partial<HierarchySeriesContext> = {},
  viewRoot?: string,
  plot: { height?: number; top?: number } = {}
) {
  const ctx = {
    theme,
    options: {},
    formatValue: (value) => ({ text: String(value) }),
    fieldConfig: { defaults: {}, overrides: [] },
    ...overrides,
  } as HierarchySeriesContext;
  const series = getFlameGraphSeries({ roots }, ctx, { width: 1000, viewRoot, ...plot });
  return (series.data as HierarchyTreeItem[]).map(({ id, name }, dataIndex) => {
    const element = series.renderItem?.({ dataIndex } as never, {} as never) as unknown as DrawnRect & {
      children?: [DrawnRect, { style: { text: string; fill: string; x: number; align?: string } }];
    };
    const [{ shape, style }, label] = element.children ?? [element];
    const box = [shape.x, shape.y, shape.width].map((px) => Number(px.toFixed(3)));
    const { text, fill: textFill, x: textX, align } = label?.style ?? {};
    return { id, name, box, ...style, text, textFill, textX, align };
  });
}

const boxes = (...args: Parameters<typeof draw>) => draw(...args).map(({ name, box }) => [name, ...box]);
const idOf = (data: HierarchyData, name: string, nth = 0) => draw(data).filter((frame) => frame.name === name)[nth].id;

describe('flame graph layout', () => {
  it('gives each frame the place and the width that core gives it', () => {
    expect(boxes(profile)).toEqual([
      ['total', 0.5, 0, 999],
      ['render', 0.5, 22, 599],
      ['draw', 0.5, 44, 399],
      ['io', 600.5, 22, 299],
    ]);
  });

  it('does not draw a frame under 0.5 px or the frames below it', () => {
    const narrow = node('half px', 5, [node('under half px', 4, [node('below', 4)])]);
    const roots = [node('total', 10_000, [node('wide', 9_990, [node('ten px', 100)]), narrow])];
    expect(boxes({ roots })).toEqual([
      ['total', 0.5, 0, 999],
      ['wide', 0.5, 22, 998],
      ['ten px', 0, 44, 10],
      ['half px', 999, 22, 0.5],
    ]);
  });

  it('draws nothing for the value 0, and gives no width to null, a negative number and NaN', () => {
    expect(draw({ roots: [node('total', 0)] })).toEqual([]);
    const roots = [node('a', 50), node('null', null), node('negative', -20), node('NaN', NaN), node('b', 50)];
    expect(boxes({ roots })).toEqual([
      ['a', 0.5, 0, 499],
      ['b', 500.5, 0, 499],
    ]);
  });

  it('keeps the order of the data with the Sort option, and leaves out a root that the legend hides', () => {
    const roots = [node('small', 10), node('hidden', 50), node('large', 90)];
    const options = { sort: SortOrder.Descending } as PanelOptions;
    expect(boxes({ roots }, { options, hiddenRoots: new Set(['hidden']) })).toEqual([
      ['small', 0.5, 0, 99],
      ['large', 100.5, 0, 899],
    ]);
  });

  it('draws a profile with more levels than the call stack', () => {
    expect(draw({ roots: [chain(20_000)] })).toHaveLength(20_000);
  });

  it('makes no data item for a row below the plot, and one for a row that the plot cuts', () => {
    expect(draw({ roots: [chain(100)] }, {}, undefined, { height: 10 * 22 })).toHaveLength(10);
    expect(draw({ roots: [chain(100)] }, {}, undefined, { height: 10 * 22 + 1 })).toHaveLength(11);
  });

  it('draws only the rows of the window of the chart that the plot shows, at their place in the window', () => {
    const tops = boxes({ roots: [chain(100)] }, {}, undefined, { top: 50 * 22 + 11, height: 220 }).map(([, , y]) => y);
    expect(tops).toEqual(Array.from({ length: 11 }, (_, row) => row * 22 - 11));
  });

  it.each([
    ['a plot of 260 px', 260, [239, 217, 195, 217]],
    ['a plot with no height, as high as its levels', undefined, [45, 23, 1, 23]],
  ])('stacks the levels up from the lower edge of %s, with the root at the bottom', (_, height, tops) => {
    expect(boxes(profile, rootAtBottom, undefined, { height }).map(([, , y]) => y)).toEqual(tops);
  });

  it('draws the same rows of a window from its lower edge up, with the root at the bottom', () => {
    const plot = { top: 50 * 22 + 11, height: 220 };
    const tops = boxes({ roots: [chain(100)] }, rootAtBottom, undefined, plot).map(([, , y]) => y);
    expect(tops).toEqual(Array.from({ length: 11 }, (_, row) => 210 - row * 22));
  });
});

describe('flame graph height', () => {
  it('is 22 px high for each level, also with more levels than a browser can draw on one canvas', () => {
    expect(getFlameGraphViewport(profile)).toEqual({ minHeight: 66, isZoomed: false });
    expect(getFlameGraphViewport({ roots: [chain(2500)] }).minHeight).toBe(2500 * 22);
  });

  it('has only the rows of the zoomed branch, so a deeper sibling adds no empty rows', () => {
    // A root, a frame with no children, and a sibling of 2,500 levels.
    const data = { roots: [node('total', 2, [node('io', 1), chain(2500)])] };
    expect(getFlameGraphViewport(data, undefined, idOf(data, 'io'))).toEqual({ minHeight: 2 * 22, isZoomed: true });
    expect(getFlameGraphViewport(data)).toEqual({ minHeight: 2501 * 22, isZoomed: false });
  });

  it.each([
    ['a frame with children', 'render', 4],
    ['a frame below it', 'draw', 4],
    ['a frame with no children', 'io', 3],
    ['the deeper sibling', 'call', 11],
  ])('has a row for each frame above %s and for each level from it down', (_, name, rows) => {
    const render = node('render', 2, [node('draw', 1, [node('paint', 1)]), node('io', 1)]);
    const data = { roots: [node('total', 3, [render, chain(10)])] };
    expect(getFlameGraphViewport(data, undefined, idOf(data, name)).minHeight).toBe(rows * 22);
  });

  it('has only the rows of the zoomed root when there are several roots', () => {
    const data = { roots: [node('shallow', 1, [node('leaf', 1)]), node('deep', 1, [chain(10)])] };
    expect(getFlameGraphViewport(data).minHeight).toBe(11 * 22);
    const zoomed = getFlameGraphViewport(data, undefined, idOf(data, 'shallow'));
    expect(zoomed).toEqual({ minHeight: 2 * 22, isZoomed: true });
  });
});

describe('flame graph zoom', () => {
  it('fills the width with the focused frame, below its dimmed ancestors', () => {
    const id = idOf(profile, 'render');
    expect(boxes(profile, {}, id)).toEqual([
      ['total', 0.5, 0, 999],
      ['render', 0.5, 22, 999],
      ['draw', 0.5, 44, 665.667],
    ]);
    expect(draw(profile, {}, id).map(({ opacity }) => opacity)).toEqual([0.6, 1, 1]);
    expect(getFlameGraphViewport(profile, undefined, id).isZoomed).toBe(true);
  });

  it('tells two frames with one name and one parent apart', () => {
    const same = [node('same', 50, [node('first', 50)]), node('same', 50, [node('second', 50)])];
    const twins = { roots: [node('total', 100, same)] };
    expect(draw(twins, {}, idOf(twins, 'same', 1)).map(({ name }) => name)).toEqual(['total', 'same', 'second']);
  });

  it.each([
    ['is not in the data', '["gone",0]'],
    ['is the only root', '["total",0]'],
    ['has the value 0', '["total",0]["idle",0]'],
  ])('shows the full graph when the focused frame %s', (_, id) => {
    expect(boxes(profile, {}, id)).toEqual(boxes(profile));
    expect(getFlameGraphViewport(profile, undefined, id)).toEqual(getFlameGraphViewport(profile));
  });

  it('gives the label of a dimmed frame the contrast of the color that the panel shows', () => {
    const light = createTheme({ colors: { mode: 'light' } });
    const green = valueField({ mode: FieldColorModeId.Fixed, fixedColor: 'green' });
    const [total] = draw(profile, { theme: light, valueFields: [green] });
    const [dimmed] = draw(profile, { theme: light, valueFields: [green] }, idOf(profile, 'render'));
    // White text on the green of the light theme, and dark text on the light green that the panel shows at 60%.
    expect([dimmed.fill, dimmed.opacity]).toEqual([total.fill, 0.6]);
    expect([total.textFill, dimmed.textFill]).toEqual([theme.colors.text.maxContrast, light.colors.text.maxContrast]);
  });
});

describe('flame graph labels and colors', () => {
  const texts = (data: HierarchyData, displayLabels?: PanelOptions['displayLabels']) =>
    draw(data, { options: { displayLabels } as PanelOptions }).map(({ text }) => text);

  it('writes the selected label parts on one line, from a width of 20 px', () => {
    expect(texts(profile)).toEqual(['total', 'render', 'draw', 'io']);
    expect(texts(profile, ['percent', 'name', 'value'])[1]).toBe('render 60 60%');
    expect(texts(profile, [])).toEqual([undefined, undefined, undefined, undefined]);
    expect(texts({ roots: [node('a', 959), node('b', 21), node('c', 20)] })).toEqual(['a', 'b', undefined]);
  });

  it.each([
    ['github.com/grafana/mimir/pkg/storegateway.(*BucketStore).Series', 'storegateway.(*BucketStore).Series'],
    ['encoding/json.(*structEncoder).(encoding/json.encode)-fm', 'json.(*structEncoder).(encoding/json.encode)-fm'],
    ['java/util/concurrent/ThreadPoolExecutor$Worker.run', 'ThreadPoolExecutor$Worker.run'],
    ['(*conn).serve', '(*conn).serve'],
    ['var/log/', 'log/'],
  ])('writes %s as %s with the Symbol label Name, and keeps the name of the frame', (symbol, label) => {
    const [frame] = draw({ roots: [node(symbol, 1)] }, { options: { flameGraphSymbolLabel: 'name' } as PanelOptions });
    expect([frame.name, frame.text]).toEqual([symbol, label]);
  });

  const labelAlignedRight = (width: number, name: string, displayLabels?: PanelOptions['displayLabels']) => {
    const options = { flameGraphTextAlign: 'right', displayLabels } as PanelOptions;
    const roots = [node(name, width), node('rest', 1000 - width)];
    const [{ text, textX, align = 'left' }] = draw({ roots }, { options, formatValue: () => ({ text: '1.23 GiB' }) });
    return [text, align, textX];
  };

  it.each([
    [21, 'runtime.mcall', 'll'],
    [60, 'runtime.mcall', 'me.mcall'],
    [81, 'runtime.mcall', 'untime.mcall'],
    [70, 'net/http.serve\nconn', 'serve conn'],
  ])('writes in a frame of %i px the longest end of %j that fits, with the Text align Right', (width, name, end) => {
    expect(labelAlignedRight(width, name)).toEqual([end, 'right', width - 4.5]);
  });

  it('does not cut an emoji in two with the Text align Right', () => {
    const monospace = createTheme({ typography: { fontFamily: 'monospace' } });
    const options = { flameGraphTextAlign: 'right' } as PanelOptions;
    const [{ text }] = draw({ roots: [node('🔥🔥🔥🔥', 50), node('rest', 950)] }, { options, theme: monospace });
    expect(text).toBe('🔥');
  });

  it('writes a name that fits from the left with the Text align Right, and only then its value', () => {
    expect(labelAlignedRight(82, 'runtime.mcall')).toEqual(['runtime.mcall', 'left', 4.5]);
    expect(labelAlignedRight(82, 'runtime.mcall', ['name', 'value'])).toEqual(['runtime.mcall 1.23 GiB', 'left', 4.5]);
    expect(labelAlignedRight(81, 'runtime.mcall', ['name', 'value'])).toEqual(['untime.mcall', 'right', 76.5]);
    expect(labelAlignedRight(21, 'runtime.mcall', ['value'])).toEqual(['1.23 GiB', 'left', 4.5]);
  });

  it('gives the functions of one package one color, and one color to the frames up to 10 px', () => {
    const roots = [
      node('main.main', 1000, [
        node('net/http.(*conn).serve', 500, [node('net/http.serverHandler.ServeHTTP', 490), node('io.Copy', 10)]),
        node('runtime.mcall', 490),
        node('runtime.gcBgMarkWorker', 10),
      ]),
    ];
    const fills = Object.fromEntries(draw({ roots }).map(({ name, fill }) => [name, fill]));
    expect(fills['net/http.serverHandler.ServeHTTP']).toBe(fills['net/http.(*conn).serve']);
    expect(fills['net/http.(*conn).serve']).toBe(getPackageColor('net/http.', theme));
    expect(fills['runtime.mcall']).toBe(getPackageColor('runtime.', theme));
    expect(fills['io.Copy']).toBe(fills['runtime.gcBgMarkWorker']);
    expect(new Set(Object.values(fills)).size).toBe(4);
    // A field with no color scheme has the classic palette, the default of the panel.
    const classic = { valueFields: [valueField({ mode: FieldColorModeId.PaletteClassic })] };
    expect(draw({ roots }, classic)).toEqual(draw({ roots }));
  });

  it('gives a frame the fixed color of its name over the color of its package', () => {
    const overrides = [
      {
        matcher: { id: 'byName', options: 'render' },
        properties: [{ id: 'color', value: { mode: FieldColorModeId.Fixed, fixedColor: 'red' } }],
      },
    ];
    const [, render] = draw(profile, { fieldConfig: { defaults: {}, overrides } });
    expect(render.fill).toBe(theme.visualization.getColorByName('red'));
  });

  it.each([
    ['Classic palette (by series name)', { mode: FieldColorModeId.PaletteClassicByName }],
    ['Shades of a color', { mode: FieldColorModeId.Shades, fixedColor: 'blue' }],
  ])('colors the frames as the treemap with the %s color scheme: a frame has the color of its root', (_, color) => {
    const field = valueField(color);
    const resolveColor = makeHierarchyColorResolver(theme, { defaults: {}, overrides: [] }, field);
    const root = (name: string) => node(name, 500, [node(`${name} wide`, 490), node(`${name} narrow`, 10)]);
    const [a, aWide, aNarrow, b, bWide, bNarrow] = draw({ roots: [root('a'), root('b')] }, { valueFields: [field] });
    expect([a.fill, b.fill]).toEqual([resolveColor('a', 500, 0, 0), resolveColor('b', 500, 1, 0)]);
    expect([aWide.fill, bWide.fill]).toEqual([a.fill, b.fill]);
    expect(aNarrow.fill).toBe(bNarrow.fill);
    expect(new Set([a.fill, b.fill, aNarrow.fill]).size).toBe(3);
    expect(aWide.textFill).toBe(theme.colors.getContrastText(a.fill));
  });

  it('colors each frame from its value with a by-value color scheme', () => {
    const field = valueField({ mode: FieldColorModeId.ContinuousGrYlRd });
    const fills = draw(profile, { valueFields: [field] }).map(({ fill }) => fill);
    expect(fills).toEqual([100, 60, 40, 30].map((value) => field.display(value).color));
  });

  it('colors a diff profile by the change of the share of each frame, with any color scheme', () => {
    const diff = (name: string, value: number, valueRight: number, children?: HierarchyNode[]) => ({
      ...node(name, value, children),
      valueRight,
    });
    const roots = [diff('total', 200, 100, [diff('less', 60, 20), diff('same', 40, 20), diff('more', 60, 40)])];
    const colors = ['rgb(148, 142, 142)', 'rgb(74, 156, 71)', 'rgb(148, 142, 142)', 'rgb(200, 0, 0)'];
    expect(draw({ roots }).map(({ fill }) => fill)).toEqual(colors);
    const byValue = { valueFields: [valueField({ mode: FieldColorModeId.ContinuousGrYlRd })] };
    expect(draw({ roots }, byValue).map(({ fill }) => fill)).toEqual(colors);
  });
});
