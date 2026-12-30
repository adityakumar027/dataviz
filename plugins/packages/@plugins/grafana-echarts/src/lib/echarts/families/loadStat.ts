import { familyLoader } from './loader';

export const loadStat = familyLoader(() => import(/* webpackChunkName: "family-stat" */ './stat'));
