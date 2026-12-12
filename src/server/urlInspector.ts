import dns from 'node:dns/promises';
import type { AuditedFile, UrlInspectionMetadata } from '../types/audit';
import {
  detectLanguageFromPath,
  isLikelyBinaryContent,
  selectFilesForAuditBudget,
  shouldExcludeFilePath,
} from '../utils/fileFilter';
import {
  isPrivateOrReservedIp,
  parseGitHubRepoUrl,
  validatePublicHttpUrl,
} from '../utils/urlSecurity';

const FETCH_TIMEOUT_MS = 12_000;
const MAX_RESPONSE_BYTES = 1_500_000;

/**
 * Free-tier hosts (Render and friends) put idle services to sleep. The
 * first request then gets a "waking up" shell — Render answers HTTP 503
 * with an "Application loading" page — for up to ~50 seconds while the
 * real app boots. Grading that shell produces a bogus score for an app
 * that was never actually seen, so live-site audits detect the shell,
 * wait, and retry until the real page answers (bounded, see below).
 */
const WAKE_SHELL_MARKERS = [
  /application loading/i,
  /service (is )?(waking|starting|spinning) up/i,
  /waking up (your|the) (service|app|application)/i,
  /please wait while .{0,40}(starts|wakes|loads)/i,
  /this (service|app|application) is (asleep|sleeping|waking)/i,
];

export function isWakeUpShell(status: number, html: string): boolean {
  // A gateway/asleep status is never the app itself — retry rather than
  // grade an error page as if it were the site.
  if (status === 502 || status === 503 || status === 504) {
    return true;
  }
  // Some hosts serve the loading interstitial with a 200. Shell pages are
  // tiny, so only trust markers near the top of a small page.
  if (status === 200 && html.length < 60_000) {
    const head = html.slice(0, 20_000);
    return WAKE_SHELL_MARKERS.some((marker) => marker.test(head));
  }
  return false;
}

export interface WakeRetryOptions {
  /** Total time budget for waiting out a sleeping site. Default 70s. */
  maxWaitMs?: number;
  /** Delay between wake-up checks. Default 5s. */
  intervalMs?: number;
  /** Injectable for tests so they never really wait. */
  sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_WAKE_MAX_WAIT_MS = 70_000;
const DEFAULT_WAKE_INTERVAL_MS = 5_000;

function isRetryableWakeError(error: unknown): boolean {
  // While a service wakes, the connection may hang (fetch timeout) or be
  // reset. SSRF/validation errors must never be retried or masked, so only
  // transport-level failures qualify.
  if (!(error instanceof Error)) return false;
  return error.name === 'TimeoutError' || error.name === 'AbortError' || error instanceof TypeError;
}

/**
 * Headers for api.github.com calls. When GITHUB_TOKEN is set, GitHub
 * authenticates the request: 5,000 requests/hour instead of the
 * unauthenticated 60/hour, which is shared across a hosting provider's
 * egress IPs and is what made public-repo audits fail with
 * "GitHub API returned 403 (Forbidden)". The token is sent ONLY to
 * api.github.com — never to raw.githubusercontent.com (which needs no
 * auth and has no API rate limit), never logged, and never put in an
 * error message. With no token set, behaviour is unchanged.
 */
export function gitHubApiHeaders(): Record<string, string> {
  const token = process.env.GITHUB_TOKEN?.trim();
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json' };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function assertHostnameIsPublic(hostname: string): Promise<void> {
  const results = await dns.lookup(hostname, { all: true });
  if (!results || results.length === 0) {
    throw new Error(`Could not resolve hostname: ${hostname}`);
  }
  for (const entry of results) {
    if (isPrivateOrReservedIp(entry.address)) {
      throw new Error(`Blocked private or reserved destination IP for host: ${hostname}`);
    }
  }
}

async function safeFetch(
  rawUrl: string,
  init: RequestInit = {},
  maxRedirects = 4
): Promise<{ response: Response; finalUrl: string; elapsedMs: number }> {
  let currentUrl = validatePublicHttpUrl(rawUrl);
  const start = Date.now();

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    await assertHostnameIsPublic(currentUrl.hostname);

    const response = await fetch(currentUrl.toString(), {
      ...init,
      redirect: 'manual',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: {
        'User-Agent': 'StackAuditAI/1.0 (Security-Checked Inspector)',
        ...(init.headers ?? {}),
      },
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        throw new Error(`Redirect (${response.status}) missing Location header.`);
      }
      const nextUrl = new URL(location, currentUrl);
      currentUrl = validatePublicHttpUrl(nextUrl.toString());
      continue;
    }

    return {
      response,
      finalUrl: currentUrl.toString(),
      elapsedMs: Date.now() - start,
    };
  }

