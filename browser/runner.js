'use strict';

(async () => {
  const status = document.getElementById('status');
  const result = document.getElementById('result');
  const setResult = (state, message) => {
    result.dataset.status = state;
    result.textContent = message;
    status.textContent = state === 'passed' ? 'Chrome worker conformance passed' : 'Chrome worker conformance failed';
  };

  try {
    if (!crossOriginIsolated) throw new Error('Expected cross-origin isolated Chromium test context');
    if (typeof SharedArrayBuffer === 'undefined') throw new Error('SharedArrayBuffer is unavailable in isolated Chromium context');

    const worker = new Worker('./worker.js');
    const timeout = setTimeout(() => {
      worker.terminate();
      setResult('failed', 'Timed out waiting for WebAssembly worker result');
    }, 60000);

    worker.addEventListener('message', (event) => {
      if (event.data?.type !== 'result') return;
      clearTimeout(timeout);
      worker.terminate();
      if (event.data.state !== 'passed') {
        setResult('failed', event.data.message);
        return;
      }
      const report = [
        event.data.message,
        '',
        '[chrome-import-audit] ' + event.data.imports.map((item) => item.module + '.' + item.name).join(', '),
        '[chrome-memory-growth] ' + JSON.stringify(event.data.memoryGrowth),
        '[chrome-capabilities] ' + JSON.stringify({
          crossOriginIsolated: crossOriginIsolated,
          sharedArrayBufferAvailable: typeof SharedArrayBuffer !== 'undefined',
          workerGlobalScope: event.data.browser.workerGlobalScope,
          userAgent: event.data.browser.userAgent,
        }),
      ].join('\n');
      setResult('passed', report);
    });

    worker.addEventListener('error', (event) => {
      clearTimeout(timeout);
      worker.terminate();
      setResult('failed', event.message || 'WebAssembly worker failed');
    });

    worker.postMessage({ type: 'run' });
  } catch (error) {
    setResult('failed', error?.stack || String(error));
  }
})();
