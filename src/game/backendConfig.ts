/**
 * Shared backend URL resolution for split frontend/backend deployments
 * (e.g. Vercel frontend + Railway backend).
 *
 * - On Google AI Studio or local full-stack dev (`VITE_MULTIPLAYER_URL` empty),
 *   all helpers return same-origin relative URLs unchanged.
 * - On Vercel (`VITE_MULTIPLAYER_URL=https://...railway.app`), Mixamo API calls
 *   and `/assets/mixamo/*` asset URLs automatically route to the backend server.
 */

function normalizeOrigin(raw: string | undefined): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.origin;
  } catch {
    return '';
  }
}

const BACKEND_ORIGIN = normalizeOrigin(import.meta.env.VITE_MULTIPLAYER_URL as string | undefined);

export function getBackendBaseUrl(): string {
  return BACKEND_ORIGIN;
}

export function resolveBackendApiUrl(apiPath: string): string {
  if (!apiPath) return apiPath;
  if (/^https?:\/\//i.test(apiPath)) return apiPath;
  const normalizedPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  return BACKEND_ORIGIN ? `${BACKEND_ORIGIN}${normalizedPath}` : normalizedPath;
}

export function resolveMixamoAssetUrl(assetUrl: string): string {
  if (!assetUrl) return assetUrl;
  if (/^https?:\/\//i.test(assetUrl)) return assetUrl;
  const normalizedPath = assetUrl.startsWith('/') ? assetUrl : `/${assetUrl}`;
  if (!BACKEND_ORIGIN) return normalizedPath;
  // Route Mixamo models, animations, textures, and manifest to the backend host
  if (normalizedPath.startsWith('/assets/mixamo/')) {
    return `${BACKEND_ORIGIN}${normalizedPath}`;
  }
  return normalizedPath;
}