  throw new Error('Too many redirects while fetching target URL.');
}

async function readTextWithLimit(response: Response, maxBytes = MAX_RESPONSE_BYTES): Promise<string> {
  const contentLength = response.headers.get('content-length');
  if (contentLength && Number(contentLength) > maxBytes) {
    throw new Error(`Response exceeded ${Math.round(maxBytes / 1024)} KB safety limit.`);
  }

  const buffer = await response.arrayBuffer();
  if (buffer.byteLength > maxBytes) {
    return new TextDecoder('utf-8', { fatal: false }).decode(buffer.slice(0, maxBytes));
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(buffer);
}

export async function inspectUrlOrRepo(
  rawUrl: string,
  options: { wakeRetry?: WakeRetryOptions } = {}
): Promise<{
  projectName: string;
  files: AuditedFile[];
  filteredOutCount: number;
  metadata: UrlInspectionMetadata;
}> {
  const validated = validatePublicHttpUrl(rawUrl);
  const gh = parseGitHubRepoUrl(validated.toString());

  if (gh) {
    return fetchPublicGitHubRepo(gh.owner, gh.repo, gh.branch);
  }

  return fetchLiveWebApp(validated.toString(), options.wakeRetry);
}

async function fetchPublicGitHubRepo(
  owner: string,
  repo: string,
  requestedBranch?: string
): Promise<{
  projectName: string;
  files: AuditedFile[];
  filteredOutCount: number;
  metadata: UrlInspectionMetadata;
}> {
  const repoApiUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const { response: repoRes, elapsedMs } = await safeFetch(repoApiUrl, {
    headers: gitHubApiHeaders(),
  });

  if (!repoRes.ok) {
    if (repoRes.status === 404) {
      throw new Error(`GitHub repository "${owner}/${repo}" was not found or is private.`);
    }
    throw new Error(`GitHub API returned ${repoRes.status} (${repoRes.statusText}).`);
  }

  const repoMeta = (await repoRes.json()) as {
    default_branch?: string;
    description?: string;
    language?: string;
    stargazers_count?: number;
  };
  const branch = requestedBranch || repoMeta.default_branch || 'main';

  const treeUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(
    repo
  )}/git/trees/${encodeURIComponent(branch)}?recursive=1`;

  const { response: treeRes } = await safeFetch(treeUrl, {
    headers: gitHubApiHeaders(),
  });

  if (!treeRes.ok) {
    throw new Error(`Unable to read repository tree for branch "${branch}" (status ${treeRes.status}).`);
  }

  const treeData = (await treeRes.json()) as {
    tree?: Array<{ path?: string; type?: string; size?: number }>;
    truncated?: boolean;
  };

  const blobs = (treeData.tree ?? []).filter((item) => item.type === 'blob' && item.path);
  let filteredOutCount = 0;
  const candidateEntries: Array<{ path: string; size: number }> = [];

  for (const item of blobs) {
    const filePath = item.path!;
    const size = item.size ?? 0;
    if (shouldExcludeFilePath(filePath) || size > 180_000) {
      filteredOutCount += 1;
    } else {
      candidateEntries.push({ path: filePath, size });
    }
  }

  if (candidateEntries.length === 0) {
    throw new Error('No auditable source files were found in this repository.');
  }

  const placeholderFiles: AuditedFile[] = candidateEntries.map((entry) => ({
    path: entry.path,
    content: '',
    size: entry.size,
    language: detectLanguageFromPath(entry.path),
  }));

  const { selected, omittedCount } = selectFilesForAuditBudget(placeholderFiles, 180_000, 28);
  filteredOutCount += omittedCount;

  const fetchedFiles: AuditedFile[] = [];
  const concurrency = 6;

  for (let i = 0; i < selected.length; i += concurrency) {
    const chunk = selected.slice(i, i + concurrency);
    const results = await Promise.all(
      chunk.map(async (item) => {
        const rawFileUrl = `https://raw.githubusercontent.com/${encodeURIComponent(
          owner
        )}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/${item.path
          .split('/')
          .map(encodeURIComponent)
          .join('/')}`;
        try {
          const { response } = await safeFetch(rawFileUrl);
          if (!response.ok) return null;
          const content = await readTextWithLimit(response, 150_000);
          if (isLikelyBinaryContent(content)) return null;
          return {
            path: item.path,
            content,
            size: content.length,
            language: item.language,
          } satisfies AuditedFile;
        } catch {
          return null;
        }
      })
    );
    for (const file of results) {
      if (file) fetchedFiles.push(file);
    }
  }

  if (fetchedFiles.length === 0) {
    throw new Error('Failed to download source files from GitHub.');
  }

  return {
    projectName: `${owner}/${repo}`,
    files: fetchedFiles,
    filteredOutCount,
    metadata: {
      url: `https://github.com/${owner}/${repo}`,
      kind: 'github_repo',
      statusCode: repoRes.status,
      responseTimeMs: elapsedMs,
      fetchedAt: new Date().toISOString(),
      notes: [
        `Branch: ${branch}`,
        repoMeta.language ? `Primary language: ${repoMeta.language}` : 'Multi-language repository',
        treeData.truncated ? 'Large repository tree truncated to prioritized files.' : 'Full repository tree scanned.',
      ],
    },
  };
}

