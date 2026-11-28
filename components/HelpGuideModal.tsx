import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Bot,
  CheckCircle2,
  Clock,
  Cloud,
  Copy,
  Download,
  FileText,
  HelpCircle,
  IndianRupee,
  Key,
  Layers,
  LifeBuoy,
  Lock,
  Mic,
  Palette,
  RefreshCw,
  Scissors,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  Volume2,
  X,
  Zap,
} from 'lucide-react';

export type HelpGuideTab =
  | 'quick_start'
  | 'modes_commands'
  | 'upi_paid_savings'
  | 'settings'
  | 'templates_macros'
  | 'recovery'
  | 'troubleshooting';

export interface HelpGuideModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: HelpGuideTab;
  onOpenApiKeyModal?: () => void;
}

interface TabMeta {
  id: HelpGuideTab;
  label: string;
  shortLabel: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
}

const GUIDE_TABS: TabMeta[] = [
  {
    id: 'quick_start',
    label: 'Quick Start (60s)',
    shortLabel: 'Quick Start',
    subtitle: 'Dictate, stage files, and split multi-patient reports fast',
    icon: Zap,
  },
  {
    id: 'modes_commands',
    label: '4 Modes & Voice Commands',
    shortLabel: '4 Modes & Voice',
    subtitle: 'Single vs Live Stream vs Batch vs Autonomous + commands',
    icon: Mic,
  },
  {
    id: 'upi_paid_savings',
    label: 'UPI Payment, Paid Modes & Savings',
    shortLabel: 'UPI & Paid Savings',
    subtitle: 'Free ₹0 tricks, India UPI prepay, 50% Flex/Batch & privacy',
    icon: IndianRupee,
  },
  {
    id: 'settings',
    label: 'Settings Explained',
    shortLabel: 'Settings',
    subtitle: 'All 7 AI models, routing policy, QA check, Silence Trim & themes',
    icon: Sliders,
  },
  {
    id: 'templates_macros',
    label: 'Templates, Macros & Export',
    shortLabel: 'Templates & Export',
    subtitle: 'IDs 1–300 & C1+, Word/RTF/PACS copy, Drive & Gist sync',
    icon: FileText,
  },
  {
    id: 'recovery',
    label: 'Safety Nets & Recovery',
    shortLabel: 'Safety & Recovery',
    subtitle: 'Zero-loss audio backup, Live WAV restore, Undo & replay',
    icon: ShieldCheck,
  },
  {
    id: 'troubleshooting',
    label: 'Troubleshooting',
    shortLabel: 'Troubleshooting',
    subtitle: 'Plain-English answers for busy servers, limits, mic & Drive',
    icon: LifeBuoy,
  },
];

const SEVEN_MODELS_GUIDE = [
  {
    name: 'Gemini 4 Hydrogen',
    tier: 'Top Tier',
    tierBadge:
      'bg-purple-100 text-purple-800 dark:bg-purple-900/50 dark:text-purple-200 border-purple-200 dark:border-purple-700/60',
    flexSupport: 'Yes (50% Off)',
    batchSupport: 'Yes (50% Off)',
    estCost: '~₹0.77 Flex/Batch • ~₹1.54 Std',
    summary:
      'Highest clinical reasoning and nuance — ideal for complex MRI/CT, multi-patient dictations, and tricky differential impressions.',
  },
  {
    name: 'Gemini 3.8 Flash',
    tier: 'Top Tier',
    tierBadge:
      'bg-purple-100 text-purple-800 dark:bg-purple-900/50 dark:text-purple-200 border-purple-200 dark:border-purple-700/60',
    flexSupport: 'Yes (50% Off)',
    batchSupport: 'Yes (50% Off)',
    estCost: '~₹0.38 Flex/Batch • ~₹0.77 Std',
    summary:
      'Fastest top-tier everyday workhorse — near-Hydrogen quality at half the paid price and speedy turnaround.',
  },
  {
    name: 'Gemini Robotics ER-2 Preview',
    tier: 'Medium Tier',
    tierBadge:
      'bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-200 border-sky-200 dark:border-sky-700/60',
    flexSupport: 'No (uses Instant Standard)',
    batchSupport: 'Yes (50% Off)',
    estCost: '~₹0.51 Batch • ~₹1.02 Std',
    summary:
      'Tuned for crisp, disciplined radiology phrasing and strict template adherence with zero-temperature consistency.',
  },
  {
    name: 'Gemini 3.6 Flash',
    tier: 'Medium Tier',
    tierBadge:
      'bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-200 border-sky-200 dark:border-sky-700/60',
    flexSupport: 'Yes (50% Off)',
    batchSupport: 'Yes (50% Off)',
    estCost: '~₹0.38 Flex/Batch • ~₹0.77 Std',
    summary:
      'Reliable, fast medium backup for routine X-rays, ultrasound, and daily CT lists (shares a free quota bucket with 3.5 Flash).',
  },
  {
    name: 'Gemini 3 Flash Preview',
    tier: 'Medium Tier',
    tierBadge:
      'bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-200 border-sky-200 dark:border-sky-700/60',
    flexSupport: 'Yes (50% Off)',
    batchSupport: 'Yes (50% Off)',
    estCost: '~₹0.34 Flex/Batch • ~₹0.68 Std',
    summary:
      'Fast, dependable medium-tier backup model that steps in automatically when top models are busy.',
  },
  {
    name: 'Gemini 3.5 Flash',
    tier: 'Medium Tier',
    tierBadge:
      'bg-sky-100 text-sky-800 dark:bg-sky-900/50 dark:text-sky-200 border-sky-200 dark:border-sky-700/60',
    flexSupport: 'Yes (via 3.6 Flash alias)',
    batchSupport: 'Yes (50% Off)',
    estCost: '~₹0.38 Flex/Batch • ~₹0.77 Std',
    summary:
      'Legacy-compatible medium option that maps onto the Gemini 3.6 Flash quota bucket and pricing.',
  },
  {
    name: 'Gemini 3.5 Flash Lite',
    tier: 'Low Tier',
    tierBadge:
      'bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600',
    flexSupport: 'Yes (50% Off)',
    batchSupport: 'Yes (50% Off)',
    estCost: '~₹0.20 Flex/Batch • ~₹0.40 Std',
    summary:
      'Ultra-light, lowest-cost model — reserved for manual selection or absolute last-resort fallback on very simple notes.',
  },
];

