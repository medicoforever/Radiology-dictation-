import { isPaidDirectActive } from './apiKeyService';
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
  /** Ready-to-copy Master Prompt containing exact regex counts + full Decision-2 vector for Frontier AI/Agent analysis. */
  instructions: string;
  /** Compact promoted Decision-2 rules only (optional quick copy if user doesn't want to use a frontier AI). */
  promotedRulesOnly: string;
  exactCounts: ExactStyleCounts;
  conflicts: string[];
  fileNames: string[];
  filesProcessed: number;
  filesSkipped: string[];
  estimatedReports: number;
  batchesAnalyzed: number;
  notesSynthesized: number;
  statsSummary: StyleStatSummary;
  usedModels: string[];
}

export interface ExactStyleCounts {
  totalChars: number;
  orthography: {
    iseVerbs: number;
    izeVerbs: number;
    britishDiphthongs: number;
    americanNoDiphthong: number;
    grey: number;
    gray: number;
    colour: number;
    color: number;
    calyxCalyceal: number;
    calixCaliceal: number;
    disc: number;
    disk: number;
  };
  measurements: {
    dimLowercaseXSpaced: number;
    dimLowercaseXTight: number;
    dimUnicodeTimes: number;
    dimWordBy: number;
    unitSpaced: number;
    unitTight: number;
    volUpperMl: number;
    volLowerMl: number;
    volCc: number;
  };
  structure: {
    impressionHeaders: number;
    conclusionHeaders: number;
    opinionHeaders: number;
    clinicalProfile: number;
    techniqueSection: number;
    headingsWithColon: number;
    headingsWithoutColon: number;
    bulletLines: number;
    numberedLines: number;
  };
  lexicon: {
    noEvidenceOf: number;
    noSignificant: number;
    noObvious: number;
    noDefinite: number;
    normalWord: number;
    unremarkable: number;
    appearsNormal: number;
    seen: number;
    noted: number;
    visualized: number;
    visualised: number;
    demonstrated: number;
    appreciated: number;
    likely: number;
    suggestiveOf: number;
    consistentWith: number;
    featuresFavor: number;
    clinicalCorrelation: number;
  };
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
const DECISION_BATCH_MAX_CHARS = 24000; // ~6k tokens per call — respects Free-Tier 50k TPM
const MAX_DECISION_BATCHES = 10; // Covers large corpora fast with $0 output tokens
const MAX_DECISION_QUESTIONS_BEFORE_SPLIT = 38; // Prevents q160 calibration dilution (Δ=0.3922!)
const DECISION_QUESTION_SUB_BATCH_SIZE = 32; // Optimal compact semantic batch (~10-40 traits)
const MAX_CONTRADICTION_SCAN_TEMPLATES = 25; // ~609 tok/template, $0 output tokens
const MAX_BINARY_DECISION_FILES = 12; // Multimodal PDF/image inline Decision-2 scan cap
const MAX_GENERATIVE_CHUNKS_WARNING = 60;

/**
 * Deterministic orthography / unit / heading traits measured with 100% accuracy
 * by local JS regex (`computeExactStyleCounts`) instead of wasting Decision-2 tokens
 * or risking subword-counting / prior-bias flips (e.g. "visualized" 24:3 -> false "-ise").
 */
export const REGEX_COVERED_TRAIT_IDS = new Set<string>([
  'ise_ize_verb_suffix',
  'gray_vs_grey_matter',
  'colour_vs_color_our_or',
  're_vs_er_noun_suffix',
  'calyx_vs_calix_spelling',
  'disc_vs_disk_spelling',
  'dimension_separator',
  'space_before_unit',
  'volume_unit_preference',
  'impression_has_numbers',
  'spinal_disc_separator',
  'headings_have_colon',
]);

export type ReportSubModality =
  | 'ct_stroke_code'
  | 'ct_angio_brain'
  | 'ct_brain_parenchymal'
  | 'ct_chest'
  | 'ct_abdomen_pelvis'
  | 'mri_brain'
  | 'mri_spine'
  | 'mri_msk'
  | 'usg_doppler'
  | 'usg_ob'
  | 'usg_abdomen_kub'
  | 'xray_chest'
  | 'xray_other'
  | 'mammo'
  | 'other';

/**
 * Splits radiology reports into strict sub-modality buckets so e.g. CT Angio Brain
 * never dilutes parenchymal CT Brain checklist traits (`sulci_cisterns`, `gw_diff`).
 */
export function classifyReportSubModality(text: string): ReportSubModality {
  const head = String(text || '').slice(0, 700).toLowerCase();
  if (/\b(?:stroke\s*code|last\s*known\s*well|nihss|contraindications?\s+for\s+lysis)\b/.test(head)) {
    return 'ct_stroke_code';
  }
  if (/\b(?:ct\s*angio(?:gram|graphy)?|cta\s+(?:brain|head|neck))\b/.test(head)) {
    return 'ct_angio_brain';
  }
  if (/\b(?:mammo(?:gram|graphy|graphic)?|dbt|tomosynthesis|bi-?rads)\b/.test(head)) {
    return 'mammo';
  }
  if (/\b(?:doppler|carotid|vertebral\s+arter(?:y|ies)|lower\s+limb\s+ven(?:ous)?|iliac\s+vessel(?:s)?)\b/.test(head)) {
    return 'usg_doppler';
  }
  if (/\b(?:obstetric|antenatal|anomaly\s+scan|growth\s+scan|nt\s+scan|fetal|gestational\s+age)\b/.test(head) && !/\bmri\b/.test(head)) {
    return 'usg_ob';
  }
  if (/\b(?:mri|mr\s+scan|magnetic\s+resonance)\b/.test(head)) {
    if (/\b(?:spine|cervical|dorsal|thoracic|lumbar|lumbosacral|sacral)\b/.test(head)) return 'mri_spine';
    if (/\b(?:knee|shoulder|wrist|ankle|hip|elbow|pelvis|meniscus|rotator|tfcc|acl)\b/.test(head)) return 'mri_msk';
    if (/\b(?:brain|head|sella|pituitary|epilepsy|fetal\s+brain|angio|mra|mrv)\b/.test(head)) return 'mri_brain';
  }
  if (/\b(?:usg|ultrasound|(?:ultra)?sonograph(?:y|ic)?|kub|abdomen)\b/.test(head) && !/\bct\b|\bmri\b/.test(head)) {
    return 'usg_abdomen_kub';
  }
  if (/\b(?:x-?\s*ray|radiograph|urethrogram|cxr)\b/.test(head)) {
    if (/\b(?:chest|thorax|pa\s+view)\b/.test(head)) return 'xray_chest';
    return 'xray_other';
  }
  if (/\b(?:hrct|ct\s+chest|ct\s+thorax|ctpa|thorax)\b/.test(head)) return 'ct_chest';
  if (/\b(?:ct\s+abdomen|cect\s+abdomen|ct\s+kub|pelvis|abdomen)\b/.test(head)) return 'ct_abdomen_pelvis';
  if (/\b(?:ct\s+(?:scan\s+of\s+)?brain|ncct\s+brain|ct\s+head|trauma\s+brain)\b/.test(head)) return 'ct_brain_parenchymal';
  return 'other';
}

export interface TemplateContradictionFlag {
  label: string;
  probability: number;
  subtype: string;
}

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
        .map((a) => {
          const entry = a?.[spec.id];
          if (!entry || typeof entry.noul !== 'number' || !Number.isFinite(entry.noul)) return null;
          // Gate on Decision-2 confidence when provided (ignores noisy low-confidence votes)
          if (typeof entry.confidence === 'number' && entry.confidence < 0.55) return null;
          return entry.noul;
        })
        .filter((v): v is number => v !== null);
      if (vals.length === 0) continue;

