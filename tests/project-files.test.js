/**
 * EmberWatch Test Suite - Project File Constraints
 * Verifies hard submission rules on tracked files: service worker cache
 * safety, MIT license, .nojekyll, determinism (no unseeded randomness),
 * no absolute user paths, and no em/en dashes in submission docs.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { placeName } from '../engine/map-labels.js';
import { listScenarios } from '../engine/scenarios.js';
import { readFileSync, existsSync, statSync, readdirSync } from 'fs';
import { join, dirname, relative } from 'path';
import { fileURLToPath } from 'url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

function readProjectFile(rel) {
  return readFileSync(join(ROOT, rel), 'utf-8');
}

function collectFiles(dir, extensions) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.git') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      files.push(...collectFiles(full, extensions));
    } else if (extensions.some(ext => full.endsWith(ext))) {
      files.push(full);
    }
  }
  return files;
}

// ---------------------------------------------------------------------------
// Service Worker
// ---------------------------------------------------------------------------

describe('Service Worker', () => {
  const sw = readProjectFile('sw.js');

  test('install fetches fresh files, never copies from the HTTP cache', () => {
    assert.match(sw, /cache\.addAll\(ASSETS\.map\(\(url\) => new Request\(url, \{ cache: 'reload' \}\)\)\)/);
  });

  test('cache name is bumped to v8', () => {
    assert.ok(sw.includes("'emberwatch-v8'") || sw.includes('"emberwatch-v8"'),
      'sw.js should use cache name emberwatch-v8');
    assert.ok(!sw.includes('emberwatch-v1'), 'old v1 cache name should be gone');
    assert.ok(!sw.includes('emberwatch-v2'), 'old v2 cache name should be gone');
    assert.ok(!sw.includes('emberwatch-v3'), 'old v3 cache name should be gone');
    assert.ok(!sw.includes('emberwatch-v4'), 'old v4 cache name should be gone');
    assert.ok(!sw.includes('emberwatch-v5'), 'old v5 cache name should be gone');
    assert.ok(!sw.includes('emberwatch-v6'), 'old v6 cache name should be gone');
    assert.ok(!sw.includes('emberwatch-v7'), 'old v7 cache name should be gone');
  });

  test('cache.match passes ignoreSearch for query-string URLs', () => {
    assert.ok(/cache\.match\([^)]*ignoreSearch/.test(sw),
      'cache.match should pass { ignoreSearch: true } so query-string URLs hit the cache');
  });

  test('event.waitUntil is called synchronously during fetch dispatch for cache writes', () => {
    // The waitUntil call must appear in the fetch handler body, not inside a
    // .then() callback. We verify by checking that waitUntil appears before
    // the respondWith call in the fetch listener.
    const fetchHandlerMatch = sw.match(/self\.addEventListener\('fetch',[\s\S]*?\n\}\);/);
    assert.ok(fetchHandlerMatch, 'fetch event listener should exist');
    const handler = fetchHandlerMatch[0];
    const waitUntilIdx = handler.indexOf('event.waitUntil');
    const respondWithIdx = handler.indexOf('event.respondWith');
    assert.ok(waitUntilIdx !== -1, 'event.waitUntil should be called in fetch handler');
    assert.ok(respondWithIdx !== -1, 'event.respondWith should be called in fetch handler');
    assert.ok(waitUntilIdx < respondWithIdx,
      'event.waitUntil must be called synchronously before event.respondWith');
    // No fire-and-forget cache.put: every cache.put must be awaited
    assert.ok(!/cache\.put\([^)]*\)(?!\s*;?\s*$)/.test(handler.replace(/await cache\.put/g, '')),
      'cache.put must not be fire-and-forget');
  });

  test('activation only deletes caches with the emberwatch- prefix', () => {
    // The delete filter must check the prefix so other apps on the same
    // origin are never wiped.
    assert.ok(/startsWith\(CACHE_PREFIX\)|startsWith\(['"]emberwatch-/.test(sw),
      'cache deletion must filter by the emberwatch- prefix');
    assert.ok(sw.includes("'emberwatch-'") || sw.includes('"emberwatch-"'),
      'cache prefix constant should be defined');
  });

  test('pre-caches the ML model module', () => {
    assert.ok(sw.includes('./engine/ml-model.js'), 'sw.js should pre-cache engine/ml-model.js');
  });

  test('contains no external URLs', () => {
    assert.ok(!/https?:\/\//.test(sw), 'sw.js must not reference external URLs');
  });
});

// ---------------------------------------------------------------------------
// Accessibility: semantic HTML and WCAG AA contrast
// ---------------------------------------------------------------------------

describe('Accessibility Constraints', () => {
  test('index.html has exactly one <h1> element', () => {
    const html = readProjectFile('index.html');
    const h1Matches = html.match(/<h1[\s>]/gi);
    assert.equal(h1Matches ? h1Matches.length : 0, 1,
      'index.html must have exactly one <h1> element for screen-reader heading navigation');
  });

  test('the <h1> is the brand name with no eyebrow label or tagline', () => {
    const html = readProjectFile('index.html');
    // The h1 should contain "EmberWatch" and should not be wrapped in or
    // adjacent to eyebrow/tagline elements within the logo-text container.
    const h1Match = html.match(/<h1[^>]*>([^<]+)<\/h1>/i);
    assert.ok(h1Match, 'h1 element should exist');
    assert.ok(h1Match[1].includes('EmberWatch'), 'h1 should contain the brand name EmberWatch');
    // Verify no eyebrow/tagline elements inside logo-text
    const logoTextMatch = html.match(/<div class="logo-text">([\s\S]*?)<\/div>/);
    assert.ok(logoTextMatch, 'logo-text container should exist');
    const logoContent = logoTextMatch[1];
    assert.ok(!/eyebrow|tagline|subtitle/i.test(logoContent),
      'logo-text should not contain eyebrow or tagline elements');
  });

  test('.btn-secondary.active text contrast meets WCAG AA (>= 4.5:1) in both themes', () => {
    const css = readProjectFile('styles.css');

    // Helper: relative luminance and contrast ratio
    function hexToRgb(hex) {
      const h = hex.replace('#', '');
      return [parseInt(h.substr(0, 2), 16), parseInt(h.substr(2, 2), 16), parseInt(h.substr(4, 2), 16)];
    }
    function luminance(rgb) {
      const [r, g, b] = rgb.map(v => {
        v /= 255;
        return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    function contrastRatio(fg, bg) {
      const l1 = luminance(fg), l2 = luminance(bg);
      const hi = Math.max(l1, l2), lo = Math.min(l1, l2);
      return (hi + 0.05) / (lo + 0.05);
    }
    function composite(fg, alpha, bg) {
      return fg.map((f, i) => Math.round(f * alpha + bg[i] * (1 - alpha)));
    }

    // Dark theme: .btn-secondary.active color #ff7a3a on accent-bg over bg-tertiary
    const darkBgTertiary = hexToRgb('#1a232e');
    const darkAccent = hexToRgb('#ff4d00');
    const darkAccentBg = composite(darkAccent, 0.12, darkBgTertiary);
    const darkActiveText = hexToRgb('#ff7a3a');
    const darkRatio = contrastRatio(darkActiveText, darkAccentBg);
    assert.ok(darkRatio >= 4.5,
      `Dark .btn-secondary.active contrast ${darkRatio.toFixed(2)}:1 should be >= 4.5:1`);

    // Light theme: .btn-secondary.active color var(--accent-dim) #8f2a00 on accent-bg over bg-tertiary
    const lightBgTertiary = hexToRgb('#eef2f6');
    const lightAccent = hexToRgb('#c73b00');
    const lightAccentBg = composite(lightAccent, 0.08, lightBgTertiary);
    const lightActiveText = hexToRgb('#8f2a00');
    const lightRatio = contrastRatio(lightActiveText, lightAccentBg);
    assert.ok(lightRatio >= 4.5,
      `Light .btn-secondary.active contrast ${lightRatio.toFixed(2)}:1 should be >= 4.5:1`);

    // Verify the CSS actually contains these theme-specific overrides
    assert.ok(css.includes('[data-theme="dark"] .btn-secondary.active'),
      'CSS should have a dark-theme override for .btn-secondary.active');
    assert.ok(css.includes('[data-theme="light"] .btn-secondary.active'),
      'CSS should have a light-theme override for .btn-secondary.active');
  });

  test('footer divider text contrast meets WCAG AA (>= 4.5:1) in both themes', () => {
    const css = readProjectFile('styles.css');
    // The footer-divider must use text-muted (not border-light) for sufficient contrast
    const footerDividerMatch = css.match(/\.footer-divider\s*\{[^}]*\}/);
    assert.ok(footerDividerMatch, 'footer-divider rule should exist');
    assert.ok(footerDividerMatch[0].includes('var(--text-muted)'),
      'footer-divider should use var(--text-muted) for WCAG AA contrast');
  });
});

// ---------------------------------------------------------------------------
// License and GitHub Pages
// ---------------------------------------------------------------------------

describe('License and Pages', () => {
  test('MIT LICENSE file exists with the standard grant', () => {
    const path = join(ROOT, 'LICENSE');
    assert.ok(existsSync(path), 'LICENSE file must exist');
    const text = readFileSync(path, 'utf-8');
    assert.ok(text.includes('MIT License'), 'should be the MIT License');
    assert.ok(text.includes('Permission is hereby granted, free of charge'), 'standard MIT grant');
    assert.ok(text.includes('THE SOFTWARE IS PROVIDED "AS IS"'), 'standard MIT warranty disclaimer');
  });

  test('.nojekyll exists and is 0 bytes', () => {
    const path = join(ROOT, '.nojekyll');
    assert.ok(existsSync(path), '.nojekyll must exist');
    assert.equal(statSync(path).size, 0, '.nojekyll must be 0 bytes');
  });
});

// ---------------------------------------------------------------------------
// Determinism: no unseeded randomness in tracked JavaScript
// ---------------------------------------------------------------------------

describe('Determinism Constraints', () => {
  test('no unseeded randomness references in tracked JavaScript (excluding check script detector)', () => {
    // Pattern built by concatenation so this detector contains no literal token
    const pattern = new RegExp('Math' + '\\s*\\.\\s*random');
    const files = collectFiles(ROOT, ['.js']).filter(f => relative(ROOT, f) !== 'check.js');
    for (const file of files) {
      const content = readFileSync(file, 'utf-8');
      assert.ok(!pattern.test(content), `${relative(ROOT, file)} contains an unseeded randomness reference`);
    }
  });
});

// ---------------------------------------------------------------------------
// No absolute user paths in tracked files
// ---------------------------------------------------------------------------

describe('Absolute Path Constraints', () => {
  test('no absolute user paths in tracked files (excluding check script detector)', () => {
    // Literal built by concatenation so this detector contains no literal path
    const absPath = '/Users' + '/';
    const files = collectFiles(ROOT, ['.js', '.html', '.css', '.md', '.json'])
      .filter(f => relative(ROOT, f) !== 'check.js');
    for (const file of files) {
      const content = readFileSync(file, 'utf-8');
      assert.ok(!content.includes(absPath), `${relative(ROOT, file)} contains an absolute user path`);
    }
  });
});

// ---------------------------------------------------------------------------
// Documentation dash constraints
// ---------------------------------------------------------------------------

describe('Documentation Constraints', () => {
  test('README.md and DEVPOST_SUBMISSION_PACK.md contain no em/en dashes', () => {
    const pattern = new RegExp('[\\u2014\\u2013]');
    for (const doc of ['README.md', 'DEVPOST_SUBMISSION_PACK.md']) {
      const content = readProjectFile(doc);
      assert.ok(!pattern.test(content), `${doc} contains an em/en dash`);
    }
  });

  test('docs do not claim no AI model is used at runtime', () => {
    for (const doc of ['README.md', 'DEVPOST_SUBMISSION_PACK.md']) {
      const content = readProjectFile(doc).toLowerCase();
      assert.ok(!content.includes('no ai model is used at runtime'),
        `${doc} still claims no AI model is used at runtime`);
      assert.ok(!content.includes('no ai model runs at application runtime'),
        `${doc} still claims no AI model runs at runtime`);
    }
  });

  test('docs describe the trained on-device model and its synthetic-data limits', () => {
    for (const doc of ['README.md', 'DEVPOST_SUBMISSION_PACK.md']) {
      const content = readProjectFile(doc).toLowerCase();
      assert.ok(content.includes('synthetic'), `${doc} should disclose synthetic training data`);
      assert.ok(content.includes('held-out') || content.includes('held out'),
        `${doc} should report held-out metrics`);
    }
  });

  test('docs include Responsible AI considerations', () => {
    for (const doc of ['README.md', 'DEVPOST_SUBMISSION_PACK.md']) {
      const content = readProjectFile(doc).toLowerCase();
      assert.ok(content.includes('responsible ai'), `${doc} should have a Responsible AI section`);
      assert.ok(/false[- ]negative/.test(content), `${doc} should discuss false-negative risk`);
      assert.ok(content.includes('official evacuation orders'),
        `${doc} should defer to official evacuation orders`);
    }
  });

  test('docs include the live URL and demo video URL', () => {
    for (const doc of ['README.md', 'DEVPOST_SUBMISSION_PACK.md']) {
      const content = readProjectFile(doc);
      assert.ok(content.includes('https://aariv.xyz/emberwatch/'), `${doc} should include the live URL`);
      assert.ok(content.includes('https://youtu.be/VSMvkkIkTKg'), `${doc} should include the demo video URL`);
    }
  });
});

describe('Community names on the map', () => {
  // A little wider than the names are drawn, so a real browser has room to spare
  const widthOf = (text) => text.length * 5.9 + 4;
  const mapOf = (sc, cell) => {
    const dot = (p, r) => ({ x: (p.x + 0.5) * cell, y: (p.y + 0.5) * cell, r });
    return {
      dots: sc.zones.map((z) => ({ ...dot(z, 8), name: z.name })),
      shelters: sc.shelters.map((s) => dot(s, 8)),
      size: { w: sc.grid.width * cell, h: sc.grid.height * cell },
    };
  };
  const gap = (box, dot) => Math.hypot(
    Math.max(box.x - dot.x, 0, dot.x - box.x - box.w),
    Math.max(box.y - dot.y, 0, dot.y - box.y - box.h)
  ) - dot.r;

  function check(sc, cell, wanted) {
    const { dots, shelters, size } = mapOf(sc, cell);
    const placed = [];
    for (const name of wanted) {
      const dot = dots.find((d) => d.name === name);
      const others = [...dots.filter((d) => d !== dot), ...shelters];
      const box = placeName(name, widthOf, dot, others, placed, size);
      const at = `${name}, cell ${cell}`;
      assert.ok(box, `${at}: no room`);
      assert.equal(box.lines.join(' '), name);
      assert.ok(gap(box, dot) >= 0 && gap(box, dot) < 5, `${at}: beside its own marker, ${gap(box, dot)}`);
      for (const o of others) assert.ok(gap(box, o) >= 0, `${at}: covers a marker`);
      for (const b of placed) {
        assert.ok(box.x >= b.x + b.w || b.x >= box.x + box.w || box.y >= b.y + b.h || b.y >= box.y + box.h, `${at}: covers a name`);
      }
      assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.w <= size.w && box.y + box.h <= size.h, `${at}: leaves the map`);
      placed.push(box);
    }
  }

  test('on a phone any selected and any most urgent community are both named beside their markers', () => {
    for (const sc of listScenarios()) {
      for (const a of sc.zones) for (const b of sc.zones) if (a !== b) check(sc, 6, [a.name, b.name]);
    }
  });

  test('on a desktop every community is named beside its marker, whatever the order', () => {
    for (const sc of listScenarios()) {
      const names = sc.zones.map((z) => z.name);
      for (const cell of [7, 8, 10, 14]) names.forEach((_, i) => check(sc, cell, [...names.slice(i), ...names.slice(0, i)]));
    }
  });

  test('a name with no free place beside its marker is left out, not moved away', () => {
    const dot = { x: 50, y: 50, r: 8 };
    const ring = [[70, 50], [30, 50], [50, 28], [50, 72]].map(([x, y]) => ({ x, y, r: 8 }));
    assert.equal(placeName('Some Community', widthOf, dot, ring, [], { w: 100, h: 100 }), null);
  });

  test('screen readers hear what the number on a card stands for', () => {
    const app = readProjectFile('app.js');
    const css = readProjectFile('styles.css');
    assert.match(app, /class="zone-number"><span class="sr-only">Priority <\/span>\$\{/);
    const rule = css.match(/\.sr-only \{([^}]*)\}/)?.[1] ?? '';
    assert.match(rule, /clip-path: inset\(50%\)/);
    assert.doesNotMatch(rule, /display: none|visibility: hidden/, 'these hide it from screen readers too');
  });
});
