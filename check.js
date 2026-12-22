#!/usr/bin/env node
/**
 * EmberWatch Check Script
 * Validates: JS syntax, zero external runtime URLs, .nojekyll presence.
 * Run with: npm run check
 */

import { readFileSync, readdirSync, statSync, existsSync } from 'fs';
import { join, extname, relative } from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
import { execSync } from 'child_process';

const ROOT = dirname(fileURLToPath(import.meta.url));

let errors = 0;
let warnings = 0;

function error(msg) {
  console.error(`  ERROR: ${msg}`);
  errors++;
}

function warn(msg) {
  console.warn(`  WARN:  ${msg}`);
  warnings++;
}

function ok(msg) {
  console.log(`  OK:    ${msg}`);
}

// ---------------------------------------------------------------------------
// Recursively collect files
// ---------------------------------------------------------------------------

function collectFiles(dir, extensions) {
  const files = [];
  const entries = readdirSync(dir);
  for (const entry of entries) {
    if (entry === 'node_modules' || entry === '.git') continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      files.push(...collectFiles(full, extensions));
    } else if (extensions.includes(extname(full))) {
      files.push(full);
    }
  }
  return files;
}

// ---------------------------------------------------------------------------
// Check 1: JavaScript syntax (via dynamic import parse)
// ---------------------------------------------------------------------------

console.log('\n[1/4] JavaScript Syntax Check');
console.log('─'.repeat(50));

const jsFiles = collectFiles(ROOT, ['.js']);
const jsFilesRel = jsFiles.map(f => relative(ROOT, f));

for (const file of jsFiles) {
  const rel = relative(ROOT, file);
  try {
    // Use node --check for proper ES module syntax validation
    execSync(`node --check "${file}"`, { cwd: ROOT, stdio: 'pipe' });
    ok(`${rel} - syntax valid`);
  } catch (e) {
    const stderr = e.stderr ? e.stderr.toString() : e.message;
    error(`${rel} - syntax error: ${stderr.split('\n')[0]}`);
  }
}

// ---------------------------------------------------------------------------
// Check 2: Zero external runtime URLs
// ---------------------------------------------------------------------------

console.log('\n[2/4] External Runtime URL Check');
console.log('─'.repeat(50));

const scanFiles = collectFiles(ROOT, ['.js', '.html', '.css', '.json']);
// Also scan sw.js
scanFiles.push(join(ROOT, 'sw.js'));

const EXTERNAL_URL_PATTERNS = [
  // CDN URLs
  /https?:\/\/cdn\./i,
  /https?:\/\/unpkg\./i,
  /https?:\/\/cdnjs\./i,
  /https?:\/\/jsdelivr\./i,
  /https?:\/\/ajax\.googleapis\./i,
  /https?:\/\/code\.jquery\./i,
  /https?:\/\/stackpath\./i,
  /https?:\/\/maxcdn\./i,
  /https?:\/\/fonts\.googleapis\./i,
  /https?:\/\/fonts\.gstatic\./i,
  // Generic external script/link references in HTML
  /<script[^>]+src=["']https?:\/\//i,
  /<link[^>]+href=["']https?:\/\//i,
  // Import from URL
  /import\s+.*from\s+["']https?:\/\//i,
  /import\s*\(\s*["']https?:\/\//i,
  // fetch to external
  /fetch\(\s*["']https?:\/\/(?!localhost|127\.0\.0\.1)/i,
];

// Allowed URLs (documentation, SVG namespaces, etc.)
const ALLOWED_URL_PATTERNS = [
  /https?:\/\/www\.w3\.org\//,       // SVG/XML namespaces
  /https?:\/\/aariv\.xyz\//,          // Live URL (in docs)
  /https?:\/\/github\.com\//,         // Repo URL (in docs)
  /https?:\/\/ai-for-humanity\.devpost\.com\//, // Hackathon URL (in docs)
];

let externalUrlFound = false;

for (const file of scanFiles) {
  const rel = relative(ROOT, file);
  let content;
  try {
    content = readFileSync(file, 'utf-8');
  } catch {
    continue;
  }

  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Skip comments in JS/CSS
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*')) {
      continue;
    }

    for (const pattern of EXTERNAL_URL_PATTERNS) {
      if (pattern.test(line)) {
        // Check if it matches an allowed pattern
        const isAllowed = ALLOWED_URL_PATTERNS.some(p => p.test(line));
        if (!isAllowed) {
          error(`${rel}:${i + 1} - external URL detected: ${trimmed.substring(0, 80)}`);
          externalUrlFound = true;
        }
      }
    }
  }
}

if (!externalUrlFound) {
  ok('No external runtime URLs found in any source file');
}

// ---------------------------------------------------------------------------
// Check 3: .nojekyll presence
// ---------------------------------------------------------------------------

console.log('\n[3/4] .nojekyll Check');
console.log('─'.repeat(50));

const nojekyllPath = join(ROOT, '.nojekyll');
if (existsSync(nojekyllPath)) {
  const stat = statSync(nojekyllPath);
  if (stat.size === 0) {
    ok('.nojekyll exists and is 0 bytes');
  } else {
    warn(`.nojekyll exists but is ${stat.size} bytes (expected 0)`);
  }
} else {
  error('.nojekyll is missing');
}

// ---------------------------------------------------------------------------
// Check 4: Required files present
// ---------------------------------------------------------------------------

console.log('\n[4/4] Required Files Check');
console.log('─'.repeat(50));

const requiredFiles = [
  'index.html',
  'app.js',
  'styles.css',
  'sw.js',
  'package.json',
  'check.js',
  'engine/rothermel.js',
  'engine/cellular.js',
  'engine/plume.js',
  'engine/evacuate.js',
  'engine/scenarios.js',
  'engine/export.js',
  'README.md',
  'DEVPOST_SUBMISSION_PACK.md',
];

for (const file of requiredFiles) {
  if (existsSync(join(ROOT, file))) {
    ok(`${file} exists`);
  } else {
    error(`${file} is missing`);
  }
}

// Test files
const testDir = join(ROOT, 'tests');
if (existsSync(testDir)) {
  const testFiles = readdirSync(testDir).filter(f => f.endsWith('.js') || f.endsWith('.mjs'));
  if (testFiles.length > 0) {
    ok(`tests/ has ${testFiles.length} test file(s)`);
  } else {
    error('tests/ directory is empty');
  }
} else {
  error('tests/ directory is missing');
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

console.log('\n' + '='.repeat(50));
if (errors === 0 && warnings === 0) {
  console.log('ALL CHECKS PASSED');
} else if (errors === 0) {
  console.log(`CHECKS PASSED with ${warnings} warning(s)`);
} else {
  console.log(`CHECKS FAILED: ${errors} error(s), ${warnings} warning(s)`);
}
console.log('='.repeat(50));

process.exit(errors > 0 ? 1 : 0);
