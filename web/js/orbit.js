/**
 * Orbit interaction engine — ES module barrel (zero dependencies, no build).
 *
 *   import { attachGallery, openLightbox, toast, spring, MOTION, init } from './js/orbit.js';
 *   import * as Orbit from './js/orbit.js';
 *   Orbit.init(document);           // attach all data-component / data-gesture
 *   Orbit.initApp();                // init + observe DOM for new elements
 *
 * Or load `js/app.js` (classic or module script) for automatic init on load.
 * See README.md in this folder for the module map and data-attribute reference.
 */
import * as dom from './core/dom.js';
import * as raf from './core/raf.js';
import * as pointer from './core/pointer.js';
import * as springLib from './core/spring.js';
import * as hapticLib from './core/haptic.js';
import * as focus from './core/focus.js';
import * as reducedMotion from './core/reduced-motion.js';
import * as flipLib from './core/flip.js';
import * as registry from './core/registry.js';
import * as dataSaver from './core/data-saver.js';
import * as lazy from './core/lazy.js';
import * as net from './core/net.js';
import * as imageOptimize from './core/image-optimize.js';

import * as horizontalSwipe from './gestures/horizontal-swipe.js';
import * as swipeReply from './gestures/swipe-reply.js';
import * as longPress from './gestures/long-press.js';
import * as dragSheet from './gestures/drag-sheet.js';
import * as pinchZoom from './gestures/pinch-zoom.js';
import * as reelsSnap from './gestures/reels-snap.js';
import * as multiSelect from './gestures/multi-select.js';
import * as dragReorder from './gestures/drag-reorder.js';

import * as sheet from './components/sheet.js';
import * as menu from './components/menu.js';
import * as toast from './components/toast.js';
import * as picker from './components/picker.js';
import * as lightbox from './components/lightbox.js';
import * as storyViewer from './components/story-viewer.js';
import * as voiceRecorder from './components/voice-recorder.js';
import * as locationPicker from './components/location-picker.js';
import * as uploadQueue from './components/upload-queue.js';
import * as galleryMultiselect from './components/gallery-multiselect.js';
import * as threadPanel from './components/thread-panel.js';
import * as shortcuts from './components/shortcuts.js';
import * as commandPalette from './components/command-palette.js';
import * as autocomplete from './components/autocomplete.js';
import * as resizablePanes from './components/resizable-panes.js';
import * as icons from './components/icons.js';

const { registerComponent, registerGesture } = registry;

registerGesture('horizontal-swipe', horizontalSwipe.attach);
registerGesture('swipe-reply', swipeReply.attach);
registerGesture('long-press', longPress.attach);
registerGesture('drag-sheet', dragSheet.attach);
registerGesture('pinch-zoom', pinchZoom.attach);
registerGesture('reels-snap', reelsSnap.attach);
registerGesture('multi-select', multiSelect.attach);
registerGesture('drag-reorder', dragReorder.attach);

registerComponent('sheet', sheet.attach);
registerComponent('menu', menu.attach);
registerComponent('toast', toast.attach);
registerComponent('picker', picker.attach);
registerComponent('lightbox', lightbox.attach);
registerComponent('story-viewer', storyViewer.attach);
registerComponent('voice-recorder', voiceRecorder.attach);
registerComponent('location-picker', locationPicker.attach);
registerComponent('upload-queue', uploadQueue.attach);
registerComponent('gallery-multiselect', galleryMultiselect.attach);
registerComponent('thread-panel', threadPanel.attach);
registerComponent('shortcuts', shortcuts.attach);
registerComponent('command-palette', commandPalette.attach);
registerComponent('autocomplete', autocomplete.attach);
registerComponent('resizable-panes', resizablePanes.attach);

/* --------------------------- public namespaces --------------------------- */
export { dom, raf, pointer, focus, reducedMotion, registry };
export { springLib as springCore, hapticLib as hapticCore, flipLib as flipCore };
export { dataSaver, lazy, net, imageOptimize };

/* ---------------------- data saver + perf helpers ----------------------- */
export {
  isDataSaver, connectionInfo, getDataSaverMode, setDataSaver, toggleDataSaver,
  cycleDataSaver, onDataSaverChange, dataSaverPolicy, pickQuality, initDataSaver,
} from './core/data-saver.js';
export {
  initLazy, loadLazyElement, upgradeLazyElement, createMediaPool, createLazyList,
  nextLazyBatch, deferTask, loadOptionalModule, createObjectURL, revokeObjectURL,
  revokeAllObjectURLs, trackedObjectURLCount,
} from './core/lazy.js';
export {
  createNetClient, createCacheStore, createCoalescer, createOfflineQueue,
  debounceAsync, retryWithBackoff, compactJSON, queryString, isRetryableError,
  createMemoryStorage,
} from './core/net.js';
export { compressImage, compressImageBlob, uploadCompressionPlan, formatBytes, canCompressImages } from './core/image-optimize.js';
export const gestures = {
  horizontalSwipe, swipeReply, longPress, dragSheet, pinchZoom, reelsSnap, multiSelect, dragReorder,
};
export const components = {
  sheet, menu, toast, picker, lightbox, storyViewer, voiceRecorder, locationPicker,
  uploadQueue, galleryMultiselect, threadPanel, shortcuts, commandPalette, autocomplete,
  resizablePanes, icons,
};

