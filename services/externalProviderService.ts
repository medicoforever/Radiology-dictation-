import {
  buildCappedWhisperPrompt,
  CLOUDFLARE_LLM_MODELS,
  EXTERNAL_MODEL_CATALOG,
  ExternalModelOption,
  getDeepgramKeyterms,
  getExternalModelDisplayLabel,
  GROQ_LLM_MODELS,
  isExternalModelId,
  OPENROUTER_NON_GEMINI_MODELS,
  STT_ENGINE_OPTIONS,
} from '../constants';
import { maskApiKey } from './apiKeyService';
import {
  base64ToUint8Array,
  ensureOpenRouterCompatibleAudio,
  makeSilentWavBlob,
} from './audioWavEncoder';
import { safeLocalStorage } from './storageService';
import {
  executeUpiGatewayChatCompletion,
  getUpiGatewayConfig,
  hasUpiGatewayKey,
  resolveUpiGatewayModelId,
} from './upiGatewayService';

export const EXTERNAL_PROVIDER_STORAGE_KEY = 'raddoc_external_providers_v1';
export const EXTERNAL_PROVIDERS_UPDATED_EVENT = 'raddoc_external_providers_updated';

export interface ExternalProviderConfig {
  groqApiKey: string;
  groqSttModel: 'whisper-large-v3-turbo' | 'whisper-large-v3';
  deepgramApiKey: string;
  deepgramSttModel: 'nova-3-medical' | 'nova-3';
  assemblyAiApiKey: string;
  cloudflareProxyUrl: string;
  cloudflareProxyToken: string;
  openRouterCustomModel: string;
  updatedAt?: number;
}

export interface ExternalProviderTestResult {
  ok: boolean;
  provider: 'groq' | 'deepgram' | 'assemblyai' | 'cloudflare';
  status?: number;
  latencyMs?: number;
  corsBlocked?: boolean;
  message: string;
}

export interface ExternalModelOptionWithStatus extends ExternalModelOption {
  connected: boolean;
  requiresNote?: string;
}

export interface ExternalExecutionResult {
  text: string;
  winningModel: string;
  sttTranscript?: string;
  sttModelUsed?: string;
  sttLatencyMs?: number;
  llmLatencyMs?: number;
  totalLatencyMs: number;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
}

const DEFAULT_EXTERNAL_CONFIG: ExternalProviderConfig = {
  groqApiKey: '',
  groqSttModel: 'whisper-large-v3-turbo',
  deepgramApiKey: '',
  deepgramSttModel: 'nova-3-medical',
  assemblyAiApiKey: '',
  cloudflareProxyUrl: '',
  cloudflareProxyToken: '',
  openRouterCustomModel: '',
};

function dispatchExternalProvidersUpdated(): void {
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      window.dispatchEvent(new CustomEvent(EXTERNAL_PROVIDERS_UPDATED_EVENT));
    }
  } catch {
    // Non-browser environment
  }
}

export function getExternalProviderConfig(): ExternalProviderConfig {
  const raw = safeLocalStorage.getItem<Partial<ExternalProviderConfig> | null>(
    EXTERNAL_PROVIDER_STORAGE_KEY,
    null
  );
  return {
    groqApiKey: typeof raw?.groqApiKey === 'string' ? raw.groqApiKey.trim() : '',
    groqSttModel:
      raw?.groqSttModel === 'whisper-large-v3' ? 'whisper-large-v3' : 'whisper-large-v3-turbo',
    deepgramApiKey: typeof raw?.deepgramApiKey === 'string' ? raw.deepgramApiKey.trim() : '',
    deepgramSttModel: raw?.deepgramSttModel === 'nova-3' ? 'nova-3' : 'nova-3-medical',
    assemblyAiApiKey: typeof raw?.assemblyAiApiKey === 'string' ? raw.assemblyAiApiKey.trim() : '',
    cloudflareProxyUrl:
      typeof raw?.cloudflareProxyUrl === 'string'
        ? raw.cloudflareProxyUrl.trim().replace(/\/+$/, '')
        : '',
    cloudflareProxyToken:
      typeof raw?.cloudflareProxyToken === 'string' ? raw.cloudflareProxyToken.trim() : '',
    openRouterCustomModel:
      typeof raw?.openRouterCustomModel === 'string' ? raw.openRouterCustomModel.trim() : '',
    updatedAt: typeof raw?.updatedAt === 'number' ? raw.updatedAt : undefined,
  };
}

