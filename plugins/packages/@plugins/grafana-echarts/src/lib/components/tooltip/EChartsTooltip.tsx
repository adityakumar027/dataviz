import { css, cx } from '@emotion/css';
import { type Field, type GrafanaTheme2, type LinkModel } from '@grafana/data';
import { TooltipDisplayMode, type VizTooltipOptions } from '@grafana/schema';
import {
  type AdHocFilterModel,
  Button,
  type FilterByGroupedLabelsModel,
  getFieldDisplayLinks,
  IconButton,
  isTooltipScrollable,
  type PanelContext,
  Portal,
  usePanelContext,
  useStyles2,
  VizTooltipColorIndicator,
  VizTooltipFooter,
  VizTooltipHeader,
  VizTooltipWrapper,
} from '@grafana/ui';
import {
  type TooltipAdHocFilter,
  type AnnotationTooltipContent as AnnotationContent,
  type TooltipFilters,
  type TooltipRow,
  type TooltipSource,
} from 'lib/echarts/tooltip/types';
import { isEmptyTooltipModel } from 'lib/echarts/tooltip/model';
import React, { useContext, useLayoutEffect, useRef } from 'react';
import { TooltipActionContext } from './tooltipActionContext';
import { AnnotationTooltipContent } from './AnnotationTooltipContent';
import { AnnotationTooltipHeader } from './AnnotationTooltipHeader';
import { TOOLTIP_MARKER_ATTR } from './constants';
import { anchorTransform, cursorTransform } from './placement';
import { TooltipRows } from './TooltipRows';
import { type EChartsTooltipState, type OneClickLink } from './types';

/**
 * `mode`/`maxWidth`/`maxHeight` are the panel's own Grafana tooltip options:
 * `mode` drives whether the content area scrolls, `maxWidth` bounds the box (long
 * labels wrap) and `maxHeight` enables the scroll in Multi mode.
 */
interface Props extends Pick<VizTooltipOptions, 'mode' | 'maxWidth' | 'maxHeight'> {
  state: EChartsTooltipState;
  /** Dismisses a pinned tooltip; wired to the close button. */
  dismiss: () => void;
  /**
   * Opens the annotation editor at the pinned cursor: the footer's "Add annotation" button.
   * `undefined` hides the button, as core does when `PanelContext.canAddAnnotations` is false.
   */
  annotate?: () => void;
  /** Opens the annotation editor for the annotation of the tooltip: the "Edit" button of its header. */
  editAnnotation?: (annotation: AnnotationContent) => void;
  /** Tells that the pointer is on the tooltip, or left it (`EChartsTooltipController.hold`). */
  hold?: (held: boolean) => void;
}

/** "filter for" operator (`=`); `AdHocFilterModel['operator']` is `'=' | '!='`. */
const FILTER_FOR: AdHocFilterModel['operator'] = '=';
/** "filter out" operator (`!=`), applied to the whole hovered mark at once. */
const FILTER_OUT: AdHocFilterModel['operator'] = '!=';

/**
 * The filters a hovered item offers, grouped the way the footer renders them.
 *
 * **Every filter is gated on the standard `filterable` field config**, which is core's own
 * gate for the same buttons: the table's cell menu offers "Filter for value" only when
 * `field.config.filterable` is set (`DefaultCell`, `render-hooks`). The flag means "this
 * field can be filtered on at the source" — datasources that support ad-hoc filters set it,
 * and a user asserts it per field with a **Filterable** override or the Fields tab's switch.
 * Without it a "Filter for" button writes a filter the datasource ignores or, worse, one
 * that matches nothing and empties the dashboard.
 *
 * The gate is applied **twice, in two places**, because there are two ways filters arrive:
 *
 * - a model that states its own `filters` has already applied it, per mark, and its answer
 *   is taken as given. Only relations does, and it has to: one of its marks — a node the
 *   response only implied — has no field for this function to ask, and takes its opt-in
 *   from a name override or the edges that named it. See `markFilterable` in `tooltip/relations.ts`;
 * - the label walk every other family uses is gated here, on the hovered field itself.
 *
 * Data links are **not** gated either way: a link is the field's own config, not a claim
 * about the query.
 */
