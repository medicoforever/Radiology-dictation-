import { AVAILABLE_MODELS, getModelDisplayLabel, getOptimalTemperature } from '../constants';
import { getApiKeyTierMode, maskApiKey } from './apiKeyService';
import { safeLocalStorage } from './storageService';

export const UPI_GATEWAY_CONFIG_KEY = 'raddoc_upi_gateway_config_v1';
export const UPI_GATEWAY_UPDATED_EVENT = 'raddoc_upi_gateway_updated';
export const UPI_GATEWAY_MAX_INLINE_BYTES = Math.floor(14.5 * 1024 * 1024);

export type UpiGatewayProviderId = 'openrouter';

export type UpiGatewayInputAudioFormat = 'ogg' | 'wav' | 'mp3' | 'webm' | 'aac' | 'flac' | 'm4a';

export interface UpiGatewayPreset {
  id: UpiGatewayProviderId;
  displayName: string;
  baseUrl: string;
  docsUrl: string;
  corsVerifiedOrigin: string;
  minTopUpSummary: string;
  pricingOverheadNote: string;
  privacyRetentionNote: string;
  supportsBrowserAudio: boolean;
  audioLimitationReason: string;
  corsWarning?: string;
  supportedModels: Partial<Record<string, string>>;
}

export interface UpiGatewayConfig {
  providerId: UpiGatewayProviderId;
  baseUrl: string;
  apiKey: string;
  customDisplayName?: string;
  customModelMap?: Partial<Record<string, string>>;
  updatedAt?: number;
}

export interface UpiGatewayConnectionTestResult {
  ok: boolean;
  providerId: UpiGatewayProviderId;
  baseUrl: string;
  status?: number;
  latencyMs?: number;
  corsBlocked?: boolean;
  authFailed?: boolean;
  balanceLow?: boolean;
  totalGatewayModels?: number;
  matchedAppModels: string[];
  missingExpectedModels: string[];
  audioSupported: boolean;
  message: string;
  warnings: string[];
}

export type UpiGatewayChatContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }
  | { type: 'input_audio'; input_audio: { data: string; format: string } };

export interface UpiGatewayChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | UpiGatewayChatContentPart[];
}

export interface UpiGatewayCompletionRequest {
  model: string;
  messages?: UpiGatewayChatMessage[];
  parts?: any[];
  prompt?: string;
  systemInstruction?: string;
  temperature?: number;
  maxTokens?: number;
  responseMimeType?: string;
  responseSchema?: any;
  abortSignal?: AbortSignal;
  configOverride?: Partial<UpiGatewayConfig>;
}

export interface UpiGatewayCompletionResult {
  text: string;
  gatewayModel: string;
  appModel: string;
  providerId: UpiGatewayProviderId;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
}

export class UpiGatewayError extends Error {
  status?: number;
  isNonRetryable?: boolean;
  plainEnglishMessage: string;
  providerId?: UpiGatewayProviderId;

  constructor(
    plainEnglishMessage: string,
    opts?: { status?: number; isNonRetryable?: boolean; providerId?: UpiGatewayProviderId }
  ) {
    super(plainEnglishMessage);
    this.name = 'UpiGatewayError';
    this.plainEnglishMessage = plainEnglishMessage;
    this.status = opts?.status;
    this.isNonRetryable = opts?.isNonRetryable;
    this.providerId = opts?.providerId;
  }
}

/**
 * Preset strictly limited to OpenRouter (funded via upi.rozo.ai), verified for direct
 * browser access and Gemini voice audio support.
 */
export const UPI_GATEWAY_PRESETS: Record<UpiGatewayProviderId, UpiGatewayPreset> = {
  openrouter: {
    id: 'openrouter',
    displayName: 'OpenRouter (UPI)',
    baseUrl: 'https://openrouter.ai/api/v1',
    docsUrl: 'https://openrouter.ai',
    corsVerifiedOrigin: 'Access-Control-Allow-Origin: *',
    minTopUpSummary:
      'Pay via upi.rozo.ai UPI checkout (~11.3% combined bridge + OpenRouter top-up fee; non-refundable top-up)',
    pricingOverheadNote:
      '~11.3% combined UPI top-up fee, +10% markup on 3.8 Flash, no 50% Flex/Batch discounts, and 14.5 MB max audio per dictation (keep Silence Trim ON!).',
    privacyRetentionNote:
      'Standard OpenRouter routing; zero-retention depends on OpenRouter Privacy settings and upstream providers. Always omit patient identifiers.',
    supportsBrowserAudio: true,
    audioLimitationReason:
      'OpenRouter (UPI) supports voice dictation up to 14.5 MB per recording on 6/7 models (excludes Robotics ER-2 Preview, PDF/video uploads, and Google 50% Flex/Batch). Keep Silence Trim ON for longer cases.',
    supportedModels: {
      'gemini-4-hydrogen': 'google/gemini-4-hydrogen',
      'gemini-helium': 'google/gemini-helium',
      'gemini-3.8-flash': 'google/gemini-3.8-flash',
      'gemini-3.6-flash': 'google/gemini-3.6-flash',
      'gemini-3-flash-preview': 'google/gemini-3-flash-preview',
      'gemini-3.5-flash': 'google/gemini-3.5-flash',
      'gemini-3.5-flash-lite': 'google/gemini-3.5-flash-lite',
    },
  },
};

