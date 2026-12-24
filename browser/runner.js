'use strict';

(async () => {
  const status = document.getElementById('status');
  const result = document.getElementById('result');
  const output = [];
  const decoder = new TextDecoder();

  const setResult = (state, message) => {
    result.dataset.status = state;
    result.textContent = message;
    status.textContent = state === 'passed' ? 'Browser conformance passed' : 'Browser conformance failed';
  };

  try {
    const response = await fetch('./ppu_conformance.wasm');
    if (!response.ok) throw new Error(`WASM fetch failed: HTTP ${response.status}`);
    const bytes = await response.arrayBuffer();
    let instance;

    const writeOutput = (fd, iovs, iovsLength, written) => {
      if (!instance) throw new Error('fd_write called before module initialization');
      const memory = instance.exports.memory;
      if (!(memory instanceof WebAssembly.Memory)) throw new Error('Expected exported WebAssembly memory');
      const view = new DataView(memory.buffer);
      let total = 0;
      for (let i = 0; i < iovsLength; i += 1) {
        const entry = iovs + i * 8;
        const pointer = view.getUint32(entry, true);
        const length = view.getUint32(entry + 4, true);
        const chunk = new Uint8Array(memory.buffer, pointer, length);
        output.push({ fd, text: decoder.decode(chunk, { stream: true }) });
        total += length;
      }
      new DataView(memory.buffer).setUint32(written, total, true);
      return 0;
    };

    const env = {};
    for (const name of ['invoke_iii', 'invoke_ii', 'invoke_iiii', 'invoke_vii']) {
      env[name] = (...args) => {
        if (!instance) throw new Error(`${name} called before module initialization`);
        const [tableIndex, ...callArgs] = args;
        const table = instance.exports.__indirect_function_table;
        const target = table && table.get(tableIndex);
        if (typeof target !== 'function') {
          throw new Error(`${name}: indirect table entry ${tableIndex} is not callable`);
        }
        return target(...callArgs);
      };
    }
    env._emscripten_throw_longjmp = () => {
      throw new Error('Emscripten longjmp requested');
    };

    const exitSignal = {};
    const wasi = {
      fd_write: writeOutput,
      proc_exit: (code) => {
        exitSignal.code = code;
        throw exitSignal;
      },
    };

    const instantiated = await WebAssembly.instantiate(bytes, {
      env,
      wasi_snapshot_preview1: wasi,
    });
    instance = instantiated.instance;
    if (typeof instance.exports._start !== 'function') {
      throw new Error('Expected WASI _start export is missing');
    }

    try {
      instance.exports._start();
    } catch (error) {
      if (error !== exitSignal) throw error;
    }

    const text = output.map((entry) => entry.text).join('');
    const summary = '[ppu-conformance] 1533 checks passed, 0 FAILED, 0 skipped';
    if (exitSignal.code !== 0) throw new Error(`WASI proc_exit returned ${exitSignal.code}`);
    if (!text.includes(summary)) throw new Error(`Expected conformance summary not found. Output: ${text}`);
    setResult('passed', text.trim());
  } catch (error) {
    setResult('failed', error && error.stack ? error.stack : String(error));
  }
})();
