import { type ECElementEvent } from 'echarts/core';
import { type EChartsType } from 'lib/echarts/echarts';
import { flameGraphFrameId } from 'lib/echarts/options/flameGraph';
import { useCallback, useEffect, useState } from 'react';

/**
 * Zoom in a flame graph: a click on a frame makes it as wide as the chart, and a click on one of its dimmed ancestors
 * zooms out to that frame. A click on the frame that fills the width is left to the tooltip pin
 * (`useEChartsTooltip`). A `null` chart binds no listener.
 * Returns the id of the frame (`flameGraphFrameId`), which `buildOption` gets as `viewRoot`, and a reset to the
 * full graph. The zoom is view state only and is not saved, as the treemap drill down (`useTreemapDrillDown`).
 * https://echarts.apache.org/en/api.html#events.Mouse%20events
 */
export function useFlameGraphZoom(chart: EChartsType | null) {
  const [viewRoot, setViewRoot] = useState<string>();

  useEffect(() => {
    if (!chart) {
      return;
    }
    const onClick = (params: ECElementEvent) => {
      const id = flameGraphFrameId(params);
      if (id !== undefined) {
        setViewRoot(id);
      }
    };
    chart.on('click', onClick);
    return () => {
      if (!chart.isDisposed()) {
        chart.off('click', onClick);
      }
    };
  }, [chart]);

  const resetZoom = useCallback(() => setViewRoot(undefined), []);
  return { viewRoot, resetZoom };
}
