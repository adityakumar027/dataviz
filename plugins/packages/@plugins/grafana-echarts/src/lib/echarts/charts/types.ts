import {
  type AbsoluteTimeRange,
  type DataFrame,
  type Field,
  type FieldConfigSource,
  type GrafanaTheme2,
  type InterpolateFunction,
  type TimeRange,
  type ValueFormatter,
} from '@grafana/data';
import type { TimeZone, VizLegendOptions } from '@grafana/schema';
import { type VizLegendItem } from '@grafana/ui';
import {
  type BarSeriesOption,
  type BoxplotSeriesOption,
  type CandlestickSeriesOption,
  type ChordSeriesOption,
  type ComposeOption,
  type CustomSeriesOption,
  type EffectScatterSeriesOption,
  type FunnelSeriesOption,
  type GaugeSeriesOption,
  type GeoComponentOption,
  type GraphicComponentOption,
  type GraphSeriesOption,
  type GridComponentOption,
  type HeatmapSeriesOption,
  type LinesSeriesOption,
  type LegendComponentOption,
  type ParallelComponentOption,
  type ParallelSeriesOption,
  type PieSeriesOption,
  type RadarComponentOption,
  type RadarSeriesOption,
  type SankeySeriesOption,
  type ScatterSeriesOption,
  type SunburstSeriesOption,
  type ThemeRiverSeriesOption,
  type TitleComponentOption,
  type TooltipComponentOption,
  type TreemapSeriesOption,
  type VisualMapComponentOption,
} from 'echarts';
// `SingleAxisOption` (the singleAxis coordinate component the stream family
// renders on) is declared in ECharts' shared types but not re-exported from the
// `echarts` barrel, so it is imported from there directly (as `ECBasicOption` and
// `TooltipOption` are elsewhere in this codebase).
import { type CallbackDataParams, type SingleAxisOption, type TooltipOption } from 'echarts/types/dist/shared';
import { type LineSeriesOption } from 'echarts/types/src/chart/line/LineSeries';
import {
  type CartesianSingleValueSeriesType,
  type EChartsFieldConfig,
  type EChartsGraphFieldConfig,
  type HeatmapSeriesType,
  type MultiValueSeriesType,
  type SeriesType,
} from 'editor/types';
import { type BrushSelection } from 'lib/echarts/timeBrush';
import {
  type PointerTooltip,
  type SyncedTooltip,
  type TooltipFieldResolver,
  type TooltipModel,
  type TooltipSink,
  type TooltipValueFormatterResolver,
} from 'lib/echarts/tooltip/types';
import { type SeriesPoints } from 'lib/echarts/tooltip/proximity';
import { type NavPoints } from 'lib/echarts/touchNav';
import { type ChartFamily } from 'lib/echarts/charts/autoSeriesType';
import { type DataLinkSupplier } from 'lib/grafana/dataLinks';
import { type MarkerLegend } from 'lib/grafana/geo/legend';
import { type RouteTrack } from 'lib/grafana/geo/routeTrack';
import { type RepeaterCell } from 'lib/grafana/repeater/layout';
import { type EChartsValueType, type FieldTypedDataFrame } from 'lib/grafana/types';
import { type PanelOptions } from 'types';

