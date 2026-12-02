import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AVAILABLE_MODELS,
  getExternalEstimatedCostPer2MinInr,
  getModelDisplayLabel,
  isExternalModelId,
} from '../constants';
import {
  EXTERNAL_PROVIDERS_UPDATED_EVENT,
  ExternalModelOptionWithStatus,
  getAllExternalSelectableModels,
} from '../services/externalProviderService';
import {
  CustomDocxInput,
  ModelComparisonRunResult,
  runModelsWithSamePromptForComparison,
} from '../services/geminiService';
import { UPI_GATEWAY_UPDATED_EVENT } from '../services/upiGatewayService';

interface ModelComparisonModalProps {
  isOpen: boolean;
  onClose: () => void;
  audioBlob: Blob | Blob[] | null;
  currentSelectedModel: string;
  customPrompt?: string;
  customImages?: Array<{ data: string; mimeType: string }> | null;
  customDocx?: CustomDocxInput;
  onApplyFindings: (findings: string[], winningModelId: string) => void;
  onOpenApiKeyModal?: () => void;
}

export const ModelComparisonModal: React.FC<ModelComparisonModalProps> = ({
  isOpen,
  onClose,
  audioBlob,
  currentSelectedModel,
  customPrompt,
  customImages,
  customDocx,
  onApplyFindings,
  onOpenApiKeyModal,
}) => {
  const [externalModels, setExternalModels] = useState<ExternalModelOptionWithStatus[]>(() =>
    getAllExternalSelectableModels()
  );
  const [selectedIds, setSelectedIds] = useState<string[]>(() => {
    const initial = [
      currentSelectedModel,
      'gemini-robotics-er-2-preview',
      'gemini-3.8-flash',
    ].filter(Boolean);
    const connectedExt = getAllExternalSelectableModels()
      .filter((m) => m.connected)
      .slice(0, 2)
      .map((m) => m.value);
    return Array.from(new Set([...initial, ...connectedExt])).slice(0, 4);
  });
  const [isRunning, setIsRunning] = useState(false);
  const [results, setResults] = useState<ModelComparisonRunResult[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const sync = () => setExternalModels(getAllExternalSelectableModels());
    window.addEventListener(EXTERNAL_PROVIDERS_UPDATED_EVENT, sync);
    window.addEventListener(UPI_GATEWAY_UPDATED_EVENT, sync);
    return () => {
      window.removeEventListener(EXTERNAL_PROVIDERS_UPDATED_EVENT, sync);
      window.removeEventListener(UPI_GATEWAY_UPDATED_EVENT, sync);
    };
  }, []);

  useEffect(() => {
    if (!isOpen && abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
      setIsRunning(false);
    }
  }, [isOpen]);

  const connectedCount = useMemo(
    () => externalModels.filter((m) => m.connected).length,
    [externalModels]
  );

  if (!isOpen) return null;

  const toggleModel = (modelId: string) => {
    setSelectedIds((prev) => {
      if (prev.includes(modelId)) {
        return prev.filter((id) => id !== modelId);
      }
      if (prev.length >= 6) {
        return [...prev.slice(1), modelId];
      }
      return [...prev, modelId];
    });
  };

  const handleRunComparison = async () => {
    if (!audioBlob) {
      setErrorMsg('No recorded or uploaded audio is attached to compare.');
      return;
    }
    if (selectedIds.length === 0) {
      setErrorMsg('Select at least 1 model to compare.');
      return;
    }
    setErrorMsg(null);
    setResults([]);
    setIsRunning(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      await runModelsWithSamePromptForComparison({
        audioBlob,
        modelIds: selectedIds,
        customPrompt,
        customImages,
        customDocx,
        abortSignal: controller.signal,
        onModelResult: (res) => {
          setResults((prev) => {
            const others = prev.filter((p) => p.modelId !== res.modelId);
            return [...others, res];
          });
        },
      });
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setErrorMsg(err?.message || 'Comparison run failed.');
      }
    } finally {
      setIsRunning(false);
      abortRef.current = null;
    }
  };

  const handleCopyResult = async (item: ModelComparisonRunResult) => {
    try {
      const text = item.findings.map((line) => line.replace(/^BOLD::/, '')).join('\n');
      await navigator.clipboard.writeText(text);
      setCopiedId(item.modelId);
      setTimeout(() => setCopiedId((cur) => (cur === item.modelId ? null : cur)), 1800);
    } catch {
      // Ignore clipboard permission failure
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/65 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="compare-models-title"
    >
      <div className="relative w-full max-w-6xl max-h-[92vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-gradient-to-r from-indigo-50/70 via-white to-teal-50/70 dark:from-slate-900 dark:via-slate-900 dark:to-slate-800">
          <div>
            <h2 id="compare-models-title" className="text-base sm:text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <span>Compare Gemini vs Non-Gemini Models (Same Prompt)</span>
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-200">
                Up to 6 side-by-side
              </span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Runs all checked models in parallel on this exact audio recording using identical RADDOC formatting rules, active template, and strict spoken-grounding instructions (`skipCrossModelFallback`).
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onOpenApiKeyModal && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenApiKeyModal();
                }}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-teal-600 hover:bg-teal-700 text-white cursor-pointer"
              >
                Connect Providers ({connectedCount} Ready)
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              aria-label="Close comparison"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1">
          {/* Model Checklist */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/40 space-y-2">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Gemini Models (Uses Active Free / Paid / OpenRouter Setup)
              </div>
              <div className="flex flex-wrap gap-1.5">
                {AVAILABLE_MODELS.map((m) => {
                  const checked = selectedIds.includes(m.value);
                  return (
                    <button
                      key={m.value}
                      type="button"
                      onClick={() => toggleModel(m.value)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-all cursor-pointer ${
                        checked
                          ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:border-blue-400'
                      }`}
                    >
                      {checked ? '✓ ' : '+ '}
                      {m.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="p-3.5 rounded-xl border border-teal-200/80 dark:border-teal-800/70 bg-teal-50/40 dark:bg-teal-950/20 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-teal-800 dark:text-teal-300">
                  Non-Gemini &amp; External Models (OpenRouter / Groq / Deepgram)
                </span>
                <span className="text-[11px] font-semibold text-teal-700 dark:text-teal-300">
                  {connectedCount} Connected
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {externalModels.map((m) => {
                  const checked = selectedIds.includes(m.value);
                  return (
                    <button
                      key={m.value}
                      type="button"
                      onClick={() => toggleModel(m.value)}
                      title={m.connected ? `${m.label} (${m.estInrSummary})` : m.requiresNote || 'Add API key in Billing & API Keys'}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-all cursor-pointer ${
                        checked
                          ? 'bg-teal-600 text-white border-teal-600 shadow-xs'
                          : m.connected
                          ? 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 border-teal-300 dark:border-teal-700 hover:border-teal-500'
                          : 'bg-white/60 dark:bg-slate-900/50 text-slate-400 dark:text-slate-500 border-dashed border-slate-300 dark:border-slate-700 hover:text-slate-600'
                      }`}
                    >
                      {checked ? '✓ ' : m.connected ? '+ ' : '🔒 '}
                      {m.label}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Items with 🔒 need that provider&apos;s free/paid API key saved in <strong>Billing &amp; API Keys → Non-Gemini / External</strong> (you can still check them to test error handling or connect first).
              </p>
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs font-semibold text-rose-800 dark:text-rose-200">
              {errorMsg}
            </div>
          )}

          {/* Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-600 dark:text-slate-300">
              Selected ({selectedIds.length}/6):{' '}
              <span className="font-semibold">
                {selectedIds.map((id) => getModelDisplayLabel(id)).join(' · ') || 'None'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {isRunning && (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="px-3.5 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
                >
                  Stop Run
                </button>
              )}
              <button
                type="button"
                disabled={isRunning || selectedIds.length === 0 || !audioBlob}
                onClick={handleRunComparison}
                className="px-4 py-2 rounded-xl text-xs sm:text-sm font-bold bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white shadow-sm cursor-pointer"
              >
                {isRunning
                  ? `Running Same Prompt (${results.length}/${selectedIds.length} finished)...`
                  : 'Run Same-Prompt Comparison'}
              </button>
            </div>
          </div>

          {/* Side-by-Side Output Cards */}
          {results.length > 0 && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2">
              {selectedIds
                .map((id) => results.find((r) => r.modelId === id))
                .filter((r): r is ModelComparisonRunResult => Boolean(r))
                .map((item) => {
                  const extCost = isExternalModelId(item.modelId)
                    ? getExternalEstimatedCostPer2MinInr(item.modelId)
                    : null;
                  const alsoHits = item.findings.filter((line) => /\balso\b/i.test(line)).length;
                  return (
                    <div
                      key={item.modelId}
                      className={`rounded-xl border p-4 flex flex-col gap-2.5 ${
                        item.ok
                          ? 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/70'
                          : 'border-rose-300 dark:border-rose-800 bg-rose-50/40 dark:bg-rose-950/20'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-700/70">
                        <div>
                          <div className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                            {item.label}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                            <span className="font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-900">
                              {(item.latencyMs / 1000).toFixed(1)}s
                            </span>
                            {item.ok && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200 font-semibold">
                                {item.findings.length} lines · {alsoHits} &ldquo;also&rdquo;
                              </span>
                            )}
                            {extCost && (
                              <span className="px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 dark:bg-teal-950/50 dark:text-teal-200 font-semibold">
                                {extCost.note}
                              </span>
                            )}
                          </div>
                        </div>

                        {item.ok && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleCopyResult(item)}
                              className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-100 cursor-pointer"
                            >
                              {copiedId === item.modelId ? 'Copied!' : 'Copy'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onApplyFindings(item.findings, item.modelId);
                                onClose();
                              }}
                              className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-blue-600 hover:bg-blue-700 text-white cursor-pointer"
                            >
                              Use Report
                            </button>
                          </div>
                        )}
                      </div>

                      {item.sttTranscript && (
                        <details className="text-[11px] bg-slate-50 dark:bg-slate-900/60 p-2 rounded-lg border border-slate-200/70 dark:border-slate-700/60">
                          <summary className="cursor-pointer font-semibold text-slate-600 dark:text-slate-300">
                            Step 1 STT Transcript ({item.sttModelUsed})
                          </summary>
                          <p className="mt-1.5 text-slate-700 dark:text-slate-300 whitespace-pre-wrap leading-relaxed">
                            {item.sttTranscript}
                          </p>
                        </details>
                      )}

                      {item.ok ? (
                        <div className="space-y-1.5 text-xs text-slate-800 dark:text-slate-100 max-h-80 overflow-y-auto pr-1">
                          {item.findings.map((line, i) => (
                            <p key={i} className="leading-relaxed">
                              {line.startsWith('BOLD::') ? (
                                <strong>{line.slice('BOLD::'.length)}</strong>
                              ) : (
                                line
                              )}
                            </p>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-rose-700 dark:text-rose-300 font-medium">
                          Error: {item.error}
                        </p>
                      )}
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
