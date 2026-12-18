import { useState, type FormEvent } from 'react';
import { AlertTriangle, Lock, ShieldCheck, UserCheck } from 'lucide-react';
import { useGameStore } from '../store/gameStore.js';

/**
 * Single-user personal authentication gate: renders First-Run Account Setup when
 * `needsSetup` is true, otherwise Personal Login with 30-day device remember toggle.
 */
export function LoginPage() {
  const auth = useGameStore((s) => s.auth);
  const setupAccount = useGameStore((s) => s.setupAccount);
  const login = useGameStore((s) => s.login);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const isSetup = auth.needsSetup;
  const activeError = localError ?? auth.error;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    const trimmedUser = username.trim();
    if (!trimmedUser) {
      setLocalError('Username is required.');
      return;
    }
    if (isSetup && password.length < 8) {
      setLocalError('Password must be at least 8 characters.');
      return;
    }
    if (!isSetup && !password) {
      setLocalError('Password is required.');
      return;
    }

    setSubmitting(true);
    try {
      if (isSetup) {
        await setupAccount(trimmedUser, password, rememberMe);
      } else {
        await login(trimmedUser, password, rememberMe);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#090c12] px-4 py-10 relative overflow-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-25"
        style={{
          backgroundImage:
            'radial-gradient(circle at 50% 18%, rgba(16, 185, 129, 0.16), transparent 55%)',
        }}
      />

      <div className="relative z-10 w-full max-w-md rounded-lg border border-[#243045] bg-[#111621] shadow-2xl overflow-hidden">
        <div className="h-1 w-full bg-gradient-to-r from-emerald-500 via-teal-400 to-sky-500" />

        <div className="p-6 sm:p-8">
          <div className="flex items-center justify-between gap-3 mb-6">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-md border border-emerald-500/40 bg-emerald-500/15 text-emerald-400">
                {isSetup ? <UserCheck className="h-5 w-5" /> : <Lock className="h-5 w-5" />}
              </div>
              <div>
                <div className="fm-display text-xs font-bold uppercase tracking-widest text-emerald-400">
                  FM-Web Command
                </div>
                <h1 className="text-lg font-bold text-white">
                  {isSetup ? 'Create Manager Account' : 'Personal Manager Login'}
                </h1>
              </div>
            </div>
            <span className="fm-tabular rounded border border-[#2a3850] bg-[#171e2c] px-2 py-0.5 text-[11px] font-semibold text-slate-300">
              {auth.language} · {auth.currency}
            </span>
          </div>

          <p className="mb-5 text-xs leading-relaxed text-slate-400">
            {isSetup
              ? 'First-run setup creates your single personal manager login. Setup locks permanently once complete.'
              : 'Sign in to resume your football management saves, pack databases, and live matchday center.'}
          </p>

          {activeError ? (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2.5 rounded-md border border-rose-500/40 bg-rose-950/40 px-3 py-2.5 text-xs text-rose-200"
            >
              <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-medium">{activeError}</div>
                {auth.retryAfterSeconds !== null ? (
                  <div className="fm-tabular text-[11px] text-rose-300">
                    Rate limit active — retry in {auth.retryAfterSeconds}s.
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="fm-auth-username"
                className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300"
              >
                Username
              </label>
              <input
                id="fm-auth-username"
                type="text"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="e.g. gaffer"
                className="w-full rounded-md border border-[#293750] bg-[#0b0f17] px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="fm-auth-password"
                className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300"
              >
                Password
              </label>
              <input
                id="fm-auth-password"
                type="password"
                autoComplete={isSetup ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={isSetup ? 'At least 8 characters' : 'Enter password'}
                className="w-full rounded-md border border-[#293750] bg-[#0b0f17] px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="h-4 w-4 rounded border-[#32425e] bg-[#0b0f17] accent-emerald-500"
              />
              <span>Remember this device (30 days)</span>
            </label>

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors"
            >
              <ShieldCheck className="h-4 w-4" />
              <span>
                {submitting
                  ? isSetup
                    ? 'Creating Account...'
                    : 'Signing In...'
                  : isSetup
                    ? 'Create Account'
                    : 'Sign In'}
              </span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
