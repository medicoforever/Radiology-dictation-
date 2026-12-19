import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  StyleLearningProgress,
  StyleLearningResult,
  generateCustomInstructionsFromFiles,
} from '../../services/styleLearningService';
import { getModelDisplayLabel } from '../../constants';
import Spinner from './Spinner';
import SparklesIcon from '../icons/SparklesIcon';
import CloseIcon from '../icons/CloseIcon';

interface StyleLearningModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingPrompt: string;
  onApplyInstructions: (nextPrompt: string) => void;
}

const StyleLearningModal: React.FC<StyleLearningModalProps> = ({
  isOpen,
  onClose,
  existingPrompt,
  onApplyInstructions,
}) => {
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const [progress, setProgress] = useState<StyleLearningProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<StyleLearningResult | null>(null);
  const [draftPrompt, setDraftPrompt] = useState('');
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) {
      abortRef.current?.abort();
      abortRef.current = null;
      setSelectedFiles([]);
      setIsRunning(false);
      setProgress(null);
      setError(null);
      setResult(null);
      setDraftPrompt('');
      setCopiedPrompt(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleFilesChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files ? Array.from(e.target.files) : [];
    if (list.length > 0) {
      setSelectedFiles(list);
      setError(null);
      setResult(null);
      setDraftPrompt('');
      setCopiedPrompt(false);
    }
  };

  const handleStart = async () => {
    if (selectedFiles.length === 0) {
      setError('Please select one or more old report files (PDF, DOCX, TXT, RTF, images, etc.).');
      return;
    }

    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setIsRunning(true);
    setError(null);
    setResult(null);
    setDraftPrompt('');
    setCopiedPrompt(false);
    setProgress({
      phase: 'parsing',
      message: 'Starting temporary in-memory scan...',
      current: 0,
      total: selectedFiles.length,
      filesProcessed: 0,
      estimatedReports: 0,
    });

    const filesToProcess = [...selectedFiles];
    try {
      const res = await generateCustomInstructionsFromFiles(filesToProcess, {
        abortSignal: ctrl.signal,
        onProgress: setProgress,
      });
      setResult(res);
      setDraftPrompt(res.instructions);
    } catch (err: any) {
      if (err?.name === 'AbortError' || ctrl.signal.aborted) {
        setError('Cancelled. Temporary files cleared from memory.');
      } else {
        setError(err?.message || 'Failed to run Decision-2 scan.');
      }
    } finally {
      // Wipe temporary file references immediately after generation or cancellation!
      setSelectedFiles([]);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setIsRunning(false);
      abortRef.current = null;
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  const handleCopyPrompt = async () => {
    if (!draftPrompt.trim()) return;
    try {
      await navigator.clipboard.writeText(draftPrompt);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2500);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = draftPrompt;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2500);
    }
  };

  const handleDownloadPrompt = () => {
    if (!draftPrompt.trim()) return;
    const blob = new Blob([draftPrompt], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `radiology-style-frontier-prompt-${new Date().toISOString().slice(0, 10)}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleUseRulesDirectly = () => {
    if (!result?.promotedRulesOnly?.trim()) return;
    const base = existingPrompt.trim();
    const rules = result.promotedRulesOnly.trim();
    onApplyInstructions(base ? `${base}\n\n${rules}` : rules);
    onClose();
  };

  const totalBytes = selectedFiles.reduce((s, f) => s + f.size, 0);
  const pct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.current / progress.total) * 100))
      : 0;

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 backdrop-blur-xs p-3 sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isRunning) onClose();
      }}
    >
      <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-gradient-to-r from-indigo-50/70 to-emerald-50/60 dark:from-indigo-950/40 dark:to-emerald-950/30">
          <div>
            <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <SparklesIcon className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
              <span>Decision-2 Style Analyzer → Frontier AI Prompt Builder</span>
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
              Fast, zero-output-token scan of any mixed old reports (PDF, DOCX, TXT, RTF, HTML, images) to build a master prompt for Gemini / GPT / Codex / Claude / Claude Code / Antigravity.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isRunning}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:text-white dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
            aria-label="Close"
          >
            <CloseIcon className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Privacy & Free-Tier Guarantee */}
          <div className="p-3 rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/30 text-xs text-emerald-900 dark:text-emerald-200 space-y-1">
            <p className="font-bold">
              Free Tier Only (₹0) • Decision 2 + Exact Regex Only (Zero Hydrogen/Helium Calls)
            </p>
            <p className="leading-relaxed">
              Scans <strong>240 curated radiology style traits</strong> at <strong>0 output tokens</strong> plus exact deterministic text counts (catching conflicts automatically). Files are never saved — all temporary bytes are wiped from memory immediately after building the prompt.
            </p>
          </div>

          {/* File Picker */}
          {!result && (
            <div className="space-y-2.5">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf,.docx,.txt,.rtf,.html,.htm,.md,.csv,.tsv,.json,.xml,.png,.jpg,.jpeg,.webp"
                onChange={handleFilesChange}
                disabled={isRunning}
                className="block w-full text-xs text-slate-700 dark:text-slate-300 file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-xs file:font-bold file:bg-indigo-600 file:text-white hover:file:bg-indigo-700 file:cursor-pointer cursor-pointer border border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-2 bg-slate-50 dark:bg-slate-950"
              />
              {selectedFiles.length > 0 && (
                <div className="text-xs text-slate-600 dark:text-slate-400 flex flex-wrap items-center justify-between gap-2 px-1">
                  <span>
                    Selected <strong>{selectedFiles.length}</strong> file{selectedFiles.length === 1 ? '' : 's'} ({(totalBytes / (1024 * 1024)).toFixed(2)} MB) — ready for Decision-2 scan.
                  </span>
                  {!isRunning && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedFiles([]);
                        if (fileInputRef.current) fileInputRef.current.value = '';
                      }}
                      className="text-red-600 dark:text-red-400 font-semibold hover:underline cursor-pointer"
                    >
                      Clear selection
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Progress */}
          {isRunning && progress && (
            <div className="p-3.5 rounded-xl border border-indigo-200 dark:border-indigo-800/60 bg-indigo-50/70 dark:bg-indigo-950/30 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-indigo-900 dark:text-indigo-200">
                <Spinner className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <span className="flex-1">{progress.message}</span>
                {progress.activeModel && (
                  <span className="px-2 py-0.5 rounded-full bg-white/80 dark:bg-slate-800 text-[10px] font-bold text-indigo-700 dark:text-indigo-300">
                    {getModelDisplayLabel(progress.activeModel)}
                  </span>
                )}
              </div>
              <div className="w-full h-2 rounded-full bg-indigo-200/70 dark:bg-indigo-900/60 overflow-hidden">
                <div
                  className="h-full bg-indigo-600 dark:bg-indigo-400 transition-all duration-300"
                  style={{ width: `${Math.max(8, pct)}%` }}
                />
              </div>
              <div className="flex justify-between text-[11px] text-indigo-800/80 dark:text-indigo-300/80">
                <span>Files read: {progress.filesProcessed} • Report segments: ~{progress.estimatedReports}</span>
                <span>{pct}%</span>
              </div>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl border border-red-200 dark:border-red-800/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {/* Result Preview & Copy Instructions */}
          {result && (
            <div className="space-y-3">
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/35 border border-amber-300 dark:border-amber-700/70 text-xs text-amber-950 dark:text-amber-100 space-y-1">
                <p className="font-bold">
                  Next Step: Copy this prompt AND upload the exact same {result.filesProcessed} file(s) to Gemini / GPT / Codex / Claude / Claude Code / Antigravity
                </p>
                <p className="text-[11px] leading-relaxed">
                  That frontier AI/agent will verify every count below, extract exact per-modality templates &amp; charts, and return clean copy-paste-ready Custom Instructions for this app.
                </p>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 space-y-1">
                <p className="font-bold text-slate-900 dark:text-white">
                  Scan Complete — Temporary Files Erased from Memory
                </p>
                <p>
                  Analyzed <strong>{result.filesProcessed}</strong> file(s) (~<strong>{result.estimatedReports}</strong> report segment(s)).
                </p>
                <p className="text-[11px] text-indigo-700 dark:text-indigo-300 font-medium">
                  Decision-2 vector: {result.statsSummary.evaluatedTraitCount}/{result.statsSummary.totalTaxonomyTraits} traits evaluated, {result.statsSummary.promotedRuleCount} strong style rules promoted across {result.batchesAnalyzed} batch(es).
                </p>
                {result.conflicts.length > 0 && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-400 font-semibold">
                    Flagged {result.conflicts.length} conflict(s) between exact text counts &amp; Decision-2 priors (highlighted inside the prompt).
                  </p>
                )}
                {result.filesSkipped.length > 0 && (
                  <p className="text-amber-700 dark:text-amber-400 text-[11px]">
                    Skipped ({result.filesSkipped.length}): {result.filesSkipped.slice(0, 4).join('; ')}
                    {result.filesSkipped.length > 4 ? '...' : ''}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                  Master Frontier AI / Agent Prompt (Copy &amp; paste with the same file(s)):
                </label>
                <textarea
                  value={draftPrompt}
                  onChange={(e) => setDraftPrompt(e.target.value)}
                  rows={13}
                  className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
          {isRunning ? (
            <button
              type="button"
              onClick={handleCancel}
              className="px-4 py-2 rounded-lg text-xs font-bold bg-red-600 hover:bg-red-700 text-white cursor-pointer"
            >
              Cancel Scan
            </button>
          ) : result ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setResult(null);
                  setDraftPrompt('');
                  setCopiedPrompt(false);
                }}
                className="px-3.5 py-2 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
              >
                Scan New Files
              </button>
              {result.promotedRulesOnly && (
                <button
                  type="button"
                  onClick={handleUseRulesDirectly}
                  className="px-3.5 py-2 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
                  title="Append only the promoted Decision-2 rules directly without using an external frontier AI"
                >
                  Use Raw Rules Directly
                </button>
              )}
              <button
                type="button"
                onClick={handleDownloadPrompt}
                className="px-3.5 py-2 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
              >
                Download .md
              </button>
              <button
                type="button"
                onClick={handleCopyPrompt}
                className="px-4 py-2 rounded-lg text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer"
              >
                {copiedPrompt ? '✓ Copied Prompt!' : 'Copy Prompt for Frontier AI'}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={handleStart}
                disabled={selectedFiles.length === 0}
                className="px-4 py-2 rounded-lg text-xs font-bold bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-400 dark:disabled:bg-slate-700 text-white cursor-pointer disabled:cursor-not-allowed"
              >
                Build Frontier AI Prompt (Decision 2)
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

export default StyleLearningModal;
