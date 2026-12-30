import { ThemeRiverChart, ScatterChart } from 'echarts/charts';
import { SingleAxisComponent } from 'echarts/components';
import { registerFamily } from '../echarts';
import { registerStreamBoundaryGap } from '../extensions/streamBoundaryGap';

export function register() {
  registerFamily([ThemeRiverChart, ScatterChart, SingleAxisComponent], [registerStreamBoundaryGap]);
}