export function saveExternalProviderConfig(
  update: Partial<ExternalProviderConfig>
): ExternalProviderConfig {
  const prev = getExternalProviderConfig();
  const next: ExternalProviderConfig = {
    groqApiKey:
      typeof update.groqApiKey === 'string' ? update.groqApiKey.trim() : prev.groqApiKey,
    groqSttModel:
      update.groqSttModel === 'whisper-large-v3' || update.groqSttModel === 'whisper-large-v3-turbo'
        ? update.groqSttModel
        : prev.groqSttModel,
    deepgramApiKey:
      typeof update.deepgramApiKey === 'string'
        ? update.deepgramApiKey.trim()
        : prev.deepgramApiKey,
    deepgramSttModel:
      update.deepgramSttModel === 'nova-3' || update.deepgramSttModel === 'nova-3-medical'
        ? update.deepgramSttModel
        : prev.deepgramSttModel,
    assemblyAiApiKey:
      typeof update.assemblyAiApiKey === 'string'
        ? update.assemblyAiApiKey.trim()
        : prev.assemblyAiApiKey,
    cloudflareProxyUrl:
      typeof update.cloudflareProxyUrl === 'string'
        ? update.cloudflareProxyUrl.trim().replace(/\/+$/, '')
        : prev.cloudflareProxyUrl,
    cloudflareProxyToken:
      typeof update.cloudflareProxyToken === 'string'
        ? update.cloudflareProxyToken.trim()
        : prev.cloudflareProxyToken,
    openRouterCustomModel:
      typeof update.openRouterCustomModel === 'string'
        ? update.openRouterCustomModel.trim()
        : prev.openRouterCustomModel,
    updatedAt: Date.now(),
  };
  safeLocalStorage.setItem(EXTERNAL_PROVIDER_STORAGE_KEY, next);
  dispatchExternalProvidersUpdated();
  return next;
}

export function clearExternalProviderConfig(): void {
  safeLocalStorage.setItem(EXTERNAL_PROVIDER_STORAGE_KEY, { ...DEFAULT_EXTERNAL_CONFIG });
  dispatchExternalProvidersUpdated();
}

export function hasGroqKey(config: ExternalProviderConfig = getExternalProviderConfig()): boolean {
  return config.groqApiKey.trim().length >= 8;
}

export function hasDeepgramKey(config: ExternalProviderConfig = getExternalProviderConfig()): boolean {
  return config.deepgramApiKey.trim().length >= 8;
}

export function hasAssemblyAiKey(config: ExternalProviderConfig = getExternalProviderConfig()): boolean {
  return config.assemblyAiApiKey.trim().length >= 8;
}

export function hasCloudflareProxy(
  config: ExternalProviderConfig = getExternalProviderConfig()
): boolean {
  return /^https?:\/\//i.test(config.cloudflareProxyUrl.trim());
}

export function hasAnyExternalProviderKey(
  config: ExternalProviderConfig = getExternalProviderConfig()
): boolean {
  return (
    hasUpiGatewayKey() ||
    hasGroqKey(config) ||
    hasDeepgramKey(config) ||
    hasAssemblyAiKey(config) ||
    hasCloudflareProxy(config)
  );
}

export function getMaskedExternalKey(key: string): string {
  return maskApiKey(key || '');
}

function isLikelyCorsOrNetworkFailure(err: any): boolean {
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    err?.name === 'TypeError' ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('load failed') ||
    msg.includes('cors')
  );
}

