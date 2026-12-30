import { type Field, FieldType, type LinkModel, toDataFrame } from '@grafana/data';
import { TooltipDisplayMode } from '@grafana/schema';
import { type PanelContext, PanelContextProvider } from '@grafana/ui';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { type TooltipModel } from 'lib/echarts/tooltip/types';
import React from 'react';
import { TOOLTIP_MARKER_ATTR } from './constants';
import { EChartsTooltip, resolveOneClickLink } from './EChartsTooltip';
import { type EChartsTooltipState } from './types';

const model = (over: Partial<TooltipModel> = {}): TooltipModel => ({
  header: { label: '', value: 'MyHeader' },
  rows: [{ label: 'Series A', value: '42', color: '#ff0000' }],
  ...over,
});

const state = (over: Partial<EChartsTooltipState> = {}): EChartsTooltipState => ({
  model: model(),
  position: { x: 10, y: 10 },
  anchor: null,
  visible: true,
  pinned: false,
  pinnedItem: null,
  activeSeriesIndex: null,
  ...over,
});

const renderTooltip = (
  tooltipState: EChartsTooltipState,
  panelContext?: Partial<PanelContext>,
  mode: TooltipDisplayMode = TooltipDisplayMode.Single
) => {
  const ui = <EChartsTooltip state={tooltipState} dismiss={jest.fn()} mode={mode} />;
  return render(
    panelContext ? <PanelContextProvider value={panelContext as PanelContext}>{ui}</PanelContextProvider> : ui
  );
};

const fieldWithLinks = ({ oneClick = false } = {}): Field => {
  const field = toDataFrame({
    fields: [
      {
        name: 'v',
        type: FieldType.number,
        values: [1],
        config: { links: [{ title: 'MyLink', url: 'http://x', oneClick }] },
      },
    ],
  }).fields[0];

  field.getLinks = () => [{ title: 'MyLink', href: 'http://x', target: '_self', origin: field, oneClick } as LinkModel];
  return field;
};

/**
 * A field that says it can be filtered on: the standard `filterable` config, which a
 * datasource sets for its own fields and a user sets with a **Filterable** override.
 *
 * Every filter button in the footer is gated on it (`resolveFilters`), mirroring core's
 * own table cells — so a fixture that leaves it unset offers no filters at all, which is
 * what `hides every filter button for a field that is not filterable` asserts.
 */
const fieldWithLabels = ({ filterable = true } = {}): Field => {
  const field = toDataFrame({ fields: [{ name: 'v', type: FieldType.number, values: [1], config: { filterable } }] })
    .fields[0];
  field.labels = { host: 'web1' };
  return field;
};

