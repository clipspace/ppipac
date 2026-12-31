#!/usr/bin/env node
/**
 * web/js/tests/smoke.mjs — dependency-free Node smoke test for the Orbit engine.
 *
 *   node web/js/tests/smoke.mjs      (or: cd web/js && npm test)
 *
 * Verifies:
 *   - every module under core/, gestures/, components/ is reachable from orbit.js
 *   - orbit.js links cleanly and exposes its documented API
 *   - all components + gestures register through the registry
 *   - motion tokens match the Orbit spec (d1 90 → d5 420, detent 280, exit 180)
 *   - spring()/tween() integrate to their target, cancel cleanly, and jump
 *     instantly under reduced motion
 *   - registry.attachNow/detachNow is idempotent (attach twice → same object)
 *   - no module touches the network or imports third-party code
 *
 * No browser/DOM is required: the checks stop at pure logic + registry wiring.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

// --- minimal rAF polyfill so spring/tween can be exercised in Node ---------
if (typeof globalThis.requestAnimationFrame !== 'function') {
  globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 8);
  globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
}
if (typeof globalThis.CustomEvent !== 'function') {
  globalThis.CustomEvent = class CustomEvent {
    constructor(type, init = {}) { this.type = type; this.detail = init.detail; this.bubbles = !!init.bubbles; }
  };
}

let passed = 0;
const failures = [];
function check(name, cond, info = '') {
  if (cond) { passed += 1; return; }
  failures.push(`${name}${info ? ` — ${info}` : ''}`);
  console.error(`FAIL  ${name}${info ? ` — ${info}` : ''}`);
}
function eq(name, actual, expected) {
  check(name, Object.is(actual, expected), `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}
function approx(name, actual, expected, tolerance = 0.05) {
  check(name, Math.abs(actual - expected) <= tolerance, `expected ${expected} ± ${tolerance}, got ${actual}`);
}

// --- 1. static module inventory -------------------------------------------
const allModules = [];
(function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) walk(p);
    else if (entry.endsWith('.js')) allModules.push(relative(root, p).replace(/\\/g, '/'));
  }
})(join(root, 'core'));
for (const sub of ['gestures', 'components']) {
  (function walk(dir) {
    for (const entry of readdirSync(dir)) {
      const p = join(dir, entry);
      if (statSync(p).isDirectory()) walk(p);
      else if (entry.endsWith('.js')) allModules.push(relative(root, p).replace(/\\/g, '/'));
    }
  })(join(root, sub));
}
check('module tree has core, gestures, components', allModules.length >= 25, `${allModules.length} modules`);

const reachable = new Set();
(function walkImports(rel, fromDir) {
  const abs = normalize(join(fromDir, rel));
  const relFromRoot = relative(root, abs).replace(/\\/g, '/');
  if (reachable.has(relFromRoot)) return;
  reachable.add(relFromRoot);
  const raw = readFileSync(abs, 'utf8');
  const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const re = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"](\.[^'"]+)['"]/g;
  let m;
  while ((m = re.exec(src))) walkImports(m[1], dirname(abs));
})('orbit.js', root);

const unreachable = allModules.filter((m) => !reachable.has(m));
check('every module is reachable from orbit.js', unreachable.length === 0, unreachable.join(', '));

for (const rel of allModules) {
  const src = readFileSync(join(root, rel), 'utf8');
  check(`${rel}: no network calls`, !/\bfetch\s*\(|XMLHttpRequest|WebSocket\s*\(/.test(src));
  check(`${rel}: no third-party imports`, !/from\s+['"](?!\.)/.test(src.replace(/\/\*[\s\S]*?\*\//g, '')));
}

// --- 2. link the barrel ----------------------------------------------------
const orbit = await import('../orbit.js');
const expectedExports = [
  'initApp', 'init', 'destroy', 'observe', 'registry',
  'MOTION', 'EASING', 'SPRING_PRESETS', 'spring', 'tween', 'animate',
  'haptic', 'setHapticsEnabled', 'isHapticsEnabled', 'HAPTIC_PATTERNS',
  'prefersReducedMotion', 'setReducedMotion', 'onReducedMotionChange', 'motionDuration',
  'createFocusTrap', 'lockScroll', 'unlockScroll',
  'flip', 'flipLayout', 'heroEnter', 'heroExit',
  'openSheet', 'createSheet', 'openMenu', 'openReactionTray', 'REACTIONS',
  'toast', 'dismissToast', 'openPicker', 'openLightbox', 'openStoryViewer',
  'openLocationPicker',
  'icon', 'iconNames', 'gestures', 'components',
];
for (const name of expectedExports) check(`orbit.js exports ${name}`, typeof orbit[name] !== 'undefined');

// --- 3. motion tokens match the Orbit spec --------------------------------
eq('d1 tick', orbit.MOTION.d1, 90);
eq('d2 fast', orbit.MOTION.d2, 160);
eq('d3 base', orbit.MOTION.d3, 220);
eq('d4 slow', orbit.MOTION.d4, 320);
eq('d5 hero', orbit.MOTION.d5, 420);
eq('detent', orbit.MOTION.detent, 280);
eq('exit', orbit.MOTION.exit, 180);
check('standard easing curve', orbit.EASING.standard.includes('0.2') || orbit.EASING.standard.includes('.2'));
check('exit easing curve', orbit.EASING.exit.includes('0.4') || orbit.EASING.exit.includes('.4'));
check('spring presets include snappy + soft', !!orbit.SPRING_PRESETS.snappy && !!orbit.SPRING_PRESETS.soft);
check('haptic patterns light/medium/confirm', orbit.HAPTIC_PATTERNS.light === 8 && orbit.HAPTIC_PATTERNS.medium === 14 && orbit.HAPTIC_PATTERNS.confirm === 20);

// reduced motion helpers (DOM-bound override is exercised in lab.html)
check('motionDuration(320) > 0 without DOM', orbit.motionDuration(320) > 0);
check('prefersReducedMotion() is boolean in Node', orbit.prefersReducedMotion() === false);

// --- 4. spring + tween physics --------------------------------------------
let lastSpring = 0;
const sp = await orbit.spring({ from: 0, to: 100, stiffness: 700, damping: 0.9, onUpdate: (v) => { lastSpring = v; } }).promise;
approx('spring lands on target', sp, 100, 0.001);
approx('spring last onUpdate value', lastSpring, 100, 0.001);

const spReduced = await orbit.spring({ from: 0, to: 42, reducedMotion: true }).promise;
eq('spring jumps under reduced motion', spReduced, 42);

const cancelling = orbit.spring({ from: 0, to: 500, stiffness: 120, damping: 0.8 });
cancelling.cancel();
const cancelledValue = await cancelling.promise;
check('spring cancel resolves early', Number.isFinite(cancelledValue) && cancelledValue < 500, String(cancelledValue));

const tw = await orbit.tween({ from: 0, to: 1, duration: 30, easing: orbit.EASING.standard }).promise;
eq('tween completes at target', tw, 1);
const twReduced = await orbit.tween({ from: 0, to: 1, duration: 500, reducedMotion: true }).promise;
eq('tween jumps under reduced motion', twReduced, 1);

// --- 5. registry wiring ----------------------------------------------------
const components = orbit.registry.getRegistered('component');
const gestures = orbit.registry.getRegistered('gesture');
const expectedComponents = [
  'sheet', 'menu', 'toast', 'picker', 'lightbox', 'story-viewer', 'voice-recorder',
  'location-picker', 'upload-queue', 'gallery-multiselect', 'thread-panel', 'shortcuts',
  'command-palette', 'autocomplete', 'resizable-panes',
];
const expectedGestures = [
  'horizontal-swipe', 'swipe-reply', 'long-press', 'drag-sheet',
  'pinch-zoom', 'reels-snap', 'multi-select', 'drag-reorder',
];
for (const name of expectedComponents) check(`component registered: ${name}`, components.includes(name));
for (const name of expectedGestures) check(`gesture registered: ${name}`, gestures.includes(name));
check('no unexpected registrations', components.length === expectedComponents.length && gestures.length === expectedGestures.length, `components=${components.length}, gestures=${gestures.length}`);

// init() on empty/missing markup must be safe
eq('init(null) is safe', orbit.init(null), 0);
eq('destroy(null) is safe', orbit.destroy(null), 0);

// makeAttachable / attachNow idempotency with a fake element
const fake = { nodeType: 1, dataset: {}, style: {}, classList: { add() {}, remove() {}, toggle() {} }, addEventListener() {}, removeEventListener() {}, setAttribute() {}, getAttribute() { return null; }, hasAttribute() { return false; }, querySelector() { return null; }, querySelectorAll() { return []; }, append() {}, contains() { return false; } };
const a1 = orbit.attachNow(fake, 'component', 'toast');
const a2 = orbit.attachNow(fake, 'component', 'toast');
check('attachNow is idempotent', a1 === a2 && a1 && typeof a1.destroy === 'function');
orbit.detachNow(fake, 'component', 'toast');

// icons (icon() needs a DOM; names are static)
check('icon() is exported', typeof orbit.icon === 'function');
check('iconNames() lists icons', orbit.iconNames().length >= 20);

// --- summary ---------------------------------------------------------------
if (failures.length) {
  console.error(`\n${failures.length} check(s) failed, ${passed} passed.`);
  process.exit(1);
}
console.log(`Orbit engine smoke: ${passed} checks passed (${allModules.length} modules, ${components.length} components, ${gestures.length} gestures).`);
