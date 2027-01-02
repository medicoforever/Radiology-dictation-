import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import ChatInterface from './ChatInterface';
import { useAudioRecorder } from '../hooks/useAudioRecorder';
import { continueAudioDictation, modifyFindingWithAudio, modifyReportWithAudio, runComplexImpressionGeneration, transcribeAudioForPrompt, detectAndExtractTemplate, mergeDictatedFindingsWithTemplate, suggestTemplatesWithDecision2, RankedTemplateSuggestion, TemplateSuggestionScope, RoutingProgressUpdate, FlexProgressUpdate } from '../services/geminiService';
import {
  clearModelTemporarilyUnavailable,
  ApiKeyTierMode,
  getApiKeyTierMode,
  setApiKeyTierMode,
  isPaidFlexModeEnabled,
  isPaidFlexFallbackToStandardEnabled,
  hasUserApiKeys,
  API_KEYS_UPDATED_EVENT,
  API_KEY_SETTINGS_UPDATED_EVENT,
} from '../services/apiKeyService';
import {
  UPI_GATEWAY_UPDATED_EVENT,
  UPI_GATEWAY_MAX_INLINE_BYTES,
  UPI_GATEWAY_PRESETS,
  UpiGatewayConfig,
  UpiGatewayPreset,
  getUpiGatewayConfig,
  hasUpiGatewayKey,
  isUpiGatewayActive,
  isUpiGatewayModelSupported,
  getUpiGatewayUnsupportedModelReason,
} from '../services/upiGatewayService';
import type { HelpGuideTab } from './HelpGuideModal';
import Spinner from './ui/Spinner';
import PencilIcon from './icons/PencilIcon';
import MicPlusIcon from './icons/MicPlusIcon';
import StopIcon from './icons/StopIcon';
import { generateSingleDictationHTML } from '../services/htmlGenerator';
import SelectionCopier from './ui/SelectionCopier';
import MicPencilIcon from './icons/MicPencilIcon';
import MicScribbleIcon from './icons/MicScribbleIcon';
import ReorderIcon from './icons/ReorderIcon';
import MergeIcon from './icons/MergeIcon';
import CustomPromptInput from './ui/CustomPromptInput';
import { IdentifiedError } from '../types';
import { AIModelOption, AVAILABLE_MODELS, REPORT_TEMPLATES, ReportTemplate, getModelDisplayLabel } from '../constants';
import { splitMultiPatientFindings, joinMultiPatientFindings, PatientReportSegment } from '../services/templateHandling';
import WarningIcon from './icons/WarningIcon';
import BrainIcon from './icons/BrainIcon';
import MicIcon from './icons/MicIcon';
import DownloadIcon from './icons/DownloadIcon';
import CopyIcon from './icons/CopyIcon';
import TrashIcon from './icons/TrashIcon';
import PauseIcon from './icons/PauseIcon';
import ResumeIcon from './icons/ResumeIcon';
import UploadIcon from './icons/UploadIcon';
import SparklesIcon from './icons/SparklesIcon';
import TemplateSelectionModal from './ui/TemplateSelectionModal';
import { getTemplateDocxBase64 } from '../services/builtInTemplates';
import { buildCombinedTemplateBundle, replaceTemplateImages } from '../services/upcomingTemplateService';
import ImageIcon from './icons/ImageIcon';
import { mergeAudioBlobs, triggerAudioDownload } from '../services/audioMerger';
import { generateDocxFromMarkdown, generateDocxFromHtml, generateWordHtmlDoc, downloadFile, isTableRowFinding, parseTableRow, parseMarkdownTable, tableToPlainText, isSummaryLeadIn, formatImpressionOutput, isReportTitle as isDocxReportTitle, isAnatomicalSubheading, isPureCorrelationOrRecommendation, sanitizeHtmlForClipboard, escapeHtml, findingsToRichHtml, generateRtfDocument, findingsToStandardHtml } from '../services/docxService';
import { extractDocxStyleProfile, mergeFindingsIntoDocxWithAstEngine } from '../services/docxAstService';
import { stopRepeatingInterruptedAlert } from '../services/soundService';
import RichTextReportEditor from './RichTextReportEditor';
import type { DocxTemplateData } from './ui/CustomPromptInput';
import { CheckSquare, CheckCircle2, FileAudio, FolderDown, RotateCcw, ClipboardPaste, FileText, Trash2, Plus, Eye } from 'lucide-react';
import QuickMacroInsertPopover from './QuickMacroInsertPopover';
import PasteTextModal from './PasteTextModal';
import { 
  saveDictateChangesAudio, 
  getDictateChangesAudio, 
  deleteDictateChangesAudio, 
  hasStoredDictateChangesAudio 
} from '../services/audioStorage';
import {
  AudioPrefilterStats,
  classifyBlobForPrefilter,
  downloadCompactedAudioBlob,
  downloadOriginalAudioInput,
  filterAudioInputsForModel,
  formatPrefilterDuration,
} from '../services/audioPrefilterService';

interface ChatMessage {
  author: 'You' | 'AI';
  text: string;
}

interface ResultsDisplayProps {
  findings: string[];
  onReset: () => void;
  audioBlob: Blob | Blob[] | null;
  chatHistory: ChatMessage[];
  isChatting: boolean;
  onSendMessage: (message: string | Blob) => void;
  onSwitchToBatch: () => void;
  selectedModel: string;
  onModelChange: (model: string) => void;
  onAutoSyncModel?: (winningModel: string, requestedModel: string) => void;
  onReprocess: (extraFiles?: File[]) => void;
  onUpdateFinding: (index: number, newText: string) => void;
  onAllFindingsUpdate: (findings: string[], nextSegments?: PatientReportSegment[]) => void;
  onContinueDictation: (
    newAudioBlob: Blob,
    mergedBlob?: Blob,
    onRoutingUpdate?: (u: RoutingProgressUpdate) => void,
    onFlexProgress?: (u: FlexProgressUpdate) => void,
    switchToInstantSignal?: AbortSignal
  ) => Promise<void>;
  onAudioBlobUpdate?: (newBlob: Blob) => void;
  customPrompt: string;
  onCustomPromptChange: (prompt: string) => void;
  customImages?: Array<{ data: string; mimeType: string }>;
  onCustomImagesChange: (images: Array<{ data: string; mimeType: string }>) => void;
  customDocx?: DocxTemplateData | null;
  onCustomDocxChange?: (docx: DocxTemplateData | null) => void;
  isLive?: boolean;
  onStopLive?: () => void;
  liveStatus?: string;
  liveError?: string | null;
  liveRoutingNotice?: { fromModel: string; toModel: string; reason?: string } | null;
  onPauseLive?: () => void;
  onResumeLive?: () => void;
  audioLevel?: number;
  isPausedLive?: boolean;
  identifiedErrors?: IdentifiedError[];
  errorCheckStatus?: 'idle' | 'checking' | 'complete';
  onOpenMacrosModal?: () => void;
  onOpenApiKeyModal?: () => void;
  onOpenHelpGuide?: (tab?: HelpGuideTab) => void;
  initialExtraFiles?: File[];
  isExperimentalAudioFilterEnabled?: boolean;
  prefilterStats?: AudioPrefilterStats | null;
  compactedAudioBlob?: Blob | null;
  patientReports?: PatientReportSegment[];
  storageScopeKey?: string;
}

export interface BillingAndGatewayStatus {
  tierMode: ApiKeyTierMode;
  paidFlexEnabled: boolean;
  paidFallbackEnabled: boolean;
  hasPaidKeys: boolean;
  upiConfig: UpiGatewayConfig;
  upiPreset: UpiGatewayPreset;
  hasUpiKey: boolean;
  isPaidMissingKeys: boolean;
  isUpiMissingKey: boolean;
}

export function getBillingAndGatewaySnapshot(): BillingAndGatewayStatus {
  const tierMode = getApiKeyTierMode();
  const paidFlexEnabled = isPaidFlexModeEnabled();
  const paidFallbackEnabled = isPaidFlexFallbackToStandardEnabled();
  const hasPaidKeys = hasUserApiKeys();
  const upiConfig = getUpiGatewayConfig();
  const upiPreset = UPI_GATEWAY_PRESETS.openrouter;
  const hasUpiKey = hasUpiGatewayKey(upiConfig);
  return {
    tierMode,
    paidFlexEnabled,
    paidFallbackEnabled,
    hasPaidKeys,
    upiConfig,
    upiPreset,
    hasUpiKey,
    isPaidMissingKeys: tierMode === 'paid' && !hasPaidKeys,
    isUpiMissingKey: tierMode === 'upi_gateway' && !hasUpiKey,
  };
}

export function useBillingAndGatewayStatus(): BillingAndGatewayStatus {
  const [status, setStatus] = useState<BillingAndGatewayStatus>(() => getBillingAndGatewaySnapshot());

  useEffect(() => {
    const sync = () => setStatus(getBillingAndGatewaySnapshot());
    window.addEventListener(API_KEYS_UPDATED_EVENT, sync);
    window.addEventListener(API_KEY_SETTINGS_UPDATED_EVENT, sync);
    window.addEventListener(UPI_GATEWAY_UPDATED_EVENT, sync);
    return () => {
      window.removeEventListener(API_KEYS_UPDATED_EVENT, sync);
      window.removeEventListener(API_KEY_SETTINGS_UPDATED_EVENT, sync);
      window.removeEventListener(UPI_GATEWAY_UPDATED_EVENT, sync);
    };
  }, []);

  return status;
}

export function checkMicRecordingAllowed(selectedModel?: string): { allowed: boolean; reason: string } {
  if (!isUpiGatewayActive()) {
    return { allowed: true, reason: '' };
  }
  const cfg = getUpiGatewayConfig();
  if (!hasUpiGatewayKey(cfg)) {
    return {
      allowed: false,
      reason:
        'OpenRouter API key is required before dictating. Click Billing & API Keys at the top → OpenRouter (UPI) to paste your sk-or-v1-... key, or switch to Free Mode (₹0).',
    };
  }
  if (selectedModel && !isUpiGatewayModelSupported(selectedModel, cfg)) {
    return {
      allowed: false,
      reason:
        getUpiGatewayUnsupportedModelReason(selectedModel, cfg) ||
        `${getModelDisplayLabel(selectedModel)} is unsupported on OpenRouter (UPI). Switch to Gemini 3.8 Flash or Gemini 4 Hydrogen.`,
    };
  }
  return { allowed: true, reason: '' };
}

export interface FlexProgressBannerProps {
  flexProgress: FlexProgressUpdate | null;
  onSwitchToInstant?: () => void;
  compact?: boolean;
  className?: string;
}

export const FlexProgressBanner: React.FC<FlexProgressBannerProps> = ({
  flexProgress,
  onSwitchToInstant,
  compact = false,
  className = '',
}) => {
  if (!flexProgress || flexProgress.stage === 'completed') return null;
  const isFallback = flexProgress.stage === 'fallback_standard';
  const showSwitchBtn = Boolean(onSwitchToInstant) && !isFallback;

  return (
    <div
      className={`rounded-xl border flex flex-wrap items-center justify-between gap-2 ${
        compact ? 'px-2.5 py-1.5 text-[11px]' : 'px-3.5 py-2.5 text-xs'
      } ${
        isFallback
          ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200'
          : 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-300 dark:border-indigo-700/80 text-indigo-900 dark:text-indigo-200'
      } ${className}`}
      role="status"
    >
      <div className="flex items-center gap-2 min-w-0">
        <span
          className={`w-2 h-2 rounded-full shrink-0 ${
            isFallback ? 'bg-amber-500' : 'bg-indigo-500 animate-ping'
          }`}
        />
        <span className="font-semibold">
          {isFallback
            ? flexProgress.message || 'Switched to Instant Speed — finishing report...'
            : `Half-Price Flex Mode processing... Elapsed: ${flexProgress.elapsedSeconds}s`}
        </span>
      </div>
      {showSwitchBtn && (
        <button
          type="button"
          onClick={onSwitchToInstant}
          className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[11px] shadow-2xs transition-colors cursor-pointer shrink-0"
        >
          Switch to Instant Paid Now
        </button>
      )}
    </div>
  );
};

export interface BillingMicGuardBannerProps {
  selectedModel?: string;
  onSelectModel?: (model: string) => void;
  onOpenApiKeyModal?: () => void;
  onOpenHelpGuide?: (tab?: HelpGuideTab) => void;
  isExperimentalAudioFilterEnabled?: boolean;
  isLiveMode?: boolean;
  compact?: boolean;
  className?: string;
}

export const BillingMicGuardBanner: React.FC<BillingMicGuardBannerProps> = ({
  selectedModel,
  onSelectModel,
  onOpenApiKeyModal,
  onOpenHelpGuide,
  isExperimentalAudioFilterEnabled,
  isLiveMode = false,
  compact = false,
  className = '',
}) => {
  const billing = useBillingAndGatewayStatus();
  const { tierMode, paidFlexEnabled, upiConfig, hasUpiKey, isPaidMissingKeys } = billing;

  if (isLiveMode && tierMode === 'upi_gateway') {
    return (
      <div
        className={`rounded-xl border border-amber-300 dark:border-amber-700/80 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 ${
          compact ? 'p-2.5 text-xs' : 'p-3.5 text-xs sm:text-sm'
        } space-y-2 ${className}`}
        role="alert"
      >
        <p className="font-bold">
          Live Dictation Requires Free Mode (₹0) or Paid Google Key
        </p>
        <p className="text-[11px] sm:text-xs leading-relaxed">
          OpenRouter (UPI) works for Single, Batch, and Autonomous voice dictations, while real-time Live Dictation (word-by-word streaming) requires Free Mode (₹0) or Paid Google Key.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setApiKeyTierMode('free')}
            className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer"
          >
            Switch to Free Mode (₹0)
          </button>
          {onOpenApiKeyModal && (
            <button
              type="button"
              onClick={onOpenApiKeyModal}
              className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 text-xs font-semibold cursor-pointer"
            >
              Open Billing &amp; API Keys
            </button>
          )}
        </div>
      </div>
    );
  }

  if (isLiveMode && tierMode === 'paid' && paidFlexEnabled) {
    return (
      <div
        className={`rounded-xl border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/70 dark:bg-indigo-950/30 text-indigo-900 dark:text-indigo-200 ${
          compact ? 'px-3 py-2 text-[11px]' : 'px-3.5 py-2.5 text-xs'
        } flex flex-wrap items-center justify-between gap-2 ${className}`}
      >
        <span>
          <strong>Paid Speed Note:</strong> Live Dictation runs at <strong>Instant Speed</strong> for real-time speech (50% Off Flex applies to Single &amp; Batch reports).
        </span>
        {onOpenHelpGuide && (
          <button
            type="button"
            onClick={() => onOpenHelpGuide('upi_paid_savings')}
            className="text-[11px] font-bold underline cursor-pointer shrink-0"
          >
            Pricing Guide ?
          </button>
        )}
      </div>
    );
  }

  if (isPaidMissingKeys) {
    return (
      <div
        className={`rounded-xl border border-rose-300 dark:border-rose-700/80 bg-rose-50 dark:bg-rose-950/40 text-rose-900 dark:text-rose-200 ${
          compact ? 'p-2.5 text-xs' : 'p-3.5 text-xs sm:text-sm'
        } space-y-2 ${className}`}
        role="alert"
      >
        <p className="font-bold">
          Paid Google Key is Active — Add Your Paid API Key
        </p>
        <p className="text-[11px] sm:text-xs leading-relaxed">
          Paid Google Key strictly isolates requests to your own billed Google AI Studio project and never mixes with Free Mode (₹0) keys.
        </p>
        <div className="flex flex-wrap gap-2">
          {onOpenApiKeyModal && (
            <button
              type="button"
              onClick={onOpenApiKeyModal}
              className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
            >
              Add Paid Key
            </button>
          )}
          <button
            type="button"
            onClick={() => setApiKeyTierMode('free')}
            className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-rose-300 dark:border-rose-700 text-xs font-semibold cursor-pointer"
          >
            Switch to Free Mode (₹0)
          </button>
        </div>
      </div>
    );
  }

  if (tierMode !== 'upi_gateway') return null;

  if (!hasUpiKey) {
    return (
      <div
        className={`rounded-xl border border-amber-300 dark:border-amber-700/80 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 ${
          compact ? 'p-2.5 text-xs' : 'p-3.5 text-xs sm:text-sm'
        } space-y-2 ${className}`}
        role="alert"
      >
        <p className="font-bold">
          OpenRouter (UPI) Selected — API Key Required
        </p>
        <p className="text-[11px] sm:text-xs leading-relaxed">
          Paste your OpenRouter (<code className="font-mono">sk-or-v1-...</code>) key inside Billing &amp; API Keys → OpenRouter (UPI), or switch back to Free Mode (₹0).
        </p>
        <div className="flex flex-wrap gap-2">
          {onOpenApiKeyModal && (
            <button
              type="button"
              onClick={onOpenApiKeyModal}
              className="px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold cursor-pointer"
            >
              Add OpenRouter Key
            </button>
          )}
          <button
            type="button"
            onClick={() => setApiKeyTierMode('free')}
            className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-amber-300 dark:border-amber-700 text-xs font-semibold cursor-pointer"
          >
            Switch to Free Mode (₹0)
          </button>
        </div>
      </div>
    );
  }

  const modelUnsupported = selectedModel && !isUpiGatewayModelSupported(selectedModel, upiConfig);
  const maxMb = (UPI_GATEWAY_MAX_INLINE_BYTES / (1024 * 1024)).toFixed(1);

  return (
    <div
      className={`rounded-xl border ${
        modelUnsupported
          ? 'border-rose-300 dark:border-rose-700/80 bg-rose-50 dark:bg-rose-950/35 text-rose-900 dark:text-rose-200'
          : 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/25 text-emerald-900 dark:text-emerald-200'
      } ${compact ? 'p-2.5 text-[11px]' : 'p-3 text-xs'} space-y-1.5 ${className}`}
    >
      {modelUnsupported ? (
        <>
          <p className="font-bold">
            {getModelDisplayLabel(selectedModel!)} is Unsupported on OpenRouter (Excludes Robotics ER-2 Preview)
          </p>
          <p className="text-[11px] leading-relaxed">
            {getUpiGatewayUnsupportedModelReason(selectedModel!, upiConfig)}
          </p>
          <div className="flex flex-wrap gap-2 pt-0.5">
            {onSelectModel && (
              <>
                <button
                  type="button"
                  onClick={() => onSelectModel('gemini-3.8-flash')}
                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer"
                >
                  Switch to Gemini 3.8 Flash
                </button>
                <button
                  type="button"
                  onClick={() => onSelectModel('gemini-4-hydrogen')}
                  className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold cursor-pointer"
                >
                  Switch to Gemini 4 Hydrogen
                </button>
              </>
            )}
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong>OpenRouter (UPI) • Voice Audio + Text Ready:</strong> Supports 6/7 models — keep{' '}
            <strong>Silence Trim ON</strong> so recordings stay within <strong>{maxMb} MB</strong> (excludes Robotics ER-2 Preview).
            {isExperimentalAudioFilterEnabled === false && ' Enable Silence Trim in Settings for longer dictations.'}
          </span>
          {onOpenHelpGuide && (
            <button
              type="button"
              onClick={() => onOpenHelpGuide('upi_paid_savings')}
              className="text-[11px] font-bold underline cursor-pointer shrink-0"
            >
              Details ?
            </button>
          )}
        </div>
      )}
    </div>
  );
};

const formatLiveMessageForUser = (rawText: string): string => {
  if (!rawText) return '';
  let formatted = rawText.replace(/\bgemini-[a-z0-9.-]+/gi, (match) => getModelDisplayLabel(match));
  formatted = formatted
    .replace(/Auto-failover:\s*/gi, 'Switched backup model: ')
    .replace(/\(503[^)]*\)/gi, '(temporarily busy)')
    .replace(/\(429[^)]*\)/gi, '(quota limit reached)')
    .replace(/\b503\b\s*(?:Service Unavailable|High Demand|overloaded)?/gi, 'temporarily busy')
    .replace(/\b429\b\s*(?:Too Many Requests|Rate Limit|Resource Exhausted)?/gi, 'daily limit reached');
  return formatted;
};

const sanitizeSegmentFileBase = (seg: PatientReportSegment, index: number): string => {
  const labelPart = (seg.label || `patient-${index + 1}`)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  const tplPart = seg.templateName
    ? seg.templateName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '')
        .slice(0, 40)
    : '';
  const base = labelPart || `patient-${index + 1}`;
  return tplPart && !base.includes(tplPart) ? `${base}-${tplPart}` : base;
};

const formatAudioDuration = (totalSeconds: number): string => {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
};

const parseStructuredFinding = (finding: string) => {
  const parts = finding.split('###');
  if (parts.length > 1 && parts[0].trim() !== '') {
    const isTable = isTableRowFinding(finding) || parts.every(p => p.includes('|'));
    return {
      isStructured: true,
      isTable,
      title: parts[0],
      points: parts.slice(1).filter(p => p.trim() !== ''),
      tableLines: parts.map(p => p.trim()).filter(Boolean),
    };
  }
  const isTable = isTableRowFinding(finding);
  return {
    isStructured: false,
    isTable,
    title: finding,
    points: [],
    tableLines: isTable ? [finding] : [],
  };
};