function resolveFilters(state: EChartsTooltipState, sources: TooltipSource[]): TooltipFilters {
  // A model that states its own filters replaces the label walk rather than adding to
  // it. A node's identity is its `field.name` rather than a label, an edge's endpoint
  // labels are the wide contract's canonical keys, which may not be keys the datasource
  // knows, and the two groups below are not the same set on either mark. See
  // {@link TooltipFilters}.
  if (state.model?.filters != null) {
    return state.model.filters;
  }
  // Every other family: one pair per label, offered individually and as a whole. The
  // values of a real label set differ, so no two buttons read the same.
  const pairs = sources
    .filter((source) => source.field.config.filterable === true)
    .flatMap((source) => Object.entries(source.field.labels ?? {}).map(([key, value]) => ({ key, value })));
  return { each: pairs, filterFor: pairs, filterOut: pairs };
}

/** Keep the first entry per key, preserving order. */
function dedupeBy<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const id = key(item);
    if (seen.has(id)) {
      return false;
    }
    seen.add(id);
    return true;
  });
}

/** The footer's data links across every source field, deduped like core's own. */
function collectDataLinks(sources: TooltipSource[]): Array<LinkModel<Field>> {
  const links = sources.flatMap((source) => getFieldDisplayLinks(source.field, source.rowIndex));
  return dedupeBy(links, (link) => `${link.title}/${link.href}`);
}

/**
 * The footer with the data links of an annotation, or nothing when it has no link. An annotation of a
 * cluster has its own footer, with the links of its own row of the annotation frame.
 */
function annotationLinks(annotation: Pick<AnnotationContent, 'sources'>): React.ReactNode {
  const dataLinks = collectDataLinks(annotation.sources ?? []);
  return dataLinks.length > 0 ? <VizTooltipFooter dataLinks={dataLinks} /> : null;
}

/** The footer's "filter for" buttons: one per label/value pair, deduped. */
function collectAdHocFilters(
  pairs: TooltipAdHocFilter[],
  onAddAdHocFilter: PanelContext['onAddAdHocFilter']
): AdHocFilterModel[] {
  if (onAddAdHocFilter == null) {
    return [];
  }
  const filters = pairs.map(({ key, value }) => ({
    key,
    value,
    operator: FILTER_FOR,
    onClick: () => onAddAdHocFilter({ key, value, operator: FILTER_FOR }),
  }));
  return dedupeBy(filters, (filter) => `${filter.key}/${filter.value}`);
}

/**
 * The footer's "Filter on / Filter out this value" pair, each half applying its own set of
 * pairs at once.
 *
 * The negative half is why this exists: `VizTooltipFooter` renders each `adHocFilters`
 * entry as literally "Filter for '<value>'" whatever its operator, so a `!=` smuggled
 * through that list would be a button that says the opposite of what it does.
 * `filterByGroupedLabels` is core's own answer — two correctly-labelled buttons over a
 * whole set — so a `!=` is offered there rather than invented here.
 *
 * The two halves take **separate** sets because the component renders both buttons whenever
 * it is given the object at all, so a mark whose positive conjunction is meaningless cannot
 * simply omit one. A relations node is that mark: negating both endpoints excludes it,
 * asserting both matches only self-loops. See `nodeFilters`.
 */
