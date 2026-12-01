import { API_BASE_URL, buildApiUrl } from '../config/runtimeEnv';

declare global {
  interface Window {
    __NEURON_DESKTOP_BRIDGE__?: boolean;
    __NEURON_REMOTE_APP_URL__?: string;
  }
}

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

// When running inside the local Windows desktop bridge, remember if Edge direct CORS works better than the PowerShell proxy
let preferDirectRemoteOrigin = false;

function getDesktopRemoteBaseUrl(): string {
  if (API_BASE_URL) return '';
  if (typeof window === 'undefined') return '';
  const injected = window.__NEURON_REMOTE_APP_URL__?.trim().replace(/\/+$/, '');
  if (!injected) return '';
  const host = window.location.hostname.toLowerCase();
  const isLocalHost = host === 'localhost' || host === '127.0.0.1';
  if (window.__NEURON_DESKTOP_BRIDGE__ || isLocalHost) {
    return injected;
  }
  return '';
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

async function warmUpApiGateway(parentSignal?: AbortSignal | null): Promise<boolean> {
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  parentSignal?.addEventListener('abort', onParentAbort, { once: true });
  const timer = window.setTimeout(() => controller.abort(), 3000);

  try {
    const resp = await fetch(buildApiUrl(`/api/health?_w=${Date.now()}`), {
      method: 'GET',
      cache: 'no-store',
      credentials: 'same-origin',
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
      Math.min(timeoutMs, 26000),
      'include'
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
  const desktopRemoteBase = getDesktopRemoteBaseUrl();
  const primaryUrl =
    preferDirectRemoteOrigin && desktopRemoteBase
      ? buildDirectRemoteUrl(desktopRemoteBase, path)
      : buildApiUrl(path);
  const primaryCredentials: RequestCredentials =
    preferDirectRemoteOrigin && desktopRemoteBase ? 'include' : 'same-origin';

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

      // If the Windows local bridge cannot reach the server (or hit a login HTML page),
      // try direct browser CORS once (uses Edge's own network/cookies) or fail fast into offline mode.
      if (isBridgeOffline) {
        if (desktopRemoteBase) {
          const directRes = await tryDirectRemoteBridgeFallback(
            desktopRemoteBase,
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

      // Never multiply-retry genuine API responses that already reached our Express server (X-Neuron-Api: 1).
      // Only retry gateway HTML pages or transient proxy 502/503/504 errors before reaching Express.
      const shouldRetryResponse =
        attempt < maxRetries &&
        !hasBackendMarker &&
        ((expectJson && isHtml) || TRANSIENT_GATEWAY_STATUSES.has(response.status));

      if (shouldRetryResponse) {
        const backoffMs = Math.min(1000, 300 * 2 ** attempt);
        await sleep(backoffMs, init.signal);
        await warmUpApiGateway(init.signal);
        continue;
      }

      // On final HTML failure inside the desktop bridge, attempt direct browser CORS fallback
      if (expectJson && isHtml && !hasBackendMarker && desktopRemoteBase) {
        const directRes = await tryDirectRemoteBridgeFallback(
          desktopRemoteBase,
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
        const backoffMs = Math.min(1000, 300 * 2 ** attempt);
        await sleep(backoffMs, init.signal);
        await warmUpApiGateway(init.signal);
        continue;
      }

      if (desktopRemoteBase) {
        const directRes = await tryDirectRemoteBridgeFallback(
          desktopRemoteBase,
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
    'Unable to reach the server across your current network connection. Check VPN or internet connectivity and try again.',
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

  const trimmedLower = rawText.trim().slice(0, 300).toLowerCase();
  const looksLikeHtml =
    contentType.includes('text/html') ||
    trimmedLower.startsWith('<!doctype') ||
    trimmedLower.startsWith('<html');

  if (!response.ok) {
    const apiErrObj = payload?.error as { message?: string; code?: string } | undefined;
    if (apiErrObj?.message) {
      throw new AssistantApiError(
        apiErrObj.message,
        apiErrObj.code ?? 'API_ERROR',
        response.status
      );
    }

    if (looksLikeHtml) {
      throw new AssistantApiError(
        'The server gateway returned a temporary HTML page while connecting (VPN/proxy interruption or container restart). Please try again.',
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
      const looksLikeAuthRedirect =
        response.redirected ||
        response.url.includes('accounts.google.com') ||
        trimmedLower.includes('sign in') ||
        trimmedLower.includes('accounts.google');

      const msg = looksLikeAuthRedirect
        ? 'Your browser preview session was reset after a network/VPN change. Refresh the page once to re-establish the session, then send again.'
        : 'The connection gateway or VPN returned an HTML page instead of API data. Try retrying once, refreshing the page, or toggling VPN.';

      throw new AssistantApiError(
        msg,
        looksLikeAuthRedirect ? 'GATEWAY_AUTH_REDIRECT' : 'GATEWAY_HTML_BLOCKED',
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
