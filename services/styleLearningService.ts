import {
  DEFAULT_SELECTED_MODEL,
  getFreeTierModelFallbackChain,
  getModelDisplayLabel,
  getOptimalThinkingLevel,
} from '../constants';
import {
  executeWithApiKeyFailover,
  getModelFallbackPolicy,
  isDailyQuotaExhaustedError,
  isModelTemporarilyUnavailable,
  isPaidDirectActive,
  markModelTemporarilyUnavailable,
} from './apiKeyService';
import { parseDocx } from './docxService';
import { blobToBase64, callDecisionsApi } from './geminiService';
import {
  ALL_STYLE_TRAITS,
  STYLE_TRAIT_CATEGORY_LABELS,
  buildDecisionQuestionsForTraits,
  selectApplicableStyleTraits,
  type StyleStatSummary,
  type StyleTraitCategory,
  type StyleTraitSpec,
  type StyleVectorEntry,
} from './styleTraits';
import { isUpiGatewayActive } from './upiGatewayService';

export type { StyleStatSummary, StyleVectorEntry } from './styleTraits';

export interface StyleLearningProgress {
  phase:
    | 'parsing'
    | 'profiling_stats'
    | 'extracting_notes'
    | 'synthesizing'
    | 'done'
    | 'error';
  message: string;
  current: number;
  total: number;
  filesProcessed: number;
  estimatedReports: number;
  activeModel?: string;
}

export interface StyleLearningResult {
  instructions: string;
  filesProcessed: number;
  filesSkipped: string[];
  estimatedReports: number;
  batchesAnalyzed: number;
  notesSynthesized: number;
  statsSummary: StyleStatSummary;
  usedModels: string[];
}

type IngestedChunk =
  | {
      kind: 'text';
      label: string;
      text: string;
      reportCount: number;
    }
  | {
      kind: 'binary';
      label: string;
      mimeType: string;
      base64: string;
      reportCount: number;
    };

const MAX_BINARY_FILE_BYTES = 12 * 1024 * 1024; // 12 MB safe inline limit per PDF/image
const MAX_TEXT_FILE_BYTES = 15 * 1024 * 1024; // 15 MB per plain text/RTF/HTML file
const TEXT_CHUNK_TARGET_CHARS = 18000; // ~4.5k tokens — Free-Tier friendly TPM
const DECISION_BATCH_MAX_CHARS = 45000; // ~11k tokens per Decision-2 call
const MAX_DECISION_BATCHES = 8; // Covers huge corpora fast with $0 output tokens
const MAX_DECISION_QUESTIONS_BEFORE_SPLIT = 200; // Split large applicable trait payloads safely
const DECISION_QUESTION_SUB_BATCH_SIZE = 160; // Keeps each Free-Tier Decision-2 call TPM-friendly
const MAX_GENERATIVE_CHUNKS_WARNING = 40;
const INTER_CALL_DELAY_MS = 250;

/**
 * Redacts obvious patient/hospital identifiers locally in RAM before sending any text to Gemini.
 * Preserves clinical wording, headings, punctuation, spacing, and formatting habits.
 */
