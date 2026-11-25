// Fetch wrapper that attaches the player token and surfaces server messages.

const API_BASE_URL = '/api';

const TOKEN_KEY = 'mm.token';

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function apiFetch(endpoint: string, options: RequestInit = {}) {
  const token = sessionStorage.getItem('mm.session-token') ?? localStorage.getItem(TOKEN_KEY);

  const response = await fetch(`${API_BASE_URL}${endpoint}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });

  const body = await response.json().catch(() => null);

  if (!response.ok) {
    // Prefer the server's message — validation errors are written for players.
    throw new ApiError(body?.message ?? `Request failed (${response.status})`, response.status);
  }

  return body;
}

/** A file from the server (e.g. a ZIP), with the name the server suggests. */
export async function apiDownload(endpoint: string): Promise<{ blob: Blob; fileName: string | null }> {
  const token = sessionStorage.getItem('mm.session-token') ?? localStorage.getItem(TOKEN_KEY);
  const response = await fetch(`${API_BASE_URL}${endpoint}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ApiError(body?.message ?? `Request failed (${response.status})`, response.status);
  }
  const disposition = response.headers.get('content-disposition') ?? '';
  const fileName = /filename="([^"]+)"/.exec(disposition)?.[1] ?? null;
  return { blob: await response.blob(), fileName };
}