function groupedLabelFilters(
  { filterFor, filterOut }: TooltipFilters,
  onAddAdHocFilter: PanelContext['onAddAdHocFilter']
): FilterByGroupedLabelsModel | undefined {
  if (onAddAdHocFilter == null || (filterFor.length === 0 && filterOut.length === 0)) {
    return undefined;
  }
  const apply = (pairs: TooltipAdHocFilter[], operator: AdHocFilterModel['operator']) => () => {
    for (const { key, value } of pairs) {
      onAddAdHocFilter({ key, value, operator });
    }
  };
  return {
    onFilterForGroupedLabels: apply(filterFor, FILTER_FOR),
    onFilterOutGroupedLabels: apply(filterOut, FILTER_OUT),
  };
}

/**
 * The footer's source fields: the single focused item's (Single mode), else the
 * rows matching the clicked series (multi-row "All" tooltips) — mirroring core,
 * where the pinned footer belongs to the hovered series.
 *
 * Usually one source. A multi-value item (candlestick/boxplot) expands into one
 * row per packed dimension, each backed by its own field, and those rows all
 * share the item's series index — so all of them match and the footer shows the
 * union of their links.
 *
 * A pin without a chart item (`pinnedItem` null, for example when only ZRender's
 * click fired) still resolves when every row belongs to one series: the rows'
 * shared index is the only series the tooltip describes, as a single focused
 * radar polygon or multi-value Single tooltip. Rows spanning several series keep
 * the footer empty because no one of them was clicked.
 */
function resolveActiveSources(state: EChartsTooltipState): TooltipSource[] {
  const { model, itemSource, pinned, pinnedItem, activeSeriesIndex } = state;
  if (model == null) {
    return [];
  }
  const source = model.source ?? itemSource;
  if (source != null) {
    return [source];
  }
  const seriesIndex = (pinned ? pinnedItem?.seriesIndex : activeSeriesIndex) ?? singleRowSeriesIndex(model.rows);
  if (seriesIndex == null) {
    return [];
  }
  return model.rows.flatMap((row) => (row.seriesIndex === seriesIndex && row.source != null ? [row.source] : []));
}

/**
 * The one-click link of the hovered item, as core `TooltipPlugin2`. An "All" tooltip has the link of the focused
 * series, as core takes the closest series. Annotations and exemplars have none: their footer has their links on hover.
 * https://github.com/grafana/grafana/blob/main/packages/grafana-ui/src/components/uPlot/plugins/TooltipPlugin2.tsx
 */
export function resolveOneClickLink(state: EChartsTooltipState): OneClickLink | undefined {
  const { model, visible, pinned, synced, oneClick } = state;
  if (!visible || pinned || synced || model?.annotation != null || model?.exemplar != null) {
    return undefined;
  }
  const source = resolveActiveSources(state).find(({ field }) => field.config.links?.some((link) => link.oneClick));
  if (source == null) {
    return undefined;
  }
  const { field, rowIndex } = source;
  if (oneClick?.source.field === field && oneClick.source.rowIndex === rowIndex) {
    return oneClick;
  }
  const link = getFieldDisplayLinks(field, rowIndex).find((link) => link.oneClick && link.origin.values.length > 0);
  return link && { source, link };
}

function singleRowSeriesIndex(rows: TooltipRow[]): number | undefined {
  const [first] = rows;
  if (first?.seriesIndex == null || !rows.every((row) => row.seriesIndex === first.seriesIndex)) {
    return undefined;
  }
  return first.seriesIndex;
}

/**
 * Chrome copied from core's `TooltipPlugin2` wrapper so the tooltip is
 * indistinguishable from the core panels': elevated background, weak border,
 * default radius, z2 shadow (z3 pinned), no padding of its own (the VizTooltip
 * content pieces carry their padding), and transform-based positioning with no
 * transition.
 */
