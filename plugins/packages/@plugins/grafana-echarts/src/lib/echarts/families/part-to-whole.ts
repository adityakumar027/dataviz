import { PieChart, FunnelChart } from 'echarts/charts';
import { TitleComponent } from 'echarts/components';
import { registerFamily } from '../echarts';

export function register() {
  registerFamily([PieChart, FunnelChart, TitleComponent]);
}
