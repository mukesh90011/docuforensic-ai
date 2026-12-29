const API_BASE = '/api/saas';

export function getToken() {
  return localStorage.getItem('df_saas_token') || '';
}

export function setToken(t) {
  if (t) localStorage.setItem('df_saas_token', t);
  else localStorage.removeItem('df_saas_token');
}

export async function apiFetch(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  const token = getToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (!(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export async function verifyExternalGovId(idType, idValue) {
  const res = await fetch('/api/verify/gov-id-checksum', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idType, idValue })
  });
  return res.json();
}

export async function verifyIfsc(code) {
  const res = await fetch(`/api/verify/ifsc/${encodeURIComponent(code)}`);
  return res.json();
}

export async function verifyPincode(pin) {
  const res = await fetch(`/api/verify/pincode/${encodeURIComponent(pin)}`);
  return res.json();
}
