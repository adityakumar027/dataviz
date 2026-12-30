import { type Field, type FieldConfigSource, type GrafanaTheme2, type ValueFormatter } from '@grafana/data';
import { type VizTooltipOptions } from '@grafana/schema';
import { type TooltipOption } from 'echarts/types/dist/shared';
import { type HeatmapColumn } from 'lib/echarts/converters/heatmapColumn';
import { type HeatmapColorScale } from 'lib/echarts/options/heatmapVisualMap';
import { type TimelineMode } from 'lib/grafana/timeline/types';

/**
 * ECharts tooltip trigger: cartesian time series share an x axis; pie/radar hover per item.
 * https://echarts.apache.org/en/option.html#tooltip.trigger
 */
export type EChartsTooltipTrigger = TooltipOption['trigger'];

/**
 * The React-free tooltip content model. Chart formatters convert the hovered
 * ECharts `params` into one of these and hand it to the React overlay
 * (`EChartsTooltip`), which renders it with `@grafana/ui`'s `VizTooltip`. Nothing
 * in the tooltip layer touches the DOM or React — it is pure data derivation, so
 * it stays testable and keeps the ECharts option layer isolated from the React
 * tooltip (see `lib/components/tooltip`).
 *
 * ## Coverage by chart family
 *
 * Every family feeds the React overlay, via one of two routes: the generic
 * `buildTooltipModel` (cartesian, radar) or a per-series `formatter` the family
 * attaches itself (pie, hierarchy, both heatmaps). The remaining differences are
 * in what each family can populate, not in whether it works:
 *
 * | Family                 | swatch | footer (`source`) | notes                                  |
 * |------------------------|--------|-------------------|----------------------------------------|
 * | Cartesian single-value | yes    | yes               | reference implementation               |
 * | Candlestick / boxplot  | yes    | yes (per row)     | one row per packed dimension           |
 * | Pie                    | yes    | yes               | only family setting `emphasis` itself  |
 * | Radar                  | yes    | yes               | one row per hovered polygon            |
 * | Hierarchy              | yes    | yes               | rows are `Value` / `Self`              |
 * | Heatmap (both layouts) | yes    | yes               | rows are `Value` / `Name`              |
 *
 * A footer needs a `Field` + row to read data links and ad-hoc filters from, and
 * every family supplies one: heatmap cells and hierarchy nodes each carry the row
 * they were built from, and a multi-value (candlestick/boxplot) item resolves one
 * field *per packed dimension*, so its rows carry a source each and the overlay
 * unions their links.
 */
export interface TooltipModel {
  /**
   * Header row, composed like core Grafana's panel tooltips (`VizTooltipItem`):
   * time-axis charts put the formatted time in `value` with an empty `label`
   * (matching `TimeSeriesTooltip`), while item charts (pie/hierarchy) put the
   * item name in `label`.
   */
  header: TooltipHeaderItem;
  rows: TooltipRow[];
  /**
   * The rows of the pinned tooltip, when they are not `rows`. The binned heatmap sets it in the All mode:
   * as core Heatmap, a pinned tooltip shows only the rows of the hovered cell.
   */
  pinnedRows?: TooltipRow[];
  /**
   * Source field + row of the single hovered item (present only when one item is
   * focused, i.e. Single mode / a single hovered slice). The React footer reads
   * data links and label-based ad-hoc filters from it. Kept as raw `Field`/row so
   * the ECharts layer stays free of `@grafana/ui` (the footer resolves links
   * there instead). In "All" tooltips of several series this is unset; each row carries
   * its own `source` and the overlay picks the clicked row's (see {@link TooltipRow}).
   * Also unset for families with no clean item→field mapping (heatmap cells,
   * hierarchy nodes), which render no footer.
   */
  source?: TooltipSource;
  /**
   * Ad-hoc filters the pinned footer should offer, when the hovered item's own
   * `field.labels` are **not** the right answer.
   *
   * Set only by relations, and for two reasons the generic derivation cannot cover.
   * A **node** carries its identity in `field.name` rather than in labels, so a label
   * walk finds nothing to offer on the very mark a topology is filtered by. And an
   * **edge**'s endpoint labels are the contract's canonical `source`/`target`, which are
   * a topology carrier rather than necessarily a dimension the datasource knows —
   * `resolveEndpointLabelKeys` and the per-mark `custom.sourceFilterLabel` map them back.
   * See `relationsFilterLabels`.
   *
   * When set it replaces the label walk rather than adding to it; every other family
   * leaves it unset and the overlay keeps deriving from {@link TooltipSource}. Either
   * way the footer offers nothing unless the mark is `filterable`: the label walk is gated
   * in the overlay, and a family that states its own filters has applied the same gate per
   * mark before it gets here — which relations has to, since one of its marks has no field
   * for the overlay to ask. See `markFilterable`.
   */
  filters?: TooltipFilters;
  /**
   * The hovered annotation marker. When set, the overlay shows the annotation (as core's
   * `AnnotationTooltip`) under the header, in place of the rows. The header has the time.
   */
  annotation?: AnnotationTooltipContent;
  /**
   * The hovered exemplar marker. When set, the overlay shows the rows as core `ExemplarTooltip`: the footer has
   * the data links of the exemplar, also when the tooltip is not pinned, and no filters or other buttons.
   */
  exemplar?: ExemplarTooltipContent;
  histogram?: HeatmapColumn;
  colorScale?: TooltipColorScaleContent;
}

