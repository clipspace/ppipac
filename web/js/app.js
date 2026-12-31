/* Orbit engine bootstrap — auto-initialises data-component / data-gesture UI.
 *
 * Works as a classic <script src="js/app.js"></script> AND as
 * <script type="module" src="js/app.js"></script>: it uses a dynamic import()
 * so the modular ES modules in ./core, ./gestures, ./components load without
 * a build step. Requires http(s):// (ES modules do not load from file://).
 *
 * Idempotent: guarded by <html data-orbit-app="booting"> and
 * <html data-orbit-ready="true">. No globals are created.
 */
(function () {
  'use strict';
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  var root = document.documentElement;
  if (!root) return;
  if (root.hasAttribute('data-orbit-ready') || root.hasAttribute('data-orbit-app')) return;
  root.setAttribute('data-orbit-app', 'booting');

  function boot() {
    import('./orbit.js')
      .then(function (orbit) {
        if (!orbit || typeof orbit.initApp !== 'function') return;
        if (root.hasAttribute('data-orbit-ready')) return;
        orbit.initApp();
      })
      .catch(function (error) {
        root.removeAttribute('data-orbit-app');
        try { console.warn('[orbit] engine failed to load', error); } catch (e) { /* noop */ }
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
