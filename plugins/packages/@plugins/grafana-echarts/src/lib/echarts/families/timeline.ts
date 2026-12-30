import { CustomChart } from 'echarts/charts';
import { registerGrid } from './grid';

export function register() {
  registerGrid([CustomChart]);
}
