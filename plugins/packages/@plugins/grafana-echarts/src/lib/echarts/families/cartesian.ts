import {
  LineChart,
  BarChart,
  ScatterChart,
  EffectScatterChart,
  CandlestickChart,
  BoxplotChart,
  CustomChart,
} from 'echarts/charts';
import { registerLinePlotGradients } from '../extensions/plotGradient';
import { registerGrid } from './grid';

export function register() {
  registerGrid(
    [LineChart, BarChart, ScatterChart, EffectScatterChart, CandlestickChart, BoxplotChart, CustomChart],
    [registerLinePlotGradients]
  );
}