const VALID_PROVIDER_IDS = new Set<UpiGatewayProviderId>(['openrouter']);

function dispatchUpiGatewayUpdated(): void {
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent(UPI_GATEWAY_UPDATED_EVENT));
    }
  } catch {
    // Non-browser environment guard
  }
}

function normalizeProviderId(raw?: string): UpiGatewayProviderId {
  if (raw && VALID_PROVIDER_IDS.has(raw as UpiGatewayProviderId)) {
    return raw as UpiGatewayProviderId;
  }
  return 'openrouter';
}

function normalizeBaseUrl(rawUrl: string | undefined, providerId: UpiGatewayProviderId): string {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  return trimmed || UPI_GATEWAY_PRESETS[providerId].baseUrl;
}

export function getUpiGatewayPresetList(): UpiGatewayPreset[] {
  return [UPI_GATEWAY_PRESETS.openrouter];
}

export function getUpiGatewayConfig(): UpiGatewayConfig {
  const raw = safeLocalStorage.getItem<Partial<UpiGatewayConfig> | null>(UPI_GATEWAY_CONFIG_KEY, null);
  const providerId = normalizeProviderId(raw?.providerId);
  const preset = UPI_GATEWAY_PRESETS[providerId];
  const isStoredOpenRouter = raw?.providerId === 'openrouter';
  return {
    providerId,
    baseUrl: isStoredOpenRouter ? normalizeBaseUrl(raw?.baseUrl, providerId) : preset.baseUrl,
    apiKey: isStoredOpenRouter && typeof raw?.apiKey === 'string' ? raw.apiKey.trim() : '',
    customDisplayName:
      isStoredOpenRouter && typeof raw?.customDisplayName === 'string'
        ? raw.customDisplayName.trim() || undefined
        : undefined,
    customModelMap:
      isStoredOpenRouter &&
      raw?.customModelMap &&
      typeof raw.customModelMap === 'object' &&
      !Array.isArray(raw.customModelMap)
        ? { ...raw.customModelMap }
        : undefined,
    updatedAt: isStoredOpenRouter && typeof raw?.updatedAt === 'number' ? raw.updatedAt : undefined,
  };
}

export function saveUpiGatewayConfig(update: Partial<UpiGatewayConfig>): UpiGatewayConfig {
  const prev = getUpiGatewayConfig();
  const providerId = normalizeProviderId(update.providerId ?? prev.providerId);
  const preset = UPI_GATEWAY_PRESETS[providerId];
  const nextBaseUrl =
    update.baseUrl !== undefined
      ? normalizeBaseUrl(update.baseUrl, providerId)
      : normalizeBaseUrl(prev.baseUrl, providerId) || preset.baseUrl;

  const next: UpiGatewayConfig = {
    providerId,
    baseUrl: nextBaseUrl,
    apiKey: typeof update.apiKey === 'string' ? update.apiKey.trim() : prev.apiKey,
    customDisplayName:
      update.customDisplayName !== undefined
        ? update.customDisplayName.trim() || undefined
        : prev.customDisplayName,
    customModelMap: update.customModelMap !== undefined ? update.customModelMap : prev.customModelMap,
    updatedAt: Date.now(),
  };

  safeLocalStorage.setItem(UPI_GATEWAY_CONFIG_KEY, next);
  dispatchUpiGatewayUpdated();
  return next;
}

export function clearUpiGatewayConfig(): void {
  safeLocalStorage.removeItem(UPI_GATEWAY_CONFIG_KEY);
  dispatchUpiGatewayUpdated();
}

export function hasUpiGatewayKey(config: UpiGatewayConfig = getUpiGatewayConfig()): boolean {
  return Boolean(
    config.apiKey &&
      config.apiKey.trim().length >= 8 &&
      config.baseUrl &&
      /^https?:\/\//i.test(config.baseUrl.trim())
  );
}

