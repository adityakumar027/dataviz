import { act, getConfig } from '@testing-library/react';
import { registeredSeries } from 'test/registeredSeries';
import { fixtureSpec } from 'test/rendererFixtures';
import { render } from '../../index';

// Match the metadata-only plugin entries in the renderer webpack build.
jest.mock('lib/components/LazyPanel', () => jest.requireActual('../../LazyPanel'));

/**
 * Resolves with the final state of the current draw. It has no time limit of its own, because the first import of a
 * family can be slow in CI. `onState` cannot give this signal: it is not called again for a second equal state.
 * `asyncWrapper` permits React updates outside `act` during the wait, as `waitFor` does.
 * https://developer.mozilla.org/en-US/docs/Web/API/MutationObserver
 */
const finalState = (el: HTMLElement) =>
  getConfig().asyncWrapper(async () => {
    while (el.dataset.vizState === 'rendering') {
      await new Promise<void>((resolve) => {
        new MutationObserver((_, observer) => {
          observer.disconnect();
          resolve();
        }).observe(el, { attributeFilter: ['data-viz-state'] });
      });
    }
    return el.dataset.vizState;
  });

it('loads the selected family on first draw and on an update to a different panel', async () => {
  const el = document.createElement('div');
  el.style.width = '600px';
  el.style.height = '300px';
  document.body.appendChild(el);
  const handle = render(el, fixtureSpec('smoke-gauge'));
  try {
    expect(await finalState(el)).toBe('ready');
    expect(registeredSeries('gauge')).toBeDefined();
    expect(registeredSeries('line')).toBeUndefined();
    act(() => handle.update(fixtureSpec('smoke-timeseries')));
    expect(await finalState(el)).toBe('ready');
    expect(registeredSeries('line')).toBeDefined();
    expect(registeredSeries('graph')).toBeUndefined();
  } finally {
    act(() => handle.destroy());
    el.remove();
  }
});
