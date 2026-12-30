import { GraphChart, SankeyChart, ChordChart } from 'echarts/charts';
import { registerChordFill } from '../extensions/chordFill';
import { registerFamily } from '../echarts';

export function register() {
  registerFamily([GraphChart, SankeyChart, ChordChart], [registerChordFill]);
}