export function getMaskedUpiGatewayKey(config: UpiGatewayConfig = getUpiGatewayConfig()): string {
  return maskApiKey(config.apiKey || '');
}

export function isUpiGatewayActive(): boolean {
  return getApiKeyTierMode() === 'upi_gateway';
}

export function isUpiGatewayConfiguredAndActive(): boolean {
  return isUpiGatewayActive() && hasUpiGatewayKey();
}

function cleanModelId(model: string): string {
  return (model || '').replace(/^models\//, '').trim();
}

export function resolveUpiGatewayModelId(
  model: string,
  config: UpiGatewayConfig = getUpiGatewayConfig()
): string | null {
  const clean = cleanModelId(model);
  if (!clean) return null;
  const preset = UPI_GATEWAY_PRESETS[config.providerId];
  const override = config.customModelMap?.[clean];
  if (typeof override === 'string' && override.trim()) {
    return override.trim();
  }
  const mapped = preset.supportedModels[clean];
  return mapped || null;
}

export function isUpiGatewayModelSupported(
  model: string,
  config: UpiGatewayConfig = getUpiGatewayConfig()
): boolean {
  return resolveUpiGatewayModelId(model, config) !== null;
}

export function getUpiGatewaySupportedModels(config: UpiGatewayConfig = getUpiGatewayConfig()): string[] {
  return AVAILABLE_MODELS.map((m) => m.value).filter((id) => isUpiGatewayModelSupported(id, config));
}

export function getUpiGatewayUnsupportedModelReason(
  model: string,
  config: UpiGatewayConfig = getUpiGatewayConfig()
): string | null {
  if (isUpiGatewayModelSupported(model, config)) return null;
  const clean = cleanModelId(model);
  const label = getModelDisplayLabel(clean);
  if (clean === 'gemini-4-live') {
    return 'Gemini 4 Live uses the stateful Gemini Live WebSocket API and is only available in Free Mode (₹0) or Paid Google Key mode — switch to Gemini 4 Hydrogen or Gemini 3.8 Flash for OpenRouter (UPI).';
  }
  const supportedList = getUpiGatewaySupportedModels(config)
    .map((m) => getModelDisplayLabel(m))
    .join(', ');
  return `${label} is not available on OpenRouter (UPI). Choose a supported model (${supportedList}) or switch to Free Mode (₹0) / Paid Google Key in Billing & API Keys.`;
}

export type RozoCoinbaseUrlConversionResult =
  | { ok: true; url: string; sessionId: string; convertedFromQr: boolean }
  | { ok: false; error: string };

/**
 * Converts a Coinbase Base Pay QR deeplink (`https://wallet.coinbase.com/base-pay?paymentSessionId=paymentSession_...`)
 * or raw `paymentSession_...` ID into the hosted `https://payments.coinbase.com/payment-sessions/...` URL expected by upi.rozo.ai.
 */
export function normalizeRozoCoinbasePaymentUrl(rawInput: string): RozoCoinbaseUrlConversionResult {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) {
    return {
      ok: false,
      error: 'Paste the Coinbase link (payments.coinbase.com/... or wallet.coinbase.com/base-pay?paymentSessionId=...) first.',
    };
  }

  const sessionMatch = trimmed.match(/paymentSession_[a-zA-Z0-9_-]+/);
  if (/^paymentSession_[a-zA-Z0-9_-]+$/i.test(trimmed)) {
    return {
      ok: true,
      url: `https://payments.coinbase.com/payment-sessions/${trimmed}`,
      sessionId: trimmed,
      convertedFromQr: true,
    };
  }

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (host === 'payments.coinbase.com') {
      const id = parsed.pathname.match(/paymentSession_[a-zA-Z0-9_-]+/)?.[0] || '';
      if (!id) {
        return {
          ok: true,
          url: parsed.toString(),
          sessionId: '',
          convertedFromQr: false,
        };
      }
      return {
        ok: true,
        url: `https://payments.coinbase.com/payment-sessions/${id}`,
        sessionId: id,
        convertedFromQr: false,
      };
    }

    const querySessionId = parsed.searchParams.get('paymentSessionId')?.trim() || '';
    if (querySessionId && /^paymentSession_[a-zA-Z0-9_-]+$/i.test(querySessionId)) {
      return {
        ok: true,
        url: `https://payments.coinbase.com/payment-sessions/${querySessionId}`,
        sessionId: querySessionId,
        convertedFromQr: true,
      };
    }
  } catch {
    // Non-URL input falls through to regex extraction below
  }

  if (sessionMatch?.[0]) {
    return {
      ok: true,
      url: `https://payments.coinbase.com/payment-sessions/${sessionMatch[0]}`,
      sessionId: sessionMatch[0],
      convertedFromQr: true,
    };
  }

  return {
    ok: false,
    error: 'Could not find a paymentSession_... ID in that link. Copy the browser URL starting with https://payments.coinbase.com/payment-sessions/... or the QR wallet.coinbase.com/base-pay?paymentSessionId=... URL.',
  };
}