export interface TooltipColorScaleContent {
  gradient: string;
  min: string;
  max: string;
  position?: number;
}

/** The data links of an exemplar tooltip: the fields of the exemplar frame, at the row of the exemplar. */
export interface ExemplarTooltipContent {
  sources: TooltipSource[];
}

/**
 * What the tooltip of an annotation marker shows under the time, as core's `AnnotationTooltip`:
 * the title and the text, the tags, and the data links. `title` and `text` are the raw strings of
 * the event; the overlay sanitizes them as HTML.
 */
export interface AnnotationTooltipContent {
  title?: string;
  text?: string;
  tags: string[];
  /** The fields of the annotation frame with data links, at the row of the event. */
  sources?: TooltipSource[];
  /** Set only for an annotation that Grafana saved: the overlay can then show the edit and delete buttons. */
  saved?: { id: string; dashboardUID: string; from: number; to: number };
  /** Set only for a cluster: the annotations that it joins. The overlay shows each with its own header, in place of the title, text and tags. */
  cluster?: AnnotationTooltipContent[];
  /** Set only for an annotation of a cluster: the time of its own header. The header of the tooltip has the time range of the cluster. */
  time?: string;
}

/**
 * A label/value pair a pinned tooltip offers as an ad-hoc filter. Deliberately not
 * `@grafana/ui`'s `AdHocFilterModel`, which carries an `onClick` — the ECharts layer
 * states the pair and the React overlay wires the panel context to it.
 */
export interface TooltipAdHocFilter {
  key: string;
  value: string;
}

/**
 * The three button groups `VizTooltipFooter` can render, stated separately because they
 * cannot be derived from one list — and because deriving them from one list is exactly the
 * duplicate-button bug this shape replaces.
 *
 * The footer's constraints are fixed by `@grafana/ui` and both are load-bearing:
 *
 * - each `adHocFilters` entry renders as **"Filter for '&lt;value&gt;'"**, keyless. Two pairs
 *   with the same value are therefore two buttons a user cannot tell apart, which is what a
 *   node offered: `source=gateway` and `target=gateway` both read "Filter for 'gateway'";
 * - `filterByGroupedLabels` renders **both** halves whenever it is present. There is no way
 *   to offer a negative without also offering a positive, so a mark whose positive AND is
 *   meaningless (a node again: `source=x AND target=x` is self-loops) has to supply a
 *   *different*, meaningful set for the positive rather than reuse the negative's.
 *
 * Hence {@link each} names only what has a distinguishable label, and the grouped halves are
 * independent. See `nodeFilters` / `edgeFilters` for what each mark puts where.
 */
export interface TooltipFilters {
  /**
   * Offered one button each ("Filter for '&lt;value&gt;'"). Values must be distinct, since
   * that is all the button shows.
   */
  each: TooltipAdHocFilter[];
  /** Applied together, with `=`, by "Filter on this value". */
  filterFor: TooltipAdHocFilter[];
  /** Applied together, with `!=`, by "Filter out this value". */
  filterOut: TooltipAdHocFilter[];
}

/**
 * Header label/value pair. Mirrors the `VizTooltipItem` core panels feed
 * `VizTooltipHeader`; declared locally because that type is `@grafana/ui` and
 * this layer stays free of it.
 */
export interface TooltipHeaderItem {
  label: string;
  value: string;
  /** CSS color of the round marker before the label. A header with no color has no marker. */
  color?: string;
  /**
   * Numeric coordinate behind the displayed x value. Category headers have none. `text` is the display value, for a
   * header that does not show it.
   */
  coordinate?: { type: 'time' | 'number'; value: number; text?: string };
}

/** The hovered item's source field and its row index within that field's values. */
export interface TooltipSource {
  field: Field;
  rowIndex: number;
}

