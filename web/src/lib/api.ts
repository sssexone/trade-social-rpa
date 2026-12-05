export interface UserInfo {
  id: number;
  username: string;
  display_name: string;
  role: 'admin' | 'agent';
  status: 'active' | 'disabled';
}

const TOKEN_KEY = 'rpa_auth_token';

export function getToken(): string {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function setToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken(): void {
  localStorage.removeItem(TOKEN_KEY);
}

export async function apiFetch<T = unknown>(url: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `请求失败 (${res.status})`);
  }
  return data as T;
}

export function createWSConnection(onEvent: (event: string, payload: unknown) => void): WebSocket | null {
  const token = getToken();
  if (!token) return null;
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(`${proto}//${window.location.host}/ws?token=${encodeURIComponent(token)}`);
  ws.onmessage = (e) => {
    try {
      const msg = JSON.parse(e.data) as { event: string; payload: unknown };
      onEvent(msg.event, msg.payload);
    } catch {
      // ignore
    }
  };
  return ws;
}
