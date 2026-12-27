export async function api(path, { method = 'GET', json, form, blob } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: json ? { 'Content-Type': 'application/json' } : undefined,
      body: json ? JSON.stringify(json) : form,
    });
  } catch {
    throw new Error('The tool is not running or you are offline.');
  }
  if (res.ok) return blob ? res.blob() : res.json();
  if (res.status === 401 && path !== '/login' && path !== '/signup') window.dispatchEvent(new Event('signed-out'));
  throw new Error((await res.json().catch(() => ({}))).error || 'Something went wrong. Please try again.');
}

export const money = (n) => `$${n.toFixed(n < 1 ? 3 : 2)}`;
export const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// How long until photos are deleted, in words.
export function timeLeft(createdAt, keepHours) {
  const hours = (new Date(createdAt).getTime() + keepHours * 3600_000 - Date.now()) / 3600_000;
  return hours < 1 ? 'less than an hour' : count(Math.floor(hours), 'hour');
}