/**
 * A single series/value line rendered inside the tooltip. The `VizTooltipItem`
 * equivalent lives in `@grafana/ui`; see {@link TooltipHeaderItem} for why this
 * is local.
 */
export interface TooltipRow {
  /** The plotted value when a chart transforms or aggregates the source field. */
  rawValue?: number | null;
  /** CSS color for the leading swatch; omitted rows render no swatch. */
  color?: string;
  label: string;
  value: string;
  /** Render the row highlighted (e.g. the hovered slice in a pie "All" tooltip). */
  emphasis?: boolean;
  /** ECharts series index of the row's item; lets the overlay match a clicked element to its row. */
  seriesIndex?: number;
  /** The row's source field + row index, for the pinned footer (data links / ad-hoc filters). */
  source?: TooltipSource;
}

/**
 * Resolve the source {@link TooltipSource} for a hovered tooltip item so the
 * footer can surface data links and ad-hoc filters. Chart families key the item
 * by `seriesIndex` and/or `dataIndex`; families with no clean field mapping
 * (multi-value cartesian, heatmap cells, hierarchy nodes) omit the resolver.
 */
export type TooltipFieldResolver = (item: {
  seriesIndex?: number;
  dataIndex?: number;
  /**
   * Which packed dimension of a multi-value item is being resolved (candlestick
   * `[Open, Close, Low, High]`, boxplot `[Min, Q1, Median, Q3, Max]`). Each maps
   * to its own source field, so the resolver needs it to pick the right one.
   */
  dimensionIndex?: number;
}) => TooltipSource | undefined;

/**
 * Resolve the value formatter for a single hovered tooltip item. Chart families
 * lay out series differently (one series per field vs. one series with per-field
 * data items), so each supplies its own resolver keyed by `seriesIndex` and/or
 * `dataIndex`. This is what lets tooltips honor per-field unit/decimals overrides
 * instead of formatting every row with one shared formatter.
 *
 * `dimensionIndex` is set for the rows of a multi-value item (see
 * {@link TooltipModelOptions.multiValueDimensions}). A family whose dimensions
 * have different units (the axes of radar and parallel) selects the formatter by it.
 */
export type TooltipValueFormatterResolver = (item: {
  seriesIndex?: number;
  dataIndex?: number;
  dimensionIndex?: number;
}) => ValueFormatter;

/**
 * Receives the latest tooltip content on each hover. Supplied by the React layer
 * (`useEChartsTooltip`) and threaded into the option builders so the ECharts
 * `formatter` can push content to React instead of rendering DOM itself.
 */
export type TooltipSink = (model: TooltipModel) => void;

/**
 * The tooltip of the panel at the time of another panel, or `null` when it has no row at that time. `timeToX` gives the
 * pixel of a time, for a limit in pixels.
 */
export type SyncedTooltip = (time: number, timeToX: (time: number) => number) => TooltipModel | null;

/** The tooltip at the axis values of the pointer. `xToPixel` gives the pixel of an x value, for a limit in pixels. */
export type PointerTooltip = (x: number, y: number, xToPixel: (x: number) => number) => TooltipModel | null;

/**
 * The "All"-mode tooltip options shared with Grafana's common tooltip: hide rows
 * whose value is exactly zero, and order rows by value. Both only apply in Multi
 * mode, mirroring `commonOptionsBuilder.addTooltipOptions` — which is why they are
 * picked off the panel's own `VizTooltipOptions` rather than restated.
 */
export type TooltipRowOptions = Partial<Pick<VizTooltipOptions, 'sort' | 'hideZeros'>>;

/** Optional behaviors for `buildTooltipModel`, supplied by the panel option layer. */
export interface TooltipModelOptions {
  /** Multi-mode row shaping (hide zeros / sort); see {@link TooltipRowOptions}. */
  rowOptions?: TooltipRowOptions;
  /**
   * Maps an item to its source field for the footer; see
   * {@link TooltipFieldResolver}. Omitted by families with no clean item→field
   * mapping, which render no footer.
   */
  resolveField?: TooltipFieldResolver;
  /**
   * Formats the hovered x value for the header (e.g. Grafana time formatting on
   * time axes, where item-trigger params carry the raw `[time, value]` tuple).
   */
  formatHeader?: (item: { value?: unknown; name?: string }) => TooltipHeaderItem | undefined;
  /**
   * Labels for the dimensions a multi-value series packs into a single item, in
   * the series' own data order — `[Open, Close, Low, High]` for candlestick,
   * `[Min, Q1, Median, Q3, Max]` for boxplot.
   *
   * When set, each hovered item expands into one row per dimension instead of
   * the single value row. Without it only the *last* dimension would surface
   * (`unwrapTooltipValue` takes the final element), which reads as a lone "High"
   * or "Max" with no indication the rest exist.
   */
  multiValueDimensions?: string[];
  /**
   * Where the dimensions start in the item's `value` array. Default `1`: ECharts
   * puts the data index first in candlestick and boxplot items. Radar and parallel
   * items hold only the axis values, so they use `0`.
   */
  multiValueOffset?: number;
  /**
   * The overrides of the panel. A multi-value tooltip reads `custom.hideFrom.tooltip` from the
   * "Fields with name" overrides: one that names the item, or the field of a dimension.
   */
  fieldConfig?: FieldConfigSource;
}

