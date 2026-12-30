import { familyLoader } from './loader';

export const loadGeo = familyLoader(() => import(/* webpackChunkName: "family-geo" */ './geo'));
