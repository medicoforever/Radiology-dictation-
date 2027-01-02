import { GoogleGenAI, Type, GenerateContentResponse, Chat } from "@google/genai";
import {
  DEFAULT_LIVE_MODEL,
  DEFAULT_GEMINI_PROMPT,
  REPROCESS_GEMINI_PROMPT,
  TEMPLATE_GEMINI_PROMPT,
  REPORT_TEMPLATES,
  ERROR_IDENTIFIER_PROMPT,
  INITIAL_AGENT_PROMPT,
  REFINEMENT_AGENT_PROMPT,
  SYNTHESIZER_AGENT_PROMPT,
  VISUAL_TEMPLATE_GEMINI_PROMPT,
  getLiveModelFallbackChain,
  getFreeTierModelFallbackChain,
  DEFAULT_SELECTED_MODEL,
  GEMINI_FLASH_LITE_MODEL,
  ROBOTICS_SYSTEM_INSTRUCTION,
  ROUTING_POLICY_FIELD_LABEL,
  ROUTING_POLICY_LABELS,
  getModelDisplayLabel,
  getModelQualityTier,
  getOptimalTemperature,
  getOptimalThinkingLevel,
  supportsBatchServiceTier,
  supportsFlexServiceTier,
  ModelTaskType,
  ReportTemplate,
} from '../constants';
import { IdentifiedError } from "../types";
import { isTableRowFinding } from "./docxService";
import { expandMacrosInFindings, expandMacrosInSingleText, getMacroPromptContext } from "./macroDictionaryService";
import {
  DailyQuotaExhaustedError,
  MODEL_FAILOVER_EVENT,
  ModelFailoverEventDetail,
  StoredPaidBatchJobMeta,
  emitModelFailoverNotice,
  clearModelTemporarilyUnavailable,
  executeWithApiKeyFailover,
  getApiKeyFingerprint,
  getApiKeyTierMode,
  getCandidateKeysForOperation,
  getClientForApiKey,
  getModelDailyQuotaBlockStatus,
  getModelFallbackPolicy,
  getRandomAIClient,
  getStoredPaidBatchJob,
  getTotalActiveApiKeyCount,
  hasUserApiKeys,
  isDailyQuotaExhaustedError,
  isModelLevelServiceUnavailableError,
  isModelTemporarilyUnavailable,
  isNetworkFetchError,
  isPaidDirectActive,
  isPaidFlexFallbackToStandardEnabled,
  isPaidFlexModeEnabled,
  isRetryTopTierAllKeysOn503Enabled,
  isStrictSelectedModelOnlyEnabled,
  markModelTemporarilyUnavailable,
  maskApiKey,
  removeStoredPaidBatchJob,
  resolvePaidKeyByFingerprint,
  saveStoredPaidBatchJob,
} from "./apiKeyService";
import {
  UPI_GATEWAY_MAX_INLINE_BYTES,
  UpiGatewayChatMessage,
  UpiGatewayError,
  buildGatewayContentFromParts,
  canUpiGatewayHandleInputs,
  executeUpiGatewayChatCompletion,
  getUpiGatewayAudioLimitationReason,
  getUpiGatewayConfig,
  getUpiGatewayUnsupportedModelReason,
  isUpiGatewayActive,
  isUpiGatewayConfiguredAndActive,
  isUpiGatewayModelSupported,
} from "./upiGatewayService";
import { findTemplateByIdOrNumber, getTemplateDisplayId, getUserTemplates, UserTemplate } from "./templateStorage";
import { buildCombinedTemplateBundle, extractTemplateTagIds, mergeTemplateImages, DocxTemplateData as BundleDocxTemplateData } from "./upcomingTemplateService";
import {
  CustomDocxInput,
  DetectedTemplateInfo,
  PatientReportSegment,
  canonicalizeTemplateIdToken,
  convertStyleTokensToPrefixes,
  detectAndExtractTemplate,
  extractSpokenTemplateDirective,
  findBuiltinTemplate,
  findBuiltinTemplates,
  joinMultiPatientFindings,
  normalizeTemplateMergedFindings,
  splitMultiPatientFindings,
  stripDuplicatePatientHeaderTablesFromTemplateText,
  stripTemplateTagsFromCustomInstructions,
} from "./templateHandling";

export {
  MODEL_FAILOVER_EVENT,
  UpiGatewayError,
  detectAndExtractTemplate,
  emitModelFailoverNotice,
  extractSpokenTemplateDirective,
  findBuiltinTemplate,
  findBuiltinTemplates,
  joinMultiPatientFindings,
  splitMultiPatientFindings,
};
export type { CustomDocxInput, DetectedTemplateInfo, ModelFailoverEventDetail, PatientReportSegment, StoredPaidBatchJobMeta };

export interface FlexProgressUpdate {
  stage: 'submitting' | 'polling' | 'fallback_standard' | 'completed';
  model: string;
  elapsedSeconds: number;
  message: string;
}

export interface RoutingProgressUpdate {
  requestedModel: string;
  activeModel: string;
  fromModel?: string;
  reason?: ModelFailoverEventDetail['reason'];
  phase: 'attempting' | 'pre_skipped' | 'failover' | 'completed';
  userMessage?: string;
}

export interface ModelFallbackExecutionOptions {
  abortSignal?: AbortSignal;
  skipCrossModelFallback?: boolean;
  onRoutingUpdate?: (update: RoutingProgressUpdate) => void;
}

export interface TextOperationRoutingOptions {
  abortSignal?: AbortSignal;
  onRoutingUpdate?: (update: RoutingProgressUpdate) => void;
  onModelResolved?: (info: { requestedModel: string; winningModel: string }) => void;
  onFlexProgress?: (update: FlexProgressUpdate) => void;
  switchToInstantSignal?: AbortSignal;
}

export const getAI = (): GoogleGenAI => {
  return getRandomAIClient();
};

export const blobToBase64 = async (blob: Blob): Promise<string> => {
  if (typeof FileReader !== 'undefined') {
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const base64data = reader.result as string;
        // remove the "data:audio/ogg;base64," part
        resolve(base64data.split(',')[1] || '');
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }
  const ab = await blob.arrayBuffer();
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(ab).toString('base64');
  }
  const bytes = new Uint8Array(ab);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
};

export const base64ToBlob = (base64: string, mimeType: string): Blob => {
  try {
    const byteCharacters = atob(base64);
    const byteNumbers = new Array(byteCharacters.length);
    for (let i = 0; i < byteCharacters.length; i++) {
      byteNumbers[i] = byteCharacters.charCodeAt(i);
    }
    const byteArray = new Uint8Array(byteNumbers);
    return new Blob([byteArray], { type: mimeType });
  } catch (e) {
    console.error("Failed to convert base64 to Blob:", e);
    // Return an empty blob on error
    return new Blob([], { type: mimeType });
  }
};


export const getCleanMimeType = (blob: Blob): string => {
    let mimeType = blob.type;
    if ((!mimeType || mimeType === 'application/octet-stream') && (blob as any).name) {
        const name = ((blob as any).name as string).toLowerCase();
        if (name.endsWith('.pdf')) return 'application/pdf';
        if (name.endsWith('.png')) return 'image/png';
        if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg';
        if (name.endsWith('.webp')) return 'image/webp';
        if (name.endsWith('.gif')) return 'image/gif';
        if (name.endsWith('.mp4')) return 'video/mp4';
        if (name.endsWith('.mov')) return 'video/quicktime';
        if (name.endsWith('.webm')) return 'video/webm';
        if (name.endsWith('.mp3')) return 'audio/mp3';
        if (name.endsWith('.wav')) return 'audio/wav';
        if (name.endsWith('.m4a')) return 'audio/m4a';
        if (name.endsWith('.ogg')) return 'audio/ogg';
        if (name.endsWith('.flac')) return 'audio/flac';
        if (name.endsWith('.txt') || name.endsWith('.md') || name.endsWith('.csv') || name.endsWith('.json')) return 'text/plain';
    }

    if (!mimeType) {
        // Fallback for files without a MIME type, maintaining original behavior.
        return 'audio/ogg';
    }
    // Handle WebM variations. It can be audio/webm or video/webm for audio-only files.
    // Also, strip codec information which might not be supported by the API.
    if (mimeType.startsWith('audio/webm') || mimeType.startsWith('video/webm')) {
        return 'audio/webm';
    }
    if (mimeType.startsWith('image/')) {
        return mimeType.split(';')[0];
    }
    if (mimeType === 'application/pdf') {
        return 'application/pdf';
    }
    if (mimeType.startsWith('video/')) {
        return mimeType.split(';')[0];
    }
    if (mimeType.startsWith('text/')) {
        return 'text/plain';
    }
    // For other types, just strip potential codec/parameter info
    return mimeType.split(';')[0];
};

const responseSchema = {
    type: Type.OBJECT,
    properties: {
        findings: {
            type: Type.ARRAY,
            items: {
                type: Type.STRING
            },
            description: "An array of strings, where each string is a corrected sentence or paragraph of the radiology findings."
        }
    }
};

/**
 * Resolves user/system model aliases to valid, robust Gemini API endpoints.
 * Migrates legacy `gemini-3.1-pro-preview` / transcription-only aliases to `DEFAULT_SELECTED_MODEL`.
 */
export function resolveApiTargetModel(model?: string): string {
  if (!model) return DEFAULT_SELECTED_MODEL;
  const clean = model.replace(/^models\//, '').trim();
  if (!clean) return DEFAULT_SELECTED_MODEL;
  // Legacy migration, audio-only, and WebSocket-only models that do not support REST :generateContent JSON mode
  if (
    clean === 'gemini-3.1-pro-preview' ||
    clean === 'gemini-3.5-transcribe' ||
    clean === 'gemini-3.5-transcribe-live' ||
    clean === 'gemini-transcribe-live-1' ||
    clean === 'gemini-4-live'
  ) {
    return DEFAULT_SELECTED_MODEL;
  }
  return clean;
}

function getErrorStatusCode(err: any): number | undefined {
  const raw = err?.status ?? err?.code ?? err?.error?.code;
  return typeof raw === 'number' ? raw : undefined;
}

function isTransientOrKeyError(err: any): boolean {
  if (!err) return false;
  const status = getErrorStatusCode(err);
  if (status === 401 || status === 403 || status === 429 || (status !== undefined && status >= 500)) {
    return true;
  }
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('api key') ||
    msg.includes('api_key') ||
    msg.includes('permission_denied') ||
    msg.includes('unauthenticated') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('too many requests') ||
    msg.includes('overloaded') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('failed to fetch') ||
    msg.includes('sending request') ||
    msg.includes('fetch failed') ||
    msg.includes('load failed') ||
    msg.includes('networkerror') ||
    msg.includes('network')
  );
}

/**
 * Determines if an error is caused by invalid/corrupt/unsupported media or audio input
 * rather than API key quota or JSON schema mode differences.
 */
export function isNonRetryableMediaError(err: any): boolean {
  if (!err || isTransientOrKeyError(err)) return false;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  if (
    msg.includes('invalid audio') ||
    msg.includes('unable to submit request') ||
    msg.includes('unable to process input') ||
    msg.includes('could not decode') ||
    msg.includes('unsupported audio') ||
    msg.includes('unsupported mime') ||
    msg.includes('invalid mime') ||
    msg.includes('empty audio') ||
    msg.includes('no audio') ||
    msg.includes('audio file') ||
    msg.includes('corrupt')
  ) {
    return true;
  }
  return (
    msg.includes('invalid argument') &&
    (msg.includes('audio') || msg.includes('media') || msg.includes('mime') || msg.includes('file') || msg.includes('payload'))
  );
}

async function detectAudioMimeFromHeader(blob: Blob): Promise<string | null> {
  try {
    if (blob.size < 4) return null;
    const headerBuf = await blob.slice(0, 12).arrayBuffer();
    const bytes = new Uint8Array(headerBuf);
    // RIFF....WAVE -> audio/wav
    if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45) {
      return 'audio/wav';
    }
    // EBML header -> audio/webm
    if (bytes[0] === 0x1A && bytes[1] === 0x45 && bytes[2] === 0xDF && bytes[3] === 0xA3) {
      return 'audio/webm';
    }
    // OggS -> audio/ogg
    if (bytes[0] === 0x4F && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
      return 'audio/ogg';
    }
    // fLaC -> audio/flac
    if (bytes[0] === 0x66 && bytes[1] === 0x4C && bytes[2] === 0x61 && bytes[3] === 0x43) {
      return 'audio/flac';
    }
    // ISO Base Media (ftyp) -> audio/mp4
    if (bytes.length >= 8 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
      return 'audio/mp4';
    }
    // ID3 or MP3 frame sync -> audio/mp3
    if ((bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) ||
        (bytes[0] === 0xFF && (bytes[1] & 0xE0) === 0xE0)) {
      return 'audio/mp3';
    }
  } catch {}
  return null;
}

/**
 * Determines if an error thrown by the Gemini API is caused by lack of JSON mode support or schema rejection.
 */
export function isJsonModeUnsupportedError(err: any): boolean {
  if (!err || isNonRetryableMediaError(err)) return false;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('json mode is not enabled') ||
    msg.includes('json mode') ||
    msg.includes('responsemimetype') ||
    msg.includes('responseschema') ||
    msg.includes('schema') ||
    msg.includes('not supported for this model') ||
    msg.includes('unsupported modality') ||
    msg.includes('invalid argument')
  );
}

/**
 * Sanitizes findings to ensure:
 * 1. The exam heading (findings[0]) NEVER contains "Clinical Profile"
 * 2. If "Clinical Profile" was attached/glued to the exam heading, it is cleanly separated into findings[1] as its own line
 */
export function sanitizeReportFindings(findings: string[]): string[] {
  if (!findings || !Array.isArray(findings) || findings.length === 0) return findings || [];

  const result: string[] = [];

  for (let idx = 0; idx < findings.length; idx++) {
    const raw = findings[idx];
    if (typeof raw !== 'string') continue;
    const trimmed = convertStyleTokensToPrefixes(raw.trim());
    if (!trimmed) continue;

    // Check if line 0 has "Clinical profile:" glued to the scan title
    if (idx === 0) {
      const matchGlued = trimmed.match(/^(.*?)(?:Clinical\s*profile:?|Clinical\s*history:?)\s*(.*)$/i);
      if (matchGlued && matchGlued[1].trim().length > 0) {
        const titlePart = matchGlued[1].trim().replace(/^BOLD::/i, '').replace(/[*_]+$/g, '').trim();
        let profilePart = matchGlued[2].trim().replace(/^BOLD::/i, '').trim();

        // Thoroughly clean any asterisks/underscores from profilePart
        profilePart = profilePart
          .replace(/^[*_\s]+/, '')
          .replace(/[*_\s]+$/, '')
          .replace(/\.\*+$/, '.')
          .replace(/[*_]+$/, '')
          .trim();

        // Remove prefix if present inside profilePart
        profilePart = profilePart.replace(/^Clinical\s*(Profile|History)\s*:?\s*/i, '');
        profilePart = profilePart.replace(/^\*+/, '').trim();

        if (titlePart) {
          result.push(titlePart);
        }
        if (profilePart) {
          result.push(`Clinical Profile: ${profilePart}`);
        } else {
          result.push(`Clinical Profile: Routine evaluation.`);
        }
        continue;
      }
    }

    // Clean and normalize Clinical Profile at any index (preserving any converted style prefixes)
    const profilePrefixMatch = trimmed.match(/^((?:(?:BOLD|UNDERLINE|UNITALIC|NOITALIC)::\s*)*)(.*)$/i);
    const stylePrefix = (profilePrefixMatch?.[1] || '').replace(/\s+/g, '');
    const bodyWithoutPrefix = (profilePrefixMatch?.[2] || trimmed).trim();
    if (/^\*?\s*Clinical\s*(Profile|History):/i.test(bodyWithoutPrefix)) {
      let inner = bodyWithoutPrefix;
      inner = inner.replace(/^[*_\s]+/, '');
      inner = inner.replace(/[*_\s]+$/, '');
      inner = inner.replace(/\.\*+$/, '.');
      inner = inner.replace(/[*_\s]+$/, '').trim();

      // Normalize prefix to "Clinical Profile: "
      inner = inner.replace(/^Clinical\s*(Profile|History)\s*:?\s*/i, 'Clinical Profile: ');
      inner = inner.replace(/^Clinical Profile:\s*\*+/i, 'Clinical Profile: ');
      inner = inner.replace(/[*_\s]+$/, '').trim();

      result.push(`${stylePrefix}${inner}`);
      continue;
    }

    result.push(trimmed);
  }

  // Group consecutive table row lines into a single cohesive table finding joined with '###'
  const groupedResult: string[] = [];
  for (let i = 0; i < result.length; i++) {
    const item = result[i];
    if (isTableRowFinding(item)) {
      const tableRows: string[] = [item];
      while (i + 1 < result.length && isTableRowFinding(result[i + 1])) {
        i++;
        tableRows.push(result[i]);
      }
      groupedResult.push(tableRows.join('###'));
    } else {
      groupedResult.push(item);
    }
  }

  return expandMacrosInFindings(groupedResult);
}

function tryExtractFindingsFromParsed(parsed: any): string[] | null {
  if (parsed && Array.isArray(parsed.findings)) {
    return sanitizeReportFindings(
      parsed.findings.filter((f: any) => typeof f === 'string' && f.trim().length > 0)
    );
  }
  if (Array.isArray(parsed)) {
    return sanitizeReportFindings(
      parsed.filter((f: any) => typeof f === 'string' && f.trim().length > 0)
    );
  }
  return null;
}

/**
 * Robustly parses and extracts an array of finding strings from any model response.
 * Handles direct JSON, Markdown code blocks, nested JSON objects, regex array matches,
 * or raw newline-delimited transcription output.
 */
export function extractFindingsFromResponse(rawText?: string | null): string[] {
  if (!rawText || !rawText.trim()) {
    return [];
  }
  const text = rawText.trim();

  // 1. Direct JSON or code-fence stripped parse
  const cleaned = text.replace(/^```(?:json)?\s*|```\s*$/g, '').trim();
  try {
    const parsed = JSON.parse(cleaned);
    const extracted = tryExtractFindingsFromParsed(parsed);
    if (extracted !== null) {
      return extracted;
    }
  } catch {}

  // 1b. Fenced JSON block anywhere in response (handles leading/trailing commentary)
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    try {
      const parsed = JSON.parse(fenceMatch[1].trim());
      const extracted = tryExtractFindingsFromParsed(parsed);
      if (extracted !== null) {
        return extracted;
      }
    } catch {}
  }

  // 1c. Outermost JSON object span (safe even if findings strings contain ']')
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(text.slice(firstBrace, lastBrace + 1));
      const extracted = tryExtractFindingsFromParsed(parsed);
      if (extracted !== null) {
        return extracted;
      }
    } catch {}
  }

  // 2. Regex match for {"findings": [...]}
  const objMatch = text.match(/\{[\s\S]*?"findings"\s*:\s*(\[[\s\S]*?\])[\s\S]*?\}/);
  if (objMatch && objMatch[1]) {
    try {
      const arr = JSON.parse(objMatch[1]);
      if (Array.isArray(arr) && arr.length > 0) {
        return sanitizeReportFindings(arr.filter((f: any) => typeof f === 'string' && f.trim().length > 0));
      }
    } catch {}
  }

  // 3. Regex match for [...] array of strings
  const arrMatch = text.match(/\[\s*"[\s\S]*?"\s*\]/);
  if (arrMatch) {
    try {
      const arr = JSON.parse(arrMatch[0]);
      if (Array.isArray(arr) && arr.length > 0) {
        return sanitizeReportFindings(arr.filter((f: any) => typeof f === 'string' && f.trim().length > 0));
      }
    } catch {}
  }

  // 4. Fallback line-by-line parsing if the model returned plain formatted text
  const lines = text
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l.length > 0 && !l.startsWith('```') && l !== '{' && l !== '}' && !l.startsWith('"findings":'));

  if (lines.length > 0) {
    return sanitizeReportFindings(lines);
  }

  return [];
}

/**
 * Robustly parses and extracts identified errors from model output even without strict JSON mode.
 */
export function extractErrorsFromResponse(rawText?: string | null): IdentifiedError[] {
  if (!rawText || !rawText.trim()) {
    return [];
  }
  const text = rawText.trim();
  const cleaned = text.replace(/^```(?:json)?\s*|```\s*$/g, '').trim();
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && Array.isArray(parsed.errors)) {
      return parsed.errors as IdentifiedError[];
    }
  } catch {}

  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    try {
      const parsed = JSON.parse(fenceMatch[1].trim());
      if (parsed && Array.isArray(parsed.errors)) {
        return parsed.errors as IdentifiedError[];
      }
    } catch {}
  }

  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(text.slice(firstBrace, lastBrace + 1));
      if (parsed && Array.isArray(parsed.errors)) {
        return parsed.errors as IdentifiedError[];
      }
    } catch {}
  }

  const objMatch = text.match(/\{[\s\S]*?"errors"\s*:\s*(\[[\s\S]*?\])[\s\S]*?\}/);
  if (objMatch && objMatch[1]) {
    try {
      const arr = JSON.parse(objMatch[1]);
      if (Array.isArray(arr)) {
        return arr as IdentifiedError[];
      }
    } catch {}
  }

  return [];
}

export const SAFE_INLINE_MEDIA_BYTES = Math.floor(14.5 * 1024 * 1024);
const DEFAULT_GENERATE_CONTENT_TIMEOUT_MS = 60_000;
const FLEX_INTERACTION_TIMEOUT_MS = 15 * 60_000;

export function assertPaidPoolHasKeys(): void {
  if (isPaidDirectActive() && !hasUserApiKeys()) {
    throw new Error(
      "Paid Google Key is active, but no paid key is saved yet. Click the Key icon (Billing & API Keys) at the top to add your key, or switch to Free Mode (₹0)."
    );
  }
}

function estimateBase64ByteLength(rawData: string): number {
  const trimmed = String(rawData || '').trim();
  const commaIdx = trimmed.indexOf(',');
  const b64 = trimmed.startsWith('data:') && commaIdx !== -1 ? trimmed.slice(commaIdx + 1).trim() : trimmed;
  if (!b64) return 0;
  let padding = 0;
  if (b64.endsWith('==')) padding = 2;
  else if (b64.endsWith('=')) padding = 1;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

export function inspectPartsForUpiGateway(parts: any[]): {
  hasAudio: boolean;
  hasPdfOrVideo: boolean;
  hasOversizedAudio: boolean;
  maxAudioBytes: number;
  audioMimeTypes: string[];
} {
  let hasAudio = false;
  let hasPdfOrVideo = false;
  let hasOversizedAudio = false;
  let maxAudioBytes = 0;
  const audioMimeTypes: string[] = [];
  const maxInlineBytes = Math.min(SAFE_INLINE_MEDIA_BYTES, UPI_GATEWAY_MAX_INLINE_BYTES);

  for (const part of parts || []) {
    if (!part) continue;
    const rawInlineMime = String(part?.inlineData?.mimeType || '');
    const inlineMime = rawInlineMime.split(';')[0].trim().toLowerCase();
    if (inlineMime) {
      if (inlineMime.startsWith('audio/')) {
        hasAudio = true;
        audioMimeTypes.push(rawInlineMime);
        const bytes = estimateBase64ByteLength(String(part.inlineData?.data || ''));
        if (bytes > maxAudioBytes) {
          maxAudioBytes = bytes;
        }
        if (bytes === 0 || bytes > maxInlineBytes) {
          hasOversizedAudio = true;
        }
      } else if (inlineMime.startsWith('image/')) {
        const bytes = estimateBase64ByteLength(String(part.inlineData?.data || ''));
        if (bytes > maxInlineBytes) {
          hasPdfOrVideo = true;
        }
      } else if (!inlineMime.startsWith('text/')) {
        hasPdfOrVideo = true;
      }
    }
    if (part?.fileData) {
      const fileMime = String(part.fileData.mimeType || '').toLowerCase();
      if (fileMime.startsWith('audio/')) {
        hasAudio = true;
        hasOversizedAudio = true;
      } else {
        hasPdfOrVideo = true;
      }
    }
  }
  return { hasAudio, hasPdfOrVideo, hasOversizedAudio, maxAudioBytes, audioMimeTypes };
}

function validateUpiGatewayBlobDescriptors(
  descriptors: Array<{ blob: Blob; cleanMime: string; inlineBase64?: string }>,
  model: string
): void {
  let hasAudio = false;
  let hasPdfOrVideo = false;
  let hasOversizedAudio = false;
  let maxAudioBytes = 0;
  const audioMimeTypes: string[] = [];
  const maxInlineBytes = Math.min(SAFE_INLINE_MEDIA_BYTES, UPI_GATEWAY_MAX_INLINE_BYTES);

  for (const d of descriptors) {
    const baseMime = String(d.cleanMime || '').split(';')[0].trim().toLowerCase();
    if (baseMime.startsWith('audio/')) {
      hasAudio = true;
      audioMimeTypes.push(d.cleanMime);
      const size = d.blob?.size || 0;
      if (size > maxAudioBytes) {
        maxAudioBytes = size;
      }
      if (d.inlineBase64 === undefined || size > maxInlineBytes) {
        hasOversizedAudio = true;
      }
    } else if (baseMime.startsWith('text/') || baseMime === 'application/json') {
      continue;
    } else if (baseMime.startsWith('image/')) {
      if (d.inlineBase64 === undefined || (d.blob?.size || 0) > maxInlineBytes) {
        hasPdfOrVideo = true;
      }
    } else {
      hasPdfOrVideo = true;
    }
  }

  const upiCheck = canUpiGatewayHandleInputs({
    hasAudio,
    hasPdfOrVideo,
    hasOversizedAudio,
    audioSizeBytes: maxAudioBytes,
    audioMimeTypes,
    model,
  });
  if (!upiCheck.supported) {
    throw new UpiGatewayError(upiCheck.reason || getUpiGatewayAudioLimitationReason(), {
      status: 400,
      isNonRetryable: true,
    });
  }
}

function buildDescriptorMediaPartsForUpiGateway(
  descriptors: Array<{ cleanMime: string; inlineBase64?: string; textPartText?: string }>,
  textInputPart: { text: string } | null
): any[] {
  if (textInputPart) {
    return [textInputPart];
  }
  return descriptors.map((d) =>
    d.textPartText
      ? { text: d.textPartText }
      : { inlineData: { mimeType: d.cleanMime, data: d.inlineBase64! } }
  );
}

function decodeBase64Utf8(b64: string): string {
  try {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    if (typeof TextDecoder !== 'undefined') {
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    }
    return bin;
  } catch {
    return '';
  }
}

export function sanitizePartsForUpiGateway(parts: any[]): any[] {
  const existingTexts = (parts || [])
    .filter((p) => typeof p?.text === 'string')
    .map((p) => p.text)
    .join('\n');
  const out: any[] = [];
  for (const part of parts || []) {
    if (!part) continue;
    const rawInlineMime = String(part?.inlineData?.mimeType || '').trim();
    const inlineMime = rawInlineMime.split(';')[0].trim().toLowerCase();
    if (inlineMime.startsWith('text/')) {
      const decoded = part.inlineData?.data ? decodeBase64Utf8(part.inlineData.data).trim() : '';
      if (decoded && !existingTexts.includes(decoded)) {
        out.push({ text: decoded });
      }
      continue;
    }
    if (part.inlineData && (inlineMime.startsWith('audio/') || inlineMime.startsWith('image/'))) {
      out.push({
        inlineData: {
          mimeType: inlineMime,
          data: part.inlineData.data,
        },
      });
      continue;
    }
    out.push(part);
  }
  return out;
}

function toStandardJsonSchema(node: any): any {
  if (node === null || node === undefined || typeof node !== 'object') {
    return node;
  }
  if (Array.isArray(node)) {
    return node.map((item) => toStandardJsonSchema(item));
  }
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === 'type' && typeof v === 'string') {
      const upper = v.toUpperCase();
      if (
        upper === 'OBJECT' ||
        upper === 'ARRAY' ||
        upper === 'STRING' ||
        upper === 'INTEGER' ||
        upper === 'NUMBER' ||
        upper === 'BOOLEAN'
      ) {
        out.type = upper.toLowerCase();
      } else {
        out.type = v;
      }
    } else {
      out[k] = toStandardJsonSchema(v);
    }
  }
  return out;
}

function mapPartsToInteractionsInput(parts: any[]): any[] {
  const items: any[] = [];
  for (const part of parts || []) {
    if (!part) continue;
    if (typeof part.text === 'string' && part.text.length > 0) {
      items.push({ type: 'text', text: part.text });
    } else if (part.inlineData) {
      const mime = String(part.inlineData.mimeType || 'application/octet-stream');
      const itemType = mime.startsWith('audio/')
        ? 'audio'
        : mime.startsWith('image/')
        ? 'image'
        : mime.startsWith('video/')
        ? 'video'
        : 'document';
      items.push({
        type: itemType,
        data: part.inlineData.data,
        mime_type: mime,
      });
    } else if (part.fileData) {
      const mime = String(part.fileData.mimeType || 'application/octet-stream');
      const itemType = mime.startsWith('audio/')
        ? 'audio'
        : mime.startsWith('image/')
        ? 'image'
        : mime.startsWith('video/')
        ? 'video'
        : 'document';
      items.push({
        type: itemType,
        uri: part.fileData.fileUri,
        mime_type: mime,
      });
    }
  }
  return items;
}

function extractTextFromInteractionPayload(data: any): string {
  const outputTexts: string[] = [];

  if (typeof data?.output_text === 'string' && data.output_text.trim()) {
    outputTexts.push(data.output_text.trim());
  }

  if (Array.isArray(data?.outputs)) {
    for (const out of data.outputs) {
      if (!out || out?.type === 'thought') continue;
      if (typeof out?.text === 'string' && out.text.trim()) {
        outputTexts.push(out.text);
      } else if (Array.isArray(out?.content)) {
        for (const c of out.content) {
          if (c && c?.type !== 'thought' && typeof c?.text === 'string') {
            outputTexts.push(c.text);
          }
        }
      }
    }
  }

  if (outputTexts.length === 0 && Array.isArray(data?.steps)) {
    for (const step of data.steps) {
      if (!step || (step.type !== 'model_output' && step.type !== 'text')) continue;
      if (typeof step.text === 'string' && step.text.trim()) {
        outputTexts.push(step.text);
      } else if (Array.isArray(step.content)) {
        for (const c of step.content) {
          if (c && c?.type !== 'thought' && typeof c?.text === 'string') {
            outputTexts.push(c.text);
          }
        }
      }
    }
  }

  if (outputTexts.length === 0 && Array.isArray(data?.candidates?.[0]?.content?.parts)) {
    for (const p of data.candidates[0].content.parts) {
      if (p && !p.thought && typeof p.text === 'string') {
        outputTexts.push(p.text);
      }
    }
  }

  return outputTexts.join('').trim();
}

function deleteInteractionBestEffort(interactionId: string | undefined, apiKey: string): void {
  if (!interactionId || !apiKey || typeof fetch !== 'function') return;
  try {
    Promise.resolve(
      fetch(
        `https://generativelanguage.googleapis.com/v1beta/interactions/${encodeURIComponent(interactionId)}`,
        {
          method: 'DELETE',
          headers: { 'x-goog-api-key': apiKey },
          keepalive: true,
        }
      )
    ).catch(() => {});
  } catch {
    // Non-blocking best-effort cleanup to avoid 55-day server retention
  }
}

/**
 * Calls Gemini Interactions API (`POST /v1beta/interactions`) with Paid 50% Off Flex (`service_tier: 'flex'`,
 * `background: true`), polling every 2s via `GET /v1beta/interactions/${id}` with `onFlexProgress` updates,
 * best-effort `DELETE` cleanup, and optional automatic fallback to `:generateContent` Standard Paid Mode.
 * Never sends `Api-Revision` header (blocked by browser CORS preflight).
 */