/** Shared chart render context passed to chart modules. */
export interface ChartContext<T = SeriesType, C = EChartsFieldConfig, V = EChartsValueType> {
  frames: Array<FieldTypedDataFrame<V, C>>;
  /**
   * The frames before `stripHiddenValueFields` removes the fields that are hidden from the chart. The tooltip of a
   * point on a number x axis can show such a field. The field objects are the same as in `frames`.
   */
  sourceFrames?: DataFrame[];
  /**
   * The name to show for each Y field of a scatter (`applySeriesMapping`). The overrides and the legend visibility
   * match the display name of the field, not this name.
   */
  seriesNames?: Map<Field, string>;
  theme: GrafanaTheme2;
  timeZone: TimeZone;
  timeRange: TimeRange;
  options: PanelOptions;
  /**
   * The annotation frames of the panel (`PanelData.annotations`). Only a time x axis draws them
   * (cartesian and binned heatmap). https://grafana.com/docs/grafana/latest/dashboards/build-dashboards/annotate-visualizations/
   */
  annotations?: DataFrame[];
  /**
   * The refIds of the panel queries (`PanelData.request.targets`). Unset when there is no request.
   * https://github.com/grafana/grafana/blob/main/packages/grafana-data/src/types/panel.ts
   */
  queryRefIds?: string[];
  /**
   * The one timestamp the marks are read at, instead of reducing their rows away — the
   * relations time slider's selection (`ChartTimeSlider`). `null`/absent is the reducing
   * reading, which is every other family and every instant response. Panel-local transient
   * state, deliberately not a panel option: scrubbing must not mark the dashboard dirty.
   */
  selectedTime?: number | null;
  seriesType: T;
  /**
   * True when the Renderer draws the panel. Its legend lists every series, so a click there shows a field that an
   * override of the viz spec hides (`renderer.69`); a chart module that would hide the chart for such a panel keeps it.
   */
  isRenderer?: boolean;
  /**
   * The nested plugin's family. Fixed by the plugin's identity, never a saved option.
   * The timeline chart module reads it to pick status history's Samples mode.
   */
  family?: ChartFamily;
  /**
   * The title of the panel (`PanelProps.title`). The stat family reads it for the automatic text mode, as core
   * Stat does: a panel with no title shows the name of each value.
   */
  panelTitle?: string;
  formatValue: ValueFormatter;
  // The panel's field config (defaults + overrides). Row/series families
  // (pie slices, candlestick/boxplot) read legend color/visibility overrides
  // from here by name, since they do not map to Grafana fields.
  fieldConfig: FieldConfigSource;
  // The panel's variable interpolation function (from `PanelProps`). Required by
  // Grafana's `getFieldDisplayValues`, which the pie resolver uses to reduce
  // slices and to interpolate field display-name templates.
  replaceVariables: InterpolateFunction;
  // Receives the hovered tooltip content model so the React overlay
  // (`EChartsTooltip`) can render it. Injected by `buildPanelChartOption` from
  // the value the `EChart` component supplies; optional so chart modules can be
  // built without a React sink in unit tests (formatters fall back to a no-op).
  tooltipSink?: TooltipSink;
}

export type HierarchyChartContext = ChartContext<'sunburst' | 'treemap' | 'flamegraph'>;
/** Relations family context, narrowed to the render types the family hosts. */
export type RelationsChartContext = ChartContext<'graph' | 'sankey' | 'chord'>;

export type StreamChartContext = ChartContext<'themeRiver'>;

/** The cartesian family's own context: every render type its module dispatches on. */
export type CartesianContext = ChartContext<
  CartesianSingleValueSeriesType | MultiValueSeriesType,
  EChartsGraphFieldConfig
>;

/**
 * Context for the `[time, value]` converter, which two families share: the
 * cartesian panel proper, and the binned heatmap's cartesian overlay layer.
 *
 * `seriesType` is the *fallback* the converter hands `resolveFieldSeriesType`
 * when a field carries no per-field override, so it spans the single-value
 * cartesian types plus `heatmap` — the value the heatmap family passes, meaning
 * "this overlay field opted out of a cartesian type, draw it color-only".
 * Multi-value types are excluded deliberately: candlestick/boxplot build one
 * series from several fields and never route through this converter.
 *
 * Typed against the *base* field config rather than `EChartsGraphFieldConfig` so
 * the heatmap family (registered with the base config) can call it too; the
 * converter reads only base-config keys.
 */
export type CartesianContextWithOverlay = ChartContext<
  CartesianSingleValueSeriesType | HeatmapSeriesType,
  EChartsFieldConfig
>;

