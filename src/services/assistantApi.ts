import {
  AssistantApiError,
  parseJsonResponse,
  resilientApiFetch,
  resilientFetchJson,
} from './apiClient';
import type {
  AgentChatResponse,
  AgentOverviewResponse,
  AppLanguage,
  ChatAttachment,
  ChatMessage,
  ClientToolResult,
  ComputerFsContext,
  Conversation,
  DailyImportantEmailItem,
  WorkspaceSnapshot,
} from '../types/assistant';

export { AssistantApiError };

export async function fetchAgentOverview(): Promise<AgentOverviewResponse> {
  return resilientFetchJson<AgentOverviewResponse>('/api/agent/overview', {}, { retries: 1, timeoutMs: 10000 });
}

export async function fetchConversations(): Promise<Conversation[]> {
  const data = await resilientFetchJson<{ conversations: Conversation[] }>(
    '/api/agent/conversations',
    {},
    { retries: 1, timeoutMs: 10000 }
  );
  return data.conversations;
}

export async function createConversation(title?: string): Promise<Conversation> {
  const data = await resilientFetchJson<{ conversation: Conversation }>(
    '/api/agent/conversations',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title }),
    },
    { retries: 1, timeoutMs: 10000 }
  );
  return data.conversation;
}

export async function sendChatMessage(input: {
  message: string;
  conversationId?: string;
  uiLanguage: AppLanguage;
  history: ChatMessage[];
  workspaceContext: WorkspaceSnapshot;
  computerFsContext?: ComputerFsContext;
  attachments?: ChatAttachment[];
}): Promise<AgentChatResponse> {
  return resilientFetchJson<AgentChatResponse>(
    '/api/agent/chat',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    { retries: 1, timeoutMs: 26000 }
  );
}

export async function submitClientToolResults(input: {
  pendingSessionId: string;
  toolResults: ClientToolResult[];
}): Promise<AgentChatResponse> {
  return resilientFetchJson<AgentChatResponse>(
    '/api/agent/chat/tool-results',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    { retries: 1, timeoutMs: 26000 }
  );
}

export interface ResearchResponse {
  summary: string;
  sources: Array<{ title: string; uri: string }>;
  queriedAt: string;
}

export async function runWebResearch(
  query: string,
  language: AppLanguage,
  urls: string[] = []
): Promise<ResearchResponse> {
  const data = await resilientFetchJson<ResearchResponse>(
    '/api/tools/research',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, language, urls }),
    },
    { retries: 1, timeoutMs: 28000 }
  );
  if (typeof data.summary !== 'string') {
    throw new AssistantApiError('Web search returned an incomplete payload.', 'INVALID_RESPONSE', 502);
  }
  return {
    summary: data.summary,
    sources: Array.isArray(data.sources) ? data.sources : [],
    queriedAt: data.queriedAt || new Date().toISOString(),
  };
}

export async function inspectPublicUrl(
  url: string,
  prompt: string,
  language: AppLanguage
): Promise<{
  url: string;
  analysis: string;
  sources: Array<{ title: string; uri: string }>;
}> {
  const data = await resilientFetchJson<{
    url?: string;
    analysis?: string;
    sources?: Array<{ title: string; uri: string }>;
  }>(
    '/api/tools/inspect-url',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, prompt, language }),
    },
    { retries: 1, timeoutMs: 28000 }
  );
  if (typeof data.analysis !== 'string') {
    throw new AssistantApiError('Webpage inspection returned an incomplete payload.', 'INVALID_RESPONSE', 502);
  }
  return {
    url: data.url || url,
    analysis: data.analysis,
    sources: Array.isArray(data.sources) ? data.sources : [],
  };
}

export type VideoQualityOption = 'best' | '720p' | '480p' | 'audio';

export async function downloadRemoteUrl(
  url: string,
  options?: {
    quality?: VideoQualityOption;
    cookiesText?: string;
    cobaltApiUrl?: string;
  }
): Promise<{
  success: boolean;
  url: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  blob: Blob;
}> {
  const response = await resilientApiFetch(
    '/api/tools/download-stream',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url,
        quality: options?.quality ?? 'best',
        ...(options?.cookiesText?.trim() ? { cookiesText: options.cookiesText.trim() } : {}),
        ...(options?.cobaltApiUrl?.trim() ? { cobaltApiUrl: options.cobaltApiUrl.trim() } : {}),
      }),
    },
    { retries: 2, timeoutMs: 90000, expectJson: false }
  );

  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const errorMessage =
      payload?.error?.message ?? `Download failed with status ${response.status}.`;
    const errorCode = payload?.error?.code ?? 'DOWNLOAD_ERROR';
    throw new AssistantApiError(errorMessage, errorCode, response.status);
  }

  const blob = await response.blob();
  const headerFilename = response.headers.get('X-Download-Filename');
  const disposition = response.headers.get('Content-Disposition') || '';
  let filename = 'downloaded-file';

  if (headerFilename) {
    try {
      filename = decodeURIComponent(headerFilename);
    } catch {
      filename = headerFilename;
    }
  } else {
    const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
    const plainMatch = disposition.match(/filename="?([^";]+)"?/i);
    if (utf8Match?.[1]) {
      try {
        filename = decodeURIComponent(utf8Match[1]);
      } catch {
        filename = utf8Match[1];
      }
    } else if (plainMatch?.[1]) {
      filename = plainMatch[1];
    }
  }

  const headerMime =
    response.headers.get('X-Download-Mime') ||
    response.headers.get('content-type')?.split(';')[0].trim() ||
    blob.type ||
    'application/octet-stream';
  const headerSize = Number(response.headers.get('X-Download-Size'));
  const sizeBytes = Number.isFinite(headerSize) && headerSize > 0 ? headerSize : blob.size;
  const headerSourceUrl = response.headers.get('X-Source-Url');
  let finalUrl = url;
  if (headerSourceUrl) {
    try {
      finalUrl = decodeURIComponent(headerSourceUrl);
    } catch {
      finalUrl = headerSourceUrl;
    }
  }

  return {
    success: true,
    url: finalUrl,
    filename,
    mimeType: headerMime,
    sizeBytes,
    blob,
  };
}

