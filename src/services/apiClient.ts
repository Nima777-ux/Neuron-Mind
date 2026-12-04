import {
  buildApiUrl,
  getRemoteApiBaseUrl,
  isNativeShellOrigin,
} from '../config/runtimeEnv';

export class AssistantApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(message: string, code = 'API_ERROR', status = 500) {
    super(message);
    this.name = 'AssistantApiError';
    this.code = code;
    this.status = status;
  }
}

export interface ResilientFetchOptions {
  retries?: number;
  timeoutMs?: number;
  expectJson?: boolean;
}

const TRANSIENT_GATEWAY_STATUSES = new Set([408, 429, 502, 503, 504, 520, 521, 522, 523, 524]);

// Remember if direct cross-origin CORS works better than the local proxy or static same-origin
let preferDirectRemoteOrigin = false;

function getFallbackRemoteBaseUrl(): string {
  if (typeof window === 'undefined') return '';
  if (isNativeShellOrigin()) return '';

  const host = window.location.hostname.toLowerCase();
  // Inside AI Studio's live dev preview, keep requests on the same ais-dev origin
  if (host.startsWith('ais-dev-') && !window.__NEURON_DESKTOP_BRIDGE__) {
    return '';
  }

  const remote = getRemoteApiBaseUrl();
  if (!remote) return '';
  const currentOrigin = window.location.origin?.replace(/\/+$/, '');
  if (remote === currentOrigin) return '';
  return remote;
}

