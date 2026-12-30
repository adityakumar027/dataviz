import { css } from '@emotion/css';
import { type AbsoluteTimeRange } from '@grafana/data';
import { t } from '@grafana/i18n';
import { Button, useStyles2 } from '@grafana/ui';
import React, { useContext } from 'react';
import { TimeDragContext } from './TimeDragContext';

interface Props {
  dataRange: AbsoluteTimeRange;
  onChangeTimeRange: (range: AbsoluteTimeRange) => void;
}

export const OutsideDataMessage: React.FC<Props> = ({ dataRange, onChangeTimeRange }) => {
  const styles = useStyles2(getStyles);
  const host = useContext(TimeDragContext);
  const bounds = host?.bounds;
  const canZoom = !bounds || (dataRange.from < bounds.to && dataRange.to > bounds.from);

  return (
    <div className={styles.wrapper}>
      <div>
        {t('timeseries.outside-range-plugin.data-outside-time-range', 'Data outside time range', { ns: 'grafana' })}
      </div>
      {canZoom && (
        <Button
          className={styles.button}
          variant="secondary"
          disabled={host === null}
          onClick={() => onChangeTimeRange(dataRange)}
        >
          {t('timeseries.outside-range-plugin.zoom-to-data', 'Zoom to data', { ns: 'grafana' })}
        </Button>
      )}
    </div>
  );
};

const getStyles = () => ({
  wrapper: css({
    position: 'absolute',
    top: '50%',
    left: 0,
    width: '100%',
    transform: 'translateY(-50%)',
    textAlign: 'center',
    pointerEvents: 'none',
    zIndex: 1,
  }),
  button: css({ pointerEvents: 'auto' }),
});
