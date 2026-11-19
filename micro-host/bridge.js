// Trusted frame host. The child can operate only on this link's state.
const frame = document.querySelector('iframe');
const stateUrl = location.pathname + '/state';
window.addEventListener('message', async (event) => {
  if (event.source !== frame.contentWindow || event.origin !== 'null') return;
  const { request, method, state, revision } = event.data ?? {};
  if (typeof request !== 'string' || !['read', 'write'].includes(method)) return;
  try {
    const response = await fetch(
      stateUrl,
      method === 'read'
        ? {}
        : {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ state, revision }),
          },
    );
    const data = await response.json();
    frame.contentWindow.postMessage({ request, status: response.status, data }, '*');
  } catch {
    frame.contentWindow.postMessage(
      { request, status: 503, data: { error: 'Host unavailable' } },
      '*',
    );
  }
});
frame.src = location.pathname + '/page' + (location.hash.startsWith('#remix=') ? location.hash : '');
