(() => {
  const pending = new Map();
  let sequence = 0;
  window.addEventListener('message', (event) => {
    if (event.source !== parent) return;
    const { request, status, data } = event.data ?? {};
    const finish = pending.get(request);
    if (!finish) return;
    pending.delete(request);
    finish(status, data);
  });
  function call(method, args = {}) {
    return new Promise((resolve, reject) => {
      const request = 'studio.' + ++sequence;
      const timer = setTimeout(() => {
        pending.delete(request);
        reject(new Error('Database request timed out'));
      }, 15000);
      pending.set(request, (status, data) => {
        clearTimeout(timer);
        if (status === 200) resolve(data);
        else reject(Object.assign(new Error(data.error), { status }));
      });
      parent.postMessage({ method, request, ...args }, '*');
    });
  }
  window.studioDB = Object.freeze({
    read: () => call('read'),
    write: (revision, state) => call('write', { revision, state }),
  });
})();