function buildDirectRemoteUrl(remoteBase: string, path: string): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${remoteBase}${normalizedPath}`;
}

function sleep(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(signal?.reason instanceof Error ? signal.reason : new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

let inFlightIframeRefresh: Promise<boolean> | null = null;

async function refreshGatewaySessionViaIframe(parentSignal?: AbortSignal | null): Promise<boolean> {
  if (typeof document === 'undefined' || isNativeShellOrigin()) {
    return false;
  }
  if (parentSignal?.aborted) {
    return false;
  }
  if (inFlightIframeRefresh) {
    return inFlightIframeRefresh;
  }

  inFlightIframeRefresh = new Promise<boolean>((resolve) => {
    const parent = document.body || document.documentElement;
    if (!parent) {
      resolve(false);
      return;
    }

    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.tabIndex = -1;
    iframe.style.cssText =
      'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;border:0;left:-9999px;top:-9999px;';

    let settled = false;
    let totalTimer = 0;
    let postCheckTimer = 0;

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(totalTimer);
      window.clearTimeout(postCheckTimer);
      parentSignal?.removeEventListener('abort', onAbort);
      iframe.removeEventListener('load', onLoad);
      iframe.removeEventListener('error', onError);
      try {
        iframe.remove();
      } catch {
        // Ignore DOM removal errors
      }
      resolve(ok);
    };

    const onAbort = () => finish(false);
    parentSignal?.addEventListener('abort', onAbort, { once: true });

    const onError = () => finish(false);

    const onLoad = () => {
      try {
        const doc = iframe.contentDocument;
        const href = doc?.location?.href || '';
        const pathname = doc?.location?.pathname || '';
        const bodyText = (doc?.body?.textContent || '').trim();

        if (pathname.includes('/api/health') || (bodyText.startsWith('{') && bodyText.includes('"ok"'))) {
          finish(true);
          return;
        }

        if (href.includes('__cookie_check') || bodyText.includes('verifyCanSetCookies')) {
          const errorEl = doc?.querySelector('#error-ui');
          if (errorEl && !errorEl.classList.contains('hidden')) {
            finish(false);
            return;
          }
          window.clearTimeout(postCheckTimer);
          postCheckTimer = window.setTimeout(() => finish(true), 2200);
          return;
        }

        finish(false);
      } catch {
        // Cross-origin navigation (e.g. accounts.google.com sign-in) cannot auto-complete silently
        finish(false);
      }
    };

    totalTimer = window.setTimeout(() => finish(false), 4500);
    iframe.addEventListener('load', onLoad);
    iframe.addEventListener('error', onError);
    iframe.src = buildApiUrl(`/api/health?_iframe_refresh=${Date.now()}`);
    parent.appendChild(iframe);
  }).finally(() => {
    inFlightIframeRefresh = null;
  });

  return inFlightIframeRefresh;
}

async function warmUpApiGateway(parentSignal?: AbortSignal | null): Promise<boolean> {
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  parentSignal?.addEventListener('abort', onParentAbort, { once: true });
  const timer = window.setTimeout(() => controller.abort(), 3000);

  const fallbackRemoteBase = getFallbackRemoteBaseUrl();
  const useDirect =
    !isNativeShellOrigin() &&
    Boolean(fallbackRemoteBase) &&
    preferDirectRemoteOrigin;
  const healthPath = `/api/health?_w=${Date.now()}`;
  const targetUrl = useDirect
    ? buildDirectRemoteUrl(fallbackRemoteBase, healthPath)
    : buildApiUrl(healthPath);

  try {
    const resp = await fetch(targetUrl, {
      method: 'GET',
      cache: 'no-store',
      credentials: useDirect || isNativeShellOrigin() ? 'omit' : 'same-origin',
      headers: {
        Accept: 'application/json',
        'X-Requested-With': 'NeuronMindClient',
      },
      signal: controller.signal,
    });
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    if (!resp.ok || !ct.includes('application/json')) {
      return false;
    }
    const data = (await resp.json().catch(() => null)) as { status?: string } | null;
    return data?.status === 'ok';
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
    parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

async function fetchWithAttemptTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  credentialsMode: RequestCredentials = 'same-origin'
): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = init.signal;
  if (externalSignal?.aborted) {
    throw externalSignal.reason instanceof Error
      ? externalSignal.reason
      : new DOMException('Aborted', 'AbortError');
  }

  let timedOut = false;
  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  const timer = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const mergedHeaders = new Headers(init.headers ?? {});
    if (!mergedHeaders.has('Accept')) {
      mergedHeaders.set('Accept', 'application/json');
    }
    if (!mergedHeaders.has('X-Requested-With')) {
      mergedHeaders.set('X-Requested-With', 'NeuronMindClient');
    }

    return await fetch(url, {
      ...init,
      cache: 'no-store',
      credentials: init.credentials ?? credentialsMode,
      redirect: init.redirect ?? 'follow',
      headers: mergedHeaders,
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut && !externalSignal?.aborted) {
      throw new AssistantApiError(
        'Request timed out waiting for the server over the current network.',
        'GATEWAY_TIMEOUT',
        504
      );
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

function isGatewayHtmlResponse(response: Response): boolean {
  const ct = (response.headers.get('content-type') || '').toLowerCase();
  return ct.includes('text/html') || ct.includes('application/xhtml+xml');
}

async function tryDirectRemoteBridgeFallback(
  remoteBase: string,
  path: string,
  init: RequestInit,
  timeoutMs: number,
  expectJson: boolean
): Promise<Response | null> {
  if (!remoteBase || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return null;
  }
  const directUrl = buildDirectRemoteUrl(remoteBase, path);
  try {
    const directRes = await fetchWithAttemptTimeout(
      directUrl,
      { ...init, mode: 'cors' },
      Math.min(timeoutMs, 58000),
      'omit'
    );
    const hasBackendMarker = directRes.headers.get('x-neuron-api') === '1';
    const isHtml = isGatewayHtmlResponse(directRes);
    if (hasBackendMarker || (!isHtml && (directRes.ok || !expectJson))) {
      preferDirectRemoteOrigin = true;
      return directRes;
    }
    return null;
  } catch {
    return null;
  }
}

export async function resilientApiFetch(
  path: string,
  init: RequestInit = {},
  options: ResilientFetchOptions = {}
): Promise<Response> {
  const maxRetries = Math.max(0, options.retries ?? 1);
  const timeoutMs = Math.max(5000, options.timeoutMs ?? 28000);
  const expectJson = options.expectJson ?? true;
  const fallbackRemoteBase = getFallbackRemoteBaseUrl();
  const useDirectPrimary =
    !isNativeShellOrigin() &&
    Boolean(fallbackRemoteBase) &&
    preferDirectRemoteOrigin;
  const primaryUrl = useDirectPrimary
    ? buildDirectRemoteUrl(fallbackRemoteBase, path)
    : buildApiUrl(path);
  const primaryCredentials: RequestCredentials =
    useDirectPrimary || isNativeShellOrigin() ? 'omit' : 'same-origin';

  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (init.signal?.aborted) {
      throw init.signal.reason instanceof Error
        ? init.signal.reason
        : new DOMException('Aborted', 'AbortError');
    }

    try {
      const response = await fetchWithAttemptTimeout(
        primaryUrl,
        init,
        timeoutMs,
        primaryCredentials
      );
      const isHtml = isGatewayHtmlResponse(response);
      const hasBackendMarker = response.headers.get('x-neuron-api') === '1';
      const isBridgeOffline = response.headers.get('x-neuron-bridge-offline') === '1';

      // If the local bridge cannot reach the server (or hit a login HTML page),
      // try direct browser CORS once or fail fast into offline mode.
      if (isBridgeOffline) {
        if (fallbackRemoteBase) {
          const directRes = await tryDirectRemoteBridgeFallback(
            fallbackRemoteBase,
            path,
            init,
            timeoutMs,
            expectJson
          );
          if (directRes) {
            return directRes;
          }
        }
        return response;
      }

      // If same-origin static hosting / unrouted edge returned 404 without hitting Express (X-Neuron-Api: 1),
      // immediately fall back to the remote Shared App backend without wasting retries.
      if (response.status === 404 && !hasBackendMarker && fallbackRemoteBase && !useDirectPrimary) {
        const directRes = await tryDirectRemoteBridgeFallback(
          fallbackRemoteBase,
          path,
          init,
          timeoutMs,
          expectJson
        );
        if (directRes) {
          return directRes;
        }
        return response;
      }

      // Never multiply-retry genuine API responses that already reached our Express server (X-Neuron-Api: 1).
      // Retry gateway HTML pages (including 200 __cookie_check or 405 POST redirects) or transient proxy errors.
      const shouldRetryResponse =
        attempt < maxRetries &&
        !hasBackendMarker &&
        response.status !== 404 &&
        ((expectJson && isHtml) || TRANSIENT_GATEWAY_STATUSES.has(response.status));

      if (shouldRetryResponse) {
        if (expectJson && isHtml && !useDirectPrimary && !isNativeShellOrigin()) {
          await refreshGatewaySessionViaIframe(init.signal);
        } else {
          const backoffMs = Math.min(1000, 300 * 2 ** attempt);
          await sleep(backoffMs, init.signal);
        }
        await warmUpApiGateway(init.signal);
        continue;
      }

      // On final HTML failure inside a local bridge/static shell, attempt direct browser CORS fallback
      if (expectJson && isHtml && !hasBackendMarker && fallbackRemoteBase && !useDirectPrimary) {
        const directRes = await tryDirectRemoteBridgeFallback(
          fallbackRemoteBase,
          path,
          init,
          timeoutMs,
          expectJson
        );
        if (directRes) {
          return directRes;
        }
      }

      return response;
    } catch (err) {
      if (init.signal?.aborted || isAbortError(err)) {
        throw err;
      }
      lastError = err;

      // If direct remote failed mid-session, clear the sticky preference and allow next attempt or bridge
      if (preferDirectRemoteOrigin) {
        preferDirectRemoteOrigin = false;
      }

      const isTimeoutOrNetwork =
        err instanceof TypeError ||
        (err instanceof AssistantApiError && err.code === 'GATEWAY_TIMEOUT');

      if (isTimeoutOrNetwork && attempt < maxRetries) {
        if (err instanceof TypeError && !useDirectPrimary && !isNativeShellOrigin()) {
          await refreshGatewaySessionViaIframe(init.signal);
        } else {
          const backoffMs = Math.min(1000, 300 * 2 ** attempt);
          await sleep(backoffMs, init.signal);
        }
        await warmUpApiGateway(init.signal);
        continue;
      }

      if (fallbackRemoteBase && !useDirectPrimary) {
        const directRes = await tryDirectRemoteBridgeFallback(
          fallbackRemoteBase,
          path,
          init,
          timeoutMs,
          expectJson
        );
        if (directRes) {
          return directRes;
        }
      }

      break;
    }
  }

  if (lastError instanceof AssistantApiError) {
    throw lastError;
  }

  throw new AssistantApiError(
    'Unable to reach the server across your current network connection (gateway redirect or VPN interruption). Click Retry or Reload the page.',
    'NETWORK_UNREACHABLE',
    503
  );
}

export async function parseJsonResponse<T>(response: Response): Promise<T> {
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  const rawText = await response.text().catch(() => '');

  let payload: Record<string, unknown> | null = null;
  if (rawText) {
    try {
      const parsed = JSON.parse(rawText);
      if (parsed && typeof parsed === 'object') {
        payload = parsed as Record<string, unknown>;
      }
    } catch {
      payload = null;
    }
  }

  const sampleLower = rawText.trim().slice(0, 12000).toLowerCase();
  const trimmedLower = sampleLower.slice(0, 300);
  const looksLikeHtml =
    contentType.includes('text/html') ||
    trimmedLower.startsWith('<!doctype') ||
    trimmedLower.startsWith('<html');

  const titleMatch = rawText.match(/<title[^>]*>([^<]{1,120})<\/title>/i);
  const htmlTitle = titleMatch?.[1]?.replace(/\s+/g, ' ').trim() || '';
  const htmlTitleLower = htmlTitle.toLowerCase();

  const looksLikeAuthHtml =
    looksLikeHtml &&
    (response.redirected ||
      response.url.includes('accounts.google.com') ||
      response.url.includes('__cookie_check') ||
      htmlTitleLower === 'cookie check' ||
      htmlTitleLower.includes('sign in') ||
      sampleLower.includes('__cookie_check') ||
      sampleLower.includes('verifycansetcookies') ||
      sampleLower.includes('aistudio_auth_flow') ||
      sampleLower.includes('_aistudio-iframe') ||
      sampleLower.includes('action required to load your app') ||
      sampleLower.includes('accounts.google') ||
      sampleLower.includes('sign in'));

  if (!response.ok) {
    const apiErrObj = payload?.error as { message?: string; code?: string } | undefined;
    if (apiErrObj?.message) {
      throw new AssistantApiError(
        apiErrObj.message,
        apiErrObj.code ?? 'API_ERROR',
        response.status
      );
    }

    if (response.status === 404) {
      throw new AssistantApiError(
        'The assistant backend endpoint could not be found at this server URL (404). If you opened the Shared App or another device, re-share/publish the app from AI Studio and refresh this page.',
        'BACKEND_NOT_FOUND',
        404
      );
    }

    if (looksLikeAuthHtml || response.status === 405) {
      throw new AssistantApiError(
        'Your browser session cookie was refreshed or reset by the gateway/VPN. Click Retry or Reload the page to send again.',
        'GATEWAY_AUTH_REDIRECT',
        response.status
      );
    }

    if (looksLikeHtml) {
      const detail = htmlTitle ? ` (HTTP ${response.status} · ${htmlTitle})` : ` (HTTP ${response.status})`;
      throw new AssistantApiError(
        `The server gateway returned a temporary HTML page while connecting${detail}. Please try again.`,
        'GATEWAY_HTML_BLOCKED',
        response.status
      );
    }

    throw new AssistantApiError(
      `Request failed with status ${response.status}.`,
      'API_ERROR',
      response.status
    );
  }

  if (!payload) {
    if (looksLikeHtml) {
      const detail = htmlTitle ? ` (${htmlTitle})` : '';
      const msg = looksLikeAuthHtml
        ? `Your browser session cookie was refreshed or reset by the gateway/VPN${detail}. Click Retry or Reload to send again.`
        : `The connection gateway or VPN returned an HTML page instead of API data${detail}. Try retrying once, refreshing the page, or toggling VPN.`;

      throw new AssistantApiError(
        msg,
        looksLikeAuthHtml ? 'GATEWAY_AUTH_REDIRECT' : 'GATEWAY_HTML_BLOCKED',
        response.status || 502
      );
    }

    throw new AssistantApiError(
      `Server returned an unexpected ${contentType || 'non-JSON'} response. Please try again.`,
      'NON_JSON_RESPONSE',
      response.status || 502
    );
  }

  return payload as T;
}

export async function resilientFetchJson<T>(
  path: string,
  init: RequestInit = {},
  options: ResilientFetchOptions = {}
): Promise<T> {
  const response = await resilientApiFetch(path, init, { ...options, expectJson: true });
  return parseJsonResponse<T>(response);
}
