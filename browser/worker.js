'use strict';

const output = [];
const decoder = new TextDecoder();

function writeOutput(fd, iovs, iovsLength, written, memory) {
  const view = new DataView(memory.buffer);
  let total = 0;
  for (let i = 0; i < iovsLength; i += 1) {
    const entry = iovs + i * 8;
    const pointer = view.getUint32(entry, true);
    const length = view.getUint32(entry + 4, true);
    output.push({ fd, text: decoder.decode(new Uint8Array(memory.buffer, pointer, length), { stream: true }) });
    total += length;
  }
  new DataView(memory.buffer).setUint32(written, total, true);
  return 0;
}

function testMemoryGrowth() {
  const memory = new WebAssembly.Memory({ initial: 1, maximum: 3 });
  const oldBuffer = memory.buffer;
  const oldView = new Uint8Array(oldBuffer);
  const previousPages = memory.grow(1);
  const grownBytes = memory.buffer.byteLength;
  const oldViewDetached = oldView.byteLength === 0 && oldBuffer.byteLength === 0;
  let maximumEnforced = false;
  try {
    memory.grow(2);
  } catch (error) {
    maximumEnforced = error instanceof RangeError;
  }
  if (previousPages !== 1 || grownBytes !== 2 * 65536 || !oldViewDetached || !maximumEnforced) {
    throw new Error('Chromium WebAssembly.Memory growth checks failed');
  }
  return { initialPages: 1, grownPages: 2, maximumPages: 3, oldViewDetached, maximumEnforced };
}

self.addEventListener('message', async (event) => {
  if (event.data?.type !== 'run') return;
  try {
    const response = await fetch('./ppu_conformance.wasm');
    if (!response.ok) throw new Error(`WASM fetch failed: HTTP ${response.status}`);
    const bytes = await response.arrayBuffer();
    let instance;

    const env = {};
    for (const name of ['invoke_iii', 'invoke_ii', 'invoke_iiii', 'invoke_vii']) {
      env[name] = (...args) => {
        if (!instance) throw new Error(`${name} called before module initialization`);
        const [tableIndex, ...callArgs] = args;
        const table = instance.exports.__indirect_function_table;
        const target = table && table.get(tableIndex);
        if (typeof target !== 'function') throw new Error(`${name}: table entry ${tableIndex} is not callable`);
        return target(...callArgs);
      };
    }
    env._emscripten_throw_longjmp = () => { throw new Error('Emscripten longjmp requested'); };

    const exitSignal = {};
    const wasi = {
      fd_write: (fd, iovs, count, written) => {
        if (!instance?.exports.memory) throw new Error('WASM memory export is missing');
        return writeOutput(fd, iovs, count, written, instance.exports.memory);
      },
      proc_exit: (code) => { exitSignal.code = code; throw exitSignal; },
    };

    const module = await WebAssembly.compile(bytes);
    const imports = WebAssembly.Module.imports(module).map(({ module, name, kind }) => ({ module, name, kind }));
    const expected = new Set([
      'env.invoke_iii', 'env.invoke_ii', 'env.invoke_iiii', 'env.invoke_vii',
      'env._emscripten_throw_longjmp',
      'wasi_snapshot_preview1.proc_exit', 'wasi_snapshot_preview1.fd_write',
    ]);
    for (const item of imports) {
      if (!expected.has(`${item.module}.${item.name}`)) {
        throw new Error(`Unexpected WebAssembly import: ${item.module}.${item.name}`);
      }
    }
    if (imports.length !== expected.size) throw new Error(`Import count mismatch: expected ${expected.size}, got ${imports.length}`);

    const instantiated = await WebAssembly.instantiate(module, { env, wasi_snapshot_preview1: wasi });
    instance = instantiated;
    if (typeof instance.exports._start !== 'function') throw new Error('Expected WASI _start export is missing');

    try {
      instance.exports._start();
    } catch (error) {
      if (error !== exitSignal) throw error;
    }

    const text = output.map((entry) => entry.text).join('');
    const summary = '[ppu-conformance] 1533 checks passed, 0 FAILED, 0 skipped';
    if (exitSignal.code !== 0) throw new Error(`WASI proc_exit returned ${exitSignal.code}`);
    if (!text.includes(summary)) throw new Error(`Expected conformance summary not found. Output: ${text}`);

    const memoryGrowth = testMemoryGrowth();
    self.postMessage({
      type: 'result',
      state: 'passed',
      message: text.trim(),
      imports,
      memoryGrowth,
      browser: {
        userAgent: navigator.userAgent,
        crossOriginIsolated: self.crossOriginIsolated,
        sharedArrayBufferAvailable: typeof SharedArrayBuffer !== 'undefined',
        workerGlobalScope: typeof WorkerGlobalScope !== 'undefined',
      },
    });
  } catch (error) {
    self.postMessage({ type: 'result', state: 'failed', message: error?.stack || String(error) });
  }
});