describe('EChartsTooltip', () => {
  it('renders nothing when hidden, or without a model / position', () => {
    renderTooltip(state({ visible: false }));
    expect(screen.queryByText('MyHeader')).not.toBeInTheDocument();

    renderTooltip(state({ model: null }));
    expect(screen.queryByText('MyHeader')).not.toBeInTheDocument();

    renderTooltip(state({ position: null }));
    expect(screen.queryByText('MyHeader')).not.toBeInTheDocument();
  });

  it('renders the header and one row per series', () => {
    renderTooltip(state());
    expect(screen.getByText('MyHeader')).toBeInTheDocument();
    expect(screen.getByText('Series A')).toBeInTheDocument();
    expect(screen.getByText('42')).toBeInTheDocument();
  });

  it.each([false, true])('shows the histogram and the color scale under the rows, pinned: %s', (pinned) => {
    const colorScale = { gradient: 'linear-gradient(90deg, red, blue)', min: '1 ms', max: '9 ms', position: 0.25 };
    renderTooltip(state({ model: model({ histogram: { counts: [1, 2], active: 1 }, colorScale }), pinned }));

    const histogram = screen.getByTestId('tooltip-histogram');
    const scale = screen.getByTestId('tooltip-color-scale');
    expect(screen.getByText('42').compareDocumentPosition(histogram)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(histogram.compareDocumentPosition(scale)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(scale).toHaveTextContent('1 ms9 ms');
    expect(scale.querySelector('[style*="left"]')).toHaveStyle({ left: '25%' });
  });

  it('shows the color scale with no marker for a cell with no value', () => {
    renderTooltip(state({ model: model({ colorScale: { gradient: 'none', min: '1', max: '9' } }) }));
    expect(screen.getByTestId('tooltip-color-scale').querySelector('[style*="left"]')).toBeNull();
  });

  it('shows data links in the footer only when pinned', () => {
    const source = { field: fieldWithLinks(), rowIndex: 0 };

    renderTooltip(state({ model: model({ source }), pinned: false }));
    expect(screen.queryByText('MyLink')).not.toBeInTheDocument();

    renderTooltip(state({ model: model({ source }), pinned: true }));
    expect(screen.getByText('MyLink')).toBeInTheDocument();
  });

  it('shows the color of the header as the round marker of core XY chart, and no marker without a color', () => {
    const swatches = () =>
      [...document.querySelectorAll<HTMLElement>(`[${TOOLTIP_MARKER_ATTR}] div`)]
        .filter((div) => div.style.backgroundColor !== '' && div.childElementCount === 0)
        .map((div) => `${div.style.backgroundColor} ${getComputedStyle(div).width} ${getComputedStyle(div).height}`);
    const header = { label: 'size', value: '', color: '#73BF69' };

    const { unmount } = renderTooltip(state({ model: model({ header, rows: [{ label: 'duration', value: '10' }] }) }));
    expect(screen.getByText('size')).toBeInTheDocument();
    expect(swatches()).toEqual(['rgb(115, 191, 105) 8px 8px']);
    unmount();

    renderTooltip(
      state({ model: model({ header: { label: 'size', value: '' }, rows: [{ label: 'a', value: '1' }] }) })
    );
    expect(swatches()).toEqual([]);
  });

  it('shows a one-click link as text on hover, and as an ordinary link when pinned', () => {
    const source = { field: fieldWithLinks({ oneClick: true }), rowIndex: 0 };
    const [link] = source.field.getLinks!({ valueRowIndex: 0 });

    const { unmount } = renderTooltip(state({ model: model({ source }), oneClick: { source, link } }));
    expect(screen.getByText('Click to open MyLink')).toBeInTheDocument();
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument();
    unmount();

    renderTooltip(state({ model: model({ source }), pinned: true }));
    expect(screen.getByRole('menuitem', { name: 'MyLink' })).toHaveAttribute('href', 'http://x');
    expect(screen.queryByText(/Click to open/)).not.toBeInTheDocument();
  });

  it('renders ad-hoc filter buttons that call onAddAdHocFilter when pinned', () => {
    const onAddAdHocFilter = jest.fn();
    const source = { field: fieldWithLabels(), rowIndex: 0 };

    renderTooltip(state({ model: model({ source }), pinned: true }), { onAddAdHocFilter });

    const filterButton = screen.getByRole('button', { name: /Filter for/i });
    fireEvent.click(filterButton);
    expect(onAddAdHocFilter).toHaveBeenCalledWith({ key: 'host', value: 'web1', operator: '=' });
  });

  /** An edge's filters as `relations.ts` states them: the endpoints act as a whole. */
  const edgeFilters = () => {
    const whole = [
      { key: 'source', value: 'gateway' },
      { key: 'target', value: 'db' },
    ];
    return { each: [], filterFor: whole, filterOut: whole };
  };

  /**
   * **The reported gap**: the footer only ever offered positive filters.
   *
   * `VizTooltipFooter` labels every `adHocFilters` entry "Filter for '<value>'"
   * regardless of its operator, so a `!=` cannot go through that list — core's
   * `filterByGroupedLabels` pair is where a negative belongs. See
   * `groupedLabelFilters`.
   */
  it('offers a filter-out button that negates every pair at once', () => {
    const onAddAdHocFilter = jest.fn();

    renderTooltip(state({ model: model({ filters: edgeFilters() }), pinned: true }), {
      onAddAdHocFilter,
    });

    fireEvent.click(screen.getByRole('button', { name: /Filter out this value/i }));
    expect(onAddAdHocFilter).toHaveBeenCalledWith({ key: 'source', value: 'gateway', operator: '!=' });
    expect(onAddAdHocFilter).toHaveBeenCalledWith({ key: 'target', value: 'db', operator: '!=' });
  });

  it('offers a filter-for button covering the whole mark', () => {
    const onAddAdHocFilter = jest.fn();

    renderTooltip(state({ model: model({ filters: edgeFilters() }), pinned: true }), {
      onAddAdHocFilter,
    });

    fireEvent.click(screen.getByRole('button', { name: /Filter on this value/i }));
    expect(onAddAdHocFilter).toHaveBeenNthCalledWith(1, { key: 'source', value: 'gateway', operator: '=' });
    expect(onAddAdHocFilter).toHaveBeenNthCalledWith(2, { key: 'target', value: 'db', operator: '=' });
  });

  /**
   * **The reported duplication.** A mark whose endpoints are offered individually *and* as a
   * group is four buttons for two dimensions, and on a node two of them read identically —
   * `VizTooltipFooter` labels an `adHocFilters` entry by its value alone, so `source=gateway`
   * and `target=gateway` are indistinguishable. Only `each` gets per-pair buttons now.
   */
  it('renders no per-pair button for a pair the grouped set covers', () => {
    renderTooltip(state({ model: model({ filters: edgeFilters() }), pinned: true }), {
      onAddAdHocFilter: jest.fn(),
    });

    expect(screen.queryByRole('button', { name: /Filter for '/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Filter on this value/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Filter out this value/i })).toBeInTheDocument();
  });

  /**
   * The two grouped halves are independent sets, which is what lets a node negate both of its
   * endpoint directions ("everything not touching this node") while asserting only the one
   * that means something (`source=x AND target=x` is self-loops). See `nodeFilters`.
   */
  it('applies a different set for filter-for than for filter-out', () => {
    const onAddAdHocFilter = jest.fn();
    const filters = {
      each: [],
      filterFor: [{ key: 'client', value: 'gateway' }],
      filterOut: [
        { key: 'client', value: 'gateway' },
        { key: 'server', value: 'gateway' },
      ],
    };

    renderTooltip(state({ model: model({ filters }), pinned: true }), { onAddAdHocFilter });

    fireEvent.click(screen.getByRole('button', { name: /Filter on this value/i }));
    expect(onAddAdHocFilter).toHaveBeenCalledTimes(1);
    expect(onAddAdHocFilter).toHaveBeenCalledWith({ key: 'client', value: 'gateway', operator: '=' });

    onAddAdHocFilter.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Filter out this value/i }));
    expect(onAddAdHocFilter).toHaveBeenCalledTimes(2);
  });

  // A model that states its own filters replaces the label walk: relations nodes carry
  // their identity in `field.name`, so deriving from labels as well would offer nothing
  // useful and, on an edge, would re-offer the endpoints under the unmapped keys.
  it('prefers the model’s own filters over the source field’s labels', () => {
    const onAddAdHocFilter = jest.fn();
    const source = { field: fieldWithLabels(), rowIndex: 0 };
    const pairs = [{ key: 'client', value: 'gateway' }];
    const filters = { each: pairs, filterFor: pairs, filterOut: pairs };

    renderTooltip(state({ model: model({ source, filters }), pinned: true }), { onAddAdHocFilter });

    expect(screen.queryByRole('button', { name: /Filter for 'web1'/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Filter for 'gateway'/i }));
    expect(onAddAdHocFilter).toHaveBeenCalledWith({ key: 'client', value: 'gateway', operator: '=' });
  });

  /**
   * **The gate.** `filterable` is what core checks before offering the same buttons on a
   * table cell, and it means "this field can be filtered on at the source". Without it a
   * "Filter for" button writes a key the datasource does not carry — a no-op at best, an
   * empty dashboard at worst.
   */
  it('hides the label-derived filters when the field is not filterable', () => {
    const source = { field: fieldWithLabels({ filterable: false }), rowIndex: 0 };

    renderTooltip(state({ model: model({ source }), pinned: true }), { onAddAdHocFilter: jest.fn() });

    expect(screen.queryByRole('button', { name: /Filter for/i })).not.toBeInTheDocument();
  });

  /**
   * A model that states its own filters has **already** applied the gate, per mark, so its
   * answer is taken as given rather than re-derived from the hovered field. Relations needs
   * that: a node the response only implied has no field for this component to ask, and its
   * opt-in comes from the edges that named it — re-checking here left every node of an
   * edges-only response with no filters at all. See `markFilterable`.
   */
  it('takes a model’s own filters as already gated', () => {
    const onAddAdHocFilter = jest.fn();
    const pairs = [{ key: 'client', value: 'gateway' }];

    // No source at all: the derived-node shape, which has no field to carry `filterable`.
    renderTooltip(
      state({
        model: model({ source: undefined, filters: { each: pairs, filterFor: pairs, filterOut: pairs } }),
        pinned: true,
      }),
      { onAddAdHocFilter }
    );

    fireEvent.click(screen.getByRole('button', { name: /Filter for 'gateway'/i }));
    expect(onAddAdHocFilter).toHaveBeenCalledWith({ key: 'client', value: 'gateway', operator: '=' });
  });

  // Data links are the field's own config rather than a claim about the query, so the
  // gate does not touch them: `fieldWithLinks` is not filterable and still links.
  it('still shows data links for a field that is not filterable', () => {
    const source = { field: fieldWithLinks(), rowIndex: 0 };

    renderTooltip(state({ model: model({ source }), pinned: true }), { onAddAdHocFilter: jest.fn() });

    expect(screen.getByText('MyLink')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Filter/i })).not.toBeInTheDocument();
  });

  it('resolves the footer from the clicked row in multi-row (All) tooltips', () => {
    const source = { field: fieldWithLinks(), rowIndex: 0 };
    const multiModel = model({
      source: undefined,
      rows: [
        { label: 'Series A', value: '1', seriesIndex: 0 },
        { label: 'Series B', value: '2', seriesIndex: 1, source },
      ],
    });

    // Pinned via an empty-grid click (no element): no footer.
    renderTooltip(state({ model: multiModel, pinned: true, pinnedItem: null }));
    expect(screen.queryByText('MyLink')).not.toBeInTheDocument();

    // Pinned on series B's element: B's data links show.
    renderTooltip(state({ model: multiModel, pinned: true, pinnedItem: { seriesIndex: 1, dataIndex: 0 } }));
    expect(screen.getByText('MyLink')).toBeInTheDocument();
  });

  it('resolves the footer from rows of one series when pinned without a chart item', () => {
    const source = { field: fieldWithLinks(), rowIndex: 0 };
    const singleItemModel = model({
      source: undefined,
      rows: [
        { label: 'Speed', value: '80', seriesIndex: 0, source },
        { label: 'Power', value: '70', seriesIndex: 0 },
      ],
    });

    renderTooltip(state({ model: singleItemModel, pinned: true, pinnedItem: null }));
    expect(screen.getByText('MyLink')).toBeInTheDocument();
  });

  it('emphasises the proximity-focused row in All mode only', () => {
    const multiModel = model({
      source: undefined,
      rows: [
        { label: 'Series A', value: '1', color: '#f00', seriesIndex: 0 },
        { label: 'Series B', value: '2', color: '#0f0', seriesIndex: 1 },
      ],
    });
    // `VizTooltipRow` marks the active row by adding a class to its *label*.
    // Comparing the two labels' classes detects that without depending on
    // emotion's generated names or on jsdom resolving the cascade.
    const labelClasses = (label: string) => screen.getByText(label).className;
    const emphasisDiffers = () => labelClasses('Series A') !== labelClasses('Series B');

    const { unmount } = renderTooltip(
      state({ model: multiModel, activeSeriesIndex: 1 }),
      undefined,
      TooltipDisplayMode.Multi
    );
    expect(emphasisDiffers()).toBe(true);
    // ...and it is B, the focused series, that carries the extra class.
    expect(labelClasses('Series B').split(' ').length).toBeGreaterThan(labelClasses('Series A').split(' ').length);
    unmount();

    // Nothing within the focus band -> no row is emphasised.
    const { unmount: unmount2 } = renderTooltip(
      state({ model: multiModel, activeSeriesIndex: null }),
      undefined,
      TooltipDisplayMode.Multi
    );
    expect(emphasisDiffers()).toBe(false);
    unmount2();

    // Single mode never emphasises, matching core.
    renderTooltip(state({ model: multiModel, activeSeriesIndex: 1 }), undefined, TooltipDisplayMode.Single);
    expect(emphasisDiffers()).toBe(false);
  });

  it('emphasises no row when several share the active series index', () => {
    // A multi-value item (candlestick/boxplot) expands into one row per packed
    // dimension, all from the same series — so no single row is "the" active one.
    const packed = model({
      source: undefined,
      rows: [
        { label: 'Open', value: '1', seriesIndex: 0 },
        { label: 'Close', value: '2', seriesIndex: 0 },
        { label: 'Volume', value: '3', seriesIndex: 1 },
      ],
    });
    renderTooltip(state({ model: packed, activeSeriesIndex: 0 }), undefined, TooltipDisplayMode.Multi);

    expect(screen.getByText('Open').className).toBe(screen.getByText('Close').className);
    expect(screen.getByText('Open').className).toBe(screen.getByText('Volume').className);
  });

  it('is click-through while hovering and interactive once pinned', () => {
    // Regression: without the marker attribute the outside-click handler treats
    // a click on a data link as a click outside and dismisses instantly, and
    // without pointer-events the click never lands at all — between them the
    // pinned tooltip was completely uninteractable.
    const { unmount } = renderTooltip(state());
    const hovering = document.querySelector<HTMLElement>(`[${TOOLTIP_MARKER_ATTR}]`);
    expect(hovering).not.toBeNull();
    expect(hovering!.style.pointerEvents).toBe('none');
    unmount();

    renderTooltip(state({ pinned: true }));
    const pinned = document.querySelector<HTMLElement>(`[${TOOLTIP_MARKER_ATTR}]`);
    expect(pinned!.style.pointerEvents).toBe('auto');
    // The dismiss handler looks the marker up with `closest`, so content inside
    // must resolve back to it.
    expect(screen.getByText('Series A').closest(`[${TOOLTIP_MARKER_ATTR}]`)).toBe(pinned);
  });

  it('positions with a transform and no layout padding of its own', () => {
    // The VizTooltip pieces carry their own padding; an extra layer of it made
    // the header too tall and pushed the absolutely-positioned close button out
    // of alignment with it.
    renderTooltip(state({ position: { x: 30, y: 40 } }));
    const wrapper = document.querySelector<HTMLElement>(`[${TOOLTIP_MARKER_ATTR}]`)!;

    expect(wrapper.style.transform).toBe('translateX(40px) translateY(50px)');
    expect(getComputedStyle(wrapper).padding).toBe('');
    // Core positions purely by transform; a transition makes the tooltip lag the cursor.
    expect(getComputedStyle(wrapper).transition).toBe('');
  });

  it('moves to a new position and does not render the same rows again', () => {
    const readLabel = jest.fn(() => 'Series A');
    const rows = [
      {
        value: '42',
        color: '#ff0000',
        get label() {
          return readLabel();
        },
      },
    ];
    const tooltip = (over: Partial<EChartsTooltipState>) => (
      <EChartsTooltip
        state={state({ model: model({ rows }), ...over })}
        dismiss={jest.fn()}
        mode={TooltipDisplayMode.Multi}
      />
    );
    const { rerender } = render(tooltip({ position: { x: 10, y: 10 } }));
    const wrapper = document.querySelector<HTMLElement>(`[${TOOLTIP_MARKER_ATTR}]`)!;
    const { transform } = wrapper.style;
    expect(readLabel).toHaveBeenCalledTimes(1);

    rerender(tooltip({ position: { x: 10, y: 90 } }));
    expect(wrapper.style.transform).not.toBe(transform);
    expect(readLabel).toHaveBeenCalledTimes(1);

    rerender(tooltip({ pinned: true }));
    expect(readLabel).toHaveBeenCalledTimes(2);
  });

  it('shows a close button that dismisses only when pinned', () => {
    const dismiss = jest.fn();
    const { rerender } = render(<EChartsTooltip state={state()} dismiss={dismiss} mode={TooltipDisplayMode.Single} />);
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();

    rerender(<EChartsTooltip state={state({ pinned: true })} dismiss={dismiss} mode={TooltipDisplayMode.Single} />);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(dismiss).toHaveBeenCalled();
  });

  it('shows "Add annotation" in the pinned footer when given `annotate`, and calls it', () => {
    const annotate = jest.fn();
    const ui = (over: Partial<EChartsTooltipState>) => (
      <EChartsTooltip state={state(over)} dismiss={jest.fn()} annotate={annotate} mode={TooltipDisplayMode.Single} />
    );
    const { rerender } = render(ui({}));
    // The footer is only for a pinned tooltip.
    expect(screen.queryByRole('button', { name: 'Add annotation' })).not.toBeInTheDocument();

    rerender(ui({ pinned: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Add annotation' }));
    expect(annotate).toHaveBeenCalledTimes(1);
  });

  it('shows no "Add annotation" on the tooltip of an annotation marker, as core', () => {
    const annotation = { title: 'Deploy', tags: [] };
    render(
      <EChartsTooltip
        state={state({ pinned: true, model: model({ rows: [], annotation }) })}
        dismiss={jest.fn()}
        annotate={jest.fn()}
        mode={TooltipDisplayMode.Single}
      />
    );
    expect(screen.getByText('Deploy')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add annotation' })).not.toBeInTheDocument();
  });

  it('shows "Edit" and "Delete" on a saved annotation only when the panel context permits, also with no pin', () => {
    const saved = { id: '7', dashboardUID: 'dash', from: 1000, to: 1000 };
    const annotation = { title: 'Deploy', text: 'v1', tags: ['release'], saved };
    const editAnnotation = jest.fn();
    const dismiss = jest.fn();
    const onAnnotationDelete = jest.fn();
    const can = jest.fn().mockReturnValue(true);
    const ui = (over: Partial<EChartsTooltipState>, context: Partial<PanelContext>) => (
      <PanelContextProvider value={context as PanelContext}>
        <EChartsTooltip
          state={state({ model: model({ rows: [], annotation }), ...over })}
          dismiss={dismiss}
          editAnnotation={editAnnotation}
          mode={TooltipDisplayMode.Single}
        />
      </PanelContextProvider>
    );
    const permitted = { canEditAnnotations: can, canDeleteAnnotations: can };
    const allowed = { ...permitted, onAnnotationUpdate: jest.fn(), onAnnotationDelete };
    const buttons = () => ['Edit', 'Delete'].map((name) => screen.queryByRole('button', { name }));

    // As core, a hover shows the buttons: the pointer can go onto the tooltip of an annotation.
    const { rerender } = render(ui({}, allowed));
    expect(buttons().map((button) => button != null)).toEqual([true, true]);
    // No permission, and an annotation with no id: no buttons.
    rerender(ui({ pinned: true }, { onAnnotationDelete }));
    expect(buttons()).toEqual([null, null]);
    rerender(ui({ pinned: true, model: model({ rows: [], annotation: { tags: [] } }) }, allowed));
    expect(buttons()).toEqual([null, null]);

    // Permission with no handler: no button, because the press would store nothing.
    rerender(ui({ pinned: true }, permitted));
    expect(buttons()).toEqual([null, null]);
    rerender(ui({ pinned: true }, { ...permitted, onAnnotationDelete }));
    expect(buttons().map((button) => button != null)).toEqual([false, true]);

    rerender(ui({ pinned: true }, allowed));
    expect(can).toHaveBeenCalledWith('dash');
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(editAnnotation).toHaveBeenCalledWith(annotation);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onAnnotationDelete).toHaveBeenCalledWith('7');
    expect(dismiss).toHaveBeenCalled();
  });

  describe('the tooltip of a cluster, as core `AnnotationTooltipCluster`', () => {
    const saved = { id: '8', dashboardUID: 'dash', from: 2000, to: 2000 };
    const cluster = [
      { time: '04:23:20', title: 'Deploy', tags: ['release'] },
      { time: '04:28:20', text: 'Restart', tags: [], saved },
      { time: '04:30:00', text: 'Check', tags: [] },
    ];
    const clusterState = state({
      model: model({ header: { label: '', value: 'range' }, rows: [], annotation: { tags: [], cluster } }),
    });

    it('has the count at the right of the time range, and each annotation with its number and its time', () => {
      renderTooltip(clusterState);
      // The header: the time range, then the count.
      const range = screen.getByText('range');
      expect(range.nextElementSibling).toHaveTextContent('3 annotations');
      // Each annotation: its number, then its time, then its content.
      for (const [index, time, content] of [
        ['1', '04:23:20', 'Deploy'],
        ['2', '04:28:20', 'Restart'],
        ['3', '04:30:00', 'Check'],
      ]) {
        expect(screen.getByText(time).previousElementSibling).toHaveTextContent(index);
        expect(screen.getByText(time).parentElement?.parentElement).toHaveTextContent(content);
      }
      expect(screen.getByText('release')).toBeInTheDocument();
    });

    it('gives the first and the third annotation a zebra background', () => {
      renderTooltip(clusterState);
      const rows = ['04:23:20', '04:28:20', '04:30:00'].map(
        (time) => screen.getByText(time).parentElement?.parentElement
      );
      const [first, second, third] = rows.map((row) => row?.className);
      expect(first).toBe(third);
      expect(first).not.toBe(second);
    });

    it('gives the "Edit" and "Delete" buttons to each saved annotation of the cluster, with no pin', () => {
      const editAnnotation = jest.fn();
      const onAnnotationDelete = jest.fn();
      const can = () => true;
      const context = {
        canEditAnnotations: can,
        canDeleteAnnotations: can,
        onAnnotationUpdate: jest.fn(),
        onAnnotationDelete,
      };
      render(
        <PanelContextProvider value={context as unknown as PanelContext}>
          <EChartsTooltip
            state={clusterState}
            dismiss={jest.fn()}
            editAnnotation={editAnnotation}
            mode={TooltipDisplayMode.Single}
          />
        </PanelContextProvider>
      );
      // Only the second annotation is one that Grafana saved.
      fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
      expect(editAnnotation).toHaveBeenCalledWith(cluster[1]);
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      expect(onAnnotationDelete).toHaveBeenCalledWith('8');
    });

    // Core shows only the links of the first row of the frame for a cluster. Each annotation has its own row.
    it('shows the data links of each annotation under its content, from its own row of the frame', () => {
      const field = toDataFrame({
        fields: [
          {
            name: 'title',
            type: FieldType.string,
            values: ['Deploy', 'Restart'],
            config: { links: [{ title: 'Runbook', url: 'http://x' }] },
          },
        ],
      }).fields[0];
      field.getLinks = ({ valueRowIndex }) => [
        {
          title: `Runbook ${valueRowIndex}`,
          href: `http://x/${valueRowIndex}`,
          target: '_self',
          origin: field,
        } as LinkModel,
      ];
      const linked = [
        { time: '04:23:20', title: 'Deploy', tags: [], sources: [{ field, rowIndex: 0 }] },
        { time: '04:28:20', title: 'Restart', tags: [], sources: [{ field, rowIndex: 1 }] },
      ];
      renderTooltip(
        state({
          model: model({ header: { label: '', value: 'range' }, rows: [], annotation: { tags: [], cluster: linked } }),
        })
      );
      for (const [time, title, href] of [
        ['04:23:20', 'Runbook 0', 'http://x/0'],
        ['04:28:20', 'Runbook 1', 'http://x/1'],
      ]) {
        const row = screen.getByText(time).parentElement!.parentElement!;
        expect(within(row).getByText(title).closest('a')).toHaveAttribute('href', href);
      }
      expect(screen.getAllByRole('menuitem')).toHaveLength(2);
    });

    // The header of a cluster has a z-index, for its shadow over the list. jsdom has no layout, so the
    // test reads the stacking order: the button is before the header in the document.
    it('keeps the close button of a pinned tooltip above the header, so a click reaches it', () => {
      const dismiss = jest.fn();
      render(
        <EChartsTooltip state={{ ...clusterState, pinned: true }} dismiss={dismiss} mode={TooltipDisplayMode.Single} />
      );
      const close = screen.getByRole('button', { name: 'Close' });
      const header = screen.getByText('range').parentElement!;
      expect(Number(getComputedStyle(close).zIndex)).toBeGreaterThan(Number(getComputedStyle(header).zIndex));
      fireEvent.click(close);
      expect(dismiss).toHaveBeenCalled();
    });
  });

  it('lets the pointer go onto the tooltip of an annotation with no pin, and tells the controller', () => {
    const hold = jest.fn();
    const ui = (tooltipState: EChartsTooltipState) => (
      <EChartsTooltip state={tooltipState} dismiss={jest.fn()} hold={hold} mode={TooltipDisplayMode.Single} />
    );
    const { rerender } = render(ui(state({ model: model({ rows: [], annotation: { title: 'Deploy', tags: [] } }) })));
    const wrapper = () => document.querySelector<HTMLElement>(`[${TOOLTIP_MARKER_ATTR}]`)!;
    expect(wrapper().style.pointerEvents).toBe('auto');
    fireEvent.mouseEnter(wrapper());
    expect(hold).toHaveBeenLastCalledWith(true);
    fireEvent.mouseLeave(wrapper());
    expect(hold).toHaveBeenLastCalledWith(false);

    // A data tooltip follows the cursor, so it stays click-through until a pin.
    rerender(ui(state()));
    expect(wrapper().style.pointerEvents).toBe('none');
  });

  it('shows the time of an annotation in the monospace font at the regular weight, as core', () => {
    renderTooltip(
      state({ model: model({ header: { label: '', value: 'MyTime' }, rows: [], annotation: { tags: [] } }) })
    );
    const style = getComputedStyle(screen.getByText('MyTime'));
    expect(style.fontFamily).toContain('Mono');
    expect(['', 'normal', '400']).toContain(style.fontWeight);
  });

  it('shows the data links of an annotation also when not pinned, as core', () => {
    const annotation = { title: 'Deploy', tags: [], sources: [{ field: fieldWithLinks(), rowIndex: 0 }] };
    renderTooltip(state({ model: model({ rows: [], annotation }) }));
    expect(screen.getByText('MyLink')).toBeInTheDocument();
  });

  it('shows the data links of an exemplar also when not pinned, and no filters or "Add annotation", as core', () => {
    const sources = [
      { field: fieldWithLinks(), rowIndex: 0 },
      { field: fieldWithLabels(), rowIndex: 0 },
    ];
    const ui = (over: Partial<TooltipModel>, pinned: boolean) => (
      <PanelContextProvider value={{ onAddAdHocFilter: jest.fn() } as unknown as PanelContext}>
        <EChartsTooltip
          state={state({ pinned, model: model(over) })}
          dismiss={jest.fn()}
          annotate={jest.fn()}
          mode={TooltipDisplayMode.Single}
        />
      </PanelContextProvider>
    );
    // A data tooltip of the same field, pinned: the footer has the filters and the "Add annotation" button.
    const { rerender } = render(ui({ source: sources[1] }, true));
    expect(screen.getByRole('button', { name: /Filter for/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add annotation' })).toBeInTheDocument();

    rerender(ui({ exemplar: { sources } }, false));
    expect(screen.getByText('MyLink')).toBeInTheDocument();
    rerender(ui({ exemplar: { sources } }, true));
    expect(screen.getByText('MyLink')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Filter for/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add annotation' })).not.toBeInTheDocument();
  });

  it('scrolls the rows of an exemplar with a max height also in the Single mode, as core', () => {
    const rowsStyle = () => screen.getByText('Series A').closest<HTMLElement>('[style]')?.style;
    const ui = (over: Partial<TooltipModel>) => (
      <EChartsTooltip
        state={state({ model: model(over) })}
        dismiss={jest.fn()}
        mode={TooltipDisplayMode.Single}
        maxHeight={120}
      />
    );
    // A data tooltip scrolls only in the All mode.
    const { rerender } = render(ui({}));
    expect(rowsStyle()?.maxHeight ?? '').toBe('');
    rerender(ui({ exemplar: { sources: [] } }));
    expect(rowsStyle()).toMatchObject({ maxHeight: '120px', overflowY: 'auto' });
  });

  it('places the tooltip of an annotation under its anchor, and a data tooltip at the cursor', () => {
    const anchor = { x: 100, y: 200, width: 10, height: 5 };
    const annotation = { title: 'Deploy', tags: [] };
    const { rerender } = renderTooltip(state({ position: { x: 30, y: 40 }, anchor, model: model({ annotation }) }));
    const wrapper = document.querySelector<HTMLElement>(`[${TOOLTIP_MARKER_ATTR}]`)!;
    // jsdom gives the tooltip no size, so its left edge is the anchor center.
    expect(wrapper.style.transform).toBe('translateX(105px) translateY(205px)');

    // A data tooltip ignores a stale anchor.
    rerender(
      <EChartsTooltip
        state={state({ position: { x: 30, y: 40 }, anchor })}
        dismiss={jest.fn()}
        mode={TooltipDisplayMode.Single}
      />
    );
    expect(wrapper.style.transform).toBe('translateX(40px) translateY(50px)');
  });

  it('shows the time of an annotation in the monospace font, and each tag as a Tag', () => {
    const annotation = { title: 'Deploy', tags: ['release', 'api'] };
    renderTooltip(state({ model: model({ rows: [], annotation }) }));
    // jsdom does not inherit a computed font, so the font is read from the ancestors of the time.
    const fonts: string[] = [];
    for (let node: Element | null = screen.getByText('MyHeader'); node != null; node = node.parentElement) {
      fonts.push(getComputedStyle(node).fontFamily);
    }
    expect(fonts.find((font) => font !== '')).toContain('Roboto Mono');
    // `Tag` colors each tag by its name.
    const colors = ['release', 'api'].map((tag) =>
      getComputedStyle(screen.getByText(tag).closest('span')!).getPropertyValue('--tag-background')
    );
    expect(colors[0]).not.toBe('');
    expect(colors[0]).not.toBe(colors[1]);
  });
});

describe('resolveOneClickLink', () => {
  const oneClickSource = () => ({ field: fieldWithLinks({ oneClick: true }), rowIndex: 0 });
  const titleOf = (tooltipState: EChartsTooltipState) => resolveOneClickLink(tooltipState)?.link.title;

  it.each<[string, Partial<EChartsTooltipState>, Partial<TooltipModel>]>([
    ['hidden', { visible: false }, {}],
    ['pinned', { pinned: true }, {}],
    ['of another panel', { synced: true }, {}],
    ['of an annotation', {}, { annotation: { title: 'Deploy', tags: [], sources: [] } }],
    ['of an exemplar', {}, { exemplar: { sources: [] } }],
  ])('gives no link for a tooltip that is %s', (_, over, modelOver) => {
    const source = oneClickSource();
    expect(titleOf(state({ model: model({ source }) }))).toBe('MyLink');
    expect(titleOf(state({ ...over, model: model({ source, ...modelOver }) }))).toBeUndefined();
  });

  it('gives no link for a field with only ordinary links, and does not make them', () => {
    const field = fieldWithLinks();
    const getLinks = jest.spyOn(field, 'getLinks');
    expect(titleOf(state({ model: model({ source: { field, rowIndex: 0 } }) }))).toBeUndefined();
    expect(getLinks).not.toHaveBeenCalled();
  });

  it('gives the one-click link of a field that has an ordinary link before it', () => {
    const source = oneClickSource();
    const [link] = source.field.getLinks!({ valueRowIndex: 0 });
    source.field.getLinks = () => [{ ...link, title: 'Ordinary', oneClick: false }, link];
    expect(titleOf(state({ model: model({ source }) }))).toBe('MyLink');
  });

  it('reads the row of the hovered series in an All tooltip, and no row when no series is hovered', () => {
    const rows = [
      { label: 'A', value: '1', seriesIndex: 0, source: { field: fieldWithLinks(), rowIndex: 0 } },
      { label: 'B', value: '2', seriesIndex: 1, source: oneClickSource() },
    ];
    expect(titleOf(state({ model: model({ rows }), activeSeriesIndex: 1 }))).toBe('MyLink');
    expect(titleOf(state({ model: model({ rows }), activeSeriesIndex: 0 }))).toBeUndefined();
    expect(titleOf(state({ model: model({ rows }), activeSeriesIndex: null }))).toBeUndefined();
  });

  it.each<[string, (field: Field) => Field]>([
    ['the field of a frame', (field) => field],
    ['the field of a joined frame', (field) => ({ ...field, values: [...field.values] })],
  ])('keeps the link of %s when Grafana empties the frame, and makes none from an empty frame', (_, getHovered) => {
    const { field } = oneClickSource();
    const source = { field: getHovered(field), rowIndex: 0 };
    const hovered = state({ model: model({ source }) });
    const oneClick = resolveOneClickLink(hovered);
    field.values.length = 0;

    expect(oneClick?.link.title).toBe('MyLink');
    expect(resolveOneClickLink({ ...hovered, model: model({ source: { ...source } }), oneClick })).toBe(oneClick);
    expect(resolveOneClickLink(hovered)).toBeUndefined();
  });
});
