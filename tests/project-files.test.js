/**
 * EmberWatch Test Suite - Project File Constraints
 * Verifies hard submission rules on tracked files: service worker cache
 * safety, MIT license, .nojekyll, determinism (no unseeded randomness),
 * no absolute user paths, and no em/en dashes in submission docs.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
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

  test('cache name is bumped to v5', () => {
    assert.ok(sw.includes("'emberwatch-v5'") || sw.includes('"emberwatch-v5"'),
      'sw.js should use cache name emberwatch-v5');
    assert.ok(!sw.includes('emberwatch-v1'), 'old v1 cache name should be gone');
    assert.ok(!sw.includes('emberwatch-v2'), 'old v2 cache name should be gone');
    assert.ok(!sw.includes('emberwatch-v3'), 'old v3 cache name should be gone');
    assert.ok(!sw.includes('emberwatch-v4'), 'old v4 cache name should be gone');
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
