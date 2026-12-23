import type { FxRatesSnapshot } from '../src/types/finance.js';

export const STATIC_FALLBACK_FX_RATES: Readonly<Record<string, number>> = {
  EUR: 1,
  USD: 1.08,
  GBP: 0.85,
  CHF: 0.94,
  JPY: 164,
  CAD: 1.48,
  AUD: 1.65,
  PLN: 4.3,
  SEK: 11.4,
  INR: 90.5,
  UAH: 44.5,
  TRY: 37.0,
  BRL: 6.2,
  KRW: 1490,
};

const FRANKFURTER_LATEST_EUR_URL = 'https://api.frankfurter.app/latest?from=EUR';
const DEFAULT_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const DEFAULT_TIMEOUT_MS = 4_000;
const FAILURE_RETRY_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes
const ISO_CODE_PATTERN = /^[A-Z]{3}$/;

export interface FxServiceOptions {
  fetchImpl?: typeof fetch;
  ttlMs?: number;
  timeoutMs?: number;
}

export interface FxService {
  getRates(): Promise<FxRatesSnapshot>;
}

export function createFxService(options: FxServiceOptions = {}): FxService {
  const fetchImpl: typeof fetch = options.fetchImpl ?? globalThis.fetch;
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  let cachedSnapshot: FxRatesSnapshot | null = null;
  let cacheExpiresAt = 0;
  let lastLiveSnapshot: FxRatesSnapshot | null = null;
  let inFlight: Promise<FxRatesSnapshot> | null = null;

  async function fetchLiveSnapshot(): Promise<FxRatesSnapshot> {
    try {
      const resp = await fetchImpl(FRANKFURTER_LATEST_EUR_URL, {
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!resp.ok) {
        throw new Error(`FX upstream returned HTTP ${resp.status}`);
      }

      const raw: unknown = await resp.json();
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error('FX upstream returned invalid JSON root');
      }

      const ratesObj = (raw as { rates?: unknown }).rates;
      if (!ratesObj || typeof ratesObj !== 'object' || Array.isArray(ratesObj)) {
        throw new Error('FX upstream response missing rates object');
      }

      const liveRates: Record<string, number> = {};
      for (const [code, val] of Object.entries(ratesObj as Record<string, unknown>)) {
        if (ISO_CODE_PATTERN.test(code) && typeof val === 'number' && Number.isFinite(val) && val > 0) {
          liveRates[code] = val;
        }
      }

      if (Object.keys(liveRates).length === 0) {
        throw new Error('FX upstream response contained no valid rates');
      }

      const snapshot: FxRatesSnapshot = {
        base: 'EUR',
        rates: {
          ...STATIC_FALLBACK_FX_RATES,
          ...liveRates,
          EUR: 1,
        },
        updatedAt: new Date().toISOString(),
        source: 'live',
      };

      lastLiveSnapshot = snapshot;
      cachedSnapshot = snapshot;
      cacheExpiresAt = Date.now() + ttlMs;
      return snapshot;
    } catch {
      const fallback: FxRatesSnapshot = lastLiveSnapshot ?? {
        base: 'EUR',
        rates: { ...STATIC_FALLBACK_FX_RATES },
        updatedAt: new Date().toISOString(),
        source: 'fallback',
      };
      cachedSnapshot = fallback;
      cacheExpiresAt = Date.now() + FAILURE_RETRY_COOLDOWN_MS;
      return fallback;
    }
  }

  return {
    async getRates(): Promise<FxRatesSnapshot> {
      if (cachedSnapshot && Date.now() < cacheExpiresAt) {
        return cachedSnapshot;
      }
      if (inFlight) {
        return inFlight;
      }

      inFlight = fetchLiveSnapshot().finally(() => {
        inFlight = null;
      });
      return inFlight;
    },
  };
}
