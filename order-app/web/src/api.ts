export const DEFAULT_API_URL =
  (import.meta as any).env?.VITE_API_URL || 'https://srisai-pos.api.luisant.tech';

const API_URL_KEY = 'srisai_order_api_url';
const TOKEN_KEY = 'srisai_order_token';
const USER_KEY = 'srisai_order_user';
const LEGACY_API_URLS = new Set([
  'http://localhost:3000',
  'https://mrswhite-pos.api.luisant.tech',
]);

export function getApiUrl(): string {
  const saved = localStorage.getItem(API_URL_KEY);
  const cleanSaved = saved ? saved.trim().replace(/\/+$/, '') : '';
  if (!cleanSaved || LEGACY_API_URLS.has(cleanSaved)) {
    return DEFAULT_API_URL.replace(/\/+$/, '');
  }
  return cleanSaved;
}

export function setApiUrl(url: string) {
  const clean = (url || DEFAULT_API_URL).trim().replace(/\/+$/, '');
  localStorage.setItem(API_URL_KEY, clean || DEFAULT_API_URL);
}

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function getSavedUser(): any | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveSession(token: string, user: any) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user || {}));
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export function hasOrderAppPerm(user: any, perm: string): boolean {
  if (!user) return false;
  const perms: string[] = Array.isArray(user?.role?.permissions) ? user.role.permissions : [];
  if (user?.roleId === -1 || perms.includes('ALL')) return true;
  if (perms.length === 0 && !user?.roleId) return true;
  return perms.includes(perm);
}

export function toFriendlyErrorMessage(
  rawMsg: string,
  status?: number,
  path?: string,
): string {
  const msg = String(rawMsg || '').trim();
  const lower = msg.toLowerCase();

  if (path === '/auth/login' && (status === 401 || lower === 'unauthorized')) {
    return 'Incorrect username or password, or account does not exist on this server. Check your details or Server Settings.';
  }
  if (status === 401 || lower === 'unauthorized' || msg === 'SESSION_EXPIRED') {
    return 'Your login session expired. Please sign in again.';
  }
  if (status === 403 || lower.includes('forbidden')) {
    return 'Access Denied: You do not have permission for this action. Ask your Admin to update Menu Permissions.';
  }
  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('network request failed') ||
    lower.includes('load failed')
  ) {
    return 'Cannot connect to server. Please check your internet connection or Server Settings.';
  }
  if (status === 404 && lower.includes('cannot ')) {
    return 'This feature is not updated on the server yet. Please contact your Admin.';
  }
  if (status && status >= 500 && (!msg || lower === 'internal server error')) {
    return 'Server error occurred while processing your request. Please try again.';
  }
  return msg || 'Something went wrong. Please try again.';
}

export async function apiRequest<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const baseUrl = getApiUrl();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  let res: Response;
  try {
    res = await fetch(`${baseUrl}${path}`, {
      ...options,
      headers,
    });
  } catch (err: any) {
    throw new Error(toFriendlyErrorMessage(err?.message || 'Failed to fetch', undefined, path));
  }

  if (res.status === 401 && path !== '/auth/login') {
    clearSession();
    throw new Error('SESSION_EXPIRED');
  }

  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }

  if (!res.ok) {
    const rawMsg =
      (data && (Array.isArray(data.message) ? data.message.join(', ') : data.message)) ||
      `Request failed (${res.status})`;
    throw new Error(toFriendlyErrorMessage(rawMsg, res.status, path));
  }

  return data as T;
}

