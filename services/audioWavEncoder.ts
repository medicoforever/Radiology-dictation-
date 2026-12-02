/**
 * Pure-browser Web Audio API -> 16 kHz mono PCM16 `.wav` converter for non-Gemini
 * OpenRouter multimodal audio models (`xiaomi/mimo-v2.6-flash`, `qwen/qwen3.8-omni-flash`,
 * `mistralai/voxtral-small-24b-2507`, `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free`)
 * and external STT pipelines that require standard RIFF/WAVE instead of WebM/Ogg.
 */

import {
  encodePcmToWavBytes,
  resampleMonoPcm,
  uint8ArrayToBase64,
} from './audioPrefilterService';

export const OPENROUTER_SAFE_WAV_MAX_BYTES = Math.floor(14.5 * 1024 * 1024);
export const GROQ_SAFE_WAV_MAX_BYTES = Math.floor(19.5 * 1024 * 1024);
export const DEFAULT_WAV_TARGET_SAMPLE_RATE = 16000;

export interface WavHeaderInfo {
  isWav: boolean;
  audioFormat: number;
  numChannels: number;
  sampleRate: number;
  bitsPerSample: number;
  dataBytes: number;
}

export interface AudioWavConversionOptions {
  targetSampleRate?: number;
  maxBytes?: number;
  forceConvert?: boolean;
  abortSignal?: AbortSignal;
  audioContextFactory?: () => AudioContext;
}

export interface AudioWavConversionResult {
  blob: Blob;
  base64: string;
  mimeType: 'audio/wav' | 'audio/mp3';
  format: 'wav' | 'mp3';
  sampleRate: number;
  durationSec: number;
  converted: boolean;
  byteLength: number;
}

function throwIfAborted(abortSignal?: AbortSignal): void {
  if (abortSignal?.aborted) {
    throw new DOMException('Aborted by user', 'AbortError');
  }
}

function stripBase64DataUrlPrefix(rawData: string): string {
  const trimmed = String(rawData || '').trim();
  const commaIdx = trimmed.indexOf(',');
  if (trimmed.startsWith('data:') && commaIdx !== -1) {
    return trimmed.slice(commaIdx + 1).trim();
  }
  return trimmed;
}

export function base64ToUint8Array(rawBase64: string): Uint8Array {
  const clean = stripBase64DataUrlPrefix(rawBase64);
  if (!clean) return new Uint8Array(0);
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(clean, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Inspects a RIFF/WAVE header if present. Returns null for non-WAV containers.
 */
export function parseWavHeaderInfo(bytes: Uint8Array): WavHeaderInfo | null {
  if (bytes.length < 44) return null;
  const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  const wave = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  if (riff !== 'RIFF' || wave !== 'WAVE') return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 12;
  let audioFormat = 1;
  let numChannels = 1;
  let sampleRate = 16000;
  let bitsPerSample = 16;
  let dataBytes = Math.max(0, bytes.length - 44);
  let foundFmt = false;

  while (offset + 8 <= bytes.length) {
    const chunkId = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3]
    );
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkId === 'fmt ' && offset + 24 <= bytes.length) {
      audioFormat = view.getUint16(offset + 8, true);
      numChannels = view.getUint16(offset + 10, true);
      sampleRate = view.getUint32(offset + 12, true);
      bitsPerSample = view.getUint16(offset + 22, true);
      foundFmt = true;
    } else if (chunkId === 'data') {
      dataBytes = chunkSize;
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }

  if (!foundFmt) return null;
  return {
    isWav: true,
    audioFormat,
    numChannels,
    sampleRate,
    bitsPerSample,
    dataBytes,
  };
}

