import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeLiveHtmlAndHeaders } from '../server/domAnalyzer';

test('analyzeLiveHtmlAndHeaders detects a11y gaps, blocking scripts, viewport, and security headers', () => {
  const html = `<!doctype html>
  <html>
    <head>
      <title>Demo</title>
      <meta name="viewport" content="width=device-width, initial-scale=1, user-scalable=no" />
      <script src="/blocking.js"></script>
      <script src="/deferred.js" defer></script>
    </head>
    <body>
      <header><nav><a href="/">Home</a></nav></header>
      <div style="width: 1200px">
        <img src="/logo.png" />
        <form>
          <input type="text" id="email" />
          <label for="pw">Password</label>
          <input type="password" id="pw" />
          <button></button>
        </form>
      </div>
    </body>
  </html>`;

  const telemetry = analyzeLiveHtmlAndHeaders(html, {
    'content-security-policy': "default-src 'self'",
    'x-content-type-options': 'nosniff',
  });

  assert.equal(telemetry.hasViewportMeta, true);
  assert.equal(telemetry.blocksZoom, true);
  assert.equal(telemetry.fixedLargeWidthHints, 1);
  assert.equal(telemetry.hasMainLandmark, false);
  assert.equal(telemetry.hasNavLandmark, true);
  assert.equal(telemetry.missingAltCount, 1);
  assert.equal(telemetry.formControlCount, 2);
  assert.equal(telemetry.unlabeledInputCount, 1);
  assert.equal(telemetry.emptyButtonOrLinkCount, 1);
  assert.equal(telemetry.headBlockingScriptsCount, 1);
  assert.equal(telemetry.hasMetaDescription, false);
  assert.deepEqual(telemetry.securityHeadersPresent, [
    'content-security-policy',
    'x-content-type-options',
  ]);
  assert.equal(telemetry.missingSecurityHeaders.includes('strict-transport-security'), true);
});