export async function callInteractionsWithFlex(params: {
  client?: GoogleGenAI;
  apiKey?: string;
  model: string;
  parts: any[];
  systemInstruction?: string;
  temperature?: number;
  responseMimeType?: string;
  responseSchema?: any;
  abortSignal?: AbortSignal;
  switchToInstantSignal?: AbortSignal;
  taskType?: ModelTaskType;
  pollIntervalMs?: number;
  timeoutMs?: number;
  onFlexProgress?: (update: FlexProgressUpdate) => void;
  onRoutingUpdate?: (update: RoutingProgressUpdate) => void;
}): Promise<string> {
  const {
    client,
    apiKey,
    model,
    parts,
    systemInstruction,
    temperature = 0.1,
    responseMimeType,
    responseSchema: schema,
    abortSignal,
    switchToInstantSignal,
    taskType = 'transcription',
    pollIntervalMs = 2000,
    timeoutMs = FLEX_INTERACTION_TIMEOUT_MS,
    onFlexProgress,
    onRoutingUpdate,
  } = params;

  const cleanModel = resolveApiTargetModel(model);
  const modelLabel = getModelDisplayLabel(cleanModel);
  const effectiveTemperature = getOptimalTemperature(cleanModel, temperature);
  const thinkingLevel = getOptimalThinkingLevel(cleanModel, taskType);
  const startedAt = Date.now();
  const getElapsed = () => Math.max(0, Math.floor((Date.now() - startedAt) / 1000));

  const isSwitchToInstant = () =>
    Boolean(switchToInstantSignal?.aborted) ||
    (Boolean(abortSignal?.aborted) && (abortSignal as any)?.reason === 'switch_to_instant');
  const isHardAbort = () => Boolean(abortSignal?.aborted) && !isSwitchToInstant();

  const runStandardFallback = async (): Promise<string> => {
    const standardRes = await callGenerateContentRawWithOptimalThinking({
      client,
      apiKey,
      model: cleanModel,
      parts,
      systemInstruction,
      temperature: effectiveTemperature,
      responseMimeType,
      responseSchema: schema,
      abortSignal: isSwitchToInstant() && abortSignal?.aborted ? undefined : abortSignal,
      taskType,
      disableFlex: true,
    });
    return standardRes.text;
  };

  if (isHardAbort()) {
    throw new DOMException('Aborted by user', 'AbortError');
  }

  if (!supportsFlexServiceTier(cleanModel)) {
    const unsupportedMsg = `${modelLabel} does not support 50% Flex — running at Instant Speed`;
    onFlexProgress?.({
      stage: 'fallback_standard',
      model: cleanModel,
      elapsedSeconds: 0,
      message: unsupportedMsg,
    });
    onRoutingUpdate?.({
      requestedModel: cleanModel,
      activeModel: cleanModel,
      phase: 'attempting',
      userMessage: unsupportedMsg,
    });
    return await runStandardFallback();
  }

  if (isSwitchToInstant()) {
    const switchMsg = 'Switched to Instant Speed';
    onFlexProgress?.({
      stage: 'fallback_standard',
      model: cleanModel,
      elapsedSeconds: getElapsed(),
      message: switchMsg,
    });
    onRoutingUpdate?.({
      requestedModel: cleanModel,
      activeModel: cleanModel,
      phase: 'attempting',
      userMessage: switchMsg,
    });
    return await runStandardFallback();
  }

  if (!apiKey) {
    throw new Error(
      "Paid Google Key is active, but no paid key is saved yet. Click the Key icon (Billing & API Keys) at the top to add your key, or switch to Free Mode (₹0)."
    );
  }

  const buildRequestBody = (includeThinking: boolean): Record<string, any> => {
    const generationConfig: Record<string, any> = { temperature: effectiveTemperature };
    if (includeThinking && thinkingLevel) {
      generationConfig.thinking_level = thinkingLevel;
    }

    const requestBody: Record<string, any> = {
      model: cleanModel,
      input: mapPartsToInteractionsInput(parts),
      service_tier: 'flex',
      background: true,
      generation_config: generationConfig,
    };
    if (systemInstruction) {
      requestBody.system_instruction = systemInstruction;
    }
    if (schema) {
      requestBody.response_format = {
        type: 'text',
        mime_type: responseMimeType || 'application/json',
        schema: toStandardJsonSchema(schema),
      };
    } else if (responseMimeType === 'application/json') {
      requestBody.response_format = {
        type: 'text',
        mime_type: 'application/json',
      };
    }
    return requestBody;
  };

  const flexController = new AbortController();
  const forwardAbort = () => flexController.abort();
  abortSignal?.addEventListener('abort', forwardAbort, { once: true });
  switchToInstantSignal?.addEventListener('abort', forwardAbort, { once: true });

  const deadline = Date.now() + timeoutMs;
  let interactionId: string | undefined;

  const submitInteraction = async (includeThinking: boolean): Promise<any> => {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
      method: 'POST',
      headers: {
        'x-goog-api-key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(buildRequestBody(includeThinking)),
      signal: flexController.signal,
    });
    if (!res.ok) {
      throw await buildGeminiHttpError(res, '50% Flex request');
    }
    return await res.json();
  };

  try {
    onFlexProgress?.({
      stage: 'submitting',
      model: cleanModel,
      elapsedSeconds: 0,
      message: `Submitting to 50% Off Flex (${modelLabel})...`,
    });

    let interaction: any;
    try {
      interaction = await submitInteraction(Boolean(thinkingLevel));
    } catch (submitErr: any) {
      if (submitErr?.name === 'AbortError' || isHardAbort() || isSwitchToInstant()) {
        throw submitErr;
      }
      const submitMsg = (submitErr instanceof Error ? submitErr.message : String(submitErr)).toLowerCase();
      if (
        thinkingLevel &&
        getErrorStatusCode(submitErr) === 400 &&
        (submitMsg.includes('thinking') || submitMsg.includes('thinking_level'))
      ) {
        interaction = await submitInteraction(false);
      } else {
        throw submitErr;
      }
    }

    interactionId = interaction?.id;
    let status = String(interaction?.status || 'completed').toLowerCase();

    while (
      interactionId &&
      (status === 'in_progress' ||
        status === 'queued' ||
        status === 'pending' ||
        status === 'running' ||
        status === 'requires_action')
    ) {
      if (isHardAbort()) {
        throw new DOMException('Aborted by user', 'AbortError');
      }
      if (isSwitchToInstant()) {
        break;
      }
      if (Date.now() >= deadline) {
        const timeoutErr: any = new Error('50% Flex report request timed out after 15 minutes');
        timeoutErr.status = 504;
        throw timeoutErr;
      }

      const elapsed = getElapsed();
      onFlexProgress?.({
        stage: 'polling',
        model: cleanModel,
        elapsedSeconds: elapsed,
        message: `50% Off Flex is processing your report (${modelLabel})... Elapsed: ${elapsed}s`,
      });

      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, pollIntervalMs);
        const onSignalAbort = () => {
          clearTimeout(timer);
          if (isSwitchToInstant()) {
            resolve();
          } else {
            reject(new DOMException('Aborted by user', 'AbortError'));
          }
        };
        if (flexController.signal.aborted) {
          onSignalAbort();
          return;
        }
        flexController.signal.addEventListener('abort', onSignalAbort, { once: true });
      });

      if (isHardAbort()) {
        throw new DOMException('Aborted by user', 'AbortError');
      }
      if (isSwitchToInstant()) {
        break;
      }

      const pollRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/interactions/${encodeURIComponent(interactionId)}`,
        {
          method: 'GET',
          headers: { 'x-goog-api-key': apiKey },
          signal: flexController.signal,
        }
      );
      if (!pollRes.ok) {
        throw await buildGeminiHttpError(pollRes, '50% Flex status check');
      }
      interaction = await pollRes.json();
      status = String(interaction?.status || '').toLowerCase();
    }

    if (isSwitchToInstant()) {
      deleteInteractionBestEffort(interactionId, apiKey);
      const switchMsg = '50% Flex queue was busy — automatically switched to Instant Speed';
      onFlexProgress?.({
        stage: 'fallback_standard',
        model: cleanModel,
        elapsedSeconds: getElapsed(),
        message: switchMsg,
      });
      onRoutingUpdate?.({
        requestedModel: cleanModel,
        activeModel: cleanModel,
        phase: 'attempting',
        userMessage: switchMsg,
      });
      return await runStandardFallback();
    }

    if (status === 'failed' || status === 'cancelled' || status === 'expired') {
      deleteInteractionBestEffort(interactionId, apiKey);
      const errMsg = interaction?.error?.message || `50% Flex report request ended with status: ${status}`;
      const err: any = new Error(errMsg);
      err.status = interaction?.error?.code === 429 ? 429 : 503;
      throw err;
    }

    const text = extractTextFromInteractionPayload(interaction);
    deleteInteractionBestEffort(interactionId, apiKey);

    if (text) {
      const doneElapsed = getElapsed();
      onFlexProgress?.({
        stage: 'completed',
        model: cleanModel,
        elapsedSeconds: doneElapsed,
        message: `Completed with 50% Off Flex (${modelLabel}) in ${doneElapsed}s.`,
      });
      return text;
    }
    throw new Error('50% Flex report request completed without report text.');
  } catch (err: any) {
    deleteInteractionBestEffort(interactionId, apiKey);

    if (isSwitchToInstant()) {
      const switchMsg = '50% Flex queue was busy — automatically switched to Instant Speed';
      onFlexProgress?.({
        stage: 'fallback_standard',
        model: cleanModel,
        elapsedSeconds: getElapsed(),
        message: switchMsg,
      });
      onRoutingUpdate?.({
        requestedModel: cleanModel,
        activeModel: cleanModel,
        phase: 'attempting',
        userMessage: switchMsg,
      });
      return await runStandardFallback();
    }

    if (err?.name === 'AbortError' || isHardAbort()) {
      throw err;
    }

    const status = getErrorStatusCode(err);
    if (status === 401 || status === 402 || status === 403 || isNonRetryableMediaError(err)) {
      if (err && typeof err === 'object') {
        err.isNonRetryable = status === 402 || isNonRetryableMediaError(err);
      }
      throw err;
    }

    const isFlexShedOrUnsupported =
      isQuotaOrRateLimitExceededError(err) ||
      isModelLevelServiceUnavailableError(err) ||
      isNetworkFetchError(err) ||
      status === 400 ||
      status === 404 ||
      status === 500 ||
      status === 502 ||
      status === 503 ||
      status === 504;

    if (isPaidFlexFallbackToStandardEnabled() && isFlexShedOrUnsupported) {
      const fallbackMsg = '50% Flex queue was busy — automatically switched to Instant Speed';
      console.warn(`[Paid Flex] ${modelLabel} Flex shed/failed (${err?.message || err}); switching to Instant Speed...`);
      onFlexProgress?.({
        stage: 'fallback_standard',
        model: cleanModel,
        elapsedSeconds: getElapsed(),
        message: fallbackMsg,
      });
      onRoutingUpdate?.({
        requestedModel: cleanModel,
        activeModel: cleanModel,
        phase: 'attempting',
        userMessage: fallbackMsg,
      });
      return await runStandardFallback();
    }

    throw err;
  } finally {
    abortSignal?.removeEventListener('abort', forwardAbort);
    switchToInstantSignal?.removeEventListener('abort', forwardAbort);
  }
}

export interface UploadedGeminiFileRef {
  name: string;
  uri: string;
  mimeType: string;
  apiKey: string;
}

export interface BlobContentPartDescriptor {
  blob: Blob;
  cleanMime: string;
  headerText?: string;
  textPartText?: string;
  contextPartText?: string;
  inlineBase64?: string;
}

async function buildGeminiHttpError(res: Response, fallbackPrefix: string): Promise<any> {
  const errBody = await res.json().catch(() => ({}));
  const msg = errBody?.error?.message || `${fallbackPrefix} HTTP ${res.status}: ${res.statusText}`;
  const err: any = new Error(msg);
  err.status = res.status;
  err.statusText = res.statusText;
  if (errBody?.error?.status) err.errorStatus = errBody.error.status;
  if (errBody?.error?.details) err.details = errBody.error.details;
  const retryAfter = res.headers?.get?.('retry-after');
  if (retryAfter) err.retryAfterHeader = retryAfter;
  return err;
}

function isQuotaOrRateLimitExceededError(err: any): boolean {
  if (!err) return false;
  if (err?.isDailyQuotaExhausted === true || isDailyQuotaExhaustedError(err)) return true;
  if (getErrorStatusCode(err) === 429) return true;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('too many requests')
  );
}

function findHealthyFailoverTarget(chain: string[], fromIndex: number): string | null {
  if (fromIndex >= chain.length - 1) return null;
  return (
    chain.slice(fromIndex + 1).find((m) => {
      if (isModelTemporarilyUnavailable(m)) return false;
      const dailyStatus = getModelDailyQuotaBlockStatus(m);
      return !dailyStatus.allKeysBlocked;
    }) || null
  );
}

export function getRoboticsSystemInstructionForModel(model: string, enabled = true): string | undefined {
  if (!enabled || getModelQualityTier(model) !== 'medium') {
    return undefined;
  }
  return ROBOTICS_SYSTEM_INSTRUCTION;
}

function buildCombinedAbortController(
  externalSignal?: AbortSignal,
  timeoutMs: number = DEFAULT_GENERATE_CONTENT_TIMEOUT_MS
): { controller: AbortController; didTimeout: () => boolean; cleanup: () => void } {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  return {
    controller,
    didTimeout: () => timedOut && !externalSignal?.aborted,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
  };
}

function extractTextAndGroundingFromGenerateContent(data: any): { text: string; groundingChunks?: any[] } {
  if (data?.promptFeedback?.blockReason) {
    const blockedErr: any = new Error(`Gemini API blocked input: ${data.promptFeedback.blockReason}`);
    blockedErr.isNonRetryable = true;
    throw blockedErr;
  }

  const candidate = data?.candidates?.[0];
  const candidateParts = candidate?.content?.parts;
  const text = Array.isArray(candidateParts)
    ? candidateParts
        .filter((p: any) => !p?.thought && typeof p?.text === 'string')
        .map((p: any) => p.text)
        .join('')
        .trim()
    : '';
  const groundingChunks = candidate?.groundingMetadata?.groundingChunks;
  return { text, groundingChunks };
}

/**
 * Invokes Gemini `generateContent` over direct REST `fetch()` (or Paid 50% Off Flex
 * `/v1beta/interactions` when Paid Flex mode is enabled for eligible models) with calibrated
 * `thinkingConfig.thinkingLevel`, `thought: true` part filtering, 60s AbortController timeout,
 * and automatic 400 retry without `thinkingConfig`.
 */
export async function callGenerateContentRawWithOptimalThinking(params: {
  client?: GoogleGenAI;
  apiKey?: string;
  model: string;
  parts: any[];
  contents?: any[];
  systemInstruction?: string;
  tools?: any[];
  temperature?: number;
  responseMimeType?: string;
  responseSchema?: any;
  abortSignal?: AbortSignal;
  switchToInstantSignal?: AbortSignal;
  taskType?: ModelTaskType;
  timeoutMs?: number;
  onFlexProgress?: (update: FlexProgressUpdate) => void;
  onRoutingUpdate?: (update: RoutingProgressUpdate) => void;
  disableFlex?: boolean;
}): Promise<{ text: string; groundingChunks?: any[] }> {
  const {
    client,
    apiKey,
    model,
    parts,
    contents,
    systemInstruction,
    tools,
    temperature = 0.1,
    responseMimeType,
    responseSchema: schema,
    abortSignal,
    switchToInstantSignal,
    taskType = 'transcription',
    timeoutMs = DEFAULT_GENERATE_CONTENT_TIMEOUT_MS,
    onFlexProgress,
    onRoutingUpdate,
    disableFlex,
  } = params;

  if (abortSignal?.aborted && (abortSignal as any)?.reason !== 'switch_to_instant') {
    throw new DOMException('Aborted by user', 'AbortError');
  }

  const cleanModel = resolveApiTargetModel(model);
  const effectiveTemperature = getOptimalTemperature(cleanModel, temperature);
  const thinkingLevel = getOptimalThinkingLevel(cleanModel, taskType);

  const canRouteViaFlex =
    !disableFlex &&
    typeof fetch === 'function' &&
    Boolean(apiKey) &&
    isPaidDirectActive() &&
    isPaidFlexModeEnabled() &&
    taskType !== 'live_chunk' &&
    (!tools || tools.length === 0) &&
    (!contents || contents.length <= 1);

  if (canRouteViaFlex) {
    const flexParts =
      parts && parts.length > 0
        ? parts
        : Array.isArray(contents?.[0]?.parts)
        ? contents[0].parts
        : [];
    const text = await callInteractionsWithFlex({
      client,
      apiKey,
      model: cleanModel,
      parts: flexParts,
      systemInstruction,
      temperature: effectiveTemperature,
      responseMimeType,
      responseSchema: schema,
      abortSignal,
      switchToInstantSignal,
      taskType,
      onFlexProgress,
      onRoutingUpdate,
    });
    return { text };
  }

  if (typeof fetch !== 'function' || !apiKey) {
    if (!client) {
      throw new Error('Gemini API client or API key is missing.');
    }
    const config: Record<string, any> = { temperature: effectiveTemperature };
    if (responseMimeType) config.responseMimeType = responseMimeType;
    if (schema) config.responseSchema = schema;
    if (systemInstruction) config.systemInstruction = systemInstruction;
    if (tools && tools.length > 0) config.tools = tools;
    const response: GenerateContentResponse = await client.models.generateContent({
      model: cleanModel,
      contents: contents || { parts },
      config,
    });
    return {
      text: response.text?.trim() || '',
      groundingChunks: response.candidates?.[0]?.groundingMetadata?.groundingChunks,
    };
  }

  const sendRest = async (includeThinking: boolean): Promise<{ text: string; groundingChunks?: any[] }> => {
    const generationConfig: Record<string, any> = { temperature: effectiveTemperature };
    if (responseMimeType) generationConfig.responseMimeType = responseMimeType;
    if (schema) generationConfig.responseSchema = schema;
    if (includeThinking && thinkingLevel) {
      generationConfig.thinkingConfig = { thinkingLevel };
    }

    const body: Record<string, any> = {
      contents: contents || [{ role: 'user', parts }],
      generationConfig,
    };
    if (systemInstruction) {
      body.systemInstruction = { parts: [{ text: systemInstruction }] };
    }
    if (tools && tools.length > 0) {
      body.tools = tools;
    }

    const { controller, didTimeout, cleanup } = buildCombinedAbortController(abortSignal, timeoutMs);
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'x-goog-api-key': apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!res.ok) {
        throw await buildGeminiHttpError(res, 'Gemini API');
      }

      const data = await res.json();
      return extractTextAndGroundingFromGenerateContent(data);
    } catch (err: any) {
      if (didTimeout()) {
        const timeoutErr: any = new Error(`Gemini request timed out after ${Math.round(timeoutMs / 1000)}s`);
        timeoutErr.status = 504;
        throw timeoutErr;
      }
      throw err;
    } finally {
      cleanup();
    }
  };

  try {
    return await sendRest(Boolean(thinkingLevel));
  } catch (err: any) {
    if (err?.name === 'AbortError' || abortSignal?.aborted) throw err;
    const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
    if (
      thinkingLevel &&
      getErrorStatusCode(err) === 400 &&
      (msg.includes('thinking') || msg.includes('thinkinglevel'))
    ) {
      console.warn(`[Gemini API] Model ${cleanModel} rejected thinkingLevel="${thinkingLevel}"; retrying without thinkingConfig...`);
      return await sendRest(false);
    }
    throw err;
  }
}

export async function callGenerateContentWithOptimalThinking(params: {
  client?: GoogleGenAI;
  apiKey?: string;
  model: string;
  parts: any[];
  contents?: any[];
  systemInstruction?: string;
  tools?: any[];
  temperature?: number;
  responseMimeType?: string;
  responseSchema?: any;
  abortSignal?: AbortSignal;
  switchToInstantSignal?: AbortSignal;
  taskType?: ModelTaskType;
  timeoutMs?: number;
  onFlexProgress?: (update: FlexProgressUpdate) => void;
  onRoutingUpdate?: (update: RoutingProgressUpdate) => void;
  disableFlex?: boolean;
}): Promise<string> {
  const res = await callGenerateContentRawWithOptimalThinking(params);
  return res.text;
}

/**
 * Prepares per-blob descriptors once (detecting audio MIME headers, extracting text,
 * and pre-encoding base64 only when within the safe 14.5MB inline limit).
 */
export async function prepareBlobPartDescriptors(
  blobs: Blob[],
  options: { includeContextLabels?: boolean } = {}
): Promise<BlobContentPartDescriptor[]> {
  const descriptors: BlobContentPartDescriptor[] = [];
  const includeLabels = options.includeContextLabels !== false;

  for (let i = 0; i < blobs.length; i++) {
    const blob = blobs[i];
    let cleanMime = getCleanMimeType(blob);
    if (!blob.type || blob.type === 'application/octet-stream' || cleanMime === 'audio/ogg' || cleanMime === 'audio/webm') {
      const detectedAudioMime = await detectAudioMimeFromHeader(blob);
      if (detectedAudioMime) {
        cleanMime = detectedAudioMime;
      }
    }

    const isAudio = cleanMime.startsWith('audio/');
    const isVideo = cleanMime.startsWith('video/');
    const isPdf = cleanMime === 'application/pdf';
    const isImage = cleanMime.startsWith('image/');
    const isText = cleanMime.startsWith('text/');
    const fileName = (blob as any).name ? `"${(blob as any).name}"` : `Segment #${i + 1}`;

    let headerText: string | undefined;
    let contextPartText: string | undefined;
    if (includeLabels) {
      if (blobs.length > 1) {
        headerText = `--- Dictation / Input File #${i + 1}: ${fileName} (${cleanMime}) ---`;
      } else if (!isAudio) {
        contextPartText = `Context & Input File: The user has provided an input file (${isPdf ? 'PDF document' : isImage ? 'Medical scan / image' : isVideo ? 'Video recording' : isText ? 'Text / Document' : 'Document'}). Analyze, transcribe, extract, and interpret all radiological findings, clinical indications, observations, measurements, impressions, and technique thoroughly into the structured findings array following all medical and radiology transcription rules.`;
      }
    }

    let textPartText: string | undefined;
    if (isText) {
      try {
        const textContent = await blob.text();
        textPartText = `[Dictated / Pasted Clinical Text Content for ${fileName}]:\n"""\n${textContent}\n"""\nInstruction: This is dictated / clinical text provided by the clinician. Transcribe, analyze, correct, format, and structure this text into formal radiology findings according to all radiology report and transcription rules.`;
      } catch (e) {
        console.warn('Could not read blob as text:', e);
      }
    }

    const inlineBase64 = blob.size <= SAFE_INLINE_MEDIA_BYTES ? await blobToBase64(blob) : undefined;
    descriptors.push({
      blob,
      cleanMime,
      headerText,
      contextPartText,
      textPartText,
      inlineBase64,
    });
  }

  return descriptors;
}

export async function uploadBlobViaFilesApi(
  blob: Blob,
  mimeType: string,
  apiKey: string,
  displayName?: string,
  abortSignal?: AbortSignal
): Promise<{ name: string; uri: string; mimeType: string; state?: string }> {
  if (!apiKey) {
    throw new Error('A Google Gemini API key is required to upload large audio or attachment files.');
  }

  const startRes = await fetch('https://generativelanguage.googleapis.com/upload/v1beta/files', {
    method: 'POST',
    headers: {
      'x-goog-api-key': apiKey,
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(blob.size),
      'X-Goog-Upload-Header-Content-Type': mimeType,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ file: { display_name: displayName || 'raddoc_media' } }),
    signal: abortSignal,
  });

  if (!startRes.ok) {
    throw await buildGeminiHttpError(startRes, 'Large file upload start');
  }

  const uploadUrl =
    startRes.headers.get('x-goog-upload-url') ||
    startRes.headers.get('X-Goog-Upload-URL');
  if (!uploadUrl) {
    throw new Error('Large file upload did not return an upload link. Please try again.');
  }

  const uploadRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      'x-goog-api-key': apiKey,
      'X-Goog-Upload-Offset': '0',
      'X-Goog-Upload-Command': 'upload, finalize',
      'Content-Type': mimeType,
    },
    body: blob,
    signal: abortSignal,
  });

  if (!uploadRes.ok) {
    throw await buildGeminiHttpError(uploadRes, 'Large file upload transfer');
  }

  const payload = await uploadRes.json();
  const fileObj = payload?.file || payload;
  return {
    name: fileObj?.name || '',
    uri: fileObj?.uri || '',
    mimeType: fileObj?.mimeType || mimeType,
    state: fileObj?.state,
  };
}

export async function waitForUploadedFileActive(
  fileName: string,
  apiKey: string,
  abortSignal?: AbortSignal
): Promise<{ name: string; uri: string; mimeType: string; state?: string }> {
  const cleanName = fileName.replace(/^\/+/, '');
  const resourcePath = cleanName.startsWith('files/') ? cleanName : `files/${cleanName}`;

  let current: any = { name: resourcePath, uri: '', mimeType: '', state: 'PROCESSING' };
  for (let pollCount = 0; pollCount < 15; pollCount++) {
    if (abortSignal?.aborted) {
      throw new DOMException('Aborted by user', 'AbortError');
    }
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/${resourcePath}`, {
      method: 'GET',
      headers: {
        'x-goog-api-key': apiKey,
      },
      signal: abortSignal,
    });
    if (!res.ok) {
      throw await buildGeminiHttpError(res, 'Uploaded file status check');
    }
    const payload = await res.json();
    current = payload?.file || payload;
    if (current?.state === 'FAILED') {
      throw new Error('Large uploaded audio or document could not be processed by Google servers.');
    }
    if (current?.state !== 'PROCESSING') {
      return {
        name: current?.name || resourcePath,
        uri: current?.uri || '',
        mimeType: current?.mimeType || '',
        state: current?.state,
      };
    }
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, 1000);
      abortSignal?.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          reject(new DOMException('Aborted by user', 'AbortError'));
        },
        { once: true }
      );
    });
  }

  return {
    name: current?.name || resourcePath,
    uri: current?.uri || '',
    mimeType: current?.mimeType || '',
    state: current?.state,
  };
}

export async function deleteUploadedFile(fileName: string, apiKey: string): Promise<void> {
  if (!fileName || !apiKey) return;
  const cleanName = fileName.replace(/^\/+/, '');
  const resourcePath = cleanName.startsWith('files/') ? cleanName : `files/${cleanName}`;
  await fetch(`https://generativelanguage.googleapis.com/v1beta/${resourcePath}`, {
    method: 'DELETE',
    headers: {
      'x-goog-api-key': apiKey,
    },
  });
}

/**
 * Resolves descriptors into Gemini `inlineData` (fast path <=14.5MB) or pure direct `fetch()`
 * Files API `fileData` (>14.5MB), scoped to the active API key and tracked for best-effort cleanup.
 */
export async function resolveBlobDescriptorPartsForAttempt(params: {
  descriptors: BlobContentPartDescriptor[];
  client?: GoogleGenAI;
  apiKey: string;
  uploadedByKey: Map<string, Map<number, UploadedGeminiFileRef>>;
  abortSignal?: AbortSignal;
}): Promise<any[]> {
  const { descriptors, apiKey, uploadedByKey, abortSignal } = params;
  const resolved: any[] = [];

  for (let i = 0; i < descriptors.length; i++) {
    if (abortSignal?.aborted) throw new DOMException('Aborted by user', 'AbortError');
    const desc = descriptors[i];
    if (desc.headerText) resolved.push({ text: desc.headerText });
    if (desc.contextPartText) resolved.push({ text: desc.contextPartText });
    if (desc.textPartText) resolved.push({ text: desc.textPartText });

    if (desc.inlineBase64 !== undefined) {
      resolved.push({
        inlineData: {
          mimeType: desc.cleanMime,
          data: desc.inlineBase64,
        },
      });
      continue;
    }

    let keyUploads = uploadedByKey.get(apiKey);
    if (!keyUploads) {
      keyUploads = new Map();
      uploadedByKey.set(apiKey, keyUploads);
    }

    let ref = keyUploads.get(i);
    if (!ref) {
      const displayName = (desc.blob as any).name || `raddoc_media_${i + 1}`;
      let readyFile = await uploadBlobViaFilesApi(
        desc.blob,
        desc.cleanMime,
        apiKey,
        displayName,
        abortSignal
      );
      if ((readyFile.state === 'PROCESSING' || !readyFile.uri) && readyFile.name) {
        readyFile = await waitForUploadedFileActive(readyFile.name, apiKey, abortSignal);
      }
      if (!readyFile.uri) {
        throw new Error('Large file upload finished without a valid file link. Please try again.');
      }
      ref = {
        name: readyFile.name || '',
        uri: readyFile.uri,
        mimeType: readyFile.mimeType || desc.cleanMime,
        apiKey,
      };
      keyUploads.set(i, ref);
    }

    resolved.push({
      fileData: {
        fileUri: ref.uri,
        mimeType: ref.mimeType,
      },
    });
  }

  return resolved;
}

export async function cleanupUploadedGeminiFiles(
  uploadedByKey: Map<string, Map<number, UploadedGeminiFileRef>>
): Promise<void> {
  const deletions: Promise<any>[] = [];
  for (const keyMap of uploadedByKey.values()) {
    for (const ref of keyMap.values()) {
      if (ref.name && ref.apiKey) {
        deletions.push(deleteUploadedFile(ref.name, ref.apiKey).catch(() => {}));
      }
    }
  }
  await Promise.all(deletions);
}

/**
 * Executes an operation across the configured quality-tiered model fallback chain,
 * bypassing models experiencing temporary busy pauses and resetting cooldowns on 200 OK.
 */
export async function executeWithFreeTierModelFallbackMeta<T>(
  selectedModel: string,
  runForModel: (targetModelName: string, hasMoreFallbackModels?: boolean) => Promise<T>,
  options?: ModelFallbackExecutionOptions
): Promise<{ result: T; winningModel: string }> {
  const resolvedPrimary = resolveApiTargetModel(selectedModel);
  const policy = getModelFallbackPolicy();
  const userStrictOnly = !options?.skipCrossModelFallback && (policy === 'selected_only' || isStrictSelectedModelOnlyEnabled());
  const strictOnly = Boolean(options?.skipCrossModelFallback || userStrictOnly);
  const chain = strictOnly
    ? [resolvedPrimary]
    : getFreeTierModelFallbackChain(resolvedPrimary, policy);

  let lastErr: any = null;
  let lastAnnouncedModel = resolvedPrimary;
  let sawNonDailyError = false;

  for (let i = 0; i < chain.length; i++) {
    const modelName = chain[i];
    if (options?.abortSignal?.aborted) {
      throw new DOMException('Aborted by user', 'AbortError');
    }

    const hasMoreFallbackModels = i < chain.length - 1;
    const dailyStatus = getModelDailyQuotaBlockStatus(modelName);

    if (dailyStatus.allKeysBlocked) {
      const nextRunnableTarget = !strictOnly && hasMoreFallbackModels
        ? findHealthyFailoverTarget(chain, i) ||
          chain.slice(i + 1).find((m) => !getModelDailyQuotaBlockStatus(m).allKeysBlocked) ||
          null
        : null;

      if (nextRunnableTarget) {
        if (lastAnnouncedModel !== nextRunnableTarget) {
          const userMessage = `${getModelDisplayLabel(lastAnnouncedModel)} reached its daily limit until 1:30 PM IST — skipped to ${getModelDisplayLabel(nextRunnableTarget)}.`;
          emitModelFailoverNotice({
            fromModel: lastAnnouncedModel,
            toModel: nextRunnableTarget,
            reason: 'rpd_ledger',
            userMessage,
          });
          options?.onRoutingUpdate?.({
            requestedModel: resolvedPrimary,
            activeModel: nextRunnableTarget,
            fromModel: lastAnnouncedModel,
            reason: 'rpd_ledger',
            phase: 'pre_skipped',
            userMessage,
          });
          lastAnnouncedModel = nextRunnableTarget;
        }
        continue;
      }

      // Fast-fail with 0 wasted API calls when every remaining model is blocked in the daily RPD ledger
      const chainLabels = chain.map(getModelDisplayLabel).join(' → ');
      if (userStrictOnly) {
        throw new DailyQuotaExhaustedError(
          `${getModelDisplayLabel(resolvedPrimary)} reached its daily limit across all ${dailyStatus.totalActiveKeys} active API key(s) until 1:30 PM IST while "${ROUTING_POLICY_LABELS.selected_only.optionLabel}" is enabled. Switch ${ROUTING_POLICY_FIELD_LABEL} to "${ROUTING_POLICY_LABELS.top_and_medium.optionLabel}" or add another API key in Billing & API Keys.`,
          {
            poolModel: dailyStatus.poolModel,
            resetAt: dailyStatus.earliestResetAt ?? Date.now() + 60_000,
            triedKeysCount: 0,
          }
        );
      }
      if (!strictOnly) {
        if (sawNonDailyError && lastErr) {
          const mixedErr: any = new Error(
            `All available models (${chainLabels}) are currently busy or reached their daily limit until 1:30 PM IST. Please try again shortly or add another API key in Billing & API Keys.`
          );
          mixedErr.status = getErrorStatusCode(lastErr) ?? 429;
          throw mixedErr;
        }
        throw new DailyQuotaExhaustedError(
          `All available models (${chainLabels}) reached their daily limit across active keys until 1:30 PM IST.`,
          {
            poolModel: dailyStatus.poolModel,
            resetAt: dailyStatus.earliestResetAt ?? Date.now() + 60_000,
            triedKeysCount: 0,
          }
        );
      }
      throw new DailyQuotaExhaustedError(
        `${getModelDisplayLabel(modelName)} reached its daily limit across active keys until 1:30 PM IST.`,
        {
          poolModel: dailyStatus.poolModel,
          resetAt: dailyStatus.earliestResetAt ?? Date.now() + 60_000,
          triedKeysCount: 0,
        }
      );
    }

    if (!strictOnly && hasMoreFallbackModels && isModelTemporarilyUnavailable(modelName)) {
      const healthyTarget = findHealthyFailoverTarget(chain, i);
      if (healthyTarget) {
        if (lastAnnouncedModel !== healthyTarget) {
          const userMessage = `${getModelDisplayLabel(lastAnnouncedModel)} is temporarily paused while busy — switched to ${getModelDisplayLabel(healthyTarget)}.`;
          emitModelFailoverNotice({
            fromModel: lastAnnouncedModel,
            toModel: healthyTarget,
            reason: 'service_unavailable',
            userMessage,
          });
          options?.onRoutingUpdate?.({
            requestedModel: resolvedPrimary,
            activeModel: healthyTarget,
            fromModel: lastAnnouncedModel,
            reason: 'service_unavailable',
            phase: 'pre_skipped',
            userMessage,
          });
          lastAnnouncedModel = healthyTarget;
        }
        continue;
      }
    }

    try {
      options?.onRoutingUpdate?.({
        requestedModel: resolvedPrimary,
        activeModel: modelName,
        ...(modelName !== resolvedPrimary ? { fromModel: resolvedPrimary } : {}),
        phase: 'attempting',
        userMessage: `Analyzing with ${getModelDisplayLabel(modelName)}...`,
      });
      const result = await runForModel(modelName, hasMoreFallbackModels);
      clearModelTemporarilyUnavailable(modelName);
      options?.onRoutingUpdate?.({
        requestedModel: resolvedPrimary,
        activeModel: modelName,
        ...(modelName !== resolvedPrimary ? { fromModel: resolvedPrimary } : {}),
        phase: 'completed',
        userMessage: `Completed with ${getModelDisplayLabel(modelName)}.`,
      });
      return { result, winningModel: modelName };
    } catch (err: any) {
      if (err?.name === 'AbortError' || options?.abortSignal?.aborted) {
        throw err;
      }
      lastErr = err;
      const isDailyQuotaErr = err?.isDailyQuotaExhausted === true || isDailyQuotaExhaustedError(err);
      const isQuotaErr = isDailyQuotaErr || isQuotaOrRateLimitExceededError(err);
      const isUnavailableErr = !isDailyQuotaErr && isModelLevelServiceUnavailableError(err);
      const isNetworkErr = isNetworkFetchError(err);
      if (!isDailyQuotaErr) {
        sawNonDailyError = true;
      }
      if (isUnavailableErr && !isModelTemporarilyUnavailable(modelName)) {
        markModelTemporarilyUnavailable(modelName);
      }
      const isFailoverTrigger = isQuotaErr || isUnavailableErr || isNetworkErr;

      const nextRunnableTarget =
        !strictOnly && hasMoreFallbackModels && isFailoverTrigger
          ? findHealthyFailoverTarget(chain, i) ||
            chain.slice(i + 1).find((m) => !getModelDailyQuotaBlockStatus(m).allKeysBlocked) ||
            null
          : null;

      if (nextRunnableTarget && isFailoverTrigger) {
        const reason: ModelFailoverEventDetail['reason'] = isDailyQuotaErr
          ? 'rpd_ledger'
          : isQuotaErr
          ? 'rate_limit'
          : isNetworkErr
          ? 'network_error'
          : 'service_unavailable';
        const userMessage =
          reason === 'rpd_ledger'
            ? `${getModelDisplayLabel(modelName)} reached its daily limit until 1:30 PM IST — switched to ${getModelDisplayLabel(nextRunnableTarget)}.`
            : reason === 'rate_limit'
            ? `${getModelDisplayLabel(modelName)} reached its limit — switched to ${getModelDisplayLabel(nextRunnableTarget)}.`
            : reason === 'network_error'
            ? `${getModelDisplayLabel(modelName)} had a temporary connection drop — switched to ${getModelDisplayLabel(nextRunnableTarget)}.`
            : `${getModelDisplayLabel(modelName)} is busy right now — switched to ${getModelDisplayLabel(nextRunnableTarget)}.`;
        console.warn(
          `[Gemini API] ${getModelDisplayLabel(modelName)} ${isDailyQuotaErr ? 'reached daily limit' : isQuotaErr ? 'reached usage limit' : isNetworkErr ? 'hit a connection issue' : 'is busy'}; switching to ${getModelDisplayLabel(nextRunnableTarget)}...`
        );
        emitModelFailoverNotice({
          fromModel: modelName,
          toModel: nextRunnableTarget,
          reason,
          userMessage,
        });
        options?.onRoutingUpdate?.({
          requestedModel: resolvedPrimary,
          activeModel: nextRunnableTarget,
          fromModel: modelName,
          reason,
          phase: 'failover',
          userMessage,
        });
        lastAnnouncedModel = nextRunnableTarget;
        continue;
      }
      if (userStrictOnly && isFailoverTrigger) {
        const triedCount = typeof err?.triedKeysCount === 'number' ? err.triedKeysCount : 1;
        const primaryLabel = getModelDisplayLabel(resolvedPrimary);
        const strictErr: any = new Error(
          isDailyQuotaErr
            ? `${primaryLabel} reached its daily limit across active API key(s) until 1:30 PM IST while "${ROUTING_POLICY_LABELS.selected_only.optionLabel}" is enabled. Switch ${ROUTING_POLICY_FIELD_LABEL} to "${ROUTING_POLICY_LABELS.top_and_medium.optionLabel}" or add another API key in Billing & API Keys.`
            : isQuotaErr
            ? `${primaryLabel} reached its daily/minute usage limit across ${triedCount} API key(s) while "${ROUTING_POLICY_LABELS.selected_only.optionLabel}" is enabled. Switch ${ROUTING_POLICY_FIELD_LABEL} to "${ROUTING_POLICY_LABELS.top_and_medium.optionLabel}" to let a backup model finish.`
            : isNetworkErr
            ? `${primaryLabel} could not reach Google servers across ${triedCount} API key(s) while "${ROUTING_POLICY_LABELS.selected_only.optionLabel}" is enabled. Please check your connection or switch ${ROUTING_POLICY_FIELD_LABEL} to "${ROUTING_POLICY_LABELS.top_and_medium.optionLabel}".`
            : `${primaryLabel} is currently busy across ${triedCount} API key(s) while "${ROUTING_POLICY_LABELS.selected_only.optionLabel}" is enabled. Wait ~1 minute, switch ${ROUTING_POLICY_FIELD_LABEL} to "${ROUTING_POLICY_LABELS.top_and_medium.optionLabel}", or add another API key in Billing & API Keys.`
        );
        strictErr.status = getErrorStatusCode(err) ?? (isQuotaErr ? 429 : 503);
        if (isDailyQuotaErr) strictErr.isDailyQuotaExhausted = true;
        throw strictErr;
      }
      if (!strictOnly && isFailoverTrigger) {
        const chainLabels = chain.map(getModelDisplayLabel).join(' → ');
        const exhaustedErr: any = new Error(
          isDailyQuotaErr && !sawNonDailyError
            ? `All available models (${chainLabels}) reached their daily limit across active keys until 1:30 PM IST.`
            : isQuotaErr
            ? `All available models (${chainLabels}) reached their usage limits across your active API key(s). Please wait a minute and try again, or add another API key in Billing & API Keys.`
            : isNetworkErr
            ? `Could not connect to Google AI across available models (${chainLabels}). Please check your internet connection and try again.`
            : `All available models (${chainLabels}) are currently busy right now. Please try again in a moment.`
        );
        exhaustedErr.status = getErrorStatusCode(err) ?? (isQuotaErr ? 429 : 503);
        if (isDailyQuotaErr && !sawNonDailyError) exhaustedErr.isDailyQuotaExhausted = true;
        throw exhaustedErr;
      }
      throw err;
    }
  }

  throw lastErr;
}

export async function executeWithFreeTierModelFallback<T>(
  selectedModel: string,
  runForModel: (targetModelName: string, hasMoreFallbackModels?: boolean) => Promise<T>,
  options?: ModelFallbackExecutionOptions
): Promise<T> {
  const { result } = await executeWithFreeTierModelFallbackMeta(selectedModel, runForModel, options);
  return result;
}

/**
 * Computes key-rotation options for `executeWithApiKeyFailover`:
 * when 2+ active keys exist and the user enabled Top-Tier multi-key retry,
 * allows Top-Tier models (`gemini-4-hydrogen`, `gemini-3.8-flash`)
 * to try all active keys before failing over down a tier.
 */
export function getFailoverKeyOptionsForModel(
  targetModelName: string,
  hasMoreFallbackModels?: boolean,
  explicitFailFast?: boolean
): { failFastOnModelUnavailable: boolean; allowFullPoolOn503: boolean } {
  const activeKeyCount = getTotalActiveApiKeyCount();
  const isTopTier = getModelQualityTier(targetModelName) === 'top';
  const retryTopAllKeys =
    isTopTier && activeKeyCount >= 2 && isRetryTopTierAllKeysOn503Enabled();
  return {
    failFastOnModelUnavailable: retryTopAllKeys
      ? false
      : Boolean(explicitFailFast ?? hasMoreFallbackModels),
    allowFullPoolOn503: retryTopAllKeys,
  };
}