function cleanModelPrefix(modelId: string): string {
  return (modelId || '').replace(/^models\//, '').trim();
}

function parseCompoundSttPipelineId(
  modelId: string
): { sttId: string; fmtId: string } | null {
  const clean = cleanModelPrefix(modelId);
  if (!clean.startsWith('stt:')) return null;
  const [sttPart, fmtPart] = clean.split('|');
  const sttId = sttPart.slice('stt:'.length).trim();
  const fmtId = fmtPart?.startsWith('fmt:') ? fmtPart.slice('fmt:'.length).trim() : '';
  if (!sttId || !fmtId) return null;
  return { sttId, fmtId };
}

export function isExternalModelConfigured(
  modelId: string,
  config: ExternalProviderConfig = getExternalProviderConfig()
): boolean {
  const clean = cleanModelPrefix(modelId);
  if (!isExternalModelId(clean)) return true;

  const compound = parseCompoundSttPipelineId(clean);
  if (compound) {
    const sttOk =
      compound.sttId.startsWith('groq:')
        ? hasGroqKey(config)
        : compound.sttId.startsWith('deepgram:')
        ? hasDeepgramKey(config)
        : compound.sttId.startsWith('assemblyai:')
        ? hasAssemblyAiKey(config)
        : compound.sttId.startsWith('cloudflare:')
        ? hasCloudflareProxy(config)
        : false;
    const fmtOk = isExternalModelId(compound.fmtId)
      ? isExternalModelConfigured(compound.fmtId, config)
      : true;
    return sttOk && fmtOk;
  }

  if (clean.startsWith('openrouter:') || (!clean.startsWith('groq:') && !clean.startsWith('cf:') && clean.includes('/'))) {
    return hasUpiGatewayKey();
  }
  if (clean.startsWith('groq:')) {
    return hasGroqKey(config);
  }
  if (clean.startsWith('cf:')) {
    return hasCloudflareProxy(config);
  }
  return false;
}

/**
 * Returns non-Gemini & OpenRouter external selectable models (including Deepgram Medical +
 * connected formatter hybrids and optional user-entered custom OpenRouter model slug).
 */
export function getAllExternalSelectableModels(
  config: ExternalProviderConfig = getExternalProviderConfig()
): ExternalModelOptionWithStatus[] {
  const results: ExternalModelOptionWithStatus[] = [];

  for (const m of OPENROUTER_NON_GEMINI_MODELS) {
    results.push({
      ...m,
      connected: hasUpiGatewayKey(),
      requiresNote: hasUpiGatewayKey() ? undefined : 'Connect OpenRouter API key',
    });
  }

  if (config.openRouterCustomModel.trim()) {
    const slug = config.openRouterCustomModel.trim().replace(/^openrouter:/, '');
    if (!OPENROUTER_NON_GEMINI_MODELS.some((m) => m.slug === slug)) {
      results.push({
        value: `openrouter:${slug}`,
        slug,
        label: `OpenRouter Custom: ${slug}`,
        provider: 'openrouter',
        role: 'audio_1step',
        supportsAudio: true,
        supportsResponseFormat: true,
        supportsReasoning: true,
        contextLength: 128000,
        promptUsdPer1M: 0,
        outputUsdPer1M: 0,
        estInrSummary: 'Custom OpenRouter slug',
        connected: hasUpiGatewayKey(),
        requiresNote: hasUpiGatewayKey() ? undefined : 'Connect OpenRouter API key',
      });
    }
  }

  for (const m of GROQ_LLM_MODELS) {
    results.push({
      ...m,
      connected: hasGroqKey(config),
      requiresNote: hasGroqKey(config) ? undefined : 'Connect Free Groq API key',
    });
  }

  // Hybrid Deepgram Nova-3 Medical ($200 free credit) + Best Free/Cheap Formatters
  const deepgramPairings: Array<{
    fmtId: string;
    label: string;
    estInrSummary: string;
    isFree?: boolean;
  }> = [
    {
      fmtId: 'groq:openai/gpt-oss-120b',
      label: 'Deepgram Medical + Groq GPT-OSS 120B',
      estInrSummary: '$200 DG Credit + Free Groq',
      isFree: true,
    },
    {
      fmtId: 'openrouter:qwen/qwen3.7-flash',
      label: 'Deepgram Medical + OpenRouter Qwen 3.7',
      estInrSummary: '~$0.005/min + ₹0.02',
    },
    {
      fmtId: 'gemini-3.8-flash',
      label: 'Deepgram Medical + Gemini 3.8 Flash',
      estInrSummary: '$200 DG Credit + Gemini',
    },
  ];

  for (const p of deepgramPairings) {
    const value = `stt:deepgram:${config.deepgramSttModel}|fmt:${p.fmtId}`;
    const ready = isExternalModelConfigured(value, config);
    results.push({
      value,
      slug: value,
      label: p.label,
      provider: 'deepgram',
      role: 'stt_2step',
      supportsAudio: false,
      supportsResponseFormat: true,
      supportsReasoning: true,
      isFree: p.isFree,
      contextLength: 131072,
      promptUsdPer1M: 0,
      outputUsdPer1M: 0,
      estInrSummary: p.estInrSummary,
      connected: ready,
      requiresNote: ready ? undefined : 'Connect Deepgram ($200 free credit) + Formatter key',
    });
  }

  if (hasAssemblyAiKey(config)) {
    const aaiFmt = hasGroqKey(config)
      ? 'groq:openai/gpt-oss-120b'
      : hasUpiGatewayKey()
      ? 'openrouter:qwen/qwen3.7-flash'
      : 'gemini-3.8-flash';
    results.push({
      value: `stt:assemblyai:universal-2|fmt:${aaiFmt}`,
      slug: `stt:assemblyai:universal-2|fmt:${aaiFmt}`,
      label: `AssemblyAI Universal-2 → ${getExternalModelDisplayLabel(aaiFmt)}`,
      provider: 'assemblyai',
      role: 'stt_2step',
      supportsAudio: false,
      supportsResponseFormat: true,
      supportsReasoning: true,
      contextLength: 131072,
      promptUsdPer1M: 0,
      outputUsdPer1M: 0,
      estInrSummary: '$50 Free AAI Credit',
      connected: true,
    });
  }

  for (const m of CLOUDFLARE_LLM_MODELS) {
    if (hasCloudflareProxy(config)) {
      results.push({
        ...m,
        connected: true,
      });
    }
  }

  return results;
}

export async function testGroqConnection(apiKeyOverride?: string): Promise<ExternalProviderTestResult> {
  const cfg = getExternalProviderConfig();
  const apiKey = (apiKeyOverride !== undefined ? apiKeyOverride : cfg.groqApiKey).trim();
  if (!apiKey || apiKey.length < 8) {
    return {
      ok: false,
      provider: 'groq',
      message: 'Paste your Groq API key (gsk_...) first.',
    };
  }
  const t0 = Date.now();
  try {
    const res = await fetch('https://api.groq.com/openai/v1/models', {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
    });
    const latencyMs = Date.now() - t0;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        provider: 'groq',
        status: res.status,
        latencyMs,
        message: data?.error?.message || `Groq returned HTTP ${res.status}. Check your API key.`,
      };
    }
    const count = Array.isArray(data?.data) ? data.data.length : 0;
    return {
      ok: true,
      provider: 'groq',
      status: res.status,
      latencyMs,
      message: `Connected to Groq! ${count} models accessible via browser (Whisper + GPT-OSS / Qwen3.8 ready).`,
    };
  } catch (err: any) {
    return {
      ok: false,
      provider: 'groq',
      corsBlocked: isLikelyCorsOrNetworkFailure(err),
      message: isLikelyCorsOrNetworkFailure(err)
        ? 'Could not reach api.groq.com from browser. Check internet or adblocker.'
        : err?.message || 'Groq connection failed.',
    };
  }
}

