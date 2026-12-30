import { css } from '@emotion/css';
import { colorManipulator } from '@grafana/data';
import { DashboardCursorSync } from '@grafana/schema';
import { usePanelContext } from '@grafana/ui';
import { type EChartsType } from 'lib/echarts/echarts';
import { connectCursorSync } from 'lib/grafana/cursorSync';
import { type LonLat } from 'lib/grafana/geo/gazetteer';
import { getTrackPosition, type RouteTrack } from 'lib/grafana/geo/routeTrack';
import React, { useEffect, useRef, useState } from 'react';

interface Props {
  /** The rows of each route layer that has a time field. */
  tracks: RouteTrack[];
  /** The live ECharts instance; `null` before mount and after dispose. */
  chart: EChartsType | null;
}

/** One crosshair: the px position on the chart and the radius of the circle. */
interface Crosshair {
  x: number;
  y: number;
  radius: number;
}

/** The core `crosshairColor` of the route layer. */
const COLOR = '#607D8B';

/**
 * The crosshair of core Geomap on each route layer: when the user hovers a time in another panel, a circle and two
 * dashed lines show the route point of that time. The end of the hover (see `connectCursorSync`) and new data remove
 * it. The crosshair is a point of the map, as in core: it moves with the map on a zoom or a pan.
 * Core: https://github.com/grafana/grafana/blob/main/public/app/plugins/panel/geomap/layers/data/routeLayer.tsx
 * https://echarts.apache.org/en/api.html#echartsInstance.convertToPixel
 */
export const GeoRouteCrosshair: React.FC<Props> = ({ tracks, chart }) => {
  // The crosshairs belong to the tracks and the chart of their hover: new data gives new tracks, and a new pixel
  // ratio gives a new chart, so the old ones are not drawn.
  const [hover, setHover] = useState<{ tracks: RouteTrack[]; chart: EChartsType; crosshairs: Crosshair[] }>();
  const { eventBus, sync } = usePanelContext();
  const syncRef = useRef(sync);
  useEffect(() => {
    syncRef.current = sync;
  });

  useEffect(() => {
    if (!tracks.length || !chart || eventBus == null) {
      return;
    }
    // The route points of the hover time, in degrees.
    let points: Array<{ lonLat: LonLat; radius: number }> = [];
    const draw = () => {
      if (chart.isDisposed()) {
        return;
      }
      const crosshairs = points.flatMap(({ lonLat, radius }) => {
        const px = chart.convertToPixel({ geoIndex: 0 }, lonLat);
        return px ? [{ x: px[0], y: px[1], radius }] : [];
      });
      setHover({ tracks, chart, crosshairs });
    };
    const cursorSync = connectCursorSync(eventBus, () => syncRef.current?.() ?? DashboardCursorSync.Off, {
      hover: ({ time }) => {
        points = tracks.flatMap((track) => {
          const lonLat = getTrackPosition(track, time);
          return lonLat ? [{ lonLat, radius: track.radius }] : [];
        });
        draw();
      },
      clear: () => {
        points = [];
        setHover(undefined);
      },
    });
    // A zoom or a pan moves the route. ECharts sends `finished` after each draw.
    // https://echarts.apache.org/en/api.html#events.finished
    const follow = () => {
      if (points.length) {
        draw();
      }
    };
    chart.on('finished', follow);
    return () => {
      cursorSync.dispose();
      if (!chart.isDisposed()) {
        chart.off('finished', follow);
      }
    };
  }, [tracks, chart, eventBus]);

  const crosshairs = hover?.tracks === tracks && hover.chart === chart ? hover.crosshairs : [];
  if (!crosshairs.length) {
    return null;
  }
  return (
    <div className={styles.wrapper} data-testid="geo-route-crosshair">
      {crosshairs.map(({ x, y, radius }, i) => (
        <React.Fragment key={i}>
          <div className={styles.horizontal} style={{ top: y }} />
          <div className={styles.vertical} style={{ left: x }} />
          <div
            className={styles.circle}
            style={{ left: x - radius, top: y - radius, width: radius * 2, height: radius * 2 }}
          />
        </React.Fragment>
      ))}
    </div>
  );
};

// The core line style: 1 px wide, with dashes and gaps of 3 px (`lineDash: [3, 3]`).
const dashes = (direction: string) => `repeating-linear-gradient(${direction}, ${COLOR} 0 3px, transparent 3px 6px)`;

const styles = {
  wrapper: css({ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none' }),
  horizontal: css({ position: 'absolute', left: 0, right: 0, height: 1, background: dashes('to right') }),
  vertical: css({ position: 'absolute', top: 0, bottom: 0, width: 1, background: dashes('to bottom') }),
  // The core circle: a stroke of 1 px in the crosshair color, and a fill of the same color at the alpha 0.4.
  circle: css({
    position: 'absolute',
    boxSizing: 'border-box',
    borderRadius: '50%',
    border: `1px solid ${COLOR}`,
    background: colorManipulator.alpha(COLOR, 0.4),
  }),
};