/** Parts of the render pipeline supplied by the panel before chart-specific merge. */
export interface BaseOptionParts {
  /** True when the panel renders a Grafana DOM legend instead of ECharts' native legend. */
  isGrafanaLegend: boolean;
  /** Width in pixels that Grafana allocated to the ECharts plot. */
  plotWidth?: number;
  /** Height in pixels that Grafana allocated to the ECharts plot. */
  plotHeight?: number;
  /**
   * The width in pixels of the grid that the chart drew last, without its axes. ECharts calculates it in its
   * layout, so the first build has none. Only for a family with `ChartModule.rebuildOnResize` and a grid.
   */
  gridWidth?: number;
  /**
   * The first pixel of the chart that the plot shows. A chart that is higher than three panels draws only a window
   * of three panels around the rows in view (see `ChartModule.getViewport`). 0 for each other chart.
   * The pixels count from the edge where the chart starts.
   */
  plotTop?: number;
  /** The frame that the user zoomed into, in a chart with `ChartModule.getViewport` (`useFlameGraphZoom`). */
  viewRoot?: string;
  /**
   * The time under the pointer, for a family whose tooltip has to find the
   * hovered point itself. The theme river draws one graphic for a whole layer, so
   * its item params carry the layer index but not the point within it.
   */
  tooltipPointerTime?: () => number | null;
}

/**
 * The composite option the binned heatmap panel builds: the custom-series cell
 * layer plus the cartesian overlay series, and the `grid`/`visualMap` components
 * it configures. `GridComponentOption` also pulls in the typed `xAxis`/`yAxis`
 * dependencies. The cell layer is a `custom` series (interval rectangles on
 * continuous axes), not the native `heatmap` series.
 */
export type EChartBinnedHeatmapOption = ComposeOption<
  | CustomSeriesOption
  | BarSeriesOption
  | LineSeriesOption
  | CandlestickSeriesOption
  | ScatterSeriesOption
  | EffectScatterSeriesOption
  | GridComponentOption
  | VisualMapComponentOption
  | GraphicComponentOption
>;
/**
 * The option the matrix heatmap panel builds: the native ECharts `heatmap`
 * series (a category x category tile grid) plus the `grid` and `visualMap`
 * components it configures. Unlike the binned layout (a `custom` series on
 * continuous axes), matrix uses the native heatmap series on two category axes.
 */
export type EChartMatrixHeatmapOption = ComposeOption<
  HeatmapSeriesOption | GridComponentOption | VisualMapComponentOption | GraphicComponentOption
>;
/**
 * The option the timeline family builds: one `custom` series of state bars on a time
 * x axis and a lane y axis, in a `grid`.
 */
export type EChartTimelineOption = ComposeOption<CustomSeriesOption | GridComponentOption | TooltipComponentOption>;
/** The option the stat family builds: one `custom` series with one data item for each cell, and no axis. */
export type EChartStatOption = ComposeOption<CustomSeriesOption>;
export type EChartBarSeriesOption = ComposeOption<BarSeriesOption>;
export type EChartLineSeriesOption = ComposeOption<LineSeriesOption>;
export type EChartScatterSeriesOption = ComposeOption<ScatterSeriesOption>;
// Pie can add a centered `title` (the donut-center readout when label position
// is `center`), so the compose option pulls in the title component too.
export type EChartPieSeriesOption = ComposeOption<PieSeriesOption | TitleComponentOption>;
/**
 * The option of the gauge family: one or two `gauge` series for each value. With data links, a `custom` series
 * of pointer targets is the first series.
 */
