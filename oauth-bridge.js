(() => {
  const query = new URLSearchParams(window.location.search);
  if (!query.has('state') || (!query.has('code') && !query.has('error'))) return;
  window.__mailForgeOAuthCallback = {
    state: query.get('state') || '',
    code: query.get('code') || '',
    error: query.get('error') || ''
  };
  history.replaceState({}, document.title, window.location.pathname + window.location.hash);
})();
