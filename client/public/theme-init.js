// Loaded as a blocking same-origin script from index.html: the CSP allows
// 'self' and blocks inline scripts. Runs before first paint.
// Apply the theme before first paint, so light mode never flashes dark.
// A saved choice wins; otherwise follow the system and keep following it.
(function () {
  var saved = null;
  try { saved = localStorage.getItem('theme'); } catch { /* storage blocked: follow the system */ }
  var mq = window.matchMedia('(prefers-color-scheme: light)');
  var apply = function (t) {
    if (t === 'light') document.documentElement.dataset.theme = 'light';
    else delete document.documentElement.dataset.theme;
    document.querySelector('meta[name="color-scheme"]').content = t;
  };
  apply(saved || (mq.matches ? 'light' : 'dark'));
  if (!saved) mq.addEventListener('change', function (e) {
    try { if (localStorage.getItem('theme')) return; } catch { /* storage blocked */ }
    apply(e.matches ? 'light' : 'dark');
  });
})();