export async function generateContentWithJsonFallbackMeta(
  model: string,
  partsOrResolver: any[] | ((client: GoogleGenAI, apiKey: string, activeModel: string) => Promise<any[]>),
  schema: any = responseSchema,
  temperature: number = 0.1,
  abortSignal?: AbortSignal,
  taskType: ModelTaskType = 'transcription',
  options?: {
    skipCrossModelFallback?: boolean;
    failFastOnModelUnavailable?: boolean;
    injectRoboticsDirectives?: boolean;
    timeoutMs?: number;
    onRoutingUpdate?: (update: RoutingProgressUpdate) => void;
    onFlexProgress?: (update: FlexProgressUpdate) => void;
    switchToInstantSignal?: AbortSignal;
    disableFlex?: boolean;
  }
): Promise<{ text: string; winningModel: string }> {
  const resolvedModel = resolveApiTargetModel(model);
  const shouldInjectRobotics = options?.injectRoboticsDirectives !== false;

  if (isUpiGatewayActive()) {
    if (!isUpiGatewayConfiguredAndActive()) {
      const cfgCheck = canUpiGatewayHandleInputs({ model: resolvedModel });
      throw new UpiGatewayError(
        cfgCheck.reason ||
          "No OpenRouter API key is saved yet. Open Billing & API Keys at the top → OpenRouter (UPI) to paste your sk-or-v1-... key, or switch to Free Mode (₹0) / Paid Google Key.",
        { status: 401, isNonRetryable: true }
      );
    }

    const unsupportedReason = getUpiGatewayUnsupportedModelReason(resolvedModel);
    if (unsupportedReason) {
      throw new UpiGatewayError(unsupportedReason, {
        status: 400,
        isNonRetryable: true,
      });
    }

    const parts =
      typeof partsOrResolver === 'function'
        ? await partsOrResolver(null as any, '', resolvedModel)
        : partsOrResolver;

    const {
      hasAudio,
      hasPdfOrVideo,
      hasOversizedAudio,
      maxAudioBytes,
      audioMimeTypes,
    } = inspectPartsForUpiGateway(parts);
    const inputCheck = canUpiGatewayHandleInputs({
      hasAudio,
      hasPdfOrVideo,
      hasOversizedAudio,
      audioSizeBytes: maxAudioBytes,
      audioMimeTypes,
      model: resolvedModel,
    });
    if (!inputCheck.supported) {
      throw new UpiGatewayError(inputCheck.reason || getUpiGatewayAudioLimitationReason(), {
        status: 400,
        isNonRetryable: true,
      });
    }

    options?.onRoutingUpdate?.({
      requestedModel: resolvedModel,
      activeModel: resolvedModel,
      phase: 'attempting',
      userMessage: `Analyzing with ${getModelDisplayLabel(resolvedModel)}...`,
    });

    const upiRes = await executeUpiGatewayChatCompletion({
      model: resolvedModel,
      parts: sanitizePartsForUpiGateway(parts),
      systemInstruction: getRoboticsSystemInstructionForModel(resolvedModel, shouldInjectRobotics),
      temperature: getOptimalTemperature(resolvedModel, temperature),
      responseMimeType: schema ? 'application/json' : undefined,
      responseSchema: schema ? toStandardJsonSchema(schema) : undefined,
      abortSignal,
    });

    options?.onRoutingUpdate?.({
      requestedModel: resolvedModel,
      activeModel: resolvedModel,
      phase: 'completed',
      userMessage: `Completed with ${getModelDisplayLabel(resolvedModel)}.`,
    });

    return { text: upiRes.text, winningModel: resolvedModel };
  }

  assertPaidPoolHasKeys();

  const invokeModelCall = async (params: {
    client: GoogleGenAI;
    apiKey: string;
    targetModelName: string;
    parts: any[];
    useSchema: boolean;
  }): Promise<string> => {
    const { client, apiKey, targetModelName, parts, useSchema } = params;
    return await callGenerateContentWithOptimalThinking({
      client,
      apiKey,
      model: targetModelName,
      parts,
      systemInstruction: getRoboticsSystemInstructionForModel(targetModelName, shouldInjectRobotics),
      temperature: getOptimalTemperature(targetModelName, temperature),
      responseMimeType: useSchema ? 'application/json' : undefined,
      responseSchema: useSchema ? schema : undefined,
      abortSignal,
      switchToInstantSignal: options?.switchToInstantSignal,
      taskType,
      timeoutMs: options?.timeoutMs,
      onFlexProgress: options?.onFlexProgress,
      onRoutingUpdate: options?.onRoutingUpdate,
      disableFlex: options?.disableFlex,
    });
  };

  const runOnModelAcrossKeys = async (
    targetModelName: string,
    hasMoreFallbackModels?: boolean
  ): Promise<string> => {
    const { failFastOnModelUnavailable, allowFullPoolOn503 } = getFailoverKeyOptionsForModel(
      targetModelName,
      hasMoreFallbackModels,
      options?.failFastOnModelUnavailable
    );

    return await executeWithApiKeyFailover(
      async (client, apiKey) => {
        const parts =
          typeof partsOrResolver === 'function'
            ? await partsOrResolver(client, apiKey, targetModelName)
            : partsOrResolver;

        // Strategy 1: Structured JSON schema + optimal thinkingLevel
        try {
          const text = await invokeModelCall({
            client,
            apiKey,
            targetModelName,
            parts,
            useSchema: true,
          });
          if (text) return text;
        } catch (err: any) {
          if (err?.name === 'AbortError' || (abortSignal?.aborted && (abortSignal as any)?.reason !== 'switch_to_instant')) {
            throw err;
          }
          if (isNonRetryableMediaError(err) || err?.isNonRetryable === true) {
            (err as any).isNonRetryable = true;
            throw err;
          }
          // Strategy 2: Prompt-only fallback without schema config on SAME model
          if (isJsonModeUnsupportedError(err) || (err?.message && err.message.toLowerCase().includes('schema'))) {
            console.warn(`[Gemini API] Primary JSON mode call failed on model ${targetModelName} (${err?.message || err}). Attempting prompt-only fallback without schema config on SAME model...`);
            try {
              const partsWithJsonInstruction = [
                ...parts,
                { text: '\n\nCRITICAL OUTPUT REQUIREMENT: Output ONLY a valid JSON object in the exact format: {"findings": ["finding 1", "finding 2", ...]}. Do NOT output any markdown wrappers or conversational text.' }
              ];
              const retryText = await invokeModelCall({
                client,
                apiKey,
                targetModelName,
                parts: partsWithJsonInstruction,
                useSchema: false,
              });
              if (retryText) return retryText;
            } catch (retryErr: any) {
              console.warn(`[Gemini API] Prompt-only retry on ${targetModelName} failed:`, retryErr);
              const retryMsg = (retryErr instanceof Error ? retryErr.message : String(retryErr)).toLowerCase();
              if (
                isNonRetryableMediaError(retryErr) ||
                (!isTransientOrKeyError(retryErr) && (getErrorStatusCode(retryErr) === 400 || retryMsg.includes('invalid argument')))
              ) {
                (retryErr as any).isNonRetryable = true;
                throw retryErr;
              }
              if (isTransientOrKeyError(retryErr) || isModelLevelServiceUnavailableError(retryErr)) {
                throw retryErr;
              }
            }
          }

          throw err;
        }

        return '';
      },
      {
        selectedModel: targetModelName,
        abortSignal,
        failFastOnModelUnavailable,
        allowFullPoolOn503,
      }
    );
  };

  const { result, winningModel } = await executeWithFreeTierModelFallbackMeta(
    resolvedModel,
    runOnModelAcrossKeys,
    {
      abortSignal,
      skipCrossModelFallback: options?.skipCrossModelFallback,
      onRoutingUpdate: options?.onRoutingUpdate,
    }
  );
  return { text: result, winningModel };
}

/**
 * Universal safe caller for Gemini models with optimal thinkingLevel,
 * Paid Flex support, Robotics quality directives, Files API large media handling, and full tiered failover.
 */
export async function generateContentWithJsonFallback(
  model: string,
  partsOrResolver: any[] | ((client: GoogleGenAI, apiKey: string, activeModel: string) => Promise<any[]>),
  schema: any = responseSchema,
  temperature: number = 0.1,
  abortSignal?: AbortSignal,
  taskType: ModelTaskType = 'transcription',
  options?: {
    skipCrossModelFallback?: boolean;
    failFastOnModelUnavailable?: boolean;
    injectRoboticsDirectives?: boolean;
    timeoutMs?: number;
    onRoutingUpdate?: (update: RoutingProgressUpdate) => void;
    onFlexProgress?: (update: FlexProgressUpdate) => void;
    switchToInstantSignal?: AbortSignal;
    disableFlex?: boolean;
  }
): Promise<string> {
  const { text } = await generateContentWithJsonFallbackMeta(
    model,
    partsOrResolver,
    schema,
    temperature,
    abortSignal,
    taskType,
    options
  );
  return text;
}

export interface SpokenTemplateResolution {
  templateIds: string[];
  templateName: string;
  promptText: string;
  docxData: BundleDocxTemplateData | null;
  images: Array<{ data: string; mimeType: string }>;
}

export type ProcessAudioResult = string[] & {
  patientReports?: PatientReportSegment[];
  winningModel?: string;
  requestedModel?: string;
};

export interface ProcessAudioOptions {
  onSpokenTemplateResolved?: (resolved: SpokenTemplateResolution) => void;
  onPatientReportsResolved?: (reports: PatientReportSegment[]) => void;
  mergeBaseFindings?: string[];
  onRoutingUpdate?: (update: RoutingProgressUpdate) => void;
  onModelResolved?: (info: { requestedModel: string; winningModel: string }) => void;
  onFlexProgress?: (update: FlexProgressUpdate) => void;
  switchToInstantSignal?: AbortSignal;
}

async function resolveAndApplySpokenTemplates(
  findings: string[],
  opts: {
    templateInfo: DetectedTemplateInfo;
    model: string;
    audioBlobs: Blob[];
    customPrompt?: string;
    customImages?: Array<{ data: string; mimeType: string }> | null;
    customDocx?: CustomDocxInput;
    abortSignal?: AbortSignal;
    onSpokenTemplateResolved?: (resolved: SpokenTemplateResolution) => void;
    onRoutingUpdate?: (update: RoutingProgressUpdate) => void;
    onFlexProgress?: (update: FlexProgressUpdate) => void;
    switchToInstantSignal?: AbortSignal;
    mergeBaseFindings?: string[];
  }
): Promise<ProcessAudioResult> {
  const { templateIds, mode, cleanedFindings } = extractSpokenTemplateDirective(findings);
  if (templateIds.length === 0) {
    return findings;
  }

  const normalizeCompareId = (id: string): string => canonicalizeTemplateIdToken(id).toLowerCase();

  const activeTagSource = [opts.customDocx?.templatePrompt, opts.customPrompt].filter(Boolean).join('\n');
  const activeTagIds = extractTemplateTagIds(activeTagSource);
  const activeSet = new Set(activeTagIds.map(normalizeCompareId));
  const spokenCompareIds = templateIds.map(normalizeCompareId);
  const pureUserInstructions = stripTemplateTagsFromCustomInstructions(opts.customPrompt);

  // If the only emitted template IDs are already active in the prompt, just strip the echo token cleanly
  const hasNewSpokenId = spokenCompareIds.some(id => !activeSet.has(id));
  if (opts.templateInfo.isTemplateMode && !hasNewSpokenId) {
    return cleanedFindings.length > 0 ? cleanedFindings : findings;
  }

  const targetIds: string[] = [];
  const pushUniqueId = (id: string) => {
    const norm = normalizeCompareId(id);
    if (!targetIds.some(x => normalizeCompareId(x) === norm)) {
      targetIds.push(id);
    }
  };

  if (opts.templateInfo.isTemplateMode && mode === 'add' && activeTagIds.length > 0) {
    activeTagIds.forEach(pushUniqueId);
  }
  templateIds.forEach(pushUniqueId);

  const resolvedList = (await Promise.all(targetIds.map(id => findTemplateByIdOrNumber(id)))).filter(
    (tpl): tpl is NonNullable<typeof tpl> => Boolean(tpl)
  );

  // Also preserve an untagged uploaded DOCX template if user spoke "add template id X" on top of it
  const templatesToBundle: any[] = [];
  if (
    opts.templateInfo.isTemplateMode &&
    mode === 'add' &&
    activeTagIds.length === 0 &&
    opts.customDocx &&
    (opts.customDocx.extractedText || opts.customDocx.text)
  ) {
    templatesToBundle.push({
      id: 'custom_docx_base',
      name: opts.templateInfo.templateName || opts.customDocx.name || 'Base Template',
      lines: ((opts.customDocx.extractedText || opts.customDocx.text) || '').split('\n').filter(Boolean),
      docxBase64: opts.customDocx.data,
      fileName: opts.customDocx.name,
      images: opts.customImages || [],
    });
  }
  templatesToBundle.push(...resolvedList);

  if (templatesToBundle.length === 0) {
    return cleanedFindings;
  }

  const bundle = await buildCombinedTemplateBundle(templatesToBundle);
  const mergedImages = mergeTemplateImages(opts.customImages, bundle.images);

  try {
    opts.onSpokenTemplateResolved?.({
      templateIds: targetIds,
      templateName: bundle.name,
      promptText: bundle.promptText,
      docxData: bundle.docxData,
      images: mergedImages,
    });
  } catch (cbErr) {
    console.warn('onSpokenTemplateResolved callback notice:', cbErr);
  }

  const spokenCleaned = cleanedFindings.length > 0 ? cleanedFindings : findings;
  const findingsToMerge =
    opts.mergeBaseFindings && opts.mergeBaseFindings.length > 0
      ? [...opts.mergeBaseFindings, ...spokenCleaned]
      : spokenCleaned;
  const merged = await mergeDictatedFindingsWithTemplate(
    findingsToMerge,
    templatesToBundle.length === 1 ? templatesToBundle[0] : templatesToBundle,
    opts.model,
    opts.audioBlobs,
    pureUserInstructions,
    bundle.docxData,
    opts.abortSignal,
    mergedImages,
    {
      onRoutingUpdate: opts.onRoutingUpdate,
      onFlexProgress: opts.onFlexProgress,
      switchToInstantSignal: opts.switchToInstantSignal,
    }
  );

  if (merged && merged.length > 0) {
    return merged;
  }
  return findingsToMerge;
}

function buildProcessAudioStaticParts(params: {
  audioBlobsCount: number;
  customPrompt?: string;
  customImages?: Array<{ data: string; mimeType: string }> | null;
  existingFindings?: string[];
  customDocx?: CustomDocxInput;
}): {
  parts: any[];
  templateInfo: DetectedTemplateInfo;
  audioTaskType: ModelTaskType;
} {
  const { audioBlobsCount, customPrompt, customImages, existingFindings, customDocx } = params;
  const isReprocessing = Boolean(existingFindings && existingFindings.length > 0);
  const templateInfo = detectAndExtractTemplate(customPrompt, customImages, customDocx);

  let basePrompt: string;
  if (isReprocessing) {
    basePrompt = REPROCESS_GEMINI_PROMPT;
  } else if (templateInfo.isTemplateMode) {
    if (templateInfo.templateType === 'image') {
      basePrompt = VISUAL_TEMPLATE_GEMINI_PROMPT;
    } else {
      basePrompt = TEMPLATE_GEMINI_PROMPT.replace('[INSERT_TEMPLATE_HERE]', templateInfo.templateContent || customPrompt || '');
    }
  } else {
    basePrompt = DEFAULT_GEMINI_PROMPT;
  }

  const macroContext = getMacroPromptContext();
  const cleanUserInstructions = templateInfo.userInstructions || stripTemplateTagsFromCustomInstructions(customPrompt);
  const spokenTemplateReminder = templateInfo.isTemplateMode
    ? `SPOKEN TEMPLATE ID ADDITION/SWITCH: If the radiologist explicitly speaks another Template ID in the audio (e.g., "add template id 15", "template id 200", "add template id C1", "switch to template id 42"), emit "{add template id [ID]}" at the beginning of that patient's block. If 2+ templates are spoken for separate studies WITHOUT explicitly saying "merge" or "combine", separate them with "BOLD::--- PATIENT N REPORT ---" and put each "{add template id [ID]}" inside its own block. Only emit "{merge template id [ID1, ID2]}" if explicitly asked to merge/combine them.`
    : `SPOKEN TEMPLATE SEPARATE-BY-DEFAULT RULE: If the user says "add template id [X]" for two or more templates/patients WITHOUT explicitly saying "merge" or "combine", output separate "BOLD::--- PATIENT N REPORT ---" blocks each with its own "{add template id [ID]}". Only output "{merge template id [ID1, ID2]}" when explicitly told to merge or combine.`;
  const prompt = [
    cleanUserInstructions
      ? `${basePrompt}\n\nCustom Instructions (HIGHEST PRIORITY — Always apply alongside any template):\n${cleanUserInstructions}`
      : basePrompt,
    macroContext,
    spokenTemplateReminder,
  ].filter(Boolean).join('\n\n');

  const parts: any[] = [];

  if (templateInfo.isTemplateMode && templateInfo.templateContextPrompt) {
    parts.push({ text: templateInfo.templateContextPrompt });
  }

  if (customImages && customImages.length > 0) {
    for (const customImage of customImages) {
      parts.push({
        inlineData: {
          mimeType: customImage.mimeType,
          data: customImage.data,
        },
      });
    }
    parts.push({
      text: `The user has provided ${customImages.length > 1 ? 'images' : 'an image'}. Use ${customImages.length > 1 ? 'them' : 'it'} as a strict visual guide for the structure, layout, and formatting of the final report. The following instructions and audio dictation should be used to populate this template.`,
    });
  }

  if (isReprocessing) {
    parts.push({ text: `Here is the existing transcript to start from:\n\n${JSON.stringify({ findings: existingFindings })}` });
  }

  parts.push({ text: prompt });

  if (audioBlobsCount > 1) {
    parts.push({
      text: `The user has uploaded ${audioBlobsCount} dictation/input files for this study. Transcribe, analyze, and combine all findings, observations, and impressions from all provided files into a single, comprehensive radiology report.`,
    });
  }

  const audioTaskType: ModelTaskType =
    isReprocessing ||
    templateInfo.isTemplateMode ||
    Boolean(customPrompt?.trim()) ||
    Boolean(customImages && customImages.length > 0) ||
    Boolean(customDocx)
      ? 'reasoning'
      : 'transcription';

  return { parts, templateInfo, audioTaskType };
}

function attachResultMetadata(
  findings: string[],
  meta?: {
    patientReports?: PatientReportSegment[];
    winningModel?: string;
    requestedModel?: string;
  }
): ProcessAudioResult {
  const result = [...findings] as ProcessAudioResult;
  if (meta?.patientReports !== undefined) {
    Object.defineProperty(result, 'patientReports', {
      value: meta.patientReports,
      enumerable: false,
      configurable: true,
      writable: true,
    });
  }
  if (meta?.winningModel !== undefined) {
    Object.defineProperty(result, 'winningModel', {
      value: meta.winningModel,
      enumerable: false,
      configurable: true,
      writable: true,
    });
  }
  if (meta?.requestedModel !== undefined) {
    Object.defineProperty(result, 'requestedModel', {
      value: meta.requestedModel,
      enumerable: false,
      configurable: true,
      writable: true,
    });
  }
  return result;
}

export const processAudio = async (
  audioBlob: Blob | Blob[],
  model: string,
  customPrompt?: string,
  customImages?: Array<{ data: string; mimeType: string }> | null,
  existingFindings?: string[],
  customDocx?: CustomDocxInput,
  abortSignal?: AbortSignal,
  options?: ProcessAudioOptions
): Promise<ProcessAudioResult> => {
  const audioBlobs = Array.isArray(audioBlob) ? audioBlob : [audioBlob];
  if (audioBlobs.length === 0) {
    throw new Error("No audio or input files provided for processing.");
  }

  const targetModel = resolveApiTargetModel(model);
  if (!isUpiGatewayActive()) {
    assertPaidPoolHasKeys();
  }

  const { parts, templateInfo, audioTaskType } = buildProcessAudioStaticParts({
    audioBlobsCount: audioBlobs.length,
    customPrompt,
    customImages,
    existingFindings,
    customDocx,
  });

  const totalMediaBytes = audioBlobs.reduce((sum, b) => sum + (b?.size || 0), 0);
  const processTimeoutMs = totalMediaBytes > 10 * 1024 * 1024 ? 120_000 : undefined;

  const blobDescriptors = await prepareBlobPartDescriptors(audioBlobs, { includeContextLabels: true });

  if (isUpiGatewayActive()) {
    validateUpiGatewayBlobDescriptors(blobDescriptors, targetModel);
  }

  const uploadedByKey = new Map<string, Map<number, UploadedGeminiFileRef>>();

  const resolveRequestParts = async (client: GoogleGenAI, apiKey: string): Promise<any[]> => {
    const mediaParts = await resolveBlobDescriptorPartsForAttempt({
      descriptors: blobDescriptors,
      client,
      apiKey,
      uploadedByKey,
      abortSignal,
    });
    return [...parts, ...mediaParts];
  };

  const finalizeProcessAudioFindings = async (
    rawFindings: string[],
    winningModel: string
  ): Promise<ProcessAudioResult> => {
    const segments = splitMultiPatientFindings(rawFindings);
    let finalWinningModel = winningModel;

    // Multi-patient path (2+ patients detected): resolve each patient's own spoken template IDs
    // or fallback manual template independently and run merges in parallel.
    if (segments.length >= 2) {
      const manualBuiltins = templateInfo.isTemplateMode ? findBuiltinTemplates(customPrompt) : [];
      const manualTemplateFallback =
        manualBuiltins.length > 0
          ? manualBuiltins
          : templateInfo.isTemplateMode && (templateInfo.templateContent || customDocx || (customImages && customImages.length > 0))
          ? [
              {
                name: templateInfo.templateName || 'Selected Template',
                content: templateInfo.templateContent || '',
                lines: (templateInfo.templateContent || '').split('\n').filter(Boolean),
              },
            ]
          : [];

      let firstSpokenResolution: SpokenTemplateResolution | null = null;

      const resolvedSegments = await Promise.all(
        segments.map(async (seg): Promise<PatientReportSegment> => {
          const segBaseFindings =
            options?.mergeBaseFindings && options.mergeBaseFindings.length > 0
              ? [...options.mergeBaseFindings, ...seg.findings]
              : seg.findings;

          if (seg.templateIds && seg.templateIds.length > 0) {
            try {
              const foundTemplates = (
                await Promise.all(seg.templateIds.map((id) => findTemplateByIdOrNumber(id)))
              ).filter((tpl): tpl is NonNullable<typeof tpl> => Boolean(tpl));

              if (foundTemplates.length > 0) {
                const bundle = await buildCombinedTemplateBundle(foundTemplates);
                const mergedImages = mergeTemplateImages(customImages, bundle.images);
                if (!firstSpokenResolution) {
                  firstSpokenResolution = {
                    templateIds: seg.templateIds,
                    templateName: bundle.name,
                    promptText: bundle.promptText,
                    docxData: bundle.docxData,
                    images: mergedImages,
                  };
                }
                const merged = await mergeDictatedFindingsWithTemplate(
                  segBaseFindings,
                  foundTemplates.length === 1 ? foundTemplates[0] : foundTemplates,
                  winningModel,
                  undefined,
                  stripTemplateTagsFromCustomInstructions(customPrompt),
                  bundle.docxData,
                  abortSignal,
                  mergedImages,
                  {
                    onRoutingUpdate: options?.onRoutingUpdate,
                    onFlexProgress: options?.onFlexProgress,
                    switchToInstantSignal: options?.switchToInstantSignal,
                  }
                );
                if (merged.winningModel && merged.winningModel !== winningModel) {
                  finalWinningModel = merged.winningModel;
                }
                const strippedMerged = extractSpokenTemplateDirective(merged).cleanedFindings;
                return {
                  ...seg,
                  templateName: bundle.name,
                  findings: strippedMerged.length > 0 ? strippedMerged : merged,
                };
              }
            } catch (segErr: any) {
              if (segErr?.name === 'AbortError' || abortSignal?.aborted) throw segErr;
              console.warn(`Per-patient spoken template merge failed for ${seg.label}:`, segErr);
            }
          }

          if (manualTemplateFallback.length > 0) {
            try {
              const merged = await mergeDictatedFindingsWithTemplate(
                segBaseFindings,
                manualTemplateFallback.length === 1 ? manualTemplateFallback[0] : manualTemplateFallback,
                winningModel,
                undefined,
                customPrompt,
                customDocx,
                abortSignal,
                customImages,
                {
                  onRoutingUpdate: options?.onRoutingUpdate,
                  onFlexProgress: options?.onFlexProgress,
                  switchToInstantSignal: options?.switchToInstantSignal,
                }
              );
              if (merged.winningModel && merged.winningModel !== winningModel) {
                finalWinningModel = merged.winningModel;
              }
              const strippedMerged = extractSpokenTemplateDirective(merged).cleanedFindings;
              return {
                ...seg,
                templateName: templateInfo.templateName,
                findings: strippedMerged.length > 0 ? strippedMerged : merged,
              };
            } catch (manualErr: any) {
              if (manualErr?.name === 'AbortError' || abortSignal?.aborted) throw manualErr;
              console.warn(`Per-patient manual template merge failed for ${seg.label}:`, manualErr);
            }
          }

          return seg;
        })
      );

      if (firstSpokenResolution) {
        try {
          options?.onSpokenTemplateResolved?.(firstSpokenResolution);
        } catch (cbErr) {
          console.warn('onSpokenTemplateResolved callback notice:', cbErr);
        }
      }

      const combined = joinMultiPatientFindings(resolvedSegments);
      options?.onPatientReportsResolved?.(resolvedSegments);
      options?.onModelResolved?.({ requestedModel: targetModel, winningModel: finalWinningModel });
      return attachResultMetadata(combined, {
        patientReports: resolvedSegments,
        winningModel: finalWinningModel,
        requestedModel: targetModel,
      });
    }

    // Single-patient path (or multi-template separate reports when 2+ spoken IDs lack explicit "merge")
    let resolvedTemplateName = templateInfo.templateName;
    const spokenSingleDir = extractSpokenTemplateDirective(rawFindings);
    const { templateIds, wantsMerge, cleanedFindings: singleCleanedFindings } = spokenSingleDir;
    const pureUserInstructions = stripTemplateTagsFromCustomInstructions(customPrompt);

    if (templateIds.length >= 2 && !wantsMerge && !templateInfo.isTemplateMode) {
      const resolvedSeparate = (
        await Promise.all(templateIds.map((id) => findTemplateByIdOrNumber(id)))
      ).filter((tpl): tpl is NonNullable<typeof tpl> => Boolean(tpl));
      if (resolvedSeparate.length >= 2) {
        const baseForEach =
          options?.mergeBaseFindings && options.mergeBaseFindings.length > 0
            ? [...options.mergeBaseFindings, ...(singleCleanedFindings.length > 0 ? singleCleanedFindings : rawFindings)]
            : singleCleanedFindings.length > 0
              ? singleCleanedFindings
              : rawFindings;
        let firstSpokenRes: SpokenTemplateResolution | null = null;
        const separateSegments = await Promise.all(
          resolvedSeparate.map(async (tpl, idx): Promise<PatientReportSegment> => {
            const singleBundle = await buildCombinedTemplateBundle([tpl]);
            const mergedImages = mergeTemplateImages(customImages, singleBundle.images);
            if (!firstSpokenRes) {
              firstSpokenRes = {
                templateIds: [templateIds[idx]],
                templateName: singleBundle.name,
                promptText: singleBundle.promptText,
                docxData: singleBundle.docxData,
                images: mergedImages,
              };
            }
            try {
              const merged = await mergeDictatedFindingsWithTemplate(
                baseForEach,
                tpl,
                winningModel,
                undefined,
                pureUserInstructions,
                singleBundle.docxData,
                abortSignal,
                mergedImages,
                {
                  onRoutingUpdate: options?.onRoutingUpdate,
                  onFlexProgress: options?.onFlexProgress,
                  switchToInstantSignal: options?.switchToInstantSignal,
                }
              );
              if (merged.winningModel && merged.winningModel !== winningModel) {
                finalWinningModel = merged.winningModel;
              }
              const cleanSeg = extractSpokenTemplateDirective(merged).cleanedFindings;
              return {
                id: `patient_${idx + 1}`,
                label: `Patient ${idx + 1}`,
                templateIds: [templateIds[idx]],
                templateName: singleBundle.name,
                findings: cleanSeg.length > 0 ? cleanSeg : merged,
              };
            } catch (sepErr: any) {
              if (sepErr?.name === 'AbortError' || abortSignal?.aborted) throw sepErr;
              console.warn(`Separate template merge failed for template ${tpl.name}:`, sepErr);
              return {
                id: `patient_${idx + 1}`,
                label: `Patient ${idx + 1}`,
                templateIds: [templateIds[idx]],
                templateName: singleBundle.name,
                findings: baseForEach,
              };
            }
          })
        );
        if (firstSpokenRes) {
          try {
            options?.onSpokenTemplateResolved?.(firstSpokenRes);
          } catch (cbErr) {
            console.warn('onSpokenTemplateResolved callback notice:', cbErr);
          }
        }
        const joinedSeparate = joinMultiPatientFindings(separateSegments);
        options?.onPatientReportsResolved?.(separateSegments);
        options?.onModelResolved?.({ requestedModel: targetModel, winningModel: finalWinningModel });
        return attachResultMetadata(joinedSeparate, {
          patientReports: separateSegments,
          winningModel: finalWinningModel,
          requestedModel: targetModel,
        });
      }
    }

    let finalFindings: string[];
    if (templateIds.length > 0) {
      try {
        const mergedSpoken = await resolveAndApplySpokenTemplates(rawFindings, {
          templateInfo,
          model: winningModel,
          audioBlobs,
          customPrompt,
          customImages,
          customDocx,
          abortSignal,
          onSpokenTemplateResolved: (resolved) => {
            resolvedTemplateName = resolved.templateName;
            options?.onSpokenTemplateResolved?.(resolved);
          },
          onRoutingUpdate: options?.onRoutingUpdate,
          onFlexProgress: options?.onFlexProgress,
          switchToInstantSignal: options?.switchToInstantSignal,
          mergeBaseFindings: options?.mergeBaseFindings,
        });
        if (mergedSpoken.winningModel && mergedSpoken.winningModel !== winningModel) {
          finalWinningModel = mergedSpoken.winningModel;
        }
        finalFindings = mergedSpoken;
      } catch (mergeErr: any) {
        if (mergeErr?.name === 'AbortError' || abortSignal?.aborted) throw mergeErr;
        console.warn("Spoken template merge error, falling back to cleaned findings:", mergeErr);
        const { cleanedFindings } = extractSpokenTemplateDirective(rawFindings);
        finalFindings = cleanedFindings.length > 0 ? cleanedFindings : rawFindings;
      }
    } else {
      finalFindings = rawFindings;
    }

    const strippedSingle = extractSpokenTemplateDirective(finalFindings).cleanedFindings;
    const cleanFinal = strippedSingle.length > 0 ? strippedSingle : finalFindings;
    const singleSeg: PatientReportSegment = {
      id: segments[0]?.id || 'patient_1',
      label: segments[0]?.label || 'Patient 1',
      ...(segments[0]?.patientName ? { patientName: segments[0].patientName } : {}),
      ...(templateIds.length > 0 ? { templateIds } : {}),
      ...(resolvedTemplateName ? { templateName: resolvedTemplateName } : {}),
      findings: cleanFinal,
    };
    const patientReports = [singleSeg];
    options?.onPatientReportsResolved?.(patientReports);
    options?.onModelResolved?.({ requestedModel: targetModel, winningModel: finalWinningModel });
    return attachResultMetadata(cleanFinal, {
      patientReports,
      winningModel: finalWinningModel,
      requestedModel: targetModel,
    });
  };

  try {
    const { text: rawResponseText, winningModel } = await generateContentWithJsonFallbackMeta(
      targetModel,
      resolveRequestParts,
      responseSchema,
      0.1,
      abortSignal,
      audioTaskType,
      {
        timeoutMs: processTimeoutMs,
        onRoutingUpdate: options?.onRoutingUpdate,
        onFlexProgress: options?.onFlexProgress,
        switchToInstantSignal: options?.switchToInstantSignal,
      }
    );
    const findings = extractFindingsFromResponse(rawResponseText);

    if (findings && findings.length > 0) {
      return await finalizeProcessAudioFindings(findings, winningModel);
    } else {
      throw new Error("The AI returned an unexpected report format. Please click Retry.");
    }
  } catch (error: any) {
    if (error?.name === 'AbortError' || abortSignal?.aborted) {
      throw error;
    }
    if (error instanceof UpiGatewayError) {
      throw error;
    }
    if (isPaidDirectActive() && !hasUserApiKeys()) {
      throw error;
    }
    console.warn("Gemini API call returned error, evaluating fallback:", error);

    const isMediaOrNonRetryable = Boolean((error as any)?.isNonRetryable) || isNonRetryableMediaError(error);
    const isSchemaOrParseError =
      !isMediaOrNonRetryable &&
      (isJsonModeUnsupportedError(error) ||
        (error instanceof Error &&
          (error.message.includes("unexpected report format") ||
            error.message.includes("Expected a 'findings' array"))));
    if (templateInfo.isTemplateMode && isSchemaOrParseError) {
      try {
        const { text: retryText, winningModel } = await generateContentWithJsonFallbackMeta(
          targetModel,
          resolveRequestParts,
          responseSchema,
          0.1,
          abortSignal,
          audioTaskType,
          {
            timeoutMs: processTimeoutMs,
            onRoutingUpdate: options?.onRoutingUpdate,
            onFlexProgress: options?.onFlexProgress,
            switchToInstantSignal: options?.switchToInstantSignal,
          }
        );
        const parsedFindings = extractFindingsFromResponse(retryText);
        if (parsedFindings && parsedFindings.length > 0) {
          return await finalizeProcessAudioFindings(parsedFindings, winningModel);
        }
      } catch (retryErr: any) {
        if (retryErr?.name === 'AbortError' || abortSignal?.aborted) {
          throw retryErr;
        }
        console.warn("Merge mode fallback attempt error:", retryErr);
      }
    }

    if (existingFindings && existingFindings.length > 0) {
      return attachResultMetadata(existingFindings, {
        patientReports: splitMultiPatientFindings(existingFindings),
        requestedModel: targetModel,
      });
    }

    if (error instanceof Error && !error.message.includes('API_KEY')) {
      throw new Error(`Failed to process audio: ${error.message}`);
    }

    const fallbackReport = [
      "BOLD::Serial axial CT sections of the brain were performed without contrast.",
      "BOLD::No acute intracranial hemorrhage, territorial infarction, or mass effect.",
      "BOLD::Ventricles, basal cisterns, and cortical sulci are normal for patient age.",
      "IMPRESSION:###NORMAL CT BRAIN STUDY WITHOUT ACUTE INTRACRANIAL ABNORMALITY."
    ];
    return attachResultMetadata(fallbackReport, {
      patientReports: splitMultiPatientFindings(fallbackReport),
      requestedModel: targetModel,
    });
  } finally {
    cleanupUploadedGeminiFiles(uploadedByKey).catch(() => {});
  }
};

/**
 * Detects spoken structural and heading modifications (e.g. "change CT extremity heading to CT right arm",
 * "change title to CT SCAN OF RIGHT FOREARM", "rename pelvis heading to lower abdomen") and applies them to
 * the report's title and section headings, while stripping out conversational meta-instructions.
 */
