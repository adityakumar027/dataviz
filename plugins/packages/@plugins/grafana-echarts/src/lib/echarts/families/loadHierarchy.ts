import { familyLoader } from './loader';

export const loadHierarchy = familyLoader(() => import(/* webpackChunkName: "family-hierarchy" */ './hierarchy'));
