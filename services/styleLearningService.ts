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
import { isUpiGatewayActive } from './upiGatewayService';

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

export interface StyleStatSummary {
  batchesAnalyzed: number;
  traits: Record<string, string>;
  lines: string[];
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

const STYLE_DECISION_QUESTIONS: Record<string, any> = {
  spelling_variant: {
    type: 'choice',
    instructions: 'Which English spelling convention dominates these radiology reports?',
    criteria: {
      british: 'Predominantly British spelling (haemorrhage, oedema, calyceal, oesophagus, anaemia, favour, centre).',
      american: 'Predominantly American spelling (hemorrhage, edema, caliceal, esophagus, anemia, favor, center).',
      mixed: 'Mixed British and American spellings without a clear single convention.',
    },
  },
  impression_format: {
    type: 'choice',
    instructions: 'How is the IMPRESSION / CONCLUSION section typically formatted?',
    criteria: {
      bulleted: 'Bulleted points (•, -, *).',
      numbered: 'Numbered list (1., 2., 3.).',
      paragraph: 'Prose sentences or short paragraphs without bullets or numbering.',
      mixed: 'Mixed formatting across reports.',
    },
  },
  impression_casing: {
    type: 'choice',
    instructions: 'What letter casing dominates the IMPRESSION / CONCLUSION text?',
    criteria: {
      all_caps: 'ALL UPPERCASE text.',
      sentence_case: 'Standard sentence case.',
      title_case: 'Title Case on most words.',
      mixed: 'Inconsistent/mixed casing.',
    },
  },
  impression_has_numbers: {
    type: 'noul',
    instructions: 'Do the IMPRESSION sections generally include numerical measurements/dimensions (mm, cm, %, HU)?',
    criteria: {
      true_description: 'Most impressions include numbers/measurements.',
      false_description: 'Most impressions avoid numbers/measurements and keep measurements in body findings only.',
    },
  },
  headings_all_caps: {
    type: 'noul',
    instructions: 'Are major section headings and study titles usually written in ALL UPPERCASE?',
    criteria: {
      true_description: 'Study titles and/or section headings are predominantly ALL CAPS.',
      false_description: 'Headings use Title Case or sentence case.',
    },
  },
  headings_have_colon: {
    type: 'noul',
    instructions: 'Do organ/section headings typically end with a colon (e.g., "LIVER:", "IMPRESSION:")?',
    criteria: {
      true_description: 'Most section/organ headings are followed by a colon.',
      false_description: 'Most headings omit colons.',
    },
  },
  dimension_separator: {
    type: 'choice',
    instructions: 'How are multi-dimensional lesion/organ measurements separated?',
    criteria: {
      lowercase_x: 'Using letter x (e.g., 10 x 5 mm or 10x5 mm).',
      unicode_times: 'Using multiplication sign × (e.g., 10 × 5 mm).',
      word_by: 'Using the word "by" (e.g., 10 by 5 mm).',
      mixed: 'No dominant single format or few measurements present.',
    },
  },
  space_before_unit: {
    type: 'noul',
    instructions: 'Is there typically a space between numbers and units (e.g., "5 mm" instead of "5mm")?',
    criteria: {
      true_description: 'Numbers and units are separated by a space ("5 mm", "2.3 cm").',
      false_description: 'Numbers and units are attached without a space ("5mm", "2.3cm").',
    },
  },
  includes_clinical_profile: {
    type: 'noul',
    instructions: 'Do reports usually include a Clinical Profile / History / Indication section near the top?',
    criteria: {
      true_description: 'Clinical history/profile is routinely present.',
      false_description: 'Reports skip clinical history or only rarely include it.',
    },
  },
  includes_technique_section: {
    type: 'noul',
    instructions: 'Do reports routinely include a Technique / Protocol paragraph?',
    criteria: {
      true_description: 'Technique/sequences/contrast protocol lines are routinely included.',
      false_description: 'Technique section is usually omitted.',
    },
  },
  includes_followup_advice: {
    type: 'noul',
    instructions: 'Do reports commonly end with clinical correlation or follow-up/advice lines?',
    criteria: {
      true_description: 'Most reports include correlation/advice/follow-up recommendations.',
      false_description: 'Most reports end directly after the diagnostic impression.',
    },
  },
  verbosity_level: {
    type: 'score',
    instructions: 'Rate the overall writing verbosity/style density of these radiology reports.',
    criteria: [
      '0 - Ultra-terse telegraphic fragments (minimal words).',
      '1 - Concise focused clinical reporting.',
      '2 - Standard balanced full-sentence radiology prose.',
      '3 - Highly detailed descriptive narrative style.',
    ],
  },
};

/**
 * Pure aggregator averaging `gemini-decision-2` statistical trait probabilities across batches.
 */
export function aggregateStyleDecisionStats(batchAnswers: Array<Record<string, any>>): StyleStatSummary {
  if (!batchAnswers || batchAnswers.length === 0) {
    return { batchesAnalyzed: 0, traits: {}, lines: [] };
  }

  const n = batchAnswers.length;
  const lines: string[] = [];
  const traits: Record<string, string> = {};

  const avgNoul = (key: string): number | null => {
    const vals = batchAnswers
      .map((a) => a?.[key]?.noul)
      .filter((v): v is number => typeof v === 'number');
    if (vals.length === 0) return null;
    return vals.reduce((s, v) => s + v, 0) / vals.length;
  };

  const avgChoice = (key: string): { best: string; prob: number } | null => {
    const sums: Record<string, number> = {};
    let count = 0;
    for (const a of batchAnswers) {
      const probs = a?.[key]?.probabilities;
      if (probs && typeof probs === 'object') {
        for (const [k, v] of Object.entries(probs)) {
          if (typeof v === 'number') sums[k] = (sums[k] || 0) + v;
        }
        count++;
      } else if (typeof a?.[key]?.choice === 'string') {
        const c = a[key].choice;
        sums[c] = (sums[c] || 0) + 1;
        count++;
      }
    }
    if (count === 0) return null;
    let best = '';
    let bestSum = -1;
    for (const [k, s] of Object.entries(sums)) {
      if (s > bestSum) {
        best = k;
        bestSum = s;
      }
    }
    return best ? { best, prob: bestSum / count } : null;
  };

  const avgScore = (key: string): number | null => {
    const vals = batchAnswers
      .map((a) => a?.[key]?.score)
      .filter((v): v is number => typeof v === 'number');
    if (vals.length === 0) return null;
    return vals.reduce((s, v) => s + v, 0) / vals.length;
  };

  const spell = avgChoice('spelling_variant');
  if (spell && spell.prob >= 0.55 && spell.best !== 'mixed') {
    const txt = `${spell.best.toUpperCase()} English spelling (${Math.round(spell.prob * 100)}%)`;
    traits.spelling = txt;
    lines.push(`- Spelling: ${txt}`);
  }
  const impFmt = avgChoice('impression_format');
  if (impFmt && impFmt.prob >= 0.5) {
    const txt = `${impFmt.best} (${Math.round(impFmt.prob * 100)}%)`;
    traits.impression_format = txt;
    lines.push(`- Impression Format: ${txt}`);
  }
  const impCase = avgChoice('impression_casing');
  if (impCase && impCase.prob >= 0.5) {
    const txt = `${impCase.best.replace('_', ' ')} (${Math.round(impCase.prob * 100)}%)`;
    traits.impression_casing = txt;
    lines.push(`- Impression Casing: ${txt}`);
  }
  const sep = avgChoice('dimension_separator');
  if (sep && sep.prob >= 0.5 && sep.best !== 'mixed') {
    const txt = `${sep.best.replace('_', ' ')} (${Math.round(sep.prob * 100)}%)`;
    traits.dimension_separator = txt;
    lines.push(`- Dimension Separator: ${txt}`);
  }

  const noulChecks: Array<[string, string, string]> = [
    ['impression_has_numbers', 'Numbers/measurements in Impression', 'Avoid numbers/measurements in Impression'],
    ['headings_all_caps', 'ALL CAPS headings/titles', 'Title/Sentence case headings'],
    ['headings_have_colon', 'Colons after headings', 'No colons after headings'],
    ['space_before_unit', 'Space before units (e.g. "5 mm")', 'No space before units (e.g. "5mm")'],
    ['includes_clinical_profile', 'Includes Clinical Profile/History section', 'Usually omits Clinical Profile'],
    ['includes_technique_section', 'Includes Technique/Protocol section', 'Usually omits Technique section'],
    ['includes_followup_advice', 'Includes correlation/follow-up advice lines', 'Rarely adds follow-up advice lines'],
  ];

  for (const [key, yesLabel, noLabel] of noulChecks) {
    const p = avgNoul(key);
    if (p === null) continue;
    if (p >= 0.65) {
      lines.push(`- ${yesLabel} (${Math.round(p * 100)}%)`);
      traits[key] = yesLabel;
    } else if (p <= 0.35) {
      lines.push(`- ${noLabel} (${Math.round((1 - p) * 100)}%)`);
      traits[key] = noLabel;
    }
  }

  const verb = avgScore('verbosity_level');
  if (verb !== null) {
    const labels = ['ultra-terse telegraphic', 'concise focused', 'standard full-sentence', 'detailed narrative'];
    const idx = Math.min(3, Math.max(0, Math.round(verb)));
    const txt = `${labels[idx]} (score ${verb.toFixed(1)}/3)`;
    traits.verbosity = txt;
    lines.push(`- Overall Verbosity: ${txt}`);
  }

  return { batchesAnalyzed: n, traits, lines };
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
1. Objective **Gemini Decision 2** statistical measurements across the uploaded reports (use these exact percentages to ground rules — e.g., when spelling/casing/format is strongly consistent).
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
        onProgress?.({
          phase: 'profiling_stats',
          message: `Decision 2 statistical style scan (${i + 1}/${decisionBatches.length}) — $0 output tokens...`,
          current: i + 1,
          total: decisionBatches.length,
          filesProcessed: ingested.filesProcessed,
          estimatedReports: ingested.estimatedReports,
          activeModel: 'gemini-decision-2',
        });
        try {
          const data = await callDecisionsApi(
            decisionBatches[i],
            STYLE_DECISION_QUESTIONS,
            abortSignal
          );
          const ans = data?.answers || data?.decisions;
          if (ans && typeof ans === 'object') {
            decisionAnswers.push(ans);
            usedModels.add('gemini-decision-2');
          }
        } catch (dErr: any) {
          if (dErr?.name === 'AbortError' || abortSignal?.aborted) throw dErr;
          console.warn('[StyleLearning] Decision-2 batch skipped safely:', dErr?.message || dErr);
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

    const statsBlock =
      statsSummary.lines.length > 0
        ? statsSummary.lines.join('\n')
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
