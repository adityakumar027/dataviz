import { familyLoader } from './loader';

export const loadHeatmap = familyLoader(() => import(/* webpackChunkName: "family-heatmap" */ './heatmap'));
