import { CustomChart } from 'echarts/charts';
import { registerFamily } from '../echarts';

export function register() {
  registerFamily([CustomChart]);
}