export type EChartGaugeSeriesOption = ComposeOption<GaugeSeriesOption | CustomSeriesOption>;
// Radar needs both the series and the `radar` coordinate component.
export type EChartRadarSeriesOption = ComposeOption<RadarSeriesOption | RadarComponentOption>;
// The parallel-coordinates axis option, derived from the component's
// `parallelAxisDefault` (ECharts does not export `ParallelAxisOption` from the
// barrel).
type ParallelAxisOption = NonNullable<ParallelComponentOption['parallelAxisDefault']>;
// Parallel coordinates composes the parallel series and the `legend` component
// (like radar, the module sets a `legend`; unlike radar, the parallel series does
// not declare a legend dependency, so it is composed in explicitly). The
// `parallel` coordinate component and its `parallelAxis` array are added by hand
// rather than through `ComposeOption`'s dependency mechanism: `ParallelAxisOption`
// lacks a `mainType: 'parallelAxis'` literal, so composing the `parallel`
// component (whose `mainType` *is* a `ComposeOption` dependency key) makes
// `GetDependency` synthesize a `{ [key: string]: ParallelAxisOption }` index
// signature that then conflicts with every other key. See ECharts' `GetDependency`.
export type EChartParallelSeriesOption = ComposeOption<ParallelSeriesOption | LegendComponentOption> & {
  parallel?: ParallelComponentOption | ParallelComponentOption[];
  parallelAxis?: ParallelAxisOption | ParallelAxisOption[];
};
// Funnel is the part-to-whole family's second render variant; it shares the pie
// slice model but lays out stacked trapezoids (no radial coordinate component).
export type EChartFunnelSeriesOption = ComposeOption<FunnelSeriesOption>;
// Hierarchy families render a value-weighted tree; no cartesian axis component.
export type EChartTreemapSeriesOption = ComposeOption<TreemapSeriesOption>;
export type EChartSunburstSeriesOption = ComposeOption<SunburstSeriesOption>;
export type EChartFlameGraphOption = ComposeOption<CustomSeriesOption>;
// Relations (graph) renders nodes plus links. The `graph` series ships its own
// `View` coordinate system, so no coordinate component is composed in.
export type EChartGraphSeriesOption = ComposeOption<GraphSeriesOption>;
// Geo renders a `custom` series of each GeoJSON layer, a `scatter` series of markers, a `heatmap` series of each
// heatmap layer and a `lines` series of each route layer on the basemap `geo` component. Each heatmap has a hidden
// `visualMap` for its gradient.
export type EChartGeoOption = ComposeOption<
  | GeoComponentOption
  | ScatterSeriesOption
  | HeatmapSeriesOption
  | LinesSeriesOption
  | CustomSeriesOption
  | VisualMapComponentOption
>;
// Relations (sankey) lays the same node/link model out as weighted flow ribbons.
export type EChartSankeySeriesOption = ComposeOption<SankeySeriesOption>;
// Relations (chord) lays the same node/link model out as a ring of arcs joined by
// ribbons. Self-contained: it pins `coordinateSystem: 'none'`, so nothing is composed in.
export type EChartChordSeriesOption = ComposeOption<ChordSeriesOption>;
/**
 * The stream family's option: its series plus the `singleAxis` coordinate
 * component(s) they are laid out on. Like the parallel option above, the
 * coordinate component is added by hand rather than through `ComposeOption`'s
 * dependency mechanism — `SingleAxisOption` carries no `mainType: 'singleAxis'`
 * literal for `GetDependency` to key on.
 *
 * Two shapes: the river emits one `themeRiver` over one axis, the bubble variant
 * emits one `scatter` per layer over an *array* of axes (see `options/streamBubble.ts`).
 */
export type EChartStreamSeriesOption = ComposeOption<ThemeRiverSeriesOption | ScatterSeriesOption> & {
  singleAxis?: SingleAxisOption | SingleAxisOption[];
};
/**
 * @todo revisit
 * A single pie slice data item. ECharts types a pie series' `data` as
 * `(number | '-' | number[] | PieDataItemOption)[]`; we exclude the primitive
 * and array forms to keep the object item type (with `name`, `value`, etc.).
 */
export type EChartPieDataItem = Exclude<NonNullable<PieSeriesOption['data']>[number], number | string | unknown[]>;
// export type EChartPieDataItem = Array<OptionDataValueNumeric | OptionDataValueNumeric[] | PieDataItemOption>;
export type EChartCandlestickSeriesOption = ComposeOption<CandlestickSeriesOption>;
export type EChartBoxPlotSeriesOption = ComposeOption<BoxplotSeriesOption>;
export type EChartEffectScatterSeriesOption = ComposeOption<EffectScatterSeriesOption>;

// The line series is the annotation overlay (lib/echarts/options/annotations.ts), and the custom
// series is the annotation markers (lib/echarts/options/annotationMarkers.ts). The scatter series is the
// outliers and the means of a calculated boxplot (lib/echarts/converters/multiValueCartesian.ts).
export type EChartMultiValueCartesianSeriesOption = ComposeOption<
  CandlestickSeriesOption | BoxplotSeriesOption | LineSeriesOption | CustomSeriesOption | ScatterSeriesOption
>;
export type EChartCartesianSeriesOption = ComposeOption<
  // The custom series is the annotation markers (lib/echarts/options/annotationMarkers.ts).
  | BarSeriesOption
  | LineSeriesOption
  | CandlestickSeriesOption
  | ScatterSeriesOption
  | EffectScatterSeriesOption
  | CustomSeriesOption
