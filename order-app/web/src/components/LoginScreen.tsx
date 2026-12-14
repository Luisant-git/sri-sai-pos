import React, { useState } from 'react';
import {
  Lock,
  User,
  Server,
  Eye,
  EyeOff,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Wifi,
} from 'lucide-react';
import {
  apiRequest,
  getApiUrl,
  setApiUrl,
  saveSession,
  hasOrderAppPerm,
  toFriendlyErrorMessage,
} from '../api';

interface LoginScreenProps {
  sessionMessage?: string;
  onLoginSuccess: (user: any) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  sessionMessage = '',
  onLoginSuccess,
}) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [serverUrl, setServerUrl] = useState(getApiUrl());
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [connStatus, setConnStatus] = useState<{ ok: boolean; msg: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleTestConnection = async () => {
    const cleanUrl = (serverUrl || '').trim().replace(/\/+$/, '');
    if (!cleanUrl) {
      setConnStatus({ ok: false, msg: 'Enter a valid server URL.' });
      return;
    }
    setApiUrl(cleanUrl);
    setServerUrl(cleanUrl);
    setTestingConn(true);
    setConnStatus(null);
    try {
      const res = await fetch(`${cleanUrl}/`, { method: 'GET' });
      if (res.ok) {
        setConnStatus({ ok: true, msg: 'Connected to backend server!' });
      } else {
        setConnStatus({ ok: false, msg: `Server responded with status ${res.status}` });
      }
    } catch {
      setConnStatus({ ok: false, msg: `Cannot reach ${cleanUrl}. Check backend or network.` });
    } finally {
      setTestingConn(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!username.trim() || !password) {
      setError('Please enter both username and password.');
      return;
    }

    setLoading(true);
    try {
      setApiUrl(serverUrl);
      const res = await apiRequest<{ access_token: string; user: any }>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: username.trim(), password }),
      });

      if (!res?.access_token) {
        throw new Error('Invalid response from server. Please check Server Settings.');
      }

      if (!hasOrderAppPerm(res.user, 'order_app_access')) {
        const roleLabel = res.user?.role?.name || 'Assigned Role';
        throw new Error(
          `Access Denied: Role "${roleLabel}" does not have permission for the Order Taking App. Ask Admin to enable "Order Taking App Login & Entry" in Menu Permissions.`,
        );
      }

      saveSession(res.access_token, res.user);
      onLoginSuccess(res.user);
    } catch (err: any) {
      setError(toFriendlyErrorMessage(err?.message || '', undefined, '/auth/login'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-[100dvh] w-full overflow-y-auto bg-gradient-to-b from-[#1B2358] via-[#222D6F] to-[#131942] flex flex-col justify-between px-4 py-6 sm:p-6 text-white">
      <div className="flex-1 flex flex-col items-center justify-center w-full max-w-[380px] mx-auto my-auto">
        {/* Brand Logo Header (Transparent Background) */}
        <div className="w-full text-center mb-6 flex flex-col items-center justify-center">
          <div className="w-14 h-14 bg-white rounded-2xl flex items-center justify-center shadow-2xl transform -rotate-6 mb-3">
            <span className="text-[#2563EB] font-extrabold text-[26px] tracking-tighter leading-none">
              P<span className="text-amber-500">O</span>S
            </span>
          </div>
          <h1 className="text-2xl font-extrabold tracking-wider text-white drop-shadow-md leading-tight">
            SUITE 360
          </h1>
          <p className="text-indigo-200/90 text-[11px] font-bold uppercase tracking-[0.2em] mt-1">
            Mobile Order Taking
          </p>
        </div>

        {/* Neat Responsive Login Card */}
        <form
          onSubmit={handleSubmit}
          className="w-full bg-white text-slate-900 rounded-3xl p-5 sm:p-6 shadow-2xl border border-white/10 space-y-4"
        >
          <div className="text-center sm:text-left">
            <h2 className="text-lg font-extrabold text-[#1B2358] leading-tight">Sign In</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Login with your ERP account to sync orders
            </p>
          </div>

          {(error || sessionMessage) && (
            <div className="bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold px-3.5 py-2.5 rounded-xl leading-snug">
              {error || sessionMessage}
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-700 block">Username</label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Enter username"
                autoCapitalize="none"
                autoCorrect="off"
                autoComplete="username"
                className="w-full pl-10 pr-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1B2358]/15 focus:border-[#1B2358] focus:bg-white transition-all"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-slate-700 block">Password</label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type={showPass ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                autoComplete="current-password"
                className="w-full pl-10 pr-11 py-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1B2358]/15 focus:border-[#1B2358] focus:bg-white transition-all"
              />
              <button
                type="button"
                onClick={() => setShowPass(!showPass)}
                aria-label={showPass ? 'Hide password' : 'Show password'}
                className="p-2 text-slate-400 hover:text-slate-600 absolute right-1.5 top-1/2 -translate-y-1/2"
              >
                {showPass ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          {/* Minimal Server Settings: Single URL input + Test */}
          <div className="pt-0.5">
            <button
              type="button"
              onClick={() => setShowServerConfig(!showServerConfig)}
              className="flex items-center gap-1.5 text-[11px] font-bold text-indigo-700 hover:text-indigo-900"
            >
              <Server size={13} />
              <span>Server Settings</span>
              {showServerConfig ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            </button>

            {showServerConfig && (
              <div className="mt-2 space-y-2">
                <div className="flex gap-1.5">
                  <input
                    type="url"
                    value={serverUrl}
                    onChange={(e) => {
                      const val = e.target.value;
                      setServerUrl(val);
                      setApiUrl(val);
                      setConnStatus(null);
                    }}
                    placeholder="https://srisai-pos.api.luisant.tech"
                    className="flex-1 min-w-0 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-700 focus:outline-none focus:border-[#1B2358] focus:bg-white"
                  />
                  <button
                    type="button"
                    disabled={testingConn}
                    onClick={handleTestConnection}
                    className="px-3 py-2 bg-indigo-50 hover:bg-indigo-100 text-[#1B2358] border border-indigo-200 rounded-xl text-xs font-bold flex items-center gap-1 shrink-0"
                  >
                    <Wifi size={13} />
                    <span>{testingConn ? '...' : 'Test'}</span>
                  </button>
                </div>

                {connStatus && (
                  <div
                    className={`text-[10px] font-bold px-2.5 py-1.5 rounded-lg ${
                      connStatus.ok
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-rose-50 text-rose-700 border border-rose-200'
                    }`}
                  >
                    {connStatus.msg}
                  </div>
                )}
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-[#1B2358] hover:bg-[#242F75] active:scale-[0.99] disabled:opacity-60 text-white py-3.5 rounded-xl font-bold text-sm flex items-center justify-center gap-2 shadow-lg shadow-indigo-950/25 transition-all"
          >
            {loading ? (
              <span>Signing In...</span>
            ) : (
              <>
                <span>Login to Order App</span>
                <ArrowRight size={17} />
              </>
            )}
          </button>
        </form>
      </div>

      <div className="text-center text-[10px] text-indigo-200/75 pt-5 pb-safe tracking-wide">
        Powered by <span className="font-bold text-indigo-100">Luisant Software Solutions</span>
      </div>
    </div>
  );
};
