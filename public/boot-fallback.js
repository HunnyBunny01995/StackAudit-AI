// Boot watchdog: if the app bundle fails to load (deploy hiccup, network,
// CSP), the loading shell would otherwise spin forever with no guidance.
// After 15s, if the loading message is still on screen, replace it with
// a plain-words retry. External file because CSP blocks inline scripts.
(function () {
  setTimeout(function () {
    var status = document.getElementById('boot-status');
    if (status && status.textContent.indexOf('Loading StackAudit AI') !== -1) {
      status.innerHTML =
        'StackAudit AI is taking too long to load. ' +
        '<a href="/" style="color: #60A5FA">Tap to retry</a>' +
        ' — if it keeps happening, the site may be waking up; wait a minute and retry.';
    }
  }, 15000);
})();