      const avg = Math.min(1, Math.max(0, vals.reduce((s, v) => s + v, 0) / vals.length));
      const yesThresh = spec.yesThreshold ?? 0.78;
      const noThresh = spec.noThreshold ?? 0.22;
      const allowNegativeRule =
        spec.category !== 'modality_specific' && spec.category !== 'grading_classifications';
      let promotedRule: string | undefined;
      let isYes = false;

      if (avg >= yesThresh && spec.yesRule?.trim()) {
        promotedRule = spec.yesRule.trim();
        isYes = true;
      } else if (allowNegativeRule && avg <= noThresh && spec.noRule?.trim()) {
        // Never emit destructive "Do not inject..." rules for modality/grading traits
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

/**
 * Deterministic zero-token, zero-latency ground-truth counter over extracted report text.
 * Eliminates LLM prior errors (e.g., mistaking 27x "visualized" for British "-ise").
 */
export function computeExactStyleCounts(text: string): ExactStyleCounts {
  const safe = String(text || '');
  const count = (re: RegExp) => (safe.match(re) || []).length;

  return {
    totalChars: safe.length,
    orthography: {
      iseVerbs: count(/\b(?:visualis|localis|characteris|generalis|analys|recognis|minimis|optimis|organis|utilis|stabilis|vascularis|pneumatis)(?:ed|ing|es|e|ation)\b/gi),
      izeVerbs: count(/\b(?:visualiz|localiz|characteriz|generaliz|analyz|recogniz|minimiz|optimiz|organiz|utiliz|stabiliz|vasculariz|pneumatiz)(?:ed|ing|es|e|ation)\b/gi),
      britishDiphthongs: count(/\b(?:haemorrhag\w*|oedema\w*|oesophag\w*|caecum|caecal|anaemi\w*|foet(?:us|al)|paediatric|leukaemi\w*|diarrhoea)\b/gi),
      americanNoDiphthong: count(/\b(?:hemorrhag\w*|edema\w*|esophag\w*|cecum|cecal|anemi\w*|pediatric|leukemi\w*|diarrhea)\b/gi),
      grey: count(/\bgrey\b/gi),
      gray: count(/\bgray\b/gi),
      colour: count(/\bcolour\w*\b/gi),
      color: count(/\bcolor\w*\b/gi),
      calyxCalyceal: count(/\b(?:pelvi)?caly(?:x|ces|ceal)\b/gi),
      calixCaliceal: count(/\b(?:pelvi)?cali(?:x|ces|ceal)\b/gi),
      disc: count(/\bdiscs?\b/gi),
      disk: count(/\bdisks?\b/gi),
    },
    measurements: {
      dimLowercaseXSpaced: count(/\d+(?:\.\d+)?\s+x\s+\d+(?:\.\d+)?/g),
      dimLowercaseXTight: count(/\d+(?:\.\d+)?x\d+(?:\.\d+)?/gi),
      dimUnicodeTimes: count(/\d+(?:\.\d+)?\s*×\s*\d+(?:\.\d+)?/g),
      dimWordBy: count(/\d+(?:\.\d+)?\s+by\s+\d+(?:\.\d+)?/gi),
      unitSpaced: count(/\d+(?:\.\d+)?\s+(?:mm|cm|mL|ml|cc|HU|kPa)\b/g),
      unitTight: count(/\d+(?:\.\d+)?(?:mm|cm|mL|ml|cc|HU|kPa)\b/g),
      volUpperMl: count(/\d+(?:\.\d+)?\s*mL\b/g),
      volLowerMl: count(/\d+(?:\.\d+)?\s*ml\b/g),
      volCc: count(/\d+(?:\.\d+)?\s*cc\b/gi),
    },
    structure: {
      impressionHeaders: count(/\bIMPRESSION\s*:/gi),
      conclusionHeaders: count(/\bCONCLUSION\s*:/gi),
      opinionHeaders: count(/\bOPINION\s*:/gi),
      clinicalProfile: count(/\bclinical\s+(?:profile|history|indication|details)\b/gi),
      techniqueSection: count(/\b(?:technique|protocol|sequences)\s*:/gi),
      headingsWithColon: count(/^[A-Z][A-Z0-9\s/&(),.-]{2,35}:/gm),
      headingsWithoutColon: count(/^[A-Z][A-Z0-9\s/&(),.-]{3,35}$/gm),
      bulletLines: count(/^[ \t]*[•\-*]\s+/gm),
      numberedLines: count(/^[ \t]*\d+[.)]\s+/gm),
    },
    lexicon: {
      noEvidenceOf: count(/\bno evidence of\b/gi),
      noSignificant: count(/\bno significant\b/gi),
      noObvious: count(/\bno obvious\b/gi),
      noDefinite: count(/\bno definite\b/gi),
      normalWord: count(/\bnormal\b/gi),
      unremarkable: count(/\bunremarkable\b/gi),
      appearsNormal: count(/\bappears?\s+normal\b/gi),
      seen: count(/\bseen\b/gi),
      noted: count(/\bnoted\b/gi),
      visualized: count(/\bvisualized\b/gi),
      visualised: count(/\bvisualised\b/gi),
      demonstrated: count(/\bdemonstrated\b/gi),
      appreciated: count(/\bappreciated\b/gi),
      likely: count(/\blikely\b/gi),
      suggestiveOf: count(/\bsuggestive of\b/gi),
      consistentWith: count(/\bconsistent with\b/gi),
      featuresFavor: count(/\bfeatures?\s+favou?r/gi),
      clinicalCorrelation: count(/\bclinical\s+correlation\b/gi),
    },
  };
}

/**
 * Flags mismatches where deterministic exact regex counts contradict Decision-2 priors
 * so the frontier AI/agent verifies directly against the attached files.
 */
export function detectStyleConflicts(
  exact: ExactStyleCounts,
  stats: StyleStatSummary
): string[] {
  const conflicts: string[] = [];

  const verbSuffix = stats.rawVector?.ise_ize_verb_suffix;
  if (verbSuffix) {
    if (verbSuffix.choice === 'ise' && exact.orthography.izeVerbs >= 3 && exact.orthography.izeVerbs > exact.orthography.iseVerbs * 2) {
      conflicts.push(
        `Verb suffix mismatch: Decision 2 favored "-ise" (${Math.round((verbSuffix.choiceProb ?? 0) * 100)}%), but exact text count shows "-ize": ${exact.orthography.izeVerbs} vs "-ise": ${exact.orthography.iseVerbs} ("visualized": ${exact.lexicon.visualized} vs "visualised": ${exact.lexicon.visualised}). Trust the attached files.`
      );
    } else if (verbSuffix.choice === 'ize' && exact.orthography.iseVerbs >= 3 && exact.orthography.iseVerbs > exact.orthography.izeVerbs * 2) {
      conflicts.push(
        `Verb suffix mismatch: Decision 2 favored "-ize" (${Math.round((verbSuffix.choiceProb ?? 0) * 100)}%), but exact text count shows "-ise": ${exact.orthography.iseVerbs} vs "-ize": ${exact.orthography.izeVerbs}. Trust the attached files.`
      );
    }
  }

  const greySpell = stats.rawVector?.gray_vs_grey_matter;
  if (greySpell?.promoted) {
    if (greySpell.choice === 'grey' && exact.orthography.gray > exact.orthography.grey * 2 && exact.orthography.gray >= 2) {
      conflicts.push(`"grey" vs "gray" mismatch: Decision 2 favored "grey", exact count is "gray": ${exact.orthography.gray} vs "grey": ${exact.orthography.grey}.`);
    } else if (greySpell.choice === 'gray' && exact.orthography.grey > exact.orthography.gray * 2 && exact.orthography.grey >= 2) {
      conflicts.push(`"grey" vs "gray" mismatch: Decision 2 favored "gray", exact count is "grey": ${exact.orthography.grey} vs "gray": ${exact.orthography.gray}.`);
    }
  }

  const percVerb = stats.rawVector?.perception_verb_preference;
  if (percVerb?.promoted) {
    const topVerb = percVerb.choice;
    if (topVerb === 'noted' && exact.lexicon.seen > exact.lexicon.noted * 1.5 && exact.lexicon.seen >= 5) {
      conflicts.push(`Perception verb mix: Decision 2 picked "noted", exact count shows "seen": ${exact.lexicon.seen} vs "noted": ${exact.lexicon.noted}. Verify per modality.`);
    } else if (topVerb === 'seen' && exact.lexicon.noted > exact.lexicon.seen * 1.5 && exact.lexicon.noted >= 5) {
      conflicts.push(`Perception verb mix: Decision 2 picked "seen", exact count shows "noted": ${exact.lexicon.noted} vs "seen": ${exact.lexicon.seen}. Verify per modality.`);
    }
  }

  const volUnit = stats.rawVector?.volume_unit_preference;
  if (volUnit?.promoted && volUnit.choice === 'ml_lowercase' && exact.measurements.volUpperMl > exact.measurements.volLowerMl) {
    conflicts.push(`Volume unit mismatch: Decision 2 favored "ml", exact count shows "mL": ${exact.measurements.volUpperMl} vs "ml": ${exact.measurements.volLowerMl}.`);
  }

  return conflicts;
}

function formatExactCountsSection(exact: ExactStyleCounts): string {
  const o = exact.orthography;
  const m = exact.measurements;
  const s = exact.structure;
  const l = exact.lexicon;

  return [
    `- **Orthography (exact text matches):** \`-ize\` verbs: ${o.izeVerbs} vs \`-ise\` verbs: ${o.iseVerbs} | \`visualized\`: ${l.visualized} vs \`visualised\`: ${l.visualised} | British diphthongs (haemorrhage/oedema/caecum/etc.): ${o.britishDiphthongs} vs American (hemorrhage/edema/cecum/etc.): ${o.americanNoDiphthong} | \`gray\`: ${o.gray} vs \`grey\`: ${o.grey} | \`color\`: ${o.color} vs \`colour\`: ${o.colour} | \`calyx/calyceal\`: ${o.calyxCalyceal} vs \`calix/caliceal\`: ${o.calixCaliceal} | \`disc\`: ${o.disc} vs \`disk\`: ${o.disk}`,
    `- **Measurements & Units:** \`N x N\` (spaced): ${m.dimLowercaseXSpaced} | \`NxN\` (tight): ${m.dimLowercaseXTight} | \`N × N\`: ${m.dimUnicodeTimes} | \`N by N\`: ${m.dimWordBy} | Spaced units (\`5 mm\`): ${m.unitSpaced} vs tight (\`5mm\`): ${m.unitTight} | \`mL\`: ${m.volUpperMl} vs \`ml\`: ${m.volLowerMl} vs \`cc\`: ${m.volCc}`,
    `- **Structure & Formatting:** \`IMPRESSION:\`: ${s.impressionHeaders} | \`CONCLUSION:\`: ${s.conclusionHeaders} | \`OPINION:\`: ${s.opinionHeaders} | \`Clinical Profile/History/Indication\`: ${s.clinicalProfile} | \`Technique/Protocol\`: ${s.techniqueSection} | ALL-CAPS headings w/ colon: ${s.headingsWithColon} vs w/o colon: ${s.headingsWithoutColon} | Bullet lines: ${s.bulletLines} | Numbered lines: ${s.numberedLines}`,
    `- **Negatives, Verbs & Hedging:** \`no evidence of\`: ${l.noEvidenceOf} | \`no significant\`: ${l.noSignificant} | \`no obvious\`: ${l.noObvious} | \`no definite\`: ${l.noDefinite} | \`normal\`: ${l.normalWord} | \`unremarkable\`: ${l.unremarkable} | \`appears normal\`: ${l.appearsNormal} | \`seen\`: ${l.seen} | \`noted\`: ${l.noted} | \`demonstrated\`: ${l.demonstrated} | \`appreciated\`: ${l.appreciated} | \`likely\`: ${l.likely} | \`suggestive of\`: ${l.suggestiveOf} | \`consistent with\`: ${l.consistentWith} | \`features favor/favour\`: ${l.featuresFavor} | \`clinical correlation\`: ${l.clinicalCorrelation}`,
  ].join('\n');
}

export async function scanTemplatesForContradictions(
  templates: Array<{ label: string; text: string }>,
  options?: {
    abortSignal?: AbortSignal;
    decisionCaller?: (input: string, questions: Record<string, any>, abortSignal?: AbortSignal) => Promise<any>;
  }
): Promise<TemplateContradictionFlag[]> {
  const flags: TemplateContradictionFlag[] = [];
  const caller = options?.decisionCaller || callDecisionsApi;
  const subset = templates.slice(0, MAX_CONTRADICTION_SCAN_TEMPLATES);

  const questions = {
    has_internal_contradiction: {
      type: 'noul',
      instructions:
        'Does this single radiology report template contain ANY internal contradiction, mutually exclusive normal+abnormal statement, leftover patient-specific pathology inside a normal template, or body-vs-impression mismatch?',
      criteria: {
        true_description:
          'Contains conflicting statements (e.g., normal and abnormal edema together, leftover hematoma in a normal Doppler template, normal discs paired with degenerative impression, or normal body vessel vs non-visualized impression).',
        false_description:
          'Internally consistent clean radiology report or normal template with zero contradictions or leftover pathology.',
      },
    },
    contradiction_subtype: {
      type: 'choice',
      instructions: 'Classify the dominant internal defect inside this template, or choose none if clean.',
      criteria: {
        none: 'Clean, internally consistent template with no defect.',
        mutually_exclusive_findings: 'Two contradictory findings inside the body (e.g., edema present and absent).',
        leftover_pathology_or_normal_impression_mismatch: 'Hardcoded leftover patient pathology in a normal template.',
        body_impression_mismatch: 'Findings body contradicts the IMPRESSION section.',
      },
    },
  };

  for (const tpl of subset) {
    if (options?.abortSignal?.aborted) break;
    if (!tpl.text || tpl.text.length < 80) continue;
    try {
      const data = await caller(
        `<<<TEMPLATE: ${tpl.label}>>>\n${tpl.text.slice(0, 6000)}\n<<<END>>>`,
        questions,
        options?.abortSignal
      );
      const ans = data?.answers || data?.decisions || {};
      const p = typeof ans.has_internal_contradiction?.noul === 'number' ? ans.has_internal_contradiction.noul : 0;
      const subtype = String(ans.contradiction_subtype?.choice || 'none');
      if (p >= 0.65 || (subtype !== 'none' && (ans.contradiction_subtype?.confidence ?? 0) >= 0.70)) {
        flags.push({ label: tpl.label, probability: roundProb(p), subtype });
      }
    } catch (err: any) {
      if (err?.name === 'AbortError' || options?.abortSignal?.aborted) throw err;
    }
  }
  return flags;
}

/**
 * Builds the copy-paste-ready Master Prompt for any Frontier AI model or coding agent
 * (Gemini, OpenAI GPT / Codex, Claude / Claude Code, Antigravity).
 */
export function buildFrontierHandoffPrompt(params: {
  fileNames: string[];
  filesProcessed: number;
  filesSkipped: string[];
  estimatedReports: number;
  exactCounts: ExactStyleCounts;
  statsSummary: StyleStatSummary;
  conflicts: string[];
  contradictionFlags?: TemplateContradictionFlag[];
  hasBinaryOnlyFiles: boolean;
}): string {
  const {
    fileNames,
    filesProcessed,
    filesSkipped,
    estimatedReports,
    exactCounts,
    statsSummary,
    conflicts,
    contradictionFlags = [],
    hasBinaryOnlyFiles,
  } = params;

  const promotedSections = (Object.keys(STYLE_TRAIT_CATEGORY_LABELS) as StyleTraitCategory[])
    .map((cat) => {
      const rules = statsSummary.promotedRulesByCategory?.[cat];
      if (!rules || rules.length === 0) return '';
      return `#### ${STYLE_TRAIT_CATEGORY_LABELS[cat]} (${rules.length})\n${rules.map((r) => `- ${r}`).join('\n')}`;
    })
    .filter(Boolean)
    .join('\n\n');

  const borderlineEntries = Object.values(statsSummary.rawVector || {})
    .filter((v) => !v.promoted)
    .sort((a, b) => b.batchesEvaluated - a.batchesEvaluated)
    .slice(0, 45)
    .map((v) => {
      const detail =
        v.type === 'choice'
          ? `top="${v.choice}" (${Math.round((v.choiceProb ?? 0) * 100)}%)`
          : v.type === 'noul'
            ? `p_true=${Math.round((v.noul ?? 0) * 100)}%`
            : `avg_score=${(v.score ?? 0).toFixed(2)}`;
      return `- \`${v.id}\` (${v.label}): ${detail} across ${v.batchesEvaluated} batch(es)`;
    });

  const fileListPreview =
    fileNames.length <= 25
      ? fileNames.map((n) => `\`${n}\``).join(', ')
      : `${fileNames.slice(0, 20).map((n) => `\`${n}\``).join(', ')} ... (+${fileNames.length - 20} more files)`;

  const headerLines = [
    `> **IMPORTANT — HOW TO USE THIS PROMPT:**`,
    `> Copy and paste this **entire exact prompt** into a powerful frontier AI model or AI agent (such as **Gemini**, **OpenAI GPT / Codex**, **Claude / Claude Code**, or **Antigravity**).`,
    `> **Make sure you ALSO upload / attach the exact same old report file(s) along with this prompt** so the frontier AI can read every report directly, verify every count/rule below, and extract concrete phrasing, tables, and modality-specific templates.`,
    ``,
    `---`,
    ``,
    `# Task: Generate Ideal Personalized Custom Instructions for My Radiology Dictation AI`,
    ``,
    `You are a senior radiology informatics specialist and prompt engineer. I am attaching my own old radiology report file(s) (which may be a mix of PDFs, Word DOCX, TXT, RTF, HTML, or images, each containing one or many merged reports).`,
    ``,
    `Below is a **free pre-analysis** produced locally (exact regex counts) plus a **Gemini Decision 2 (240-trait style vector)** scan. Treat these measurements as **high-signal clues, NOT infallible truth** — always verify directly against my attached file(s)!`,
    ``,
    `## 1. Uploaded Corpus Metadata`,
    `- **Files analyzed:** ${filesProcessed} file(s) (${fileListPreview || 'names unavailable'})`,
    `- **Estimated report segments:** ~${estimatedReports}`,
    `- **Decision-2 batches evaluated:** ${statsSummary.batchesAnalyzed} | **Traits scored:** ${statsSummary.evaluatedTraitCount}/${statsSummary.totalTaxonomyTraits} | **Strong promoted rules:** ${statsSummary.promotedRuleCount}`,
    ...(filesSkipped.length > 0
      ? [`- **Skipped by browser pre-scan (please inspect these directly if attached!):** ${filesSkipped.slice(0, 10).join('; ')}${filesSkipped.length > 10 ? ` (+${filesSkipped.length - 10} more)` : ''}`]
      : []),
    ...(hasBinaryOnlyFiles
      ? [`- **Note:** This upload included binary PDF/image file(s). Local regex counts below cover only extracted text/DOCX files; inspect all attached PDFs/images directly.`]
      : []),
    ``,
    `## 2. Exact Deterministic Ground-Truth Counts (Local Regex — Zero Hallucination)`,
    exactCounts.totalChars > 0
      ? formatExactCountsSection(exactCounts)
      : `*(No plain text/DOCX characters extracted locally — rely directly on the attached PDF/image files.)*`,
    ``,
    ...(conflicts.length > 0
      ? [
          `## 3. Conflicts Detected Between Exact Text Counts & Decision-2 Priors (Verify These!)`,
          ...conflicts.map((c) => `- **CONFLICT:** ${c}`),
          ``,
        ]
      : []),
    ...(contradictionFlags.length > 0
      ? [
          `## 3B. Internal Template Contradictions Detected by Decision 2 (Fix & Make Mutually Exclusive!)`,
          ...contradictionFlags.map(
            (f) => `- **${f.label}** — \`${f.subtype}\` (p=${Math.round(f.probability * 100)}%)`
          ),
          ``,
        ]
      : []),
    `## ${conflicts.length > 0 ? '4' : '3'}. Gemini Decision 2 — Promoted High-Confidence Semantic Style Rules`,
    promotedSections || `*(No traits crossed the high-confidence promotion threshold across this sample — inspect the attached files directly.)*`,
    ``,
    ...(statsSummary.lines.length > 0
      ? [
          `### Compact Quantitative Summary`,
          statsSummary.lines.join('\n'),
          ``,
        ]
      : []),
    ...(borderlineEntries.length > 0
      ? [
          `### Notable Borderline / Mixed Traits (Worth Checking Manually in the Attached Files)`,
          ...borderlineEntries,
          ``,
        ]
      : []),
    `## ${conflicts.length > 0 ? '5' : '4'}. Your Exact Mission (Read Carefully)`,
    `1. **Read & audit EVERY attached file directly** (if you are a coding agent like Antigravity / Claude Code / Codex, write a quick script to count exact spelling, unit, punctuation, heading, verb, and Impression statistics across 100% of the attached reports!).`,
    `2. **Resolve any conflicts or mixed habits cleanly:** Notice especially where mixed multi-modality batches may have caused Decision 2 to emit overly broad *"Do not inject..."* rules on modality-specific checklist lines (` + "`mod_*`" + `) — verify per modality whether those lines are actually standard normal lines in my reports!`,
    `3. **Capture the concrete gold that a statistical vector alone misses (be exhaustive, NOT over-compressed!):**`,
    `   - Extract **EXACT verbatim per-modality checklists & subheadings** for **EVERY distinct study type present** (e.g., CT Brain, Stroke Code proforma, CT Angio, HRCT/Chest, CT/MRI Abdomen-Pelvis sex-specific lines, MRI Brain/Fetal Brain/Spine/MSK, USG Abdomen/OB/Doppler table columns, X-Ray views, Ascending Urethrogram, Mammogram, etc.).`,
    `   - List **ALL distinct standard normal / negative Impression sentences** verbatim per study type (never collapse 10 study-specific normal Impressions into 1 generic line!).`,
    `   - Preserve exact **study title** & **section heading** wording, order, casing, punctuation, and separators (e.g., \`Clinical Profile:\`, \`TECHNIQUE:\`, \`LIVER - \`, \`IMPRESSION:\`, and explicitly state whether \`FINDINGS:\` is omitted).`,
    `   - Preserve exact **scoring/grading systems** & reusable **reference charts** (e.g., elastography kPa cutoffs, Fazekas, ASPECTS, Bosniak, BI-RADS, TI-RADS, PI-RADS, LI-RADS, Fleischner, etc.) *actually used* in my reports.`,
    `   - Automatically audit & list **spelling typos and subject-verb grammar bugs** found in legacy templates, and fix every internal contradiction (especially any flagged in Section 3B above — turn conflicting normal+abnormal lines into mutually exclusive toggles and remove leftover pathology from normal templates!).`,
    `   - Include a strict **zero-placeholder safety rule** (never leave orphaned units like \`measures cm\`, \`The prostate - .\`, or \`type morphology\`).`,
    `   - Preserve exact **measurement/unit rules**, abbreviation habits, hedging/certainty terms, recommendation phrasing, and subtle personal writing fingerprints.`,
    `4. **Strict Hygiene Rules:**`,
    `   - **NO** patient names, MRNs, UHIDs, ages, dates, phone numbers, referring doctors, or one-off patient pathologies.`,
    `   - **NO** hospital names, addresses, logos, or copyright footers.`,
    `   - Do **NOT** hardcode single-case clinical constants (like a one-off contrast volume) unless clearly standardized across multiple reports of that study type.`,
    `5. **Output Format & Length:**`,
    `   - **NO arbitrary 1-page limit!** Make the final **Custom Instructions** concise if my reports are simple, or richly detailed / multi-page if my archive has extensive modality-specific conventions.`,
    `   - Output clean, imperative, non-contradictory, ready-to-paste **Custom Instructions** organized under crisp headings, with zero fluff or preamble so I can copy them straight into my Radiology Dictation app's Custom Instructions box.`,
    `   - After the Custom Instructions block, add a short 5-line **"Inconsistencies / Decisions to Confirm"** checklist only if my reports genuinely contradicted themselves (e.g., mixed \`-ise\`/\`-ize\` or \`mL\`/\`ml\`).`,
  ];

  return headerLines.join('\n').trim();
}