const VOICE_COMMANDS: Array<{ say: string; effect: string }> = [
  {
    say: '"Next line" / "New finding" / "Separate finding"',
    effect: 'Starts a new finding bullet/paragraph cleanly (spoken command words are stripped).',
  },
  {
    say: '"Full stop" / "Period", "Comma", "Colon"',
    effect: 'Inserts punctuation (. , :). Saying "query" inserts a question mark (?).',
  },
  {
    say: '"Impression section" / "Start impression"',
    effect: 'Starts the uppercase IMPRESSION block so summary points stay separated.',
  },
  {
    say: '"Delete last finding" / "Remove last line"',
    effect: 'Erases the previous finding line completely.',
  },
  {
    say: '"Delete last word" / "Scratch that" / "Undo"',
    effect: 'Removes your last spoken phrase or undoes the last edit.',
  },
  {
    say: '"It is not [misheard], [corrected]"',
    effect: 'Replaces misheard text in place (e.g., "It is not calories, calculus").',
  },
  {
    say: '"Mark as bold"',
    effect: 'Applies bold emphasis to highlight abnormal findings.',
  },
];

export const HelpGuideModal: React.FC<HelpGuideModalProps> = ({
  isOpen,
  onClose,
  initialTab = 'quick_start',
  onOpenApiKeyModal,
}) => {
  const [activeTab, setActiveTab] = useState<HelpGuideTab>(initialTab);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab || 'quick_start');
    }
  }, [isOpen, initialTab]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (bodyRef.current) {
      bodyRef.current.scrollTop = 0;
    }
  }, [activeTab]);

  if (!isOpen) return null;

  const currentTabMeta = GUIDE_TABS.find((t) => t.id === activeTab) || GUIDE_TABS[0];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden text-slate-800 dark:text-slate-100"
        role="dialog"
        aria-modal="true"
        aria-labelledby="help-guide-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/80 dark:bg-slate-800/50 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 shrink-0">
              <BookOpen className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="help-guide-modal-title"
                className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate"
              >
                Doctor&apos;s Quick Guide &amp; Money-Saving Handbook
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Plain-English walkthrough for every mode, voice shortcut, setting, and UPI setup
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
            aria-label="Close user guide"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mobile Horizontal Tabs */}
        <div
          className="md:hidden px-3 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/80 overflow-x-auto flex items-center gap-1.5 shrink-0"
          role="tablist"
          aria-label="User guide sections"
        >
          {GUIDE_TABS.map((tab) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer shrink-0 ${
                  selected
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.shortLabel}</span>
              </button>
            );
          })}
        </div>

        {/* Desktop Sidebar + Scrollable Content Body */}
        <div className="flex flex-1 min-h-0 overflow-hidden">
          {/* Desktop Left Rail */}
          <nav
            className="hidden md:flex md:w-60 lg:w-64 shrink-0 flex-col border-r border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/30 p-3 space-y-1 overflow-y-auto"
            role="tablist"
            aria-label="User guide sections"
          >
            {GUIDE_TABS.map((tab) => {
              const Icon = tab.icon;
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveTab(tab.id)}
                  className={`w-full text-left px-3 py-2.5 rounded-xl transition-all cursor-pointer flex items-start gap-2.5 border ${
                    selected
                      ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                      : 'bg-transparent text-slate-700 dark:text-slate-300 border-transparent hover:bg-slate-200/60 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 mt-0.5 shrink-0 ${
                      selected ? 'text-white' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-bold leading-snug">{tab.label}</div>
                    <div
                      className={`text-[11px] leading-tight mt-0.5 line-clamp-2 ${
                        selected ? 'text-blue-100' : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {tab.subtitle}
                    </div>
                  </div>
                </button>
              );
            })}
          </nav>

          {/* Main Tab Panel */}
          <div
            ref={bodyRef}
            role="tabpanel"
            aria-label={currentTabMeta.label}
            className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5"
          >
            {/* Active Section Title Header */}
            <div className="pb-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400">
                  <currentTabMeta.icon className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                    {currentTabMeta.label}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {currentTabMeta.subtitle}
                  </p>
                </div>
              </div>
              {onOpenApiKeyModal && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenApiKeyModal();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/50 dark:hover:bg-emerald-900/60 dark:text-emerald-300 dark:border-emerald-800 transition-colors cursor-pointer"
                >
                  <Key className="w-3.5 h-3.5" />
                  <span>Open API Keys &amp; Cost Settings</span>
                </button>
              )}
            </div>

            {/* ============================================================ */}
            {/* TAB 1: QUICK START (60s) */}
            {/* ============================================================ */}
            {activeTab === 'quick_start' && (
              <div className="space-y-4">
                <div className="p-4 rounded-xl bg-gradient-to-br from-blue-500/5 to-indigo-500/10 border border-blue-500/20 space-y-2">
                  <div className="text-xs font-bold uppercase tracking-wider text-blue-700 dark:text-blue-300">
                    4 Everyday Workflows at a Glance
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div className="p-3.5 rounded-xl bg-white dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700/80 space-y-1.5">
                      <div className="flex items-center gap-2 font-bold text-xs sm:text-sm text-slate-900 dark:text-white">
                        <Mic className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                        <span>1. Single Dictation</span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        Click <strong>Start Recording</strong>, dictate your case (use <strong>Pause / Resume</strong> anytime), then click <strong>Stop Recording</strong>. Need a backup copy on your PC? Click <strong>Download Audio</strong> while recording to save and process immediately.
                      </p>
                    </div>

                    <div className="p-3.5 rounded-xl bg-white dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700/80 space-y-1.5">
                      <div className="flex items-center gap-2 font-bold text-xs sm:text-sm text-slate-900 dark:text-white">
                        <FileText className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                        <span>2. Stage Reference Files + Dictate</span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        Drag &amp; drop, click <strong>Upload File(s)</strong> (PDFs, images, prior reports, DOCX, video), or press <kbd className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-700 font-mono text-[11px]">Ctrl+V</kbd> / <strong>Paste Text</strong>. They stage safely so you can click <strong>Record Audio</strong> alongside them and hit <strong>Finish</strong>.
                      </p>
                    </div>

                    <div className="p-3.5 rounded-xl bg-white dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700/80 space-y-1.5">
                      <div className="flex items-center gap-2 font-bold text-xs sm:text-sm text-slate-900 dark:text-white">
                        <Layers className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span>3. Simultaneous Dictation (2+ Auto-Batch)</span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        Never wait for Report #1 to finish! While #1 is loading, dictate Report #2, #3, etc. inside the green <strong>Simultaneous Dictation</strong> box below (each can have its own template). As soon as 2+ dictations are queued, they automatically move into <strong>Batch Mode</strong>.
                      </p>
                    </div>

                    <div className="p-3.5 rounded-xl bg-white dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700/80 space-y-1.5">
                      <div className="flex items-center gap-2 font-bold text-xs sm:text-sm text-slate-900 dark:text-white">
                        <Sparkles className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                        <span>4. Multi-Patient Auto-Splitting</span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        Dictate multiple patients in one continuous recording (e.g., <em>&quot;Patient 1: CT Brain... Patient 2: Chest X-Ray...&quot;</em>). The AI splits them cleanly using{' '}
                        <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-700 text-[11px] font-mono">
                          --- PATIENT N REPORT ---
                        </code>{' '}
                        markers into separate patient cards with per-patient Copy, HTML, and RTF downloads.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Top 3 Habits */}
                <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/60 dark:bg-emerald-950/30 space-y-3">
                  <div className="flex items-center gap-2 font-bold text-sm text-emerald-900 dark:text-emerald-200">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>Top 3 Habits for Fast, Accurate Reports</span>
                  </div>
                  <div className="space-y-2.5 text-xs text-slate-700 dark:text-slate-300">
                    <div className="flex items-start gap-2.5 p-2.5 rounded-lg bg-white/80 dark:bg-slate-900/60 border border-emerald-200/70 dark:border-emerald-800/40">
                      <span className="w-5 h-5 rounded-full bg-emerald-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                        1
                      </span>
                      <div>
                        <strong className="text-slate-900 dark:text-white">Do a quick 5-second Mic Test before a heavy list:</strong>{' '}
                        Record one brief test line (or watch the live audio indicator in Live Stream) to confirm your headset isn&apos;t hardware-muted and browser mic permission is allowed.
                      </div>
                    </div>
                    <div className="flex items-start gap-2.5 p-2.5 rounded-lg bg-white/80 dark:bg-slate-900/60 border border-emerald-200/70 dark:border-emerald-800/40">
                      <span className="w-5 h-5 rounded-full bg-emerald-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                        2
                      </span>
                      <div>
                        <strong className="text-slate-900 dark:text-white">Keep Silence Trim ON (Free, ₹0 API cost):</strong>{' '}
                        Automatically removes dead-air pauses inside your browser before sending audio — cuts file size and audio length by ~40–65% so uploads fly and paid/free quotas last twice as long.
                      </div>
                    </div>
                    <div className="flex items-start gap-2.5 p-2.5 rounded-lg bg-white/80 dark:bg-slate-900/60 border border-emerald-200/70 dark:border-emerald-800/40">
                      <span className="w-5 h-5 rounded-full bg-emerald-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                        3
                      </span>
                      <div>
                        <strong className="text-slate-900 dark:text-white">
                          Pick or speak Template IDs (
                          <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[11px]">
                            1–300
                          </code>{' '}
                          or{' '}
                          <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[11px]">
                            C1+
                          </code>
                          ):
                        </strong>{' '}
                        Select a template before recording, lock one for upcoming scans, or simply say <em>&quot;template id 1&quot;</em> or <em>&quot;add template id 200&quot;</em> right in your dictation.
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ============================================================ */}
            {/* TAB 2: 4 MODES & VOICE COMMANDS */}
            {/* ============================================================ */}
            {activeTab === 'modes_commands' && (
              <div className="space-y-5">
                {/* Side-by-side 4 modes */}
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2.5">
                    When to Use Single vs Live Stream vs Batch vs Autonomous
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3.5 rounded-xl border border-blue-200 dark:border-blue-800/60 bg-blue-50/60 dark:bg-blue-950/30 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-sm text-blue-900 dark:text-blue-200 flex items-center gap-1.5">
                          <Mic className="w-4 h-4" /> Single Dictation
                        </span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/70 text-blue-800 dark:text-blue-200">
                          Everyday Default
                        </span>
                      </div>
                      <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                        Best for <strong>1 case at a time</strong> (or one continuous multi-patient recording) with optional images, PDFs, or DOCX attachments. Supports <strong>Simultaneous Dictation</strong> so you can start Case #2 while Case #1 finishes.
                      </p>
                    </div>

                    <div className="p-3.5 rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/60 dark:bg-emerald-950/30 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-sm text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                          <Volume2 className="w-4 h-4" /> Live Stream
                        </span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/70 text-emerald-800 dark:text-emerald-200">
                          Real-Time Words
                        </span>
                      </div>
                      <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                        Streams findings onto your screen every few seconds as you speak. Great when you want to <strong>watch text appear</strong>, click any line to edit mid-session without overwriting your edits, and use hands-free voice commands. Uses its own Speech Recognition Model dropdown.
                      </p>
                    </div>

                    <div className="p-3.5 rounded-xl border border-indigo-200 dark:border-indigo-800/60 bg-indigo-50/60 dark:bg-indigo-950/30 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-sm text-indigo-900 dark:text-indigo-200 flex items-center gap-1.5">
                          <Layers className="w-4 h-4" /> Batch Mode
                        </span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-900/70 text-indigo-800 dark:text-indigo-200">
                          5–50+ Cases
                        </span>
                      </div>
                      <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                        Queue multiple recordings, dropped files, or pasted clinical cases. Set global + per-case Template IDs, reorder items, run 1–6 parallel workers, review <strong>Decision-1 QA Triage</strong> badges, or submit a <strong>50% Off Paid Async Batch</strong> overnight.
                      </p>
                    </div>

                    <div className="p-3.5 rounded-xl border border-purple-200 dark:border-purple-800/60 bg-purple-50/60 dark:bg-purple-950/30 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-sm text-purple-900 dark:text-purple-200 flex items-center gap-1.5">
                          <Bot className="w-4 h-4" /> Autonomous
                        </span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-100 dark:bg-purple-900/70 text-purple-800 dark:text-purple-200">
                          Spoken Assistant
                        </span>
                      </div>
                      <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                        Speak naturally across multiple patients, attach staged files by name, switch templates, save to Drive/HTML, or jump back mid-speech (<em>&quot;Going back to Patient 1, add 4mm midline shift...&quot;</em>). Supports post-run voice edits via <strong>Dictate Changes / Refine Autonomous Reports</strong>.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Live Stream Voice Commands */}
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/40 space-y-3">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-white">
                      <Mic className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      <span>Live Stream Voice Command Cheat-Sheet</span>
                    </div>
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200">
                      Obeys &amp; strips command words
                    </span>
                  </div>
                  <div className="divide-y divide-slate-200 dark:divide-slate-700/70 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/80 overflow-hidden">
                    {VOICE_COMMANDS.map((cmd) => (
                      <div
                        key={cmd.say}
                        className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-4 text-xs"
                      >
                        <span className="font-bold text-blue-700 dark:text-blue-300 sm:w-5/12">
                          {cmd.say}
                        </span>
                        <span className="text-slate-600 dark:text-slate-300 sm:w-7/12">
                          {cmd.effect}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Autonomous Spoken Aliases, Macros & Templates */}
                <div className="p-4 rounded-xl border border-purple-200 dark:border-purple-800/60 bg-purple-50/50 dark:bg-purple-950/20 space-y-2.5">
                  <div className="flex items-center gap-2 font-bold text-sm text-purple-900 dark:text-purple-200">
                    <Sparkles className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                    <span>Autonomous Spoken Shortcuts (Aliases, Macros &amp; Templates)</span>
                  </div>
                  <ul className="space-y-2 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                    <li>
                      <strong>1. Spoken File Aliases:</strong> Stage PDFs, images, or pasted notes first and give each a short Spoken Alias like{' '}
                      <code className="px-1 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[11px]">
                        &quot;Brain MRI&quot;
                      </code>{' '}
                      or{' '}
                      <code className="px-1 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[11px]">
                        &quot;case 2 lab&quot;
                      </code>
                      . Then simply say <em>&quot;Attach Brain MRI to Patient 1 and case 2 lab to Patient 2.&quot;</em>
                    </li>
                    <li>
                      <strong>2. Spoken Macros &amp; Dictionary:</strong> Trigger saved macros by name (e.g., <em>&quot;macro normal brain&quot;</em>) or instruct Autonomous to add/update reusable macros and clinical terms.
                    </li>
                    <li>
                      <strong>3. Spoken Template IDs &amp; Cross-Turn Edits:</strong> Say <em>&quot;use template id 42&quot;</em>, <em>&quot;merge with template id C1&quot;</em>, <em>&quot;combine templates 5 and 200&quot;</em>, rename headings, or correct an earlier patient before finishing — plus trigger <em>&quot;save all reports to Google Drive and download batch HTML.&quot;</em>
                    </li>
                  </ul>
                </div>
              </div>
            )}

            {/* ============================================================ */}
            {/* TAB 3: UPI PAYMENT, PAID MODES & SAVING MONEY */}
            {/* ============================================================ */}
            {activeTab === 'upi_paid_savings' && (
              <div className="space-y-5">
                {/* Direct Client-Side Architecture Reassurance */}
                <div className="p-3.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/70 flex items-start gap-2.5 text-xs text-blue-900 dark:text-blue-200">
                  <Lock className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  <div>
                    <strong>100% Direct From Your Browser — Zero Developer Cloud Billing or Backend:</strong>{' '}
                    Every dictation travels straight from your device to Google AI Studio (or your chosen gateway) using <strong>your own API key and spending cap</strong>. There is no developer proxy server, no central wallet, and no middleman fee.
                  </div>
                </div>

                {/* Option A — Free Forever */}
                <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/50 dark:bg-emerald-950/20 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-bold text-sm text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      <span>Option A — Free Forever (₹0 / month)</span>
                    </h4>
                    <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200">
                      Zero Card Needed
                    </span>
                  </div>
                  <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed list-disc list-inside">
                    <li>
                      <strong>Turn Silence Trim ON (Free, 0 API Cost):</strong> Cuts dead-air pauses locally in your browser before sending audio, shrinking audio length by <strong>~40–65%</strong> so free quotas stretch much further and uploads finish faster.
                    </li>
                    <li>
                      <strong>Custom Free Keys + 9 Built-In Keys:</strong> Add your own free Google AI Studio keys or use the unlocked 9-key pool with automatic rotation.
                    </li>
                    <li>
                      <strong>Daily 1:30 PM IST Reset:</strong> Google free-tier daily quotas refresh automatically every day at <strong>1:30 PM IST</strong> (08:00 UTC).
                    </li>
                    <li>
                      <strong>Beat Busy Hours by Picking Fast Backups:</strong> If <strong>Gemini 4 Hydrogen</strong> is crowded, switch to <strong>Gemini 3.8 Flash</strong> (top quality, fast), <strong>Gemini Robotics ER-2 Preview</strong> (disciplined clinical formatting), or <strong>Gemini 3.6 Flash</strong> (great routine workhorse).
                    </li>
                  </ul>
                </div>

                {/* Option B — Google AI Studio Direct INR Prepay via UPI */}
                <div className="p-4 rounded-xl border border-blue-200 dark:border-blue-800/70 bg-white dark:bg-slate-800/50 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-bold text-sm sm:text-base text-slate-900 dark:text-white flex items-center gap-2">
                      <IndianRupee className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                      <span>Option B — Google AI Studio Direct INR Prepay via UPI</span>
                    </h4>
                    <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-200">
                      Recommended Paid (~₹0.38–₹0.77/report)
                    </span>
                  </div>

                  {/* Step-by-step zero-credit-card guide */}
                  <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700/80 space-y-2">
                    <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      Step-by-Step Zero-Credit-Card Setup (India INR Prepay):
                    </div>
                    <ol className="list-decimal list-inside space-y-1.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                      <li>
                        Open{' '}
                        <code className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[11px]">
                          aistudio.google.com/api-keys
                        </code>{' '}
                        → click <strong>Set up billing</strong> on a project → choose country <strong>India (INR)</strong>.
                      </li>
                      <li>
                        Fund via <strong>Pay with UPI</strong> (scan QR with GPay, PhonePe, or Paytm), <strong>NetBanking</strong>, or an Indian e-commerce-enabled <strong>Debit Card</strong> (in <em>Google Cloud Console → Billing → Payment overview → Make a payment / Pay early</em>). Minimum top-up is <strong>~$5 (~₹500 + 18% GST)</strong>; credits remain valid 12 months.
                      </li>
                      <li>
                        Copy the API key from that billed project, open <strong>API Keys</strong> here, switch to <strong>Paid Google Key</strong> mode, and paste it in. (~₹500 covers ~650–1,300 reports on 3.8 / 3.6 Flash!)
                      </li>
                    </ol>
                  </div>

                  {/* Critical Financial & Privacy Warnings */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="p-3 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 space-y-1">
                      <div className="font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                        <span>$300 Free Trial Does NOT Apply</span>
                      </div>
                      <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                        Google Cloud&apos;s $300 welcome/trial credit cannot be used for Gemini API / AI Studio. Only your prepaid INR balance pays for API calls.
                      </p>
                    </div>

                    <div className="p-3 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 space-y-1">
                      <div className="font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                        <ShieldAlert className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                        <span>Auto-Reload OFF + Spend Caps</span>
                      </div>
                      <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                        Keep <strong>Auto-Reload OFF</strong> so calls stop cleanly when balance reaches ₹0. Also set an <strong>AI Studio Spend Cap</strong> (<code className="font-mono text-[11px]">aistudio.google.com/spend</code>) and <strong>Cloud Budget Alerts</strong> (50%, 80%, 100%, e.g. ₹1,000/mo).
                      </p>
                    </div>

                    <div className="p-3 rounded-xl bg-rose-50/80 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 space-y-1">
                      <div className="font-bold text-rose-900 dark:text-rose-200 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                        <span>UPI AutoPay Mandate Warning</span>
                      </div>
                      <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                        If your bank rejects Google&apos;s recurring UPI AutoPay prompt during setup, use <strong>Manual Payment (Pay with UPI QR)</strong> or verify with an Indian Debit Card while keeping Auto-Reload OFF. <strong>Never delete your primary payment method without adding a backup first</strong>, or Google may mark the billing account <em>Closed</em> even with balance left.
                      </p>
                    </div>

                    <div className="p-3 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 space-y-1">
                      <div className="font-bold text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span>Zero Model Training Privacy</span>
                      </div>
                      <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                        On Google&apos;s Paid Tier, data is <strong>NOT used to train or improve Google models</strong>. Keep <strong>Web/Search Grounding OFF</strong> and continue omitting patient registration IDs/names for maximum safety.
                      </p>
                    </div>
                  </div>

                  {/* Paid Mode Comparison across Exact 7 Models */}
                  <div className="space-y-2.5">
                    <div className="text-xs font-bold text-slate-900 dark:text-white">
                      Paid Mode Comparison (3 Ways to Run — Exact 7 Models Only)
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700 space-y-1">
                        <div className="font-bold text-slate-900 dark:text-white">
                          1. Instant Standard
                        </div>
                        <div className="text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                          100% rate • ~1–5 sec • All 7/7 models
                        </div>
                        <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                          Fastest turnaround during busy reporting hours. ~₹0.77/report on 3.8/3.6 Flash (~₹1.54 on 4 Hydrogen, incl. 18% GST).
                        </p>
                      </div>
                      <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 space-y-1">
                        <div className="font-bold text-emerald-900 dark:text-emerald-200">
                          2. 50% Off Flex Mode
                        </div>
                        <div className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                          Half price • ~15–45 sec • 6/7 models
                        </div>
                        <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                          Cuts cost to ~₹0.38/report on 3.8/3.6 Flash. Works on 6/7 models (<strong>Robotics ER-2 Preview uses Instant Standard</strong>). Auto-switches to Standard if Flex is busy (when toggle ON).
                        </p>
                      </div>
                      <div className="p-3 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800/60 space-y-1">
                        <div className="font-bold text-indigo-900 dark:text-indigo-200">
                          3. 50% Off Async Batch
                        </div>
                        <div className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                          Half price • Minutes–hours • All 7/7 models
                        </div>
                        <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                          Available inside <strong>Batch Mode</strong> for 5–50+ queued scans (up to 24h SLA, often &lt;30m). Safe to close or refresh the tab and check status later.
                        </p>
                      </div>
                    </div>

                    {/* Exact 7-Model Paid Matrix Table */}
                    <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200">
                            <th className="py-2 px-3 font-bold">Model (Exact 7)</th>
                            <th className="py-2 px-3 font-bold">Instant Standard</th>
                            <th className="py-2 px-3 font-bold">50% Off Flex (15–45s)</th>
                            <th className="py-2 px-3 font-bold">50% Off Async Batch</th>
                            <th className="py-2 px-3 font-bold">Est. 2-Min Report (incl. GST)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 dark:divide-slate-700/70 bg-white dark:bg-slate-900/60">
                          {SEVEN_MODELS_GUIDE.map((m) => (
                            <tr key={m.name}>
                              <td className="py-2 px-3 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                {m.name}
                              </td>
                              <td className="py-2 px-3 text-emerald-700 dark:text-emerald-400 font-medium">
                                Yes
                              </td>
                              <td
                                className={`py-2 px-3 font-medium ${
                                  m.flexSupport.startsWith('No')
                                    ? 'text-amber-700 dark:text-amber-300'
                                    : 'text-emerald-700 dark:text-emerald-400'
                                }`}
                              >
                                {m.flexSupport}
                              </td>
                              <td className="py-2 px-3 text-emerald-700 dark:text-emerald-400 font-medium">
                                {m.batchSupport}
                              </td>
                              <td className="py-2 px-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                {m.estCost}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>

                {/* Option C — Third-Party Indian UPI Gateways (Honest Guide) */}
                <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/50 dark:bg-amber-950/20 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="font-bold text-sm text-amber-900 dark:text-amber-200 flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                      <span>Option C — Third-Party Indian UPI Gateways (Honest Compatibility Guide)</span>
                    </h4>
                    <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-200">
                      Voice Audio (OpenRouter Bridge) &amp; Text-Only Options
                    </span>
                  </div>
                  <div className="space-y-2 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                    <p>
                      Because this app runs <strong>100% directly in your browser</strong> with <strong>no developer cloud billing or backend server</strong>, third-party gateways must pass browser security checks (CORS) and explicitly accept direct Gemini audio:
                    </p>
                    <ul className="space-y-1.5 list-disc list-inside">
                      <li>
                        <strong>OpenRouter via <code className="px-1 py-0.5 rounded bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[11px]">upi.rozo.ai</code> — Supports Voice Audio Dictation (6/7 Models):</strong>{' '}
                        If your bank rejects Google Cloud INR UPI AutoPay, OpenRouter works in-browser with <strong>voice dictation</strong> on <em>4 Hydrogen, 3.8 Flash, 3.6 Flash, 3 Flash Preview, 3.5 Flash</em> &amp; <em>3.5 Flash Lite</em> (<strong>no Robotics ER-2 Preview</strong>). Top up by pasting OpenRouter&apos;s Coinbase link into <code className="font-mono text-[11px]">upi.rozo.ai</code> (Razorpay UPI) — adds <strong>~11.3% combined bridge/crypto fee</strong> on non-refundable rails, <strong>+10% on 3.8 Flash</strong>, zero 50% Flex/Batch, and a <strong>14.5 MB inline limit</strong> (no 2 GB Files API — keep <strong>Silence Trim ON</strong>).
                      </li>
                      <li>
                        <strong>AICredits.in (₹50 Razorpay UPI min) &amp; AIRouter.in (~₹90 Razorpay UPI min) — Text / Pasted Notes / Q&amp;A Only:</strong>{' '}
                        Both connect directly from the browser for <strong>typed/pasted clinical notes, image templates, Error Check, and Q&amp;A</strong>, but <strong>do NOT support browser voice audio dictation</strong> or 50% Flex/Batch (and miss Robotics ER-2 Preview, plus add top-up/forex/markup fees).
                      </li>
                      <li>
                        <strong>velona.in — Blocked in Browser CORS (Excluded):</strong>{' '}
                        Its servers reject browser CORS preflight checks without a developer proxy server, so a pure client-side browser app cannot connect to it directly.
                      </li>
                    </ul>
                    <p className="text-[11px] font-medium text-amber-900 dark:text-amber-200 pt-0.5">
                      Bottom line: Choose <strong>Option B (Google AI Studio Direct INR Prepay via UPI)</strong> whenever possible — it stays cheapest (<strong>~₹0.38/report</strong>), unlocks all <strong>7/7 models</strong> (including Robotics ER-2 Preview) + <strong>2 GB Files API</strong>, and includes <strong>50% Off Flex &amp; Async Batch</strong> with Zero Model Training privacy.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* ============================================================ */}
            {/* TAB 4: SETTINGS EXPLAINED */}
            {/* ============================================================ */}
            {activeTab === 'settings' && (
              <div className="space-y-5">
                {/* All 7 Models */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      The 7 AI Models — Plain-English 1-Liner Guide
                    </h4>
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                      Same 7 models across Free &amp; Paid modes
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2">
                    {SEVEN_MODELS_GUIDE.map((model) => (
                      <div
                        key={model.name}
                        className="p-3 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                              {model.name}
                            </span>
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${model.tierBadge}`}
                            >
                              {model.tier}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                            {model.summary}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Every Toggle & Dropdown Explained */}
                <div className="space-y-2.5">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Settings Bar &amp; App Controls Explained
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/50 space-y-1.5">
                      <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <RefreshCw className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                        <span>Routing Policy (Backup Switching)</span>
                      </div>
                      <ul className="space-y-1 text-slate-600 dark:text-slate-300 leading-relaxed">
                        <li>
                          <strong>Top + Medium Auto:</strong> Starts on your chosen model and smoothly steps through top then medium backups if busy.
                        </li>
                        <li>
                          <strong>Top Quality Only:</strong> Only rotates between <em>4 Hydrogen</em> and <em>3.8 Flash</em>.
                        </li>
                        <li>
                          <strong>Selected Model Only:</strong> Never switches models automatically.
                        </li>
                      </ul>
                    </div>

                    <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/50 space-y-1.5">
                      <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                        <span>Automatic Error Finding (Decision-1 QA)</span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                        Runs a quiet second clinical safety check on finished reports for left/right laterality slips, contradictions, missing impression points, <strong>CRITICAL STAT</strong> / <strong>URGENT</strong> flags, and a <strong>Completeness (X/3)</strong> score.
                      </p>
                    </div>

                    <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/50 space-y-1.5">
                      <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <Scissors className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                        <span>Silence Trim (VAD • 0 Cost)</span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                        Removes silent pauses inside your browser and compacts audio to 32 kbps Ogg/Opus before upload. Costs ₹0, saves 40–65% audio size, and always lets you download both Original and Compacted audio.
                      </p>
                    </div>

                    <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/50 space-y-1.5">
                      <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                        <span>Auto-Pause Busy Models</span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                        When ON (<strong>5m–60m Skip</strong>), briefly rests a crowded model so your next report finishes fast on a healthy backup. Turn OFF (<strong>Always Try First</strong>) or manually select the model from the dropdown to retry immediately.
                      </p>
                    </div>

                    <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/50 space-y-1.5">
                      <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <Key className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                        <span>&gt;= 2 Keys Extra-Quota Retry Toggle</span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                        <em>Try All Keys on Top Models When Busy (Uses Extra Quota)</em> appears when 2+ keys are active. Ideal if you do a few scans a day and want every key tried on <em>4 Hydrogen / 3.8 Flash</em> before stepping down.
                      </p>
                    </div>

                    <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/50 space-y-1.5">
                      <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <Palette className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                        <span>Power Mode &amp; 16 Visual Themes</span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                        Turn <strong>Power Mode OFF</strong> for Low Power / Smooth Mode on older PACS workstations (removes heavy animations). Pick from <strong>16 Themes</strong> (White/Light, Dark, Soothing, Ocean Breeze, Aurora, Nordic Frost, Warm Espresso, and more) in the header.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ============================================================ */}
            {/* TAB 5: TEMPLATES, MACROS & EXPORT */}
            {/* ============================================================ */}
            {activeTab === 'templates_macros' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-1.5">
                    <div className="font-bold text-sm text-slate-900 dark:text-white">
                      Built-In IDs 1–300 &amp; Custom C1+
                    </div>
                    <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                      Includes <strong>300 built-in radiology templates</strong> numbered <code className="font-mono px-1 rounded bg-white dark:bg-slate-800">1–300</code> plus supplemental presets. Every custom template you save gets a short spoken ID like <code className="font-mono px-1 rounded bg-white dark:bg-slate-800">C1</code>, <code className="font-mono px-1 rounded bg-white dark:bg-slate-800">C2</code>, etc.
                    </p>
                  </div>

                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-1.5">
                    <div className="font-bold text-sm text-slate-900 dark:text-white">
                      Multi-Template Combine &amp; Sticky Upcoming
                    </div>
                    <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                      Check 2+ templates (e.g., CT Brain + Angio), reorder them, and apply as one combined report. Enable <strong>Set for Upcoming Reports</strong> to keep your chosen template locked automatically across consecutive cases.
                    </p>
                  </div>

                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-1.5">
                    <div className="font-bold text-sm text-slate-900 dark:text-white">
                      Import .docx, Screenshots &amp; Text
                    </div>
                    <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                      Inside <em>Custom Instructions &amp; Templates → Create</em>, upload a hospital Word <code className="font-mono px-1 rounded bg-white dark:bg-slate-800">.docx</code> file, drop a photo/screenshot of a printed template, or paste text to save your own <code className="font-mono px-1 rounded bg-white dark:bg-slate-800">C1+</code> format.
                    </p>
                  </div>

                  <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-1.5">
                    <div className="font-bold text-sm text-slate-900 dark:text-white">
                      Macros &amp; Radiology Vocabulary
                    </div>
                    <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                      Open <strong>Macros</strong> in the top header to save standard normal studies or paragraphs (e.g., <em>&quot;macro normal brain&quot;</em>) and specialty spelling words. Quick-insert directly into any open report, export/import JSON, or sync via Drive.
                    </p>
                  </div>
                </div>

                {/* Export, PACS/RIS Copy, Drive & Workstation Gist Sync */}
                <div className="p-4 rounded-xl border border-blue-200 dark:border-blue-800/60 bg-blue-50/50 dark:bg-blue-950/20 space-y-3 text-xs">
                  <div className="font-bold text-sm text-blue-900 dark:text-blue-200 flex items-center gap-2">
                    <Copy className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                    <span>Clean PACS / RIS Copy, Downloads &amp; Cloud Sync</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div className="p-3 rounded-lg bg-white/80 dark:bg-slate-900/70 border border-blue-200/70 dark:border-blue-800/40 space-y-1">
                      <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <Download className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                        <span>PACS/RIS, .docx, .rtf, .html</span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                        Click <strong>Copy Rich Text</strong> in the editor to paste cleanly into PACS, RIS, or MS Word with bolding intact and zero stray table boxes. Or download <strong>Word (.docx)</strong>, <strong>RTF (.rtf)</strong>, <strong>HTML (.html)</strong>, and per-patient bundles.
                      </p>
                    </div>
                    <div className="p-3 rounded-lg bg-white/80 dark:bg-slate-900/70 border border-blue-200/70 dark:border-blue-800/40 space-y-1">
                      <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <Cloud className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        <span>Google Drive Auto-Save</span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                        Connect Drive in the top-left badge to auto-archive finished HTML reports into <code className="font-mono text-[11px]">Radiology Dictations/</code>, browse past reports, and sync custom templates, macros, and keys across clinics.
                      </p>
                    </div>
                    <div className="p-3 rounded-lg bg-white/80 dark:bg-slate-900/70 border border-blue-200/70 dark:border-blue-800/40 space-y-1">
                      <div className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <ArrowRight className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                        <span>Workstation Gist Sync</span>
                      </div>
                      <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                        Dictate on your laptop/phone and send finished text directly to your hospital PACS workstation via a private GitHub Gist ID &amp; Token inside <strong>Hospital Workstation Sync</strong>.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ============================================================ */}
            {/* TAB 6: SAFETY NETS & RECOVERY */}
            {/* ============================================================ */}
            {activeTab === 'recovery' && (
              <div className="space-y-3 text-xs">
                <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/50 dark:bg-emerald-950/20 flex items-start gap-3">
                  <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-bold text-sm text-emerald-900 dark:text-emerald-200">
                      1. Zero-Loss Interrupted Recording Recovery
                    </div>
                    <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                      Audio chunks are continuously auto-saved to local browser storage (IndexedDB) while you speak and before AI processing. If the browser closes, refreshes, or loses Wi-Fi unexpectedly, an amber <strong>Interrupted Audio Recording Detected</strong> or <strong>Interrupted Audio Recovered</strong> banner appears automatically so you can click <strong>Restore &amp; Transcribe</strong> / <strong>Process Audio Now</strong> or download the audio file.
                    </p>
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-blue-200 dark:border-blue-800/60 bg-blue-50/50 dark:bg-blue-950/20 flex items-start gap-3">
                  <Volume2 className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-bold text-sm text-blue-900 dark:text-blue-200">
                      2. Live Stream WAV Backup &amp; Restore
                    </div>
                    <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                      Every Live Stream session caches raw PCM audio chunks safely on your device. If Live Dictation is interrupted before finishing, reopening Live Mode shows an <strong>Interrupted Live Dictation Detected</strong> card with one-click <strong>Save WAV Audio</strong> or <strong>Restore &amp; Generate Report</strong>.
                    </p>
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-indigo-200 dark:border-indigo-800/60 bg-indigo-50/50 dark:bg-indigo-950/20 flex items-start gap-3">
                  <RefreshCw className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-bold text-sm text-indigo-900 dark:text-indigo-200">
                      3. Undo &quot;Record New Dictation&quot; Snackbar &amp; Finding Undo
                    </div>
                    <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                      Clicked <em>Record New Dictation</em> by mistake? A floating <strong>Previous dictation cleared — Undo</strong> snackbar appears at the bottom with a countdown to bring back your entire report, separate patient tabs, and chat history in one click. Deleting or editing individual lines also triggers a 15-second <strong>Undo</strong> button.
                    </p>
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/50 dark:bg-amber-950/20 flex items-start gap-3">
                  <Mic className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <div className="font-bold text-sm text-amber-900 dark:text-amber-200">
                      4. Stored &quot;Dictate Changes&quot; Audio Replay
                    </div>
                    <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                      Whenever you use <strong>Dictate Report Changes</strong> on a report, your spoken edit clip is stored safely per report in browser IndexedDB. If an AI call hits a network bump or model limit, click <strong>Retrieve Stored Audio</strong> to listen back, download it, or click <strong>Apply Changes</strong> to replay it instantly without repeating yourself.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {/* ============================================================ */}
            {/* TAB 7: TROUBLESHOOTING */}
            {/* ============================================================ */}
            {activeTab === 'troubleshooting' && (
              <div className="space-y-3 text-xs">
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-1">
                  <div className="font-bold text-sm text-slate-900 dark:text-white">
                    &quot;Model is temporarily busy&quot; / Amber paused badge (5m–60m)
                  </div>
                  <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                    Google&apos;s servers are momentarily crowded for that model. With <strong>Auto-Pause Busy Models</strong> ON, the app switches to a healthy backup automatically and pauses the busy model briefly so your next report doesn&apos;t stall. Click <strong>Try Again</strong> on the amber pill, pick another model, or turn Auto-Pause OFF if you want to force retrying it first.
                  </p>
                </div>

                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-1">
                  <div className="font-bold text-sm text-slate-900 dark:text-white">
                    &quot;Daily limit reached — resets at 1:30 PM IST&quot;
                  </div>
                  <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                    Your current free key reached Google&apos;s daily request allowance for that model (note: <em>3.6 Flash</em> and <em>3.5 Flash</em> share one daily bucket). You can add another free Google AI Studio key, select a different model with remaining quota (like <em>3.8 Flash</em> or <em>Robotics ER-2 Preview</em>), wait for the automatic <strong>1:30 PM IST</strong> reset, or switch to Paid INR Prepay.
                  </p>
                </div>

                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-1">
                  <div className="font-bold text-sm text-slate-900 dark:text-white">
                    &quot;Flex fell back to Instant Paid Mode&quot;
                  </div>
                  <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                    50% Off Flex uses Google&apos;s spare-capacity queue and can occasionally be shed at peak times. Because your fallback option is ON, the app automatically finished the report in <strong>Instant Standard Paid Mode</strong> so you weren&apos;t stuck waiting. Turn off the fallback toggle in API Keys if you prefer waiting/retrying strictly at 50% off, or use <strong>Paid Async Batch</strong>.
                  </p>
                </div>

                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-1">
                  <div className="font-bold text-sm text-slate-900 dark:text-white">
                    &quot;Batch Queued / Running&quot; (Paid Async Batch)
                  </div>
                  <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                    Paid Async Batch (50% off across all 7 models) runs in Google&apos;s background queue and typically finishes in minutes to a few hours (up to 24h SLA). Your job ID is saved in local browser storage — feel free to refresh or close the tab, return to <strong>Batch Mode</strong>, and click <strong>Check Status Now</strong> (or <strong>Cancel</strong> if needed urgently).
                  </p>
                </div>

                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-1">
                  <div className="font-bold text-sm text-slate-900 dark:text-white">
                    Microphone Blocked, Muted, or Busy
                  </div>
                  <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                    Click the lock/microphone icon in your browser&apos;s address bar and set Microphone to <strong>Allow</strong>. If it says mic is busy or muted, check physical headset mute switches, close other video/recording tabs holding the microphone, and reload the page.
                  </p>
                </div>

                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40 space-y-1">
                  <div className="font-bold text-sm text-slate-900 dark:text-white">
                    Google Drive HTML Preview Looks Plain or Copy Buttons Don&apos;t Work
                  </div>
                  <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                    Google Drive&apos;s built-in file viewer strips interactive buttons for security. Download the <code className="font-mono px-1 rounded bg-white dark:bg-slate-800">.html</code> file to your device and open it in Google Chrome — or click <strong>Open in Chrome 🌐</strong> inside the Drive menu — to restore one-click PACS/RIS copy and inline editing.
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-6 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <HelpCircle className="w-3.5 h-3.5 text-blue-500 shrink-0" />
            <span>Runs 100% locally in your browser using your own API keys &amp; spending caps.</span>
          </div>
          <div className="flex items-center gap-2 ml-auto">
            {onOpenApiKeyModal && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenApiKeyModal();
                }}
                className="px-3.5 py-1.5 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white shadow-xs transition-colors cursor-pointer"
              >
                Open API Keys &amp; Cost Settings
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 rounded-xl text-xs font-semibold bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-100 transition-colors cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default HelpGuideModal;
