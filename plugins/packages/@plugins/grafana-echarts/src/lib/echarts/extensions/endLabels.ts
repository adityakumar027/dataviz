import type { registerUpdateLifecycle } from 'echarts/core';
import type { CartesianAxisModel } from 'echarts/types/src/coord/cartesian/AxisModel';
import type { Text } from 'echarts/types/src/util/graphic';
import type { EChartsExtension } from './initializeECharts';

type AxisPart = Pick<Text, 'anid' | 'ignore' | 'y' | 'getBoundingRect'>;

const LABEL_ID = 'label_';
const TICK_ID = 'ticks_';

function isCartesianAxis(model: object): model is CartesianAxisModel {
  return 'axis' in model;
}

function overlaps(a: AxisPart, b: AxisPart): boolean {
  return Math.abs(a.y - b.y) < (a.getBoundingRect().height + b.getBoundingRect().height) / 2;
}

function showEndLabels({ axis }: CartesianAxisModel): void {
  const parts = new Map<string, AxisPart>();
  axis.axisBuilder?.group.traverse((part) => {
    parts.set(part.anid, part);
  });
  const labels = [...parts.values()].filter((part) => part.anid?.startsWith(LABEL_ID));
  const ends = [labels[0], labels[labels.length - 1]];
  const hidden = ends.filter((end) => end?.ignore);
  if (hidden.length === 0 || overlaps(ends[0], ends[1])) {
    return;
  }
  for (const label of labels) {
    const ignore = !hidden.includes(label) && (label.ignore || hidden.some((end) => overlaps(label, end)));
    label.ignore = ignore;
    const tick = parts.get(label.anid.replace(LABEL_ID, TICK_ID));
    if (tick) {
      tick.ignore = ignore;
    }
  }
}

function install(register: typeof registerUpdateLifecycle): void {
  register('series:beforeupdate', (ecModel) => {
    ecModel.eachComponent('yAxis', (model: object) => {
      if (!isCartesianAxis(model)) {
        return;
      }
      const { showMinLabel, showMaxLabel } = model.get('axisLabel') ?? {};
      if (showMinLabel && showMaxLabel) {
        showEndLabels(model);
      }
    });
  });
}

export const registerAxisEndLabels: EChartsExtension = {
  id: '@grafana/axis-end-labels',
  revision: 1,
  afterUse: ({ registerUpdateLifecycle }) => install(registerUpdateLifecycle),
};