export function getUpiGatewayAudioLimitationReason(
  config: UpiGatewayConfig = getUpiGatewayConfig()
): string {
  const preset = UPI_GATEWAY_PRESETS[config.providerId];
  return preset.audioLimitationReason;
}

function getInlineAudioSizeLimitMessage(_config: UpiGatewayConfig): string {
  return 'OpenRouter (UPI) handles voice files up to 14.5 MB per dictation. Keep Silence Trim ON to shrink long recordings automatically, split very long cases, or switch to Free Mode (₹0) / Paid Google Key.';
}

function stripBase64DataUrlPrefix(rawData: string): string {
  const trimmed = String(rawData || '').trim();
  const commaIdx = trimmed.indexOf(',');
  if (trimmed.startsWith('data:') && commaIdx !== -1) {
    return trimmed.slice(commaIdx + 1).trim();
  }
  return trimmed;
}

function estimateDecodedBase64Bytes(base64: string): number {
  const len = base64.length;
  if (len === 0) return 0;
  let padding = 0;
  if (base64.endsWith('==')) padding = 2;
  else if (base64.endsWith('=')) padding = 1;
  return Math.max(0, Math.floor((len * 3) / 4) - padding);
}

export function deriveAudioFormat(mimeType: string): UpiGatewayInputAudioFormat {
  const base = String(mimeType || '').split(';')[0].trim().toLowerCase();
  if (base === 'audio/ogg' || base === 'audio/opus' || base === 'application/ogg') return 'ogg';
  if (base === 'audio/wav' || base === 'audio/x-wav' || base === 'audio/wave' || base === 'audio/vnd.wave') return 'wav';
  if (base === 'audio/mp3' || base === 'audio/mpeg' || base === 'audio/x-mp3' || base === 'audio/x-mpeg') return 'mp3';
  if (base === 'audio/webm' || base === 'video/webm') return 'webm';
  if (base === 'audio/aac' || base === 'audio/x-aac' || base === 'audio/aacp') return 'aac';
  if (base === 'audio/flac' || base === 'audio/x-flac') return 'flac';
  if (base === 'audio/m4a' || base === 'audio/x-m4a' || base === 'audio/mp4' || base === 'audio/mp4a-latm') return 'm4a';
  throw new UpiGatewayError(
    `Unsupported audio format "${base || 'unknown'}" for OpenRouter (UPI). Supported formats: OGG, WAV, MP3, WebM, AAC, FLAC, or M4A (keep Silence Trim ON to shrink recordings automatically).`,
    { status: 400, isNonRetryable: true, providerId: 'openrouter' }
  );
}

export function canUpiGatewayHandleInputs(
  params: {
    hasAudio?: boolean;
    hasPdfOrVideo?: boolean;
    hasOversizedAudio?: boolean;
    audioSizeBytes?: number;
    audioMimeTypes?: string[];
    model?: string;
  },
  config: UpiGatewayConfig = getUpiGatewayConfig()
): { supported: boolean; reason?: string } {
  if (!hasUpiGatewayKey(config)) {
    return {
      supported: false,
      reason:
        "No OpenRouter API key is saved yet. Open Billing & API Keys → OpenRouter (UPI) to enter your sk-or-v1-... key, or switch to Free Mode (₹0) / Paid Google Key.",
    };
  }
  const preset = UPI_GATEWAY_PRESETS[config.providerId];
  if (params.hasAudio) {
    if (!preset.supportsBrowserAudio) {
      return {
        supported: false,
        reason: getUpiGatewayAudioLimitationReason(config),
      };
    }
    if (
      params.hasOversizedAudio ||
      (typeof params.audioSizeBytes === 'number' && params.audioSizeBytes > UPI_GATEWAY_MAX_INLINE_BYTES)
    ) {
      return {
        supported: false,
        reason: getInlineAudioSizeLimitMessage(config),
      };
    }
    if (Array.isArray(params.audioMimeTypes) && params.audioMimeTypes.length > 0) {
      try {
        for (const mime of params.audioMimeTypes) {
          deriveAudioFormat(mime);
        }
      } catch (err: any) {
        return {
          supported: false,
          reason: err?.plainEnglishMessage || err?.message || getUpiGatewayAudioLimitationReason(config),
        };
      }
    }
  }
  if (params.hasPdfOrVideo) {
    return {
      supported: false,
      reason: 'OpenRouter (UPI) supports voice audio and pasted text/notes, but cannot upload PDFs or videos directly. Paste the text directly or switch to Free Mode (₹0) / Paid Google Key.',
    };
  }
  if (params.model) {
    const unsupported = getUpiGatewayUnsupportedModelReason(params.model, config);
    if (unsupported) {
      return { supported: false, reason: unsupported };
    }
  }
  return { supported: true };
}