export async function testDeepgramConnection(
  apiKeyOverride?: string,
  modelOverride?: 'nova-3-medical' | 'nova-3'
): Promise<ExternalProviderTestResult> {
  const cfg = getExternalProviderConfig();
  const apiKey = (apiKeyOverride !== undefined ? apiKeyOverride : cfg.deepgramApiKey).trim();
  const model = modelOverride || cfg.deepgramSttModel || 'nova-3-medical';
  if (!apiKey || apiKey.length < 8) {
    return {
      ok: false,
      provider: 'deepgram',
      message: 'Paste your Deepgram API key first.',
    };
  }
  const t0 = Date.now();
  try {
    const silentWav = makeSilentWavBlob(120, 16000);
    const res = await fetch(
      `https://api.deepgram.com/v1/listen?model=${encodeURIComponent(model)}&smart_format=true&punctuate=true`,
      {
        method: 'POST',
        headers: {
          Authorization: `Token ${apiKey}`,
          'Content-Type': 'audio/wav',
        },
        body: silentWav,
      }
    );
    const latencyMs = Date.now() - t0;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        provider: 'deepgram',
        status: res.status,
        latencyMs,
        message: data?.err_msg || data?.message || `Deepgram returned HTTP ${res.status}.`,
      };
    }
    return {
      ok: true,
      provider: 'deepgram',
      status: res.status,
      latencyMs,
      message: `Connected to Deepgram (${model})! Browser CORS audio upload verified.`,
    };
  } catch (err: any) {
    return {
      ok: false,
      provider: 'deepgram',
      corsBlocked: isLikelyCorsOrNetworkFailure(err),
      message: isLikelyCorsOrNetworkFailure(err)
        ? 'Could not reach api.deepgram.com/v1/listen from browser.'
        : err?.message || 'Deepgram test failed.',
    };
  }
}

export async function testAssemblyAiConnection(
  apiKeyOverride?: string
): Promise<ExternalProviderTestResult> {
  const cfg = getExternalProviderConfig();
  const apiKey = (apiKeyOverride !== undefined ? apiKeyOverride : cfg.assemblyAiApiKey).trim();
  if (!apiKey || apiKey.length < 8) {
    return {
      ok: false,
      provider: 'assemblyai',
      message: 'Paste your AssemblyAI API key first.',
    };
  }
  const t0 = Date.now();
  try {
    const res = await fetch('https://api.assemblyai.com/v2/transcript?limit=1', {
      method: 'GET',
      headers: { Authorization: apiKey },
    });
    const latencyMs = Date.now() - t0;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        provider: 'assemblyai',
        status: res.status,
        latencyMs,
        message: data?.error || `AssemblyAI returned HTTP ${res.status}.`,
      };
    }
    return {
      ok: true,
      provider: 'assemblyai',
      status: res.status,
      latencyMs,
      message: 'Connected to AssemblyAI Universal-2! Browser CORS upload ready.',
    };
  } catch (err: any) {
    return {
      ok: false,
      provider: 'assemblyai',
      corsBlocked: isLikelyCorsOrNetworkFailure(err),
      message: isLikelyCorsOrNetworkFailure(err)
        ? 'Could not reach api.assemblyai.com from browser.'
        : err?.message || 'AssemblyAI test failed.',
    };
  }
}