const getStyles = (theme: GrafanaTheme2) => ({
  wrapper: css({
    top: 0,
    left: 0,
    zIndex: theme.zIndex.tooltip,
    whiteSpace: 'pre',
    borderRadius: theme.shape.radius.default,
    position: 'fixed',
    background: theme.colors.background.elevated,
    border: `1px solid ${theme.colors.border.weak}`,
    boxShadow: theme.shadows.z2,
    userSelect: 'text',
  }),
  // Match VizTooltipFooter sections for custom actions.
  actionSection: css({
    borderTop: `1px solid ${theme.colors.border.medium}`,
    padding: theme.spacing(1),
  }),
  pinned: css({
    boxShadow: theme.shadows.z3,
  }),
  // The edit and delete buttons of an annotation header.
  annotationActions: css({ display: 'flex', gap: theme.spacing(1) }),
  // Room in the header of a pinned annotation tooltip for the close button, which is absolute.
  closeButtonSpace: css({ width: theme.spacing(3) }),
  // Matches core's tooltip CloseButton placement (absolute top-right).
  closeButton: css({
    position: 'absolute',
    margin: 0,
    right: 5,
    top: 6,
    // Above the header of a cluster (`AnnotationTooltipHeader`, z-index 1), which is after the button in the document.
    zIndex: 2,
  }),
});

/**
 * Renders the ECharts hover state with `@grafana/ui`'s `VizTooltip` pieces,
 * visually matching the core Grafana panel tooltips (timeseries/barchart). It is
 * purely presentational — it consumes {@link EChartsTooltipState} and knows
 * nothing about ECharts — so the React tooltip layer stays isolated from the
 * chart code.
 *
 * When pinned, the tooltip is interactive, shows a close button, and a footer
 * with the focused field's data links and label-based ad-hoc filters.
 * A hovered annotation marker shows the annotation under the header ({@link AnnotationTooltipContent}),
 * and the data links of the annotation frame in the footer. The tooltip is under the marker.
 * A hovered exemplar marker shows the fields of the exemplar, and their data links in the footer.
 * https://github.com/grafana/grafana/blob/main/public/app/features/visualization/data-hover/ExemplarTooltip.tsx
 * The footer of a data tooltip has an "Add annotation" button when the caller gives `annotate`.
 * The tooltip of an annotation is interactive with no pin, as core: the pointer can go onto it (`hold`).
 * The header of an annotation that Grafana saved has the "Edit" and "Delete" buttons, as core
 * `AnnotationTooltip`, when `PanelContext.canEditAnnotations` and `canDeleteAnnotations` permit. Each
 * annotation of a cluster has its own header and buttons, as core `AnnotationTooltipCluster`.
 * https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/timeseries/plugins/annotations/AnnotationTooltip.tsx
 */