>;

// A single cartesian series entry narrowed to the single-series union so arrays assign to a `series` field.
export type EChartSingleValueCartesianSeries = Exclude<NonNullable<EChartCartesianSeriesOption['series']>, unknown[]>;
export type EChartBuildOption =
  | EChartBinnedHeatmapOption
  | EChartMatrixHeatmapOption
  | EChartBarSeriesOption
  | EChartLineSeriesOption
  | EChartScatterSeriesOption
  | EChartPieSeriesOption
  | EChartRadarSeriesOption
  | EChartParallelSeriesOption
  | EChartFunnelSeriesOption
  | EChartGaugeSeriesOption
  | EChartTreemapSeriesOption
  | EChartSunburstSeriesOption
  | EChartFlameGraphOption
  | EChartGraphSeriesOption
  | EChartSankeySeriesOption
  | EChartChordSeriesOption
  | EChartStreamSeriesOption
  | EChartGeoOption
  | EChartTimelineOption
  | EChartStatOption
  | EChartCandlestickSeriesOption
  | EChartBoxPlotSeriesOption
  | EChartEffectScatterSeriesOption
  | EChartCartesianSeriesOption
  | EChartMultiValueCartesianSeriesOption;

/** Self-contained chart family: option building, legend, and tooltip metadata. */
/**
 * An advisory the panel surfaces in its corner, for when the chart had to change
 * the user's data to render it at all (today: the sankey cycle policy).
 *
 * Deliberately not a Grafana panel-*chrome* notice. That slot is fed only from
 * `DataFrame.meta.notices` on the scene's data object — `PanelNoticesRenderer`
 * reads `sceneGraph.getData(model).useState()` — which a panel plugin does not
 * own and cannot write without mutating a prop it was handed. So the panel renders
 * its own equivalent affordance (icon + tooltip) inside the viz area instead.
 */
export interface ChartNotice {
  severity: 'info' | 'warning';
  /** Short sentence shown in the notice tooltip. */
  text: string;
}

/**
 * Chart items to emphasise while a legend row is hovered, as an ECharts
 * `highlight`/`downplay` payload. One entry per data table involved: graph-like
 * series (graph / sankey / chord) keep nodes and edges in two tables addressed by
 * `dataType`. Each `highlight` blurs again from its own first mark, so give one
 * entry when the series focus already reaches the other marks.
 * https://echarts.apache.org/en/api.html#action.highlight
 */
export type LegendHighlightTarget =
  | {
      /** `'node'` / `'edge'` for graph-like series; omit for single-table series. */
      dataType?: 'node' | 'edge';
      /** Rows within that table. Batched, since ECharts accepts an array. */
      dataIndex: number[];
    }
  /** All marks of the series, for a chart with one series for each legend row. */
  | { seriesName: string };

/**
 * How the panel's own zoom buttons reach a family's view — see `ChartZoomControls`.
 *
 * ECharts registers one roam action per series type that owns a `View` coordinate
 * system (`registerRoamActionSimply`), and the action resolves that view directly, so
 * it scales the chart whether or not `roam` is enabled. That is what lets zoom be a
 * button instead of the scroll wheel.
 * https://echarts.apache.org/en/api.html#action.graphRoam
 */
export interface ChartZoomAction {
  /** The registered action type, e.g. `'graphRoam'` / `'sankeyRoam'`. */
  type: string;
  /** Index of the series that owns the view coordinate system. */
  seriesIndex?: number;
  /** The scale of one button click. Without it, `ChartZoomControls` uses its own step. */
  zoomStep?: number;
  /** Index of the `geo` component that owns the view, for `'geoRoam'`. */
  geoIndex?: number;
  /**
   * The option that restores the start view for a viz area size. Without it, the reset writes
   * the identity `zoom` and `center` of the first series.
   */
  getResetOption?(size: { width: number; height: number }): EChartBuildOption | undefined;
}

/** A known data problem that prevents a chart module from drawing a chart. */
export interface ChartDataIssue {
  /** Stable code for tests and future handling of specific issues. */
  reason: string;
  /** Message that tells the user how to fix the problem in the panel no-data view. */
  message: string;
}

