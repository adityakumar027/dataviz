import { familyLoader } from './loader';

export const loadTimeline = familyLoader(() => import(/* webpackChunkName: "family-timeline" */ './timeline'));