function isLikelyCorsOrNetworkError(err: any): boolean {
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('cors')
  );
}

/**
 * Tests browser reachability (CORS), authorization, and verified 6/7 Gemini audio-capable
 * model availability via live GET `${baseUrl}/models`. Never uses fake keys or bypasses.
 */
export async function testUpiGatewayConnection(
  overrideConfig?: Partial<UpiGatewayConfig>
): Promise<UpiGatewayConnectionTestResult> {
  const baseConfig = getUpiGatewayConfig();
  const providerId = normalizeProviderId(overrideConfig?.providerId ?? baseConfig.providerId);
  const preset = UPI_GATEWAY_PRESETS[providerId];
  const baseUrl = normalizeBaseUrl(
    overrideConfig?.baseUrl !== undefined ? overrideConfig.baseUrl : baseConfig.baseUrl,
    providerId
  );
  const apiKey = (overrideConfig?.apiKey !== undefined ? overrideConfig.apiKey : baseConfig.apiKey).trim();
  const effectiveConfig: UpiGatewayConfig = {
    ...baseConfig,
    ...overrideConfig,
    providerId,
    baseUrl,
    apiKey,
  };

  const warnings: string[] = [
    preset.audioLimitationReason,
    'OpenRouter (UPI) top-ups via upi.rozo.ai carry ~11.3% combined bridge fees (non-refundable) and +10% markup on 3.8 Flash. Keep Silence Trim ON (max 14.5 MB per dictation).',
  ];

  if (!baseUrl || !/^https?:\/\//i.test(baseUrl)) {
    return {
      ok: false,
      providerId,
      baseUrl,
      matchedAppModels: [],
      missingExpectedModels: AVAILABLE_MODELS.map((m) => m.value),
      audioSupported: preset.supportsBrowserAudio,
      message:
        'Please enter a valid OpenRouter web address starting with https:// (https://openrouter.ai/api/v1).',
      warnings,
    };
  }

  if (!apiKey || apiKey.length < 8) {
    return {
      ok: false,
      providerId,
      baseUrl,
      matchedAppModels: [],
      missingExpectedModels: AVAILABLE_MODELS.map((m) => m.value),
      audioSupported: preset.supportsBrowserAudio,
      message: 'Please enter your OpenRouter API key (sk-or-v1-...) before testing the connection.',
      warnings,
    };
  }

  const startedAt = Date.now();
  try {
    const res = await fetch(`${baseUrl}/models`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
    });
    const latencyMs = Date.now() - startedAt;

    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        providerId,
        baseUrl,
        status: res.status,
        latencyMs,
        authFailed: true,
        matchedAppModels: [],
        missingExpectedModels: AVAILABLE_MODELS.map((m) => m.value),
        audioSupported: preset.supportsBrowserAudio,
        message: 'OpenRouter rejected your API key. Check that you copied the full key (sk-or-v1-...) from OpenRouter.',
        warnings,
      };
    }

    if (res.status === 402) {
      return {
        ok: false,
        providerId,
        baseUrl,
        status: 402,
        latencyMs,
        balanceLow: true,
        matchedAppModels: [],
        missingExpectedModels: AVAILABLE_MODELS.map((m) => m.value),
        audioSupported: preset.supportsBrowserAudio,
        message: 'Your OpenRouter prepaid credit balance is empty or too low. Top up via upi.rozo.ai or OpenRouter before dictating.',
        warnings,
      };
    }

    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      const errDetail = errData?.error?.message || errData?.message || res.statusText;
      return {
        ok: false,
        providerId,
        baseUrl,
        status: res.status,
        latencyMs,
        matchedAppModels: [],
        missingExpectedModels: AVAILABLE_MODELS.map((m) => m.value),
        audioSupported: preset.supportsBrowserAudio,
        message: `OpenRouter returned an error (${res.status})${errDetail ? `: ${errDetail}` : ''}.`,
        warnings,
      };
    }

    const payload = await res.json().catch(() => ({}));
    const modelRows: any[] = Array.isArray(payload?.data) ? payload.data : Array.isArray(payload) ? payload : [];
    const liveIds = new Set(
      modelRows
        .map((row) => String(row?.id || row?.name || '').trim())
        .filter(Boolean)
    );

    const expectedSupported = getUpiGatewaySupportedModels(effectiveConfig);
    const matchedAppModels = expectedSupported.filter((appId) => {
      const mapped = resolveUpiGatewayModelId(appId, effectiveConfig);
      if (!mapped) return false;
      if (liveIds.size === 0) return true;
      return liveIds.has(mapped) || liveIds.has(appId);
    });
    const missingExpectedModels = AVAILABLE_MODELS.map((m) => m.value).filter(
      (appId) => !matchedAppModels.includes(appId)
    );

    return {
      ok: true,
      providerId,
      baseUrl,
      status: res.status,
      latencyMs,
      totalGatewayModels: liveIds.size || undefined,
      matchedAppModels,
      missingExpectedModels,
      audioSupported: preset.supportsBrowserAudio,
      message: `Connected! ${matchedAppModels.length}/7 models ready for voice & text (up to 14.5 MB per dictation; Robotics ER-2 Preview & 50% Flex/Batch require Paid Google Key).`,
      warnings,
    };
  } catch (err: any) {
    const corsBlocked = isLikelyCorsOrNetworkError(err);
    return {
      ok: false,
      providerId,
      baseUrl,
      corsBlocked,
      matchedAppModels: [],
      missingExpectedModels: AVAILABLE_MODELS.map((m) => m.value),
      audioSupported: preset.supportsBrowserAudio,
      message: corsBlocked
        ? 'Could not connect directly from this browser to OpenRouter. Check your internet connection or switch to Free Mode (₹0) / Paid Google Key.'
        : err?.message || 'OpenRouter connection test failed.',
      warnings,
    };
  }
}

