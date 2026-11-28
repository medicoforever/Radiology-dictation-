import React, { useState, useEffect, useRef } from 'react';
import { useAudioRecorder } from '../hooks/useAudioRecorder';
import {
  parseAutonomousAudioDictation,
  parseAutonomousFeedbackDictation,
  executeAutonomousPlan,
  AutonomousExecutionResult,
  AutonomousExecutionPlan,
  AutonomousAttachedFile
} from '../services/autonomousAgentService';
import type { RoutingProgressUpdate, FlexProgressUpdate } from '../services/geminiService';
import {
  FlexProgressBanner,
  BillingMicGuardBanner,
  checkMicRecordingAllowed,
  useBillingAndGatewayStatus,
} from './ResultsDisplay';
import type { HelpGuideTab } from './HelpGuideModal';
import type { DocxTemplateData } from './ui/CustomPromptInput';
import { SaveResult } from '../services/googleDriveService';
import { triggerAudioDownload } from '../services/audioMerger';
import {
  AudioPrefilterStats,
  combineAudioBlobsToCompact,
  downloadCompactedAudioBlob,
  formatPrefilterDuration,
} from '../services/audioPrefilterService';
import MicIcon from './icons/MicIcon';
import StopIcon from './icons/StopIcon';
import PauseIcon from './icons/PauseIcon';
import ResumeIcon from './icons/ResumeIcon';
import MicPencilIcon from './icons/MicPencilIcon';
import SparklesIcon from './icons/SparklesIcon';
import WarningIcon from './icons/WarningIcon';
import DownloadIcon from './icons/DownloadIcon';
import UploadIcon from './icons/UploadIcon';
import CopyIcon from './icons/CopyIcon';
import PencilIcon from './icons/PencilIcon';
import { AVAILABLE_MODELS, getModelDisplayLabel } from '../constants';
import { ALL_RADNITO_TEMPLATES } from '../services/builtInTemplates';
import { getDynamicTemplateStats } from '../services/templateStorage';
import { markTabActive, getTabId, getSingleModeStorageKey, getBatchModeStorageKey } from '../services/storageService';
import { downloadFile, findingsToRichHtml, generateRtfDocument } from '../services/docxService';
import { generateSingleDictationHTML } from '../services/htmlGenerator';

interface AutonomousModeViewProps {
  selectedModel: string;
  singleFindingsCount?: number;
  onApplySingleReport?: (
    findings: string[], 
    patientName: string, 
    audioBlob?: Blob | null,
    customImages?: Array<{ data: string; mimeType: string }>,
    extraFiles?: File[],
    customPrompt?: string,
    customDocx?: DocxTemplateData | null,
    templateUsed?: string
  ) => void;
  onApplyBatchReports: (batches: Array<{
    id?: string;
    name: string;
    findings: string[];
    audioBlobs: Blob[];
    compactedAudioBlob?: Blob | null;
    prefilterStats?: AudioPrefilterStats | null;
    selectedModel: string;
    customPrompt?: string;
    customDocx?: DocxTemplateData | null;
    customImages?: Array<{ data: string; mimeType: string }>;
    extraFiles?: File[];
  }>) => void;
  onNavigateToSingle?: () => void;
  onNavigateToBatch: () => void;
  onSaveToDrive?: (result: SaveResult) => void;
  isExperimentalAudioFilterEnabled?: boolean;
  onAutoSyncGlobalModel?: (winningModel: string, requestedModel: string) => void;
  onOpenApiKeyModal?: () => void;
  onOpenHelpGuide?: (tab?: HelpGuideTab) => void;
  onSelectModel?: (model: string) => void;
}

