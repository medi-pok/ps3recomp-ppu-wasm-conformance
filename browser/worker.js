'use strict';

const output = [];
const decoder = new TextDecoder();
const WASM_PAGE_BYTES = 65536;

function readU32Leb128(bytes, cursor) {
  let value = 0;
  let shift = 0;
  for (let count = 0; count < 5; count += 1) {
    if (cursor.offset >= bytes.length) throw new Error('Truncated WebAssembly section');
    const byte = bytes[cursor.offset++];
    value |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return value >>> 0;
    shift += 7;
  }
  throw new Error('Invalid u32 LEB128 value in WebAssembly module');
}

function inspectMemoryLimits(bytes) {
  if (bytes.length < 8 || bytes[0] !== 0 || bytes[1] !== 0x61 ||
      bytes[2] !== 0x73 || bytes[3] !== 0x6d) {
    throw new Error('Invalid WebAssembly module header');
  }

  let offset = 8;
  while (offset < bytes.length) {
    const sectionId = bytes[offset++];
    const sectionSize = readU32Leb128(bytes, { get offset() { return offset; }, set offset(value) { offset = value; } });
    const sectionEnd = offset + sectionSize;
    if (sectionEnd > bytes.length) throw new Error('WebAssembly section exceeds module bounds');

    if (sectionId === 5) {
      const cursor = { offset };
      const count = readU32Leb128(bytes, cursor);
      if (count !== 1) throw new Error(`Expected one defined WebAssembly memory, found ${count}`);

      const flags = readU32Leb128(bytes, cursor);
      if (flags & 0x4) throw new Error('Memory64 modules are not supported by this audit');
      if (flags & ~0x3) throw new Error(`Unsupported WebAssembly memory flags: ${flags}`);
      if (!(flags & 0x1)) throw new Error('WebAssembly memory must declare a maximum');

      const minimumPages = readU32Leb128(bytes, cursor);
      const maximumPages = readU32Leb128(bytes, cursor);
      if (cursor.offset !== sectionEnd) throw new Error('Unexpected trailing data in WebAssembly memory section');
      if (maximumPages < minimumPages) throw new Error('WebAssembly memory maximum is below its minimum');

      return {
        count,
        minimumPages,
        maximumPages,
        shared: Boolean(flags & 0x2),
      };
    }
    offset = sectionEnd;
  }
  throw new Error('WebAssembly memory section is missing');
}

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

function testModuleMemoryGrowth(memory, limits) {
  if (!(memory instanceof WebAssembly.Memory)) throw new Error('WASM memory export is missing');
  if (limits.shared) throw new Error('Expected the conformance module memory to be unshared');

  const initialPages = memory.buffer.byteLength / WASM_PAGE_BYTES;
  if (!Number.isInteger(initialPages) || initialPages < limits.minimumPages) {
    throw new Error(`Runtime memory size ${initialPages} pages is below declared minimum ${limits.minimumPages}`);
  }

  const oldBuffer = memory.buffer;
  const oldView = new Uint8Array(oldBuffer);
  const previousPages = memory.grow(1);
  const grownPages = memory.buffer.byteLength / WASM_PAGE_BYTES;
  const oldViewDetached = oldView.byteLength === 0 && oldBuffer.byteLength === 0;

  let maximumEnforced = false;
  try {
    memory.grow(limits.maximumPages);
  } catch (error) {
    maximumEnforced = error instanceof RangeError;
  }

  if (previousPages !== initialPages || grownPages !== initialPages + 1 ||
      !oldViewDetached || !maximumEnforced) {
    throw new Error('Chromium PPU module memory growth checks failed');
  }

  return {
    declaredInitialPages: limits.minimumPages,
    declaredMaximumPages: limits.maximumPages,
    initialPages,
    grownPages,
    oldViewDetached,
    maximumEnforced,
  };
}

self.addEventListener('message', async (event) => {
  if (event.data?.type === 'responsiveness-probe') {
    const startedAt = performance.now();
    let iterations = 0;
    while (performance.now() - startedAt < 120) iterations += 1;
    self.postMessage({
      type: 'responsiveness-result',
      durationMs: performance.now() - startedAt,
      iterations,
    });
    return;
  }
  if (event.data?.type !== 'run') return;
  try {
    const response = await fetch('./ppu_conformance.wasm');
    if (!response.ok) throw new Error(`WASM fetch failed: HTTP ${response.status}`);
    const bytes = await response.arrayBuffer();
    const memoryLimits = inspectMemoryLimits(new Uint8Array(bytes));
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

    const memoryGrowth = testModuleMemoryGrowth(instance.exports.memory, memoryLimits);
    self.postMessage({
      type: 'result',
      state: 'passed',
      message: text.trim(),
      imports,
      memoryLimits,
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