export function buildGatewayContentFromParts(
  parts: any[],
  config: UpiGatewayConfig = getUpiGatewayConfig()
): string | UpiGatewayChatContentPart[] {
  const preset = UPI_GATEWAY_PRESETS[config.providerId];
  const userContent: UpiGatewayChatContentPart[] = [];

  for (const part of parts) {
    if (!part) continue;
    if (typeof part.text === 'string' && part.text.length > 0) {
      userContent.push({ type: 'text', text: part.text });
      continue;
    }
    if (part.inlineData) {
      const rawMime = String(part.inlineData.mimeType || '').trim();
      const mime = rawMime.split(';')[0].trim().toLowerCase();
      if (mime.startsWith('audio/')) {
        if (!preset.supportsBrowserAudio) {
          throw new UpiGatewayError(getUpiGatewayAudioLimitationReason(config), {
            status: 400,
            isNonRetryable: true,
            providerId: config.providerId,
          });
        }
        const cleanData = stripBase64DataUrlPrefix(part.inlineData.data || '');
        if (!cleanData) {
          throw new UpiGatewayError('Cannot send an empty audio recording to OpenRouter (UPI).', {
            status: 400,
            isNonRetryable: true,
            providerId: config.providerId,
          });
        }
        if (estimateDecodedBase64Bytes(cleanData) > UPI_GATEWAY_MAX_INLINE_BYTES) {
          throw new UpiGatewayError(getInlineAudioSizeLimitMessage(config), {
            status: 400,
            isNonRetryable: true,
            providerId: config.providerId,
          });
        }
        const format = deriveAudioFormat(rawMime);
        userContent.push({
          type: 'input_audio',
          input_audio: {
            data: cleanData,
            format,
          },
        });
        continue;
      }
      if (mime.startsWith('image/') && part.inlineData.data) {
        const cleanImgData = stripBase64DataUrlPrefix(part.inlineData.data);
        userContent.push({
          type: 'image_url',
          image_url: { url: `data:${mime};base64,${cleanImgData}` },
        });
        continue;
      }
      throw new UpiGatewayError(
        `OpenRouter (UPI) cannot upload "${mime || 'this'}" file type from the browser. Paste plain text or switch to Free Mode (₹0) / Paid Google Key.`,
        { status: 400, isNonRetryable: true, providerId: config.providerId }
      );
    }
    if (part.fileData) {
      const mime = String(part.fileData.mimeType || '').toLowerCase();
      if (mime.startsWith('audio/')) {
        throw new UpiGatewayError(
          preset.supportsBrowserAudio
            ? getInlineAudioSizeLimitMessage(config)
            : getUpiGatewayAudioLimitationReason(config),
          {
            status: 400,
            isNonRetryable: true,
            providerId: config.providerId,
          }
        );
      }
      throw new UpiGatewayError(
        'OpenRouter (UPI) supports voice audio and pasted text/notes, but cannot upload large files, PDFs, or videos directly. Use Free Mode (₹0) / Paid Google Key for PDF or video attachments.',
        { status: 400, isNonRetryable: true, providerId: config.providerId }
      );
    }
  }

  const hasMultimodalParts = userContent.some((c) => c.type !== 'text');
  if (!hasMultimodalParts) {
    return userContent.map((c) => (c.type === 'text' ? c.text : '')).join('\n\n').trim();
  }
  return userContent;
}