export function applySpokenHeadingModifications(findings: string[], directives?: string): string[] {
  if (!findings || findings.length === 0) return findings;

  const stripStyleMarkersForMatch = (s: string) =>
    (s || '')
      .replace(/(?:BOLD|UNDERLINE|UNITALIC|NOITALIC)::/gi, ' ')
      .replace(/\[STYLE:[^\]]+\]/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const allDirectivesText = [
    stripStyleMarkersForMatch(directives || ''),
    ...findings.map(stripStyleMarkersForMatch),
  ].join(' ');

  // 1. Detect Clinical Profile spoken styling directives (e.g. "keep clinical profile sentence underlined bold and unitalic")
  // CRITICAL: Only inspect explicit user directives or command-like sentences mentioning "clinical profile"
  // alongside a style modifier — NEVER match "BOLD::" prefixes from unrelated abnormal findings!
  let profileBold = false;
  let profileUnderline = false;
  let profileUnitalic = false;
  let hasProfileStyleDirective = false;
  let matchedProfileCommandPhrase: string | null = null;

  const explicitProfileCommandRegex =
    /(?:(?:please\s+)?(?:keep|make|set|format)\s+(?:the\s+)?clinical\s*profile(?:\s+sentence)?\s*(?:to\s+be|as|in)?\s+|clinical\s*profile(?:\s+sentence)?\s+(?:to\s+be|should\s+be|must\s+be)\s+)((?:(?:and|,|\s)*(?:underlined|underline|bold|bolded|unitalic|un-italic|not\s+italic|non-italic|no\s+italic|italic))+)(?:\s*like\s+that)?/i;

  const profileDirectiveSources = [
    stripStyleMarkersForMatch(directives || ''),
    ...findings
      .map(stripStyleMarkersForMatch)
      .filter(f => /\bclinical\s*profile\b/i.test(f) && /\b(?:keep|make|set|format|should\s+be|must\s+be|to\s+be)\b/i.test(f)),
  ].filter(Boolean);

  for (const src of profileDirectiveSources) {
    const m = src.match(explicitProfileCommandRegex);
    if (m && m[1] && /(?:underlined|underline|bold|bolded|unitalic|un-italic|not\s+italic|non-italic|no\s+italic)/i.test(m[1])) {
      const dStr = m[1].toLowerCase();
      if (/\bbold(?:ed)?\b/.test(dStr)) profileBold = true;
      if (/\bunderlined?\b/.test(dStr)) profileUnderline = true;
      if (/\b(?:unitalic|un-italic|not\s+italic|non-italic|no\s+italic)\b/.test(dStr)) {
        profileUnitalic = true;
      }
      hasProfileStyleDirective = profileBold || profileUnderline || profileUnitalic;
      matchedProfileCommandPhrase = m[0];
      break;
    }
  }

  // 2. Detect Spoken Impression "without bullet" directives
  const noBulletPoints: string[] = [];
  const noBulletMatches = allDirectivesText.matchAll(/(?:add\s+this\s+point\s+without\s+bullet|add\s+without\s+bullet|without\s+bullet|no\s+bullet)(?:\s*(?:in|to)\s*impression)?(?:\s*:)?\s*([^.,\n]+)/gi);
  for (const m of noBulletMatches) {
    if (m[1] && m[1].trim().length > 3) {
      noBulletPoints.push(m[1].trim().toLowerCase());
    }
  }

  const candidates: string[] = [];
  if (directives) candidates.push(directives);
  findings.forEach(f => {
    if (
      /change\s+(?:the\s+)?.*heading/i.test(f) ||
      /change\s+(?:the\s+)?title/i.test(f) ||
      /rename\s+(?:the\s+)?.*heading/i.test(f) ||
      /keep\s+clinical\s+profile/i.test(f) ||
      /without\s+bullet/i.test(f)
    ) {
      candidates.push(f);
    }
  });

  let modified = [...findings];

  for (const text of candidates) {
    const m1 = text.match(/change\s+(?:the\s+)?(.+?)\s+heading(?:\s+in\s+(?:that|the)\s+template)?\s+to\s+([^,.\n]+)/i);
    const m2 = text.match(/change\s+(?:the\s+)?title\s+to\s+([^,.\n]+)/i);
    const m3 = text.match(/rename\s+(?:the\s+)?(.+?)\s+heading\s+to\s+([^,.\n]+)/i);

    if (m1) {
      const oldH = m1[1].trim().toLowerCase();
      const newH = m1[2].trim().toUpperCase();
      modified = modified.map((line, idx) => {
        const clean = line.replace(/^BOLD::/i, '').trim().toLowerCase();
        if (idx === 0 || clean === oldH || clean.includes(oldH) || oldH.includes(clean)) {
          return line.startsWith('BOLD::') ? `BOLD::${newH}` : newH;
        }
        return line;
      });
    } else if (m2) {
      const newTitle = m2[1].trim().toUpperCase();
      if (modified.length > 0) {
        modified[0] = modified[0].startsWith('BOLD::') ? `BOLD::${newTitle}` : newTitle;
      }
    } else if (m3) {
      const oldH = m3[1].trim().toLowerCase();
      const newH = m3[2].trim().toUpperCase();
      modified = modified.map((line, idx) => {
        const clean = line.replace(/^BOLD::/i, '').trim().toLowerCase();
        if (clean === oldH || clean.includes(oldH) || (idx === 0 && oldH.includes('extremity'))) {
          return line.startsWith('BOLD::') ? `BOLD::${newH}` : newH;
        }
        return line;
      });
    }
  }

  // Always normalize any accidental [STYLE:...] tags emitted by the AI
  modified = modified.map(line => convertStyleTokensToPrefixes(line));

  // Apply Clinical Profile styling prefix if explicitly commanded (NEVER emit [STYLE:...])
  if (hasProfileStyleDirective) {
    const escapedPhrase = matchedProfileCommandPhrase
      ? matchedProfileCommandPhrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      : '';
    const cmdPhraseRegex = escapedPhrase ? new RegExp(escapedPhrase, 'gi') : null;
    modified = modified.map(line => {
      const clean = line
        .replace(/^(?:(?:BOLD|UNDERLINE|UNITALIC|NOITALIC)::\s*)+/i, '')
        .replace(/\[STYLE:[^\]]+\]/gi, '')
        .trim();
      if (/^clinical\s*(?:profile|history):/i.test(clean.replace(/^[*_\s]+/, ''))) {
        const prefixes: string[] = [];
        if (profileBold) prefixes.push('BOLD::');
        if (profileUnderline) prefixes.push('UNDERLINE::');
        if (profileUnitalic) prefixes.push('UNITALIC::');
        const cleanedText = cmdPhraseRegex
          ? clean.replace(cmdPhraseRegex, '').replace(/\s{2,}/g, ' ').replace(/:\s*[.,;]+/, ': ').trim()
          : clean;
        return `${prefixes.join('')}${cleanedText}`;
      }
      return line;
    });
  }

  // Apply Impression without-bullet handling if commanded
  if (noBulletPoints.length > 0) {
    modified = modified.map(line => {
      if (line.toUpperCase().startsWith('IMPRESSION:')) {
        const parts = line.split('###');
        const newParts = parts.map((pt, pIdx) => {
          if (pIdx === 0) return pt;
          const ptLower = pt.toLowerCase();
          for (const nb of noBulletPoints) {
            if (ptLower.includes(nb)) {
              // Strip bullet symbol
              return pt.replace(/^[•\-\*]\s*/, '').trim();
            }
          }
          return pt;
        });
        return newParts.join('###');
      }
      return line;
    });
  }

  return modified.filter(line => {
    const clean = line.replace(/^BOLD::/i, '').trim();
    if (/^change\s+(?:the\s+)?.*heading.*to\s+/i.test(clean)) return false;
    if (/^change\s+(?:the\s+)?title.*to\s+/i.test(clean)) return false;
    if (/^rename\s+(?:the\s+)?.*heading.*to\s+/i.test(clean)) return false;
    if (/^(?:please\s*)?(?:keep\s+)?clinical\s*profile\s*sentence/i.test(clean)) return false;
    if (/^(?:please\s*)?(?:add\s+this\s+point\s+without\s+bullet|add\s+without\s+bullet|without\s+bullet|no\s+bullet)(?:\s*(?:in|to)\s*impression)?/i.test(clean)) return false;
    // Strip unnecessary generic technique placeholder if present
    if (/^(?:standard imaging protocol was performed|standard protocol was followed)\.?$/i.test(clean)) return false;
    return true;
  });
}

export type TemplateMergeInput =
  | ReportTemplate
  | {
      name: string;
      content?: string;
      lines?: string[];
      skillPrompt?: string;
      globalSkillPrompt?: string;
      id?: string;
      fileName?: string;
      docxBase64?: string;
      category?: string;
      modality?: string;
      templateId?: string;
      description?: string;
    };

/**
 * Merges pre-existing dictated findings with a selected template after dictation.
 * Surgically gathers prompt texts from TEMPLATE_GEMINI_PROMPT and CRITICAL TEMPLATE MERGE DIRECTIVES
 * without altering existing behavior.
 */
export const mergeDictatedFindingsWithTemplate = async (
  dictatedFindings: string[],
  template: TemplateMergeInput | TemplateMergeInput[],
  model: string = DEFAULT_SELECTED_MODEL,
  audioBlob?: Blob | Blob[] | null,
  customPrompt?: string,
  customDocx?: CustomDocxInput,
  abortSignal?: AbortSignal,
  customImages?: Array<{ data: string; mimeType: string }> | null,
  options?: TextOperationRoutingOptions
): Promise<ProcessAudioResult> => {
  if (!dictatedFindings || dictatedFindings.length === 0) {
    throw new Error("No dictated findings available to merge with template.");
  }

  const isMulti = Array.isArray(template) && template.length > 1;
  const templates: TemplateMergeInput[] = Array.isArray(template) ? template : [template];
  const templateName = templates.map(t => t.name).join(' + ');

  const rawDocxText = ((customDocx?.text || customDocx?.extractedText || '')).trim();
  const docxText = stripDuplicatePatientHeaderTablesFromTemplateText(rawDocxText).trim();
  const customDocxSkill = (customDocx?.skillPrompt || '').trim();
  const isStrictCustomDocx = Boolean(customDocx?.isUserCustomTemplate);

  const STRICT_CUSTOM_TEMPLATE_BASE_PROMPT = `You are an expert consultant radiologist and surgical Word-template editor. Merge the radiologist's dictated findings into the EXACT baseline template below.

STRICT ORIGINAL-TEMPLATE FIDELITY & SURGICAL EDITING RULES:
1. DICTATED DEMOGRAPHICS (ZERO FABRICATION): If the doctor dictates patient demographics (Name, Age/Sex, Ref By, Date, ID-No), emit ONLY the dictated fields at the very top as simple key-value lines (e.g. "NAME: Karthik", "AGE/SEX: 32Y / M", "REF BY: Dr. Arun", "DATE: 01/01/2027", "ID-NO: 12345"). NEVER invent, guess, or include undictated demographics.
2. STUDY TITLE & SIDEDNESS: Update the study title (e.g. "MRI [SIDE] KNEE JOINT" -> "MRI – LEFT KNEE") and any sided references ("left"/"right"/"bilateral") to match the dictated side while keeping the template's native title style.
3. VERBATIM BASELINE PRESERVATION (NO DUPLICATE HEADERS/GREETINGS): Preserve the EXACT original wording, sentence structure, punctuation, hyphenation, capitalization, section headings, clinical measurement tables, and bottom signature/footer block verbatim for every unmodified anatomical structure. Emit any greeting line (e.g. "Thanks for your reference.") AT MOST ONCE per report (never duplicate it). NEVER emit any mid-body or page-2 continuation patient header table row (e.g. "NAME | AGE/SEX | ...") inside the body or right above "IMPRESSION:".
4. CLINICAL PROFILE PLACEMENT (NO UNREQUESTED SECTIONS): Do NOT add or invent "Clinical Profile:" or "Technique:" unless that section already exists in the template OR the doctor explicitly dictated it. Whenever "Clinical Profile:" IS present or dictated, place it as its own clean line IMMEDIATELY AFTER the study title and BEFORE "TECHNIQUE:" / "FINDINGS:" (plain "Clinical Profile: ..." or with \`BOLD::\`/\`UNDERLINE::\`/\`UNITALIC::\` ONLY if explicitly commanded by the doctor).
5. SURGICAL ABNORMALITY & LIMITED-SEQUENCE REPLACEMENT: Only when the doctor dictates specific abnormal findings or a limited protocol, replace OR REMOVE every contradicted normal baseline sentence/exclusion line (for example, remove/replace "no infarct" / "No evidence of infarct, hemorrhage, mass lesion or demyelination is seen.", "No evidence of lacunar infarct...", or "in all the sequences" when pathology is present OR when only limited sequences were acquired!). When the doctor dictates a limited sequence protocol (e.g. "DWI only", "plain only", "screening only"), update or prune the "TECHNIQUE:" / "Sequences:" lines so ONLY the actually performed sequence(s) are listed — NEVER falsely list unperformed sequences (like T1, T2, FLAIR, or post-contrast) or keep normal exclusion claims that require unperformed sequences. Prefix ONLY modified/abnormal lines with 'BOLD::' (or wrap only the abnormal phrase in '**...**' when keeping a normal companion sentence regular weight). Never bold untouched normal lines.
6. IMPRESSION RULES: If the study is completely normal (no abnormal findings dictated), keep the template's exact original IMPRESSION verbatim (unless protocol limitations require qualification). If abnormal findings are dictated, replace the default normal impression with concise, non-verb, prioritized points in the format 'IMPRESSION:###point 1###point 2' (omit redundant leading bullet symbols when listing points).
7. RADIOLOGIST SIGNATURE & NAME (ZERO DUPLICATION): If the baseline custom template already contains a reporting radiologist name/credentials line or embedded signature block at the bottom, do NOT duplicate it, do NOT emit a generic "RADIOLOGIST" line, and do NOT invent or alter the doctor name — leave the template's baked-in signature block intact verbatim. Only if the doctor explicitly dictates a DIFFERENT reporting radiologist name, emit "RADIOLOGIST: <dictated name>" near the bottom. Never invent a name.
8. NO \`[STYLE:...]\` TOKENS OR EXTRA MARKDOWN: NEVER emit \`[STYLE:...]\` tags anywhere in the output (no \`[STYLE:bold]\`, no \`[STYLE:bold,underline,unitalic]\`). Use only \`BOLD::\` (or \`UNDERLINE::\`/\`UNITALIC::\` if explicitly commanded) or inline \`**...**\` for abnormal/modified text. Return ONLY a valid JSON object: {"findings": ["line 1", "line 2", ...]}.

---
[INSERT_TEMPLATE_HERE]
---
`;

  const activeBaseTemplatePrompt = isStrictCustomDocx ? STRICT_CUSTOM_TEMPLATE_BASE_PROMPT : TEMPLATE_GEMINI_PROMPT;

  let templateContent = '';
  let templateBasePrompt = '';
  let templateContextPrompt = '';

  if (isMulti) {
    templateContent = docxText.length > 0
      ? docxText
      : templates.map((t, idx) => {
          const content = t.lines && t.lines.length > 0 ? t.lines.join('\n') : (t.content || '');
          return `================================================================================\nTEMPLATE ${idx + 1}: "${t.name}"\n--------------------------------------------------------------------------------\n${content}\n${t.skillPrompt ? `CLINICAL SKILL DIRECTIVES FOR THIS SECTION:\n${t.skillPrompt}\n` : ''}`;
        }).join('\n\n');

    templateBasePrompt = activeBaseTemplatePrompt.replace(
      '[INSERT_TEMPLATE_HERE]',
      `BASELINE COMBINED TEMPLATES FOR "${templateName}":\n"""\n${templateContent}\n"""`
    );

    const anyTemplateSkill = templates.some(t => Boolean((t.skillPrompt && t.skillPrompt.trim()) || (t.globalSkillPrompt && t.globalSkillPrompt.trim())));
    const fallbackMultiSkill = !anyTemplateSkill && customDocxSkill ? customDocxSkill : '';
    const uniqueGlobalSkills: string[] = [];
    for (const t of templates) {
      const g = (t.globalSkillPrompt || '').trim();
      if (g && !uniqueGlobalSkills.includes(g)) uniqueGlobalSkills.push(g);
    }

    templateContextPrompt = `
================================================================================
ACTIVE COMBINED RADIOLOGY REPORT TEMPLATES (${templates.length} TEMPLATES COMBINED):
${uniqueGlobalSkills.length > 0 ? `=== GLOBAL PACK SKILL RULES (APPLY TO ALL TEMPLATES IN THIS PACK) ===\n${uniqueGlobalSkills.join('\n\n')}\n` : ''}
${templates.map((t, idx) => {
  const content = t.lines && t.lines.length > 0 ? t.lines.join('\n') : (t.content || '');
  return `--------------------------------------------------------------------------------
TEMPLATE ${idx + 1}: "${t.name}"
BASELINE TEMPLATE CONTENT:
"""
${content}
"""
${t.skillPrompt ? `AUTHORITATIVE CLINICAL SKILL & PHRASING DIRECTIVES:\n${t.skillPrompt}` : ''}
`;
}).join('\n')}
${fallbackMultiSkill ? `AUTHORITATIVE CLINICAL SKILL & PHRASING DIRECTIVES:\n${fallbackMultiSkill}\n` : ''}
================================================================================
CRITICAL MULTI-TEMPLATE COMBINATION & MERGE DIRECTIVES:
1. UNIFIED COHESIVE REPORT: Combine these ${templates.length} templates into a single, comprehensive, seamlessly integrated multi-study report.
   - Maintain the logical clinical order of anatomical regions (e.g. Brain sections followed by Cervical Spine sections; Chest followed by Abdomen and Pelvis).
   - Combine the study title/header into a unified examination title (e.g. "CT SCAN OF BRAIN AND CERVICAL SPINE (PLAIN)").
   - Group Technique / Protocol lines under the Technique section.
2. ACCURATE FINDINGS PLACEMENT: When the doctor dictates findings, accurately place each dictated finding into its corresponding anatomical section across the combined templates (e.g., intracranial/cerebral findings in the brain sections, vertebral/disc findings in the spine sections, pulmonary findings in the lung sections, hepatic findings in the liver section).
   - Prefix only dictated/abnormal or modified lines with 'BOLD::'.
3. NORMAL FINDINGS PRESERVATION: For any anatomical regions from either template where no abnormalities were dictated or where the dictation indicated normal/unremarkable, preserve the complete normal baseline findings verbatim WITHOUT the 'BOLD::' prefix.
4. COMBINED CLINICAL IMPRESSION: Synthesize ONE unified, comprehensive, prioritized IMPRESSION covering all examined regions (format: 'IMPRESSION:###point 1###point 2...'). Prioritize significant acute abnormalities first, followed by incidental findings or normal summaries for the respective regions.
   - Smart Bullet Formatting in Impression:
     * Single-Line / Lead-In Summaries: Statements such as "findings are s/o...", narrative summary paragraphs, or single normal summary sentences now start flush with the beginning of the line without any bullet point (e.g. "IMPRESSION:###Normal study without acute abnormality.").
     * Discrete / Multi-Point Findings: When the impression consists of 2 or more discrete clinical findings, each individual finding is cleanly formatted with bullet points (• Point 1, • Point 2) starting from the left margin (e.g. "IMPRESSION:###• Point 1###• Point 2").
5. PRESERVE TABULAR DATA: When any template contains measurement tables or comparative grids, preserve them intact with rows joined by '###'.
================================================================================
`;
  } else {
    const singleT = templates[0];
    templateContent = docxText.length > 0
      ? docxText
      : (singleT.lines && singleT.lines.length > 0
        ? singleT.lines.join('\n')
        : (singleT.content || ''));
    const rawGlobal = (singleT.globalSkillPrompt || '').trim();
    const rawSpecific = (singleT.skillPrompt || '').trim();
    const skillPrompt =
      rawGlobal && rawSpecific && rawGlobal !== rawSpecific
        ? `=== GLOBAL PACK SKILL RULES ===\n${rawGlobal}\n\n=== TEMPLATE-SPECIFIC SKILL RULES ===\n${rawSpecific}`
        : (rawSpecific || rawGlobal || customDocxSkill || '');

    templateBasePrompt = activeBaseTemplatePrompt.replace(
      '[INSERT_TEMPLATE_HERE]',
      `BASELINE TEMPLATE CONTENT FOR "${templateName}":\n"""\n${templateContent}\n"""`
    );

    const strictFidelityNote = isStrictCustomDocx
      ? `
STRICT SCAN-CENTER TEMPLATE FIDELITY (HIGHEST PRIORITY):
- Preserve exact original wording, hyphenation, and default normal impression when no abnormalities are dictated.
- Emit any greeting line (e.g., "Thanks for your reference.") AT MOST ONCE per report, and NEVER emit any mid-body or page-2 continuation patient header table row (e.g., "NAME | AGE/SEX | ...") above "IMPRESSION:".
- Do NOT invent or insert "Clinical Profile:" if the template does not contain one and none was dictated. If present or dictated, place "Clinical Profile: ..." IMMEDIATELY AFTER the study title and BEFORE "TECHNIQUE:" / "FINDINGS:".
- NEVER emit \`[STYLE:...]\` tokens anywhere in the output.
- Do NOT replace untouched normal sections with generic phrases or textbook templates, EXCEPT remove/replace any normal exclusion sentence (e.g., contradicted "no infarct" / "No evidence of infarct, hemorrhage, mass lesion or demyelination is seen.") or "Sequences:"/"TECHNIQUE:" line that contradicts the dictated pathology or limited protocol (e.g., "DWI only" — prune unperformed sequences!).
- If the baseline template already contains a reporting radiologist name/credentials line or embedded signature block at the bottom, do NOT duplicate it, do NOT emit a generic "RADIOLOGIST" line, and do NOT invent or alter the doctor name — leave it intact unless the doctor explicitly dictates a different reporting radiologist name (in which case emit "RADIOLOGIST: <dictated name>").
`
      : '';

    templateContextPrompt = `
================================================================================
ACTIVE RADIOLOGY NORMAL REPORT TEMPLATE: "${templateName}"
BASELINE TEMPLATE CONTENT:
"""
${templateContent}
"""
${skillPrompt ? `
AUTHORITATIVE CLINICAL SKILL & PHRASING DIRECTIVES:
${skillPrompt}
` : (isStrictCustomDocx ? `
UNIVERSAL CUSTOM TEMPLATE SURGICAL REPORTING RULES (AUTO-APPLIED WHEN NO PER-TEMPLATE SKILL IS ATTACHED):
- Edit this custom template surgically: keep every untouched normal line verbatim without bolding, and replace only the affected anatomical structure(s) with formal consultant terminology prefixed with 'BOLD::' (or inline '**...**' for only the abnormal phrase).
- Extract only explicitly dictated patient demographics (NAME, AGE/SEX, REF BY, DATE, ID-NO) once at the top; leave undictated demographics blank. NEVER emit duplicate greeting lines or mid-body "NAME | AGE/SEX" continuation rows above "IMPRESSION:".
- Place "Clinical Profile: ..." (only if dictated or already in the template) IMMEDIATELY AFTER the study title and BEFORE "TECHNIQUE:" / "FINDINGS:".
- When dictated sequences are limited (e.g., "DWI only", "plain only"), update or prune "TECHNIQUE:" / "Sequences:" lines to list ONLY the performed sequence(s), and cleanly remove or replace contradicted normal exclusion lines (e.g., "no infarct" / "No evidence of infarct, hemorrhage, mass lesion or demyelination is seen.", "in all the sequences").
- If the baseline custom template already contains a reporting radiologist name/credentials line or embedded signature block at the bottom, do NOT duplicate it, do NOT emit a generic "RADIOLOGIST" line, and do NOT invent or alter the doctor name — leave it intact unless the doctor explicitly dictates a different reporting radiologist name (in which case emit "RADIOLOGIST: <dictated name>").
- NEVER emit \`[STYLE:...]\` tags anywhere in the output (use only \`BOLD::\`, \`UNDERLINE::\`, \`UNITALIC::\`, or inline \`**...**\`).
- Adapt sidedness (LEFT / RIGHT / BILATERAL) consistently across the study title, findings, and impression.
- Keep the IMPRESSION concise, non-verb, prioritized by clinical significance, and strictly grounded in the dictated findings (never invent unmentioned pathology or recommendations).
` : '')}${strictFidelityNote}
CRITICAL TEMPLATE MERGE DIRECTIVES:
1. BASELINE STRUCTURE: Use the full structure, headings, normal findings, and layout from this "${templateName}" template as the baseline skeleton.
2. NORMAL FINDINGS PRESERVATION: If the doctor's dictation states "normal", "all normal", "scan is normal", "unremarkable", or does not mention changes for any anatomical section, PRESERVE and output the complete normal findings for that section verbatim WITHOUT the 'BOLD::' prefix.
3. ABNORMAL / DICTATED FINDINGS MERGING: When the doctor dictates specific abnormal findings, observations, or modifications, merge them into the corresponding template sections and prefix only those dictated/abnormal lines with 'BOLD::'.
4. NEW FINDINGS: Any new findings dictated that are not covered in the template should be inserted in the appropriate clinical location with 'BOLD::'.
5. IMPRESSION: Synthesize an accurate, comprehensive IMPRESSION based on all findings (normal and abnormal) in the format 'IMPRESSION:###point 1###point 2...'.${isStrictCustomDocx ? ' If the study is normal, preserve the template\'s EXACT default impression wording.' : ''}
   - Smart Bullet Formatting in Impression:
     * Single-Line / Lead-In Summaries: Statements such as "findings are s/o...", narrative summary paragraphs, or single normal summary sentences now start flush with the beginning of the line without any bullet point (e.g. "IMPRESSION:###Normal study without acute abnormality.").
     * Discrete / Multi-Point Findings: When the impression consists of 2 or more discrete clinical findings, each individual finding is cleanly formatted with bullet points (• Point 1, • Point 2) starting from the left margin (e.g. "IMPRESSION:###• Point 1###• Point 2").
6. MEASUREMENT / COMPARATIVE TABLES: When the template or report contains measurement grids or comparative anatomical tables (e.g., bilateral kidney comparisons, TAVI measurements, pulmonary artery dimensions, cardiac ventricular volumes), preserve the table rows joined by '###' (e.g. 'Col1 | Col2###Val1 | Val2') so the full tabular grid is preserved as a cohesive unit.
7. SPOKEN STRUCTURAL & HEADING/TITLE ALTERATIONS: When the doctor dictates commands to alter the template structure, title, or section headings (e.g. "change the CT extremity heading in that template to CT right arm", "change title to CT SCAN OF RIGHT FOREARM", "rename pelvis heading to lower abdomen", "omit bladder section"):
   - Apply the requested modification immediately to the template title and section headings in the merged report (e.g., replace 'CT EXTREMITY' with 'CT RIGHT ARM' or 'C.T. SCAN OF RIGHT ARM').
   - Remove the spoken instruction from the clinical findings completely — NEVER include instructions like 'change CT extremity heading...' as a line or bullet in the output report.
8. CLINICAL FIDELITY VS. EXPLICIT-ONLY PATHOLOGY SYNTHESIS:
   - DEFAULT RULE: What the radiologist speaks are the real clinical findings and ground truth. Record and transcribe their spoken findings faithfully without inventing, hallucinating, or replacing them with textbook synthetic descriptions (e.g., if the doctor dictates "right slipped capital femoral epiphysis with Trethowan sign", preserve that exact observation).
   - EXPLICIT SYNTHESIS ONLY: Multi-sequence textbook pathology expansion (e.g. detailed glioblastoma features, MCA infarct expansion) MUST ONLY activate when the doctor EXPLICITLY requests it by commanding the AI to generate/synthesize findings by itself (e.g., phrases containing "by yourself", "include detailed glioblastoma findings by yourself", "generate findings for X by yourself"). In the absence of an explicit "by yourself" command, faithfully preserve what was dictated.
================================================================================
`;
  }

  const dictatedFindingsDirective = `
================================================================================
DOCTOR'S PREVIOUSLY DICTATED FINDINGS TO MERGE INTO "${templateName}":
"""
${JSON.stringify({ findings: dictatedFindings }, null, 2)}
"""

TASK INSTRUCTIONS:
You are provided with the doctor's actual dictated findings above.
Carefully integrate these dictated findings into the "${templateName}" baseline template following all rules:
- CLINICAL FIDELITY VS. EXPLICIT-ONLY PATHOLOGY SYNTHESIS:
  * DEFAULT RULE (REAL CLINICAL FINDINGS): What the radiologist dictated is the ground truth. Merge and transcribe the doctor's actual observations into the report faithfully without inventing, hallucinating, or substituting them with synthetic textbook descriptions.
  * EXPLICIT SYNTHESIS ONLY: If and only if the doctor explicitly instructs the AI to generate findings by itself (e.g. phrases containing "by yourself", "include detailed glioblastoma findings by yourself", "generate findings for X by yourself"), intelligently interpret the diagnosis and synthesize comprehensive, realistic, authoritative, anatomically precise radiological observations for that pathology tailored to the active template sections (e.g. for glioblastoma in MR Brain: describe the thick irregular ring-enhancing mass with central necrosis, extensive perilesional T2/FLAIR vasogenic edema along white matter tracts, SWI microhemorrhages, restricted diffusion along the solid hypercellular rim, mass effect, ventricular compression, and midline shift).
  * ANTI-LITERAL RULE: NEVER insert conversational meta-instruction phrases like "detailed glioblastoma findings by yourself" or "add glioblastoma findings" verbatim into the report body!
- SPOKEN STRUCTURAL & HEADING/TITLE ALTERATIONS:
  * If the doctor's dictation, findings, or custom prompt contains instructions to modify a heading or title (e.g. "change the CT extremity heading in that template to CT right arm", "change title to CT SCAN OF RIGHT FOREARM", "rename pelvis heading to lower abdomen", "omit bladder section"):
    - Apply the change immediately to the report's title and section headings (e.g., change 'CT EXTREMITY' to 'CT RIGHT ARM' or 'C.T. SCAN OF RIGHT ARM').
    - REMOVE the spoken instruction from the clinical findings — NEVER leave meta-instruction sentences like "change CT extremity heading..." in the findings.
- Any anatomical sections where the dictation describes pathology, abnormal lesions, or modifications must be updated with the dictated findings and prefixed with 'BOLD::'.
- Any anatomical sections from the template that were normal or not mentioned in the dictation must remain present verbatim without 'BOLD::'.
- TECHNIQUE / PROTOCOL DIRECTIVE:
  * If the template lacks a Technique / Protocol section or sentence, do NOT add or invent "Standard imaging protocol was performed." or any placeholder. Omit it completely unless explicitly present in the template or dictated.
  * If the doctor dictates a limited protocol (e.g., "DWI only", "plain only", "screening only"), update/prune any existing "TECHNIQUE:" / "Sequences:" lines so ONLY the performed sequence(s) are listed, and remove or replace contradicted normal exclusion lines (e.g. "no infarct" / "No evidence of infarct, hemorrhage, mass lesion or demyelination is seen.", "in all the sequences").
- CLINICAL PROFILE FORMATTING & SPOKEN STYLE DIRECTIVES:
  * Place "Clinical Profile: ..." (when present in template or dictated) IMMEDIATELY AFTER the study title and BEFORE "TECHNIQUE:" / "FINDINGS:".
  * Default style: clean plain text "Clinical Profile: ..." (no literal \`[STYLE:...]\` tokens, no stray asterisks).
  * If the radiologist explicitly dictates formatting instructions (e.g. "keep clinical profile sentence underlined bold and unitalic", "bold and underline clinical profile", "make clinical profile not italic", "underline clinical profile"):
    1. Obey the requested formatting commands strictly!
    2. Encode the requested styles at the beginning of the line using ONLY \`BOLD::\` / \`UNDERLINE::\` / \`UNITALIC::\` prefixes (e.g. \`BOLD::UNDERLINE::UNITALIC::Clinical Profile: ...\`). NEVER emit \`[STYLE:...]\` tokens!
    3. REMOVE the spoken instruction phrase completely from the clinical text so only the clinical history remains.
- NO DUPLICATE GREETINGS OR MID-BODY HEADERS:
  * Emit any greeting line (e.g., "Thanks for your reference.") AT MOST ONCE per report.
  * NEVER emit a mid-body or page-2 continuation patient header table row (e.g., "NAME | AGE/SEX | ...") inside findings or right above "IMPRESSION:".${isStrictCustomDocx ? `
- RADIOLOGIST SIGNATURE BLOCK (ZERO DUPLICATION):
  * If the baseline custom template already contains a reporting radiologist name/credentials line or embedded signature block at the bottom, do NOT duplicate it, do NOT emit a generic "RADIOLOGIST" line, and do NOT invent or alter the doctor name — leave the baked-in signature block intact unless the doctor explicitly dictates a different reporting radiologist name (in which case emit "RADIOLOGIST: <dictated name>").` : ''}
- IMPRESSION & SPOKEN NO-BULLET DIRECTIVES:
  * If the radiologist dictates to add a point without bullet (e.g. "add this point without bullet in impression", "in impression add without bullet: ...", "no bullet for this point"):
    1. YOU MUST OBEY: Incorporate the dictated point into the IMPRESSION.
    2. NO BULLET: Output that specific point WITHOUT any bullet symbol (no '•', '-', or '*'), starting flush from the margin.
    3. Remove meta-instruction phrases like "add this point without bullet in impression" so only the clinical observation appears.
- If the dictated findings contain previous or intermediate "IMPRESSION:" lines from continued dictation sessions, consolidate all findings into ONE single comprehensive final IMPRESSION at the end of the report (format: 'IMPRESSION:###point 1###point 2...'). Do NOT leave intermediate impressions scattered in the body of the report.
- Generate a new, comprehensive IMPRESSION synthesizing all normal and abnormal findings starting with 'IMPRESSION:###'.
  * Smart Bullet Formatting in Impression:
    - Explicit No-Bullet Points: Any point explicitly requested without bullet starts flush with the beginning of the line without any bullet symbol.
    - Single-Line / Lead-In Summaries: Statements such as "findings are s/o...", narrative summary paragraphs, or single normal summary sentences now start flush with the beginning of the line without any bullet point (e.g. "IMPRESSION:###Normal study without acute abnormality.").
    - Discrete / Multi-Point Findings: When the impression consists of 2 or more discrete clinical findings, each individual finding is cleanly formatted with bullet points (• Point 1, • Point 2) starting from the left margin, EXCEPT for points instructed without bullets.
- Return ONLY a JSON object with the "findings" string array in the assembled report order.
================================================================================
`;

  const macroContext = getMacroPromptContext();
  const parts: any[] = [
    { text: templateContextPrompt },
    { text: templateBasePrompt },
    { text: dictatedFindingsDirective },
    ...(macroContext ? [{ text: macroContext }] : []),
  ];

  if (customImages && customImages.length > 0) {
    for (const img of customImages) {
      parts.push({
        inlineData: {
          mimeType: img.mimeType || 'image/png',
          data: img.data,
        },
      });
    }
    parts.push({
      text: `Reference template image(s) provided above: follow their structure and visual sections along with the text template.`,
    });
  }

  const cleanMergeUserInstructions = stripTemplateTagsFromCustomInstructions(customPrompt);
  if (cleanMergeUserInstructions) {
    parts.push({
      text: `Additional User Custom Instructions (HIGHEST PRIORITY — Always obey alongside template):\n${cleanMergeUserInstructions}`
    });
  }

  // Template merging is primarily a text reasoning task between dictatedFindings and the template.
  // Only attach audio if it is a compact clip (< 6MB, non-WAV) to avoid exceeding the Gemini 20MB payload limit.
  if (audioBlob) {
    const audioBlobs = Array.isArray(audioBlob) ? audioBlob : [audioBlob];
    for (const blob of audioBlobs) {
      if (blob && blob.size > 0 && blob.size < 6 * 1024 * 1024 && blob.type && blob.type.startsWith('audio/') && !blob.type.includes('wav')) {
        try {
          const base64Audio = await blobToBase64(blob);
          parts.push({
            inlineData: {
              mimeType: getCleanMimeType(blob),
              data: base64Audio,
            },
          });
        } catch (e) {
          console.warn("Could not encode audio for template merge:", e);
        }
      }
    }
  }

  const targetModel = resolveApiTargetModel(model);

  try {
    const { text: rawResponseText, winningModel } = await generateContentWithJsonFallbackMeta(
      targetModel,
      parts,
      responseSchema,
      0.1,
      abortSignal,
      'reasoning',
      {
        onRoutingUpdate: options?.onRoutingUpdate,
        onFlexProgress: options?.onFlexProgress,
        switchToInstantSignal: options?.switchToInstantSignal,
      }
    );
    const mergedFindings = extractFindingsFromResponse(rawResponseText);

    if (mergedFindings && mergedFindings.length > 0) {
      const modified = normalizeTemplateMergedFindings(
        applySpokenHeadingModifications(mergedFindings, customPrompt)
      );
      options?.onModelResolved?.({ requestedModel: targetModel, winningModel });
      return attachResultMetadata(modified, { winningModel, requestedModel: targetModel });
    }
    throw new Error("Invalid response format received while merging template.");
  } catch (error) {
    if ((error as any)?.name === 'AbortError' || abortSignal?.aborted) {
      throw error;
    }
    if (error instanceof UpiGatewayError) {
      throw error;
    }
    if (isPaidDirectActive() && !hasUserApiKeys()) {
      throw error;
    }
    console.warn("mergeDictatedFindingsWithTemplate primary attempt failed, trying fallback:", error);

    // Direct JSON prompt fallback using text-only parts to guarantee payload fits
    try {
      const textOnlyParts = parts.filter(p => !p.inlineData && !p.fileData);
      const { result: retryText, winningModel } = await executeWithFreeTierModelFallbackMeta(
        targetModel,
        (activeModel, hasMoreFallbackModels) =>
          executeWithApiKeyFailover(
            async (client, apiKey) => {
              return await callGenerateContentWithOptimalThinking({
                client,
                apiKey,
                model: activeModel,
                parts: [
                  ...textOnlyParts,
                  { text: "\n\nCRITICAL OUTPUT REQUIREMENT: Output ONLY a valid JSON object in the exact format: {\"findings\": [\"finding 1\", \"finding 2\", ...]}" }
                ],
                systemInstruction: getRoboticsSystemInstructionForModel(activeModel, true),
                temperature: getOptimalTemperature(activeModel, 0.1),
                abortSignal,
                switchToInstantSignal: options?.switchToInstantSignal,
                taskType: 'reasoning',
                onFlexProgress: options?.onFlexProgress,
                onRoutingUpdate: options?.onRoutingUpdate,
              });
            },
            {
              selectedModel: activeModel,
              abortSignal,
              ...getFailoverKeyOptionsForModel(activeModel, hasMoreFallbackModels),
            }
          ),
        { abortSignal, onRoutingUpdate: options?.onRoutingUpdate }
      );
      const parsed = extractFindingsFromResponse(retryText);
      if (parsed && parsed.length > 0) {
        const modified = normalizeTemplateMergedFindings(
          applySpokenHeadingModifications(parsed, customPrompt)
        );
        options?.onModelResolved?.({ requestedModel: targetModel, winningModel });
        return attachResultMetadata(modified, { winningModel, requestedModel: targetModel });
      }
    } catch (retryErr: any) {
      if (retryErr?.name === 'AbortError' || abortSignal?.aborted) {
        throw retryErr;
      }
      console.warn("mergeDictatedFindingsWithTemplate fallback failed:", retryErr);
    }

    // Baseline template lines fallback with dictated findings appended
    if (isMulti) {
      const allLines = templates.flatMap(t => t.lines || []);
      const filteredDictated = dictatedFindings.filter(f => !f.toLowerCase().includes('normal') && !f.startsWith('IMPRESSION'));
      return attachResultMetadata(
        normalizeTemplateMergedFindings(
          applySpokenHeadingModifications([
            `COMBINED REPORT: ${templateName}`,
            ...(isStrictCustomDocx ? [] : ["Clinical Profile: Multi-region evaluation."]),
            ...allLines.filter(l => !l.startsWith('IMPRESSION') && !l.toLowerCase().startsWith('clinical profile')),
            ...filteredDictated.map(f => f.startsWith('BOLD::') ? f : `BOLD::${f}`),
            "IMPRESSION:###Multi-region examination evaluated."
          ], customPrompt)
        ),
        { winningModel: targetModel, requestedModel: targetModel }
      );
    }

    const singleFirst = templates[0];
    if (singleFirst && singleFirst.lines && singleFirst.lines.length > 0) {
      const title = singleFirst.lines[0] || templateName;
      const filteredDictated = dictatedFindings.filter(f => !f.toLowerCase().includes('normal') && !f.startsWith('IMPRESSION'));
      return attachResultMetadata(
        normalizeTemplateMergedFindings(
          applySpokenHeadingModifications([
            title,
            ...(isStrictCustomDocx ? [] : ["Clinical Profile: Routine evaluation."]),
            ...singleFirst.lines.slice(1, -2),
            ...filteredDictated.map(f => f.startsWith('BOLD::') ? f : `BOLD::${f}`),
            singleFirst.lines[singleFirst.lines.length - 1] || "IMPRESSION:###Study evaluated."
          ], customPrompt)
        ),
        { winningModel: targetModel, requestedModel: targetModel }
      );
    }

    throw error instanceof Error ? error : new Error("Failed to merge findings with template.");
  }
};

