#!/usr/bin/env node
'use strict';

// Execute the generated Emscripten standalone module under Node's WASI preview1
// host. Emscripten's invoke_* imports dispatch through its indirect function table.
const fs = require('node:fs');
const path = require('node:path');
const { WASI } = require('node:wasi');

const wasmPath = path.resolve(process.argv[2] || 'artifacts/ppu_conformance.wasm');
if (!fs.existsSync(wasmPath)) {
  console.error(`WASM module not found: ${wasmPath}`);
  process.exit(2);
}

const bytes = fs.readFileSync(wasmPath);
const wasi = new WASI({
  version: 'preview1',
  args: [wasmPath],
  env: {},
  preopens: {},
});

let instance;
const env = {};
for (const name of ['invoke_iii', 'invoke_ii', 'invoke_iiii', 'invoke_vii']) {
  env[name] = (...args) => {
    if (!instance) throw new Error(`${name} called before module initialization`);
    const [tableIndex, ...callArgs] = args;
    const target = instance.exports.__indirect_function_table.get(tableIndex);
    if (typeof target !== 'function') {
      throw new Error(`${name}: indirect function table entry ${tableIndex} is not callable`);
    }
    return target(...callArgs);
  };
}
env._emscripten_throw_longjmp = () => {
  throw new Error('Emscripten longjmp requested');
};

(async () => {
  const { instance: wasmInstance } = await WebAssembly.instantiate(bytes, {
    env,
    wasi_snapshot_preview1: wasi.wasiImport,
  });
  instance = wasmInstance;
  if (typeof instance.exports._start !== 'function') {
    throw new Error('Expected WASI _start export is missing');
  }
  wasi.start(instance);
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