export async function transcribeMeetingAudio(
  audioBase64: string,
  mimeType: string,
  language: AppLanguage
): Promise<{
  transcript: string;
  summary: string;
  decisions: string[];
  actionItems: Array<{ title: string; owner?: string; priority: 'low' | 'medium' | 'high' }>;
}> {
  return resilientFetchJson(
    '/api/agent/transcribe',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audioBase64, mimeType, language }),
    },
    { retries: 2, timeoutMs: 60000 }
  );
}

export async function transcribeVoiceAudio(
  audioBase64: string,
  mimeType: string,
  language: AppLanguage
): Promise<{ transcript: string }> {
  return resilientFetchJson(
    '/api/agent/voice-transcribe',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audioBase64, mimeType, language }),
    },
    { retries: 2, timeoutMs: 35000 }
  );
}

export async function synthesizeReplySpeech(
  text: string,
  language: AppLanguage
): Promise<{ audioBase64: string; mimeType: string; voiceName?: string; gender?: 'male' | 'female' }> {
  return resilientFetchJson(
    '/api/agent/tts',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, language }),
    },
    { retries: 2, timeoutMs: 35000 }
  );
}

export async function streamReplySpeech(
  text: string,
  language: AppLanguage,
  options: {
    signal?: AbortSignal;
    onMeta?: (meta: { voiceName: string; gender: 'male' | 'female'; totalChunks: number }) => void;
    onChunk: (chunk: { base64Pcm: string; sampleRate: number; chunkIndex: number }) => void;
  }
): Promise<void> {
  const response = await resilientApiFetch(
    '/api/agent/tts/stream',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream, application/json',
      },
      body: JSON.stringify({ text, language }),
      signal: options.signal,
    },
    { retries: 2, timeoutMs: 45000, expectJson: false }
  );

  if (!response.ok) {
    await parseJsonResponse(response);
    return;
  }

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('text/event-stream') || !response.body) {
    throw new AssistantApiError(
      'Streaming TTS is unavailable.',
      'TTS_STREAM_UNAVAILABLE',
      response.status || 502
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const handleFrame = (rawBlock: string) => {
    const lines = rawBlock.split(/\r?\n/);
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length === 0) return;
    const payload = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
    if (eventName === 'meta') {
      options.onMeta?.({
        voiceName: String(payload.voiceName || ''),
        gender: payload.gender === 'male' ? 'male' : 'female',
        totalChunks: Number(payload.totalChunks || 1),
      });
    } else if (eventName === 'chunk') {
      options.onChunk({
        base64Pcm: String(payload.base64Pcm || ''),
        sampleRate: Number(payload.sampleRate || 24000),
        chunkIndex: Number(payload.chunkIndex || 0),
      });
    } else if (eventName === 'error') {
      throw new AssistantApiError(
        String(payload.message || 'Speech synthesis failed.'),
        'TTS_STREAM_ERROR',
        502
      );
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (value) {
      buffer += decoder.decode(value, { stream: true });
      let sepIndex = buffer.indexOf('\n\n');
      while (sepIndex !== -1) {
        const block = buffer.slice(0, sepIndex).trim();
        buffer = buffer.slice(sepIndex + 2);
        if (block) handleFrame(block);
        sepIndex = buffer.indexOf('\n\n');
      }
    }
    if (done) break;
  }

  if (buffer.trim()) {
    handleFrame(buffer.trim());
  }
}

export async function summarizeEmailsDaily(input: {
  emails: Array<{
    id: string;
    subject: string;
    from: string;
    date?: string;
    unread?: boolean;
    snippet?: string;
    bodyText?: string;
  }>;
  language: AppLanguage;
  accountEmail?: string;
}): Promise<{
  importantEmails: DailyImportantEmailItem[];
  conclusion: string;
  totalScanned: number;
  generatedAt: string;
}> {
  return resilientFetchJson(
    '/api/agent/email-summary',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
    { retries: 2, timeoutMs: 35000 }
  );
}
