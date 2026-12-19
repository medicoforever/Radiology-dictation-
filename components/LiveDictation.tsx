import React, { useState, useCallback, useEffect } from 'react';
import { useLiveSession } from '../hooks/useLiveSession';
import WaveformIcon from './icons/WaveformIcon';
import YinYangMicIcon from './icons/YinYangMicIcon';
import WarningIcon from './icons/WarningIcon';
import DownloadIcon from './icons/DownloadIcon';
import ResultsDisplay, { TieredModelOptgroups, BillingMicGuardBanner, useBillingAndGatewayStatus } from './ResultsDisplay';
import CustomPromptInput, { DocxTemplateData } from './ui/CustomPromptInput';
import type { HelpGuideTab } from './HelpGuideModal';
import { DEFAULT_LIVE_MODEL, LIVE_DICTATION_MODELS, ModelFallbackPolicy, ROUTING_POLICY_LABELS, getLiveModelFallbackChain, getModelDisplayLabel } from '../constants';
import {
    API_KEYS_UPDATED_EVENT,
    API_KEY_SETTINGS_UPDATED_EVENT,
    clearModelTemporarilyUnavailable,
    getModelFallbackPolicy,
} from '../services/apiKeyService';
import {
    isUpiGatewayModelSupported,
    getUpiGatewayUnsupportedModelReason,
} from '../services/upiGatewayService';
import { safeLocalStorage, getSavedCustomInstructions, syncSavedCustomInstructions } from '../services/storageService';
import { getIncompleteLiveAudioSessions, recoverLiveSessionAudioAsBlob, clearSessionAudioCache } from '../services/audioCacheService';
import { triggerAudioDownload } from '../services/audioMerger';

export const LIVE_SELECTED_MODEL_KEY = 'raddoc_live_selected_model';

function formatLiveStatusForUser(raw: string): string {
    if (!raw) return raw;
    let formatted = raw
        .replace(/Auto-failover:\s*/gi, 'Backup switch: ')
        .replace(/\bfailed\s*\([^)]*503[^)]*\)\s*—\s*switching to subsequent model/gi, 'is busy right now — smoothly switching to')
        .replace(/\bfailed\s*\([^)]*429[^)]*\)\s*—\s*switching to subsequent model/gi, 'reached its short-term limit — smoothly switching to')
        .replace(/\bfailed\s*\(([^)]*)\)\s*—\s*switching to subsequent model/gi, 'was interrupted — smoothly switching to')
        .replace(/\bHTTP\s*503\b|\b503\s*UNAVAILABLE\b|\b503\s*High\s*Demand\b/gi, 'temporarily busy')
        .replace(/\bHTTP\s*429\b|\b429\s*Rate\s*Limit\b|\b429\b/gi, 'short-term limit reached');

    formatted = formatted.replace(/\bmodels\/[a-z0-9.-]+\b|\bgemini-[a-z0-9.-]+\b/gi, (match) =>
        getModelDisplayLabel(match)
    );
    return formatted;
}

interface LiveDictationProps {
    onComplete: (transcript: string, audioBlob: Blob | null, activeModel?: string, requestedModel?: string) => void;
    onBack: () => void;
    onOpenMacrosModal?: () => void;
    onOpenApiKeyModal?: () => void;
    onOpenHelpGuide?: (tab?: HelpGuideTab) => void;
    onAutoSyncGlobalModel?: (winningModel: string, requestedModel: string) => void;
}