/* -------------------------- convenience exports -------------------------- */
export { init, destroy, observe, listAttached, getController, makeAttachable, attachNow, detachNow } from './core/registry.js';
export { MOTION, EASING, SPRING_PRESETS, spring, tween, animate } from './core/spring.js';
export { haptic, setHapticsEnabled, isHapticsEnabled, HAPTIC_PATTERNS } from './core/haptic.js';
export {
  prefersReducedMotion, setReducedMotion, onReducedMotionChange, motionDuration, systemReducedMotion,
} from './core/reduced-motion.js';
export { createFocusTrap, getFocusable, lockScroll, unlockScroll } from './core/focus.js';
export { flip, flipLayout, heroEnter, heroExit } from './core/flip.js';
export { rafThrottle, createTicker } from './core/raf.js';

export { attach as attachHorizontalSwipe } from './gestures/horizontal-swipe.js';
export { attach as attachSwipeReply } from './gestures/swipe-reply.js';
export { attach as attachLongPress } from './gestures/long-press.js';
export { attach as attachDragSheet } from './gestures/drag-sheet.js';
export { attach as attachPinchZoom } from './gestures/pinch-zoom.js';
export { attach as attachReelsSnap } from './gestures/reels-snap.js';
export { attach as attachMultiSelect } from './gestures/multi-select.js';
export { attach as attachDragReorder } from './gestures/drag-reorder.js';

export { attach as attachSheet, createSheet, openSheet } from './components/sheet.js';
export { attach as attachMenu, openMenu, openReactionTray, REACTIONS } from './components/menu.js';
export { attach as attachToast, toast, dismissToast } from './components/toast.js';
export { attach as attachPicker, openPicker } from './components/picker.js';
export { attach as attachLightbox, openLightbox } from './components/lightbox.js';
export { attach as attachStoryViewer, openStoryViewer } from './components/story-viewer.js';
export { attach as attachVoiceRecorder } from './components/voice-recorder.js';
export { attach as attachLocationPicker, openLocationPicker, DEFAULT_PLACES } from './components/location-picker.js';
export { attach as attachUploadQueue } from './components/upload-queue.js';
export { attach as attachGallery } from './components/gallery-multiselect.js';
export { attach as attachThreadPanel } from './components/thread-panel.js';
export { attach as attachShortcuts, DEFAULT_SHORTCUTS } from './components/shortcuts.js';
export { attach as attachCommandPalette } from './components/command-palette.js';
export { attach as attachAutocomplete } from './components/autocomplete.js';
export { attach as attachResizablePanes } from './components/resizable-panes.js';
export { icon, iconNames } from './components/icons.js';

/**
 * Boot the engine: attach all data-component / data-gesture elements in the
 * document, mark <html data-orbit-ready="true"> and start observing the body
 * for dynamically added elements. Idempotent.
 */
let _appLazy = null;
let _appMediaPool = null;

export function initApp(options = {}) {
  const root = document.documentElement;
  let count = 0;
  try {
    count = registry.init(document, options.overrides || {});
    if (options.observe !== false && document.body) registry.observe(document.body);
    if (options.lazy !== false && !_appLazy) _appLazy = lazy.initLazy(document, { dataSaver: true });
    if (options.mediaPool !== false && !_appMediaPool) _appMediaPool = lazy.createMediaPool(document);
    root.dataset.orbitReady = 'true';
  } catch (error) {
    console.warn('[orbit] initApp failed', error);
  }
  return { count, ready: true, dataSaver: dataSaver.isDataSaver() };
}

/** Tear down the app-level lazy loader + media pool (and attached controllers). */
export function destroyApp() {
  if (_appLazy) { _appLazy.destroy(); _appLazy = null; }
  if (_appMediaPool) { _appMediaPool.destroy(); _appMediaPool = null; }
  return registry.destroy(document);
}

export default {
  init: registry.init,
  initApp,
  destroy: registry.destroy,
  destroyApp,
  observe: registry.observe,
  dataSaver,
  net,
  lazy,
  imageOptimize,
  openSheet: sheet.openSheet,
  openLightbox: lightbox.openLightbox,
  openStoryViewer: storyViewer.openStoryViewer,
  openMenu: menu.openMenu,
  openReactionTray: menu.openReactionTray,
  openPicker: picker.openPicker,
  openLocationPicker: locationPicker.openLocationPicker,
  toast: toast.toast,
  MOTION: springLib.MOTION,
  EASING: springLib.EASING,
};