/** How the panel coordinates ECharts resize and option rebuild work. */
export type ChartResizeStrategy = 'immediate' | 'animated-force' | 'fixed';

/** Plot dimensions available after a panel resize becomes quiet. */
export interface SettledResizeDimensions {
  plotWidth: number;
  plotHeight: number;
}

export type ResizeOption = (
  plot: SettledResizeDimensions & Pick<BaseOptionParts, 'isGrafanaLegend'>
) => EChartBuildOption | undefined;

/** One cell of the chart as a DOM element: its box in pixels of the chart, and what core gives a DOM cell. */
export interface ChartCell extends RepeaterCell {
  /** The text of the cell for a screen reader. */
  text: string;
  /** The browser tooltip of the cell. With no tooltip, a cell with one data link shows the title of the link. */
  tooltip?: string;
  getLinks: DataLinkSupplier;
}

/** A chart that can be higher than its panel (see `ChartModule.getViewport`). */
export interface ChartViewport {
  /** The height of the chart in px. When the panel is lower, the chart scrolls. */
  minHeight: number;
  /** True after a zoom. `EChart` then shows the Reset zoom button. */
  isZoomed: boolean;
  startsAtBottom?: boolean;
}

export interface ChartModule {
  /** Per-chart default legend options; merged under the user's `options.legend`. */
  legend: VizLegendOptions;

  // Null remains the generic fallback for chart families without a data-issue resolver.
  buildOption(ctx: ChartContext, base: BaseOptionParts): EChartBuildOption | null;

  buildLegendItems(ctx: ChartContext, calcs: string[]): VizLegendItem[];

  /** Return a known data problem before the chart mounts, or nothing when the chart can render. */
  getDataIssue?(ctx: ChartContext): ChartDataIssue | undefined;

  getOutsideDataRange?(ctx: ChartContext): AbsoluteTimeRange | undefined;

  /**
   * The data links of each data item of the first series, by `dataIndex`. A click on an item opens its link, or
   * a menu when it has more than one (`useDataLinkClicks`). The gauge family sets it: its panel has no tooltip,
   * which shows the links of the other families.
   */
  getDataLinks?(ctx: ChartContext): DataLinkSupplier[];

  /**
   * The text of the chart for assistive tools. With a text, the chart element has the role `img` and this text
   * as its accessible name. The gauge family sets it: its values are text in core Gauge, and a canvas has no text.
   * https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Reference/Roles/img_role
   */
  getAccessibleText?(ctx: ChartContext): string | undefined;

  /**
   * The cells of the chart as DOM elements above the canvas (`ChartCells`), for a plot size in pixels. The stat
   * family sets it: a cell of core Stat is a DOM element with text, keyboard focus and a browser tooltip.
   */
  getCells?(ctx: ChartContext, plot: SettledResizeDimensions): ChartCell[];

  /**
   * True when `buildOption` calculates its layout in pixels from the plot size. A panel resize then builds the option again.
   * A chart with a grid also builds the option again when a draw changes the grid width (`BaseOptionParts.gridWidth`).
   * A function decides for each render, like `singleTooltipOnly`.
   */
  rebuildOnResize?: boolean | ((ctx: ChartContext) => boolean);

  /**
   * True when `buildOption` picks the axis ticks from the plot size, and the series do not depend on the axes. A
   * panel resize then replaces only the axes, so ECharts keeps the data of the series.
   */
  updateAxesOnResize?: boolean | ((ctx: ChartContext) => boolean);

  /** A chart that can be higher than its panel, or nothing for a chart as high as its panel. Only the flame graph sets it. */
  getViewport?(ctx: ChartContext, viewRoot?: string): ChartViewport | undefined;

  /** Return the resize behavior for the current chart context. */
  getResizeStrategy?(ctx: ChartContext): ChartResizeStrategy;

  /** Return a merging runtime option after the final resize, or nothing when no update is needed. */
  getSettledResizeOption?(ctx: ChartContext, dimensions: SettledResizeDimensions): EChartBuildOption | undefined;

  /**
   * Advisories to show in the panel's corner for this render — see
   * {@link ChartNotice}. Optional; families with nothing to report omit it and
   * the panel renders no badge.
   */
  getNotices?(ctx: ChartContext): ChartNotice[];

