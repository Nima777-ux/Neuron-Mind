import { Globe, Mail, Phone, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { useLanguage } from '../../i18n/languageContext';

interface DesignerActionLink {
  id: 'github' | 'linkedin' | 'portfolio' | 'whatsapp' | 'phone' | 'email';
  label: string;
  href: string;
  external?: boolean;
  toneClass: string;
  icon: ReactNode;
}

interface DesignerProfile {
  id: string;
  name: string;
  initials: string;
  photoUrl: string;
  objectPositionClass: string;
  summaryLine: string;
  links: DesignerActionLink[];
}

function GitHubIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z" />
    </svg>
  );
}

function LinkedInIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M19 3A2 2 0 0 1 21 5v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.88 8.56a1.68 1.68 0 0 0 1.68-1.68c0-.93-.75-1.69-1.68-1.69a1.69 1.69 0 0 0-1.69 1.69c0 .93.76 1.68 1.69 1.68m1.39 9.94v-8.37H5.5v8.37h2.77Z" />
    </svg>
  );
}

function WhatsAppIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2Zm5.8 14.07c-.24.69-1.4 1.31-1.94 1.39-.51.07-1.16.1-1.88-.12-.44-.14-1-.33-1.71-.64-3.01-1.3-4.98-4.34-5.13-4.54-.15-.2-1.22-1.63-1.22-3.11 0-1.48.77-2.21 1.05-2.51.27-.3.6-.38.8-.38.2 0 .4.01.58.01.19.01.44-.07.69.53.26.62.88 2.14.95 2.3.08.15.13.33.03.53-.1.2-.15.33-.3.5-.15.18-.32.4-.45.54-.15.15-.31.32-.13.62.18.3.79 1.3 1.69 2.1 1.16 1.03 2.14 1.35 2.44 1.5.3.15.48.13.66-.08.18-.2.76-.88.96-1.19.2-.3.41-.25.68-.15.28.1 1.76.83 2.06.98.3.15.5.23.58.35.08.13.08.73-.17 1.42Z" />
    </svg>
  );
}

const SYSTEM_DESIGNERS: DesignerProfile[] = [
  {
    id: 'nima-nabizada',
    name: 'Nima Nabizada',
    initials: 'NN',
    photoUrl: '/assets/aistudio/nima_nabizada.jpg',
    objectPositionClass: 'object-[58%_26%] scale-125',
    summaryLine: '+93797355027 · nimaalkantra7@gmail.com',
    links: [
      {
        id: 'github',
        label: 'GitHub',
        href: 'https://github.com/Nima777-ux',
        external: true,
        toneClass:
          'border-slate-300/80 dark:border-zinc-700 bg-gradient-to-br from-slate-50 to-slate-100 dark:from-[#26262B] dark:to-[#1D1D22] text-slate-800 dark:text-zinc-100 hover:bg-none hover:bg-slate-900 hover:text-white hover:border-slate-900 dark:hover:bg-white dark:hover:text-zinc-950 dark:hover:border-white',
        icon: <GitHubIcon className="h-[19px] w-[19px]" />,
      },
      {
        id: 'linkedin',
        label: 'LinkedIn',
        href: 'https://www.linkedin.com/in/nima-nabizada-b14b5240b',
        external: true,
        toneClass:
          'border-sky-300/80 dark:border-zinc-700 bg-gradient-to-br from-sky-50 to-blue-50 dark:from-[#26262B] dark:to-[#1D1D22] text-[#0A66C2] dark:text-sky-300 hover:bg-none hover:bg-[#0A66C2] hover:text-white hover:border-[#0A66C2]',
        icon: <LinkedInIcon className="h-[19px] w-[19px]" />,
      },
      {
        id: 'portfolio',
        label: 'Portfolio',
        href: 'https://portfolio-rho-five-5gh5l9nihn.vercel.app',
        external: true,
        toneClass:
          'border-indigo-300/80 dark:border-zinc-700 bg-gradient-to-br from-indigo-50 to-blue-50 dark:from-[#26262B] dark:to-[#1D1D22] text-indigo-700 dark:text-zinc-200 hover:bg-none hover:bg-zinc-700 hover:text-white hover:border-zinc-600',
        icon: <Globe className="h-[19px] w-[19px]" aria-hidden="true" />,
      },
      {
        id: 'whatsapp',
        label: 'WhatsApp',
        href: 'https://wa.me/93797355027',
        external: true,
        toneClass:
          'border-emerald-300/80 dark:border-zinc-700 bg-gradient-to-br from-emerald-50 to-teal-50 dark:from-[#26262B] dark:to-[#1D1D22] text-emerald-700 dark:text-emerald-400 hover:bg-none hover:bg-emerald-600 hover:text-white hover:border-emerald-600',
        icon: <WhatsAppIcon className="h-[19px] w-[19px]" />,
      },
      {
        id: 'phone',
        label: 'Phone',
        href: 'tel:+93797355027',
        toneClass:
          'border-teal-300/80 dark:border-zinc-700 bg-gradient-to-br from-teal-50 to-cyan-50 dark:from-[#26262B] dark:to-[#1D1D22] text-teal-700 dark:text-teal-300 hover:bg-none hover:bg-teal-600 hover:text-white hover:border-teal-600',
        icon: <Phone className="h-[18px] w-[18px]" aria-hidden="true" />,
      },
      {
        id: 'email',
        label: 'Email',
        href: 'mailto:nimaalkantra7@gmail.com',
        toneClass:
          'border-blue-900/20 dark:border-zinc-700 bg-gradient-to-br from-[#F2F6FC] to-[#E6EEFA] dark:from-[#26262B] dark:to-[#1D1D22] text-[#102A5C] dark:text-zinc-200 hover:bg-none hover:bg-[#102A5C] dark:hover:bg-zinc-600 hover:text-white hover:border-[#102A5C] dark:hover:border-zinc-500',
        icon: <Mail className="h-[18px] w-[18px]" aria-hidden="true" />,
      },
    ],
  },
];

