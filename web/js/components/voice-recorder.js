/**
 * components/voice-recorder.js — hold-to-record, slide-to-cancel, release-to-send.
 *
 *   const rec = attach(button, { maxDuration: 60000, useMic: false, onComplete(result) });
 *   result = { durationMs, waveform: number[], blob?: Blob, url?: string, simulated: boolean }
 *
 * Declarative:
 *   <button data-component="voice-recorder" data-use-mic="false">…</button>
 *
 * Interaction:
 *   - press and hold (pointer, or hold Space/Enter on the focused button)
 *   - slide left past cancelDistance (default 110px) → "Release to cancel"
 *   - release: send; release while cancel-armed or Esc (keyboard) → cancel
 *   - short taps (< minDuration 300ms) → cancel + orbit:voice:short
 * Record a simulated waveform unless data-use-mic="true" (then MediaRecorder
 * when getUserMedia is available; falls back to simulated if denied).
 *
 * Events: orbit:voice:start {maxDuration}; orbit:voice:move {dx, cancelArmed, progress};
 *         orbit:voice:cancel {reason}; orbit:voice:short {durationMs};
 *         orbit:voice:complete {durationMs, waveform, blob, url, simulated}
 * The recording HUD (.orbit-voice-rec) is appended to <body> while active.
 */
