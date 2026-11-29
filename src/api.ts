import type { UserRole } from './types';

export function formatPaise(paise: number): string {
  const inr = Math.round(paise) / 100;
  return Number.isInteger(inr)
    ? `₹${inr.toLocaleString('en-IN')}`
    : `₹${inr.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatLocalTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString('en-IN', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { role?: UserRole } = {}
): Promise<T> {
  const { role, headers, ...rest } = options;
  const res = await fetch(path, {
    ...rest,
    headers: {
      'Content-Type': 'application/json',
      ...(role ? { 'x-demo-role': role } : {}),
      ...(headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export function isSpeechRecognitionSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    (window as unknown as Record<string, unknown>).SpeechRecognition ||
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition
  );
}

export function startBrowserSpeech(
  langCode: string,
  onTranscript: (text: string, isFinal: boolean) => void,
  onEnd: () => void,
  onError: (msg: string) => void
): () => void {
  const win = window as unknown as Record<string, new () => {
    lang: string;
    interimResults: boolean;
    continuous: boolean;
    onresult: (ev: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void;
    onerror: (ev: { error: string }) => void;
    onend: () => void;
    start: () => void;
    stop: () => void;
  }>;
  const SpeechCtor = win.SpeechRecognition || win.webkitSpeechRecognition;
  if (!SpeechCtor) {
    onError('Browser voice capture is unavailable here. Use the text box or quick phrases below.');
    onEnd();
    return () => {};
  }

  const rec = new SpeechCtor();
  rec.lang = langCode;
  rec.interimResults = true;
  rec.continuous = false;

  rec.onresult = (ev) => {
    let text = '';
    let isFinal = false;
    for (let i = 0; i < ev.results.length; i += 1) {
      text += ev.results[i][0].transcript;
      if (ev.results[i].isFinal) isFinal = true;
    }
    onTranscript(text.trim(), isFinal);
  };

  rec.onerror = (ev) => {
    onError(`Microphone notice: ${ev.error}. You can type your order below.`);
    onEnd();
  };

  rec.onend = onEnd;
  rec.start();
  return () => {
    try {
      rec.stop();
    } catch {
      // ignore
    }
  };
}

export function speakText(text: string, lang: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    const upper = lang.toUpperCase();
    utter.lang = upper.includes('MARATHI') || upper === 'MR-IN'
      ? 'mr-IN'
      : upper.includes('HINDI') || upper === 'HI-IN'
        ? 'hi-IN'
        : upper.includes('TAMIL') || upper === 'TA-IN'
          ? 'ta-IN'
          : upper.includes('TELUGU') || upper === 'TE-IN'
            ? 'te-IN'
            : upper.includes('KANNADA') || upper === 'KN-IN'
              ? 'kn-IN'
              : upper.includes('MALAYALAM') || upper === 'ML-IN'
                ? 'ml-IN'
                : 'en-IN';
    window.speechSynthesis.speak(utter);
  } catch {
    // optional TTS
  }
}
