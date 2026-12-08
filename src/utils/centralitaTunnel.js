// ngrok's free tunnel returns an HTML warning for browser GET requests.
export function usesCentralitaTunnel(requestUrl, centralitaUrl) {
  if (!centralitaUrl) return false;
  try {
    const api = new URL(centralitaUrl, window.location.href);
    const target = new URL(requestUrl, window.location.href);
    return api.protocol === 'https:' && target.origin === api.origin &&
      /\.ngrok-free\.(app|dev)$/.test(api.hostname);
  } catch {
    return false;
  }
}