/**
 * ECharts data item of the hierarchy series: a tree item of the treemap and sunburst series (both accept
 * `{ name, value, children, itemStyle }`), or one frame of the flame graph `custom` series, with no children.
 * `self` and `sourceRowIndex` are carried through as extra fields so the tooltip can surface them; ECharts
 * preserves unknown data props.
 */
export interface HierarchyTreeItem {
  /**
   * Unique path id, so a treemap drill down finds the node (see `treemapDrillDownNodeId`), and the zoom of a
   * flame graph frame (see `flameGraphFrameId`).
   */
  id?: string;
  name: string;
  value?: number;
  self?: number;
  /** The part of `value` of the comparison profile, in a diff profile (`HierarchyNode.valueRight`). */
  valueRight?: number;
  itemStyle?: { color: string };
  /** Contrast text for the node color. A sunburst also has the lines that fit the arc (see `fitSunburstLabels`). */
  label?: { color?: string; show?: boolean; formatter?: () => string };
  children?: HierarchyTreeItem[];
  /** The value of the parent node, for the share of the parent in the tooltip. */
  parentValue?: number;
  /** Source row (see `HierarchyNode.sourceRowIndex`) for footer data links. */
  sourceRowIndex?: number;
  /** Source field (see `HierarchyNode.sourceFieldIndex`). An index, because ECharts clones the item. */
  sourceFieldIndex?: number;
}

/**
 * Formatting context the hierarchy tooltip reads. Narrower than the series
 * context that supplies it (`HierarchySeriesContext`), which keeps the tooltip
 * layer from importing the option layer back.
 */
export interface HierarchyTooltipContext {
  formatValue: ValueFormatter;
  /** The sum of the visible top-level nodes, for the share of the total. */
  total?: number;
  /** The part of `total` of the comparison profile, in a diff profile. */
  totalRight?: number;
  /** The numeric fields sizing the nodes; the footer resolves the data links of the field of the node. */
  valueFields?: Field[];
  /** The overrides that can hide the tooltip of a node by its name (`custom.hideFrom.tooltip`). */
  fieldConfig?: FieldConfigSource;
}

/**
 * Formatting context the stream (single-axis) tooltip reads: the time zone for its
 * header, the panel formatter, and the theme it needs to build a per-layer
 * formatter from that layer's field. Narrower than the chart context that
 * supplies it, which keeps the tooltip layer from importing the option layer back.
 */
export interface StreamTooltipContext {
  theme: GrafanaTheme2;
  timeZone: string;
  formatValue: ValueFormatter;
  /**
   * The time under the cursor. The river emits one graphic per layer, so ECharts'
   * item params give the layer index but not the point within the layer; the
   * hovered point is the one nearest this time.
   */
  tooltipPointerTime?: () => number | null;
}

/** Theme + formatting context the binned heatmap tooltip needs to match Grafana. */
export interface BinnedHeatmapTooltipContext {
  theme: GrafanaTheme2;
  timeZone: string;
  formatValue: ValueFormatter;
  /** The "All" tooltip mode: one row for each bucket of the hovered column. Binned layout only. */
  allBuckets?: boolean;
  /** Formats a bucket bound of the Bucket row: a number, or the label of an ordinal bucket. */
  formatY?: (bound: number | string) => string;
  /** The color of a cell value on the color scale, for the rows of the cells that are not hovered. */
  colorOf?: (value: number) => string | undefined;
  showHistogram?: boolean;
  colorScale?: HeatmapColorScale;
  /** Receives the hovered cell's content model; rendered by the React overlay. */
  tooltipSink?: TooltipSink;
}

/** What the timeline bar tooltip needs besides the hovered item. */
export interface TimelineTooltipContext {
  timeZone: string;
  /** `samples` (status history) shows the sample time only, with no duration. */
  mode?: TimelineMode;
  /** Receives the hovered bar's content model; rendered by the React overlay. */
  tooltipSink?: TooltipSink;
}
