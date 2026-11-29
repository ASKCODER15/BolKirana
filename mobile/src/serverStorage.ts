import { Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';

const STORAGE_KEY = 'bolkirana_api_url';
const CONFIG_FILENAME = 'bolkirana-server-config.json';

/**
 * Normalizes a user-provided backend URL (trims whitespace and trailing slashes).
 * Returns '' if blank or invalid. Only http:// and https:// schemes are accepted.
 */
export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (!/^https?:\/\/.+/i.test(trimmed)) return '';
  return trimmed;
}

function getNativeConfigFile(): File | null {
  try {
    return new File(Paths.document, CONFIG_FILENAME);
  } catch {
    return null;
  }
}

/**
 * Loads the persisted backend URL chosen by the user, or null if not yet customized.
 * Never alters or resets a stored URL silently.
 */
export function loadSavedServerUrl(): string | null {
  try {
    if (Platform.OS === 'web') {
      const val = typeof window !== 'undefined' ? window.localStorage?.getItem(STORAGE_KEY) : null;
      const clean = val ? normalizeServerUrl(val) : '';
      return clean || null;
    }
    const file = getNativeConfigFile();
    if (!file || !file.exists) return null;
    const raw = file.textSync();
    const parsed = JSON.parse(raw) as { apiUrl?: unknown };
    if (typeof parsed?.apiUrl === 'string') {
      const clean = normalizeServerUrl(parsed.apiUrl);
      return clean || null;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Persists the user's backend URL across cold app restarts.
 */
export function saveServerUrl(url: string): void {
  const clean = normalizeServerUrl(url);
  if (!clean) return;
  try {
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined') {
        window.localStorage?.setItem(STORAGE_KEY, clean);
      }
      return;
    }
    const file = getNativeConfigFile();
    if (!file) return;
    if (!file.exists) {
      file.create({ intermediates: true, overwrite: true });
    }
    file.write(JSON.stringify({ apiUrl: clean }));
  } catch {
    // Preserve UI flow if filesystem write is restricted
  }
}

/**
 * Clears any legacy Express LAN URL saved by older installs (e.g. v1.0.1)
 * so Firebase builds never retain or surface a local 192.168.x.x address.
 */
export function clearSavedServerUrl(): void {
  try {
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined') {
        window.localStorage?.removeItem(STORAGE_KEY);
      }
      return;
    }
    const file = getNativeConfigFile();
    if (file && file.exists) {
      file.delete();
    }
  } catch {
    // non-fatal
  }
}