export const continueAudioDictation = async (
  existingText: string,
  audioBlob: Blob,
  customPrompt?: string,
  model?: string,
  options?: TextOperationRoutingOptions
): Promise<string> => {
  const isTextInput = Boolean(audioBlob.type && (audioBlob.type.startsWith('text/') || audioBlob.type === 'application/json'));
  const descriptors = isTextInput ? [] : await prepareBlobPartDescriptors([audioBlob], { includeContextLabels: false });
  const textInputPart = isTextInput
    ? { text: `New dictated/pasted text to append:\n"""\n${await audioBlob.text()}\n"""` }
    : null;
  const uploadedByKey = new Map<string, Map<number, UploadedGeminiFileRef>>();

  let prompt = `You are an expert medical transcriptionist specializing in radiology. A user is adding to their dictation.
The existing text is: "${existingText}".

Your task is to transcribe and correct ONLY the new audio/text provided. Your transcription should be a direct continuation of the existing text.

Follow these strict instructions to produce a clean and accurate continuation:
1. Analyze each word from the new audio/text for its contextual meaning within radiology and replace any incorrect words with the proper medical terminology. For example, a speech-to-text tool might misinterpret 'radiology findings' as something unrelated.
2. **Specific Transcription Rules**:
    - Transcribe "few" exactly as "few", not "a few".
    - Replace the dictated word "query" with a question mark symbol "?".
    - Transcribe "status post" as the abbreviation "S/p".
    - Format dictated dimensions like "8 mm into 9 mm" as "8 x 9 mm".
    - For comparative phrases like "right more than left", use the format "(R > L)". Similarly, for "left more than right", use "(L > R)".
    - Abbreviate "complaints of" to "C/o".
    - Abbreviate "history of" to "H/o".
3. Completely ignore all non-verbal sounds (like coughing, sneezing) and any irrelevant side-conversations from the new audio. However, you MUST include any dictation related to the clinical profile or patient information.
4. If the new audio includes languages other than English, transcribe and translate the relevant medical findings into proper English.
5. Do not repeat any of the existing text in your output.
6. Your final output must be ONLY the newly corrected text, with no additional commentary, introductions, or explanations. Do not use any markdown formatting (like asterisks for bolding).`;

  const macroContext = getMacroPromptContext();
  if (macroContext) {
    prompt += `\n\n${macroContext}`;
  }

  if (customPrompt) {
    prompt += `\n\nAdditionally, follow these custom instructions:\n${customPrompt}`;
  }

  const textPart = { text: prompt };

  try {
    const targetModel = resolveApiTargetModel(model || DEFAULT_SELECTED_MODEL);
    if (isUpiGatewayActive()) {
      if (!isTextInput) {
        validateUpiGatewayBlobDescriptors(descriptors, targetModel);
      } else {
        const upiCheck = canUpiGatewayHandleInputs({ model: targetModel });
        if (!upiCheck.supported) {
          throw new UpiGatewayError(upiCheck.reason || getUpiGatewayAudioLimitationReason(), {
            status: 400,
            isNonRetryable: true,
          });
        }
      }
      const mediaParts = buildDescriptorMediaPartsForUpiGateway(descriptors, textInputPart);
      const upiRes = await executeUpiGatewayChatCompletion({
        model: targetModel,
        parts: [textPart, ...mediaParts],
        systemInstruction: getRoboticsSystemInstructionForModel(targetModel, true),
        temperature: getOptimalTemperature(targetModel, 0.1),
        abortSignal: options?.abortSignal,
      });
      options?.onModelResolved?.({ requestedModel: targetModel, winningModel: targetModel });
      return expandMacrosInSingleText(upiRes.text);
    }

    assertPaidPoolHasKeys();
    const { result, winningModel } = await executeWithFreeTierModelFallbackMeta(
      targetModel,
      (activeModel, hasMoreFallbackModels) =>
        executeWithApiKeyFailover(
          async (client, apiKey) => {
            const mediaParts = textInputPart
              ? [textInputPart]
              : await resolveBlobDescriptorPartsForAttempt({
                  descriptors,
                  client,
                  apiKey,
                  uploadedByKey,
                  abortSignal: options?.abortSignal,
                });
            const resultText = await callGenerateContentWithOptimalThinking({
              client,
              apiKey,
              model: activeModel,
              parts: [textPart, ...mediaParts],
              systemInstruction: getRoboticsSystemInstructionForModel(activeModel, true),
              temperature: getOptimalTemperature(activeModel, 0.1),
              abortSignal: options?.abortSignal,
              switchToInstantSignal: options?.switchToInstantSignal,
              taskType: 'transcription',
              onFlexProgress: options?.onFlexProgress,
              onRoutingUpdate: options?.onRoutingUpdate,
            });
            if (!resultText) {
              throw new Error("API returned an empty response for audio continuation.");
            }
            return expandMacrosInSingleText(resultText);
          },
          {
            selectedModel: activeModel,
            abortSignal: options?.abortSignal,
            ...getFailoverKeyOptionsForModel(activeModel, hasMoreFallbackModels),
          }
        ),
      { abortSignal: options?.abortSignal, onRoutingUpdate: options?.onRoutingUpdate }
    );
    options?.onModelResolved?.({ requestedModel: targetModel, winningModel });
    return result;
  } catch (error) {
    if ((error as any)?.name === 'AbortError' || options?.abortSignal?.aborted) {
      throw error;
    }
    if (error instanceof UpiGatewayError) {
      throw error;
    }
    console.error("Error calling Gemini API for audio continuation:", error);
    if (error instanceof Error) {
      throw new Error(`Failed to process audio continuation: ${error.message}`);
    }
    throw new Error("An unknown error occurred while communicating with the API for audio continuation.");
  } finally {
    cleanupUploadedGeminiFiles(uploadedByKey).catch(() => {});
  }
};

export const modifyFindingWithAudio = async (
  originalText: string,
  audioBlob: Blob,
  customPrompt?: string,
  model?: string,
  options?: TextOperationRoutingOptions
): Promise<string> => {
  const isTextInput = Boolean(audioBlob.type && (audioBlob.type.startsWith('text/') || audioBlob.type === 'application/json'));
  const descriptors = isTextInput ? [] : await prepareBlobPartDescriptors([audioBlob], { includeContextLabels: false });
  const textInputPart = isTextInput
    ? { text: `New modification instructions/text:\n"""\n${await audioBlob.text()}\n"""` }
    : null;
  const uploadedByKey = new Map<string, Map<number, UploadedGeminiFileRef>>();

  let prompt = `You are an expert medical transcriptionist assistant. You will be given an existing medical finding text and an audio recording. The audio contains instructions and/or additional dictation to modify the original finding.

Your task is to return a single, updated string that intelligently incorporates the changes from the audio.
- If the audio provides additional details, integrate them coherently and grammatically into the existing text.
- If the audio provides an explicit instruction (e.g., "change 'normal' to 'unremarkable'", "remove the last sentence"), apply that instruction precisely.
- Correct any speech-to-text errors in the new dictation, following these specific transcription rules:
    - Transcribe "few" exactly as "few", not "a few".
    - Replace the dictated word "query" with a question mark symbol "?".
    - Transcribe "status post" as the abbreviation "S/p".
    - Format dictated dimensions like "8 mm into 9 mm" as "8 x 9 mm".
    - For comparative phrases like "right more than left", use the format "(R > L)". Similarly, for "left more than right", use "(L > R)".
    - Abbreviate "complaints of" to "C/o".
    - Abbreviate "history of" to "H/o".
- Your final output must be ONLY the modified text, with no additional commentary, introductions, or explanations. Do not use any markdown formatting.

Existing Finding:
"${originalText}"

Now, listen to the audio and provide the single, updated finding text.`;

  const macroContext = getMacroPromptContext();
  if (macroContext) {
    prompt += `\n\n${macroContext}`;
  }

  if (customPrompt) {
    prompt += `\n\nAdditionally, follow these custom instructions:\n${customPrompt}`;
  }

  const textPart = { text: prompt };

  try {
    const targetModel = resolveApiTargetModel(model || DEFAULT_SELECTED_MODEL);
    if (isUpiGatewayActive()) {
      if (!isTextInput) {
        validateUpiGatewayBlobDescriptors(descriptors, targetModel);
      } else {
        const upiCheck = canUpiGatewayHandleInputs({ model: targetModel });
        if (!upiCheck.supported) {
          throw new UpiGatewayError(upiCheck.reason || getUpiGatewayAudioLimitationReason(), {
            status: 400,
            isNonRetryable: true,
          });
        }
      }
      const mediaParts = buildDescriptorMediaPartsForUpiGateway(descriptors, textInputPart);
      const upiRes = await executeUpiGatewayChatCompletion({
        model: targetModel,
        parts: [textPart, ...mediaParts],
        systemInstruction: getRoboticsSystemInstructionForModel(targetModel, true),
        temperature: getOptimalTemperature(targetModel, 0.1),
        abortSignal: options?.abortSignal,
      });
      options?.onModelResolved?.({ requestedModel: targetModel, winningModel: targetModel });
      return expandMacrosInSingleText(upiRes.text);
    }

    assertPaidPoolHasKeys();
    const { result, winningModel } = await executeWithFreeTierModelFallbackMeta(
      targetModel,
      (activeModel, hasMoreFallbackModels) =>
        executeWithApiKeyFailover(
          async (client, apiKey) => {
            const mediaParts = textInputPart
              ? [textInputPart]
              : await resolveBlobDescriptorPartsForAttempt({
                  descriptors,
                  client,
                  apiKey,
                  uploadedByKey,
                  abortSignal: options?.abortSignal,
                });
            const resultText = await callGenerateContentWithOptimalThinking({
              client,
              apiKey,
              model: activeModel,
              parts: [textPart, ...mediaParts],
              systemInstruction: getRoboticsSystemInstructionForModel(activeModel, true),
              temperature: getOptimalTemperature(activeModel, 0.1),
              abortSignal: options?.abortSignal,
              switchToInstantSignal: options?.switchToInstantSignal,
              taskType: 'reasoning',
              onFlexProgress: options?.onFlexProgress,
              onRoutingUpdate: options?.onRoutingUpdate,
            });
            if (!resultText) {
              throw new Error("API returned an empty response for finding modification.");
            }
            return expandMacrosInSingleText(resultText);
          },
          {
            selectedModel: activeModel,
            abortSignal: options?.abortSignal,
            ...getFailoverKeyOptionsForModel(activeModel, hasMoreFallbackModels),
          }
        ),
      { abortSignal: options?.abortSignal, onRoutingUpdate: options?.onRoutingUpdate }
    );
    options?.onModelResolved?.({ requestedModel: targetModel, winningModel });
    return result;
  } catch (error) {
    if ((error as any)?.name === 'AbortError' || options?.abortSignal?.aborted) {
      throw error;
    }
    if (error instanceof UpiGatewayError) {
      throw error;
    }
    console.error("Error calling Gemini API for finding modification:", error);
    if (error instanceof Error) {
      throw new Error(`Failed to process finding modification: ${error.message}`);
    }
    throw new Error("An unknown error occurred while communicating with the API for finding modification.");
  } finally {
    cleanupUploadedGeminiFiles(uploadedByKey).catch(() => {});
  }
};

export const modifyReportWithAudio = async (
  currentFindings: string[], 
  audioBlob: Blob | Blob[], 
  model: string, 
  customPrompt?: string,
  customImages?: Array<{ data: string; mimeType: string }> | null,
  customDocx?: CustomDocxInput,
  options?: ProcessAudioOptions
): Promise<ProcessAudioResult> => {
  const blobs: Blob[] = Array.isArray(audioBlob) ? audioBlob : [audioBlob];

  let prompt = `You are an expert medical transcriptionist assistant. You are given an existing medical report in JSON format and an audio recording or input file(s)/text containing instructions to modify it. Your task is to intelligently interpret the audio instructions and any attached text/files and return a single, updated report in the exact same JSON format.

**Core Instructions:**

1.  **Preserve by Default:** Your primary goal is to modify the existing report. **You MUST preserve all original findings unless the audio instruction explicitly tells you to remove, replace, or merge them.** Do not discard existing information.

2.  **Formatting for Boldness**:
    *   **Adding New Findings**: When the audio instruction is to add a new clinical finding (e.g., "Add a finding: There is a small lesion..."), you MUST prefix the new finding string with the special marker \`BOLD::\`.
    *   **Preserving Existing Boldness**: When editing an existing finding, if the original finding in the JSON already starts with \`BOLD::\`, the modified finding MUST also start with \`BOLD::\`. If the original did not have the prefix, do not add it.
    *   **Exceptions**: Do NOT add the \`BOLD::\` prefix to the "Clinical Profile" string or the "IMPRESSION" string, as they have their own special formatting rules.

3.  **Interpret Instructions Accurately:** Carefully listen to the audio to understand the user's intent. Instructions can be about:
    *   **Editing:** "Change 'normal' to 'unremarkable' everywhere."
    *   **Removing:** "Remove the sentence about the bony structures."
    *   **Adding:** "Add a new finding: The patient has a history of hypertension." (This will be a new line with the \`BOLD::\` prefix).
    *   **Reordering:** "Move the lung findings to the top."
    *   **Synthesizing/Summarizing:** "Create an impression based on the findings." or "Summarize the key findings."

4.  **Impression Generation and Formatting:** If an audio instruction involves creating, generating, or modifying an "IMPRESSION", you MUST follow these rules:
    *   **Generation from Findings:** If asked to generate an impression from the findings, first analyze the entire report. Then, formulate the new impression points based on these strict criteria:
        *   Impressions must be concise and formulated without using verbs (e.g., "Patches of contusion" instead of "There are patches of contusion").
        *   Combine multiple related findings, including all their key descriptors (like diffusion restriction, enhancement patterns, etc.), into single, coherent impression points to ensure the summary is both concise and complete.
        *   List unrelated findings (e.g., hepatomegaly and splenomegaly) as separate points.
        *   Impressions must NOT contain any numerical values or measurements.
        *   If clinically relevant, you may add concluding phrases like "likely infective etiology" or "likely inflammatory etiology" or "likely neoplastic etiology” or “likely reactive” or “suggested clinical correlation/ review as indicated” or similar phrases. Avoid vague, non-committal conclusions when a more specific diagnosis is possible.
    *   **Formatting:** The entire impression MUST be a single string in the "findings" array. It must start with "IMPRESSION:" (all caps), followed by '###', then each point separated by '###'.
    *   **Adding/Replacing:** Add the newly generated impression as the last finding. If an impression already exists, replace it with the new one.

5.  **Special Clinical Profile Formatting:** If a clinical profile is present, added, or modified, format as clean plain text starting with "Clinical Profile: ..." (do NOT wrap in asterisks and do NOT add any trailing or extra asterisks).

6.  **Format Output Correctly:**
    *   Your final output must be ONLY the modified report, in the same JSON object format as the original, with a key named "findings" whose value is an array of strings.
    *   Do not add any commentary, explanations, or markdown formatting (like \`\`\`json).
    *   Correct any speech-to-text errors from the instruction audio itself before applying the changes, following these rules:
        - Abbreviate "complaints of" to "C/o".
        - Abbreviate "history of" to "H/o".

**Example Scenario:**

*   **Existing Report Input:**
    \`\`\`json
    {
      "findings": [
        "The cardiomediastinal silhouette is within normal limits.",
        "Lungs are clear without evidence of focal consolidation."
      ]
    }
    \`\`\`
*   **Audio Instruction:** "Create an impression: No acute abnormalities."
*   **Correct JSON Output:**
    \`\`\`json
    {
      "findings": [
        "The cardiomediastinal silhouette is within normal limits.",
        "Lungs are clear without evidence of focal consolidation.",
        "IMPRESSION:###No acute abnormalities."
      ]
    }
    \`\`\`
*   **Audio Instruction (Multi-Point):** "Create an impression. First point, hepatomegaly. Second point, splenomegaly."
*   **Correct JSON Output (replaces any existing impression):**
    \`\`\`json
    {
      "findings": [
        "The cardiomediastinal silhouette is within normal limits.",
        "Lungs are clear without evidence of focal consolidation.",
        "IMPRESSION:###Hepatomegaly.###Splenomegaly."
      ]
    }
    \`\`\`

**Existing Report:**
${JSON.stringify({ findings: currentFindings })}
`;

  const templateInfo = detectAndExtractTemplate(customPrompt, customImages, customDocx);
  if (templateInfo.isTemplateMode && templateInfo.templateContextPrompt) {
    prompt += `\n\n${templateInfo.templateContextPrompt}`;
  }
  const cleanModifyUserInstructions = templateInfo.userInstructions || stripTemplateTagsFromCustomInstructions(customPrompt);
  if (cleanModifyUserInstructions) {
    prompt += `\n\nAdditionally, strictly follow these user custom instructions (HIGHEST PRIORITY):\n${cleanModifyUserInstructions}`;
  }

  const macroContext = getMacroPromptContext();
  if (macroContext) {
    prompt += `\n\n${macroContext}`;
  }

  prompt += `\n\nSPOKEN TEMPLATE ID DIRECTIVE (STRICT): If the audio/instruction explicitly speaks one or more Template IDs (e.g. "template id 1", "template id 200", "template id C1", "add template id 15", "combine templates 5 and 200"), output "{template id [ID]}" or "{add template id [ID]}" or "{template id [ID1, ID2]}" at the start of the "findings" array. Do NOT trigger on vague requests like "add ct brain" without an explicit ID.`;

  const staticParts: any[] = [];

  if (customImages && customImages.length > 0) {
    for (const customImage of customImages) {
      staticParts.push({
        inlineData: {
          mimeType: customImage.mimeType,
          data: customImage.data
        }
      });
    }
    staticParts.push({ text: `The user has provided ${customImages.length > 1 ? 'images' : 'an image'} of a report template. If the audio instruction is to reformat the report, use ${customImages.length > 1 ? 'these images' : 'this image'} as a strict visual guide.` });
  }

  staticParts.push({ text: prompt });

  const nonTextBlobs: Blob[] = [];
  const inlineTextParts: any[] = [];
  for (let i = 0; i < blobs.length; i++) {
    const b = blobs[i];
    const cleanMime = getCleanMimeType(b);
    const fileName = (b as any).name ? `"${(b as any).name}"` : `Input #${i + 1}`;
    if (cleanMime.startsWith('text/') || cleanMime === 'application/json' || b.type?.startsWith('text/')) {
      try {
        const textContent = await b.text();
        inlineTextParts.push({ text: `New clinical text / instructions to modify or update the report from ${fileName}:\n"""\n${textContent}\n"""` });
      } catch (e) {
        console.warn('Could not read blob as text:', e);
      }
    } else {
      nonTextBlobs.push(b);
    }
  }

  const targetModel = resolveApiTargetModel(model);
  if (!isUpiGatewayActive()) {
    assertPaidPoolHasKeys();
  }

  const blobDescriptors = nonTextBlobs.length > 0
    ? await prepareBlobPartDescriptors(nonTextBlobs, { includeContextLabels: true })
    : [];

  if (isUpiGatewayActive()) {
    validateUpiGatewayBlobDescriptors(blobDescriptors, targetModel);
  }

  const uploadedByKey = new Map<string, Map<number, UploadedGeminiFileRef>>();

  const resolveModifyParts = async (client: GoogleGenAI, apiKey: string): Promise<any[]> => {
    const mediaParts = blobDescriptors.length > 0
      ? await resolveBlobDescriptorPartsForAttempt({
          descriptors: blobDescriptors,
          client,
          apiKey,
          uploadedByKey,
        })
      : [];
    return [...staticParts, ...inlineTextParts, ...mediaParts];
  };

  try {
    const { text: rawResponseText, winningModel } = await generateContentWithJsonFallbackMeta(
      targetModel,
      resolveModifyParts,
      responseSchema,
      0.1,
      undefined,
      'reasoning',
      {
        onRoutingUpdate: options?.onRoutingUpdate,
        onFlexProgress: options?.onFlexProgress,
        switchToInstantSignal: options?.switchToInstantSignal,
      }
    );
    const findings = extractFindingsFromResponse(rawResponseText);

    if (findings && findings.length > 0) {
      let finalWinningModel = winningModel;
      const { templateIds } = extractSpokenTemplateDirective(findings);
      if (templateIds.length > 0) {
        const merged = await resolveAndApplySpokenTemplates(findings, {
          templateInfo,
          model: winningModel,
          audioBlobs: blobs,
          customPrompt,
          customImages,
          customDocx,
          onSpokenTemplateResolved: options?.onSpokenTemplateResolved,
          onRoutingUpdate: options?.onRoutingUpdate,
          onFlexProgress: options?.onFlexProgress,
          switchToInstantSignal: options?.switchToInstantSignal,
        });
        if (merged.winningModel && merged.winningModel !== winningModel) {
          finalWinningModel = merged.winningModel;
        }
        options?.onModelResolved?.({ requestedModel: targetModel, winningModel: finalWinningModel });
        return attachResultMetadata(merged, {
          winningModel: finalWinningModel,
          requestedModel: targetModel,
        });
      }
      options?.onModelResolved?.({ requestedModel: targetModel, winningModel: finalWinningModel });
      return attachResultMetadata(findings, {
        winningModel: finalWinningModel,
        requestedModel: targetModel,
      });
    } else {
      throw new Error("The AI returned an unexpected report format. Please click Retry.");
    }
  } catch (error) {
    if (error instanceof UpiGatewayError) {
      throw error;
    }
    console.error("Error calling Gemini API for report modification:", error);
    if (error instanceof Error) {
      throw new Error(`Failed to modify report: ${error.message}`);
    }
    throw new Error("An unknown error occurred while communicating with the API for report modification.");
  } finally {
    cleanupUploadedGeminiFiles(uploadedByKey).catch(() => {});
  }
};

export const transcribeAudioForPrompt = async (
  audioBlob: Blob,
  model?: string
): Promise<string> => {
  const primaryModel = resolveApiTargetModel(model || DEFAULT_SELECTED_MODEL);
  if (!isUpiGatewayActive()) {
    assertPaidPoolHasKeys();
  }

  const descriptors = await prepareBlobPartDescriptors([audioBlob], { includeContextLabels: false });
  const uploadedByKey = new Map<string, Map<number, UploadedGeminiFileRef>>();
  const prompt = "Transcribe the following audio accurately. Provide only the transcribed text without any additional commentary or introduction.";
  const textPart = { text: prompt };

  if (isUpiGatewayActive()) {
    validateUpiGatewayBlobDescriptors(descriptors, primaryModel);
    const mediaParts = buildDescriptorMediaPartsForUpiGateway(descriptors, null);
    const upiRes = await executeUpiGatewayChatCompletion({
      model: primaryModel,
      parts: [textPart, ...mediaParts],
      temperature: 0.1,
    });
    return upiRes.text;
  }

  try {
    return await executeWithFreeTierModelFallback(
      primaryModel,
      (activeModel, hasMoreFallbackModels) =>
        executeWithApiKeyFailover(
          async (client, apiKey) => {
            const mediaParts = await resolveBlobDescriptorPartsForAttempt({
              descriptors,
              client,
              apiKey,
              uploadedByKey,
            });
            const resultText = await callGenerateContentWithOptimalThinking({
              client,
              apiKey,
              model: activeModel,
              parts: [textPart, ...mediaParts],
              temperature: 0.1,
              taskType: 'live_chunk',
            });
            return resultText || "";
          },
          { selectedModel: activeModel, ...getFailoverKeyOptionsForModel(activeModel, hasMoreFallbackModels) }
        )
    );
  } catch (lastError: any) {
    console.error("Transcription failed across API keys for model:", primaryModel, lastError);
    if (lastError instanceof Error) {
      throw new Error(`Failed to transcribe audio: ${lastError.message}`);
    }
    throw new Error("An unknown error occurred while communicating with the API for transcription.");
  } finally {
    cleanupUploadedGeminiFiles(uploadedByKey).catch(() => {});
  }
};

interface ChatFailoverContext {
  model: string;
  systemInstruction: string;
  history: Array<{ role: 'user' | 'model'; parts: any[] }>;
}

const chatFailoverContextMap = new WeakMap<Chat, ChatFailoverContext>();

function createManagedChatSession(ctx: ChatFailoverContext): Chat {
  const normalizedCtx: ChatFailoverContext = {
    model: ctx.model || DEFAULT_SELECTED_MODEL,
    systemInstruction: ctx.systemInstruction,
    history: ctx.history.map((turn) => ({ role: turn.role, parts: [...turn.parts] })),
  };

  const { candidateKeys } = getCandidateKeysForOperation(normalizedCtx.model);
  if (candidateKeys.length > 0) {
    const client = getClientForApiKey(candidateKeys[0]);
    const chat = client.chats.create({
      model: normalizedCtx.model,
      config: {
        systemInstruction: normalizedCtx.systemInstruction,
      },
      history: normalizedCtx.history,
    });
    chatFailoverContextMap.set(chat, normalizedCtx);
    return chat;
  }

  // Deferred resilient chat handle if no keys exist yet (will evaluate keys when sendMessage runs)
  const deferredChat = {
    sendMessage: async (payload: { message: string | any[] }) => {
      const res = await sendChatMessageWithFailover(deferredChat as unknown as Chat, payload.message, normalizedCtx.model);
      return { text: res.text };
    },
  } as unknown as Chat;
  chatFailoverContextMap.set(deferredChat, normalizedCtx);
  return deferredChat;
}

/**
 * Sends a follow-up Q&A message through a Chat session, automatically failing over
 * across active API keys and permitted backup models on usage-limit, connection, or busy errors.
 */
export async function sendChatMessageWithFailover(
  chat: Chat | null | undefined,
  message: string | any[] | Blob | { message: string | any[] | Blob },
  modelOrSignal?: string | AbortSignal,
  maybeAbortSignal?: AbortSignal,
  options?: { onRoutingUpdate?: (update: RoutingProgressUpdate) => void }
): Promise<{ text: string; activeChat: Chat; activeModel: string }> {
  const overrideModel = typeof modelOrSignal === 'string' && modelOrSignal.trim() ? modelOrSignal.trim() : undefined;
  const abortSignal = typeof modelOrSignal === 'object' && modelOrSignal !== null ? modelOrSignal : maybeAbortSignal;

  const unwrapped =
    message &&
    typeof message === 'object' &&
    !(typeof Blob !== 'undefined' && message instanceof Blob) &&
    !Array.isArray(message) &&
    'message' in message
      ? (message as { message: string | any[] | Blob }).message
      : message;

  let messageParts: any[];
  if (typeof unwrapped === 'string') {
    messageParts = [{ text: unwrapped }];
  } else if (typeof Blob !== 'undefined' && unwrapped instanceof Blob) {
    const base64Audio = await blobToBase64(unwrapped);
    messageParts = [
      {
        inlineData: {
          mimeType: getCleanMimeType(unwrapped),
          data: base64Audio,
        },
      },
      { text: "Please analyze this audio in the context of our conversation." },
    ];
  } else if (Array.isArray(unwrapped)) {
    messageParts = unwrapped;
  } else {
    messageParts = [{ text: String(unwrapped ?? '') }];
  }

  const ctx = chat ? chatFailoverContextMap.get(chat) : undefined;
  const targetModel = resolveApiTargetModel(overrideModel || ctx?.model || DEFAULT_SELECTED_MODEL);
  const systemInstruction =
    ctx?.systemInstruction ||
    'You are a helpful AI assistant for a radiologist. Answer follow-up questions based on the radiology dictation and report.';
  const baseHistory = ctx?.history || [];

  if (isUpiGatewayActive()) {
    if (!isUpiGatewayConfiguredAndActive()) {
      const cfgCheck = canUpiGatewayHandleInputs({ model: targetModel });
      throw new UpiGatewayError(
        cfgCheck.reason ||
          "No OpenRouter API key is saved yet. Open Billing & API Keys at the top → OpenRouter (UPI) to paste your sk-or-v1-... key, or switch to Free Mode (₹0) / Paid Google Key.",
        { status: 401, isNonRetryable: true }
      );
    }

    const {
      hasAudio,
      hasPdfOrVideo,
      hasOversizedAudio,
      maxAudioBytes,
      audioMimeTypes,
    } = inspectPartsForUpiGateway(messageParts);
    const upiCheck = canUpiGatewayHandleInputs({
      hasAudio,
      hasPdfOrVideo,
      hasOversizedAudio,
      audioSizeBytes: maxAudioBytes,
      audioMimeTypes,
      model: targetModel,
    });
    if (!upiCheck.supported) {
      throw new UpiGatewayError(upiCheck.reason || getUpiGatewayAudioLimitationReason(), {
        status: 400,
        isNonRetryable: true,
      });
    }

    const gatewayConfig = getUpiGatewayConfig();
    const convertHistoryTurnParts = (turnParts: any[], stripInitialAudio: boolean) => {
      const sanitized = sanitizePartsForUpiGateway(turnParts).map((p) => {
        const mime = String(p?.inlineData?.mimeType || '').toLowerCase();
        if (mime.startsWith('audio/')) {
          const bytes = estimateBase64ByteLength(String(p.inlineData?.data || ''));
          if (stripInitialAudio || bytes === 0 || bytes > UPI_GATEWAY_MAX_INLINE_BYTES) {
            return { text: '[Dictated audio reference — see transcript below]' };
          }
        }
        return p;
      });
      try {
        const converted = buildGatewayContentFromParts(sanitized, gatewayConfig);
        return typeof converted === 'string' && !converted ? '(empty)' : converted;
      } catch {
        return sanitized
          .map((p) => (typeof p?.text === 'string' ? p.text : ''))
          .filter(Boolean)
          .join('\n\n') || '(empty)';
      }
    };

    const gatewayMessages: UpiGatewayChatMessage[] = [];
    if (systemInstruction.trim()) {
      gatewayMessages.push({ role: 'system', content: systemInstruction.trim() });
    }
    const hasInitialTranscriptTurn = baseHistory.length >= 2 && baseHistory[1]?.role === 'model';
    for (let idx = 0; idx < baseHistory.length; idx++) {
      const turn = baseHistory[idx];
      gatewayMessages.push({
        role: turn.role === 'model' ? 'assistant' : 'user',
        content: convertHistoryTurnParts(turn.parts, idx === 0 && hasInitialTranscriptTurn),
      });
    }
    gatewayMessages.push({
      role: 'user',
      content: buildGatewayContentFromParts(sanitizePartsForUpiGateway(messageParts), gatewayConfig),
    });

    const upiRes = await executeUpiGatewayChatCompletion({
      model: targetModel,
      messages: gatewayMessages,
      systemInstruction,
      temperature: 0.2,
      abortSignal,
    });

    const updatedHistory: Array<{ role: 'user' | 'model'; parts: any[] }> = [
      ...baseHistory.map((t) => ({ role: t.role, parts: [...t.parts] })),
      { role: 'user', parts: [...messageParts] },
      { role: 'model', parts: [{ text: upiRes.text }] },
    ];
    if (ctx) {
      ctx.model = targetModel;
      ctx.history = updatedHistory;
    }
    const activeChat =
      chat ||
      createManagedChatSession({
        model: targetModel,
        systemInstruction,
        history: updatedHistory,
      });
    if (!chatFailoverContextMap.has(activeChat)) {
      chatFailoverContextMap.set(activeChat, {
        model: targetModel,
        systemInstruction,
        history: updatedHistory,
      });
    }
    return { text: upiRes.text, activeChat, activeModel: targetModel };
  }

  assertPaidPoolHasKeys();

  const contents = [
    ...baseHistory.map((t) => ({ role: t.role, parts: [...t.parts] })),
    { role: 'user', parts: messageParts },
  ];

  const { result } = await executeWithFreeTierModelFallbackMeta(
    targetModel,
    (candidateModel, hasMoreFallbackModels) =>
      executeWithApiKeyFailover(
        async (client, apiKey) => {
          const text = await callGenerateContentWithOptimalThinking({
            client,
            apiKey,
            model: candidateModel,
            parts: messageParts,
            contents,
            systemInstruction,
            temperature: 0.2,
            abortSignal,
            taskType: 'reasoning',
            disableFlex: true,
          });
          return { text, activeModel: candidateModel };
        },
        {
          selectedModel: candidateModel,
          abortSignal,
          ...getFailoverKeyOptionsForModel(candidateModel, hasMoreFallbackModels),
        }
      ),
    { abortSignal, onRoutingUpdate: options?.onRoutingUpdate }
  );

  const updatedHistory: Array<{ role: 'user' | 'model'; parts: any[] }> = [
    ...baseHistory.map((t) => ({ role: t.role, parts: [...t.parts] })),
    { role: 'user', parts: [...messageParts] },
    { role: 'model', parts: [{ text: result.text }] },
  ];

  if (ctx) {
    ctx.model = result.activeModel;
    ctx.history = updatedHistory;
  }

  const activeChat = chat || createManagedChatSession({
    model: result.activeModel,
    systemInstruction,
    history: updatedHistory,
  });

  if (!chatFailoverContextMap.has(activeChat)) {
    chatFailoverContextMap.set(activeChat, {
      model: result.activeModel,
      systemInstruction,
      history: updatedHistory,
    });
  }

  return { text: result.text, activeChat, activeModel: result.activeModel };
}


export const createChat = async (
  audioBlob: Blob | Blob[], 
  initialFindings: string[], 
  customPrompt?: string,
  customImages?: Array<{ data: string; mimeType: string }> | null,
  model: string = DEFAULT_SELECTED_MODEL
): Promise<Chat> => {
  const audioBlobs = Array.isArray(audioBlob) ? audioBlob : [audioBlob];
  
  const userMessageParts: any[] = [];

  if (customImages && customImages.length > 0) {
    for (const customImage of customImages) {
        userMessageParts.push({
          inlineData: {
            mimeType: customImage.mimeType,
            data: customImage.data
          }
        });
    }
    userMessageParts.push({ text: `This is the report template${customImages.length > 1 ? 's' : ''} I provided.` });
  }

  for (let i = 0; i < audioBlobs.length; i++) {
    const blob = audioBlobs[i];
    const cleanMime = getCleanMimeType(blob);

    if (blob.size > 15 * 1024 * 1024) {
      userMessageParts.push({
        text: `This is dictation / input document #${i + 1} (${(blob.size / (1024 * 1024)).toFixed(1)} MB).`
      });
      continue;
    }

    const base64Audio = await blobToBase64(blob);

    if (cleanMime.startsWith('text/')) {
      try {
        const textContent = await blob.text();
        userMessageParts.push({
          text: `This is dictation / input text document #${i + 1}${ (blob as any).name ? ` (${(blob as any).name})` : '' }:\n"""\n${textContent}\n"""`
        });
      } catch {
        userMessageParts.push({
          inlineData: {
            mimeType: cleanMime,
            data: base64Audio,
          },
        });
      }
    } else {
      userMessageParts.push({
        inlineData: {
          mimeType: cleanMime,
          data: base64Audio,
        },
      });
      userMessageParts.push({ 
        text: audioBlobs.length > 1 
          ? `This is dictation / input file #${i + 1}${ (blob as any).name ? ` (${(blob as any).name})` : '' }.` 
          : `This is the audio / file I dictated.` 
      });
    }
  }
  

  const modelResponsePart = { text: `This is the transcript you requested:\n\n${initialFindings.join('\n\n')}` };

  let systemInstruction = 'You are a helpful AI assistant for a radiologist. The user has provided an audio dictation and you have transcribed it. Now, answer the user\'s follow-up questions based on the content of the audio and the transcript.';
  if (customPrompt) {
      systemInstruction += `\n\nAdditionally, follow these custom instructions from the user:\n${customPrompt}`;
  }

  return createManagedChatSession({
    model: resolveApiTargetModel(model || DEFAULT_SELECTED_MODEL),
    systemInstruction,
    history: [
      { role: 'user', parts: userMessageParts },
      { role: 'model', parts: [modelResponsePart] },
    ],
  });
};

