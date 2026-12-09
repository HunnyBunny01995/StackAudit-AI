import { parse } from 'node-html-parser';
import type { LiveDomTelemetry } from '../types/audit';

const EXPECTED_SECURITY_HEADERS = [
  'content-security-policy',
  'strict-transport-security',
  'x-frame-options',
  'x-content-type-options',
  'referrer-policy',
  'permissions-policy',
];

export function analyzeLiveHtmlAndHeaders(
  html: string,
  headers: Record<string, string>
): LiveDomTelemetry {
  const root = parse(html);

  const viewportMeta = root.querySelector('meta[name="viewport"]');
  const viewportContent = (viewportMeta?.getAttribute('content') ?? '').toLowerCase();
  const hasViewportMeta = Boolean(viewportMeta);
  const blocksZoom =
    viewportContent.includes('user-scalable=no') ||
    viewportContent.includes('user-scalable=0') ||
    /maximum-scale\s*=\s*1(\.0+)?(?:[,\s]|$)/.test(viewportContent);

  // Heuristic check for large fixed px widths in inline styles
  const styledEls = root.querySelectorAll('[style]');
  let fixedLargeWidthHints = 0;
  for (const el of styledEls) {
    const style = el.getAttribute('style') ?? '';
    const match = style.match(/(?:^|;)\s*width\s*:\s*(\d+)px/i);
    if (match && Number(match[1]) > 420) {
      fixedLargeWidthHints += 1;
    }
  }

  const hasMainLandmark = root.querySelectorAll('main, [role="main"]').length > 0;
  const hasNavLandmark = root.querySelectorAll('nav, [role="navigation"]').length > 0;
  const hasHeaderLandmark = root.querySelectorAll('header, [role="banner"]').length > 0;
  const h1Count = root.querySelectorAll('h1').length;

  const images = root.querySelectorAll('img');
  let missingAltCount = 0;
  for (const img of images) {
    if (img.getAttribute('alt') === undefined) {
      missingAltCount += 1;
    }
  }

  // Collect explicit label[for] ids
  const labelForIds = new Set<string>();
  for (const lbl of root.querySelectorAll('label[for]')) {
    const f = lbl.getAttribute('for');
    if (f) labelForIds.add(f);
  }

  const formControls = root.querySelectorAll('input, select, textarea');
  let formControlCount = 0;
  let unlabeledInputCount = 0;
  for (const ctrl of formControls) {
    const inputType = (ctrl.getAttribute('type') ?? '').toLowerCase();
    if (inputType === 'hidden' || inputType === 'submit' || inputType === 'button') {
      continue;
    }
    formControlCount += 1;
    const id = ctrl.getAttribute('id');
    const hasAria =
      Boolean(ctrl.getAttribute('aria-label')?.trim()) ||
      Boolean(ctrl.getAttribute('aria-labelledby')?.trim());
    const wrappedInLabel = Boolean(ctrl.closest('label'));
    const hasExplicitFor = Boolean(id && labelForIds.has(id));
    if (!hasAria && !wrappedInLabel && !hasExplicitFor) {
      unlabeledInputCount += 1;
    }
  }

  const interactiveControls = root.querySelectorAll('button, a[href]');
  let emptyButtonOrLinkCount = 0;
  for (const node of interactiveControls) {
    const text = node.text.trim();
    const hasAria =
      Boolean(node.getAttribute('aria-label')?.trim()) ||
      Boolean(node.getAttribute('aria-labelledby')?.trim()) ||
      Boolean(node.getAttribute('title')?.trim());
    const imgAlt = node.querySelector('img[alt]')?.getAttribute('alt')?.trim();
    if (!text && !hasAria && !imgAlt) {
      emptyButtonOrLinkCount += 1;
    }
  }

  const headEl = root.querySelector('head');
  const headScripts = headEl ? headEl.querySelectorAll('script[src]') : [];
  let headBlockingScriptsCount = 0;
  for (const s of headScripts) {
    const isAsync = s.getAttribute('async') !== undefined;
    const isDefer = s.getAttribute('defer') !== undefined;
    const isModule = (s.getAttribute('type') ?? '').toLowerCase() === 'module';
    if (!isAsync && !isDefer && !isModule) {
      headBlockingScriptsCount += 1;
    }
  }

  const externalScriptsCount = root.querySelectorAll('script[src]').length;
  const stylesheetCount = root.querySelectorAll('link[rel="stylesheet"]').length;
  const hasMetaDescription = Boolean(
    root.querySelector('meta[name="description"]')?.getAttribute('content')?.trim()
  );
  const hasOgTitle = Boolean(
    root.querySelector('meta[property="og:title"]')?.getAttribute('content')?.trim()
  );

  const lowerHeaderKeys = new Set(Object.keys(headers).map((h) => h.toLowerCase()));
  const securityHeadersPresent = EXPECTED_SECURITY_HEADERS.filter((h) =>
    lowerHeaderKeys.has(h)
  );
  const missingSecurityHeaders = EXPECTED_SECURITY_HEADERS.filter(
    (h) => !lowerHeaderKeys.has(h)
  );

  return {
    hasViewportMeta,
    blocksZoom,
    fixedLargeWidthHints,
    hasMainLandmark,
    hasNavLandmark,
    hasHeaderLandmark,
    h1Count,
    imgCount: images.length,
    missingAltCount,
    formControlCount,
    unlabeledInputCount,
    emptyButtonOrLinkCount,
    htmlBytes: Buffer.byteLength(html, 'utf8'),
    headBlockingScriptsCount,
    externalScriptsCount,
    stylesheetCount,
    hasMetaDescription,
    hasOgTitle,
    securityHeadersPresent,
    missingSecurityHeaders,
  };
}
