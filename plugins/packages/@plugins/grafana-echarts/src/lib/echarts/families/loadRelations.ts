import { familyLoader } from './loader';

export const loadRelations = familyLoader(() => import(/* webpackChunkName: "family-relations" */ './relations'));
