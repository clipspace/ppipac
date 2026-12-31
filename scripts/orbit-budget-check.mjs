#!/usr/bin/env node
/* Orbit performance budget checker — zero dependencies, Node >= 18.
 *
 * Scans a `web/` tree (source or built output), measures raw + gzip + brotli
 * sizes for HTML/CSS/JS (and raw sizes for fonts/images) and enforces the
 * transfer budgets documented in docs/ORBIT-PERFORMANCE.md.
 *
 * Usage:
 *   node scripts/orbit-budget-check.mjs
 *   node scripts/orbit-budget-check.mjs --root web/dist --json --limit 5
 *   node scripts/orbit-budget-check.mjs --js-br 48 --css-br 28 --html-br 9
 *
 * Exit codes: 0 = all budgets pass, 1 = at least one budget failed,
 *             2 = bad arguments / missing root.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');

const KB = 1024;

/* Budgets in KB. Defaults mirror docs/ORBIT-PERFORMANCE.md §2.
 * `0` disables that individual check. */
const DEFAULT_BUDGETS = {
  'html-raw': 40,
  'html-br': 12,
  'css-raw': 224,
  'css-br': 36,
  'js-raw': 320,
  'js-br': 72,
  'vendor-raw': 256,
  'vendor-br': 96,
  'font-raw': 128,
  'font-br': 128,
  'image-kb': 150,
  'optional-raw': 1536,
  'optional-br': 384,
};

const TEXT_CATEGORIES = new Set(['html', 'css', 'js', 'vendor', 'optional']);

function parseArgs(argv) {
  const opts = {
    root: path.join(REPO, 'web'),
    json: false,
    limit: 10,
    includeOptional: false,
    help: false,
    budgets: { ...DEFAULT_BUDGETS },
  };
  const budgetKeys = new Set(Object.keys(DEFAULT_BUDGETS));
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') { opts.json = true; continue; }
    if (arg === '--include-optional') { opts.includeOptional = true; continue; }
    if (arg === '--help' || arg === '-h') { opts.help = true; continue; }
    if (arg === '--root') {
      const value = argv[++i];
      if (!value) throw new Error('--root needs a path');
      opts.root = path.resolve(process.cwd(), value);
      continue;
    }
    if (arg === '--limit') {
      const value = Number(argv[++i]);
      if (!Number.isInteger(value) || value < 0) throw new Error('--limit needs a non-negative integer');
      opts.limit = value;
      continue;
    }
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      if (!budgetKeys.has(key)) throw new Error(`unknown option: ${arg}`);
      const value = Number(argv[++i]);
      if (!Number.isFinite(value) || value < 0) throw new Error(`${arg} needs a number >= 0 (KB)`);
      opts.budgets[key] = value;
      continue;
    }
    throw new Error(`unexpected argument: ${arg}`);
  }
  return opts;
}

function helpText() {
  return `Orbit performance budget checker

Usage: node scripts/orbit-budget-check.mjs [options]

Options:
  --root <dir>            web root to scan (default: <repo>/web)
  --json                  machine-readable output (no table)
  --limit <n>             number of top offenders to print (default 10, 0 = off)
  --include-optional      also enforce optional budget (catalog/lab/prototypes)
  --html-raw/-br <KB>     HTML budget (raw / brotli)      default 40 / 12
  --css-raw/-br <KB>      CSS budget  (raw / brotli)      default 224 / 36
  --js-raw/-br <KB>       JS budget   (raw / brotli)      default 320 / 72
  --vendor-raw/-br <KB>   vendor budget (separate)        default 256 / 96
  --font-raw/-br <KB>     font budget                     default 128 / 128
  --image-kb <KB>         max size of a single image      default 150
  --optional-raw/-br <KB> optional budget (needs --include-optional)
                                                          default 1536 / 384
  -h, --help              show this help
`;
}

/* Classify a web-relative path into a budget bucket. */
function classify(rel) {
  const p = rel.split(path.sep).join('/');
  const ext = path.extname(p).toLowerCase();

  if (!ext) return 'other';
  if (p.includes('/vendor/') || p.startsWith('vendor/') || p.includes('threads-search-vendor/')) {
    return ext === '.js' || ext === '.css' || ext === '.html' ? 'vendor' : 'other';
  }
  if (p.startsWith('prototypes/')) return 'optional';
  if (p.startsWith('components/') || p.startsWith('catalog.') || p.startsWith('lab.')) {
    return ['html', 'css', 'js'].includes(ext.slice(1)) ? 'optional' : 'other';
  }
  if (p.startsWith('assets/photos/') || p.startsWith('assets/media/')) {
    return ['.webp', '.avif', '.jpg', '.jpeg', '.png', '.gif', '.mp4', '.webm'].includes(ext) ? 'image' : 'other';
  }
  if (p.startsWith('assets/fonts/')) {
    return ['.woff2', '.woff', '.ttf', '.otf'].includes(ext) ? 'font' : 'other';
  }
  if (ext === '.html') return 'html';
  if (ext === '.css') return 'css';
  if (ext === '.js') return 'js';
  return 'other';
}

