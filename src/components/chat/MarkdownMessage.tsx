import { Check, Copy, ExternalLink, Globe, Send } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { resilientFetchJson } from '../../services/apiClient';
import type { AppLanguage } from '../../types/assistant';

interface MarkdownMessageProps {
  content: string;
  language?: AppLanguage;
  onSubmitQuestionnaire?: (formattedAnswers: string) => void;
}

interface RichEntityCardItem {
  title: string;
  subtitle?: string;
  description?: string;
  url?: string;
  imageUrl?: string;
  imageQuery?: string;
  badge?: string;
}

interface QuestionnaireQuestion {
  id: string;
  number?: number;
  prompt: string;
  type: 'single' | 'multi' | 'text';
  options?: string[];
  placeholder?: string;
}

interface QuestionnaireSpec {
  title?: string;
  submitLabel?: string;
  questions: QuestionnaireQuestion[];
}

const clientThumbCache = new Map<
  string,
  { imageUrl: string | null; pageUrl: string | null }
>();

function isSafeExternalUrl(raw?: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function RichEntityCardRow({
  item,
  index,
  language,
}: {
  item: RichEntityCardItem;
  index: number;
  language: AppLanguage;
}) {
  const initialQuery = (item.imageQuery || item.title || '').trim();
  const cacheKey = `${language}:${initialQuery.toLowerCase()}`;
  const [resolved, setResolved] = useState<{
    imageUrl: string | null;
    pageUrl: string | null;
  }>(() => ({
    imageUrl: isSafeExternalUrl(item.imageUrl) || clientThumbCache.get(cacheKey)?.imageUrl || null,
    pageUrl: isSafeExternalUrl(item.url) || clientThumbCache.get(cacheKey)?.pageUrl || null,
  }));
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    if (!initialQuery) return;
    if (resolved.imageUrl && resolved.pageUrl) return;
    if (clientThumbCache.has(cacheKey)) {
      const cached = clientThumbCache.get(cacheKey)!;
      setResolved((prev) => ({
        imageUrl: prev.imageUrl || cached.imageUrl,
        pageUrl: prev.pageUrl || cached.pageUrl,
      }));
      return;
    }

    let cancelled = false;
    void resilientFetchJson<{ imageUrl?: string | null; pageUrl?: string | null }>(
      `/api/tools/entity-thumbnail?q=${encodeURIComponent(initialQuery)}&lang=${language}`,
      {},
      { retries: 1, timeoutMs: 6000 }
    )
      .then((data) => {
        if (cancelled) return;
        const entry = {
          imageUrl: isSafeExternalUrl(data.imageUrl ?? undefined),
          pageUrl: isSafeExternalUrl(data.pageUrl ?? undefined),
        };
        clientThumbCache.set(cacheKey, entry);
        setResolved((prev) => ({
          imageUrl: prev.imageUrl || entry.imageUrl,
          pageUrl: prev.pageUrl || entry.pageUrl,
        }));
      })
      .catch(() => {
        // Silent fallback to clean placeholder icon
      });

    return () => {
      cancelled = true;
    };
  }, [cacheKey, initialQuery, language, resolved.imageUrl, resolved.pageUrl]);

  const linkHref = isSafeExternalUrl(item.url) || resolved.pageUrl;
  const thumbSrc = !imgFailed ? resolved.imageUrl : null;

  return (
    <div className="py-3.5 first:pt-1 last:pb-1 flex items-start gap-4">
      <div className="w-24 h-[72px] sm:w-28 sm:h-[78px] rounded-xl overflow-hidden border border-blue-900/15 dark:border-zinc-800 bg-[#EFF4FB] dark:bg-[#18181B] shrink-0 flex items-center justify-center">
        {thumbSrc ? (
          <img
            src={thumbSrc}
            alt={item.title}
            loading="lazy"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="flex flex-col items-center justify-center gap-1 text-[#102A5C]/65 dark:text-zinc-400 px-2 text-center">
            <Globe className="h-5 w-5" aria-hidden="true" />
            <span className="text-[10px] font-mono uppercase tracking-wider truncate max-w-[80px]">
              {item.badge || `#${index + 1}`}
            </span>
          </div>
        )}
      </div>

      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            {linkHref ? (
              <a
                href={linkHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-[15px] font-semibold text-[#0B1B3B] dark:text-white underline decoration-[#102A5C]/45 dark:decoration-zinc-400/60 underline-offset-4 hover:text-[#1E3A8A] dark:hover:text-zinc-200"
              >
                <span>
                  {index + 1}. {item.title}
                </span>
                <ExternalLink className="h-3.5 w-3.5 opacity-60 shrink-0" aria-hidden="true" />
              </a>
            ) : (
              <p className="text-[15px] font-semibold text-[#0B1B3B] dark:text-white">
                {index + 1}. {item.title}
              </p>
            )}
            {item.subtitle ? (
              <p className="text-xs font-medium text-slate-500 dark:text-zinc-400 mt-0.5">
                {item.subtitle}
              </p>
            ) : null}
          </div>
          {item.badge ? (
            <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-[#EAF0FA] dark:bg-[#27272B] text-[#102A5C] dark:text-zinc-200 border border-blue-900/10 dark:border-zinc-800 shrink-0">
              {item.badge}
            </span>
          ) : null}
        </div>

        {item.description ? (
          <p className="text-sm leading-relaxed text-slate-700 dark:text-zinc-300">
            {item.description}
          </p>
        ) : null}
      </div>
    </div>
  );
}

function RichCardsBlock({
  items,
  language,
}: {
  items: RichEntityCardItem[];
  language: AppLanguage;
}) {
  return (
    <div className="my-3 rounded-xl border border-blue-900/12 dark:border-zinc-800 bg-[#F8FAFD] dark:bg-[#18181B]/80 px-4 py-2 divide-y divide-blue-950/10 dark:divide-zinc-800">
      {items.map((item, idx) => (
        <RichEntityCardRow
          key={`${item.title}-${idx}`}
          item={item}
          index={idx}
          language={language}
        />
      ))}
    </div>
  );
}

function InteractiveQuestionnaireBlock({
  spec,
  language,
  onSubmitAnswers,
}: {
  spec: QuestionnaireSpec;
  language: AppLanguage;
  onSubmitAnswers?: (formattedAnswers: string) => void;
}) {
  const [selections, setSelections] = useState<Record<string, string[]>>({});
  const [textAnswers, setTextAnswers] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState(false);

  const toggleOption = (q: QuestionnaireQuestion, option: string) => {
    if (submitted) return;
    setSelections((prev) => {
      const current = prev[q.id] ?? [];
      if (q.type === 'multi') {
        const exists = current.includes(option);
        return {
          ...prev,
          [q.id]: exists ? current.filter((x) => x !== option) : [...current, option],
        };
      }
      return { ...prev, [q.id]: [option] };
    });
  };

  const hasAnyAnswer = spec.questions.some((q) => {
    if (q.type === 'text') return Boolean((textAnswers[q.id] ?? '').trim());
    return (selections[q.id] ?? []).length > 0;
  });

  const handleSubmit = () => {
    if (!onSubmitAnswers || submitted || !hasAnyAnswer) return;
    const lines: string[] = [];
    for (let i = 0; i < spec.questions.length; i += 1) {
      const q = spec.questions[i];
      const num = q.number ?? i + 1;
      if (q.type === 'text') {
        const val = (textAnswers[q.id] ?? '').trim();
        if (val) {
          lines.push(`**${num}. ${q.prompt}**\n${val}`);
        }
      } else {
        const picked = selections[q.id] ?? [];
        if (picked.length > 0) {
          lines.push(`**${num}. ${q.prompt}**\n${picked.join(', ')}`);
        }
      }
    }
    if (lines.length === 0) return;
    setSubmitted(true);
    onSubmitAnswers(lines.join('\n\n'));
  };

  const defaultSubmitLabel =
    spec.submitLabel ||
    (language === 'fa' ? 'ارسال پاسخ‌های من' : 'Submit my answers');

  return (
    <div className="my-3 rounded-xl border border-blue-900/15 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#18181B] p-4 sm:p-5 space-y-5">
      {spec.title ? (
        <h4 className="text-sm font-semibold text-[#0B1B3B] dark:text-white">
          {spec.title}
        </h4>
      ) : null}

      <div className="divide-y divide-blue-950/10 dark:divide-zinc-800 space-y-5">
        {spec.questions.map((q, idx) => {
          const displayNum = q.number ?? idx + 1;
          const chosen = selections[q.id] ?? [];

          return (
            <div key={q.id || idx} className="pt-4 first:pt-0 space-y-3">
              <p className="text-sm font-semibold text-[#0B1B3B] dark:text-zinc-100">
                {displayNum}. {q.prompt}
              </p>

              {q.type === 'text' ? (
                <textarea
                  rows={3}
                  dir="auto"
                  disabled={submitted}
                  value={textAnswers[q.id] ?? ''}
                  onChange={(e) =>
                    setTextAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                  }
                  placeholder={
                    q.placeholder ||
                    (language === 'fa'
                      ? 'پاسخ یا توضیحات خود را بنویسید...'
                      : 'Write your answer or details here...')
                  }
                  className="w-full rounded-xl border border-blue-900/20 dark:border-zinc-700 bg-white dark:bg-[#1E1E22] px-3.5 py-2.5 text-sm text-[#0B1B3B] dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-[#102A5C] dark:focus:border-zinc-500 disabled:opacity-65"
                />
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-2.5">
                  {(q.options ?? []).map((opt) => {
                    const isSelected = chosen.includes(opt);
                    return (
                      <button
                        key={opt}
                        type="button"
                        disabled={submitted}
                        onClick={() => toggleOption(q, opt)}
                        className={`flex items-center gap-3 px-2.5 py-1.5 rounded-lg text-start text-sm transition-colors ${
                          isSelected
                            ? 'bg-[#EAF0FA] dark:bg-[#323238] text-[#0B1B3B] dark:text-white font-medium'
                            : 'text-slate-700 dark:text-zinc-200 hover:bg-white dark:hover:bg-[#242429]'
                        } disabled:opacity-75`}
                      >
                        <span
                          className={`w-4 h-4 shrink-0 flex items-center justify-center border transition-colors ${
                            q.type === 'multi' ? 'rounded' : 'rounded-full'
                          } ${
                            isSelected
                              ? 'border-[#102A5C] dark:border-zinc-500 bg-[#102A5C] dark:bg-zinc-400 text-white'
                              : 'border-slate-400 dark:border-zinc-600 bg-transparent'
                          }`}
                          aria-hidden="true"
                        >
                          {isSelected ? <Check className="h-2.5 w-2.5" /> : null}
                        </span>
                        <span className="leading-snug">{opt}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {onSubmitAnswers ? (
        <button
          type="button"
          onClick={handleSubmit}
          disabled={submitted || !hasAnyAnswer}
          className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl border border-blue-900/15 dark:border-zinc-700 bg-[#102A5C] dark:bg-[#323238] hover:bg-[#0B1D42] dark:hover:bg-[#3A3A42] disabled:bg-slate-200 dark:disabled:bg-[#202024] disabled:text-slate-400 dark:disabled:text-zinc-500 text-white text-sm font-medium transition-colors"
        >
          {submitted ? (
            <>
              <Check className="h-4 w-4" aria-hidden="true" />
              <span>{language === 'fa' ? 'پاسخ‌ها ارسال شد' : 'Answers submitted'}</span>
            </>
          ) : (
            <>
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{defaultSubmitLabel}</span>
            </>
          )}
        </button>
      ) : null}
    </div>
  );
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div className="my-3 rounded-xl overflow-hidden border border-blue-900/15 dark:border-zinc-800 bg-[#18181B] text-zinc-100">
      <div className="px-3.5 py-1.5 border-b border-white/10 bg-[#121214] flex items-center justify-between text-xs">
        <span className="font-mono text-zinc-300 uppercase tracking-wider">
          {lang || 'text'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-zinc-300 hover:text-white hover:bg-white/10 transition-colors"
        >
          {copied ? (
            <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
          ) : (
            <Copy className="h-3 w-3" aria-hidden="true" />
          )}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="p-3.5 overflow-x-auto text-[13px] leading-relaxed font-mono">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function tryParseJsonBlock(raw: string): unknown {
  try {
    return JSON.parse(raw.trim());
  } catch {
    return null;
  }
}

export function MarkdownMessage({
  content,
  language = 'en',
  onSubmitQuestionnaire,
}: MarkdownMessageProps) {
  return (
    <div
      dir="auto"
      className="text-[15px] leading-relaxed text-slate-800 dark:text-zinc-200 break-words text-start space-y-3"
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => (
            <h1 className="font-display text-xl sm:text-2xl font-bold text-[#0B1B3B] dark:text-white pt-2 first:pt-0 leading-snug">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="font-display text-lg sm:text-xl font-semibold text-[#0B1B3B] dark:text-white pt-2 first:pt-0 leading-snug">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="font-display text-base sm:text-[17px] font-semibold text-[#102A5C] dark:text-zinc-200 pt-1.5 first:pt-0">
              {children}
            </h3>
          ),
          h4: ({ children }) => (
            <h4 className="text-[15px] font-semibold text-[#0B1B3B] dark:text-zinc-100 pt-1">
              {children}
            </h4>
          ),
          p: ({ children }) => (
            <p className="leading-relaxed text-slate-800 dark:text-zinc-200">{children}</p>
          ),
          strong: ({ children }) => (
            <strong className="font-semibold text-[#0B1B3B] dark:text-white">{children}</strong>
          ),
          ul: ({ children }) => (
            <ul className="list-disc ps-5 space-y-1.5 marker:text-[#102A5C] dark:marker:text-zinc-400">
              {children}
            </ul>
          ),
          ol: ({ children }) => (
            <ol className="list-decimal ps-5 space-y-1.5 marker:font-semibold marker:text-[#102A5C] dark:marker:text-zinc-400">
              {children}
            </ol>
          ),
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="border-s-4 border-[#102A5C] dark:border-zinc-500 bg-[#F3F7FD] dark:bg-[#18181B] px-4 py-2.5 rounded-e-lg text-slate-700 dark:text-zinc-200 italic">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="border-blue-950/12 dark:border-zinc-800 my-3" />,
          a: ({ href, children }) => {
            const safe = isSafeExternalUrl(href);
            if (!safe) {
              return <span className="underline">{children}</span>;
            }
            return (
              <a
                href={safe}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#1E3A8A] dark:text-zinc-300 underline underline-offset-4 decoration-[#1E3A8A]/45 dark:decoration-zinc-400/55 hover:text-[#102A5C] dark:hover:text-zinc-200"
              >
                {children}
              </a>
            );
          },
          table: ({ children }) => (
            <div className="my-3 overflow-x-auto rounded-xl border border-blue-900/15 dark:border-zinc-800">
              <table className="w-full text-sm text-start border-collapse">{children}</table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="bg-[#EAF0FA] dark:bg-[#27272B] text-[#0B1B3B] dark:text-white">
              {children}
            </thead>
          ),
          tbody: ({ children }) => (
            <tbody className="divide-y divide-blue-950/10 dark:divide-zinc-800 bg-white dark:bg-[#18181B]">
              {children}
            </tbody>
          ),
          tr: ({ children }) => <tr className="hover:bg-[#F8FAFD] dark:hover:bg-[#242429]">{children}</tr>,
          th: ({ children }) => (
            <th className="px-3.5 py-2.5 font-semibold text-xs uppercase tracking-wide border-b border-blue-900/15 dark:border-zinc-800 text-start">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="px-3.5 py-2 text-slate-700 dark:text-zinc-200 align-top">
              {children}
            </td>
          ),
          pre: ({ children }) => <>{children}</>,
          code: ({ className, children }: { className?: string; children?: ReactNode }) => {
            const match = /language-([\w-]+)/.exec(className || '');
            const rawText = (
              Array.isArray(children) ? children.join('') : String(children ?? '')
            ).replace(/\n$/, '');
            const isBlock = Boolean(match) || rawText.includes('\n');
            if (!isBlock) {
              return (
                <code className="px-1.5 py-0.5 rounded bg-[#EAF0FA] dark:bg-[#27272B] text-[#102A5C] dark:text-zinc-200 font-mono text-[13px]">
                  {children}
                </code>
              );
            }

            const lang = (match?.[1] || '').toLowerCase();
            if (lang === 'cards' || lang === 'showcase') {
              const parsed = tryParseJsonBlock(rawText);
              if (
                Array.isArray(parsed) &&
                parsed.length > 0 &&
                parsed.every((item) => item && typeof item === 'object' && 'title' in item)
              ) {
                return (
                  <RichCardsBlock
                    items={parsed as RichEntityCardItem[]}
                    language={language}
                  />
                );
              }
            }

            if (
              lang === 'questionnaire' ||
              lang === 'survey' ||
              lang === 'quiz' ||
              lang === 'form'
            ) {
              const parsed = tryParseJsonBlock(rawText) as QuestionnaireSpec | null;
              if (parsed && Array.isArray(parsed.questions) && parsed.questions.length > 0) {
                return (
                  <InteractiveQuestionnaireBlock
                    spec={parsed}
                    language={language}
                    onSubmitAnswers={onSubmitQuestionnaire}
                  />
                );
              }
            }

            return <CodeBlock lang={lang} code={rawText} />;
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