interface DesignersModalProps {
  open: boolean;
  onClose: () => void;
}

export function DesignersModal({ open, onClose }: DesignersModalProps) {
  const { t } = useLanguage();
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="designers-modal-title"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/60 dark:bg-black/75 backdrop-blur-md flex items-center justify-center p-4 sm:p-6 transition-opacity duration-200"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-2xl border border-slate-200/90 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] text-[#0B1B3B] dark:text-zinc-100 shadow-2xl"
      >
        <div className="px-6 py-5 border-b border-slate-200/80 dark:border-zinc-800 flex items-start justify-between gap-4 bg-gradient-to-r from-[#F7FAFF] via-white to-[#F4F8FF] dark:from-[#232328] dark:via-[#1E1E22] dark:to-[#222227]">
          <div className="space-y-1">
            <h2
              id="designers-modal-title"
              className="font-display text-lg sm:text-xl font-semibold tracking-tight text-[#0B1B3B] dark:text-white"
            >
              {t.designers.modalTitle}
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-zinc-400 leading-relaxed max-w-md">
              {t.designers.modalSubtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.designers.closeModal}
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-slate-200 dark:border-zinc-700 text-slate-500 hover:text-[#0B1B3B] dark:text-zinc-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#2A2A30] transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-1 divide-y divide-slate-200/80 dark:divide-zinc-800">
          {SYSTEM_DESIGNERS.map((designer) => {
            const hasError = Boolean(failedImages[designer.id]);
            return (
              <section
                key={designer.id}
                className="p-6 flex flex-col justify-between gap-6 bg-white/60 dark:bg-[#1E1E22]"
              >
                <div className="flex items-center gap-4">
                  <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-2xl bg-slate-100 dark:bg-[#18181B] ring-2 ring-[#102A5C]/15 dark:ring-zinc-700 shadow-sm">
                    {!hasError ? (
                      <img
                        src={designer.photoUrl}
                        alt={designer.name}
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setFailedImages((prev) => ({
                            ...prev,
                            [designer.id]: true,
                          }))
                        }
                        className={`h-full w-full object-cover ${designer.objectPositionClass}`}
                      />
                    ) : (
                      <div className="h-full w-full flex items-center justify-center bg-gradient-to-br from-[#0B1B3B] to-[#17366E] dark:from-zinc-700 dark:to-zinc-800 text-white font-display text-base font-semibold">
                        {designer.initials}
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 space-y-1 text-start">
                    <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-zinc-400">
                      <span className="truncate">{t.designers.roleLabel}</span>
                    </div>
                    <h3 className="font-display text-base sm:text-lg font-semibold tracking-tight text-[#0B1B3B] dark:text-white truncate">
                      {designer.name}
                    </h3>
                    <p
                      dir="ltr"
                      className="text-xs font-mono tabular-nums text-slate-500 dark:text-zinc-400 truncate"
                    >
                      {designer.summaryLine}
                    </p>
                  </div>
                </div>

                {/* Icon-only tactile action dock */}
                <div className="pt-4 border-t border-slate-200/75 dark:border-zinc-800">
                  <div className="flex flex-wrap items-center gap-2.5">
                    {designer.links.map((item) => (
                      <a
                        key={item.id}
                        href={item.href}
                        target={item.external ? '_blank' : undefined}
                        rel={item.external ? 'noopener noreferrer' : undefined}
                        aria-label={`${designer.name} — ${item.label}`}
                        title={item.label}
                        className={`group relative h-11 w-11 rounded-xl border shadow-xs flex items-center justify-center transition-all duration-150 hover:-translate-y-0.5 hover:shadow-md active:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 ${item.toneClass}`}
                      >
                        {item.icon}
                        <span className="pointer-events-none absolute -top-8 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-md bg-[#0B1B3B] dark:bg-zinc-100 text-white dark:text-zinc-950 text-[10px] font-medium whitespace-nowrap opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity duration-150 shadow-sm">
                          {item.label}
                        </span>
                      </a>
                    ))}
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