export async function testCloudflareProxyConnection(
  urlOverride?: string,
  tokenOverride?: string
): Promise<ExternalProviderTestResult> {
  const cfg = getExternalProviderConfig();
  const proxyUrl = (urlOverride !== undefined ? urlOverride : cfg.cloudflareProxyUrl)
    .trim()
    .replace(/\/+$/, '');
  const token = (tokenOverride !== undefined ? tokenOverride : cfg.cloudflareProxyToken).trim();
  if (!/^https?:\/\//i.test(proxyUrl)) {
    return {
      ok: false,
      provider: 'cloudflare',
      message: 'Enter a valid Worker proxy URL starting with https:// (e.g. https://raddoc-ai.yourname.workers.dev).',
    };
  }
  const t0 = Date.now();
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${proxyUrl}/health`, { method: 'GET', headers });
    const latencyMs = Date.now() - t0;
    if (!res.ok && res.status === 401) {
      return {
        ok: false,
        provider: 'cloudflare',
        status: 401,
        latencyMs,
        message: 'Cloudflare Worker returned 401 Unauthorized. Check your bearer token.',
      };
    }
    return {
      ok: true,
      provider: 'cloudflare',
      status: res.status,
      latencyMs,
      message: `Cloudflare Worker reachable (${latencyMs}ms, HTTP ${res.status}).`,
    };
  } catch (err: any) {
    return {
      ok: false,
      provider: 'cloudflare',
      corsBlocked: isLikelyCorsOrNetworkFailure(err),
      message: isLikelyCorsOrNetworkFailure(err)
        ? 'Worker CORS check failed. Ensure your Cloudflare Worker returns Access-Control-Allow-Origin: *.'
        : err?.message || 'Cloudflare Worker connection failed.',
    };
  }
}

function getFileExtensionForMime(mimeType: string): string {
  const clean = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (clean.includes('wav')) return 'wav';
  if (clean.includes('ogg') || clean.includes('opus')) return 'ogg';
  if (clean.includes('mp3') || clean.includes('mpeg')) return 'mp3';
  if (clean.includes('mp4') || clean.includes('m4a')) return 'm4a';
  if (clean.includes('flac')) return 'flac';
  return 'webm';
}

function resolveBlobAndMimeFromParts(parts: any[]): { blob: Blob; mimeType: string; base64: string } | null {
  for (const part of parts) {
    if (part?.inlineData?.data && String(part.inlineData.mimeType || '').toLowerCase().startsWith('audio/')) {
      const mimeType = String(part.inlineData.mimeType).split(';')[0].trim().toLowerCase();
      const bytes = base64ToUint8Array(part.inlineData.data);
      const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mimeType || 'audio/webm' });
      return { blob, mimeType, base64: part.inlineData.data };
    }
  }
  return null;
}

export async function transcribeAudioWithExternalStt(params: {
  blob: Blob;
  mimeType: string;
  sttId: string;
  abortSignal?: AbortSignal;
}): Promise<{ transcript: string; sttModelUsed: string; latencyMs: number }> {
  const { blob, mimeType, sttId, abortSignal } = params;
  const cfg = getExternalProviderConfig();
  const t0 = Date.now();

  if (sttId.startsWith('groq:')) {
    const model = sttId.slice('groq:'.length) || cfg.groqSttModel || 'whisper-large-v3-turbo';
    if (!hasGroqKey(cfg)) {
      throw new Error('Groq API key is missing. Open Billing & API Keys -> Free/External Providers to add your free Groq key.');
    }
    const form = new FormData();
    const ext = getFileExtensionForMime(mimeType || blob.type);
    form.append('file', blob, `dictation.${ext}`);
    form.append('model', model);
    form.append('prompt', buildCappedWhisperPrompt());
    form.append('temperature', '0');
    form.append('response_format', 'json');

    const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.groqApiKey}` },
      body: form,
      signal: abortSignal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || `Groq Whisper failed (${res.status}).`);
    }
    const text = String(data?.text || '').trim();
    if (!text) {
      throw new Error('Groq Whisper returned an empty transcript.');
    }
    return { transcript: text, sttModelUsed: model, latencyMs: Date.now() - t0 };
  }

  if (sttId.startsWith('deepgram:')) {
    const model = sttId.slice('deepgram:'.length) || cfg.deepgramSttModel || 'nova-3-medical';
    if (!hasDeepgramKey(cfg)) {
      throw new Error('Deepgram API key is missing. Open Billing & API Keys -> Free/External Providers to add your key ($200 free credit).');
    }
    const qs = new URLSearchParams({
      model,
      smart_format: 'true',
      punctuate: 'true',
    });
    for (const term of getDeepgramKeyterms(75)) {
      qs.append('keyterm', term);
    }
    const res = await fetch(`https://api.deepgram.com/v1/listen?${qs.toString()}`, {
      method: 'POST',
      headers: {
        Authorization: `Token ${cfg.deepgramApiKey}`,
        'Content-Type': mimeType || blob.type || 'audio/webm',
      },
      body: blob,
      signal: abortSignal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.err_msg || data?.message || `Deepgram failed (${res.status}).`);
    }
    const transcript = String(
      data?.results?.channels?.[0]?.alternatives?.[0]?.transcript || ''
    ).trim();
    if (!transcript) {
      throw new Error('Deepgram returned an empty transcript.');
    }
    return { transcript, sttModelUsed: model, latencyMs: Date.now() - t0 };
  }

  if (sttId.startsWith('assemblyai:')) {
    if (!hasAssemblyAiKey(cfg)) {
      throw new Error('AssemblyAI API key is missing.');
    }
    const uploadRes = await fetch('https://api.assemblyai.com/v2/upload', {
      method: 'POST',
      headers: {
        Authorization: cfg.assemblyAiApiKey,
        'Content-Type': 'application/octet-stream',
      },
      body: blob,
      signal: abortSignal,
    });
    const uploadData = await uploadRes.json().catch(() => ({}));
    if (!uploadRes.ok || !uploadData?.upload_url) {
      throw new Error(uploadData?.error || `AssemblyAI upload failed (${uploadRes.status}).`);
    }

    const txRes = await fetch('https://api.assemblyai.com/v2/transcript', {
      method: 'POST',
      headers: {
        Authorization: cfg.assemblyAiApiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        audio_url: uploadData.upload_url,
        speech_model: 'universal',
      }),
      signal: abortSignal,
    });
    const txData = await txRes.json().catch(() => ({}));
    if (!txRes.ok || !txData?.id) {
      throw new Error(txData?.error || `AssemblyAI transcript job failed (${txRes.status}).`);
    }

    const started = Date.now();
    while (Date.now() - started < 120000) {
      if (abortSignal?.aborted) throw new DOMException('Aborted', 'AbortError');
      await new Promise((r) => setTimeout(r, 1500));
      const pollRes = await fetch(`https://api.assemblyai.com/v2/transcript/${txData.id}`, {
        headers: { Authorization: cfg.assemblyAiApiKey },
        signal: abortSignal,
      });
      const pollData = await pollRes.json().catch(() => ({}));
      if (pollData?.status === 'completed') {
        const text = String(pollData?.text || '').trim();
        if (!text) throw new Error('AssemblyAI returned an empty transcript.');
        return { transcript: text, sttModelUsed: 'universal-2', latencyMs: Date.now() - t0 };
      }
      if (pollData?.status === 'error') {
        throw new Error(pollData?.error || 'AssemblyAI transcription error.');
      }
    }
    throw new Error('AssemblyAI transcription timed out.');
  }

  if (sttId.startsWith('cloudflare:')) {
    const model = sttId.slice('cloudflare:'.length) || '@cf/openai/whisper';
    if (!hasCloudflareProxy(cfg)) {
      throw new Error('Cloudflare Workers AI proxy URL is not configured.');
    }
    const converted = await ensureOpenRouterCompatibleAudio(blob, { abortSignal });
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (cfg.cloudflareProxyToken) headers.Authorization = `Bearer ${cfg.cloudflareProxyToken}`;
    const res = await fetch(`${cfg.cloudflareProxyUrl}/audio`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        audioBase64: converted.base64,
        mimeType: converted.mimeType,
      }),
      signal: abortSignal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || `Cloudflare proxy STT failed (${res.status}).`);
    }
    const text = String(data?.text || data?.result?.text || '').trim();
    if (!text) throw new Error('Cloudflare STT proxy returned empty transcript.');
    return { transcript: text, sttModelUsed: model, latencyMs: Date.now() - t0 };
  }

  throw new Error(`Unsupported external STT engine: ${sttId}`);
}

