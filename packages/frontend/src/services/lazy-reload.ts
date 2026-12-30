import { createComponent, lazy, type Component } from 'solid-js';
import PageLoadError from '../components/PageLoadError.jsx';
import { forgetReload } from './chunk-reload-flag.js';

// Vite asks for each stylesheet once per document, so after one fails, every
// later page that shares it would open unstyled.
let stylesheetFailed = false;

/**
 * Wrap a page's dynamic import. A failed import resolves to PageLoadError
 * instead of rejecting, because browsers may cache the failure (Chromium does):
 * only a new document can load the chunk. The reload happens when that page is
 * shown, never here, since the router also runs this on link hover.
 */
export function lazyReload<T extends Component>(
  factory: () => Promise<{ default: T }>,
): ReturnType<typeof lazy<T>> {
  // The built import names the hashed chunk, so each page of each build gets its own flag.
  const chunk = String(factory);
  const failed = {
    default: (() => createComponent(PageLoadError, { chunk })) as unknown as T,
  };
  return lazy(async () => {
    if (stylesheetFailed) return failed;
    try {
      const page = await factory();
      forgetReload(chunk);
      return page;
    } catch (err) {
      console.error(err);
      stylesheetFailed ||= String(err).includes('Unable to preload CSS');
      return failed;
    }
  });
}
