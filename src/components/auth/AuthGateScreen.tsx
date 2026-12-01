import { CheckSquare, FileSpreadsheet, Globe, Loader2, Lock, Mail, Moon, Sun, User } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useLanguage } from '../../i18n/languageContext';
import { useAuth } from '../../lib/firebase/authContext';
import { useTheme } from '../../lib/theme/themeContext';

export function AuthGateScreen() {
  const { language, setLanguage, dir, t } = useLanguage();
  const { theme, toggleTheme } = useTheme();
  const {
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    authError,
    clearAuthError,
  } = useAuth();

  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [emailBusy, setEmailBusy] = useState(false);

  const handleModeSwitch = (nextMode: 'signin' | 'signup') => {
    setMode(nextMode);
    setLocalError(null);
    clearAuthError();
  };

  const handleGoogleAuth = async () => {
    setLocalError(null);
    clearAuthError();
    setGoogleBusy(true);
    try {
      await signInWithGoogle();
    } catch {
      // authError banner displays exact cause
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleEmailSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();

    const cleanEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setLocalError(
        language === 'fa'
          ? 'لطفاً یک نشانی ایمیل معتبر وارد کنید.'
          : 'Please enter a valid email address.'
      );
      return;
    }
    if (password.length < 6) {
      setLocalError(
        language === 'fa'
          ? 'رمز عبور باید حداقل ۶ کاراکتر باشد.'
          : 'Password must be at least 6 characters.'
      );
      return;
    }
    if (mode === 'signup' && !fullName.trim()) {
      setLocalError(
        language === 'fa'
          ? 'لطفاً نام خود را وارد کنید.'
          : 'Please enter your name to create an account.'
      );
      return;
    }

    setEmailBusy(true);
    try {
      if (mode === 'signin') {
        await signInWithEmail(cleanEmail, password);
      } else {
        await signUpWithEmail(fullName.trim(), cleanEmail, password);
      }
    } catch {
      // authError banner displays exact Firebase message
    } finally {
      setEmailBusy(false);
    }
  };

  const displayError = localError || authError;

  return (
    <div
      dir={dir}
      className="min-h-[100dvh] w-full flex flex-col bg-[#F3F6FB] dark:bg-[#121214] text-[#0B1B3B] dark:text-zinc-100"
    >
      <header className="w-full max-w-6xl mx-auto px-6 py-5 flex items-center justify-between gap-4">
        <span className="font-classic text-xl font-bold tracking-[0.06em] uppercase text-[#0B1B3B] dark:text-white whitespace-nowrap shrink-0">
          {t.brandName}
        </span>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setLanguage(language === 'en' ? 'fa' : 'en')}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] text-[#0B1B3B] dark:text-zinc-200 hover:bg-[#EAF0FA] dark:hover:bg-[#27272B] transition-colors whitespace-nowrap shrink-0"
          >
            <Globe className="h-3.5 w-3.5 text-[#102A5C] dark:text-zinc-300" aria-hidden="true" />
            <span>{language === 'en' ? 'فارسی' : 'English'}</span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? t.settings.dayMode : t.settings.nightMode}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-blue-900/15 dark:border-zinc-800 bg-white dark:bg-[#1E1E22] text-[#0B1B3B] dark:text-zinc-200 hover:bg-[#EAF0FA] dark:hover:bg-[#27272B] transition-colors whitespace-nowrap shrink-0"
          >
            {theme === 'dark' ? (
              <>
                <Sun className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                <span>{t.settings.dayMode}</span>
              </>
            ) : (
              <>
                <Moon className="h-3.5 w-3.5 text-[#102A5C]" aria-hidden="true" />
                <span>{t.settings.nightMode}</span>
              </>
            )}
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-8">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          {/* Left Context Column */}
          <section className="lg:col-span-5 flex flex-col justify-between p-7 sm:p-8 rounded-2xl bg-[#0B1B3B] dark:bg-[#1E1E22] border border-blue-900/20 dark:border-zinc-800 text-white space-y-8">
            <div className="space-y-4">
              <p className="text-xs font-medium text-blue-200/85">
                {t.chat.heroKicker}
              </p>
              <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight leading-snug">
                {t.auth.gateTitle}
              </h1>
              <p className="text-sm text-blue-100/85 leading-relaxed">
                {t.auth.gateSubtitle}
              </p>
            </div>

            <div className="space-y-4 pt-4 border-t border-white/10">
              <div className="flex items-start gap-3">
                <div className="h-9 w-9 rounded-lg bg-white/10 flex items-center justify-center shrink-0">
                  <CheckSquare className="h-4 w-4 text-blue-200" aria-hidden="true" />
                </div>
                <div className="space-y-0.5">
                  <p className="text-sm font-semibold text-white">
                    {t.tasks.title}
                  </p>
                  <p className="text-xs text-blue-100/75 leading-relaxed">
                    {t.tasks.subtitle}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <div className="h-9 w-9 rounded-lg bg-white/10 flex items-center justify-center shrink-0">
                  <FileSpreadsheet className="h-4 w-4 text-blue-200" aria-hidden="true" />
                </div>
                <div className="space-y-0.5">
                  <p className="text-sm font-semibold text-white">
                    {language === 'fa' ? 'استودیوی اسناد، پروژه و ابزار سیستم' : 'Office Studio, VS Code Projects & Diagnostics'}
                  </p>
                  <p className="text-xs text-blue-100/75 leading-relaxed">
                    {language === 'fa'
                      ? 'ساخت و تبدیل Word/Excel/PPT/PDF، ساخت پروژه کدنویسی کامل، تست سرعت وای‌فای و تحلیل باتری.'
                      : 'Create and convert Word, Excel, PowerPoint, and PDF files, generate full coding projects, test Wi-Fi speed, and analyze battery health.'}
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* Right Sign In / Sign Up Panel */}
          <section className="lg:col-span-7 p-6 sm:p-8 rounded-2xl bg-white dark:bg-[#1E1E22] border border-blue-900/15 dark:border-zinc-800 space-y-6 flex flex-col justify-center">
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#F3F6FB] dark:bg-[#18181B] border border-blue-900/10 dark:border-zinc-800">
              <button
                type="button"
                onClick={() => handleModeSwitch('signin')}
                className={`min-h-[40px] px-4 py-2 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap ${
                  mode === 'signin'
                    ? 'bg-white dark:bg-[#27272B] text-[#0B1B3B] dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-zinc-300 hover:text-[#0B1B3B] dark:hover:text-white'
                }`}
              >
                {t.auth.signInTab}
              </button>
              <button
                type="button"
                onClick={() => handleModeSwitch('signup')}
                className={`min-h-[40px] px-4 py-2 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap ${
                  mode === 'signup'
                    ? 'bg-white dark:bg-[#27272B] text-[#0B1B3B] dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-zinc-300 hover:text-[#0B1B3B] dark:hover:text-white'
                }`}
              >
                {t.auth.signUpTab}
              </button>
            </div>

            {displayError ? (
              <div
                role="alert"
                className="p-3.5 rounded-xl border border-red-200 dark:border-red-500/35 bg-red-50 dark:bg-red-950/45 text-xs sm:text-sm text-red-900 dark:text-red-200 flex items-start justify-between gap-3"
              >
                <span className="leading-relaxed break-words">{displayError}</span>
                <button
                  type="button"
                  onClick={() => {
                    setLocalError(null);
                    clearAuthError();
                  }}
                  className="text-xs font-medium underline shrink-0"
                >
                  {t.chat.dismiss}
                </button>
              </div>
            ) : null}

            {/* Primary Google Auth (auto-connects Gmail + Google Calendar) */}
            <div className="space-y-2.5">
              <button
                type="button"
                disabled={googleBusy || emailBusy}
                onClick={() => void handleGoogleAuth()}
                className="w-full min-h-[46px] inline-flex items-center justify-center gap-3 px-4 py-2.5 text-sm font-semibold text-[#1F1F1F] dark:text-white bg-white dark:bg-[#27272B] border border-[#747775]/45 dark:border-zinc-700 hover:bg-slate-50 dark:hover:bg-[#323238] disabled:opacity-60 rounded-xl shadow-xs transition-colors"
              >
                {googleBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" aria-hidden="true" />
                ) : (
                  <svg className="h-4 w-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                  </svg>
                )}
                <span>
                  {mode === 'signin'
                    ? `${t.auth.signInWithGoogle} · Gmail & Calendar`
                    : t.auth.signUpWithGoogle}
                </span>
              </button>
              <p className="text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">
                {t.auth.googleAutoConnectHint}
              </p>
            </div>

            <div className="relative flex items-center py-1">
              <div className="flex-1 border-t border-blue-900/12 dark:border-zinc-800" />
              <span className="px-3 text-xs text-slate-500 dark:text-zinc-400">
                {t.auth.orEmailDivider}
              </span>
              <div className="flex-1 border-t border-blue-900/12 dark:border-zinc-800" />
            </div>

            {/* Email & Password Form */}
            <form onSubmit={handleEmailSubmit} className="space-y-4">
              {mode === 'signup' ? (
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#0B1B3B] dark:text-zinc-200">
                    {t.auth.fullNameLabel}
                  </label>
                  <div className="relative">
                    <User
                      className="h-4 w-4 text-slate-400 dark:text-zinc-500 absolute top-1/2 -translate-y-1/2 start-3.5"
                      aria-hidden="true"
                    />
                    <input
                      type="text"
                      dir="auto"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder={t.auth.fullNamePlaceholder}
                      className="w-full min-h-[42px] ps-10 pe-3.5 py-2 text-sm rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#18181B] text-[#0B1B3B] dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:bg-white dark:focus:bg-[#242429] focus:border-[#102A5C] dark:focus:border-zinc-500 focus:outline-none"
                    />
                  </div>
                </div>
              ) : null}

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#0B1B3B] dark:text-zinc-200">
                  {t.auth.emailLabel}
                </label>
                <div className="relative">
                  <Mail
                    className="h-4 w-4 text-slate-400 dark:text-zinc-500 absolute top-1/2 -translate-y-1/2 start-3.5"
                    aria-hidden="true"
                  />
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t.auth.emailPlaceholder}
                    className="w-full min-h-[42px] ps-10 pe-3.5 py-2 text-sm rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#18181B] text-[#0B1B3B] dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:bg-white dark:focus:bg-[#242429] focus:border-[#102A5C] dark:focus:border-zinc-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#0B1B3B] dark:text-zinc-200">
                  {t.auth.passwordLabel}
                </label>
                <div className="relative">
                  <Lock
                    className="h-4 w-4 text-slate-400 dark:text-zinc-500 absolute top-1/2 -translate-y-1/2 start-3.5"
                    aria-hidden="true"
                  />
                  <input
                    type="password"
                    required
                    minLength={6}
                    autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t.auth.passwordPlaceholder}
                    className="w-full min-h-[42px] ps-10 pe-3.5 py-2 text-sm rounded-lg border border-blue-900/20 dark:border-zinc-700 bg-[#F8FAFD] dark:bg-[#18181B] text-[#0B1B3B] dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:bg-white dark:focus:bg-[#242429] focus:border-[#102A5C] dark:focus:border-zinc-500 focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={emailBusy || googleBusy}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-[#102A5C] dark:bg-zinc-600 hover:bg-[#0B1D42] dark:hover:bg-zinc-500 disabled:opacity-60 rounded-xl transition-colors"
              >
                {emailBusy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>
                      {mode === 'signin'
                        ? t.auth.signingInStatus
                        : t.auth.creatingAccountStatus}
                    </span>
                  </>
                ) : (
                  <span>
                    {mode === 'signin' ? t.auth.signInSubmit : t.auth.signUpSubmit}
                  </span>
                )}
              </button>
            </form>
          </section>
        </div>
      </main>
    </div>
  );
}