const LiveDictation: React.FC<LiveDictationProps> = ({
    onComplete,
    onBack,
    onOpenMacrosModal,
    onOpenApiKeyModal,
    onOpenHelpGuide,
    onAutoSyncGlobalModel,
}) => {
    const billingStatus = useBillingAndGatewayStatus();
    const [liveGuardError, setLiveGuardError] = useState<string | null>(null);
    const [findings, setFindings] = useState<string[]>([]);
    const [customPrompt, setCustomPrompt] = useState(() => getSavedCustomInstructions());
    const handleLiveCustomPromptChange = useCallback((nextPrompt: string) => {
        setCustomPrompt(nextPrompt);
        syncSavedCustomInstructions(nextPrompt);
    }, []);
    const [customImages, setCustomImages] = useState<Array<{ data: string; mimeType: string }>>([]);
    const [customDocx, setCustomDocx] = useState<DocxTemplateData | null>(null);
    const [selectedModel, setSelectedModel] = useState<string>(() => {
        const saved = safeLocalStorage.getRaw(LIVE_SELECTED_MODEL_KEY, '');
        if (saved && LIVE_DICTATION_MODELS.some(m => m.value === saved)) {
            return saved;
        }
        return DEFAULT_LIVE_MODEL || 'gemini-transcribe-live-1';
    });
    const [liveActiveModel, setLiveActiveModel] = useState<string>(selectedModel);
    const [liveRoutingNotice, setLiveRoutingNotice] = useState<{ fromModel: string; toModel: string; reason?: string } | null>(null);
    const sessionRequestedModelRef = React.useRef<string>(selectedModel);
    const selectedModelRef = React.useRef<string>(selectedModel);
    selectedModelRef.current = selectedModel;
    const [interruptedSession, setInterruptedSession] = useState<{ sessionId: string; createdAt: number; totalChunks: number } | null>(null);
    const [isRecovering, setIsRecovering] = useState(false);
    const [fallbackPolicy, setFallbackPolicy] = useState<ModelFallbackPolicy>(() => getModelFallbackPolicy());

    const handleManualModelSelect = useCallback((chosenModel: string) => {
        clearModelTemporarilyUnavailable(chosenModel);
        setSelectedModel(chosenModel);
        setLiveActiveModel(chosenModel);
        safeLocalStorage.setRaw(LIVE_SELECTED_MODEL_KEY, chosenModel);
    }, []);

    const handleProgrammaticModelSync = useCallback((nextModel: string) => {
        if (!nextModel || !LIVE_DICTATION_MODELS.some(m => m.value === nextModel)) return;
        // Programmatic failover auto-sync: leave failed model's pause pill visible until cooldown expires or manual override
        setSelectedModel(nextModel);
        safeLocalStorage.setRaw(LIVE_SELECTED_MODEL_KEY, nextModel);
    }, []);

    useEffect(() => {
        const syncConfig = () => {
            setFallbackPolicy(getModelFallbackPolicy());
        };
        window.addEventListener(API_KEYS_UPDATED_EVENT, syncConfig);
        window.addEventListener(API_KEY_SETTINGS_UPDATED_EVENT, syncConfig);
        return () => {
            window.removeEventListener(API_KEYS_UPDATED_EVENT, syncConfig);
            window.removeEventListener(API_KEY_SETTINGS_UPDATED_EVENT, syncConfig);
        };
    }, []);

    const liveFallbackChain = getLiveModelFallbackChain(selectedModel, fallbackPolicy);

    useEffect(() => {
        getIncompleteLiveAudioSessions().then(sessions => {
            if (sessions && sessions.length > 0) {
                const sorted = sessions.sort((a, b) => b.updatedAt - a.updatedAt);
                setInterruptedSession(sorted[0]);
            }
        }).catch(() => {});
    }, []);

    const {
        status,
        error,
        isSessionActive,
        isPaused,
        audioLevel,
        interimTranscript,
        startSession,
        stopSession,
        pauseSession,
        resumeSession,
        syncFindings,
        syncCustomPrompt,
        syncCustomImages,
        syncCustomDocx,
    } = useLiveSession();

    // Keep active custom instructions, images, and docx template dynamically synchronized with live session
    useEffect(() => {
        if (syncCustomPrompt) {
            syncCustomPrompt(customPrompt);
        }
    }, [customPrompt, syncCustomPrompt]);

    useEffect(() => {
        if (syncCustomImages) {
            syncCustomImages(customImages);
        }
    }, [customImages, syncCustomImages]);

    useEffect(() => {
        if (syncCustomDocx) {
            syncCustomDocx(customDocx);
        }
    }, [customDocx, syncCustomDocx]);

    const handleStart = useCallback(() => {
        setLiveGuardError(null);
        const chosen = selectedModelRef.current;

        if (billingStatus.isPaidMissingKeys) {
            setLiveGuardError('Paid Google Key is active with 0 Paid keys saved. Open Billing & API Keys at the top to add your key or switch to Free Mode (₹0) before starting Live Dictation.');
            return;
        }
        if (billingStatus.tierMode === 'upi_gateway') {
            if (!isUpiGatewayModelSupported(chosen, billingStatus.upiConfig)) {
                setLiveGuardError(
                    getUpiGatewayUnsupportedModelReason(chosen, billingStatus.upiConfig) ||
                        `${getModelDisplayLabel(chosen)} is unsupported on OpenRouter (UPI).`
                );
                return;
            }
            setLiveGuardError(
                'Live Dictation requires Free Mode (₹0) or Paid Google Key. OpenRouter (UPI) works in Single, Batch, and Autonomous modes.'
            );
            return;
        }

        sessionRequestedModelRef.current = chosen;
        setLiveActiveModel(chosen);
        setLiveRoutingNotice(null);
        startSession(
            setFindings,
            customPrompt,
            chosen,
            customImages,
            customDocx,
            (activeModel, requestedModel, meta) => {
                setLiveActiveModel(activeModel);
                if (meta?.isFailover && activeModel && activeModel !== requestedModel) {
                    setLiveRoutingNotice({
                        fromModel: requestedModel,
                        toModel: activeModel,
                        reason: meta.reason,
                    });
                }
                if (activeModel && activeModel !== selectedModelRef.current && LIVE_DICTATION_MODELS.some(m => m.value === activeModel)) {
                    handleProgrammaticModelSync(activeModel);
                }
            }
        );
    }, [startSession, customPrompt, customImages, customDocx, handleProgrammaticModelSync, billingStatus]);

    const handleStop = useCallback(async () => {
        const { transcript, audioBlob, activeModel } = await stopSession();
        const finalModel = activeModel || liveActiveModel || selectedModelRef.current;
        const requested = sessionRequestedModelRef.current;
        if (finalModel && finalModel !== requested && LIVE_DICTATION_MODELS.some(m => m.value === finalModel)) {
            handleProgrammaticModelSync(finalModel);
        }
        onComplete(transcript, audioBlob, finalModel, requested);
    }, [stopSession, onComplete, liveActiveModel, handleProgrammaticModelSync]);

    const handleDownloadRecovered = async () => {
        if (!interruptedSession) return;
        setIsRecovering(true);
        try {
            const blob = await recoverLiveSessionAudioAsBlob(interruptedSession.sessionId);
            if (blob) {
                triggerAudioDownload(blob, `recovered-live-session-${new Date(interruptedSession.createdAt).toLocaleTimeString().replace(/:/g, '-')}`);
            }
        } finally {
            setIsRecovering(false);
        }
    };

    const handleRestoreAndProcess = async () => {
        if (!interruptedSession) return;
        setIsRecovering(true);
        try {
            const blob = await recoverLiveSessionAudioAsBlob(interruptedSession.sessionId);
            await clearSessionAudioCache(interruptedSession.sessionId);
            setInterruptedSession(null);
            if (blob) {
                onComplete('', blob, selectedModelRef.current, selectedModelRef.current);
            }
        } finally {
            setIsRecovering(false);
        }
    };

    const handleDiscardRecovered = async () => {
        if (!interruptedSession) return;
        await clearSessionAudioCache(interruptedSession.sessionId);
        setInterruptedSession(null);
    };

    const handleSafeBack = useCallback(async () => {
        if (isSessionActive) {
            const { transcript, audioBlob, activeModel } = await stopSession();
            const finalModel = activeModel || liveActiveModel || selectedModelRef.current;
            const requested = sessionRequestedModelRef.current;
            if (finalModel && finalModel !== requested && LIVE_DICTATION_MODELS.some(m => m.value === finalModel)) {
                handleProgrammaticModelSync(finalModel);
                if (!audioBlob && !transcript) {
                    onAutoSyncGlobalModel?.(finalModel, requested);
                }
            }
            if (audioBlob || transcript) {
                onComplete(transcript, audioBlob, finalModel, requested);
                return;
            }
        }
        onBack();
    }, [isSessionActive, stopSession, onComplete, onBack, liveActiveModel, handleProgrammaticModelSync, onAutoSyncGlobalModel]);

    const handleUpdateFinding = useCallback((index: number, newText: string) => {
        setFindings(prevFindings => {
            const newFindings = [...prevFindings];
            if (newFindings[index] !== undefined) {
                newFindings[index] = newText;
            }
            syncFindings(newFindings);
            return newFindings;
        });
    }, [syncFindings]);

    const handleAllFindingsUpdate = useCallback((newFindings: string[]) => {
        setFindings(newFindings);
        syncFindings(newFindings);
    }, [syncFindings]);

    const isLiveBlockedByBilling =
        billingStatus.isPaidMissingKeys ||
        billingStatus.tierMode === 'upi_gateway';

    if (!isSessionActive) {
        return (
            <div className="flex flex-col items-center justify-center p-4">
                {interruptedSession && (
                    <div className="w-full max-w-xl mb-6 p-4 rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-900/30 dark:border-amber-700/60 shadow-sm flex flex-col gap-3 animate-in fade-in duration-200">
                        <div className="flex items-center gap-3 text-amber-800 dark:text-amber-200">
                            <WarningIcon className="w-6 h-6 shrink-0 text-amber-600 dark:text-amber-400" />
                            <div>
                                <p className="font-semibold text-sm sm:text-base">
                                    Interrupted Live Dictation Detected
                                </p>
                                <p className="text-xs sm:text-sm text-amber-700 dark:text-amber-300">
                                    Found unfinalized live session from {new Date(interruptedSession.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })} ({interruptedSession.totalChunks} saved audio segments recovered from this browser).
                                </p>
                            </div>
                        </div>
                        <div className="flex flex-wrap gap-2 pt-1 border-t border-amber-200 dark:border-amber-800/50 justify-end">
                            <button
                                onClick={handleDiscardRecovered}
                                disabled={isRecovering}
                                className="px-3 py-1.5 text-xs sm:text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-amber-100 dark:hover:bg-amber-800/40 rounded-lg transition-colors cursor-pointer"
                            >
                                Discard
                            </button>
                            <button
                                onClick={handleDownloadRecovered}
                                disabled={isRecovering}
                                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs sm:text-sm font-medium text-amber-800 dark:text-amber-200 bg-amber-200/60 dark:bg-amber-800/60 hover:bg-amber-200 rounded-lg transition-colors cursor-pointer"
                            >
                                <DownloadIcon className="w-4 h-4" />
                                {isRecovering ? 'Saving...' : 'Save WAV Audio'}
                            </button>
                            <button
                                onClick={handleRestoreAndProcess}
                                disabled={isRecovering}
                                className="px-4 py-1.5 text-xs sm:text-sm font-semibold text-white bg-amber-600 hover:bg-amber-700 dark:bg-amber-600 dark:hover:bg-amber-500 rounded-lg shadow transition-colors cursor-pointer"
                            >
                                {isRecovering ? 'Restoring...' : 'Restore & Generate Report'}
                            </button>
                        </div>
                    </div>
                )}
                <div className="relative mb-6 flex flex-col items-center">
                    <button
                        onClick={handleStart}
                        disabled={isLiveBlockedByBilling}
                        className={`relative w-28 h-28 rounded-full transition-all duration-300 focus:outline-none focus:ring-4 focus:ring-emerald-400/40 group ${
                            isLiveBlockedByBilling
                                ? 'opacity-50 cursor-not-allowed grayscale'
                                : 'transform hover:scale-105 active:scale-95 hover:shadow-2xl hover:shadow-emerald-500/25 cursor-pointer'
                        }`}
                        aria-label="Start Live Dictation"
                        title={
                            isLiveBlockedByBilling
                                ? 'Live Dictation requires Free Mode (₹0) or Paid Google Key'
                                : 'Tap to start live dictation'
                        }
                    >
                        <div className="w-full h-full rounded-full overflow-hidden flex items-center justify-center bg-[#0A0B0E] p-1 border-2 border-slate-700/50 dark:border-slate-600 shadow-inner">
                            <YinYangMicIcon className="w-full h-full transform transition-transform duration-300 group-hover:rotate-6" />
                        </div>
                    </button>
                    <span className="mt-2 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                        {isLiveBlockedByBilling ? 'Switch billing mode below to start' : 'Tap icon above or Start Live Dictation below'}
                    </span>
                </div>
                <div className="w-full max-w-xl mb-4 p-3.5 rounded-xl border border-amber-300 dark:border-amber-700/80 bg-amber-50 dark:bg-amber-950/40 text-amber-950 dark:text-amber-100 text-xs sm:text-sm space-y-2 shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-extrabold text-amber-900 dark:text-amber-200">
                            <WarningIcon className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                            <span>Experimental Feature Only — Do Not Use for Clinical Reporting</span>
                        </span>
                        <button
                            type="button"
                            onClick={onBack}
                            className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-2xs transition-colors cursor-pointer"
                        >
                            Switch to Single Dictation →
                        </button>
                    </div>
                    <p className="text-xs text-amber-900/90 dark:text-amber-200/90 leading-relaxed">
                        Live Dictation is strictly experimental and may drop or mishear phrases in real-time chunks. Please avoid using it for real patients — use <strong>Single Dictation</strong>, <strong>Simultaneous Dictation</strong>, or <strong>Batch Mode</strong> for full clinical accuracy, Silence Trim, and Template Merging.
                    </p>
                </div>

                <h2 className="text-2xl font-semibold text-slate-700 dark:text-slate-200 mb-2 text-center flex flex-wrap items-center justify-center gap-2">
                    <span>Live Dictation</span>
                    <span className="text-[11px] font-bold uppercase px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 dark:bg-amber-900/50 dark:text-amber-200 dark:border-amber-700">
                        Experimental Only
                    </span>
                </h2>
                <p className="text-slate-500 dark:text-slate-400 mb-4 text-center max-w-lg text-sm sm:text-base">
                    Experimental real-time chunk preview using <strong className="text-slate-700 dark:text-slate-200">{getModelDisplayLabel(selectedModel)}</strong>. For everyday clinical reporting, please use <strong>Single Dictation</strong> or <strong>Batch Mode</strong> instead ({liveFallbackChain.length > 1 ? `backup chain: ${liveFallbackChain.length} models` : ROUTING_POLICY_LABELS.selected_only.plainDescription.replace(/\.$/, '').toLowerCase()}).
                </p>

                <div className="w-full max-w-md mb-4 space-y-2">
                    <BillingMicGuardBanner
                        selectedModel={selectedModel}
                        onSelectModel={handleManualModelSelect}
                        onOpenApiKeyModal={onOpenApiKeyModal}
                        onOpenHelpGuide={onOpenHelpGuide}
                        isLiveMode={true}
                    />
                </div>

                {/* Model Selector Card */}
                <div className="w-full max-w-md bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800/40 p-3.5 rounded-xl mb-4 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="flex-1">
                        <span className="text-xs font-semibold uppercase tracking-wider text-emerald-800 dark:text-emerald-300 block">
                            Speech Recognition Model
                        </span>
                        <div className="flex items-center gap-2 mt-1">
                            <select
                                value={selectedModel}
                                onChange={(e) => handleManualModelSelect(e.target.value)}
                                className="bg-white dark:bg-slate-800 border border-emerald-300 dark:border-emerald-700 text-slate-800 dark:text-slate-100 text-sm font-semibold rounded-lg px-2.5 py-1 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                            >
                                <TieredModelOptgroups models={LIVE_DICTATION_MODELS} />
                            </select>
                        </div>
                        <p className="text-[11px] text-emerald-700/80 dark:text-emerald-400/80 mt-1.5 leading-snug">
                            {fallbackPolicy === 'selected_only' || liveFallbackChain.length <= 1 ? (
                                <>Backup switching disabled: <span className="font-semibold">{getModelDisplayLabel(selectedModel)}</span> ({ROUTING_POLICY_LABELS.selected_only.shortBadge.toLowerCase()})</>
                            ) : (
                                <>Automatic backup order: <span className="font-semibold">{liveFallbackChain.map(getModelDisplayLabel).join(' → ')}</span></>
                            )}
                        </p>
                        {selectedModel === 'gemini-transcribe-live-1' && (
                            <p className="text-[11px] text-teal-800 dark:text-teal-300 mt-1 leading-snug">
                                Augnito-style pure live transcription (no Hydrogen/Helium): streams 16kHz PCM over <code className="font-mono">gemini-transcribe-live-1</code> (<code className="font-mono">TEXT</code> only) with <code className="font-mono">gemini-decision-2</code> chatter filtering, saved <strong>macros</strong>, and <strong>add template id</strong> support.
                            </p>
                        )}
                    </div>
                    <span className="inline-flex items-center self-start sm:self-center px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-100 text-emerald-800 dark:bg-emerald-800/50 dark:text-emerald-200 whitespace-nowrap">
                        {fallbackPolicy === 'selected_only' || liveFallbackChain.length <= 1
                            ? `🎯 ${ROUTING_POLICY_LABELS.selected_only.shortBadge}`
                            : `🛡️ ${ROUTING_POLICY_LABELS[fallbackPolicy]?.shortBadge || 'Auto Backup Safe'} (${liveFallbackChain.length})`}
                    </span>
                </div>

                <div className="w-full max-w-md mb-6">
                   <CustomPromptInput 
                        prompt={customPrompt} 
                        onPromptChange={handleLiveCustomPromptChange}
                        images={customImages}
                        onImagesChange={setCustomImages}
                        customDocx={customDocx}
                        onCustomDocxChange={setCustomDocx}
                        isLiveMode={true}
                        selectedModel={selectedModel}
                    />
                </div>

                {/* Centered Start Live Dictation Button */}
                <div className="flex items-center justify-center w-full max-w-md mb-6">
                    <button
                        onClick={handleStart}
                        disabled={isLiveBlockedByBilling}
                        className="w-full sm:w-auto px-8 flex items-center justify-center gap-2.5 bg-emerald-600 text-white font-bold py-3.5 rounded-xl hover:bg-emerald-700 disabled:bg-slate-400 dark:disabled:bg-slate-700 disabled:cursor-not-allowed focus:outline-none focus:ring-4 focus:ring-emerald-300 transition-all shadow-md min-h-[48px] touch-manipulation cursor-pointer text-base"
                        aria-label="Start Live Session"
                    >
                        <WaveformIcon className="w-6 h-6" />
                        <span>{isLiveBlockedByBilling ? 'Switch to Free or Paid Google to Start' : 'Start Live Dictation'}</span>
                    </button>
                </div>

                {/* Voice Commands Guide placed below the start live dictation button */}
                <div className="w-full max-w-md bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800/40 p-4 rounded-xl mb-4 text-xs text-blue-900 dark:text-blue-200 space-y-2 shadow-sm">
                    <div className="flex items-center gap-1.5 font-bold text-sm text-blue-950 dark:text-blue-100">
                        <span>🎙️</span>
                        <span>Smart Voice Commands (Obeys & Strips Commands):</span>
                    </div>
                    <ul className="list-disc list-inside space-y-1.5 text-slate-700 dark:text-slate-300">
                        <li><strong>"Next line"</strong> / <strong>"New finding"</strong> / <strong>"New paragraph"</strong>: Starts a new finding line (command words stripped).</li>
                        <li><strong>"Full stop"</strong>, <strong>"Comma"</strong>, <strong>"Colon"</strong>, <strong>"Semicolon"</strong>, <strong>"Question mark"</strong>, <strong>"Open/Close bracket"</strong>: Inserts punctuation.</li>
                        <li><strong>"Impression"</strong> / <strong>"Start impression"</strong>: Starts uppercase IMPRESSION block.</li>
                        <li><strong>"Macro [name]"</strong> / <strong>"Insert macro [name]"</strong>: Inserts your saved macro text directly.</li>
                        <li><strong>"Add template id [number / C1]"</strong>: Inserts built-in (1–300) or custom (C1+) template (adds as a separate report if findings already exist).</li>
                        <li><strong>"Delete last finding"</strong> / <strong>"Delete last word"</strong> / <strong>"Scratch that"</strong>: Instant simple removal of the last line or word.</li>
                        <li><strong>"Undo"</strong> / <strong>"Revert back"</strong> / <strong>"Clear all"</strong>: Reverts last addition/deletion or clears the report.</li>
                        <li><strong>"Mark as bold"</strong>, <strong>"Status post"</strong> (S/p), <strong>"5 into 4 mm"</strong> (5 x 4 mm): Smart medical formatting.</li>
                    </ul>
                </div>

                <div className="mt-2 text-center text-sm min-h-[20px]">
                    {(liveGuardError || error) ? (
                        <span className="text-red-500 font-medium">{liveGuardError || formatLiveStatusForUser(error || '')}</span>
                    ) : (
                        <span className="text-slate-500 dark:text-slate-400">{formatLiveStatusForUser(status)}</span>
                    )}
                </div>
            </div>
        );
    }

    return (
        <ResultsDisplay
            isLive={true}
            onStopLive={handleStop}
            liveStatus={interimTranscript ? `Listening: "${interimTranscript}"` : formatLiveStatusForUser(status)}
            liveError={error ? formatLiveStatusForUser(error) : null}
            liveRoutingNotice={liveRoutingNotice}
            audioLevel={audioLevel}
            isPausedLive={isPaused}
            findings={findings}
            onUpdateFinding={handleUpdateFinding}
            onAllFindingsUpdate={handleAllFindingsUpdate}
            onPauseLive={pauseSession}
            onResumeLive={resumeSession}
            customPrompt={customPrompt}
            onCustomPromptChange={handleLiveCustomPromptChange}
            customImages={customImages}
            onCustomImagesChange={setCustomImages}
            customDocx={customDocx}
            onCustomDocxChange={setCustomDocx}
            onReset={handleSafeBack}
            onOpenMacrosModal={onOpenMacrosModal}
            onOpenApiKeyModal={onOpenApiKeyModal}
            onOpenHelpGuide={onOpenHelpGuide}
            audioBlob={null}
            chatHistory={[]}
            isChatting={false}
            onSendMessage={() => {}}
            onSwitchToBatch={() => {}}
            selectedModel={liveActiveModel || selectedModel}
            onModelChange={handleManualModelSelect}
            onReprocess={() => {}}
            onContinueDictation={async () => {}}
            identifiedErrors={[]}
            errorCheckStatus={'idle'}
        />
    );
};

export default LiveDictation;

