// Applies a saved light/dark choice before the page paints, so it doesn't flash. It is a file of
// its own, not inline in index.html, so the page's Content-Security-Policy can allow only scripts
// that come from Termika itself.
try { var th = JSON.parse(localStorage.getItem('termika:theme')); if (th === 'light' || th === 'dark') document.documentElement.dataset.theme = th; } catch (e) {}
