import type { ThemeRiverSeriesOption } from 'echarts/charts';
import type * as core from 'echarts/core';
import type { EChartsExtension } from './initializeECharts';

type BoundaryGap = NonNullable<ThemeRiverSeriesOption['boundaryGap']>;
/** `eachSeriesByType` gives the model of any series, so its type does not have the keys of a theme river. */
type StreamModel = { option: core.SeriesModel['option'] & Pick<ThemeRiverSeriesOption, 'boundaryGap'> };

/**
 * Give each theme river a new copy of its `boundaryGap` before each layout.
 *
 * `themeRiverLayout` changes the percentages to pixels in the array of the series option. Without a copy, the next
 * layout reads these pixels, so after a resize the space above and below the river is the space of the old size.
 * https://echarts.apache.org/en/option.html#series-themeRiver.boundaryGap
 * https://github.com/apache/echarts/blob/6.1.0/src/chart/themeRiver/themeRiverLayout.ts
 */
function install(runtime: Pick<typeof core, 'use'>): void {
  // The configured value of each copy. A new option gives the series a new array, which is not in the map.
  const configured = new WeakMap<BoundaryGap, BoundaryGap>();

  runtime.use(({ registerLayout, PRIORITY }) => {
    // ECharts runs the layout of the series at `PRIORITY.VISUAL.LAYOUT`.
    registerLayout(PRIORITY.VISUAL.LAYOUT - 1, {
      seriesType: 'themeRiver',
      overallReset: (ecModel) => {
        ecModel.eachSeriesByType('themeRiver', ({ option }: StreamModel) => {
          const current = option.boundaryGap;
          if (!current) {
            return;
          }
          const gap = configured.get(current) ?? current;
          const copy: BoundaryGap = [...gap];
          configured.set(copy, gap);
          option.boundaryGap = copy;
        });
      },
    });
  });
}

export const registerStreamBoundaryGap: EChartsExtension = {
  id: '@grafana/stream-boundary-gap',
  revision: 1,
  afterUse: install,
};
