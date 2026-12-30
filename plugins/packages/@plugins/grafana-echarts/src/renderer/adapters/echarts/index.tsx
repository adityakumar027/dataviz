// The ECharts adapters of the Renderer: one for each ECharts panel of this package.
// `../../setup` must be the first import: it fills the registries that the modules below read when they load.
import '../../setup';
import { type PanelPlugin } from '@grafana/data';
import { type ChartFamily } from 'lib/echarts/charts/autoSeriesType';
import { getInstanceByDom } from 'lib/echarts/echarts';
import { loadFamily } from 'lib/echarts/loadFamily';
import { plugin as cartesian } from 'modules/cartesian/module';
import { plugin as gauge } from 'modules/gauge/module';
import { plugin as geo } from 'modules/geo/module';
import { plugin as heatmap } from 'modules/heatmap/module';
import { plugin as hierarchy } from 'modules/hierarchy/module';
import { plugin as multivariate } from 'modules/multivariate/module';
import { plugin as partToWhole } from 'modules/part-to-whole/module';
import { relationsDataTransformations } from 'modules/relations/dataTransformations';
import { plugin as relations } from 'modules/relations/module';
import { plugin as stat } from 'modules/stat/module';
import { plugin as stateTimeline } from 'modules/state-timeline/module';
import { plugin as statusHistory } from 'modules/status-history/module';
import { plugin as stream } from 'modules/stream/module';
import React from 'react';
import { type Adapter, type AdapterProps } from '../../adapter';
import { EChartsPanel } from './EChartsPanel';
import { prepareECharts } from './prepareECharts';
import { chartReport } from './toReport';

/**
 * ECharts draws its chart again at `scale`, so the image is sharp on a screen with a lower pixel ratio. That image
 * has all the canvas layers of the chart, so only the first canvas of a chart gets it.
 * https://echarts.apache.org/en/api.html#echartsInstance.getDataURL
 */
const canvasImage = (canvas: HTMLCanvasElement, scale: number) => {
  const host = canvas.closest<HTMLElement>('[_echarts_instance_]');
  const chart = host ? getInstanceByDom(host) : undefined;
  if (!host || !chart) {
    return undefined;
  }
  return host.querySelector('canvas') === canvas ? chart.getDataURL({ type: 'png', pixelRatio: scale }) : null;
};

/**
 * The adapter of one ECharts panel. The option types differ for each panel, and the Renderer reads only the generic
 * parts. `family` is the `family` that the module gives to `makeLazyPanel`.
 */
const echarts = (plugin: PanelPlugin, family: ChartFamily): Adapter => {
  let ready = false;
  let loading: Promise<void> | undefined;
  const prepareFamily = async () => {
    const [, geo] = await Promise.all([
      loadFamily(family),
      family === 'geo' ? import('lib/echarts/geo/chart') : undefined,
    ]);
    geo?.registerGeoChart();
    ready = true;
  };

  // Suspense can hold its fallback for 300 ms even when all modules are bundled locally.
  const ReadyPanel = (props: AdapterProps) => {
    const [loaded, setLoaded] = React.useState(ready);
    const [failure, setFailure] = React.useState<{ error: unknown }>();
    React.useEffect(() => {
      if (loaded) {
        return;
      }
      let active = true;
      loading ??= prepareFamily().catch((error) => {
        loading = undefined;
        throw error;
      });
      loading.then(
        () => active && setLoaded(true),
        (error) => active && setFailure({ error })
      );
      return () => {
        active = false;
      };
    }, [loaded]);
    if (failure) {
      throw failure.error;
    }
    return loaded ? <EChartsPanel {...props} family={family} /> : null;
  };

  return {
    plugin,
    prepare: (input) => prepareECharts(input, family),
    render: (props) => <ReadyPanel {...props} />,
    canvasImage,
    report: chartReport,
  };
};

// The heatmap module also preloads core's heatmap transformer from the host registry. Outside Grafana that registry
// is empty, so the preload gives nothing, and the panel draws the frames as they are. The Renderer does not call it.
export const ECHARTS_ADAPTERS: Record<string, Adapter> = {
  'grafana-echartscartesian-panel': echarts(cartesian, 'cartesian'),
  'grafana-echartsgauge-panel': echarts(gauge, 'gauge'),
  'grafana-echartsgeo-panel': echarts(geo, 'geo'),
  'grafana-echartsheatmap-panel': echarts(heatmap, 'heatmap'),
  'grafana-echartshierarchy-panel': echarts(hierarchy, 'hierarchy'),
  'grafana-echartsmultivariate-panel': echarts(multivariate, 'multivariate'),
  'grafana-echartsparttowhole-panel': echarts(partToWhole, 'part-to-whole'),
  'grafana-relations-panel': {
    ...echarts(relations, 'relations'),
    systemTransformations: relationsDataTransformations,
  },
  'grafana-echartsstat-panel': echarts(stat, 'stat'),
  'grafana-echartsstatetimeline-panel': echarts(stateTimeline, 'timeline'),
  'grafana-echartsstatushistory-panel': echarts(statusHistory, 'status-history'),
  'grafana-echartsstream-panel': echarts(stream, 'stream'),
};