function mixAudioBufferToMono(buffer: AudioBuffer): Float32Array {
  const numChannels = buffer.numberOfChannels;
  const length = buffer.length;
  if (numChannels <= 1) {
    return new Float32Array(buffer.getChannelData(0));
  }
  const channels: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    channels.push(buffer.getChannelData(c));
  }
  const mono = new Float32Array(length);
  const scale = 1 / numChannels;
  for (let i = 0; i < length; i++) {
    let sum = 0;
    for (let c = 0; c < numChannels; c++) {
      sum += channels[c][i];
    }
    mono[i] = sum * scale;
  }
  return mono;
}

/**
 * Decodes any browser-supported audio Blob (`webm`, `ogg`, `mp4`, `mp3`, `wav`, etc.)
 * into mono Float32 PCM samples using Web Audio API.
 */
export async function decodeAudioBlobToMonoPcm(
  blob: Blob,
  audioContextFactory?: () => AudioContext
): Promise<{ samples: Float32Array; sampleRate: number; durationSec: number }> {
  const factory =
    audioContextFactory ||
    (() => {
      const Ctx =
        typeof window !== 'undefined'
          ? window.AudioContext || (window as any).webkitAudioContext
          : (globalThis as any).AudioContext;
      if (!Ctx) {
        throw new Error(
          'Web Audio API (AudioContext) is unavailable to decode this audio recording into WAV.'
        );
      }
      return new Ctx();
    });

  const audioCtx = factory();
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
    const samples = mixAudioBufferToMono(audioBuffer);
    const sampleRate = audioBuffer.sampleRate || DEFAULT_WAV_TARGET_SAMPLE_RATE;
    const durationSec = audioBuffer.duration || samples.length / sampleRate;
    return { samples, sampleRate, durationSec };
  } finally {
    if (audioCtx && audioCtx.state !== 'closed' && typeof audioCtx.close === 'function') {
      await audioCtx.close().catch(() => {});
    }
  }
}

function encodeSamplesToSafeWav(
  samples: Float32Array,
  sourceSampleRate: number,
  requestedRate: number,
  maxBytes: number
): { wavBytes: Uint8Array; sampleRate: number } {
  const candidateRates = Array.from(
    new Set([requestedRate, 16000, 12000, 8000].filter((r) => r > 0 && r <= requestedRate))
  );

  let lastWavBytes: Uint8Array = new Uint8Array(0);
  let lastRate = candidateRates[candidateRates.length - 1] || 8000;

  for (const rate of candidateRates) {
    const resampled = resampleMonoPcm(samples, sourceSampleRate, rate);
    const wavBytes = encodePcmToWavBytes(resampled, rate);
    lastWavBytes = wavBytes;
    lastRate = rate;
    if (wavBytes.byteLength <= maxBytes) {
      return { wavBytes, sampleRate: rate };
    }
  }

  throw new Error(
    `Converted WAV audio (${(lastWavBytes.byteLength / (1024 * 1024)).toFixed(1)} MB at ${lastRate} Hz) exceeds the ${(maxBytes / (1024 * 1024)).toFixed(1)} MB inline limit. Enable Silence Trim or split long recordings.`
  );
}

/**
 * Ensures audio is compatible with non-Gemini OpenRouter `/chat/completions` models
 * (converts `webm`/`ogg`/`m4a`/`aac`/`flac` into 16 kHz mono PCM16 `.wav`, automatically
 * downsampling to 12 kHz / 8 kHz if needed to remain under `maxBytes`).
 */