export async function executeGroqChatCompletion(params: {
  modelSlug: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  temperature?: number;
  maxTokens?: number;
  responseSchema?: any;
  abortSignal?: AbortSignal;
}): Promise<{
  text: string;
  usage?: { promptTokens?: number; completionTokens?: number; totalTokens?: number };
}> {
  const cfg = getExternalProviderConfig();
  if (!hasGroqKey(cfg)) {
    throw new Error('Groq API key is missing. Open Billing & API Keys -> Free/External Providers to add your free Groq key.');
  }

  const wantsJson = Boolean(params.responseSchema);
  const messages = params.messages.map((m) => ({ ...m }));
  if (wantsJson && messages.length > 0) {
    const lastIdx = messages.length - 1;
    messages[lastIdx].content +=
      `\n\nReturn ONLY valid JSON matching schema: ${JSON.stringify(params.responseSchema)}`;
  }

  const doPost = async (mode: 'json_schema' | 'json_object' | 'none') => {
    const body: Record<string, any> = {
      model: params.modelSlug,
      messages,
      temperature: params.temperature ?? 0.1,
      max_tokens: params.maxTokens ?? 4096,
    };
    if (mode === 'json_schema' && params.responseSchema) {
      body.response_format = {
        type: 'json_schema',
        json_schema: {
          name: 'radiology_report',
          strict: true,
          schema: {
            ...params.responseSchema,
            additionalProperties: false,
            required: Object.keys(params.responseSchema?.properties || {}),
          },
        },
      };
    } else if (mode === 'json_object') {
      body.response_format = { type: 'json_object' };
    }
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.groqApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: params.abortSignal,
    });
    const data = await res.json().catch(() => ({}));
    return { res, data };
  };

  let attempt = wantsJson ? await doPost('json_schema') : await doPost('none');
  if (!attempt.res.ok && attempt.res.status === 400 && wantsJson) {
    attempt = await doPost('json_object');
    if (!attempt.res.ok && attempt.res.status === 400) {
      attempt = await doPost('none');
    }
  }
  if (!attempt.res.ok) {
    const errMsg = attempt.data?.error?.message || `Groq HTTP ${attempt.res.status}`;
    if (attempt.res.status === 429) {
      throw new Error(`Groq free tier limit reached (8,000 TPM / 1,000 RPD): ${errMsg}`);
    }
    throw new Error(errMsg);
  }

  const content = attempt.data?.choices?.[0]?.message?.content;
  const text = typeof content === 'string' ? content.trim() : '';
  if (!text) {
    throw new Error('Groq returned an empty response.');
  }

  const u = attempt.data?.usage;
  return {
    text,
    usage: u
      ? {
          promptTokens: u.prompt_tokens,
          completionTokens: u.completion_tokens,
          totalTokens: u.total_tokens,
        }
      : undefined,
  };
}