export const AutonomousModeView: React.FC<AutonomousModeViewProps> = ({
  selectedModel,
  singleFindingsCount = 0,
  onApplySingleReport,
  onApplyBatchReports,
  onNavigateToSingle,
  onNavigateToBatch,
  onSaveToDrive,
  isExperimentalAudioFilterEnabled = false,
  onAutoSyncGlobalModel,
  onOpenApiKeyModal,
  onOpenHelpGuide,
  onSelectModel,
}) => {
  const billingStatus = useBillingAndGatewayStatus();
  const {
    isRecording,
    recordingDuration,
    startRecording,
    stopRecording,
  } = useAudioRecorder('autonomous');

  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [compactedAudioBlob, setCompactedAudioBlob] = useState<Blob | null>(null);
  const [prefilterStats, setPrefilterStats] = useState<AudioPrefilterStats | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [executionStep, setExecutionStep] = useState<string>('');
  const [routingUpdate, setRoutingUpdate] = useState<RoutingProgressUpdate | null>(null);
  const [mainFlexProgress, setMainFlexProgress] = useState<FlexProgressUpdate | null>(null);
  const mainSwitchCtrlRef = useRef<AbortController | null>(null);
  const [executionResult, setExecutionResult] = useState<AutonomousExecutionResult | null>(null);
  const [lastPlan, setLastPlan] = useState<AutonomousExecutionPlan | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Agent State modal
  const [showAgentStateModal, setShowAgentStateModal] = useState(false);
  const [activeModalTab, setActiveModalTab] = useState<'json' | 'markdown'>('json');
  const [copiedState, setCopiedState] = useState(false);

  // Workspace context stats
  const [batchCount, setBatchCount] = useState<number>(0);
  const [singleModeStatus, setSingleModeStatus] = useState<'Empty' | 'Active'>('Empty');
  const [templateStats, setTemplateStats] = useState<{
    totalCount: number;
    builtInCount: number;
    customCount: number;
  }>({
    totalCount: ALL_RADNITO_TEMPLATES.length, // 300 built-in templates
    builtInCount: ALL_RADNITO_TEMPLATES.length,
    customCount: 0,
  });
  const templateCount = templateStats.totalCount;

  // Staged files attached to the autonomous session
  const [attachedFiles, setAttachedFiles] = useState<AutonomousAttachedFile[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const audioUploadInputRef = useRef<HTMLInputElement>(null);

  // Dedicated recorder and state for Autonomous Feedback / Dictate Changes
  const feedbackRecorder = useAudioRecorder('autonomous_feedback');
  const [feedbackRecordedBlob, setFeedbackRecordedBlob] = useState<Blob | null>(null);
  const [feedbackAudioUrl, setFeedbackAudioUrl] = useState<string | null>(null);
  const [feedbackTextInput, setFeedbackTextInput] = useState('');
  const [isProcessingFeedback, setIsProcessingFeedback] = useState(false);
  const [feedbackStep, setFeedbackStep] = useState<string>('');
  const [feedbackRoutingUpdate, setFeedbackRoutingUpdate] = useState<RoutingProgressUpdate | null>(null);
  const [feedbackFlexProgress, setFeedbackFlexProgress] = useState<FlexProgressUpdate | null>(null);
  const feedbackSwitchCtrlRef = useRef<AbortController | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSuccessMessage, setFeedbackSuccessMessage] = useState<string | null>(null);
  const feedbackAudioUploadInputRef = useRef<HTMLInputElement>(null);
  const feedbackFileInputRef = useRef<HTMLInputElement>(null);

  // Drag and Drop state
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  // Text Note Composer / Editor modal
  const [isTextModalOpen, setIsTextModalOpen] = useState(false);
  const [textNoteTitle, setTextNoteTitle] = useState('');
  const [textNoteAlias, setTextNoteAlias] = useState('');
  const [textNoteContent, setTextNoteContent] = useState('');
  const [editingFileId, setEditingFileId] = useState<string | null>(null);

  // Expanded report cards and copy states for viewing full reports inside Autonomous Mode
  const [expandedReports, setExpandedReports] = useState<Record<number, boolean>>({});
  const [copiedReportIndex, setCopiedReportIndex] = useState<number | null>(null);

  const toggleExpandReport = (idx: number) => {
    setExpandedReports(prev => ({
      ...prev,
      [idx]: prev[idx] === undefined ? false : !prev[idx]
    }));
  };

  const sanitizeExportFileName = (name: string, idx: number): string => {
    const cleaned = (name || `patient-${idx + 1}`)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return cleaned || `patient-${idx + 1}`;
  };

  const handleDownloadPatientHtml = (bp: { name: string; findings: string[] }, idx: number) => {
    if (!bp.findings || bp.findings.length === 0) return;
    const html = generateSingleDictationHTML(bp.findings);
    const base = sanitizeExportFileName(bp.name, idx);
    downloadFile(html, `${base}.html`, 'text/html;charset=utf-8');
  };

  const handleDownloadPatientRtf = (bp: { name: string; findings: string[] }, idx: number) => {
    if (!bp.findings || bp.findings.length === 0) return;
    const richHtml = findingsToRichHtml(bp.findings);
    const rtf = generateRtfDocument(richHtml, bp.name || `Patient ${idx + 1}`);
    const base = sanitizeExportFileName(bp.name, idx);
    downloadFile(rtf, `${base}.rtf`, 'application/rtf');
  };

  const handleDownloadAllPatientsHtml = () => {
    if (!executionResult?.batchPatients) return;
    executionResult.batchPatients.forEach((bp, idx) => {
      if (!bp.findings || bp.findings.length === 0) return;
      setTimeout(() => handleDownloadPatientHtml(bp, idx), idx * 180);
    });
  };

  const handleDownloadAllPatientsRtf = () => {
    if (!executionResult?.batchPatients) return;
    executionResult.batchPatients.forEach((bp, idx) => {
      if (!bp.findings || bp.findings.length === 0) return;
      setTimeout(() => handleDownloadPatientRtf(bp, idx), idx * 180);
    });
  };

  const handleCopyReport = async (findings: string[], idx: number) => {
    try {
      const text = findings.map(f => {
        if (f.includes('###')) {
          const parts = f.split('###');
          const title = parts[0].trim();
          const points = parts.slice(1).map(p => {
            const clean = p.replace(/^BOLD::/i, '').replace(/^(?:•|&bull;|&#8226;|[-*]|\s)+/, '').trim();
            return `• ${clean}`;
          }).join('\n');
          return `${title}\n${points}`;
        }
        return f;
      }).join('\n\n');
      await navigator.clipboard.writeText(text);
      setCopiedReportIndex(idx);
      setTimeout(() => setCopiedReportIndex(null), 2000);
    } catch (err) {
      console.warn('Could not copy report:', err);
    }
  };

  const renderFindingLine = (finding: string, idx: number) => {
    if (finding.includes('###')) {
      const parts = finding.split('###');
      const title = parts[0].trim();
      const isImpression = title.toUpperCase().startsWith('IMPRESSION');
      const points = parts.slice(1).map(p => p.trim()).filter(Boolean);

      return (
        <div key={idx} className="my-2 p-3 rounded-lg bg-slate-900/80 border border-slate-800">
          <span className="font-bold uppercase tracking-wider text-slate-100 underline text-xs sm:text-sm">
            {title}
          </span>
          <div className="mt-2 space-y-1.5 pl-1">
            {points.map((pt, pIdx) => {
              const cleanPt = pt.replace(/^BOLD::/i, '').trim();
              const textWithoutBullet = cleanPt.replace(/^(?:•|&bull;|&#8226;|[-*]|\s)+/, '').trim();
              const isNoBullet = isImpression && (/^\[NO_BULLET\]/i.test(pt) || /^findings\s+(?:are\s+)?s\/?o/i.test(textWithoutBullet));
              if (isNoBullet) {
                return (
                  <div key={pIdx} className="font-bold text-slate-200">
                    {textWithoutBullet}
                  </div>
                );
              }
              return (
                <div key={pIdx} className="font-bold text-slate-200 flex items-start gap-2">
                  <span className="select-none text-slate-400 shrink-0">•</span>
                  <span className="flex-1">{textWithoutBullet}</span>
                </div>
              );
            })}
          </div>
        </div>
      );
    }

    const isHeading = /^[A-Z0-9 /&_-]+:/.test(finding.trim()) && !finding.trim().includes('\n');
    if (isHeading) {
      const colonIdx = finding.indexOf(':');
      const headerTitle = finding.slice(0, colonIdx + 1);
      const rest = finding.slice(colonIdx + 1).trim();

      return (
        <div key={idx} className="my-2 text-xs sm:text-sm text-slate-300 leading-relaxed">
          <span className="font-bold text-slate-100 underline uppercase">{headerTitle}</span>
          {rest && <span className="ml-2 font-normal text-slate-200">{rest}</span>}
        </div>
      );
    }

    return (
      <div key={idx} className="my-1.5 text-xs sm:text-sm text-slate-200 leading-relaxed">
        {finding}
      </div>
    );
  };

  // Restore autonomous session from sessionStorage on mount (tab-scoped)
  useEffect(() => {
    const curTabId = getTabId();
    try {
      const raw = sessionStorage.getItem(`raddoc_auto_session_${curTabId}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.lastPlan && parsed.executionResult) {
          setLastPlan(parsed.lastPlan);
          setExecutionResult(parsed.executionResult);
          if (parsed.feedbackSuccessMessage) {
            setFeedbackSuccessMessage(parsed.feedbackSuccessMessage);
          }
        }
      }
    } catch (e) {
      console.warn("Could not restore autonomous session:", e);
    }
  }, []);

  // Persist autonomous session to sessionStorage whenever plan or result updates
  useEffect(() => {
    const curTabId = getTabId();
    if (lastPlan && executionResult) {
      try {
        const autoSessionData = {
          lastPlan,
          executionResult,
          feedbackSuccessMessage,
        };
        sessionStorage.setItem(`raddoc_auto_session_${curTabId}`, JSON.stringify(autoSessionData));
      } catch (e) {
        console.warn("Could not persist autonomous session:", e);
      }
    }
  }, [lastPlan, executionResult, feedbackSuccessMessage]);

  // Sync workspace stats from localStorage
  useEffect(() => {
    const curTabId = getTabId();
    try {
      const curBatchKey = getBatchModeStorageKey(curTabId);
      const rawBatches = localStorage.getItem(curBatchKey) || localStorage.getItem('radiologyDictationBatchMode');
      if (rawBatches) {
        const parsed = JSON.parse(rawBatches);
        if (Array.isArray(parsed)) {
          setBatchCount(parsed.length);
        }
      } else {
        setBatchCount(0);
      }
    } catch {
      setBatchCount(0);
    }

    try {
      const curSingleKey = getSingleModeStorageKey(curTabId);
      const rawSingle = localStorage.getItem(curSingleKey) || localStorage.getItem('radiologyDictationSingleMode');
      if (rawSingle) {
        const parsed = JSON.parse(rawSingle);
        if (parsed && ((parsed.findings && parsed.findings.length > 0) || parsed.patientName || (parsed.impression && parsed.impression.length > 0))) {
          setSingleModeStatus('Active');
        } else {
          setSingleModeStatus(singleFindingsCount > 0 ? 'Active' : 'Empty');
        }
      } else if (singleFindingsCount > 0) {
        setSingleModeStatus('Active');
      } else {
        setSingleModeStatus('Empty');
      }
    } catch {
      setSingleModeStatus(singleFindingsCount > 0 ? 'Active' : 'Empty');
    }
  }, [singleFindingsCount, executionResult]);

  // Dynamically load template stats (300 authoritative built-in templates + user-uploaded custom templates)
  useEffect(() => {
    let isMounted = true;
    const fetchTemplateStats = async () => {
      try {
        const stats = await getDynamicTemplateStats();
        if (isMounted) {
          setTemplateStats({
            totalCount: stats.totalCount,
            builtInCount: stats.builtInCount,
            customCount: stats.customCount,
          });
        }
      } catch (err) {
        console.warn('Error fetching dynamic template stats:', err);
      }
    };

    fetchTemplateStats();

    // Listen for template upload / deletion events across the app in real time
    const handleTemplatesChanged = () => {
      fetchTemplateStats();
    };

    window.addEventListener('radiology_templates_updated', handleTemplatesChanged);
    return () => {
      isMounted = false;
      window.removeEventListener('radiology_templates_updated', handleTemplatesChanged);
    };
  }, []);

  // Format recording timer: mm:ss
  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  // Clean up object URL when blob changes
  useEffect(() => {
    if (recordedBlob) {
      const url = URL.createObjectURL(recordedBlob);
      setAudioUrl(url);
      return () => URL.revokeObjectURL(url);
    } else {
      setAudioUrl(null);
    }
  }, [recordedBlob]);

  // Clean up object URL when feedback audio blob changes
  useEffect(() => {
    if (feedbackRecordedBlob) {
      const url = URL.createObjectURL(feedbackRecordedBlob);
      setFeedbackAudioUrl(url);
      return () => URL.revokeObjectURL(url);
    } else {
      setFeedbackAudioUrl(null);
    }
  }, [feedbackRecordedBlob]);

  // Sync recorder errors
  useEffect(() => {
    if (feedbackRecorder.error) {
      setFeedbackError(feedbackRecorder.error);
    }
  }, [feedbackRecorder.error]);

  // Global paste handler to automatically capture files or text notes
  useEffect(() => {
    const handleGlobalPaste = async (e: ClipboardEvent) => {
      const activeEl = document.activeElement;
      const isInput = activeEl?.tagName === 'INPUT' || activeEl?.tagName === 'TEXTAREA';
      if (isInput) return; // Allow normal typing in inputs

      if (e.clipboardData?.files && e.clipboardData.files.length > 0) {
        e.preventDefault();
        const files = Array.from(e.clipboardData.files);
        await addFilesToState(files);
        return;
      }

      const text = e.clipboardData?.getData('text');
      if (text && text.trim()) {
        e.preventDefault();
        setEditingFileId(null);
        setTextNoteContent(text);
        const firstLine = text.trim().split('\n')[0].slice(0, 24).replace(/[^a-zA-Z0-9_\- ]/g, '').trim();
        setTextNoteTitle(firstLine ? `${firstLine}.txt` : `Pasted_Note_${attachedFiles.length + 1}.txt`);
        setTextNoteAlias('Prior Report');
        setIsTextModalOpen(true);
      }
    };

    window.addEventListener('paste', handleGlobalPaste);
    return () => window.removeEventListener('paste', handleGlobalPaste);
  }, [attachedFiles.length]);

  // Add files to state with automatic text detection
  const addFilesToState = async (files: File[]) => {
    const startIndex = attachedFiles.length;
    const newItems: AutonomousAttachedFile[] = [];

    for (let idx = 0; idx < files.length; idx++) {
      const file = files[idx];
      let textContent: string | undefined = undefined;
      let isTextNote = false;

      // Detect plain text, markdown, json, csv, rtf files and read snippet
      if (file.type.startsWith('text/') || file.name.endsWith('.txt') || file.name.endsWith('.md') || file.name.endsWith('.json') || file.name.endsWith('.csv')) {
        try {
          textContent = await file.text();
          isTextNote = true;
        } catch {
          // ignore
        }
      }

      newItems.push({
        id: `auto_file_${Date.now()}_${idx}`,
        file,
        index: startIndex + idx + 1,
        alias: '',
        textContent,
        isTextNote
      });
    }

    setAttachedFiles(prev => [...prev, ...newItems]);
  };

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []) as File[];
    if (files.length > 0) {
      await addFilesToState(files);
    }
    if (e.target) e.target.value = '';
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);

    const files = Array.from(e.dataTransfer.files || []) as File[];
    if (files.length > 0) {
      await addFilesToState(files);
    }
  };

  const handlePasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text && text.trim()) {
        setTextNoteContent(text);
        if (!textNoteTitle.trim()) {
          const firstLine = text.trim().split('\n')[0].slice(0, 24).replace(/[^a-zA-Z0-9_\- ]/g, '').trim();
          setTextNoteTitle(firstLine ? `${firstLine}.txt` : `Pasted_Note_${attachedFiles.length + 1}.txt`);
        }
        if (!textNoteAlias.trim()) {
          setTextNoteAlias('Prior Report');
        }
      }
    } catch (err) {
      console.warn('Clipboard read permission unavailable or denied:', err);
    }
  };

  const handleSaveTextNote = () => {
    if (!textNoteContent.trim()) return;

    if (editingFileId) {
      // Update existing text note
      setAttachedFiles(prev => prev.map(f => {
        if (f.id === editingFileId) {
          const finalTitle = textNoteTitle.trim() || f.file.name;
          const fileName = finalTitle.includes('.') ? finalTitle : `${finalTitle}.txt`;
          const updatedBlob = new Blob([textNoteContent], { type: 'text/plain;charset=utf-8' });
          const updatedFile = new File([updatedBlob], fileName, { type: 'text/plain', lastModified: Date.now() });
          return {
            ...f,
            file: updatedFile,
            alias: textNoteAlias.trim() || f.alias,
            textContent: textNoteContent,
            isTextNote: true
          };
        }
        return f;
      }));
    } else {
      // Create new text note
      const count = attachedFiles.length + 1;
      const defaultTitle = `Clinical_Note_${count}.txt`;
      const rawTitle = textNoteTitle.trim() || defaultTitle;
      const fileName = rawTitle.includes('.') ? rawTitle : `${rawTitle}.txt`;
      const blob = new Blob([textNoteContent], { type: 'text/plain;charset=utf-8' });
      const file = new File([blob], fileName, { type: 'text/plain', lastModified: Date.now() });

      const newNote: AutonomousAttachedFile = {
        id: `auto_file_${Date.now()}_note`,
        file,
        index: count,
        alias: textNoteAlias.trim() || (textNoteTitle.trim() ? textNoteTitle.trim().replace(/\.[^/.]+$/, "") : 'Clinical Note'),
        textContent: textNoteContent,
        isTextNote: true
      };

      setAttachedFiles(prev => [...prev, newNote]);
    }

    setTextNoteTitle('');
    setTextNoteAlias('');
    setTextNoteContent('');
    setEditingFileId(null);
    setIsTextModalOpen(false);
  };

  const handleOpenEditTextNote = (item: AutonomousAttachedFile) => {
    setEditingFileId(item.id);
    setTextNoteTitle(item.file.name);
    setTextNoteAlias(item.alias || '');
    setTextNoteContent(item.textContent || '');
    setIsTextModalOpen(true);
  };

  const handleUpdateAlias = (id: string, alias: string) => {
    setAttachedFiles(prev => prev.map(f => f.id === id ? { ...f, alias } : f));
  };

  const handleRemoveFile = (id: string) => {
    setAttachedFiles(prev => {
      const remaining = prev.filter(f => f.id !== id);
      return remaining.map((f, idx) => ({ ...f, index: idx + 1 }));
    });
  };

  const handleStartRecording = async () => {
    const micCheck = checkMicRecordingAllowed(selectedModel);
    if (!micCheck.allowed) {
      setErrorMessage(micCheck.reason);
      return;
    }
    setErrorMessage(null);
    setExecutionResult(null);
    setRecordedBlob(null);
    setCompactedAudioBlob(null);
    setPrefilterStats(null);
    setFeedbackRecordedBlob(null);
    setFeedbackTextInput('');
    setFeedbackError(null);
    setFeedbackSuccessMessage(null);
    try {
      await startRecording();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Could not access microphone.');
    }
  };

  const handleStopRecording = async () => {
    try {
      const blob = await stopRecording();
      setRecordedBlob(blob);
      setCompactedAudioBlob(null);
      setPrefilterStats(null);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to capture audio recording.');
    }
  };

  const handleAudioUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setRecordedBlob(file);
      setCompactedAudioBlob(null);
      setPrefilterStats(null);
      setExecutionResult(null);
      setErrorMessage(null);
      setFeedbackRecordedBlob(null);
      setFeedbackTextInput('');
      setFeedbackError(null);
      setFeedbackSuccessMessage(null);
    }
    if (e.target) e.target.value = '';
  };

  const handleDownloadLastAudio = () => {
    if (recordedBlob) {
      triggerAudioDownload(
        recordedBlob,
        compactedAudioBlob ? 'autonomous-dictation-original' : 'autonomous-dictation'
      );
    } else {
      setErrorMessage('No voice audio captured yet in this session. Start dictation or upload an audio file first.');
    }
  };

  const handleDownloadCompactedAudio = () => {
    downloadCompactedAudioBlob(compactedAudioBlob, 'autonomous-dictation-compacted-vad');
  };

  const handleExecuteAutonomousSession = async () => {
    if (!recordedBlob) return;

    setIsProcessing(true);
    setErrorMessage(null);
    setExecutionResult(null);
    setCompactedAudioBlob(null);
    setPrefilterStats(null);
    setFeedbackRecordedBlob(null);
    setFeedbackTextInput('');
    setFeedbackError(null);
    setFeedbackSuccessMessage(null);
    setRoutingUpdate({
      requestedModel: selectedModel,
      activeModel: selectedModel,
      phase: 'attempting',
    });

    markTabActive('processing');
    const heartbeatTimer = setInterval(() => {
      markTabActive('processing');
    }, 3000);

    try {
      let sessionCompactedBlob: Blob | null = null;
      let sessionPrefilterStats: AudioPrefilterStats | null = null;
      let effectiveModel = selectedModel;
      const modelDisplayName = getModelDisplayLabel(selectedModel);
      setExecutionStep(
        isExperimentalAudioFilterEnabled
          ? `Pre-trimming audio (VAD Ogg/Opus 32 kbps) & analyzing with ${modelDisplayName}...`
          : `Analyzing spoken audio with ${modelDisplayName}...`
      );
      const handleSessionRoutingUpdate = (u: RoutingProgressUpdate) => {
        setRoutingUpdate(u);
        if (u.fromModel && u.fromModel !== u.activeModel) {
          setExecutionStep(`Switched to ${getModelDisplayLabel(u.activeModel)} — analyzing spoken audio...`);
        } else if (u.phase === 'attempting') {
          setExecutionStep(`Analyzing spoken audio with ${getModelDisplayLabel(u.activeModel)}...`);
        }
      };
      const parseSwitchCtrl = new AbortController();
      mainSwitchCtrlRef.current = parseSwitchCtrl;
      setMainFlexProgress(null);
      const plan: AutonomousExecutionPlan = await parseAutonomousAudioDictation(
        recordedBlob,
        selectedModel,
        attachedFiles,
        {
          preFilterAudio: Boolean(isExperimentalAudioFilterEnabled),
          onAudioPrefiltered: ({ compactedAudioBlob: compacted, stats }) => {
            sessionCompactedBlob = compacted;
            sessionPrefilterStats = stats;
            setCompactedAudioBlob(compacted);
            setPrefilterStats(stats);
          },
          onRoutingUpdate: handleSessionRoutingUpdate,
          onFlexProgress: setMainFlexProgress,
          switchToInstantSignal: parseSwitchCtrl.signal,
          onModelResolved: ({ winningModel }) => {
            if (winningModel) effectiveModel = winningModel;
          },
        }
      );
      if (plan.winningModel) {
        effectiveModel = plan.winningModel;
      }
      setLastPlan(plan);

      setExecutionStep(`Correlating patients, handing over files & merging templates (${getModelDisplayLabel(effectiveModel)})...`);
      const execSwitchCtrl = new AbortController();
      mainSwitchCtrlRef.current = execSwitchCtrl;
      setMainFlexProgress(null);
      const result = await executeAutonomousPlan(plan, {
        selectedModel: effectiveModel,
        audioBlob: recordedBlob,
        compactedAudioBlob: sessionCompactedBlob,
        prefilterStats: sessionPrefilterStats,
        attachedFiles,
        onApplyBatchReports,
        onDriveSaved: onSaveToDrive,
        onFlexProgress: setMainFlexProgress,
        switchToInstantSignal: execSwitchCtrl.signal,
        onRoutingUpdate: (u) => {
          setRoutingUpdate(u);
          if (u.fromModel && u.fromModel !== u.activeModel) {
            setExecutionStep(`Switched to ${getModelDisplayLabel(u.activeModel)} — finishing template merge & dispatch...`);
          }
        },
        onModelResolved: ({ winningModel }) => {
          if (winningModel) effectiveModel = winningModel;
        },
      });

      const finalWinningModel = result.winningModel || effectiveModel;
      if (finalWinningModel && finalWinningModel !== selectedModel && AVAILABLE_MODELS.some(m => m.value === finalWinningModel)) {
        onAutoSyncGlobalModel?.(finalWinningModel, selectedModel);
      }

      if (!result.success) {
        setErrorMessage(result.error || 'Autonomous execution failed.');
      } else {
        setExecutionResult(result);
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to parse and execute autonomous instructions.');
    } finally {
      clearInterval(heartbeatTimer);
      markTabActive('idle');
      mainSwitchCtrlRef.current = null;
      setMainFlexProgress(null);
      setIsProcessing(false);
      setExecutionStep('');
      setRoutingUpdate(null);
    }
  };

  const handleResetSession = () => {
    const curTabId = getTabId();
    try {
      sessionStorage.removeItem(`raddoc_auto_session_${curTabId}`);
    } catch (_) {}
    setRecordedBlob(null);
    setCompactedAudioBlob(null);
    setPrefilterStats(null);
    setExecutionResult(null);
    setLastPlan(null);
    setErrorMessage(null);
    setFeedbackRecordedBlob(null);
    setFeedbackTextInput('');
    setFeedbackError(null);
    setFeedbackSuccessMessage(null);
    setAttachedFiles([]);
    setExpandedReports({});
    setCopiedReportIndex(null);
  };

  const handleStartFeedbackRecording = async () => {
    const micCheck = checkMicRecordingAllowed(selectedModel);
    if (!micCheck.allowed) {
      setFeedbackError(micCheck.reason);
      return;
    }
    setFeedbackError(null);
    setFeedbackSuccessMessage(null);
    setFeedbackRecordedBlob(null);
    try {
      await feedbackRecorder.startRecording();
    } catch (err: any) {
      setFeedbackError(err?.message || 'Could not access microphone for feedback.');
    }
  };

  const handleStopFeedbackRecording = async () => {
    try {
      const blob = await feedbackRecorder.stopRecording();
      setFeedbackRecordedBlob(blob);
    } catch (err: any) {
      setFeedbackError(err?.message || 'Failed to capture feedback audio.');
    }
  };

  const handleStopAndApplyFeedbackRecording = async () => {
    try {
      const blob = await feedbackRecorder.stopRecording();
      setFeedbackRecordedBlob(blob);
      if (blob && blob.size > 0) {
        await handleExecuteFeedback(blob, feedbackTextInput);
      }
    } catch (err: any) {
      setFeedbackError(err?.message || 'Failed to capture feedback audio.');
    }
  };

  const handleFeedbackAudioUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setFeedbackRecordedBlob(file);
      setFeedbackError(null);
      setFeedbackSuccessMessage(null);
    }
    if (e.target) e.target.value = '';
  };

  const handleExecuteFeedback = async (
    overrideAudioBlob?: Blob | null,
    overrideText?: string
  ) => {
    const audioToUse = overrideAudioBlob !== undefined ? overrideAudioBlob : feedbackRecordedBlob;
    const textToUse = overrideText !== undefined ? overrideText : feedbackTextInput;

    if (!audioToUse && (!textToUse || !textToUse.trim())) {
      setFeedbackError('Please dictate changes, upload an audio clip, or type written instructions first.');
      return;
    }

    if (!lastPlan || !executionResult) {
      setFeedbackError('No active execution plan or reports found to modify.');
      return;
    }

    setIsProcessingFeedback(true);
    setFeedbackError(null);
    setFeedbackSuccessMessage(null);
    setFeedbackRoutingUpdate({
      requestedModel: selectedModel,
      activeModel: selectedModel,
      phase: 'attempting',
    });

    try {
      let nextCompactedBlob: Blob | null = compactedAudioBlob;
      let nextPrefilterStats: AudioPrefilterStats | null = prefilterStats;
      let effectiveModel = selectedModel;
      setFeedbackStep(`Analyzing feedback dictation with ${getModelDisplayLabel(selectedModel)}...`);
      const handleFeedbackRouting = (u: RoutingProgressUpdate) => {
        setFeedbackRoutingUpdate(u);
        if (u.fromModel && u.fromModel !== u.activeModel) {
          setFeedbackStep(`Switched to ${getModelDisplayLabel(u.activeModel)} — analyzing feedback dictation...`);
        } else if (u.phase === 'attempting') {
          setFeedbackStep(`Analyzing feedback dictation with ${getModelDisplayLabel(u.activeModel)}...`);
        }
      };
      const fbParseCtrl = new AbortController();
      feedbackSwitchCtrlRef.current = fbParseCtrl;
      setFeedbackFlexProgress(null);
      const updatedPlan = await parseAutonomousFeedbackDictation(
        lastPlan,
        executionResult,
        audioToUse,
        textToUse,
        selectedModel,
        attachedFiles,
        {
          preFilterAudio: Boolean(isExperimentalAudioFilterEnabled),
          onAudioPrefiltered: ({ compactedAudioBlob: fbCompacted, stats: fbStats }) => {
            if (fbStats) {
              nextPrefilterStats = fbStats;
            }
            if (fbCompacted) {
              nextCompactedBlob = compactedAudioBlob ? null : fbCompacted;
            }
          },
          onRoutingUpdate: handleFeedbackRouting,
          onFlexProgress: setFeedbackFlexProgress,
          switchToInstantSignal: fbParseCtrl.signal,
          onModelResolved: ({ winningModel }) => {
            if (winningModel) effectiveModel = winningModel;
          },
        }
      );
      if (updatedPlan.winningModel) {
        effectiveModel = updatedPlan.winningModel;
      }

      if (isExperimentalAudioFilterEnabled && audioToUse && compactedAudioBlob && !nextCompactedBlob) {
        const combined = await combineAudioBlobsToCompact([compactedAudioBlob, audioToUse]);
        if (combined) nextCompactedBlob = combined;
      }
      if (nextCompactedBlob) setCompactedAudioBlob(nextCompactedBlob);
      if (nextPrefilterStats) setPrefilterStats(nextPrefilterStats);

      setLastPlan(updatedPlan);
      setFeedbackStep(`Applying modifications across patient reports (${getModelDisplayLabel(effectiveModel)})...`);

      const fbExecCtrl = new AbortController();
      feedbackSwitchCtrlRef.current = fbExecCtrl;
      setFeedbackFlexProgress(null);
      const newResult = await executeAutonomousPlan(updatedPlan, {
        selectedModel: effectiveModel,
        audioBlob: audioToUse || recordedBlob,
        compactedAudioBlob: nextCompactedBlob,
        prefilterStats: nextPrefilterStats,
        attachedFiles,
        onApplyBatchReports,
        onDriveSaved: onSaveToDrive,
        onFlexProgress: setFeedbackFlexProgress,
        switchToInstantSignal: fbExecCtrl.signal,
        onRoutingUpdate: (u) => {
          setFeedbackRoutingUpdate(u);
          if (u.fromModel && u.fromModel !== u.activeModel) {
            setFeedbackStep(`Switched to ${getModelDisplayLabel(u.activeModel)} — applying modifications...`);
          }
        },
        onModelResolved: ({ winningModel }) => {
          if (winningModel) effectiveModel = winningModel;
        },
      });

      const finalWinningModel = newResult.winningModel || effectiveModel;
      if (finalWinningModel && finalWinningModel !== selectedModel && AVAILABLE_MODELS.some(m => m.value === finalWinningModel)) {
        onAutoSyncGlobalModel?.(finalWinningModel, selectedModel);
      }

      if (!newResult.success) {
        setFeedbackError(newResult.error || 'Autonomous modification execution failed.');
      } else {
        setExecutionResult(newResult);
        setFeedbackRecordedBlob(null);
        setFeedbackTextInput('');
        setFeedbackSuccessMessage(`Feedback modifications applied successfully! Updated ${updatedPlan.patients.length} patient report(s).`);
      }
    } catch (err: any) {
      setFeedbackError(err?.message || 'Failed to apply feedback modifications.');
    } finally {
      feedbackSwitchCtrlRef.current = null;
      setFeedbackFlexProgress(null);
      setIsProcessingFeedback(false);
      setFeedbackStep('');
      setFeedbackRoutingUpdate(null);
    }
  };

  // Helper to determine file badge representation
  const getFileTypeBadge = (item: AutonomousAttachedFile) => {
    if (item.isTextNote) {
      return {
        icon: '📝',
        label: 'Text Note',
        classes: 'bg-emerald-950/80 text-emerald-300 border-emerald-700/60'
      };
    }
    const name = item.file.name.toLowerCase();
    const type = (item.file.type || '').toLowerCase();

    if (type.startsWith('image/') || name.endsWith('.png') || name.endsWith('.jpg') || name.endsWith('.jpeg') || name.endsWith('.webp')) {
      return {
        icon: '🖼️',
        label: 'Image',
        classes: 'bg-indigo-950/80 text-indigo-300 border-indigo-700/60'
      };
    }
    if (name.endsWith('.pdf') || type === 'application/pdf') {
      return {
        icon: '📄',
        label: 'PDF',
        classes: 'bg-red-950/80 text-red-300 border-red-700/60'
      };
    }
    if (name.endsWith('.docx') || name.endsWith('.doc')) {
      return {
        icon: '📑',
        label: 'Word',
        classes: 'bg-blue-950/80 text-blue-300 border-blue-700/60'
      };
    }
    if (name.endsWith('.dcm') || name.endsWith('.dicom') || type.includes('dicom')) {
      return {
        icon: '🩻',
        label: 'DICOM',
        classes: 'bg-cyan-950/80 text-cyan-300 border-cyan-700/60'
      };
    }
    if (type.startsWith('audio/') || name.endsWith('.mp3') || name.endsWith('.wav') || name.endsWith('.m4a') || name.endsWith('.webm')) {
      return {
        icon: '🎧',
        label: 'Audio',
        classes: 'bg-amber-950/80 text-amber-300 border-amber-700/60'
      };
    }
    return {
      icon: '📁',
      label: 'Document',
      classes: 'bg-slate-800 text-slate-300 border-slate-700'
    };
  };

  // Riley Brown Agent-Readable State generators (Plain JSON & Markdown)
  const generateStateJson = (): string => {
    if (lastPlan) {
      return JSON.stringify(lastPlan, null, 2);
    }

    return JSON.stringify({
      superapp: "Radiology Autonomous Superapp",
      architecture: "Riley Brown Superapp Blueprint (Shell + Slices, Agent-Readable State)",
      activeModel: selectedModel,
      workspace: {
        singleMode: {
          status: singleModeStatus,
        },
        batchQueue: {
          count: batchCount,
        },
        templatesAvailable: templateCount,
        stagedHandoverFiles: attachedFiles.map(f => ({
          index: f.index,
          fileName: f.file.name,
          isTextNote: Boolean(f.isTextNote),
          sizeKB: Math.round(f.file.size / 1024),
          type: f.file.type || 'document',
          spokenAlias: f.alias || `File #${f.index}`,
          contentSnippet: f.textContent ? f.textContent.slice(0, 120) : undefined
        })),
        audioCaptured: Boolean(recordedBlob),
        lastExecution: executionResult ? {
          success: executionResult.success,
          totalPatients: executionResult.totalPatients,
          summary: executionResult.summary,
          driveSaved: executionResult.driveSaved,
          htmlDownloaded: executionResult.htmlDownloaded,
          workstationSynced: executionResult.workstationSynced
        } : null
      }
    }, null, 2);
  };

  const generateStateMarkdown = (): string => {
    if (lastPlan) {
      let md = `# Autonomous Execution Manifest\n\n`;
      md += `- **Generated At:** ${new Date().toLocaleString()}\n`;
      md += `- **Model Used:** \`${selectedModel}\`\n`;
      md += `- **Global Summary:** ${lastPlan.summary}\n`;
      md += `- **Drive Save Requested:** ${lastPlan.globalDirectives.saveToDrive ? 'Yes' : 'No'}\n`;
      md += `- **HTML Export Requested:** ${lastPlan.globalDirectives.downloadAllHtml ? 'Yes' : 'No'}\n`;
      md += `- **Workstation Sync Requested:** ${lastPlan.globalDirectives.syncToWorkstation ? 'Yes' : 'No'}\n\n`;
      
      md += `## Patients Dispatched (${lastPlan.patients.length})\n\n`;
      lastPlan.patients.forEach((p, idx) => {
        md += `### ${idx + 1}. ${p.patientName} (${p.targetMode === 'batch' ? 'Batch Queue' : 'Single Dictation'})\n`;
        if (p.templateName) {
          md += `- **Template:** ${p.templateName}\n`;
        }
        if (p.mergeInstructions) {
          md += `- **Merge Instructions:** ${p.mergeInstructions}\n`;
        }
        if (p.attachedFileIndices && p.attachedFileIndices.length > 0) {
          md += `- **Attached Files Handed Over:** ${p.attachedFileIndices.map(i => `File #${i}`).join(', ')}\n`;
        }
        md += `- **Transcribed Findings (${p.findings.length}):**\n`;
        p.findings.forEach(f => {
          md += `  - ${f}\n`;
        });
        md += `\n`;
      });

      if (lastPlan.macrosToCreate && lastPlan.macrosToCreate.length > 0) {
        md += `## Spoken Macros Created\n\n`;
        lastPlan.macrosToCreate.forEach(m => {
          md += `- **Trigger:** \`${m.trigger}\` → **Expansion:** "${m.expansion}"\n`;
        });
        md += `\n`;
      }

      if (lastPlan.vocabularyCorrections && lastPlan.vocabularyCorrections.length > 0) {
        md += `## Vocabulary Corrections\n\n`;
        lastPlan.vocabularyCorrections.forEach(v => {
          md += `- **Replace:** "${v.spokenWord}" → **With:** "${v.replacementWord}"\n`;
        });
        md += `\n`;
      }

      return md;
    }

    let md = `# Radiology Superapp Workspace State\n\n`;
    md += `*Riley Brown Architecture: Rule 1 — Agent-Readable State (Everything is JSON or Markdown)*\n\n`;
    md += `- **Active AI Model:** \`${selectedModel}\`\n`;
    md += `- **Single Mode Status:** ${singleModeStatus}\n`;
    md += `- **Batch Queue:** ${batchCount} cases queued\n`;
    md += `- **Available Templates:** ${templateStats.totalCount} (${templateStats.builtInCount} built-in${templateStats.customCount > 0 ? ` + ${templateStats.customCount} custom user templates` : ''})\n`;
    md += `- **Staged Handover Files & Notes:** ${attachedFiles.length}\n`;
    md += `- **Audio Recording Captured:** ${recordedBlob ? 'Yes' : 'No'}\n\n`;
    
    if (attachedFiles.length > 0) {
      md += `## Staged Handover Files & Text Notes\n`;
      attachedFiles.forEach(f => {
        const noteBadge = f.isTextNote ? ' *(Text Note)*' : '';
        const snippet = f.textContent ? `\n  > "${f.textContent.slice(0, 100).replace(/\n/g, ' ')}${f.textContent.length > 100 ? '...' : ''}"` : '';
        md += `- **#${f.index}:** \`${f.file.name}\`${noteBadge} (${(f.file.size / 1024).toFixed(1)} KB) — *Spoken Alias:* "${f.alias || `File #${f.index}`}"${snippet}\n`;
      });
      md += `\n`;
    }
    
    md += `## Slices Overview\n`;
    md += `- **Slice 1 (Single Mode):** Active instant dictation with RTF format support\n`;
    md += `- **Slice 2 (Batch Queue):** Multi-patient queuing and parallel dispatch\n`;
    md += `- **Slice 3 (Template System):** ${templateStats.totalCount} authoritative templates (${templateStats.builtInCount} built-in docx templates${templateStats.customCount > 0 ? ` + ${templateStats.customCount} custom user templates` : ''}) and variable injection\n`;
    md += `- **Slice 4 (Agent Bridge):** Zero-Read file & text note router, spoken macro creator, and auto-export\n`;

    return md;
  };

  return (
    <div className="w-full max-w-5xl mx-auto space-y-6 animate-fadeIn pb-12">
      {/* Main Autonomous Director Card matching dark slate aesthetic */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 sm:p-7 shadow-2xl text-slate-100 space-y-6">
        
        {/* Top Header: Title, Description, and Action Buttons */}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <SparklesIcon className="w-6 h-6 text-indigo-400 shrink-0" />
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white">
                Autonomous Voice &amp; File Orchestrator
              </h2>
            </div>
            <p className="text-xs sm:text-sm text-slate-400 mt-1.5 max-w-2xl leading-relaxed">
              Dictate naturally to control Single Mode, Batch Mode, Templates, Macros, File Handovers, HTML Exports, and Google Drive in one go.
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0 self-start sm:self-center">
            <button
              type="button"
              onClick={handleResetSession}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 transition-colors cursor-pointer shadow-sm"
              title="Start a fresh autonomous session"
            >
              <span className="text-emerald-400 font-bold">+</span>
              <span>New Session</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadLastAudio}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 transition-colors cursor-pointer shadow-sm disabled:opacity-50"
              title={compactedAudioBlob ? 'Download original unfiltered voice audio' : 'Download the last recorded or uploaded voice audio'}
            >
              <DownloadIcon className="w-4 h-4 text-slate-300" />
              <span>{compactedAudioBlob ? 'Original Audio' : 'Download Last Audio'}</span>
            </button>
            {compactedAudioBlob && compactedAudioBlob.size > 0 && (
              <button
                type="button"
                onClick={handleDownloadCompactedAudio}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 border border-amber-500 text-xs font-semibold text-white transition-colors cursor-pointer shadow-sm"
                title="Download VAD-trimmed Ogg/Opus (32 kbps) compacted audio"
              >
                <DownloadIcon className="w-4 h-4 text-white" />
                <span>Compacted Audio</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowAgentStateModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 transition-colors cursor-pointer shadow-sm"
              title="Inspect Riley Brown's Agent-Readable State (Manifest & Markdown)"
            >
              <span className="font-mono text-indigo-400 font-bold">&lt;/&gt;</span>
              <span>Agent State (.md / .json)</span>
            </button>
          </div>
        </div>

        {/* Live Workspace Context Bar */}
        <div className="bg-slate-950/60 border border-slate-800 rounded-xl px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-300">
            <span className="font-bold text-white">Live Workspace Context:</span>
            <span>Batch Queue: <strong className="text-slate-200 font-semibold">{batchCount} {batchCount === 1 ? 'batch' : 'batches'}</strong></span>
            <span className="text-slate-600">·</span>
            <span>Templates: <strong className="text-slate-200 font-semibold">{templateStats.totalCount}</strong>{templateStats.customCount > 0 ? <span className="text-emerald-400 font-normal ml-1">({templateStats.builtInCount} + {templateStats.customCount} custom)</span> : null}</span>
            <span className="text-slate-600">·</span>
            <span>Model: <strong className="text-indigo-400 font-semibold">{getModelDisplayLabel(selectedModel)}</strong></span>
          </div>

          <div className="flex items-center gap-2 text-xs shrink-0">
            <button
              type="button"
              onClick={onNavigateToBatch}
              className="text-indigo-400 hover:text-indigo-300 font-semibold transition-colors cursor-pointer underline"
            >
              View Batch Queue →
            </button>
          </div>
        </div>

        <BillingMicGuardBanner
          selectedModel={selectedModel}
          onSelectModel={onSelectModel}
          onOpenApiKeyModal={onOpenApiKeyModal}
          onOpenHelpGuide={onOpenHelpGuide}
          isExperimentalAudioFilterEnabled={isExperimentalAudioFilterEnabled}
          compact={true}
        />

        {/* Primary Action Buttons: Start Dictation & Upload Voice Audio */}
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
          {/* Record / Stop Button */}
          <button
            type="button"
            onClick={isRecording ? handleStopRecording : handleStartRecording}
            disabled={isProcessing || (!isRecording && billingStatus.isUpiMicBlocked)}
            className={`w-full sm:w-auto px-7 py-3.5 rounded-xl font-bold text-sm sm:text-base flex items-center justify-center gap-2.5 transition-all shadow-lg cursor-pointer ${
              isRecording
                ? 'bg-red-600 hover:bg-red-700 text-white ring-4 ring-red-500/30 animate-pulse'
                : 'bg-gradient-to-r from-blue-600 via-indigo-600 to-indigo-700 hover:from-blue-500 hover:to-indigo-600 text-white ring-2 ring-indigo-500/20 active:scale-95'
            } disabled:opacity-50 disabled:cursor-not-allowed`}
          >
            {isRecording ? (
              <>
                <StopIcon className="w-5 h-5" />
                <span>Stop Recording ({formatTime(recordingDuration)})</span>
              </>
            ) : (
              <>
                <MicIcon className="w-5 h-5 text-indigo-200" />
                <span>{billingStatus.isUpiMicBlocked ? 'Mic Blocked (Text / Files Only)' : 'Start Autonomous Dictation'}</span>
              </>
            )}
          </button>

          {/* Upload Voice Audio */}
          <input
            type="file"
            ref={audioUploadInputRef}
            onChange={handleAudioUpload}
            accept="audio/*,.webm,.wav,.mp3,.m4a,.ogg"
            className="hidden"
          />
          <button
            type="button"
            onClick={() => audioUploadInputRef.current?.click()}
            disabled={isRecording || isProcessing}
            className="w-full sm:w-auto px-6 py-3.5 rounded-xl bg-slate-800 hover:bg-slate-700/90 border border-slate-700 text-slate-200 font-semibold text-sm sm:text-base flex items-center justify-center gap-2.5 transition-colors cursor-pointer shadow-md disabled:opacity-50"
          >
            <UploadIcon className="w-5 h-5 text-slate-400" />
            <span>Upload Voice Audio</span>
          </button>
        </div>

        {/* Audio Player & Execute Console (when audio is captured) */}
        {recordedBlob && !isRecording && (
          <div className="bg-slate-950/70 border border-indigo-900/50 rounded-xl p-4 flex flex-col items-center gap-3 animate-fadeIn">
            <div className="flex items-center justify-between w-full text-xs text-slate-300">
              <span className="font-semibold text-emerald-400 flex items-center gap-1.5">
                <span>✓ Voice Audio Ready</span>
                <span className="text-slate-400 font-mono">({(recordedBlob.size / 1024 / 1024).toFixed(2)} MB)</span>
              </span>
              <span className="text-slate-400">Target Model: <strong className="text-indigo-300">{getModelDisplayLabel(selectedModel)}</strong></span>
            </div>

            {audioUrl && (
              <audio controls src={audioUrl} className="w-full h-10 rounded-lg" />
            )}

            {prefilterStats?.applied && compactedAudioBlob && (
              <div className="w-full flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-amber-950/50 border border-amber-700/60 text-[11px] text-amber-200">
                <span className="font-semibold">
                  VAD Compacted (32 kbps): {formatPrefilterDuration(prefilterStats.originalDurationSec)} → {formatPrefilterDuration(prefilterStats.keptDurationSec)}
                </span>
                <span className="font-mono text-amber-300">
                  {compactedAudioBlob.type || prefilterStats.outputMimeType} • {(compactedAudioBlob.size / (1024 * 1024) >= 1 ? `${(compactedAudioBlob.size / (1024 * 1024)).toFixed(2)} MB` : `${Math.max(1, Math.round(compactedAudioBlob.size / 1024))} KB`)}
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5 w-full">
              <button
                type="button"
                onClick={handleExecuteAutonomousSession}
                disabled={isProcessing}
                className="flex-1 py-3 px-4 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold text-sm shadow-md hover:shadow-lg active:scale-95 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <SparklesIcon className="w-4 h-4 text-emerald-100" />
                <span>Execute Autonomous Plan</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadLastAudio}
                className="py-3 px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold text-xs transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                title={compactedAudioBlob ? 'Download original unfiltered audio' : 'Download this audio recording'}
              >
                <DownloadIcon className="w-4 h-4 text-slate-400" />
                <span>{compactedAudioBlob ? 'Original Audio' : 'Save Audio'}</span>
              </button>
              {compactedAudioBlob && compactedAudioBlob.size > 0 && (
                <button
                  type="button"
                  onClick={handleDownloadCompactedAudio}
                  className="py-3 px-3.5 rounded-xl bg-amber-600 hover:bg-amber-500 border border-amber-500 text-white font-semibold text-xs transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                  title="Download VAD-trimmed Ogg/Opus (32 kbps) compacted audio"
                >
                  <DownloadIcon className="w-4 h-4 text-white" />
                  <span>Compacted Audio</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleResetSession}
                className="py-3 px-3.5 rounded-xl bg-slate-800/80 hover:bg-slate-700/80 text-slate-400 hover:text-slate-200 text-xs transition-colors cursor-pointer"
              >
                Discard
              </button>
            </div>
          </div>
        )}

        {/* Processing Indicator */}
        {isProcessing && (
          <div className="p-4 rounded-xl bg-indigo-950/40 border border-indigo-800/70 space-y-2.5 text-center">
            <div className="flex items-center justify-center gap-2 text-indigo-300 font-bold text-sm">
              <div className="w-4 h-4 border-2 border-indigo-400 border-t-transparent rounded-full animate-spin shrink-0"></div>
              <span>
                {routingUpdate?.fromModel && routingUpdate.fromModel !== routingUpdate.activeModel
                  ? `Switched to ${getModelDisplayLabel(routingUpdate.activeModel)} — finishing...`
                  : executionStep || `Analyzing with ${getModelDisplayLabel(routingUpdate?.activeModel || selectedModel)}...`}
              </span>
            </div>
            {routingUpdate?.fromModel && routingUpdate.fromModel !== routingUpdate.activeModel && (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-950/70 border border-amber-700/70 text-[11px] font-semibold text-amber-200">
                <span>
                  {getModelDisplayLabel(routingUpdate.fromModel)} → {getModelDisplayLabel(routingUpdate.activeModel)}
                </span>
              </div>
            )}
            <p className="text-xs text-slate-400">
              Active model: <strong className="text-indigo-300">{getModelDisplayLabel(routingUpdate?.activeModel || selectedModel)}</strong> — transcribing, resolving patient addenda, and dispatching reports.
            </p>
            <FlexProgressBanner
              flexProgress={mainFlexProgress}
              onSwitchToInstant={() => mainSwitchCtrlRef.current?.abort()}
              className="text-left"
            />
          </div>
        )}

        {/* Error Alert with Dismissal */}
        {errorMessage && (
          <div className="p-4 rounded-xl bg-red-950/50 border border-red-800 text-red-200 flex items-start gap-3 shadow-md animate-fadeIn">
            <WarningIcon className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
            <div className="flex-1 text-xs sm:text-sm space-y-1">
              <p className="font-bold">Autonomous Execution Notice</p>
              <p>{errorMessage}</p>
            </div>
            <button
              type="button"
              onClick={() => setErrorMessage(null)}
              className="text-xs font-semibold text-red-400 hover:text-red-300 underline shrink-0 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Attached Files & Clinical Notes for Handover Section */}
        <div
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`rounded-xl border transition-all ${
            isDraggingOver 
              ? 'border-dashed border-2 border-indigo-500 bg-indigo-950/60 ring-4 ring-indigo-500/20' 
              : 'border-slate-800 bg-slate-950/40'
          } p-4 sm:p-5 space-y-3 relative`}
        >
          {isDraggingOver && (
            <div className="absolute inset-0 bg-indigo-950/80 backdrop-blur-xs rounded-xl flex items-center justify-center z-20 pointer-events-none">
              <div className="text-center space-y-1.5">
                <span className="text-3xl">📥</span>
                <p className="text-sm font-bold text-white">Drop any file(s) here</p>
                <p className="text-xs text-indigo-300">All file formats supported (PDF, DICOM, images, Word, text, scans)</p>
              </div>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-base text-indigo-400">📚</span>
                <h3 className="text-sm font-bold text-white">
                  Attached Files &amp; Text Notes ({attachedFiles.length})
                </h3>
              </div>
              <p className="text-xs text-slate-400 mt-1 max-w-2xl leading-relaxed">
                Attach any kind of file (PDFs, DICOM, images, Word docs, text) or type/paste clinical text notes &amp; prior reports. Give items a spoken recognition alias or refer to them as &quot;first file&quot;, &quot;prior report note&quot;, etc. Main AI hands them over based on your voice instructions.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {/* Add Any File input and button */}
              <input
                type="file"
                ref={fileInputRef}
                onChange={handleFilesSelected}
                multiple
                accept="*/*"
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-indigo-950/70 hover:bg-indigo-900 border border-indigo-700/60 text-indigo-300 transition-colors cursor-pointer"
                title="Upload any file from your computer (PDFs, DICOM, images, Word docx, text files, scans, audio, etc.)"
              >
                <UploadIcon className="w-3.5 h-3.5 text-indigo-400" />
                <span>+ Add Any File(s)</span>
              </button>

              {/* Type or Paste Text button */}
              <button
                type="button"
                onClick={() => {
                  setEditingFileId(null);
                  setTextNoteTitle('');
                  setTextNoteAlias('');
                  setTextNoteContent('');
                  setIsTextModalOpen(true);
                }}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 transition-colors cursor-pointer"
                title="Type or paste text directly (prior reports, EHR clinical notes, discharge summaries, etc.)"
              >
                <span className="text-emerald-400 text-sm">📝</span>
                <span>+ Type / Paste Text</span>
              </button>
            </div>
          </div>

          {/* Empty State / Helpful Guidance */}
          {attachedFiles.length === 0 && (
            <div className="py-6 px-4 rounded-xl border border-dashed border-slate-800/80 bg-slate-900/40 text-center space-y-2">
              <div className="flex flex-wrap items-center justify-center gap-2 text-slate-400 text-xs sm:text-sm">
                <span>📁 All file types supported</span>
                <span className="text-slate-600">·</span>
                <span>📝 Typing &amp; Pasting text supported</span>
                <span className="text-slate-600">·</span>
                <span>📥 Drag &amp; Drop or Ctrl+V anytime</span>
              </div>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Attach scans, PDFs, DICOM, Word docs, images, or paste EHR clinical notes and prior reports.
              </p>
              <div className="flex items-center justify-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="text-xs text-indigo-400 hover:text-indigo-300 font-semibold cursor-pointer underline"
                >
                  Browse Files
                </button>
                <span className="text-slate-600 text-xs">or</span>
                <button
                  type="button"
                  onClick={() => {
                    setEditingFileId(null);
                    setTextNoteTitle('');
                    setTextNoteAlias('');
                    setTextNoteContent('');
                    setIsTextModalOpen(true);
                  }}
                  className="text-xs text-emerald-400 hover:text-emerald-300 font-semibold cursor-pointer underline"
                >
                  Paste / Type Text Note
                </button>
              </div>
            </div>
          )}

          {/* Staged Attached Files & Text Notes Cards */}
          {attachedFiles.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-slate-800">
              {attachedFiles.map((item) => {
                const badge = getFileTypeBadge(item);
                const wordCount = item.textContent 
                  ? item.textContent.trim().split(/\s+/).filter(Boolean).length 
                  : 0;

                return (
                  <div
                    key={item.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-lg bg-slate-900/90 border border-slate-800 text-xs hover:border-slate-700/80 transition-colors"
                  >
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <span className="px-2 py-0.5 rounded-md font-mono font-bold bg-indigo-950 border border-indigo-700/50 text-indigo-300 shrink-0 mt-0.5">
                        #{item.index}
                      </span>

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${badge.classes}`}>
                            {badge.icon} {badge.label}
                          </span>
                          <span className="font-semibold text-slate-200 truncate block max-w-xs sm:max-w-md" title={item.file.name}>
                            {item.file.name}
                          </span>
                          <span className="text-[11px] text-slate-500">
                            {item.isTextNote && wordCount > 0 ? `${wordCount} words · ` : ''}
                            {(item.file.size / 1024).toFixed(1)} KB
                          </span>
                        </div>

                        {/* Text note preview snippet */}
                        {item.textContent && (
                          <p className="text-[11px] text-slate-400 italic line-clamp-1 bg-slate-950/60 px-2 py-0.5 rounded border border-slate-800/80">
                            &quot;{item.textContent.slice(0, 110).trim()}{item.textContent.length > 110 ? '...' : ''}&quot;
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                      <input
                        type="text"
                        placeholder={`Spoken alias (e.g. "Brain MRI" or "Prior Report")`}
                        value={item.alias || ''}
                        onChange={(e) => handleUpdateAlias(item.id, e.target.value)}
                        className="text-xs px-2.5 py-1.5 rounded-md border border-slate-700 bg-slate-950 text-slate-100 placeholder-slate-500 w-44 sm:w-56 focus:ring-1 focus:ring-indigo-500 focus:outline-none"
                        title="Give this file or note a spoken recognition name so you can refer to it easily in your dictation"
                      />

                      {/* View / Edit Button for Text Notes */}
                      {(item.isTextNote || item.textContent) && (
                        <button
                          type="button"
                          onClick={() => handleOpenEditTextNote(item)}
                          className="px-2.5 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold transition-colors flex items-center gap-1 cursor-pointer"
                          title="View or edit this text note"
                        >
                          <PencilIcon className="w-3 h-3 text-emerald-400" />
                          <span>Edit</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleRemoveFile(item.id)}
                        className="p-1.5 text-slate-400 hover:text-red-400 rounded-md hover:bg-slate-800 transition-colors cursor-pointer"
                        title="Remove attached item"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Examples Section */}
        <div className="space-y-2.5">
          <div className="text-xs font-semibold text-slate-400">
            Examples of what you can say in a single Autonomous Dictation:
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            {/* Card 1 */}
            <div className="p-3.5 rounded-xl bg-slate-950/60 border border-slate-800 space-y-1.5">
              <div className="font-bold text-white">
                Multi-Patient Batch Dictation:
              </div>
              <p className="text-slate-400 italic leading-relaxed">
                &quot;Batch dictation for 5 patients. Patient 1: CT Brain shows right MCA acute infarct... Patient 2: Normal Chest X-Ray... Oh, going back to Patient 1, also add 4mm midline shift and merge with CT Brain Plain template.&quot;
              </p>
            </div>

            {/* Card 2 */}
            <div className="p-3.5 rounded-xl bg-slate-950/60 border border-slate-800 space-y-1.5">
              <div className="font-bold text-white">
                File Handover, Drive Save &amp; HTML Export:
              </div>
              <p className="text-slate-400 italic leading-relaxed">
                &quot;Attach the first uploaded file to Patient 1, attach the second file to Patient 2, save all reports to Google Drive, and download batch HTML.&quot;
              </p>
            </div>
          </div>
        </div>

        {/* Execution Results Dashboard */}
        {executionResult && executionResult.success && (
          <div className="rounded-xl border border-emerald-500/30 bg-slate-950/80 p-5 space-y-5 animate-fadeIn">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-800">
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-emerald-400">
                  ✓ Plan Executed Successfully
                </span>
                <h3 className="text-lg font-bold text-white">
                  Autonomous Dispatch Summary
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-indigo-950 border border-indigo-700/60 text-indigo-300">
                  {executionResult.totalPatients} Patients Processed
                </span>
                {executionResult.driveSaved && (
                  <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-950 border border-emerald-700/60 text-emerald-300">
                    Drive Saved ✓
                  </span>
                )}
                {executionResult.htmlDownloaded && (
                  <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-950 border border-blue-700/60 text-blue-300">
                    HTML Downloaded ✓
                  </span>
                )}
                {executionResult.workstationSynced && (
                  <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-950 border border-amber-700/60 text-amber-300">
                    Workstation Synced ✓
                  </span>
                )}
              </div>
            </div>

            <p className="text-xs sm:text-sm text-slate-300 bg-slate-900 p-3 rounded-lg border border-slate-800 italic">
              &quot;{executionResult.summary}&quot;
            </p>

            {/* Handed Over Files Notification */}
            {executionResult.handedOverFilesSummary && executionResult.handedOverFilesSummary.length > 0 && (
              <div className="p-3.5 rounded-lg bg-indigo-950/40 border border-indigo-800/60 text-xs space-y-1">
                <p className="font-bold text-indigo-300 flex items-center gap-1.5">
                  <span>📎 Handed Over Files &amp; Notes (Zero-Read Principle):</span>
                </p>
                {executionResult.handedOverFilesSummary.map((item, idx) => (
                  <p key={idx} className="text-slate-300 pl-2">
                    • <strong>{item.patientName}:</strong> {item.fileNames.join(', ')}
                  </p>
                ))}
              </div>
            )}

            {/* Spoken Macros & Vocabulary Created Notice */}
            {((executionResult.macrosCreated && executionResult.macrosCreated.length > 0) || 
              (executionResult.vocabularyCreated && executionResult.vocabularyCreated.length > 0)) && (
              <div className="p-3.5 rounded-lg bg-purple-950/40 border border-purple-800/60 text-xs space-y-1">
                {executionResult.macrosCreated && executionResult.macrosCreated.length > 0 && (
                  <p className="text-purple-300">
                    ✨ <strong>Spoken Macros Created:</strong> {executionResult.macrosCreated.join(', ')}
                  </p>
                )}
                {executionResult.vocabularyCreated && executionResult.vocabularyCreated.length > 0 && (
                  <p className="text-purple-300">
                    📖 <strong>Dictionary Rules Added:</strong> {executionResult.vocabularyCreated.join(', ')}
                  </p>
                )}
              </div>
            )}

            {/* Generated Patient Reports - Full Expandable Clinical View */}
            {executionResult.batchPatients && executionResult.batchPatients.length > 0 && (
              <div className="space-y-4">
                <div className="flex items-center justify-between flex-wrap gap-2 pt-2 border-t border-slate-800">
                  <div className="flex items-center gap-2">
                    <span className="text-base">📑</span>
                    <h4 className="font-bold text-sm sm:text-base text-white">
                      Generated Patient Reports ({executionResult.batchPatients.length})
                    </h4>
                    <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-indigo-950 border border-indigo-700/50 text-indigo-300">
                      Saved in Batch Queue
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {executionResult.batchPatients.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={handleDownloadAllPatientsHtml}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-semibold transition-colors cursor-pointer"
                          title="Download separate HTML file for each patient"
                        >
                          <DownloadIcon className="w-3.5 h-3.5" />
                          <span>All HTMLs</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleDownloadAllPatientsRtf}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-700 hover:bg-indigo-600 text-white text-xs font-semibold transition-colors cursor-pointer"
                          title="Download separate RTF file for each patient"
                        >
                          <DownloadIcon className="w-3.5 h-3.5" />
                          <span>All RTFs</span>
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const allCollapsed = Object.values(expandedReports).length > 0 && Object.values(expandedReports).every(v => v === false);
                        const next: Record<number, boolean> = {};
                        executionResult.batchPatients.forEach((_, i) => {
                          next[i] = allCollapsed ? true : false;
                        });
                        setExpandedReports(next);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium transition-colors cursor-pointer"
                    >
                      {Object.values(expandedReports).length > 0 && Object.values(expandedReports).every(v => v === false) ? 'Expand All' : 'Collapse All'}
                    </button>
                    <button
                      type="button"
                      onClick={onNavigateToBatch}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white text-xs font-bold shadow-sm transition-all cursor-pointer"
                    >
                      <span>Open Batch Mode</span>
                      <span>→</span>
                    </button>
                  </div>
                </div>

                <div className="space-y-3">
                  {executionResult.batchPatients.map((bp, i) => {
                    const isExpanded = expandedReports[i] !== false; // expanded by default
                    return (
                      <div
                        key={i}
                        className="rounded-xl border border-slate-800 bg-slate-900/90 overflow-hidden shadow-md transition-all"
                      >
                        {/* Report Header */}
                        <div
                          onClick={() => toggleExpandReport(i)}
                          className="flex flex-wrap items-center justify-between gap-2 p-3 sm:p-4 bg-slate-800/60 hover:bg-slate-800/80 cursor-pointer select-none transition-colors border-b border-slate-700/40"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="w-6 h-6 rounded-full bg-indigo-600/30 text-indigo-300 border border-indigo-500/40 flex items-center justify-center text-xs font-bold shrink-0">
                              {i + 1}
                            </span>
                            <span className="font-bold text-sm sm:text-base text-white truncate">
                              {bp.name}
                            </span>
                            {bp.templateUsed && (
                              <span className="hidden sm:inline-block text-[11px] font-semibold px-2 py-0.5 rounded-md bg-purple-950 border border-purple-700/50 text-purple-300 shrink-0">
                                {bp.templateUsed}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 flex-wrap">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDownloadPatientHtml(bp, i);
                              }}
                              disabled={!bp.findings || bp.findings.length === 0}
                              className="px-2.5 py-1 rounded-lg bg-emerald-700/80 hover:bg-emerald-600 disabled:opacity-40 text-white text-xs font-semibold transition-colors flex items-center gap-1 cursor-pointer"
                              title={`Download separate HTML report for ${bp.name}`}
                            >
                              <DownloadIcon className="w-3.5 h-3.5" />
                              <span>HTML</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDownloadPatientRtf(bp, i);
                              }}
                              disabled={!bp.findings || bp.findings.length === 0}
                              className="px-2.5 py-1 rounded-lg bg-indigo-700/80 hover:bg-indigo-600 disabled:opacity-40 text-white text-xs font-semibold transition-colors flex items-center gap-1 cursor-pointer"
                              title={`Download separate RTF report for ${bp.name}`}
                            >
                              <DownloadIcon className="w-3.5 h-3.5" />
                              <span>RTF</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleCopyReport(bp.findings, i);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-200 text-xs font-medium transition-colors flex items-center gap-1 cursor-pointer"
                              title="Copy report to clipboard"
                            >
                              <CopyIcon className="w-3.5 h-3.5" />
                              <span>{copiedReportIndex === i ? 'Copied! ✓' : 'Copy'}</span>
                            </button>
                            <span className="text-slate-400 text-xs px-1">
                              {isExpanded ? '▲' : '▼'}
                            </span>
                          </div>
                        </div>

                        {/* Full Report Findings Content */}
                        {isExpanded && (
                          <div className="p-3.5 sm:p-5 text-slate-200 space-y-2 bg-slate-950/40 font-mono text-xs sm:text-[13px] leading-relaxed max-h-96 overflow-y-auto">
                            {bp.findings && bp.findings.length > 0 ? (
                              bp.findings.map((f, fIdx) => renderFindingLine(f, fIdx))
                            ) : (
                              <p className="text-slate-500 italic">No findings recorded for this report.</p>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Autonomous Dictate Changes / Feedback Section */}
            <div className="p-4 sm:p-5 rounded-2xl border border-indigo-500/50 bg-slate-900/90 shadow-xl space-y-4">
              <div className="flex items-start sm:items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-2.5">
                  <span className="p-2 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-indigo-400">
                    <MicPencilIcon className="w-5 h-5" />
                  </span>
                  <div>
                    <div className="flex items-center gap-2">
                      <h4 className="font-bold text-sm sm:text-base text-white">Dictate Changes / Refine Autonomous Reports</h4>
                      {lastPlan && (
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-950 border border-indigo-700/50 text-indigo-300">
                          {lastPlan.patients.length} Report{lastPlan.patients.length > 1 ? 's' : ''} in Context
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Dictate corrections, template swaps, heading modifications, or type written instructions. Full context of all reports is maintained.
                    </p>
                  </div>
                </div>

                {/* Staged files counter badge */}
                {attachedFiles.length > 0 && (
                  <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-slate-800 border border-slate-700 text-slate-300">
                    📎 {attachedFiles.length} file{attachedFiles.length > 1 ? 's' : ''} available
                  </span>
                )}
              </div>

              {/* Spoken Voice Dictation Controls */}
              <div className="p-3 sm:p-4 rounded-xl bg-slate-950/60 border border-slate-800/80 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                    1. Voice Dictation
                  </span>

                  {/* Audio upload button */}
                  <div>
                    <input
                      type="file"
                      ref={feedbackAudioUploadInputRef}
                      onChange={handleFeedbackAudioUpload}
                      accept="audio/*"
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={isProcessingFeedback || feedbackRecorder.isRecording}
                      onClick={() => feedbackAudioUploadInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                      title="Upload pre-recorded audio feedback"
                    >
                      <UploadIcon className="w-3.5 h-3.5" />
                      <span>Upload Audio</span>
                    </button>
                  </div>
                </div>

                {feedbackRecorder.isRecording ? (
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-3 p-3 rounded-xl bg-red-950/30 border border-red-800/50 animate-pulse">
                    <div className="flex items-center gap-2.5">
                      <span className="w-3 h-3 rounded-full bg-red-500 animate-ping" />
                      <span className="text-xs font-bold text-red-400 uppercase tracking-wider">
                        Recording Changes...
                      </span>
                      <span className="text-sm font-mono font-bold text-white px-2 py-0.5 rounded-md bg-red-950 border border-red-800">
                        {formatTime(feedbackRecorder.recordingDuration)}
                      </span>
                      {feedbackRecorder.isPaused && (
                        <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-amber-950 text-amber-300 border border-amber-800">
                          Paused
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2 w-full sm:w-auto">
                      <button
                        type="button"
                        onClick={feedbackRecorder.isPaused ? feedbackRecorder.resumeRecording : feedbackRecorder.pauseRecording}
                        className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold transition-colors cursor-pointer"
                      >
                        {feedbackRecorder.isPaused ? (
                          <>
                            <ResumeIcon className="w-3.5 h-3.5" />
                            <span>Resume</span>
                          </>
                        ) : (
                          <>
                            <PauseIcon className="w-3.5 h-3.5" />
                            <span>Pause</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={handleStopFeedbackRecording}
                        className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition-colors cursor-pointer"
                      >
                        <StopIcon className="w-3.5 h-3.5" />
                        <span>Stop</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleStopAndApplyFeedbackRecording}
                        className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-md transition-colors cursor-pointer"
                      >
                        <SparklesIcon className="w-3.5 h-3.5" />
                        <span>Stop &amp; Apply Changes</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col sm:flex-row items-center gap-3">
                    <button
                      type="button"
                      disabled={isProcessingFeedback || billingStatus.isUpiMicBlocked}
                      onClick={handleStartFeedbackRecording}
                      className="w-full sm:w-auto flex-1 py-3 px-4 rounded-xl bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-500 hover:to-indigo-600 text-white font-bold text-xs sm:text-sm shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <MicPencilIcon className="w-4 h-4" />
                      <span>{billingStatus.isUpiMicBlocked ? 'Mic Blocked — Type Written Feedback Below' : 'Start Dictating Changes'}</span>
                    </button>

                    {(feedbackRecordedBlob || feedbackAudioUrl) && (
                      <div className="flex items-center gap-2 w-full sm:w-auto">
                        {feedbackAudioUrl && (
                          <audio controls src={feedbackAudioUrl} className="h-9 w-48 sm:w-56 rounded-lg" />
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setFeedbackRecordedBlob(null);
                            setFeedbackError(null);
                          }}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-red-400 hover:text-red-300 px-2.5 py-1.5 rounded-lg bg-red-950/30 hover:bg-red-950/60 border border-red-800/40 transition-colors cursor-pointer"
                          title="Clear feedback recording"
                        >
                          <span>✕</span>
                          <span>Clear Audio</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Reference Files & Notes Staging Controls (Exact same options as start of autonomous mode) */}
              <div className="p-3 sm:p-4 rounded-xl bg-slate-950/60 border border-slate-800/80 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                    2. Reference Scans, Files &amp; Clinical Notes
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      type="file"
                      ref={feedbackFileInputRef}
                      onChange={handleFilesSelected}
                      multiple
                      accept="*/*"
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => feedbackFileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-950/80 hover:bg-indigo-900 border border-indigo-700/60 text-indigo-300 text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <span>+ Attach More Files</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setEditingFileId(null);
                        setTextNoteTitle('');
                        setTextNoteAlias('');
                        setTextNoteContent('');
                        setIsTextModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-950/80 hover:bg-emerald-900 border border-emerald-700/60 text-emerald-300 text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <span>+ Add / Paste Note</span>
                    </button>
                  </div>
                </div>

                {attachedFiles.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {attachedFiles.map(item => {
                      const badge = getFileTypeBadge(item);
                      return (
                        <div
                          key={item.id}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-200"
                        >
                          <span>{badge.icon}</span>
                          <span className="font-medium max-w-[140px] truncate">{item.alias || item.file.name}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveFile(item.id)}
                            className="text-slate-400 hover:text-red-400 ml-1 cursor-pointer"
                            title="Remove file"
                          >
                            ✕
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Written Feedback / Instructions */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-300 uppercase tracking-wider block">
                  3. Written Instructions / Modifications (Optional)
                </label>
                <textarea
                  value={feedbackTextInput}
                  onChange={(e) => setFeedbackTextInput(e.target.value)}
                  rows={2}
                  placeholder="e.g., 'Change CT extremity heading to CT right arm', 'In patient 2 impression add acute appendicitis with smart bullets', 'Include detailed glioblastoma findings by yourself'..."
                  className="w-full p-2.5 rounded-xl bg-slate-950/80 border border-slate-800 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 resize-y"
                />
              </div>

              {/* Processing Progress & Telemetry */}
              {isProcessingFeedback && (
                <div className="p-3 rounded-xl bg-indigo-950/40 border border-indigo-800/60 flex flex-wrap items-center gap-2.5">
                  <svg className="animate-spin h-4 w-4 text-indigo-400 flex-shrink-0" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                  </svg>
                  <span className="text-xs text-indigo-200 font-medium">
                    {feedbackRoutingUpdate?.fromModel && feedbackRoutingUpdate.fromModel !== feedbackRoutingUpdate.activeModel
                      ? `Switched to ${getModelDisplayLabel(feedbackRoutingUpdate.activeModel)} — applying modifications...`
                      : feedbackStep || `Applying modifications (${getModelDisplayLabel(feedbackRoutingUpdate?.activeModel || selectedModel)})...`}
                  </span>
                  {feedbackRoutingUpdate?.fromModel && feedbackRoutingUpdate.fromModel !== feedbackRoutingUpdate.activeModel && (
                    <span className="px-2 py-0.5 rounded-full bg-amber-950/80 border border-amber-700/70 text-[10px] font-semibold text-amber-200">
                      {getModelDisplayLabel(feedbackRoutingUpdate.fromModel)} → {getModelDisplayLabel(feedbackRoutingUpdate.activeModel)}
                    </span>
                  )}
                  <FlexProgressBanner
                    flexProgress={feedbackFlexProgress}
                    onSwitchToInstant={() => feedbackSwitchCtrlRef.current?.abort()}
                    compact={true}
                    className="w-full"
                  />
                </div>
              )}

              {/* Success Notification */}
              {feedbackSuccessMessage && (
                <div className="p-3 rounded-xl bg-emerald-950/50 border border-emerald-700/60 text-xs text-emerald-300 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span>✓</span>
                    <span>{feedbackSuccessMessage}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setFeedbackSuccessMessage(null)}
                    className="text-emerald-400 hover:text-emerald-200 font-bold px-1 cursor-pointer"
                  >
                    ✕
                  </button>
                </div>
              )}

              {/* Error Notification */}
              {feedbackError && (
                <div className="p-3 rounded-xl bg-red-950/50 border border-red-700/60 text-xs text-red-300 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <WarningIcon className="w-4 h-4 flex-shrink-0" />
                    <span>{feedbackError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setFeedbackError(null)}
                    className="text-red-400 hover:text-red-200 font-bold px-1 cursor-pointer"
                  >
                    ✕
                  </button>
                </div>
              )}

              {/* Apply Changes Action Button */}
              <div className="flex items-center justify-end gap-2 pt-1">
                {(feedbackRecordedBlob || feedbackTextInput.trim()) && (
                  <button
                    type="button"
                    disabled={isProcessingFeedback}
                    onClick={() => {
                      setFeedbackRecordedBlob(null);
                      setFeedbackTextInput('');
                      setFeedbackError(null);
                    }}
                    className="py-2.5 px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 hover:text-white font-semibold text-xs transition-colors cursor-pointer disabled:opacity-40"
                    title="Clear staged feedback audio and written instructions"
                  >
                    Clear Changes
                  </button>
                )}
                <button
                  type="button"
                  disabled={isProcessingFeedback || (!feedbackRecordedBlob && !feedbackTextInput.trim())}
                  onClick={() => handleExecuteFeedback()}
                  className="py-2.5 px-5 rounded-xl bg-gradient-to-r from-indigo-600 via-purple-600 to-indigo-700 hover:from-indigo-500 hover:to-purple-500 text-white font-bold text-xs shadow-md transition-all flex items-center gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <SparklesIcon className="w-3.5 h-3.5" />
                  <span>Apply Changes to Reports</span>
                </button>
              </div>
            </div>

            <div className="pt-2 flex justify-center">
              <button
                type="button"
                onClick={handleResetSession}
                className="py-2.5 px-6 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs transition-colors cursor-pointer"
              >
                Start Another Autonomous Session
              </button>
            </div>
          </div>
        )}

      </div>

      {/* Type / Paste Clinical Text Note Modal */}
      {isTextModalOpen && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-xs z-50 flex items-center justify-center p-3 sm:p-5 animate-fadeIn">
          <div className="bg-slate-900 border border-slate-700/80 rounded-2xl max-w-2xl w-full flex flex-col shadow-2xl text-slate-100 overflow-hidden">
            {/* Modal Header */}
            <div className="p-4 sm:p-5 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="text-xl">📝</span>
                <div>
                  <h3 className="text-base font-bold text-white">
                    {editingFileId ? 'Edit Clinical Text Note' : 'Type or Paste Clinical Text Note'}
                  </h3>
                  <p className="text-xs text-slate-400">
                    Paste prior reports, clinical history, operative notes, or type reference text for voice handover.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsTextModalOpen(false);
                  setEditingFileId(null);
                }}
                className="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-4 sm:p-5 space-y-4">
              {/* Quick Paste Button & Toolbar */}
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handlePasteFromClipboard}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-950/80 hover:bg-indigo-900 border border-indigo-700/60 text-indigo-300 text-xs font-semibold transition-colors cursor-pointer"
                  title="Paste clipboard text directly into the text editor"
                >
                  <CopyIcon className="w-3.5 h-3.5" />
                  <span>Paste from Clipboard</span>
                </button>

                {textNoteContent && (
                  <button
                    type="button"
                    onClick={() => setTextNoteContent('')}
                    className="text-xs text-slate-400 hover:text-red-400 transition-colors cursor-pointer"
                  >
                    Clear Text
                  </button>
                )}
              </div>

              {/* Title & Spoken Alias Inputs */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-300">
                    Document Title / Filename:
                  </label>
                  <input
                    type="text"
                    placeholder={`e.g. Prior CT Brain Report.txt`}
                    value={textNoteTitle}
                    onChange={(e) => setTextNoteTitle(e.target.value)}
                    className="w-full text-xs px-3 py-2 rounded-lg border border-slate-700 bg-slate-950 text-slate-100 placeholder-slate-500 focus:ring-1 focus:ring-indigo-500 focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-xs font-semibold text-slate-300">
                    Spoken Recognition Alias:
                  </label>
                  <input
                    type="text"
                    placeholder={`e.g. Prior Report or Clinical History`}
                    value={textNoteAlias}
                    onChange={(e) => setTextNoteAlias(e.target.value)}
                    className="w-full text-xs px-3 py-2 rounded-lg border border-slate-700 bg-slate-950 text-slate-100 placeholder-slate-500 focus:ring-1 focus:ring-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              {/* Clinical Text Area */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <label className="font-semibold text-slate-300">
                    Clinical Text Content:
                  </label>
                  <span>
                    {textNoteContent.trim() ? textNoteContent.trim().split(/\s+/).filter(Boolean).length : 0} words · {textNoteContent.length} chars
                  </span>
                </div>
                <textarea
                  rows={8}
                  placeholder="Paste or type prior radiology findings, surgical notes, patient clinical history, or discharge summary here..."
                  value={textNoteContent}
                  onChange={(e) => setTextNoteContent(e.target.value)}
                  className="w-full text-xs p-3 rounded-xl border border-slate-700 bg-slate-950 text-slate-100 placeholder-slate-500 focus:ring-1 focus:ring-indigo-500 focus:outline-none font-mono leading-relaxed resize-y"
                />
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-4 bg-slate-950/60 border-t border-slate-800 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setIsTextModalOpen(false);
                  setEditingFileId(null);
                }}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveTextNote}
                disabled={!textNoteContent.trim()}
                className="px-5 py-2 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-xs font-bold shadow-md transition-all cursor-pointer disabled:opacity-50 disabled:pointer-events-none"
              >
                {editingFileId ? 'Save Changes' : '+ Attach Text Document'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Riley Brown Agent State Modal (JSON Manifest / Markdown) */}
      {showAgentStateModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-xs z-50 flex items-center justify-center p-3 sm:p-5 animate-fadeIn">
          <div className="bg-slate-900 border border-slate-700/80 rounded-2xl max-w-3xl w-full max-h-[85vh] flex flex-col shadow-2xl text-slate-100 overflow-hidden">
            {/* Modal Header */}
            <div className="p-4 sm:p-5 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="font-mono text-indigo-400 font-bold text-lg">&lt;/&gt;</span>
                <div>
                  <h3 className="text-base font-bold text-white">
                    Agent-Readable State (.json / .md)
                  </h3>
                  <p className="text-xs text-slate-400">
                    Riley Brown Architecture: Plain-text state allowing autonomous agents to inspect and manipulate slices.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAgentStateModal(false)}
                className="text-slate-400 hover:text-white p-1.5 rounded-lg hover:bg-slate-800 transition-colors"
              >
                ✕
              </button>
            </div>

            {/* Modal Tabs & Actions */}
            <div className="px-4 py-2.5 bg-slate-950/60 border-b border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 bg-slate-900 p-1 rounded-lg border border-slate-800 text-xs">
                <button
                  type="button"
                  onClick={() => setActiveModalTab('json')}
                  className={`px-3 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                    activeModalTab === 'json'
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  JSON Manifest
                </button>
                <button
                  type="button"
                  onClick={() => setActiveModalTab('markdown')}
                  className={`px-3 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                    activeModalTab === 'markdown'
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Markdown Summary
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  const content = activeModalTab === 'json' ? generateStateJson() : generateStateMarkdown();
                  navigator.clipboard.writeText(content);
                  setCopiedState(true);
                  setTimeout(() => setCopiedState(false), 2000);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 transition-colors cursor-pointer"
              >
                {copiedState ? (
                  <span className="text-emerald-400 font-bold">✓ Copied!</span>
                ) : (
                  <>
                    <CopyIcon className="w-3.5 h-3.5" />
                    <span>Copy {activeModalTab.toUpperCase()}</span>
                  </>
                )}
              </button>
            </div>

            {/* Code Viewer Body */}
            <div className="p-4 overflow-y-auto flex-1 font-mono text-xs bg-slate-950 text-slate-300 leading-relaxed selection:bg-indigo-600 selection:text-white">
              <pre className="whitespace-pre-wrap break-words">
                {activeModalTab === 'json' ? generateStateJson() : generateStateMarkdown()}
              </pre>
            </div>

            {/* Modal Footer */}
            <div className="p-3 bg-slate-900 border-t border-slate-800 flex justify-end">
              <button
                type="button"
                onClick={() => setShowAgentStateModal(false)}
                className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AutonomousModeView;
