import { type Field, type LinkModel } from '@grafana/data';
import { type ECElementEvent } from 'echarts/core';
import { type SeriesPoints } from 'lib/echarts/tooltip/proximity';
import {
  type EChartsTooltipTrigger,
  type PointerTooltip,
  type TooltipModel,
  type TooltipSink,
} from 'lib/echarts/tooltip/types';

/** A box in window coordinates. */
export interface TooltipAnchor {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OneClickLink {
  source: NonNullable<TooltipModel['source']>;
  link: LinkModel<Field>;
}

export interface EChartsTooltipState {
  /** The hovered content, or `null` when nothing is hovered. */
  model: TooltipModel | null;
  /** Cursor position in window coordinates. */
  position: { x: number; y: number } | null;
  /**
   * The box of the hovered annotation marker in window coordinates, or `null`. The overlay puts
   * the tooltip of an annotation under this box, not at the cursor, as core `AnnotationMarker`.
   */
  anchor: TooltipAnchor | null;
  visible: boolean;
  /** Whether the user has click-to-pinned the tooltip (freezes content, enables interaction). */
  pinned: boolean;
  /**
   * The chart element that was clicked to pin, when the click landed on one. Lets
   * the overlay pick the clicked row's footer source in multi-row ("All")
   * tooltips, mirroring core's hovered-series footer. `null` when pinned from an
   * empty-grid click.
   *
   * Only the indices are kept, not the whole `ECElementEvent` — that would retain
   * the ZRender event and its DOM node for as long as the tooltip stays pinned.
   *
   * `dataType` discriminates the two data tables a graph-like series (graph /
   * sankey / chord) exposes: `'node'` vs `'edge'`. Without it a `dataIndex` is
   * ambiguous, and edge 3 is indistinguishable from node 3.
   */
  pinnedItem: Pick<ECElementEvent, 'seriesIndex' | 'dataIndex' | 'dataType'> | null;
  /**
   * The proximity-focused series, or `null` when none is within the focus band.
   *
   * Drives the bold ("active") row in multi-row "All" tooltips, mirroring core,
   * where the emphasised row is the vertically nearest series — not whichever
   * element ECharts happens to consider hovered. Kept separate from `model` so
   * it survives the two arriving in either order: in axis mode ECharts rebuilds
   * the model from its own mousemove handling, independently of this hook's.
   */
  activeSeriesIndex: number | null;
  /** The tooltip shows the time of another panel (see `useCursorSync`), not a hover of this panel. */
  synced?: boolean;
  /** The heatmap cell under the pointer, from the `info` of its element. With an overlay, the "All" model has none. */
  itemSource?: TooltipModel['source'];
  /** The link that a click opens. Made on hover and kept, because Grafana empties the arrays of the replaced data. */
  oneClick?: OneClickLink;
}

export interface EChartsTooltipOptions {
  /**
   * Identifies this panel's legend container in the DOM. A press inside a marked legend keeps the pin open, since the
   * panel legend changes series visibility rather than dismissing the tooltip; another panel's legend still dismisses.
   * Without it, any marked legend counts.
   */
  legendMarkerId?: string;
  /**
   * Per-series values enabling Grafana-parity proximity hover (see
   * `lib/echarts/tooltip/proximity`). Omit — or pass an empty array — to fall
   * back to ECharts' native hit-testing, which is what non-cartesian families
   * (pie, treemap, heatmap) want.
   */
  series?: readonly SeriesPoints[];
  /** Core's "Hover proximity" (px); see `findHoveredPoint`. */
  hoverProximity?: number;
  /** True for a canvas point where a click pins no tooltip, for example the y-axis labels (`useValueAxisPan`). */
  noPinAt?: (x: number, y: number) => boolean;
  pointerTooltip?: PointerTooltip;
}

export interface EChartsTooltipController {
  state: EChartsTooltipState;
  /** Stable sink passed into `buildPanelChartOption`; receives hovered content each move. */
  sink: TooltipSink;
  /** Report the resolved ECharts tooltip `trigger` after each `setOption` (drives hide behavior). */
  reportTrigger: (trigger: EChartsTooltipTrigger) => void;
  /**
   * End the emphasis of the hovered or pinned mark. Call it before `setOption`, and call the function that it returns
   * after the draw, which starts the emphasis again.
   */
  suspendEmphasis: () => () => void;
  /** Dismiss a pinned tooltip (used by the overlay's close affordances). */
  dismiss: () => void;
  /** The pointer is on the tooltip (`true`), or left it. Keeps the tooltip of an annotation open under the pointer. */
  hold: (held: boolean) => void;
  /**
   * The cursor's last position in canvas coordinates, or `null` before the first
   * pointer event. Tooltip formatters that need the hovered time read this,
   * since ECharts' item params do not carry the pointer.
   */
  getPointerOffset: () => { x: number; y: number } | null;
  /**
   * Pin the tooltip beside the canvas pixel `offset`, as a click there (touch gestures). With no `target`, the
   * tooltip pins the item that the last hover found.
   */
  pinAt: (target: { seriesIndex: number; dataIndex: number } | null, offset: [number, number]) => void;
  /** Opens the one-click link of the hovered item, for a tap. Returns `false` when there is none, so the tap pins. */
  openOneClickLink: () => boolean;
  /** Shows the tooltip at the time of another panel, at the client `position`. A pinned tooltip stays. */
  showSynced: (model: TooltipModel, position: { x: number; y: number }) => void;
  /** Hides the tooltip of `showSynced`. A tooltip of a hover of this panel stays. */
  hideSynced: () => void;
}