export async function executeCloudflareChatCompletion(params: {
  modelSlug: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  temperature?: number;
  responseSchema?: any;
  abortSignal?: AbortSignal;
}): Promise<{ text: string }> {
  const cfg = getExternalProviderConfig();
  if (!hasCloudflareProxy(cfg)) {
    throw new Error('Cloudflare Workers AI proxy URL is not configured.');
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg.cloudflareProxyToken) headers.Authorization = `Bearer ${cfg.cloudflareProxyToken}`;

  const messages = params.messages.map((m) => ({ ...m }));
  if (params.responseSchema && messages.length > 0) {
    messages[messages.length - 1].content +=
      `\n\nReturn ONLY valid JSON matching schema: ${JSON.stringify(params.responseSchema)}`;
  }

  const res = await fetch(`${cfg.cloudflareProxyUrl}/chat`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: params.modelSlug,
      messages,
      temperature: params.temperature ?? 0.1,
    }),
    signal: params.abortSignal,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Cloudflare proxy returned HTTP ${res.status}.`);
  }
  const text = String(
    data?.choices?.[0]?.message?.content || data?.result?.response || data?.text || ''
  ).trim();
  if (!text) throw new Error('Cloudflare proxy returned an empty response.');
  return { text };
}

function extractTextPromptFromParts(parts: any[]): string {
  return parts
    .filter((p) => typeof p?.text === 'string' && p.text.trim())
    .map((p) => p.text.trim())
    .join('\n\n');
}

/**
 * Executes any external non-Gemini (or OpenRouter) model using the EXACT same
 * RADDOC system instruction, prompt text, and JSON schema contract as Gemini.
 */
export async function executeExternalModelDictation(params: {
  modelId: string;
  parts: any[];
  systemInstruction?: string;
  responseSchema?: any;
  temperature?: number;
  abortSignal?: AbortSignal;
  onStatus?: (msg: string) => void;
  geminiTextFallback?: (textPrompt: string, geminiModelId: string) => Promise<string>;
}): Promise<ExternalExecutionResult> {
  const clean = cleanModelPrefix(params.modelId);
  const t0 = Date.now();
  const cfg = getExternalProviderConfig();
  const audioPart = resolveBlobAndMimeFromParts(params.parts);
  const textPrompt = extractTextPromptFromParts(params.parts);

  // Case 1: OpenRouter Direct (1-Step Audio or Text)
  if (
    clean.startsWith('openrouter:') ||
    (!clean.startsWith('groq:') &&
      !clean.startsWith('stt:') &&
      !clean.startsWith('cf:') &&
      resolveUpiGatewayModelId(clean) !== null)
  ) {
    const gatewayCfg = getUpiGatewayConfig();
    if (!hasUpiGatewayKey(gatewayCfg)) {
      throw new Error(
        'OpenRouter API key is missing. Open Billing & API Keys -> OpenRouter or Free/External Providers to paste your sk-or-v1-... key.'
      );
    }

    const meta = EXTERNAL_MODEL_CATALOG.find((m) => m.value === clean || m.slug === clean);
    // If OpenRouter text-only formatter is invoked directly on an audio dictation, transcribe with connected STT first!
    if (audioPart && meta && !meta.supportsAudio) {
      const sttEngine = hasGroqKey(cfg)
        ? `groq:${cfg.groqSttModel}`
        : hasDeepgramKey(cfg)
        ? `deepgram:${cfg.deepgramSttModel}`
        : hasAssemblyAiKey(cfg)
        ? 'assemblyai:universal-2'
        : '';
      if (!sttEngine) {
        throw new Error(
          `${meta.label} is text-only and requires a connected Speech-to-Text key (Groq Whisper or Deepgram) when processing audio.`
        );
      }
      params.onStatus?.(`Transcribing audio with ${sttEngine.split(':')[0].toUpperCase()}...`);
      const sttRes = await transcribeAudioWithExternalStt({
        blob: audioPart.blob,
        mimeType: audioPart.mimeType,
        sttId: sttEngine,
        abortSignal: params.abortSignal,
      });
      const combinedPrompt = `${textPrompt}\n\n---\nVerbatim Dictated Audio Transcript (${sttRes.sttModelUsed}):\n"""\n${sttRes.transcript}\n"""\n\nApply ALL rules, headings, BOLD:: markers, *Clinical Profile:*, IMPRESSION formatting, and JSON output above to this transcript.`;
      params.onStatus?.(`Formatting report with ${meta.label} (same prompt)...`);
      const tLlm = Date.now();
      const orRes = await executeUpiGatewayChatCompletion({
        model: clean,
        prompt: combinedPrompt,
        systemInstruction: params.systemInstruction,
        temperature: params.temperature,
        responseMimeType: params.responseSchema ? 'application/json' : undefined,
        responseSchema: params.responseSchema,
        abortSignal: params.abortSignal,
      });
      return {
        text: orRes.text,
        winningModel: params.modelId,
        sttTranscript: sttRes.transcript,
        sttModelUsed: sttRes.sttModelUsed,
        sttLatencyMs: sttRes.latencyMs,
        llmLatencyMs: Date.now() - tLlm,
        totalLatencyMs: Date.now() - t0,
        usage: orRes.usage,
      };
    }

    params.onStatus?.(
      audioPart
        ? `Preparing audio & calling ${getExternalModelDisplayLabel(clean)} via OpenRouter...`
        : `Calling ${getExternalModelDisplayLabel(clean)} via OpenRouter...`
    );
    const orRes = await executeUpiGatewayChatCompletion({
      model: clean,
      parts: params.parts,
      systemInstruction: params.systemInstruction,
      temperature: params.temperature,
      responseMimeType: params.responseSchema ? 'application/json' : undefined,
      responseSchema: params.responseSchema,
      abortSignal: params.abortSignal,
    });
    return {
      text: orRes.text,
      winningModel: params.modelId,
      llmLatencyMs: Date.now() - t0,
      totalLatencyMs: Date.now() - t0,
      usage: orRes.usage,
    };
  }

  // Case 2: Determine 2-Step STT + Formatter route (`groq:*`, `cf:*`, or `stt:<stt>|fmt:<fmt>`)
  const compound = parseCompoundSttPipelineId(clean);
  const sttId = compound
    ? compound.sttId
    : clean.startsWith('groq:')
    ? `groq:${cfg.groqSttModel || 'whisper-large-v3-turbo'}`
    : clean.startsWith('cf:')
    ? 'cloudflare:@cf/openai/whisper'
    : `groq:${cfg.groqSttModel || 'whisper-large-v3-turbo'}`;
  const formatterId = compound ? compound.fmtId : clean;

  let sttTranscript: string | undefined;
  let sttModelUsed: string | undefined;
  let sttLatencyMs: number | undefined;
  let effectivePrompt = textPrompt;

  if (audioPart) {
    params.onStatus?.(`Step 1/2: Transcribing audio with ${sttId.split(':')[0].toUpperCase()}...`);
    const sttRes = await transcribeAudioWithExternalStt({
      blob: audioPart.blob,
      mimeType: audioPart.mimeType,
      sttId,
      abortSignal: params.abortSignal,
    });
    sttTranscript = sttRes.transcript;
    sttModelUsed = sttRes.sttModelUsed;
    sttLatencyMs = sttRes.latencyMs;
    effectivePrompt = `${textPrompt}\n\n---\nVerbatim Dictated Audio Transcript (${sttRes.sttModelUsed}):\n"""\n${sttRes.transcript}\n"""\n\nApply ALL rules, headings, BOLD:: markers, *Clinical Profile:*, IMPRESSION formatting, and JSON output above to this transcript.`;
  }

  const tLlm = Date.now();
  const fmtMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [];
  if (params.systemInstruction?.trim()) {
    fmtMessages.push({ role: 'system', content: params.systemInstruction.trim() });
  }
  fmtMessages.push({ role: 'user', content: effectivePrompt });

  if (formatterId.startsWith('groq:')) {
    const slug = formatterId.slice('groq:'.length);
    params.onStatus?.(`Step 2/2: Formatting with Groq ${slug} (same RADDOC prompt)...`);
    const groqRes = await executeGroqChatCompletion({
      modelSlug: slug,
      messages: fmtMessages,
      temperature: params.temperature,
      responseSchema: params.responseSchema,
      abortSignal: params.abortSignal,
    });
    return {
      text: groqRes.text,
      winningModel: params.modelId,
      sttTranscript,
      sttModelUsed,
      sttLatencyMs,
      llmLatencyMs: Date.now() - tLlm,
      totalLatencyMs: Date.now() - t0,
      usage: groqRes.usage,
    };
  }

  if (formatterId.startsWith('openrouter:') || formatterId.includes('/')) {
    params.onStatus?.(`Step 2/2: Formatting with ${getExternalModelDisplayLabel(formatterId)}...`);
    const orRes = await executeUpiGatewayChatCompletion({
      model: formatterId,
      prompt: effectivePrompt,
      systemInstruction: params.systemInstruction,
      temperature: params.temperature,
      responseMimeType: params.responseSchema ? 'application/json' : undefined,
      responseSchema: params.responseSchema,
      abortSignal: params.abortSignal,
    });
    return {
      text: orRes.text,
      winningModel: params.modelId,
      sttTranscript,
      sttModelUsed,
      sttLatencyMs,
      llmLatencyMs: Date.now() - tLlm,
      totalLatencyMs: Date.now() - t0,
      usage: orRes.usage,
    };
  }

  if (formatterId.startsWith('cf:')) {
    const slug = formatterId.slice('cf:'.length);
    params.onStatus?.(`Step 2/2: Formatting via Cloudflare Proxy (${slug})...`);
    const cfRes = await executeCloudflareChatCompletion({
      modelSlug: slug,
      messages: fmtMessages,
      temperature: params.temperature,
      responseSchema: params.responseSchema,
      abortSignal: params.abortSignal,
    });
    return {
      text: cfRes.text,
      winningModel: params.modelId,
      sttTranscript,
      sttModelUsed,
      sttLatencyMs,
      llmLatencyMs: Date.now() - tLlm,
      totalLatencyMs: Date.now() - t0,
    };
  }

  // Hybrid STT -> Gemini Formatter
  if (params.geminiTextFallback) {
    params.onStatus?.(`Step 2/2: Formatting STT transcript with ${formatterId}...`);
    const text = await params.geminiTextFallback(effectivePrompt, formatterId);
    return {
      text,
      winningModel: params.modelId,
      sttTranscript,
      sttModelUsed,
      sttLatencyMs,
      llmLatencyMs: Date.now() - tLlm,
      totalLatencyMs: Date.now() - t0,
    };
  }

  throw new Error(`No formatter executor available for "${formatterId}".`);
}
