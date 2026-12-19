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
  const [draftInstructions, setDraftInstructions] = useState('');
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
      setDraftInstructions('');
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
      setDraftInstructions('');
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
    setDraftInstructions('');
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
      setDraftInstructions(res.instructions);
    } catch (err: any) {
      if (err?.name === 'AbortError' || ctrl.signal.aborted) {
        setError('Cancelled. Temporary files cleared from memory.');
      } else {
        setError(err?.message || 'Failed to generate Custom Instructions from files.');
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

  const handleReplace = () => {
    if (!draftInstructions.trim()) return;
    onApplyInstructions(draftInstructions.trim());
    onClose();
  };

  const handleAppend = () => {
    if (!draftInstructions.trim()) return;
    const base = existingPrompt.trim();
    onApplyInstructions(base ? `${base}\n\n${draftInstructions.trim()}` : draftInstructions.trim());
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
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-gradient-to-r from-indigo-50/70 to-emerald-50/60 dark:from-indigo-950/40 dark:to-emerald-950/30">
          <div>
            <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <SparklesIcon className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
              <span>Generate Custom Instructions from Old Reports</span>
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
              Upload any mix of old reports (PDF, DOCX, TXT, RTF, HTML, images — 1 report or hundreds merged per file).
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
              Free Tier Only (₹0) • Temporary Scan — Files Are Never Saved
            </p>
            <p className="leading-relaxed">
              Combines <strong>Gemini Decision 2</strong> (statistical style profiling at 0 output tokens) with your Free-Tier Gemini models (Hydrogen / Helium / 3.8 Flash). Common PHI header lines (patient name, MRN, UHID, phone, DOB) are redacted locally before sending, and all uploaded files are wiped from memory immediately after generating.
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
                    Selected <strong>{selectedFiles.length}</strong> file{selectedFiles.length === 1 ? '' : 's'} ({(totalBytes / (1024 * 1024)).toFixed(2)} MB) — ready for temporary scan.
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

          {/* Result Preview & Edit */}
          {result && (
            <div className="space-y-3">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 space-y-1.5">
                <p className="font-bold text-slate-900 dark:text-white">
                  Scan Complete — Temporary Files Erased from Memory
                </p>
                <p>
                  Analyzed <strong>{result.filesProcessed}</strong> file(s) (~<strong>{result.estimatedReports}</strong> report segment(s),{' '}
                  <strong>{result.notesSynthesized}</strong> extraction chunk(s),{' '}
                  <strong>{result.batchesAnalyzed}</strong> Decision-2 stat batch(es)).
                </p>
                {result.statsSummary.totalTaxonomyTraits > 0 && (
                  <p className="text-[11px] text-indigo-700 dark:text-indigo-300 font-medium">
                    Decision-2 vector: <strong>{result.statsSummary.evaluatedTraitCount}</strong>/<strong>{result.statsSummary.totalTaxonomyTraits}</strong> traits evaluated,{' '}
                    <strong>{result.statsSummary.promotedRuleCount}</strong> strong style rule{result.statsSummary.promotedRuleCount === 1 ? '' : 's'} promoted.
                  </p>
                )}
                {result.statsSummary.lines.length > 0 && (
                  <details className="pt-1">
                    <summary className="cursor-pointer font-semibold text-indigo-700 dark:text-indigo-300">
                      View Decision-2 quantitative style stats ({result.statsSummary.lines.length})
                    </summary>
                    <pre className="mt-1.5 whitespace-pre-wrap text-[11px] text-slate-600 dark:text-slate-400 font-sans">
                      {result.statsSummary.lines.join('\n')}
                    </pre>
                  </details>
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
                  Generated Custom Instructions (Review &amp; edit freely — no length limit):
                </label>
                <textarea
                  value={draftInstructions}
                  onChange={(e) => setDraftInstructions(e.target.value)}
                  rows={12}
                  className="w-full p-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs sm:text-sm text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500"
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
                  setDraftInstructions('');
                }}
                className="px-3.5 py-2 rounded-lg text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 cursor-pointer"
              >
                Scan New Files
              </button>
              {existingPrompt.trim().length > 0 && (
                <button
                  type="button"
                  onClick={handleAppend}
                  className="px-4 py-2 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                >
                  Append to Existing
                </button>
              )}
              <button
                type="button"
                onClick={handleReplace}
                className="px-4 py-2 rounded-lg text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer"
              >
                {existingPrompt.trim().length > 0 ? 'Replace Custom Instructions' : 'Save to Custom Instructions'}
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
                Analyze &amp; Generate Instructions (Free Tier)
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
