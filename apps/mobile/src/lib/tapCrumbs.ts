/**
 * Takes the screen-reader names out of Sentry's tap logs. A row's name can be a chat message, a task title or a
 * price (review B17), and Sentry copies it into the "Touch event" lines on phones and into the click lines on the
 * web. Which kind of thing was tapped stays; what it said does not.
 */
type Crumb = {
  category?: string;
  message?: string;
  data?: { [key: string]: unknown };
};

/** Where the web click line starts to quote the page: `div > div[aria-label="…"]`. */
const WEB_NAME = /\[(?:aria-label|title|alt)=/;

function withoutLabels(path: unknown): unknown {
  if (!Array.isArray(path)) return path;
  return path.map((step) => {
    if (!step || typeof step !== 'object') return step;
    const { label: _label, ...rest } = step as { [key: string]: unknown };
    return rest;
  });
}

export function cleanTapCrumb<T extends Crumb>(crumb: T): T {
  if (crumb.category === 'touch' || crumb.category === 'ui.multiClick') {
    const data = crumb.data ? { ...crumb.data } : undefined;
    if (data) {
      if ('path' in data) data.path = withoutLabels(data.path);
      // The rage-tap line carries the name once more, on its `node`.
      delete data.node;
    }
    // A web rage click quotes the page the same way a click does.
    return { ...crumb, message: crumb.category === 'touch' ? 'Touch event' : 'Repeated taps', data };
  }
  if (crumb.category?.startsWith('ui.') && typeof crumb.message === 'string') {
    const at = crumb.message.search(WEB_NAME);
    if (at >= 0) return { ...crumb, message: crumb.message.slice(0, at) };
  }
  return crumb;
}