export function buildGatewayMessagesFromParts(
  parts: any[],
  systemInstruction: string | undefined,
  config: UpiGatewayConfig = getUpiGatewayConfig()
): UpiGatewayChatMessage[] {
  const messages: UpiGatewayChatMessage[] = [];
  if (systemInstruction && systemInstruction.trim()) {
    messages.push({ role: 'system', content: systemInstruction.trim() });
  }
  const content = buildGatewayContentFromParts(parts, config);
  messages.push({ role: 'user', content });
  return messages;
}

function extractOpenAiAssistantText(data: any): string {
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content === 'string') {
    return content.trim();
  }
  if (Array.isArray(content)) {
    return content
      .map((item) => (typeof item?.text === 'string' ? item.text : ''))
      .join('')
      .trim();
  }
  return '';
}

function buildGatewayHttpError(
  status: number,
  rawMsg: string,
  providerId: UpiGatewayProviderId
): UpiGatewayError {
  const detail = rawMsg ? ` (${rawMsg})` : '';
  if (status === 401 || status === 403) {
    return new UpiGatewayError(
      'OpenRouter rejected your API key. Please double-check your key in Billing & API Keys → OpenRouter (UPI).',
      { status, isNonRetryable: true, providerId }
    );
  }
  if (status === 402) {
    return new UpiGatewayError(
      `Your OpenRouter (UPI) prepaid credit balance is empty or too low for this request. Top up via upi.rozo.ai / OpenRouter or switch to Free Mode (₹0) / Paid Google Key.${detail}`,
      { status, isNonRetryable: true, providerId }
    );
  }
  if (status === 429) {
    return new UpiGatewayError(
      `OpenRouter (UPI) is temporarily busy (rate limit). Please wait a moment and try again.${detail}`,
      { status, providerId }
    );
  }
  if (status === 400 || status === 413) {
    return new UpiGatewayError(
      `OpenRouter (UPI) could not process this request format or size.${detail}`,
      { status, isNonRetryable: true, providerId }
    );
  }
  return new UpiGatewayError(
    `OpenRouter (UPI) returned an unexpected error (${status}).${detail}`,
    { status, providerId }
  );
}

/**
 * Executes a text/image/inline-audio OpenAI `/v1/chat/completions` request against OpenRouter (UPI).
 * Rejects unsupported audio/PDF/large-file/oversized inputs upfront rather than
 * allowing requests to fail with unclear errors.
 */
