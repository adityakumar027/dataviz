import { cacheStore } from 'react-inlinesvg';
import icons from '../dist-renderer/icons.json';

export { render, version, specVersions, optionalControls } from '../dist-renderer/renderer.js';

// https://github.com/grafana/grafana/blob/main/packages/grafana-ui/src/components/Icon/utils.ts
for (const [key, content] of Object.entries(icons)) {
  cacheStore.set(`${window.__grafana_build_path__ || 'public/build/'}img/icons/${key}.svg`, {
    content,
    status: 'loaded',
  });
}