export const EChartsTooltip: React.FC<Props> = ({
  state,
  dismiss,
  annotate,
  editAnnotation,
  hold,
  mode,
  maxWidth,
  maxHeight,
}) => {
  // Hooks must run before any early return (Rules of Hooks).
  const { onAddAdHocFilter, canEditAnnotations, canDeleteAnnotations, onAnnotationUpdate, onAnnotationDelete } =
    usePanelContext();
  const action = useContext(TooltipActionContext);
  const styles = useStyles2(getStyles);
  const wrapperRef = useRef<HTMLDivElement>(null);
  // Latest placement, so the ResizeObserver below always positions against the
  // current cursor without being torn down on every mouse move.
  const placeRef = useRef<() => void>(() => undefined);

  const { model, position, anchor, visible, pinned, oneClick } = state;
  const active = visible && model != null && position != null;
  // The tooltip of an annotation marker is under the marker, as core `AnnotationMarker`.
  const markerAnchor = model?.annotation != null ? anchor : null;

  // Positioned imperatively, as core's `TooltipPlugin2` does: writing the
  // transform straight to the node keeps the cursor-follow off React's render
  // path. Going through state instead would re-render the whole tooltip — footer
  // and data links included — on every mouse move.
  useLayoutEffect(() => {
    placeRef.current = () => {
      const dom = wrapperRef.current;
      if (dom == null || position == null) {
        return;
      }
      const size = { width: dom.offsetWidth, height: dom.offsetHeight };
      dom.style.transform =
        markerAnchor != null ? anchorTransform(markerAnchor, size) : cursorTransform(position, size);
    };
    placeRef.current();
  }, [position, markerAnchor]);

  // Re-place when the content resizes, so the edge-flip math reacts to a change
  // of row count (mirrors TooltipPlugin2's ResizeObserver on its wrapper).
  useLayoutEffect(() => {
    const dom = wrapperRef.current;
    if (!active || dom == null) {
      return;
    }
    const observer = new ResizeObserver(() => placeRef.current());
    observer.observe(dom);
    return () => observer.disconnect();
  }, [active]);

  if (!active) {
    return null;
  }

  if (isEmptyTooltipModel(model)) {
    return null;
  }

  // Core only emphasises a row in Multi mode; in Single there is one row and
  // bolding it would just be noise. A series index also only identifies a row
  // when rows map 1:1 to series — a multi-value item (candlestick/boxplot)
  // expands into several rows sharing one series index, so bolding "the" active
  // row would bold all of them. Fall back to no active row in that case.
  // A synced tooltip has the All rows, so it is a Multi tooltip, as core (`viaSync ? TooltipDisplayMode.Multi : mode`).
  // https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/timeseries/TimeSeriesPanel.tsx
  const displayMode = state.synced ? TooltipDisplayMode.Multi : mode;
  const activeSeriesIndex = displayMode === TooltipDisplayMode.Multi ? state.activeSeriesIndex : null;
  // A model can give other rows for the pinned tooltip (see `TooltipModel.pinnedRows`).
  const rows = (pinned && model.pinnedRows) || model.rows;
  const activeRowCount = rows.filter((row) => row.seriesIndex === activeSeriesIndex).length;

  // The footer is interactive, so it is only shown when pinned (the tooltip only
  // receives pointer events when pinned). Mirrors core Grafana, which shows the
  // links/filters footer for the focused series once pinned.
  let footer: React.ReactNode = null;
  if (model.annotation != null) {
    // The data links of the annotation frame, also on hover, as core `AnnotationTooltip`. No
    // filters and no "Add annotation" button.
    footer = annotationLinks(model.annotation);
  } else if (model.exemplar != null) {
    // The data links of the exemplar, also on hover, as core `ExemplarTooltip`.
    footer = annotationLinks(model.exemplar);
  } else if (!pinned) {
    // "Click to open": the only part of the footer that core shows on hover.
    if (oneClick) {
      footer = <VizTooltipFooter dataLinks={[oneClick.link]} />;
    }
  } else {
    const sources = resolveActiveSources(state);
    const dataLinks = collectDataLinks(sources).map((link) => ({ ...link, oneClick: false }));
    const [source] = sources;
    // The action gets the rows that the tooltip shows, which can be `pinnedRows`.
    const onPointAction = action && source ? action.resolve({ ...model, rows }, source) : undefined;
    const pointAction = action && onPointAction && (
      <div className={styles.actionSection}>
        <Button
          icon="comment-alt"
          variant="secondary"
          size="sm"
          style={{ width: 'fit-content' }}
          onClick={onPointAction}
        >
          {action.title}
        </Button>
      </div>
    );
    const filters = resolveFilters(state, sources);
    const adHocFilters = collectAdHocFilters(filters.each, onAddAdHocFilter);
    const filterByGroupedLabels = groupedLabelFilters(filters, onAddAdHocFilter);
    if (
      dataLinks.length > 0 ||
      adHocFilters.length > 0 ||
      filterByGroupedLabels != null ||
      annotate != null ||
      pointAction
    ) {
      // `annotate` renders core's "Add annotation" button. The footer shows only text for a
      // one-click link, so a pinned tooltip has it as an ordinary link.
      // https://github.com/grafana/grafana/blob/main/packages/grafana-ui/src/components/VizTooltip/VizTooltipFooter.tsx
      footer = (
        <VizTooltipFooter
          dataLinks={dataLinks}
          adHocFilters={adHocFilters}
          filterByGroupedLabels={filterByGroupedLabels}
          annotate={annotate}
          additionalContent={pointAction}
        />
      );
    }
  }
  const { annotation } = model;
  // The "Edit" and "Delete" buttons of an annotation, also of an annotation of a cluster. As core: only an
  // annotation that Grafana saved has the buttons (see `readAnnotations`), and a hover shows them.
  const annotationActions = (item: AnnotationContent) => {
    const { saved } = item;
    if (saved == null) {
      return null;
    }
    // With no update handler, a save of the editor stores nothing, so there is no "Edit" button.
    const canEdit =
      editAnnotation != null && onAnnotationUpdate != null && canEditAnnotations?.(saved.dashboardUID) === true;
    const canDelete = onAnnotationDelete != null && canDeleteAnnotations?.(saved.dashboardUID) === true;
    return (
      (canEdit || canDelete) && (
        <div className={styles.annotationActions}>
          {canEdit && <IconButton name="pen" size="sm" tooltip="Edit" onClick={() => editAnnotation?.(item)} />}
          {canDelete && (
            <IconButton
              name="trash-alt"
              size="sm"
              tooltip="Delete"
              onClick={() => {
                onAnnotationDelete?.(saved.id);
                dismiss();
              }}
            />
          )}
        </div>
      )
    );
  };
  return (
    <Portal>
      <div
        ref={wrapperRef}
        className={cx(styles.wrapper, pinned && styles.pinned)}
        style={{
          // A data tooltip is interactive only when pinned. While hovering it must stay
          // click-through, or it would swallow the pointer and flicker as the
          // cursor crosses it (core does the same). The tooltip of an annotation is under
          // its marker, so the pointer can go onto it, as core `AnnotationMarker`.
          pointerEvents: pinned || annotation != null ? 'auto' : 'none',
          maxWidth: maxWidth ?? 'none',
        }}
        // The tooltip of an annotation stays open while the pointer is on it.
        onMouseEnter={() => hold?.(true)}
        onMouseLeave={() => hold?.(false)}
        // Marks this subtree for the outside-click dismiss handler, so a click
        // *inside* a pinned tooltip (a data link, a "filter for" button) is not
        // treated as a click outside it.
        {...{ [TOOLTIP_MARKER_ATTR]: '' }}
        aria-live="polite"
        aria-atomic="true"
      >
        {pinned && <IconButton aria-label="Close" className={styles.closeButton} name="times" onClick={dismiss} />}
        <VizTooltipWrapper>
          {annotation != null ? (
            <AnnotationTooltipHeader
              time={String(model.header.value)}
              count={annotation.cluster && `${annotation.cluster.length} annotations`}
            >
              {annotationActions(annotation)}
              {pinned && <span className={styles.closeButtonSpace} />}
            </AnnotationTooltipHeader>
          ) : (
            // The marker of core `XYChartTooltip`. A header with no color has none.
            <VizTooltipHeader
              item={{ ...model.header, colorIndicator: VizTooltipColorIndicator.marker_md }}
              isPinned={pinned}
            />
          )}
          {annotation != null ? (
            <AnnotationTooltipContent annotation={annotation} actions={annotationActions} links={annotationLinks} />
          ) : (
            <TooltipRows
              rows={rows}
              activeSeriesIndex={activeRowCount === 1 ? activeSeriesIndex : null}
              isPinned={pinned}
              // Core `ExemplarTooltip` scrolls with a max height in each tooltip mode.
              scrollable={
                model.exemplar != null ? maxHeight != null : isTooltipScrollable({ mode: displayMode, maxHeight })
              }
              maxHeight={maxHeight}
              histogram={model.histogram}
              colorScale={model.colorScale}
            />
          )}
          {footer}
        </VizTooltipWrapper>
      </div>
    </Portal>
  );
};
