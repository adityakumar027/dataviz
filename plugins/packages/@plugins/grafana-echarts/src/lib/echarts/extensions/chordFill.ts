import type { ChordSeriesOption } from 'echarts/charts';
import type * as core from 'echarts/core';
import type { ChordPathShape } from 'echarts/types/src/chart/chord/ChordEdge';
import type { EChartsExtension } from './initializeECharts';

type ChordEdgeItemOption = NonNullable<ChordSeriesOption['edges']>[number];
type ChordEdgeLineStyleOption = NonNullable<ChordEdgeItemOption['lineStyle']>;
type Path = ReturnType<typeof core.graphic.makePath>;

const CHORD_FILL_MODES = new Set(['source', 'target', 'gradient']);
const CHORD_EDGE_STATES = ['emphasis', 'blur', 'select'] as const;

/** Apply one literal color to the ribbon and to each interaction state. */
function setRibbonFill(ribbon: Path, color: string): void {
  ribbon.setStyle({ fill: color });
  for (const stateName of CHORD_EDGE_STATES) {
    const state = ribbon.ensureState(stateName);
    state.style = { ...state.style, fill: color };
  }
  ribbon.markRedraw();
}

function isPath(element: unknown): element is Path {
  return (
    typeof element === 'object' &&
    element !== null &&
    'setStyle' in element &&
    typeof element.setStyle === 'function' &&
    'ensureState' in element &&
    typeof element.ensureState === 'function' &&
    'markRedraw' in element &&
    typeof element.markRedraw === 'function'
  );
}

/** ECharts gives the edge layout as `any`. An edge that is not drawn has no layout. */
function isRibbonLayout(layout: unknown): layout is Pick<ChordPathShape, 's1' | 's2' | 't1' | 't2'> {
  return (
    typeof layout === 'object' &&
    layout !== null &&
    's1' in layout &&
    's2' in layout &&
    't1' in layout &&
    't2' in layout
  );
}

/**
 * Move the axis of a `gradient` fill to the final geometry of the ribbon.
 *
 * `ChordEdge.updateData` makes the gradient before it updates the shape, so the axis comes from the previous render.
 * A ribbon with emphasis paints a copy of the gradient, so the ribbon leaves its states for the correction.
 * ECharts makes the copy again from the corrected gradient when the states return.
 */
function alignGradientAxis(ribbon: Path, layout: unknown, graphic: typeof core.graphic): void {
  const states = ribbon.currentStates ?? [];
  // A fill animation that still runs holds the old axis in its keyframes.
  for (const animator of ribbon.animators) {
    if (animator.targetName === 'style') {
      animator.stopTracks(['fill']);
    }
  }
  ribbon.clearStates(true);
  const fill = ribbon.style.fill;
  if (fill instanceof graphic.LinearGradient && isRibbonLayout(layout)) {
    fill.x = (layout.s1[0] + layout.s2[0]) / 2;
    fill.y = (layout.s1[1] + layout.s2[1]) / 2;
    fill.x2 = (layout.t1[0] + layout.t2[0]) / 2;
    fill.y2 = (layout.t1[1] + layout.t2[1]) / 2;
    ribbon.dirtyStyle();
  }
  ribbon.useStates(states, true);
}

/**
 * Correct the fill of chord ribbons after ECharts creates their graphic elements and states.
 *
 * ECharts fills a chord ribbon only for `source`, `target`, and `gradient`.
 * A literal `lineStyle.color` becomes a zero-width stroke and leaves the fill dark.
 * A `gradient` fill gets its axis from the geometry of the previous render.
 * https://github.com/apache/echarts/blob/master/src/chart/chord/ChordEdge.ts
 */
function install({ registerUpdateLifecycle, graphic }: Pick<typeof core, 'registerUpdateLifecycle' | 'graphic'>): void {
  registerUpdateLifecycle('series:afterupdate', (ecModel) => {
    ecModel.eachSeriesByType('chord', (seriesModel) => {
      const edgeData = seriesModel.getData().graph?.edgeData;
      if (edgeData == null) {
        return;
      }
      for (let dataIndex = 0; dataIndex < edgeData.count(); dataIndex++) {
        const edgeModel = edgeData.getItemModel<ChordEdgeItemOption>(dataIndex);
        const color = edgeModel.option.lineStyle?.color;
        // `get` also gives the color that the edge inherits from the series, as `ChordEdge` reads it.
        // The type makes `lineStyle` required, because `get` accepts no path through an optional key.
        const fillMode = edgeData
          .getItemModel<{ lineStyle: ChordEdgeLineStyleOption }>(dataIndex)
          .get(['lineStyle', 'color']);
        const ribbon: unknown = edgeData.getItemGraphicEl(dataIndex);
        if (!isPath(ribbon)) {
          continue;
        }
        if (typeof color === 'string' && !CHORD_FILL_MODES.has(color)) {
          setRibbonFill(ribbon, color);
        } else if (fillMode === 'gradient') {
          alignGradientAxis(ribbon, edgeData.getItemLayout(dataIndex), graphic);
        }
      }
    });
  });
}

export const registerChordFill: EChartsExtension = {
  id: '@grafana/chord-fill',
  revision: 1,
  afterUse: install,
};