export async function ensureOpenRouterCompatibleAudio(
  input: Blob | { base64: string; mimeType: string },
  options: AudioWavConversionOptions = {}
): Promise<AudioWavConversionResult> {
  throwIfAborted(options.abortSignal);
  const targetSampleRate = options.targetSampleRate ?? DEFAULT_WAV_TARGET_SAMPLE_RATE;
  const maxBytes = options.maxBytes ?? OPENROUTER_SAFE_WAV_MAX_BYTES;

  let sourceBlob: Blob;
  let rawMime: string;
  let preloadedBytes: Uint8Array | null = null;
  let preloadedBase64: string | null = null;

  if (typeof Blob !== 'undefined' && input instanceof Blob) {
    sourceBlob = input;
    rawMime = String(input.type || '').split(';')[0].trim().toLowerCase();
  } else {
    const obj = input as { base64: string; mimeType: string };
    rawMime = String(obj.mimeType || '').split(';')[0].trim().toLowerCase();
    preloadedBase64 = stripBase64DataUrlPrefix(obj.base64);
    preloadedBytes = base64ToUint8Array(preloadedBase64);
    sourceBlob = new Blob([preloadedBytes.buffer as ArrayBuffer], {
      type: rawMime || 'application/octet-stream',
    });
  }

  // Pass through compact MP3 untouched unless forceConvert is requested
  if (!options.forceConvert && (rawMime === 'audio/mp3' || rawMime === 'audio/mpeg' || rawMime === 'audio/x-mp3')) {
    const bytes = preloadedBytes || new Uint8Array(await sourceBlob.arrayBuffer());
    if (bytes.byteLength <= maxBytes) {
      const base64 = preloadedBase64 || uint8ArrayToBase64(bytes);
      return {
        blob: sourceBlob,
        base64,
        mimeType: 'audio/mp3',
        format: 'mp3',
        sampleRate: targetSampleRate,
        durationSec: 0,
        converted: false,
        byteLength: bytes.byteLength,
      };
    }
  }

  // Fast-path existing mono PCM16 WAV <= targetSampleRate and within maxBytes
  if (!options.forceConvert && (rawMime === 'audio/wav' || rawMime === 'audio/x-wav' || rawMime === 'audio/wave')) {
    const bytes = preloadedBytes || new Uint8Array(await sourceBlob.arrayBuffer());
    const wavInfo = parseWavHeaderInfo(bytes);
    if (
      wavInfo &&
      wavInfo.audioFormat === 1 &&
      wavInfo.numChannels === 1 &&
      wavInfo.bitsPerSample === 16 &&
      wavInfo.sampleRate <= targetSampleRate &&
      bytes.byteLength <= maxBytes
    ) {
      const base64 = preloadedBase64 || uint8ArrayToBase64(bytes);
      const bytesPerSec = wavInfo.sampleRate * 2;
      return {
        blob: sourceBlob.type === 'audio/wav' ? sourceBlob : new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/wav' }),
        base64,
        mimeType: 'audio/wav',
        format: 'wav',
        sampleRate: wavInfo.sampleRate,
        durationSec: bytesPerSec > 0 ? wavInfo.dataBytes / bytesPerSec : 0,
        converted: false,
        byteLength: bytes.byteLength,
      };
    }
  }

  throwIfAborted(options.abortSignal);
  const decoded = await decodeAudioBlobToMonoPcm(sourceBlob, options.audioContextFactory);
  throwIfAborted(options.abortSignal);

  const { wavBytes, sampleRate } = encodeSamplesToSafeWav(
    decoded.samples,
    decoded.sampleRate,
    targetSampleRate,
    maxBytes
  );
  const wavBlob = new Blob([wavBytes.buffer as ArrayBuffer], { type: 'audio/wav' });
  const wavBase64 = uint8ArrayToBase64(wavBytes);

  return {
    blob: wavBlob,
    base64: wavBase64,
    mimeType: 'audio/wav',
    format: 'wav',
    sampleRate,
    durationSec: decoded.durationSec,
    converted: true,
    byteLength: wavBytes.byteLength,
  };
}

/**
 * Generates a minimal silent 16 kHz mono PCM16 WAV blob (used for lightweight
 * CORS-safe STT endpoint verification when needed).
 */
export function makeSilentWavBlob(durationMs = 50, sampleRate = DEFAULT_WAV_TARGET_SAMPLE_RATE): Blob {
  const sampleCount = Math.max(160, Math.round((sampleRate * durationMs) / 1000));
  const bytes = encodePcmToWavBytes(new Float32Array(sampleCount), sampleRate);
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/wav' });
}
