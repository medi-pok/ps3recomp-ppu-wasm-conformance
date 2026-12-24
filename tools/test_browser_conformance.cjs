#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const wasmPath = path.resolve(process.argv[2] || 'artifacts/ppu_conformance.wasm');
const root = path.resolve(__dirname, '..');
const browserDir = path.join(root, 'browser');

if (!fs.existsSync(wasmPath)) {
  console.error(`WASM module not found: ${wasmPath}`);
  process.exit(2);
}

const files = new Map([
  ['/', { path: path.join(browserDir, 'index.html'), type: 'text/html; charset=utf-8' }],
  ['/runner.js', { path: path.join(browserDir, 'runner.js'), type: 'text/javascript; charset=utf-8' }],
  ['/worker.js', { path: path.join(browserDir, 'worker.js'), type: 'text/javascript; charset=utf-8' }],
  ['/ppu_conformance.wasm', { path: wasmPath, type: 'application/wasm' }],
]);

(async () => {
  const server = http.createServer((request, response) => {
    const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
    const file = files.get(pathname);
    if (!file) {
      response.writeHead(404).end('Not found');
      return;
    }
    response.writeHead(200, {
      'content-type': file.type,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'cross-origin-opener-policy': 'same-origin',
      'cross-origin-embedder-policy': 'require-corp',
    });
    fs.createReadStream(file.path).pipe(response);
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    page.on('console', (message) => {
      if (message.type() === 'error') console.error(`[browser console] ${message.text()}`);
    });
    page.on('pageerror', (error) => console.error(`[browser page error] ${error.message}`));

    const address = server.address();
    await page.goto(`http://127.0.0.1:${address.port}/`, { waitUntil: 'load' });
    await page.waitForFunction(
      () => document.querySelector('#result')?.dataset.status !== 'running',
      null,
      { timeout: 60000 },
    );

    const state = await page.locator('#result').getAttribute('data-status');
    const output = await page.locator('#result').textContent();
    if (state !== 'passed') throw new Error(`Browser conformance failed:\n${output}`);

    console.log(output.trim());
    console.log('[browser-conformance] Chromium Dedicated Worker execution passed');
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