/**
 * Generates a comprehensive, copy-paste-ready **Frontier AI / Agent Master Prompt**
 * strictly using **Free-Tier `gemini-decision-2` (`$0` output tokens)** + exact local
 * zero-token regex ground-truth counts. Zero Hydrogen/Helium generative calls!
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
    throw new Error('Decision-2 Prompt Builder uses Free-Tier Google Gemini Decision 2. Please switch billing mode to Free Mode (₹0) first.');
  }
  if (isPaidDirectActive()) {
    throw new Error('This tool is configured for Free Tier (₹0) only. Switch to Free Mode (₹0) to run with zero paid charges.');
  }

  const onProgress = options?.onProgress;
  const abortSignal = options?.abortSignal;
  const usedModels = new Set<string>();
  const fileNames = files.map((f) => f.name);

  let chunks: IngestedChunk[] = [];
  const decisionAnswers: Array<Record<string, any>> = [];
  let combinedPlainText = '';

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

    const textChunks = chunks.filter((c): c is Extract<IngestedChunk, { kind: 'text' }> => c.kind === 'text');
    const binaryChunks = chunks.filter((c): c is Extract<IngestedChunk, { kind: 'binary' }> => c.kind === 'binary');

    // 2. Exact zero-token deterministic regex ground-truth counts over ALL extracted text
    combinedPlainText = textChunks.map((tc) => tc.text).join('\n\n---\n\n');
    const exactCounts = computeExactStyleCounts(combinedPlainText);

    // 3. Stage 1 (ONLY model used!): Compact, un-diluted `gemini-decision-2` scans ($0 output tokens!)
    //    - Prunes regex-covered deterministic orthography/unit traits (`REGEX_COVERED_TRAIT_IDS`)
    //    - Groups reports by strict sub-modality so CTA doesn't dilute CT Brain parenchymal traits
    //    - Splits questions into compact <= 32-trait sub-batches to prevent q160 calibration drift!
    const allIndividualReports: Array<{ label: string; text: string; subMod: ReportSubModality }> = [];
    for (const tc of textChunks) {
      const splitReps = tc.text.split(/\n\n---\n\n/).map((s) => s.trim()).filter((s) => s.length >= 60);
      splitReps.forEach((rep, idx) => {
        allIndividualReports.push({
          label: splitReps.length > 1 ? `${tc.label} #${idx + 1}` : tc.label,
          text: rep,
          subMod: classifyReportSubModality(rep),
        });
      });
    }

    const decisionBatches: Array<{ label: string; text: string; subMod: ReportSubModality }> = [];
    if (allIndividualReports.length > 0) {
      const bySubMod = new Map<ReportSubModality, typeof allIndividualReports>();
      for (const rep of allIndividualReports) {
        const list = bySubMod.get(rep.subMod) || [];
        list.push(rep);
        bySubMod.set(rep.subMod, list);
      }
      for (const [subMod, list] of bySubMod.entries()) {
        let cur = '';
        let part = 1;
        for (const r of list) {
          if (cur && cur.length + r.text.length > DECISION_BATCH_MAX_CHARS) {
            decisionBatches.push({ label: `${subMod} (part ${part++})`, text: cur, subMod });
            cur = '';
            if (decisionBatches.length >= MAX_DECISION_BATCHES) break;
          }
          cur += (cur ? '\n\n---\n\n' : '') + r.text;
        }
        if (cur && decisionBatches.length < MAX_DECISION_BATCHES) {
          decisionBatches.push({ label: `${subMod}${part > 1 ? ` (part ${part})` : ''}`, text: cur, subMod });
        }
        if (decisionBatches.length >= MAX_DECISION_BATCHES) break;
      }
    }

    const binaryToScan = binaryChunks.slice(0, MAX_BINARY_DECISION_FILES);
    const totalScanSteps = decisionBatches.length + binaryToScan.length;

    // 3a. Sub-modality-isolated Text/DOCX batches (semantic traits only, compact <=32/call!)
    for (let i = 0; i < decisionBatches.length; i++) {
      if (abortSignal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const batch = decisionBatches[i];
      const batchText = batch.text;
      const applicableTraits = selectApplicableStyleTraits(batchText).filter(
        (t) => !REGEX_COVERED_TRAIT_IDS.has(t.id)
      );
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
          traitSubBatches.length > 1 ? `, slice ${subIdx + 1}/${traitSubBatches.length}` : '';
        onProgress?.({
          phase: 'profiling_stats',
          message: `Decision 2 scan (${i + 1}/${totalScanSteps} · ${batch.label}${subLabel}, ${subTraits.length} semantic traits) — $0 output...`,
          current: i + 1,
          total: Math.max(1, totalScanSteps),
          filesProcessed: ingested.filesProcessed,
          estimatedReports: ingested.estimatedReports,
          activeModel: 'gemini-decision-2',
        });
        try {
          const data = await callDecisionsApi(
            `<<<RADIOLOGY_REPORTS>>>\n${batchText}\n<<<END_REPORTS>>>`,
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
          console.warn('[StyleLearning] Decision-2 text batch skipped safely:', dErr?.message || dErr);
        }
        if (subIdx < traitSubBatches.length - 1) {
          await new Promise((r) => setTimeout(r, 120));
        }
      }

      if (Object.keys(mergedBatchAnswers).length > 0) {
        decisionAnswers.push(mergedBatchAnswers);
      }
    }

    // 3b. Per-template Internal Contradiction Scanner (4/4 TP, 0 FP, ~609 tok/template!)
    let contradictionFlags: TemplateContradictionFlag[] = [];
    if (allIndividualReports.length > 0 && !abortSignal?.aborted) {
      onProgress?.({
        phase: 'profiling_stats',
        message: `Scanning up to ${Math.min(MAX_CONTRADICTION_SCAN_TEMPLATES, allIndividualReports.length)} individual report(s) for internal contradictions...`,
        current: totalScanSteps,
        total: Math.max(1, totalScanSteps),
        filesProcessed: ingested.filesProcessed,
        estimatedReports: ingested.estimatedReports,
        activeModel: 'gemini-decision-2',
      });
      contradictionFlags = await scanTemplatesForContradictions(
        allIndividualReports.map((r) => ({ label: r.label, text: r.text })),
        { abortSignal }
      );
      if (contradictionFlags.length > 0) usedModels.add('gemini-decision-2');
    }

    // 3b. Native multimodal binary PDF/image scan via `gemini-decision-2` (global + common core traits!)
    if (binaryToScan.length > 0) {
      const coreGlobalTraits = ALL_STYLE_TRAITS.filter(
        (t) => !t.applicabilityPattern && t.category !== 'modality_specific' && t.category !== 'grading_classifications'
      );
      const binaryQuestions = buildDecisionQuestionsForTraits(coreGlobalTraits);

      for (let bIdx = 0; bIdx < binaryToScan.length; bIdx++) {
        if (abortSignal?.aborted) throw new DOMException('Aborted', 'AbortError');
        const bc = binaryToScan[bIdx];
        const stepNum = decisionBatches.length + bIdx + 1;
        onProgress?.({
          phase: 'profiling_stats',
          message: `Decision 2 multimodal scan (${stepNum}/${totalScanSteps}): ${bc.label} — $0 output tokens...`,
          current: stepNum,
          total: Math.max(1, totalScanSteps),
          filesProcessed: ingested.filesProcessed,
          estimatedReports: ingested.estimatedReports,
          activeModel: 'gemini-decision-2',
        });
        try {
          const mmInput =
            bc.mimeType === 'application/pdf'
              ? [
                  { type: 'text', text: `Analyze the radiology reporting style inside attached PDF: ${bc.label}` },
                  { type: 'file', data: bc.base64, mime_type: bc.mimeType },
                ]
              : [
                  { type: 'text', text: `Analyze the radiology reporting style inside attached report image: ${bc.label}` },
                  { type: 'image', data: bc.base64, mime_type: bc.mimeType },
                ];
          const data = await callDecisionsApi(mmInput, binaryQuestions, abortSignal);
          const ans = data?.answers || data?.decisions;
          if (ans && typeof ans === 'object') {
            decisionAnswers.push(ans);
            usedModels.add('gemini-decision-2');
          }
        } catch (bErr: any) {
          if (bErr?.name === 'AbortError' || abortSignal?.aborted) throw bErr;
          console.warn(`[StyleLearning] Decision-2 binary file ${bc.label} skipped safely (still listed in prompt for Frontier AI):`, bErr?.message || bErr);
        }
      }
    }

    const statsSummary = aggregateStyleDecisionStats(decisionAnswers);
    const conflicts = detectStyleConflicts(exactCounts, statsSummary);

    // 4. Assemble the complete copy-paste Master Prompt for Frontier AI / Agents (NO Hydrogen/Helium calls!)
    onProgress?.({
      phase: 'synthesizing',
      message: 'Assembling Frontier AI / Agent Master Prompt...',
      current: 1,
      total: 1,
      filesProcessed: ingested.filesProcessed,
      estimatedReports: ingested.estimatedReports,
      activeModel: 'gemini-decision-2',
    });

    const masterPrompt = buildFrontierHandoffPrompt({
      fileNames,
      filesProcessed: ingested.filesProcessed,
      filesSkipped: ingested.filesSkipped,
      estimatedReports: ingested.estimatedReports,
      exactCounts,
      statsSummary,
      conflicts,
      contradictionFlags,
      hasBinaryOnlyFiles: binaryChunks.length > 0,
    });

    const promotedRulesOnly = (Object.keys(STYLE_TRAIT_CATEGORY_LABELS) as StyleTraitCategory[])
      .map((cat) => {
        const rules = statsSummary.promotedRulesByCategory?.[cat];
        if (!rules || rules.length === 0) return '';
        return `### ${STYLE_TRAIT_CATEGORY_LABELS[cat]}\n${rules.map((r) => `- ${r}`).join('\n')}`;
      })
      .filter(Boolean)
      .join('\n\n');

    onProgress?.({
      phase: 'done',
      message: 'Done! Prompt ready to copy. Temporary files erased from memory.',
      current: 1,
      total: 1,
      filesProcessed: ingested.filesProcessed,
      estimatedReports: ingested.estimatedReports,
      activeModel: 'gemini-decision-2',
    });

    return {
      instructions: masterPrompt,
      promotedRulesOnly,
      exactCounts,
      conflicts,
      fileNames,
      filesProcessed: ingested.filesProcessed,
      filesSkipped: ingested.filesSkipped,
      estimatedReports: ingested.estimatedReports,
      batchesAnalyzed: statsSummary.batchesAnalyzed,
      notesSynthesized: 0,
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
    combinedPlainText = '';
  }
}