export async function executeUpiGatewayChatCompletion(
  request: UpiGatewayCompletionRequest
): Promise<UpiGatewayCompletionResult> {
  if (request.abortSignal?.aborted) {
    throw new DOMException('Aborted by user', 'AbortError');
  }

  const baseConfig = getUpiGatewayConfig();
  const providerId = normalizeProviderId(request.configOverride?.providerId ?? baseConfig.providerId);
  const config: UpiGatewayConfig = {
    ...baseConfig,
    ...request.configOverride,
    providerId,
    baseUrl: normalizeBaseUrl(
      request.configOverride?.baseUrl !== undefined ? request.configOverride.baseUrl : baseConfig.baseUrl,
      providerId
    ),
    apiKey: (request.configOverride?.apiKey !== undefined ? request.configOverride.apiKey : baseConfig.apiKey).trim(),
  };

  if (!hasUpiGatewayKey(config)) {
    throw new UpiGatewayError(
      "OpenRouter (UPI) is active, but no API key is saved. Open Billing & API Keys to add your key or switch to Free Mode (₹0).",
      { status: 401, isNonRetryable: true, providerId: config.providerId }
    );
  }

  const gatewayModel = resolveUpiGatewayModelId(request.model, config);
  if (!gatewayModel) {
    throw new UpiGatewayError(
      getUpiGatewayUnsupportedModelReason(request.model, config) ||
        `Model ${request.model} is not supported on OpenRouter (UPI).`,
      { status: 400, isNonRetryable: true, providerId: config.providerId }
    );
  }

  const preset = UPI_GATEWAY_PRESETS[config.providerId];
  let messages: UpiGatewayChatMessage[];
  if (Array.isArray(request.messages) && request.messages.length > 0) {
    if (!preset.supportsBrowserAudio) {
      const hasAudioBlock = request.messages.some(
        (m) => Array.isArray(m.content) && m.content.some((p) => p?.type === 'input_audio')
      );
      if (hasAudioBlock) {
        throw new UpiGatewayError(getUpiGatewayAudioLimitationReason(config), {
          status: 400,
          isNonRetryable: true,
          providerId: config.providerId,
        });
      }
    }
    messages = request.messages;
    if (request.systemInstruction && messages[0]?.role !== 'system') {
      messages = [{ role: 'system', content: request.systemInstruction.trim() }, ...messages];
    }
  } else if (Array.isArray(request.parts) && request.parts.length > 0) {
    messages = buildGatewayMessagesFromParts(request.parts, request.systemInstruction, config);
  } else if (typeof request.prompt === 'string' && request.prompt.trim()) {
    messages = [];
    if (request.systemInstruction && request.systemInstruction.trim()) {
      messages.push({ role: 'system', content: request.systemInstruction.trim() });
    }
    messages.push({ role: 'user', content: request.prompt });
  } else {
    throw new UpiGatewayError('Cannot send an empty request to the UPI gateway.', {
      status: 400,
      isNonRetryable: true,
      providerId: config.providerId,
    });
  }

  const wantsJson =
    request.responseMimeType === 'application/json' || Boolean(request.responseSchema);

  // Append a JSON reminder when a schema was requested, because OpenAI gateways do not
  // uniformly enforce Gemini's native responseSchema on Google models.
  if (wantsJson && request.responseSchema) {
    const schemaSummary = JSON.stringify(request.responseSchema);
    const jsonGuidance = `\n\nReturn ONLY valid JSON matching this schema (no markdown code fences or commentary):\n${schemaSummary}`;
    const lastIdx = messages.length - 1;
    const lastMsg = messages[lastIdx];
    if (typeof lastMsg.content === 'string') {
      messages[lastIdx] = { ...lastMsg, content: `${lastMsg.content}${jsonGuidance}` };
    } else if (Array.isArray(lastMsg.content)) {
      messages[lastIdx] = {
        ...lastMsg,
        content: [...lastMsg.content, { type: 'text', text: jsonGuidance }],
      };
    }
  }

  // Explicitly cap max_tokens instead of omitting it to prevent upfront credit reservation holds.
  const baseBody: Record<string, any> = {
    model: gatewayModel,
    messages,
    temperature: request.temperature ?? getOptimalTemperature(request.model, 0.1),
    max_tokens: request.maxTokens ?? 4096,
  };

  const sendRequest = async (includeResponseFormat: boolean) => {
    const body = includeResponseFormat && wantsJson
      ? { ...baseBody, response_format: { type: 'json_object' } }
      : baseBody;

    const res = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: request.abortSignal,
    });

    const data = await res.json().catch(() => ({}));
    return { res, data };
  };

  try {
    let { res, data } = await sendRequest(true);
    if (!res.ok && res.status === 400 && wantsJson) {
      // Some gateways/models reject response_format: { type: 'json_object' }; retry with prompt JSON guidance only.
      ({ res, data } = await sendRequest(false));
    }

    if (!res.ok) {
      const rawMsg = data?.error?.message || data?.message || res.statusText || '';
      throw buildGatewayHttpError(res.status, rawMsg, config.providerId);
    }

    const text = extractOpenAiAssistantText(data);
    if (!text) {
      throw new UpiGatewayError(
        'OpenRouter (UPI) returned an empty response. Please try again.',
        { status: 502, providerId: config.providerId }
      );
    }

    return {
      text,
      gatewayModel,
      appModel: cleanModelId(request.model),
      providerId: config.providerId,
      usage: data?.usage
        ? {
            promptTokens: data.usage.prompt_tokens,
            completionTokens: data.usage.completion_tokens,
            totalTokens: data.usage.total_tokens,
          }
        : undefined,
    };
  } catch (err: any) {
    if (err?.name === 'AbortError' || request.abortSignal?.aborted) {
      throw err;
    }
    if (err instanceof UpiGatewayError) {
      throw err;
    }
    if (isLikelyCorsOrNetworkError(err)) {
      throw new UpiGatewayError(
        'Could not reach OpenRouter from this browser. Check your internet connection or switch to Free Mode (₹0) / Paid Google Key.',
        { isNonRetryable: true, providerId: config.providerId }
      );
    }
    throw new UpiGatewayError(err?.message || 'OpenRouter request failed.', {
      providerId: config.providerId,
    });
  }
}