  /**
   * The points that each series draws, for the proximity hover (see `lib/echarts/tooltip/proximity`), or
   * nothing when the chart keeps the hit test of ECharts.
   */
  getHoverPoints?(ctx: ChartContext): SeriesPoints[] | undefined;

  /**
   * The points that each series draws, for the touch navigation of a pinned tooltip (see `lib/echarts/touchNav`),
   * or nothing when the chart has no navigation. `plot` is the size that `buildOption` gets.
   */
  getNavPoints?(ctx: ChartContext, plot: Pick<BaseOptionParts, 'plotWidth' | 'plotHeight'>): NavPoints | undefined;

  /**
   * Chart items to emphasise while the legend row labelled `label` is hovered —
   * see {@link LegendHighlightTarget}. Optional; families that omit it get no
   * legend hover emphasis. Relations, multivariate and cartesian implement it.
   * A cartesian mark publishes its series only when this gives a target (`useSeriesHover`).
   */
  getLegendHighlightTargets?(ctx: ChartContext, label: string): LegendHighlightTarget[];

  /**
   * The roam action the panel's zoom buttons should dispatch for this render, or
   * `undefined` to draw no buttons — see {@link ChartZoomAction}. Optional; a family
   * that omits it gets no zoom controls, which is every family but relations and geo.
   */
  getZoomAction?(ctx: ChartContext): ChartZoomAction | undefined;

  /** The legends of the map layers, in the lower left corner of the chart. Only geo implements it. */
  getMarkerLegends?(ctx: ChartContext): MarkerLegend[];

  /** The rows of the map route layers, for the crosshair of the dashboard hover time. Only geo implements it. */
  getRouteTracks?(ctx: ChartContext): RouteTrack[];

  /**
   * The timestamps this render can be stepped through, or `null` to draw no time slider —
   * see `ChartTimeSlider`.
   *
   * Only relations implements it, and only with its slider option on against data that has
   * more than one stop (`graphWideTimeline`). A module capability, so `Panel` stays
   * family-agnostic — the same shape as `getNotices` and `getZoomAction`.
   */
  getTimeline?(ctx: ChartContext): number[] | null;

  /**
   * Every name the legend's visibility override has to account for, when that is
   * **wider than the legend itself**.
   *
   * The toggle persists as core's `hideSeriesFrom` system override: a `byNames`
   * matcher in *exclude* mode listing the names to keep, i.e. "hide everything
   * else". "Everything else" is whatever Grafana's override engine can match, so if
   * a family has fields the legend does not list, isolating one legend row hides
   * those too — silently, because nothing in the legend refers to them.
   *
   * Relations is the case: the legend lists nodes, but under the field-based graph
   * contract each **edge** is also a field, so hiding one node would otherwise erase
   * every edge in the panel. It returns node names plus edge names, which keeps the
   * edges in the kept list and leaves the graph semantics (drop the links touching a
   * hidden node) to the chart, where they belong.
   *
   * Optional: families whose legend rows are their whole field universe omit it, and
   * `useSeriesVisibility` falls back to the legend item names.
   */
  getOverrideTargetNames?(ctx: ChartContext): string[];

  /**
   * Resolve the value formatter for a hovered tooltip item so each series
   * formats with its own field's unit/decimals overrides. Chart families map the
   * item to a field differently (by `seriesIndex` or `dataIndex`). Optional:
   * families whose items all share the panel formatter omit it and
   * `buildPanelTooltip` falls back to `ctx.formatValue`.
   */
  getTooltipValueFormatter?(ctx: ChartContext): TooltipValueFormatterResolver;

  /**
   * Resolve the source `Field` + row index for a hovered tooltip item, so the
   * tooltip footer can surface that field's data links and label-based ad-hoc
   * filters. Optional: families whose items have no clean field mapping
   * (multi-value cartesian, heatmap cells, hierarchy nodes) omit it and render no
   * footer.
   */
  getTooltipFieldResolver?(ctx: ChartContext): TooltipFieldResolver;

