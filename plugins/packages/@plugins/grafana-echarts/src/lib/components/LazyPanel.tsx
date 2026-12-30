// Lazy boundary for the shared ECharts panel.
//
// Each nested panel plugin's `module.tsx` registers `makeLazyPanel(family, register)`
// instead of the `Panel` directly. The `import('./Panel')` is dynamic and starts
// when the entry file loads, so the heavy Panel + ECharts code is emitted as async
// chunks (de-duplicated across the nested panels by the splitChunks groups in
// webpack.config.ts) rather than being bundled into every panel's
// render-blocking `module.js` entry. This is the officially recommended split
// path: React.lazy + Suspense at the plugin entry boundary.
// https://react.dev/reference/react/lazy
//
// Binding the family here (rather than deriving it inside Panel) keeps the
// shared Panel generic: the family is fixed by the nested plugin's identity and
// is only needed to resolve an `'Auto'` series type within that family.
//
// Side-effect import: rewrite the async-chunk publicPath before `makeLazyPanel`
// triggers any import(). Runs eagerly because `module.tsx` imports this file
// statically. See lib/publicPath.
import 'lib/publicPath';
import { type PanelProps } from '@grafana/data';
import { LoadingPlaceholder } from '@grafana/ui';
import { ChartErrorBoundary } from 'lib/components/ChartErrorBoundary';
import { PanelRenderErrorView } from 'lib/components/PanelRenderErrorView';
import { type ChartFamily } from 'lib/echarts/charts/autoSeriesType';
import { GrafanaPanelServices } from 'lib/grafana/GrafanaPanelServices';
import React, { lazy, Suspense, useState } from 'react';
import { type PanelOptions } from 'types';
import { type PanelComponentProps } from './types';

// `.then` re-maps the named `Panel` export to the `default` that React.lazy expects.
const loadPanel = () => import('lib/components/Panel').then((m) => ({ default: m.Panel }));

// The browser console gets each render error, with its stack.
const logRenderError = (error: Error) => console.error('ECharts panel render error', error);

/**
 * Build the lazy panel entry for a nested plugin, binding its chart `family`.
 * `preload` runs in parallel with the chunk load and delays the first render
 * until it settles. It must not reject. It runs again if the first panel loads the code again.
 * `GrafanaPanelServices` gives the tag search of the Grafana API and the Grafana error view. The Renderer renders
 * `Panel`, not this entry, and its build replaces `GrafanaPanelServices` with a file that gives no service.
 */
export const makeLazyPanel = (family: ChartFamily, register: () => Promise<void>, preload?: () => Promise<void>) => {
  // The load starts with the entry file, not on the first render. Grafana first renders the panel when the data
  // arrives. A Suspense fallback at that time holds the chart back for 300 ms (the fallback throttle of React).
  let Ready: React.ComponentType<PanelComponentProps> | undefined;
  const load = () =>
    Promise.all([loadPanel(), register(), preload?.()]).then(([m]) => {
      Ready = m.default;
      return m;
    });
  const loading = load();
  // Grafana can load the entry file and render no panel, for example for suggestions. Then nothing reads
  // `loading`, and a chunk that does not load is an unhandled rejection.
  let failed = false;
  loading.catch(() => {
    failed = true;
  });
  // React calls this for the first panel that renders. If the early load failed before that, for example with
  // no network, the panel loads the code one more time. webpack requests a chunk again after a failed load.
  const Lazy = lazy(() => (failed ? load() : loading));
  const LazyPanel = (props: PanelProps<PanelOptions>) => {
    // A ready panel renders with no fallback. The first render selects the component, so the panel mounts one time.
    const [Loaded] = useState(() => Ready ?? Lazy);
    return (
      <GrafanaPanelServices>
        <Suspense fallback={<LoadingPlaceholder text="" />}>
          {/* New data or options clear the error, so a fixed query renders again. */}
          <ChartErrorBoundary
            resetKeys={[props.data, props.options, props.fieldConfig]}
            onError={logRenderError}
            fallback={() => <PanelRenderErrorView family={family} panel={props} />}
          >
            <Loaded {...props} family={family} />
          </ChartErrorBoundary>
        </Suspense>
      </GrafanaPanelServices>
    );
  };
  return LazyPanel;
};
