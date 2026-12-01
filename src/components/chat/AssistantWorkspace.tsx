import {
  AlertCircle,
  ArrowRight,
  ArrowUp,
  BatteryCharging,
  Bot,
  Check,
  CheckSquare,
  Code2,
  Compass,
  Copy,
  Database,
  FileSpreadsheet,
  FolderOpen,
  FolderPlus,
  Globe,
  Loader2,
  Mail,
  MessageSquare,
  Mic,
  MicOff,
  PanelLeftClose,
  PanelLeftOpen,
  Paperclip,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Shield,
  Square,
  Trash2,
  Volume2,
  Wallet,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { useVoiceInput } from '../../hooks/useVoiceInput';
import { useLanguage } from '../../i18n/languageContext';
import type { ComputerFolderMount } from '../../lib/platform/computerFiles';
import { streamReplySpeech, synthesizeReplySpeech } from '../../services/assistantApi';
import { MarkdownMessage } from './MarkdownMessage';
import type {
  AgentModuleDescriptor,
  ChatAttachment,
  ChatMessage,
  Conversation,
  NavigationSection,
  SystemReadiness,
} from '../../types/assistant';

interface AssistantWorkspaceProps {
  conversations: Conversation[];
  activeConversation: Conversation | null;
  draft: string;
  onDraftChange: (value: string) => void;
  onSelectConversation: (conversationId: string) => void;
  onNewConversation: () => void;
  onDeleteConversation: (conversationId: string) => void;
  onSendMessage: (content: string, attachments?: ChatAttachment[]) => Promise<void>;
  onRetryLastMessage?: () => void;
  isSending: boolean;
  sendingStatusText?: string | null;
  isOnline: boolean;
  errorMessage: string | null;
  onClearError: () => void;
  readiness: SystemReadiness | null;
  modules: AgentModuleDescriptor[];
  onNavigateSection: (section: NavigationSection) => void;
  computerMounts: ComputerFolderMount[];
  computerFsSupported: boolean;
  onConnectFolder: () => Promise<unknown>;
  onReauthorizeFolder: (id: string) => Promise<void>;
  googleWorkspaceConnected: boolean;
  authUserSignedIn?: boolean;
  onConnectGoogleWorkspace?: () => Promise<unknown>;
}

type WorkspaceViewMode = 'chat' | 'explore' | 'plugins';

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_TEXT_BYTES = 180 * 1024;

function readFileAsBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx !== -1 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });
}

async function compressImageForVision(
  blob: Blob
): Promise<{ base64Data: string; mimeType: string }> {
  const originalBase64 = await readFileAsBase64(blob);
  const originalMime = blob.type || 'image/png';
  if (blob.size <= 450 * 1024) {
    return { base64Data: originalBase64, mimeType: originalMime };
  }

  return new Promise((resolve) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(blob);
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const maxDim = 1280;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const targetW = Math.max(1, Math.round(img.width * scale));
      const targetH = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve({ base64Data: originalBase64, mimeType: originalMime });
        return;
      }
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const outMime = originalMime === 'image/png' ? 'image/jpeg' : originalMime;
      const dataUrl = canvas.toDataURL(outMime === 'image/png' ? 'image/png' : 'image/jpeg', 0.86);
      const commaIdx = dataUrl.indexOf(',');
      resolve({
        base64Data: commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : originalBase64,
        mimeType: outMime === 'image/png' ? 'image/png' : 'image/jpeg',
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve({ base64Data: originalBase64, mimeType: originalMime });
    };
    img.src = objectUrl;
  });
}

function getTimeBucket(isoDate: string): 'today' | 'week' | 'older' {
  const ts = new Date(isoDate).getTime();
  if (Number.isNaN(ts)) return 'older';
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ts >= startOfToday) return 'today';
  if (ts >= startOfToday - 6 * 24 * 60 * 60 * 1000) return 'week';
  return 'older';
}

function normalizeSpeechTextForBrowser(rawText: string): string {
  return rawText
    .replace(/```[\s\S]*?```/g, ' Code snippet omitted. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/[^\s)]+/gi, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*•+]\s+/gm, ', ')
    .replace(/^\s*\d+[.)]\s+/gm, ', ')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/[*_~>|]/g, ' ')
    .replace(/\r?\n{2,}/g, '. ')
    .replace(/\r?\n/g, ', ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,.]+/, '')
    .trim();
}

