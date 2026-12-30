import { familyLoader } from './loader';

export const loadPartToWhole = familyLoader(
  () => import(/* webpackChunkName: "family-part-to-whole" */ './part-to-whole')
);