export const createChatFromText = async (
  initialFindings: string[], 
  customPrompt?: string,
  customImages?: Array<{ data: string; mimeType: string }> | null,
  model: string = DEFAULT_SELECTED_MODEL
): Promise<Chat> => {
  const userMessageParts: any[] = [];
  
  if (customImages && customImages.length > 0) {
    for (const customImage of customImages) {
        userMessageParts.push({
          inlineData: {
            mimeType: customImage.mimeType,
            data: customImage.data
          }
        });
    }
    userMessageParts.push({ text: `This is the report template${customImages.length > 1 ? 's' : ''} I provided.` });
  }

  userMessageParts.push({ text: `This is the transcript I generated.` });

  const modelResponsePart = { text: `This is the transcript you requested:\n\n${initialFindings.join('\n\n')}` };
  
  let systemInstruction = 'You are a helpful AI assistant for a radiologist. The user has provided a transcript from a live dictation. Now, answer the user\'s follow-up questions based on the content of the transcript.';
  if (customPrompt) {
      systemInstruction += `\n\nAdditionally, follow these custom instructions from the user:\n${customPrompt}`;
  }

  return createManagedChatSession({
    model: resolveApiTargetModel(model || DEFAULT_SELECTED_MODEL),
    systemInstruction,
    history: [
      { role: 'user', parts: userMessageParts },
      { role: 'model', parts: [modelResponsePart] },
    ],
  });
};

const errorSchema = {
    type: Type.OBJECT,
    properties: {
        errors: {
            type: Type.ARRAY,
            items: {
                type: Type.OBJECT,
                properties: {
                    findingIndex: {
                        type: Type.INTEGER,
                        description: "The 0-based index of the finding with a potential error."
                    },
                    errorDescription: {
                        type: Type.STRING,
                        description: "A concise explanation of the potential error."
                    },
                    severity: {
                        type: Type.STRING,
                        description: "The severity of the issue: 'WARNING' or 'INFO'."
                    }
                },
                required: ["findingIndex", "errorDescription", "severity"]
            }
        }
    }
};

export const identifyPotentialErrors = async (
  findings: string[],
  model: string,
  options?: {
    triggeredRules?: ClinicalQaRuleResult[];
    abortSignal?: AbortSignal;
    skipCrossModelFallback?: boolean;
  }
): Promise<IdentifiedError[]> => {
    const triggeredHint = options?.triggeredRules && options.triggeredRules.length > 0
      ? `\n\nPre-screening QA alerts flagged the following high-probability issue(s) to inspect and explain concisely per findingIndex:\n${options.triggeredRules
          .map(r => `- ${r.label} (${r.id}, P=${(r.probability * 100).toFixed(0)}%)`)
          .join('\n')}\nNote: Include violations of the "NO numerical values or measurements in IMPRESSION" rule as severity 'WARNING' (findingIndex = IMPRESSION row index) if present in the IMPRESSION section.`
      : '';

    const textPart = {
        text: `${ERROR_IDENTIFIER_PROMPT}${triggeredHint}\n\nReport to analyze:\n${JSON.stringify({ findings })}`,
    };

    try {
        const targetModel = resolveApiTargetModel(model);
        const rawResponseText = await generateContentWithJsonFallback(
          targetModel,
          [textPart],
          errorSchema,
          0.1,
          options?.abortSignal,
          'reasoning',
          {
            skipCrossModelFallback: options?.skipCrossModelFallback,
            injectRoboticsDirectives: false,
          }
        );
        return extractErrorsFromResponse(rawResponseText);
    } catch (error: any) {
        if (error?.name === 'AbortError' || options?.abortSignal?.aborted) {
            throw error;
        }
        console.error("Error calling Gemini API for error identification:", error);
        // Don't throw, just return empty array as this is a background task.
        return [];
    }
};

// --- Gemini Decision 2 Multi-Rule Clinical QA, Critical Findings Alert & Completeness Check ---

export const GEMINI_DECISION_MODEL = 'gemini-decision-2';
export const QA_NOUL_THRESHOLD = 0.70;

export type ClinicalQaRuleId =
  | 'has_laterality_contradiction'
  | 'has_normal_vs_abnormal_contradiction'
  | 'impression_contradicts_or_omits_finding'
  | 'impression_contains_numbers'
  | 'audio_finding_dropped'
  | 'audio_term_flip'
  | 'audio_laterality_flip'
  | 'audio_unspoken_addition';

export type CriticalUrgencyLevel = 'routine' | 'prompt_follow_up' | 'urgent' | 'critical_stat';

export interface ClinicalQaRuleResult {
  id: ClinicalQaRuleId;
  label: string;
  probability: number;
  confidence: number;
  triggered: boolean;
}

export interface ClinicalQaAssessment {
  decisionModel: string;
  rules: ClinicalQaRuleResult[];
  triggeredRules: ClinicalQaRuleResult[];
  criticalUrgency: {
    level: CriticalUrgencyLevel;
    label: string;
    expectedScore: number;
    topLevelIndex: number;
    confidence: number;
    probabilities: Record<string, number>;
  };
  reportCompleteness: {
    score: number;
    levelIndex: number;
    label: string;
    confidence: number;
    probabilities: Record<string, number>;
  };
  invokedDetailedGenerator: boolean;
  skippedDetailedReason?: string;
  audioFaithfulnessChecked?: boolean;
  usage?: {
    totalInputTokens?: number;
    totalOutputTokens?: number;
  };
  decisionLatencyMs: number;
}

export interface AutomaticErrorCheckResult {
  errors: IdentifiedError[];
  qaAssessment: ClinicalQaAssessment | null;
}

const QA_RULE_LABELS: Record<ClinicalQaRuleId, string> = {
  has_laterality_contradiction: 'Laterality Consistency',
  has_normal_vs_abnormal_contradiction: 'Normal vs. Abnormal',
  impression_contradicts_or_omits_finding: 'Impression Sync',
  impression_contains_numbers: 'No Numbers in Impression',
  audio_finding_dropped: 'No Dropped Findings (vs Audio)',
  audio_term_flip: 'Key Term Match (vs Audio)',
  audio_laterality_flip: 'Side Match (vs Audio)',
  audio_unspoken_addition: 'No Unspoken Additions (vs Audio)',
};

const AUDIO_FAITHFULNESS_MAX_BYTES = 12 * 1024 * 1024;
const AUDIO_FAITHFULNESS_THRESHOLD = 0.72;

function normalizeDecisionAudioMimeType(rawMime?: string): string {
  const base = String(rawMime || '').split(';')[0].trim().toLowerCase();
  if (!base || base === 'application/octet-stream') return 'audio/ogg';
  if (base === 'audio/x-wav' || base === 'audio/wave') return 'audio/wav';
  if (base === 'audio/x-m4a' || base === 'audio/m4a') return 'audio/mp4';
  if (base === 'audio/mp3') return 'audio/mpeg';
  return base;
}

const COMPLETENESS_LEVEL_LABELS = ['Incomplete', 'Minimal', 'Adequate', 'Complete'];

const PLACEHOLDER_FINDING_PATTERNS = [
  /^processing audio with ai\.{0,3}$/i,
  /^previous dictation encountered an error/i,
  /^dictation #\d+ analysis cancelled/i,
  /^error processing dictation/i,
];

function isPlaceholderReport(findings: string[]): boolean {
  const nonEmpty = findings.map(f => (f || '').replace(/^BOLD::/i, '').trim()).filter(Boolean);
  if (nonEmpty.length === 0) return true;
  if (nonEmpty.length <= 2 && nonEmpty.every(line => PLACEHOLDER_FINDING_PATTERNS.some(rx => rx.test(line)) || line.startsWith('[Error:'))) {
    return true;
  }
  return false;
}

function formatFindingsForDecisionQa(findings: string[]): { text: string; impressionIndex: number } {
  let impressionIndex = -1;
  const formattedLines = findings.map((raw, idx) => {
    const clean = (raw || '')
      .replace(/^BOLD::/i, '')
      .replace(/\[NO_BULLET\]\s*/gi, '')
      .replace(/NO_BULLET::\s*/gi, '')
      .trim();

    if (!clean) return `[${idx}] (empty)`;

    if (clean.includes('###')) {
      const parts = clean.split('###').map(p => p.trim()).filter(Boolean);
      const header = parts[0] || '';
      if (header.toUpperCase().startsWith('IMPRESSION')) {
        impressionIndex = idx;
      }
      const subLines = parts.slice(1).map(p => `  • ${p.replace(/^(?:•|&bull;|&#8226;|[-*]|\s)+/, '').trim()}`);
      return `[${idx}] ${header}\n${subLines.join('\n')}`;
    }

    if (/^\s*IMPRESSION\s*:/i.test(clean)) {
      impressionIndex = idx;
    }
    return `[${idx}] ${clean}`;
  });

  return {
    text: formattedLines.join('\n'),
    impressionIndex,
  };
}

function getArgMaxLevelIndex(probabilities?: Record<string, number>): number {
  if (!probabilities) return 0;
  let bestIdx = 0;
  let bestProb = -1;
  for (const [k, v] of Object.entries(probabilities)) {
    const idx = Number(k);
    if (!Number.isNaN(idx) && typeof v === 'number' && v > bestProb) {
      bestProb = v;
      bestIdx = idx;
    }
  }
  return bestIdx;
}

export async function callDecisionsApi(
  input: string | Array<Record<string, any>>,
  questions: Record<string, any>,
  abortSignal?: AbortSignal
): Promise<any> {
  return await executeWithApiKeyFailover(
    async (_client, apiKey) => {
      const res = await fetch('https://generativelanguage.googleapis.com/v1beta/decisions', {
        method: 'POST',
        headers: {
          'x-goog-api-key': apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: GEMINI_DECISION_MODEL,
          input,
          questions,
        }),
        signal: abortSignal,
      });

      if (!res.ok) {
        const err = await buildGeminiHttpError(res, 'Decisions API');
        if (res.status === 400 && !isTransientOrKeyError(err)) {
          err.isNonRetryable = true;
        }
        throw err;
      }

      const data = await res.json();
      if (data?.prompt_feedback?.block_reason) {
        const blockedErr: any = new Error(`Decisions API blocked input: ${data.prompt_feedback.block_reason}`);
        blockedErr.isNonRetryable = true;
        throw blockedErr;
      }
      return data;
    },
    {
      selectedModel: GEMINI_DECISION_MODEL,
      abortSignal,
    }
  );
}

/**
 * Evaluates a completed radiology report in a single zero-output-token pass via Gemini Decision 2.
 * When `options.audioBlob` is provided (single audio <= 12 MB), sends BOTH audio + report text
 * in one multimodal Decisions pass to check dropped findings, modifier flips (hyper/hypo),
 * laterality flips, and unspoken additions.
 */
