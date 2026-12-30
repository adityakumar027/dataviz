import { familyLoader } from './loader';

export const loadGauge = familyLoader(() => import(/* webpackChunkName: "family-gauge" */ './gauge'));
