// This file has no runtime imports, so the shared Panel chunk can import it without the location matchers and the
// gazetteer of the geo chunk. `route.ts` builds the tracks.
import { type LonLat } from './gazetteer';

/** The rows of one route layer for the crosshair of the dashboard hover time. */
export interface RouteTrack {
  /** The values of the first time field of the frame. */
  times: number[];
  /** The position of each row. */
  positions: Array<LonLat | undefined>;
  /** The radius of the crosshair circle in px: core `(lineWidth || 6) + 3`. */
  radius: number;
}

/**
 * The position of the row of `track` with the time nearest to `time`. A row with no position gives no position.
 * Core `findNearestTimeIndex` guesses the row from the time range, then takes the row before or after `time`. For
 * times with equal steps that is the nearest row, except between the last two rows, where core takes the last row.
 * Core: https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/geomap/layers/data/routeLayer.tsx
 */
export function getTrackPosition(track: RouteTrack, time: number): LonLat | undefined {
  let nearest = 0;
  track.times.forEach((t, row) => {
    if (Math.abs(t - time) < Math.abs(track.times[nearest] - time)) {
      nearest = row;
    }
  });
  return track.positions[nearest];
}
