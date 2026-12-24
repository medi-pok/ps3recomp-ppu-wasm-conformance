'use strict';

(() => {
  const status = document.getElementById('status');
  const result = document.getElementById('result');
  const WORKER_TIMEOUT_MS = 60000;
  const HEARTBEAT_INTERVAL_MS = 5;
  const MIN_HEARTBEAT_TICKS = 5;
  const MIN_PROBE_DURATION_MS = 100;

  const setResult = (state, message) => {
    result.dataset.status = state;
    result.textContent = message;
    status.textContent = state === 'passed' ? 'Chrome worker conformance passed' : 'Chrome worker conformance failed';
  };

  try {
    if (!crossOriginIsolated) throw new Error('Expected cross-origin isolated Chromium test context');
    if (typeof SharedArrayBuffer === 'undefined') throw new Error('SharedArrayBuffer is unavailable in isolated Chromium context');

    const worker = new Worker('./worker.js');
    let heartbeatTicks = 0;
    let heartbeatTimer = null;
    let finished = false;

    const cleanup = () => {
      if (heartbeatTimer !== null) clearInterval(heartbeatTimer);
      clearTimeout(timeout);
      worker.terminate();
    };

    const timeout = setTimeout(() => {
      if (finished) return;
      finished = true;
      cleanup();
      setResult('failed', `Worker exceeded ${WORKER_TIMEOUT_MS}ms execution limit`);
    }, WORKER_TIMEOUT_MS);

    worker.addEventListener('message', (event) => {
      const data = event.data;
      if (data?.type === 'result') {
        if (data.state !== 'passed') {
          if (finished) return;
          finished = true;
          cleanup();
          setResult('failed', data.message);
          return;
        }

        heartbeatTimer = setInterval(() => { heartbeatTicks += 1; }, HEARTBEAT_INTERVAL_MS);
        worker.postMessage({ type: 'responsiveness-probe' });
        return;
      }

      if (data?.type !== 'responsiveness-result' || finished) return;
      finished = true;
      cleanup();

      if (heartbeatTicks < MIN_HEARTBEAT_TICKS || data.durationMs < MIN_PROBE_DURATION_MS) {
        setResult('failed', `Worker responsiveness check failed: ${heartbeatTicks} main-thread ticks during ${data.durationMs.toFixed(1)}ms probe`);
        return;
      }

      const conformance = data;
      const report = [
        '[chrome-import-audit] ' + event.data.imports.map((item) => item.module + '.' + item.name).join(', '),
      ];
      // The conformance result is retained when the worker first reports it.
      if (!window.__ppuConformanceResult) throw new Error('Conformance result was not retained');
      const run = window.__ppuConformanceResult;
      report.unshift(run.message, '');
      report.push(
        '[chrome-memory-limits] ' + JSON.stringify(run.memoryLimits),
        '[chrome-memory-growth] ' + JSON.stringify(run.memoryGrowth),
        '[chrome-worker-responsiveness] ' + JSON.stringify({
          probeDurationMs: conformance.durationMs,
          workerIterations: conformance.iterations,
          mainThreadHeartbeatTicks: heartbeatTicks,
        }),
        '[chrome-capabilities] ' + JSON.stringify({
          crossOriginIsolated: crossOriginIsolated,
          sharedArrayBufferAvailable: typeof SharedArrayBuffer !== 'undefined',
          workerGlobalScope: run.browser.workerGlobalScope,
          userAgent: run.browser.userAgent,
        }),
      );
      setResult('passed', report.join('\n'));
    });

    worker.addEventListener('error', (event) => {
      if (finished) return;
      finished = true;
      cleanup();
      setResult('failed', event.message || 'WebAssembly worker failed');
    });

    worker.addEventListener('message', (event) => {
      if (event.data?.type === 'result' && event.data.state === 'passed') {
        window.__ppuConformanceResult = event.data;
      }
    });

    worker.postMessage({ type: 'run' });
  } catch (error) {
    setResult('failed', error?.stack || String(error));
  }
})();
