import { familyLoader } from './loader';

export const loadStream = familyLoader(() => import(/* webpackChunkName: "family-stream" */ './stream'));