export function redactPhiFromReportText(raw: string): string {
  if (!raw) return '';
  return raw
    // Strip explicit identifier header lines
    .replace(
      /^[ \t]*(?:patient\s*name|pt\.?\s*name|mrn|uhid|ip\s*(?:no\.?|number|#)|op\s*(?:no\.?|number|#)|reg(?:istration)?\.?\s*(?:no\.?|number|id)|accession(?:\s*no\.?)?|dob|date\s+of\s+birth|age\s*\/\s*sex|phone|mobile|contact|tel(?:ephone)?|email|address|aadhaar|aadhar|ssn|ref(?:erred)?\.?\s*(?:by|dr\.?)|consultant\s*name|reported\s*by|signed\s*by)[ \t]*[:=-][^\n]*$/gim,
      '[REDACTED_HEADER]'
    )
    // Mask email addresses & phone-like 10-digit numbers inline
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[EMAIL]')
    .replace(/(?<!\d)(?:\+91[\s-]?)?[6-9]\d{9}(?!\d)/g, '[PHONE]')
    // Collapse consecutive redacted lines cleanly
    .replace(/(?:\[REDACTED_HEADER\]\s*\n?)+/g, '[REDACTED_HEADER]\n')
    .trim();
}

/**
 * Lightweight RTF-to-plain-text cleaner for old hospital WordPad/RTF reports.
 */
export function stripRtfToPlainText(rtf: string): string {
  if (!rtf || !rtf.trim().startsWith('{\\rtf')) return rtf;
  return rtf
    .replace(/\\par[d]? ?\b/gi, '\n')
    .replace(/\\line ?\b/gi, '\n')
    .replace(/\\tab ?\b/gi, '\t')
    .replace(/\\'[0-9a-f]{2}/gi, '')
    .replace(/\\(?:fonttbl|colortbl|stylesheet|info|pict|object|header|footer)[^{}]*\{[^{}]*\}/gi, '')
    .replace(/\\[a-z]+-?\d* ?/gi, '')
    .replace(/[{}]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Lightweight HTML-to-plain-text stripper for exported PACS/EMR HTML reports.
 */
export function stripHtmlToPlainText(html: string): string {
  return html
    .replace(/<(?:script|style)[\s\S]*?<\/(?:script|style)>/gi, ' ')
    .replace(/<\/?(?:p|div|br|li|tr|h[1-6]|table)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Splits a multi-report document (containing a random number of merged radiology reports)
 * into clean individual report strings whenever boundary cues exist.
 */
export function splitMultiReportText(rawText: string): string[] {
  const clean = rawText.replace(/\r\n/g, '\n').trim();
  if (!clean) return [];

  // Primary boundary markers: explicit form feeds or divider lines first
  const dividerSplit = clean
    .split(/(?:\f+|(?:\n[ \t]*[-=_]{5,}[ \t]*\n))/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 40);

  if (dividerSplit.length >= 2) {
    return dividerSplit;
  }

  // Next, try splitting on repeated top-of-report header blocks (when no divider lines exist)
  const headerSplit = clean
    .split(/(?=\n{2,}[ \t]*(?:\[REDACTED_HEADER\]|PATIENT\s*NAME\s*:|NAME\s*:|STUDY\s*:\s*(?:CT|MRI|MR|USG|X-?RAY|HRCT|CECT|NCCT)))/i)
    .map((p) => p.trim())
    .filter((p) => p.length >= 40);

  if (headerSplit.length >= 2) {
    return headerSplit;
  }

  // Secondary heuristic: count IMPRESSION / CONCLUSION blocks to estimate multi-report count
  const impressionHeaders = clean.match(/\b(?:IMPRESSION|CONCLUSION|OPINION)\s*:/gi);
  if (impressionHeaders && impressionHeaders.length >= 2) {
    const byStudyTitle = clean
      .split(/(?=\n[ \t]*(?:C\.?\s*T\.?\s*SCAN|CT\s+|MRI\s+|MR\s+|USG\s+|ULTRASOUND|HRCT\s+|CECT\s+|NCCT\s+|X-?\s*RAY|CHEST\s+PA|MAMMOGRAPH)[A-Z0-9\s(),/-]{3,60}\n)/)
      .map((p) => p.trim())
      .filter((p) => p.length >= 60);
    if (byStudyTitle.length >= 2) {
      return byStudyTitle;
    }
  }

  return [clean];
}

/**
 * Packs an arbitrary number of extracted reports (from 1 to 2,000+) into Free-Tier-safe
 * text chunks of ~18,000 chars each without slicing mid-report unless a single report is huge.
 */
export function buildTextAnalysisChunks(
  fileLabel: string,
  reports: string[],
  targetChars: number = TEXT_CHUNK_TARGET_CHARS
): Array<{ kind: 'text'; label: string; text: string; reportCount: number }> {
  const chunks: Array<{ kind: 'text'; label: string; text: string; reportCount: number }> = [];
  let buf: string[] = [];
  let bufLen = 0;
  let chunkIdx = 1;

  const flush = () => {
    if (buf.length === 0) return;
    chunks.push({
      kind: 'text',
      label: `${fileLabel} (part ${chunkIdx})`,
      text: buf.join('\n\n---\n\n'),
      reportCount: buf.length,
    });
    buf = [];
    bufLen = 0;
    chunkIdx += 1;
  };

  for (const rep of reports) {
    const trimmed = rep.trim();
    if (!trimmed) continue;

    if (trimmed.length > targetChars) {
      flush();
      for (let off = 0; off < trimmed.length; off += targetChars) {
        chunks.push({
          kind: 'text',
          label: `${fileLabel} (part ${chunkIdx})`,
          text: trimmed.slice(off, off + targetChars),
          reportCount: 1,
        });
        chunkIdx += 1;
      }
      continue;
    }

    if (bufLen > 0 && bufLen + trimmed.length > targetChars) {
      flush();
    }
    buf.push(trimmed);
    bufLen += trimmed.length + 7;
  }

  flush();
  return chunks;
}

function getFileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : '';
}

function inferBinaryMime(file: File, ext: string): string | null {
  if (ext === 'pdf' || file.type === 'application/pdf') return 'application/pdf';
  if (file.type && /^image\/(png|jpeg|jpg|webp)$/i.test(file.type)) {
    return file.type === 'image/jpg' ? 'image/jpeg' : file.type;
  }
  if (ext === 'png') return 'image/png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'webp') return 'image/webp';
  return null;
}

/**
 * Ingests mixed files (.docx, .pdf, .txt, .rtf, .md, .csv, .html, images, etc.) strictly in RAM.
 */
async function ingestMixedFilesToChunks(
  files: File[],
  onProgress?: (p: StyleLearningProgress) => void
): Promise<{
  chunks: IngestedChunk[];
  filesProcessed: number;
  filesSkipped: string[];
  estimatedReports: number;
}> {
  const allTextReports: Array<{ label: string; text: string }> = [];
  const binaryChunks: IngestedChunk[] = [];
  const filesSkipped: string[] = [];
  let filesProcessed = 0;
  let estimatedReports = 0;

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const ext = getFileExtension(file.name);
    onProgress?.({
      phase: 'parsing',
      message: `Reading file ${i + 1}/${files.length}: ${file.name} (in memory only)...`,
      current: i + 1,
      total: files.length,
      filesProcessed,
      estimatedReports,
    });

    try {
      // 1. Word DOCX (already supported locally via mammoth)
      if (ext === 'docx') {
        const parsed = await parseDocx(file);
        const text = redactPhiFromReportText(parsed.text || '');
        if (!text) {
          filesSkipped.push(`${file.name} (empty text)`);
          continue;
        }
        const split = splitMultiReportText(text);
        split.forEach((s) => allTextReports.push({ label: file.name, text: s }));
        estimatedReports += split.length;
        filesProcessed += 1;
        continue;
      }

      // 2. Native multimodal PDF or report image
      const binaryMime = inferBinaryMime(file, ext);
      if (binaryMime) {
        if (file.size > MAX_BINARY_FILE_BYTES) {
          filesSkipped.push(`${file.name} (>12 MB inline PDF/image limit)`);
          continue;
        }
        const b64 = await blobToBase64(file);
        if (!b64) {
          filesSkipped.push(`${file.name} (could not read bytes)`);
          continue;
        }
        binaryChunks.push({
          kind: 'binary',
          label: file.name,
          mimeType: binaryMime,
          base64: b64,
          reportCount: 1, // Actual report count inside multi-report PDFs is discovered by Gemini
        });
        estimatedReports += 1;
        filesProcessed += 1;
        continue;
      }

      // 3. Plain text, RTF, HTML, Markdown, CSV, JSON, XML, or small unknown text-like files
      if (
        ['txt', 'md', 'csv', 'tsv', 'rtf', 'html', 'htm', 'xml', 'json', 'log'].includes(ext) ||
        /^text\//i.test(file.type || '') ||
        file.size <= 3 * 1024 * 1024
      ) {
        if (file.size > MAX_TEXT_FILE_BYTES) {
          filesSkipped.push(`${file.name} (>15 MB text file limit)`);
          continue;
        }
        const rawText = await file.text();
        // Skip binary gibberish masquerading as unknown extension
        if (rawText.includes('\u0000')) {
          filesSkipped.push(`${file.name} (unsupported binary format)`);
          continue;
        }
        let cleaned = rawText;
        if (ext === 'rtf' || rawText.trim().startsWith('{\\rtf')) {
          cleaned = stripRtfToPlainText(rawText);
        } else if (ext === 'html' || ext === 'htm') {
          cleaned = stripHtmlToPlainText(rawText);
        }
        cleaned = redactPhiFromReportText(cleaned);
        if (!cleaned || cleaned.length < 20) {
          filesSkipped.push(`${file.name} (no readable report text)`);
          continue;
        }
        const split = splitMultiReportText(cleaned);
        split.forEach((s) => allTextReports.push({ label: file.name, text: s }));
        estimatedReports += split.length;
        filesProcessed += 1;
        continue;
      }

      filesSkipped.push(`${file.name} (unsupported format .${ext || '?'})`);
    } catch (err: any) {
      filesSkipped.push(`${file.name} (${err?.message || 'parse failed'})`);
    }
  }

  // Group all extracted text reports efficiently into balanced ~18k-char chunks
  // (keeps total API calls tiny even if the user uploads 500–2,000 small files!)
  const combinedLabel =
    allTextReports.length > 0
      ? files.length === 1
        ? files[0].name
        : `Uploaded text/DOCX reports (${allTextReports.length} segments)`
      : 'Uploaded reports';

  const textChunks = buildTextAnalysisChunks(
    combinedLabel,
    allTextReports.map((r) => r.text),
    TEXT_CHUNK_TARGET_CHARS
  );

  // If text corpus is gigantic, keep representative spread across the entire dataset (start/mid/end)
  let selectedTextChunks = textChunks;
  if (textChunks.length > MAX_GENERATIVE_CHUNKS_WARNING) {
    const picked: typeof textChunks = [];
    const step = (textChunks.length - 1) / (MAX_GENERATIVE_CHUNKS_WARNING - 1);
    for (let i = 0; i < MAX_GENERATIVE_CHUNKS_WARNING; i++) {
      picked.push(textChunks[Math.round(i * step)]);
    }
    selectedTextChunks = picked;
  }

  return {
    chunks: [...selectedTextChunks, ...binaryChunks],
    filesProcessed,
    filesSkipped,
    estimatedReports,
  };
}

const LEGACY_CHOICE_ALIASES: Record<string, Record<string, string>> = {
  spelling_variant: {
    british: 'uk',
    american: 'us',
  },
  dimension_separator: {
    unicode_times: 'times_symbol',
    word_by: 'by_word',
  },
};

const LEGACY_LINE_FORMATTERS: Record<
  string,
  {
    choice?: (best: string, pct: number) => string;
    noul?: (isYes: boolean, pct: number) => string;
    score?: (avg: number, idx: number) => string;
    traitKey?: string;
  }
> = {
  spelling_variant: {
    traitKey: 'spelling',
    choice: (best, pct) => {
      const display = best === 'uk' ? 'BRITISH' : best === 'us' ? 'AMERICAN' : best.toUpperCase();
      return `- Spelling: ${display} English spelling (${pct}%)`;
    },
  },
  impression_format: {
    choice: (best, pct) => `- Impression Format: ${best} (${pct}%)`,
  },
  impression_casing: {
    choice: (best, pct) => `- Impression Casing: ${best.replace(/_/g, ' ')} (${pct}%)`,
  },
  dimension_separator: {
    choice: (best, pct) => `- Dimension Separator: ${best.replace(/_/g, ' ')} (${pct}%)`,
  },
  impression_has_numbers: {
    noul: (isYes, pct) =>
      isYes
        ? `- Numbers/measurements in Impression (${pct}%)`
        : `- Avoid numbers/measurements in Impression (${pct}%)`,
  },
  headings_all_caps: {
    noul: (isYes, pct) =>
      isYes ? `- ALL CAPS headings/titles (${pct}%)` : `- Title/Sentence case headings (${pct}%)`,
  },
  headings_have_colon: {
    noul: (isYes, pct) =>
      isYes ? `- Colons after headings (${pct}%)` : `- No colons after headings (${pct}%)`,
  },
  space_before_unit: {
    noul: (isYes, pct) =>
      isYes
        ? `- Space before units (e.g. "5 mm") (${pct}%)`
        : `- No space before units (e.g. "5mm") (${pct}%)`,
  },
  includes_clinical_profile: {
    noul: (isYes, pct) =>
      isYes
        ? `- Includes Clinical Profile/History section (${pct}%)`
        : `- Usually omits Clinical Profile (${pct}%)`,
  },
  includes_technique_section: {
    noul: (isYes, pct) =>
      isYes
        ? `- Includes Technique/Protocol section (${pct}%)`
        : `- Usually omits Technique section (${pct}%)`,
  },
  includes_followup_advice: {
    noul: (isYes, pct) =>
      isYes
        ? `- Includes correlation/follow-up advice lines (${pct}%)`
        : `- Rarely adds follow-up advice lines (${pct}%)`,
  },
  verbosity_level: {
    traitKey: 'verbosity',
    score: (avg, idx) => {
      const labels = ['ultra-terse telegraphic', 'concise focused', 'standard full-sentence', 'detailed narrative'];
      const clamped = Math.min(labels.length - 1, Math.max(0, idx));
      return `- Overall Verbosity: ${labels[clamped]} (score ${avg.toFixed(1)}/3)`;
    },
  },
};

function roundProb(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/**
 * Pure aggregator averaging `gemini-decision-2` statistical trait probabilities across ONLY
 * the batches where each trait was actually evaluated, promoting only high-confidence rules.
 */
export function aggregateStyleDecisionStats(
  batchAnswers: Array<Record<string, any>>,
  traitList: StyleTraitSpec[] = ALL_STYLE_TRAITS
): StyleStatSummary {
  const activeTraits = traitList || ALL_STYLE_TRAITS;
  if (!batchAnswers || batchAnswers.length === 0) {
    return {
      batchesAnalyzed: 0,
      traits: {},
      lines: [],
      rawVector: {},
      evaluatedTraitCount: 0,
      totalTaxonomyTraits: activeTraits.length,
      promotedRuleCount: 0,
      promotedRulesByCategory: {},
    };
  }

  const n = batchAnswers.length;
  const lines: string[] = [];
  const traits: Record<string, string> = {};
  const rawVector: Record<string, StyleVectorEntry> = {};
  const promotedRulesByCategory: Partial<Record<StyleTraitCategory, string[]>> = {};
  let promotedRuleCount = 0;

  const pushPromotedRule = (category: StyleTraitCategory, rule: string) => {
    if (!promotedRulesByCategory[category]) {
      promotedRulesByCategory[category] = [];
    }
    promotedRulesByCategory[category]!.push(rule);
    promotedRuleCount += 1;
  };

  for (const spec of activeTraits) {
    const q = spec.question;
    const legacyFmt = LEGACY_LINE_FORMATTERS[spec.id];

    if (q.type === 'noul') {
      const vals = batchAnswers
        .map((a) => a?.[spec.id]?.noul)
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      if (vals.length === 0) continue;

      const avg = Math.min(1, Math.max(0, vals.reduce((s, v) => s + v, 0) / vals.length));
      const yesThresh = spec.yesThreshold ?? 0.78;
      const noThresh = spec.noThreshold ?? 0.22;
      let promotedRule: string | undefined;
      let isYes = false;

      if (avg >= yesThresh && spec.yesRule?.trim()) {
        promotedRule = spec.yesRule.trim();
        isYes = true;
      } else if (avg <= noThresh && spec.noRule?.trim()) {
        promotedRule = spec.noRule.trim();
        isYes = false;
      }

      rawVector[spec.id] = {
        id: spec.id,
        category: spec.category,
        label: spec.label,
        type: 'noul',
        batchesEvaluated: vals.length,
        noul: roundProb(avg),
        promoted: Boolean(promotedRule),
        ...(promotedRule ? { promotedRule } : {}),
      };

      if (promotedRule) {
        const pct = Math.round((isYes ? avg : 1 - avg) * 100);
        pushPromotedRule(spec.category, promotedRule);
        traits[legacyFmt?.traitKey || spec.id] = promotedRule;
        lines.push(
          legacyFmt?.noul ? legacyFmt.noul(isYes, pct) : `- [${spec.label}] ${promotedRule} (${pct}%)`
        );
      }
      continue;
    }

    if (q.type === 'choice') {
      const aliases = LEGACY_CHOICE_ALIASES[spec.id];
      const sums: Record<string, number> = {};
      let count = 0;
      for (const a of batchAnswers) {
        const ans = a?.[spec.id];
        if (!ans || typeof ans !== 'object') continue;
        const probs = ans.probabilities;
        if (probs && typeof probs === 'object') {
          let sawValid = false;
          for (const [k, v] of Object.entries(probs)) {
            if (typeof v === 'number' && Number.isFinite(v)) {
              const canonicalKey = aliases?.[k] || k;
              sums[canonicalKey] = (sums[canonicalKey] || 0) + v;
              sawValid = true;
            }
          }
          if (sawValid) count += 1;
        } else if (typeof ans.choice === 'string' && ans.choice.trim()) {
          const c = ans.choice.trim();
          const canonicalKey = aliases?.[c] || c;
          sums[canonicalKey] = (sums[canonicalKey] || 0) + 1;
          count += 1;
        }
      }
      if (count === 0) continue;

      const averagedProbs: Record<string, number> = {};
      let best = '';
      let bestProb = -1;
      for (const [k, s] of Object.entries(sums)) {
        const p = s / count;
        averagedProbs[k] = roundProb(p);
        if (p > bestProb) {
          best = k;
          bestProb = p;
        }
      }
      if (!best) continue;

      const choiceThresh = spec.choiceThreshold ?? 0.62;
      const canonicalChoice = best;
      const candidateRule = canonicalChoice !== 'mixed' ? spec.choiceRules?.[canonicalChoice]?.trim() : undefined;
      const promotedRule = canonicalChoice !== 'mixed' && bestProb >= choiceThresh && candidateRule ? candidateRule : undefined;

      rawVector[spec.id] = {
        id: spec.id,
        category: spec.category,
        label: spec.label,
        type: 'choice',
        batchesEvaluated: count,
        choice: canonicalChoice,
        choiceProb: roundProb(bestProb),
        probabilities: averagedProbs,
        promoted: Boolean(promotedRule),
        ...(promotedRule ? { promotedRule } : {}),
      };

      if (promotedRule) {
        const pct = Math.round(bestProb * 100);
        pushPromotedRule(spec.category, promotedRule);
        traits[legacyFmt?.traitKey || spec.id] = promotedRule;
        lines.push(
          legacyFmt?.choice ? legacyFmt.choice(canonicalChoice, pct) : `- [${spec.label}] ${promotedRule} (${pct}%)`
        );
      }
      continue;
    }

    if (q.type === 'score') {
      const vals = batchAnswers
        .map((a) => a?.[spec.id]?.score)
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      if (vals.length === 0) continue;

      const maxIdx = Math.max(0, q.criteria.length - 1);
      const avg = Math.min(maxIdx, Math.max(0, vals.reduce((s, v) => s + v, 0) / vals.length));
      const idx = Math.round(avg);
      const promotedRule = spec.scoreRules?.[idx]?.trim() || undefined;

      rawVector[spec.id] = {
        id: spec.id,
        category: spec.category,
        label: spec.label,
        type: 'score',
        batchesEvaluated: vals.length,
        score: roundProb(avg),
        promoted: Boolean(promotedRule),
        ...(promotedRule ? { promotedRule } : {}),
      };

      if (promotedRule) {
        pushPromotedRule(spec.category, promotedRule);
        traits[legacyFmt?.traitKey || spec.id] = promotedRule;
        lines.push(
          legacyFmt?.score
            ? legacyFmt.score(avg, idx)
            : `- [${spec.label}] ${promotedRule} (score ${avg.toFixed(1)}/${maxIdx})`
        );
      }
    }
  }

  return {
    batchesAnalyzed: n,
    traits,
    lines,
    rawVector,
    evaluatedTraitCount: Object.keys(rawVector).length,
    totalTaxonomyTraits: activeTraits.length,
    promotedRuleCount,
    promotedRulesByCategory,
  };
}

async function generateTextWithFreeTierFallback(
  parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>,
  abortSignal?: AbortSignal
): Promise<{ text: string; activeModel: string }> {
  const policy = getModelFallbackPolicy();
  const chain = getFreeTierModelFallbackChain(DEFAULT_SELECTED_MODEL, policy);

  let lastErr: any = null;
  for (const modelName of chain) {
    if (abortSignal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (isModelTemporarilyUnavailable(modelName)) continue;

    try {
      const thinkingLevel = getOptimalThinkingLevel(modelName, 'reasoning');
      const resultText = await executeWithApiKeyFailover(
        async (client) => {
          const response = await client.models.generateContent({
            model: modelName,
            contents: [{ role: 'user', parts }],
            config: {
              temperature: 0.15,
              thinkingConfig: { thinkingLevel } as any,
            },
          });
          const text = (response as any)?.text || (response as any)?.candidates?.[0]?.content?.parts?.map((p: any) => p?.text || '').join('') || '';
          if (!String(text).trim()) {
            throw new Error(`Empty response from ${modelName}`);
          }
          return String(text).trim();
        },
        {
          selectedModel: modelName,
          abortSignal,
          failFastOnModelUnavailable: true,
        }
      );

      return { text: resultText, activeModel: modelName };
    } catch (err: any) {
      if (err?.name === 'AbortError' || abortSignal?.aborted) throw err;
      lastErr = err;
      if (!isDailyQuotaExhaustedError(err) && (err?.status === 503 || /503|overloaded|unavailable/i.test(String(err?.message || '')))) {
        markModelTemporarilyUnavailable(modelName);
      }
    }
  }

  throw lastErr || new Error('All free-tier models were busy or unavailable.');
}

const EXTRACT_STYLE_NOTES_PROMPT = `You are a senior radiology workflow analyst.
Analyze ALL radiology reports inside the provided content (there may be 1 report or many merged reports of any modality).

STRICT RULES:
1. Extract ONLY reusable personal or institutional REPORTING STYLE, FORMATTING, STRUCTURE, PHRASING, and CONVENTIONS.
2. NEVER include patient names, patient IDs, ages, dates, phone numbers, hospital names/addresses/copyright footers, or one-off patient diseases.
3. Capture concrete, specific patterns you actually observe — be thorough and exact:
   - Exact heading names, order, capitalization, punctuation (colons/periods), and study title conventions
   - Clinical Profile / History / Technique / Comparison / Findings / Impression / Advice structure
   - Impression style (bullets/numbering/prose, casing, numbers vs no numbers, typical sentence templates, differentials, recommendations/correlation phrasing)
   - Preferred normal negative phrasings (exact wording patterns reused across normal organs)
   - Preferred pathology phrasing, hedging terms ("suggestive of", "likely", "features favor", etc.), grading/classification systems
   - Measurement formatting (units, spaces, "x" vs "×" vs "by", rounding, decimals), abbreviations, British vs American spelling
   - Modality-specific conventions (CT vs MRI vs USG vs X-Ray vs Doppler etc.) if multiple modalities appear
   - Any subtle signature habit, closing line, or consistent organizational preference
4. Output concise, dense, factual bullet notes grouped by category. Do NOT invent rules not supported by the text.`;

const SYNTHESIZE_INSTRUCTIONS_PROMPT = `You are designing the IDEAL, ready-to-paste **Custom Instructions** for an AI radiology dictation assistant, based on analyzing a user's or department's old reports.

You are given:
1. High-confidence **Gemini Decision 2** promoted imperative rules (grouped by style category across the 240-trait taxonomy) plus a concise quantitative statistical summary with exact percentages.
2. Extracted style-observation notes from every uploaded file/chunk (mixed PDFs, Word DOCX, text files, etc.).

INSTRUCTIONS:
- Write clear, direct, imperative **Custom Instructions** that an AI transcription model can obey unambiguously on every future dictation.
- Organize cleanly with clear section headings (only include sections supported by actual observed patterns):
  1. Global Language, Spelling & Tone
  2. Report Structure, Titles & Headings
  3. Measurements, Units & Abbreviations
  4. Standard Normal / Negative Phrasing
  5. Pathology, Hedging & Grading Conventions
  6. Impression & Recommendations Rules
  7. Modality-Specific Style Preferences (if multiple modalities were seen)
  8. Strict Avoidances / Institutional Habits
- **NO arbitrary 1-page limit!** Make it concise if the uploaded files only show a few rules, or richly detailed / multi-page if the uploaded documents genuinely contain extensive modality-specific and phrasing conventions.
- Do NOT include patient names, PHI, hospital names, copyright footers, dates, or specific patient pathologies.
- Output ONLY the clean Custom Instructions text (no preamble like "Sure! Here are your instructions").`;

/**
 * Generates comprehensive, ready-to-use Custom Instructions from any temporary mix of
 * uploaded documents (PDF, DOCX, TXT, RTF, HTML, images, etc.) using strictly Free-Tier
 * `gemini-decision-2` statistical profiling + Free-Tier generative map-reduce synthesis.
 * Files & extracted buffers live strictly in RAM and are wiped immediately in `finally`.
 */
export async function generateCustomInstructionsFromFiles(
  files: File[],
  options?: {
    abortSignal?: AbortSignal;
    onProgress?: (progress: StyleLearningProgress) => void;
  }
): Promise<StyleLearningResult> {
  if (!files || files.length === 0) {
    throw new Error('Please choose at least one document/file to analyze.');
  }
  if (isUpiGatewayActive()) {
    throw new Error('Style Learning uses Free-Tier Google Gemini + Decision 2. Please switch billing mode to Free Mode (₹0) first.');
  }
  if (isPaidDirectActive()) {
    throw new Error('This Style Learning tool is configured for Free Tier (₹0) only. Switch to Free Mode (₹0) to run it with zero paid charges.');
  }

  const onProgress = options?.onProgress;
  const abortSignal = options?.abortSignal;
  const usedModels = new Set<string>();

  let chunks: IngestedChunk[] = [];
  let extractedNotes: string[] = [];
  const decisionAnswers: Array<Record<string, any>> = [];

  try {
    // 1. RAM-only ingestion (mixed PDF, DOCX, TXT, RTF, HTML, images)
    const ingested = await ingestMixedFilesToChunks(files, onProgress);
    chunks = ingested.chunks;

    if (chunks.length === 0) {
      throw new Error(
        ingested.filesSkipped.length > 0
          ? `No readable report files found. Skipped: ${ingested.filesSkipped.slice(0, 5).join(', ')}`
          : 'No readable report content was found in the selected files.'
      );
    }

    // 2. Stage 1: `gemini-decision-2` statistical profiling ($0 output tokens!)
    const textChunks = chunks.filter((c): c is Extract<IngestedChunk, { kind: 'text' }> => c.kind === 'text');
    if (textChunks.length > 0) {
      const decisionBatches: string[] = [];
      let cur = '';
      for (const tc of textChunks) {
        if (cur && cur.length + tc.text.length > DECISION_BATCH_MAX_CHARS) {
          decisionBatches.push(cur);
          cur = '';
          if (decisionBatches.length >= MAX_DECISION_BATCHES) break;
        }
        cur += (cur ? '\n\n---\n\n' : '') + tc.text;
      }
      if (cur && decisionBatches.length < MAX_DECISION_BATCHES) {
        decisionBatches.push(cur);
      }

      for (let i = 0; i < decisionBatches.length; i++) {
        if (abortSignal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const batchText = decisionBatches[i];
        const applicableTraits = selectApplicableStyleTraits(batchText);
        if (applicableTraits.length === 0) continue;

        const traitSubBatches: StyleTraitSpec[][] = [];
        if (applicableTraits.length > MAX_DECISION_QUESTIONS_BEFORE_SPLIT) {
          for (let off = 0; off < applicableTraits.length; off += DECISION_QUESTION_SUB_BATCH_SIZE) {
            traitSubBatches.push(applicableTraits.slice(off, off + DECISION_QUESTION_SUB_BATCH_SIZE));
          }
        } else {
          traitSubBatches.push(applicableTraits);
        }

        const mergedBatchAnswers: Record<string, any> = {};
        for (let subIdx = 0; subIdx < traitSubBatches.length; subIdx++) {
          if (abortSignal?.aborted) throw new DOMException('Aborted', 'AbortError');
          const subTraits = traitSubBatches[subIdx];
          const subLabel =
            traitSubBatches.length > 1 ? `, part ${subIdx + 1}/${traitSubBatches.length}` : '';
          onProgress?.({
            phase: 'profiling_stats',
            message: `Decision 2 statistical style scan (${i + 1}/${decisionBatches.length}${subLabel}, ${applicableTraits.length}/${ALL_STYLE_TRAITS.length} traits) — $0 output tokens...`,
            current: i + 1,
            total: decisionBatches.length,
            filesProcessed: ingested.filesProcessed,
            estimatedReports: ingested.estimatedReports,
            activeModel: 'gemini-decision-2',
          });
          try {
            const data = await callDecisionsApi(
              batchText,
              buildDecisionQuestionsForTraits(subTraits),
              abortSignal
            );
            const ans = data?.answers || data?.decisions;
            if (ans && typeof ans === 'object') {
              Object.assign(mergedBatchAnswers, ans);
              usedModels.add('gemini-decision-2');
            }
          } catch (dErr: any) {
            if (dErr?.name === 'AbortError' || abortSignal?.aborted) throw dErr;
            console.warn('[StyleLearning] Decision-2 batch skipped safely:', dErr?.message || dErr);
          }
          if (subIdx < traitSubBatches.length - 1) {
            await new Promise((r) => setTimeout(r, 150));
          }
        }

        if (Object.keys(mergedBatchAnswers).length > 0) {
          decisionAnswers.push(mergedBatchAnswers);
        }
        if (i < decisionBatches.length - 1) {
          await new Promise((r) => setTimeout(r, 150));
        }
      }
    }

    const statsSummary = aggregateStyleDecisionStats(decisionAnswers);

    // 3. Stage 2: Free-Tier generative note extraction across EVERY chunk (text + PDFs + images)
    for (let i = 0; i < chunks.length; i++) {
      if (abortSignal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const chunk = chunks[i];
      onProgress?.({
        phase: 'extracting_notes',
        message: `Extracting reporting style (${i + 1}/${chunks.length}): ${chunk.label}...`,
        current: i + 1,
        total: chunks.length,
        filesProcessed: ingested.filesProcessed,
        estimatedReports: ingested.estimatedReports,
      });

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> =
        chunk.kind === 'text'
          ? [{ text: `${EXTRACT_STYLE_NOTES_PROMPT}\n\nSOURCE (${chunk.label}):\n${chunk.text}` }]
          : [
              { text: `${EXTRACT_STYLE_NOTES_PROMPT}\n\nSOURCE FILE: ${chunk.label}` },
              { inlineData: { mimeType: chunk.mimeType, data: chunk.base64 } },
            ];

      try {
        const res = await generateTextWithFreeTierFallback(parts, abortSignal);
        usedModels.add(res.activeModel);
        extractedNotes.push(`### Notes from ${chunk.label}\n${res.text}`);
        onProgress?.({
          phase: 'extracting_notes',
          message: `Extracted style notes (${i + 1}/${chunks.length}) via ${getModelDisplayLabel(res.activeModel)}...`,
          current: i + 1,
          total: chunks.length,
          filesProcessed: ingested.filesProcessed,
          estimatedReports: ingested.estimatedReports,
          activeModel: res.activeModel,
        });
      } catch (chunkErr: any) {
        if (chunkErr?.name === 'AbortError' || abortSignal?.aborted) throw chunkErr;
        console.warn(`[StyleLearning] Chunk ${chunk.label} skipped after failover:`, chunkErr?.message || chunkErr);
      }

      if (i < chunks.length - 1) {
        await new Promise((r) => setTimeout(r, INTER_CALL_DELAY_MS));
      }
    }

    if (extractedNotes.length === 0) {
      throw new Error('Could not extract style notes from the uploaded files (free-tier keys may be temporarily rate-limited). Please try again shortly.');
    }

    // 4. Hierarchical compression if extracted notes are massive (ensures unlimited length cleanly!)
    let notesForFinal = extractedNotes;
    let round = 1;
    while (notesForFinal.join('\n\n').length > 90000 && notesForFinal.length > 2 && round <= 2) {
      const mergedRound: string[] = [];
      for (let i = 0; i < notesForFinal.length; i += 4) {
        if (abortSignal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const group = notesForFinal.slice(i, i + 4).join('\n\n');
        onProgress?.({
          phase: 'synthesizing',
          message: `Consolidating large style notes (pass ${round}, group ${Math.floor(i / 4) + 1})...`,
          current: Math.floor(i / 4) + 1,
          total: Math.ceil(notesForFinal.length / 4),
          filesProcessed: ingested.filesProcessed,
          estimatedReports: ingested.estimatedReports,
        });
        const res = await generateTextWithFreeTierFallback(
          [
            {
              text: `Merge and deduplicate these radiology style observation notes WITHOUT dropping any genuine modality-specific rule, phrasing habit, or formatting convention:\n\n${group}`,
            },
          ],
          abortSignal
        );
        usedModels.add(res.activeModel);
        mergedRound.push(res.text);
      }
      notesForFinal = mergedRound;
      round += 1;
    }

    // 5. Final comprehensive synthesis (NO 1-page cap!)
    onProgress?.({
      phase: 'synthesizing',
      message: 'Synthesizing final comprehensive Custom Instructions...',
      current: 1,
      total: 1,
      filesProcessed: ingested.filesProcessed,
      estimatedReports: ingested.estimatedReports,
    });

    const promotedSections = (Object.keys(STYLE_TRAIT_CATEGORY_LABELS) as StyleTraitCategory[])
      .map((cat) => {
        const rules = statsSummary.promotedRulesByCategory[cat];
        if (!rules || rules.length === 0) return '';
        return `#### ${STYLE_TRAIT_CATEGORY_LABELS[cat]} (${rules.length})\n${rules.map((r) => `- ${r}`).join('\n')}`;
      })
      .filter(Boolean)
      .join('\n\n');

    const statsBlock =
      statsSummary.lines.length > 0
        ? [
            `Vector coverage: ${statsSummary.evaluatedTraitCount}/${statsSummary.totalTaxonomyTraits} taxonomy traits evaluated, ${statsSummary.promotedRuleCount} strong style rules promoted across ${statsSummary.batchesAnalyzed} text batch(es).`,
            promotedSections ? `\n### Promoted High-Confidence Rules by Category\n${promotedSections}` : '',
            `\n### Concise Statistical Summary\n${statsSummary.lines.join('\n')}`,
          ]
            .filter(Boolean)
            .join('\n')
        : statsSummary.evaluatedTraitCount > 0
          ? `Vector coverage: ${statsSummary.evaluatedTraitCount}/${statsSummary.totalTaxonomyTraits} taxonomy traits evaluated across ${statsSummary.batchesAnalyzed} text batch(es), 0 crossed high-confidence promotion thresholds — rely on extracted observation notes below.`
          : '(Binary-only PDF/image upload or no quantitative Decision-2 batches completed — rely on extracted observation notes below.)';

    const finalRes = await generateTextWithFreeTierFallback(
      [
        {
          text: `${SYNTHESIZE_INSTRUCTIONS_PROMPT}

=== QUANTITATIVE STYLE MEASUREMENTS (Gemini Decision 2 across ${statsSummary.batchesAnalyzed} text batch(es)) ===
${statsBlock}

=== EXTRACTED STYLE OBSERVATIONS (${extractedNotes.length} chunk(s) from ${ingested.filesProcessed} file(s)) ===
${notesForFinal.join('\n\n')}`,
        },
      ],
      abortSignal
    );
    usedModels.add(finalRes.activeModel);

    onProgress?.({
      phase: 'done',
      message: 'Done! Temporary files erased from memory.',
      current: 1,
      total: 1,
      filesProcessed: ingested.filesProcessed,
      estimatedReports: ingested.estimatedReports,
      activeModel: finalRes.activeModel,
    });

    return {
      instructions: finalRes.text.trim(),
      filesProcessed: ingested.filesProcessed,
      filesSkipped: ingested.filesSkipped,
      estimatedReports: ingested.estimatedReports,
      batchesAnalyzed: statsSummary.batchesAnalyzed,
      notesSynthesized: extractedNotes.length,
      statsSummary,
      usedModels: Array.from(usedModels),
    };
  } finally {
    // Explicitly release all RAM references immediately — ZERO permanent storage!
    for (const c of chunks) {
      if (c.kind === 'binary') c.base64 = '';
      if (c.kind === 'text') c.text = '';
    }
    chunks = [];
    extractedNotes = [];
  }
}