import { analyzeLiveHtmlAndHeaders } from './domAnalyzer';

async function fetchLiveWebApp(
  targetUrl: string,
  wakeRetry: WakeRetryOptions = {}
): Promise<{
  projectName: string;
  files: AuditedFile[];
  filteredOutCount: number;
  metadata: UrlInspectionMetadata;
}> {
  const maxWaitMs = wakeRetry.maxWaitMs ?? DEFAULT_WAKE_MAX_WAIT_MS;
  const intervalMs = wakeRetry.intervalMs ?? DEFAULT_WAKE_INTERVAL_MS;
  const sleep =
    wakeRetry.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  // Every attempt goes through safeFetch, so the URL and its DNS answers
  // are re-validated against the SSRF rules on each retry, not just once.
  const startedAt = Date.now();
  let waitedMs = 0;
  let attempts = 0;
  let response: Response | undefined;
  let finalUrl: string;
  let html: string;

  for (;;) {
    attempts += 1;
    try {
      const fetched = await safeFetch(targetUrl, {
        headers: { Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8' },
      });
      response = fetched.response;
      finalUrl = fetched.finalUrl;
      html = await readTextWithLimit(response, 600_000);
    } catch (error) {
      if (!isRetryableWakeError(error)) {
        throw error;
      }
      response = undefined;
      finalUrl = targetUrl;
      html = '';
    }

    if (response && !isWakeUpShell(response.status, html)) {
      break;
    }

    const elapsedMs = Date.now() - startedAt;
    if (waitedMs + intervalMs > maxWaitMs || elapsedMs >= maxWaitMs) {
      const statusNote = response ? ` (HTTP ${response.status})` : '';
      throw new Error(
        `This site appears to be asleep or still waking up${statusNote} — ` +
          `it did not serve its real page within ${Math.round(maxWaitMs / 1000)} seconds, ` +
          `so the loading page was not graded. Wait a minute and run the audit again.`
      );
    }
    await sleep(intervalMs);
    waitedMs += intervalMs;
  }

  if (!response) {
    // Unreachable: the loop only breaks with a real (non-shell) response.
    throw new Error('This site appears to be asleep or still waking up. Wait a minute and run the audit again.');
  }

  const elapsedMs = Date.now() - startedAt;
  const parsedFinal = new URL(finalUrl);

  const interestingHeaderNames = [
    'content-security-policy',
    'strict-transport-security',
    'x-frame-options',
    'x-content-type-options',
    'referrer-policy',
    'permissions-policy',
    'access-control-allow-origin',
    'access-control-allow-credentials',
    'cache-control',
    'server',
    'x-powered-by',
    'content-type',
  ];

  const headersObj: Record<string, string> = {};
  for (const name of interestingHeaderNames) {
    const val = response.headers.get(name);
    if (val) {
      headersObj[name] = val;
    }
  }

  const liveDomTelemetry = analyzeLiveHtmlAndHeaders(html, headersObj);

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const pageTitle = titleMatch ? titleMatch[1].trim().slice(0, 120) : parsedFinal.hostname;

  const domJson = JSON.stringify(liveDomTelemetry, null, 2);

  const files: AuditedFile[] = [
    {
      path: '__live_inspection__/http-response.json',
      language: 'json',
      size: 0,
      content: '',
    },
    {
      path: '__live_inspection__/dom-a11y-telemetry.json',
      language: 'json',
      size: domJson.length,
      content: domJson,
    },
    {
      path: '__live_inspection__/index.html',
      language: 'html',
      size: html.length,
      content: html,
    },
  ];

  files[0].content = JSON.stringify(
    {
      requestedUrl: targetUrl,
      finalUrl,
      statusCode: response.status,
      responseTimeMs: elapsedMs,
      securityHeadersPresent: Object.keys(headersObj),
      headers: headersObj,
    },
    null,
    2
  );
  files[0].size = files[0].content.length;

  // Discover up to 5 same-origin scripts or stylesheets
  const scriptMatches = Array.from(html.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)).map(
    (m) => m[1]
  );
  const cssMatches = Array.from(
    html.matchAll(/<link[^>]+rel=["']stylesheet["'][^>]+href=["']([^"']+)["']/gi)
  ).map((m) => m[1]);

  const assetUrls = Array.from(new Set([...scriptMatches, ...cssMatches])).slice(0, 5);
  let skippedAssets = 0;

  for (const rawAsset of assetUrls) {
    try {
      const resolved = new URL(rawAsset, parsedFinal);
      if (resolved.origin !== parsedFinal.origin) {
        skippedAssets += 1;
        continue;
      }
      const { response: assetRes } = await safeFetch(resolved.toString());
      if (!assetRes.ok) continue;
      const body = await readTextWithLimit(assetRes, 120_000);
      if (isLikelyBinaryContent(body)) {
        skippedAssets += 1;
        continue;
      }
      const assetPath = resolved.pathname.replace(/^\/+/, '') || 'bundle.js';
      files.push({
        path: `__live_inspection__/assets/${assetPath}`,
        language: detectLanguageFromPath(assetPath),
        size: body.length,
        content: body,
      });
    } catch {
      skippedAssets += 1;
    }
  }

  return {
    projectName: parsedFinal.hostname,
    files,
    filteredOutCount: skippedAssets,
    metadata: {
      url: finalUrl,
      kind: 'live_site',
      statusCode: response.status,
      responseTimeMs: elapsedMs,
      headers: headersObj,
      title: pageTitle,
      fetchedAt: new Date().toISOString(),
      liveDomTelemetry,
      notes: [
        ...(attempts > 1
          ? [`Site was asleep; waited ${Math.round(waitedMs / 1000)}s for it to wake before auditing.`]
          : []),
        `HTTP ${response.status} in ${elapsedMs}ms`,
        `DOM check: ${liveDomTelemetry.unlabeledInputCount} unlabeled inputs · ${liveDomTelemetry.missingAltCount} missing alt · ${liveDomTelemetry.headBlockingScriptsCount} blocking scripts`,
      ],
    },
  };
}
