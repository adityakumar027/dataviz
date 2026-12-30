import { familyLoader } from './loader';

export const loadMultivariate = familyLoader(
  () => import(/* webpackChunkName: "family-multivariate" */ './multivariate')
);