export const renderTableFinding = (lines: string[]) => {
  const rows = lines.map(line => parseTableRow(line));
  if (rows.length === 0) return null;
  const maxCols = Math.max(...rows.map(r => r.length), 1);
  const header = rows[0];
  const body = rows.slice(1);

  return (
    <div className="overflow-x-auto my-2 border border-slate-200 dark:border-slate-700 rounded-lg shadow-xs bg-white dark:bg-slate-900">
      <table className="w-full text-xs text-left border-collapse">
        <thead>
          <tr className="bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100 font-bold border-b border-slate-200 dark:border-slate-700">
            {header.map((col, idx) => (
              <th key={idx} className="px-3 py-2 border-r last:border-r-0 border-slate-200 dark:border-slate-700">
                {col.replace(/^BOLD::/i, '')}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((row, rIdx) => (
            <tr 
              key={rIdx} 
              className={`border-b last:border-b-0 border-slate-200 dark:border-slate-800 ${
                rIdx % 2 === 1 ? 'bg-slate-50/60 dark:bg-slate-850/50' : 'bg-white dark:bg-slate-900'
              }`}
            >
              {Array.from({ length: maxCols }).map((_, cIdx) => {
                const val = row[cIdx] || '';
                const isBold = val.startsWith('BOLD::');
                const cleanVal = val.replace(/^BOLD::/, '');
                return (
                  <td key={cIdx} className="px-3 py-2 border-r last:border-r-0 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300">
                    {isBold ? <strong>{cleanVal}</strong> : cleanVal}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

export const isReportTitle = (text: string, index: number = 0, allFindings?: string[]): boolean => {
  return isDocxReportTitle(text, index, allFindings) || isAnatomicalSubheading(text);
};

export const sanitizeTitleText = (text: string): string => {
  return text
    .replace(/^BOLD::/i, '')
    .replace(/\s*clinical\s*(profile|history)\s*:?.*$/i, '')
    .trim();
};

export const isClinicalProfileFinding = (text: string): boolean => {
  const clean = text.replace(/^BOLD::/i, '').replace(/^[*_\s]+|[*_\s]+$/g, '').trim();
  return /^clinical\s*(profile|history):/i.test(clean);
};

export const formatClinicalProfileText = (text: string): string => {
  let clean = text.replace(/^BOLD::/i, '').trim();
  clean = clean.replace(/^[*_\s]+/, '');
  clean = clean.replace(/[*_\s]+$/, '');
  clean = clean.replace(/\.\*+$/, '.');
  clean = clean.replace(/[*_]+$/, '').trim();
  clean = clean.replace(/^Clinical\s*(Profile|History)\s*:?\s*/i, 'Clinical Profile: ');
  clean = clean.replace(/^Clinical Profile:\s*\*+/i, 'Clinical Profile: ');
  clean = clean.replace(/[*_\s]+$/, '').trim();
  clean = clean.replace(/^[*_\s]+/, '').trim();
  return clean.trim();
};


declare const ClipboardItem: any;

export const TieredModelOptgroups: React.FC<{
  models?: AIModelOption[];
  isPaidAvailable?: boolean;
}> = ({ models = AVAILABLE_MODELS }) => {
  const topModels = models.filter((m) => m.tier === 'top');
  const mediumModels = models.filter((m) => m.tier === 'medium');
  const lowModels = models.filter((m) => m.tier === 'low');

  return (
    <>
      {topModels.length > 0 && (
        <optgroup label="Top Quality">
          {topModels.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </optgroup>
      )}
      {mediumModels.length > 0 && (
        <optgroup label="Balanced / Specialist">
          {mediumModels.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </optgroup>
      )}
      {lowModels.length > 0 && (
        <optgroup label="Light Fallback">
          {lowModels.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </optgroup>
      )}
    </>
  );
};

const ResultsDisplay: React.FC<ResultsDisplayProps> = ({ 
  findings, 
  onReset, 
  audioBlob, 
  chatHistory, 
  isChatting, 
  onSendMessage, 
  onSwitchToBatch,
  selectedModel,
  onModelChange,
  onAutoSyncModel,
  onReprocess,
  onUpdateFinding,
  onAllFindingsUpdate,
  onContinueDictation,
  onAudioBlobUpdate,
  customPrompt,
  onCustomPromptChange,
  customImages,
  onCustomImagesChange,
  customDocx,
  onCustomDocxChange,
  isLive = false,
  onStopLive,
  liveStatus,
  liveError,
  liveRoutingNotice = null,
  onPauseLive,
  onResumeLive,
  audioLevel = 0,
  isPausedLive = false,
  identifiedErrors = [],
  errorCheckStatus = 'idle',
  onOpenMacrosModal,
  onOpenApiKeyModal,
  onOpenHelpGuide,
  initialExtraFiles,
  isExperimentalAudioFilterEnabled = false,
  prefilterStats = null,
  compactedAudioBlob = null,
  patientReports,
  storageScopeKey,
}) => {
  const [isAllCopied, setIsAllCopied] = useState<boolean>(false);
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set<number>());
  const [copyNotification, setCopyNotification] = useState<{ text: string; visible: boolean }>({ text: '', visible: false });
  const [multiSelectMode, setMultiSelectMode] = useState<boolean>(false);
  const [activePatientTabIndex, setActivePatientTabIndex] = useState<number | null>(null);
  const [editingPatientIndex, setEditingPatientIndex] = useState<number | null>(null);
  const [copiedPatientId, setCopiedPatientId] = useState<string | null>(null);
  const [exportingPatientDocxIndex, setExportingPatientDocxIndex] = useState<number | null>(null);
  const [singleMergedTemplateName, setSingleMergedTemplateName] = useState<string | null>(null);
  const [singlePreMergeFindings, setSinglePreMergeFindings] = useState<string[] | null>(null);
  const [preMergeByPatientKey, setPreMergeByPatientKey] = useState<Record<string, string[]>>({});
  const [docxByPatientIndex, setDocxByPatientIndex] = useState<Record<number, DocxTemplateData | null>>({});
  const undoPatientSegmentsRef = useRef<PatientReportSegment[] | null>(null);
  const activeTemplateImageDataRef = useRef<Set<string>>(new Set());
  const preMergeCustomDocxRef = useRef<DocxTemplateData | null>(null);
  const undoMetaRef = useRef<{
    snapshotFindings: string[];
    singleMergedTemplateName: string | null;
    singlePreMergeFindings: string[] | null;
    preMergeByPatientKey: Record<string, string[]>;
    docxByPatientIndex: Record<number, DocxTemplateData | null>;
    activeTemplateImageData: Set<string>;
    restoreCustomDocx?: DocxTemplateData | null;
    restoreCustomImages?: Array<{ data: string; mimeType: string }> | null;
  } | null>(null);
  const prevScopeKeyRef = useRef<string | undefined>(storageScopeKey);
  const prevPrimaryAudioRef = useRef<Blob | null>(Array.isArray(audioBlob) ? (audioBlob[0] || null) : audioBlob);

  const clearTemplateMergeSnapshots = useCallback(() => {
    setSingleMergedTemplateName(null);
    setSinglePreMergeFindings(null);
    setPreMergeByPatientKey({});
    setDocxByPatientIndex({});
    activeTemplateImageDataRef.current = new Set();
    preMergeCustomDocxRef.current = null;
    undoMetaRef.current = null;
  }, []);

  useEffect(() => {
    const primaryAudio = Array.isArray(audioBlob) ? (audioBlob[0] || null) : audioBlob;
    if (prevScopeKeyRef.current !== storageScopeKey || (prevPrimaryAudioRef.current !== primaryAudio && primaryAudio !== null)) {
      prevScopeKeyRef.current = storageScopeKey;
      prevPrimaryAudioRef.current = primaryAudio;
      clearTemplateMergeSnapshots();
    }
  }, [storageScopeKey, audioBlob, clearTemplateMergeSnapshots]);

  const getDocxForPatient = useCallback((index: number): DocxTemplateData | null => {
    if (Object.prototype.hasOwnProperty.call(docxByPatientIndex, index)) {
      return docxByPatientIndex[index] || null;
    }
    return customDocx || null;
  }, [docxByPatientIndex, customDocx]);

  const patientSegments = useMemo<PatientReportSegment[]>(() => {
    const liveSegments = splitMultiPatientFindings(findings);
    if (!patientReports || patientReports.length === 0) return liveSegments;
    if (liveSegments.length === patientReports.length) {
      return liveSegments.map((seg, idx) => ({
        ...seg,
        templateName: patientReports[idx]?.templateName || seg.templateName,
        templateIds: seg.templateIds?.length ? seg.templateIds : patientReports[idx]?.templateIds,
      }));
    }
    return patientReports.length > 1 && liveSegments.length <= 1 ? patientReports : liveSegments;
  }, [findings, patientReports]);

  const hasMultiplePatients = patientSegments.length > 1;

  useEffect(() => {
    if (!hasMultiplePatients) {
      setActivePatientTabIndex(null);
      setEditingPatientIndex(null);
    } else {
      if (activePatientTabIndex !== null && activePatientTabIndex >= patientSegments.length) {
        setActivePatientTabIndex(null);
      }
      if (editingPatientIndex !== null && editingPatientIndex >= patientSegments.length) {
        setEditingPatientIndex(null);
      }
    }
  }, [hasMultiplePatients, activePatientTabIndex, editingPatientIndex, patientSegments.length]);

  const handleUpdatePatientFindings = useCallback((patientIdx: number, updatedPatientFindings: string[]) => {
    const updatedSegments = patientSegments.map((seg, idx) =>
      idx === patientIdx ? { ...seg, findings: updatedPatientFindings } : seg
    );
    onAllFindingsUpdate(joinMultiPatientFindings(updatedSegments), updatedSegments);
  }, [patientSegments, onAllFindingsUpdate]);

  const handleCopyPatientReport = async (seg: PatientReportSegment) => {
    try {
      const { html, plainText } = findingsToStandardHtml(seg.findings);
      const cleanHtml = sanitizeHtmlForClipboard(html);
      if (typeof window !== 'undefined' && navigator.clipboard && window.ClipboardItem) {
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/plain': new Blob([plainText], { type: 'text/plain' }),
            'text/html': new Blob([cleanHtml], { type: 'text/html' }),
          }),
        ]);
      } else {
        await navigator.clipboard.writeText(plainText);
      }
      setCopiedPatientId(seg.id);
      setTimeout(() => setCopiedPatientId(prev => (prev === seg.id ? null : prev)), 2500);
    } catch (err) {
      console.error('Failed to copy patient report:', err);
    }
  };

  const handleDownloadPatientHtml = async (seg: PatientReportSegment, index: number) => {
    const base = sanitizeSegmentFileBase(seg, index);
    const patientDocx = getDocxForPatient(index);
    const styleProfile = patientDocx?.data
      ? await extractDocxStyleProfile(patientDocx.data, patientDocx.name).catch(() => undefined)
      : undefined;
    const htmlContent = generateSingleDictationHTML(seg.findings, undefined, styleProfile);
    downloadFile(htmlContent, `${base}.html`, 'text/html;charset=utf-8');
  };

  const handleDownloadPatientDocx = async (seg: PatientReportSegment, index: number) => {
    const base = sanitizeSegmentFileBase(seg, index);
    const title = seg.templateName
      ? `${seg.label || `Patient ${index + 1}`} - ${seg.templateName} Report`
      : `${seg.label || `Patient ${index + 1}`} Report`;
    const patientDocx = getDocxForPatient(index);
    setExportingPatientDocxIndex(index);
    try {
      let docxBlob: Blob | null = null;
      if (patientDocx?.data) {
        try {
          docxBlob = await mergeFindingsIntoDocxWithAstEngine(patientDocx.data, seg.findings, {
            preserveCustomStyle: true,
          });
        } catch (astErr) {
          console.warn('Patient AST DOCX merge failed, falling back to HTML-to-DOCX:', astErr);
        }
      }
      if (!docxBlob) {
        const styleProfile = patientDocx?.data
          ? await extractDocxStyleProfile(patientDocx.data, patientDocx.name).catch(() => undefined)
          : undefined;
        const richHtml = findingsToRichHtml(seg.findings, styleProfile);
        docxBlob = await generateDocxFromHtml(richHtml, title);
      }
      downloadFile(docxBlob, `${base}.docx`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    } catch (err) {
      console.error('Failed to export patient DOCX, falling back to DOC:', err);
      const styleProfile = patientDocx?.data
        ? await extractDocxStyleProfile(patientDocx.data, patientDocx.name).catch(() => undefined)
        : undefined;
      const richHtml = findingsToRichHtml(seg.findings, styleProfile);
      const htmlDoc = generateWordHtmlDoc(richHtml, title, styleProfile);
      downloadFile(htmlDoc, `${base}.doc`, 'application/msword');
    } finally {
      setExportingPatientDocxIndex(prev => (prev === index ? null : prev));
    }
  };

  const handleDownloadPatientRtf = async (seg: PatientReportSegment, index: number) => {
    const base = sanitizeSegmentFileBase(seg, index);
    const patientDocx = getDocxForPatient(index);
    const styleProfile = patientDocx?.data
      ? await extractDocxStyleProfile(patientDocx.data, patientDocx.name).catch(() => undefined)
      : undefined;
    const richHtml = findingsToRichHtml(seg.findings, styleProfile);
    const rtfDoc = generateRtfDocument(richHtml, seg.label || `Patient ${index + 1}`, styleProfile);
    downloadFile(rtfDoc, `${base}.rtf`, 'application/rtf');
  };

  const handleDownloadAllPatientsHtml = () => {
    if (patientSegments.length === 0) return;
    patientSegments.forEach((seg, idx) => {
      setTimeout(() => handleDownloadPatientHtml(seg, idx), idx * 180);
    });
  };

  const handleDownloadAllPatientsDocx = () => {
    if (patientSegments.length === 0) return;
    patientSegments.forEach((seg, idx) => {
      setTimeout(() => { void handleDownloadPatientDocx(seg, idx); }, idx * 240);
    });
  };

  const handleDownloadAllPatientsRtf = () => {
    if (patientSegments.length === 0) return;
    patientSegments.forEach((seg, idx) => {
      setTimeout(() => handleDownloadPatientRtf(seg, idx), idx * 180);
    });
  };

  // Detect if user is in "Merging with template" mode using comprehensive detector
  const detectedTemplate = detectAndExtractTemplate(customPrompt, customImages, customDocx);
  const isTemplateMergeMode = Boolean(
    singleMergedTemplateName ||
    detectedTemplate.isTemplateMode ||
    customDocx ||
    (customImages && customImages.length > 0) ||
    (customPrompt && (
      customPrompt.toLowerCase().includes('template') ||
      customPrompt.toLowerCase().includes('docx') ||
      customPrompt.toLowerCase().includes('merge') ||
      customPrompt.toLowerCase().includes('normal')
    ))
  );

  const activeTemplateName = singleMergedTemplateName
    ? singleMergedTemplateName
    : (detectedTemplate.templateName
      ? detectedTemplate.templateName
      : (customDocx?.name
        ? customDocx.name.replace(/\.[^/.]+$/, '').replace(/^\d+[-_ ]*/, '')
        : (customImages && customImages.length > 0
          ? 'Reference Image Template'
          : (customPrompt?.match(/normal (.*?) report template/i)?.[1] || 'Radiology Template'))));

  // State to toggle RTF editor view (defaults to open in template merge mode, auto-opens on any template addition)
  const [showRtfEditor, setShowRtfEditor] = useState<boolean>(true);

  useEffect(() => {
    if (isTemplateMergeMode) {
      setShowRtfEditor(true);
    }
  }, [isTemplateMergeMode, customPrompt, customDocx]);

  // State for Post-Dictation Template Merging
  const [isTemplateModalOpen, setIsTemplateModalOpen] = useState<boolean>(false);
  const [previewTemplateTarget, setPreviewTemplateTarget] = useState<ReportTemplate | null>(null);
  const [isMergingTemplate, setIsMergingTemplate] = useState<boolean>(false);
  const [mergingTemplateName, setMergingTemplateName] = useState<string | null>(null);
  // Smart Ranked Template Suggester (`gemini-decision-2`, clickable only, never auto-overwrites)
  // Supports independent per-patient suggestions when multiple patients are dictated in one session.
  const [templateSuggestions, setTemplateSuggestions] = useState<RankedTemplateSuggestion[]>([]);
  const [isSuggestingTemplates, setIsSuggestingTemplates] = useState<boolean>(false);
  const [suggestionsByPatientIndex, setSuggestionsByPatientIndex] = useState<Record<number, RankedTemplateSuggestion[]>>({});
  const [isSuggestingByPatientIndex, setIsSuggestingByPatientIndex] = useState<Record<number, boolean>>({});
  const [dismissedSuggestionKey, setDismissedSuggestionKey] = useState<string>('');
  const [dismissedPatientKeys, setDismissedPatientKeys] = useState<Record<number, string>>({});
  const [mergeTargetPatientIndex, setMergeTargetPatientIndex] = useState<number | null>(null);
  const [templateSuggestionScope, setTemplateSuggestionScope] = useState<TemplateSuggestionScope>(() => {
    try {
      const saved = typeof window !== 'undefined' ? window.localStorage.getItem('raddoc_template_suggestion_scope') : null;
      if (saved === 'custom_only' || saved === 'builtin_only' || saved === 'both') return saved;
    } catch {}
    return 'both';
  });
  const handleChangeSuggestionScope = useCallback((next: TemplateSuggestionScope) => {
    setTemplateSuggestionScope(next);
    setDismissedSuggestionKey('');
    setDismissedPatientKeys({});
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('raddoc_template_suggestion_scope', next);
      }
    } catch {}
  }, []);
  const perPatientSuggestionCacheRef = useRef<Map<string, RankedTemplateSuggestion[]>>(new Map());

  const makeFindingsSuggestionKey = (list: string[]): string => {
    if (!list || list.length === 0) return '';
    return `${list.length}:${list.slice(0, 6).join('|').slice(0, 400)}`;
  };

  const patientSuggestionKeys = useMemo(
    () => patientSegments.map((seg) => makeFindingsSuggestionKey(seg.findings)),
    [patientSegments]
  );

  const suggestionKey = useMemo(() => {
    if (hasMultiplePatients) {
      if (activePatientTabIndex !== null && patientSuggestionKeys[activePatientTabIndex]) {
        return `${templateSuggestionScope}:p${activePatientTabIndex}:${patientSuggestionKeys[activePatientTabIndex]}`;
      }
      return `${templateSuggestionScope}:multi:${patientSuggestionKeys.join('||')}`;
    }
    return `${templateSuggestionScope}:${makeFindingsSuggestionKey(findings)}`;
  }, [hasMultiplePatients, activePatientTabIndex, patientSuggestionKeys, findings, templateSuggestionScope]);

  useEffect(() => {
    if (
      isLive ||
      (!hasMultiplePatients && isTemplateMergeMode) ||
      isMergingTemplate ||
      !suggestionKey ||
      isUpiGatewayActive()
    ) {
      setTemplateSuggestions([]);
      setIsSuggestingTemplates(false);
      setSuggestionsByPatientIndex({});
      setIsSuggestingByPatientIndex({});
      return;
    }

    const ctrl = new AbortController();

    if (hasMultiplePatients) {
      // Evaluate each unmerged patient independently so Patient 1 (e.g. CT Brain) and Patient 2 (e.g. X-Ray Chest)
      // each receive their own accurate ranked template suggestions, and merging Patient 1 never suppresses Patient 2.
      const timer = setTimeout(() => {
        const nextLoading: Record<number, boolean> = {};
        const nextSuggestions: Record<number, RankedTemplateSuggestion[]> = {};

        patientSegments.forEach((seg, idx) => {
          const segKey = patientSuggestionKeys[idx];
          const cacheKey = `${templateSuggestionScope}::${segKey}`;
          const segTextLen = seg.findings.join(' ').trim().length;
          if (seg.templateName || !segKey || segTextLen < 20 || dismissedPatientKeys[idx] === segKey) {
            nextSuggestions[idx] = [];
            nextLoading[idx] = false;
            return;
          }
          const cached = perPatientSuggestionCacheRef.current.get(cacheKey);
          if (cached) {
            nextSuggestions[idx] = cached;
            nextLoading[idx] = false;
            return;
          }
          nextLoading[idx] = true;
        });

        if (!ctrl.signal.aborted) {
          setSuggestionsByPatientIndex((prev) => ({ ...prev, ...nextSuggestions }));
          setIsSuggestingByPatientIndex(nextLoading);
          const activeList =
            activePatientTabIndex !== null ? nextSuggestions[activePatientTabIndex] || [] : [];
          setTemplateSuggestions(activeList);
          setIsSuggestingTemplates(
            activePatientTabIndex !== null ? Boolean(nextLoading[activePatientTabIndex]) : Object.values(nextLoading).some(Boolean)
          );
        }

        patientSegments.forEach((seg, idx) => {
          if (!nextLoading[idx]) return;
          const segKey = patientSuggestionKeys[idx];
          const cacheKey = `${templateSuggestionScope}::${segKey}`;
          suggestTemplatesWithDecision2(seg.findings, {
            scope: templateSuggestionScope,
            maxSuggestions: 4,
            abortSignal: ctrl.signal,
          })
            .then((ranked) => {
              if (ctrl.signal.aborted) return;
              perPatientSuggestionCacheRef.current.set(cacheKey, ranked);
              setSuggestionsByPatientIndex((prev) => ({ ...prev, [idx]: ranked }));
              if (activePatientTabIndex === idx) {
                setTemplateSuggestions(ranked);
              }
            })
            .catch(() => {
              if (ctrl.signal.aborted) return;
              setSuggestionsByPatientIndex((prev) => ({ ...prev, [idx]: [] }));
              if (activePatientTabIndex === idx) {
                setTemplateSuggestions([]);
              }
            })
            .finally(() => {
              if (ctrl.signal.aborted) return;
              setIsSuggestingByPatientIndex((prev) => {
                const updated = { ...prev, [idx]: false };
                if (activePatientTabIndex === idx) {
                  setIsSuggestingTemplates(false);
                } else if (activePatientTabIndex === null) {
                  setIsSuggestingTemplates(Object.values(updated).some(Boolean));
                }
                return updated;
              });
            });
        });
      }, 450);

      return () => {
        clearTimeout(timer);
        ctrl.abort();
      };
    }

    // Single-patient path
    if (dismissedSuggestionKey === suggestionKey) {
      setTemplateSuggestions([]);
      setIsSuggestingTemplates(false);
      return;
    }

    const joinedLen = findings.join(' ').trim().length;
    if (joinedLen < 25) {
      setTemplateSuggestions([]);
      return;
    }

    const timer = setTimeout(() => {
      setIsSuggestingTemplates(true);
      suggestTemplatesWithDecision2(findings, {
        scope: templateSuggestionScope,
        maxSuggestions: 4,
        abortSignal: ctrl.signal,
      })
        .then((ranked) => {
          if (!ctrl.signal.aborted) {
            setTemplateSuggestions(ranked);
            setSuggestionsByPatientIndex({});
          }
        })
        .catch(() => {
          if (!ctrl.signal.aborted) {
            setTemplateSuggestions([]);
          }
        })
        .finally(() => {
          if (!ctrl.signal.aborted) {
            setIsSuggestingTemplates(false);
          }
        });
    }, 450);

    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [
    isLive,
    isTemplateMergeMode,
    isMergingTemplate,
    hasMultiplePatients,
    activePatientTabIndex,
    suggestionKey,
    dismissedSuggestionKey,
    dismissedPatientKeys,
    patientSuggestionKeys,
    templateSuggestionScope,
  ]);
  const [mergeRoutingState, setMergeRoutingState] = useState<RoutingProgressUpdate | null>(null);
  const [modificationRoutingState, setModificationRoutingState] = useState<RoutingProgressUpdate | null>(null);
  const [continuationRoutingState, setContinuationRoutingState] = useState<RoutingProgressUpdate | null>(null);
  const [rowRoutingState, setRowRoutingState] = useState<RoutingProgressUpdate | null>(null);
  const [agenticRoutingState, setAgenticRoutingState] = useState<RoutingProgressUpdate | null>(null);

  const [mergeFlexProgress, setMergeFlexProgress] = useState<FlexProgressUpdate | null>(null);
  const [modificationFlexProgress, setModificationFlexProgress] = useState<FlexProgressUpdate | null>(null);
  const [continuationFlexProgress, setContinuationFlexProgress] = useState<FlexProgressUpdate | null>(null);
  const [rowFlexProgress, setRowFlexProgress] = useState<FlexProgressUpdate | null>(null);

  const mergeSwitchCtrlRef = useRef<AbortController | null>(null);
  const modificationSwitchCtrlRef = useRef<AbortController | null>(null);
  const continuationSwitchCtrlRef = useRef<AbortController | null>(null);
  const rowSwitchCtrlRef = useRef<AbortController | null>(null);

  const handleSelectTemplateToMerge = async (
    template: ReportTemplate | ReportTemplate[],
    explicitPatientIdx?: number | null
  ) => {
    const resolvedTargetIdx =
      explicitPatientIdx !== undefined
        ? explicitPatientIdx
        : mergeTargetPatientIndex !== null
          ? mergeTargetPatientIndex
          : hasMultiplePatients && activePatientTabIndex !== null
            ? activePatientTabIndex
            : null;
    if (hasMultiplePatients && (resolvedTargetIdx === null || resolvedTargetIdx < 0 || resolvedTargetIdx >= patientSegments.length)) {
      setIsTemplateModalOpen(false);
      setPreviewTemplateTarget(null);
      setMergeTargetPatientIndex(null);
      showNotification('Select a patient tab (or click Merge Template on a patient card) so each patient stays segregated as a separate report.');
      return;
    }
    const isScopedToPatient =
      hasMultiplePatients &&
      resolvedTargetIdx !== null &&
      resolvedTargetIdx >= 0 &&
      resolvedTargetIdx < patientSegments.length;
    const targetSeg = isScopedToPatient ? patientSegments[resolvedTargetIdx] : null;
    const patientKey = isScopedToPatient && targetSeg ? (targetSeg.id || `pt_${resolvedTargetIdx}`) : '';
    const existingPatientRaw = isScopedToPatient ? preMergeByPatientKey[patientKey] : undefined;
    const existingSingleRaw = !isScopedToPatient ? singlePreMergeFindings : null;
    const isTemplateSwap = isScopedToPatient
      ? Boolean(existingPatientRaw && existingPatientRaw.length > 0)
      : Boolean(existingSingleRaw && existingSingleRaw.length > 0);
    const priorTemplateName = isScopedToPatient
      ? (targetSeg?.templateName || null)
      : singleMergedTemplateName;

    // Always merge from the saved pre-merge raw dictation when swapping templates
    // so content from Template A never leaks into Template B.
    const rawSnapshotToStore = isScopedToPatient
      ? (existingPatientRaw && existingPatientRaw.length > 0 ? existingPatientRaw : [...(targetSeg?.findings || [])])
      : (existingSingleRaw && existingSingleRaw.length > 0 ? existingSingleRaw : [...findings]);
    const sourceFindings = rawSnapshotToStore;

    // Preserve previous assets so we can roll back on error or Undo cleanly
    const prevDocxByPatientIndex = docxByPatientIndex;
    const prevCustomDocx = customDocx || null;
    const prevCustomImages = customImages ? [...customImages] : [];
    const prevActiveTemplateImageData = new Set(activeTemplateImageDataRef.current);
    const prevPreMergeCustomDocx = preMergeCustomDocxRef.current;

    setIsTemplateModalOpen(false);
    setPreviewTemplateTarget(null);
    setMergeTargetPatientIndex(null);
    setIsMergingTemplate(true);
    setMergeFlexProgress(null);
    const switchCtrl = new AbortController();
    mergeSwitchCtrlRef.current = switchCtrl;
    setMergeRoutingState({
      requestedModel: selectedModel,
      activeModel: selectedModel,
      phase: 'attempting',
    });
    setUndoState(findings); // Save snapshot for instant undo
    undoPatientSegmentsRef.current = hasMultiplePatients ? patientSegments.map(s => ({ ...s })) : null;
    undoMetaRef.current = {
      snapshotFindings: findings,
      singleMergedTemplateName,
      singlePreMergeFindings,
      preMergeByPatientKey: { ...preMergeByPatientKey },
      docxByPatientIndex: { ...docxByPatientIndex },
      activeTemplateImageData: new Set(activeTemplateImageDataRef.current),
      restoreCustomDocx: !isScopedToPatient ? prevCustomDocx : undefined,
      restoreCustomImages: !isScopedToPatient ? prevCustomImages : undefined,
    };

    const templates = Array.isArray(template) ? template : [template];
    const bundle = await buildCombinedTemplateBundle(templates);
    const templateName = bundle.name;
    setMergingTemplateName(
      isScopedToPatient
        ? `${templateName} (${patientSegments[resolvedTargetIdx].label})`
        : templateName
    );

    const { combinedImages: combinedImgs, nextTemplateImageData, removedCount: removedPrevTemplateImgs } =
      replaceTemplateImages(customImages, activeTemplateImageDataRef.current, bundle.images);
    const shouldSyncSingleImages =
      !isScopedToPatient && onCustomImagesChange && (bundle.images.length > 0 || removedPrevTemplateImgs > 0);
    const mergeReferenceImages = isScopedToPatient ? bundle.images : combinedImgs;

    if (!isScopedToPatient && !existingSingleRaw) {
      preMergeCustomDocxRef.current = prevCustomDocx;
    }

    if (isScopedToPatient) {
      setDocxByPatientIndex(prev => ({
        ...prev,
        [resolvedTargetIdx]: bundle.docxData || null,
      }));
    } else if (onCustomDocxChange) {
      onCustomDocxChange(bundle.docxData);
    }
    if (shouldSyncSingleImages) {
      activeTemplateImageDataRef.current = nextTemplateImageData;
      onCustomImagesChange(combinedImgs);
    }
    setShowRtfEditor(true);

    try {
      const merged = await mergeDictatedFindingsWithTemplate(
        sourceFindings,
        templates,
        selectedModel,
        isScopedToPatient ? null : audioBlob,
        bundle.promptText,
        bundle.docxData,
        undefined,
        mergeReferenceImages,
        {
          onRoutingUpdate: setMergeRoutingState,
          onFlexProgress: setMergeFlexProgress,
          switchToInstantSignal: switchCtrl.signal,
          onModelResolved: ({ requestedModel, winningModel }) => {
            if (winningModel && winningModel !== requestedModel) {
              onAutoSyncModel?.(winningModel, requestedModel);
            }
          },
        }
      );
      if (merged.winningModel && merged.winningModel !== selectedModel) {
        onAutoSyncModel?.(merged.winningModel, selectedModel);
      }
      if (isScopedToPatient) {
        if (!existingPatientRaw) {
          setPreMergeByPatientKey(prev => ({
            ...prev,
            [patientKey]: rawSnapshotToStore,
          }));
        }
        const updatedSegments = patientSegments.map((seg, idx) =>
          idx === resolvedTargetIdx
            ? { ...seg, findings: merged, templateName }
            : seg
        );
        onAllFindingsUpdate(joinMultiPatientFindings(updatedSegments), updatedSegments);
        setEditingPatientIndex(resolvedTargetIdx);
        showNotification(
          isTemplateSwap
            ? `Switched ${patientSegments[resolvedTargetIdx].label} from ${priorTemplateName || 'previous template'} to ${templateName} using original dictation!`
            : `Merged ${patientSegments[resolvedTargetIdx].label} with ${templateName} — separate HTML, DOCX & RTF ready!`
        );
      } else {
        if (!existingSingleRaw) {
          setSinglePreMergeFindings(rawSnapshotToStore);
        }
        setSingleMergedTemplateName(templateName);
        onAllFindingsUpdate(merged);
        showNotification(
          isTemplateSwap
            ? `Switched from ${priorTemplateName || 'previous template'} to ${templateName} using original dictation!`
            : `Merged with ${templateName} — HTML, DOCX & RTF ready!`
        );
      }
      setShowRtfEditor(true);
    } catch (err) {
      // Roll back active template .docx & images so the previous report stays intact
      if (isScopedToPatient) {
        setDocxByPatientIndex(prevDocxByPatientIndex);
      } else {
        if (!existingSingleRaw) {
          preMergeCustomDocxRef.current = prevPreMergeCustomDocx;
        }
        onCustomDocxChange?.(prevCustomDocx);
        if (shouldSyncSingleImages) {
          activeTemplateImageDataRef.current = prevActiveTemplateImageData;
          onCustomImagesChange(prevCustomImages);
        }
      }
      undoMetaRef.current = null;
      console.error("Failed to merge dictated findings with template:", err);
      showNotification(`Merge failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      mergeSwitchCtrlRef.current = null;
      setMergeFlexProgress(null);
      setIsMergingTemplate(false);
      setMergingTemplateName(null);
      setMergeRoutingState(null);
    }
  };

  const handleRevertTemplateMerge = (explicitPatientIdx?: number | null) => {
    const isScopedToPatient =
      hasMultiplePatients &&
      explicitPatientIdx !== undefined &&
      explicitPatientIdx !== null &&
      explicitPatientIdx >= 0 &&
      explicitPatientIdx < patientSegments.length;

    if (isScopedToPatient) {
      const seg = patientSegments[explicitPatientIdx];
      const patientKey = seg.id || `pt_${explicitPatientIdx}`;
      const rawSnapshot = preMergeByPatientKey[patientKey];
      if (!rawSnapshot || rawSnapshot.length === 0) return;

      setUndoState(findings);
      undoPatientSegmentsRef.current = patientSegments.map(s => ({ ...s }));
      undoMetaRef.current = {
        snapshotFindings: findings,
        singleMergedTemplateName,
        singlePreMergeFindings,
        preMergeByPatientKey: { ...preMergeByPatientKey },
        docxByPatientIndex: { ...docxByPatientIndex },
        activeTemplateImageData: new Set(activeTemplateImageDataRef.current),
      };

      const nextDocxMap = { ...docxByPatientIndex };
      delete nextDocxMap[explicitPatientIdx];
      setDocxByPatientIndex(nextDocxMap);

      const nextPreMerge = { ...preMergeByPatientKey };
      delete nextPreMerge[patientKey];
      setPreMergeByPatientKey(nextPreMerge);

      const updatedSegments = patientSegments.map((s, idx) =>
        idx === explicitPatientIdx
          ? { ...s, findings: [...rawSnapshot], templateName: undefined }
          : s
      );
      onAllFindingsUpdate(joinMultiPatientFindings(updatedSegments), updatedSegments);
      showNotification(`Reverted ${seg.label} to original dictation!`);
      return;
    }

    if (!singlePreMergeFindings || singlePreMergeFindings.length === 0) return;
    const prevCustomDocx = customDocx || null;
    const prevCustomImages = customImages ? [...customImages] : [];
    const { combinedImages: userOnlyImages, removedCount } = replaceTemplateImages(
      customImages,
      activeTemplateImageDataRef.current,
      []
    );

    setUndoState(findings);
    undoPatientSegmentsRef.current = null;
    undoMetaRef.current = {
      snapshotFindings: findings,
      singleMergedTemplateName,
      singlePreMergeFindings,
      preMergeByPatientKey: { ...preMergeByPatientKey },
      docxByPatientIndex: { ...docxByPatientIndex },
      activeTemplateImageData: new Set(activeTemplateImageDataRef.current),
      restoreCustomDocx: prevCustomDocx,
      restoreCustomImages: prevCustomImages,
    };

    const restored = [...singlePreMergeFindings];
    setSinglePreMergeFindings(null);
    setSingleMergedTemplateName(null);
    onCustomDocxChange?.(preMergeCustomDocxRef.current);
    preMergeCustomDocxRef.current = null;
    if (onCustomImagesChange && removedCount > 0) {
      activeTemplateImageDataRef.current = new Set();
      onCustomImagesChange(userOnlyImages);
    }
    onAllFindingsUpdate(restored);
    showNotification('Reverted to original dictation!');
  };

  // State for Edit Mode
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [editingText, setEditingText] = useState<string>('');

  const [dictateEditingIndex, setDictateEditingIndex] = useState<number | null>(null);
  const [dictatingIndex, setDictatingIndex] = useState<number | null>(null);
  const [processingIndex, setProcessingIndex] = useState<number | null>(null);
  const [continuationError, setContinuationError] = useState<{ index: number; message: string } | null>(null);
  const modifyRecorder = useAudioRecorder('results_modify');
  const { startRecording: startModifyRecording, stopRecording: stopModifyRecording, error: modifyRecorderError } = modifyRecorder;
  const rowDictationRecorder = useAudioRecorder('results_row');
  const { startRecording: startRowDictationRecording, stopRecording: stopRowDictationRecording, error: rowDictationRecorderError } = rowDictationRecorder;

  // State for 'Continue Dictation' feature
  const continuationRecorder = useAudioRecorder('results_cont');
  const { 
    startRecording: startContinuingRecording, 
    stopRecording: stopContinuingRecording, 
    error: continueRecorderError,
    unsavedSession: continueUnsavedSession,
    recoverUnsavedSession: recoverContinueSession,
    discardUnsavedSession: discardContinueSession,
    getUnsavedSessionBlob: getContinueRecoveredBlob,
  } = continuationRecorder;
  const [continuationState, setContinuationState] = useState<{ status: 'idle' | 'recording' | 'processing'; error: string | null }>({ status: 'idle', error: null });
  const [mergedContinuationBlob, setMergedContinuationBlob] = useState<Blob | null>(null);
  const [isMergingAudio, setIsMergingAudio] = useState(false);
  const [isRecoveringContinue, setIsRecoveringContinue] = useState(false);

  // State for 'Dictate Report Changes' feature
  const [modificationState, setModificationState] = useState<'idle' | 'recording' | 'processing'>('idle');
  const [modificationError, setModificationError] = useState<string | null>(null);
  const modificationRecorder = useAudioRecorder('results_modification');
  const {
    startRecording: startGlobalModificationRecording,
    stopRecording: stopGlobalModificationRecording,
    pauseRecording: pauseGlobalModificationRecording,
    resumeRecording: resumeGlobalModificationRecording,
    downloadCurrentAudio: downloadModificationAudio,
    isPaused: isModificationPaused,
    recordingDuration: modificationDuration,
    unsavedSession: modifyUnsavedSession,
    recoverUnsavedSession: recoverModifySession,
    discardUnsavedSession: discardModifySession,
    getUnsavedSessionBlob: getModifyRecoveredBlob,
  } = modificationRecorder;
  const [isRecoveringModify, setIsRecoveringModify] = useState(false);

  // Stored and Retrieved Changes Audio (scoped per active report/tab so old changes never leak)
  const changesAudioScope = storageScopeKey || 'single';
  const [storedModificationBlob, setStoredModificationBlob] = useState<Blob | null>(null);
  const [storedModificationMeta, setStoredModificationMeta] = useState<{ timestamp: number; size: number; mimeType: string; name?: string } | null>(null);
  const [storedModificationAudioUrl, setStoredModificationAudioUrl] = useState<string | null>(null);
  const [hasPersistedChangesAudio, setHasPersistedChangesAudio] = useState<boolean>(() => hasStoredDictateChangesAudio(changesAudioScope));
  const [isRetrievingChangesAudio, setIsRetrievingChangesAudio] = useState(false);
  const [isApplyingStoredChanges, setIsApplyingStoredChanges] = useState(false);
  const modificationFileInputRef = useRef<HTMLInputElement>(null);

  // Staged files / pasted text for Dictate Report Changes
  const [stagedModificationFiles, setStagedModificationFiles] = useState<File[]>([]);
  const [isModificationPasteModalOpen, setIsModificationPasteModalOpen] = useState(false);
  const [modificationClipboardPastedText, setModificationClipboardPastedText] = useState('');

  const clearModificationPersistence = useCallback(async () => {
    setStagedModificationFiles([]);
    setStoredModificationBlob(null);
    setStoredModificationMeta(null);
    setHasPersistedChangesAudio(false);
    await deleteDictateChangesAudio(changesAudioScope).catch(() => {});
  }, [changesAudioScope]);

  // Synchronize object URL for stored changes audio preview and playback
  useEffect(() => {
    if (storedModificationBlob) {
      const url = URL.createObjectURL(storedModificationBlob);
      setStoredModificationAudioUrl(url);
      return () => URL.revokeObjectURL(url);
    } else {
      setStoredModificationAudioUrl(null);
    }
  }, [storedModificationBlob]);

  // Check and retrieve any previously stored dictate changes audio for this scope on mount / scope change
  useEffect(() => {
    let active = true;
    setStoredModificationBlob(null);
    setStoredModificationMeta(null);
    setStagedModificationFiles([]);
    setHasPersistedChangesAudio(hasStoredDictateChangesAudio(changesAudioScope));
    getDictateChangesAudio(changesAudioScope).then((record) => {
      if (!active) return;
      if (record && record.blob && record.blob.size > 0) {
        setHasPersistedChangesAudio(true);
        setStoredModificationBlob(record.blob);
        setStoredModificationMeta(record.meta);
      } else {
        setHasPersistedChangesAudio(false);
      }
    }).catch(err => {
      console.debug('Notice checking stored changes audio:', err);
    });
    return () => { active = false; };
  }, [changesAudioScope]);

  // State for 'Complex Impression Generation' feature
  const [isComplexGeneratorVisible, setIsComplexGeneratorVisible] = useState(false);
  const [complexInput, setComplexInput] = useState('');
  const [agenticStatus, setAgenticStatus] = useState<'idle' | 'processing' | 'error'>('idle');
  const [agenticError, setAgenticError] = useState<string | null>(null);
  const [agenticProgressText, setAgenticProgressText] = useState<string>('');
  const complexInputRecorder = useAudioRecorder('results_complex');
  const [expertNotes, setExpertNotes] = useState<string | null>(null);
  // FIX: Add state to handle transcription loading state for the complex impression mic.
  const [isTranscribingComplex, setIsTranscribingComplex] = useState(false);


  // State for selection copier
  const [selectionSnippets, setSelectionSnippets] = useState<Record<number, string>>({});
  const [copier, setCopier] = useState<{ visible: boolean; x: number; y: number; text: string } | null>(null);
  const findingsContainerRef = useRef<HTMLDivElement>(null);

  // State for Drag and Drop
  const [reorderMode, setReorderMode] = useState<boolean>(false);
  const [mergeMode, setMergeMode] = useState<boolean>(false);
  const [clickMergeSource, setClickMergeSource] = useState<number | null>(null);
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const dragItem = useRef<number | null>(null);
  const dragOverItem = useRef<number | null>(null);
  const [undoState, setUndoState] = useState<string[] | null>(null);
  const [deleteUndoCountdown, setDeleteUndoCountdown] = useState<number>(0);
  const [deleteUndoToastVisible, setDeleteUndoToastVisible] = useState<boolean>(false);
  const deleteUndoTimerRef = useRef<NodeJS.Timeout | null>(null);
  const deleteUndoIntervalRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    return () => {
      if (deleteUndoTimerRef.current) clearTimeout(deleteUndoTimerRef.current);
      if (deleteUndoIntervalRef.current) clearInterval(deleteUndoIntervalRef.current);
    };
  }, []);

  const [isMakingSelection, setIsMakingSelection] = useState<boolean>(false);

  // States for extra file(s) / image(s) / text for Update Transcript
  const [extraFiles, setExtraFiles] = useState<File[]>(initialExtraFiles || []);
  const [showExtraOptions, setShowExtraOptions] = useState<boolean>(Boolean(initialExtraFiles && initialExtraFiles.length > 0));
  const [extraTextExpanded, setExtraTextExpanded] = useState<boolean>(false);
  const extraFileInputRef = useRef<HTMLInputElement>(null);
  const extraImageInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (initialExtraFiles && initialExtraFiles.length > 0) {
      setExtraFiles(initialExtraFiles);
      setShowExtraOptions(true);
    }
  }, [initialExtraFiles]);

  const handleExtraFilesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files: File[] = Array.from(e.target.files || []);
    if (files.length > 0) {
      const imageFiles: File[] = files.filter((f: File) => f.type.startsWith('image/'));
      const otherFiles: File[] = files.filter((f: File) => !f.type.startsWith('image/'));

      if (imageFiles.length > 0) {
        imageFiles.forEach((imgFile: File) => {
          const reader = new FileReader();
          reader.onloadend = () => {
            if (reader.result) {
              const base64data = (reader.result as string).split(',')[1];
              onCustomImagesChange([...(customImages || []), { data: base64data, mimeType: imgFile.type }]);
            }
          };
          reader.readAsDataURL(imgFile);
        });
      }

      if (otherFiles.length > 0) {
        setExtraFiles(prev => [...prev, ...otherFiles]);
      }
      setShowExtraOptions(true);
    }
    if (e.target) e.target.value = '';
  };

  const handleExtraImagesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files: File[] = Array.from(e.target.files || []);
    if (files.length > 0) {
      files.forEach((imgFile: File) => {
        const reader = new FileReader();
        reader.onloadend = () => {
          if (reader.result) {
            const base64data = (reader.result as string).split(',')[1];
            onCustomImagesChange([...(customImages || []), { data: base64data, mimeType: imgFile.type }]);
          }
        };
        reader.readAsDataURL(imgFile);
      });
      setShowExtraOptions(true);
    }
    if (e.target) e.target.value = '';
  };

  const handleRemoveExtraFile = (index: number) => {
    setExtraFiles(prev => prev.filter((_, i) => i !== index));
  };

  const handleRemoveCustomImage = (index: number) => {
    onCustomImagesChange((customImages || []).filter((_, i) => i !== index));
  };

  useEffect(() => {
    // Keep viewport positioned at the top of the report findings when results display loads
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, []);

  useEffect(() => {
    const container = findingsContainerRef.current;
    if (!container) return;

    const handleMouseDown = () => {
      setIsMakingSelection(true);
    };

    const handleMouseUp = () => {
      setIsMakingSelection(false);
    };

    container.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('mouseup', handleMouseUp);

    return () => {
      if (container) {
          container.removeEventListener('mousedown', handleMouseDown);
      }
      document.removeEventListener('mouseup', handleMouseUp);
    };
  }, []);

  useEffect(() => {
    if (modifyRecorderError && dictateEditingIndex !== null) {
      setContinuationError({ index: dictateEditingIndex, message: modifyRecorderError });
      setDictateEditingIndex(null);
    }
  }, [modifyRecorderError, dictateEditingIndex]);

  useEffect(() => {
    if (rowDictationRecorderError && dictatingIndex !== null) {
      setContinuationError({ index: dictatingIndex, message: rowDictationRecorderError });
      setDictatingIndex(null);
    }
  }, [rowDictationRecorderError, dictatingIndex]);

  useEffect(() => {
    if (continueRecorderError) {
      setContinuationState({ status: 'idle', error: continueRecorderError });
    }
  }, [continueRecorderError]);

  useEffect(() => {
    if (modificationRecorder.error) {
      setModificationError(modificationRecorder.error);
      setModificationState('idle');
    }
  }, [modificationRecorder.error]);

  useEffect(() => {
    if (complexInputRecorder.error) {
        setAgenticError(complexInputRecorder.error);
    }
  }, [complexInputRecorder.error]);


  useEffect(() => {
    const handleMouseUp = (event: MouseEvent) => {
      // Small timeout to let click events fire first
      setTimeout(() => {
        const selection = window.getSelection();
        if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
          if (!multiSelectMode) setCopier(null);
          return;
        }
        
        const selectedText = selection.toString().trim();
        if (selectedText.length === 0) {
          if (!multiSelectMode) setCopier(null);
          return;
        }

        const range = selection.getRangeAt(0);
        let parentElement = range.commonAncestorContainer;
        if (parentElement.nodeType === Node.TEXT_NODE) {
          parentElement = parentElement.parentElement!;
        }
        
        const findingItem = (parentElement as HTMLElement).closest('.finding-item');
        
        if (findingItem && findingItem.contains(parentElement)) {
          const indexStr = findingItem.getAttribute('data-finding-index');
          if (indexStr) {
            const index = parseInt(indexStr, 10);

            if (multiSelectMode) {
              setSelectionSnippets(prev => ({ ...prev, [index]: selectedText }));
            } else {
              setCopier({
                visible: true,
                x: event.clientX,
                y: event.clientY,
                text: selectedText,
              });
            }
          }
        } else {
          if (!multiSelectMode) setCopier(null);
        }
      }, 10);
    };

    const container = findingsContainerRef.current;
    container?.addEventListener('mouseup', handleMouseUp as EventListener);
    
    return () => {
      container?.removeEventListener('mouseup', handleMouseUp as EventListener);
    };
  }, [multiSelectMode]);


  const showNotification = (text: string) => {
    setCopyNotification({ text, visible: true });
    setTimeout(() => setCopyNotification({ text: '', visible: false }), 2000);
  };
  
  const copyToClipboard = async (plainText: string, htmlText: string) => {
    try {
      const cleanHtmlText = sanitizeHtmlForClipboard(htmlText);
      const cleanPlainText = plainText.replace(/(?:•\s*){2,}/g, '• ');
      const htmlBlob = new Blob([cleanHtmlText], { type: 'text/html' });
      const textBlob = new Blob([cleanPlainText], { type: 'text/plain' });
      // The type definition for ClipboardItem is not standard in all environments, so we use `any`
      const clipboardItem = new (window as any).ClipboardItem({
        'text/html': htmlBlob,
        'text/plain': textBlob,
      });
      await navigator.clipboard.write([clipboardItem]);
      return true;
    } catch (err) {
      console.error('Failed to copy rich text, falling back to plain text: ', err);
      try {
        await navigator.clipboard.writeText(plainText);
        return true;
      } catch (fallbackErr) {
        console.error('Failed to copy text with fallback: ', fallbackErr);
        return false;
      }
    }
  };

  const getValidFindingIndices = useCallback((): Set<number> => {
    const valid = new Set<number>();
    findings.forEach((f, i) => {
      if (f && f.trim() !== '') {
        valid.add(i);
      }
    });
    return valid;
  }, [findings]);

  const copySelection = async (indices: Set<number>) => {
    if (indices.size === 0) {
      showNotification('Selection cleared.');
      return;
    }

    const sortedIndices = Array.from(indices).sort((a, b) => a - b);
    
    const { plain, html } = sortedIndices.reduce((acc, i) => {
      const snippet = selectionSnippets[i];
      if (snippet) {
        acc.plain.push(snippet);
        acc.html.push(`<strong>${snippet}</strong>`);
      } else {
        const finding = findings[i];
        const isBold = finding.includes('BOLD::');
        const cleanFinding = finding.replace(/BOLD::/g, '');
        const isTitle = isReportTitle(cleanFinding, i, findings);
        const displayFinding = isTitle ? sanitizeTitleText(cleanFinding) : cleanFinding;
        const isClinicalProfile = isClinicalProfileFinding(displayFinding);
        const { isStructured, isTable, title, points, tableLines } = parseStructuredFinding(displayFinding);
        const isImpression = isStructured && !isTable && title.trim().toUpperCase() === 'IMPRESSION:';
        const isItalic = !isTable && (isClinicalProfile || (!isStructured && displayFinding.startsWith('*') && displayFinding.endsWith('*')));

        if (isTitle) {
          const titleUpper = displayFinding.toUpperCase();
          acc.plain.push(titleUpper);
          acc.html.push(`<p style="text-align:center;"><strong><u>${titleUpper}</u></strong></p>`);
        } else if (isClinicalProfile) {
          const profText = formatClinicalProfileText(displayFinding);
          acc.plain.push(profText);
          acc.html.push(`<p><em>${profText}</em></p>`);
        } else if (isTable) {
          acc.plain.push(tableToPlainText(tableLines));
          acc.html.push(parseMarkdownTable(tableLines));
        } else if (isImpression) {
            const imp = formatImpressionOutput(title, points);
            acc.plain.push(imp.plain);
            acc.html.push(imp.html);
        } else if (isStructured) {
          acc.plain.push([title, ...points].join('\n'));
          const innerHtml = [
            isBold ? `<strong>${escapeHtml(title)}</strong>` : escapeHtml(title),
            ...points.map(p => isBold ? `<strong>${escapeHtml(p)}</strong>` : escapeHtml(p))
          ].join('<br>');
          acc.html.push(`<p style="font-family: 'Times New Roman', serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal;">${innerHtml}</p>`);
        } else {
          if (isItalic) {
              const italicText = cleanFinding.replace(/^\*+|\*+$/g, '').trim();
              acc.plain.push(italicText);
              acc.html.push(`<p style="font-family: 'Times New Roman', serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal;"><em>${escapeHtml(italicText)}</em></p>`);
          } else {
              const lines = cleanFinding.split('\n').filter(Boolean);
              if (lines.length > 1) {
                acc.plain.push(cleanFinding);
                const innerHtml = lines.map(l => isBold ? `<strong>${escapeHtml(l)}</strong>` : escapeHtml(l)).join('<br>');
                acc.html.push(`<p style="font-family: 'Times New Roman', serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal;">${innerHtml}</p>`);
              } else {
                acc.plain.push(cleanFinding);
                acc.html.push(isBold ? `<p style="font-family: 'Times New Roman', serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal;"><strong>${escapeHtml(cleanFinding)}</strong></p>` : `<p style="font-family: 'Times New Roman', serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal;">${escapeHtml(cleanFinding)}</p>`);
              }
          }
        }
      }
      return acc;
    }, { plain: [] as string[], html: [] as string[] });

    const EMPTY_ROW_HTML = `<p style="font-family: 'Times New Roman', serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal;"><br></p>`;
    const plainText = plain.join('\n\n');
    const htmlText = html.join(`\n${EMPTY_ROW_HTML}\n`);

    const success = await copyToClipboard(plainText, htmlText);
    const totalValid = getValidFindingIndices().size;
    const isSubset = indices.size > 0 && indices.size < totalValid;
    const deselectedCount = totalValid - indices.size;
    const notificationText = success
      ? isSubset
        ? `Copied ${indices.size} finding${indices.size > 1 ? 's' : ''} (${deselectedCount} deselected)!`
        : `Copied ${indices.size} finding${indices.size > 1 ? 's' : ''}!`
      : 'Copy failed!';
    showNotification(notificationText);
  };
  
  const handleMultiSelectToggle = (index: number) => {
    // Check if we are *entering* multi-select mode with a fresh text selection
    if (!multiSelectMode) {
      setMultiSelectMode(true);
      setCopier(null); // Hide copier when entering multi-select
      
      const selection = window.getSelection();
      const selectedText = selection?.toString().trim();
      
      if (selection && selectedText && selection.rangeCount > 0) {
        const range = selection.getRangeAt(0);
        const startNode = range.startContainer;
        const parentFindingItem = (startNode.nodeType === Node.TEXT_NODE ? startNode.parentElement : startNode as HTMLElement)?.closest('.finding-item');
        
        if (parentFindingItem) {
            const selectedIndexStr = parentFindingItem.getAttribute('data-finding-index');
            if (selectedIndexStr) {
                const selectedIndex = parseInt(selectedIndexStr, 10);
                // If the current selection is on the item we are toggling, save the snippet.
                if (selectedIndex === index) {
                    setSelectionSnippets(prev => ({ ...prev, [index]: selectedText }));
                }
            }
        }
      }
    }

    const newSelectedIndices = new Set<number>(selectedIndices);
    if (newSelectedIndices.has(index)) {
      newSelectedIndices.delete(index);
      // Remove snippet if deselecting
      setSelectionSnippets(prev => {
        const newSnippets = {...prev};
        delete newSnippets[index];
        return newSnippets;
      });
    } else {
      newSelectedIndices.add(index);
    }
    setSelectedIndices(newSelectedIndices);
    copySelection(newSelectedIndices);
  };
  
  const handleFindingClick = async (index: number) => {
    // Prevent single-copy if user is selecting text
    if (window.getSelection()?.toString().length) {
      return;
    }

    if (multiSelectMode) {
      handleMultiSelectToggle(index);
      return;
    }
    
    // Single-copy logic
    const findingToCopy = findings[index];
    const isBold = findingToCopy.includes('BOLD::');
    const cleanFinding = findingToCopy.replace(/BOLD::/g, '');
    const isTitle = isReportTitle(cleanFinding, index, findings);
    const displayFinding = isTitle ? sanitizeTitleText(cleanFinding) : cleanFinding;
    const isClinicalProfile = isClinicalProfileFinding(displayFinding);
    const { isStructured, isTable, title, points, tableLines } = parseStructuredFinding(displayFinding);
    const isImpression = isStructured && !isTable && title.trim().toUpperCase() === 'IMPRESSION:';
    const isItalic = !isTable && (isClinicalProfile || (!isStructured && displayFinding.startsWith('*') && displayFinding.endsWith('*')));

    let plainText: string;
    let htmlText: string;

    if (isTitle) {
      const titleUpper = displayFinding.toUpperCase();
      plainText = titleUpper;
      htmlText = `<p style="text-align:center;"><strong><u>${titleUpper}</u></strong></p>`;
    } else if (isClinicalProfile) {
      const profText = formatClinicalProfileText(displayFinding);
      plainText = profText;
      htmlText = `<p><em>${profText}</em></p>`;
    } else if (isTable) {
      plainText = tableToPlainText(tableLines);
      htmlText = parseMarkdownTable(tableLines);
    } else if (isImpression) {
        const imp = formatImpressionOutput(title, points);
        plainText = imp.plain;
        htmlText = imp.html;
    } else if (isStructured) {
        plainText = [title, ...points].join('\n');
        const innerHtml = [
          isBold ? `<strong>${escapeHtml(title)}</strong>` : escapeHtml(title),
          ...points.map(p => isBold ? `<strong>${escapeHtml(p)}</strong>` : escapeHtml(p))
        ].join('<br>');
        htmlText = `<p style="font-family: 'Times New Roman', serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal;">${innerHtml}</p>`;
    } else {
        if (isItalic) {
            plainText = cleanFinding.replace(/^\*+|\*+$/g, '').trim();
            htmlText = `<p style="font-family: 'Times New Roman', serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal;"><em>${escapeHtml(plainText)}</em></p>`;
        } else {
            const lines = cleanFinding.split('\n').filter(Boolean);
            if (lines.length > 1) {
              plainText = cleanFinding;
              const innerHtml = lines.map(l => isBold ? `<strong>${escapeHtml(l)}</strong>` : escapeHtml(l)).join('<br>');
              htmlText = `<p style="font-family: 'Times New Roman', serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal;">${innerHtml}</p>`;
            } else {
              plainText = cleanFinding;
              htmlText = isBold ? `<p style="font-family: 'Times New Roman', serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal;"><strong>${escapeHtml(cleanFinding)}</strong></p>` : `<p style="font-family: 'Times New Roman', serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal;">${escapeHtml(cleanFinding)}</p>`;
            }
        }
    }
    
    const success = await copyToClipboard(plainText, htmlText);
    
    if(success) {
      // Briefly highlight the copied item
      setSelectedIndices(new Set([index]));
      // Explicitly type the new Set to be Set<number> to match the state type.
      // FIX: Explicitly type new Set() as Set<number> to match state type.
      setTimeout(() => setSelectedIndices(new Set<number>()), 500);
      showNotification('Copied!');
    } else {
      showNotification('Copy failed!');
    }
  };

  const handleSelectionHandleClick = (e: React.MouseEvent, index: number) => {
    e.stopPropagation();
    handleMultiSelectToggle(index);
  };


  const handleCopyAll = async () => {
    if (!findings || findings.length === 0) return;

    const plainParts: string[] = [];
    findings.forEach((f, i) => {
      const cleanFinding = f.replace(/BOLD::/g, '');
      const isTitle = isReportTitle(cleanFinding, i, findings);
      const displayFinding = isTitle ? sanitizeTitleText(cleanFinding) : cleanFinding;
      if (isClinicalProfileFinding(displayFinding)) {
        plainParts.push(formatClinicalProfileText(displayFinding));
        return;
      }
      const { isStructured, isTable, title, points, tableLines } = parseStructuredFinding(displayFinding);
      const isImpression = isStructured && !isTable && title.trim().toUpperCase() === 'IMPRESSION:';

      if (isTable) {
        plainParts.push(tableToPlainText(tableLines));
        return;
      }
      if (isImpression) {
        const imp = formatImpressionOutput(title, points);
        plainParts.push(imp.plain);
        return;
      }
      if (isStructured) {
        plainParts.push([title, ...points].join('\n'));
        return;
      }
      if (displayFinding.startsWith('*') && displayFinding.endsWith('*')) {
        plainParts.push(displayFinding.replace(/^\*+|\*+$/g, '').trim());
        return;
      }
      plainParts.push(displayFinding);
    });

    const EMPTY_ROW_HTML = `<p style="font-family: 'Times New Roman', serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal;"><br></p>`;
    const allTextPlain = plainParts.join('\n\n');

    const allTextHtml = findings.map((f, i) => {
      const isBold = f.includes('BOLD::');
      const cleanFinding = f.replace(/BOLD::/g, '');
      const isTitle = isReportTitle(cleanFinding, i, findings);
      const displayFinding = isTitle ? sanitizeTitleText(cleanFinding) : cleanFinding;
      if (isClinicalProfileFinding(displayFinding)) {
        const profText = formatClinicalProfileText(displayFinding);
        return `<p style="font-family: 'Times New Roman', serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal;"><em>${escapeHtml(profText)}</em></p>`;
      }
      const { isStructured, isTable, title, points, tableLines } = parseStructuredFinding(displayFinding);
      const isImpression = isStructured && !isTable && title.trim().toUpperCase() === 'IMPRESSION:';
      
      if (isTitle) {
          const titleUpper = displayFinding.toUpperCase();
          return `<p style="text-align:center; font-family: 'Times New Roman', serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal;"><strong><u>${escapeHtml(titleUpper)}</u></strong></p>`;
      }
      if (isTable) {
          return parseMarkdownTable(tableLines);
      }
      if (isImpression) {
          const imp = formatImpressionOutput(title, points);
          return imp.html;
      }
      if (isStructured) {
        const innerHtml = [
          isBold ? `<strong>${escapeHtml(title)}</strong>` : escapeHtml(title),
          ...points.map(p => isBold ? `<strong>${escapeHtml(p)}</strong>` : escapeHtml(p))
        ].join('<br>');
        return `<p style="font-family: 'Times New Roman', serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal;">${innerHtml}</p>`;
      }
      if (displayFinding.startsWith('*') && displayFinding.endsWith('*')) {
        return `<p style="font-family: 'Times New Roman', serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal;"><em>${escapeHtml(displayFinding.replace(/^\*+|\*+$/g, '').trim())}</em></p>`;
      }
      const lines = displayFinding.split('\n').filter(Boolean);
      if (lines.length > 1) {
        const innerHtml = lines.map(l => isBold ? `<strong>${escapeHtml(l)}</strong>` : escapeHtml(l)).join('<br>');
        return `<p style="font-family: 'Times New Roman', serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal;">${innerHtml}</p>`;
      }
      return isBold ? `<p style="font-family: 'Times New Roman', serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal;"><strong>${escapeHtml(displayFinding)}</strong></p>` : `<p style="font-family: 'Times New Roman', serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal;">${escapeHtml(displayFinding)}</p>`;
    }).join(`\n${EMPTY_ROW_HTML}\n`);

    const success = await copyToClipboard(allTextPlain, allTextHtml);
    if (success) {
        setIsAllCopied(true);
        setTimeout(() => setIsAllCopied(false), 2000);
        const allValid = getValidFindingIndices();
        setSelectedIndices(allValid);
        setMultiSelectMode(true);
        showNotification('Copied all! Click any finding or checkbox to deselect.');
    } else {
        showNotification('Copy failed!');
    }
  };

  const handleSelectAll = async () => {
    const allValid = getValidFindingIndices();
    if (allValid.size === 0) return;
    setSelectedIndices(allValid);
    setMultiSelectMode(true);
    await copySelection(allValid);
    showNotification(`Selected & copied all ${allValid.size} findings! Click any to deselect.`);
  };

  const handleDeselectAll = () => {
    setSelectedIndices(new Set<number>());
    setSelectionSnippets({});
    showNotification('All findings deselected.');
  };

  const handleDownload = () => {
    const rawTarget = mergedContinuationBlob || audioBlob;
    if (!rawTarget) return;
    const baseName = mergedContinuationBlob
      ? (compactedAudioBlob ? 'radiology-dictation-original-merged' : 'radiology-dictation-merged')
      : (compactedAudioBlob ? 'radiology-dictation-original' : 'radiology-dictation');
    downloadOriginalAudioInput(rawTarget, baseName).catch(err => {
      console.error('Failed to download original audio:', err);
    });
  };

  const handleDownloadCompacted = () => {
    downloadCompactedAudioBlob(compactedAudioBlob, 'radiology-dictation-compacted-vad');
  };

  const handleDownloadMerged = (blobToDownload?: Blob | null) => {
    const rawTarget = blobToDownload || mergedContinuationBlob || audioBlob;
    if (!rawTarget) return;
    const baseName = compactedAudioBlob ? 'radiology-dictation-original-merged' : 'radiology-dictation-merged';
    downloadOriginalAudioInput(rawTarget, baseName).catch(err => {
      console.error('Failed to download merged audio:', err);
    });
  };
  
  const handleRecordNew = useCallback(() => {
    setExpertNotes(null);
    setStagedModificationFiles([]);
    setStoredModificationBlob(null);
    setStoredModificationMeta(null);
    setHasPersistedChangesAudio(false);
    setModificationError(null);
    setModificationState('idle');
    setContinuationError(null);
    setExtraFiles([]);
    deleteDictateChangesAudio(changesAudioScope).catch(() => {});
    onReset();
  }, [onReset, changesAudioScope]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Support Alt+N / Option+N for instant New Dictation
      if (e.altKey && (e.key === 'n' || e.key === 'N')) {
        const target = e.target as HTMLElement | null;
        if (target) {
          const tagName = target.tagName?.toUpperCase();
          if (tagName === 'INPUT' || tagName === 'TEXTAREA' || target.isContentEditable) {
            return;
          }
        }
        e.preventDefault();
        handleRecordNew();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleRecordNew]);

  const handleDownloadHTML = () => {
    if (!findings || findings.length === 0) return;
    try {
      const htmlContent = generateSingleDictationHTML(findings);
      downloadFile(htmlContent, 'radiology-report.html', 'text/html;charset=utf-8');
    } catch (err) {
      console.error('Failed to generate or download HTML:', err);
      showNotification('Failed to create HTML file.');
    }
  };

  // --- Edit Mode Handlers ---
  const handleStartEdit = (index: number) => {
    setUndoState(null);
    setEditingIndex(index);

    const findingToEdit = findings[index];
    const isBold = findingToEdit.includes('BOLD::');
    const cleanFinding = findingToEdit.replace(/BOLD::/g, '');
    
    const isClinicalProfile = isClinicalProfileFinding(cleanFinding);
    const { isStructured, title, points } = parseStructuredFinding(cleanFinding);
    const textForEditing = isClinicalProfile
      ? formatClinicalProfileText(cleanFinding)
      : isStructured
      ? [title, ...points].join('\n')
      : cleanFinding;
    
    setEditingText(textForEditing);
    setDictateEditingIndex(null);
    setDictatingIndex(null);
    setProcessingIndex(null);
    setContinuationError(null);
    setSelectedIndices(new Set<number>());
  };

  const handleCancelEdit = () => {
    setEditingIndex(null);
    setEditingText('');
  };

  const handleDeleteFinding = (indexToDelete: number) => {
    setUndoState([...findings]);
    const updatedFindings = findings.filter((_, i) => i !== indexToDelete);
    onAllFindingsUpdate(updatedFindings);
    if (editingIndex === indexToDelete) {
      setEditingIndex(null);
      setEditingText('');
    }
    // Update selectedIndices so that indices shift properly
    setSelectedIndices(prev => {
      const next = new Set<number>();
      for (const idx of prev) {
        if (idx < indexToDelete) {
          next.add(idx);
        } else if (idx > indexToDelete) {
          next.add(idx - 1);
        }
      }
      if (next.size > 0 && multiSelectMode) {
        copySelection(next);
      }
      return next;
    });
    setSelectionSnippets(prev => {
      const next: Record<number, string> = {};
      const snippets = prev as Record<string, string>;
      for (const [keyStr, val] of Object.entries(snippets)) {
        const key = Number(keyStr);
        if (key < indexToDelete) {
          next[key] = String(val);
        } else if (key > indexToDelete) {
          next[key - 1] = String(val);
        }
      }
      return next;
    });

    // 15-second undo retrieval window
    if (deleteUndoTimerRef.current) clearTimeout(deleteUndoTimerRef.current);
    if (deleteUndoIntervalRef.current) clearInterval(deleteUndoIntervalRef.current);

    setDeleteUndoCountdown(15);
    setDeleteUndoToastVisible(true);

    deleteUndoIntervalRef.current = setInterval(() => {
      setDeleteUndoCountdown(prev => {
        if (prev <= 1) {
          if (deleteUndoIntervalRef.current) clearInterval(deleteUndoIntervalRef.current);
          setDeleteUndoToastVisible(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    deleteUndoTimerRef.current = setTimeout(() => {
      setDeleteUndoToastVisible(false);
      setDeleteUndoCountdown(0);
    }, 15000);
  };

  const handleSaveEdit = () => {
    if (editingIndex !== null) {
      setUndoState(findings);
      const originalFinding = findings[editingIndex];
      const isBold = originalFinding.startsWith('BOLD::');
      const { isStructured } = parseStructuredFinding(originalFinding);

      let newText = editingText;
      if (isStructured) {
        newText = editingText.split('\n').filter(line => line.trim() !== '').join('###');
      } else if (isClinicalProfileFinding(editingText)) {
        const profText = formatClinicalProfileText(editingText);
        newText = profText;
      }
      
      if(isBold && !newText.startsWith('BOLD::') && !isClinicalProfileFinding(newText)) {
        newText = `BOLD::${newText}`;
      }
      
      onUpdateFinding(editingIndex, newText);
    }
    handleCancelEdit();
  };

  const handleStartRowDictation = async (index: number) => {
    const micCheck = checkMicRecordingAllowed(selectedModel);
    if (!micCheck.allowed) {
      setContinuationError({ index, message: micCheck.reason });
      return;
    }
    setUndoState(null);
    if (isLive) onPauseLive?.();
    setEditingIndex(null);
    setProcessingIndex(null);
    setContinuationError(null);
    setSelectedIndices(new Set<number>());
    setDictateEditingIndex(null);
    setDictatingIndex(index);
    await startRowDictationRecording();
  };

  /** Pre-filters audio inputs for Gemini only when the experimental filter is enabled. */
  const prefilterInputForGemini = async <T extends Blob | Blob[]>(input: T): Promise<T> => {
    const { filteredInput } = await filterAudioInputsForModel(input, {
      enabled: Boolean(isExperimentalAudioFilterEnabled),
    });
    return filteredInput as T;
  };

  /** Applies global report modifications after pre-filtering any audio inputs (leaving docs/images untouched). */
  const applyFilteredReportModification = async (inputs: Blob | Blob[]) => {
    setModificationFlexProgress(null);
    const switchCtrl = new AbortController();
    modificationSwitchCtrlRef.current = switchCtrl;
    setModificationRoutingState({
      requestedModel: selectedModel,
      activeModel: selectedModel,
      phase: 'attempting',
    });
    try {
      const filteredInputs = await prefilterInputForGemini(inputs);
      const newFindings = await modifyReportWithAudio(
        findings,
        filteredInputs,
        selectedModel,
        customPrompt,
        customImages,
        customDocx,
        {
          onRoutingUpdate: setModificationRoutingState,
          onFlexProgress: setModificationFlexProgress,
          switchToInstantSignal: switchCtrl.signal,
          onModelResolved: ({ requestedModel, winningModel }) => {
            if (winningModel && winningModel !== requestedModel) {
              onAutoSyncModel?.(winningModel, requestedModel);
            }
          },
          onSpokenTemplateResolved: (resolved) => {
            onCustomDocxChange?.(resolved.docxData);
            if (onCustomImagesChange && resolved.images && resolved.images.length > 0) {
              onCustomImagesChange(resolved.images);
            }
            setShowRtfEditor(true);
          },
        }
      );
      if (newFindings.winningModel && newFindings.winningModel !== selectedModel) {
        onAutoSyncModel?.(newFindings.winningModel, selectedModel);
      }
      onAllFindingsUpdate(newFindings);
    } finally {
      modificationSwitchCtrlRef.current = null;
      setModificationFlexProgress(null);
      setModificationRoutingState(null);
    }
  };

  /** Merges raw audio for Download Audio and passes raw new audio to App.tsx (which handles continuation pre-filtering). */
  const mergeAndApplyContinuationAudio = async (newRecordedBlob: Blob) => {
    setContinuationFlexProgress(null);
    const switchCtrl = new AbortController();
    continuationSwitchCtrlRef.current = switchCtrl;
    setContinuationRoutingState({
      requestedModel: selectedModel,
      activeModel: selectedModel,
      phase: 'attempting',
    });
    try {
      setIsMergingAudio(true);
      let merged: Blob;
      if (audioBlob) {
        const candidates = Array.isArray(audioBlob) ? audioBlob : [audioBlob];
        let baseAudioBlob: Blob | undefined;
        for (const candidate of candidates) {
          const classified = await classifyBlobForPrefilter(candidate);
          if (classified.isAudio) {
            baseAudioBlob = candidate;
            break;
          }
        }
        merged = baseAudioBlob ? await mergeAudioBlobs(baseAudioBlob, newRecordedBlob) : newRecordedBlob;
      } else {
        merged = newRecordedBlob;
      }
      setMergedContinuationBlob(merged);
      onAudioBlobUpdate?.(merged);
      setIsMergingAudio(false);

      // Process with Gemini continuation in background (App.tsx:handleContinueDictation handles pre-filtering once)
      setUndoState(findings);
      undoMetaRef.current = null;
      setSinglePreMergeFindings(null);
      setPreMergeByPatientKey({});
      await onContinueDictation(
        newRecordedBlob,
        merged,
        (u) => setContinuationRoutingState(u),
        (u) => setContinuationFlexProgress(u),
        switchCtrl.signal
      );
    } finally {
      continuationSwitchCtrlRef.current = null;
      setContinuationFlexProgress(null);
      setContinuationRoutingState(null);
    }
  };

  const handleStopRowDictation = async () => {
    if (dictatingIndex === null) return;

    const audioBlob = await stopRowDictationRecording();
    const currentIndex = dictatingIndex;
    setDictatingIndex(null);

    if (audioBlob && audioBlob.size > 0) {
      setProcessingIndex(currentIndex);
      setRowFlexProgress(null);
      const switchCtrl = new AbortController();
      rowSwitchCtrlRef.current = switchCtrl;
      setRowRoutingState({
        requestedModel: selectedModel,
        activeModel: selectedModel,
        phase: 'attempting',
      });
      setUndoState(findings);
      try {
        const existingText = findings[currentIndex];
        const filteredAudio = await prefilterInputForGemini(audioBlob);
        const newText = await continueAudioDictation(
          existingText,
          filteredAudio,
          customPrompt,
          selectedModel,
          {
            onRoutingUpdate: setRowRoutingState,
            onFlexProgress: setRowFlexProgress,
            switchToInstantSignal: switchCtrl.signal,
            onModelResolved: ({ requestedModel, winningModel }) => {
              if (winningModel && winningModel !== requestedModel) {
                onAutoSyncModel?.(winningModel, requestedModel);
              }
            },
          }
        );
        const separator = existingText.trim().length > 0 && !existingText.endsWith(' ') ? ' ' : '';
        const updatedText = existingText + separator + newText.trim();
        onUpdateFinding(currentIndex, updatedText);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'An unknown error occurred.';
        setContinuationError({ index: currentIndex, message });
      } finally {
        rowSwitchCtrlRef.current = null;
        setRowFlexProgress(null);
        setProcessingIndex(null);
        setRowRoutingState(null);
      }
    }
    if (isLive) onResumeLive?.();
  };

  const handleStartDictateEdit = async (index: number) => {
    const micCheck = checkMicRecordingAllowed(selectedModel);
    if (!micCheck.allowed) {
      setContinuationError({ index, message: micCheck.reason });
      return;
    }
    setUndoState(null);
    if (isLive) onPauseLive?.();
    setEditingIndex(null);
    setProcessingIndex(null);
    setContinuationError(null);
    // Explicitly type the new Set to be Set<number> to match the state type.
    // FIX: Explicitly type new Set() as Set<number> to match state type.
    setSelectedIndices(new Set<number>());
    setDictatingIndex(null);
    setDictateEditingIndex(index);
    await startModifyRecording();
  };

  const handleStopDictateEdit = async () => {
    if (dictateEditingIndex === null) return;

    const audioBlob = await stopModifyRecording();
    const currentIndex = dictateEditingIndex;
    setDictateEditingIndex(null);

    if (audioBlob && audioBlob.size > 0) {
        setProcessingIndex(currentIndex);
        setRowFlexProgress(null);
        const switchCtrl = new AbortController();
        rowSwitchCtrlRef.current = switchCtrl;
        setRowRoutingState({
          requestedModel: selectedModel,
          activeModel: selectedModel,
          phase: 'attempting',
        });
        setUndoState(findings);
        try {
            const existingText = findings[currentIndex];
            const filteredAudio = await prefilterInputForGemini(audioBlob);
            const modifiedText = await modifyFindingWithAudio(
              existingText,
              filteredAudio,
              customPrompt,
              selectedModel,
              {
                onRoutingUpdate: setRowRoutingState,
                onFlexProgress: setRowFlexProgress,
                switchToInstantSignal: switchCtrl.signal,
                onModelResolved: ({ requestedModel, winningModel }) => {
                  if (winningModel && winningModel !== requestedModel) {
                    onAutoSyncModel?.(winningModel, requestedModel);
                  }
                },
              }
            );
            onUpdateFinding(currentIndex, modifiedText);
        } catch (err) {
            const message = err instanceof Error ? err.message : 'An unknown error occurred.';
            setContinuationError({ index: currentIndex, message });
        } finally {
            rowSwitchCtrlRef.current = null;
            setRowFlexProgress(null);
            setProcessingIndex(null);
            setRowRoutingState(null);
        }
    }
    if (isLive) onResumeLive?.();
  };

  const handleStartContinue = async () => {
    const micCheck = checkMicRecordingAllowed(selectedModel);
    if (!micCheck.allowed) {
      setContinuationState({ status: 'idle', error: micCheck.reason });
      return;
    }
    setUndoState(null);
    setContinuationState({ status: 'recording', error: null });
    await startContinuingRecording();
  };

  const handleStopContinue = async () => {
    setContinuationState({ status: 'processing', error: null });
    try {
      const newRecordedBlob = await stopContinuingRecording();
      if (newRecordedBlob && newRecordedBlob.size > 0) {
        await mergeAndApplyContinuationAudio(newRecordedBlob);
        setContinuationState({ status: 'idle', error: null });
      } else {
        setContinuationState({ status: 'idle', error: null });
      }
    } catch (err) {
      setIsMergingAudio(false);
      const message = err instanceof Error ? err.message : 'An unknown error occurred.';
      setContinuationState({ status: 'idle', error: message });
    }
  };
  
  const handleCopyFromCopier = async (text: string) => {
    const success = await copyToClipboard(text, `<strong>${text}</strong>`);
    showNotification(success ? 'Copied selection!' : 'Copy failed!');
    setCopier(null);
  };

  const handleStartModification = async () => {
    const micCheck = checkMicRecordingAllowed(selectedModel);
    if (!micCheck.allowed) {
      setModificationError(micCheck.reason);
      return;
    }
    setUndoState(null);
    if (isLive) onPauseLive?.();
    setModificationError(null);
    try {
      await startGlobalModificationRecording();
      setModificationState('recording');
    } catch (err) {
      console.warn("Failed to start modification recording:", err);
      setModificationState('idle');
    }
  };

  const handleStopModification = async () => {
    try {
      const audioBlob = await stopGlobalModificationRecording();
      if (audioBlob && audioBlob.size > 0) {
        // Persist temporarily under current scope in case network apply fails, then auto-clear on success
        await saveDictateChangesAudio(audioBlob, 'Voice Changes Dictation', changesAudioScope);
        setStoredModificationBlob(audioBlob);
        setStoredModificationMeta({
          timestamp: Date.now(),
          size: audioBlob.size,
          mimeType: audioBlob.type || 'audio/webm',
          name: 'Voice Changes Dictation'
        });
        setHasPersistedChangesAudio(true);

        const allItems: Blob[] = [audioBlob, ...stagedModificationFiles];

        setModificationState('processing');
        try {
          setUndoState(findings);
          await applyFilteredReportModification(allItems.length === 1 ? allItems[0] : allItems);
          await clearModificationPersistence();
          showNotification('Changes applied to report!');
        } catch (err) {
          const message = err instanceof Error ? err.message : 'An unknown error occurred.';
          setModificationError(message);
        } finally {
          setModificationState('idle');
        }
      } else {
        setModificationState('idle');
      }
    } catch (err) {
      console.warn('Error stopping modification recording:', err);
      setModificationState('idle');
    }
    if (isLive) onResumeLive?.();
  };

  const handleRetrieveStoredChangesAudio = async () => {
    setIsRetrievingChangesAudio(true);
    setModificationError(null);
    try {
      const record = await getDictateChangesAudio(changesAudioScope);
      if (record && record.blob && record.blob.size > 0) {
        setStoredModificationBlob(record.blob);
        setStoredModificationMeta(record.meta);
        setHasPersistedChangesAudio(true);
        showNotification('Retrieved stored dictation changes audio from browser!');
      } else {
        setHasPersistedChangesAudio(false);
        showNotification('No stored changes audio found in database.');
      }
    } catch (err) {
      console.error('Failed to retrieve stored changes audio:', err);
      setModificationError('Failed to retrieve stored audio.');
    } finally {
      setIsRetrievingChangesAudio(false);
    }
  };

  const handleSaveCurrentChangesAudio = async () => {
    if (!storedModificationBlob) return;
    try {
      await saveDictateChangesAudio(storedModificationBlob, storedModificationMeta?.name || 'Voice Changes Dictation', changesAudioScope);
      setHasPersistedChangesAudio(true);
      showNotification('Audio saved safely on this browser/device!');
    } catch (err) {
      console.error('Failed to store changes audio:', err);
      showNotification('Failed to store audio in browser.');
    }
  };

  const handleDiscardStoredChangesAudio = async () => {
    try {
      await clearModificationPersistence();
      showNotification('Stored changes audio deleted from browser.');
    } catch (err) {
      console.error('Failed to delete stored changes audio:', err);
    }
  };

  const handleApplyStoredChangesAudio = async () => {
    const allItems: Blob[] = [];
    if (storedModificationBlob && storedModificationBlob.size > 0) {
      allItems.push(storedModificationBlob);
    }
    allItems.push(...stagedModificationFiles);

    if (allItems.length === 0) return;
    setIsApplyingStoredChanges(true);
    setModificationError(null);
    try {
      setUndoState(findings);
      await applyFilteredReportModification(allItems.length === 1 ? allItems[0] : allItems);
      await clearModificationPersistence();
      showNotification('Changes applied using stored audio/files!');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'An unknown error occurred.';
      setModificationError(message);
    } finally {
      setIsApplyingStoredChanges(false);
    }
  };

  const handleDownloadChangesAudio = () => {
    if (!storedModificationBlob) return;
    triggerAudioDownload(storedModificationBlob, `dictate-changes-${new Date().toISOString().slice(0, 10)}`);
  };

  const handleUploadChangesFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files: File[] = Array.from(e.target.files || []);
    if (files.length > 0) {
      setStagedModificationFiles(prev => [...prev, ...files]);
      showNotification(`Added ${files.length} file(s) for report changes`);
    }
    if (e.target) e.target.value = '';
  };

  const handleApplyStagedModification = async () => {
    // Only apply staged files — never auto-prepend stale recorded voice changes audio
    const allItems: Blob[] = [...stagedModificationFiles];

    if (allItems.length === 0) return;

    setModificationState('processing');
    setModificationError(null);
    try {
      setUndoState(findings);
      await applyFilteredReportModification(allItems.length === 1 ? allItems[0] : allItems);
      await clearModificationPersistence();
      showNotification('Changes applied to report!');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'An unknown error occurred.';
      setModificationError(message);
    } finally {
      setModificationState('idle');
    }
  };

  const handleDownloadRecoveredContinue = async () => {
    setIsRecoveringContinue(true);
    try {
      const recoveredBlob = await getContinueRecoveredBlob();
      if (recoveredBlob) {
        triggerAudioDownload(recoveredBlob, 'recovered-continuation-audio');
      }
    } catch (err) {
      console.error('Failed to download recovered continuation:', err);
    } finally {
      setIsRecoveringContinue(false);
    }
  };

  const handleRestoreAndAppendContinue = async () => {
    setIsRecoveringContinue(true);
    try {
      const newRecordedBlob = await recoverContinueSession();
      if (newRecordedBlob && newRecordedBlob.size > 0) {
        await mergeAndApplyContinuationAudio(newRecordedBlob);
      }
    } catch (err) {
      setIsMergingAudio(false);
      console.error('Failed to restore and append continuation:', err);
    } finally {
      setIsRecoveringContinue(false);
    }
  };

  const handleDiscardContinue = async () => {
    stopRepeatingInterruptedAlert();
    await discardContinueSession();
  };

  const handleDownloadRecoveredModify = async () => {
    setIsRecoveringModify(true);
    try {
      const recoveredBlob = await getModifyRecoveredBlob();
      if (recoveredBlob) {
        triggerAudioDownload(recoveredBlob, 'recovered-dictate-changes-audio');
      }
    } catch (err) {
      console.error('Failed to download recovered modification audio:', err);
    } finally {
      setIsRecoveringModify(false);
    }
  };

  const handleRestoreAndApplyModify = async () => {
    setIsRecoveringModify(true);
    try {
      const recoveredBlob = await recoverModifySession();
      if (recoveredBlob && recoveredBlob.size > 0) {
        await saveDictateChangesAudio(recoveredBlob, 'Recovered Voice Changes', changesAudioScope);
        setStoredModificationBlob(recoveredBlob);
        setStoredModificationMeta({
          timestamp: Date.now(),
          size: recoveredBlob.size,
          mimeType: recoveredBlob.type || 'audio/webm',
          name: 'Recovered Voice Changes'
        });
        setHasPersistedChangesAudio(true);

        setModificationState('processing');
        setUndoState(findings);
        await applyFilteredReportModification(recoveredBlob);
        await clearModificationPersistence();
        setModificationState('idle');
        showNotification('Restored and applied voice changes!');
      }
    } catch (err) {
      console.error('Failed to restore and apply modification:', err);
      setModificationError(err instanceof Error ? err.message : 'Failed to apply changes.');
      setModificationState('idle');
    } finally {
      setIsRecoveringModify(false);
    }
  };

  const handleDiscardModify = async () => {
    stopRepeatingInterruptedAlert();
    await discardModifySession();
  };

  // --- Complex Impression Handlers ---
    const handleComplexMicClick = async () => {
        setAgenticError(null);
        if (complexInputRecorder.isRecording) {
            setIsTranscribingComplex(true);
            try {
                const audioBlob = await complexInputRecorder.stopRecording();
                if (audioBlob && audioBlob.size > 0) {
                    const transcript = await transcribeAudioForPrompt(audioBlob, selectedModel);
                    setComplexInput(prev => prev ? `${prev} ${transcript}` : transcript);
                }
            } catch (err) {
                const message = err instanceof Error ? err.message : 'An unknown error occurred during transcription.';
                setAgenticError(message);
            } finally {
                setIsTranscribingComplex(false);
            }
        } else {
            const micCheck = checkMicRecordingAllowed(selectedModel);
            if (!micCheck.allowed) {
                setAgenticError(micCheck.reason);
                return;
            }
            try {
                await complexInputRecorder.startRecording();
            } catch (err) {
                const message = err instanceof Error ? err.message : 'Failed to access microphone.';
                setAgenticError(message);
            }
        }
    };

    const handleGenerateComplexImpression = async () => {
        setAgenticStatus('processing');
        setAgenticError(null);
        setAgenticProgressText('Starting complex impression workflow...');
        setAgenticRoutingState({
            requestedModel: 'gemini-3.8-flash',
            activeModel: 'gemini-3.8-flash',
            phase: 'attempting',
        });
        setExpertNotes(null); // Clear previous notes
        try {
            setUndoState(findings);
            const result = await runComplexImpressionGeneration(
                findings, 
                complexInput,
                (statusText) => setAgenticProgressText(statusText),
                { onRoutingUpdate: setAgenticRoutingState }
            );
            onAllFindingsUpdate(result.findings);
            setExpertNotes(result.expertNotes); // Set new notes
            setIsComplexGeneratorVisible(false);
            setComplexInput('');
            setAgenticStatus('idle');
            setAgenticProgressText('');
        } catch (err) {
            const message = err instanceof Error ? err.message : 'An unknown error occurred.';
            setAgenticError(`Failed to generate impression: ${message}`);
            setAgenticStatus('error');
            setAgenticProgressText('');
        } finally {
            setAgenticRoutingState(null);
        }
    };

    const handleDownloadExpertNotes = async () => {
        if (!expertNotes) return;
        try {
            const docxBlob = await generateDocxFromMarkdown(expertNotes, 'Expert Notes');
            downloadFile(
                docxBlob,
                'expert-notes.docx',
                'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
            );
        } catch (err) {
            console.error('Failed to generate authentic docx notes:', err);
            showNotification('Failed to generate Word document.');
        }
    };

  // --- Drag and Drop Handlers ---
  const handleToggleReorderMode = () => {
    setUndoState(null);
    setReorderMode(prev => !prev);
    setMergeMode(false);
    setClickMergeSource(null);
  };
  const handleToggleMergeMode = () => {
    setUndoState(null);
    setClickMergeSource(null);
    setDragOverIndex(null);
    setDraggedIndex(null);
    dragItem.current = null;
    setMergeMode(prev => !prev);
    setReorderMode(false);
  };

  // Reorder Drag Handlers
  const handleReorderDragStart = (e: React.DragEvent | undefined, index: number) => {
    dragItem.current = index;
    setDraggedIndex(index);
    if (e && e.dataTransfer) {
      try {
        e.dataTransfer.setData("text/plain", index.toString());
        e.dataTransfer.effectAllowed = "move";
      } catch (_) {}
    }
  };

  const handleReorderDragEnd = () => {
    if (dragItem.current !== null && dragOverItem.current !== null && dragItem.current !== dragOverItem.current) {
        setUndoState(findings);
        let newFindings = [...findings];
        const draggedItemContent = newFindings.splice(dragItem.current, 1)[0];
        newFindings.splice(dragOverItem.current, 0, draggedItemContent);
        onAllFindingsUpdate(newFindings);
    }
    dragItem.current = null;
    dragOverItem.current = null;
    setDraggedIndex(null);
  };

  // Touch Drag Support for Mobile & Tablets
  const touchDragRef = useRef<{
    sourceIndex: number;
    startX: number;
    startY: number;
    isDragging: boolean;
  } | null>(null);

  const handleRowTouchStart = (e: React.TouchEvent, index: number) => {
    if (!reorderMode && !mergeMode) return;
    const touch = e.touches[0];
    touchDragRef.current = {
      sourceIndex: index,
      startX: touch.clientX,
      startY: touch.clientY,
      isDragging: false,
    };
  };

  const handleRowTouchMove = (e: React.TouchEvent) => {
    if (!reorderMode && !mergeMode) return;
    if (!touchDragRef.current) return;
    const touch = e.touches[0];
    const deltaX = Math.abs(touch.clientX - touchDragRef.current.startX);
    const deltaY = Math.abs(touch.clientY - touchDragRef.current.startY);

    // If moved more than 6px, initiate touch drag
    if (!touchDragRef.current.isDragging && (deltaX > 6 || deltaY > 6)) {
      touchDragRef.current.isDragging = true;
      const src = touchDragRef.current.sourceIndex;
      if (reorderMode) {
        dragItem.current = src;
        setDraggedIndex(src);
      } else if (mergeMode) {
        dragItem.current = src;
        setDraggedIndex(src);
      }
    }

    if (touchDragRef.current.isDragging) {
      if (e.cancelable) {
        e.preventDefault();
      }
      const el = document.elementFromPoint(touch.clientX, touch.clientY);
      const targetItem = el?.closest('.finding-item');
      if (targetItem) {
        const targetIdxStr = targetItem.getAttribute('data-finding-index');
        if (targetIdxStr !== null) {
          const targetIdx = parseInt(targetIdxStr, 10);
          if (!isNaN(targetIdx)) {
            if (reorderMode) {
              dragOverItem.current = targetIdx;
            } else if (mergeMode) {
              setDragOverIndex(targetIdx);
            }
          }
        }
      }
    }
  };

  const handleRowTouchEnd = () => {
    if (!reorderMode && !mergeMode) return;
    const state = touchDragRef.current;
    touchDragRef.current = null;
    if (!state) return;

    if (state.isDragging) {
      if (reorderMode) {
        handleReorderDragEnd();
      } else if (mergeMode) {
        if (dragOverIndex !== null && state.sourceIndex !== dragOverIndex) {
          executeMerge(state.sourceIndex, dragOverIndex);
        } else {
          setDraggedIndex(null);
          setDragOverIndex(null);
          dragItem.current = null;
        }
      }
    } else {
      // Tap without dragging in mergeMode: tap-to-merge
      if (mergeMode) {
        handleMergeItemClick(state.sourceIndex);
      }
    }
  };

  // Execute Merge safely between sourceIndex and targetIndex
  const executeMerge = (sourceIndex: number, targetIndex: number) => {
    if (
      typeof sourceIndex !== 'number' ||
      typeof targetIndex !== 'number' ||
      isNaN(sourceIndex) ||
      isNaN(targetIndex) ||
      sourceIndex === targetIndex ||
      sourceIndex < 0 ||
      sourceIndex >= findings.length ||
      targetIndex < 0 ||
      targetIndex >= findings.length
    ) {
      setDragOverIndex(null);
      setDraggedIndex(null);
      setClickMergeSource(null);
      return;
    }

    const sourceFinding = findings[sourceIndex];
    const targetFinding = findings[targetIndex];

    if (sourceFinding === undefined || targetFinding === undefined || typeof sourceFinding !== 'string' || typeof targetFinding !== 'string') {
      setDragOverIndex(null);
      setDraggedIndex(null);
      setClickMergeSource(null);
      return;
    }

    // Store pre-merge state for undo
    setUndoState(findings);

    const mergedText = `${targetFinding.trim()} ${sourceFinding.trim()}`.trim();

    const newFindings = findings
      .map((finding, index) => (index === targetIndex ? mergedText : finding))
      .filter((_, index) => index !== sourceIndex);

    onAllFindingsUpdate(newFindings);

    setDragOverIndex(null);
    setDraggedIndex(null);
    setClickMergeSource(null);
  };

  // Merge Drag Handlers
  const handleMergeDragStart = (e: React.DragEvent, index: number) => {
    dragItem.current = index;
    setDraggedIndex(index);
    try {
      e.dataTransfer.setData("text/plain", index.toString());
      e.dataTransfer.setData("sourceIndex", index.toString());
      e.dataTransfer.effectAllowed = "copyMove";
    } catch {
      // Ignore dataTransfer errors in sandboxed iframes
    }
  };

  const handleMergeDrop = (e: React.DragEvent, targetIndex: number) => {
    e.preventDefault();
    let sourceIndex: number | null = null;

    // Prioritize in-memory dragItem ref (immune to iframe / browser dataTransfer stripping)
    if (dragItem.current !== null && !isNaN(dragItem.current)) {
      sourceIndex = dragItem.current;
    } else if (draggedIndex !== null && !isNaN(draggedIndex)) {
      sourceIndex = draggedIndex;
    } else {
      try {
        const textData = e.dataTransfer.getData("text/plain") || e.dataTransfer.getData("sourceIndex");
        if (textData && textData.trim() !== "") {
          const parsed = parseInt(textData.trim(), 10);
          if (!isNaN(parsed)) {
            sourceIndex = parsed;
          }
        }
      } catch {
        // Ignore dataTransfer errors
      }
    }

    if (sourceIndex !== null) {
      executeMerge(sourceIndex, targetIndex);
    }

    dragItem.current = null;
    setDragOverIndex(null);
    setDraggedIndex(null);
    setClickMergeSource(null);
  };

  const handleMergeItemClick = (index: number) => {
    if (clickMergeSource === null) {
      setClickMergeSource(index);
    } else if (clickMergeSource === index) {
      // Clicking same item deselects it
      setClickMergeSource(null);
    } else {
      // Merge selected source item into this target item
      executeMerge(clickMergeSource, index);
    }
  };
  
  const handleUndo = () => {
    if (undoState) {
      if (deleteUndoTimerRef.current) clearTimeout(deleteUndoTimerRef.current);
      if (deleteUndoIntervalRef.current) clearInterval(deleteUndoIntervalRef.current);
      setDeleteUndoCountdown(0);
      setDeleteUndoToastVisible(false);
      const meta = undoMetaRef.current && undoMetaRef.current.snapshotFindings === undoState
        ? undoMetaRef.current
        : null;
      if (meta) {
        setSingleMergedTemplateName(meta.singleMergedTemplateName);
        setSinglePreMergeFindings(meta.singlePreMergeFindings);
        setPreMergeByPatientKey(meta.preMergeByPatientKey);
        setDocxByPatientIndex(meta.docxByPatientIndex);
        activeTemplateImageDataRef.current = new Set(meta.activeTemplateImageData);
        if (meta.restoreCustomDocx !== undefined) {
          onCustomDocxChange?.(meta.restoreCustomDocx);
        }
        if (meta.restoreCustomImages !== undefined) {
          onCustomImagesChange?.(meta.restoreCustomImages);
        }
        if (!meta.singlePreMergeFindings) {
          preMergeCustomDocxRef.current = null;
        }
      }
      undoMetaRef.current = null;
      if (undoPatientSegmentsRef.current) {
        onAllFindingsUpdate(undoState, undoPatientSegmentsRef.current);
        undoPatientSegmentsRef.current = null;
      } else {
        onAllFindingsUpdate(undoState);
      }
      setUndoState(null); // Can only undo once.
      showNotification('Finding restored!');
    }
  };

  const ErrorLegend = () => (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-400 mb-4 p-2 rounded-md bg-slate-100 dark:bg-slate-700/50">
      <strong>Error Key:</strong>
      <div className="flex items-center gap-1.5">
        <div className="w-3 h-3 rounded-full bg-yellow-500"></div>
        <span>Potential Error</span>
      </div>
      <div className="flex items-center gap-1.5">
        <div className="w-3 h-3 rounded-full bg-sky-500"></div>
        <span>Clarification</span>
      </div>
    </div>
  );


  return (
    <div className="p-2 sm:p-4">
      <TemplateSelectionModal 
        isOpen={isTemplateModalOpen}
        onClose={() => {
          setIsTemplateModalOpen(false);
          setPreviewTemplateTarget(null);
          setMergeTargetPatientIndex(null);
        }}
        templates={REPORT_TEMPLATES}
        onSelectTemplate={(t) => handleSelectTemplateToMerge(t)}
        onSelectTemplates={(ts) => handleSelectTemplateToMerge(ts)}
        currentPrompt={customDocx?.templatePrompt || customPrompt}
        initialPreviewTemplate={previewTemplateTarget}
        suggestedTemplates={
          hasMultiplePatients && mergeTargetPatientIndex !== null
            ? (suggestionsByPatientIndex[mergeTargetPatientIndex] || [])
            : templateSuggestions
        }
      />
      {copier && copier.visible && (
        <SelectionCopier 
          x={copier.x}
          y={copier.y}
          textToCopy={copier.text}
          onCopy={handleCopyFromCopier}
          onClose={() => setCopier(null)}
        />
      )}
      {copyNotification.visible && (
        <div className="fixed bottom-20 right-5 bg-slate-800 text-white text-sm font-bold py-2 px-4 rounded-lg shadow-lg z-50 transition-all duration-300 ease-in-out" role="alert">
          {copyNotification.text}
        </div>
      )}

      {deleteUndoToastVisible && deleteUndoCountdown > 0 && (
        <div 
          className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 bg-slate-900/95 text-white text-sm font-medium py-2.5 px-5 rounded-full shadow-2xl flex items-center gap-3 border border-slate-700 transition-all duration-300 ease-in-out backdrop-blur-sm"
          role="alert"
        >
          <span>Finding deleted.</span>
          <button
            onClick={handleUndo}
            className="bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold px-3 py-1 rounded-full text-xs shadow transition-colors flex items-center gap-1 cursor-pointer"
          >
            Undo ({deleteUndoCountdown}s)
          </button>
        </div>
      )}

      <BillingMicGuardBanner
        selectedModel={selectedModel}
        onSelectModel={onModelChange}
        onOpenApiKeyModal={onOpenApiKeyModal}
        onOpenHelpGuide={onOpenHelpGuide}
        isExperimentalAudioFilterEnabled={isExperimentalAudioFilterEnabled}
        isLiveMode={Boolean(isLive)}
        compact={true}
        className="mb-3"
      />

      {isMergingTemplate && (
        <div className="mb-4 p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-700/80 flex items-center gap-3 animate-fade-in shadow-xs" role="status">
          <Spinner className="w-5 h-5 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-emerald-900 dark:text-emerald-200">
              {mergeRoutingState?.fromModel && mergeRoutingState.fromModel !== mergeRoutingState.activeModel
                ? `Switched to ${getModelDisplayLabel(mergeRoutingState.activeModel)} — merging ${mergingTemplateName || 'template'}...`
                : `Merging dictated findings with ${mergingTemplateName || 'template'} (${getModelDisplayLabel(mergeRoutingState?.activeModel || selectedModel)})...`}
            </p>
            {mergeRoutingState?.fromModel && mergeRoutingState.fromModel !== mergeRoutingState.activeModel && (
              <p className="text-xs font-semibold text-amber-700 dark:text-amber-300 mt-0.5">
                {getModelDisplayLabel(mergeRoutingState.fromModel)} → {getModelDisplayLabel(mergeRoutingState.activeModel)}
              </p>
            )}
            <p className="text-xs text-emerald-700 dark:text-emerald-400 mt-0.5">
              Preserving normal template findings, updating dictated findings with bold formatting, and synthesizing impression.
            </p>
            <FlexProgressBanner
              flexProgress={mergeFlexProgress}
              onSwitchToInstant={() => mergeSwitchCtrlRef.current?.abort()}
              compact={true}
              className="mt-2"
            />
          </div>
        </div>
      )}

      {isLive && (
        <div className="mb-6 p-4 bg-slate-900 text-white rounded-xl shadow-lg border border-slate-700 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3">
                <div className="relative flex items-center justify-center">
                    <div className={`w-3.5 h-3.5 rounded-full ${isPausedLive ? 'bg-amber-400' : 'bg-emerald-400 animate-ping'} absolute`}></div>
                    <div className={`w-3.5 h-3.5 rounded-full ${isPausedLive ? 'bg-amber-500' : 'bg-emerald-500'} relative`}></div>
                </div>
                <div>
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs uppercase tracking-wider font-semibold text-emerald-400">
                            {isPausedLive ? 'Session Paused' : 'Live Dictation Active'}
                        </span>
                        <span className="text-xs bg-emerald-950/80 border border-emerald-700/60 px-2 py-0.5 rounded font-mono text-emerald-300">
                            {getModelDisplayLabel(selectedModel)}
                        </span>
                        {liveRoutingNotice && liveRoutingNotice.fromModel !== liveRoutingNotice.toModel && (
                            <span className="text-[11px] bg-amber-950/80 border border-amber-700/70 px-2 py-0.5 rounded font-semibold text-amber-200">
                                Switched: {getModelDisplayLabel(liveRoutingNotice.fromModel)} → {getModelDisplayLabel(liveRoutingNotice.toModel)}
                            </span>
                        )}
                    </div>
                    <p className="font-medium text-sm text-slate-200 mt-0.5">
                        {liveError ? formatLiveMessageForUser(liveError) : liveStatus ? formatLiveMessageForUser(liveStatus) : 'Listening for speech & medical voice commands...'}
                    </p>
                </div>
            </div>

            {/* Real-time Audio Level Visualizer */}
            <div className="flex items-center gap-1.5 px-3 py-1.5 bg-slate-800/80 rounded-lg border border-slate-700">
                <span className="text-xs text-slate-400 font-mono mr-1">Mic</span>
                {[0.4, 0.8, 1.2, 0.6, 1.0, 0.5, 0.9, 0.7].map((factor, idx) => {
                    const barHeight = isPausedLive ? 4 : Math.max(4, Math.min(24, Math.round((audioLevel * factor * 0.28) + 4)));
                    return (
                        <div
                            key={idx}
                            style={{ height: `${barHeight}px` }}
                            className={`w-1 rounded-full transition-all duration-75 ${
                                audioLevel > 15 ? 'bg-emerald-400' : 'bg-slate-600'
                            }`}
                        />
                    );
                })}
            </div>
        </div>
      )}

      <div className="flex flex-wrap justify-between items-center gap-3 mb-4">
        <div className="flex items-center gap-3">
            <h2 className="text-2xl font-bold text-slate-800 dark:text-slate-100">Corrected Findings</h2>
            {errorCheckStatus === 'checking' && (
                <div className="flex items-center gap-1.5 text-sm text-slate-500 dark:text-slate-400">
                    <Spinner className="w-4 h-4" />
                    <span>Checking for errors...</span>
                </div>
            )}
        </div>
      </div>

      {errorCheckStatus === 'complete' && identifiedErrors.length > 0 && <ErrorLegend />}

      {!isLive && audioBlob && (
        <div className="bg-slate-100 dark:bg-slate-900/50 p-3 sm:p-3.5 rounded-xl mb-4 shadow-sm border border-slate-200/80 dark:border-slate-800">
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 w-full sm:w-auto min-w-0">
              <label htmlFor="model-select-reprocess" className="text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap">Process again with:</label>
              <select 
                  id="model-select-reprocess"
                  value={selectedModel}
                  onChange={(e) => {
                    const chosen = e.target.value;
                    clearModelTemporarilyUnavailable(chosen);
                    onModelChange(chosen);
                  }}
                  className="bg-white border border-slate-300 text-slate-900 text-sm rounded-lg focus:ring-blue-500 focus:border-blue-500 block p-2 w-full min-w-0 max-w-full sm:w-auto dark:bg-slate-700 dark:border-slate-600 dark:text-white"
                  aria-label="Select AI model for reprocessing"
              >
                  <TieredModelOptgroups />
              </select>
            </div>

            <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto sm:justify-end">
              <button
                type="button"
                onClick={() => setShowExtraOptions(prev => !prev)}
                className={`flex items-center justify-center gap-1.5 px-3 py-2.5 sm:py-2 rounded-lg text-xs font-semibold transition-all border min-h-[40px] sm:min-h-0 touch-manipulation ${
                  showExtraOptions || extraFiles.length > 0 || (customImages && customImages.length > 0)
                    ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-400 dark:border-blue-700 text-blue-700 dark:text-blue-300'
                    : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
                title="Add extra files, images, or instructions to update the transcript"
              >
                <span>📎</span>
                <span>Add File(s) / Image(s) / Text</span>
                {(extraFiles.length > 0 || (customImages && customImages.length > 0) || customPrompt.trim().length > 0) && (
                  <span className="ml-1 px-1.5 py-0.2 rounded-full text-[10px] bg-blue-600 text-white font-bold">
                    {extraFiles.length + (customImages?.length || 0) + (customPrompt.trim().length > 0 ? 1 : 0)}
                  </span>
                )}
              </button>

              {(() => {
                const activePt = hasMultiplePatients && activePatientTabIndex !== null ? patientSegments[activePatientTabIndex] : null;
                const isAlreadyMerged = activePt ? Boolean(activePt.templateName) : Boolean(!hasMultiplePatients && singleMergedTemplateName);
                const canRevert = activePt
                  ? Boolean(activePt.templateName && preMergeByPatientKey[activePt.id || `pt_${activePatientTabIndex}`])
                  : Boolean(!hasMultiplePatients && singlePreMergeFindings);
                return (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        if (hasMultiplePatients && activePatientTabIndex === null) {
                          showNotification('Pick a patient tab (e.g. Patient 1 / Patient 2) or click Merge Template on a patient card below.');
                          return;
                        }
                        setMergeTargetPatientIndex(hasMultiplePatients ? activePatientTabIndex : null);
                        setPreviewTemplateTarget(null);
                        setIsTemplateModalOpen(true);
                      }}
                      disabled={isMergingTemplate}
                      className={`flex items-center justify-center gap-1.5 text-white font-bold py-2.5 sm:py-2 px-3.5 rounded-lg focus:outline-none focus:ring-2 focus:ring-opacity-50 transition-colors w-full sm:w-auto flex-shrink-0 disabled:opacity-50 shadow-xs min-h-[42px] sm:min-h-0 touch-manipulation ${
                        isAlreadyMerged
                          ? 'bg-amber-600 hover:bg-amber-700 focus:ring-amber-500'
                          : 'bg-emerald-600 hover:bg-emerald-700 focus:ring-emerald-500'
                      }`}
                      title={
                        isAlreadyMerged
                          ? 'Re-merge your original dictation with a different template (zero carryover from the previous template)'
                          : 'Select a normal report template and merge with the current dictation findings'
                      }
                    >
                      <SparklesIcon className="w-3.5 h-3.5 text-yellow-300" />
                      <span>
                        {activePt
                          ? `${activePt.templateName ? 'Change' : 'Merge'} ${activePt.label}`
                          : isAlreadyMerged
                            ? 'Change Template'
                            : 'Merge with Template'}
                      </span>
                    </button>
                    {canRevert && (
                      <button
                        type="button"
                        onClick={() => handleRevertTemplateMerge(activePt ? activePatientTabIndex : null)}
                        disabled={isMergingTemplate}
                        className="flex items-center justify-center gap-1 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 font-semibold py-2.5 sm:py-2 px-3 rounded-lg transition-colors w-full sm:w-auto flex-shrink-0 disabled:opacity-50 min-h-[40px] sm:min-h-0 touch-manipulation text-xs"
                        title="Restore original dictation before template merge"
                      >
                        ↺ Revert Raw
                      </button>
                    )}
                  </>
                );
              })()}

              <button
                onClick={() => {
                  setExpertNotes(null);
                  setUndoState(findings);
                  undoMetaRef.current = null;
                  clearTemplateMergeSnapshots();
                  onReprocess(extraFiles.length > 0 ? extraFiles : undefined);
                  setExtraFiles([]);
                }}
                className="bg-blue-600 text-white font-bold py-2.5 sm:py-2 px-4 rounded-lg hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-opacity-50 transition-colors w-full sm:w-auto flex-shrink-0 min-h-[42px] sm:min-h-0 touch-manipulation"
              >
                Update Transcript
              </button>
            </div>
          </div>

          {/* Smart Ranked Template Suggester (`gemini-decision-2`, preview first before merging — never auto-overwrites) */}
          {!isLive && (!hasMultiplePatients ? !isTemplateMergeMode : (activePatientTabIndex !== null && !patientSegments[activePatientTabIndex]?.templateName)) && !isMergingTemplate && (hasMultiplePatients && activePatientTabIndex !== null ? dismissedPatientKeys[activePatientTabIndex] !== patientSuggestionKeys[activePatientTabIndex] : dismissedSuggestionKey !== suggestionKey) && (isSuggestingTemplates || templateSuggestions.length > 0 || templateSuggestionScope === 'custom_only') && (
            <div className="mt-2.5 px-2.5 py-2.5 rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <span className="font-bold text-emerald-800 dark:text-emerald-300">
                  Suggested templates
                  {hasMultiplePatients && activePatientTabIndex !== null && patientSegments[activePatientTabIndex]
                    ? ` for ${patientSegments[activePatientTabIndex].label}`
                    : ''}{' '}
                  <span className="font-normal text-emerald-700/80 dark:text-emerald-400/80 hidden sm:inline">— tap to preview before adding</span>
                </span>
                <div className="flex items-center gap-1.5 ml-auto">
                  <div
                    className="inline-flex items-center bg-white/90 dark:bg-slate-900 p-0.5 rounded-lg border border-emerald-200 dark:border-emerald-800 text-[10px]"
                    role="group"
                    aria-label="Template suggestion source"
                  >
                    {([
                      { id: 'both', label: 'Both' },
                      { id: 'custom_only', label: 'Custom' },
                      { id: 'builtin_only', label: 'Built-in' },
                    ] as const).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => handleChangeSuggestionScope(opt.id)}
                        className={`px-2 py-0.5 rounded-md font-bold transition-colors cursor-pointer ${
                          templateSuggestionScope === opt.id
                            ? opt.id === 'custom_only'
                              ? 'bg-purple-600 text-white shadow-2xs'
                              : opt.id === 'builtin_only'
                                ? 'bg-blue-600 text-white shadow-2xs'
                                : 'bg-emerald-600 text-white shadow-2xs'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-emerald-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (hasMultiplePatients && activePatientTabIndex !== null) {
                        const k = patientSuggestionKeys[activePatientTabIndex];
                        setDismissedPatientKeys((prev) => ({ ...prev, [activePatientTabIndex]: k }));
                      } else {
                        setDismissedSuggestionKey(suggestionKey);
                      }
                    }}
                    className="px-2 py-1 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 font-bold cursor-pointer rounded-md hover:bg-emerald-100/60 dark:hover:bg-emerald-900/40"
                    aria-label="Dismiss template suggestions"
                    title="Dismiss suggestions"
                  >
                    ×
                  </button>
                </div>
              </div>
              {isSuggestingTemplates && templateSuggestions.length === 0 ? (
                <span className="text-emerald-700/80 dark:text-emerald-400/80 italic">Ranking matching templates...</span>
              ) : templateSuggestions.length === 0 ? (
                <span className="text-[11px] text-slate-600 dark:text-slate-400 italic">
                  No custom templates matched — upload templates in <strong>Templates → My Uploads</strong> or switch to <strong>Both</strong>.
                </span>
              ) : (
                <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-stretch sm:items-center gap-1.5">
                  {templateSuggestions.map((item) => (
                    <div
                      key={`${item.rank}-${item.id}`}
                      className="inline-flex items-stretch rounded-xl bg-white dark:bg-slate-800 border border-emerald-300 dark:border-emerald-700 shadow-2xs overflow-hidden max-w-full"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setMergeTargetPatientIndex(hasMultiplePatients ? activePatientTabIndex : null);
                          setPreviewTemplateTarget(item.templateObj);
                          setIsTemplateModalOpen(true);
                        }}
                        className="flex-1 sm:flex-initial inline-flex items-center gap-1.5 px-2.5 py-2 sm:py-1 text-left text-slate-800 dark:text-slate-100 hover:bg-emerald-50 dark:hover:bg-emerald-900/40 transition-colors cursor-pointer font-medium min-h-[38px] sm:min-h-0 min-w-0 touch-manipulation"
                        title={`Preview ${item.isCustom ? 'custom' : 'built-in'} template #${item.displayId} (${item.modality}) before merging`}
                      >
                        <Eye className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span className="font-extrabold text-emerald-700 dark:text-emerald-300 shrink-0">#{item.rank}</span>
                        <span className="truncate max-w-[180px] sm:max-w-[230px]">{item.name}</span>
                        {item.isCustom ? (
                          <span className="px-1.5 py-0.5 rounded bg-purple-100 dark:bg-purple-900/60 text-purple-700 dark:text-purple-200 text-[9px] font-bold shrink-0">
                            Custom
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-200 text-[9px] font-bold shrink-0">
                            Built-in
                          </span>
                        )}
                        <span className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold shrink-0 ml-auto sm:ml-0">
                          {Math.round(item.probability * 100)}%
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectTemplateToMerge(item.templateObj, hasMultiplePatients ? activePatientTabIndex : null)}
                        className="px-2.5 py-2 sm:py-1 border-l border-emerald-200 dark:border-emerald-700/80 bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold transition-colors cursor-pointer shrink-0 flex items-center justify-center min-h-[38px] sm:min-h-0 touch-manipulation"
                        title={`Directly merge ${item.name} with ${hasMultiplePatients && activePatientTabIndex !== null && patientSegments[activePatientTabIndex] ? patientSegments[activePatientTabIndex].label : 'this dictation'}`}
                        aria-label={`Add ${item.name}`}
                      >
                        + Add
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Collapsible / Expandable Extra Options Panel */}
          {showExtraOptions && (
            <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-700/80 flex flex-col gap-3">
              <input 
                type="file" 
                ref={extraFileInputRef} 
                onChange={handleExtraFilesSelected} 
                multiple 
                accept="audio/*,video/*,image/*,.pdf,.doc,.docx,.txt,.csv,.rtf,.webm,.mp4,.mp3,.wav,.m4a,.png,.jpg,.jpeg" 
                className="hidden" 
                aria-hidden="true" 
              />
              <input 
                type="file" 
                ref={extraImageInputRef} 
                onChange={handleExtraImagesSelected} 
                multiple 
                accept="image/*" 
                className="hidden" 
                aria-hidden="true" 
              />

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => extraFileInputRef.current?.click()}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 transition-colors shadow-xs"
                >
                  <UploadIcon className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  <span>+ Add File(s) (Audio, PDF, DOCX, TXT)</span>
                </button>

                <button
                  type="button"
                  onClick={() => extraImageInputRef.current?.click()}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 transition-colors shadow-xs"
                >
                  <ImageIcon className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                  <span>+ Add Image(s) / Scan</span>
                </button>

                <button
                  type="button"
                  onClick={() => setExtraTextExpanded(prev => !prev)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors shadow-xs ${
                    extraTextExpanded || customPrompt.trim().length > 0
                      ? 'bg-blue-100 dark:bg-blue-900/60 border-blue-400 text-blue-800 dark:text-blue-200'
                      : 'bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <PencilIcon className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>{extraTextExpanded ? 'Hide Extra Text' : '+ Add Extra Text / Notes'}</span>
                </button>
              </div>

              {/* Staged Extra Files List */}
              {extraFiles.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Attached Files:</span>
                  {extraFiles.map((file, fIdx) => (
                    <div key={`extra-f-${fIdx}`} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-50 dark:bg-blue-900/40 border border-blue-200 dark:border-blue-800 text-xs font-medium text-blue-900 dark:text-blue-200">
                      <span className="truncate max-w-[140px]" title={file.name}>{file.name}</span>
                      <span className="text-[10px] text-blue-600 dark:text-blue-400">({(file.size / 1024).toFixed(0)} KB)</span>
                      <button
                        type="button"
                        onClick={() => handleRemoveExtraFile(fIdx)}
                        className="text-blue-500 hover:text-red-600 dark:hover:text-red-400 font-bold ml-0.5"
                        title="Remove file"
                        aria-label={`Remove file ${file.name}`}
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Staged Extra Images List */}
              {customImages && customImages.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">Reference Images:</span>
                  {customImages.map((img, iIdx) => (
                    <div key={`extra-img-${iIdx}`} className="relative group inline-flex items-center gap-1 p-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                      <img src={`data:${img.mimeType};base64,${img.data}`} alt="Ref" className="w-8 h-8 rounded object-cover" />
                      <button
                        type="button"
                        onClick={() => handleRemoveCustomImage(iIdx)}
                        className="text-slate-400 hover:text-red-600 dark:hover:text-red-400 font-bold px-1 text-xs"
                        title="Remove image"
                        aria-label="Remove image"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {/* Staged Extra Text Area */}
              {(extraTextExpanded || customPrompt.trim().length > 0) && (
                <div className="flex flex-col gap-1.5 pt-1">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Extra Instructions / Text Notes for Update:
                    </label>
                    {customPrompt.trim().length > 0 && (
                      <button
                        type="button"
                        onClick={() => onCustomPromptChange('')}
                        className="text-[11px] text-red-500 hover:underline"
                      >
                        Clear Text
                      </button>
                    )}
                  </div>
                  <textarea
                    value={customPrompt}
                    onChange={(e) => onCustomPromptChange(e.target.value)}
                    placeholder="Add any extra notes, clinical corrections, or dictation instructions to apply to this transcript update..."
                    className="w-full text-xs p-2.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:ring-2 focus:ring-blue-500 focus:outline-none resize-y min-h-[60px]"
                    rows={2}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}

       <CustomPromptInput
          prompt={customPrompt}
          onPromptChange={onCustomPromptChange}
          images={customImages}
          onImagesChange={onCustomImagesChange}
          customDocx={customDocx}
          onCustomDocxChange={onCustomDocxChange}
          isLiveMode={isLive}
          selectedModel={selectedModel}
          className="mb-6"
        />

      {/* Multi-Patient Separate Reports & Downloads (HTML & RTF per patient) */}
      {!isLive && hasMultiplePatients && (
        <div className="mb-6 p-4 bg-gradient-to-br from-emerald-50/80 via-white to-blue-50/70 dark:from-slate-800/90 dark:via-slate-850 dark:to-slate-900 rounded-2xl border border-emerald-200/80 dark:border-emerald-800/60 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="px-2.5 py-0.5 rounded-full text-xs font-extrabold bg-emerald-600 text-white">
                {patientSegments.length} Patients
              </span>
              <h3 className="text-sm sm:text-base font-bold text-slate-800 dark:text-slate-100">
                Separate Patient Reports
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div
                className="inline-flex items-center bg-white/90 dark:bg-slate-900 p-0.5 rounded-lg border border-emerald-200 dark:border-emerald-800 text-[10px]"
                role="group"
                aria-label="Template suggestion source for all patients"
              >
                {([
                  { id: 'both', label: 'Both' },
                  { id: 'custom_only', label: 'Custom' },
                  { id: 'builtin_only', label: 'Built-in' },
                ] as const).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleChangeSuggestionScope(opt.id)}
                    className={`px-2 py-0.5 rounded-md font-bold transition-colors cursor-pointer ${
                      templateSuggestionScope === opt.id
                        ? opt.id === 'custom_only'
                          ? 'bg-purple-600 text-white shadow-2xs'
                          : opt.id === 'builtin_only'
                            ? 'bg-blue-600 text-white shadow-2xs'
                            : 'bg-emerald-600 text-white shadow-2xs'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-emerald-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={handleDownloadAllPatientsHtml}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold shadow-xs cursor-pointer"
              >
                <DownloadIcon className="w-3.5 h-3.5" />
                Download All Separate HTMLs
              </button>
              <button
                type="button"
                onClick={handleDownloadAllPatientsDocx}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold shadow-xs cursor-pointer"
              >
                <DownloadIcon className="w-3.5 h-3.5" />
                Download All Separate DOCXs
              </button>
              <button
                type="button"
                onClick={handleDownloadAllPatientsRtf}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold shadow-xs cursor-pointer"
              >
                <DownloadIcon className="w-3.5 h-3.5" />
                Download All Separate RTFs
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActivePatientTabIndex(null)}
              className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                activePatientTabIndex === null
                  ? 'bg-slate-800 text-white dark:bg-blue-600'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              All Patients ({patientSegments.length})
            </button>
            {patientSegments.map((seg, idx) => (
              <button
                key={seg.id || `pt-tab-${idx}`}
                type="button"
                onClick={() => setActivePatientTabIndex(idx)}
                className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  activePatientTabIndex === idx
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-blue-50 dark:hover:bg-slate-700'
                }`}
              >
                {seg.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {patientSegments.map((seg, idx) => {
              if (activePatientTabIndex !== null && activePatientTabIndex !== idx) return null;
              const isEditingThis = editingPatientIndex === idx;
              const previewText = seg.findings
                .filter(f => f && f.trim())
                .slice(0, 2)
                .map(f => f.replace(/^BOLD::/i, '').replace(/###/g, ' '))
                .join(' • ');
              return (
                <div
                  key={seg.id || `pt-card-${idx}`}
                  className="p-3 rounded-xl bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-700 shadow-2xs flex flex-col justify-between gap-2.5"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100">
                        {seg.label}
                      </span>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {seg.templateName ? (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 dark:bg-blue-950/70 dark:text-blue-200 border border-blue-300 dark:border-blue-700">
                            Merged: {seg.templateName}
                          </span>
                        ) : (
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                            Separate Report
                          </span>
                        )}
                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                          {seg.findings.length} item{seg.findings.length === 1 ? '' : 's'}
                        </span>
                      </div>
                    </div>
                    {previewText && (
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-1.5 line-clamp-2">
                        {previewText}
                      </p>
                    )}
                    {!isLive && !seg.templateName && !isMergingTemplate && activePatientTabIndex === null && (() => {
                      const segKey = patientSuggestionKeys[idx];
                      if (!segKey || dismissedPatientKeys[idx] === segKey) return null;
                      const ptSugs = suggestionsByPatientIndex[idx] || [];
                      const ptLoading = Boolean(isSuggestingByPatientIndex[idx]);
                      if (!ptLoading && ptSugs.length === 0 && templateSuggestionScope !== 'custom_only') return null;
                      return (
                        <div className="mt-2 p-2 rounded-lg border border-emerald-200/80 dark:border-emerald-800/60 bg-emerald-50/70 dark:bg-emerald-950/30">
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <span className="text-[10px] font-bold text-emerald-800 dark:text-emerald-300">
                              Suggested templates for {seg.label}
                            </span>
                            <button
                              type="button"
                              onClick={() => setDismissedPatientKeys((prev) => ({ ...prev, [idx]: segKey }))}
                              className="text-[11px] font-bold text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 px-1 cursor-pointer"
                              aria-label={`Dismiss suggestions for ${seg.label}`}
                            >
                              ×
                            </button>
                          </div>
                          {ptLoading && ptSugs.length === 0 ? (
                            <span className="text-[10px] italic text-emerald-700/80 dark:text-emerald-400/80">
                              Ranking templates for {seg.label}...
                            </span>
                          ) : ptSugs.length === 0 ? (
                            <span className="text-[10px] italic text-slate-600 dark:text-slate-400">
                              No custom templates matched — switch to <strong>Both</strong> or upload in My Uploads.
                            </span>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {ptSugs.slice(0, 3).map((item) => (
                                <div
                                  key={`${idx}-${item.rank}-${item.id}`}
                                  className="inline-flex items-stretch rounded-lg bg-white dark:bg-slate-800 border border-emerald-300 dark:border-emerald-700 overflow-hidden max-w-full text-[10px]"
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setMergeTargetPatientIndex(idx);
                                      setPreviewTemplateTarget(item.templateObj);
                                      setIsTemplateModalOpen(true);
                                    }}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 text-slate-800 dark:text-slate-100 hover:bg-emerald-50 dark:hover:bg-emerald-900/40 cursor-pointer min-w-0"
                                    title={`Preview ${item.isCustom ? 'custom' : 'built-in'} template ${item.name} for ${seg.label}`}
                                  >
                                    <span className="font-extrabold text-emerald-700 dark:text-emerald-300 shrink-0">#{item.rank}</span>
                                    <span className="truncate max-w-[140px]">{item.name}</span>
                                    {item.isCustom ? (
                                      <span className="px-1 rounded bg-purple-100 dark:bg-purple-900/60 text-purple-700 dark:text-purple-200 text-[8px] font-bold shrink-0">
                                        Custom
                                      </span>
                                    ) : (
                                      <span className="px-1 rounded bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-200 text-[8px] font-bold shrink-0">
                                        Built-in
                                      </span>
                                    )}
                                    <span className="text-slate-400 font-semibold shrink-0">{Math.round(item.probability * 100)}%</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleSelectTemplateToMerge(item.templateObj, idx)}
                                    className="px-1.5 py-0.5 border-l border-emerald-200 dark:border-emerald-700 bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer shrink-0"
                                    title={`Merge ${item.name} into ${seg.label} only`}
                                  >
                                    + Add
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => {
                        setMergeTargetPatientIndex(idx);
                        setPreviewTemplateTarget(null);
                        setIsTemplateModalOpen(true);
                      }}
                      disabled={isMergingTemplate}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-amber-600 hover:bg-amber-700 text-white cursor-pointer disabled:opacity-50"
                      title={seg.templateName ? `Change template merged into ${seg.label}` : `Pick a template to merge into ${seg.label} only`}
                    >
                      <SparklesIcon className="w-3.5 h-3.5 text-yellow-200" />
                      {seg.templateName ? 'Change Template' : 'Merge Template'}
                    </button>
                    {seg.templateName && preMergeByPatientKey[seg.id || `pt_${idx}`] && (
                      <button
                        type="button"
                        onClick={() => handleRevertTemplateMerge(idx)}
                        disabled={isMergingTemplate}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-xs font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 cursor-pointer disabled:opacity-50"
                        title={`Restore ${seg.label} to original dictation before template merge`}
                      >
                        ↺ Revert
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleCopyPatientReport(seg)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white cursor-pointer"
                    >
                      <CopyIcon className="w-3.5 h-3.5" />
                      {copiedPatientId === seg.id ? 'Copied!' : 'Copy'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadPatientHtml(seg, idx)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white cursor-pointer"
                    >
                      <DownloadIcon className="w-3.5 h-3.5" />
                      HTML
                    </button>
                    <button
                      type="button"
                      onClick={() => { void handleDownloadPatientDocx(seg, idx); }}
                      disabled={exportingPatientDocxIndex === idx}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-blue-800 hover:bg-blue-900 text-white cursor-pointer disabled:opacity-50"
                      title={`Download Word (.docx) file for ${seg.label} only`}
                    >
                      <DownloadIcon className="w-3.5 h-3.5" />
                      {exportingPatientDocxIndex === idx ? 'DOCX...' : 'DOCX'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadPatientRtf(seg, idx)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-indigo-700 hover:bg-indigo-800 text-white cursor-pointer"
                    >
                      <DownloadIcon className="w-3.5 h-3.5" />
                      RTF
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingPatientIndex(isEditingThis ? null : idx)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold border cursor-pointer ${
                        isEditingThis
                          ? 'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-900/50 dark:text-amber-200 dark:border-amber-700'
                          : 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {isEditingThis ? 'Close Editor' : 'Formatted Editor'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {editingPatientIndex !== null && patientSegments[editingPatientIndex] && (
            <div className="pt-2 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 text-xs">
                <div>
                  <span className="font-bold text-blue-900 dark:text-blue-200">
                    Formatted Report Editor — {patientSegments[editingPatientIndex].label}
                  </span>
                  <span className="ml-2 text-blue-700 dark:text-blue-300 font-medium">
                    {patientSegments[editingPatientIndex].templateName
                      ? `Template: ${patientSegments[editingPatientIndex].templateName}`
                      : 'Separate Unmerged Report'}
                  </span>
                  <span className="block text-[11px] text-slate-600 dark:text-slate-400">
                    Edits and exports below (Copy Rich Text, Copy HTML, HTML, Word .docx, RTF, Print) apply ONLY to this patient.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingPatientIndex(null)}
                  className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-white dark:bg-slate-800 border border-blue-200 dark:border-blue-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                >
                  Close Editor
                </button>
              </div>
              <RichTextReportEditor
                findings={patientSegments[editingPatientIndex].findings}
                templateName={patientSegments[editingPatientIndex].templateName || (isTemplateMergeMode ? activeTemplateName : null)}
                patientLabel={patientSegments[editingPatientIndex].label}
                customDocx={getDocxForPatient(editingPatientIndex)}
                disableInternalPatientTabs
                onUpdateFindings={(updatedPatientFindings) => handleUpdatePatientFindings(editingPatientIndex, updatedPatientFindings)}
                onOpenMacrosModal={onOpenMacrosModal}
              />
            </div>
          )}
        </div>
      )}

      {/* Embedded / Inline Rich Text Format (RTF) Editor - ONLY active when Template Merge Mode is selected */}
      {isTemplateMergeMode && (
        <>
          {/* Quick Toggle Bar for RTF in Template Merge Mode */}
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4 p-2 bg-slate-100 dark:bg-slate-800/80 rounded-xl border border-slate-200 dark:border-slate-700">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowRtfEditor(prev => !prev)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                  showRtfEditor
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50'
                }`}
              >
                <span>📄</span>
                <span>{showRtfEditor ? 'Hide Formatted Editor' : 'Show Formatted Editor'}</span>
                <span className="ml-1 text-[10px] bg-white/20 text-white px-1.5 py-0.2 rounded-full">Template Mode</span>
              </button>
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
              <span>{findings.length} findings loaded</span>
              <span className="font-semibold text-blue-600 dark:text-blue-400">• Template: {activeTemplateName}</span>
            </div>
          </div>

          {showRtfEditor && (
            <div className="mb-8 p-4 sm:p-5 bg-gradient-to-br from-blue-50/70 to-indigo-50/50 dark:from-slate-800/80 dark:to-blue-950/40 border border-blue-200/80 dark:border-blue-800/60 rounded-2xl shadow-sm animate-fade-in">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4 pb-3 border-b border-blue-200/60 dark:border-blue-900/50">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xl">📄</span>
                    <h3 className="text-base sm:text-lg font-bold text-slate-800 dark:text-slate-100">
                      Formatted Report Editor & Template Output
                    </h3>
                    <span className="text-[11px] bg-blue-600 text-white font-bold px-2 py-0.5 rounded-full shadow-xs">
                      Template Mode
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {customDocx?.name 
                      ? `Merged into institution Word document: "${customDocx.name}". Edit text & bolding live or export to Word (.docx) / RTF.` 
                      : `Merged with "${activeTemplateName}" template structure. Edit formatting and headings live before copying or downloading.`}
                  </p>
                </div>
                <a
                  href="#usual-html-report-section"
                  className="text-xs font-bold text-blue-600 hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300 underline flex-shrink-0"
                >
                  Usual HTML Findings Below ↓
                </a>
              </div>

              {hasMultiplePatients && activePatientTabIndex !== null && patientSegments[activePatientTabIndex] ? (
                <RichTextReportEditor
                  findings={patientSegments[activePatientTabIndex].findings}
                  templateName={patientSegments[activePatientTabIndex].templateName || activeTemplateName}
                  patientLabel={patientSegments[activePatientTabIndex].label}
                  customDocx={getDocxForPatient(activePatientTabIndex)}
                  disableInternalPatientTabs
                  onUpdateFindings={(updated) => handleUpdatePatientFindings(activePatientTabIndex, updated)}
                  onOpenMacrosModal={onOpenMacrosModal}
                />
              ) : (
                <RichTextReportEditor
                  findings={findings}
                  templateName={activeTemplateName}
                  customDocx={customDocx}
                  onUpdateFindings={onAllFindingsUpdate}
                  onOpenMacrosModal={onOpenMacrosModal}
                />
              )}
            </div>
          )}
        </>
      )}

      {/* USUAL HTML REPORT AND FINDINGS */}
      <div id="usual-html-report-section">
        {isTemplateMergeMode && showRtfEditor && (
          <div className="pt-4 pb-2 border-t-2 border-slate-200 dark:border-slate-800 mb-4 flex items-center justify-between gap-3">
            <div>
              <h4 className="text-sm sm:text-base font-bold text-slate-800 dark:text-slate-200 flex items-center gap-2">
                <span>Standard HTML Report & Findings Cards</span>
                <span className="text-xs font-medium px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300">
                  Usual Output
                </span>
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Card-by-card findings with voice editing, continuation, reordering, and HTML report export.
              </p>
            </div>
          </div>
        )}

      {!isLive && <p className="text-slate-600 dark:text-slate-400 mb-6">Click any finding to copy it. To select multiple findings, click the circle on the left of each item. Use the 'Continue Dictation' button at the bottom to add more findings to this report.</p>}
      <div className="text-sm text-slate-500 dark:text-slate-400 mb-6 p-3 bg-slate-100 dark:bg-slate-700/50 rounded-lg flex flex-col sm:flex-row gap-4 items-center">
        <div className="flex items-center gap-2">
            <MicIcon className="w-5 h-5 flex-shrink-0" />
            <span>Use this to <strong>continue dictation</strong>.</span>
        </div>
        <div className="flex items-center gap-2">
            <MicPencilIcon className="w-5 h-5 flex-shrink-0" />
            <span>Use this to <strong>dictate changes</strong> or corrections to an existing finding.</span>
        </div>
      </div>
      {findings.length > 0 && (
        <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 mb-4 p-2.5 bg-slate-100/70 dark:bg-slate-800/70 rounded-xl border border-slate-200/80 dark:border-slate-700/80 min-h-[46px] w-full">
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs sm:text-sm font-semibold text-slate-600 dark:text-slate-300">
                {findings.filter(f => f && f.trim()).length} findings{multiSelectMode ? ` (${selectedIndices.size} selected)` : ''}
              </span>
            </div>
            <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap sm:flex-nowrap overflow-x-auto min-w-0 max-w-full py-0.5">
              {undoState && (
                <button
                  onClick={handleUndo}
                  className={`text-xs sm:text-sm font-semibold py-1.5 px-3 rounded-lg transition-colors shadow-sm shrink-0 cursor-pointer ${
                    deleteUndoCountdown > 0
                      ? 'bg-amber-400 text-amber-950 hover:bg-amber-500 ring-2 ring-amber-300 animate-pulse'
                      : 'bg-yellow-400 text-yellow-900 hover:bg-yellow-500'
                  }`}
                  aria-label="Undo last modification"
                >
                  {deleteUndoCountdown > 0 ? `Undo (${deleteUndoCountdown}s)` : 'Undo'}
                </button>
              )}
              <QuickMacroInsertPopover
                onOpenManagerModal={onOpenMacrosModal}
                onInsertMacroFindings={(expandedLines, macro) => {
                  setUndoState(findings);
                  onAllFindingsUpdate([...findings, ...expandedLines]);
                  setCopyNotification({
                    text: `Inserted macro: ${macro.name}`,
                    visible: true,
                  });
                  setTimeout(() => setCopyNotification({ text: '', visible: false }), 2500);
                }}
              />
              <button
                type="button"
                onClick={() => {
                  setMultiSelectMode(prev => {
                    const next = !prev;
                    if (!next) {
                      setSelectedIndices(new Set<number>());
                      setSelectionSnippets({});
                    }
                    return next;
                  });
                }}
                className={`text-xs sm:text-sm font-semibold py-1.5 px-3 rounded-lg transition-colors flex items-center gap-1.5 shadow-sm shrink-0 ${
                  multiSelectMode
                    ? 'bg-blue-600 text-white hover:bg-blue-700'
                    : 'bg-white text-slate-700 hover:bg-slate-200 border border-slate-200 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600'
                }`}
                title="Toggle Multi-select Mode to select and copy multiple findings"
              >
                <CheckSquare className={`w-4 h-4 ${multiSelectMode ? 'text-white' : 'text-slate-600 dark:text-slate-400'}`} />
                {multiSelectMode ? 'Done' : 'Multi-select'}
              </button>
              <button
                  onClick={handleToggleMergeMode}
                  className={`text-xs sm:text-sm font-semibold py-1.5 px-3 rounded-lg transition-colors flex items-center gap-1.5 shadow-sm shrink-0 ${mergeMode ? 'bg-blue-600 text-white hover:bg-blue-700' : 'bg-white text-slate-700 hover:bg-slate-200 border border-slate-200 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600'}`}
                >
                <MergeIcon className={`w-4 h-4 ${mergeMode ? 'text-white' : 'text-slate-600 dark:text-slate-400'}`} />
                {mergeMode ? 'Done' : 'Merge'}
              </button>
              <button
                  onClick={handleToggleReorderMode}
                  className={`text-xs sm:text-sm font-semibold py-1.5 px-3 rounded-lg transition-colors flex items-center gap-1.5 shadow-sm shrink-0 ${reorderMode ? 'bg-blue-600 text-white hover:bg-blue-700' : 'bg-white text-slate-700 hover:bg-slate-200 border border-slate-200 dark:border-slate-600 dark:bg-slate-700 dark:text-slate-200 dark:hover:bg-slate-600'}`}
                >
                <ReorderIcon className={`w-4 h-4 ${reorderMode ? 'text-white' : 'text-slate-600 dark:text-slate-400'}`} />
                {reorderMode ? 'Done' : 'Reorder'}
              </button>
              {multiSelectMode ? (
                <button
                  type="button"
                  onClick={selectedIndices.size === getValidFindingIndices().size ? handleDeselectAll : handleSelectAll}
                  className="text-xs sm:text-sm font-semibold py-1.5 px-3 rounded-lg transition-colors bg-blue-100 hover:bg-blue-200 text-blue-800 dark:bg-blue-900/50 dark:text-blue-200 dark:hover:bg-blue-900/80 border border-blue-300/80 dark:border-blue-700/80 shadow-sm shrink-0"
                  title={selectedIndices.size === getValidFindingIndices().size ? "Deselect all findings" : "Select all findings and copy"}
                >
                  {selectedIndices.size === getValidFindingIndices().size ? 'Deselect All' : 'Select All'}
                </button>
              ) : (
                <button
                  onClick={handleCopyAll}
                  className={`text-xs sm:text-sm font-semibold py-1.5 px-3.5 rounded-lg transition-colors shadow-sm flex items-center gap-1.5 shrink-0 ${isAllCopied ? 'bg-green-600 text-white' : 'bg-blue-600 text-white hover:bg-blue-700'}`}
                  title="Copy all findings to clipboard with instant deselect option"
                >
                  {isAllCopied ? 'Copied!' : 'Copy All'}
                </button>
              )}
            </div>
        </div>
      )}


      {/* Merge Mode Guidance Banner */}
      {mergeMode && (
        <div className="mb-3 p-2.5 sm:p-3 bg-blue-50/90 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/60 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm text-blue-900 dark:text-blue-200 animate-fade-in shadow-xs">
          <div className="flex items-center gap-2">
            <MergeIcon className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <span>
              <strong>Merge Mode:</strong> Drag a finding from anywhere on the row onto another, or tap two rows to merge.
              {clickMergeSource !== null && (
                <span className="ml-2 font-bold text-amber-700 dark:text-amber-300">
                  (Row #{clickMergeSource + 1} selected — tap target row to merge)
                </span>
              )}
            </span>
          </div>
          {clickMergeSource !== null && (
            <button
              type="button"
              onClick={() => setClickMergeSource(null)}
              className="text-xs text-blue-600 hover:text-blue-800 dark:text-blue-400 underline font-semibold"
            >
              Cancel Selection
            </button>
          )}
        </div>
      )}

      {/* Reorder Mode Guidance Banner */}
      {reorderMode && (
        <div className="mb-3 p-2.5 sm:p-3 bg-blue-50/90 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/60 rounded-xl flex items-center gap-2 text-xs sm:text-sm text-blue-900 dark:text-blue-200 animate-fade-in shadow-xs">
          <ReorderIcon className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
          <span>
            <strong>Reorder Mode:</strong> Drag any row from anywhere on the card up or down to change its position in the report.
          </span>
        </div>
      )}

      <div 
        ref={findingsContainerRef} 
        onCopy={(e) => {
          const selection = window.getSelection();
          if (selection && selection.rangeCount > 0 && !selection.isCollapsed) {
            const range = selection.getRangeAt(0);
            const container = document.createElement('div');
            container.appendChild(range.cloneContents());
            const cleanHtml = sanitizeHtmlForClipboard(container.innerHTML);
            const plainText = selection.toString();
            e.preventDefault();
            if (e.clipboardData) {
              e.clipboardData.setData('text/html', cleanHtml);
              e.clipboardData.setData('text/plain', plainText);
            }
          }
        }}
        className="space-y-3 min-h-[150px]"
      >
        {findings.map((finding, index) => {
          if (!finding && index === findings.length - 1) return null; // Don't render the trailing empty string from split
          
          const isBold = finding.includes('BOLD::');
          const cleanFinding = finding.replace(/BOLD::/g, '');
          const isTitle = isReportTitle(cleanFinding, index, findings);
          const displayFinding = isTitle ? sanitizeTitleText(cleanFinding) : cleanFinding;
          const isClinicalProfile = isClinicalProfileFinding(displayFinding);
          const { isStructured, isTable, title, points, tableLines } = parseStructuredFinding(displayFinding);
          const isItalic = !isTable && (isClinicalProfile || (!isStructured && displayFinding.startsWith('*') && displayFinding.endsWith('*')));
          
          let textToDisplay: string;
          if (isClinicalProfile) {
            textToDisplay = formatClinicalProfileText(displayFinding);
          } else if (isItalic) {
            textToDisplay = displayFinding.replace(/^\*+|\*+$/g, '').trim();
          } else if (isStructured) {
            textToDisplay = title;
          } else {
            textToDisplay = displayFinding;
          }

          const textContainerClasses = isTitle
            ? 'text-center font-bold underline'
            : isItalic
            ? 'italic'
            : isBold
            ? 'font-bold'
            : '';

          const isSelected = selectedIndices.has(index);
          const isEditingThis = editingIndex === index;
          const isDictatingThis = dictatingIndex === index;
          const isDictateEditingThis = dictateEditingIndex === index;
          const isProcessingThis = processingIndex === index;
          const hasErrorThis = continuationError?.index === index;
          const isCurrentlyActive = isEditingThis || isProcessingThis || hasErrorThis || isDictateEditingThis || isDictatingThis;
          const isDraggingThis = draggedIndex === index;
          const isDragOverTarget = mergeMode && dragOverIndex === index && draggedIndex !== index;
          const isClickMergeSource = mergeMode && clickMergeSource === index;
          
          const errorsForThisFinding = identifiedErrors.filter(e => e.findingIndex === index);
          
          let highestSeverity: IdentifiedError['severity'] | null = null;
          if (errorsForThisFinding.length > 0) {
              if (errorsForThisFinding.some(e => e.severity === 'WARNING')) {
                  highestSeverity = 'WARNING';
              } else {
                  highestSeverity = 'INFO';
              }
          }

          const hasError = highestSeverity !== null;
          
          const errorClasses = {
              WARNING: 'bg-yellow-50 border-yellow-500 dark:bg-yellow-900/20 dark:border-yellow-500',
              INFO: 'bg-sky-50 border-sky-500 dark:bg-sky-900/20 dark:border-sky-500',
          };
          const iconErrorClasses = {
              WARNING: 'text-yellow-600 dark:text-yellow-400',
              INFO: 'text-sky-600 dark:text-sky-400',
          };
          const tooltipErrorClasses = {
              WARNING: 'text-yellow-400',
              INFO: 'text-sky-400',
          };
          
          const isImpression = isStructured && title.trim().toUpperCase() === 'IMPRESSION:';


          return (
            <div
              key={index}
              data-finding-index={index}
              draggable={!isCurrentlyActive && (reorderMode || mergeMode)}
              onDragStart={
                !isCurrentlyActive && reorderMode ? (e) => handleReorderDragStart(e, index) :
                !isCurrentlyActive && mergeMode ? (e) => handleMergeDragStart(e, index) :
                undefined
              }
              onDragEnd={
                reorderMode ? handleReorderDragEnd :
                mergeMode ? () => { setDraggedIndex(null); setDragOverIndex(null); dragItem.current = null; } :
                undefined
              }
              onDragEnter={reorderMode ? () => (dragOverItem.current = index) : undefined}
              onDrop={
                reorderMode ? handleReorderDragEnd :
                mergeMode ? (e) => handleMergeDrop(e, index) :
                undefined
              }
              onDragOver={mergeMode || reorderMode ? (e) => e.preventDefault() : undefined}
              onDragEnterCapture={mergeMode ? (e) => { e.preventDefault(); setDragOverIndex(index); } : undefined}
              onDragLeaveCapture={mergeMode ? (e) => { e.preventDefault(); setDragOverIndex(null); } : undefined}
              onTouchStart={!isCurrentlyActive ? (e) => handleRowTouchStart(e, index) : undefined}
              onTouchMove={!isCurrentlyActive ? handleRowTouchMove : undefined}
              onTouchEnd={!isCurrentlyActive ? handleRowTouchEnd : undefined}
              className={`finding-item relative group p-3 ${(reorderMode || mergeMode) ? 'pl-16 select-none cursor-grab active:cursor-grabbing' : 'pl-11 cursor-pointer'} pr-3 sm:pr-28 border-l-4 rounded-r-lg transition-all duration-200 ${
                  isDragOverTarget
                  ? 'bg-green-100 border-green-500 dark:bg-green-900/30 dark:border-green-500 ring-2 ring-green-200 dark:ring-green-700'
                  : isClickMergeSource
                  ? 'bg-amber-100 border-amber-500 dark:bg-amber-900/40 dark:border-amber-400 ring-2 ring-amber-300 dark:ring-amber-600 shadow-md'
                  : isSelected && !isCurrentlyActive
                  ? 'bg-blue-100 border-blue-600 dark:bg-blue-900/30 dark:border-blue-500 shadow-md'
                  : hasError
                  ? errorClasses[highestSeverity!]
                  : 'bg-slate-50 border-blue-500 dark:bg-slate-700/50 dark:border-blue-500'
              } ${!isCurrentlyActive && !(reorderMode || mergeMode) ? 'hover:bg-blue-50 dark:hover:bg-slate-700' : ''} ${isDraggingThis ? 'opacity-50 bg-slate-200 dark:bg-slate-600' : ''}`}
              role="button"
              aria-pressed={isSelected && !isCurrentlyActive}
              tabIndex={isCurrentlyActive ? -1 : 0}
              onClick={
                isCurrentlyActive
                  ? undefined
                  : mergeMode
                  ? () => handleMergeItemClick(index)
                  : reorderMode
                  ? undefined
                  : () => handleFindingClick(index)
              }
              onKeyDown={
                isCurrentlyActive
                  ? undefined
                  : (e) => {
                      if (e.key === ' ' || e.key === 'Enter') {
                        if (mergeMode) handleMergeItemClick(index);
                        else if (!reorderMode) handleFindingClick(index);
                      }
                    }
              }
            >
              {(reorderMode || mergeMode) && (
                  <div 
                    className="absolute left-1.5 top-0 bottom-0 w-6 flex items-center justify-center cursor-grab active:cursor-grabbing text-slate-400 hover:text-blue-600 dark:text-slate-500 dark:hover:text-blue-400 select-none z-10 pointer-events-none" 
                    aria-hidden="true"
                  >
                      {reorderMode && <ReorderIcon />}
                      {mergeMode && (
                        <MergeIcon className={`w-4 h-4 ${dragOverIndex === index ? 'text-green-600 dark:text-green-400 scale-125' : isClickMergeSource ? 'text-amber-600 dark:text-amber-400 scale-110' : ''} transition-all`} />
                      )}
                  </div>
              )}

              <div
                  onClick={(e) => { e.stopPropagation(); !isCurrentlyActive && handleSelectionHandleClick(e, index); }}
                  className={`absolute ${(reorderMode || mergeMode) ? 'left-8' : 'left-0'} top-0 bottom-0 w-8 flex items-center justify-center touch-manipulation z-20 ${isCurrentlyActive ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                  role="checkbox"
                  aria-checked={isSelected}
                  aria-disabled={isCurrentlyActive}
                  aria-label="Toggle selection for this finding"
                  title="Click to select for multi-select copy"
              >
                  <div className={`w-5 h-5 rounded-full border-2 transition-colors flex items-center justify-center text-[10px] font-bold ${isSelected && !isCurrentlyActive ? 'bg-blue-600 border-blue-600 dark:bg-blue-500 dark:border-blue-500 text-white' : 'border-slate-400 bg-white group-hover:border-blue-500 dark:border-slate-500 dark:bg-slate-600 dark:group-hover:border-blue-400'}`}>
                      {isSelected && !isCurrentlyActive && '✓'}
                  </div>
              </div>

              {isEditingThis ? (
                <div className="flex flex-col gap-2">
                    <textarea 
                      value={editingText}
                      onChange={(e) => setEditingText(e.target.value)}
                      className="w-full p-2 border rounded-md font-semibold text-slate-700 focus:ring-2 focus:ring-blue-500 focus:outline-none dark:bg-slate-900 dark:text-white dark:border-slate-600"
                      rows={Math.max(3, editingText.split('\n').length)}
                      autoFocus
                    />
                    <div className="flex justify-end gap-2">
                      <button onClick={handleCancelEdit} className="text-sm font-semibold py-1 px-3 rounded-lg bg-slate-200 text-slate-700 hover:bg-slate-300 dark:bg-slate-600 dark:text-slate-300 dark:hover:bg-slate-500">Cancel</button>
                      <button onClick={handleSaveEdit} className="text-sm font-semibold py-1 px-3 rounded-lg bg-blue-600 text-white hover:bg-blue-700">Save</button>
                    </div>
                </div>
              ) : isProcessingThis ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Spinner className="w-5 h-5" />
                    <p className="font-semibold text-slate-600 dark:text-slate-300">
                      {rowRoutingState?.fromModel && rowRoutingState.fromModel !== rowRoutingState.activeModel
                        ? `Switched to ${getModelDisplayLabel(rowRoutingState.activeModel)} — finishing...`
                        : `Processing with ${getModelDisplayLabel(rowRoutingState?.activeModel || selectedModel)}...`}
                    </p>
                    {rowRoutingState?.fromModel && rowRoutingState.fromModel !== rowRoutingState.activeModel && (
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200 border border-amber-300 dark:border-amber-700/70">
                        {getModelDisplayLabel(rowRoutingState.fromModel)} → {getModelDisplayLabel(rowRoutingState.activeModel)}
                      </span>
                    )}
                  </div>
                  <FlexProgressBanner
                    flexProgress={rowFlexProgress}
                    onSwitchToInstant={() => rowSwitchCtrlRef.current?.abort()}
                    compact={true}
                  />
                </div>
              ) : hasErrorThis ? (
                <div className="text-red-600 dark:text-red-400">
                    <p className="font-semibold">Error:</p>
                    <p className="text-sm">{continuationError.message}</p>
                    <button onClick={() => setContinuationError(null)} className="text-sm text-blue-600 hover:underline mt-1 dark:text-blue-400">Try again</button>
                </div>
              ) : (
                <>
                  <div
                    className={`text-slate-700 dark:text-slate-200 whitespace-pre-wrap ${
                      (reorderMode || mergeMode)
                        ? 'select-none pointer-events-none'
                        : !isCurrentlyActive
                        ? 'cursor-pointer'
                        : 'cursor-default'
                    } ${textContainerClasses}`}
                  >
                    {isTable ? (
                      renderTableFinding(tableLines)
                    ) : isImpression ? (
                        <>
                            <span className="font-bold underline uppercase">{title}</span>
                            <div className="mt-1 space-y-1">
                                {(() => {
                                    const renderedElements: React.ReactNode[] = [];
                                    let currentList: { point: string; index: number }[] = [];

                                    const flushList = () => {
                                        if (currentList.length > 0) {
                                            renderedElements.push(
                                                <ul key={`ul-${currentList[0].index}`} className="list-disc pl-5 sm:pl-6 space-y-1 font-bold my-1 text-slate-800 dark:text-slate-100">
                                                    {currentList.map(item => (
                                                        <li key={item.index} className="leading-relaxed">
                                                            {item.point}
                                                        </li>
                                                    ))}
                                                </ul>
                                            );
                                            currentList = [];
                                        }
                                    };

                                    points.forEach((point, i) => {
                                        const isExplicitNoBullet = /^\[NO_BULLET\]\s*/i.test(point) ||
                                            /^NO_BULLET::\s*/i.test(point) ||
                                            /^(?:please\s*)?(?:add\s+this\s+point\s+without\s+bullet|add\s+without\s+bullet|without\s+bullet|no\s+bullet)(?:\s*(?:in|to)\s*impression)?(?:\s*:)?\s*/i.test(point);
                                        let cleanPt = point
                                            .replace(/^\[NO_BULLET\]\s*/i, '')
                                            .replace(/^NO_BULLET::\s*/i, '')
                                            .replace(/^(?:please\s*)?(?:add\s+this\s+point\s+without\s+bullet|add\s+without\s+bullet|without\s+bullet|no\s+bullet)(?:\s*(?:in|to)\s*impression)?(?:\s*:)?\s*/i, '')
                                            .trim();
                                        const textWithoutBullet = cleanPt.replace(/^(?:•|&bull;|&#8226;|[-*]|\s)+/, '').trim();
                                        if (isExplicitNoBullet || isPureCorrelationOrRecommendation(textWithoutBullet) || /^findings\s+(?:are\s+)?s\/?o(?:\s*:)?$/i.test(textWithoutBullet)) {
                                            flushList();
                                            renderedElements.push(
                                                <div key={i} className="font-bold">
                                                    {textWithoutBullet}
                                                </div>
                                            );
                                        } else {
                                            currentList.push({ point: textWithoutBullet, index: i });
                                        }
                                    });
                                    flushList();
                                    return renderedElements;
                                })()}
                            </div>
                        </>
                    ) : isStructured ? (
                      <>
                        <span>{title}</span>
                        {points.map((point, i) => (<span key={i} className="block">{point}</span>))}
                      </>
                    ) : (
                      textToDisplay
                    )}
                  </div>
                  {isDictatingThis ? (
                     <div className="mt-2 sm:mt-0 sm:absolute sm:right-2 sm:top-1/2 sm:-translate-y-1/2 inline-flex items-center gap-2 bg-white dark:bg-slate-800 p-1.5 sm:p-1 rounded-full shadow-lg border border-slate-200 dark:border-slate-700">
                        <div className="w-3 h-3 bg-red-500 rounded-full animate-ping ml-1"></div>
                        <button onClick={handleStopRowDictation} aria-label="Stop dictation" className="p-1.5 sm:p-1 text-slate-600 dark:text-slate-300 hover:text-red-600 rounded-full hover:bg-slate-200 dark:hover:bg-slate-600 transition-colors touch-manipulation">
                            <StopIcon className="w-5 h-5" />
                        </button>
                    </div>
                  ) : isDictateEditingThis ? (
                     <div className="mt-2 sm:mt-0 sm:absolute sm:right-2 sm:top-1/2 sm:-translate-y-1/2 inline-flex items-center gap-2 bg-white dark:bg-slate-800 p-1.5 sm:p-1 rounded-full shadow-lg border border-slate-200 dark:border-slate-700">
                        <div className="w-3 h-3 bg-blue-500 rounded-full animate-ping ml-1"></div>
                        <button onClick={handleStopDictateEdit} aria-label="Stop dictation edit" className="p-1.5 sm:p-1 text-slate-600 dark:text-slate-300 hover:text-red-600 rounded-full hover:bg-slate-200 dark:hover:bg-slate-600 transition-colors touch-manipulation">
                            <StopIcon className="w-5 h-5" />
                        </button>
                    </div>
                  ) : !reorderMode && !mergeMode && (
                    <div 
                      onClick={(e) => e.stopPropagation()} 
                      className={`mt-2.5 pt-2 border-t border-slate-200/70 dark:border-slate-600/50 sm:mt-0 sm:pt-0 sm:border-0 flex items-center justify-end gap-1 sm:absolute sm:right-2 sm:top-1/2 sm:-translate-y-1/2 opacity-100 sm:opacity-0 ${!isMakingSelection && 'sm:group-hover:opacity-100'} focus-within:opacity-100 transition-opacity sm:bg-white/95 sm:dark:bg-slate-800/95 sm:border sm:border-slate-200/80 sm:dark:border-slate-700/80 sm:p-1 sm:rounded-lg sm:shadow-sm z-10`}
                    >
                       {hasError && (
                            <div className="group/tooltip relative flex items-center mr-auto sm:mr-0">
                              <WarningIcon className={`w-5 h-5 ${iconErrorClasses[highestSeverity!]}`} />
                              <div className="absolute bottom-full mb-2 -right-1/2 translate-x-1/2 w-64 p-2 text-xs text-white bg-slate-800 rounded-md shadow-lg opacity-0 group-hover/tooltip:opacity-100 transition-opacity pointer-events-none z-10">
                                <ul className="list-disc list-inside text-left">
                                  {errorsForThisFinding.map((error, i) => (
                                    <li key={i} className={tooltipErrorClasses[error.severity]}>{error.errorDescription}</li>
                                  ))}
                                </ul>
                                <div className="absolute top-full left-1/2 -translate-x-1/2 w-0 h-0 border-x-4 border-x-transparent border-t-4 border-t-slate-800"></div>
                              </div>
                            </div>
                          )}
                      <button onClick={() => handleStartEdit(index)} aria-label="Edit text" className="min-w-[38px] min-h-[38px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2 sm:p-1 text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 sm:bg-transparent border border-slate-200/80 dark:border-slate-600/80 sm:border-0 hover:text-blue-600 dark:hover:text-blue-400 rounded-lg sm:rounded-full hover:bg-slate-100 dark:hover:bg-slate-600 transition-colors touch-manipulation" title="Edit row">
                        <PencilIcon />
                      </button>
                      <button onClick={() => handleStartRowDictation(index)} aria-label="Continue dictation" className="min-w-[38px] min-h-[38px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2 sm:p-1 text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 sm:bg-transparent border border-slate-200/80 dark:border-slate-600/80 sm:border-0 hover:text-blue-600 dark:hover:text-blue-400 rounded-lg sm:rounded-full hover:bg-slate-100 dark:hover:bg-slate-600 transition-colors touch-manipulation" title="Continue dictation for this row">
                        <MicIcon className="w-5 h-5" />
                      </button>
                      <button onClick={() => handleStartDictateEdit(index)} aria-label="Dictate changes" className="min-w-[38px] min-h-[38px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2 sm:p-1 text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 sm:bg-transparent border border-slate-200/80 dark:border-slate-600/80 sm:border-0 hover:text-blue-600 dark:hover:text-blue-400 rounded-lg sm:rounded-full hover:bg-slate-100 dark:hover:bg-slate-600 transition-colors touch-manipulation" title="Dictate changes to row">
                        <MicPencilIcon />
                      </button>
                      <button 
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteFinding(index);
                        }} 
                        aria-label="Delete this row" 
                        title="Delete row"
                        className="min-w-[38px] min-h-[38px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-2 sm:p-1 text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 sm:bg-transparent border border-slate-200/80 dark:border-slate-600/80 sm:border-0 hover:text-red-600 dark:hover:text-red-400 rounded-lg sm:rounded-full hover:bg-red-100 dark:hover:bg-red-900/40 transition-colors touch-manipulation"
                      >
                        <TrashIcon className="w-5 h-5" />
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })}
        {findings.length === 0 && !isLive && (
            <div className="text-center py-8 text-slate-500 dark:text-slate-400">
                <p>No findings have been transcribed yet.</p>
            </div>
        )}
        {findings.length === 0 && isLive && (
            <div className="border-2 border-dashed border-emerald-300 dark:border-emerald-700/60 bg-emerald-50/50 dark:bg-emerald-950/20 rounded-xl p-6 sm:p-8 text-center my-4">
                <div className="w-12 h-12 mx-auto mb-3 rounded-full bg-emerald-100 dark:bg-emerald-900/40 flex items-center justify-center text-emerald-600 dark:text-emerald-300">
                    <MicIcon className="w-6 h-6 animate-pulse" />
                </div>
                <h3 className="text-lg font-bold text-slate-800 dark:text-slate-100 mb-1">
                    Listening to your dictation...
                </h3>
                <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto mb-4">
                    Speak your findings clearly into the microphone. Voice commands like <em>"next line"</em> and <em>"new finding"</em> are formatted in real-time.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-3">
                    <button
                        onClick={() => {
                            const sampleFindings = [
                                "BOLD::Serial axial CT sections of the brain were performed without contrast.",
                                "BOLD::No acute intracranial hemorrhage, territorial infarction, or mass effect.",
                                "BOLD::Ventricles, basal cisterns, and cortical sulci are normal for patient age.",
                                "IMPRESSION:###NORMAL CT BRAIN STUDY WITHOUT ACUTE INTRACRANIAL ABNORMALITY."
                            ];
                            onAllFindingsUpdate(sampleFindings);
                        }}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold shadow-sm transition-colors"
                    >
                        ⚡ Insert Sample Findings
                    </button>
                    {window.self !== window.top && (
                        <a
                            href={window.location.href}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-slate-700 hover:bg-slate-800 text-slate-100 rounded-lg text-xs font-semibold shadow-sm transition-colors"
                        >
                            ↗️ Open in New Tab (Full Mic Access)
                        </a>
                    )}
                </div>
                <div className="mt-4 inline-flex items-center gap-2 text-xs bg-white dark:bg-slate-800 border border-emerald-200 dark:border-emerald-800 px-3 py-1.5 rounded-full text-slate-700 dark:text-slate-300 shadow-sm">
                    <span>💡 Tip: Say <strong>"new finding"</strong> or <strong>"move to next line"</strong> to separate points</span>
                </div>
            </div>
        )}
      </div>
      
      <div className="mt-6 p-4 border rounded-lg bg-slate-50 dark:bg-slate-700/50 dark:border-slate-700">
        {modifyUnsavedSession && modificationState !== 'recording' && (
          <div className="w-full mb-3 p-3 rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-900/30 dark:border-amber-700/60 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 animate-in fade-in duration-200">
            <div className="flex items-center gap-2.5 text-amber-800 dark:text-amber-200">
              <WarningIcon className="w-5 h-5 shrink-0 text-amber-600 dark:text-amber-400" />
              <div>
                <p className="font-semibold text-xs sm:text-sm">
                  Interrupted Report Changes Audio Detected
                </p>
                <p className="text-[11px] sm:text-xs text-amber-700 dark:text-amber-300">
                  Found auto-saved audio from {new Date(modifyUnsavedSession.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 justify-end">
              <button
                onClick={handleDiscardModify}
                disabled={isRecoveringModify}
                className="px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-amber-100 dark:hover:bg-amber-800/40 rounded-md transition-colors cursor-pointer"
              >
                Discard
              </button>
              <button
                onClick={handleDownloadRecoveredModify}
                disabled={isRecoveringModify}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-amber-800 dark:text-amber-200 bg-amber-200/60 dark:bg-amber-800/60 hover:bg-amber-200 rounded-md transition-colors cursor-pointer"
              >
                <DownloadIcon className="w-3.5 h-3.5" />
                {isRecoveringModify ? 'Saving...' : 'Save WAV'}
              </button>
              <button
                onClick={handleRestoreAndApplyModify}
                disabled={isRecoveringModify}
                className="px-3 py-1 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-md shadow transition-colors cursor-pointer"
              >
                {isRecoveringModify ? 'Applying...' : 'Restore & Apply Changes'}
              </button>
            </div>
          </div>
        )}
        <input
          type="file"
          ref={modificationFileInputRef}
          onChange={handleUploadChangesFiles}
          className="hidden"
          accept="audio/*,video/*,image/*,.pdf,.doc,.docx,.txt,.csv,.rtf,.webm,.mp4,.mp3,.wav,.m4a,.png,.jpg,.jpeg"
          multiple
          aria-hidden="true"
        />

        <div className="flex flex-col gap-3">
          <div className="flex items-start sm:items-center gap-3 flex-col sm:flex-row justify-between">
            <div className="flex items-start sm:items-center gap-3">
              <MicScribbleIcon className="w-8 h-8 text-slate-600 dark:text-slate-300 flex-shrink-0" />
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h4 className="font-semibold text-slate-800 dark:text-slate-200">Dictate Report Changes</h4>
                  {hasPersistedChangesAudio && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                      <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                      Audio Stored
                    </span>
                  )}
                  {stagedModificationFiles.length > 0 && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                      <FileText className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                      {stagedModificationFiles.length} file{stagedModificationFiles.length > 1 ? 's' : ''} staged
                    </span>
                  )}
                </div>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-0.5">
                  Dictate changes, upload any file (audio, text, PDF, images), or paste notes to modify the report. Stored changes audio is preserved in browser.
                </p>
              </div>
            </div>

            <div className="flex-shrink-0 w-full sm:w-auto">
              {modificationState === 'recording' ? (
                <div className="flex items-center justify-between sm:justify-end gap-2 bg-red-50 dark:bg-red-950/40 p-1.5 sm:p-2 rounded-xl border border-red-200 dark:border-red-900">
                  <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300 font-mono text-xs font-bold">
                    <span className={`w-2.5 h-2.5 rounded-full ${isModificationPaused ? 'bg-yellow-400' : 'bg-red-600 animate-ping'}`}></span>
                    <span>{formatAudioDuration(modificationDuration)}</span>
                    {isModificationPaused && <span className="text-[10px] font-sans text-yellow-600 dark:text-yellow-400 font-medium">(Paused)</span>}
                  </div>
                  <button
                    type="button"
                    onClick={isModificationPaused ? resumeGlobalModificationRecording : pauseGlobalModificationRecording}
                    className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-amber-100 hover:bg-amber-200 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300 transition-colors cursor-pointer"
                  >
                    {isModificationPaused ? 'Resume' : 'Pause'}
                  </button>
                  {isModificationPaused && (
                    <button
                      type="button"
                      onClick={() => downloadModificationAudio('dictated_changes_paused')}
                      className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg bg-slate-700 hover:bg-slate-800 text-white transition-colors cursor-pointer shadow-xs"
                      title="Download audio recorded so far"
                    >
                      <DownloadIcon className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Download</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleStopModification}
                    className="flex items-center gap-1.5 bg-red-600 hover:bg-red-700 text-white font-bold py-1.5 px-3 rounded-lg text-xs shadow-sm transition-colors cursor-pointer"
                  >
                    <StopIcon className="w-4 h-4" />
                    <span>Stop & Apply</span>
                  </button>
                </div>
              ) : modificationState === 'processing' || isApplyingStoredChanges ? (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-center gap-2 bg-slate-200 dark:bg-slate-700 px-4 py-2 rounded-xl text-slate-800 dark:text-slate-200 text-xs font-semibold">
                    <Spinner className="w-4 h-4" />
                    <span>
                      {modificationRoutingState?.fromModel && modificationRoutingState.fromModel !== modificationRoutingState.activeModel
                        ? `Switched to ${getModelDisplayLabel(modificationRoutingState.activeModel)} — applying changes...`
                        : `Applying Changes with ${getModelDisplayLabel(modificationRoutingState?.activeModel || selectedModel)}...`}
                    </span>
                  </div>
                  <FlexProgressBanner
                    flexProgress={modificationFlexProgress}
                    onSwitchToInstant={() => modificationSwitchCtrlRef.current?.abort()}
                    compact={true}
                  />
                </div>
              ) : (
                <div className="flex items-center gap-2 flex-wrap justify-start sm:justify-end">
                  <button
                    type="button"
                    onClick={handleStartModification}
                    className="inline-flex items-center gap-1.5 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-bold py-2 px-4 rounded-xl text-xs sm:text-sm shadow-sm transition-all hover:scale-[1.02] cursor-pointer"
                    title="Click to start dictating changes with your microphone"
                  >
                    <MicIcon className="w-4 h-4" />
                    <span>Start Dictating Changes</span>
                  </button>

                  {/* Retrieve Stored Audio button */}
                  {hasPersistedChangesAudio && !storedModificationBlob && (
                    <button
                      type="button"
                      onClick={handleRetrieveStoredChangesAudio}
                      disabled={isRetrievingChangesAudio}
                      className="inline-flex items-center gap-1.5 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:hover:bg-indigo-900/80 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 font-bold py-2 px-3.5 rounded-xl text-xs sm:text-sm shadow-xs transition-colors cursor-pointer"
                      title="Retrieve previously saved changes audio from this browser"
                    >
                      <FolderDown className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                      <span>{isRetrievingChangesAudio ? 'Retrieving...' : 'Retrieve Stored Audio'}</span>
                    </button>
                  )}

                  {/* Upload any kind of file(s) */}
                  <button
                    type="button"
                    onClick={() => modificationFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 font-bold py-2 px-3 rounded-xl text-xs sm:text-sm shadow-xs transition-colors cursor-pointer"
                    title="Upload any file (audio, text, PDF, image, document) to dictate or apply changes"
                  >
                    <UploadIcon className="w-4 h-4" />
                    <span>Upload File(s)</span>
                  </button>

                  {/* Paste Text button */}
                  <button
                    type="button"
                    onClick={() => {
                      setModificationClipboardPastedText('');
                      setIsModificationPasteModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 font-bold py-2 px-3 rounded-xl text-xs sm:text-sm shadow-xs transition-colors cursor-pointer"
                    title="Paste text notes, dictation snippets, or EHR text to apply changes"
                  >
                    <ClipboardPaste className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                    <span>Paste Text</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Staged Files for Report Changes */}
          {stagedModificationFiles.length > 0 && modificationState !== 'recording' && (
            <div className="mt-1 p-3 bg-blue-50/70 dark:bg-blue-950/30 rounded-xl border border-blue-200 dark:border-blue-900/60 shadow-xs flex flex-col gap-2.5 animate-in fade-in duration-150">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    Staged Changes ({stagedModificationFiles.length} item{stagedModificationFiles.length > 1 ? 's' : ''})
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Ready to apply alone or dictate voice instructions with "Start Dictating Changes" above.
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => modificationFileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-1 rounded-md bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-750 transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>Add Files</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setModificationClipboardPastedText('');
                      setIsModificationPasteModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-1 rounded-md bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-750 transition-colors cursor-pointer"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>Paste Text</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setStagedModificationFiles([])}
                    className="text-xs font-medium text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 px-2 py-1 transition-colors cursor-pointer"
                  >
                    Clear All
                  </button>
                </div>
              </div>

              {/* List of staged files */}
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                {stagedModificationFiles.map((file, idx) => {
                  const isAudio = file.type.startsWith('audio/') || /\.(webm|wav|mp3|m4a|ogg|aac)$/i.test(file.name);
                  const isText = file.type.startsWith('text/') || /\.(txt|csv|md|rtf)$/i.test(file.name);
                  return (
                    <div
                      key={`${file.name}-${idx}`}
                      className="flex items-center justify-between p-2 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs shadow-2xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {isAudio ? (
                          <FileAudio className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        ) : isText ? (
                          <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                        ) : (
                          <UploadIcon className="w-4 h-4 text-purple-600 dark:text-purple-400 shrink-0" />
                        )}
                        <span className="truncate font-medium text-slate-800 dark:text-slate-200 max-w-[140px]" title={file.name}>
                          {file.name}
                        </span>
                        <span className="text-[10px] text-slate-400 shrink-0">
                          {(file.size / 1024).toFixed(0)} KB
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setStagedModificationFiles(prev => prev.filter((_, i) => i !== idx))}
                        className="p-1 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded transition-colors cursor-pointer ml-1"
                        title="Remove file"
                        aria-label="Remove file"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>

              {/* Action bar to apply staged modification */}
              <div className="flex items-center justify-end pt-1 border-t border-blue-200/60 dark:border-blue-900/40">
                <button
                  type="button"
                  onClick={handleApplyStagedModification}
                  disabled={modificationState === 'processing' || isApplyingStoredChanges}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
                >
                  <SparklesIcon className="w-3.5 h-3.5" />
                  <span>Apply Changes Now</span>
                </button>
              </div>
            </div>
          )}

          {/* Stored / Retrieved Changes Audio Player & Controls */}
          {storedModificationBlob && modificationState !== 'recording' && (
            <div className="mt-2 p-3 bg-white dark:bg-slate-800/90 rounded-xl border border-blue-200 dark:border-blue-900/60 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3 animate-in fade-in duration-150">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-blue-100 dark:bg-blue-900/50 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                  <FileAudio className="w-5 h-5" />
                </div>
                <div className="min-w-0 truncate">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate max-w-[220px]" title={storedModificationMeta?.name || 'Voice Changes Dictation'}>
                      {storedModificationMeta?.name || 'Voice Changes Dictation'}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                      <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                      Stored in Browser
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
                    {storedModificationMeta?.size ? `${(storedModificationMeta.size / 1024).toFixed(1)} KB` : `${(storedModificationBlob.size / 1024).toFixed(1)} KB`}
                    {storedModificationMeta?.timestamp ? ` • ${new Date(storedModificationMeta.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : ''}
                  </p>
                </div>
              </div>

              {/* Audio playback & action buttons */}
              <div className="flex items-center gap-2 flex-wrap justify-end">
                {storedModificationAudioUrl && (
                  <audio src={storedModificationAudioUrl} controls className="h-7 w-44 sm:w-56" />
                )}

                <button
                  type="button"
                  onClick={handleDownloadChangesAudio}
                  className="p-1.5 text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                  title="Download stored changes audio file"
                  aria-label="Download stored changes audio"
                >
                  <DownloadIcon className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={handleSaveCurrentChangesAudio}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 transition-colors cursor-pointer"
                  title="Save audio safely on this browser/device"
                >
                  <span>Store Audio</span>
                </button>

                <button
                  type="button"
                  onClick={handleApplyStoredChangesAudio}
                  disabled={isApplyingStoredChanges || modificationState === 'processing'}
                  className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-bold rounded-lg bg-blue-600 hover:bg-blue-700 text-white shadow-xs transition-colors disabled:opacity-50 cursor-pointer"
                  title="Re-apply or apply changes to report with this audio"
                >
                  <RotateCcw className={`w-3.5 h-3.5 ${isApplyingStoredChanges ? 'animate-spin' : ''}`} />
                  <span>{isApplyingStoredChanges ? 'Applying...' : 'Apply Changes'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleDiscardStoredChangesAudio}
                  className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer"
                  title="Discard and delete stored changes audio"
                  aria-label="Discard stored changes audio"
                >
                  <TrashIcon className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Banner when audio is stored in database but not yet loaded into active state */}
          {hasPersistedChangesAudio && !storedModificationBlob && modificationState !== 'recording' && (
            <div className="mt-1 p-2.5 bg-indigo-50/80 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 rounded-xl flex items-center justify-between gap-2 text-xs text-indigo-900 dark:text-indigo-200 animate-in fade-in">
              <div className="flex items-center gap-2">
                <FolderDown className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <span>Previously recorded changes audio is preserved in browser storage.</span>
              </div>
              <button
                type="button"
                onClick={handleRetrieveStoredChangesAudio}
                disabled={isRetrievingChangesAudio}
                className="font-bold text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 cursor-pointer"
              >
                <span>{isRetrievingChangesAudio ? 'Retrieving...' : 'Retrieve Stored Audio'}</span>
                <span>→</span>
              </button>
            </div>
          )}
        </div>
        {modificationError && <p className="text-red-500 dark:text-red-400 text-sm mt-2">{modificationError}</p>}
      </div>

    {/* Complex Impression Generator Section */}
    {!isLive && isComplexGeneratorVisible && (
        <div className="mt-6 p-4 border-2 border-dashed rounded-lg bg-slate-50 dark:bg-slate-700/50 dark:border-slate-600">
            {agenticStatus === 'processing' ? (
                <div className="flex flex-col items-center justify-center p-6 text-center">
                    <Spinner className="w-8 h-8 text-purple-600 mb-3" />
                    <p className="font-semibold text-slate-800 dark:text-slate-200">
                        Generating Complex Impression
                    </p>
                    <p className="text-sm font-medium text-purple-600 dark:text-purple-400 mt-2 px-3 py-1.5 rounded-lg bg-purple-50 dark:bg-purple-900/30 border border-purple-200 dark:border-purple-800/50 max-w-lg animate-pulse">
                        {agenticProgressText || 'Running agentic analysis...'}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-2">
                        Active: {getModelDisplayLabel(agenticRoutingState?.activeModel || 'gemini-3.8-flash')}
                        {agenticRoutingState?.fromModel && agenticRoutingState.fromModel !== agenticRoutingState.activeModel
                          ? ` (switched from ${getModelDisplayLabel(agenticRoutingState.fromModel)})`
                          : ''}
                        {' • Automatic backup & retry'}
                    </p>
                </div>
            ) : (
                <>
                    <div className="flex items-start sm:items-center gap-3 flex-col sm:flex-row">
                        <BrainIcon className="w-8 h-8 text-slate-600 dark:text-slate-300 flex-shrink-0" />
                        <div className="flex-grow">
                            <h4 className="font-semibold text-slate-800 dark:text-slate-200">Additional Findings for Complex Impression</h4>
                            <p className="text-sm text-slate-600 dark:text-slate-400">
                                Provide relevant findings from patient history or other reports to generate a more comprehensive impression.
                            </p>
                        </div>
                    </div>
                    <div className="relative mt-4">
                        <textarea
                            value={complexInput}
                            onChange={(e) => setComplexInput(e.target.value)}
                            placeholder="e.g., 'Patient has a history of metastatic lung cancer.' or 'Recent blood work shows elevated white cell count.'"
                            className="w-full p-2 pr-12 border border-slate-300 rounded-md text-sm bg-white text-slate-900 placeholder-slate-400 focus:ring-2 focus:ring-blue-500 focus:outline-none dark:bg-slate-900 dark:text-white dark:border-slate-600 dark:placeholder-slate-400"
                            rows={3}
                            aria-label="Additional findings for complex impression"
                        />
                        <button
                            onClick={handleComplexMicClick}
                            disabled={isTranscribingComplex}
                            className={`absolute bottom-2 right-2 p-1.5 rounded-full text-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                                complexInputRecorder.isRecording
                                ? 'bg-red-600 hover:bg-red-700 animate-pulse'
                                : 'bg-blue-600 hover:bg-blue-700'
                            }`}
                            aria-label={complexInputRecorder.isRecording ? 'Stop dictating' : 'Dictate additional findings'}
                        >
                            {isTranscribingComplex ? <Spinner className="w-5 h-5 text-white" /> : complexInputRecorder.isRecording ? <StopIcon className="w-5 h-5" /> : <MicIcon className="w-5 h-5" />}
                        </button>
                    </div>
                    {agenticError && <p className="text-red-500 dark:text-red-400 text-sm mt-2">{agenticError}</p>}
                    <div className="mt-4 flex justify-end gap-2">
                        <button onClick={() => setIsComplexGeneratorVisible(false)} className="bg-slate-200 text-slate-800 font-bold py-2 px-4 rounded-lg hover:bg-slate-300 dark:bg-slate-600 dark:text-slate-200 dark:hover:bg-slate-500">
                            Cancel
                        </button>
                        <button onClick={handleGenerateComplexImpression} disabled={isTranscribingComplex} className="bg-blue-600 text-white font-bold py-2 px-4 rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed">
                            Generate Impression
                        </button>
                    </div>
                </>
            )}
        </div>
    )}


      {!isLive && (
        <ChatInterface 
          history={chatHistory} 
          isChatting={isChatting} 
          onSendMessage={onSendMessage} 
          selectedModel={selectedModel}
        />
      )}

      <div className="mt-8 pt-6 border-t dark:border-slate-700 flex flex-col sm:flex-row justify-center items-center gap-4 flex-wrap">
        {isLive ? (
            <div className="flex flex-col sm:flex-row items-center gap-3 w-full sm:w-auto justify-center">
                {isPausedLive ? (
                    <button
                        onClick={onResumeLive}
                        className="w-full sm:w-auto flex items-center justify-center gap-2 bg-emerald-600 text-white font-bold py-3 px-6 rounded-full hover:bg-emerald-700 focus:outline-none focus:ring-4 focus:ring-emerald-300 transition-all shadow-md min-h-[48px]"
                        aria-label="Resume Live Session"
                    >
                        <ResumeIcon className="w-5 h-5" />
                        Resume Dictation
                    </button>
                ) : (
                    <button
                        onClick={onPauseLive}
                        className="w-full sm:w-auto flex items-center justify-center gap-2 bg-amber-500 text-white font-bold py-3 px-6 rounded-full hover:bg-amber-600 focus:outline-none focus:ring-4 focus:ring-amber-300 transition-all shadow-md min-h-[48px]"
                        aria-label="Pause Live Session"
                    >
                        <PauseIcon className="w-5 h-5" />
                        Pause Dictation
                    </button>
                )}
                <button
                    onClick={onStopLive}
                    className="w-full sm:w-auto flex items-center justify-center gap-2 bg-red-600 text-white font-bold py-3 px-8 rounded-full hover:bg-red-700 focus:outline-none focus:ring-4 focus:ring-red-300 transition-all duration-300 ease-in-out transform hover:scale-105 shadow-lg min-h-[48px]"
                    aria-label="Stop Live Session"
                >
                    <StopIcon className="w-6 h-6" />
                    Stop Live Dictation
                </button>
            </div>
        ) : (
          <div className="w-full flex flex-col items-center gap-3">
            {continueUnsavedSession && continuationState.status !== 'recording' && (
              <div className="w-full mb-3 p-4 rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-900/30 dark:border-amber-700/60 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-in fade-in duration-200">
                <div className="flex items-center gap-3 text-amber-800 dark:text-amber-200">
                  <WarningIcon className="w-6 h-6 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div>
                    <p className="font-semibold text-sm sm:text-base">
                      Interrupted Continuation Audio Detected
                    </p>
                    <p className="text-xs sm:text-sm text-amber-700 dark:text-amber-300">
                      Found unsaved continuation audio from {new Date(continueUnsavedSession.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })} ({Math.round(continueUnsavedSession.totalBytes / 1024)} KB).
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 justify-end">
                  <button
                    onClick={handleDiscardContinue}
                    disabled={isRecoveringContinue}
                    className="px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-amber-100 dark:hover:bg-amber-800/40 rounded-lg transition-colors cursor-pointer"
                  >
                    Discard
                  </button>
                  <button
                    onClick={handleDownloadRecoveredContinue}
                    disabled={isRecoveringContinue}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs sm:text-sm font-medium text-amber-800 dark:text-amber-200 bg-amber-200/60 dark:bg-amber-800/60 hover:bg-amber-200 rounded-lg transition-colors cursor-pointer"
                  >
                    <DownloadIcon className="w-4 h-4" />
                    Save WAV Audio
                  </button>
                  <button
                    onClick={handleRestoreAndAppendContinue}
                    disabled={isRecoveringContinue}
                    className="px-4 py-1.5 text-xs sm:text-sm font-semibold text-white bg-amber-600 hover:bg-amber-700 dark:bg-amber-600 dark:hover:bg-amber-500 rounded-lg shadow transition-colors cursor-pointer"
                  >
                    {isRecoveringContinue ? 'Restoring...' : 'Restore & Transcribe'}
                  </button>
                </div>
              </div>
            )}
            {continuationState.status === 'idle' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap justify-center items-center gap-2.5 sm:gap-3 w-full">
            <button
              onClick={handleRecordNew}
              className="bg-blue-600 text-white font-bold py-2.5 px-5 rounded-xl hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-opacity-50 transition-all shadow-sm w-full lg:w-auto flex items-center justify-center gap-2 min-h-[44px]"
            >
              <MicIcon className="w-4 h-4" />
              Record New Dictation
            </button>
            <button
              onClick={handleStartContinue}
              disabled={!audioBlob && !mergedContinuationBlob}
              className="bg-emerald-600 text-white font-bold py-2.5 px-5 rounded-xl hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:ring-opacity-50 transition-all shadow-sm w-full lg:w-auto disabled:bg-emerald-300 dark:disabled:bg-emerald-900/40 disabled:cursor-not-allowed flex items-center justify-center gap-2 min-h-[44px]"
            >
              <MicPlusIcon className="w-4 h-4" />
              Continue Dictation
            </button>
            <button
                onClick={() => setIsComplexGeneratorVisible(true)}
                className="bg-purple-600 text-white font-bold py-2.5 px-5 rounded-xl hover:bg-purple-700 focus:outline-none focus:ring-2 focus:ring-purple-500 focus:ring-opacity-50 transition-all shadow-sm w-full lg:w-auto flex items-center justify-center gap-2 min-h-[44px]"
            >
                <BrainIcon className="w-4 h-4" />
                Complex Impression
            </button>
            {expertNotes && (
                <button
                    onClick={handleDownloadExpertNotes}
                    className="bg-teal-600 text-white font-bold py-2.5 px-5 rounded-xl hover:bg-teal-700 focus:outline-none focus:ring-2 focus:ring-teal-500 focus:ring-opacity-50 transition-all shadow-sm w-full lg:w-auto flex items-center justify-center gap-2 min-h-[44px]"
                >
                    <DownloadIcon className="w-4 h-4" />
                    Download Expert Notes
                </button>
            )}
            <button
              onClick={handleDownload}
              disabled={!audioBlob && !mergedContinuationBlob}
              className="bg-slate-600 text-white font-bold py-2.5 px-5 rounded-xl hover:bg-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-500 focus:ring-opacity-50 transition-all shadow-sm disabled:bg-slate-300 dark:disabled:bg-slate-700 disabled:cursor-not-allowed w-full lg:w-auto flex items-center justify-center gap-2 min-h-[44px]"
              title={compactedAudioBlob ? 'Download original unfiltered audio' : 'Download dictated or uploaded audio'}
            >
              <DownloadIcon className="w-4 h-4" />
              {compactedAudioBlob ? 'Download Original Audio' : 'Download Audio'}
            </button>
            {compactedAudioBlob && compactedAudioBlob.size > 0 && (
              <button
                onClick={handleDownloadCompacted}
                className="bg-amber-600 text-white font-bold py-2.5 px-5 rounded-xl hover:bg-amber-700 focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-opacity-50 transition-all shadow-sm w-full lg:w-auto flex items-center justify-center gap-2 min-h-[44px]"
                title={`Download compacted audio (silent pauses removed${prefilterStats?.keptDurationSec ? ` • ${formatPrefilterDuration(prefilterStats.keptDurationSec)}, ` : ' • '}${compactedAudioBlob.size >= 1024 * 1024 ? `${(compactedAudioBlob.size / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(compactedAudioBlob.size / 1024))} KB`})`}
              >
                <DownloadIcon className="w-4 h-4" />
                Download Compacted Audio
              </button>
            )}
            <button
              onClick={handleDownloadHTML}
              disabled={!findings || findings.length === 0}
              className="bg-emerald-700 text-white font-bold py-2.5 px-5 rounded-xl hover:bg-emerald-800 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:ring-opacity-50 transition-all shadow-sm disabled:bg-emerald-300 dark:disabled:bg-emerald-900/40 disabled:cursor-not-allowed w-full lg:w-auto flex items-center justify-center gap-2 min-h-[44px]"
              title={hasMultiplePatients ? 'Download all patients together in one combined HTML file' : 'Download report as HTML'}
            >
              <DownloadIcon className="w-4 h-4" />
              {hasMultiplePatients ? 'Combined HTML' : 'Download HTML'}
            </button>
            {hasMultiplePatients && (
              <>
                <button
                  type="button"
                  onClick={handleDownloadAllPatientsHtml}
                  className="bg-teal-700 text-white font-bold py-2.5 px-5 rounded-xl hover:bg-teal-800 focus:outline-none focus:ring-2 focus:ring-teal-500 focus:ring-opacity-50 transition-all shadow-sm w-full lg:w-auto flex items-center justify-center gap-2 min-h-[44px]"
                >
                  <DownloadIcon className="w-4 h-4" />
                  Download All Separate HTMLs ({patientSegments.length})
                </button>
                <button
                  type="button"
                  onClick={handleDownloadAllPatientsDocx}
                  className="bg-blue-700 text-white font-bold py-2.5 px-5 rounded-xl hover:bg-blue-800 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-opacity-50 transition-all shadow-sm w-full lg:w-auto flex items-center justify-center gap-2 min-h-[44px]"
                >
                  <DownloadIcon className="w-4 h-4" />
                  Download All Separate DOCXs ({patientSegments.length})
                </button>
                <button
                  type="button"
                  onClick={handleDownloadAllPatientsRtf}
                  className="bg-indigo-700 text-white font-bold py-2.5 px-5 rounded-xl hover:bg-indigo-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-opacity-50 transition-all shadow-sm w-full lg:w-auto flex items-center justify-center gap-2 min-h-[44px]"
                >
                  <DownloadIcon className="w-4 h-4" />
                  Download All Separate RTFs ({patientSegments.length})
                </button>
              </>
            )}
          </div>
        ) : null}
        {continuationState.status === 'recording' && (
            <div className="w-full flex items-center justify-center gap-4 bg-red-100 dark:bg-red-900/20 p-3 rounded-xl border border-red-200 dark:border-red-800/40">
              <div className="flex items-center gap-2">
                  <div className="w-3 h-3 bg-red-500 rounded-full animate-ping"></div>
                  <span className="font-semibold text-red-700 dark:text-red-300">Recording additional dictation...</span>
              </div>
              <button
                  onClick={handleStopContinue}
                  className="flex items-center justify-center gap-2 bg-red-600 text-white font-bold py-2 px-5 rounded-lg hover:bg-red-700 active:bg-red-800 focus:outline-none focus:ring-2 focus:ring-red-500 shadow-sm transition-all"
                  aria-label="Stop continuing dictation"
              >
                  <StopIcon className="w-5 h-5"/>
                  Stop
              </button>
            </div>
        )}
        {continuationState.status === 'processing' && (
            <div className="w-full flex flex-col sm:flex-row items-center justify-between gap-3 bg-slate-100 dark:bg-slate-800/90 p-3.5 sm:p-4 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm">
                <div className="flex items-center gap-3">
                    <Spinner className="w-5 h-5 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
                    <div>
                        <span className="font-semibold text-slate-800 dark:text-slate-200 text-sm block">
                            {continuationRoutingState?.fromModel && continuationRoutingState.fromModel !== continuationRoutingState.activeModel
                              ? `Switched to ${getModelDisplayLabel(continuationRoutingState.activeModel)} — appending dictation...`
                              : `Processing new dictation with ${getModelDisplayLabel(continuationRoutingState?.activeModel || selectedModel)}...`}
                        </span>
                        {continuationRoutingState?.fromModel && continuationRoutingState.fromModel !== continuationRoutingState.activeModel && (
                          <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 block">
                            {getModelDisplayLabel(continuationRoutingState.fromModel)} → {getModelDisplayLabel(continuationRoutingState.activeModel)}
                          </span>
                        )}
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                            {isMergingAudio ? 'Merging audio...' : 'Merged audio is ready and available to download.'}
                        </span>
                        <FlexProgressBanner
                          flexProgress={continuationFlexProgress}
                          onSwitchToInstant={() => continuationSwitchCtrlRef.current?.abort()}
                          compact={true}
                          className="mt-2"
                        />
                    </div>
                </div>
                <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto justify-end">
                    <button
                        onClick={handleStartContinue}
                        className="flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white font-bold py-2 px-4 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-400 transition-all shadow-sm text-sm whitespace-nowrap min-h-[40px] w-full sm:w-auto cursor-pointer"
                        title="Dictate additional findings simultaneously while this is processing"
                    >
                        <MicPlusIcon className="w-4 h-4"/>
                        Dictate Next Concurrently
                    </button>
                    {(mergedContinuationBlob || audioBlob) && (
                        <button
                            onClick={() => handleDownloadMerged(mergedContinuationBlob || audioBlob)}
                            className="flex items-center justify-center gap-2 bg-slate-700 hover:bg-slate-800 active:bg-slate-900 text-white font-bold py-2 px-4 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-400 transition-all shadow-sm text-sm whitespace-nowrap min-h-[40px] w-full sm:w-auto cursor-pointer"
                            title="Download the full merged original audio file recorded so far"
                        >
                            <DownloadIcon className="w-4 h-4"/>
                            {compactedAudioBlob ? 'Download Original (Merged)' : 'Download Audio (Merged)'}
                        </button>
                    )}
                    {compactedAudioBlob && compactedAudioBlob.size > 0 && (
                        <button
                            onClick={handleDownloadCompacted}
                            className="flex items-center justify-center gap-2 bg-amber-600 hover:bg-amber-700 active:bg-amber-800 text-white font-bold py-2 px-4 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400 transition-all shadow-sm text-sm whitespace-nowrap min-h-[40px] w-full sm:w-auto cursor-pointer"
                            title="Download compacted audio (silent pauses removed)"
                        >
                            <DownloadIcon className="w-4 h-4"/>
                            Download Compacted Audio
                        </button>
                    )}
                </div>
            </div>
        )}
          </div>
        )}
      </div>
      {continuationState.error && (
        <div className="mt-4 p-3.5 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800/60 rounded-xl flex flex-col sm:flex-row items-center justify-between gap-3">
          <p className="text-sm text-red-600 dark:text-red-400 font-medium" role="alert">{continuationState.error}</p>
          <div className="flex items-center gap-2 flex-wrap">
            {(mergedContinuationBlob || audioBlob) && (
              <button
                onClick={() => handleDownloadMerged(mergedContinuationBlob || audioBlob)}
                className="flex items-center gap-2 bg-slate-700 hover:bg-slate-800 text-white font-semibold py-1.5 px-3.5 rounded-lg text-xs transition-colors shadow-sm whitespace-nowrap"
              >
                <DownloadIcon className="w-3.5 h-3.5"/>
                {compactedAudioBlob ? 'Download Original (Merged)' : 'Download Audio (Merged)'}
              </button>
            )}
            {compactedAudioBlob && compactedAudioBlob.size > 0 && (
              <button
                onClick={handleDownloadCompacted}
                className="flex items-center gap-2 bg-amber-600 hover:bg-amber-700 text-white font-semibold py-1.5 px-3.5 rounded-lg text-xs transition-colors shadow-sm whitespace-nowrap"
              >
                <DownloadIcon className="w-3.5 h-3.5"/>
                Download Compacted Audio
              </button>
            )}
          </div>
        </div>
      )}
      </div>

      {multiSelectMode && (
          <div
            className="fixed left-1/2 -translate-x-1/2 z-40 bg-slate-900/95 dark:bg-slate-800/95 text-white rounded-2xl sm:rounded-full shadow-2xl border border-slate-700/80 flex flex-wrap sm:flex-nowrap items-center justify-center gap-2 sm:gap-3 px-3 sm:px-4 py-2 transition-all duration-300 ease-in-out backdrop-blur-xs max-w-[calc(100vw-1rem)] w-max"
            style={{ bottom: 'max(0.875rem, env(safe-area-inset-bottom, 0px))' }}
          >
            <div className="flex items-center gap-1.5">
              <CheckSquare className="w-4 h-4 text-blue-400 shrink-0" />
              <p className="text-xs sm:text-sm font-semibold whitespace-nowrap">
                {selectedIndices.size}/{getValidFindingIndices().size} selected
              </p>
            </div>
            <button
              type="button"
              onClick={selectedIndices.size === getValidFindingIndices().size ? handleDeselectAll : handleSelectAll}
              className="text-xs bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 px-2.5 py-1 rounded-full font-medium transition-colors cursor-pointer whitespace-nowrap"
            >
              {selectedIndices.size === getValidFindingIndices().size ? 'Deselect All' : 'Select All'}
            </button>
            {selectedIndices.size > 0 && selectedIndices.size < getValidFindingIndices().size && (
              <button
                type="button"
                onClick={handleDeselectAll}
                className="text-xs bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 px-2.5 py-1 rounded-full font-medium transition-colors cursor-pointer whitespace-nowrap"
                title="Clear selected findings"
              >
                Clear
              </button>
            )}
            <div className="h-4 w-[1px] bg-slate-700"></div>
            <label htmlFor="multi-select-toggle-single" className="flex items-center cursor-pointer select-none">
              <span className="mr-2 text-xs font-semibold text-slate-400">Done</span>
              <div className="relative">
                <input 
                  type="checkbox" 
                  id="multi-select-toggle-single" 
                  className="sr-only peer" 
                  checked={multiSelectMode}
                  onChange={() => {
                    setMultiSelectMode(false);
                    setSelectedIndices(new Set<number>());
                    setSelectionSnippets({});
                  }}
                />
                <div className="w-11 h-6 bg-slate-700 rounded-full peer-checked:bg-blue-600 transition-colors border border-slate-600"></div>
                <div className="absolute left-1 top-1 bg-white w-4 h-4 rounded-full transition-transform peer-checked:translate-x-5 shadow-xs"></div>
              </div>
            </label>
          </div>
      )}

      {/* Paste Text Modal for Dictating Changes */}
      <PasteTextModal
        isOpen={isModificationPasteModalOpen}
        onClose={() => setIsModificationPasteModalOpen(false)}
        initialText={modificationClipboardPastedText}
        onProcessSingle={(files: File[]) => {
          setStagedModificationFiles(prev => [...prev, ...files]);
          setIsModificationPasteModalOpen(false);
          setModificationClipboardPastedText('');
          showNotification(`Added ${files.length} text/file item(s) for report changes`);
        }}
        mode="single"
      />
    </div>
  );
};

export default ResultsDisplay;