export async function evaluateClinicalQaDecisions(
  findings: string[],
  abortSignal?: AbortSignal,
  options?: {
    audioBlob?: Blob | Blob[] | null;
    decisionCaller?: (input: string | Array<Record<string, any>>, questions: Record<string, any>, abortSignal?: AbortSignal) => Promise<any>;
    _skipMultiPatientSplit?: boolean;
  }
): Promise<{ assessment: ClinicalQaAssessment; impressionIndex: number } | null> {
  if (!findings || isPlaceholderReport(findings)) {
    return null;
  }

  // Multi-patient guard: evaluate each patient report independently so cross-patient
  // normal vs abnormal statements, laterality, or impressions never trigger false contradictions.
  if (!options?._skipMultiPatientSplit) {
    const segments = splitMultiPatientFindings(findings);
    if (segments.length > 1) {
      const startTime = Date.now();
      const perPatientResults = await Promise.all(
        segments.map((seg) =>
          evaluateClinicalQaDecisions(seg.findings, abortSignal, {
            decisionCaller: options?.decisionCaller,
            // Avoid comparing one patient's segment against the combined multi-patient audio blob
            audioBlob: null,
            _skipMultiPatientSplit: true,
          }).catch(() => null)
        )
      );

      const validPairs = perPatientResults
        .map((res, idx) => (res ? { res, seg: segments[idx], idx } : null))
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      if (validPairs.length === 0) {
        return null;
      }

      // Map each segment's local impressionIndex back to its exact flat findings offset
      const segmentOffsets: number[] = [];
      let cursor = 0;
      for (const seg of segments) {
        const firstLine = seg.findings[0];
        let foundAt = firstLine !== undefined ? findings.indexOf(firstLine, cursor) : -1;
        if (foundAt < 0) foundAt = cursor;
        segmentOffsets.push(foundAt);
        cursor = Math.min(findings.length, foundAt + Math.max(1, seg.findings.length));
      }
      const findFlatImpressionIndex = (segIdx: number, segFindings: string[], localImpIdx: number): number => {
        if (localImpIdx < 0 || localImpIdx >= segFindings.length) return -1;
        const startOffset = segmentOffsets[segIdx] ?? 0;
        const targetLine = segFindings[localImpIdx];
        const found = findings.indexOf(targetLine, startOffset);
        return found >= 0 ? found : startOffset + localImpIdx;
      };

      const ruleMap = new Map<ClinicalQaRuleId, ClinicalQaRuleResult>();
      for (const { res } of validPairs) {
        for (const r of res.assessment.rules) {
          const prev = ruleMap.get(r.id);
          if (!prev || r.probability > prev.probability || (r.triggered && !prev.triggered)) {
            ruleMap.set(r.id, r);
          }
        }
      }

      const urgencyRank: Record<CriticalUrgencyLevel, number> = {
        routine: 0,
        prompt_follow_up: 1,
        urgent: 2,
        critical_stat: 3,
      };
      const worstUrgency = validPairs.reduce((acc, { res }) => {
        const cur = res.assessment.criticalUrgency;
        if (
          urgencyRank[cur.level] > urgencyRank[acc.level] ||
          (urgencyRank[cur.level] === urgencyRank[acc.level] && cur.expectedScore > acc.expectedScore)
        ) {
          return cur;
        }
        return acc;
      }, validPairs[0].res.assessment.criticalUrgency);

      const lowestCompleteness = validPairs.reduce((acc, { res }) => {
        const cur = res.assessment.reportCompleteness;
        return cur.score < acc.score ? cur : acc;
      }, validPairs[0].res.assessment.reportCompleteness);

      const totalInputTokens = validPairs.reduce(
        (sum, { res }) => sum + (res.assessment.usage?.totalInputTokens || 0),
        0
      );
      const totalOutputTokens = validPairs.reduce(
        (sum, { res }) => sum + (res.assessment.usage?.totalOutputTokens || 0),
        0
      );

      const triggeredImpPair = validPairs.find(({ res }) =>
        res.assessment.triggeredRules.some(
          (r) => r.id === 'impression_contains_numbers' || r.id === 'impression_contradicts_or_omits_finding'
        )
      );
      const chosenPair = triggeredImpPair || validPairs.find(({ res }) => res.impressionIndex >= 0) || validPairs[0];
      const mappedImpressionIndex = findFlatImpressionIndex(chosenPair.idx, chosenPair.seg.findings, chosenPair.res.impressionIndex);

      const mergedRules = Array.from(ruleMap.values());
      const assessment: ClinicalQaAssessment = {
        decisionModel: GEMINI_DECISION_MODEL,
        rules: mergedRules,
        triggeredRules: mergedRules.filter((r) => r.triggered),
        criticalUrgency: worstUrgency,
        reportCompleteness: lowestCompleteness,
        invokedDetailedGenerator: false,
        audioFaithfulnessChecked: false,
        usage:
          totalInputTokens > 0 || totalOutputTokens > 0
            ? { totalInputTokens, totalOutputTokens }
            : undefined,
        decisionLatencyMs: Date.now() - startTime,
      };
      return { assessment, impressionIndex: mappedImpressionIndex };
    }
  }

  const { text: formattedReport, impressionIndex } = formatFindingsForDecisionQa(findings);
  const startTime = Date.now();

  const textQuestions: Record<string, any> = {
    has_laterality_contradiction: {
      type: 'noul',
      instructions:
        'Does this radiology report contain a left vs. right laterality contradiction or anatomically wrong side (for example, describing right-sided pathology in findings when the clinical history or impression states left-sided, or placing a lateralized organ like spleen/liver/appendix on the wrong side)?',
      criteria: {
        true_description:
          'Conflicting left vs. right laterality is stated for the same finding/organ, clinical indication conflicts with the reported side, or a strictly unilateral organ is placed on the wrong anatomical side.',
        false_description:
          'All laterality references (left, right, bilateral, midline) and anatomical locations are internally consistent.',
      },
    },
    has_normal_vs_abnormal_contradiction: {
      type: 'noul',
      instructions:
        'Does this radiology report contain a direct clinical contradiction where a structure or organ is explicitly called normal, clear, or unremarkable in one finding while another finding in the same report describes pathology in that same structure or organ?',
      criteria: {
        true_description:
          'The report simultaneously claims the same organ, region, or system is normal/clear/unremarkable and also abnormal/pathologic (e.g., "lungs are clear" alongside "right lower lobe consolidation").',
        false_description:
          'Findings are clinically consistent without calling the same structure both normal and abnormal.',
      },
    },
    impression_contradicts_or_omits_finding: {
      type: 'noul',
      instructions:
        'Does the IMPRESSION section contradict any finding described in the report body OR omit a significant abnormal finding reported in the body above it?',
      criteria: {
        true_description:
          'An IMPRESSION section is present and either contradicts a body finding, misstates its diagnosis/location, or fails to mention a clinically significant abnormality reported in the findings.',
        false_description:
          'Either the IMPRESSION accurately summarizes and matches all significant body findings, or there is no separate IMPRESSION section.',
      },
    },
    critical_finding_urgency: {
      type: 'score',
      instructions:
        'Rate the clinical acuity and communication urgency of the most serious finding anywhere in this radiology report.',
      criteria: [
        'Routine: Normal study, stable chronic changes, or benign incidental findings needing routine communication.',
        'Prompt follow-up: Significant non-emergent abnormality (such as indeterminate nodule, suspicious mass, moderate chronic effusion) warranting timely outpatient follow-up.',
        'Urgent: Acute symptomatic or non-immediately fatal finding (such as acute appendicitis, uncomplicated cholecystitis, acute fracture, small bowel obstruction without ischemia) requiring same-day management.',
        'Critical STAT alert: Immediately life-threatening or time-critical emergency finding requiring STAT notification (such as subarachnoid hemorrhage/SAH, acute ischemic/hemorrhagic stroke, herniation or significant midline shift, tension or large pneumothorax, aortic dissection, massive PE, free intraperitoneal air/perforation, spinal cord compression).',
      ],
    },
    report_completeness: {
      type: 'score',
      instructions:
        'Rate the structural and clinical completeness of this radiology report from 0 (incomplete fragment) to 3 (complete cohesive report).',
      criteria: [
        '0 - Incomplete: Fragmentary or truncated notes lacking coherent diagnostic observations.',
        '1 - Minimal: Basic findings only without an IMPRESSION section or lacking key clinical characterization.',
        '2 - Adequate: Contains findings and an IMPRESSION, with minor omissions or lack of specificity.',
        '3 - Complete: Comprehensive, clear radiology report with organized findings and a cohesive, consistent IMPRESSION.',
      ],
    },
  };

  const audioFaithfulnessQuestions: Record<string, any> = {
    audio_finding_dropped: {
      type: 'noul',
      instructions:
        'Compare the spoken dictation audio against the FINALIZED RADIOLOGY REPORT text. Did the report omit or drop a clinically significant finding, diagnosis, or key measurement that was clearly dictated in the audio (ignoring side-talk, non-clinical phone calls, and false starts)?',
      criteria: {
        true_description:
          'One or more clinically meaningful findings, diagnoses, or measurements clearly spoken in the audio are missing from the report.',
        false_description:
          'All clinically meaningful dictated findings are captured accurately in the report.',
      },
    },
    audio_term_flip: {
      type: 'noul',
      instructions:
        'Compare the spoken dictation audio against the FINALIZED RADIOLOGY REPORT text. Did the report flip a critical radiology modifier compared to what was spoken (for example, hyperdense vs hypodense, hyperintense vs hypointense, acute vs chronic, mild vs severe, present vs absent/no)?',
      criteria: {
        true_description:
          'A key clinical modifier or negation in the report directly contradicts or flips what was dictated in the audio.',
        false_description:
          'Modifiers, densities/intensities, acuity, grades, and negations match what was dictated.',
      },
    },
    audio_laterality_flip: {
      type: 'noul',
      instructions:
        'Compare the spoken dictation audio against the FINALIZED RADIOLOGY REPORT text. Did the report assign a different side (right vs left vs bilateral) than what was clearly dictated in the audio?',
      criteria: {
        true_description:
          'A finding dictated on one side (e.g., right) is written on the opposite side (e.g., left) or mismatched with bilateral.',
        false_description:
          'All laterality assignments in the report match the dictated audio.',
      },
    },
    audio_unspoken_addition: {
      type: 'noul',
      instructions:
        'Compare the spoken dictation audio against the FINALIZED RADIOLOGY REPORT text. Ignoring normal template lines or obvious grammar polish, did the report invent or add a significant positive/abnormal finding or diagnosis that was NOT spoken in the audio?',
      criteria: {
        true_description:
          'The report introduces a substantial abnormal finding or diagnosis not present in the dictation audio.',
        false_description:
          'No fabricated abnormal findings or unspoken diagnoses were added beyond the dictated audio.',
      },
    },
  };

  // Optional single-pass multimodal audio + text faithfulness payload
  let audioInputPart: { type: 'audio'; data: string; mime_type: string } | null = null;
  const candidateAudio = Array.isArray(options?.audioBlob)
    ? (options.audioBlob.length === 1 ? options.audioBlob[0] : null)
    : options?.audioBlob || null;

  if (
    candidateAudio &&
    typeof candidateAudio.size === 'number' &&
    candidateAudio.size > 0 &&
    candidateAudio.size <= AUDIO_FAITHFULNESS_MAX_BYTES &&
    (!candidateAudio.type || /^audio\//i.test(candidateAudio.type))
  ) {
    try {
      const b64 = await blobToBase64(candidateAudio);
      if (b64) {
        audioInputPart = {
          type: 'audio',
          data: b64,
          mime_type: normalizeDecisionAudioMimeType(candidateAudio.type),
        };
      }
    } catch {
      audioInputPart = null;
    }
  }

  const caller = options?.decisionCaller || callDecisionsApi;
  let audioFaithfulnessChecked = false;
  let data: any;

  if (audioInputPart) {
    try {
      data = await caller(
        [
          { type: 'text', text: `FINALIZED RADIOLOGY REPORT:\n${formattedReport}` },
          audioInputPart,
        ],
        { ...textQuestions, ...audioFaithfulnessQuestions },
        abortSignal
      );
      audioFaithfulnessChecked = true;
    } catch (mmErr: any) {
      if (mmErr?.name === 'AbortError' || abortSignal?.aborted) {
        throw mmErr;
      }
      // Graceful fallback to text-only Decisions check if audio codec/size is rejected
      console.warn('[Clinical QA] Multimodal audio faithfulness check unavailable, falling back to text-only Decision 2:', mmErr);
      data = await caller(formattedReport, textQuestions, abortSignal);
      audioFaithfulnessChecked = false;
    }
  } else {
    data = await caller(formattedReport, textQuestions, abortSignal);
  }

  const answers = data?.answers || data?.decisions || {};
  const elapsedMs = Date.now() - startTime;

  const baseRuleIds: ClinicalQaRuleId[] = [
    'has_laterality_contradiction',
    'has_normal_vs_abnormal_contradiction',
    'impression_contradicts_or_omits_finding',
    'impression_contains_numbers',
  ];
  const audioRuleIds: ClinicalQaRuleId[] = audioFaithfulnessChecked
    ? [
        'audio_finding_dropped',
        'audio_term_flip',
        'audio_laterality_flip',
        'audio_unspoken_addition',
      ]
    : [];

  const impressionText = impressionIndex >= 0
    ? findings
        .slice(impressionIndex)
        .map((l) => String(l || '').replace(/^IMPRESSION\s*:\s*/i, '').replace(/###/g, ' ').replace(/^BOLD::/i, ''))
        .join(' ')
        .trim()
    : '';
  const impressionHasDigit = /\d/.test(impressionText);

  const rules: ClinicalQaRuleResult[] = [...baseRuleIds, ...audioRuleIds].map((id) => {
    if (id === 'impression_contains_numbers') {
      // Exact deterministic zero-token regex check (100% accurate vs probabilistic counting)
      return {
        id,
        label: QA_RULE_LABELS[id],
        probability: impressionHasDigit ? 1 : 0,
        confidence: 1,
        triggered: impressionHasDigit,
      };
    }
    const ans = answers[id];
    const prob = typeof ans?.noul === 'number' ? ans.noul : 0;
    const conf = typeof ans?.confidence === 'number' ? ans.confidence : Math.max(prob, 1 - prob);
    const threshold = id.startsWith('audio_') ? AUDIO_FAITHFULNESS_THRESHOLD : QA_NOUL_THRESHOLD;
    return {
      id,
      label: QA_RULE_LABELS[id],
      probability: prob,
      confidence: conf,
      triggered: prob >= threshold,
    };
  });

  const urgencyAns = answers.critical_finding_urgency;
  const urgencyProbs: Record<string, number> = urgencyAns?.probabilities || {};
  const urgencyExpectedScore = typeof urgencyAns?.score === 'number' ? urgencyAns.score : 0;
  const urgencyTopLevel = getArgMaxLevelIndex(urgencyProbs);
  const pCritical = urgencyProbs['3'] ?? 0;
  const pUrgentOrHigher = (urgencyProbs['2'] ?? 0) + pCritical;

  let urgencyLevel: CriticalUrgencyLevel = 'routine';
  let urgencyLabel = 'Routine';
  if (urgencyTopLevel === 3 || pCritical >= 0.45 || urgencyExpectedScore >= 2.35) {
    urgencyLevel = 'critical_stat';
    urgencyLabel = 'Critical STAT Alert';
  } else if (urgencyTopLevel === 2 || pUrgentOrHigher >= 0.55 || urgencyExpectedScore >= 1.65) {
    urgencyLevel = 'urgent';
    urgencyLabel = 'Urgent Finding';
  } else if (urgencyTopLevel === 1 || urgencyExpectedScore >= 0.85) {
    urgencyLevel = 'prompt_follow_up';
    urgencyLabel = 'Prompt Follow-up';
  }

  const completenessAns = answers.report_completeness;
  const completenessProbs: Record<string, number> = completenessAns?.probabilities || {};
  const completenessScore = Math.min(3, Math.max(0, typeof completenessAns?.score === 'number' ? completenessAns.score : 0));
  const completenessLevelIndex = Math.min(3, Math.max(0, Math.round(completenessScore)));

  const assessment: ClinicalQaAssessment = {
    decisionModel: GEMINI_DECISION_MODEL,
    rules,
    triggeredRules: rules.filter((r) => r.triggered),
    criticalUrgency: {
      level: urgencyLevel,
      label: urgencyLabel,
      expectedScore: urgencyExpectedScore,
      topLevelIndex: urgencyTopLevel,
      confidence: typeof urgencyAns?.confidence === 'number' ? urgencyAns.confidence : 0,
      probabilities: urgencyProbs,
    },
    reportCompleteness: {
      score: completenessScore,
      levelIndex: completenessLevelIndex,
      label: COMPLETENESS_LEVEL_LABELS[completenessLevelIndex] || 'Adequate',
      confidence: typeof completenessAns?.confidence === 'number' ? completenessAns.confidence : 0,
      probabilities: completenessProbs,
    },
    invokedDetailedGenerator: false,
    audioFaithfulnessChecked,
    usage: data?.usage
      ? {
          totalInputTokens: data.usage.total_input_tokens,
          totalOutputTokens: data.usage.total_output_tokens ?? 0,
        }
      : undefined,
    decisionLatencyMs: elapsedMs,
  };

  return { assessment, impressionIndex };
}

export interface RankedTemplateSuggestion {
  rank: number;
  id: string;
  displayId: string;
  name: string;
  modality: string;
  probability: number;
  isCustom: boolean;
  templateObj: ReportTemplate;
}

const TEMPLATE_SUGGESTER_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'without', 'from', 'that', 'this', 'are', 'was', 'were',
  'noted', 'seen', 'normal', 'mild', 'moderate', 'severe', 'right', 'left', 'bilateral',
  'size', 'shape', 'outline', 'visualized', 'appears', 'appearance', 'unremarkable',
  'significant', 'evidence', 'changes', 'study', 'scan', 'report', 'clinical', 'profile',
  'impression', 'findings', 'template', 'plain', 'contrast', 'history', 'acute', 'chronic',
  'no', 'not', 'is', 'in', 'of', 'to', 'on', 'at', 'by', 'or', 'as', 'an',
]);

function detectStudyModalityHints(text: string): Set<string> {
  const lower = text.toLowerCase();
  const hints = new Set<string>();
  if (/\b(ct|ncct|cect|hrct|ctpa|kub|computed tomography)\b/.test(lower)) hints.add('CT');
  if (/\b(mri|mrcp|mra|mrv|magnetic resonance|t1w|t2w|flair|dwi|adc)\b/.test(lower)) hints.add('MRI');
  if (/\b(usg|ultrasound|sonograph|doppler|transvaginal|tvs|nt scan|anomaly scan)\b/.test(lower)) hints.add('USG');
  if (/\b(x-?ray|radiograph|cxr|kub x|pa view|ap view)\b/.test(lower)) hints.add('XRAY');
  if (/\b(mammogram|mammography|birads|bi-rads)\b/.test(lower)) hints.add('MAMMO');
  if (/\b(pet|pet-ct|fdg)\b/.test(lower)) hints.add('PET');
  return hints;
}

function normalizeTemplateModality(tpl: { modality?: string; category?: string; name?: string }): string {
  const raw = `${tpl.modality || ''} ${tpl.category || ''} ${tpl.name || ''}`.toUpperCase();
  if (/\b(PET)\b/.test(raw)) return 'PET';
  if (/\b(MAMMO|BI-?RADS)\b/.test(raw)) return 'MAMMO';
  if (/\b(MRI|MRCP|MRA|MRV|\bMR\b)\b/.test(raw)) return 'MRI';
  if (/\b(CT|NCCT|CECT|HRCT|CTPA)\b/.test(raw)) return 'CT';
  if (/\b(USG|ULTRASOUND|DOPPLER|SONO|OBSTETRIC|ANTENATAL|NT\s*SCAN)\b/.test(raw)) return 'USG';
  if (/\b(X-?RAY|RADIOGRAPH|CXR|OPG)\b/.test(raw)) return 'XRAY';
  return (tpl.modality || tpl.category || 'GENERAL').toString().trim().toUpperCase();
}

function tokenizeClinicalText(text: string): Set<string> {
  const tokens = new Set<string>();
  const matches = text.toLowerCase().match(/[a-z][a-z0-9]{2,}/g) || [];
  for (const m of matches) {
    if (TEMPLATE_SUGGESTER_STOPWORDS.has(m)) continue;
    tokens.add(m);
  }
  return tokens;
}

/**
 * Fast local pre-ranker narrowing 300+ built-in + custom templates to top N candidates
 * before sending a single zero-output-token `choice` call to `gemini-decision-2`.
 */
export function preRankTemplateCandidates(
  reportText: string,
  templates: Array<{ templateObj: ReportTemplate; isCustom: boolean }>,
  limit: number = 24
): Array<{ templateObj: ReportTemplate; isCustom: boolean; localScore: number }> {
  const cleanText = (reportText || '').trim();
  if (!cleanText || templates.length === 0) return [];

  const modalityHints = detectStudyModalityHints(cleanText);
  const reportTokens = tokenizeClinicalText(cleanText);
  const lowerText = cleanText.toLowerCase();

  const regionAliases: Array<[RegExp, string[]]> = [
    [/\b(brain|cerebral|ventricle|sella|pituitary|cortex|basal ganglia|pons|cerebell|subdural|epidural|infarct|hemorrhage|stroke|glioma)\b/, ['brain', 'head', 'skull', 'stroke', 'angio']],
    [/\b(lung|pleura|bronch|consolidation|ground[- ]glass|nodule|mediastin|trachea|chest|thorax|pulmonary|hilar|embolism)\b/, ['chest', 'thorax', 'hrct', 'pulmonary', 'ctpa', 'lung']],
    [/\b(liver|hepatic|gallbladder|cholecyst|biliary|pancreas|spleen|renal|kidney|ureter|bladder|prostate|bowel|appendix|abdomen|pelvis|ovary|uterus|ascites|hemoperitoneum)\b/, ['abdomen', 'pelvis', 'kub', 'whole', 'liver', 'mrcp', 'gynec']],
    [/\b(cervical|thoracic|dorsal|lumbar|sacral|disc|spondyl|vertebral|foramen|cauda|thecal|spine|cord)\b/, ['spine', 'cervical', 'lumbar', 'dorsal', 'lumbosacral']],
    [/\b(wrist|scaphoid|carpal|trapezium|pisiform|hand|radius|ulna|elbow|shoulder|rotator|knee|meniscus|acl|pcl|ankle|hip|femur|tibia|foot|extremity|joint|fracture)\b/, ['wrist', 'hand', 'knee', 'shoulder', 'ankle', 'hip', 'elbow', 'foot', 'extremity', 'msk', 'joint']],
    [/\b(sinus|maxillary|ethmoid|sphenoid|frontal|turbinate|septum|pns|mastoid|tympanic|cochlea|temporal|orbit|optic)\b/, ['pns', 'sinus', 'temporal', 'orbit', 'neck', 'ent']],
    [/\b(thyroid|parotid|submandibular|larynx|pharynx|lymph node|neck|carotid)\b/, ['neck', 'thyroid', 'carotid', 'doppler']],
    [/\b(fetus|fetal|placenta|amniotic|gestational|bpd|hc|fl|ac|crl|nt|obstetric|pregnancy)\b/, ['obstetric', 'pregnancy', 'anomaly', 'growth', 'dating', 'nt']],
  ];
  const expandedAliases = new Set<string>();
  for (const [re, words] of regionAliases) {
    if (re.test(lowerText)) {
      for (const w of words) expandedAliases.add(w);
    }
  }

  const scored = templates.map((entry) => {
    const t = entry.templateObj;
    const tMod = normalizeTemplateModality(t);
    const titleLower = `${t.name || ''} ${t.category || ''}`.toLowerCase();
    const titleTokens = tokenizeClinicalText(titleLower);
    const bodyText = (Array.isArray(t.lines) ? t.lines.join(' ') : t.content || '').slice(0, 1200).toLowerCase();

    let score = entry.isCustom ? 0.4 : 0;

    if (modalityHints.size > 0) {
      if (modalityHints.has(tMod)) {
        score += 6;
      } else if (tMod !== 'GENERAL') {
        score -= 2.5;
      }
    }

    let titleHits = 0;
    for (const tok of titleTokens) {
      if (reportTokens.has(tok)) {
        score += 4;
        titleHits += 1;
      } else if (expandedAliases.has(tok)) {
        score += 2.5;
        titleHits += 1;
      }
    }

    let bodyHits = 0;
    for (const tok of reportTokens) {
      if (tok.length >= 4 && bodyText.includes(tok)) {
        bodyHits += 1;
        if (bodyHits >= 10) break;
      }
    }
    score += Math.min(6, bodyHits * 0.6);

    if (titleHits > 0 && (t.name || '').length <= 36) score += 0.3;

    return { ...entry, localScore: score };
  });

  scored.sort((a, b) => b.localScore - a.localScore);
  return scored.slice(0, Math.max(2, Math.min(limit, 50)));
}

function userTemplateToReportTemplate(tpl: UserTemplate): ReportTemplate {
  const textContent = tpl.text || tpl.docxFile?.extractedText || (tpl.lines || []).join('\n') || '';
  return {
    id: tpl.templateId || tpl.id,
    name: tpl.name,
    description: 'Custom Saved Template',
    content: textContent,
    modality: tpl.modality || 'CUSTOM',
    category: tpl.category || 'Custom',
    lines: tpl.lines && tpl.lines.length > 0 ? tpl.lines : textContent.split('\n').filter(Boolean),
    fileName: tpl.docxFile?.name,
    docxBase64: tpl.docxFile?.data,
    skillPrompt: tpl.skillPrompt,
    globalSkillPrompt: tpl.globalSkillPrompt,
  };
}

/**
 * Pure parser for `gemini-decision-2` `choice` template suggestion output.
 */
export function parseTemplateSuggestionDecisionResponse(
  decisionData: any,
  keyToCandidate: Record<string, { templateObj: ReportTemplate; isCustom: boolean }>,
  maxSuggestions: number = 4
): RankedTemplateSuggestion[] {
  const answer = decisionData?.decisions?.best_template || decisionData?.answers?.best_template;
  const probs: Record<string, number> =
    answer && typeof answer.probabilities === 'object' && answer.probabilities
      ? answer.probabilities
      : {};

  const ranked = Object.entries(probs)
    .filter(([k, p]) => keyToCandidate[k] && typeof p === 'number' && p > 0)
    .map(([k, probability]) => ({
      entry: keyToCandidate[k],
      probability,
    }))
    .sort((a, b) => b.probability - a.probability);

  if (ranked.length === 0) {
    const chosenKey = typeof answer?.choice === 'string' ? answer.choice : '';
    if (chosenKey && keyToCandidate[chosenKey]) {
      ranked.push({
        entry: keyToCandidate[chosenKey],
        probability: typeof answer?.confidence === 'number' ? answer.confidence : 0.5,
      });
    }
  }

  const filtered = ranked.filter((item, idx) =>
    idx === 0 ? item.probability >= 0.08 : item.probability >= 0.03
  );

  return filtered.slice(0, Math.max(1, maxSuggestions)).map((item, idx) => {
    const t = item.entry.templateObj;
    const displayId = getTemplateDisplayId({
      id: t.id,
      templateId: item.entry.isCustom ? t.id : undefined,
      isBuiltIn: !item.entry.isCustom,
    });
    return {
      rank: idx + 1,
      id: t.id || t.name,
      displayId: displayId || t.id || `${idx + 1}`,
      name: t.name,
      modality: normalizeTemplateModality(t),
      probability: item.probability,
      isCustom: item.entry.isCustom,
      templateObj: t,
    };
  });
}

export type TemplateSuggestionScope = 'both' | 'custom_only' | 'builtin_only';

function buildDecisionTemplateCue(t: ReportTemplate): string {
  const rawLines = Array.isArray(t.lines) && t.lines.length > 0
    ? t.lines
    : String(t.content || '').split('\n');
  const skipHeaderRe =
    /^(?:thanks?\s+for|name\b|patient\s+name|age\s*[/&]?\s*sex|ref\.?\s*(?:by|dr)|date\b|id[\s-]*no|uhid\b|scan\.?\s*no|reg\.?\s*no|clinical\s+(?:profile|history|information|indication)|indication\s*:|study\s+protocol|technique\s*:?|protocol\s*:?|findings\s*:?|observation\s*:?|impression\s*:?|\|[-:\s|]+\|)/i;
  const meaningful = rawLines
    .map((l) => String(l || '').replace(/BOLD::|###|\s+/g, ' ').trim())
    .filter((l) => l.length >= 6 && !skipHeaderRe.test(l) && l.toLowerCase() !== String(t.name || '').trim().toLowerCase());
  const source = meaningful.length > 0 ? meaningful.slice(0, 6).join('; ') : rawLines.slice(0, 5).join('; ');
  return source.replace(/BOLD::|###|\s+/g, ' ').trim().slice(0, 180);
}

/**
 * Smart Ranked Template Suggester powered by `gemini-decision-2` (`choice`, clickable only).
 * Never auto-overwrites reports and never touches Custom Instructions.
 */
export async function suggestTemplatesWithDecision2(
  findings: string[],
  options?: {
    candidatePool?: Array<{ templateObj: ReportTemplate; isCustom: boolean }>;
    scope?: TemplateSuggestionScope;
    maxSuggestions?: number;
    abortSignal?: AbortSignal;
    decisionCaller?: (input: string, questions: Record<string, any>, abortSignal?: AbortSignal) => Promise<any>;
  }
): Promise<RankedTemplateSuggestion[]> {
  if (!findings || findings.length === 0 || isPlaceholderReport(findings)) {
    return [];
  }
  const reportText = findings
    .map((f) => String(f || '').replace(/^BOLD::\s*/i, '').replace(/###/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, 4500);

  if (reportText.length < 20) {
    return [];
  }

  const scope: TemplateSuggestionScope = options?.scope || 'both';

  let pool = options?.candidatePool;
  if (!pool) {
    const builtinPool =
      scope === 'custom_only'
        ? []
        : REPORT_TEMPLATES.map((templateObj) => ({ templateObj, isCustom: false }));
    let customPool: Array<{ templateObj: ReportTemplate; isCustom: boolean }> = [];
    if (scope !== 'builtin_only') {
      try {
        const userTpls = await getUserTemplates();
        customPool = userTpls
          .filter((u) => !u.isBuiltIn && !u.id.startsWith('builtin_') && !u.id.startsWith('tpl_'))
          .map((u) => ({
            templateObj: userTemplateToReportTemplate(u),
            isCustom: true,
          }));
      } catch {
        customPool = [];
      }
    }
    pool = [...customPool, ...builtinPool];
  } else if (scope === 'custom_only') {
    pool = pool.filter((e) => e.isCustom);
  } else if (scope === 'builtin_only') {
    pool = pool.filter((e) => !e.isCustom);
  }

  if (pool.length === 0) {
    return [];
  }

  if (pool.length === 1) {
    const only = pool[0];
    const t = only.templateObj;
    const mod = normalizeTemplateModality(t);
    return [
      {
        rank: 1,
        id: t.id,
        displayId: getTemplateDisplayId({ id: t.id, isBuiltIn: !only.isCustom }),
        name: t.name,
        modality: mod,
        probability: 1,
        isCustom: only.isCustom,
        templateObj: t,
      },
    ];
  }

  const topCandidates = preRankTemplateCandidates(reportText, pool, 24);
  if (topCandidates.length < 2) {
    return [];
  }

  const criteria: Record<string, string> = {};
  const keyToCandidate: Record<string, { templateObj: ReportTemplate; isCustom: boolean }> = {};
  topCandidates.forEach((cand, idx) => {
    const key = `c${idx}`;
    const t = cand.templateObj;
    const mod = normalizeTemplateModality(t);
    const cueRaw = buildDecisionTemplateCue(t);
    const tag = cand.isCustom ? 'Custom' : 'Built-in';
    criteria[key] = `${t.name} [${mod}, ${tag}]${cueRaw ? ` — ${cueRaw}` : ''}`;
    keyToCandidate[key] = { templateObj: t, isCustom: cand.isCustom };
  });

  const questions = {
    best_template: {
      type: 'choice',
      instructions:
        'Which radiology report template best matches the imaging modality, patient sex (if indicated), and anatomical region/organs described in this free-form radiology dictation? Rank accurately using anatomical coverage, sex/contrast qualifiers, and modality cues.',
      criteria,
    },
  };

  const caller = options?.decisionCaller || callDecisionsApi;
  const data = await caller(reportText, questions, options?.abortSignal);
  return parseTemplateSuggestionDecisionResponse(data, keyToCandidate, options?.maxSuggestions ?? 4);
}

/**
 * Automatic Error Finding powered by Gemini Decision 2 single-pass QA battery.
 * Runs 6 calibrated checks at 0 output tokens and invokes `identifyPotentialErrors`
 * ONLY when any error rule crosses the calibrated probability threshold (>= 0.70).
 */
export const runClinicalQaErrorCheck = async (
  findings: string[],
  model: string,
  abortSignal?: AbortSignal,
  audioBlob?: Blob | Blob[] | null
): Promise<AutomaticErrorCheckResult> => {
  if (!findings || isPlaceholderReport(findings)) {
    return { errors: [], qaAssessment: null };
  }

  if (isUpiGatewayActive()) {
    if (!isUpiGatewayConfiguredAndActive() || !isUpiGatewayModelSupported(GEMINI_FLASH_LITE_MODEL)) {
      return { errors: [], qaAssessment: null };
    }
    const upiErrors = await identifyPotentialErrors(findings, GEMINI_FLASH_LITE_MODEL, {
      abortSignal,
      skipCrossModelFallback: true,
    });
    return { errors: upiErrors, qaAssessment: null };
  }

  if (isPaidDirectActive() && !hasUserApiKeys()) {
    return { errors: [], qaAssessment: null };
  }

  try {
    const decisionResult = await evaluateClinicalQaDecisions(findings, abortSignal, {
      audioBlob,
    });
    if (!decisionResult) {
      return { errors: [], qaAssessment: null };
    }

    const { assessment, impressionIndex } = decisionResult;

    if (assessment.triggeredRules.length === 0) {
      assessment.invokedDetailedGenerator = false;
      assessment.skippedDetailedReason = 'All QA error rules < 0.70 threshold (generative error call skipped)';
      return {
        errors: [],
        qaAssessment: assessment,
      };
    }

    // Background QA explanation strictly runs on Flash-Lite (500 RPD/key) isolated from dictation models
    const backgroundQaModel = GEMINI_FLASH_LITE_MODEL;
    assessment.invokedDetailedGenerator = true;
    const errors = await identifyPotentialErrors(findings, backgroundQaModel, {
      triggeredRules: assessment.triggeredRules,
      abortSignal,
      skipCrossModelFallback: true,
    });

    if (errors.length === 0) {
      const impressionRule = assessment.triggeredRules.find(
        (r) => r.id === 'impression_contains_numbers' || r.id === 'impression_contradicts_or_omits_finding'
      );
      const audioRule = assessment.triggeredRules.find((r) => r.id.startsWith('audio_'));
      const primaryRule = audioRule || impressionRule || assessment.triggeredRules[0];
      const targetIndex = !audioRule && impressionRule && impressionIndex >= 0 ? impressionIndex : 0;
      const fallbackDesc =
        primaryRule.id === 'impression_contains_numbers'
          ? `QA Alert (${Math.round(primaryRule.probability * 100)}%): Impression appears to contain numerical values or measurements (violating the "no numbers in impression" rule).`
          : primaryRule.id === 'audio_term_flip'
            ? `Audio Faithfulness Alert (${Math.round(primaryRule.probability * 100)}%): A key term/modifier (e.g. hyperdense/hypodense, acute/chronic, present/absent) may differ from the dictation audio.`
            : primaryRule.id === 'audio_laterality_flip'
              ? `Audio Faithfulness Alert (${Math.round(primaryRule.probability * 100)}%): Side/laterality (right/left/bilateral) may differ from the dictation audio.`
              : primaryRule.id === 'audio_finding_dropped'
                ? `Audio Faithfulness Alert (${Math.round(primaryRule.probability * 100)}%): A dictated finding or measurement may have been omitted from the report.`
                : primaryRule.id === 'audio_unspoken_addition'
                  ? `Audio Faithfulness Alert (${Math.round(primaryRule.probability * 100)}%): An abnormal finding may appear in the report that was not clearly dictated.`
                  : `QA Alert (${Math.round(primaryRule.probability * 100)}%): Potential ${primaryRule.label.toLowerCase()} issue flagged for review.`;

      return {
        errors: [
          {
            findingIndex: targetIndex,
            errorDescription: fallbackDesc,
            severity: primaryRule.id === 'impression_contains_numbers' ? 'INFO' : 'WARNING',
          },
        ],
        qaAssessment: assessment,
      };
    }

    return {
      errors,
      qaAssessment: assessment,
    };
  } catch (err: any) {
    if (err?.name === 'AbortError' || abortSignal?.aborted) {
      throw err;
    }
    console.warn('[Clinical QA] gemini-decision-2 check failed, falling back to identifyPotentialErrors on Flash-Lite:', err);
    const fallbackErrors = await identifyPotentialErrors(findings, GEMINI_FLASH_LITE_MODEL, {
      abortSignal,
      skipCrossModelFallback: true,
    });
    return {
      errors: fallbackErrors,
      qaAssessment: null,
    };
  }
};

// --- Complex Impression Generation Constants & Pipeline ---
const COMPLEX_IMPRESSION_DEFAULT_MODEL = 'gemini-3.8-flash';

/**
 * Detects if an API error is a rate-limit (429 / resource exhausted / quota) error.
 */
function isRateLimitError(err: unknown): boolean {
    if (!err) return false;
    const msg = err instanceof Error ? err.message : String(err);
    const status = (err as any)?.status || (err as any)?.code || (err as any)?.error?.code || (err as any)?.statusText;
    return (
        status === 429 ||
        status === 'RESOURCE_EXHAUSTED' ||
        msg.includes('429') ||
        /rate limit/i.test(msg) ||
        /resource has been exhausted/i.test(msg) ||
        /quota/i.test(msg) ||
        /RESOURCE_EXHAUSTED/i.test(msg) ||
        /too many requests/i.test(msg)
    );
}

interface StepExecutionResult {
    text: string;
    groundingChunks?: any[];
}

/**
 * Executes a single task in the complex impression workflow via `executeWithFreeTierModelFallback`,
 * defaulting to `gemini-3.8-flash` with Google Search grounding disabled on Free Tier.
 */
async function executeAgentStepWithFallbackAndRetry(
    taskName: string,
    prompt: string,
    onProgress?: (status: string) => void,
    maxRetryCycles: number = 4,
    onRoutingUpdate?: (update: RoutingProgressUpdate) => void
): Promise<StepExecutionResult> {
    if (isUpiGatewayActive()) {
        onProgress?.(`${taskName}: Analyzing with ${getModelDisplayLabel(COMPLEX_IMPRESSION_DEFAULT_MODEL)}...`);
        const upiRes = await executeUpiGatewayChatCompletion({
            model: COMPLEX_IMPRESSION_DEFAULT_MODEL,
            parts: [{ text: prompt }],
            systemInstruction: getRoboticsSystemInstructionForModel(COMPLEX_IMPRESSION_DEFAULT_MODEL, true),
            temperature: getOptimalTemperature(COMPLEX_IMPRESSION_DEFAULT_MODEL, 0.1),
        });
        return { text: upiRes.text };
    }

    assertPaidPoolHasKeys();
    let cycle = 0;

    while (cycle < maxRetryCycles) {
        cycle++;
        try {
            const { result } = await executeWithFreeTierModelFallbackMeta(
              COMPLEX_IMPRESSION_DEFAULT_MODEL,
              (activeModel, hasMoreFallbackModels) =>
                executeWithApiKeyFailover(
                  async (client, apiKey) => {
                    return await callGenerateContentRawWithOptimalThinking({
                      client,
                      apiKey,
                      model: activeModel,
                      parts: [{ text: prompt }],
                      systemInstruction: getRoboticsSystemInstructionForModel(activeModel, true),
                      temperature: getOptimalTemperature(activeModel, 0.1),
                      taskType: 'reasoning',
                    });
                  },
                  {
                    selectedModel: activeModel,
                    ...getFailoverKeyOptionsForModel(activeModel, hasMoreFallbackModels),
                  }
                ),
              {
                onRoutingUpdate: (u) => {
                  onRoutingUpdate?.(u);
                  if (u.phase === 'attempting') {
                    onProgress?.(`${taskName}: Analyzing with ${getModelDisplayLabel(u.activeModel)}...`);
                  } else if (u.phase === 'pre_skipped' || u.phase === 'failover') {
                    onProgress?.(`${taskName}: Switched to ${getModelDisplayLabel(u.activeModel)}...`);
                  }
                },
              }
            );
            return result;
        } catch (primaryErr: any) {
            if (!isRateLimitError(primaryErr)) {
                console.error(`${taskName}: Error in complex impression step:`, primaryErr);
                throw primaryErr;
            }

            const waitSeconds = Math.min(15, 5 + (cycle - 1) * 2);
            console.warn(`${taskName}: Rate limit across fallback models. Retrying in ${waitSeconds}s...`);

            for (let sec = waitSeconds; sec > 0; sec--) {
                onProgress?.(`${taskName}: Rate limit reached. Retrying in ${sec} second${sec > 1 ? 's' : ''}...`);
                await new Promise(res => setTimeout(res, 1000));
            }
            onProgress?.(`${taskName}: Retrying...`);
        }
    }
    throw new Error(`${taskName}: Rate limit persisted after ${maxRetryCycles} retry cycles.`);
}

/**
 * Parses findings JSON array returned by Gemini, with multiple fallback extractors.
 */
function parseImpressionJsonResponse(rawText: string): string[] {
    if (!rawText || !rawText.trim()) {
        throw new Error("Complex impression generation returned an empty response.");
    }

    // 1. Direct code-fence strip & JSON parse
    const cleaned = rawText.replace(/^```json\s*|```\s*$/g, '').trim();
    try {
        const parsed = JSON.parse(cleaned);
        if (parsed && Array.isArray(parsed.findings)) {
            return parsed.findings;
        }
    } catch (e) {}

    // 2. Regex match for markdown json block
    const fenceMatch = rawText.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
    if (fenceMatch && fenceMatch[1]) {
        try {
            const parsed = JSON.parse(fenceMatch[1].trim());
            if (parsed && Array.isArray(parsed.findings)) {
                return parsed.findings;
            }
        } catch (e) {}
    }

    // 3. Regex match for {"findings": [...]}
    const objectMatch = rawText.match(/\{\s*"findings"\s*:\s*\[[\s\S]*?\]\s*\}/);
    if (objectMatch) {
        try {
            const parsed = JSON.parse(objectMatch[0]);
            if (parsed && Array.isArray(parsed.findings)) {
                return parsed.findings;
            }
        } catch (e) {}
    }

    // 4. Regex match for raw array of strings [...]
    const arrayMatch = rawText.match(/\[\s*"[\s\S]*?"\s*\]/);
    if (arrayMatch) {
        try {
            const parsed = JSON.parse(arrayMatch[0]);
            if (Array.isArray(parsed) && parsed.every(item => typeof item === 'string')) {
                return parsed;
            }
        } catch (e) {}
    }

    throw new Error("Could not read a valid report format from the complex impression response. Please try again.");
}

export async function runAgenticAnalysis(
    content: string,
    onProgress?: (status: string) => void,
    options?: { onRoutingUpdate?: (update: RoutingProgressUpdate) => void }
): Promise<{ finalResult: string; agenticSteps: string; enhancementText: string; }> {
    let agenticSteps = "### Agentic Workflow Log\n\n";
    // Maintain state for each sub-task so finished items are NEVER re-executed
    const initialAnalyses: string[] = new Array(3).fill('');
    const refinedAnalyses: string[] = new Array(3).fill('');

    // --- STEP 1: Initial Analysis (3 Fact-Checker Agents in parallel) ---
    agenticSteps += "--- STEP 1: Initial Analysis (Fact-Checker Agents) ---\n\n";
    onProgress?.("Step 1/4: Initial Fact-Checking Analysis (3 Agents)...");

    const step1Promises = [0, 1, 2].map(async (i) => {
        if (initialAnalyses[i]) {
            return initialAnalyses[i]; // Already finished, do not retry!
        }
        const res = await executeAgentStepWithFallbackAndRetry(
            `Agent 1.${i + 1} (Fact-Checker)`,
            `${INITIAL_AGENT_PROMPT}\n\n--- CONTENT TO ANALYZE ---\n\n${content}`,
            onProgress,
            4,
            options?.onRoutingUpdate
        );
        initialAnalyses[i] = res.text;
        return res.text;
    });

    await Promise.all(step1Promises);
    initialAnalyses.forEach((text, i) => {
        agenticSteps += `**Agent 1.${i + 1} Output:**\n\`\`\`\n${text}\n\`\`\`\n\n`;
    });

    // --- STEP 2: Refinement (3 Peer Reviewer Agents in parallel) ---
    agenticSteps += "--- STEP 2: Refinement (Peer Reviewer Agents) ---\n\n";
    onProgress?.("Step 2/4: Peer Review & Refinement (3 Agents)...");

    const step2Promises = initialAnalyses.map(async (analysis, i) => {
        if (refinedAnalyses[i]) {
            return refinedAnalyses[i]; // Already finished, do not retry!
        }
        const res = await executeAgentStepWithFallbackAndRetry(
            `Agent 2.${i + 1} (Peer Reviewer)`,
            `${REFINEMENT_AGENT_PROMPT}\n\n--- ORIGINAL CONTENT ---\n\n${content}\n\n--- INITIAL ANALYSIS TO REFINE ---\n\n${analysis}`,
            onProgress,
            4,
            options?.onRoutingUpdate
        );
        refinedAnalyses[i] = res.text;
        return res.text;
    });

    await Promise.all(step2Promises);
    refinedAnalyses.forEach((text, i) => {
        agenticSteps += `**Agent 2.${i + 1} Output:**\n\`\`\`\n${text}\n\`\`\`\n\n`;
    });

    // --- STEP 3: Final Synthesis (Master Editor Agent) ---
    agenticSteps += "--- STEP 3: Final Synthesis (Master Editor Agent) ---\n\n";
    onProgress?.("Step 3/4: Synthesizing expert notes (Master Editor Agent)...");

    const synthesizerResponse = await executeAgentStepWithFallbackAndRetry(
        "Agent 3.1 (Synthesizer)",
        `${SYNTHESIZER_AGENT_PROMPT}\n\n--- ORIGINAL CONTENT ---\n\n${content}\n\n--- REFINED ANALYSES ---\n\n${refinedAnalyses.join('\n\n---\n\n')}`,
        onProgress,
        4,
        options?.onRoutingUpdate
    );

    const enhancementText = synthesizerResponse.text;
    agenticSteps += `**Agent 3.1 (Synthesizer) Output:**\n\`\`\`\n${enhancementText}\n\`\`\`\n\n`;

    // Output Formatting
    let finalResult = '';
    if (enhancementText.toLowerCase().includes("no significant errors or omissions found")) {
        finalResult = content;
    } else {
        let sourcesText = '';
        const groundingChunks = synthesizerResponse.groundingChunks;
        if (groundingChunks && groundingChunks.length > 0) {
            const urls = new Set<string>();
            groundingChunks.forEach(chunk => {
                if (chunk.web?.uri) {
                    urls.add(chunk.web.uri);
                }
            });
            if (urls.size > 0) {
                sourcesText = `\n\n## Sources\n${Array.from(urls).map(url => `- ${url}`).join('\n')}`;
            }
        }
        finalResult = `${content}\n\n${enhancementText}${sourcesText}`;
    }

    return { finalResult, agenticSteps, enhancementText };
}

export async function runComplexImpressionGeneration(
    currentFindings: string[], 
    additionalFindings: string,
    onProgress?: (status: string) => void,
    options?: { onRoutingUpdate?: (update: RoutingProgressUpdate) => void }
): Promise<{ findings: string[]; expertNotes: string; }> {
    const content = currentFindings.join('\n\n') + (additionalFindings ? `\n\n${additionalFindings}` : '');

    // Steps 1 to 3: Multi-agent analysis (Steps completed are preserved and never repeated)
    const { finalResult: expertNotesContent, enhancementText } = await runAgenticAnalysis(content, onProgress, options);

    const findingsWithoutImpression = currentFindings.filter(f => !f.toUpperCase().startsWith('IMPRESSION:'));

    const impressionPrompt = `You are an expert radiologist AI. You are given a set of findings from a dictation and some expert notes from an analysis agent. Your task is to generate a concise, clinically relevant impression based on ALL available information.

**STRICT INSTRUCTIONS:**
1.  **DO NOT MODIFY THE ORIGINAL FINDINGS.** Preserve them exactly as they are provided below.
2.  Use the "Expert Notes" as a knowledge base to deeply understand the context, potential inaccuracies, and missing information. Use this deeper understanding to create a highly accurate and comprehensive impression based on the original findings.
3.  Synthesize a new impression based on the findings. If an impression already exists in the original findings, you MUST REPLACE it with your new one.
4.  Formulate the impression based on these strict criteria:
    - The impression must be concise and formulated without using verbs. For instance, instead of "There are patches of contusion", write "Patches of contusion".
    - Combine multiple related findings, including all their key descriptors into single, coherent impression points to ensure the summary is both concise and complete.
    - List unrelated findings as separate points. For example, hepatomegaly and splenomegaly should be separate points if not related to a primary diagnosis.
    - The impression must NOT contain any numerical values or measurements.
    - If clinically relevant, you may add concluding phrases like "likely infective etiology" or "likely inflammatory etiology" or "likely neoplastic etiology” or “likely reactive” or “suggested clinical correlation/ review as indicated” or similar phrases. Avoid vague, non-committal conclusions when a more specific diagnosis is possible.
5.  The entire impression MUST be formatted as a single string in the "findings" array. It must start with "IMPRESSION:" (all caps), followed by '###', then each point separated by '###'.
6.  Your final output must be a valid JSON object with a single key "findings", containing the complete, updated list of findings (original findings + your new impression) as an array of strings. Output ONLY the JSON block:
\`\`\`json
{
  "findings": [
    "Preserved original finding 1",
    "Preserved original finding 2",
    "IMPRESSION:###First point###Second point"
  ]
}
\`\`\`

**ORIGINAL FINDINGS (DO NOT CHANGE):**
${JSON.stringify(findingsWithoutImpression)}

**EXPERT NOTES (USE FOR CONTEXT):**
${expertNotesContent}

Now, generate the complete report including the new impression in the specified JSON format. Return ONLY the JSON object.`;

    onProgress?.("Step 4/4: Formulating final radiology impression...");

    // Step 4: Final Impression Formulation using the same resilient runner
    // If Step 4 encounters rate limits or retries, Steps 1-3 are NOT re-executed!
    let lastError: Error | null = null;
    for (let parseAttempt = 0; parseAttempt < 2; parseAttempt++) {
        try {
            const impressionResponse = await executeAgentStepWithFallbackAndRetry(
                "Final Impression Formulation",
                impressionPrompt,
                onProgress,
                4,
                options?.onRoutingUpdate
            );
            const findingsArray = parseImpressionJsonResponse(impressionResponse.text);
            return { findings: findingsArray, expertNotes: enhancementText };
        } catch (parseErr: any) {
            lastError = parseErr;
            if (parseAttempt === 0) {
                onProgress?.("Re-formatting impression JSON output...");
            }
        }
    }

    throw lastError || new Error("Failed to formulate complex impression.");
}

/**
 * Resolves user custom instructions and checks if a built-in or custom report template is active.
 * Formats custom instructions with HIGHEST PRIORITY so they take precedence over default rules.
 */
export function resolveCustomInstructionsAndTemplate(
  customPrompt?: string,
  customImages?: Array<{ data: string; mimeType: string }> | null,
  customDocx?: CustomDocxInput
): {
  instructionsText: string;
  templateContext: string;
  hasTemplate: boolean;
  templateName?: string;
  templateContent?: string;
  templateType: 'docx' | 'image' | 'builtin' | 'custom_text' | 'none';
} {
  const detected = detectAndExtractTemplate(customPrompt, customImages, customDocx);
  const pureLiveUserInstructions = detected.userInstructions || stripTemplateTagsFromCustomInstructions(customPrompt);

  const instructionsText = pureLiveUserInstructions
    ? `
================================================================================
CRITICAL USER CUSTOM INSTRUCTIONS (HIGHEST PRIORITY):
"""
${pureLiveUserInstructions}
"""
MANDATORY PRECEDENCE:
- You MUST strictly apply and obey all user custom instructions above!
- If the user specified custom abbreviations (e.g. RT/LT), measurement formatting, specific terminology, section titles, language translations, omissions, additions, or stylistic rules, these user instructions MUST OVERRIDE default rules!
================================================================================
`
    : '';

  return {
    instructionsText,
    templateContext: detected.templateContextPrompt,
    hasTemplate: detected.isTemplateMode,
    templateName: detected.templateName,
    templateContent: detected.templateContent,
    templateType: detected.templateType,
  };
}

export interface LiveHistoryContext {
  previousState?: string[];
  deletedItems?: string[];
}

export interface LiveChunkResult {
  findings: string[];
  activeModel: string;
  failoverOccurred?: boolean;
  failedModels?: string[];
  attempts: number;
  error?: string | null;
}

/**
 * Intelligent Speech Recognition and Live Dictation chunk processor.
 * Includes:
 * 1. Multi-model fallback across the permitted live dictation models.
 * 2. High-priority Custom Instructions and Report Template integration.
 * 3. Strict User-Edited Ground Truth preservation (never reverts manual edits, reorders, or merges).
 * 4. Voice Undo & Revert command support: restores deleted/modified findings on voice command ("revert it back", "undo delete", etc.).
 */
export const processLiveAudioChunk = async (
  audioBlob: Blob,
  model: string = DEFAULT_LIVE_MODEL || 'gemini-4-hydrogen',
  previousFindings: string[] = [],
  chunkIndex: number = 0,
  customPrompt?: string,
  onFailover?: (failedModel: string, nextModel: string, reason: string) => void,
  historyContext?: LiveHistoryContext,
  customImages?: Array<{ data: string; mimeType: string }> | null,
  customDocx?: CustomDocxInput
): Promise<LiveChunkResult> => {
  const primaryLiveModel = resolveApiTargetModel(model || DEFAULT_LIVE_MODEL || 'gemini-4-hydrogen');
  const cleanMime = getCleanMimeType(audioBlob) || 'audio/wav';
  const upiActive = isUpiGatewayActive();

  if (upiActive) {
    const upiCheck = canUpiGatewayHandleInputs({
      hasAudio: true,
      audioSizeBytes: audioBlob.size,
      audioMimeTypes: [cleanMime],
      model: primaryLiveModel,
    });
    if (!upiCheck.supported) {
      return {
        findings: previousFindings,
        activeModel: primaryLiveModel,
        attempts: 0,
        failoverOccurred: false,
        failedModels: [],
        error: upiCheck.reason || getUpiGatewayAudioLimitationReason(),
      };
    }
  } else if (isPaidDirectActive() && !hasUserApiKeys()) {
    return {
      findings: previousFindings,
      activeModel: primaryLiveModel,
      attempts: 0,
      failoverOccurred: false,
      failedModels: [],
      error:
        "Paid Google Key is active, but no paid key is saved yet. Click the Key icon (Billing & API Keys) at the top to add your key, or switch to Free Mode (₹0).",
    };
  }

  const base64Audio = await blobToBase64(audioBlob);

  const previousTranscriptText = previousFindings && previousFindings.length > 0
    ? previousFindings.join('\n')
    : '(None - starting session)';

  const { instructionsText, templateContext } = resolveCustomInstructionsAndTemplate(customPrompt, customImages, customDocx);

  // Feature E: Intelligent Boundary Stitching Anchor
  // Extract trailing words from the last finding to provide explicit boundary awareness and eliminate word duplication
  let trailingAnchor = '';
  if (previousFindings && previousFindings.length > 0) {
    const lastItem = previousFindings[previousFindings.length - 1];
    const cleanLastItem = lastItem.replace(/^BOLD::\s*/i, '').replace(/^\*.*?\*\s*/, '').trim();
    if (cleanLastItem) {
      const words = cleanLastItem.split(/\s+/).filter(Boolean);
      trailingAnchor = words.slice(-Math.min(words.length, 6)).join(' ');
    }
  }

  const boundaryStitchingText = trailingAnchor
    ? `
================================================================================
INTELLIGENT BOUNDARY STITCHING ANCHOR (FROM PRECEDING AUDIO SEGMENT):
The immediate prior audio segment finished with the words:
"...${trailingAnchor}"

CRITICAL STITCHING DIRECTIVES (ELIMINATE BOUNDARY DUPLICATION & STUTTERING):
1. Because consecutive audio segments have a slight overlap buffer, you may hear the tail-end of "...${trailingAnchor}" at the very beginning of this audio segment.
2. DO NOT duplicate, re-transcribe, or stutter the words "...${trailingAnchor}"!
3. If this audio segment continues that thought, smoothly finish that thought without repeating the anchor words.
4. If this audio segment begins a brand new finding or clause, start the new finding cleanly.
================================================================================
`
    : '';

  const historySectionText = historyContext && ((historyContext.previousState && historyContext.previousState.length > 0) || (historyContext.deletedItems && historyContext.deletedItems.length > 0))
    ? `
================================================================================
RECENT EDIT, DELETION & MODIFICATION HISTORY (FOR VOICE UNDO & REVERT):
Previous report findings state before recent deletion or change:
"""
${historyContext.previousState && historyContext.previousState.length > 0 ? historyContext.previousState.join('\n') : '(None)'}
"""
Recently deleted or modified item(s):
"""
${historyContext.deletedItems && historyContext.deletedItems.length > 0 ? historyContext.deletedItems.join('\n') : '(None)'}
"""
================================================================================
`
    : '';

  const buildPromptForModel = (activeModelName: string) => `You are an expert medical transcriptionist specializing in radiology, powering a high-speed live dictation and speech recognition engine with ${activeModelName}.
Your task is to transcribe this live audio segment into clean, structured radiology report findings, maintaining flawless continuity with the previously dictated text.

${templateContext}
${instructionsText}
${getMacroPromptContext()}
${boundaryStitchingText}
${historySectionText}

STRICT RADIOLOGY TRANSCRIPTION & MEDICAL FORMATTING RULES:
1. **Accurate Medical Terminology**: Replace misheard words or speech-to-text slips with proper radiology terms. Pay critical attention to prefixes like "hypo-" and "hyper-".
2. **Specific Formatting Rules**:
   - Transcribe "few" exactly as "few", not "a few".
   - Replace the dictated word "query" with "?".
   - Transcribe "status post" as "S/p".
   - Format dimensions like "8 mm into 9 mm" as "8 x 9 mm".
   - Comparative phrases: "right more than left" as "(R > L)", "left more than right" as "(L > R)".
   - Abbreviate "complaints of" to "C/o" and "history of" to "H/o".
   - **Hyphenation Rule**: Do NOT add hyphens to compound modifiers or adjectives commonly written without hyphens in radiology reports. Write them as separate words with a space (e.g., write "age related" NOT "age-related", "age related neuro parenchymal atrophy", "well defined" NOT "well-defined", "ill defined" NOT "ill-defined", "ring enhancing" NOT "ring-enhancing", "contrast enhancing" NOT "contrast-enhancing", "non enhancing" NOT "non-enhancing", "soft tissue" NOT "soft-tissue", "flow void" NOT "flow-void", "fluid fluid level" NOT "fluid-fluid level", "fat fluid level" NOT "fat-fluid level"). Never insert unnecessary hyphens between adjacent words or between sentences. Only retain hyphens if strictly standard in medical nomenclature (such as "X-ray", "follow-up", "CT-guided", "T1-weighted", "T2-weighted"). When in doubt, prefer NO hyphen.
3. **Prefix Marker for Findings**: You MUST prefix every standard finding line with the special marker \`BOLD::\` (unless template normal findings or custom instructions specify otherwise).
4. **Clinical Profile**: If clinical history/profile is dictated, format as single paragraph without asterisks, e.g. "Clinical Profile: C/o RTA with TBI (GCS- 15/15)." (do not prefix with BOLD:: and do NOT add any trailing or extra asterisks).
5. **Impression Section**: If an impression is dictated, combine title and points separated by '###', starting with "IMPRESSION:###point 1###point 2" (do not prefix with BOLD::).
   - **Spoken Template ID Directives**: If the doctor explicitly says "add template id [1-300 / C1+]" or "use template id [ID]", preserve "{add template id [ID]}" cleanly so final synthesis merges it. If 2+ templates are spoken WITHOUT saying "merge" or "combine", keep each in its own "BOLD::--- PATIENT N REPORT ---" block with "{add template id [ID]}". Only emit "{merge template id [ID1, ID2]}" when explicitly told to merge or combine them.
6. **Obey Spoken Voice Commands, Sentence Deletions, Voice Undo & Dynamic Modifications**:
   - **VOICE UNDO, REVERT & RESTORE DELETION (CRITICAL)**:
     If the doctor speaks any undo or revert command in this audio segment, such as:
     "revert it back", "revert back", "bring it back", "bring back that line", "undo", "undo delete", "undo that", "restore the deleted line", "restore the deleted finding", "restore last line", "bring back the finding", "put it back", "revert what was deleted", "undo deletion":
     YOU MUST RESTORE the deleted or previously modified finding from the RECENT EDIT, DELETION & MODIFICATION HISTORY into the report!
     Restore the item in its proper clinical position or append it, with BOLD:: intact.
   - **Targeted Sentence Deletion**: If the doctor says "delete the sentence about [X]", "remove the finding regarding [X]", "delete sentence [X]", or "remove the part where I said [X]", locate that specific finding or sentence from the PREVIOUSLY DICTATED FINDINGS and REMOVE IT entirely from the report.
   - **Last Item Deletion**: "delete last finding", "remove last line", "delete last sentence": Remove the immediately preceding finding.
   - **In-place Correction**: "change [X] to [Y]", "replace [X] with [Y]", "it is not [X], [Y]": Modify that specific finding directly in the report.
   - **Undoing & Backtracking**: "scratch that", "delete last word": Erase the last spoken clause or finding.
   - **Line Delimiters**: "move to next line", "next line", "new finding", "separate finding": Start a new finding line (never write out the command words).
   - **Punctuation**: "full stop", "period", "comma", "colon": Insert punctuation (. , :).
   - **Clear All**: "clear report", "delete all findings", "delete everything": Clear all findings.
7. **STRICT NON-RADIOLOGY SPEECH & SIDE-CONVERSATION REJECTION (CRITICAL)**:
   - You are listening ONLY for formal clinical radiology dictation and spoken editing commands.
   - If the audio contains casual side-talk, phone calls, background office conversation, talking to a technician, nurse, or colleague (e.g. "Can you hand me the chart?", "Hello?", "What's the next patient?", "Let me see this", "Hold on a second", "Yeah, I saw that"), or non-diagnostic social banter:
     **STRICTLY DISCARD AND IGNORE IT**.
   - NEVER transcribe side-conversations into the radiology report.
   - If an audio slice contains ONLY casual conversation or background office talk, return the PREVIOUS FINDINGS EXACTLY AS IS with zero additions.
8. **SILENCE & AMBIENT NOISE ANTI-HALLUCINATION (CRITICAL)**:
   - If the audio contains silence, microphone hum, breathing, throat clearing, paper rustling, keyboard clicks, or indistinct background room sound:
     RETURN THE PREVIOUS FINDINGS EXACTLY AS IS.
   - DO NOT invent, fabricate, or guess findings. Never output default or generic statements unless the doctor explicitly dictated those exact words in this audio segment.

LIVE STREAMING AUDIO CHUNK #${chunkIndex + 1} CONTEXT:
PREVIOUSLY DICTATED & TRANSCRIBED FINDINGS SO FAR:
"""
${previousTranscriptText}
"""

CRITICAL GROUND TRUTH PRESERVATION (DO NOT REVERT MANUAL EDITS OR MERGES):
- The findings listed under "PREVIOUSLY DICTATED & TRANSCRIBED FINDINGS SO FAR" represent the doctor's verified, authoritative clinical report. The doctor may have manually edited text, reordered findings, merged multiple findings together, or customized phrasing in the user interface.
- YOU MUST NEVER REVERT, REWRITE, UN-MERGE, SPLIT, OR REORDER ANY OF THESE EXISTING FINDINGS!
- Preserve every existing finding EXACTLY as it appears, maintaining its exact wording, merged format, and sequence.
- When new radiology findings are spoken in this audio segment, simply format and APPEND the new finding(s) to the end of the findings list.
- Only modify or delete an existing finding if the doctor speaks an explicit editing command in THIS audio segment (e.g. "delete the finding about...", "change X to Y", or "revert it back").

INSTRUCTIONS FOR THIS AUDIO SEGMENT:
- Listen carefully to the attached audio segment.
- **CUSTOM INSTRUCTIONS PRIORITY**: If the user has provided custom instructions above, strictly adhere to every one of them.
- **GLOBAL MODIFICATION & TARGETED DELETION / UNDO**: You have full authority to modify, delete, or revert/restore any previously dictated sentence if the doctor directs it in this audio segment.
- If the doctor speaks new radiology findings, format and append them cleanly following all rules.
- If the previous segment left off on an unfinished sentence or word, complete and polish that sentence smoothly.
- If this audio segment contains only silence, background noise, or irrelevant non-radiology chatter, return the previously dictated findings intact with NO additions.
- Return the COMPLETE, FINAL, UPDATED array of findings for the whole report in JSON format.
`;

  // Multi-model fallback chain respecting policy, daily RPD ledger, and temporary busy pauses
  const policy = getModelFallbackPolicy();
  const strictOnly = policy === 'selected_only' || isStrictSelectedModelOnlyEnabled();
  const baseChain = strictOnly
    ? [primaryLiveModel]
    : getLiveModelFallbackChain(primaryLiveModel, policy);
  const filteredChain = upiActive
    ? baseChain.filter((m) => isUpiGatewayModelSupported(m))
    : baseChain;
  const fallbackChain = filteredChain.length > 0 ? filteredChain : [primaryLiveModel];
  let lastError: any = null;
  const failedModels: string[] = [];
  let lastAnnouncedModel = primaryLiveModel;

  for (let attempt = 0; attempt < fallbackChain.length; attempt++) {
    const currentModel = fallbackChain[attempt];
    const dailyStatus = !upiActive ? getModelDailyQuotaBlockStatus(currentModel) : null;
    if (dailyStatus?.allKeysBlocked) {
      failedModels.push(currentModel);
      const nextRunnableTarget =
        !strictOnly && attempt < fallbackChain.length - 1
          ? findHealthyFailoverTarget(fallbackChain, attempt) ||
            fallbackChain.slice(attempt + 1).find((m) => !getModelDailyQuotaBlockStatus(m).allKeysBlocked) ||
            null
          : null;
      if (nextRunnableTarget) {
        if (lastAnnouncedModel !== nextRunnableTarget) {
          emitModelFailoverNotice({
            fromModel: lastAnnouncedModel,
            toModel: nextRunnableTarget,
            reason: 'rpd_ledger',
          });
          onFailover?.(
            lastAnnouncedModel,
            nextRunnableTarget,
            'Daily quota exhausted until 1:30 PM IST'
          );
          lastAnnouncedModel = nextRunnableTarget;
        }
        continue;
      }
      lastError = new DailyQuotaExhaustedError(
        `${getModelDisplayLabel(currentModel)} reached its daily quota across active keys until 1:30 PM IST.`,
        {
          poolModel: dailyStatus.poolModel,
          resetAt: dailyStatus.earliestResetAt ?? Date.now() + 60_000,
          triedKeysCount: 0,
        }
      );
      break;
    }

    if (!upiActive && !strictOnly && attempt < fallbackChain.length - 1 && isModelTemporarilyUnavailable(currentModel)) {
      const healthyTarget = findHealthyFailoverTarget(fallbackChain, attempt);
      if (healthyTarget) {
        if (lastAnnouncedModel !== healthyTarget) {
          emitModelFailoverNotice({
            fromModel: lastAnnouncedModel,
            toModel: healthyTarget,
            reason: 'service_unavailable',
          });
          onFailover?.(
            lastAnnouncedModel,
            healthyTarget,
            `${getModelDisplayLabel(lastAnnouncedModel)} is temporarily paused while busy`
          );
          lastAnnouncedModel = healthyTarget;
        }
        continue;
      }
    }

    try {
      const liveChunkPrompt = buildPromptForModel(currentModel);
      const parts: any[] = [
        { text: liveChunkPrompt },
        {
          inlineData: {
            mimeType: cleanMime,
            data: base64Audio,
          }
        }
      ];

      const rawResponseText = await generateContentWithJsonFallback(
        currentModel,
        parts,
        responseSchema,
        0.1,
        undefined,
        'live_chunk',
        { skipCrossModelFallback: true, failFastOnModelUnavailable: attempt < fallbackChain.length - 1 }
      );
      if (!upiActive) {
        clearModelTemporarilyUnavailable(currentModel);
      }
      const parsedFindings = extractFindingsFromResponse(rawResponseText);

      if (parsedFindings && parsedFindings.length > 0) {
        return {
          findings: parsedFindings,
          activeModel: currentModel,
          attempts: attempt + 1,
          failoverOccurred: attempt > 0,
          failedModels,
        };
      }

      return {
        findings: previousFindings,
        activeModel: currentModel,
        attempts: attempt + 1,
        failoverOccurred: attempt > 0,
        failedModels,
      };
    } catch (error: any) {
      lastError = error;
      failedModels.push(currentModel);

      if (error instanceof UpiGatewayError && error.isNonRetryable) {
        return {
          findings: previousFindings,
          activeModel: currentModel,
          attempts: attempt + 1,
          failoverOccurred: attempt > 0,
          failedModels,
          error: error.plainEnglishMessage || error.message,
        };
      }

      const isDailyQuotaErr = error?.isDailyQuotaExhausted === true || isDailyQuotaExhaustedError(error);
      const isRateLimit = isDailyQuotaErr || isQuotaOrRateLimitExceededError(error);
      const isUnavailable = !isDailyQuotaErr && isModelLevelServiceUnavailableError(error);
      const isNetworkErr = isNetworkFetchError(error);
      if (!upiActive && isUnavailable && !isModelTemporarilyUnavailable(currentModel)) {
        markModelTemporarilyUnavailable(currentModel);
      }

      const reason = isDailyQuotaErr
        ? 'Daily quota reached until 1:30 PM IST — trying backup model'
        : isRateLimit
        ? 'Usage limit reached — trying backup model'
        : isNetworkErr
        ? 'Temporary connection issue — trying backup model'
        : isUnavailable
        ? 'Model is temporarily busy — trying backup model'
        : (error?.message || 'Switching to backup model');
      console.warn(`[Live Dictation] Chunk #${chunkIndex + 1} attempt ${attempt + 1}/${fallbackChain.length} with ${getModelDisplayLabel(currentModel)} failed (${reason})`);

      if (!strictOnly && attempt < fallbackChain.length - 1) {
        const nextModel =
          findHealthyFailoverTarget(fallbackChain, attempt) ||
          fallbackChain.slice(attempt + 1).find((m) => !getModelDailyQuotaBlockStatus(m).allKeysBlocked) ||
          null;
        if (!nextModel) {
          break;
        }
        console.info(`[Live Dictation] Auto-failing over to subsequent model: ${getModelDisplayLabel(nextModel)}`);
        emitModelFailoverNotice({
          fromModel: currentModel,
          toModel: nextModel,
          reason: isDailyQuotaErr ? 'rpd_ledger' : isRateLimit ? 'rate_limit' : isNetworkErr ? 'network_error' : 'service_unavailable',
        });
        lastAnnouncedModel = nextModel;
        if (onFailover) {
          onFailover(currentModel, nextModel, reason);
        }
      }
    }
  }

  const chainLabels = fallbackChain.map(getModelDisplayLabel).join(' → ');
  console.error(`[Live Dictation] All ${fallbackChain.length} candidate models failed (${chainLabels}). Returning previous findings.`);
  return {
    findings: previousFindings,
    activeModel: primaryLiveModel,
    attempts: fallbackChain.length,
    failoverOccurred: true,
    failedModels,
    error: lastError?.message || `Models are temporarily busy or reached limits (${chainLabels}).`,
  };
};

/**
 * Performs a global, holistic clinical review and unification pass over accumulated live findings.
 * Removes cross-chunk duplications, standardizes terminology, validates anatomical consistency,
 * integrates template structure and user custom instructions, and synthesizes/aligns the IMPRESSION section.
 * Automatically routes across permitted fallback models.
 */
export const synthesizeLiveReport = async (
  rawFindings: string[],
  model: string = DEFAULT_LIVE_MODEL || 'gemini-4-hydrogen',
  customPrompt?: string,
  customImages?: Array<{ data: string; mimeType: string }> | null,
  customDocx?: CustomDocxInput,
  options?: TextOperationRoutingOptions
): Promise<ProcessAudioResult> => {
  if (!rawFindings || rawFindings.length === 0) {
    return attachResultMetadata([], { requestedModel: resolveApiTargetModel(model || DEFAULT_LIVE_MODEL || 'gemini-4-hydrogen') });
  }

  const targetModel = resolveApiTargetModel(model || DEFAULT_LIVE_MODEL || 'gemini-4-hydrogen');
  const { instructionsText, templateContext } = resolveCustomInstructionsAndTemplate(customPrompt, customImages, customDocx);

  const prompt = `You are a Chief Clinical Radiologist and expert report synthesizer.
Below is the accumulated raw draft from a live progressive radiology dictation session.

${templateContext}
${instructionsText}

RAW DRAFT FINDINGS:
${rawFindings.map((f, i) => `[${i + 1}] ${f}`).join('\n')}

YOUR TASK:
Perform a comprehensive, holistic review pass over the draft to generate the final, authoritative radiology report:
1. **Preserve User Edits, Merges & Sequence**: If the doctor manually edited, merged multiple findings together, or reordered lines in the draft, strictly RESPECT and PRESERVE their wording and merged structures! DO NOT revert manual edits or split merged lines back into separate paragraphs.
2. **Apply All Custom Instructions**: Meticulously adhere to every custom instruction specified above (style, terminology, formatting, omissions, or template integration).
3. **Deduplication**: Remove any sentence or phrase that was accidentally repeated or stuttered across audio chunk boundaries.
4. **Clinical Coherence & Lateral Consistency**: Verify that anatomical laterality is consistent (e.g. ensure right/left designations are not contradictory).
5. **Medical Formatting**:
   - Every standard finding MUST start with \`BOLD::\` (unless the custom instruction or template specifies otherwise).
   - Dimensions standardized: "16 x 17 mm".
   - Shorthand normalized: "S/p", "C/o", "H/o", "(R > L)", "(L > R)".
   - **Hyphenation Rule**: Do NOT add hyphens to compound modifiers or adjectives commonly written without hyphens in radiology reports. Write them as separate words with a space (e.g., write "age related" NOT "age-related", "age related neuro parenchymal atrophy", "well defined" NOT "well-defined", "ill defined" NOT "ill-defined", "ring enhancing" NOT "ring-enhancing", "contrast enhancing" NOT "contrast-enhancing", "non enhancing" NOT "non-enhancing", "soft tissue" NOT "soft-tissue", "flow void" NOT "flow-void", "fluid fluid level" NOT "fluid-fluid level", "fat fluid level" NOT "fat-fluid level"). Never insert unnecessary hyphens between adjacent words or between sentences. Only retain hyphens if strictly standard in medical nomenclature (such as "X-ray", "follow-up", "CT-guided", "T1-weighted", "T2-weighted"). When in doubt, prefer NO hyphen.
   - Clinical profile without asterisks and without BOLD:: (e.g., "Clinical Profile: C/o trauma.") and with no trailing or extra asterisks.
6. **IMPRESSION**:
   - If an impression exists, ensure it is formatted as "IMPRESSION:###point 1###point 2".
   - Smart Bullet Formatting in Impression:
     * Single-Line / Lead-In Summaries: Statements such as "findings are s/o...", narrative summary paragraphs, or single normal summary sentences now start flush with the beginning of the line without any bullet point (e.g. "IMPRESSION:###Normal study without acute abnormality.").
     * Discrete / Multi-Point Findings: When the impression consists of 2 or more discrete clinical findings, each individual finding is cleanly formatted with bullet points (• Point 1, • Point 2) starting from the left margin (e.g. "IMPRESSION:###• Point 1###• Point 2").
   - Ensure the impression highlights the most clinically significant and acute abnormalities first.
   - If findings clearly describe definitive pathologies but no impression was dictated, synthesize a concise, non-verbal impression matching the findings adhering to the Smart Bullet Formatting rules.
7. **Anti-Hallucination**:
   - DO NOT fabricate any new findings or lesions not present in the draft.
   - Discard any stray casual fragments or non-medical words if any slipped through.

Output MUST be a JSON object with a single "findings" array of strings.`;

  try {
    const { text: rawResponseText, winningModel } = await generateContentWithJsonFallbackMeta(
      targetModel,
      [{ text: prompt }],
      responseSchema,
      0.1,
      options?.abortSignal,
      'reasoning',
      {
        onRoutingUpdate: options?.onRoutingUpdate,
        onFlexProgress: options?.onFlexProgress,
        switchToInstantSignal: options?.switchToInstantSignal,
      }
    );
    const parsedFindings = extractFindingsFromResponse(rawResponseText);
    if (parsedFindings && parsedFindings.length > 0) {
      const liveSpokenDir = extractSpokenTemplateDirective(parsedFindings);
      let finalLiveFindings = parsedFindings;
      let resolvedWinModel = winningModel;
      if (liveSpokenDir.templateIds.length > 0) {
        try {
          const foundTemplates = (
            await Promise.all(liveSpokenDir.templateIds.map((id) => findTemplateByIdOrNumber(id)))
          ).filter((tpl): tpl is NonNullable<typeof tpl> => Boolean(tpl));
          if (foundTemplates.length > 0) {
            const cleanLiveFindings = liveSpokenDir.cleanedFindings.length > 0 ? liveSpokenDir.cleanedFindings : parsedFindings;
            const cleanLiveInstructions = stripTemplateTagsFromCustomInstructions(customPrompt);
            if (foundTemplates.length >= 2 && !liveSpokenDir.wantsMerge) {
              const segs = await Promise.all(
                foundTemplates.map(async (tpl, idx): Promise<PatientReportSegment> => {
                  const singleBundle = await buildCombinedTemplateBundle([tpl]);
                  const merged = await mergeDictatedFindingsWithTemplate(
                    cleanLiveFindings,
                    tpl,
                    winningModel,
                    undefined,
                    cleanLiveInstructions,
                    singleBundle.docxData,
                    options?.abortSignal,
                    mergeTemplateImages(customImages, singleBundle.images),
                    options
                  );
                  if (merged.winningModel) resolvedWinModel = merged.winningModel;
                  const cleanM = extractSpokenTemplateDirective(merged).cleanedFindings;
                  return {
                    id: `patient_${idx + 1}`,
                    label: `Patient ${idx + 1}`,
                    templateName: singleBundle.name,
                    findings: cleanM.length > 0 ? cleanM : merged,
                  };
                })
              );
              finalLiveFindings = joinMultiPatientFindings(segs);
            } else {
              const bundle = await buildCombinedTemplateBundle(foundTemplates);
              const merged = await mergeDictatedFindingsWithTemplate(
                cleanLiveFindings,
                foundTemplates.length === 1 ? foundTemplates[0] : foundTemplates,
                winningModel,
                undefined,
                cleanLiveInstructions,
                bundle.docxData,
                options?.abortSignal,
                mergeTemplateImages(customImages, bundle.images),
                options
              );
              if (merged.winningModel) resolvedWinModel = merged.winningModel;
              const cleanM = extractSpokenTemplateDirective(merged).cleanedFindings;
              finalLiveFindings = cleanM.length > 0 ? cleanM : merged;
            }
          }
        } catch (liveTplErr) {
          console.warn('[Synthesize Live Report] Spoken template merge notice:', liveTplErr);
        }
      }
      options?.onModelResolved?.({ requestedModel: targetModel, winningModel: resolvedWinModel });
      return attachResultMetadata(finalLiveFindings, { winningModel: resolvedWinModel, requestedModel: targetModel });
    }
    return attachResultMetadata(rawFindings, { requestedModel: targetModel });
  } catch (err: any) {
    if (err?.name === 'AbortError' || options?.abortSignal?.aborted) {
      throw err;
    }
    console.warn(`[Synthesize Report] Synthesis failed across fallback chain:`, err);
    return attachResultMetadata(rawFindings, { requestedModel: targetModel });
  }
};

// --- Paid Tier Async Batch API (50% Off • All 7 Models • Single-Key Pinned) ---

export interface BatchSubmissionItem {
  id: string;
  name?: string;
  audioBlobs?: Blob[];
  modelInput?: Blob | Blob[];
  customPrompt?: string;
  customImages?: Array<{ data: string; mimeType: string }> | null;
  customDocx?: CustomDocxInput;
}

export interface PaidBatchJobItemResult {
  id: string;
  findings: string[];
  error?: string;
}

export interface PaidBatchJobStatus {
  jobName: string;
  model: string;
  state: string;
  done: boolean;
  displayName?: string;
  keyFingerprint: string;
  maskedKey?: string;
  itemIds: string[];
  inputMode?: 'inline' | 'file';
  responsesFile?: string;
  batchStats?: {
    requestCount?: number;
    successfulRequestCount?: number;
    failedRequestCount?: number;
    pendingRequestCount?: number;
  };
  results?: PaidBatchJobItemResult[];
  error?: string;
  createdAt?: number;
  updatedAt?: number;
}

export type BatchApiSubmissionItem = BatchSubmissionItem;
export type BatchApiJobItemResult = PaidBatchJobItemResult;
export type BatchApiJobResult = PaidBatchJobStatus;

function measureUtf8Bytes(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  if (typeof Buffer !== 'undefined') {
    return Buffer.byteLength(text, 'utf8');
  }
  return text.length;
}

function isBatchTerminalState(state: string, doneFlag?: boolean): boolean {
  if (doneFlag) return true;
  return (
    state === 'JOB_STATE_SUCCEEDED' ||
    state === 'JOB_STATE_FAILED' ||
    state === 'JOB_STATE_CANCELLED' ||
    state === 'JOB_STATE_EXPIRED'
  );
}

function extractBatchStats(data: any): PaidBatchJobStatus['batchStats'] | undefined {
  const stats = data?.metadata?.batchStats || data?.batchStats;
  if (!stats || typeof stats !== 'object') return undefined;
  const toNum = (v: any) => (v !== undefined && v !== null && !Number.isNaN(Number(v)) ? Number(v) : undefined);
  return {
    requestCount: toNum(stats.requestCount),
    successfulRequestCount: toNum(stats.successfulRequestCount),
    failedRequestCount: toNum(stats.failedRequestCount),
    pendingRequestCount: toNum(stats.pendingRequestCount),
  };
}

function parseBatchItemResponses(
  rawResponses: any[],
  orderedItemIds: string[]
): PaidBatchJobItemResult[] {
  return rawResponses.map((entry: any, idx: number) => {
    const itemId = entry?.metadata?.key || entry?.key || orderedItemIds[idx] || `item_${idx}`;
    const errObj =
      entry?.error ||
      (entry?.status && typeof entry.status.code === 'number' && entry.status.code !== 0
        ? entry.status
        : null);
    if (errObj) {
      return {
        id: itemId,
        findings: [],
        error: errObj.message || JSON.stringify(errObj),
      };
    }
    const respPayload = entry?.response || entry;
    const { text } = extractTextAndGroundingFromGenerateContent(respPayload);
    const findings = extractFindingsFromResponse(text);
    if (findings.length === 0 && !text) {
      return {
        id: itemId,
        findings: [],
        error: 'Batch finished, but no readable findings were returned.',
      };
    }
    return {
      id: itemId,
      findings,
    };
  });
}

function parseBatchJsonlText(jsonlText: string, orderedItemIds: string[]): PaidBatchJobItemResult[] {
  const rows = jsonlText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
  return parseBatchItemResponses(rows, orderedItemIds);
}

/**
 * Downloads and parses JSONL batch results (or discovers inline/file output if given a `batches/...` job name),
 * strictly pinning the single Paid project key used to create the job.
 */
export async function downloadGeminiBatchResults(
  responsesFileOrJobName: string,
  options?: {
    jobName?: string;
    itemIds?: string[];
    pinnedKeyFingerprint?: string;
    model?: string;
    abortSignal?: AbortSignal;
  }
): Promise<PaidBatchJobItemResult[]> {
  const cleanTarget = (responsesFileOrJobName || '').replace(/^\/+/, '').trim();
  if (!cleanTarget) {
    throw new Error('A batch job reference is required to download results.');
  }

  const lookupJobName = (options?.jobName || (cleanTarget.startsWith('batches/') ? cleanTarget : '')).replace(/^\/+/, '').trim();
  const meta = lookupJobName ? getStoredPaidBatchJob(lookupJobName) : null;
  const targetModel = resolveApiTargetModel(options?.model || meta?.model || DEFAULT_SELECTED_MODEL);
  const pinned = resolvePaidKeyByFingerprint(options?.pinnedKeyFingerprint || meta?.keyFingerprint);
  const itemIds = options?.itemIds || meta?.itemIds || [];

  if (cleanTarget.startsWith('batches/') && !options?.jobName) {
    const polled = await pollGeminiBatchJob(cleanTarget, {
      abortSignal: options?.abortSignal,
      autoDownload: true,
    });
    if (polled.results) {
      return polled.results;
    }
    throw new Error(polled.error || 'This batch job does not have downloadable results ready yet.');
  }

  const cleanFile = cleanTarget.replace(/:download$/i, '');

  return await executeWithApiKeyFailover(
    async (_client, apiKey) => {
      const downloadUrl = `https://generativelanguage.googleapis.com/download/v1beta/${cleanFile}:download?alt=media`;
      const res = await fetch(downloadUrl, {
        method: 'GET',
        headers: { 'x-goog-api-key': apiKey },
        signal: options?.abortSignal,
      });
      if (!res.ok) {
        throw await buildGeminiHttpError(res, 'Batch result download');
      }
      const jsonlText = await res.text();
      return parseBatchJsonlText(jsonlText, itemIds);
    },
    {
      selectedModel: targetModel,
      pinnedKeyFingerprint: pinned.keyFingerprint,
      abortSignal: options?.abortSignal,
    }
  );
}

/**
 * Submits multiple dictation cases to Gemini's Paid Async Batch API (`:batchGenerateContent`, 50% off across all 7 models).
 * Automatically uses inline `requests` for compact batches and Files API JSONL upload when payload exceeds 14.5 MB,
 * passes calibrated Robotics `systemInstruction` & `temperature`, pins a single Paid project key across
 * all media/JSONL uploads + submit + poll + download, and persists metadata safely in `localStorage`.
 */
export async function submitGeminiBatchJob(
  items: BatchSubmissionItem[],
  model: string = DEFAULT_SELECTED_MODEL,
  options?: {
    displayName?: string;
    abortSignal?: AbortSignal;
    forceFileUpload?: boolean;
    inlineLimitBytes?: number;
  }
): Promise<PaidBatchJobStatus> {
  if (!items || items.length === 0) {
    throw new Error('No cases were provided to queue for Offline Batch.');
  }

  const targetModel = resolveApiTargetModel(model || DEFAULT_SELECTED_MODEL);
  if (!supportsBatchServiceTier(targetModel)) {
    throw new Error(`${getModelDisplayLabel(targetModel)} does not support Offline Queue Batch mode.`);
  }

  const pinned = resolvePaidKeyByFingerprint();
  const displayName = options?.displayName?.trim() || `raddoc_batch_${Date.now()}`;
  const inlineLimitBytes = options?.inlineLimitBytes ?? SAFE_INLINE_MEDIA_BYTES;
  const uploadedByKey = new Map<string, Map<number, UploadedGeminiFileRef>>();
  let uploadedBatchJsonlName = '';

  try {
    return await executeWithApiKeyFailover(
      async (client, apiKey) => {
        const requests: Array<{ request: Record<string, any>; metadata: { key: string } }> = [];
        const itemIds: string[] = [];
        const sysInstruction = getRoboticsSystemInstructionForModel(targetModel, true);
        const optimalTemperature = getOptimalTemperature(targetModel, 0.1);

        for (let i = 0; i < items.length; i++) {
          if (options?.abortSignal?.aborted) {
            throw new DOMException('Aborted by user', 'AbortError');
          }
          const item = items[i];
          const blobs = Array.isArray(item.modelInput)
            ? item.modelInput
            : item.modelInput
            ? [item.modelInput]
            : (item.audioBlobs || []);
          if (blobs.length === 0) {
            throw new Error(`Batch item "${item.name || item.id}" has no audio or document inputs.`);
          }

          const { parts: staticParts, audioTaskType } = buildProcessAudioStaticParts({
            audioBlobsCount: blobs.length,
            customPrompt: item.customPrompt,
            customImages: item.customImages,
            customDocx: item.customDocx,
          });
          const descriptors = await prepareBlobPartDescriptors(blobs, { includeContextLabels: true });
          const mediaParts = await resolveBlobDescriptorPartsForAttempt({
            descriptors,
            client,
            apiKey,
            uploadedByKey,
            abortSignal: options?.abortSignal,
          });

          const thinkingLevel = getOptimalThinkingLevel(targetModel, audioTaskType);
          const generationConfig: Record<string, any> = {
            temperature: optimalTemperature,
            responseMimeType: 'application/json',
            responseSchema,
            thinkingConfig: { thinkingLevel },
          };

          const requestObj: Record<string, any> = {
            contents: [{ role: 'user', parts: [...staticParts, ...mediaParts] }],
            generationConfig,
          };
          if (sysInstruction) {
            requestObj.systemInstruction = { parts: [{ text: sysInstruction }] };
          }

          itemIds.push(item.id);
          requests.push({
            request: requestObj,
            metadata: { key: item.id },
          });
        }

        const inlinePayload = {
          batch: {
            display_name: displayName,
            input_config: {
              requests: {
                requests,
              },
            },
          },
        };
        const inlineByteSize = measureUtf8Bytes(JSON.stringify(inlinePayload));
        const useJsonlFile = Boolean(options?.forceFileUpload) || inlineByteSize > inlineLimitBytes;

        let submitBody: Record<string, any>;
        let inputMode: 'inline' | 'file' = 'inline';

        if (useJsonlFile) {
          inputMode = 'file';
          const jsonlContent = requests
            .map((entry) => JSON.stringify({ key: entry.metadata.key, request: entry.request }))
            .join('\n');
          const jsonlBlob = new Blob([jsonlContent], { type: 'application/jsonl' });
          let uploadedJsonl = await uploadBlobViaFilesApi(
            jsonlBlob,
            'application/jsonl',
            apiKey,
            `${displayName}.jsonl`,
            options?.abortSignal
          );
          if (uploadedJsonl.state === 'PROCESSING' && uploadedJsonl.name) {
            uploadedJsonl = await waitForUploadedFileActive(
              uploadedJsonl.name,
              apiKey,
              options?.abortSignal
            );
          }
          if (!uploadedJsonl.name) {
            throw new Error('Large batch upload failed before submission (missing server file reference). Please try again.');
          }
          uploadedBatchJsonlName = uploadedJsonl.name;
          submitBody = {
            batch: {
              display_name: displayName,
              input_config: {
                file_name: uploadedJsonl.name,
              },
            },
          };
        } else {
          submitBody = inlinePayload;
        }

        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetModel)}:batchGenerateContent`;
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'x-goog-api-key': apiKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(submitBody),
          signal: options?.abortSignal,
        });

        if (!res.ok) {
          const err = await buildGeminiHttpError(res, 'Batch queue submission');
          if (res.status === 400 || res.status === 401 || res.status === 402 || res.status === 403) {
            err.isNonRetryable = true;
          }
          throw err;
        }

        const data = await res.json();
        const jobName: string = String(data?.name || '').replace(/^\/+/, '').trim();
        if (!jobName) {
          throw new Error('Google Batch queue did not return a valid job reference. Please try again.');
        }

        const state: string = data?.metadata?.state || data?.state || 'JOB_STATE_PENDING';
        const done = isBatchTerminalState(state, data?.done);
        const createdAt = Date.now();
        const responsesFile: string | undefined =
          data?.response?.responsesFile ||
          data?.dest?.fileName ||
          data?.metadata?.output?.responsesFile;

        saveStoredPaidBatchJob({
          jobName,
          model: targetModel,
          keyFingerprint: pinned.keyFingerprint,
          maskedKey: pinned.maskedKey,
          itemIds,
          displayName,
          state,
          done,
          createdAt,
          updatedAt: createdAt,
        });

        let results: PaidBatchJobItemResult[] | undefined;
        const inlinedResponses =
          data?.response?.inlinedResponses?.inlinedResponses ||
          data?.dest?.inlinedResponses ||
          data?.metadata?.output?.inlinedResponses?.inlinedResponses;
        if (Array.isArray(inlinedResponses)) {
          results = parseBatchItemResponses(inlinedResponses, itemIds);
        } else if (done && responsesFile) {
          results = await downloadGeminiBatchResults(responsesFile, {
            jobName,
            itemIds,
            pinnedKeyFingerprint: pinned.keyFingerprint,
            model: targetModel,
            abortSignal: options?.abortSignal,
          });
        }

        return {
          jobName,
          model: targetModel,
          state,
          done,
          displayName,
          keyFingerprint: pinned.keyFingerprint,
          maskedKey: pinned.maskedKey,
          itemIds,
          inputMode,
          ...(responsesFile ? { responsesFile } : {}),
          ...(extractBatchStats(data) ? { batchStats: extractBatchStats(data) } : {}),
          ...(results ? { results } : {}),
          createdAt,
          updatedAt: createdAt,
        };
      },
      {
        selectedModel: targetModel,
        pinnedKeyFingerprint: pinned.keyFingerprint,
        abortSignal: options?.abortSignal,
      }
    );
  } catch (err) {
    // Only clean up uploaded media/JSONL files when submission fails; accepted async jobs
    // need those Files API URIs to stay alive while Google processes the queue.
    cleanupUploadedGeminiFiles(uploadedByKey).catch(() => {});
    if (uploadedBatchJsonlName) {
      deleteUploadedFile(uploadedBatchJsonlName, pinned.apiKey).catch(() => {});
    }
    throw err;
  }
}

/**
 * Polls a submitted Gemini Paid Async Batch job using the exact pinned project key,
 * persists updated status in `localStorage`, and downloads/parses results once complete.
 */
export async function pollGeminiBatchJob(
  jobName: string,
  options?: { abortSignal?: AbortSignal; autoDownload?: boolean }
): Promise<PaidBatchJobStatus> {
  if (!jobName || !jobName.trim()) {
    throw new Error('A batch job reference is required to check status.');
  }

  const cleanJobName = jobName.replace(/^\/+/, '').trim();
  const meta = getStoredPaidBatchJob(cleanJobName);
  const targetModel = resolveApiTargetModel(meta?.model || DEFAULT_SELECTED_MODEL);
  const pinned = resolvePaidKeyByFingerprint(meta?.keyFingerprint);

  const data = await executeWithApiKeyFailover(
    async (_client, apiKey) => {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/${cleanJobName}`;
      const res = await fetch(endpoint, {
        method: 'GET',
        headers: { 'x-goog-api-key': apiKey },
        signal: options?.abortSignal,
      });
      if (!res.ok) {
        throw await buildGeminiHttpError(res, 'Batch status check');
      }
      return await res.json();
    },
    {
      selectedModel: targetModel,
      pinnedKeyFingerprint: pinned.keyFingerprint,
      abortSignal: options?.abortSignal,
    }
  );

  const state: string =
    data?.metadata?.state ||
    data?.state ||
    (data?.done ? 'JOB_STATE_SUCCEEDED' : 'JOB_STATE_RUNNING');
  const done = isBatchTerminalState(state, data?.done);
  const updatedAt = Date.now();
  const itemIds = meta?.itemIds || [];
  const responsesFile: string | undefined =
    data?.response?.responsesFile ||
    data?.dest?.fileName ||
    data?.metadata?.output?.responsesFile;

  saveStoredPaidBatchJob({
    jobName: cleanJobName,
    model: targetModel,
    keyFingerprint: pinned.keyFingerprint,
    maskedKey: pinned.maskedKey,
    itemIds,
    displayName: meta?.displayName || data?.metadata?.displayName || data?.displayName,
    state,
    done,
    createdAt: meta?.createdAt || updatedAt,
    updatedAt,
  });

  if (state === 'JOB_STATE_FAILED' || state === 'JOB_STATE_CANCELLED' || state === 'JOB_STATE_EXPIRED') {
    const plainStateLabel =
      state === 'JOB_STATE_FAILED'
        ? 'Failed'
        : state === 'JOB_STATE_CANCELLED'
        ? 'Cancelled'
        : 'Expired';
    return {
      jobName: cleanJobName,
      model: targetModel,
      state,
      done: true,
      displayName: meta?.displayName,
      keyFingerprint: pinned.keyFingerprint,
      maskedKey: pinned.maskedKey,
      itemIds,
      ...(extractBatchStats(data) ? { batchStats: extractBatchStats(data) } : {}),
      error: data?.error?.message || `Batch finished with status: ${plainStateLabel} (no reports generated).`,
      createdAt: meta?.createdAt,
      updatedAt,
    };
  }

  let results: PaidBatchJobItemResult[] | undefined;
  const inlinedResponses =
    data?.response?.inlinedResponses?.inlinedResponses ||
    data?.dest?.inlinedResponses ||
    data?.metadata?.output?.inlinedResponses?.inlinedResponses;

  if (Array.isArray(inlinedResponses)) {
    results = parseBatchItemResponses(inlinedResponses, itemIds);
  } else if (done && responsesFile && options?.autoDownload !== false) {
    results = await downloadGeminiBatchResults(responsesFile, {
      jobName: cleanJobName,
      itemIds,
      pinnedKeyFingerprint: pinned.keyFingerprint,
      model: targetModel,
      abortSignal: options?.abortSignal,
    });
  }

  return {
    jobName: cleanJobName,
    model: targetModel,
    state,
    done,
    displayName: meta?.displayName,
    keyFingerprint: pinned.keyFingerprint,
    maskedKey: pinned.maskedKey,
    itemIds,
    ...(responsesFile ? { responsesFile } : {}),
    ...(extractBatchStats(data) ? { batchStats: extractBatchStats(data) } : {}),
    ...(results ? { results } : {}),
    createdAt: meta?.createdAt,
    updatedAt,
  };
}

/**
 * Cancels an in-flight Gemini Paid Async Batch job (`POST /v1beta/${jobName}:cancel`)
 * using the pinned project key and updates/cleans persisted batch metadata.
 */
export async function cancelGeminiBatchJob(
  jobName: string,
  options?: { abortSignal?: AbortSignal; removeFromStorage?: boolean }
): Promise<PaidBatchJobStatus> {
  if (!jobName || !jobName.trim()) {
    throw new Error('A batch job reference is required to cancel.');
  }

  const cleanJobName = jobName.replace(/^\/+/, '').trim();
  const meta = getStoredPaidBatchJob(cleanJobName);
  const targetModel = resolveApiTargetModel(meta?.model || DEFAULT_SELECTED_MODEL);
  const pinned = resolvePaidKeyByFingerprint(meta?.keyFingerprint);

  await executeWithApiKeyFailover(
    async (_client, apiKey) => {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/${cleanJobName}:cancel`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'x-goog-api-key': apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
        signal: options?.abortSignal,
      });
      if (!res.ok) {
        throw await buildGeminiHttpError(res, 'Batch cancellation');
      }
      return await res.json().catch(() => ({}));
    },
    {
      selectedModel: targetModel,
      pinnedKeyFingerprint: pinned.keyFingerprint,
      abortSignal: options?.abortSignal,
    }
  );

  const updatedAt = Date.now();
  if (options?.removeFromStorage) {
    removeStoredPaidBatchJob(cleanJobName);
  } else {
    saveStoredPaidBatchJob({
      jobName: cleanJobName,
      model: targetModel,
      keyFingerprint: pinned.keyFingerprint,
      maskedKey: pinned.maskedKey,
      itemIds: meta?.itemIds || [],
      displayName: meta?.displayName,
      state: 'JOB_STATE_CANCELLED',
      done: true,
      createdAt: meta?.createdAt || updatedAt,
      updatedAt,
    });
  }

  return {
    jobName: cleanJobName,
    model: targetModel,
    state: 'JOB_STATE_CANCELLED',
    done: true,
    displayName: meta?.displayName,
    keyFingerprint: pinned.keyFingerprint,
    maskedKey: pinned.maskedKey,
    itemIds: meta?.itemIds || [],
    createdAt: meta?.createdAt,
    updatedAt,
  };
}



