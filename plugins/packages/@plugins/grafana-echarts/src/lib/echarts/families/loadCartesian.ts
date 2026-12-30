import { familyLoader } from './loader';

export const loadCartesian = familyLoader(() => import(/* webpackChunkName: "family-cartesian" */ './cartesian'));