import { h, emit, clamp, num } from '../core/dom.js';
import { createTicker } from '../core/raf.js';
import { haptic } from '../core/haptic.js';
import { makeAttachable } from '../core/registry.js';
import { icon } from './icons.js';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const fmt = (ms) => {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

export const attach = makeAttachable('voice-recorder', (button, options = {}) => {
  if (!button) return { destroy() {} };
  const maxDuration = num(options.maxDuration ?? button.dataset.maxDuration, 60000);
  const minDuration = num(options.minDuration ?? button.dataset.minDuration, 300);
  const cancelDistance = num(options.cancelDistance ?? button.dataset.cancelDistance, 110);
  const useMic = options.useMic === true || options.useMic === 'true' ||
    button.dataset.useMic === 'true';
  const showHud = options.hud !== false && options.hud !== 'false';

  if (!button.hasAttribute('aria-label') && !button.textContent.trim()) button.setAttribute('aria-label', 'Hold to record a voice note');
  if (!button.hasAttribute('aria-pressed')) button.setAttribute('aria-pressed', 'false');
  button.dataset.voice = 'idle';
  if (!button.dataset.voiceHint) button.dataset.voiceHint = 'Hold to record, slide left to cancel';

  let session = null;
  let keyboardHeld = false;

  function buildHud() {
    const hud = h('div', { class: 'orbit-voice-rec', role: 'status', 'aria-live': 'polite' });
    const dot = h('span', { class: 'orbit-voice-rec__dot', 'aria-hidden': 'true' });
    const time = h('span', { class: 'orbit-voice-rec__time', text: '0:00' });
    const bars = h('span', { class: 'orbit-voice-rec__bars', 'aria-hidden': 'true' });
    for (let i = 0; i < 18; i++) bars.append(h('span', { class: 'orbit-voice-rec__bar' }));
    const hint = h('span', { class: 'orbit-voice-rec__hint', text: 'Slide left to cancel' });
    const cancelIcon = h('span', { class: 'orbit-voice-rec__cancel', 'aria-hidden': 'true' }, icon('trash', { size: 16 }));
    hud.append(dot, time, bars, hint, cancelIcon);
    return { hud, time, hint, bars, cancelIcon };
  }

  async function startRecording(source, event) {
    if (session) return;
    haptic('light');
    const startedAt = now();
    const hud = showHud ? buildHud() : null;
    if (hud) document.body.append(hud.hud);
    button.dataset.voice = 'recording';
    button.setAttribute('aria-pressed', 'true');
    button.classList.add('is-recording');

    session = {
      source, startedAt, pointerId: event?.pointerId ?? null,
      startX: event?.clientX ?? 0,
      dx: 0, armed: false,
      levels: [], lastLevelAt: 0,
      ticker: null, recorder: null, stream: null, chunks: [], blob: null, objectUrl: null,
      simulated: true, hud, cancelled: false, finishing: false, maxTimer: 0,
    };

    // Optional real microphone capture; any failure keeps the simulated path.
    if (useMic && navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined') {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!session || session.finishing) { stream.getTracks().forEach((t) => t.stop()); return; }
        const recorder = new MediaRecorder(stream);
        const chunks = [];
        recorder.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
        recorder.start();
        session.recorder = recorder;
        session.chunks = chunks;
        session.stream = stream;
        session.simulated = false;
      } catch {
        session.simulated = true;
      }
    }
    if (!session) return;

    let phase = 0;
    session.ticker = createTicker((dt, elapsed) => {
      if (!session || session.finishing) return;
      const active = session;
      const ms = now() - active.startedAt;
      if (active.hud) active.hud.time.textContent = fmt(ms);
      // Simulated or real-ish waveform levels: 18 bars, deterministic-ish taper.
      if (ms - active.lastLevelAt > 55) {
        active.lastLevelAt = ms;
        const center = 0.55 + 0.3 * Math.sin(ms / 180) * Math.cos(ms / 470);
        const level = active.source === 'keyboard' ? 0.5 : clamp(center + 0.18 * Math.sin(ms / 53 + phase), 0.12, 1);
        phase += 1;
        active.levels.push(Number(level.toFixed(3)));
        if (active.levels.length > 96) active.levels.shift();
        if (active.hud) {
          const barEls = active.hud.bars.children;
          for (let i = 0; i < barEls.length; i++) {
            const idx = active.levels.length - barEls.length + i;
            const v = active.levels[idx] ?? 0.15;
            barEls[i].style.transform = `scaleY(${clamp(v, 0.12, 1).toFixed(2)})`;
          }
        }
      }
      if (ms >= maxDuration && !active.finishing) finishRecording('max-duration');
    });
    session.maxTimer = setTimeout(() => { if (session && !session.finishing) finishRecording('max-duration'); }, maxDuration + 20);

    emit(button, 'orbit:voice:start', { maxDuration, source, useMic: !session.simulated });
  }

  function setArmed(armed) {
    if (!session || session.armed === armed) return;
    session.armed = armed;
    if (session.hud) {
      session.hud.hud.classList.toggle('is-cancel', armed);
      session.hud.hint.textContent = armed ? 'Release to cancel' : 'Slide left to cancel';
      session.hud.hint.style.transform = armed ? `translate3d(${clamp(-session.dx, -40, 0)}px,0,0)` : '';
    }
    button.dataset.voice = armed ? 'cancel-armed' : 'recording';
    if (armed) haptic('medium');
  }

  function updateSlide(dx) {
    if (!session) return;
    session.dx = Math.min(0, dx);
    const progress = clamp(-session.dx / cancelDistance, 0, 1);
    if (session.hud) {
      session.hud.hud.style.transform = `translate3d(${-progress * 46}px, 0, 0)`;
      session.hud.hint.style.opacity = String(1 - progress * 0.3);
      session.hud.cancelIcon.style.opacity = String(0.35 + progress * 0.65);
      session.hud.cancelIcon.style.color = progress >= 1 ? 'var(--danger-fill, #D92D20)' : '';
    }
    setArmed(progress >= 1);
    emit(button, 'orbit:voice:move', { dx: session.dx, progress, cancelArmed: session.armed });
  }

  function teardownSession() {
    const active = session;
    session = null;
    if (!active) return;
    active.ticker?.stop();
    clearTimeout(active.maxTimer);
    try { active.recorder?.state && active.recorder.state !== 'inactive' && active.recorder.stop(); } catch { /* noop */ }
    active.stream?.getTracks().forEach((t) => { try { t.stop(); } catch { /* noop */ } });
    active.hud?.hud.remove();
    button.dataset.voice = 'idle';
    button.setAttribute('aria-pressed', 'false');
    button.classList.remove('is-recording');
    if (active.source === 'pointer') {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerCancel, true);
    }
  }

  function cancelRecording(reason = 'cancel') {
    if (!session || session.finishing) return;
    const active = session;
    active.finishing = true;
    teardownSession();
    emit(button, 'orbit:voice:cancel', { reason, durationMs: now() - active.startedAt });
    haptic('light');
  }

  async function finishRecording(reason = 'release') {
    if (!session || session.finishing) return;
    const active = session;
    if (active.armed) { cancelRecording('slide'); return; }
    active.finishing = true;
    const durationMs = now() - active.startedAt;
    if (durationMs < minDuration && reason !== 'max-duration') {
      teardownSession();
      emit(button, 'orbit:voice:short', { durationMs });
      return;
    }
    let blob = null;
    let url = null;
    let simulated = active.simulated;
    if (active.recorder && active.recorder.state !== 'inactive') {
      try {
        blob = await new Promise((resolve) => {
          active.recorder.addEventListener('stop', () => {
            resolve(active.chunks.length ? new Blob(active.chunks, { type: active.recorder.mimeType || 'audio/webm' }) : null);
          }, { once: true });
          active.recorder.stop();
        });
        if (blob) { url = URL.createObjectURL(blob); simulated = false; }
      } catch { blob = null; url = null; simulated = true; }
    }
    if (!session) return; // destroyed/cancelled while awaiting blob
    const levels = active.levels.length ? active.levels.slice() : [0.3, 0.6, 0.45, 0.8, 0.5, 0.35];
    // Ensure a visible taper even for short clips.
    while (levels.length < 12) levels.push(levels[levels.length % Math.max(1, levels.length)] || 0.4);
    teardownSession();
    const result = { durationMs, waveform: levels, blob, url, simulated, reason };
    haptic('confirm');
    emit(button, 'orbit:voice:complete', result);
    options.onComplete?.(result);
  }

  /* --------------------------- pointer handling -------------------------- */
  function onPointerDown(event) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (event.isPrimary === false) return;
    if (session) return;
    event.preventDefault();
    try { button.setPointerCapture?.(event.pointerId); } catch { /* noop */ }
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerCancel, true);
    startRecording('pointer', event);
  }

  function onPointerMove(event) {
    if (!session || session.source !== 'pointer' || event.pointerId !== session.pointerId) return;
    updateSlide(event.clientX - session.startX);
  }

  function onPointerUp(event) {
    if (!session || session.source !== 'pointer' || event.pointerId !== session.pointerId) return;
    const dx = event.clientX - session.startX;
    updateSlide(dx);
    finishRecording(session.armed ? 'slide' : 'release');
  }

  function onPointerCancel(event) {
    if (session?.source === 'pointer' && event.pointerId === session.pointerId) cancelRecording('pointercancel');
  }

  /* --------------------------- keyboard handling ------------------------- */
  function onKeydown(event) {
    if (event.key === 'Escape' && session) {
      event.preventDefault();
      event.stopPropagation();
      cancelRecording('escape');
      return;
    }
    if (event.key !== ' ' && event.key !== 'Enter' && event.key !== 'Spacebar') return;
    event.preventDefault();
    if (event.repeat || session) return;
    keyboardHeld = true;
    startRecording('keyboard', null);
  }

  function onKeyup(event) {
    if (event.key !== ' ' && event.key !== 'Enter' && event.key !== 'Spacebar') return;
    event.preventDefault();
    if (!keyboardHeld) return;
    keyboardHeld = false;
    if (session?.source === 'keyboard') finishRecording('release');
  }

  function onBlur() {
    if (session?.source === 'keyboard') cancelRecording('blur');
  }

  button.addEventListener('pointerdown', onPointerDown);
  button.addEventListener('keydown', onKeydown);
  button.addEventListener('keyup', onKeyup);
  button.addEventListener('blur', onBlur);
  button.addEventListener('contextmenu', (event) => { if (session) event.preventDefault(); });

  return {
    get recording() { return !!session; },
    get elapsed() { return session ? now() - session.startedAt : 0; },
    cancel: () => cancelRecording('api'),
    finish: () => finishRecording('release'),
    destroy() {
      if (session) cancelRecording('destroy');
      button.removeEventListener('pointerdown', onPointerDown);
      button.removeEventListener('keydown', onKeydown);
      button.removeEventListener('keyup', onKeyup);
      button.removeEventListener('blur', onBlur);
    },
  };
});

export default { attach };