function walk(dir, base = dir, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === '.DS_Store') continue;
    const full = path.join(dir, entry.name);
    let stat;
    try { stat = fs.statSync(full); } catch { continue; }
    if (stat.isDirectory()) {
      walk(full, base, out);
    } else if (stat.isFile()) {
      out.push(full);
    }
  }
  return out;
}

function measure(file, category) {
  const buf = fs.readFileSync(file);
  const raw = buf.length;
  if (!TEXT_CATEGORIES.has(category)) {
    return { raw, gzip: null, brotli: null };
  }
  const gzip = zlib.gzipSync(buf, { level: 9 }).length;
  const brotli = zlib.brotliCompressSync(buf, {
    params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length,
    },
  }).length;
  return { raw, gzip, brotli };
}

function fmt(bytes) {
  if (bytes == null) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < KB * KB) return `${(bytes / KB).toFixed(1)} KB`;
  return `${(bytes / (KB * KB)).toFixed(2)} MB`;
}

function fmtKB(kb) {
  return kb === 0 ? 'off' : `${kb} KB`;
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`orbit-budget-check: ${error.message}`);
    console.error('Try --help.');
    process.exit(2);
  }
  if (opts.help) {
    process.stdout.write(helpText());
    return;
  }
  if (!fs.existsSync(opts.root) || !fs.statSync(opts.root).isDirectory()) {
    console.error(`orbit-budget-check: root not found: ${opts.root}`);
    process.exit(2);
  }

  const files = walk(opts.root);
  const groups = {
    html: [], css: [], js: [], vendor: [], optional: [], font: [], image: [],
  };
  const other = [];

  for (const file of files) {
    const rel = path.relative(opts.root, file);
    const category = classify(rel);
    if (category === 'other') {
      other.push(rel.split(path.sep).join('/'));
      continue;
    }
    const sizes = measure(file, category);
    groups[category].push({
      path: rel.split(path.sep).join('/'),
      category,
      raw: sizes.raw,
      gzip: sizes.gzip,
      brotli: sizes.brotli,
    });
  }

  const b = opts.budgets;
  const checks = [];
  for (const category of ['html', 'css', 'js', 'vendor']) {
    const list = groups[category];
    const raw = list.reduce((sum, f) => sum + f.raw, 0);
    const gzip = list.reduce((sum, f) => sum + (f.gzip || 0), 0);
    const brotli = list.reduce((sum, f) => sum + (f.brotli || 0), 0);
    const rawBudget = b[`${category}-raw`] * KB;
    const brBudget = b[`${category}-br`] * KB;
    const rawOk = rawBudget === 0 || raw <= rawBudget;
    const brOk = brBudget === 0 || brotli <= brBudget;
    checks.push({
      category,
      files: list.length,
      raw,
      gzip,
      brotli,
      rawBudget,
      brBudget,
      rawOk,
      brOk,
      ok: rawOk && brOk,
      enforced: true,
    });
  }

  // Optional/prototype pages: reported always, enforced only on request.
  {
    const list = groups.optional;
    const raw = list.reduce((sum, f) => sum + f.raw, 0);
    const gzip = list.reduce((sum, f) => sum + (f.gzip || 0), 0);
    const brotli = list.reduce((sum, f) => sum + (f.brotli || 0), 0);
    const rawBudget = b['optional-raw'] * KB;
    const brBudget = b['optional-br'] * KB;
    const rawOk = rawBudget === 0 || raw <= rawBudget;
    const brOk = brBudget === 0 || brotli <= brBudget;
    checks.push({
      category: 'optional',
      files: list.length,
      raw,
      gzip,
      brotli,
      rawBudget,
      brBudget,
      rawOk,
      brOk,
      ok: rawOk && brOk,
      enforced: opts.includeOptional,
    });
  }

  // Fonts: already compressed (WOFF2), so only raw is budgeted.
  {
    const list = groups.font;
    const raw = list.reduce((sum, f) => sum + f.raw, 0);
    const rawBudget = b['font-raw'] * KB;
    const rawOk = rawBudget === 0 || raw <= rawBudget;
    checks.push({
      category: 'font',
      files: list.length,
      raw,
      gzip: null,
      brotli: null,
      rawBudget,
      brBudget: b['font-br'] * KB,
      rawOk,
      brOk: true,
      ok: rawOk,
      enforced: true,
    });
  }

  // Images: per-file cap (the spec target is <= 150 KB per photo/asset).
  const imageLimit = b['image-kb'] * KB;
  const oversizedImages = imageLimit > 0
    ? groups.image.filter((f) => f.raw > imageLimit)
    : [];
  const imageTotalRaw = groups.image.reduce((sum, f) => sum + f.raw, 0);
  checks.push({
    category: 'image',
    files: groups.image.length,
    raw: imageTotalRaw,
    gzip: null,
    brotli: null,
    rawBudget: imageLimit,
    brBudget: 0,
    rawOk: oversizedImages.length === 0,
    brOk: true,
    ok: oversizedImages.length === 0,
    enforced: imageLimit > 0,
    perFile: true,
    oversized: oversizedImages.map((f) => ({ path: f.path, raw: f.raw })),
  });

  const failures = checks.filter((c) => c.enforced && !c.ok);

  const allFiles = [...groups.html, ...groups.css, ...groups.js, ...groups.vendor, ...groups.optional];
  const top = [...allFiles]
    .sort((a, c) => (c.brotli || 0) - (a.brotli || 0) || c.raw - a.raw)
    .slice(0, opts.limit);
  const topImages = [...groups.image, ...groups.font]
    .sort((a, c) => c.raw - a.raw)
    .slice(0, opts.limit);

  if (opts.json) {
    const payload = {
      root: opts.root,
      budgetsKB: b,
      includeOptional: opts.includeOptional,
      checks: checks.map((c) => ({
        category: c.category,
        files: c.files,
        rawBytes: c.raw,
        gzipBytes: c.gzip,
        brotliBytes: c.brotli,
        rawBudgetBytes: c.rawBudget,
        brotliBudgetBytes: c.brBudget,
        perFile: Boolean(c.perFile),
        enforced: c.enforced,
        pass: !c.enforced ? null : c.ok,
        ...(c.perFile ? { oversized: c.oversized } : {}),
      })),
      failures: failures.map((c) => c.category),
      topOffenders: top.map((f) => ({
        path: f.path, category: f.category, rawBytes: f.raw, gzipBytes: f.gzip, brotliBytes: f.brotli,
      })),
      topMedia: topImages.map((f) => ({ path: f.path, category: f.category, rawBytes: f.raw })),
      ok: failures.length === 0,
    };
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    const lines = [];
    lines.push(`Orbit budget check — ${opts.root}`);
    lines.push('');
    lines.push('Category    Files      Raw      Gzip   Brotli   Raw budget   Brotli budget   Status');
    lines.push('--------------------------------------------------------------------------------------');
    const labels = {
      html: 'html', css: 'css', js: 'js', vendor: 'vendor', optional: 'optional', font: 'font', image: 'image',
    };
    for (const c of checks) {
      const label = labels[c.category].padEnd(10);
      let status;
      if (c.category === 'image') {
        status = !c.enforced ? 'skip (off)' : c.ok ? 'PASS' : `FAIL (${c.oversized.length} file > ${b['image-kb']} KB)`;
      } else if (!c.enforced) {
        status = `excluded (--include-optional) ${c.ok ? '[within]' : '[over]'}`;
      } else {
        const parts = [];
        if (c.rawBudget === 0) parts.push('raw off');
        else if (c.rawOk) parts.push(`raw ${fmt(c.raw)} / ${fmtKB(b[`${c.category}-raw`])}`);
        else parts.push(`raw ${fmt(c.raw)} > ${fmtKB(b[`${c.category}-raw`])}`);
        if (c.brBudget === 0) parts.push('br off');
        else if (c.brOk) parts.push(`br ${fmt(c.brotli)} / ${fmtKB(b[`${c.category}-br`])}`);
        else parts.push(`br ${fmt(c.brotli)} > ${fmtKB(b[`${c.category}-br`])}`);
        status = c.ok ? 'PASS' : `FAIL (${parts.join('; ')})`;
      }
      lines.push(
        `${label}  ${String(c.files).padStart(5)}  ${fmt(c.raw).padStart(9)}  ${fmt(c.gzip).padStart(9)}  ${fmt(c.brotli).padStart(9)}  ${(c.category === 'image' ? `${b['image-kb']} KB/file` : fmtKB(b[`${c.category}-raw`])).padStart(11)}  ${(c.category === 'image' || c.category === 'font' ? (c.category === 'font' ? 'per file' : '—') : fmtKB(b[`${c.category}-br`])).padStart(14)}  ${status}`,
      );
    }
    lines.push('');
    if (other.length) {
      lines.push(`Ignored: ${other.length} non-asset files (READMEs, tests, licenses, .mjs, manifests)`);
    }

    if (top.length) {
      lines.push('');
      lines.push(`Top ${top.length} offenders by brotli (text assets):`);
      lines.push('   Raw      Gzip   Brotli   Category   Path');
      for (const f of top) {
        lines.push(`${fmt(f.raw).padStart(7)}  ${fmt(f.gzip).padStart(7)}  ${fmt(f.brotli).padStart(7)}   ${f.category.padEnd(8)}   ${f.path}`);
      }
    }

    if (topImages.length) {
      lines.push('');
      lines.push(`Largest media/font files (raw, top ${topImages.length}):`);
      for (const f of topImages) {
        lines.push(`${fmt(f.raw).padStart(9)}  ${f.category.padEnd(6)}  ${f.path}`);
      }
    }

    lines.push('');
    lines.push(failures.length === 0
      ? `RESULT: PASS — ${checks.filter((c) => c.enforced).length} budget groups within limits.`
      : `RESULT: FAIL — ${failures.map((c) => c.category).join(', ')} over budget.`);
    process.stdout.write(`${lines.join('\n')}\n`);
  }

  process.exit(failures.length === 0 ? 0 : 1);
}

main();
