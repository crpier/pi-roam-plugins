// A linked release SDK resolves imports from the release, not this checkout.
// Share one test DOM between the SDK and the plugin without editing the release.
import { registerHooks } from 'node:module';
const peers = new Set(['jsdom', '@testing-library/dom', '@testing-library/user-event']);
registerHooks({
  resolve(specifier, context, next) {
    return next(specifier, peers.has(specifier) ? { ...context, parentURL: import.meta.url } : context);
  },
});