  /**
   * The full tooltip of one hovered item, or nothing when the item has the tooltip of `buildTooltipModel`. The
   * cartesian family gives the tooltip of a point on a number x axis, as core XY chart.
   * https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/xychart/XYChartTooltip.tsx
   */
  getTooltipItemModel?(ctx: ChartContext): ((item: CallbackDataParams) => TooltipModel | undefined) | undefined;

  /**
   * Labels for the dimensions a multi-value series packs into one item, so the
   * tooltip lists them all instead of just the last. Only families that draw
   * several values per x (candlestick, boxplot) implement this; see
   * {@link TooltipModelOptions.multiValueDimensions}.
   */
  getTooltipDimensions?(ctx: ChartContext): string[] | undefined;

  /**
   * Where the dimensions of {@link getTooltipDimensions} start in an item's `value`.
   * Default `1` (candlestick and boxplot items start with the data index); see
   * {@link TooltipModelOptions.multiValueOffset}.
   */
  tooltipDimensionOffset?: number;

  /**
   * The panel `tooltip` of the family, in place of the one of `buildPanelTooltip`. With `undefined`, the panel
   * uses the one of `buildPanelTooltip`. The geo family sets it: its tooltip modes are the core Geomap modes.
   * The families with `getPointerTooltip` set it for the "All" mode (see `getPointerTooltipOption`).
   * https://echarts.apache.org/en/option.html#tooltip
   */
  getTooltipOption?(ctx: ChartContext): TooltipOption | undefined;

  /**
   * The tooltip at the time of another panel, for the shared crosshair and shared tooltip of the dashboard (see
   * `useCursorSync`). It has the All rows, also when the panel tooltip is Single, as core. With `undefined`, a panel
   * with a time axis shows only the crosshair.
   */
  getSyncedTooltip?(ctx: ChartContext): SyncedTooltip | undefined;

  getPointerTooltip?(ctx: ChartContext): PointerTooltip | undefined;

  getResizeOption?(ctx: ChartContext): ResizeOption | undefined;

  /**
   * The family has no meaningful "All" tooltip, so a persisted
   * `tooltip.mode: multi` is clamped back to Single when building the option.
   * Its editor should also pass `singleOnly` to `addTooltipOptions`; this covers
   * dashboards saved before the option was withdrawn.
   *
   * Only radar sets this today. Hierarchy's editor passes `singleOnly` (see
   * `modules/hierarchy/module.tsx`) but `hierarchyChartModule` does not set this,
   * so a dashboard saved with `multi` still builds an axis trigger there. Left
   * alone deliberately: setting it would change what those saved dashboards
   * render.
   *
   * A function decides for each render: the cartesian `histogram` series type draws its own
   * "All" rows in the tooltip of each bar.
   */
  singleTooltipOnly?: boolean | ((ctx: ChartContext) => boolean);
  /**
   * The category axis is a cartesian grid axis with the series side by side (the
   * cartesian family). Then the "All" tooltip lists every series at the hovered
   * category, as core Bar chart, instead of the one hovered item.
   */
  sharedCategoryAxis?: boolean;
  /**
   * The family renders on a time axis but cannot host the drag-to-zoom brush, so
   * `buildPanelChartOption` omits the `brush` component even though the axis type
   * is `time`. Set by the stream family: `BrushComponent` attaches to a cartesian
   * `grid`, and a `singleAxis` chart has none, so the cursor would arm a drag that
   * never resolves to a time range.
   */
  disableTimeBrush?: boolean;
  getBrushSelection?(ctx: ChartContext): BrushSelection;
  /**
   * The legend lists states, not series, so a click must not hide anything. The
   * panel renders `VizLegend` as `readonly`, as core's state timeline does.
   */
  legendReadonly?: boolean;
}

export type CartesianOption = ComposeOption<
  BarSeriesOption | LineSeriesOption | ScatterSeriesOption | EffectScatterSeriesOption
>;

/**
 * Multi-value cartesian option (candlestick OHLC / boxplot five-number summary).
 * Kept separate from `CartesianOption` because these series carry several aligned
 * dimensions per x position rather than a single value, and don't share the
 * single-value options (e.g. `stack`).
 */
export type MultiValueCartesianOption = ComposeOption<CandlestickSeriesOption | BoxplotSeriesOption>;
