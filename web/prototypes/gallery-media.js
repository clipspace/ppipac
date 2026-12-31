/* Orbit — Gallery, Picker & Media Tools prototype logic
   Standalone mock showcase. No network, no backend, no real file access.
   Vendored dependency: SortableJS 1.15.6 (MIT) — https://github.com/SortableJS/Sortable
   See gallery-media-OPEN-SOURCE.md for licenses, attribution and Kotlin/Rust alternatives. */
(() => {
  'use strict';

  /* ============================================================
     1. Helpers
     ============================================================ */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (name, cls = '') => `<svg class="icon ${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const vibrate = (ms = 8) => { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (_) { /* ignore */ } };
  const fmtDur = (sec) => {
    sec = Math.max(0, Math.round(Number(sec) || 0));
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  };
  const fmtDurT = (sec) => {
    sec = Math.max(0, Number(sec) || 0);
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    const tenth = Math.floor((sec * 10) % 10);
    return `${m}:${String(s).padStart(2, '0')}.${tenth}`;
  };
  const fmtSize = (mb) => (mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${Math.round(mb * 10) / 10} MB`);
  const bytesLabel = (mb) => (mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(mb * 1024)} KB`);

  /* Seeded RNG so procedural photos are deterministic across reloads */
  function hash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function rng(seed) {
    let a = hash(String(seed));
    return () => {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ============================================================
     2. Procedural offline photos (SVG data URIs, no network)
     ============================================================ */
  const SCENES = {
    dunes: { sky: ['#F8CFA0', '#EE9B7A'], sun: '#FFF4D6', far: '#C57A62', mid: '#8F4E4A', near: '#3E2A35', accent: '#F4D06F' },
    coast: { sky: ['#C9E7F2', '#F8DDB8'], sun: '#FFF0BE', far: '#78A7BB', mid: '#2E7691', near: '#18445A', accent: '#F2B56B' },
    city: { sky: ['#2C2B58', '#E48062'], sun: '#FFD9A0', far: '#443F6E', mid: '#272443', near: '#131127', accent: '#FFD166' },
    forest: { sky: ['#E2EDDB', '#A9C6A8'], sun: '#F7F4E3', far: '#7EA086', mid: '#477460', near: '#1F3D33', accent: '#E8C07D' },
    bloom: { sky: ['#F8E5DD', '#EFC1C2'], sun: '#FFF6EA', far: '#DB9A9A', mid: '#BC6E80', near: '#75425D', accent: '#F7D774' },
    desk: { sky: ['#EFE5D5', '#E1CFB2'], sun: '#FFF9EE', far: '#C2A682', mid: '#9A7B58', near: '#57422F', accent: '#C96F4A' },
    portrait: { sky: ['#DDE8F6', '#B4CBEA'], sun: '#F6E8D0', far: '#8AA0C2', mid: '#4A6184', near: '#243350', accent: '#E2A37F' },
    night: { sky: ['#0B1026', '#1D2D63'], sun: '#E8ECFF', far: '#22315C', mid: '#131C3B', near: '#080C1A', accent: '#7FA3FF' },
  };
  const sceneCache = new Map();

  function pine(x, baseY, h, w, fill) {
    const t = h * 0.42;
    return `<path d="M${x} ${baseY - h} L${x + w / 2} ${baseY - h + t} L${x + w * 0.28} ${baseY - h + t} L${x + w * 0.72} ${baseY - h + t * 1.8} L${x + w * 0.38} ${baseY - h + t * 1.8} L${x + w} ${baseY} L${x - w} ${baseY} L${x - w * 0.38} ${baseY - h + t * 1.8} L${x - w * 0.72} ${baseY - h + t * 1.8} L${x - w * 0.28} ${baseY - h + t} L${x - w / 2} ${baseY - h + t} Z" fill="${fill}"/>`;
  }

  function sceneBody(sceneName, W, H, r, t) {
    const S = SCENES[sceneName] || SCENES.coast;
    const drift = Math.sin(t * 0.7) * W * 0.03;
    const sunX = W * (0.5 + (r() - 0.5) * 0.34) + drift;
    const sunY = H * (0.2 + r() * 0.1);
    const defs = `<defs>
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${S.sky[0]}"/><stop offset="1" stop-color="${S.sky[1]}"/></linearGradient>
      <linearGradient id="sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${S.mid}"/><stop offset="1" stop-color="${S.near}"/></linearGradient>
      <linearGradient id="table" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${S.far}"/><stop offset="1" stop-color="${S.mid}"/></linearGradient>
      <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${S.near}" stop-opacity="0"/><stop offset=".5" stop-color="${S.near}" stop-opacity=".42"/><stop offset="1" stop-color="${S.near}" stop-opacity="0"/></linearGradient>
      <radialGradient id="vig" cx=".5" cy=".46" r=".78"><stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".42"/></radialGradient>
      <radialGradient id="glow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="${S.accent}" stop-opacity=".75"/><stop offset="1" stop-color="${S.accent}" stop-opacity="0"/></radialGradient>
    </defs>`;
    let b = `<rect width="${W}" height="${H}" fill="url(#sky)"/>`;

    if (sceneName === 'dunes') {
      b += `<circle cx="${sunX}" cy="${sunY}" r="${H * 0.095}" fill="${S.sun}" opacity=".95"/>`;
      b += `<path d="M0 ${H * 0.6} C ${W * 0.18} ${H * 0.5}, ${W * 0.36} ${H * 0.63}, ${W * 0.55} ${H * 0.58} S ${W * 0.86} ${H * 0.52}, ${W} ${H * 0.62} L ${W} ${H} L 0 ${H} Z" fill="${S.far}"/>`;
      b += `<path d="M0 ${H * 0.7} C ${W * 0.22} ${H * 0.6}, ${W * 0.45} ${H * 0.76}, ${W * 0.68} ${H * 0.68} S ${W * 0.92} ${H * 0.64}, ${W} ${H * 0.7} L ${W} ${H} L 0 ${H} Z" fill="${S.mid}"/>`;
      b += `<path d="M0 ${H * 0.84} C ${W * 0.25} ${H * 0.74}, ${W * 0.5} ${H * 0.88}, ${W * 0.72} ${H * 0.8} S ${W * 0.94} ${H * 0.78}, ${W} ${H * 0.82} L ${W} ${H} L 0 ${H} Z" fill="${S.near}"/>`;
      b += `<path d="M${W * 0.18} ${sunY + H * 0.05} q ${W * 0.02} -${H * 0.012} ${W * 0.04} 0 M${W * 0.24} ${sunY + H * 0.075} q ${W * 0.015} -${H * 0.01} ${W * 0.03} 0" fill="none" stroke="#fff" stroke-width="${Math.max(2, H * 0.004)}" stroke-linecap="round" opacity=".55"/>`;
    } else if (sceneName === 'coast') {
      const seaY = H * 0.56;
      b += `<circle cx="${sunX}" cy="${sunY}" r="${H * 0.085}" fill="${S.sun}" opacity=".95"/>`;
      b += `<rect x="0" y="${seaY}" width="${W}" height="${H - seaY}" fill="url(#sea)"/>`;
      b += `<rect x="0" y="${seaY}" width="${W}" height="${H * 0.012}" fill="#fff" opacity=".35"/>`;
      b += `<ellipse cx="${sunX}" cy="${seaY + H * 0.14}" rx="${W * 0.07}" ry="${H * 0.12}" fill="${S.sun}" opacity=".22"/>`;
      for (let i = 0; i < 6; i++) {
        const y = seaY + H * (0.06 + i * 0.06) + Math.sin(t + i) * 2;
        const x = W * (0.08 + ((i * 0.37 + r() * 0.2) % 0.8));
        b += `<path d="M${x} ${y} q ${W * 0.04} -${H * 0.012} ${W * 0.1} 0" fill="none" stroke="#fff" stroke-width="${Math.max(2, H * 0.004)}" stroke-linecap="round" opacity="${0.1 + r() * 0.18}"/>`;
      }
      const bx = W * (0.32 + r() * 0.34) + drift * 0.6, by = seaY + H * 0.045;
      b += `<path d="M${bx - W * 0.05} ${by} L${bx + W * 0.05} ${by} L${bx + W * 0.035} ${by + H * 0.025} L${bx - W * 0.035} ${by + H * 0.025} Z" fill="${S.near}" opacity=".9"/>`;
      b += `<path d="M${bx} ${by - H * 0.16} L${bx} ${by} L${bx - W * 0.045} ${by} Z" fill="#fff" opacity=".92"/><path d="M${bx} ${by - H * 0.12} L${bx} ${by} L${bx + W * 0.04} ${by} Z" fill="#fff" opacity=".76"/>`;
      b += `<path d="M0 ${H * 0.84} C ${W * 0.26} ${H * 0.8}, ${W * 0.5} ${H * 0.88}, ${W} ${H * 0.82} L ${W} ${H} L 0 ${H} Z" fill="${S.far}"/>`;
      b += `<path d="M0 ${H * 0.9} C ${W * 0.3} ${H * 0.85}, ${W * 0.62} ${H * 0.94}, ${W} ${H * 0.89} L ${W} ${H} L 0 ${H} Z" fill="#F3D9B5" opacity=".88"/>`;
    } else if (sceneName === 'city') {
      b += `<circle cx="${sunX}" cy="${sunY + H * 0.04}" r="${H * 0.075}" fill="${S.sun}" opacity=".9"/>`;
      let x = -W * 0.02;
      while (x < W) {
        const bw = W * (0.045 + r() * 0.055), bh = H * (0.14 + r() * 0.2);
        b += `<rect x="${x}" y="${H * 0.62 - bh}" width="${bw}" height="${bh + H * 0.3}" fill="${S.far}" opacity=".85"/>`;
        for (let wy = H * 0.62 - bh + 10; wy < H * 0.62; wy += 16) for (let wx = x + 6; wx < x + bw - 6; wx += 12) { if (r() > 0.55) b += `<rect x="${wx}" y="${wy}" width="5" height="7" fill="${S.accent}" opacity="${0.35 + r() * 0.5}"/>`; }
        x += bw + 3;
      }
      x = -W * 0.03;
      while (x < W) {
        const bw = W * (0.06 + r() * 0.08), bh = H * (0.1 + r() * 0.16);
        b += `<rect x="${x}" y="${H - bh}" width="${bw}" height="${bh}" fill="${S.mid}"/>`;
        for (let wy = H - bh + 12; wy < H - 10; wy += 18) for (let wx = x + 8; wx < x + bw - 8; wx += 14) { if (r() > 0.6) b += `<rect x="${wx}" y="${wy}" width="6" height="8" fill="${S.accent}" opacity="${0.35 + r() * 0.55}"/>`; }
        x += bw + 2;
      }
      b += `<path d="M0 ${H * 0.86} H${W}" stroke="${S.accent}" stroke-width="${Math.max(2, H * 0.005)}" opacity=".35"/>`;
      b += `<ellipse cx="${W * 0.7}" cy="${H * 0.9}" rx="${W * 0.24}" ry="${H * 0.05}" fill="url(#glow)" opacity=".35"/>`;
    } else if (sceneName === 'forest') {
      b += `<circle cx="${sunX}" cy="${sunY}" r="${H * 0.07}" fill="${S.sun}" opacity=".85"/>`;
      b += `<path d="M0 ${H * 0.52} C ${W * 0.25} ${H * 0.42}, ${W * 0.55} ${H * 0.56}, ${W} ${H * 0.46} L ${W} ${H} L 0 ${H} Z" fill="${S.far}" opacity=".55"/>`;
      for (let i = 0; i < 14; i++) b += pine(W * (i / 13) + (r() - 0.5) * 30, H * (0.7 + r() * 0.05), H * (0.16 + r() * 0.08), W * (0.048 + r() * 0.02), S.far);
      b += `<rect x="0" y="${H * 0.6}" width="${W}" height="${H * 0.16}" fill="url(#fade)"/>`;
      for (let i = 0; i < 9; i++) b += pine(W * (i / 8) + (r() - 0.5) * 40, H * (0.86 + r() * 0.04), H * (0.26 + r() * 0.1), W * (0.07 + r() * 0.03), S.mid);
      b += `<rect x="0" y="${H * 0.76}" width="${W}" height="${H * 0.14}" fill="url(#fade)" opacity=".7"/>`;
      for (let i = 0; i < 5; i++) b += pine(W * (i / 4.4) + (r() - 0.5) * 50, H * 1.02, H * (0.36 + r() * 0.1), W * (0.1 + r() * 0.04), S.near);
    } else if (sceneName === 'bloom') {
      b += `<circle cx="${sunX}" cy="${sunY}" r="${H * 0.2}" fill="${S.sun}" opacity=".55"/>`;
      const flowers = [{ x: W * 0.34 + drift * 0.4, y: H * 0.42, s: 1 }, { x: W * 0.66 + drift * 0.6, y: H * 0.58, s: 0.82 }, { x: W * 0.42 + drift * 0.3, y: H * 0.72, s: 0.66 }];
      flowers.forEach((f, idx) => {
        b += `<path d="M${f.x} ${H} C ${f.x - 20} ${H * 0.8}, ${f.x + 30} ${H * 0.66}, ${f.x} ${f.y}" fill="none" stroke="${S.mid}" stroke-width="${Math.max(5, H * 0.012)}" stroke-linecap="round" opacity=".7"/>`;
        b += `<ellipse cx="${f.x + 46}" cy="${H * (0.7 + idx * 0.08)}" rx="${H * 0.07 * f.s}" ry="${H * 0.028 * f.s}" fill="${S.far}" opacity=".75" transform="rotate(-32 ${f.x + 46} ${H * (0.7 + idx * 0.08)})"/>`;
        const R = H * 0.1 * f.s;
        for (let p = 0; p < 6; p++) {
          const a = (p / 6) * Math.PI * 2 + idx;
          b += `<ellipse cx="${f.x + Math.cos(a) * R * 0.82}" cy="${f.y + Math.sin(a) * R * 0.82}" rx="${R * 0.72}" ry="${R * 0.5}" fill="${p % 2 ? S.mid : S.far}" opacity=".9" transform="rotate(${(a * 180) / Math.PI} ${f.x + Math.cos(a) * R * 0.82} ${f.y + Math.sin(a) * R * 0.82})"/>`;
        }
        b += `<circle cx="${f.x}" cy="${f.y}" r="${R * 0.36}" fill="${S.accent}"/>`;
      });
      for (let i = 0; i < 12; i++) b += `<circle cx="${r() * W}" cy="${r() * H * 0.7}" r="${2 + r() * 5}" fill="#fff" opacity="${0.25 + r() * 0.3}"/>`;
    } else if (sceneName === 'desk') {
      b += `<rect x="0" y="${H * 0.3}" width="${W}" height="${H * 0.7}" fill="url(#table)"/>`;
      b += `<rect x="0" y="${H * 0.3}" width="${W}" height="${H * 0.012}" fill="#000" opacity=".12"/>`;
      b += `<g transform="rotate(-7 ${W * 0.36} ${H * 0.56})"><rect x="${W * 0.1}" y="${H * 0.38}" width="${W * 0.5}" height="${H * 0.4}" rx="${W * 0.02}" fill="#FAF3E6"/><rect x="${W * 0.1}" y="${H * 0.38}" width="${W * 0.035}" height="${H * 0.4}" rx="${W * 0.012}" fill="${S.accent}" opacity=".8"/>${[0, 1, 2, 3, 4, 5].map((i) => `<rect x="${W * 0.17}" y="${H * (0.45 + i * 0.045)}" width="${W * (0.33 - (i % 3) * 0.06)}" height="${H * 0.012}" rx="6" fill="${S.far}" opacity=".55"/>`).join('')}</g>`;
      const cx = W * 0.72, cy = H * 0.62, cr = H * 0.105;
      b += `<circle cx="${cx}" cy="${cy}" r="${cr * 1.52}" fill="${S.sky[0]}" opacity=".9"/><circle cx="${cx}" cy="${cy}" r="${cr * 1.35}" fill="none" stroke="${S.near}" stroke-width="${H * 0.006}" opacity=".2"/>`;
      b += `<circle cx="${cx}" cy="${cy}" r="${cr}" fill="${S.accent}"/><circle cx="${cx}" cy="${cy}" r="${cr * 0.78}" fill="${S.near}"/><circle cx="${cx - cr * 0.2}" cy="${cy - cr * 0.2}" r="${cr * 0.28}" fill="#fff" opacity=".16"/>`;
      b += `<path d="M${cx + cr * 0.92} ${cy - cr * 0.15} q ${cr * 0.55} 0 ${cr * 0.42} ${cr * 0.38} q -${cr * 0.1} ${cr * 0.26} -${cr * 0.46} ${cr * 0.2}" fill="none" stroke="${S.accent}" stroke-width="${H * 0.022}" stroke-linecap="round"/>`;
      b += `<g transform="rotate(24 ${W * 0.22} ${H * 0.22})"><rect x="${W * 0.2}" y="${H * 0.12}" width="${W * 0.022}" height="${H * 0.26}" rx="${W * 0.011}" fill="${S.near}"/><path d="M${W * 0.211} ${H * 0.12} l ${W * 0.022} -${H * 0.026} l 0 ${H * 0.026} Z" fill="${S.far}"/></g>`;
      for (let i = 0; i < 5; i++) {
        const lx = W * (0.88 - i * 0.035), ly = H * (0.24 - i * 0.018);
        b += `<ellipse cx="${lx}" cy="${ly}" rx="${W * 0.034}" ry="${W * 0.016}" fill="${i % 2 ? S.mid : S.far}" transform="rotate(${-30 + i * 22} ${lx} ${ly})"/>`;
      }
      b += `<rect x="${W * 0.84}" y="${H * 0.7}" width="${W * 0.1}" height="${H * 0.2}" rx="${W * 0.018}" fill="${S.mid}"/><rect x="${W * 0.855}" y="${H * 0.72}" width="${W * 0.07}" height="${H * 0.15}" rx="${W * 0.01}" fill="${S.near}" opacity=".7"/>`;
    } else if (sceneName === 'portrait') {
      b += `<circle cx="${W * 0.5 + drift * 0.3}" cy="${H * 0.36}" r="${H * 0.23}" fill="${S.sun}" opacity=".72"/>`;
      b += `<path d="M${W * 0.14} ${H} C ${W * 0.16} ${H * 0.74}, ${W * 0.33} ${H * 0.66}, ${W * 0.42} ${H * 0.62} L ${W * 0.58} ${H * 0.62} C ${W * 0.67} ${H * 0.66}, ${W * 0.84} ${H * 0.74}, ${W * 0.86} ${H} Z" fill="${S.near}"/>`;
      b += `<path d="M${W * 0.44} ${H * 0.55} L${W * 0.56} ${H * 0.55} L${W * 0.59} ${H * 0.67} L${W * 0.5} ${H * 0.74} L${W * 0.41} ${H * 0.67} Z" fill="${S.accent}"/>`;
      b += `<ellipse cx="${W * 0.5}" cy="${H * 0.38}" rx="${W * 0.14}" ry="${H * 0.15}" fill="${S.accent}"/>`;
      b += `<path d="M${W * 0.35} ${H * 0.37} C ${W * 0.33} ${H * 0.2}, ${W * 0.45} ${H * 0.17}, ${W * 0.52} ${H * 0.18} C ${W * 0.66} ${H * 0.18}, ${W * 0.7} ${H * 0.3}, ${W * 0.66} ${H * 0.46} C ${W * 0.64} ${H * 0.36}, ${W * 0.6} ${H * 0.31}, ${W * 0.55} ${H * 0.3} C ${W * 0.48} ${H * 0.28}, ${W * 0.42} ${H * 0.3}, ${W * 0.4} ${H * 0.4} Z" fill="${S.near}"/>`;
      b += `<circle cx="${W * 0.365}" cy="${H * 0.42}" r="${W * 0.014}" fill="${S.sun}"/>`;
      b += `<path d="M${W * 0.3} ${H * 0.88} Q ${W * 0.5} ${H * 0.82} ${W * 0.7} ${H * 0.88}" fill="none" stroke="${S.far}" stroke-width="${H * 0.008}" opacity=".6"/>`;
    } else { /* night */
      b += `<circle cx="${sunX}" cy="${sunY}" r="${H * 0.14}" fill="url(#glow)" opacity=".6"/>`;
      b += `<circle cx="${sunX}" cy="${sunY}" r="${H * 0.05}" fill="${S.sun}" opacity=".95"/>`;
      for (let i = 0; i < 46; i++) b += `<circle cx="${r() * W}" cy="${r() * H * 0.55}" r="${1 + r() * 2.4}" fill="#fff" opacity="${0.25 + r() * 0.65}"/>`;
      b += `<path d="M0 ${H * 0.62} C ${W * 0.2} ${H * 0.52}, ${W * 0.4} ${H * 0.66}, ${W * 0.6} ${H * 0.58} S ${W * 0.88} ${H * 0.54}, ${W} ${H * 0.62} L ${W} ${H} L 0 ${H} Z" fill="${S.far}"/>`;
      let x = -W * 0.02;
      while (x < W) {
        const bw = W * (0.055 + r() * 0.08), bh = H * (0.12 + r() * 0.22);
        b += `<rect x="${x}" y="${H - bh}" width="${bw}" height="${bh}" fill="${S.mid}"/>`;
        for (let k = 0; k < 4; k++) if (r() > 0.5) b += `<rect x="${x + 8 + k * 13}" y="${H - bh + 14 + r() * 40}" width="6" height="8" fill="${S.accent}" opacity="${0.4 + r() * 0.5}"/>`;
        x += bw + 2;
      }
      for (let i = 0; i < 9; i++) b += `<circle cx="${r() * W}" cy="${H * (0.68 + r() * 0.26)}" r="${H * (0.02 + r() * 0.05)}" fill="${S.accent}" opacity="${0.1 + r() * 0.2}"/>`;
      b += `<path d="M0 ${H * 0.9} C ${W * 0.3} ${H * 0.86}, ${W * 0.7} ${H * 0.94}, ${W} ${H * 0.88}" fill="none" stroke="${S.accent}" stroke-width="${H * 0.006}" opacity=".35"/>`;
    }
    b += `<rect width="${W}" height="${H}" fill="url(#vig)"/>`;
    return { defs, body: b };
  }

  function sceneSVG(seed, sceneName, opts = {}) {
    const t = opts.video ? Math.round(Number(opts.t || 0) * 4) / 4 : 0;
    const lite = !!opts.lite;
    // The scene seed never includes `lite`, so data saver shows the same photo, just lighter.
    const baseKey = `${seed}|${sceneName}|${opts.video ? 'v' : 'p'}|${t}`;
    const key = `${baseKey}|${lite ? 'lite' : 'full'}`;
    if (sceneCache.has(key)) return sceneCache.get(key);
    if (sceneCache.size > 140) { const first = sceneCache.keys().next().value; sceneCache.delete(first); }
    // Data saver renders the same procedural scene at 40% resolution, drops the vignette and rounds coordinates.
    const W = lite ? (opts.video ? 480 : 320) : (opts.video ? 1200 : 800);
    const H = lite ? (opts.video ? 270 : 400) : (opts.video ? 675 : 1000);
    const r = rng(baseKey);
    const { defs, body } = sceneBody(sceneName, W, H, r, t);
    const liteBody = lite
      ? body.replace(/<rect width="\d+" height="\d+" fill="url\(#vig\)"\/>/, '').replace(/(\d+\.\d{3,})/g, (m) => String(Math.round(parseFloat(m) * 10) / 10))
      : body;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${defs}${liteBody}</svg>`;
    const uri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    sceneCache.set(key, uri);
    return uri;
  }

  /* ============================================================
     3. Mock library data
     ============================================================ */
  const DATES = {
    today: { dateGroup: '2026-12-31', dateLabel: 'Today', dateShort: 'Today', dateLong: 'Dec 31, 2026' },
    yesterday: { dateGroup: '2026-12-30', dateLabel: 'Yesterday', dateShort: 'Yesterday', dateLong: 'Dec 30, 2026' },
    dec28: { dateGroup: '2026-12-28', dateLabel: 'Dec 28', dateShort: 'Dec 28', dateLong: 'Dec 28, 2026' },
    dec24: { dateGroup: '2026-12-24', dateLabel: 'Dec 24', dateShort: 'Dec 24', dateLong: 'Dec 24, 2026' },
    dec19: { dateGroup: '2026-12-19', dateLabel: 'Dec 19', dateShort: 'Dec 19', dateLong: 'Dec 19, 2026' },
    nov30: { dateGroup: '2026-11-30', dateLabel: 'Nov 30', dateShort: 'Nov 30', dateLong: 'Nov 30, 2026' },
  };
  const ALBUMS = [
    { id: 'camera', name: 'Camera', glyph: 'camera' },
    { id: 'recent', name: 'Recent', glyph: 'gallery' },
    { id: 'screenshots', name: 'Screenshots', glyph: 'grid' },
    { id: 'videos', name: 'Videos', glyph: 'play' },
    { id: 'favourites', name: 'Favourites', glyph: 'heart' },
    { id: 'downloads', name: 'Downloads', glyph: 'download' },
  ];
  const FILTERS = [
    { id: 'all', label: 'All' }, { id: 'photos', label: 'Photos' }, { id: 'videos', label: 'Videos' },
    { id: 'live', label: 'Live' }, { id: 'motion', label: 'Motion' }, { id: 'favourites', label: 'Favourites' },
  ];
  const albumName = (id) => (ALBUMS.find((a) => a.id === id) || { name: 'Gallery' }).name;

  function seedItems() {
    const M = (id, title, type, scene, album, dateKey, extra = {}) => ({
      id, title, type, scene, album, ...DATES[dateKey],
      device: 'Orbit Camera, 26mm f/1.8', dims: type === 'video' ? '1920 × 1080' : '4032 × 3024',
      sizeMB: type === 'video' ? 12.4 : 3.1, duration: 0, live: false, motion: false,
      favourite: false, viewOnce: false, consumed: false, caption: '', place: '',
      fileName: extra.fileName || `IMG_${id.replace(/^[pv]-/, '')}.HEIC`, ...extra,
    });
    const D = (id, title, docKind, dateKey, extra = {}) => ({
      id, title, type: 'doc', docKind, scene: '', album: 'downloads', ...DATES[dateKey],
      device: 'Orbit Files', dims: '—', sizeMB: 2.4, duration: 0, live: false, motion: false,
      favourite: false, viewOnce: false, consumed: false, caption: '', place: '',
      fileName: title, ...extra,
    });
    return [
      M('p-dunes', 'Golden hour, Algarve', 'photo', 'dunes', 'camera', 'today', { live: true, place: 'Praia da Luz', caption: 'Last light on the dunes before the walk back.', fileName: 'IMG_2041.HEIC' }),
      M('v-swim', 'Morning swim', 'video', 'coast', 'camera', 'today', { duration: 12, sizeMB: 18.6, place: 'Praia da Luz', caption: 'Cold water, warm sun.', fileName: 'VID_0118.MP4', dims: '3840 × 2160' }),
      M('p-cafe', 'Flat white & notes', 'photo', 'desk', 'recent', 'today', { favourite: true, place: 'Café Lume', caption: 'Sunday planning session.', device: 'Orbit Camera, 24mm f/2.2', fileName: 'IMG_2038.HEIC' }),
      M('p-portrait', 'Mira in blue', 'photo', 'portrait', 'recent', 'today', { caption: 'Window light, no flash.', device: 'Orbit Camera, Front 24mm', dims: '3024 × 4032', fileName: 'IMG_2036.HEIC' }),
      M('p-bloom', 'Peonies on the sill', 'photo', 'bloom', 'camera', 'today', { viewOnce: true, caption: 'A private one. View once.', fileName: 'IMG_2033.HEIC' }),
      M('p-city', 'Dusk over the river', 'photo', 'city', 'screenshots', 'yesterday', { favourite: true, caption: 'Saved from the evening walk.', place: 'Bridge viewpoint', fileName: 'IMG_2029.HEIC' }),
      M('v-skate', 'Skate park line', 'video', 'night', 'recent', 'yesterday', { duration: 14, sizeMB: 21.3, caption: 'Landed it on the third try.', place: 'Riverside park', fileName: 'VID_0115.MP4' }),
      M('p-forest', 'Fog in the pines', 'photo', 'forest', 'camera', 'yesterday', { motion: true, caption: 'Motion photo: wind moving through the trees.', place: 'Krkonoše', fileName: 'IMG_2026.HEIC' }),
      M('p-night', 'Neon rain', 'photo', 'night', 'recent', 'yesterday', { caption: 'Late walk home.', place: 'Old town', device: 'Orbit Camera, Night mode', fileName: 'IMG_2021.HEIC' }),
      M('p-dunes2', 'Dune walk', 'photo', 'dunes', 'camera', 'dec28', { live: true, motion: true, caption: 'Live + motion capture.', fileName: 'IMG_2014.HEIC' }),
      M('p-recipe', 'Recipe save', 'photo', 'desk', 'screenshots', 'dec28', { caption: 'Screenshot: winter minestrone.', fileName: 'Screenshot_2026-12-28.png' }),
      M('v-coast', 'Waves at noon', 'video', 'coast', 'camera', 'dec28', { duration: 21, sizeMB: 28.4, favourite: true, caption: 'Sound on for this one.', fileName: 'VID_0110.MP4' }),
      M('p-bloom2', 'Market flowers', 'photo', 'bloom', 'recent', 'dec24', { caption: 'Christmas market stall.', fileName: 'IMG_1998.HEIC' }),
      M('p-city2', 'Last train home', 'photo', 'city', 'camera', 'dec24', { viewOnce: true, caption: 'View once: platform lights.', fileName: 'IMG_1995.HEIC' }),
      M('p-map', 'Map screenshot', 'photo', 'city', 'screenshots', 'dec24', { caption: 'Screenshot: route to the cabin.', fileName: 'Screenshot_2026-12-24.png' }),
      M('p-coast2', 'Low tide', 'photo', 'coast', 'camera', 'dec19', { favourite: true, caption: 'Low tide reflections.', fileName: 'IMG_1972.HEIC' }),
      M('v-trail', 'Trail run', 'video', 'forest', 'recent', 'dec19', { duration: 32, sizeMB: 44.2, caption: 'Six km loop in the fog.', fileName: 'VID_0102.MP4' }),
      M('p-desk2', 'Sunday desk', 'photo', 'desk', 'screenshots', 'dec19', { caption: 'Screenshot: studio layout idea.', fileName: 'Screenshot_2026-12-19.png' }),
      M('p-night2', 'Rooftop lights', 'photo', 'night', 'camera', 'nov30', { caption: 'City bokeh from the roof.', fileName: 'IMG_1901.HEIC' }),
      M('p-portrait2', 'Studio test', 'photo', 'portrait', 'recent', 'nov30', { caption: 'Lighting test for the poster.', device: 'Orbit Camera, 50mm f/1.8', fileName: 'IMG_1888.HEIC' }),
      M('p-bloom3', 'Tulips', 'photo', 'bloom', 'camera', 'nov30', { caption: 'Kitchen table tulips.', fileName: 'IMG_1882.HEIC' }),
      M('v-garden', 'Wind in the garden', 'video', 'bloom', 'screenshots', 'nov30', { duration: 6, sizeMB: 8.9, caption: 'Saved clip for reference.', fileName: 'VID_0097.MP4' }),
      M('p-coast3', 'Quiet cove', 'photo', 'coast', 'recent', 'nov30', { caption: 'No one else on the beach.', fileName: 'IMG_1874.HEIC' }),
      D('d-pdf', 'Flight itinerary.pdf', 'pdf', 'today', { sizeMB: 2.4, pages: 3, caption: 'Lisbon to Prague, Dec 31', fileName: 'Flight itinerary.pdf' }),
      D('d-audio', 'Voice note: ideas.m4a', 'audio', 'yesterday', { sizeMB: 3.1, duration: 42, caption: 'Voice memo recorded on the train.', fileName: 'Voice note: ideas.m4a' }),
      D('d-zip', 'Design references.zip', 'archive', 'dec28', { sizeMB: 18.6, entries: 14, caption: 'Moodboard export for the winter issue.', fileName: 'Design references.zip' }),
    ];
  }

  const state = {
    view: 'gallery',
    items: [],
    album: null,
    filter: 'all',
    query: '',
    density: 'comfortable',
    selecting: false,
    selected: new Set(),
    lastPickedId: null,
    loading: false,
    dataSaver: false,
    picker: {
      step: 1, selected: [], captions: {}, ratios: {}, active: 0, albumTag: 'camera',
      quality: 'original', uploads: [], timer: null, renderedStatus: '',
    },
    camera: {
      sub: 'primer', permission: 'prompt', facing: 'back', flash: 'auto', timer: 0, grid: true,
      mode: 'photo', recording: false, paused: false, recSec: 0, countdown: 0, cdTimer: null, recTimer: null,
      captured: null, previewT: 0, previewPlaying: false, previewTimer: null, lastCaptureId: 'p-dunes', shotCount: 42,
      flashing: false, lastFacing: 'back',
    },
  };

  const getItem = (id) => state.items.find((i) => i.id === id);
  const albumItems = (id) => {
    if (id === 'videos') return state.items.filter((i) => i.type === 'video');
    if (id === 'favourites') return state.items.filter((i) => i.favourite);
    return state.items.filter((i) => i.album === id);
  };
  function mediaSrc(item, t = 0) {
    if (!item || item.type === 'doc') return '';
    if (item.type === 'video') return sceneSVG(item.id, item.scene, { video: true, t, lite: state.dataSaver });
    return sceneSVG(item.id, item.scene, { lite: state.dataSaver });
  }
  function mediaImgStyle(item) {
    if (item && item.edit && item.edit.filter) return `filter:${item.edit.filter};`;
    return '';
  }
  function visibleGalleryItems() {
    let list = state.album ? albumItems(state.album) : state.items.slice();
    if (state.filter === 'photos') list = list.filter((i) => i.type === 'photo');
    else if (state.filter === 'videos') list = list.filter((i) => i.type === 'video');
    else if (state.filter === 'live') list = list.filter((i) => i.live);
    else if (state.filter === 'motion') list = list.filter((i) => i.motion);
    else if (state.filter === 'favourites') list = list.filter((i) => i.favourite);
    const q = state.query.trim().toLowerCase();
    if (q) {
      list = list.filter((i) => [i.title, i.caption, i.place, i.fileName, albumName(i.album), i.device, i.type, i.docKind]
        .filter(Boolean).join(' ').toLowerCase().includes(q));
    }
    return list;
  }

  /* ============================================================
     4. Theme, toasts, sheets
     ============================================================ */
  const themeMeta = () => {
    const dark = document.documentElement.dataset.theme === 'dark';
    const btn = $('#themeToggle');
    if (btn) {
      btn.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
      btn.title = dark ? 'Switch to light theme' : 'Switch to dark theme';
    }
  };
  function applyTheme(theme, persist = true) {
    document.documentElement.dataset.theme = theme;
    themeMeta();
    if (persist) { try { localStorage.setItem('orbit-media-theme', theme); } catch (_) { /* ignore */ } }
  }
  function initTheme() {
    let saved = null;
    try { saved = localStorage.getItem('orbit-media-theme'); } catch (_) { /* ignore */ }
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    applyTheme(saved || (prefersDark ? 'dark' : 'light'), false);
  }

  function applyDataSaver(on, persist = true) {
    state.dataSaver = !!on;
    document.documentElement.dataset.saver = state.dataSaver ? 'on' : 'off';
    const btn = $('#saverToggle');
    if (btn) {
      btn.setAttribute('aria-pressed', String(state.dataSaver));
      const label = state.dataSaver ? 'Data saver on. Turn off' : 'Data saver off. Turn on';
      btn.setAttribute('aria-label', label);
      btn.title = state.dataSaver ? 'Data saver: on (lighter thumbnails)' : 'Data saver: off';
    }
    if (persist) { try { localStorage.setItem('orbit-media-saver', state.dataSaver ? 'on' : 'off'); } catch (_) { /* ignore */ } }
  }
  function initDataSaver() {
    let saved = null;
    try { saved = localStorage.getItem('orbit-media-saver'); } catch (_) { /* ignore */ }
    applyDataSaver(saved === 'on', false);
  }

  const toastRoot = () => $('#toasts');
  function toast(msg, { action = null, duration = 3000 } = {}) {
    const root = toastRoot();
    if (!root) return null;
    while (root.children.length >= 2) root.firstElementChild.remove();
    const el = document.createElement('div');
    el.className = 'toast';
    const span = document.createElement('span');
    span.className = 'toast-msg';
    span.textContent = msg;
    el.appendChild(span);
    let timer = null;
    const dismiss = () => {
      clearTimeout(timer);
      if (el.classList.contains('is-leaving') || !el.isConnected) return;
      el.classList.add('is-leaving');
      setTimeout(() => el.remove(), 210);
    };
    if (action) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'toast-action'; b.textContent = action.label;
      b.addEventListener('click', () => { try { action.fn && action.fn(); } finally { dismiss(); } });
      el.appendChild(b);
    }
    root.appendChild(el);
    timer = setTimeout(dismiss, duration);
    return { dismiss };
  }

  let activeSheet = null;
  function syncModalInert() {
    const app = document.querySelector('.app');
    if (app) app.inert = !!(activeSheet || lb.open);
  }

  function openSheet({ title, html, overLightbox = false, onClose = null, wide = false }) {
    if (activeSheet) activeSheet.close(null);
    const scrim = document.createElement('div');
    scrim.className = 'sheet-scrim' + (overLightbox ? ' over-lb' : '');
    scrim.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheetTitle" tabindex="-1">
      <span class="sheet-grip" aria-hidden="true"></span>
      <div class="sheet-head"><h2 id="sheetTitle">${esc(title)}</h2><button class="icon-btn" type="button" data-sheet-close aria-label="Close">${icon('x')}</button></div>
      <div class="sheet-body">${html}</div>
    </div>`;
    $('#sheetsRoot').appendChild(scrim);
    const prevFocus = document.activeElement;
    const api = {
      scrim, sheet: scrim.querySelector('.sheet'), body: scrim.querySelector('.sheet-body'), closed: false,
      close(result = null) {
        if (api.closed) return;
        api.closed = true;
        document.removeEventListener('keydown', onKey, true);
        scrim.remove();
        if (activeSheet === api) activeSheet = null;
        syncModalInert();
        try { onClose && onClose(result); } catch (err) { console.error(err); }
        if (prevFocus && document.contains(prevFocus)) { try { prevFocus.focus({ preventScroll: true }); } catch (_) { /* ignore */ } }
      },
    };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); api.close(null); return; }
      if (e.key === 'Tab') {
        const f = $$('button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])', api.sheet)
          .filter((el) => el.getClientRects().length > 0);
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (e.shiftKey && (document.activeElement === first || !api.sheet.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && (document.activeElement === last || !api.sheet.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
      }
    };
    // Listen on document so Escape and the focus trap keep working if the sheet body is re-rendered.
    document.addEventListener('keydown', onKey, true);
    scrim.addEventListener('pointerdown', (e) => { if (e.target === scrim) api.close(null); });
    scrim.addEventListener('click', (e) => { if (e.target.closest('[data-sheet-close]')) api.close(null); });
    activeSheet = api;
    syncModalInert();
    const focusTarget = api.sheet.querySelector('[autofocus], button:not([data-sheet-close])') || api.sheet;
    setTimeout(() => { try { focusTarget.focus({ preventScroll: true }); } catch (_) { /* ignore */ } }, 30);
    return api;
  }

  /* ============================================================
     5. Gallery
     ============================================================ */
  const galleryEl = () => $('#galleryGrid');

  function renderAlbums() {
    const row = $('#albumRow');
    if (!row) return;
    row.innerHTML = ALBUMS.map((a) => {
      const items = albumItems(a.id);
      const cover = items.find((i) => i.type !== 'doc');
      const active = state.album === a.id;
      const coverHTML = cover
        ? `<img src="${mediaSrc(cover)}" alt="" loading="lazy" style="${mediaImgStyle(cover)}">`
        : `<span class="album-cover-glyph">${icon(items.length ? 'file' : a.glyph)}</span>`;
      return `<button class="album-card${active ? ' is-active' : ''}" type="button" data-album="${a.id}" aria-pressed="${active}" aria-label="${esc(a.name)}, ${items.length} items">
        <span class="album-cover">${coverHTML}<span class="album-cover-count">${items.length}</span></span>
        <span class="album-name">${esc(a.name)}</span>
        <span class="album-meta">${items.length === 1 ? '1 item' : `${items.length} items`}</span>
      </button>`;
    }).join('');
    const back = $('#albumBack');
    if (back) back.hidden = !state.album;
  }

  function renderFilterChips() {
    const wrap = $('#filterChips');
    if (!wrap) return;
    wrap.innerHTML = FILTERS.map((f) => `<button class="chip" type="button" data-filter="${f.id}" aria-pressed="${state.filter === f.id}">${icon('check')}<span>${esc(f.label)}</span></button>`).join('');
  }

  function tileBadges(item) {
    let badges = '';
    if (item.type === 'video') badges += `<span class="pill">${icon('play')}${fmtDur(item.duration)}</span>`;
    if (item.live) badges += `<span class="pill">${icon('zap')}Live</span>`;
    if (item.motion) badges += `<span class="pill">${icon('motion')}Motion</span>`;
    if (item.viewOnce) badges += `<span class="pill">${icon('lock')}1×</span>`;
    if (item.favourite) badges += `<span class="pill pill-fav" aria-label="Favourite">${icon('heart')}</span>`;
    return badges;
  }

  function tileHTML(item) {
    const sel = state.selected.has(item.id);
    if (item.type === 'doc') {
      const glyph = item.docKind === 'pdf' ? 'file' : item.docKind === 'audio' ? 'music' : 'archive';
      const tag = item.docKind === 'pdf' ? 'PDF' : item.docKind === 'audio' ? 'Audio' : 'ZIP';
      const meta = item.docKind === 'pdf' ? `${item.pages} pages, ${fmtSize(item.sizeMB)}` : item.docKind === 'audio' ? `${fmtDur(item.duration)}, ${fmtSize(item.sizeMB)}` : `${item.entries} files, ${fmtSize(item.sizeMB)}`;
      return `<button class="tile tile-doc${sel ? ' is-selected' : ''}" type="button" data-id="${item.id}" aria-pressed="${state.selecting ? sel : 'false'}" aria-label="${esc(item.title)}, ${tag}, ${esc(meta)}${sel ? ', selected' : ''}">
        <span class="tile-check">${icon('check')}</span>
        <span class="doc-tag">${tag}</span>
        <span class="doc-glyph">${icon(glyph)}</span>
        <span class="doc-info"><span class="doc-name">${esc(item.title)}</span><span class="doc-meta">${esc(meta)}, ${esc(item.dateShort)}</span></span>
        <span class="tile-badges">${item.favourite ? `<span class="pill pill-fav">${icon('heart')}</span>` : ''}</span>
      </button>`;
    }
    const viewed = item.viewOnce && item.consumed;
    const labelBits = [item.title, item.type === 'video' ? `video ${fmtDur(item.duration)}` : 'photo', item.dateLong];
    if (item.live) labelBits.push('Live');
    if (item.motion) labelBits.push('Motion');
    if (item.viewOnce) labelBits.push(item.consumed ? 'view once, already viewed' : 'view once');
    if (sel) labelBits.push('selected');
    return `<button class="tile${sel ? ' is-selected' : ''}${viewed ? ' is-viewed' : ''}" type="button" data-id="${item.id}" aria-pressed="${state.selecting ? sel : 'false'}" aria-label="${esc(labelBits.join(', '))}">
      <img class="tile-img" src="${mediaSrc(item)}" alt="" loading="lazy" draggable="false" style="${mediaImgStyle(item)}">
      <span class="tile-shade"></span>
      <span class="tile-check">${icon('check')}</span>
      <span class="tile-badges">${tileBadges(item)}</span>
      ${viewed ? `<span class="tile-viewed-flag">${icon('lock')}<span>Viewed</span></span>` : ''}
      <span class="tile-foot"><span class="tile-date">${esc(item.dateShort)}</span><span class="tile-flag">${item.live ? 'Live' : item.motion ? 'Motion' : ''}</span></span>
    </button>`;
  }

  function renderEmptyState() {
    const empty = $('#galleryEmpty');
    const grid = galleryEl();
    const list = visibleGalleryItems();
    if (state.loading || list.length) { empty.hidden = true; grid.hidden = false; return list.length > 0; }
    grid.hidden = true;
    empty.hidden = false;
    const title = $('#emptyTitle'), body = $('#emptyBody'), actions = $('#emptyActions');
    if (state.query.trim()) {
      title.textContent = `No matches for “${state.query.trim()}”`;
      body.textContent = 'Try a different name, place, album or file type.';
      actions.innerHTML = `<button class="btn btn-primary" type="button" data-empty-act="clear-search">Clear search</button>`;
    } else if (state.album && state.filter === 'all') {
      title.textContent = `${albumName(state.album)} is empty`;
      body.textContent = 'Photos, videos or files you move here will show up in this album.';
      actions.innerHTML = `<button class="btn btn-primary" type="button" data-empty-act="open-camera">${icon('camera')}<span>Open camera</span></button><button class="btn btn-secondary" type="button" data-empty-act="all-albums">All albums</button>`;
    } else {
      const fname = (FILTERS.find((f) => f.id === state.filter) || { label: 'items' }).label.toLowerCase();
      title.textContent = `No ${fname} here`;
      body.textContent = `Nothing in ${state.album ? albumName(state.album) : 'your gallery'} matches this filter right now.`;
      actions.innerHTML = `<button class="btn btn-primary" type="button" data-empty-act="clear-filters">Clear filters</button>${state.album ? '<button class="btn btn-secondary" type="button" data-empty-act="all-albums">All albums</button>' : ''}`;
    }
    return false;
  }

  function renderSelectionBar() {
    const bar = $('#selectionBar');
    const toggle = $('#gallerySelectToggle');
    if (!bar || !toggle) return;
    bar.hidden = !state.selecting;
    toggle.innerHTML = state.selecting ? `${icon('check')}<span>Done</span>` : `${icon('select-all')}<span>Select</span>`;
    toggle.setAttribute('aria-pressed', String(state.selecting));
    if (!state.selecting) return;
    const ids = visibleGalleryItems().filter((i) => state.selected.has(i.id));
    $('#selectedCount').textContent = String(ids.length);
    $('#selectedLabel').textContent = ids.length === 1 ? 'item selected' : 'items selected';
    const preview = $('#selectedPreview');
    preview.hidden = ids.length === 0;
    preview.innerHTML = ids.slice(0, 24).map((it) => (it.type === 'doc'
      ? `<span class="sel-doc" aria-hidden="true">${icon(it.docKind === 'pdf' ? 'file' : it.docKind === 'audio' ? 'music' : 'archive')}</span>`
      : `<img src="${mediaSrc(it)}" alt="" style="${mediaImgStyle(it)}">`)).join('');
    $$('[data-bulk]', bar).forEach((b) => { b.disabled = ids.length === 0; });
    const allBtn = $('#selectAllBtn');
    const visibleIds = visibleGalleryItems().map((i) => i.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => state.selected.has(id));
    if (allBtn) {
      allBtn.textContent = allSelected ? 'Deselect all' : 'Select all';
      allBtn.disabled = visibleIds.length === 0;
    }
  }

  function renderGallery() {
    const grid = galleryEl();
    if (!grid) return;
    const total = state.items.length;
    const usedMB = state.items.reduce((s, i) => s + (i.sizeMB || 0), 0);
    $('#gallerySub').textContent = `${total} ${total === 1 ? 'item' : 'items'}, ${fmtSize(usedMB)} used`;
    const search = $('#gallerySearch');
    if (search.value !== state.query) search.value = state.query;
    $('#gallerySearchClear').hidden = !state.query;
    renderAlbums();
    renderFilterChips();
    grid.dataset.density = state.density;
    const densBtn = $('#densityToggle');
    const densIcon = state.density === 'compact' ? 'grid-dense' : state.density === 'large' ? 'grid-large' : 'grid';
    densBtn.innerHTML = icon(densIcon);
    densBtn.title = `Grid density: ${state.density}`;
    grid.classList.toggle('is-selecting', state.selecting);
    const skel = $('#gallerySkeleton');
    const crumb = $('#galleryCrumb');
    if (state.loading) {
      $('#selectionBar').hidden = true;
      $('#galleryEmpty').hidden = true;
      crumb.hidden = true;
      grid.hidden = true;
      skel.hidden = false;
      if (!skel.children.length) {
        skel.innerHTML = Array.from({ length: 15 }, () => '<div class="sk-tile"></div>').join('');
      }
      return;
    }
    skel.hidden = true;
    renderSelectionBar();
    crumb.hidden = !state.album;
    crumb.innerHTML = state.album ? `${icon('folder')}<span>Album</span><strong>${esc(albumName(state.album))}</strong>` : '';
    if (!renderEmptyState()) return;
    const list = visibleGalleryItems();
    const groups = new Map();
    list.forEach((it) => {
      if (!groups.has(it.dateLabel)) groups.set(it.dateLabel, []);
      groups.get(it.dateLabel).push(it);
    });
    let html = '';
    groups.forEach((items, label) => {
      html += `<div class="date-head" role="presentation"><span>${esc(label)}</span><span class="date-count">${items.length}</span></div>`;
      html += items.map(tileHTML).join('');
    });
    grid.innerHTML = html;
    if (state.selecting) renderSelectionBar();
  }

  function setSelecting(on) {
    state.selecting = on;
    if (!on) { state.selected.clear(); state.lastPickedId = null; }
    renderGallery();
  }

  function selectableVisibleIds() { return visibleGalleryItems().map((i) => i.id); }
  function selectRange(fromId, toId, mode) {
    const ids = selectableVisibleIds();
    const a = ids.indexOf(fromId), b = ids.indexOf(toId);
    if (a < 0 || b < 0) return;
    const [lo, hi] = a <= b ? [a, b] : [b, a];
    for (let i = lo; i <= hi; i++) {
      if (mode === 'remove') state.selected.delete(ids[i]); else state.selected.add(ids[i]);
    }
  }

  function selectedIds() {
    const order = visibleGalleryItems().map((i) => i.id);
    return order.filter((id) => state.selected.has(id));
  }

  function galleryTileClick(id, e) {
    if (!state.selecting) {
      const ids = selectableVisibleIds();
      openLightbox(ids, Math.max(0, ids.indexOf(id)));
      return;
    }
    if (e.shiftKey && state.lastPickedId) {
      const mode = state.selected.has(id) && !state.selected.has(state.lastPickedId) ? 'add' : (state.selected.has(state.lastPickedId) ? 'add' : 'add');
      selectRange(state.lastPickedId, id, mode);
    } else {
      if (state.selected.has(id)) state.selected.delete(id); else state.selected.add(id);
      state.lastPickedId = id;
      vibrate(6);
    }
    renderGallery();
  }

  /* Gallery selection drag (mouse/pen): drag across tiles to select a range */
  let galleryDrag = null, gallerySuppressClick = false;
  function initGalleryDrag() {
    const grid = galleryEl();
    grid.addEventListener('pointerdown', (e) => {
      if (!state.selecting || e.button !== 0 || e.pointerType === 'touch') return;
      const tile = e.target.closest('.tile');
      if (!tile) return;
      galleryDrag = {
        anchor: tile.dataset.id, base: new Set(state.selected), mode: state.selected.has(tile.dataset.id) ? 'remove' : 'add',
        moved: false, lastId: tile.dataset.id,
      };
    });
    grid.addEventListener('pointerover', (e) => {
      if (!galleryDrag || e.buttons === 0) return;
      const tile = e.target.closest('.tile');
      if (!tile || tile.dataset.id === galleryDrag.lastId) return;
      galleryDrag.moved = true;
      galleryDrag.lastId = tile.dataset.id;
      const ids = selectableVisibleIds();
      const a = ids.indexOf(galleryDrag.anchor), b = ids.indexOf(tile.dataset.id);
      if (a < 0 || b < 0) return;
      const [lo, hi] = a <= b ? [a, b] : [b, a];
      state.selected = new Set(galleryDrag.base);
      for (let i = lo; i <= hi; i++) { if (galleryDrag.mode === 'add') state.selected.add(ids[i]); else state.selected.delete(ids[i]); }
      renderGallery();
    });
    window.addEventListener('pointerup', () => {
      if (!galleryDrag) return;
      if (galleryDrag.moved) { gallerySuppressClick = true; setTimeout(() => { gallerySuppressClick = false; }, 60); }
      galleryDrag = null;
    });
  }

  function renderSelectionRefresh() {
    renderGallery();
    renderViewerHome();
  }

  /* ============================================================
     6. Sheets used by gallery & lightbox
     ============================================================ */
  function copyText(text) {
    let ok = false;
    try { if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).catch(() => {}); ok = true; } } catch (_) { /* ignore */ }
    return ok;
  }
  function shareLink(item) { return `https://orbit.example/m/${item.id}`; }

  function openMoveSheet(ids) {
    if (!ids.length) return;
    const targets = [
      { id: 'camera', sub: 'Camera roll' }, { id: 'recent', sub: 'Recent uploads' },
      { id: 'screenshots', sub: 'Screenshots & saves' }, { id: 'downloads', sub: 'Files & downloads' },
    ];
    const html = `<p class="sheet-copy">Move ${ids.length} ${ids.length === 1 ? 'item' : 'items'} to another album.</p>
      <div class="sheet-list">${targets.map((t) => `<button class="sheet-row" type="button" data-move="${t.id}">
        <span class="row-glyph">${icon(ALBUMS.find((a) => a.id === t.id).glyph)}</span>
        <span class="row-main"><span class="row-title">${esc(albumName(t.id))}</span><span class="row-sub">${esc(t.sub)}</span></span>
        ${icon('chevron-right')}
      </button>`).join('')}</div>`;
    const sheet = openSheet({ title: 'Move to album', html });
    sheet.body.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-move]');
      if (!btn) return;
      const target = btn.dataset.move;
      const changes = [];
      ids.forEach((id) => { const it = getItem(id); if (it) { changes.push({ id, album: it.album }); it.album = target; } });
      sheet.close();
      state.selecting = false; state.selected.clear();
      renderGallery();
      toast(`Moved ${ids.length} ${ids.length === 1 ? 'item' : 'items'} to ${albumName(target)}`, {
        action: { label: 'Undo', fn: () => { changes.forEach((c) => { const it = getItem(c.id); if (it) it.album = c.album; }); renderGallery(); toast(`Moved ${ids.length === 1 ? 'item' : ids.length + ' items'} back to ${albumName(changes[0].album)}`); } },
      });
    });
  }

  function openShareSheet(ids, { overLightbox = false } = {}) {
    const list = ids.map(getItem).filter(Boolean);
    if (!list.length) return;
    const html = `<p class="sheet-copy">Share ${list.length === 1 ? `“${esc(list[0].title)}”` : `${list.length} items`}.</p>
      <div class="sheet-list">
        <button class="sheet-row" type="button" data-share="copy"><span class="row-glyph">${icon('link')}</span><span class="row-main"><span class="row-title">Copy link</span><span class="row-sub">${list.length === 1 ? esc(shareLink(list[0])) : 'One link for this selection'}</span></span></button>
        <button class="sheet-row" type="button" data-share="chat"><span class="row-glyph">${icon('send')}</span><span class="row-main"><span class="row-title">Share to chat</span><span class="row-sub">Send in Orbit messages</span></span></button>
        <button class="sheet-row" type="button" data-share="post"><span class="row-glyph">${icon('plus')}</span><span class="row-main"><span class="row-title">Add to post</span><span class="row-sub">Open the multi-photo picker</span></span></button>
        <button class="sheet-row" type="button" data-share="files"><span class="row-glyph">${icon('download')}</span><span class="row-main"><span class="row-title">Save to Files</span><span class="row-sub">${list.length === 1 ? esc(list[0].fileName) : `${list.length} files`}</span></span></button>
      </div>`;
    const sheet = openSheet({ title: 'Share', html, overLightbox });
    sheet.body.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-share]');
      if (!btn) return;
      const action = btn.dataset.share;
      sheet.close();
      if (action === 'copy') { copyText(shareLink(list[0])); toast(list.length === 1 ? 'Link copied' : `Link to selection copied (${list.length} items)`); }
      else if (action === 'chat') toast(`Shared ${list.length === 1 ? '1 item' : `${list.length} items`} to chat (demo)`);
      else if (action === 'post') {
        const mediaIds = list.filter((i) => i.type !== 'doc').map((i) => i.id);
        if (!mediaIds.length) { toast('Only photos and videos can be added to a post'); return; }
        startPickerWith(mediaIds);
      } else toast(list.length === 1 ? `Saved ${list[0].fileName} to Files (demo)` : `Saved ${list.length} files to Files (demo)`);
    });
  }

  function openExportSheet(ids) {
    if (!ids.length) return;
    const list = ids.map(getItem).filter(Boolean);
    const media = list.filter((i) => i.type !== 'doc');
    const baseMB = list.reduce((s, i) => s + (i.sizeMB || 1), 0);
    const options = [
      { id: 'original', title: 'Original quality', sub: `Full resolution, about ${fmtSize(baseMB)}` },
      { id: '1080p', title: '1080p', sub: `Downscaled for sharing, about ${fmtSize(baseMB * 0.6)}` },
      { id: '720p', title: '720p', sub: `Smallest files, about ${fmtSize(baseMB * 0.3)}` },
    ];
    let quality = 'original';
    const html = `<p class="sheet-copy">Export ${list.length} ${list.length === 1 ? 'item' : 'items'} as ${media.length === list.length ? 'photos and videos' : 'files'}.</p>
      <div class="sheet-quality" role="radiogroup" aria-label="Export quality">
        ${options.map((o, i) => `<button class="sheet-row${i === 0 ? ' is-selected' : ''}" type="button" role="radio" aria-checked="${i === 0}" data-export-q="${o.id}"><span class="row-main"><span class="row-title">${esc(o.title)}</span><span class="row-sub">${esc(o.sub)}</span></span><span class="row-check">${icon('check')}</span></button>`).join('')}
      </div>
      <div class="sheet-actions"><button class="btn btn-secondary" type="button" data-sheet-close>Cancel</button><button class="btn btn-primary" type="button" id="exportGo">${icon('download')}<span>Export</span></button></div>`;
    const sheet = openSheet({ title: 'Export', html });
    sheet.body.addEventListener('click', (e) => {
      const q = e.target.closest('[data-export-q]');
      if (q) {
        quality = q.dataset.exportQ;
        $$('[data-export-q]', sheet.body).forEach((b) => { const on = b === q; b.classList.toggle('is-selected', on); b.setAttribute('aria-checked', String(on)); });
        return;
      }
      if (e.target.closest('#exportGo')) startExport();
    });
    let timer = null;
    function startExport() {
      const pct0 = quality === 'original' ? 1 : quality === '1080p' ? 0.6 : 0.3;
      sheet.body.innerHTML = `<div class="sheet-progress-wrap">
          <p class="sheet-copy" id="exportLabel">Exporting ${list.length} ${list.length === 1 ? 'item' : 'items'}…</p>
          <div class="progress" role="progressbar" aria-label="Export progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" id="exportBarWrap"><span id="exportBar"></span></div>
          <div class="field-foot"><span id="exportPct">0%</span><span>about ${fmtSize(baseMB * pct0)}</span></div>
        </div>
        <div class="sheet-actions"><button class="btn btn-secondary" type="button" id="exportCancel">Cancel</button></div>`;
      let p = 0;
      const bar = () => sheet.body.querySelector('#exportBar');
      timer = setInterval(() => {
        p = Math.min(100, p + 9 + Math.random() * 12);
        const b = bar(); if (!b) return;
        b.style.width = `${p}%`;
        const wrap = sheet.body.querySelector('#exportBarWrap'); if (wrap) wrap.setAttribute('aria-valuenow', String(Math.round(p)));
        const lbl = sheet.body.querySelector('#exportPct'); if (lbl) lbl.textContent = `${Math.round(p)}%`;
        if (p >= 100) {
          clearInterval(timer); timer = null;
          sheet.body.innerHTML = `<div class="success-card" style="margin-top:0;padding:18px 12px">
              <span class="success-art">${icon('check')}</span>
              <h2 class="title-sm">Export ready</h2>
              <p class="empty-body">${list.length} ${list.length === 1 ? 'file' : 'files'}, ${esc(options.find((o) => o.id === quality).title)}, ${fmtSize(baseMB * pct0)}</p>
              <div class="empty-actions"><button class="btn btn-primary" type="button" id="exportDone">Done</button></div>
            </div>`;
          sheet.body.querySelector('#exportDone').addEventListener('click', () => sheet.close());
          try { sheet.body.querySelector('#exportDone').focus({ preventScroll: true }); } catch (_) { /* ignore */ }
          toast(`Exported ${list.length} ${list.length === 1 ? 'item' : 'items'} (demo)`);
        }
      }, 180);
      sheet.body.querySelector('#exportCancel').addEventListener('click', () => { clearInterval(timer); timer = null; toast('Export cancelled'); sheet.close(); });
    }
    const prevClose = sheet.close.bind(sheet);
    sheet.close = (r) => { if (timer) { clearInterval(timer); timer = null; } prevClose(r); };
  }

  function deleteItemsByIds(ids) {
    const set = new Set(ids);
    const removed = [];
    state.items.forEach((it, index) => { if (set.has(it.id)) removed.push({ item: it, index }); });
    state.items = state.items.filter((it) => !set.has(it.id));
    ids.forEach((id) => state.selected.delete(id));
    state.picker.selected = state.picker.selected.filter((id) => !set.has(id));
    if (state.camera.lastCaptureId && set.has(state.camera.lastCaptureId)) state.camera.lastCaptureId = (state.items.find((i) => i.album === 'camera' && i.type !== 'doc') || {}).id || null;
    return removed;
  }
  function restoreRemoved(removed) {
    removed.slice().sort((a, b) => a.index - b.index).forEach(({ item, index }) => {
      state.items.splice(Math.min(index, state.items.length), 0, item);
    });
  }
  function openDeleteSheet(ids, { overLightbox = false, onDeleted = null } = {}) {
    if (!ids.length) return;
    const html = `<p class="sheet-copy">${ids.length === 1 ? 'This item' : `These ${ids.length} items`} will be removed from your gallery. You can undo right after.</p>
      <div class="sheet-actions"><button class="btn btn-secondary" type="button" data-sheet-close>Cancel</button><button class="btn btn-danger-solid" type="button" id="deleteConfirm">${icon('trash')}<span>Delete ${ids.length === 1 ? 'item' : `${ids.length} items`}</span></button></div>`;
    const sheet = openSheet({ title: `Delete ${ids.length === 1 ? 'item' : `${ids.length} items`}?`, html, overLightbox });
    sheet.body.querySelector('#deleteConfirm').addEventListener('click', () => {
      sheet.close();
      const removed = deleteItemsByIds(ids);
      if (onDeleted) onDeleted();
      renderGallery();
      renderViewerHome();
      renderPickerIfIdle();
      toast(`Deleted ${removed.length} ${removed.length === 1 ? 'item' : 'items'}`, {
        duration: 5000,
        action: { label: 'Undo', fn: () => { restoreRemoved(removed); if (state.view === 'gallery') renderGallery(); else renderCurrentView(); renderViewerHome(); } },
      });
    });
  }
  function renderPickerIfIdle() {
    if (state.view === 'picker' && state.picker.step !== 3) renderPicker();
  }

  /* ============================================================
     7. Picker (Add to post)
     ============================================================ */
  const PICK_LIMIT = 10;
  const PICK_ALBUM_TAGS = ['camera', 'recent', 'screenshots', 'favourites'];
  const QUALITY_FACTOR = { original: 1, high: 0.65, saver: 0.3 };
  const QUALITY_LABEL = { original: 'Original', high: 'High', saver: 'Data saver' };
  let pickerSortable = null, arrangeSortable = null;

  const pickerMedia = () => state.items.filter((i) => i.type !== 'doc' && !i.consumed);

  function startPickerWith(ids) {
    const pk = state.picker;
    const allowed = ids.filter((id) => { const it = getItem(id); return it && it.type !== 'doc'; }).slice(0, PICK_LIMIT);
    if (allowed.length) {
      const existing = pk.selected.filter((id) => !allowed.includes(id));
      pk.selected = allowed.concat(existing.filter((id) => getItem(id) && getItem(id).type !== 'doc')).slice(0, PICK_LIMIT);
    }
    pk.step = 1; pk.active = 0; pk.uploads = [];
    setView('picker');
  }

  function pickerReset() {
    const pk = state.picker;
    if (pk.timer) { clearInterval(pk.timer); pk.timer = null; }
    pk.step = 1; pk.selected = []; pk.captions = {}; pk.ratios = {}; pk.active = 0;
    pk.albumTag = 'camera'; pk.quality = 'original'; pk.uploads = []; pk.renderedStatus = '';
  }

  function syncPickerOrderFromTrack(track) {
    const ids = $$('.strip-item', track).map((el) => el.dataset.id).filter((id) => getItem(id));
    const pk = state.picker;
    if (ids.length === pk.selected.length) {
      pk.selected = ids;
      if (pk.step === 2) {
        const activeId = pk._activeId;
        const idx = pk.selected.indexOf(activeId);
        if (idx >= 0) pk.active = idx;
        renderPickerStep2();
      } else {
        renderPickerStep1();
      }
    }
  }

  function initPickerSortables() {
    if (!window.Sortable) return;
    const opts = {
      animation: 180, ghostClass: 'sortable-ghost', chosenClass: 'sortable-chosen', dragClass: 'sortable-drag',
      delay: 110, delayOnTouchOnly: true, touchStartThreshold: 5, filter: '.strip-remove', preventOnFilter: false,
      onEnd: (evt) => syncPickerOrderFromTrack(evt.to),
    };
    const t1 = $('#pickerTrack'), t2 = $('#arrangeTrack');
    if (t1) pickerSortable = window.Sortable.create(t1, opts);
    if (t2) arrangeSortable = window.Sortable.create(t2, opts);
  }

  function renderPicker() {
    const pk = state.picker;
    $$('#pickerStepper .step').forEach((li) => {
      const s = Number(li.dataset.step);
      li.classList.toggle('is-active', s === pk.step);
      li.classList.toggle('is-done', s < pk.step);
      if (s === pk.step) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    });
    $('#pickerStep1').hidden = pk.step !== 1;
    $('#pickerStep2').hidden = pk.step !== 2;
    $('#pickerStep3').hidden = pk.step !== 3;
    if (pk.step === 1) renderPickerStep1();
    else if (pk.step === 2) renderPickerStep2();
    else renderPickerStep3();
  }

  function stripItemHTML(id, idx, showCaption) {
    const it = getItem(id);
    if (!it) return '';
    const cap = showCaption && state.picker.captions[id] && state.picker.captions[id].trim();
    return `<div class="strip-item" data-id="${id}">
      <button class="strip-open" type="button" data-strip-open="${id}" aria-label="${esc(it.title)}, position ${idx + 1} of ${state.picker.selected.length}. Arrow keys move it, Delete removes it.">
        <img src="${mediaSrc(it)}" alt="" draggable="false" style="${mediaImgStyle(it)}">
        <span class="strip-index">${idx + 1}</span>
        ${cap ? `<span class="strip-caption-dot" aria-hidden="true">${icon('text')}</span>` : ''}
      </button>
      <button class="strip-remove" type="button" data-remove="${id}" aria-label="Remove ${esc(it.title)}">${icon('x')}</button>
    </div>`;
  }

  function renderPickerStep1() {
    const pk = state.picker;
    pk.selected = pk.selected.filter((id) => getItem(id));
    const media = pickerMedia();
    const grid = $('#pickerGrid');
    grid.innerHTML = media.map((it) => {
      const idx = pk.selected.indexOf(it.id);
      const sel = idx >= 0;
      const locked = !sel && pk.selected.length >= PICK_LIMIT;
      return `<button class="pick-tile${sel ? ' is-selected' : ''}${locked ? ' is-locked' : ''}" type="button" data-pick="${it.id}" aria-pressed="${sel}" aria-label="${esc(it.title)}${sel ? `, selected, position ${idx + 1}` : locked ? ', limit reached' : ''}">
        <img src="${mediaSrc(it)}" alt="" loading="lazy" draggable="false" style="${mediaImgStyle(it)}">
        <span class="pick-order">${sel ? idx + 1 : ''}</span>
        ${it.type === 'video' ? `<span class="pill">${icon('play')}${fmtDur(it.duration)}</span>` : ''}
      </button>`;
    }).join('');
    $('#pickerCounter').textContent = `${pk.selected.length} of ${PICK_LIMIT} selected`;
    $('#pickerClear').hidden = pk.selected.length === 0;
    $('#stripCount').textContent = String(pk.selected.length);
    const track = $('#pickerTrack');
    track.innerHTML = pk.selected.map((id, i) => stripItemHTML(id, i, false)).join('');
    track.hidden = pk.selected.length === 0;
    $('#stripEmpty').hidden = pk.selected.length > 0;
    const next = $('#pickerNext');
    next.disabled = pk.selected.length === 0;
    next.innerHTML = `<span>${pk.selected.length ? `Next (${pk.selected.length})` : 'Next'}</span>${icon('chevron-right')}`;
  }

  function renderPickerStep2() {
    const pk = state.picker;
    pk.selected = pk.selected.filter((id) => getItem(id));
    if (!pk.selected.length) { pk.step = 1; renderPicker(); return; }
    pk.active = clamp(pk.active, 0, pk.selected.length - 1);
    const activeId = pk.selected[pk.active];
    pk._activeId = activeId;
    const item = getItem(activeId);
    const img = $('#pickerPreviewImg');
    img.src = mediaSrc(item);
    img.style.cssText = mediaImgStyle(item);
    img.alt = `Preview of ${item.title}`;
    const ratio = pk.ratios[activeId] || 'auto';
    $('#pickerCropStage').dataset.ratio = ratio === 'auto' ? '4:5' : ratio;
    $('#pickerPreviewBadge').textContent = `${pk.active + 1} / ${pk.selected.length}`;
    $('#pickerPreviewMeta').textContent = item.type === 'video' ? `Video, ${fmtDur(item.duration)}` : 'Photo';
    const cap = pk.captions[activeId] || '';
    $('#pickerPreviewCaption').textContent = cap;
    $('#pickerRatios').hidden = false;
    $('#pickerRatioChips').innerHTML = ['auto', '1:1', '4:5', '16:9'].map((r) => `<button class="chip" type="button" data-pratio="${r}" aria-pressed="${ratio === r}">${icon('check')}<span>${r === 'auto' ? 'Auto' : r}</span></button>`).join('');
    $('#arrangeTrack').innerHTML = pk.selected.map((id, i) => stripItemHTML(id, i, true)).join('');
    const ta = $('#pickerCaption');
    ta.value = cap;
    $('#pickerCaptionCount').textContent = `${cap.length}/180`;
    $('#pickerAlbumChips').innerHTML = PICK_ALBUM_TAGS.map((a) => `<button class="chip" type="button" data-palbum="${a}" aria-pressed="${pk.albumTag === a}">${icon('check')}<span>${esc(albumName(a))}</span></button>`).join('');
    $$('#pickerQuality button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.quality === pk.quality)));
    updateQualityHint();
    $('#pickerUploadLabel').textContent = `Upload ${pk.selected.length} ${pk.selected.length === 1 ? 'item' : 'items'}`;
  }

  function pickerEstimateMB() {
    const pk = state.picker;
    const base = pk.selected.reduce((s, id) => { const it = getItem(id); return s + (it ? it.sizeMB || 3 : 0); }, 0) || 8;
    return base * QUALITY_FACTOR[pk.quality];
  }
  function updateQualityHint() {
    const pk = state.picker;
    $('#qualityHint').textContent = `${QUALITY_LABEL[pk.quality]} quality, about ${fmtSize(pickerEstimateMB())}`;
  }

  function togglePick(id) {
    const pk = state.picker;
    const i = pk.selected.indexOf(id);
    if (i >= 0) {
      pk.selected.splice(i, 1);
      delete pk.captions[id]; delete pk.ratios[id];
      vibrate(6);
      renderPickerStep1();
      return;
    }
    if (pk.selected.length >= PICK_LIMIT) {
      const tile = $(`#pickerGrid [data-pick="${id}"]`);
      if (tile) { tile.classList.remove('shake'); void tile.offsetWidth; tile.classList.add('shake'); }
      toast(`You can add up to ${PICK_LIMIT} items`);
      vibrate(14);
      return;
    }
    pk.selected.push(id);
    vibrate(6);
    renderPickerStep1();
    const track = $('#pickerTrack');
    if (track) track.scrollLeft = track.scrollWidth;
  }

  function pickerRemove(id) {
    const pk = state.picker;
    pk.selected = pk.selected.filter((x) => x !== id);
    delete pk.captions[id]; delete pk.ratios[id];
    if (pk.step === 2) { pk.active = clamp(pk.active, 0, Math.max(0, pk.selected.length - 1)); if (!pk.selected.length) { pk.step = 1; renderPicker(); } else renderPickerStep2(); }
    else renderPickerStep1();
  }

  function moveStripItem(trackSel, id, dir) {
    const pk = state.picker;
    const idx = pk.selected.indexOf(id);
    const to = idx + dir;
    if (idx < 0 || to < 0 || to >= pk.selected.length) return;
    [pk.selected[idx], pk.selected[to]] = [pk.selected[to], pk.selected[idx]];
    if (pk.step === 2) pk._activeId = pk._activeId || id;
    if (pk.step === 2) renderPickerStep2(); else renderPickerStep1();
    requestAnimationFrame(() => {
      const el = $(`${trackSel} [data-id="${id}"]`);
      if (el) { el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
    });
  }

  function initPickerEvents() {
    const pk = () => state.picker;
    $('#pickerGrid').addEventListener('click', (e) => {
      const tile = e.target.closest('[data-pick]');
      if (tile) togglePick(tile.dataset.pick);
    });
    const stripClick = (e) => {
      const rm = e.target.closest('[data-remove]');
      if (rm) { e.stopPropagation(); e.preventDefault(); pickerRemove(rm.dataset.remove); return; }
      const item = e.target.closest('.strip-item');
      if (item && pk().step === 2) { const i = pk().selected.indexOf(item.dataset.id); if (i >= 0) { pk().active = i; renderPickerStep2(); } }
    };
    const stripKey = (e) => {
      const item = e.target.closest('.strip-item');
      if (!item) return;
      const id = item.dataset.id;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault(); moveStripItem(e.currentTarget.id === 'arrangeTrack' ? '#arrangeTrack' : '#pickerTrack', id, e.key === 'ArrowLeft' ? -1 : 1);
      } else if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); pickerRemove(id); }
    };
    const track1 = $('#pickerTrack'), track2 = $('#arrangeTrack');
    track1.addEventListener('click', stripClick); track1.addEventListener('keydown', stripKey);
    track2.addEventListener('click', stripClick); track2.addEventListener('keydown', stripKey);
    $('#pickerClear').addEventListener('click', () => { pk().selected = []; pk().captions = {}; pk().ratios = {}; renderPickerStep1(); });
    $('#pickerAddMore').addEventListener('click', () => {
      if (pk().selected.length >= PICK_LIMIT) { toast(`Limit reached. Remove an item to add another.`); return; }
      const grid = $('#pickerGrid');
      grid.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
      const first = grid.querySelector('.pick-tile:not(.is-selected)');
      if (first) setTimeout(() => first.focus({ preventScroll: true }), 240);
    });
    $('#pickerExit').addEventListener('click', () => { setView('gallery'); });
    $('#pickerBackToGallery').addEventListener('click', () => { setView('gallery'); });
    $('#pickerNext').addEventListener('click', () => {
      if (!pk().selected.length) return;
      pk().step = 2; pk().active = 0; pk()._activeId = pk().selected[0];
      renderPicker();
      window.scrollTo(0, 0);
    });
    $('#pickerRatios').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-pratio]');
      if (!chip || !pk().selected.length) return;
      const id = pk().selected[pk().active];
      pk().ratios[id] = chip.dataset.pratio;
      renderPickerStep2();
    });
    $('#pickerCaption').addEventListener('input', (e) => {
      const p = pk(); if (!p.selected.length) return;
      const id = p.selected[p.active];
      const val = e.target.value.slice(0, 180);
      if (val) p.captions[id] = val; else delete p.captions[id];
      $('#pickerCaptionCount').textContent = `${val.length}/180`;
      $('#pickerPreviewCaption').textContent = val;
      const arrItem = $(`#arrangeTrack [data-id="${id}"]`);
      if (arrItem) {
        const dot = arrItem.querySelector('.strip-caption-dot');
        if (val.trim() && !dot) arrItem.insertAdjacentHTML('beforeend', `<span class="strip-caption-dot" aria-hidden="true">${icon('text')}</span>`);
        else if (!val.trim() && dot) dot.remove();
      }
    });
    $('#pickerAlbumChips').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-palbum]');
      if (!chip) return;
      pk().albumTag = chip.dataset.palbum;
      $$('#pickerAlbumChips [data-palbum]').forEach((c) => c.setAttribute('aria-pressed', String(c === chip)));
    });
    $('#pickerQuality').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-quality]');
      if (!btn) return;
      pk().quality = btn.dataset.quality;
      $$('#pickerQuality button').forEach((b) => b.setAttribute('aria-checked', String(b === btn)));
      updateQualityHint();
    });
    $('#pickerBack1').addEventListener('click', () => { pk().step = 1; renderPicker(); window.scrollTo(0, 0); });
    $('#pickerUpload').addEventListener('click', () => {
      if (!pk().selected.length) { pk().step = 1; renderPicker(); return; }
      startUploads();
    });
    $('#uploadBack').addEventListener('click', () => {
      const p = pk();
      if (p.timer) { clearInterval(p.timer); p.timer = null; }
      p.step = 2; p.uploads = []; renderPicker(); window.scrollTo(0, 0);
      toast('Uploads paused. Adjust and upload again.');
    });
    $('#uploadCancelAll').addEventListener('click', () => {
      const p = pk();
      p.uploads.forEach((u) => { if (u.status === 'uploading') u.status = 'cancelled'; });
      updateUploadProgressDom(true);
      toast('Uploads cancelled');
    });
    $('#uploadSharePost').addEventListener('click', () => {
      toast('Posted to your feed with ' + pk().selected.length + ' items (demo)');
      pickerReset(); setView('gallery');
    });
    $('#uploadDone').addEventListener('click', () => { pickerReset(); setView('gallery'); });
    $('#uploadList').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-up-act]');
      if (!btn) return;
      const idx = Number(btn.dataset.idx);
      const p = pk(); const u = p.uploads[idx];
      if (!u) return;
      const act = btn.dataset.upAct;
      if (act === 'cancel') { u.status = 'cancelled'; updateUploadProgressDom(true); vibrate(8); }
      else if (act === 'retry') { u.status = 'uploading'; u.attempt += 1; u.failAt = 0; ensureUploadTimer(); updateUploadProgressDom(true); }
      else if (act === 'remove') {
        p.uploads.splice(idx, 1);
        if (!p.uploads.length) { p.step = 2; renderPicker(); toast('Removed from upload'); return; }
        updateUploadProgressDom(true);
        maybeFinishUploads();
      }
    });
  }

  function startUploads() {
    const pk = state.picker;
    if (pk.timer) { clearInterval(pk.timer); pk.timer = null; }
    pk.step = 3;
    pk.uploads = pk.selected.map((id, i) => {
      const it = getItem(id); if (!it) return null;
      const q = QUALITY_FACTOR[pk.quality];
      return {
        id, item: it, caption: pk.captions[id] || '', ratio: pk.ratios[id] || 'auto',
        progress: 0, status: 'uploading', attempt: 0, failAt: i === 1 || (pk.selected.length === 1 && i === 0) ? 58 : 0,
        sizeMB: Math.max(0.4, (it.sizeMB || 3) * q),
      };
    }).filter(Boolean);
    pk.renderedStatus = '';
    renderPicker();
    window.scrollTo(0, 0);
    ensureUploadTimer();
  }

  function ensureUploadTimer() {
    const pk = state.picker;
    if (pk.timer) return;
    if (!pk.uploads.some((u) => u.status === 'uploading')) return;
    pk.timer = setInterval(tickUploads, 240);
  }

  function tickUploads() {
    const pk = state.picker;
    let statusChanged = false;
    pk.uploads.forEach((u) => {
      if (u.status !== 'uploading') return;
      const target = u.failAt && u.attempt === 0 ? u.failAt : 100;
      u.progress = Math.min(target, u.progress + 5 + Math.random() * 8);
      if (u.failAt && u.attempt === 0 && u.progress >= u.failAt) {
        u.progress = u.failAt; u.status = 'failed'; statusChanged = true;
      } else if (u.progress >= 100) {
        u.progress = 100; u.status = 'done'; statusChanged = true; vibrate(8);
      }
    });
    updateUploadProgressDom(statusChanged);
    if (!pk.uploads.some((u) => u.status === 'uploading')) {
      if (pk.timer) { clearInterval(pk.timer); pk.timer = null; }
      maybeFinishUploads();
    }
  }

  function maybeFinishUploads() {
    const pk = state.picker;
    const allDone = pk.uploads.length > 0 && pk.uploads.every((u) => u.status === 'done');
    const success = $('#uploadSuccess');
    const list = $('#uploadList');
    const summary = $('#uploadSummary');
    const actions = $('#uploadActions');
    if (allDone) {
      success.hidden = false;
      list.hidden = true; summary.hidden = true; actions.hidden = true;
      $('#uploadSuccessBody').textContent = `${pk.uploads.length} ${pk.uploads.length === 1 ? 'item' : 'items'} uploaded and attached to your post.`;
      toast('Upload complete');
      const pkState = pk; pkState.renderedStatus = '';
    } else if (!pk.uploads.length) {
      success.hidden = true; list.hidden = false; summary.hidden = false; actions.hidden = false;
    } else {
      success.hidden = true; list.hidden = false; summary.hidden = false; actions.hidden = false;
    }
  }

  function uploadRowHTML(u, idx) {
    const it = u.item;
    const pct = Math.round(u.progress);
    let status = '';
    let acts = '';
    if (u.status === 'uploading') {
      status = `Uploading ${pct}%`;
      acts = `<button class="icon-btn" type="button" data-up-act="cancel" data-idx="${idx}" aria-label="Cancel upload of ${esc(it.title)}" title="Cancel upload">${icon('x')}</button>`;
    } else if (u.status === 'done') {
      status = `${icon('check-circle')} Uploaded, ${esc(QUALITY_LABEL[state.picker.quality])}`;
      acts = `<button class="icon-btn" type="button" data-up-act="remove" data-idx="${idx}" aria-label="Remove ${esc(it.title)} from upload list" title="Remove">${icon('trash')}</button>`;
    } else if (u.status === 'failed') {
      status = `${icon('alert')} Upload failed. Check your connection and retry.`;
      acts = `<button class="icon-btn" type="button" data-up-act="retry" data-idx="${idx}" aria-label="Retry upload of ${esc(it.title)}" title="Retry">${icon('refresh')}</button><button class="icon-btn" type="button" data-up-act="remove" data-idx="${idx}" aria-label="Remove ${esc(it.title)}" title="Remove">${icon('trash')}</button>`;
    } else {
      status = 'Cancelled';
      acts = `<button class="icon-btn" type="button" data-up-act="retry" data-idx="${idx}" aria-label="Retry upload of ${esc(it.title)}" title="Retry">${icon('refresh')}</button><button class="icon-btn" type="button" data-up-act="remove" data-idx="${idx}" aria-label="Remove ${esc(it.title)}" title="Remove">${icon('trash')}</button>`;
    }
    return `<li class="upload-row is-${u.status}" data-up-row="${idx}">
      <span class="upload-thumb">${it.type === 'doc' ? icon('file') : `<img src="${mediaSrc(it)}" alt="" style="${mediaImgStyle(it)}">`}</span>
      <div class="upload-info">
        <div class="upload-line"><span class="upload-name">${esc(it.fileName || it.title)}</span><span class="upload-size">${bytesLabel(u.sizeMB)}</span></div>
        <div class="upload-progress"><span style="width:${u.status === 'done' ? 100 : pct}%"></span></div>
        <span class="upload-status">${status}</span>
      </div>
      <div class="upload-actions">${acts}</div>
    </li>`;
  }

  function uploadStatusSignature() {
    return state.picker.uploads.map((u, i) => `${i}:${u.status}:${u.item.id}`).join('|');
  }

  function renderUploadList() {
    const pk = state.picker;
    const list = $('#uploadList');
    list.innerHTML = pk.uploads.map(uploadRowHTML).join('');
    pk.renderedStatus = uploadStatusSignature();
  }

  function updateUploadProgressDom(forceStatusRender = false) {
    const pk = state.picker;
    const list = $('#uploadList');
    if (forceStatusRender || uploadStatusSignature() !== pk.renderedStatus) {
      renderUploadList();
    } else {
      pk.uploads.forEach((u, idx) => {
        const row = list.querySelector(`[data-up-row="${idx}"]`);
        if (!row) return;
        const bar = row.querySelector('.upload-progress > span');
        if (bar) bar.style.width = `${u.status === 'done' ? 100 : Math.round(u.progress)}%`;
        const st = row.querySelector('.upload-status');
        if (st && u.status === 'uploading') st.textContent = `Uploading ${Math.round(u.progress)}%`;
      });
    }
    const total = pk.uploads.length;
    const done = pk.uploads.filter((u) => u.status === 'done').length;
    const uploading = pk.uploads.filter((u) => u.status === 'uploading').length;
    const failed = pk.uploads.filter((u) => u.status === 'failed').length;
    const cancelled = pk.uploads.filter((u) => u.status === 'cancelled').length;
    const overall = total ? Math.round(pk.uploads.reduce((s, u) => s + (u.status === 'done' ? 100 : u.progress), 0) / total) : 0;
    const bar = $('#uploadOverallBar'); if (bar) bar.style.width = `${overall}%`;
    const wrap = $('#uploadOverall'); if (wrap) wrap.setAttribute('aria-valuenow', String(overall));
    const title = $('#uploadSummaryTitle');
    if (title) {
      if (uploading) title.textContent = `Uploading ${done + 1 > total ? total : done + 1} of ${total}`;
      else if (failed || cancelled) title.textContent = `Upload paused, ${done} of ${total} done`;
      else title.textContent = `${done} of ${total} uploaded`;
    }
    const pct = $('#uploadSummaryPct'); if (pct) pct.textContent = `${overall}%`;
    const allDone = total > 0 && done === total;
    if (!allDone) {
      $('#uploadSuccess').hidden = true;
      list.hidden = false; $('#uploadSummary').hidden = false; $('#uploadActions').hidden = false;
    }
  }

  function renderPickerStep3() {
    const pk = state.picker;
    if (!pk.uploads.length && pk.selected.length === 0) { pk.step = 1; renderPicker(); return; }
    $('#uploadSuccess').hidden = true;
    $('#uploadSummary').hidden = false; $('#uploadList').hidden = false; $('#uploadActions').hidden = false;
    if (uploadStatusSignature() !== pk.renderedStatus) renderUploadList();
    updateUploadProgressDom(false);
    maybeFinishUploads();
  }

  /* ============================================================
     8. Camera capture (mock)
     ============================================================ */
  function camClearTimers() {
    const cam = state.camera;
    if (cam.cdTimer) { clearInterval(cam.cdTimer); cam.cdTimer = null; }
    if (cam.recTimer) { clearInterval(cam.recTimer); cam.recTimer = null; }
    if (cam.previewTimer) { clearInterval(cam.previewTimer); cam.previewTimer = null; }
  }
  function camStopPreview() {
    const cam = state.camera;
    if (cam.previewTimer) { clearInterval(cam.previewTimer); cam.previewTimer = null; }
    cam.previewPlaying = false; cam.previewT = 0;
  }
  function leaveCamera() {
    const cam = state.camera;
    camClearTimers();
    cam.recording = false; cam.paused = false; cam.countdown = 0;
    cam.previewPlaying = false;
    cam.flashing = false;
  }
  function camCountdownSimple(cb) {
    const cam = state.camera;
    if (cam.cdTimer) { clearInterval(cam.cdTimer); cam.cdTimer = null; }
    if (cam._cdCheck) { clearInterval(cam._cdCheck); cam._cdCheck = null; }
    if (!cam.timer) { cb(); return; }
    cam.countdown = cam.timer;
    renderCamera();
    cam.cdTimer = setInterval(() => {
      const c = state.camera;
      if (state.view !== 'camera') { clearInterval(c.cdTimer); c.cdTimer = null; c.countdown = 0; return; }
      c.countdown -= 1;
      if (c.countdown <= 0) {
        clearInterval(c.cdTimer); c.cdTimer = null; c.countdown = 0;
        renderCamera();
        cb();
      } else {
        renderCamera();
      }
    }, 1000);
  }

  function camMakeCapture(kind) {
    const cam = state.camera;
    const n = ++cam.shotCount;
    const facing = cam.facing;
    const scene = facing === 'back' ? 'coast' : 'portrait';
    const base = {
      id: `cap-${Date.now()}-${n}`, album: 'camera', ...DATES.today,
      device: facing === 'back' ? 'Orbit Camera, Back 26mm' : 'Orbit Camera, Front 24mm',
      favourite: false, viewOnce: false, consumed: false, caption: '', place: '', live: false, motion: false,
    };
    if (kind === 'photo') {
      return { ...base, title: facing === 'back' ? `Coast snapshot ${n}` : `Selfie ${n}`, type: 'photo', scene, dims: '4032 × 3024', sizeMB: 3.4, duration: 0, fileName: `IMG_${n}.HEIC` };
    }
    const dur = Math.max(1, Math.round(cam.recSec) || 1);
    return { ...base, title: `Camera clip ${n}`, type: 'video', scene, dims: '1920 × 1080', sizeMB: +(3.2 + dur * 1.6).toFixed(1), duration: dur, fileName: `VID_${n}.MP4` };
  }

  function camTakePhoto() {
    const cam = state.camera;
    if (cam.countdown > 0) return;
    camCountdownSimple(() => {
      if (state.view !== 'camera' || state.camera.sub !== 'finder') return;
      vibrate(14);
      const vf = $('#vf');
      if (vf) { const fl = $('#vfFlash'); if (fl) { fl.classList.add('is-flashing'); } }
      setTimeout(() => {
        const c = state.camera;
        if (state.view !== 'camera' || c.sub !== 'finder') return;
        c.captured = camMakeCapture('photo');
        c.sub = 'preview'; c.previewT = 0; c.previewPlaying = false;
        renderCamera();
      }, 200);
    });
  }

  function camStartRecording() {
    const cam = state.camera;
    if (cam.recording) return;
    camCountdownSimple(() => {
      const c = state.camera;
      if (state.view !== 'camera' || c.sub !== 'finder') return;
      c.recording = true; c.paused = false; c.recSec = 0;
      renderCamera();
      if (c.recTimer) clearInterval(c.recTimer);
      c.recTimer = setInterval(() => {
        const cc = state.camera;
        if (state.view !== 'camera' || cc.sub !== 'finder' || !cc.recording) return;
        if (!cc.paused) { cc.recSec += 1; updateRecUI(); }
      }, 1000);
      vibrate(14);
    });
  }

  function camStopRecording() {
    const cam = state.camera;
    if (!cam.recording) return;
    if (cam.recTimer) { clearInterval(cam.recTimer); cam.recTimer = null; }
    cam.recording = false; cam.paused = false;
    cam.captured = camMakeCapture('video');
    cam.recSec = 0; cam.previewT = 0; cam.previewPlaying = false; cam.sub = 'preview';
    renderCamera();
    vibrate(14);
  }

  function updateRecUI() {
    const cam = state.camera;
    const bar = $('.vf-recbar');
    if (bar) {
      bar.classList.toggle('is-paused', cam.paused);
      bar.innerHTML = `<span class="rec-dot"></span>${cam.paused ? 'Paused' : 'REC'} ${fmtDur(cam.recSec)}`;
    }
    const pauseBtn = $('[data-cam="pause"]');
    if (pauseBtn) {
      pauseBtn.innerHTML = icon(cam.paused ? 'play' : 'pause');
      pauseBtn.setAttribute('aria-label', cam.paused ? 'Resume recording' : 'Pause recording');
      pauseBtn.title = cam.paused ? 'Resume recording' : 'Pause recording';
    }
    const hint = $('.vf-mode-hint');
    if (hint && cam.mode === 'video') hint.textContent = cam.recording ? fmtDur(cam.recSec) : 'Video';
    const shutter = $('[data-cam="shutter"]');
    if (shutter) shutter.setAttribute('aria-label', cam.recording ? 'Stop recording' : 'Start recording');
  }

  function camUseCapture() {
    const cam = state.camera;
    const item = cam.captured;
    if (!item) return;
    camStopPreview();
    state.items.unshift(item);
    cam.lastCaptureId = item.id;
    cam.captured = null; cam.sub = 'finder'; cam.recSec = 0; cam.recording = false; cam.paused = false;
    renderCamera();
    const isVideo = item.type === 'video';
    toast('Saved to Camera', {
      action: isVideo
        ? { label: 'Trim', fn: () => { loadTrimClip(item.id); setView('trim'); } }
        : { label: 'Edit', fn: () => { loadEditorItem(item.id); setView('editor'); } },
    });
    renderViewerHome();
  }

  function camUpdatePreviewUI() {
    const cam = state.camera;
    if (!cam.captured) return;
    const img = $('#captureImg'), bar = $('#captureBar'), btn = $('[data-cam="preview-play"]');
    if (img) img.src = mediaSrc(cam.captured, cam.previewT);
    if (bar) bar.style.width = `${Math.min(100, (cam.previewT / Math.max(1, cam.captured.duration)) * 100)}%`;
    if (btn) {
      btn.classList.toggle('is-playing', cam.previewPlaying);
      btn.innerHTML = icon(cam.previewPlaying ? 'pause' : 'play');
      btn.setAttribute('aria-label', cam.previewPlaying ? 'Pause preview' : 'Play preview');
    }
  }
  function camTogglePreview() {
    const cam = state.camera;
    if (!cam.captured || cam.captured.type !== 'video') return;
    if (cam.previewPlaying) {
      cam.previewPlaying = false;
      if (cam.previewTimer) { clearInterval(cam.previewTimer); cam.previewTimer = null; }
      camUpdatePreviewUI();
      return;
    }
    cam.previewPlaying = true;
    if (cam.previewTimer) clearInterval(cam.previewTimer);
    cam.previewTimer = setInterval(() => {
      const c = state.camera;
      if (!c.captured || !c.previewPlaying) return;
      c.previewT += 0.1;
      if (c.previewT >= c.captured.duration) c.previewT = 0;
      camUpdatePreviewUI();
    }, 100);
    camUpdatePreviewUI();
  }

  const CAM_FLASH_CYCLE = ['auto', 'on', 'off'];

  function renderCamera() {
    const root = $('#cameraRoot');
    if (!root) return;
    const cam = state.camera;
    if (cam.sub === 'primer') {
      const denied = cam.permission === 'denied';
      root.innerHTML = `<div class="primer" role="group" aria-label="Camera permission">
        <span class="primer-art">${icon('camera')}</span>
        <h2 class="title">Camera access</h2>
        <p class="empty-body">${denied
          ? 'Camera access is off for Orbit. Turn it on in system settings, or try the mock viewfinder again.'
          : 'Orbit uses your camera to take photos and record short clips. This showcase only simulates the camera. Nothing is captured or uploaded.'}</p>
        <div class="primer-actions">
          <button class="btn btn-primary" type="button" data-cam="${denied ? 'retry' : 'allow'}">${icon('camera')}<span>${denied ? 'Try again' : 'Allow camera'}</span></button>
          <button class="btn btn-secondary" type="button" data-cam="${denied ? 'gallery' : 'deny'}">${denied ? 'Open gallery' : 'Not now'}</button>
        </div>
        <p class="primer-note">Mock permission only, no real camera is accessed</p>
      </div>`;
      return;
    }
    if (cam.sub === 'preview' && cam.captured) {
      const it = cam.captured, v = it.type === 'video';
      const pct = v ? Math.min(100, (cam.previewT / Math.max(1, it.duration)) * 100) : 0;
      const caption = it.caption ? `<p class="preview-caption" style="position:static;padding:0;background:none;color:var(--text-2);font-size:14px">${esc(it.caption)}</p>` : '';
      root.innerHTML = `<div class="camera-card capture-card">
        <div class="capture-stage">
          <img id="captureImg" src="${v ? mediaSrc(it, cam.previewT) : mediaSrc(it)}" alt="${v ? 'Recorded video preview' : 'Captured photo preview'}" style="${mediaImgStyle(it)}">
          <span class="pill capture-meta">${v ? `Video, ${fmtDur(it.duration)}` : 'Photo'}, ${it.dateShort}</span>
          ${v ? `<button class="stage-play${cam.previewPlaying ? ' is-playing' : ''}" type="button" data-cam="preview-play" aria-label="${cam.previewPlaying ? 'Pause preview' : 'Play preview'}">${icon(cam.previewPlaying ? 'pause' : 'play')}</button><div class="lb-video-progress"><span id="captureBar" style="width:${pct}%"></span></div>` : ''}
        </div>
        <div class="capture-actions">
          <button class="btn btn-secondary" type="button" data-cam="retake">${icon('refresh')}<span>Retake</span></button>
          <button class="btn btn-primary" type="button" data-cam="use">${icon('check')}<span>${v ? 'Use video' : 'Use photo'}</span></button>
        </div>
        <p class="field-hint">${v ? 'Tap the preview to play or pause before saving.' : 'Use the photo to save it to your Camera album.'}</p>
        ${caption}
      </div>`;
      return;
    }
    const scene = sceneSVG('cam-view-' + cam.facing, cam.facing === 'back' ? 'coast' : 'portrait', {});
    const last = cam.lastCaptureId ? getItem(cam.lastCaptureId) : null;
    const lastThumb = last ? `<img src="${mediaSrc(last)}" alt="">` : icon('camera');
    const flashLabel = cam.flash === 'auto' ? 'Flash auto' : cam.flash === 'on' ? 'Flash on' : 'Flash off';
    const recbar = cam.recording
      ? `<div class="vf-recbar${cam.paused ? ' is-paused' : ''}"><span class="rec-dot"></span>${cam.paused ? 'Paused' : 'REC'} ${fmtDur(cam.recSec)}</div>`
      : '';
    const countdown = cam.countdown > 0 ? `<div class="vf-countdown" role="status" aria-label="Timer ${cam.countdown}">${cam.countdown}</div>` : '';
    const sideRight = cam.recording && cam.mode === 'video'
      ? `<button class="icon-btn" type="button" data-cam="pause" aria-label="${cam.paused ? 'Resume recording' : 'Pause recording'}" title="${cam.paused ? 'Resume recording' : 'Pause recording'}">${icon(cam.paused ? 'play' : 'pause')}</button>`
      : `<span class="vf-mode-hint">${cam.mode === 'video' ? (cam.recording ? fmtDur(cam.recSec) : 'Video') : 'Photo'}</span>`;
    const shutterLabel = cam.mode === 'photo' ? 'Take photo' : (cam.recording ? 'Stop recording' : 'Start recording');
    root.innerHTML = `<div class="camera-card">
      <div class="vf${cam.grid ? ' show-grid' : ''}${cam.facing === 'front' ? ' vf-flipped' : ''}" id="vf">
        <img class="vf-scene" id="vfScene" src="${scene}" alt="Mock camera viewfinder, ${cam.facing === 'front' ? 'front' : 'back'} camera" draggable="false">
        <div class="vf-grid" aria-hidden="true"></div>
        <span class="vf-focus-ring" id="vfFocus" aria-hidden="true"></span>
        <div class="vf-top">
          <div class="vf-top-group">
            <button class="vf-btn${cam.flash !== 'off' ? ' is-on' : ''}" type="button" data-cam="flash" aria-label="${flashLabel}, tap to change" title="${flashLabel}">${icon(cam.flash === 'off' ? 'zap-off' : 'zap')}${cam.flash === 'auto' ? '<span class="vf-btn-tag" aria-hidden="true">A</span>' : ''}</button>
            <button class="vf-btn${cam.timer ? ' is-on' : ''}" type="button" data-cam="timer" aria-label="Timer ${cam.timer ? cam.timer + ' seconds' : 'off'}, tap to change" title="Timer: ${cam.timer ? cam.timer + 's' : 'off'}">${cam.timer ? `${cam.timer}s` : icon('timer')}</button>
            <button class="vf-btn${cam.grid ? ' is-on' : ''}" type="button" data-cam="grid" aria-pressed="${cam.grid}" aria-label="Composition grid ${cam.grid ? 'on' : 'off'}" title="Grid ${cam.grid ? 'on' : 'off'}">${icon('grid')}</button>
          </div>
          <div class="vf-top-group">
            <button class="vf-btn" type="button" data-cam="flip" aria-label="Flip camera, now ${cam.facing === 'back' ? 'back' : 'front'} camera" title="Flip camera">${icon('flip-h')}</button>
          </div>
        </div>
        ${recbar}
        ${countdown}
        <div class="vf-flash${cam.flashing ? ' is-flashing' : ''}" id="vfFlash" aria-hidden="true"></div>
        <div class="vf-hint">${cam.facing === 'front' ? 'Front camera' : 'Back camera'}, ${cam.mode === 'video' ? 'Video' : 'Photo'}${cam.timer ? `, Timer ${cam.timer}s` : ''}</div>
      </div>
      <div class="vf-modes">
        <div class="segmented" role="radiogroup" aria-label="Capture mode">
          <button type="button" role="radio" data-mode="photo" aria-checked="${cam.mode === 'photo'}">Photo</button>
          <button type="button" role="radio" data-mode="video" aria-checked="${cam.mode === 'video'}">Video</button>
        </div>
      </div>
      <div class="vf-controls">
        <div class="vf-side"><button class="last-thumb" type="button" data-cam="last" aria-label="Open last capture in viewer" title="Last capture">${lastThumb}</button></div>
        <button class="shutter${cam.mode === 'video' && cam.recording ? ' is-recording' : ''}" type="button" data-cam="shutter" data-mode="${cam.mode}" aria-label="${shutterLabel}" ${cam.countdown > 0 ? 'disabled' : ''}></button>
        <div class="vf-side">${sideRight}</div>
      </div>
    </div>`;
  }

  let camFocusTimer = null;
  function initCameraEvents() {
    const root = $('#cameraRoot');
    root.addEventListener('click', (e) => {
      const cam = state.camera;
      const camBtn = e.target.closest('[data-cam]');
      if (camBtn) {
        switch (camBtn.dataset.cam) {
          case 'allow': cam.permission = 'granted'; cam.sub = 'finder'; renderCamera(); vibrate(8); break;
          case 'deny': cam.permission = 'denied'; renderCamera(); break;
          case 'retry': cam.permission = 'granted'; cam.sub = 'finder'; renderCamera(); break;
          case 'gallery': setView('gallery'); break;
          case 'flash': cam.flash = CAM_FLASH_CYCLE[(CAM_FLASH_CYCLE.indexOf(cam.flash) + 1) % CAM_FLASH_CYCLE.length]; renderCamera(); vibrate(6); break;
          case 'timer': cam.timer = cam.timer === 0 ? 3 : cam.timer === 3 ? 10 : 0; renderCamera(); vibrate(6); break;
          case 'grid': cam.grid = !cam.grid; renderCamera(); break;
          case 'flip': cam.facing = cam.facing === 'back' ? 'front' : 'back'; renderCamera(); vibrate(6); break;
          case 'shutter':
            if (cam.countdown > 0) return;
            if (cam.mode === 'photo') camTakePhoto();
            else if (cam.recording) camStopRecording();
            else camStartRecording();
            break;
          case 'pause': cam.paused = !cam.paused; updateRecUI(); vibrate(6); break;
          case 'last':
            if (cam.lastCaptureId && getItem(cam.lastCaptureId)) openLightbox([cam.lastCaptureId], 0);
            else toast('No captures yet');
            break;
          case 'retake':
            camStopPreview(); cam.captured = null; cam.sub = 'finder'; cam.recSec = 0; cam.recording = false; cam.paused = false; cam.countdown = 0;
            if (cam.cdTimer) { clearInterval(cam.cdTimer); cam.cdTimer = null; }
            renderCamera();
            break;
          case 'use': camUseCapture(); break;
          case 'preview-play': camTogglePreview(); break;
        }
        return;
      }
      const modeBtn = e.target.closest('.vf-modes [data-mode]');
      if (modeBtn) {
        if (cam.recording || cam.countdown > 0) { toast('Stop recording first'); return; }
        cam.mode = modeBtn.dataset.mode;
        renderCamera();
        vibrate(6);
        return;
      }
      if (e.target.closest('.capture-stage') && cam.captured && cam.captured.type === 'video') camTogglePreview();
    });
    root.addEventListener('pointerdown', (e) => {
      const vf = e.target.closest('.vf');
      if (!vf || e.target.closest('button')) return;
      const focus = $('#vfFocus');
      if (!focus) return;
      const r = vf.getBoundingClientRect();
      focus.style.left = `${clamp(e.clientX - r.left - 32, 6, r.width - 70)}px`;
      focus.style.top = `${clamp(e.clientY - r.top - 32, 6, r.height - 70)}px`;
      focus.classList.remove('is-focusing'); void focus.offsetWidth; focus.classList.add('is-focusing');
      clearTimeout(camFocusTimer);
      camFocusTimer = setTimeout(() => focus.classList.remove('is-focusing'), 650);
    });
    $('#cameraReset').addEventListener('click', () => {
      const cam = state.camera;
      camClearTimers();
      Object.assign(cam, {
        sub: 'primer', permission: 'prompt', facing: 'back', flash: 'auto', timer: 0, grid: true, mode: 'photo',
        recording: false, paused: false, recSec: 0, countdown: 0, captured: null, previewT: 0, previewPlaying: false,
        lastCaptureId: cam.lastCaptureId, flashing: false,
      });
      renderCamera();
      toast('Camera reset');
    });
  }

  /* ============================================================
     9. Photo editor / cropper (custom, no external library)
     ============================================================ */
  const EDITOR_RATIO_ASPECT = { '1:1': 1, '4:5': 0.8, '16:9': 16 / 9 };
  const EDITOR_RATIOS = [{ id: 'free', label: 'Free' }, { id: '1:1', label: '1:1' }, { id: '4:5', label: '4:5' }, { id: '16:9', label: '16:9' }];
  const EDITOR_PRESETS = [
    { id: 'original', name: 'Original', p: { b: 1, c: 1, s: 1, sep: 0, hue: 0, gray: 0 } },
    { id: 'warm', name: 'Warm', p: { b: 1.04, c: 1.02, s: 1.2, sep: 0.22, hue: 0, gray: 0 } },
    { id: 'cool', name: 'Cool', p: { b: 1.02, c: 1.03, s: 1.04, sep: 0, hue: -10, gray: 0 } },
    { id: 'mono', name: 'Mono', p: { b: 1, c: 1.08, s: 1, sep: 0, hue: 0, gray: 1 } },
    { id: 'film', name: 'Film', p: { b: 0.99, c: 1.1, s: 0.86, sep: 0.32, hue: 0, gray: 0 } },
    { id: 'vivid', name: 'Vivid', p: { b: 1.02, c: 1.12, s: 1.52, sep: 0, hue: 0, gray: 0 } },
    { id: 'fade', name: 'Fade', p: { b: 1.08, c: 0.86, s: 0.82, sep: 0.12, hue: 0, gray: 0 } },
  ];
  const EDITOR_COLORS = ['#FFFFFF', '#101318', '#FFD166', '#7FE0C4', '#FF8C6B'];
  const EDITOR_STICKERS = [
    { id: 'star', name: 'Star', svg: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2.4 2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.3l-5.9 3.1 1.2-6.5L2.5 9.3l6.6-.9L12 2.4Z" fill="#FFD166" stroke="#101318" stroke-opacity=".25" stroke-width=".8"/></svg>' },
    { id: 'heart', name: 'Heart', svg: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.5S4.5 15.8 4.5 10.2A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.6c0 5.6-7.5 10.3-7.5 10.3Z" fill="#FF8C6B" stroke="#101314" stroke-opacity=".2" stroke-width=".8"/></svg>' },
    { id: 'spark', name: 'Sparkle', svg: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m11 2.8 2 5.4 5.6 2-5.6 2-2 5.5-2-5.5-5.6-2 5.6-2 2-5.4ZM18.6 14.6l.9 2.2 2.2.9-2.2.9-.9 2.2-.9-2.2-2.2-.9 2.2-.9.9-2.2Z" fill="#7FE0C4" stroke="#101318" stroke-opacity=".2" stroke-width=".8"/></svg>' },
    { id: 'bolt', name: 'Bolt', svg: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.4 2.4 4.8 13.6h6.1l-1 8 8.8-11.4h-6.4l1.1-7.8Z" fill="#7FA3FF" stroke="#101318" stroke-opacity=".22" stroke-width=".8"/></svg>' },
    { id: 'leaf', name: 'Leaf', svg: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4.5C12 4.6 6.2 7.8 4.7 13.2c-.9 3.2.5 5.3 2.7 6.2 3.9 1.6 8.6-1.5 10.2-6.3.8-2.4 1.6-5.4 2.4-8.6Z" fill="#A3D9A5" stroke="#101318" stroke-opacity=".2" stroke-width=".8"/><path d="M6.5 17.5c3-3.8 6.5-6.8 10.5-9.2" fill="none" stroke="#2F6B4A" stroke-width="1.1" stroke-linecap="round" opacity=".7"/></svg>' },
  ];
  const ed = {
    itemId: null, ratio: 'free', crop: { x: 10, y: 10, w: 80, h: 80 },
    preset: 'original', intensity: 100,
    adjust: { brightness: 0, contrast: 0, saturation: 0, warmth: 0, vignette: 0 },
    rotate: 0, flipH: false, flipV: false, overlays: [], selectedOverlay: null, overlayCounter: 0,
    text: '', textColor: '#FFFFFF', textSize: 28, comparing: false, tab: 'filters',
  };
  let editorReady = false, editorSaveCounter = 0;

  function resetEditorState() {
    Object.assign(ed, {
      ratio: 'free', crop: { x: 10, y: 10, w: 80, h: 80 }, preset: 'original', intensity: 100,
      adjust: { brightness: 0, contrast: 0, saturation: 0, warmth: 0, vignette: 0 },
      rotate: 0, flipH: false, flipV: false, overlays: [], selectedOverlay: null,
      text: '', textColor: '#FFFFFF', textSize: 28, comparing: false, tab: 'filters',
    });
    ed.overlayCounter = 0;
  }

  function computeEditorFilter(opts = {}) {
    const preset = EDITOR_PRESETS.find((p) => p.id === (opts.preset || ed.preset)) || EDITOR_PRESETS[0];
    const adj = opts.adjust || ed.adjust;
    const k = clamp((opts.intensity != null ? opts.intensity : ed.intensity) / 100, 0, 1);
    const p = preset.p;
    let b = 1 + (p.b - 1) * k;
    let c = 1 + (p.c - 1) * k;
    let s = 1 + (p.s - 1) * k;
    let sep = p.sep * k;
    let hue = p.hue * k;
    const gray = p.gray * k;
    b += (adj.brightness / 100) * 0.45;
    c += (adj.contrast / 100) * 0.45;
    s += (adj.saturation / 100) * 0.9;
    if (adj.warmth > 0) sep += (adj.warmth / 100) * 0.35;
    else if (adj.warmth < 0) hue += (adj.warmth / 100) * 30;
    const r3 = (n) => Math.round(n * 1000) / 1000;
    return `brightness(${r3(Math.max(0, b))}) contrast(${r3(Math.max(0, c))}) saturate(${r3(Math.max(0, s))}) sepia(${r3(clamp(sep, 0, 1))}) hue-rotate(${r3(hue)}deg) grayscale(${r3(clamp(gray, 0, 1))})`;
  }
  function presetThumbFilter(preset) {
    const p = preset.p;
    return `brightness(${p.b}) contrast(${p.c}) saturate(${p.s}) sepia(${p.sep}) hue-rotate(${p.hue}deg) grayscale(${p.gray})`;
  }

  function computeCrop(start, handle, dx, dy, W, H, A) {
    const X = (start.x / 100) * W, Y = (start.y / 100) * H, Wc = (start.w / 100) * W, Hc = (start.h / 100) * H;
    const MIN = Math.min(48, W * 0.16);
    if (!A) {
      let x1 = X, y1 = Y, x2 = X + Wc, y2 = Y + Hc;
      if (handle.includes('w')) x1 = clamp(X + dx, 0, x2 - MIN); else x2 = clamp(X + Wc + dx, x1 + MIN, W);
      if (handle.includes('n')) y1 = clamp(Y + dy, 0, y2 - MIN); else y2 = clamp(Y + Hc + dy, y1 + MIN, H);
      return { x: (x1 / W) * 100, y: (y1 / H) * 100, w: ((x2 - x1) / W) * 100, h: ((y2 - y1) / H) * 100 };
    }
    const ax = handle.includes('w') ? X + Wc : X;
    const ay = handle.includes('n') ? Y + Hc : Y;
    const signX = handle.includes('w') ? -1 : 1;
    const signY = handle.includes('n') ? -1 : 1;
    const initMoveX = signX < 0 ? X : X + Wc;
    const initMoveY = signY < 0 ? Y : Y + Hc;
    const rawW = Math.abs(initMoveX + dx - ax);
    const rawH = Math.abs(initMoveY + dy - ay);
    let wNew = Math.abs(dx) >= Math.abs(dy) ? rawW : rawH * A;
    const maxWbyX = signX > 0 ? W - ax : ax;
    const maxHbyY = signY > 0 ? H - ay : ay;
    const maxW = Math.min(maxWbyX, maxHbyY * A);
    if (maxW < MIN) wNew = maxW; else wNew = clamp(wNew, MIN, maxW);
    wNew = Math.max(8, wNew);
    const hNew = wNew / A;
    const x = signX > 0 ? ax : ax - wNew;
    const y = signY > 0 ? ay : ay - hNew;
    return { x: (x / W) * 100, y: (y / H) * 100, w: (wNew / W) * 100, h: (hNew / H) * 100 };
  }

  function formatSigned(v) { return v > 0 ? `+${v}` : `${v}`; }

  function renderCrop() {
    const box = $('#editorCropBox');
    if (!box) return;
    box.style.left = `${ed.crop.x}%`; box.style.top = `${ed.crop.y}%`;
    box.style.width = `${ed.crop.w}%`; box.style.height = `${ed.crop.h}%`;
    box.style.display = ed.comparing ? 'none' : '';
  }

  function applyEditorStage() {
    const item = getItem(ed.itemId);
    const img = $('#editorImg');
    if (!item || !img) return;
    const filter = computeEditorFilter();
    const fit = ed.rotate % 180 === 90 ? 0.8 : 1;
    if (ed.comparing) {
      img.style.filter = 'none';
      img.style.transform = 'none';
    } else {
      img.style.filter = filter;
      img.style.transform = `rotate(${ed.rotate}deg) scale(${fit}) scaleX(${ed.flipH ? -1 : 1}) scaleY(${ed.flipV ? -1 : 1})`;
    }
    $('#editorVignette').style.opacity = ed.comparing ? '0' : String(clamp((ed.adjust.vignette || 0) / 100, 0, 1));
    renderCrop();
    $('#editorOverlays').style.display = ed.comparing ? 'none' : '';
    const badge = $('#compareBadge'); if (badge) badge.hidden = !ed.comparing;
    const cmp = $('#editorCompare'); if (cmp) cmp.setAttribute('aria-pressed', String(ed.comparing));
  }

  function renderEditorRatioChips() {
    const wrap = $('#editorRatioChips');
    if (!wrap) return;
    wrap.innerHTML = EDITOR_RATIOS.map((r) => `<button class="chip" type="button" data-eratio="${r.id}" aria-pressed="${ed.ratio === r.id}">${icon('check')}<span>${r.label}</span></button>`).join('');
  }

  function renderFilterStrip() {
    const strip = $('#filterStrip');
    const item = getItem(ed.itemId);
    if (!strip || !item) return;
    const src = mediaSrc(item);
    strip.innerHTML = EDITOR_PRESETS.map((p) => `<button class="filter-thumb" type="button" role="option" data-preset="${p.id}" aria-selected="${ed.preset === p.id}" aria-label="${p.name} filter">
      <span class="fimg"><img src="${src}" alt="" draggable="false" style="filter:${presetThumbFilter(p)}"></span><span>${p.name}</span>
    </button>`).join('');
  }

  function syncEditorControls() {
    const setRange = (id, outId, value, signed) => {
      const el = $(id); if (el) el.value = value;
      const out = $(outId); if (out) out.textContent = signed ? formatSigned(Number(value)) : `${value}${outId === '#filterIntensityOut' ? '%' : ''}`;
    };
    setRange('#filterIntensity', '#filterIntensityOut', ed.intensity);
    setRange('#adjBrightness', '#adjBrightnessOut', ed.adjust.brightness, true);
    setRange('#adjContrast', '#adjContrastOut', ed.adjust.contrast, true);
    setRange('#adjSaturation', '#adjSaturationOut', ed.adjust.saturation, true);
    setRange('#adjWarmth', '#adjWarmthOut', ed.adjust.warmth, true);
    setRange('#adjVignette', '#adjVignetteOut', ed.adjust.vignette, false);
    const sizeEl = $('#overlaySize'); if (sizeEl) sizeEl.value = ed.textSize;
    const inEl = $('#overlayTextInput');
    const sel = ed.overlays.find((o) => o.id === ed.selectedOverlay);
    if (inEl && sel && sel.type === 'text') inEl.value = sel.text;
    renderSwatches();
    $$('#editorTabs [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === ed.tab)));
    ['filters', 'adjust', 'text'].forEach((t) => { const p = $('#panel' + t.charAt(0).toUpperCase() + t.slice(1)); if (p) p.hidden = ed.tab !== t; });
    $('#editorFlipH').setAttribute('aria-pressed', String(ed.flipH));
    $('#editorFlipV').setAttribute('aria-pressed', String(ed.flipV));
    $('#editorRotate').setAttribute('aria-pressed', String(ed.rotate !== 0));
    const delBtn = $('#overlayDeleteText');
    if (delBtn) { delBtn.hidden = !sel; delBtn.innerHTML = `${icon('trash')}<span>Remove selected ${sel && sel.type === 'sticker' ? 'sticker' : 'text'}</span>`; }
  }

  function renderSwatches() {
    const wrap = $('#overlayColors');
    if (!wrap) return;
    const sel = ed.overlays.find((o) => o.id === ed.selectedOverlay);
    const activeColor = sel && sel.type === 'text' ? sel.color : ed.textColor;
    wrap.innerHTML = EDITOR_COLORS.map((c) => `<button class="swatch${c === activeColor ? ' is-active' : ''}" type="button" data-color="${c}" style="background:${c}" aria-label="Text colour ${c}" aria-pressed="${c === activeColor}"></button>`).join('');
  }

  function renderOverlays() {
    const wrap = $('#editorOverlays');
    if (!wrap) return;
    wrap.innerHTML = ed.overlays.map((o) => {
      const sel = o.id === ed.selectedOverlay;
      if (o.type === 'text') {
        return `<div class="ov ov-text${sel ? ' is-selected' : ''}" data-ov="${o.id}" tabindex="0" role="group" aria-label="Text overlay: ${esc(o.text)}. Drag or use arrow keys to move." style="left:${o.x}%;top:${o.y}%;color:${o.color};font-size:${o.size}px"><span class="ov-text-inner">${esc(o.text)}</span>${sel ? `<button class="ov-remove" type="button" data-ov-remove="${o.id}" aria-label="Remove text overlay">${icon('x')}</button>` : ''}</div>`;
      }
      return `<div class="ov ov-sticker${sel ? ' is-selected' : ''}" data-ov="${o.id}" tabindex="0" role="group" aria-label="${esc(o.name || 'Sticker')} sticker. Drag or use arrow keys to move." style="left:${o.x}%;top:${o.y}%">${o.svg}${sel ? `<button class="ov-remove" type="button" data-ov-remove="${o.id}" aria-label="Remove sticker">${icon('x')}</button>` : ''}</div>`;
    }).join('');
  }

  function selectOverlay(id, rerender = true) {
    ed.selectedOverlay = id;
    const sel = ed.overlays.find((o) => o.id === id);
    const inEl = $('#overlayTextInput');
    if (sel && sel.type === 'text') {
      if (inEl) inEl.value = sel.text;
      ed.textColor = sel.color; ed.textSize = sel.size;
    }
    if (rerender) { renderOverlays(); syncEditorControls(); }
    else {
      $$('.ov', $('#editorOverlays')).forEach((el) => el.classList.toggle('is-selected', el.dataset.ov === id));
      // re-add remove buttons by re-rendering only when selection actually changed
      renderOverlays();
      syncEditorControls();
    }
  }

  function renderEditor() {
    if (!editorReady) return;
    if (!ed.itemId || !getItem(ed.itemId) || getItem(ed.itemId).type === 'doc') {
      const first = state.items.find((i) => i.type === 'photo');
      ed.itemId = first ? first.id : null;
      resetEditorState();
    }
    const item = getItem(ed.itemId);
    if (!item) return;
    const img = $('#editorImg');
    const src = mediaSrc(item);
    if (img.dataset.src !== src) { img.dataset.src = src; img.src = src; }
    img.alt = `Editing ${item.title}`;
    renderFilterStrip();
    renderEditorRatioChips();
    renderOverlays();
    syncEditorControls();
    applyEditorStage();
  }

  function loadEditorItem(id) {
    const it = getItem(id);
    if (!it || it.type === 'doc') { toast('Only photos can be edited'); return; }
    ed.itemId = id;
    resetEditorState();
    if (!editorReady) { initEditor(); return; }
    renderEditor();
  }

  function setEditorRatio(key) {
    ed.ratio = key;
    if (key !== 'free') {
      const A = EDITOR_RATIO_ASPECT[key];
      const W = 400, H = 500;
      const w = Math.min(W * 0.86, H * 0.86 * A);
      const h = w / A;
      ed.crop = { x: ((W - w) / 2 / W) * 100, y: ((H - h) / 2 / H) * 100, w: (w / W) * 100, h: (h / H) * 100 };
    }
    renderEditorRatioChips();
    renderCrop();
  }

  function openEditorPhotoSheet() {
    const photos = state.items.filter((i) => i.type === 'photo');
    const html = `<p class="sheet-copy">Pick a photo to edit. Current edits are reset when you switch.</p>
      <div class="picker-grid" style="grid-template-columns:repeat(4,minmax(0,1fr))">${photos.map((p) => `<button class="pick-tile${p.id === ed.itemId ? ' is-selected' : ''}" type="button" data-edpick="${p.id}" aria-label="Edit ${esc(p.title)}"><img src="${mediaSrc(p)}" alt="" loading="lazy" style="${mediaImgStyle(p)}"><span class="pick-order">${p.id === ed.itemId ? icon('check') : ''}</span></button>`).join('')}</div>`;
    const sheet = openSheet({ title: 'Choose a photo', html });
    sheet.body.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-edpick]');
      if (!btn) return;
      const id = btn.dataset.edpick;
      sheet.close();
      loadEditorItem(id);
      toast('Photo loaded into editor');
    });
  }

  function initEditor() {
    editorReady = true;
    const stage = $('#editorStage');
    // Ratio chips
    $('#editorRatioChips').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-eratio]');
      if (chip) setEditorRatio(chip.dataset.eratio);
    });
    // Tabs
    $('#editorTabs').addEventListener('click', (e) => {
      const tab = e.target.closest('[data-tab]');
      if (!tab) return;
      ed.tab = tab.dataset.tab;
      $$('#editorTabs [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b === tab)));
      ['filters', 'adjust', 'text'].forEach((t) => { const p = $('#panel' + t.charAt(0).toUpperCase() + t.slice(1)); if (p) p.hidden = t !== ed.tab; });
    });
    // Filters
    $('#filterStrip').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-preset]');
      if (!btn) return;
      ed.preset = btn.dataset.preset;
      $$('#filterStrip [data-preset]').forEach((b) => b.setAttribute('aria-selected', String(b === btn)));
      applyEditorStage();
      vibrate(6);
    });
    $('#filterIntensity').addEventListener('input', (e) => {
      ed.intensity = Number(e.target.value);
      $('#filterIntensityOut').textContent = `${ed.intensity}%`;
      applyEditorStage();
    });
    // Adjustments
    const adjMap = { adjBrightness: ['brightness', '#adjBrightnessOut'], adjContrast: ['contrast', '#adjContrastOut'], adjSaturation: ['saturation', '#adjSaturationOut'], adjWarmth: ['warmth', '#adjWarmthOut'], adjVignette: ['vignette', '#adjVignetteOut'] };
    Object.entries(adjMap).forEach(([id, [key, out]]) => {
      const el = $('#' + id);
      el.addEventListener('input', () => {
        ed.adjust[key] = Number(el.value);
        $(out).textContent = key === 'vignette' ? String(ed.adjust[key]) : formatSigned(ed.adjust[key]);
        applyEditorStage();
      });
    });
    // Toolbar
    $('#editorCompare').addEventListener('click', () => {
      ed.comparing = !ed.comparing;
      applyEditorStage();
    });
    $('#editorRotate').addEventListener('click', () => {
      ed.rotate = (ed.rotate + 90) % 360;
      applyEditorStage(); syncEditorControls(); vibrate(8);
    });
    $('#editorFlipH').addEventListener('click', () => { ed.flipH = !ed.flipH; applyEditorStage(); syncEditorControls(); vibrate(8); });
    $('#editorFlipV').addEventListener('click', () => { ed.flipV = !ed.flipV; applyEditorStage(); syncEditorControls(); vibrate(8); });
    $('#editorReset').addEventListener('click', () => {
      const keepId = ed.itemId;
      resetEditorState(); ed.itemId = keepId;
      renderFilterStrip(); renderEditorRatioChips(); renderOverlays(); syncEditorControls(); applyEditorStage();
      toast('Edits reset');
    });
    $('#editorChangePhoto').addEventListener('click', openEditorPhotoSheet);
    $('#editorSave').addEventListener('click', () => {
      const src = getItem(ed.itemId);
      if (!src) return;
      const n = ++editorSaveCounter;
      const textOverlay = ed.overlays.find((o) => o.type === 'text');
      const copy = {
        ...src, id: `ed-${Date.now()}-${n}`, title: `${src.title} (edited)`, album: 'recent', ...DATES.today,
        favourite: false, live: false, motion: false, viewOnce: false, consumed: false,
        caption: src.caption, fileName: src.fileName.replace(/\.[^.]+$/, '') + '-edit.jpg',
        device: 'Orbit Editor', edit: {
          filter: computeEditorFilter(), preset: ed.preset, intensity: ed.intensity, adjust: { ...ed.adjust },
          rotate: ed.rotate, flipH: ed.flipH, flipV: ed.flipV,
        },
      };
      state.items.unshift(copy);
      toast('Saved edited copy to Recent', { action: { label: 'View', fn: () => openLightbox([copy.id], 0) } });
      renderViewerHome();
      if (state.view === 'gallery') renderGallery();
    });
    $('#editorCopy').addEventListener('click', () => {
      copyText(`orbit://media/${ed.itemId}`);
      toast('Image copied to clipboard (demo)');
    });
    // Overlay text controls
    $('#overlayTextInput').addEventListener('input', (e) => {
      ed.text = e.target.value;
      const sel = ed.overlays.find((o) => o.id === ed.selectedOverlay && o.type === 'text');
      if (sel) {
        sel.text = e.target.value.trim() || 'Text';
        renderOverlays();
      }
    });
    const addText = () => {
      const input = $('#overlayTextInput');
      const text = (input.value || ed.text || '').trim() || 'Slow Sunday';
      ed.overlayCounter += 1;
      const ov = {
        id: 'ov' + ed.overlayCounter, type: 'text', text, color: ed.textColor, size: ed.textSize,
        x: 50 + ((ed.overlayCounter % 3) - 1) * 8, y: 40 + ((ed.overlayCounter % 4) * 8), name: 'Text',
      };
      ed.overlays.push(ov); ed.selectedOverlay = ov.id; ed.text = text;
      input.value = text;
      renderOverlays(); syncEditorControls();
      vibrate(8);
      toast('Text added. Drag it on the photo.');
    };
    $('#overlayAddText').addEventListener('click', addText);
    $('#overlayTextInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addText(); } });
    $('#overlayColors').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-color]');
      if (!btn) return;
      const color = btn.dataset.color;
      ed.textColor = color;
      const sel = ed.overlays.find((o) => o.id === ed.selectedOverlay && o.type === 'text');
      if (sel) { sel.color = color; renderOverlays(); }
      renderSwatches();
    });
    $('#overlaySize').addEventListener('input', (e) => {
      const size = Number(e.target.value);
      ed.textSize = size;
      const sel = ed.overlays.find((o) => o.id === ed.selectedOverlay && o.type === 'text');
      if (sel) { sel.size = size; renderOverlays(); }
    });
    $('#overlayDeleteText').addEventListener('click', () => {
      if (!ed.selectedOverlay) return;
      ed.overlays = ed.overlays.filter((o) => o.id !== ed.selectedOverlay);
      ed.selectedOverlay = null;
      renderOverlays(); syncEditorControls();
    });
    // Stickers
    $('#stickerGrid').innerHTML = EDITOR_STICKERS.map((s) => `<button class="sticker-btn" type="button" data-sticker="${s.id}" aria-label="Add ${s.name} sticker" title="${s.name}">${s.svg}</button>`).join('');
    $('#stickerGrid').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-sticker]');
      if (!btn) return;
      const st = EDITOR_STICKERS.find((s) => s.id === btn.dataset.sticker);
      if (!st) return;
      ed.overlayCounter += 1;
      const ov = { id: 'ov' + ed.overlayCounter, type: 'sticker', svg: st.svg, name: st.name, x: 58 + ((ed.overlayCounter % 3) - 1) * 9, y: 50 + ((ed.overlayCounter % 3) - 1) * 9 };
      ed.overlays.push(ov); ed.selectedOverlay = ov.id;
      renderOverlays(); syncEditorControls();
      vibrate(8);
    });
    // Overlay selection + drag
    const overlaysEl = $('#editorOverlays');
    overlaysEl.addEventListener('pointerdown', (e) => {
      const el = e.target.closest('.ov');
      if (!el) return;
      if (e.target.closest('.ov-remove')) return;
      const id = el.dataset.ov;
      const wasSelected = ed.selectedOverlay === id;
      if (!wasSelected) {
        ed.selectedOverlay = id;
        const sel = ed.overlays.find((o) => o.id === id);
        if (sel && sel.type === 'text') {
          ed.textColor = sel.color; ed.textSize = sel.size;
          const inEl = $('#overlayTextInput'); if (inEl) inEl.value = sel.text;
        }
        renderOverlays(); syncEditorControls();
      }
      const liveEl = overlaysEl.querySelector(`[data-ov="${id}"]`);
      const ov = ed.overlays.find((o) => o.id === id);
      if (!liveEl || !ov) return;
      e.preventDefault();
      const rect = stage.getBoundingClientRect();
      const sx = e.clientX, sy = e.clientY, ox = ov.x, oy = ov.y;
      const pid = e.pointerId;
      const move = (ev) => {
        if (ev.pointerId !== pid) return;
        const dx = ((ev.clientX - sx) / rect.width) * 100;
        const dy = ((ev.clientY - sy) / rect.height) * 100;
        ov.x = clamp(ox + dx, 5, 95); ov.y = clamp(oy + dy, 5, 95);
        const cur = overlaysEl.querySelector(`[data-ov="${id}"]`);
        if (cur) { cur.style.left = `${ov.x}%`; cur.style.top = `${ov.y}%`; }
      };
      const up = (ev) => {
        if (ev.pointerId !== pid) return;
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    });
    overlaysEl.addEventListener('click', (e) => {
      const rm = e.target.closest('[data-ov-remove]');
      if (rm) {
        e.stopPropagation();
        ed.overlays = ed.overlays.filter((o) => o.id !== rm.dataset.ovRemove);
        ed.selectedOverlay = null;
        renderOverlays(); syncEditorControls();
        return;
      }
      const el = e.target.closest('.ov');
      if (el && el.dataset.ov !== ed.selectedOverlay) selectOverlay(el.dataset.ov);
    });
    overlaysEl.addEventListener('keydown', (e) => {
      const el = e.target.closest('.ov');
      if (!el) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectOverlay(el.dataset.ov); }
      else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        ed.overlays = ed.overlays.filter((o) => o.id !== el.dataset.ov);
        ed.selectedOverlay = null; renderOverlays(); syncEditorControls();
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        const ov = ed.overlays.find((o) => o.id === el.dataset.ov);
        if (!ov) return;
        e.preventDefault();
        if (e.key === 'ArrowLeft') ov.x = clamp(ov.x - 2, 5, 95);
        if (e.key === 'ArrowRight') ov.x = clamp(ov.x + 2, 5, 95);
        if (e.key === 'ArrowUp') ov.y = clamp(ov.y - 2, 5, 95);
        if (e.key === 'ArrowDown') ov.y = clamp(ov.y + 2, 5, 95);
        el.style.left = `${ov.x}%`; el.style.top = `${ov.y}%`;
      }
    });
    // Stage empty click deselects overlay (but not while dragging crop)
    stage.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.ov') || e.target.closest('.crop-handle')) return;
      if (ed.selectedOverlay) { ed.selectedOverlay = null; renderOverlays(); syncEditorControls(); }
    });
    // Crop handles
    $$('.crop-handle', stage).forEach((handle) => {
      handle.addEventListener('pointerdown', (e) => {
        e.preventDefault(); e.stopPropagation();
        const rect = stage.getBoundingClientRect();
        const start = { ...ed.crop };
        const sx = e.clientX, sy = e.clientY;
        const A = ed.ratio === 'free' ? null : EDITOR_RATIO_ASPECT[ed.ratio] || null;
        const h = handle.dataset.handle;
        try { handle.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
        const move = (ev) => {
          ed.crop = computeCrop(start, h, ev.clientX - sx, ev.clientY - sy, rect.width, rect.height, A);
          renderCrop();
        };
        const up = () => {
          handle.removeEventListener('pointermove', move);
          handle.removeEventListener('pointerup', up);
          handle.removeEventListener('pointercancel', up);
          vibrate(6);
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', up);
        handle.addEventListener('pointercancel', up);
      });
      handle.addEventListener('keydown', (e) => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
        e.preventDefault();
        const h = handle.dataset.handle;
        const dx = e.key === 'ArrowLeft' ? -8 : e.key === 'ArrowRight' ? 8 : 0;
        const dy = e.key === 'ArrowUp' ? -8 : e.key === 'ArrowDown' ? 8 : 0;
        const rect = stage.getBoundingClientRect();
        const A = ed.ratio === 'free' ? null : EDITOR_RATIO_ASPECT[ed.ratio] || null;
        ed.crop = computeCrop({ ...ed.crop }, h, dx, dy, rect.width, rect.height, A);
        renderCrop();
      });
    });
    renderEditor();
  }

  /* ============================================================
     10. Video trim (custom timeline; no external library)
     ============================================================ */
  const TRIM_FILM_FRAMES = 14;
  const tr = {
    clipId: null, duration: 12, inT: 2.4, outT: 7.8, current: 2.4, playing: false, muted: false, volume: 80,
    coverT: null, raf: 0, lastTs: 0, _frameKey: '', _filmClip: '', _rulerDur: 0,
  };
  let trimReady = false, trimExportTimer = null;

  const trimClips = () => state.items.filter((i) => i.type === 'video');
  const trimTimeFromClientX = (clientX) => {
    const tl = $('#timeline'); if (!tl) return 0;
    const r = tl.getBoundingClientRect();
    const px = clamp(clientX - r.left, 0, r.width);
    return Math.round((px / r.width) * tr.duration * 10) / 10;
  };
  const round1 = (n) => Math.round(n * 10) / 10;

  function stopTrimPlayback() {
    tr.playing = false;
    if (tr.raf) { cancelAnimationFrame(tr.raf); tr.raf = 0; }
  }

  function trimTogglePlay() {
    if (tr.playing) {
      stopTrimPlayback(); updateTrimPlayUI();
      return;
    }
    if (!getItem(tr.clipId)) return;
    if (tr.current < tr.inT || tr.current >= tr.outT - 0.03) tr.current = tr.inT;
    tr.playing = true; tr.lastTs = performance.now();
    updateTrimPlayUI();
    tr.raf = requestAnimationFrame(trimTick);
  }
  function trimTick(ts) {
    if (!tr.playing) return;
    const dt = Math.min(0.12, (ts - tr.lastTs) / 1000);
    tr.lastTs = ts;
    tr.current += dt;
    if (tr.current >= tr.outT) tr.current = tr.inT;
    updateTrimFrame();
    setTrimPositions();
    tr.raf = requestAnimationFrame(trimTick);
  }

  function updateTrimPlayUI() {
    const btn = $('#trimPlay'), stageBtn = $('#trimStagePlay');
    if (btn) {
      btn.innerHTML = icon(tr.playing ? 'pause' : 'play');
      btn.setAttribute('aria-label', tr.playing ? 'Pause video' : 'Play video');
      btn.title = tr.playing ? 'Pause (Space)' : 'Play (Space)';
    }
    if (stageBtn) {
      stageBtn.classList.toggle('is-playing', tr.playing);
      stageBtn.innerHTML = icon(tr.playing ? 'pause' : 'play');
      stageBtn.setAttribute('aria-label', tr.playing ? 'Pause video' : 'Play video');
    }
    const stage = $('#trimStage'); if (stage) stage.classList.toggle('is-playing', tr.playing);
  }

  function updateTrimSoundUI() {
    const btn = $('#trimMute'), vol = $('#trimVolume'), badge = $('#trimMutedBadge');
    if (btn) {
      btn.innerHTML = icon(tr.muted ? 'mute' : 'volume');
      btn.setAttribute('aria-pressed', String(tr.muted));
      btn.setAttribute('aria-label', tr.muted ? 'Unmute video' : 'Mute video');
      btn.title = tr.muted ? 'Unmute' : 'Mute';
    }
    if (vol) { vol.value = tr.volume; vol.disabled = tr.muted; }
    if (badge) {
      badge.hidden = !tr.muted;
      badge.style.top = tr.coverT != null ? '42px' : '10px';
    }
  }

  function updateTrimCoverUI() {
    const badge = $('#trimCoverBadge'), muted = $('#trimMutedBadge');
    if (badge) {
      badge.hidden = tr.coverT == null;
      if (tr.coverT != null) badge.textContent = `Cover, ${fmtDurT(tr.coverT)}`;
    }
    if (muted) {
      muted.hidden = !tr.muted;
      muted.style.top = tr.coverT != null ? '42px' : '10px';
    }
  }

  function updateTrimFrame(force = false) {
    const clip = getItem(tr.clipId);
    const img = $('#trimFrame');
    if (!clip || !img) return;
    const bucket = Math.round(tr.current * 4) / 4;
    const key = `${clip.id}:${bucket}`;
    if (force || tr._frameKey !== key) {
      tr._frameKey = key;
      img.alt = `${clip.title} frame at ${fmtDurT(tr.current)}`;
      img.src = sceneSVG(clip.id, clip.scene, { video: true, t: tr.current });
    }
  }

  function setTrimPositions() {
    const dur = tr.duration || 1;
    const inPct = clamp((tr.inT / dur) * 100, 0, 100);
    const outPct = clamp((tr.outT / dur) * 100, 0, 100);
    const curPct = clamp((tr.current / dur) * 100, 0, 100);
    const range = $('#trimRange'), shadeL = $('#trimShadeL'), shadeR = $('#trimShadeR');
    const hL = $('#trimHandleL'), hR = $('#trimHandleR'), playhead = $('#trimPlayhead');
    if (range) { range.style.left = `${inPct}%`; range.style.width = `${Math.max(0, outPct - inPct)}%`; }
    if (shadeL) shadeL.style.width = `${inPct}%`;
    if (shadeR) { shadeR.style.left = `${outPct}%`; shadeR.style.width = `${Math.max(0, 100 - outPct)}%`; }
    if (hL) { hL.style.left = `${inPct}%`; hL.setAttribute('aria-valuenow', String(tr.inT)); hL.setAttribute('aria-valuetext', fmtDurT(tr.inT)); }
    if (hR) { hR.style.left = `${outPct}%`; hR.setAttribute('aria-valuenow', String(tr.outT)); hR.setAttribute('aria-valuetext', fmtDurT(tr.outT)); }
    if (playhead) playhead.style.left = `${curPct}%`;
    const len = Math.max(0, tr.outT - tr.inT);
    const badge = $('#trimTimeBadge'); if (badge) badge.textContent = `${fmtDurT(tr.current)} / ${fmtDurT(tr.duration)}`;
    const main = $('#trimTimeMain'); if (main) main.textContent = fmtDurT(tr.current);
    const dl = $('#trimDurationLabel'); if (dl) dl.textContent = `Trimmed ${len.toFixed(1)}s, ${fmtDurT(tr.inT)} – ${fmtDurT(tr.outT)}`;
    const rl = $('#trimRangeLabel'); if (rl) rl.textContent = `${fmtDurT(tr.inT)} – ${fmtDurT(tr.outT)}, ${len.toFixed(1)}s`;
    updateTrimCoverUI();
  }

  function renderTrim() {
    const clip = getItem(tr.clipId);
    const root = $('#view-trim');
    if (!clip) { if (root) root.querySelector('.trim-layout').hidden = true; return; }
    const strip = $('#filmstrip');
    if (strip && tr._filmClip !== `${clip.id}:${TRIM_FILM_FRAMES}`) {
      tr._filmClip = `${clip.id}:${TRIM_FILM_FRAMES}`;
      strip.innerHTML = Array.from({ length: TRIM_FILM_FRAMES }, (_, i) => {
        const t = (i / (TRIM_FILM_FRAMES - 1)) * tr.duration;
        return `<img src="${sceneSVG(clip.id, clip.scene, { video: true, t })}" alt="" draggable="false">`;
      }).join('');
    }
    const ruler = $('#timeRuler');
    if (ruler && tr._rulerDur !== tr.duration) {
      tr._rulerDur = tr.duration;
      ruler.innerHTML = Array.from({ length: 5 }, (_, i) => `<span style="left:${i * 25}%">${fmtDur((i / 4) * tr.duration)}</span>`).join('');
    }
    const nameBtn = $('#trimChangeClip');
    if (nameBtn) nameBtn.title = `Change clip, now ${clip.title}`;
    const name = $('#trimClipName'); if (name) name.textContent = clip.title;
    updateTrimFrame(true);
    setTrimPositions();
    updateTrimSoundUI();
    updateTrimPlayUI();
  }

  function loadTrimClip(id) {
    const it = getItem(id);
    if (!it || it.type !== 'video') { toast('Pick a video clip to trim'); return; }
    stopTrimPlayback();
    const dur = Math.max(3, Math.round(it.duration || 10));
    const inT = round1(dur * 0.2);
    const outT = round1(dur * 0.65);
    Object.assign(tr, {
      clipId: id, duration: dur, inT, outT: Math.max(inT + 0.5, outT), current: inT,
      coverT: null, playing: false, _frameKey: '', _rulerDur: 0,
    });
    if (state.view === 'trim') renderTrim();
  }

  function setTrimCover(t) {
    tr.coverT = clamp(round1(t), 0, tr.duration);
    updateTrimCoverUI();
    toast(`Cover frame set at ${fmtDurT(tr.coverT)}`);
  }

  function openTrimCoverSheet() {
    const clip = getItem(tr.clipId);
    if (!clip) return;
    const n = 8;
    const frames = Array.from({ length: n }, (_, i) => tr.inT + ((tr.outT - tr.inT) * i) / (n - 1));
    const html = `<p class="sheet-copy">Pick a cover frame from the trimmed range (${fmtDurT(tr.inT)} – ${fmtDurT(tr.outT)}), or use the playhead at ${fmtDurT(tr.current)}.</p>
      <div class="cover-grid">${frames.map((t) => `<button class="cover-opt" type="button" data-cover="${t.toFixed(2)}" aria-pressed="${tr.coverT != null && Math.abs(tr.coverT - t) < 0.08}" aria-label="Cover frame at ${fmtDurT(t)}"><img src="${sceneSVG(clip.id, clip.scene, { video: true, t })}" alt=""><span class="cover-time">${fmtDurT(t)}</span></button>`).join('')}</div>
      <div class="sheet-actions"><button class="btn btn-secondary" type="button" data-sheet-close>Cancel</button><button class="btn btn-primary" type="button" id="coverPlayhead">${icon('star')}<span>Use playhead frame</span></button></div>`;
    const sheet = openSheet({ title: 'Choose cover frame', html });
    sheet.body.addEventListener('click', (e) => {
      const opt = e.target.closest('[data-cover]');
      if (opt) { const t = Number(opt.dataset.cover); sheet.close(); setTrimCover(t); return; }
      if (e.target.closest('#coverPlayhead')) { const t = tr.current; sheet.close(); setTrimCover(t); }
    });
  }

  function openClipSheet() {
    const clips = trimClips();
    const html = `<p class="sheet-copy">Pick a video to trim in the timeline.</p>
      <div class="sheet-list">${clips.map((c) => `<button class="sheet-row${c.id === tr.clipId ? ' is-selected' : ''}" type="button" data-clip="${c.id}">
        <span class="upload-thumb" style="width:64px;height:44px;border-radius:12px;overflow:hidden;flex:none"><img src="${mediaSrc(c)}" alt="" style="width:100%;height:100%;object-fit:cover;display:block"></span>
        <span class="row-main"><span class="row-title">${esc(c.title)}</span><span class="row-sub">${fmtDur(c.duration)}, ${esc(c.dateLong)}, ${fmtSize(c.sizeMB)}</span></span>
        ${c.id === tr.clipId ? `<span class="row-check">${icon('check')}</span>` : ''}
      </button>`).join('')}</div>`;
    const sheet = openSheet({ title: 'Choose a clip', html });
    sheet.body.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-clip]');
      if (!btn) return;
      sheet.close();
      loadTrimClip(btn.dataset.clip);
      toast(`Loaded “${getItem(btn.dataset.clip).title}”`);
    });
  }

  function saveTrimmedClip(clip, len, est) {
    const copy = {
      ...clip, id: `trim-${Date.now()}`, title: `${clip.title} (trimmed)`, album: 'recent', ...DATES.today,
      duration: len, sizeMB: est, favourite: false, live: false, motion: false, viewOnce: false, consumed: false,
      fileName: clip.fileName.replace(/\.[^.]+$/, '') + '-trimmed.mp4', device: 'Orbit Trim',
      trim: { inT: tr.inT, outT: tr.outT, coverT: tr.coverT },
    };
    state.items.unshift(copy);
    renderViewerHome();
    toast(`Saved trimmed clip to Recent`, { action: { label: 'View', fn: () => openLightbox([copy.id], 0) } });
  }

  function openTrimExport() {
    const clip = getItem(tr.clipId);
    if (!clip) return;
    if (tr.playing) { stopTrimPlayback(); updateTrimPlayUI(); }
    const len = Math.max(0.5, round1(tr.outT - tr.inT));
    const est = Math.round((1.4 + len * 1.15) * 10) / 10;
    if (trimExportTimer) { clearInterval(trimExportTimer); trimExportTimer = null; }
    const html = `<div class="export-status" id="trimExportBody">
        <div class="export-file"><span class="export-file-art">${icon('play')}</span><div class="export-file-info"><strong>${esc(clip.title)}, trimmed.mp4</strong><span>MP4, 1080p, ${len.toFixed(1)}s, about ${fmtSize(est)}</span></div></div>
        <p class="sheet-copy" id="trimExportLabel">Exporting clip…</p>
        <div class="progress" role="progressbar" aria-label="Export progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" id="trimExportWrap"><span id="trimExportBar"></span></div>
        <div class="field-foot"><span id="trimExportPct">0%</span><span>${fmtDurT(len)}</span></div>
      </div>
      <div class="sheet-actions" id="trimExportActions"><button class="btn btn-secondary" type="button" id="trimExportCancel">Cancel export</button></div>`;
    const sheet = openSheet({
      title: 'Export trimmed clip', html,
      onClose: () => { if (trimExportTimer) { clearInterval(trimExportTimer); trimExportTimer = null; } },
    });
    let p = 0;
    trimExportTimer = setInterval(() => {
      if (sheet.closed) { clearInterval(trimExportTimer); trimExportTimer = null; return; }
      p = Math.min(100, p + 8 + Math.random() * 11);
      const bar = sheet.body.querySelector('#trimExportBar');
      if (!bar) { clearInterval(trimExportTimer); trimExportTimer = null; return; }
      bar.style.width = `${p}%`;
      const wrap = sheet.body.querySelector('#trimExportWrap'); if (wrap) wrap.setAttribute('aria-valuenow', String(Math.round(p)));
      const pct = sheet.body.querySelector('#trimExportPct'); if (pct) pct.textContent = `${Math.round(p)}%`;
      if (p >= 100) {
        clearInterval(trimExportTimer); trimExportTimer = null;
        const body = sheet.body.querySelector('#trimExportBody');
        if (body) body.innerHTML = `<div class="export-done"><span class="success-art">${icon('check')}</span><h2 class="title">Clip exported</h2><p class="empty-body">MP4, 1080p, ${len.toFixed(1)}s, about ${fmtSize(est)}</p></div>`;
        const acts = sheet.body.querySelector('#trimExportActions');
        if (acts) acts.innerHTML = `<button class="btn btn-secondary" type="button" data-sheet-close>Close</button><button class="btn btn-primary" type="button" id="trimSaveBtn">${icon('save')}<span>Save to gallery</span></button>`;
        vibrate(10);
      }
    }, 170);
    sheet.body.addEventListener('click', (e) => {
      if (e.target.closest('#trimExportCancel')) {
        if (trimExportTimer) { clearInterval(trimExportTimer); trimExportTimer = null; }
        sheet.close();
        toast('Export cancelled');
      } else if (e.target.closest('#trimSaveBtn')) {
        sheet.close();
        saveTrimmedClip(clip, len, est);
      }
    });
  }

  function initTrim() {
    trimReady = true;
    const timeline = $('#timeline');
    const clipBtn = $('#trimChangeClip');
    clipBtn.innerHTML = `${icon('gallery')}<span id="trimClipName">Change clip</span>`;
    clipBtn.addEventListener('click', openClipSheet);
    $('#trimPlay').addEventListener('click', trimTogglePlay);
    $('#trimStagePlay').addEventListener('click', trimTogglePlay);
    const stage = $('#trimStage');
    stage.addEventListener('click', (e) => { if (!e.target.closest('button')) trimTogglePlay(); });
    $('#trimMute').addEventListener('click', () => { tr.muted = !tr.muted; updateTrimSoundUI(); vibrate(6); });
    $('#trimVolume').addEventListener('input', (e) => { tr.volume = Number(e.target.value); });
    $('#trimCoverBtn').addEventListener('click', openTrimCoverSheet);
    $('#trimExportBtn').addEventListener('click', openTrimExport);

    // Trim handles
    [['#trimHandleL', 'in'], ['#trimHandleR', 'out']].forEach(([sel, kind]) => {
      const el = $(sel);
      el.setAttribute('role', 'slider');
      el.setAttribute('aria-valuemin', '0');
      el.setAttribute('aria-valuemax', String(tr.duration));
      const applyDelta = (t) => {
        if (kind === 'in') {
          tr.inT = clamp(round1(t), 0, round1(tr.outT - 0.5));
          tr.current = tr.inT;
        } else {
          tr.outT = clamp(round1(t), round1(tr.inT + 0.5), tr.duration);
          tr.current = tr.outT;
        }
        updateTrimFrame(true); setTrimPositions();
      };
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault(); e.stopPropagation();
        if (tr.playing) { stopTrimPlayback(); updateTrimPlayUI(); }
        try { el.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
        const move = (ev) => applyDelta(trimTimeFromClientX(ev.clientX));
        const up = () => {
          el.removeEventListener('pointermove', move);
          el.removeEventListener('pointerup', up);
          el.removeEventListener('pointercancel', up);
          vibrate(6);
        };
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
        el.addEventListener('pointercancel', up);
      });
      el.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const delta = e.key === 'ArrowLeft' ? -0.2 : 0.2;
        applyDelta((kind === 'in' ? tr.inT : tr.outT) + delta);
        vibrate(6);
      });
    });

    // Scrubbing
    let scrubId = null;
    const scrubTo = (e) => {
      const t = clamp(trimTimeFromClientX(e.clientX), 0, tr.duration);
      tr.current = t;
      updateTrimFrame(); setTrimPositions();
    };
    timeline.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.trim-handle')) return;
      e.preventDefault();
      if (tr.playing) { stopTrimPlayback(); updateTrimPlayUI(); }
      scrubId = e.pointerId;
      try { timeline.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      scrubTo(e);
    });
    timeline.addEventListener('pointermove', (e) => { if (scrubId === e.pointerId) scrubTo(e); });
    const endScrub = (e) => { if (scrubId === e.pointerId) scrubId = null; };
    timeline.addEventListener('pointerup', endScrub);
    timeline.addEventListener('pointercancel', endScrub);

    const first = trimClips()[0];
    if (first) loadTrimClip(first.id);
    else renderTrim();
  }

  /* ============================================================
     11. Viewer launcher
     ============================================================ */
  function renderViewerHome() {
    const recent = $('#viewerRecent');
    if (!recent) return;
    const media = state.items.filter((i) => i.type !== 'doc');
    recent.innerHTML = media.slice(0, 12).map((it) => `<button class="recent-tile" type="button" data-open-media="${it.id}" aria-label="Open ${esc(it.title)} in viewer">
      <img src="${mediaSrc(it)}" alt="" loading="lazy" style="${mediaImgStyle(it)}">
      ${it.type === 'video' ? `<span class="pill">${icon('play')}${fmtDur(it.duration)}</span>` : ''}
      ${it.favourite ? `<span class="pill pill-fav" aria-hidden="true">${icon('heart')}</span>` : ''}
    </button>`).join('') || '<p class="field-hint">No media yet. Capture a photo in Camera.</p>';
    const docs = state.items.filter((i) => i.type === 'doc');
    $('#viewerFiles').innerHTML = docs.map((d) => {
      const glyph = d.docKind === 'pdf' ? 'file' : d.docKind === 'audio' ? 'music' : 'archive';
      const meta = d.docKind === 'pdf' ? `PDF, ${d.pages} pages, ${fmtSize(d.sizeMB)}` : d.docKind === 'audio' ? `Audio, ${fmtDur(d.duration)}, ${fmtSize(d.sizeMB)}` : `ZIP, ${d.entries} files, ${fmtSize(d.sizeMB)}`;
      return `<button class="file-card" type="button" data-open-doc="${d.id}">
        <span class="file-card-glyph">${icon(glyph)}</span>
        <span class="file-card-info"><span class="file-card-name">${esc(d.title)}</span><span class="file-card-meta">${esc(meta)}, ${esc(d.dateLong)}</span></span>
        ${icon('chevron-right')}
      </button>`;
    }).join('') || '<p class="field-hint">Files moved to Downloads disappear from here.</p>';
  }
  function initViewerEvents() {
    $('#viewerRecent').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-open-media]');
      if (!btn) return;
      const media = state.items.filter((i) => i.type !== 'doc').map((i) => i.id);
      openLightbox(media, Math.max(0, media.indexOf(btn.dataset.openMedia)));
    });
    $('#viewerFiles').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-open-doc]');
      if (!btn) return;
      const docs = state.items.filter((i) => i.type === 'doc').map((i) => i.id);
      openLightbox(docs, Math.max(0, docs.indexOf(btn.dataset.openDoc)));
    });
    $('#viewerOpenAll').addEventListener('click', () => {
      if (!state.items.length) { toast('Nothing to view yet'); return; }
      openLightbox(state.items.map((i) => i.id), 0);
    });
  }

  /* ============================================================
     12. Lightbox / media viewer (custom, no external library)
     ============================================================ */
  const lb = {
    open: false, ids: [], index: 0, scale: 1, panX: 0, panY: 0, dragX: 0, dragY: 0,
    g: null, pointers: new Map(), pinch: null, slideshow: false, slideStart: 0, slideRAF: 0,
    metaOpen: false, revealed: {}, videoPlaying: false, videoT: 0, videoTimer: null,
    audioPlaying: false, audioT: 0, audioTimer: null, audioItemId: null,
    fromIndex: null, fromAnimate: false, prevFocus: null, lastTap: null, zoomHintTimer: null,
  };

  function currentLBItem() { return getItem(lb.ids[lb.index]); }
  function isZoomable(item) {
    if (!item) return false;
    if (item.type === 'doc') return false;
    if (item.viewOnce) return !item.consumed && !!lb.revealed[item.id];
    return true;
  }

  function waveBars(id, n = 52) {
    const r = rng('wave:' + id);
    let html = '';
    for (let i = 0; i < n; i++) {
      const env = 0.45 + 0.55 * Math.abs(Math.sin((i / n) * Math.PI * 3 + 0.4));
      const h = Math.round(clamp((0.25 + r() * 0.75) * env * 100, 12, 100));
      html += `<span style="height:${h}%"></span>`;
    }
    return html;
  }

  function metaRows(item) {
    const typeLabel = item.type === 'video' ? 'Video' : item.type === 'doc'
      ? (item.docKind === 'pdf' ? 'PDF document' : item.docKind === 'audio' ? 'Audio recording' : 'ZIP archive') : 'Photo';
    const dims = item.type === 'doc'
      ? (item.docKind === 'pdf' ? `${item.pages} pages` : item.docKind === 'audio' ? `${fmtDur(item.duration)} audio` : `${item.entries} files`)
      : `${item.dims}${item.type === 'video' ? `, ${fmtDur(item.duration)}` : ''}`;
    const rows = [
      ['File', item.fileName || item.title],
      ['Type', typeLabel],
      ['Captured', item.dateLong],
      ['Device', item.device || 'Orbit Files'],
      ['Details', dims],
      ['Size', fmtSize(item.sizeMB || 0)],
      ['Album', albumName(item.album)],
    ];
    if (item.place) rows.push(['Place', item.place]);
    if (item.viewOnce) rows.push(['Privacy', item.consumed ? 'View once, already opened' : 'View once']);
    if (item.edit) rows.push(['Note', 'Edited copy']);
    if (item.trim) rows.push(['Note', 'Trimmed clip']);
    return rows;
  }

  function docSlideHTML(item) {
    const glyph = item.docKind === 'pdf' ? 'file' : item.docKind === 'audio' ? 'music' : 'archive';
    const metaLine = item.docKind === 'pdf' ? `PDF, ${item.pages} pages, ${fmtSize(item.sizeMB)}`
      : item.docKind === 'audio' ? `Audio, ${fmtDur(item.duration)}, ${fmtSize(item.sizeMB)}`
      : `ZIP, ${item.entries} files, ${fmtSize(item.sizeMB)}`;
    let body = '';
    if (item.docKind === 'pdf') {
      body = `<div class="pdf-sheet" aria-hidden="true">
          <div class="pdf-sheet-head"><strong>Boarding pass</strong><span>ORBIT AIR, 204</span></div>
          <div class="pdf-line"></div><div class="pdf-line short"></div><div class="pdf-block"></div>
          <div class="pdf-line"></div><div class="pdf-line short"></div><div class="pdf-line"></div>
          <div class="pdf-pages"><span>Page 1 of ${item.pages}</span><span>Gate 12, Seat 14A, Departs 09:40</span></div>
        </div>
        <div class="doc-actions">
          <button class="btn btn-primary btn-sm" type="button" data-lbact="open-pdf">${icon('file')}<span>Open PDF</span></button>
          <button class="btn btn-secondary btn-sm" type="button" data-lbact="download">${icon('download')}<span>Download</span></button>
          <button class="btn btn-secondary btn-sm" type="button" data-lbact="share">${icon('share')}<span>Share</span></button>
        </div>`;
    } else if (item.docKind === 'audio') {
      const bars = waveBars(item.id);
      body = `<div class="waveform-wrap"><div class="waveform">${bars}</div><div class="waveform wave-play" style="--wave-p:0%">${bars}</div></div>
        <div class="audio-row">
          <button class="btn btn-primary btn-sm" type="button" data-lbact="play-audio" aria-label="Play audio">${icon('play')}<span>Play</span></button>
          <span class="audio-time">0:00 / ${fmtDur(item.duration)}</span>
        </div>
        <div class="doc-actions">
          <button class="btn btn-secondary btn-sm" type="button" data-lbact="download">${icon('download')}<span>Download</span></button>
          <button class="btn btn-secondary btn-sm" type="button" data-lbact="share">${icon('share')}<span>Share</span></button>
        </div>`;
    } else {
      const entries = [['Moodboard.pdf', '4.2 MB'], ['references/', '9.8 MB'], ['covers/', '3.1 MB'], ['notes.txt', '12 KB']];
      body = `<div class="archive-rows">${entries.map(([n, s], i) => `<div class="archive-row">${icon(i === 1 || i === 2 ? 'folder' : 'file')}<span class="archive-name">${esc(n)}</span><span class="archive-size">${esc(s)}</span></div>`).join('')}</div>
        <div class="doc-actions">
          <button class="btn btn-primary btn-sm" type="button" data-lbact="extract">${icon('archive')}<span>Extract files</span></button>
          <button class="btn btn-secondary btn-sm" type="button" data-lbact="download">${icon('download')}<span>Download</span></button>
          <button class="btn btn-secondary btn-sm" type="button" data-lbact="share">${icon('share')}<span>Share</span></button>
        </div>`;
    }
    return `<div class="lb-doc" data-doc-kind="${item.docKind}">
      <div class="lb-doc-head"><span class="lb-doc-glyph">${icon(glyph)}</span><div class="lb-doc-title"><strong>${esc(item.title)}</strong><span>${esc(metaLine)}, ${esc(item.dateLong)}</span></div></div>
      ${body}
      ${item.caption ? `<p class="sheet-copy">${esc(item.caption)}</p>` : ''}
    </div>`;
  }

  function slideHTML(item, i) {
    if (!item) return `<div class="lb-slide"></div>`;
    if (item.type === 'doc') return `<div class="lb-slide" data-slide="${i}">${docSlideHTML(item)}</div>`;
    if (item.viewOnce && item.consumed) {
      return `<div class="lb-slide" data-slide="${i}">
        <div class="lb-vo-consumed">
          <span class="lb-vo-ring">${icon('lock')}</span>
          <h2 class="title">View-once photo opened</h2>
          <p class="lb-vo-sub">For privacy, this photo was only available once and can't be viewed again.</p>
        </div>
      </div>`;
    }
    const revealed = !!lb.revealed[item.id];
    if (item.viewOnce && !revealed) {
      return `<div class="lb-slide is-hidden-vo" data-slide="${i}">
        <img class="lb-img" src="${mediaSrc(item)}" alt="View-once photo, hidden until revealed" draggable="false" style="${mediaImgStyle(item)}">
        <div class="lb-vo-overlay" data-vo="${item.id}" role="button" tabindex="0" aria-label="View-once photo. Press and hold to reveal.">
          <span class="lb-vo-ring">${icon('lock')}</span>
          <span class="lb-vo-title">View once</span>
          <span class="lb-vo-sub">Press and hold to reveal. It disappears for good once you close it.</span>
        </div>
      </div>`;
    }
    if (item.type === 'video') {
      return `<div class="lb-slide" data-slide="${i}">
        <div class="lb-video">
          <img class="lb-img" src="${mediaSrc(item, 0)}" alt="${esc(item.title)}" draggable="false" style="${mediaImgStyle(item)}">
          <span class="pill lb-media-pill">${icon('play')}Video, ${fmtDur(item.duration)}</span>
          <button class="lb-big-play" type="button" data-lbact="play-video" aria-label="Play video ${esc(item.title)}">${icon('play')}</button>
          <div class="lb-video-progress" aria-hidden="true"><span></span></div>
        </div>
      </div>`;
    }
    return `<div class="lb-slide" data-slide="${i}">
      <img class="lb-img" src="${mediaSrc(item)}" alt="${esc(item.title)}" draggable="false" style="${mediaImgStyle(item)}">
      ${item.viewOnce && revealed ? `<span class="lb-vo-badge">${icon('eye')}Seen once, closes for good</span>` : ''}
    </div>`;
  }

  function bindVOOverlay(overlay, item) {
    if (!overlay || !item) return;
    let timer = null, fired = false;
    const clearHold = () => {
      if (timer) { clearTimeout(timer); timer = null; }
      overlay.classList.remove('is-holding');
    };
    const start = (e) => {
      if (e.button != null && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      try { overlay.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      fired = false;
      overlay.classList.add('is-holding');
      timer = setTimeout(() => {
        timer = null; fired = true;
        lb.revealed[item.id] = true;
        vibrate(14);
        renderLightbox({ animate: false });
        toast('Revealed once. It disappears when you leave.');
      }, 680);
    };
    overlay.addEventListener('pointerdown', start);
    overlay.addEventListener('pointerup', () => { if (!fired) clearHold(); });
    overlay.addEventListener('pointercancel', clearHold);
    overlay.addEventListener('lostpointercapture', () => { if (timer) clearHold(); });
    overlay.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        lb.revealed[item.id] = true;
        renderLightbox({ animate: false });
        toast('Revealed once. It disappears when you leave.');
      }
    });
  }

  function renderMetaLayer() {
    const layer = $('#lbMetaLayer');
    if (!layer) return;
    const item = currentLBItem();
    if (!lb.metaOpen || !item) { layer.hidden = true; layer.innerHTML = ''; layer.onclick = null; return; }
    const rows = metaRows(item);
    layer.hidden = false;
    layer.innerHTML = `<div class="lb-meta-sheet" role="dialog" aria-modal="true" aria-label="Item details" tabindex="-1">
      <span class="sheet-grip" aria-hidden="true"></span>
      <div class="sheet-head"><h2>Details</h2><button class="icon-btn" type="button" data-lbmeta-close aria-label="Close details">${icon('x')}</button></div>
      <dl class="meta-list">${rows.map(([k, v]) => `<div class="meta-row"><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      ${item.caption ? `<p class="meta-caption">${esc(item.caption)}</p>` : ''}
    </div>`;
    layer.onclick = (e) => { if (e.target === layer) closeMeta(); };
  }

  function renderLBChrome() {
    const item = currentLBItem();
    if (!item) return;
    const n = lb.ids.length;
    const top = $('#lbTop');
    if (top) {
      top.innerHTML = `<button class="lb-btn" type="button" data-lbact="close" aria-label="Close viewer" title="Close (Esc)">${icon('x')}</button>
        <div class="lb-title"><span class="lb-name">${esc(item.title)}</span><span class="lb-sub">${esc(item.dateLong)}, ${lb.index + 1} of ${n}</span></div>
        <button class="lb-btn lb-slideshow-btn${lb.slideshow ? ' is-on' : ''}" type="button" data-lbact="slideshow" aria-pressed="${lb.slideshow}" aria-label="${lb.slideshow ? 'Stop slideshow' : 'Start slideshow'}" title="Slideshow (Space)">${icon(lb.slideshow ? 'pause' : 'play')}<span class="lb-label">Slideshow</span></button>
        <button class="lb-btn" type="button" data-lbact="info" aria-label="Item details" aria-expanded="${lb.metaOpen}" title="Details (I)">${icon('info')}</button>`;
    }
    const prog = $('#lbProgress');
    if (prog) prog.innerHTML = lb.ids.map((_, i) => `<span class="${i < lb.index ? 'is-done' : ''}${i === lb.index ? ' is-active' : ''}"></span>`).join('');
    const bottom = $('#lbBottom');
    if (bottom) {
      const fav = !!item.favourite;
      bottom.innerHTML = `<div class="lb-caption-row"><p class="lb-caption">${esc(item.caption || '')}</p><span class="lb-index">${lb.index + 1} / ${n}</span></div>
        <div class="lb-actions" role="group" aria-label="Item actions">
          <button class="lb-action${fav ? ' is-fav' : ''}" type="button" data-lbact="fav" aria-pressed="${fav}" title="Favourite (F)">${icon('heart')}<span>${fav ? 'Favourited' : 'Favourite'}</span></button>
          <button class="lb-action" type="button" data-lbact="download" title="Download">${icon('download')}<span>Download</span></button>
          <button class="lb-action" type="button" data-lbact="share" title="Share">${icon('share')}<span>Share</span></button>
          <button class="lb-action" type="button" data-lbact="copy" title="Copy link">${icon('link')}<span>Copy link</span></button>
          <button class="lb-action" type="button" data-lbact="delete" title="Delete">${icon('trash')}<span>Delete</span></button>
        </div>
        <div class="lb-thumbs" role="group" aria-label="Items in this viewer">${lb.ids.map((sid, i) => {
          const it = getItem(sid); if (!it) return '';
          const active = i === lb.index, doc = it.type === 'doc', viewed = it.viewOnce && it.consumed;
          const glyph = it.docKind === 'pdf' ? 'file' : it.docKind === 'audio' ? 'music' : 'archive';
          return `<button class="lb-thumb${active ? ' is-active' : ''}${doc ? ' is-doc' : ''}${viewed ? ' is-viewed' : ''}" type="button" data-thumb="${i}" aria-label="Item ${i + 1}: ${esc(it.title)}"${active ? ' aria-current="true"' : ''}>${doc ? icon(glyph) : `<img src="${mediaSrc(it)}" alt="" style="${mediaImgStyle(it)}">`}</button>`;
        }).join('')}</div>`;
      const activeThumb = bottom.querySelector('.lb-thumb.is-active');
      if (activeThumb) { try { activeThumb.scrollIntoView({ inline: 'center', block: 'nearest' }); } catch (_) { /* ignore */ } }
    }
    const zb = $('#lbZoomBtns');
    if (zb) zb.hidden = !isZoomable(item);
    renderMetaLayer();
  }

  function renderLightbox(opts = {}) {
    if (!lb.open) return;
    const root = $('#lightbox');
    const stage = $('#lbStage'), track = $('#lbTrack');
    if (!stage || !track) return;
    const item = currentLBItem();
    if (!item) { closeLightbox(); return; }
    const focused = document.activeElement;
    const hadFocus = focused && root.contains(focused) ? focused : null;
    const prevAct = hadFocus && hadFocus.dataset ? hadFocus.dataset.lbact : null;
    const prevThumb = hadFocus && hadFocus.dataset && hadFocus.dataset.thumb != null ? hadFocus.dataset.thumb : null;
    const prevId = hadFocus ? hadFocus.id : null;

    track.innerHTML = lb.ids.map((sid, i) => slideHTML(getItem(sid), i)).join('');
    // Keep off-screen slides out of the tab order and accessibility tree.
    $$('.lb-slide', track).forEach((el, i) => {
      const active = i === lb.index;
      el.toggleAttribute('inert', !active);
      el.setAttribute('aria-hidden', String(!active));
    });
    $$('.lb-vo-overlay', track).forEach((ov) => bindVOOverlay(ov, getItem(ov.dataset.vo)));

    const stageW = stage.clientWidth || window.innerWidth || 360;
    const from = lb.fromIndex != null ? lb.fromIndex : lb.index;
    lb.fromIndex = null;
    track.style.transition = 'none';
    track.style.transform = `translate3d(${-from * stageW}px, 0, 0)`;
    root.style.setProperty('--lb-alpha', '1');

    renderLBChrome();
    applyZoom(false);

    const animate = !!opts.animate && !reducedMotion();
    if (animate) {
      requestAnimationFrame(() => {
        if (!lb.open || lb.g) return;
        track.style.transition = 'transform 320ms cubic-bezier(.22,1.15,.36,1)';
        track.style.transform = `translate3d(${-lb.index * stageW}px, 0, 0)`;
      });
    } else {
      requestAnimationFrame(() => {
        if (!lb.open || lb.g) return;
        track.style.transition = 'none';
        track.style.transform = `translate3d(${-lb.index * stageW}px, 0, 0)`;
      });
    }

    let focusTarget = null;
    if (opts.initial) focusTarget = top_query('[data-lbact="close"]');
    else if (prevAct) focusTarget = root.querySelector(`#lbBottom [data-lbact="${prevAct}"], #lbTop [data-lbact="${prevAct}"]`) || root.querySelector(`[data-lbact="${prevAct}"]`);
    else if (prevThumb != null) focusTarget = root.querySelector(`[data-thumb="${prevThumb}"]`);
    else if (prevId) focusTarget = document.getElementById(prevId);
    if (focusTarget) { try { focusTarget.focus({ preventScroll: true }); } catch (_) { /* ignore */ } }
    function top_query(sel) { return root.querySelector(sel); }
  }

  function stopLBSlideshow() {
    if (lb.slideRAF) { cancelAnimationFrame(lb.slideRAF); lb.slideRAF = 0; }
  }
  function startSlideshowLoop() {
    stopLBSlideshow();
    const step = (ts) => {
      lb.slideRAF = 0;
      if (!lb.open || !lb.slideshow) return;
      if (lb.slideStart == null) lb.slideStart = ts;
      const dur = 3600;
      const span = document.querySelector('.lb-progress span.is-active');
      let p = (ts - lb.slideStart) / dur;
      if (p >= 1) {
        if (span) span.style.setProperty('--p', '1');
        if (lb.ids.length > 1) {
          goTo(lb.index + 1, { wrap: true });
          return;
        }
        lb.slideStart = ts; p = 0;
      }
      if (span) span.style.setProperty('--p', String(clamp(p, 0, 1)));
      lb.slideRAF = requestAnimationFrame(step);
    };
    lb.slideRAF = requestAnimationFrame(step);
  }
  function toggleSlideshow() {
    if (!lb.open) return;
    if (!lb.slideshow && reducedMotion()) {
      toast('Slideshow is off while reduced motion is on. Use the Next and Previous buttons.');
      return;
    }
    lb.slideshow = !lb.slideshow;
    if (lb.slideshow) {
      lb.slideStart = performance.now();
      toast(lb.ids.length > 1 ? 'Slideshow started: 3.6s per item' : 'Slideshow started');
    } else {
      stopLBSlideshow();
      lb.slideStart = 0;
      toast('Slideshow stopped');
    }
    renderLightbox({ animate: false });
    if (lb.slideshow) startSlideshowLoop();
  }

  function stopLBVideo() {
    if (lb.videoTimer) { clearInterval(lb.videoTimer); lb.videoTimer = null; }
    lb.videoPlaying = false; lb.videoT = 0;
    const slide = lb.track && lb.track.children[lb.index];
    if (slide) {
      const btn = slide.querySelector('.lb-big-play'); if (btn) btn.classList.remove('is-playing');
      const bar = slide.querySelector('.lb-video-progress span'); if (bar) bar.style.width = '0%';
    }
  }
  function stopLBAudio(silent = false) {
    if (lb.audioTimer) { clearInterval(lb.audioTimer); lb.audioTimer = null; }
    lb.audioPlaying = false; lb.audioT = 0;
    if (!silent) updateAudioUI();
  }
  function stopLBMedia() {
    stopLBVideo();
    stopLBAudio(true);
  }
  function toggleVideoPlay() {
    const item = currentLBItem();
    if (!item || item.type !== 'video') return;
    const slide = lb.track.children[lb.index];
    const btn = slide ? slide.querySelector('.lb-big-play') : null;
    const bar = slide ? slide.querySelector('.lb-video-progress span') : null;
    stopLBAudio(true);
    if (lb.videoPlaying) { stopLBVideo(); return; }
    lb.videoPlaying = true;
    if (btn) btn.classList.add('is-playing');
    if (lb.videoT >= item.duration - 0.05) lb.videoT = 0;
    const started = performance.now() - lb.videoT * 1000;
    if (lb.videoTimer) clearInterval(lb.videoTimer);
    lb.videoTimer = setInterval(() => {
      if (!lb.open || !lb.videoPlaying) { clearInterval(lb.videoTimer); lb.videoTimer = null; return; }
      const t = (performance.now() - started) / 1000;
      if (t >= item.duration) {
        clearInterval(lb.videoTimer); lb.videoTimer = null;
        lb.videoPlaying = false; lb.videoT = 0;
        if (btn) btn.classList.remove('is-playing');
        if (bar) bar.style.width = '0%';
        return;
      }
      lb.videoT = t;
      if (bar) bar.style.width = `${(t / item.duration) * 100}%`;
    }, 60);
  }
  function updateAudioUI() {
    const item = currentLBItem();
    if (!item || item.type !== 'doc' || item.docKind !== 'audio') return;
    const slide = lb.track && lb.track.children[lb.index];
    if (!slide) return;
    const p = item.duration ? clamp(lb.audioT / item.duration, 0, 1) : 0;
    const wave = slide.querySelector('.wave-play'); if (wave) wave.style.setProperty('--wave-p', `${(p * 100).toFixed(1)}%`);
    const time = slide.querySelector('.audio-time'); if (time) time.textContent = `${fmtDur(Math.floor(lb.audioT))} / ${fmtDur(item.duration)}`;
    const btn = slide.querySelector('[data-lbact="play-audio"]');
    if (btn) {
      btn.innerHTML = `${icon(lb.audioPlaying ? 'pause' : 'play')}<span>${lb.audioPlaying ? 'Pause' : 'Play'}</span>`;
      btn.setAttribute('aria-label', lb.audioPlaying ? 'Pause audio' : 'Play audio');
    }
  }
  function toggleAudioPlay() {
    const item = currentLBItem();
    if (!item || item.type !== 'doc' || item.docKind !== 'audio') return;
    if (lb.audioPlaying) { stopLBAudio(); return; }
    stopLBVideo();
    lb.audioPlaying = true; lb.audioItemId = item.id;
    if (lb.audioT >= item.duration - 0.05) lb.audioT = 0;
    const started = performance.now() - lb.audioT * 1000;
    if (lb.audioTimer) clearInterval(lb.audioTimer);
    lb.audioTimer = setInterval(() => {
      const cur = currentLBItem();
      if (!lb.open || !lb.audioPlaying || !cur || cur.id !== lb.audioItemId) { clearInterval(lb.audioTimer); lb.audioTimer = null; return; }
      const t = (performance.now() - started) / 1000;
      if (t >= cur.duration) {
        clearInterval(lb.audioTimer); lb.audioTimer = null;
        lb.audioPlaying = false; lb.audioT = 0;
        updateAudioUI();
        return;
      }
      lb.audioT = t;
      updateAudioUI();
    }, 80);
    updateAudioUI();
  }

  function seekAudio(frac) {
    const item = currentLBItem();
    if (!item || item.type !== 'doc' || item.docKind !== 'audio') return;
    const wasPlaying = lb.audioPlaying;
    if (wasPlaying) stopLBAudio(true);
    lb.audioT = clamp(frac, 0, 1) * (item.duration || 0);
    if (wasPlaying) toggleAudioPlay(); else updateAudioUI();
  }

  function consumeCurrentViewOnce() {
    const it = currentLBItem();
    if (it && it.viewOnce && lb.revealed[it.id] && !it.consumed) it.consumed = true;
  }
  function consumeAllRevealed() {
    Object.keys(lb.revealed).forEach((id) => {
      const it = getItem(id);
      if (it && it.viewOnce && lb.revealed[id]) it.consumed = true;
    });
  }

  function goTo(newIndex, { wrap = false } = {}) {
    if (!lb.open) return;
    const n = lb.ids.length;
    if (!n) return;
    if (wrap) newIndex = ((newIndex % n) + n) % n;
    else newIndex = clamp(newIndex, 0, n - 1);
    if (newIndex === lb.index) return;
    consumeCurrentViewOnce();
    stopLBMedia(); stopLBAudio(true);
    const prev = lb.index;
    lb.fromIndex = prev; lb.index = newIndex;
    lb.scale = 1; lb.panX = 0; lb.panY = 0; lb.dragX = 0; lb.dragY = 0;
    lb.g = null; lb.pointers.clear(); lb.pinch = null; lb.lastTap = null;
    lb.metaOpen = false;
    const root = $('#lightbox'); if (root) root.style.setProperty('--lb-alpha', '1');
    if (lb.slideshow) { lb.slideStart = performance.now(); }
    renderLightbox({ animate: !reducedMotion() });
    if (lb.slideshow) startSlideshowLoop();
    vibrate(6);
  }

  function toggleMeta() {
    if (!lb.open) return;
    lb.metaOpen = !lb.metaOpen;
    renderMetaLayer();
    const info = document.querySelector('#lbTop [data-lbact="info"]');
    if (info) info.setAttribute('aria-expanded', String(lb.metaOpen));
    if (lb.metaOpen) {
      const btn = document.querySelector('#lbMetaLayer [data-lbmeta-close]');
      if (btn) { try { btn.focus({ preventScroll: true }); } catch (_) { /* ignore */ } }
    } else if (info) { try { info.focus({ preventScroll: true }); } catch (_) { /* ignore */ } }
  }
  function closeMeta() {
    if (!lb.metaOpen) return;
    lb.metaOpen = false;
    renderMetaLayer();
    const info = document.querySelector('#lbTop [data-lbact="info"]');
    if (info) { info.setAttribute('aria-expanded', 'false'); try { info.focus({ preventScroll: true }); } catch (_) { /* ignore */ } }
  }

  function applyZoom(animate) {
    if (!lb.open) return;
    const slide = lb.track ? lb.track.children[lb.index] : null;
    const img = slide ? slide.querySelector('.lb-img') : null;
    const zoomed = lb.scale > 1.001 || Math.abs(lb.panX) > 0.5 || Math.abs(lb.panY) > 0.5;
    if (img) {
      img.style.transition = (animate && !reducedMotion()) ? 'transform 280ms cubic-bezier(.34,1.25,.64,1)' : 'none';
      img.style.transform = zoomed ? `translate3d(${lb.panX}px, ${lb.panY}px, 0) scale(${lb.scale})` : '';
    }
    const pill = $('#lbZoomPill');
    if (pill) { const show = lb.scale > 1.02; pill.hidden = !show; pill.textContent = `${lb.scale.toFixed(1)}×`; }
    const reset = document.querySelector('.lb-zoom-reset');
    if (reset) { reset.textContent = lb.scale > 1.02 ? `${lb.scale.toFixed(1)}×` : '1×'; reset.title = lb.scale > 1.02 ? 'Reset zoom (0)' : 'Zoom: 1×'; }
  }
  function clampPan() {
    if (lb.scale <= 1.001) { lb.panX = 0; lb.panY = 0; return; }
    const slide = lb.track && lb.track.children[lb.index];
    const img = slide ? slide.querySelector('.lb-img') : null;
    const w = (img && img.clientWidth) || 300;
    const h = (img && img.clientHeight) || 300;
    const maxX = Math.max(0, (w * (lb.scale - 1)) / 2 + 24);
    const maxY = Math.max(0, (h * (lb.scale - 1)) / 2 + 24);
    lb.panX = clamp(lb.panX, -maxX, maxX);
    lb.panY = clamp(lb.panY, -maxY, maxY);
  }
  function zoomAt(newScale, fx, fy) {
    const s = clamp(newScale, 1, 4);
    if (s <= 1.001) { lb.scale = 1; lb.panX = 0; lb.panY = 0; return; }
    fx = fx || 0; fy = fy || 0;
    if (lb.scale <= 1.001) {
      lb.panX = fx * (1 - s); lb.panY = fy * (1 - s);
    } else {
      const r = s / lb.scale;
      lb.panX = fx - (fx - lb.panX) * r;
      lb.panY = fy - (fy - lb.panY) * r;
    }
    lb.scale = s;
    clampPan();
  }
  function zoomBy(factor) {
    const item = currentLBItem();
    if (!isZoomable(item)) return;
    zoomAt(lb.scale * factor, 0, 0);
    applyZoom(true);
    vibrate(6);
  }
  function resetZoom(animate) {
    lb.scale = 1; lb.panX = 0; lb.panY = 0;
    applyZoom(animate);
  }

  function setTrackBaseTransform() {
    const stage = $('#lbStage'), track = $('#lbTrack');
    if (!stage || !track) return;
    track.style.transition = 'none';
    track.style.transform = `translate3d(${-lb.index * stage.clientWidth}px, 0, 0)`;
  }

  /* Pointer gestures: swipe carousel, drag-down dismiss, pan & pinch zoom, double-tap zoom */
  function lbPointerDown(e) {
    if (!lb.open || lb.metaOpen) return;
    if (e.target.closest('button, .lb-vo-overlay, .lb-doc, .lb-vo-consumed')) return;
    const stage = e.currentTarget;
    try { stage.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    lb.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const item = currentLBItem();
    const now = performance.now();
    if (lb.pointers.size === 2) {
      if (!isZoomable(item)) { lb.pointers.delete(e.pointerId); return; }
      const pts = Array.from(lb.pointers.values());
      lb.pinch = { dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1, scale: lb.scale, panX: lb.panX, panY: lb.panY };
      if (lb.g) lb.g.mode = 'pinch';
      lb.dragX = 0; lb.dragY = 0;
      lb.track.style.transition = 'none';
      const root = $('#lightbox'); if (root) root.style.setProperty('--lb-alpha', '1');
      setTrackBaseTransform();
      return;
    }
    if (lb.pointers.size === 1) {
      const stageW = $('#lbStage').clientWidth || window.innerWidth;
      lb.g = {
        id: e.pointerId, startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY, lastT: now,
        startPanX: lb.panX, startPanY: lb.panY, startTime: now, moved: false,
        mode: lb.scale > 1.01 ? 'pan' : 'pending', vx: 0, vy: 0, stageW,
      };
      lb.track.style.transition = 'none';
    }
  }

  function lbPointerMove(e) {
    if (!lb.open) return;
    const p = lb.pointers.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX; p.y = e.clientY;
    const stage = e.currentTarget;
    const item = currentLBItem();
    if (lb.pointers.size >= 2 && lb.pinch && isZoomable(item)) {
      const pts = Array.from(lb.pointers.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
      const ns = clamp(lb.pinch.scale * (dist / lb.pinch.dist), 1, 4);
      lb.scale = ns;
      if (ns <= 1.001) { lb.panX = 0; lb.panY = 0; } else { lb.panX = lb.pinch.panX; lb.panY = lb.pinch.panY; clampPan(); }
      if (lb.g) { lb.g.mode = 'pinch'; lb.g.moved = true; }
      applyZoom(false);
      return;
    }
    const g = lb.g;
    if (!g || g.id !== e.pointerId) return;
    const now = performance.now();
    const dt = Math.max(1, now - g.lastT);
    g.vx = (e.clientX - g.lastX) / dt; g.vy = (e.clientY - g.lastY) / dt;
    g.lastX = e.clientX; g.lastY = e.clientY; g.lastT = now;
    const dx = e.clientX - g.startX, dy = e.clientY - g.startY;

    if (g.mode === 'pan') {
      if (Math.hypot(dx, dy) > 2) g.moved = true;
      lb.panX = g.startPanX + dx; lb.panY = g.startPanY + dy;
      clampPan(); applyZoom(false);
      return;
    }
    if (g.mode === 'pending') {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      g.moved = true;
      if (Math.abs(dx) > Math.abs(dy) * 1.05) g.mode = 'swipe';
      else if (dy > 0) g.mode = 'dismiss';
      else g.mode = 'blocked';
      if (g.mode === 'blocked') return;
    }
    if (g.mode === 'swipe') {
      let d = dx;
      const atStart = lb.index === 0 && dx > 0;
      const atEnd = lb.index === lb.ids.length - 1 && dx < 0;
      if (atStart || atEnd) d = dx * 0.32;
      lb.dragX = d; lb.dragY = 0;
      lb.track.style.transform = `translate3d(${-lb.index * g.stageW + d}px, 0, 0)`;
      return;
    }
    if (g.mode === 'dismiss') {
      if (lb.scale > 1.01) return;
      lb.dragY = Math.max(0, dy); lb.dragX = 0;
      const prog = clamp(lb.dragY / ((stage.clientHeight || 600) * 0.45), 0, 1);
      lb.track.style.transform = `translate3d(${-lb.index * g.stageW}px, ${lb.dragY}px, 0) scale(${1 - prog * 0.14})`;
      const root = $('#lightbox'); if (root) root.style.setProperty('--lb-alpha', String(1 - prog * 0.82));
    }
  }

  function lbPointerUp(e) {
    if (!lb.open) return;
    if (!lb.pointers.has(e.pointerId)) return;
    lb.pointers.delete(e.pointerId);
    const stage = e.currentTarget;
    const g = lb.g;
    const stageW = stage.clientWidth || window.innerWidth;

    if (lb.pinch) {
      if (lb.pointers.size >= 2) return;
      if (lb.pointers.size === 1) {
        const entry = Array.from(lb.pointers.entries())[0];
        const rp = entry[1];
        lb.pinch = null;
        lb.g = {
          id: entry[0], startX: rp.x, startY: rp.y, lastX: rp.x, lastY: rp.y, lastT: performance.now(),
          startPanX: lb.panX, startPanY: lb.panY, startTime: performance.now(), moved: true,
          mode: lb.scale > 1.01 ? 'pan' : 'pending', vx: 0, vy: 0, stageW,
        };
        if (lb.scale < 1.05) { resetZoom(true); }
        return;
      }
      lb.pinch = null; lb.g = null;
      if (lb.scale < 1.05) resetZoom(true); else applyZoom(true);
      return;
    }
    if (!g || g.id !== e.pointerId) return;
    lb.g = null;

    if (g.mode === 'swipe') {
      const dx = lb.dragX;
      const threshold = Math.min(120, stageW * 0.2);
      const goNext = (dx < -threshold || g.vx < -0.45) && lb.index < lb.ids.length - 1;
      const goPrev = (dx > threshold || g.vx > 0.45) && lb.index > 0;
      lb.dragX = 0;
      if (goNext || goPrev) {
        goTo(lb.index + (goNext ? 1 : -1));
      } else {
        lb.track.style.transition = reducedMotion() ? 'none' : 'transform 280ms cubic-bezier(.34,1.25,.64,1)';
        lb.track.style.transform = `translate3d(${-lb.index * stageW}px, 0, 0)`;
        setTimeout(() => { if (lb.open && !lb.g && lb.dragX === 0) lb.track.style.transition = 'none'; }, 300);
      }
      return;
    }
    if (g.mode === 'dismiss') {
      if (lb.dragY > 96 || g.vy > 0.55) { closeLightbox(); return; }
      lb.dragY = 0;
      lb.track.style.transition = reducedMotion() ? 'none' : 'transform 280ms cubic-bezier(.34,1.25,.64,1)';
      lb.track.style.transform = `translate3d(${-lb.index * stageW}px, 0, 0)`;
      const root = $('#lightbox'); if (root) root.style.setProperty('--lb-alpha', '1');
      setTimeout(() => { if (lb.open && !lb.g && lb.dragY === 0) lb.track.style.transition = 'none'; }, 300);
      return;
    }
    if (g.mode === 'pending' && !g.moved && performance.now() - g.startTime < 340) {
      const item = currentLBItem();
      if (!isZoomable(item)) return;
      const now = performance.now();
      if (lb.lastTap && now - lb.lastTap.t < 340 && Math.hypot(e.clientX - lb.lastTap.x, e.clientY - lb.lastTap.y) < 36) {
        lb.lastTap = null;
        const rect = stage.getBoundingClientRect();
        const fx = e.clientX - (rect.left + rect.width / 2);
        const fy = e.clientY - (rect.top + rect.height / 2);
        if (lb.scale > 1.2) { resetZoom(true); }
        else { zoomAt(2.5, fx, fy); applyZoom(true); vibrate(8); }
      } else {
        lb.lastTap = { t: now, x: e.clientX, y: e.clientY };
      }
    }
  }

  function lbWheel(e) {
    if (!lb.open) return;
    const item = currentLBItem();
    if (e.ctrlKey || e.metaKey) {
      if (!isZoomable(item)) return;
      e.preventDefault();
      const stage = e.currentTarget;
      const rect = stage.getBoundingClientRect();
      const fx = e.clientX - (rect.left + rect.width / 2);
      const fy = e.clientY - (rect.top + rect.height / 2);
      const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
      zoomAt(lb.scale * factor, fx, fy);
      applyZoom(false);
    }
  }

  function lbAction(action) {
    if (!lb.open) return;
    const item = currentLBItem();
    if (!item && action !== 'close') return;
    switch (action) {
      case 'close': closeLightbox(); break;
      case 'prev': goTo(lb.index - 1); break;
      case 'next': goTo(lb.index + 1); break;
      case 'slideshow': toggleSlideshow(); break;
      case 'info': toggleMeta(); break;
      case 'fav': {
        item.favourite = !item.favourite;
        toast(item.favourite ? 'Added to favourites' : 'Removed from favourites');
        vibrate(8);
        renderLightbox({ animate: false });
        renderViewerHome();
        break;
      }
      case 'download': {
        toast(`Downloading ${item.fileName || item.title}…`);
        setTimeout(() => { if (lb.open) toast(`Saved ${item.fileName || item.title} to device (demo)`); }, 850);
        break;
      }
      case 'share': openShareSheet([item.id], { overLightbox: true }); break;
      case 'copy': copyText(shareLink(item)); toast('Link copied'); break;
      case 'delete':
        openDeleteSheet([item.id], { overLightbox: true, onDeleted: () => lbAfterDelete([item.id]) });
        break;
      case 'zoom-in': zoomBy(1.4); break;
      case 'zoom-out': zoomBy(1 / 1.4); break;
      case 'zoom-reset': resetZoom(true); break;
      case 'play-video': toggleVideoPlay(); break;
      case 'play-audio': toggleAudioPlay(); break;
      case 'open-pdf': toast(`Opening ${item.fileName} in reader (demo)`); break;
      case 'extract': toast(`Extracted ${item.entries || 'all'} files to Downloads (demo)`); break;
    }
  }

  function onLightboxClick(e) {
    if (!lb.open) return;
    if (e.target.closest('[data-lbmeta-close]')) { closeMeta(); return; }
    if (e.target.closest('[data-vo]')) return;
    const act = e.target.closest('[data-lbact]');
    if (act) { e.preventDefault(); lbAction(act.dataset.lbact); return; }
    const th = e.target.closest('[data-thumb]');
    if (th) { goTo(Number(th.dataset.thumb)); return; }
    const wave = e.target.closest('.waveform-wrap');
    if (wave) {
      const r = wave.getBoundingClientRect();
      if (r.width > 0) seekAudio((e.clientX - r.left) / r.width);
    }
  }

  function openLightbox(ids, startIndex = 0) {
    ids = (ids || []).filter((id) => getItem(id));
    if (!ids.length) { toast('Nothing to show in the viewer'); return; }
    if (lb.open) closeLightbox();
    stopLBSlideshow();
    if (lb.videoTimer) { clearInterval(lb.videoTimer); lb.videoTimer = null; }
    if (lb.audioTimer) { clearInterval(lb.audioTimer); lb.audioTimer = null; }
    Object.assign(lb, {
      open: true, ids, index: clamp(startIndex, 0, ids.length - 1), scale: 1, panX: 0, panY: 0, dragX: 0, dragY: 0,
      g: null, pointers: new Map(), pinch: null, slideshow: false, slideStart: 0, slideRAF: 0,
      metaOpen: false, revealed: {}, videoPlaying: false, videoT: 0, videoTimer: null,
      audioPlaying: false, audioT: 0, audioTimer: null, audioItemId: null, fromIndex: null, fromAnimate: false,
      lastTap: null,
    });
    lb.prevFocus = document.activeElement;
    document.body.style.overflow = 'hidden';
    const root = $('#lightbox');
    root.hidden = false;
    syncModalInert();
    root.style.setProperty('--lb-alpha', '1');
    root.innerHTML = `<div class="lb-stage" id="lbStage"><div class="lb-track" id="lbTrack"></div></div>
      <button class="lb-btn lb-nav lb-prev" type="button" data-lbact="prev" aria-label="Previous item" title="Previous item (Left arrow)">${icon('chevron-left')}</button>
      <button class="lb-btn lb-nav lb-next" type="button" data-lbact="next" aria-label="Next item" title="Next item (Right arrow)">${icon('chevron-right')}</button>
      <div id="lbZoomPill" class="lb-zoom-pill" hidden></div>
      <div class="lb-zoom-btns" id="lbZoomBtns" hidden>
        <button class="lb-btn" type="button" data-lbact="zoom-in" aria-label="Zoom in" title="Zoom in (+)">${icon('zoom-in')}</button>
        <button class="lb-btn" type="button" data-lbact="zoom-out" aria-label="Zoom out" title="Zoom out (−)">${icon('zoom-out')}</button>
        <button class="lb-btn lb-zoom-reset" type="button" data-lbact="zoom-reset" aria-label="Reset zoom" title="Reset zoom (0)">1×</button>
      </div>
      <div class="lb-progress" id="lbProgress" aria-hidden="true"></div>
      <header class="lb-top" id="lbTop"></header>
      <div class="lb-bottom" id="lbBottom"></div>
      <div class="lb-meta-layer" id="lbMetaLayer" hidden></div>`;
    const stage = $('#lbStage');
    lb.stage = stage;
    lb.track = $('#lbTrack');
    stage.addEventListener('pointerdown', lbPointerDown);
    stage.addEventListener('pointermove', lbPointerMove);
    stage.addEventListener('pointerup', lbPointerUp);
    stage.addEventListener('pointercancel', lbPointerUp);
    stage.addEventListener('wheel', lbWheel, { passive: false });
    renderLightbox({ initial: true, animate: false });
  }

  function lbAfterDelete(ids) {
    if (!lb.open) return;
    lb.ids = lb.ids.filter((id) => !ids.includes(id));
    if (!lb.ids.length) { closeLightbox(); return; }
    stopLBMedia(); stopLBSlideshow();
    const wasSlideshow = lb.slideshow;
    lb.index = clamp(lb.index, 0, lb.ids.length - 1);
    lb.fromIndex = null; lb.scale = 1; lb.panX = 0; lb.panY = 0; lb.g = null; lb.pointers.clear(); lb.pinch = null; lb.metaOpen = false;
    renderLightbox({ animate: false });
    if (wasSlideshow) { lb.slideStart = performance.now(); startSlideshowLoop(); }
  }

  function closeLightbox() {
    if (!lb.open) return;
    consumeCurrentViewOnce();
    consumeAllRevealed();
    stopLBMedia();
    stopLBSlideshow();
    lb.open = false; lb.slideshow = false; lb.metaOpen = false;
    lb.pointers.clear(); lb.g = null; lb.pinch = null; lb.fromIndex = null;
    document.body.style.overflow = '';
    const root = $('#lightbox');
    root.hidden = true; root.innerHTML = '';
    root.style.setProperty('--lb-alpha', '1');
    syncModalInert();
    lb.track = null; lb.stage = null;
    const prev = lb.prevFocus;
    lb.prevFocus = null;
    renderCurrentView();
    renderViewerHome();
    if (prev && document.contains(prev)) { try { prev.focus({ preventScroll: true }); } catch (_) { /* ignore */ } }
  }

  function trapTab(e, container) {
    const f = $$('button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])', container)
      .filter((el) => el.getClientRects().length > 0);
    if (!f.length) { e.preventDefault(); return; }
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && (document.activeElement === first || !container.contains(document.activeElement))) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && (document.activeElement === last || !container.contains(document.activeElement))) { e.preventDefault(); first.focus(); }
  }

  function initLightboxGlobal() {
    const root = $('#lightbox');
    root.addEventListener('click', onLightboxClick);
    root.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('resize', () => {
      if (!lb.open || !lb.track) return;
      if (!lb.g) { lb.track.style.transition = 'none'; lb.track.style.transform = `translate3d(${-lb.index * ($('#lbStage').clientWidth || window.innerWidth)}px, 0, 0)`; }
    });
  }

  /* ============================================================
     13. Navigation, global keys & bootstrap
     ============================================================ */
  const editorPhoto = () => state.items.find((i) => i.type === 'photo');
  const isTypingTarget = (target) => {
    if (!target) return false;
    const tag = (target.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || target.isContentEditable;
  };

  function renderCurrentView() {
    switch (state.view) {
      case 'gallery': renderGallery(); break;
      case 'picker': renderPicker(); break;
      case 'camera': renderCamera(); break;
      case 'editor': if (editorReady) renderEditor(); break;
      case 'trim': if (trimReady) renderTrim(); break;
      case 'viewer': renderViewerHome(); break;
    }
  }

  function showView(view) {
    if (state.view === view) {
      if (view === 'gallery') renderGallery();
      else if (view === 'viewer') renderViewerHome();
      return;
    }
    const prev = state.view;
    if (prev === 'camera' && view !== 'camera') leaveCamera();
    if (prev === 'trim' && view !== 'trim') { stopTrimPlayback(); if (trimReady) updateTrimPlayUI(); }
    state.view = view;
    $$('.view').forEach((sec) => { sec.hidden = sec.dataset.view !== view; });
    $$('.nav-btn, .dock-btn').forEach((btn) => {
      if (btn.dataset.view === view) btn.setAttribute('aria-current', 'page'); else btn.removeAttribute('aria-current');
    });
    if (view === 'gallery') renderGallery();
    else if (view === 'picker') renderPicker();
    else if (view === 'camera') renderCamera();
    else if (view === 'editor') { if (!editorReady) initEditor(); else renderEditor(); }
    else if (view === 'trim') { if (!trimReady) initTrim(); else renderTrim(); }
    else if (view === 'viewer') renderViewerHome();
    window.scrollTo(0, 0);
  }
  const setView = showView;

  function onGlobalKeydown(e) {
    if (activeSheet) return; // the open sheet handles Esc + Tab
    if (lb.open) {
      if (lb.metaOpen) {
        if (e.key === 'Escape') { e.preventDefault(); closeMeta(); }
        else if (e.key === 'Tab') trapTab(e, $('#lbMetaLayer'));
        return;
      }
      if (e.key === 'Tab') { trapTab(e, $('#lightbox')); return; }
      switch (e.key) {
        case 'Escape': e.preventDefault(); closeLightbox(); break;
        case 'ArrowLeft': e.preventDefault(); goTo(lb.index - 1); break;
        case 'ArrowRight': e.preventDefault(); goTo(lb.index + 1); break;
        case '+': case '=': e.preventDefault(); zoomBy(1.4); break;
        case '-': case '_': e.preventDefault(); zoomBy(1 / 1.4); break;
        case '0': e.preventDefault(); resetZoom(true); break;
        case ' ':
          if (e.target.closest && e.target.closest('button, a, input, select, textarea, [role="button"]')) return; // let Space activate the focused control
          e.preventDefault(); toggleSlideshow(); break;
        case 'i': case 'I': e.preventDefault(); toggleMeta(); break;
        case 'f': case 'F': e.preventDefault(); lbAction('fav'); break;
        case 'Home': e.preventDefault(); goTo(0); break;
        case 'End': e.preventDefault(); goTo(lb.ids.length - 1); break;
      }
      return;
    }
    const typing = isTypingTarget(e.target);
    if (state.view === 'gallery') {
      if (e.key === 'Escape' && state.selecting && !typing) { e.preventDefault(); setSelecting(false); return; }
      if (e.key === '/' && !typing) { e.preventDefault(); const s = $('#gallerySearch'); if (s) s.focus(); return; }
      if ((e.key === 's' || e.key === 'S') && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); setSelecting(!state.selecting); return; }
    }
    if (state.view === 'trim' && e.code === 'Space' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey
      && !(e.target.closest && e.target.closest('button, a, input, select, textarea, [role="button"], [role="slider"], [role="tab"]'))) {
      e.preventDefault();
      trimTogglePlay();
    }
  }

  function initGalleryEvents() {
    const grid = galleryEl();
    $('#albumRow').addEventListener('click', (e) => {
      const card = e.target.closest('[data-album]');
      if (!card) return;
      const id = card.dataset.album;
      state.album = state.album === id ? null : id;
      state.selected.clear(); state.selecting = false; state.lastPickedId = null;
      renderGallery();
      vibrate(6);
    });
    $('#albumBack').addEventListener('click', () => { state.album = null; state.selected.clear(); state.selecting = false; renderGallery(); });
    $('#filterChips').addEventListener('click', (e) => {
      const chip = e.target.closest('[data-filter]');
      if (!chip) return;
      state.filter = chip.dataset.filter;
      state.selected.clear();
      renderGallery();
      vibrate(6);
    });
    const search = $('#gallerySearch');
    search.addEventListener('input', () => {
      state.query = search.value;
      renderGallery();
    });
    $('#gallerySearchClear').addEventListener('click', () => {
      state.query = ''; search.value = ''; renderGallery(); search.focus();
    });
    $('#densityToggle').addEventListener('click', () => {
      const order = ['comfortable', 'compact', 'large'];
      state.density = order[(order.indexOf(state.density) + 1) % order.length];
      renderGallery();
      toast(`Grid density: ${state.density}`);
      vibrate(6);
    });
    $('#galleryReload').addEventListener('click', () => {
      if (state.loading) return;
      state.loading = true;
      renderGallery();
      setTimeout(() => {
        state.loading = false;
        renderGallery();
        toast('Library refreshed');
      }, 850);
    });
    $('#gallerySelectToggle').addEventListener('click', () => setSelecting(!state.selecting));
    $('#selectionBar').addEventListener('click', (e) => {
      const bulk = e.target.closest('[data-bulk]');
      if (bulk) {
        const ids = selectedIds();
        if (!ids.length) return;
        const act = bulk.dataset.bulk;
        if (act === 'move') openMoveSheet(ids);
        else if (act === 'share') openShareSheet(ids);
        else if (act === 'export') openExportSheet(ids);
        else if (act === 'delete') openDeleteSheet(ids);
        return;
      }
      if (e.target.closest('#selectAllBtn')) {
        const ids = selectableVisibleIds();
        const allSelected = ids.length > 0 && ids.every((id) => state.selected.has(id));
        if (allSelected) state.selected.clear(); else ids.forEach((id) => state.selected.add(id));
        renderGallery();
      } else if (e.target.closest('#deselectAllBtn')) {
        state.selected.clear(); state.lastPickedId = null; renderGallery();
      }
    });
    grid.addEventListener('click', (e) => {
      const tile = e.target.closest('.tile');
      if (!tile) return;
      if (gallerySuppressClick) { gallerySuppressClick = false; return; }
      galleryTileClick(tile.dataset.id, e);
    });
    $('#galleryEmpty').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-empty-act]');
      if (!btn) return;
      const act = btn.dataset.emptyAct;
      if (act === 'clear-search') { state.query = ''; state.query = ''; const s = $('#gallerySearch'); if (s) s.value = ''; renderGallery(); }
      else if (act === 'clear-filters') { state.filter = 'all'; renderGallery(); }
      else if (act === 'all-albums') { state.album = null; state.filter = 'all'; renderGallery(); }
      else if (act === 'open-camera') { setView('camera'); }
    });
  }

  function initGlobal() {
    initTheme();
    initDataSaver();
    state.items = seedItems();
    state.picker.timer = null;
    initGalleryDrag();
    initGalleryEvents();
    initPickerSortables();
    initPickerEvents();
    initCameraEvents();
    initViewerEvents();
    initLightboxGlobal();
    $('#themeToggle').addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      vibrate(6);
    });
    $('#saverToggle').addEventListener('click', () => {
      applyDataSaver(!state.dataSaver);
      vibrate(6);
      renderCurrentView();
      renderViewerHome();
      renderAlbums();
      toast(state.dataSaver ? 'Data saver on. Thumbnails load at 40% resolution.' : 'Data saver off. Full quality thumbnails.');
    });
    $$('.nav-btn, .dock-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.view === state.view) { window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' }); return; }
        if (btn.dataset.view === 'picker' && state.view !== 'picker' && state.picker.step === 3 && state.picker.uploads.every((u) => u.status === 'done')) {
          pickerReset();
        }
        setView(btn.dataset.view);
      });
    });
    document.addEventListener('keydown', onGlobalKeydown);
    window.addEventListener('pagehide', () => { camClearTimers(); stopTrimPlayback(); if (state.picker.timer) clearInterval(state.picker.timer); });
    state.view = null;
    showView('gallery');
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initGlobal);
  else initGlobal();
})();