function splitBrowserSpeechChunks(cleanText: string): string[] {
  const sentences = cleanText
    .slice(0, 4500)
    .split(/(?<=[.!؟?؛\n])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length === 0) return [];
  const chunks: string[] = [];
  let current = '';
  for (const s of sentences) {
    const limit = chunks.length === 0 ? 150 : 240;
    if (!current) {
      current = s;
    } else if (current.length + 1 + s.length <= limit) {
      current = `${current} ${s}`;
    } else {
      chunks.push(current);
      current = s;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function pickSingleBrowserVoice(messageLang: string): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  const langPrefix = messageLang === 'fa' ? 'fa' : 'en';
  const langVoices = voices.filter((v) => v.lang.toLowerCase().startsWith(langPrefix));
  const pool = langVoices.length > 0 ? langVoices : voices;

  const naturalFirst = (list: SpeechSynthesisVoice[]) => {
    const preferred = list.filter((v) =>
      /(natural|neural|online|google|microsoft|samantha|daniel|aria|jenny|guy|ryan)/i.test(v.name)
    );
    return preferred.length > 0 ? preferred : list;
  };

  const maleRegex = /(guy|david|mark|daniel|ryan|george|andrew|brian|christopher|eric|roger|steffan|male|farid|bahram)/i;
  const femaleRegex = /(aria|jenny|zira|samantha|victoria|karen|libby|sonia|ava|emma|michelle|female|dilara|sara)/i;

  const malePool = naturalFirst(pool.filter((v) => maleRegex.test(v.name) && !femaleRegex.test(v.name)));
  const femalePool = naturalFirst(pool.filter((v) => femaleRegex.test(v.name)));

  const chosenGender: 'male' | 'female' = Math.random() < 0.5 ? 'male' : 'female';
  const targetPool =
    chosenGender === 'male'
      ? malePool.length > 0
        ? malePool
        : femalePool.length > 0
          ? femalePool
          : naturalFirst(pool)
      : femalePool.length > 0
        ? femalePool
        : malePool.length > 0
          ? malePool
          : naturalFirst(pool);

  return targetPool[Math.floor(Math.random() * targetPool.length)] ?? pool[0] ?? null;
}

function decodeBase64PcmToFloat32(base64Pcm: string): Float32Array<ArrayBuffer> {
  const binary = atob(base64Pcm);
  const byteLen = binary.length;
  const bytes = new Uint8Array(new ArrayBuffer(byteLen));
  for (let i = 0; i < byteLen; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const sampleCount = Math.floor(byteLen / 2);
  const float32 = new Float32Array(new ArrayBuffer(sampleCount * 4));
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  for (let i = 0; i < sampleCount; i += 1) {
    float32[i] = view.getInt16(i * 2, true) / 32768;
  }
  return float32;
}

export function AssistantWorkspace({
  conversations,
  activeConversation,
  draft,
  onDraftChange,
  onSelectConversation,
  onNewConversation,
  onDeleteConversation,
  onSendMessage,
  onRetryLastMessage,
  isSending,
  sendingStatusText,
  isOnline,
  errorMessage,
  onClearError,
  readiness,
  modules: _modules,
  onNavigateSection,
  computerMounts,
  computerFsSupported,
  onConnectFolder,
  onReauthorizeFolder,
  googleWorkspaceConnected,
  authUserSignedIn = false,
  onConnectGoogleWorkspace,
}: AssistantWorkspaceProps) {
  const { language, t, formatTime, formatNumber } = useLanguage();
  const scrollAnchorRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const lastScheduledSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const nextAudioTimeRef = useRef<number>(0);
  const ttsSessionRef = useRef<number>(0);

  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [localError, setLocalError] = useState<string | null>(null);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [loadingTtsId, setLoadingTtsId] = useState<string | null>(null);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);

  const handleCopyMarkdown = (message: ChatMessage) => {
    void navigator.clipboard?.writeText(message.content).then(() => {
      setCopiedMessageId(message.id);
      window.setTimeout(() => {
        setCopiedMessageId((prev) => (prev === message.id ? null : prev));
      }, 1600);
    });
  };

  const [historyOpen, setHistoryOpen] = useState(true);
  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [viewMode, setViewMode] = useState<WorkspaceViewMode>('chat');

  const {
    isSupported: voiceSupported,
    isListening,
    isTranscribing,
    voiceError,
    clearVoiceError,
    startListening,
    stopListening,
  } = useVoiceInput(
    language,
    (transcript) => {
      const next = draft.trim() ? `${draft.trim()} ${transcript}` : transcript;
      onDraftChange(next);
      textareaRef.current?.focus();
    },
    { isOnline }
  );

  const handleConnectWorkspace = async () => {
    if (!onConnectGoogleWorkspace) return;
    setLocalError(null);
    try {
      await onConnectGoogleWorkspace();
    } catch (err) {
      const host = typeof window !== 'undefined' ? window.location.hostname : '';
      const raw = err instanceof Error ? err.message : 'Unable to connect Gmail and Google Calendar.';
      if (raw.includes('auth/unauthorized-domain')) {
        setLocalError(
          host === '127.0.0.1'
            ? 'Firebase Auth requires http://localhost or the hosted Neuron Mind URL rather than bare 127.0.0.1.'
            : `Domain "${host || 'unknown'}" is not listed in Firebase Auth Authorized Domains. Open the hosted Neuron Mind URL or add it in Firebase Console → Authentication → Settings → Authorized domains.`
        );
      } else {
        setLocalError(raw);
      }
    }
  };

  const messages = activeConversation?.messages ?? [];

  useEffect(() => {
    scrollAnchorRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, isSending]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [draft]);

  const stopAudioPlayback = () => {
    ttsSessionRef.current += 1;
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    for (const src of activeSourcesRef.current) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // ignore stopped nodes
      }
    }
    activeSourcesRef.current.clear();
    lastScheduledSourceRef.current = null;
    nextAudioTimeRef.current = 0;
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore speechSynthesis cancel errors
      }
    }
    setLoadingTtsId(null);
    setSpeakingMessageId(null);
  };

  useEffect(() => {
    return () => {
      stopAudioPlayback();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const speakWithNaturalBrowserFallback = async (
    message: ChatMessage,
    sessionId: number
  ): Promise<boolean> => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return false;
    }
    const cleanText = normalizeSpeechTextForBrowser(message.content);
    const chunks = splitBrowserSpeechChunks(cleanText);
    if (chunks.length === 0) return false;

    const msgLang = message.language ?? language;
    const lockedVoice = pickSingleBrowserVoice(msgLang);
    window.speechSynthesis.cancel();
    setLoadingTtsId(null);
    setSpeakingMessageId(message.id);

    for (const chunkText of chunks) {
      if (ttsSessionRef.current !== sessionId) return true;
      await new Promise<void>((resolve, reject) => {
        const utterance = new SpeechSynthesisUtterance(chunkText);
        if (lockedVoice) {
          utterance.voice = lockedVoice;
          utterance.lang = lockedVoice.lang;
        } else {
          utterance.lang = msgLang === 'fa' ? 'fa-IR' : 'en-US';
        }
        utterance.rate = 0.98;
        utterance.pitch = 1.0;
        utterance.onend = () => resolve();
        utterance.onerror = (ev) => {
          if (ev.error === 'interrupted' || ev.error === 'canceled') {
            resolve();
          } else {
            reject(new Error(`Browser speech error: ${ev.error}`));
          }
        };
        window.speechSynthesis.speak(utterance);
      });
    }

    if (ttsSessionRef.current === sessionId) {
      setSpeakingMessageId(null);
    }
    return true;
  };

  const handleSpeakMessage = async (message: ChatMessage) => {
    if (speakingMessageId === message.id || loadingTtsId === message.id) {
      stopAudioPlayback();
      return;
    }
    stopAudioPlayback();
    const sessionId = ttsSessionRef.current;
    setLocalError(null);
    setLoadingTtsId(message.id);

    const msgLang = message.language ?? language;
    const controller = new AbortController();
    ttsAbortRef.current = controller;

    if (!isOnline) {
      try {
        const spoken = await speakWithNaturalBrowserFallback(message, sessionId);
        if (!spoken && ttsSessionRef.current === sessionId) {
          setLocalError('Offline speech synthesis is unavailable in this browser.');
          setLoadingTtsId(null);
          setSpeakingMessageId(null);
        }
      } catch (err) {
        if (ttsSessionRef.current === sessionId) {
          setLocalError(err instanceof Error ? err.message : 'Unable to play speech.');
          setLoadingTtsId(null);
          setSpeakingMessageId(null);
        }
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;

    if (!AudioCtx) {
      try {
        const { audioBase64, mimeType } = await synthesizeReplySpeech(message.content, msgLang);
        if (ttsSessionRef.current !== sessionId) return;
        const audio = new Audio(`data:${mimeType};base64,${audioBase64}`);
        audioRef.current = audio;
        setLoadingTtsId(null);
        setSpeakingMessageId(message.id);
        audio.onended = () => {
          if (ttsSessionRef.current === sessionId) {
            setSpeakingMessageId(null);
            audioRef.current = null;
          }
        };
        audio.onerror = () => {
          if (ttsSessionRef.current === sessionId) {
            setSpeakingMessageId(null);
            audioRef.current = null;
          }
        };
        await audio.play();
      } catch (err) {
        if (ttsSessionRef.current === sessionId) {
          setLocalError(
            err instanceof Error ? err.message : 'Unable to synthesize audio playback.'
          );
          setLoadingTtsId(null);
          setSpeakingMessageId(null);
        }
      }
      return;
    }

    let startedPlayback = false;
    lastScheduledSourceRef.current = null;

    try {
      const ctx = new AudioCtx();
      audioCtxRef.current = ctx;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      nextAudioTimeRef.current = ctx.currentTime;

      await streamReplySpeech(message.content, msgLang, {
        signal: controller.signal,
        onChunk: ({ base64Pcm, sampleRate }) => {
          if (controller.signal.aborted || ttsSessionRef.current !== sessionId) return;
          if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') return;
          const float32 = decodeBase64PcmToFloat32(base64Pcm);
          if (float32.length === 0) return;

          const rate = sampleRate > 0 ? sampleRate : 24000;
          const buffer = ctx.createBuffer(1, float32.length, rate);
          buffer.copyToChannel(float32, 0);

          const source = ctx.createBufferSource();
          source.buffer = buffer;
          source.connect(ctx.destination);

          const startAt = Math.max(ctx.currentTime + 0.02, nextAudioTimeRef.current);
          source.start(startAt);
          nextAudioTimeRef.current = startAt + buffer.duration;

          activeSourcesRef.current.add(source);
          lastScheduledSourceRef.current = source;
          source.onended = () => {
            activeSourcesRef.current.delete(source);
          };

          if (!startedPlayback) {
            startedPlayback = true;
            setLoadingTtsId(null);
            setSpeakingMessageId(message.id);
          }
        },
      });

      if (controller.signal.aborted || ttsSessionRef.current !== sessionId) {
        return;
      }

      if (!startedPlayback) {
        throw new Error('Speech stream completed with no audio.');
      }

      const remainingMs = Math.max(0, (nextAudioTimeRef.current - ctx.currentTime) * 1000);
      const finalSource = lastScheduledSourceRef.current as AudioBufferSourceNode | null;
      if (remainingMs > 20 && finalSource) {
        await new Promise<void>((resolve) => {
          const timer = window.setTimeout(resolve, remainingMs + 150);
          const prevEnded = finalSource.onended;
          finalSource.onended = (ev: Event) => {
            prevEnded?.call(finalSource, ev);
            window.clearTimeout(timer);
            resolve();
          };
        });
      }

      if (ttsSessionRef.current === sessionId) {
        stopAudioPlayback();
      }
    } catch (err) {
      if (controller.signal.aborted || ttsSessionRef.current !== sessionId) {
        return;
      }
      if (!startedPlayback) {
        try {
          const usedFallback = await speakWithNaturalBrowserFallback(message, sessionId);
          if (usedFallback) return;
        } catch {
          // surface original error below
        }
      }
      if (ttsSessionRef.current === sessionId) {
        setLocalError(
          err instanceof Error ? err.message : 'Unable to synthesize audio playback.'
        );
        setLoadingTtsId(null);
        setSpeakingMessageId(null);
      }
    }
  };

  const appendImageBlob = async (blob: Blob, name: string) => {
    if (blob.size > MAX_IMAGE_BYTES) {
      setLocalError('Image must be smaller than 5 MB.');
      return;
    }
    const { base64Data, mimeType } = await compressImageForVision(blob);
    setAttachments((prev) => [
      ...prev.slice(-3),
      {
        name,
        mimeType,
        base64Data,
        kind: 'image',
      },
    ]);
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    setLocalError(null);
    try {
      for (const file of Array.from(fileList)) {
        if (file.type.startsWith('image/')) {
          await appendImageBlob(file, file.name);
        } else {
          const slice = file.size > MAX_TEXT_BYTES ? file.slice(0, MAX_TEXT_BYTES) : file;
          const textContent = await slice.text();
          setAttachments((prev) => [
            ...prev.slice(-3),
            {
              name: file.name,
              mimeType: file.type || 'text/plain',
              textContent,
              kind: 'text',
            },
          ]);
        }
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to attach file.');
    } finally {
      e.target.value = '';
    }
  };

  const handlePaste = async (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        const blob = item.getAsFile();
        if (blob) {
          e.preventDefault();
          await appendImageBlob(blob, `pasted-${Date.now()}.png`);
        }
      }
    }
  };

  const triggerSend = async () => {
    const trimmed = draft.trim();
    if ((!trimmed && attachments.length === 0) || isSending) return;
    setViewMode('chat');
    const outboundText =
      trimmed || (language === 'fa' ? 'این پیوست را تحلیل کن.' : 'Analyze this attachment.');
    const outboundAttachments = attachments.length > 0 ? [...attachments] : undefined;
    setAttachments([]);
    await onSendMessage(outboundText, outboundAttachments);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await triggerSend();
  };

  const handleKeyDown = async (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      await triggerSend();
    }
  };

  const launchPrompt = (promptText: string) => {
    onDraftChange(promptText);
    setViewMode('chat');
    setMobileHistoryOpen(false);
    textareaRef.current?.focus();
  };

  const geminiConfigured = readiness?.gemini.configured ?? true;
  const grantedMounts = computerMounts.filter((m) => m.permission === 'granted');
  const promptMounts = computerMounts.filter((m) => m.permission === 'prompt');

  const sortedFilteredConversations = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return [...conversations]
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .filter((c) => {
        if (!q) return true;
        if (c.title.toLowerCase().includes(q)) return true;
        return c.messages.some((m) => m.content.toLowerCase().includes(q));
      });
  }, [conversations, historySearch]);

  const groupedHistory = useMemo(() => {
    const today: Conversation[] = [];
    const week: Conversation[] = [];
    const older: Conversation[] = [];
    for (const conv of sortedFilteredConversations) {
      const bucket = getTimeBucket(conv.updatedAt || conv.createdAt);
      if (bucket === 'today') today.push(conv);
      else if (bucket === 'week') week.push(conv);
      else older.push(conv);
    }
    return [
      { key: 'today', label: t.chat.historyToday, items: today },
      { key: 'week', label: t.chat.historyWeek, items: week },
      { key: 'older', label: t.chat.historyOlder, items: older },
    ].filter((g) => g.items.length > 0);
  }, [sortedFilteredConversations, t.chat.historyToday, t.chat.historyWeek, t.chat.historyOlder]);

  const exploreCatalog = useMemo(
    () =>
      language === 'fa'
        ? [
            {
              title: 'وظایف و یادآورها',
              icon: CheckSquare,
              section: 'tasks' as NavigationSection,
              desc: 'مدیریت وظایف روزانه، اولویت‌بندی، یادآورهای زمان‌بندی‌شده و برنامه هوشمند روز.',
              prompt: 'وظایف باز من را لیست کن و برای امروز یک برنامه اولویت‌بندی‌شده بساز.',
            },
            {
              title: 'استودیوی Word، Excel، PPT و PDF',
              icon: FileSpreadsheet,
              section: 'office' as NavigationSection,
              desc: 'ساخت فایل‌های Word، Excel، PowerPoint و PDF با ایجنت، و ادغام یا تبدیل دوطرفه فایل‌ها.',
              prompt: 'به من کمک کن ساختار یک فایل Excel گزارش فروش و اسلاید PowerPoint آماده کنم.',
            },
            {
              title: 'فایل‌ها و کامپیوتر',
              icon: FolderOpen,
              section: 'files' as NavigationSection,
              desc: 'لیست، جستجو، خواندن، مقایسه، تغییر نام، جابه‌جایی، حذف با تایید، دسته‌بندی رسانه و پشتیبان‌گیری ZIP/JSON.',
              prompt: 'پوشه‌های متصل کامپیوتر من را بررسی کن و فایل‌ها را مرتب و خلاصه کن.',
            },
            {
              title: 'تحقیق زنده وب و دانلود',
              icon: Globe,
              section: 'research' as NavigationSection,
              desc: 'جستجوی زنده در وب همراه با لینک منبع، تحلیل صفحات وب و دانلود امن فایل‌ها و ویدیو.',
              prompt: 'آخرین اخبار هوش مصنوعی و راندمان برنامه‌نویسی را در وب جستجو و خلاصه کن.',
            },
            {
              title: 'سازنده پروژه VS Code و دیتا',
              icon: Code2,
              section: 'workbench' as NavigationSection,
              desc: 'ساخت پروژه کامل React/Next/Node/Python با پوشه src و فایل‌های JSX/CSS/JS و جداول داده.',
              prompt: 'یک پروژه کامل React (JSX و CSS) با ساختار استاندارد پوشه src طراحی کن.',
            },
            {
              title: 'سرعت اینترنت و سلامت باتری',
              icon: Wifi,
              section: 'network' as NavigationSection,
              desc: 'تست واقعی سرعت دانلود، آپلود و پینگ وای‌فای و تحلیل سلامت و استهلاک باتری لپ‌تاپ.',
              prompt: 'راهکارهای بهبود سرعت وای‌فای و افزایش طول عمر باتری لپ‌تاپ چیست؟',
            },
          ]
        : [
            {
              title: 'Tasks, Reminders & Daily Plan',
              icon: CheckSquare,
              section: 'tasks' as NavigationSection,
              desc: 'Track action items, configure due reminders, and generate structured daily schedules.',
              prompt: 'Review my open tasks and build a prioritized focus schedule for today.',
            },
            {
              title: 'Office & PDF Studio',
              icon: FileSpreadsheet,
              section: 'office' as NavigationSection,
              desc: 'Generate Word, Excel, PowerPoint, and PDF documents, or merge PDFs and convert files both ways.',
              prompt: 'Help me outline a structured Excel budget sheet and matching PowerPoint deck.',
            },
            {
              title: 'Computer & Files',
              icon: FolderOpen,
              section: 'files' as NavigationSection,
              desc: 'List, read, compare, create, rename, move, confirm-delete PC files, sort media, and export ZIP/JSON backups.',
              prompt: 'List my connected computer folders and summarize or organize my files.',
            },
            {
              title: 'Live Web Research & Downloads',
              icon: Globe,
              section: 'research' as NavigationSection,
              desc: 'Search live websites with source citations, inspect public URLs, and download videos or permitted files.',
              prompt: 'Search the web for current TypeScript best practices and create a short summary report.',
            },
            {
              title: 'VS Code Project Builder & Data',
              icon: Code2,
              section: 'workbench' as NavigationSection,
              desc: 'Generate complete React, Next.js, Vue, Node, or Python coding projects with full src/ directories and ZIP export.',
              prompt: 'Design a React project folder structure with components, hooks, and styling.',
            },
            {
              title: 'Internet Speed & Battery Health',
              icon: Wifi,
              section: 'network' as NavigationSection,
              desc: 'Run live Wi-Fi download/upload speed tests, domain latency checks, and battery wear diagnostics.',
              prompt: 'Explain how to diagnose slow Wi-Fi latency and reduce laptop battery wear.',
            },
          ],
    [language]
  );

  const pluginsList = useMemo(
    () => [
      {
        id: 'tasks-scheduler',
        name: language === 'fa' ? 'مدیریت وظایف و یادآورها' : 'Tasks & Smart Scheduler',
        connected: true,
        section: 'tasks' as NavigationSection,
        icon: CheckSquare,
        tools: 'create_task · update_task_status · create_reminder · daily_planner',
        prompt: language === 'fa' ? 'وظایف باز من را لیست کن.' : 'List my open tasks and priorities.',
      },
      {
        id: 'office-studio',
        name: language === 'fa' ? 'استودیوی Word / Excel / PPT / PDF' : 'Office & PDF Converter Studio',
        connected: isOnline,
        section: 'office' as NavigationSection,
        icon: FileSpreadsheet,
        tools: 'create_docx · create_xlsx · create_pptx · merge_pdf · convert_bidirectional',
        prompt: language === 'fa' ? 'چگونه فایل PDF را به Word تبدیل کنم؟' : 'How do I merge PDFs or convert Excel to PDF?',
      },
      {
        id: 'computer-fs',
        name: language === 'fa' ? 'دسترسی پوشه‌های کامپیوتر' : 'Computer File System',
        connected: grantedMounts.length > 0,
        section: 'files' as NavigationSection,
        icon: FolderOpen,
        tools: 'list_computer_directory · read/write/move/copy/compare · organize_media_files',
        prompt: language === 'fa' ? 'فایل‌های داخل پوشه متصل کامپیوترم را لیست کن.' : 'List files in my connected computer folder.',
      },
      {
        id: 'web-research',
        name: language === 'fa' ? 'جستجو و مرورگر وب' : 'Live Web Search & Reader',
        connected: isOnline && geminiConfigured,
        section: 'research' as NavigationSection,
        icon: Globe,
        tools: 'web_research · inspect_webpage · download_from_url · launch_authorized_app_or_url',
        prompt: language === 'fa' ? 'جستجو در وب درباره وضعیت بازار فناوری' : 'Search the web for latest web performance tips.',
      },
      {
        id: 'dev-tools',
        name: language === 'fa' ? 'سازنده پروژه VS Code و دیتا' : 'VS Code Project Builder & Data',
        connected: true,
        section: 'workbench' as NavigationSection,
        icon: Database,
        tools: 'generate_coding_project · inspect_git_repository · create/insert/query_data_table',
        prompt: language === 'fa' ? 'یک پروژه React آماده بساز.' : 'Generate a React JSX/CSS project structure.',
      },
      {
        id: 'network-battery',
        name: language === 'fa' ? 'ابزار شبکه و سلامت باتری' : 'Internet Speed & Battery Health',
        connected: true,
        section: 'battery' as NavigationSection,
        icon: BatteryCharging,
        tools: 'wifi_speed_test · dns_http_check · battery_telemetry · powercfg_wear_analyzer',
        prompt: language === 'fa' ? 'سلامت باتری و سرعت وای‌فای را چگونه بررسی کنم؟' : 'How can I check Wi-Fi speed and battery wear health?',
      },
      {
        id: 'vault-finance',
        name: language === 'fa' ? 'گاوصندوق و مدیریت مالی' : 'Vault, Audio & Finance Hub',
        connected: true,
        section: 'hub' as NavigationSection,
        icon: Wallet,
        tools: 'meeting_audio_transcribe · finance_ledger · aes_gcm_vault',
        prompt: language === 'fa' ? 'گزارش خلاصه مالی من را نمایش بده.' : 'Show my financial summary and recent activity.',
      },
      {
        id: 'system-clipboard-backup',
        name: language === 'fa' ? 'سیستم و وضعیت همگام‌سازی' : 'System Status & Backups',
        connected: true,
        section: 'settings' as NavigationSection,
        icon: Shield,
        tools: 'get_system_metrics · save/list_clipboard_entry · create_workspace_backup',
        prompt: language === 'fa' ? 'وضعیت سیستم را بررسی کن.' : 'Check my system readiness and storage status.',
      },
    ],
    [language, isOnline, grantedMounts.length, geminiConfigured]
  );

  const renderHistorySidebarContent = () => (
    <div className="h-full flex flex-col bg-white dark:bg-[#1E1E22]">
      <div className="p-3 space-y-2 border-b border-blue-950/10 dark:border-zinc-800">
        <button
          type="button"
          onClick={() => {
            onNewConversation();
            setViewMode('chat');
            setMobileHistoryOpen(false);
          }}
          className="w-full min-h-[40px] flex items-center justify-center gap-2 px-3 py-2 text-xs sm:text-sm font-medium rounded-lg bg-[#102A5C] dark:bg-zinc-600 text-white hover:bg-[#0B1D42] dark:hover:bg-zinc-500 transition-colors"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>{t.chat.newChat}</span>
        </button>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => {
              setViewMode((prev) => (prev === 'explore' ? 'chat' : 'explore'));
              setMobileHistoryOpen(false);
            }}
            className={`min-h-[36px] flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
              viewMode === 'explore'
                ? 'bg-[#EAF0FA] dark:bg-[#323238] text-[#0B1B3B] dark:text-white border-[#102A5C]/30 dark:border-zinc-600 font-semibold'
                : 'bg-[#F8FAFD] dark:bg-[#18181B] text-slate-700 dark:text-zinc-300 border-blue-900/15 dark:border-zinc-800 hover:bg-[#EAF0FA] dark:hover:bg-[#27272B]'
            }`}
          >
            <Compass className="h-3.5 w-3.5 text-[#102A5C] dark:text-zinc-300" aria-hidden="true" />
            <span className="truncate">{t.chat.explore}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setViewMode((prev) => (prev === 'plugins' ? 'chat' : 'plugins'));
              setMobileHistoryOpen(false);
            }}
            className={`min-h-[36px] flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
              viewMode === 'plugins'
                ? 'bg-[#EAF0FA] dark:bg-[#323238] text-[#0B1B3B] dark:text-white border-[#102A5C]/30 dark:border-zinc-600 font-semibold'
                : 'bg-[#F8FAFD] dark:bg-[#18181B] text-slate-700 dark:text-zinc-300 border-blue-900/15 dark:border-zinc-800 hover:bg-[#EAF0FA] dark:hover:bg-[#27272B]'
            }`}
          >
            <Plug className="h-3.5 w-3.5 text-[#102A5C] dark:text-zinc-300" aria-hidden="true" />
            <span className="truncate">{t.chat.plugins}</span>
          </button>
        </div>

        <div className="relative">
          <Search
            className="h-3.5 w-3.5 text-slate-400 dark:text-zinc-500 absolute top-1/2 -translate-y-1/2 start-2.5"
            aria-hidden="true"
          />
          <input
            type="text"
            dir="auto"
            value={historySearch}
            onChange={(e) => setHistorySearch(e.target.value)}
            placeholder={t.chat.searchChatsPlaceholder}
            className="w-full min-h-[34px] ps-8 pe-2.5 py-1 text-xs rounded-lg border border-blue-900/15 dark:border-zinc-800 bg-[#F8FAFD] dark:bg-[#18181B] text-[#0B1B3B] dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:bg-white dark:focus:bg-[#242429] focus:border-[#102A5C] dark:focus:border-zinc-500 focus:outline-none"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2.5 space-y-4">
        {groupedHistory.length === 0 ? (
          <p className="px-2 py-6 text-center text-xs text-slate-500 dark:text-zinc-400">
            {t.chat.noMatchingChats}
          </p>
        ) : (
          groupedHistory.map((group) => (
            <div key={group.key} className="space-y-1">
              <p className="px-2 pt-1 text-[11px] font-semibold text-[#1E3A8A]/70 dark:text-zinc-400">
                {group.label}
              </p>
              <ul className="space-y-0.5">
                {group.items.map((conv) => {
                  const selected =
                    viewMode === 'chat' && conv.id === activeConversation?.id;
                  return (
                    <li key={conv.id} className="group flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectConversation(conv.id);
                          setViewMode('chat');
                          setMobileHistoryOpen(false);
                        }}
                        className={`flex-1 min-w-0 min-h-[36px] flex items-center gap-2 px-2.5 py-1.5 text-xs rounded-lg text-start transition-colors border ${
                          selected
                            ? 'bg-[#EAF0FA] dark:bg-[#323238] text-[#0B1B3B] dark:text-white font-semibold border-[#102A5C]/25 dark:border-zinc-600'
                            : 'text-slate-700 dark:text-zinc-300 border-transparent hover:bg-[#F8FAFD] dark:hover:bg-[#27272B]/70 hover:text-[#0B1B3B] dark:hover:text-white'
                        }`}
                      >
                        <MessageSquare
                          className={`h-3.5 w-3.5 shrink-0 ${
                            selected ? 'text-[#102A5C] dark:text-zinc-300' : 'text-slate-400 dark:text-zinc-500'
                          }`}
                          aria-hidden="true"
                        />
                        <span dir="auto" className="truncate flex-1">
                          {conv.title}
                        </span>
                        <span className="font-mono tabular-nums text-[10px] text-slate-400 dark:text-zinc-500 shrink-0">
                          {formatNumber(conv.messages.length)}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteConversation(conv.id)}
                        aria-label={t.chat.deleteChat}
                        title={t.chat.deleteChat}
                        className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1.5 rounded text-slate-400 dark:text-zinc-500 hover:text-red-700 dark:hover:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/60 transition-opacity shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))
        )}
      </div>
    </div>
  );

  return (
    <div className="h-full flex bg-[#F8FAFD] dark:bg-[#18181B] relative overflow-hidden">
      {historyOpen ? (
        <aside className="hidden md:flex w-[256px] shrink-0 border-e border-blue-950/12 dark:border-zinc-800 h-full flex-col">
          {renderHistorySidebarContent()}
        </aside>
      ) : null}

      {mobileHistoryOpen ? (
        <div className="fixed inset-0 z-40 md:hidden flex">
          <div
            className="fixed inset-0 bg-[#061024]/45 dark:bg-black/65"
            onClick={() => setMobileHistoryOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-[264px] max-w-[82vw] h-full bg-white dark:bg-[#1E1E22] border-e border-blue-950/15 dark:border-zinc-800 flex flex-col">
            <div className="px-3 py-2.5 border-b border-blue-950/10 dark:border-zinc-800 flex items-center justify-between">
              <span className="text-xs font-semibold text-[#0B1B3B] dark:text-zinc-100">
                {t.chat.toggleHistory}
              </span>
              <button
                type="button"
                onClick={() => setMobileHistoryOpen(false)}
                className="p-1 text-slate-500 dark:text-zinc-400 hover:text-[#0B1B3B] dark:hover:text-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="flex-1 min-h-0">{renderHistorySidebarContent()}</div>
          </aside>
        </div>
      ) : null}

      <div className="flex-1 min-w-0 flex flex-col h-full">
        <div className="shrink-0 border-b border-blue-950/10 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] px-4 lg:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setHistoryOpen((prev) => !prev)}
              aria-label={t.chat.toggleHistory}
              title={t.chat.toggleHistory}
              className="hidden md:inline-flex min-h-[30px] items-center gap-1.5 px-2.5 py-1 rounded-md border border-blue-900/15 dark:border-zinc-800 bg-[#F8FAFD] dark:bg-[#18181B] hover:bg-[#EAF0FA] dark:hover:bg-[#27272B] text-[#102A5C] dark:text-zinc-300 font-medium"
            >
              {historyOpen ? (
                <PanelLeftClose className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <PanelLeftOpen className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{t.chat.toggleHistory}</span>
            </button>

            <button
              type="button"
              onClick={() => setMobileHistoryOpen(true)}
              className="md:hidden inline-flex min-h-[30px] items-center gap-1.5 px-2.5 py-1 rounded-md border border-blue-900/15 dark:border-zinc-800 bg-[#F8FAFD] dark:bg-[#18181B] text-[#102A5C] dark:text-zinc-300 font-medium"
            >
              <PanelLeftOpen className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.chat.toggleHistory}</span>
            </button>

            <div className="hidden sm:flex items-center gap-1.5 text-slate-600 dark:text-zinc-300 border-s border-blue-900/15 dark:border-zinc-800 ps-2">
              <FolderOpen className="h-3.5 w-3.5 text-[#102A5C] dark:text-zinc-300 shrink-0" aria-hidden="true" />
              <span className="font-medium text-[#0B1B3B] dark:text-zinc-100 whitespace-nowrap">
                {t.chat.computerFoldersLabel}
              </span>
              {grantedMounts.length > 0 ? (
                <span className="text-[#102A5C] dark:text-zinc-300 font-medium truncate max-w-[160px]">
                  {grantedMounts.map((m) => m.name).join(' · ')}
                </span>
              ) : (
                <span className="text-slate-500 dark:text-zinc-400">{t.chat.noFoldersQuick}</span>
              )}
              {promptMounts.map((mount) => (
                <button
                  key={mount.id}
                  type="button"
                  onClick={() => void onReauthorizeFolder(mount.id)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 font-medium hover:bg-amber-100 dark:hover:bg-amber-900/60 whitespace-nowrap"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  <span>
                    {mount.name} ({t.files.reconnectFolder})
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {viewMode !== 'chat' ? (
              <button
                type="button"
                onClick={() => setViewMode('chat')}
                className="min-h-[30px] inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#102A5C] dark:bg-zinc-600 text-white font-medium"
              >
                <Bot className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t.chat.backToChat}</span>
              </button>
            ) : null}
            {computerFsSupported ? (
              <button
                type="button"
                onClick={() => void onConnectFolder()}
                className="min-h-[30px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-blue-900/20 dark:border-zinc-700 bg-[#EFF4FB] dark:bg-[#27272B] hover:bg-[#E1EAF8] dark:hover:bg-[#323238] text-[#102A5C] dark:text-zinc-200 font-medium whitespace-nowrap transition-colors"
              >
                <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t.chat.connectFolderQuick}</span>
              </button>
            ) : null}
            {onConnectGoogleWorkspace ? (
              googleWorkspaceConnected ? (
                <span className="hidden md:inline-flex min-h-[30px] items-center gap-1.5 px-2.5 py-1 rounded-md border border-emerald-200 dark:border-emerald-500/35 bg-emerald-50 dark:bg-emerald-950/45 text-emerald-900 dark:text-emerald-200 font-medium whitespace-nowrap">
                  <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t.auth.workspaceSessionActive}</span>
                </span>
              ) : (
                <button
                  type="button"
                  disabled={!isOnline}
                  onClick={() => void handleConnectWorkspace()}
                  className="min-h-[30px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-blue-900/20 dark:border-zinc-700 bg-white dark:bg-[#18181B] hover:bg-[#EAF0FA] dark:hover:bg-[#27272B] text-[#102A5C] dark:text-zinc-200 disabled:opacity-50 font-medium whitespace-nowrap transition-colors"
                >
                  <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t.auth.connectWorkspaceQuick}</span>
                </button>
              )
            ) : null}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-4 lg:px-8 py-6 flex flex-col">
          <div
            className={`max-w-3xl w-full mx-auto ${
              viewMode === 'chat' && messages.length === 0
                ? 'flex-1 flex flex-col'
                : ''
            }`}
          >
            {!isOnline ? (
              <div
                role="status"
                className="mb-6 p-4 rounded-xl border border-amber-300 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-950/45 flex items-start gap-3"
              >
                <WifiOff
                  className="h-5 w-5 text-amber-800 dark:text-amber-300 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="text-sm space-y-1">
                  <p className="font-semibold text-amber-950 dark:text-amber-100">{t.offline.bannerTitle}</p>
                  <p className="text-amber-900 dark:text-amber-200">{t.offline.aiUnavailableOffline}</p>
                </div>
              </div>
            ) : null}

            {!geminiConfigured ? (
              <div
                role="status"
                className="mb-6 p-4 rounded-xl border border-amber-200 dark:border-amber-500/35 bg-amber-50/80 dark:bg-amber-950/45 flex items-start gap-3"
              >
                <AlertCircle
                  className="h-5 w-5 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="text-sm text-slate-800 dark:text-amber-100 space-y-1">
                  <p className="font-medium text-slate-900 dark:text-white">{t.chat.geminiKeyTitle}</p>
                  <p className="text-slate-600 dark:text-amber-200/90">{t.chat.geminiKeyBody}</p>
                </div>
              </div>
            ) : null}

            {viewMode === 'explore' ? (
              <div className="space-y-6">
                <div className="space-y-2">
                  <h2 className="font-display text-2xl font-semibold text-[#0B1B3B] dark:text-zinc-100">
                    {t.chat.exploreTitle}
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-zinc-300 leading-relaxed">
                    {t.chat.exploreSubtitle}
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {exploreCatalog.map((item) => {
                    const Icon = item.icon;
                    return (
                      <div
                        key={item.title}
                        className="p-5 rounded-xl border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] flex flex-col justify-between gap-4"
                      >
                        <div className="space-y-2">
                          <div className="flex items-center gap-2 text-[#102A5C] dark:text-zinc-300">
                            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                            <h3 className="text-sm font-semibold text-[#0B1B3B] dark:text-zinc-100">
                              {item.title}
                            </h3>
                          </div>
                          <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">
                            {item.desc}
                          </p>
                        </div>
                        <div className="flex items-center justify-between gap-2 pt-2 border-t border-blue-900/10 dark:border-zinc-800">
                          <button
                            type="button"
                            onClick={() => launchPrompt(item.prompt)}
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#102A5C] dark:text-zinc-300 hover:underline"
                          >
                            <span>{t.chat.tryPrompt}</span>
                            <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onNavigateSection(item.section)}
                            className="text-xs text-slate-500 dark:text-zinc-400 hover:text-[#0B1B3B] dark:hover:text-white"
                          >
                            {t.chat.openModule}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : viewMode === 'plugins' ? (
              <div className="space-y-6">
                <div className="space-y-2">
                  <h2 className="font-display text-2xl font-semibold text-[#0B1B3B] dark:text-zinc-100">
                    {t.chat.pluginsTitle}
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-zinc-300 leading-relaxed">
                    {t.chat.pluginsSubtitle}
                  </p>
                </div>
                <ul className="divide-y divide-blue-950/10 dark:divide-zinc-800 border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] rounded-xl overflow-hidden">
                  {pluginsList.map((plugin) => {
                    const Icon = plugin.icon;
                    return (
                      <li
                        key={plugin.id}
                        className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <Icon className="h-4 w-4 text-[#102A5C] dark:text-zinc-300 shrink-0" aria-hidden="true" />
                            <p className="text-sm font-semibold text-[#0B1B3B] dark:text-zinc-100">
                              {plugin.name}
                            </p>
                            <span
                              className={`text-[11px] font-medium ${
                                plugin.connected ? 'text-[#102A5C] dark:text-zinc-300' : 'text-amber-800 dark:text-amber-300'
                              }`}
                            >
                              · {plugin.connected ? t.chat.pluginActive : t.chat.pluginNeedsConnect}
                            </span>
                          </div>
                          <p className="text-xs font-mono text-slate-500 dark:text-zinc-400 truncate">
                            {plugin.tools}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => launchPrompt(plugin.prompt)}
                            className="min-h-[34px] px-3 py-1 text-xs font-medium rounded-lg bg-[#EAF0FA] dark:bg-[#27272B] text-[#102A5C] dark:text-zinc-200 hover:bg-blue-100 dark:hover:bg-[#323238]"
                          >
                            {t.chat.tryPrompt}
                          </button>
                          <button
                            type="button"
                            onClick={() => onNavigateSection(plugin.section)}
                            className="min-h-[34px] px-3 py-1 text-xs font-medium rounded-lg border border-blue-900/15 dark:border-zinc-800 text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-[#27272B]"
                          >
                            {t.chat.openModule}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : messages.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center py-8">
                <div className="w-full space-y-6">
                  <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#0B1B3B] dark:text-zinc-100 text-center text-balance">
                    {t.chat.emptyPromptTitle}
                  </h2>

                  <form onSubmit={handleSubmit} className="w-full">
                    {attachments.length > 0 ? (
                      <div className="mb-2 flex flex-wrap items-center gap-2">
                        {attachments.map((att, idx) => (
                          <div
                            key={`${att.name}-${idx}`}
                            className="inline-flex items-center gap-2 px-2 py-1 rounded-md border border-blue-900/20 dark:border-zinc-700 bg-[#EFF4FB] dark:bg-[#27272B] text-xs text-[#0B1B3B] dark:text-zinc-100"
                          >
                            {att.kind === 'image' && att.base64Data ? (
                              <img
                                src={`data:${att.mimeType};base64,${att.base64Data}`}
                                alt={att.name}
                                className="h-7 w-7 rounded object-cover border border-blue-900/15 dark:border-zinc-700 shrink-0"
                              />
                            ) : null}
                            <span className="font-mono truncate max-w-[180px]">
                              {att.name}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setAttachments((prev) => prev.filter((_, i) => i !== idx))
                              }
                              aria-label={t.chat.removeAttachment}
                              className="text-slate-500 dark:text-zinc-400 hover:text-red-700 dark:hover:text-red-300"
                            >
                              <X className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*,.txt,.md,.json,.csv,.ts,.tsx,.js,.py,.html,.css"
                      onChange={(e) => void handleFileChange(e)}
                      className="sr-only"
                    />

                    <div className="flex items-end gap-2 p-2.5 rounded-2xl border border-blue-900/20 dark:border-zinc-700 bg-white dark:bg-[#1E1E22] shadow-xs focus-within:border-[#102A5C] dark:focus-within:border-zinc-500 focus-within:ring-2 focus-within:ring-[#102A5C]/15 dark:focus-within:ring-zinc-400/20 transition-colors duration-150">
                      <label htmlFor="assistant-composer-empty" className="sr-only">
                        {t.chat.composerLabel}
                      </label>
                      <textarea
                        id="assistant-composer-empty"
                        ref={textareaRef}
                        rows={1}
                        dir="auto"
                        value={draft}
                        onChange={(e) => onDraftChange(e.target.value)}
                        onKeyDown={handleKeyDown}
                        onPaste={(e) => void handlePaste(e)}
                        placeholder={
                          isOnline
                            ? t.chat.composerPlaceholder
                            : t.chat.composerPlaceholderOffline
                        }
                        disabled={isSending}
                        className="flex-1 resize-none bg-transparent px-2 py-2 text-[15px] text-[#0B1B3B] dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none disabled:opacity-60 max-h-[180px]"
                      />

                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={isSending || !isOnline}
                        aria-label={t.chat.attachFileOrImage}
                        title={t.chat.attachFileOrImage}
                        className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#18181B] text-[#102A5C] dark:text-zinc-300 hover:bg-[#EAF0FA] dark:hover:bg-[#27272B] disabled:opacity-40 transition-colors duration-150 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#102A5C]"
                      >
                        <Paperclip className="h-4 w-4" aria-hidden="true" />
                      </button>

                      {voiceSupported ? (
                        <button
                          type="button"
                          onClick={
                            isListening ? stopListening : () => void startListening()
                          }
                          disabled={isSending || isTranscribing}
                          aria-label={isListening ? t.chat.voiceStop : t.chat.voiceStart}
                          title={isListening ? t.chat.voiceStop : t.chat.voiceStart}
                          className={`min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border transition-colors duration-150 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#102A5C] ${
                            isListening
                              ? 'bg-red-50 dark:bg-red-950/60 border-red-300 dark:border-red-500/45 text-red-700 dark:text-red-300'
                              : 'bg-[#F8FAFD] dark:bg-[#18181B] border-blue-900/20 dark:border-zinc-700 text-[#102A5C] dark:text-zinc-300 hover:bg-[#EAF0FA] dark:hover:bg-[#27272B] disabled:opacity-40'
                          }`}
                        >
                          {isTranscribing ? (
                            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          ) : isListening ? (
                            <MicOff className="h-4 w-4" aria-hidden="true" />
                          ) : (
                            <Mic className="h-4 w-4" aria-hidden="true" />
                          )}
                        </button>
                      ) : null}

                      <button
                        type="submit"
                        disabled={(!draft.trim() && attachments.length === 0) || isSending}
                        aria-label={t.chat.send}
                        className="min-h-[44px] min-w-[44px] px-3.5 py-2 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#102A5C] dark:bg-zinc-600 hover:bg-[#0B1D42] dark:hover:bg-zinc-500 disabled:bg-slate-200 dark:disabled:bg-zinc-800 disabled:text-slate-400 dark:disabled:text-zinc-500 text-white text-sm font-medium transition-colors duration-150 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#102A5C] focus-visible:ring-offset-2"
                      >
                        {isSending ? (
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <ArrowUp className="h-4 w-4" aria-hidden="true" />
                        )}
                        <span className="hidden sm:inline">{t.chat.send}</span>
                      </button>
                    </div>

                    <div className="mt-2 flex items-center justify-between text-xs text-slate-500 dark:text-zinc-400 px-1 min-h-[18px]">
                      <span>{t.chat.composerHint}</span>
                      {isListening || isTranscribing ? (
                        <span className="text-[#102A5C] dark:text-zinc-300 font-medium">
                          {isTranscribing ? t.chat.voiceTranscribing : t.chat.voiceListening}
                        </span>
                      ) : null}
                    </div>
                  </form>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {messages.map((message) => {
                  const isUser = message.role === 'user';
                  const msgDir = message.language === 'fa' ? 'rtl' : 'ltr';
                  const isSpeaking = speakingMessageId === message.id;
                  const isLoadingAudio = loadingTtsId === message.id;

                  return (
                    <article
                      key={message.id}
                      dir={msgDir}
                      className={`p-5 rounded-xl border ${
                        isUser
                          ? 'bg-[#EAF0FA] dark:bg-[#27272B] border-blue-900/15 dark:border-zinc-700'
                          : 'bg-white dark:bg-[#1E1E22] border-blue-950/10 dark:border-zinc-800'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-4 mb-2">
                        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-zinc-400">
                          <span
                            className={`font-semibold ${
                              isUser ? 'text-[#0B1B3B] dark:text-white' : 'text-[#102A5C] dark:text-zinc-300'
                            }`}
                          >
                            {isUser ? t.chat.you : t.chat.assistantName}
                          </span>
                          {message.model ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono text-slate-500 dark:text-zinc-400">{message.model}</span>
                            </>
                          ) : null}
                        </div>

                        <div className="flex items-center gap-1.5 flex-wrap">
                          {!isUser && message.content.trim() ? (
                            <>
                              <button
                                type="button"
                                onClick={() => handleCopyMarkdown(message)}
                                aria-label={language === 'fa' ? 'کپی مارک‌داون' : 'Copy Markdown'}
                                title={language === 'fa' ? 'کپی متن' : 'Copy'}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-blue-900/15 dark:border-zinc-800 bg-[#F8FAFD] dark:bg-[#18181B] hover:bg-[#EAF0FA] dark:hover:bg-[#27272B] text-xs font-medium text-[#102A5C] dark:text-zinc-300"
                              >
                                {copiedMessageId === message.id ? (
                                  <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                                ) : (
                                  <Copy className="h-3 w-3" aria-hidden="true" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleSpeakMessage(message)}
                                aria-label={isSpeaking || isLoadingAudio ? t.chat.stopSpeaking : t.chat.speakReply}
                                title={isSpeaking || isLoadingAudio ? t.chat.stopSpeaking : t.chat.speakReply}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-blue-900/15 dark:border-zinc-800 bg-[#F8FAFD] dark:bg-[#18181B] hover:bg-[#EAF0FA] dark:hover:bg-[#27272B] text-xs font-medium text-[#102A5C] dark:text-zinc-300"
                              >
                                {isLoadingAudio ? (
                                  <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                ) : isSpeaking ? (
                                  <Square className="h-3 w-3" aria-hidden="true" />
                                ) : (
                                  <Volume2 className="h-3 w-3" aria-hidden="true" />
                                )}
                                <span>{isSpeaking || isLoadingAudio ? t.chat.stopSpeaking : t.chat.speakReply}</span>
                              </button>
                            </>
                          ) : null}
                          <time
                            dateTime={message.createdAt}
                            className="font-mono tabular-nums text-xs text-slate-400 dark:text-zinc-500"
                          >
                            {formatTime(message.createdAt)}
                          </time>
                        </div>
                      </div>

                      {isUser ? (
                        <div className="text-[15px] leading-relaxed text-slate-800 dark:text-zinc-200 whitespace-pre-wrap break-words text-start">
                          {message.content}
                        </div>
                      ) : (
                        <MarkdownMessage
                          content={message.content}
                          language={message.language ?? language}
                          onSubmitQuestionnaire={(answers) => {
                            if (!isSending) {
                              void onSendMessage(answers);
                            }
                          }}
                        />
                      )}

                      {message.attachmentPreviews && message.attachmentPreviews.length > 0 ? (
                        <div className="mt-3 flex flex-wrap gap-2">
                          {message.attachmentPreviews.map((preview, idx) => (
                            <img
                              key={`${preview.name}-${idx}`}
                              src={preview.dataUrl}
                              alt={preview.name}
                              className="max-h-52 max-w-full rounded-lg border border-blue-900/15 dark:border-zinc-700 object-contain bg-white dark:bg-[#18181B]"
                            />
                          ))}
                        </div>
                      ) : null}

                      {message.attachmentNames && message.attachmentNames.length > 0 ? (
                        <p className="mt-2 pt-2 border-t border-blue-900/10 dark:border-zinc-800 text-xs font-mono text-slate-600 dark:text-zinc-300">
                          {t.chat.attachmentsLabel} {message.attachmentNames.join(', ')}
                        </p>
                      ) : null}

                      {message.toolActions && message.toolActions.length > 0 ? (
                        <p className="mt-3 pt-2 border-t border-blue-950/10 dark:border-zinc-800 text-xs text-[#1E3A8A]/80 dark:text-zinc-400 font-mono">
                          {t.chat.toolExecutedPrefix} {message.toolActions.join(', ')}
                        </p>
                      ) : null}
                    </article>
                  );
                })}

                {!googleWorkspaceConnected &&
                onConnectGoogleWorkspace &&
                isOnline &&
                (authUserSignedIn ||
                  messages.some(
                    (m) =>
                      m.role === 'assistant' &&
                      /not connected|متصل نشده|Connect Gmail/i.test(m.content)
                  )) ? (
                  <div className="p-4 rounded-xl border border-blue-900/20 dark:border-zinc-700 bg-[#EAF0FA] dark:bg-[#27272B] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5 text-xs text-[#0B1B3B] dark:text-zinc-100">
                      <Mail className="h-4 w-4 text-[#102A5C] dark:text-zinc-300 shrink-0 mt-0.5" aria-hidden="true" />
                      <p className="leading-relaxed">{t.auth.workspaceNeedsRefresh}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleConnectWorkspace()}
                      className="min-h-[36px] inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[#102A5C] dark:bg-zinc-600 hover:bg-[#0B1D42] dark:hover:bg-zinc-500 text-white shrink-0 whitespace-nowrap"
                    >
                      <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{t.auth.connectWorkspaceQuick}</span>
                    </button>
                  </div>
                ) : null}

                {isSending ? (
                  <div className="p-4 rounded-xl bg-white dark:bg-[#1E1E22] border border-blue-950/10 dark:border-zinc-800 flex items-center gap-2.5 text-sm text-[#102A5C] dark:text-zinc-300">
                    <Loader2 className="h-4 w-4 animate-spin text-[#102A5C] dark:text-zinc-300" aria-hidden="true" />
                    <span>{sendingStatusText || t.chat.thinking}</span>
                  </div>
                ) : null}
              </div>
            )}

            {errorMessage || voiceError || localError ? (
              <div
                role="alert"
                className="mt-4 p-4 rounded-xl border border-red-200 dark:border-red-500/35 bg-red-50 dark:bg-red-950/45 flex items-start justify-between gap-4"
              >
                <div className="flex items-start gap-3">
                  <AlertCircle
                    className="h-5 w-5 text-red-700 dark:text-red-300 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <div className="text-sm">
                    <p className="font-medium text-red-900 dark:text-red-100">{t.chat.requestErrorTitle}</p>
                    <p className="text-red-800 dark:text-red-200 mt-0.5">
                      {errorMessage ||
                        localError ||
                        (voiceError === 'UNSUPPORTED'
                          ? t.chat.voiceUnsupported
                          : voiceError === 'ERROR'
                          ? t.chat.voiceError
                          : voiceError)}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {errorMessage && onRetryLastMessage ? (
                    <button
                      type="button"
                      disabled={isSending}
                      onClick={onRetryLastMessage}
                      className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-[#102A5C] text-white hover:bg-[#0B1B3B] disabled:opacity-60 rounded-md whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-700"
                    >
                      <RefreshCw className="h-3 w-3" aria-hidden="true" />
                      <span>{language === 'fa' ? 'تلاش مجدد' : 'Retry'}</span>
                    </button>
                  ) : null}
                  {errorMessage && /Reload|Refresh (?:the|this) page/i.test(errorMessage) ? (
                    <button
                      type="button"
                      onClick={() => window.location.reload()}
                      className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-red-100 dark:bg-red-900/60 text-red-900 dark:text-red-100 hover:bg-red-200 dark:hover:bg-red-800/70 rounded-md whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-700"
                    >
                      <RefreshCw className="h-3 w-3" aria-hidden="true" />
                      <span>{language === 'fa' ? 'بارگذاری مجدد' : 'Reload'}</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => {
                      onClearError();
                      clearVoiceError();
                      setLocalError(null);
                    }}
                    className="min-h-[32px] px-2.5 py-1 text-xs font-medium text-red-800 dark:text-red-200 hover:bg-red-100 dark:hover:bg-red-900/50 rounded-md whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-700"
                  >
                    {t.chat.dismiss}
                  </button>
                </div>
              </div>
            ) : null}

            <div ref={scrollAnchorRef} />
          </div>
        </div>

        {viewMode !== 'chat' || messages.length > 0 ? (
          <div className="shrink-0 border-t border-blue-950/12 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] px-4 lg:px-8 py-4">
            <form onSubmit={handleSubmit} className="max-w-3xl mx-auto">
              {attachments.length > 0 ? (
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  {attachments.map((att, idx) => (
                    <div
                      key={`${att.name}-${idx}`}
                      className="inline-flex items-center gap-2 px-2 py-1 rounded-md border border-blue-900/20 dark:border-zinc-700 bg-[#EFF4FB] dark:bg-[#27272B] text-xs text-[#0B1B3B] dark:text-zinc-100"
                    >
                      {att.kind === 'image' && att.base64Data ? (
                        <img
                          src={`data:${att.mimeType};base64,${att.base64Data}`}
                          alt={att.name}
                          className="h-7 w-7 rounded object-cover border border-blue-900/15 dark:border-zinc-700 shrink-0"
                        />
                      ) : null}
                      <span className="font-mono truncate max-w-[180px]">{att.name}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setAttachments((prev) => prev.filter((_, i) => i !== idx))
                        }
                        aria-label={t.chat.removeAttachment}
                        className="text-slate-500 dark:text-zinc-400 hover:text-red-700 dark:hover:text-red-300"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,.txt,.md,.json,.csv,.ts,.tsx,.js,.py,.html,.css"
                onChange={(e) => void handleFileChange(e)}
                className="sr-only"
              />

              <div className="flex items-end gap-2 p-2 rounded-xl border border-blue-900/25 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#18181B] focus-within:bg-white dark:focus-within:bg-[#242429] focus-within:border-[#102A5C] dark:focus-within:border-zinc-500 focus-within:ring-2 focus-within:ring-[#102A5C]/15 dark:focus-within:ring-zinc-400/20 transition-colors duration-150">
                <label htmlFor="assistant-composer" className="sr-only">
                  {t.chat.composerLabel}
                </label>
                <textarea
                  id="assistant-composer"
                  ref={textareaRef}
                  rows={1}
                  dir="auto"
                  value={draft}
                  onChange={(e) => onDraftChange(e.target.value)}
                  onKeyDown={handleKeyDown}
                  onPaste={(e) => void handlePaste(e)}
                  placeholder={
                    isOnline ? t.chat.composerPlaceholder : t.chat.composerPlaceholderOffline
                  }
                  disabled={isSending}
                  className="flex-1 resize-none bg-transparent px-2 py-2 text-[15px] text-[#0B1B3B] dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none disabled:opacity-60 max-h-[180px]"
                />

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isSending || !isOnline}
                  aria-label={t.chat.attachFileOrImage}
                  title={t.chat.attachFileOrImage}
                  className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-white dark:bg-[#1E1E22] text-[#102A5C] dark:text-zinc-300 hover:bg-[#EAF0FA] dark:hover:bg-[#27272B] disabled:opacity-40 transition-colors duration-150 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#102A5C]"
                >
                  <Paperclip className="h-4 w-4" aria-hidden="true" />
                </button>

                {voiceSupported ? (
                  <button
                    type="button"
                    onClick={isListening ? stopListening : () => void startListening()}
                    disabled={isSending || isTranscribing}
                    aria-label={isListening ? t.chat.voiceStop : t.chat.voiceStart}
                    title={isListening ? t.chat.voiceStop : t.chat.voiceStart}
                    className={`min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border transition-colors duration-150 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#102A5C] ${
                      isListening
                        ? 'bg-red-50 dark:bg-red-950/60 border-red-300 dark:border-red-500/45 text-red-700 dark:text-red-300'
                        : 'bg-white dark:bg-[#1E1E22] border-blue-900/20 dark:border-zinc-700 text-[#102A5C] dark:text-zinc-300 hover:bg-[#EAF0FA] dark:hover:bg-[#27272B] disabled:opacity-40'
                    }`}
                  >
                    {isTranscribing ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : isListening ? (
                      <MicOff className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Mic className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                ) : null}

                <button
                  type="submit"
                  disabled={(!draft.trim() && attachments.length === 0) || isSending}
                  aria-label={t.chat.send}
                  className="min-h-[44px] min-w-[44px] px-3.5 py-2 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#102A5C] dark:bg-zinc-600 hover:bg-[#0B1D42] dark:hover:bg-zinc-500 disabled:bg-slate-200 dark:disabled:bg-zinc-800 disabled:text-slate-400 dark:disabled:text-zinc-500 text-white text-sm font-medium transition-colors duration-150 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#102A5C] focus-visible:ring-offset-2"
                >
                  {isSending ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <ArrowUp className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span className="hidden sm:inline">{t.chat.send}</span>
                </button>
              </div>
              <div className="mt-2 flex items-center justify-between text-xs text-slate-500 dark:text-zinc-400 px-1 min-h-[18px]">
                <span>{t.chat.composerHint}</span>
                {isListening || isTranscribing ? (
                  <span className="text-[#102A5C] dark:text-zinc-300 font-medium">
                    {isTranscribing ? t.chat.voiceTranscribing : t.chat.voiceListening}
                  </span>
                ) : null}
              </div>
            </form>
          </div>
        ) : null}
      </div>
    </div>
  );
}
