// @ts-ignore
import mammoth from 'mammoth';
import type { DocxStyleProfile, DocxTextStyle } from './docxAstService';
import {
  Document,
  Paragraph,
  TextRun,
  HeadingLevel,
  AlignmentType,
  Packer,
  Table,
  TableRow,
  TableCell,
  WidthType,
  BorderStyle,
  LevelFormat,
  VerticalAlign,
} from 'docx';

export interface ParsedDocxResult {
  fileName: string;
  text: string;
  html: string;
  fileSize: number;
}

function normStyleLookupKey(text: string): string {
  return (text || '')
    .replace(/^BOLD::/i, '')
    .replace(/^UNDERLINE::/i, '')
    .replace(/^UNITALIC::/i, '')
    .replace(/^NOITALIC::/i, '')
    .replace(/\[STYLE:[^\]]+\]/gi, '')
    .replace(/[*_~`#]+/g, '')
    .replace(/[\u200b\u00a0]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function lookupLineStyle(styleProfile: DocxStyleProfile | undefined, text: string): DocxTextStyle | undefined {
  if (!styleProfile) return undefined;
  const key = normStyleLookupKey(text);
  if (!key) return undefined;
  return styleProfile.lineStyles[key];
}

function formatCssFont(font?: string): string {
  const clean = (font || 'Times New Roman').replace(/['"]/g, '').trim();
  return `'${clean}', serif`;
}

function isGreetingLine(text: string): boolean {
  return /^thanks\s+for\s+(?:your\s+)?(?:kind\s+)?refer/i.test((text || '').replace(/^BOLD::/i, '').trim());
}

const DOC_CRED_TOKEN_RE =
  '(?:M\\.?D\\.?|M\\.?S\\.?|D\\.?M\\.?R\\.?D\\.?|D\\.?N\\.?B\\.?|F\\.?R\\.?C\\.?R\\.?|D\\.?M\\.?|M\\.?Ch\\.?|M\\.?B\\.?B\\.?S\\.?|D\\.?O\\.?M\\.?S\\.?|F\\.?I\\.?C\\.?R\\.?|CONSULTANT|RADIOLOGIST|RADIOLOGY|RADIODIAGNOSIS|FELLOW(?:SHIP)?|REG\\.?\\s*NO\\.?)';
const DOC_WITH_COMMA_CREDS_RE = new RegExp(
  `^(?:DR\\.?|DOCTOR)\\s+[A-Z][A-Za-z.'-]*(?:\\s+[A-Z][A-Za-z.'-]*){0,5}\\s*,\\s*${DOC_CRED_TOKEN_RE}(?:[\\s,./()&\\-]|\\b[A-Za-z0-9()./-]+\\b)*$`,
  'i'
);
const DOC_WITH_SPACE_CREDS_RE =
  /^(?:DR\.?|DOCTOR)\s+[A-Z][A-Za-z.'-]*(?:\s+[A-Z][A-Za-z.'-]*){0,5}\s+(?:D\.?M\.?R\.?D\.?|D\.?N\.?B\.?|F\.?R\.?C\.?R\.?|M\.?B\.?B\.?S\.?|M\.?Ch\.?|M\.?D\.?|CONSULTANT\s+RADIOLOGIST)(?:[\s,./()&-]|RD|RADIOLOGY|RADIODIAGNOSIS)*$/i;
const DOC_ROLE_LINE_RE =
  /^(?:(?:SR\.?|SENIOR|JR\.?|JUNIOR|CHIEF|LEAD|ASSOC\.?|ASSOCIATE|DUTY|REPORTING|CONSULTANT|HON\.?|VISITING)\s+)*(?:CONSULTANT\s+)?RADIOLOGISTS?(?:\s*\([^)]*\))?\.?$/i;
const DOC_REPORTED_BY_RE =
  /^(?:REPORTED|REPORT|SIGNED|ELECTRONICALLY\s+SIGNED|DICTATED|VERIFIED|APPROVED)\s+BY\s*:(?:\s*.*)?$/i;
const DOC_REG_NO_RE =
  /^(?:(?:KMC|MCI|TCMC|MMC|SMC|DMC|GMC|NMC|REG(?:ISTRATION)?)\.?\s*(?:NO\.?|#|:)\s*[A-Z0-9\/-]+)$/i;
const NON_SIG_HEADER_PREFIX_RE =
  /^(?:REF\.?\s*BY|REFERRED\s*BY|REF\.?\s*:|PATIENT|PT\.?\s*NAME|NAME\s*:|AGE|SEX|GENDER|DATE\s*:|ID[\s\-]*NO|UHID|MRN|CLINICAL|FINDINGS|IMPRESSION|CONCLUSION|OPINION|TECHNIQUE|PROTOCOL)/i;

function isPlaceholderRadiologistText(text: string): boolean {
  const clean = (text || '').replace(/^BOLD::/i, '').replace(/\s+/g, ' ').trim().toUpperCase();
  if (!clean) return false;
  const compact = clean.replace(/[^A-Z]/g, '');
  return compact.length > 0 && /^(RADIOLOGIST)+$/.test(compact);
}

function isRadiologistFooterLine(text: string): boolean {
  const clean = stripLiteralStyleTags(text || '')
    .replace(/^BOLD::/i, '')
    .replace(/[\u00a0\u200b]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean || clean.length > 140 || clean.includes('|')) return false;
  if (NON_SIG_HEADER_PREFIX_RE.test(clean)) return false;
  if (/^(?:RADIOLOGISTS?\b[\s,./-]*){1,}$/i.test(clean) || /\bRADIOLOGIST\s+RADIOLOGIST\b/i.test(clean)) return true;
  if (DOC_ROLE_LINE_RE.test(clean) || DOC_REPORTED_BY_RE.test(clean) || DOC_REG_NO_RE.test(clean)) return true;
  if (/\b(?:correlate|suggest|advise|review|history|finding|show|shows|noted|seen|detected|visuali[sz]ed|present|absent)\b/i.test(clean)) {
    return false;
  }
  return DOC_WITH_COMMA_CREDS_RE.test(clean) || DOC_WITH_SPACE_CREDS_RE.test(clean);
}

function isSameRadiologistNameLocal(existingLine: string, candidateName: string): boolean {
  const splitDoc = (raw: string) => {
    const clean = stripLiteralStyleTags(raw || '')
      .replace(/^BOLD::/i, '')
      .replace(/[\u00a0\u200b]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^(?:RADIOLOGIST|REPORTED\s*BY|CONSULTANT\s*RADIOLOGIST)\s*:\s*/i, '')
      .replace(/^(?:DR\.?|DOCTOR)\s+/i, '');
    const commaIdx = clean.indexOf(',');
    if (commaIdx !== -1) {
      return {
        base: clean.slice(0, commaIdx).toLowerCase().replace(/[^a-z0-9]/g, ''),
        creds: clean.slice(commaIdx + 1).toLowerCase().replace(/[^a-z0-9]/g, ''),
      };
    }
    const credStart = clean.search(/\b(?:D\.?M\.?R\.?D\.?|D\.?N\.?B\.?|F\.?R\.?C\.?R\.?|M\.?B\.?B\.?S\.?|M\.?Ch\.?|M\.?D\.?|M\.?S\.?|CONSULTANT|RADIOLOGIST)\b/i);
    if (credStart > 0) {
      return {
        base: clean.slice(0, credStart).toLowerCase().replace(/[^a-z0-9]/g, ''),
        creds: clean.slice(credStart).toLowerCase().replace(/[^a-z0-9]/g, ''),
      };
    }
    return { base: clean.toLowerCase().replace(/[^a-z0-9]/g, ''), creds: '' };
  };
  const a = splitDoc(existingLine);
  const b = splitDoc(candidateName);
  if (!a.base || !b.base || a.base !== b.base) return false;
  if (!b.creds || !a.creds) return true;
  return a.creds === b.creds;
}

export interface ParsedStyleTags {
  text: string;
  bold: boolean;
  underline: boolean;
  italic?: boolean;
  hadStyleTag: boolean;
}

export function stripStyleTags(raw: string): ParsedStyleTags {
  if (!raw) return { text: '', bold: false, underline: false, hadStyleTag: false };
  let bold = false;
  let underline = false;
  let italic: boolean | undefined = undefined;
  let hadStyleTag = false;
  let str = raw.replace(/\[STYLE:([^\]]*)\]/gi, (_m, content: string) => {
    hadStyleTag = true;
    const lc = (content || '').toLowerCase();
    if (/\bbold\b/.test(lc)) bold = true;
    if (/\bunderline\b/.test(lc)) underline = true;
    if (/\b(?:unitalic|noitalic|notitalic|non-?italic)\b/.test(lc)) italic = false;
    else if (/\bitalic\b/.test(lc)) italic = true;
    return '';
  });
  // Clean up any stray space immediately before text left by prefix [STYLE:...] tags
  str = str.replace(/^\s+/, (lead) => (hadStyleTag ? '' : lead));
  return { text: str, bold, underline, italic, hadStyleTag };
}

export function stripLiteralStyleTags(raw: string): string {
  return (raw || '').replace(/\[STYLE:[^\]]*\]/gi, '');
}

function isPatientHeaderTableRows(rows: string[][]): boolean {
  if (!rows || rows.length === 0 || rows.length > 5) return false;
  const flat = rows.flat().map(c => (c || '').trim());
  const joined = flat.join(' ').toUpperCase();
  if (!joined.trim()) return false;
  if (rows.length === 1 && /\bCONTD\b/.test(joined)) return true;
  // Guard against long narrative clinical tables (e.g. spine level tables)
  const nonEmpty = flat.filter(Boolean);
  const avgLen = nonEmpty.length > 0 ? nonEmpty.reduce((s, c) => s + c.length, 0) / nonEmpty.length : 0;
  const maxLen = nonEmpty.length > 0 ? Math.max(...nonEmpty.map(c => c.length)) : 0;
  if ((avgLen > 40 || maxLen > 70) && !/\bCONTD\b/.test(joined)) return false;

  // Single-row continuation header containing only NAME / AGE/SEX label(s) (e.g. 020_MRI ABDOMEN)
  // OR a single-field demographic row like | AGE/SEX | : 58Y / F | or | NAME | Patient A |
  if (rows.length === 1 && nonEmpty.length >= 1 && nonEmpty.length <= 3) {
    const headerFieldRe = /^(?:NAME|PATIENT\s*NAME|PT\.?\s*NAME|AGE\s*\/?\s*SEX|SEX\s*\/?\s*AGE|AGE|SEX|REF\.?\s*BY|REFERRED\s*BY|DATE|ID[\s\-]*NO\.?|UHID|MRN|SCAN\.?\s*NO\.?|REG\.?\s*NO\.?)\s*:?$/i;
    if (nonEmpty.every(c => headerFieldRe.test(c))) {
      return true;
    }
    if (headerFieldRe.test(nonEmpty[0])) {
      const rest = nonEmpty.slice(1).filter(c => c !== ':');
      if (rest.length <= 1 && (rest.length === 0 || rest[0].length <= 40)) {
        return true;
      }
    }
  }

  let hits = 0;
  if (/\bNAME\b|\bPATIENT(?:\s*NAME)?\b|\bPT\.?\s*NAME\b/.test(joined)) hits++;
  if (/\bAGE\b|\bSEX\b|\bGENDER\b/.test(joined)) hits++;
  if (/\bDATE\b/.test(joined)) hits++;
  if (/\bREF\.?\s*BY\b|\bREFERRED\s*BY\b|\bREF\.?\b|\bDOCTOR\b/.test(joined)) hits++;
  if (/\bID[\s\-]*NO\.?\b|\bUHID\b|\bMRN\b|\bSCAN\.?\s*NO\.?\b|\bREG\.?\s*NO\.?\b/.test(joined)) hits++;
  return hits >= 2;
}

function parseHtmlTableRows(tableHtml: string): string[][] {
  if (!tableHtml) return [];
  if (typeof document !== 'undefined') {
    const tmp = document.createElement('div');
    tmp.innerHTML = tableHtml;
    const rows: string[][] = [];
    tmp.querySelectorAll('tr').forEach(tr => {
      const cells = Array.from(tr.querySelectorAll('th, td')).map(td =>
        (td.textContent || '').replace(/[\u00a0\u200b]+/g, ' ').replace(/\s+/g, ' ').trim()
      );
      if (cells.length > 0) rows.push(cells);
    });
    return rows;
  }
  const rows: string[][] = [];
  const trMatches = tableHtml.match(/<tr[\s\S]*?<\/tr>/gi) || [];
  for (const tr of trMatches) {
    const cellMatches = tr.match(/<t[dh][^>]*>[\s\S]*?<\/t[dh]>/gi) || [];
    const cells = cellMatches.map(c =>
      c.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim()
    );
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}

function normalizePatientFieldKey(raw: string): string | null {
  const k = (raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!k) return null;
  if (k === 'NAME' || k === 'PATIENTNAME' || k === 'PTNAME' || k === 'PATIENT') return 'NAME';
  if (k === 'AGESEX' || k === 'SEXAGE' || k === 'AGEGENDER') return 'AGE_SEX';
  if (k === 'AGE') return 'AGE';
  if (k === 'SEX' || k === 'GENDER') return 'SEX';
  if (k === 'REFBY' || k === 'REFERREDBY' || k === 'REF' || k === 'REFDR' || k === 'REFDOCTOR') return 'REF_BY';
  if (k === 'DATE' || k === 'SCANDATE' || k === 'STUDYDATE' || k === 'REGDATE') return 'DATE';
  if (k === 'IDNO' || k === 'ID' || k === 'UHID' || k === 'MRN' || k === 'REGNO' || k === 'SCANNO' || k === 'OPNO' || k === 'IPNO') return 'ID_NO';
  return null;
}

function shouldReplaceAgeSex(existing: string | undefined, incoming: string): boolean {
  const inc = (incoming || '').trim();
  if (!inc) return false;
  const ex = (existing || '').trim();
  if (!ex) return true;
  const exHasSexOrUnit = /[A-Za-z\/]/.test(ex);
  const incHasSexOrUnit = /[A-Za-z\/]/.test(inc);
  if (exHasSexOrUnit && !incHasSexOrUnit) return false;
  if (!exHasSexOrUnit && incHasSexOrUnit) return true;
  if (!ex.includes('/') && inc.includes('/')) return true;
  return false;
}

function extractDemographicsFromRows(rows: string[][]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const row of rows) {
    for (let i = 0; i < row.length; i++) {
      const rawKey = (row[i] || '').replace(/[:\s]+$/, '').trim();
      const key = normalizePatientFieldKey(rawKey);
      if (!key) continue;
      // Look ahead for the value cell (skip pure colon separator cells)
      let val = '';
      for (let j = i + 1; j < row.length; j++) {
        const cand = (row[j] || '').trim();
        if (!cand || cand === ':') continue;
        if (normalizePatientFieldKey(cand.replace(/[:\s]+$/, '').trim())) break;
        val = cand.replace(/^[:\-\s]+/, '').trim();
        i = j;
        break;
      }
      if (!val) continue;
      if (key === 'AGE') {
        const candidate = out.SEX ? `${val} / ${out.SEX}` : val;
        if (shouldReplaceAgeSex(out.AGE_SEX, candidate)) {
          out.AGE_SEX = candidate;
        }
      } else if (key === 'SEX') {
        out.SEX = val;
        if (out.AGE_SEX && !out.AGE_SEX.includes('/')) {
          out.AGE_SEX = `${out.AGE_SEX} / ${val}`;
        }
      } else if (key === 'AGE_SEX') {
        if (shouldReplaceAgeSex(out.AGE_SEX, val)) {
          out.AGE_SEX = val;
        }
      } else if (!out[key]) {
        out[key] = val;
      }
    }
  }
  return out;
}

const WORD_SAFE_STYLE_PROPS = new Set([
  'border',
  'border-top',
  'border-right',
  'border-bottom',
  'border-left',
  'border-color',
  'border-collapse',
  'border-style',
  'border-width',
  'color',
  'background-color',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'text-decoration',
  'text-decoration-line',
  'text-align',
  'text-transform',
  'padding',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'margin',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
  'width',
  'max-width',
  'height',
  'max-height',
  'object-fit',
  'vertical-align',
  'line-height',
  'white-space',
  'display',
  'list-style-type',
  'page-break-after',
  'break-after',
  'page-break-inside',
  'break-inside',
  'mso-line-height-rule',
  'mso-para-margin',
]);

function serializeFilteredStyle(styleMap: Record<string, string>, extra: Record<string, string> = {}): string {
  const merged: Record<string, string> = {};
  for (const [k, v] of Object.entries(styleMap)) {
    const prop = k.toLowerCase();
    if (WORD_SAFE_STYLE_PROPS.has(prop) && v) {
      merged[prop] = v;
    }
  }
  for (const [k, v] of Object.entries(extra)) {
    if (v) merged[k.toLowerCase()] = v;
  }
  return Object.entries(merged)
    .map(([k, v]) => `${k}: ${v}`)
    .join('; ');
}

function extractColorFromBorderCss(raw?: string): string | undefined {
  if (!raw) return undefined;
  const tokens = raw.match(/(?:rgba?\([^)]*\)|#[0-9a-f]{3,6}|\b[a-z]+\b)/gi) || [];
  for (const tok of tokens) {
    const lower = tok.toLowerCase();
    if (lower === 'solid' || lower === 'dashed' || lower === 'dotted' || lower === 'double' || lower === 'none' || lower === 'hidden' || lower === 'thin' || lower === 'medium' || lower === 'thick') continue;
    const hex = parseCssColorToHex(tok);
    if (hex) return hex;
  }
  return undefined;
}

function enhanceTableNodeForWord(
  tableEl: Element,
  isHeaderTable: boolean,
  demographics?: Record<string, string>
): void {
  const tSm = getInlineStyleMap(tableEl);
  const cells = Array.from(tableEl.querySelectorAll('th, td'));

  // Detect explicit border color and label accent color inside table
  let explicitBorderHex: string | undefined =
    parseCssColorToHex(tableEl.getAttribute('bordercolor') || undefined) ||
    parseCssColorToHex(tSm['border-color']) ||
    extractColorFromBorderCss(tSm['border']);

  let nonBlackBorderHex: string | undefined =
    explicitBorderHex && explicitBorderHex !== '000000' ? explicitBorderHex : undefined;
  let hasAnyVisibleBorder = Boolean(
    explicitBorderHex ||
    (tSm['border'] && !/\bnone\b|\b0(?:px|pt)?\b/i.test(tSm['border'])) ||
    (tableEl.getAttribute('border') && tableEl.getAttribute('border') !== '0')
  );

  const labelColorCounts = new Map<string, number>();
  let sampleLabelStyle: { color?: string; font?: string; size?: string; bold?: boolean } = {};

  cells.forEach(cell => {
    const cSm = getInlineStyleMap(cell);
    const cellBdr = cSm['border'] || cSm['border-top'] || cSm['border-bottom'];
    if (cellBdr && !/\bnone\b|\b0(?:px|pt)?\b/i.test(cellBdr)) {
      hasAnyVisibleBorder = true;
      const bHex = parseCssColorToHex(cSm['border-color']) || extractColorFromBorderCss(cellBdr);
      if (bHex && !explicitBorderHex) explicitBorderHex = bHex;
      if (bHex && bHex !== '000000' && !nonBlackBorderHex) nonBlackBorderHex = bHex;
    }
    const cellText = (cell.textContent || '').trim();
    if (cellText) {
      const coloredEl =
        cell.querySelector('font[color], span[style*="color"], strong[style*="color"], em[style*="color"], u[style*="color"]') ||
        cell.querySelector('span[style], strong[style], p[style]') ||
        cell;
      const sSm = getInlineStyleMap(coloredEl);
      const colHex =
        parseCssColorToHex(sSm['color']) ||
        parseCssColorToHex(coloredEl.getAttribute('color') || undefined) ||
        parseCssColorToHex(cSm['color']);
      if (colHex && colHex !== '000000') {
        labelColorCounts.set(colHex, (labelColorCounts.get(colHex) || 0) + cellText.length);
        // Prefer non-black accent color for sampleLabelStyle so injected values match red labels
        if (!sampleLabelStyle.color || sampleLabelStyle.color === '000000') {
          sampleLabelStyle.color = colHex;
        }
      } else if (!sampleLabelStyle.color && colHex) {
        sampleLabelStyle.color = colHex;
      }
      if (!sampleLabelStyle.font) {
        const f = sSm['font-family'] || cSm['font-family'] || tSm['font-family'];
        if (f) sampleLabelStyle.font = f;
      }
      if (!sampleLabelStyle.size) {
        const sz = sSm['font-size'] || cSm['font-size'] || tSm['font-size'];
        if (sz) sampleLabelStyle.size = sz;
      }
      if (sampleLabelStyle.bold === undefined) {
        const fw = (sSm['font-weight'] || cSm['font-weight'] || '').toLowerCase();
        if (fw === 'bold' || parseInt(fw, 10) >= 600 || cell.querySelector('strong, b')) {
          sampleLabelStyle.bold = true;
        }
      }
    }
  });

  // Dominant non-black label color (e.g. #FF0000 in red-styled header tables)
  let dominantLabelColor: string | undefined;
  let maxColorCount = 0;
  for (const [hex, cnt] of labelColorCounts) {
    if (cnt > maxColorCount) {
      maxColorCount = cnt;
      dominantLabelColor = hex;
    }
  }
  if (dominantLabelColor && (!sampleLabelStyle.color || sampleLabelStyle.color === '000000')) {
    sampleLabelStyle.color = dominantLabelColor;
  }

  // Inject demographics into top patient header table (preserving exact label color/font/bold styling)
  if (isHeaderTable && demographics && Object.keys(demographics).length > 0) {
    const trs = Array.from(tableEl.querySelectorAll('tr'));
    const filledKeys = new Set<string>();
    const setCellStyledText = (cell: Element, txt: string) => {
      const hex = sampleLabelStyle.color || dominantLabelColor || '000000';
      const fontCss = sampleLabelStyle.font || tSm['font-family'] || "'Times New Roman', serif";
      const fontAttr = fontCss.split(',')[0].replace(/['"]/g, '').trim() || 'Times New Roman';
      const sizeCss = sampleLabelStyle.size || tSm['font-size'] || '11pt';
      const isBold = Boolean(sampleLabelStyle.bold);
      const inner = isBold
        ? `<strong style="color: #${hex}; font-family: ${fontCss}; font-size: ${sizeCss}; font-weight: bold;"><font color="#${hex}" face="${escapeHtml(fontAttr)}">${escapeHtml(txt)}</font></strong>`
        : `<span style="color: #${hex}; font-family: ${fontCss}; font-size: ${sizeCss};"><font color="#${hex}" face="${escapeHtml(fontAttr)}">${escapeHtml(txt)}</font></span>`;
      cell.innerHTML = `<p style="margin: 0; padding: 0; line-height: normal; color: #${hex}; font-family: ${fontCss}; font-size: ${sizeCss};${isBold ? ' font-weight: bold;' : ''}">${inner}</p>`;
    };

    for (const tr of trs) {
      const rowCells = Array.from(tr.querySelectorAll('th, td'));
      for (let i = 0; i < rowCells.length; i++) {
        const key = normalizePatientFieldKey((rowCells[i].textContent || '').replace(/[:\s]+$/, '').trim());
        if (!key) continue;
        const val = demographics[key];
        if (val && i + 1 < rowCells.length) {
          const nextCell = rowCells[i + 1];
          const nextTxt = (nextCell.textContent || '').replace(/[\u00a0\s:]+/g, '');
          if (!nextTxt) {
            setCellStyledText(nextCell, `: ${val}`);
            filledKeys.add(key);
          }
        }
      }
    }

    // If AGE_SEX was provided but template header table lacked an AGE/SEX cell (e.g. 026_MRI BRAIN),
    // populate trailing blank cells in row 0 so AGE/SEX renders with identical red/bold styling!
    if (demographics.AGE_SEX && !filledKeys.has('AGE_SEX') && trs.length > 0) {
      const r0Cells = Array.from(trs[0].querySelectorAll('th, td'));
      const blankIndices = r0Cells
        .map((c, idx) => ({ idx, empty: !(c.textContent || '').replace(/[\u00a0\s]+/g, '') }))
        .filter(x => x.empty && x.idx > 1);
      if (blankIndices.length >= 2) {
        setCellStyledText(r0Cells[blankIndices[0].idx], 'AGE/SEX');
        setCellStyledText(r0Cells[blankIndices[1].idx], `: ${demographics.AGE_SEX}`);
      } else if (blankIndices.length === 1) {
        setCellStyledText(r0Cells[blankIndices[0].idx], `AGE/SEX: ${demographics.AGE_SEX}`);
      } else if (r0Cells.length >= 2) {
        const lastIdx = r0Cells.length - 1;
        if (!(r0Cells[lastIdx].textContent || '').replace(/[\u00a0\s]+/g, '')) {
          setCellStyledText(r0Cells[lastIdx], `AGE/SEX: ${demographics.AGE_SEX}`);
        }
      }
    }
  }

  // Final border color: preserve any non-black border color; for red/colored header tables where
  // OOXML omitted tblBorders (falling back to default #000000), match the header label accent color!
  const finalBorderHex =
    nonBlackBorderHex ||
    (isHeaderTable && dominantLabelColor ? dominantLabelColor : undefined) ||
    explicitBorderHex ||
    '000000';

  if (hasAnyVisibleBorder || isHeaderTable) {
    tableEl.setAttribute('border', '1');
    tableEl.setAttribute('bordercolor', `#${finalBorderHex}`);
  }
  if (!tableEl.getAttribute('cellpadding')) tableEl.setAttribute('cellpadding', '4');
  if (!tableEl.getAttribute('cellspacing')) tableEl.setAttribute('cellspacing', '0');
  if (!tableEl.getAttribute('width')) tableEl.setAttribute('width', '100%');

  const tableBorderCss = hasAnyVisibleBorder || isHeaderTable ? `1pt solid #${finalBorderHex}` : (tSm['border'] || 'none');
  const nextTableStyle = serializeFilteredStyle(tSm, {
    width: tSm['width'] || '100%',
    'border-collapse': 'collapse',
    border: tableBorderCss,
    ...(hasAnyVisibleBorder || isHeaderTable ? { 'border-color': `#${finalBorderHex}` } : {}),
    margin: tSm['margin'] || '0 0 8pt 0',
  });
  tableEl.setAttribute('style', nextTableStyle);

  // Refresh cells list in case demographics updated innerHTML
  Array.from(tableEl.querySelectorAll('th, td')).forEach(cell => {
    const cSm = getInlineStyleMap(cell);
    const ownBorderHex = parseCssColorToHex(cSm['border-color']) || extractColorFromBorderCss(cSm['border']);
    const cellBorderHex =
      (ownBorderHex && ownBorderHex !== '000000' ? ownBorderHex : undefined) ||
      finalBorderHex;
    const cellBorderVisible =
      hasAnyVisibleBorder ||
      isHeaderTable ||
      Boolean(cSm['border'] && !/\bnone\b|\b0(?:px|pt)?\b/i.test(cSm['border']));

    const firstStyled =
      cell.querySelector('font[color], span[style*="color"], strong[style*="color"], em[style*="color"], u[style*="color"]') ||
      cell.querySelector('span[style], strong[style], p[style]');
    const fSm = firstStyled ? getInlineStyleMap(firstStyled) : {};
    const innerColorHex =
      parseCssColorToHex(fSm['color']) ||
      (firstStyled ? parseCssColorToHex(firstStyled.getAttribute('color') || undefined) : undefined);
    const cellColorHex =
      (innerColorHex && innerColorHex !== '000000' ? innerColorHex : undefined) ||
      parseCssColorToHex(cSm['color']) ||
      innerColorHex ||
      (isHeaderTable ? sampleLabelStyle.color : undefined);
    const cellFont = cSm['font-family'] || fSm['font-family'] || tSm['font-family'] || (isHeaderTable ? sampleLabelStyle.font : undefined);
    const cellSize = cSm['font-size'] || fSm['font-size'] || tSm['font-size'] || (isHeaderTable ? sampleLabelStyle.size : undefined);
    const cellBold =
      /^(?:bold|[6-9]00)$/i.test(cSm['font-weight'] || '') ||
      /^(?:bold|[6-9]00)$/i.test(fSm['font-weight'] || '') ||
      Boolean(cell.querySelector('strong, b'));

    const extraCellCss: Record<string, string> = {
      padding: cSm['padding'] || '3pt 6pt',
      'vertical-align': cSm['vertical-align'] || 'top',
      'text-align': cSm['text-align'] || 'left',
    };
    if (cellBorderVisible) {
      extraCellCss.border = `1pt solid #${cellBorderHex}`;
      extraCellCss['border-color'] = `#${cellBorderHex}`;
    }
    if (cellColorHex) extraCellCss.color = `#${cellColorHex}`;
    if (cellFont) extraCellCss['font-family'] = cellFont;
    if (cellSize) extraCellCss['font-size'] = cellSize;
    if (cellBold) extraCellCss['font-weight'] = 'bold';

    cell.setAttribute('style', serializeFilteredStyle(cSm, extraCellCss));
    if (cellBorderVisible) {
      cell.setAttribute('bordercolor', `#${cellBorderHex}`);
    }

    // Ensure every text-bearing span inside header/styled cells carries explicit inline color/font/weight + <font>
    // so Android Word never resets cell text to black.
    cell.querySelectorAll('span').forEach(sp => {
      const spSm = getInlineStyleMap(sp);
      const spHex = parseCssColorToHex(spSm['color']) || cellColorHex;
      const spFont = spSm['font-family'] || cellFont;
      const spSize = spSm['font-size'] || cellSize;
      const spBold = /^(?:bold|[6-9]00)$/i.test(spSm['font-weight'] || '') || cellBold;
      const spExtra: Record<string, string> = {};
      if (spHex) spExtra.color = `#${spHex}`;
      if (spFont) spExtra['font-family'] = spFont;
      if (spSize) spExtra['font-size'] = spSize;
      if (spBold) spExtra['font-weight'] = 'bold';
      sp.setAttribute('style', serializeFilteredStyle(spSm, spExtra));
      if (spHex && sp.textContent?.trim() && !sp.querySelector('font')) {
        const faceName = (spFont || 'Times New Roman').split(',')[0].replace(/['"]/g, '').trim();
        const inner = sp.innerHTML;
        sp.innerHTML = spBold
          ? `<strong style="color: #${spHex}; font-family: ${spFont || "'Times New Roman', serif"};${spSize ? ` font-size: ${spSize};` : ''} font-weight: bold;"><font color="#${spHex}" face="${escapeHtml(faceName)}">${inner}</font></strong>`
          : `<font color="#${spHex}" face="${escapeHtml(faceName)}">${inner}</font>`;
      }
    });
  });
}

function enhanceHeaderTableForWord(
  tableHtml: string,
  demographics?: Record<string, string>
): string {
  if (!tableHtml) return '';
  if (typeof document !== 'undefined') {
    const tmp = document.createElement('div');
    tmp.innerHTML = tableHtml;
    const tbl = tmp.querySelector('table');
    if (tbl) {
      enhanceTableNodeForWord(tbl, true, demographics);
      return tmp.innerHTML;
    }
    return tableHtml;
  }
  // Non-DOM fallback: idempotently detect red/non-black label color and upgrade table/td borders & attributes
  const colorMatches = Array.from(tableHtml.matchAll(/color\s*:\s*(#[0-9a-f]{3,6})/gi)).map(m => parseCssColorToHex(m[1])).filter(Boolean) as string[];
  const nonBlack = colorMatches.find(c => c !== '000000');
  const bdrHex = nonBlack || '000000';
  let out = tableHtml.replace(/<table\b([^>]*)>/i, (_m, rawAttrs: string) => {
    const styleM = rawAttrs.match(/\bstyle="([^"]*)"/i);
    const cleanedSt = (styleM ? styleM[1] : '')
      .replace(/border-collapse\s*:[^;]+;?/gi, '')
      .replace(/border-color\s*:[^;]+;?/gi, '')
      .replace(/border\s*:[^;]+;?/gi, '')
      .replace(/\s{2,}/g, ' ')
      .replace(/;\s*;/g, ';')
      .trim()
      .replace(/^;|;$/g, '');
    const otherAttrs = rawAttrs
      .replace(/\bstyle="[^"]*"/gi, '')
      .replace(/\b(?:border|bordercolor|cellpadding|cellspacing|width)="[^"]*"/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    const extra = otherAttrs ? ` ${otherAttrs}` : '';
    const styleVal = `border-collapse: collapse; border: 1pt solid #${bdrHex}; border-color: #${bdrHex}${cleanedSt ? `; ${cleanedSt}` : ''}`;
    return `<table border="1" bordercolor="#${bdrHex}" cellpadding="4" cellspacing="0" width="100%"${extra} style="${styleVal}">`;
  });
  out = out.replace(/border:\s*1px\s+solid\s+#000000(?:\s*;\s*border-color:\s*#[0-9a-f]{3,6})?/gi, `border: 1pt solid #${bdrHex}; border-color: #${bdrHex}`);
  out = out.replace(/<td\b([^>]*)style="([^"]*)"([^>]*)>/gi, (_m, pre, st, post) => {
    const cleanedSt = st
      .replace(/border-color\s*:[^;]+;?/gi, '')
      .replace(/border\s*:[^;]+;?/gi, '')
      .replace(/;\s*;/g, ';')
      .trim()
      .replace(/^;|;$/g, '');
    const cleanPre = pre.replace(/\bbordercolor="[^"]*"/gi, '');
    const cleanPost = post.replace(/\bbordercolor="[^"]*"/gi, '');
    return `<td${cleanPre}bordercolor="#${bdrHex}" style="border: 1pt solid #${bdrHex}; border-color: #${bdrHex}${cleanedSt ? `; ${cleanedSt}` : ''}"${cleanPost}>`;
  });
  out = out.replace(/<span\s+style="([^"]*color:\s*(#[0-9a-f]{3,6})[^"]*)"([^>]*)>([\s\S]*?)<\/span>/gi, (full, st, hex, attrs, inner) => {
    if (/<(?:font|strong|b)\b/i.test(inner)) return full;
    const fontM = st.match(/font-family:\s*([^;]+)/i);
    const face = fontM ? fontM[1].split(',')[0].replace(/['"]/g, '').trim() : 'Times New Roman';
    const isBold = /font-weight:\s*(?:bold|[6-9]00)/i.test(st);
    const content = isBold ? `<strong style="${st}"><font color="${hex}" face="${escapeHtml(face)}">${inner}</font></strong>` : `<font color="${hex}" face="${escapeHtml(face)}">${inner}</font>`;
    return `<span style="${st}"${attrs}>${content}</span>`;
  });
  return out;
}

const DOCX_HEADING_RUN_STYLE = {
  font: 'Times New Roman',
  size: 24,
  bold: true,
  color: '0F172A',
};

const DOCX_DEFAULT_PARAGRAPH_SPACING = {
  spacing: { before: 0, after: 0, line: 240 },
};

const DOCX_TIMES_12PT_STYLES = {
  default: {
    document: {
      run: {
        font: 'Times New Roman',
        size: 24,
        color: '0F172A',
      },
      paragraph: DOCX_DEFAULT_PARAGRAPH_SPACING,
    },
    heading1: { run: DOCX_HEADING_RUN_STYLE, paragraph: DOCX_DEFAULT_PARAGRAPH_SPACING },
    heading2: { run: DOCX_HEADING_RUN_STYLE, paragraph: DOCX_DEFAULT_PARAGRAPH_SPACING },
    heading3: { run: DOCX_HEADING_RUN_STYLE, paragraph: DOCX_DEFAULT_PARAGRAPH_SPACING },
  },
};

export interface ZipEntry {
  name: string;
  data: Uint8Array;
  method: number;
  crc32: number;
}

// CRC32 table for ZIP creation
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

function calculateCRC32(bytes: Uint8Array): number {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]) & 0xFF];
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

async function compressDeflate(rawBytes: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream !== 'undefined') {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    writer.write(rawBytes);
    writer.close();
    const response = new Response(cs.readable);
    const buffer = await response.arrayBuffer();
    return new Uint8Array(buffer);
  }
  return rawBytes;
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binaryString = atob(base64.replace(/[\r\n\s]/g, ''));
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

async function inflateZipEntryData(compressedData: Uint8Array, method: number): Promise<Uint8Array> {
  if (method === 8 && typeof DecompressionStream !== 'undefined') {
    try {
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      writer.write(compressedData as BufferSource);
      writer.close();
      const response = new Response(ds.readable);
      const buf = await response.arrayBuffer();
      return new Uint8Array(buf);
    } catch {
      return compressedData;
    }
  }
  return compressedData;
}

export async function parseZip(buffer: ArrayBuffer | ArrayBufferLike): Promise<Map<string, ZipEntry>> {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const entries = new Map<string, ZipEntry>();
  const len = bytes.length;
  const decoder = new TextDecoder('utf-8');

  // 1. Prefer Central Directory (handles data-descriptor / streamed ZIPs from macOS, Android, Python, etc.)
  const minEocdSize = 22;
  const maxCommentLen = 65535;
  let eocdOffset = -1;
  const searchStart = Math.max(0, len - minEocdSize - maxCommentLen);
  for (let i = len - minEocdSize; i >= searchStart; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset !== -1 && eocdOffset + 22 <= len) {
    const cdSize = view.getUint32(eocdOffset + 12, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);
    const cdEnd = Math.min(len, cdOffset + cdSize);

    let pos = cdOffset;
    let parsedAny = false;
    while (pos + 46 <= cdEnd) {
      if (view.getUint32(pos, true) !== 0x02014b50) break;

      const method = view.getUint16(pos + 10, true);
      const crc32 = view.getUint32(pos + 16, true);
      const compressedSize = view.getUint32(pos + 20, true);
      const nameLen = view.getUint16(pos + 28, true);
      const extraLen = view.getUint16(pos + 30, true);
      const commentLen = view.getUint16(pos + 32, true);
      const localHeaderOffset = view.getUint32(pos + 42, true);

      const nameStart = pos + 46;
      const nameEnd = nameStart + nameLen;
      if (nameEnd > len) break;
      const name = decoder.decode(bytes.subarray(nameStart, nameEnd));

      if (localHeaderOffset + 30 <= len && view.getUint32(localHeaderOffset, true) === 0x04034b50) {
        const lNameLen = view.getUint16(localHeaderOffset + 26, true);
        const lExtraLen = view.getUint16(localHeaderOffset + 28, true);
        const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
        const dataEnd = dataStart + compressedSize;
        if (dataEnd <= len) {
          const compressedData = bytes.slice(dataStart, dataEnd);
          const uncompressedData = await inflateZipEntryData(compressedData, method);
          entries.set(name, {
            name,
            data: uncompressedData,
            method,
            crc32,
          });
          parsedAny = true;
        }
      }

      pos = nameEnd + extraLen + commentLen;
    }

    if (parsedAny) {
      return entries;
    }
  }

  // 2. Fallback: sequential local file header scan
  let offset = 0;
  while (offset + 30 <= len) {
    const sig = view.getUint32(offset, true);
    if (sig !== 0x04034b50) break;

    const method = view.getUint16(offset + 8, true);
    const crc32 = view.getUint32(offset + 14, true);
    const compressedSize = view.getUint32(offset + 18, true);
    const nameLen = view.getUint16(offset + 26, true);
    const extraLen = view.getUint16(offset + 28, true);

    const nameBytes = bytes.slice(offset + 30, offset + 30 + nameLen);
    const name = decoder.decode(nameBytes);

    const dataStart = offset + 30 + nameLen + extraLen;
    const compressedData = bytes.slice(dataStart, dataStart + compressedSize);
    const uncompressedData = await inflateZipEntryData(compressedData, method);

    entries.set(name, {
      name,
      data: uncompressedData,
      method,
      crc32,
    });

    offset = dataStart + compressedSize;
  }

  return entries;
}

export async function createZip(entries: Map<string, Uint8Array>): Promise<Blob> {
  const localFileHeaders: Uint8Array[] = [];
  const centralDirHeaders: Uint8Array[] = [];
  let offset = 0;

  for (const [name, rawData] of entries) {
    const nameBytes = new TextEncoder().encode(name);
    const crc32 = calculateCRC32(rawData);
    const uncompressedSize = rawData.length;
    const compressedData = await compressDeflate(rawData);
    const compressedSize = compressedData.length;
    const method = 8; // DEFLATE

    // Local file header (30 bytes + filename length)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0, true);
    lv.setUint16(8, method, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc32, true);
    lv.setUint32(18, compressedSize, true);
    lv.setUint32(22, uncompressedSize, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localFileHeaders.push(localHeader);
    localFileHeaders.push(compressedData);

    // Central directory header (46 bytes + filename length)
    const cdHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc32, true);
    cv.setUint32(20, compressedSize, true);
    cv.setUint32(24, uncompressedSize, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cdHeader.set(nameBytes, 46);

    centralDirHeaders.push(cdHeader);
    offset += localHeader.length + compressedData.length;
  }

  const cdOffset = offset;
  let cdSize = 0;
  for (const cdh of centralDirHeaders) cdSize += cdh.length;

  // End of central directory record (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.size, true);
  ev.setUint16(10, entries.size, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdOffset, true);
  ev.setUint16(20, 0, true);

  const allChunks: BlobPart[] = [...localFileHeaders, ...centralDirHeaders, eocd];
  return new Blob(allChunks, {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  });
}

/**
 * Converts mammoth HTML into structured text where <table> elements
 * are preserved as clean Markdown tables (| Col 1 | Col 2 |).
 */
export function htmlToTextWithMarkdownTables(html: string): string {
  if (!html) return '';
  if (!html.includes('<table')) {
    if (typeof DOMParser !== 'undefined') {
      try {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        return (doc.body.innerText || doc.body.textContent || '').trim();
      } catch {
        // fallback
      }
    }
    return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }

  if (typeof DOMParser === 'undefined') return html.replace(/<[^>]+>/g, ' ').trim();

  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const blocks: string[] = [];

    const processNode = (node: Node) => {
      if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as HTMLElement;
        const tag = el.tagName.toLowerCase();

        if (tag === 'table') {
          const rows: string[][] = [];
          const trElements = Array.from(el.querySelectorAll('tr'));
          trElements.forEach(tr => {
            const cells = Array.from(tr.querySelectorAll('th, td')).map(cell => {
              return (cell.textContent || '').trim().replace(/\|/g, '/').replace(/\s+/g, ' ');
            });
            if (cells.length > 0 && cells.some(c => c.length > 0)) {
              rows.push(cells);
            }
          });

          if (rows.length > 0) {
            const maxCols = Math.max(...rows.map(r => r.length), 1);
            const mdRows = rows.map(r => {
              const padded = [...r];
              while (padded.length < maxCols) padded.push('');
              return `| ${padded.join(' | ')} |`;
            });
            blocks.push(mdRows.join('\n'));
          }
          return;
        }

        if (['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'li', 'blockquote'].includes(tag)) {
          if (el.querySelector('table')) {
            Array.from(el.childNodes).forEach(processNode);
          } else {
            const text = (el.textContent || '').trim();
            if (text) {
              blocks.push(text);
            }
          }
          return;
        }

        Array.from(el.childNodes).forEach(processNode);
      } else if (node.nodeType === Node.TEXT_NODE) {
        const text = (node.textContent || '').trim();
        if (text && (!node.parentElement || node.parentElement === doc.body)) {
          blocks.push(text);
        }
      }
    };

    Array.from(doc.body.childNodes).forEach(processNode);
    return blocks.join('\n\n').trim();
  } catch (e) {
    console.warn('Failed to parse HTML tables into markdown text:', e);
    return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
}

/**
 * Parses a .docx File or Blob or ArrayBuffer using mammoth in browser
 */
export async function parseDocx(fileOrBlob: File | Blob): Promise<ParsedDocxResult> {
  const fileName = (fileOrBlob as File).name || 'template.docx';
  const fileSize = fileOrBlob.size || 0;
  const arrayBuffer = await fileOrBlob.arrayBuffer();

  try {
    const htmlResult = await mammoth.convertToHtml({ arrayBuffer });
    const textResult = await mammoth.extractRawText({ arrayBuffer });

    const html = htmlResult.value || '';
    let text = textResult.value || '';

    // If the DOCX contains tables, preserve them in clean Markdown table syntax (| Col 1 | Col 2 |)
    if (html.includes('<table')) {
      const textWithTables = htmlToTextWithMarkdownTables(html);
      if (textWithTables && textWithTables.includes('|')) {
        text = textWithTables;
      }
    }

    return {
      fileName,
      text: text.trim(),
      html: html.trim(),
      fileSize,
    };
  } catch (err) {
    console.error('Failed to parse docx with mammoth:', err);
    throw new Error(err instanceof Error ? err.message : 'Could not read this Word (.docx) file. Please verify it is a valid .docx document.');
  }
}

export function cleanClinicalProfileText(text: string): string {
  let inner = text.replace(/^BOLD::/i, '').replace(/^UNDERLINE::/i, '').replace(/^UNITALIC::/i, '').replace(/\[STYLE:[^\]]+\]/i, '').trim();
  inner = inner.replace(/^[*_\s]+/, '');
  inner = inner.replace(/[*_\s]+$/, '');
  inner = inner.replace(/\.\*+$/, '.');
  inner = inner.replace(/[*_]+$/, '').trim();
  inner = inner.replace(/^Clinical\s*(Profile|History)\s*:?\s*/i, 'Clinical Profile: ');
  inner = inner.replace(/^Clinical Profile:\s*\*+/i, 'Clinical Profile: ');
  // Always strip any remaining trailing or leading asterisks/underscores
  inner = inner.replace(/[*_\s]+$/, '').trim();
  inner = inner.replace(/^[*_\s]+/, '').trim();
  return inner.trim();
}

export interface ClinicalProfileStyle {
  text: string;
  bold: boolean;
  underline: boolean;
  italic: boolean;
}

export function isClinicalProfileFinding(text: string): boolean {
  if (!text || typeof text !== 'string') return false;
  const clean = text
    .replace(/^BOLD::/i, '')
    .replace(/^UNDERLINE::/i, '')
    .replace(/^UNITALIC::/i, '')
    .replace(/\[STYLE:[^\]]+\]/i, '')
    .replace(/^[*_\s]+|[*_\s]+$/g, '')
    .trim();
  return /^clinical\s*(?:profile|history):/i.test(clean);
}

export function parseClinicalProfileStyle(rawText: string): ClinicalProfileStyle {
  if (!rawText) return { text: 'Clinical Profile:', bold: false, underline: false, italic: true };

  let str = rawText.trim();
  let bold = false;
  let underline = false;
  let italic = true; // default is italic alone

  // Check explicit markers/tags
  if (/BOLD::/i.test(str)) { bold = true; str = str.replace(/BOLD::/gi, ''); }
  if (/UNDERLINE::/i.test(str)) { underline = true; str = str.replace(/UNDERLINE::/gi, ''); }
  if (/UNITALIC::|NOITALIC::|NOTITALIC::/i.test(str)) { italic = false; str = str.replace(/(?:UNITALIC|NOITALIC|NOTITALIC)::/gi, ''); }

  // Check [STYLE:...] tag
  const styleTagMatch = str.match(/\[STYLE:([^\]]+)\]/i);
  if (styleTagMatch) {
    const tagContent = styleTagMatch[1].toLowerCase();
    if (tagContent.includes('bold')) bold = true;
    if (tagContent.includes('underline')) underline = true;
    if (tagContent.includes('unitalic') || tagContent.includes('noitalic') || tagContent.includes('notitalic')) italic = false;
    str = str.replace(/\[STYLE:[^\]]+\]/gi, '');
  }

  // Check HTML tags
  if (/<strong>|<b>/i.test(str)) bold = true;
  if (/<u>/i.test(str)) underline = true;

  // Spoken directives matching:
  // e.g. "keep clinical profile sentence underlined bold and unitalic", "bold and underlined clinical profile", etc.
  const spokenDirectiveRegex = /(?:,\s*)?(?:please\s*)?(?:keep\s+)?(?:clinical\s*profile\s*(?:sentence\s*)?)?(?:to\s+be\s+)?(?:underlined|underline|bold|bolded|unitalic|un-italic|not\s+italic|non-italic|no\s+italic|italic)(?:[\s,]+(?:and\s+)?(?:underlined|underline|bold|bolded|unitalic|un-italic|not\s+italic|non-italic|no\s+italic|italic))*(?:\s*(?:like\s+that|please))?/i;

  const match = str.match(spokenDirectiveRegex);
  if (match && match[0].trim().length > 6) {
    const directiveStr = match[0].toLowerCase();
    if (directiveStr.includes('bold')) bold = true;
    if (directiveStr.includes('underline') || directiveStr.includes('underlined')) underline = true;
    if (directiveStr.includes('unitalic') || directiveStr.includes('un-italic') || directiveStr.includes('not italic') || directiveStr.includes('non-italic') || directiveStr.includes('no italic')) {
      italic = false;
    }
    str = str.replace(spokenDirectiveRegex, '');
  }

  // Also clean up any lingering conversational directive remnants
  str = str.replace(/keep\s+clinical\s+profile\s+sentence[^\n.]*/gi, '')
           .replace(/(?:underlined|bold|unitalic|not italic)\s+like\s+that/gi, '');

  let cleanText = cleanClinicalProfileText(str);
  return { text: cleanText, bold, underline, italic };
}

export function clinicalProfileStyleToHtml(
  style: ClinicalProfileStyle,
  styleOpts?: { color?: string; font?: string; sizePt?: number }
): string {
  const fontName = (styleOpts?.font || 'Times New Roman').replace(/['"]/g, '').trim();
  const fontCss = formatCssFont(fontName);
  const sizeCss = `${styleOpts?.sizePt || 12}pt`;
  const colorHex = styleOpts?.color ? styleOpts.color.replace(/^#/, '') : undefined;
  const colorCss = colorHex ? `color: #${colorHex}; ` : '';
  const baseStyle = `${colorCss}font-family: ${fontCss}; font-size: ${sizeCss};`;

  let inner = escapeHtml(stripLiteralStyleTags(style.text));
  if (colorHex) {
    inner = `<font color="#${colorHex}" face="${escapeHtml(fontName)}">${inner}</font>`;
  }
  if (style.underline) inner = `<u style="${baseStyle} text-decoration: underline;">${inner}</u>`;
  if (style.bold) inner = `<strong style="${baseStyle} font-weight: bold;">${inner}</strong>`;
  if (style.italic) inner = `<em style="${baseStyle} font-style: italic;">${inner}</em>`;
  return `<p style="${baseStyle} margin: 0; padding: 0; line-height: normal;">${inner}</p>`;
}

export function parseTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.length > 2) {
    trimmed = trimmed.slice(1, -1);
  }
  return trimmed.split('|').map(c => c.trim());
}

export function isTableRowFinding(text: string): boolean {
  if (!text || typeof text !== 'string') return false;
  const clean = text.replace(/^BOLD::/i, '').trim();
  if (!clean) return false;
  if (/^(clinical\s*(profile|history):|c\.t\.|mri|x-ray|usg)/i.test(clean)) return false;
  if (clean.includes('<table') || clean.includes('</table>')) return true;
  if (clean.includes('|')) {
    if (clean.includes('###')) {
      const rows = clean.split('###').map(r => r.trim()).filter(Boolean);
      return rows.length >= 1 && rows.some(r => r.includes('|'));
    }
    const cells = parseTableRow(clean);
    return cells.length >= 2;
  }
  return false;
}

/**
 * Converts table row lines into clean tab-separated text (TSV) for clipboard/pasting.
 */
export function tableToPlainText(lines: string[]): string {
  const tableRows: string[][] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.includes('|')) continue;
    if (/^\|?(\s*:?-+:?\s*\|)+\s*$/.test(trimmed)) continue;
    tableRows.push(parseTableRow(trimmed));
  }
  return tableRows.map(row => row.join('\t')).join('\n');
}

/**
 * Parses consecutive markdown table lines (e.g. "| Col 1 | Col 2 |" or "Size | cm | cm") into semantic styled HTML table.
 */
export function parseMarkdownTable(lines: string[]): string {
  const tableRows: string[][] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.includes('|')) continue;
    // Skip separator line |---|---|
    if (/^\|?(\s*:?-+:?\s*\|)+\s*$/.test(trimmed)) continue;

    const cells = parseTableRow(trimmed);
    if (cells.length > 0) {
      tableRows.push(cells);
    }
  }

  if (tableRows.length === 0) return '';

  // Standardize column count across all rows
  const maxCols = Math.max(...tableRows.map(r => r.length));
  for (const r of tableRows) {
    while (r.length < maxCols) {
      r.push('');
    }
  }

  const headerCells = tableRows[0];
  const bodyRows = tableRows.slice(1);

  let html = `<table border="1" cellpadding="6" cellspacing="0" style="width: 100%; border-collapse: collapse; margin: 16px 0; border: 1px solid #000000; font-family: 'Times New Roman', serif; font-size: 12pt;">\n`;
  html += `  <thead>\n    <tr style="background-color: #f1f5f9;">\n`;
  for (const h of headerCells) {
    const hTag = stripStyleTags(h);
    const isBold = hTag.text.startsWith('BOLD::') || hTag.bold;
    const cleanH = hTag.text.replace(/^BOLD::/i, '');
    html += `      <th style="border: 1px solid #000000; padding: 6px 10px; text-align: left; font-weight: bold; color: #000000; font-family: 'Times New Roman', serif; font-size: 12pt;">${isBold ? `<strong>${escapeHtml(cleanH)}</strong>` : escapeHtml(cleanH)}</th>\n`;
  }
  html += `    </tr>\n  </thead>\n`;

  if (bodyRows.length > 0) {
    html += `  <tbody>\n`;
    for (let rIdx = 0; rIdx < bodyRows.length; rIdx++) {
      const row = bodyRows[rIdx];
      const bg = rIdx % 2 === 1 ? ' background-color: #f8fafc;' : '';
      html += `    <tr style="${bg}">\n`;
      for (let cIdx = 0; cIdx < maxCols; cIdx++) {
        const val = row[cIdx] || '';
        const vTag = stripStyleTags(val);
        const isBold = vTag.text.startsWith('BOLD::') || vTag.bold;
        const cleanVal = vTag.text.replace(/^BOLD::/i, '');
        html += `      <td style="border: 1px solid #000000; padding: 6px 10px; text-align: left; color: #000000; font-family: 'Times New Roman', serif; font-size: 12pt;">${isBold ? `<strong>${escapeHtml(cleanVal)}</strong>` : escapeHtml(cleanVal)}</td>\n`;
      }
      html += `    </tr>\n`;
    }
    html += `  </tbody>\n`;
  }
  html += `</table>`;
  return html;
}

/**
 * Converts findings array into clean HTML suitable for rich text editor and Word/RTF.
 * Strictly guarantees that exam heading contains ONLY the scan title without "Clinical profile".
 */
/**
 * Generates 100% clean, standard PACS & RIS compliant HTML and plain text.
 * In hospital PACS & RIS editors, any CSS borders, wrapper divs,
 * or class names are parsed into Word/OpenXML paragraph borders (<w:pBdr>).
 * While subtle during editing, the editor exports <w:pBdr> to the PDF generator on approval,
 * causing solid black rectangular boxes around every affected section.
 *
 * This function guarantees:
 * - Pure semantic <p> paragraphs with ZERO CSS classes, ZERO borders, and ZERO margin/color styling.
 * - Exam Title centered, bold, underlined: <p style="text-align:center;"><strong><u>EXAM TITLE</u></strong></p>
 * - Clinical Profile: <p><em>Clinical Profile: ...</em></p>
 * - Anatomical Subheadings (e.g. C.T. SCAN OF BRAIN, C.T. SCAN OF NECK, etc.): centered, bold, underlined: <p style="text-align:center;"><strong><u>C.T. SCAN OF BRAIN</u></strong></p>
 * - Dictated / Abnormal findings (marked with BOLD::): <p><strong>Finding text</strong></p>
 * - Normal template findings: <p>Finding text</p>
 * - Impression: <p><strong><u>IMPRESSION:</u></strong></p> followed by <p><strong>• Point 1</strong></p>
 * - All multi-line and merged template findings are unpacked into atomic individual <p> lines.
 * - Completely indistinguishable from manually pasting row-by-row, with ZERO boxes after report approval.
 */

/**
 * Detects if an impression sentence is an overarching lead-in or summary statement
 * (e.g., "findings are s/o...", "Features suggestive of...", "In summary...", etc.)
 * which should start from the start of the row without a bullet point.
 */
export function isSummaryLeadIn(text: string): boolean {
  if (!text) return false;
  const clean = text.replace(/^BOLD::/i, '').replace(/[*_~`#]+/g, '').trim();
  const patterns = [
    /^(?:findings\s+(?:are\s+)?s\/o|features\s+(?:are\s+)?s\/o)/i,
    /^(?:findings\s+(?:are\s+)?suggestive\s+of|features\s+(?:are\s+)?suggestive\s+of)/i,
    /^(?:in\s+summary|overall\s+features|summary\s*:|impression\s*:)/i,
    /^(?:suggestive\s+of\b|consistent\s+with\b)/i,
    /^(?:no\s+significant\s+.*abnormality|study\s+within\s+normal\s+limits|normal\s+.*study)/i
  ];
  return patterns.some(p => p.test(clean));
}

/**
 * Formats impression output with exact matching font style (<p> tags matching body paragraphs)
 * and smart bulleting guided directly by the LLM prompt:
 * - Single-Line / Lead-In Summaries: Statements such as "findings are s/o..." or single normal summary sentences start flush with the beginning of the line without any bullet point.
 * - Discrete / Multi-Point Findings: When the impression consists of 2 or more discrete clinical findings, each individual finding is cleanly formatted with bullet points (• Point 1, • Point 2) starting from the left margin.
 */
export function isPureCorrelationOrRecommendation(str: string): boolean {
  if (!str) return false;
  const s = str.trim().replace(/[.]+$/, '').trim();
  return /^(?:suggested\s+)?clinical\s+correlation(?:\s*[\/\&,]\s*review)?(?:\s+as\s+indicated)?$/i.test(s) ||
         /^suggested\s+(?:clinical\s+correlation|review(?:\s+as\s+indicated)?)$/i.test(s) ||
         /^(?:please\s+)?correlate\s+clinically$/i.test(s) ||
         /^(?:clinical\s+review|clinical\s+follow-up)(?:\s+as\s+indicated)?$/i.test(s);
}

export function formatImpressionOutput(
  title: string,
  points: string[],
  styleOpts?: {
    headerColor?: string;
    textColor?: string;
    font?: string;
    sizePt?: number;
    boldText?: boolean;
    italicText?: boolean;
    underlineText?: boolean;
    headerBold?: boolean;
    headerUnderline?: boolean;
    headerItalic?: boolean;
    headerFont?: string;
    headerSizePt?: number;
    textFont?: string;
    textSizePt?: number;
  }
): { plain: string; html: string } {
  const cleanTitle = stripLiteralStyleTags(title).replace(/^BOLD::/i, '').trim().toUpperCase() || 'IMPRESSION:';
  const cleanPoints = points
    .map(p => stripLiteralStyleTags(p).replace(/^BOLD::/i, '').trim())
    .filter(Boolean);

  const hFontAttr = (styleOpts?.headerFont || styleOpts?.font || 'Times New Roman').replace(/['"]/g, '').trim();
  const hFontCss = formatCssFont(hFontAttr);
  const hSizeCss = `${styleOpts?.headerSizePt || styleOpts?.sizePt || 12}pt`;
  const hHex = styleOpts?.headerColor ? styleOpts.headerColor.replace(/^#/, '').toUpperCase() : undefined;
  const hColorCss = hHex ? ` color: #${hHex};` : '';
  const hItalic = Boolean(styleOpts?.headerItalic);
  const hBold = styleOpts?.headerBold !== false;
  const hUnderline = styleOpts?.headerUnderline !== false;

  const tFontAttr = (styleOpts?.textFont || styleOpts?.font || 'Times New Roman').replace(/['"]/g, '').trim();
  const tFontCss = formatCssFont(tFontAttr);
  const tSizeCss = `${styleOpts?.textSizePt || styleOpts?.sizePt || 12}pt`;
  const tHex = styleOpts?.textColor ? styleOpts.textColor.replace(/^#/, '').toUpperCase() : undefined;
  const tColorCss = tHex ? ` color: #${tHex};` : '';
  const tBold = styleOpts?.boldText !== false;
  const tItalic = Boolean(styleOpts?.italicText);
  const tUnderline = Boolean(styleOpts?.underlineText);

  const formatHeaderHtml = (): string => {
    const styleStr = `font-family: ${hFontCss}; font-size: ${hSizeCss};${hColorCss}${hBold ? ' font-weight: bold;' : ''}${hItalic ? ' font-style: italic;' : ''}${hUnderline ? ' text-decoration: underline;' : ''}`;
    let inner = escapeHtml(cleanTitle);
    if (hHex) {
      inner = `<font color="#${hHex}" face="${escapeHtml(hFontAttr)}">${inner}</font>`;
    }
    if (hUnderline) inner = `<u style="${styleStr}">${inner}</u>`;
    if (hItalic) inner = `<em style="${styleStr}">${inner}</em>`;
    if (hBold) inner = `<strong style="${styleStr}">${inner}</strong>`;
    else inner = `<span style="${styleStr}">${inner}</span>`;
    return `<p style="font-family: ${hFontCss}; font-size: ${hSizeCss};${hColorCss} margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal; mso-line-height-rule: exactly;">${inner}</p>`;
  };

  const formatPointInner = (itemText: string): string => {
    const styleStr = `font-family: ${tFontCss}; font-size: ${tSizeCss};${tColorCss}${tBold ? ' font-weight: bold;' : ''}${tItalic ? ' font-style: italic;' : ''}${tUnderline ? ' text-decoration: underline;' : ''}`;
    let inner = escapeHtml(itemText);
    if (tHex) {
      inner = `<font color="#${tHex}" face="${escapeHtml(tFontAttr)}">${inner}</font>`;
    } else if (styleOpts?.font || styleOpts?.textFont) {
      inner = `<font face="${escapeHtml(tFontAttr)}">${inner}</font>`;
    }
    if (tUnderline) inner = `<u style="${styleStr}">${inner}</u>`;
    if (tItalic) inner = `<em style="${styleStr}">${inner}</em>`;
    if (tBold) inner = `<strong style="${styleStr}">${inner}</strong>`;
    else inner = `<span style="${styleStr}">${inner}</span>`;
    return inner;
  };

  const pStyle = `font-family: ${tFontCss}; font-size: ${tSizeCss};${tColorCss}${tBold ? ' font-weight: bold;' : ''}${tItalic ? ' font-style: italic;' : ''} margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal; mso-line-height-rule: exactly;`;

  if (cleanPoints.length === 0) {
    return {
      plain: cleanTitle,
      html: formatHeaderHtml(),
    };
  }

  const plainLines = [cleanTitle];
  const htmlParts: string[] = [formatHeaderHtml()];

  let currentUlItems: string[] = [];

  const flushUl = () => {
    if (currentUlItems.length > 0) {
      htmlParts.push(
        `<ul style="list-style-type: disc; margin: 2pt 0 4pt 0; padding-left: 20pt;">` +
        currentUlItems
          .map(
            item =>
              `<li style="font-family: ${tFontCss}; font-size: ${tSizeCss};${tColorCss}${tBold ? ' font-weight: bold;' : ''}${tItalic ? ' font-style: italic;' : ''} margin: 0; margin-bottom: 1pt; line-height: normal;">${formatPointInner(item)}</li>`
          )
          .join('') +
        `</ul>`
      );
      currentUlItems = [];
    }
  };

  cleanPoints.forEach(pt => {
    // 1. Explicit no-bullet directive
    const isExplicitNoBullet = /^\[NO_BULLET\]\s*/i.test(pt) ||
      /^NO_BULLET::\s*/i.test(pt) ||
      /^(?:please\s*)?(?:add\s+this\s+point\s+without\s+bullet|add\s+without\s+bullet|without\s+bullet|no\s+bullet)(?:\s*(?:in|to)\s*impression)?(?:\s*:)?\s*/i.test(pt);

    let cleanPt = pt
      .replace(/^\[NO_BULLET\]\s*/i, '')
      .replace(/^NO_BULLET::\s*/i, '')
      .replace(/^(?:please\s*)?(?:add\s+this\s+point\s+without\s+bullet|add\s+without\s+bullet|without\s+bullet|no\s+bullet)(?:\s*(?:in|to)\s*impression)?(?:\s*:)?\s*/i, '')
      .trim();

    // Strip ALL leading bullets (single, double, dashes, en-dash, entities) and whitespace
    const textWithoutBullet = cleanPt.replace(/^(?:•|&bull;|&#8226;|[–—\-*]|\s)+/, '').trim();
    if (!textWithoutBullet) return;

    if (isExplicitNoBullet) {
      flushUl();
      plainLines.push(textWithoutBullet);
      htmlParts.push(`<p style="${pStyle}">${formatPointInner(textWithoutBullet)}</p>`);
      return;
    }

    // 2. Standalone correlation sentence alone on its own separate row -> KEPT WITHOUT BULLET
    const isStandaloneCorrelation = isPureCorrelationOrRecommendation(textWithoutBullet);
    if (isStandaloneCorrelation) {
      flushUl();
      plainLines.push(textWithoutBullet);
      htmlParts.push(`<p style="${pStyle}">${formatPointInner(textWithoutBullet)}</p>`);
      return;
    }

    // 3. Standalone lead-in summary like "Findings are s/o:"
    const isLeadIn = /^findings\s+(?:are\s+)?s\/?o(?:\s*:)?$/i.test(textWithoutBullet);
    if (isLeadIn) {
      flushUl();
      plainLines.push(textWithoutBullet);
      htmlParts.push(`<p style="${pStyle}">${formatPointInner(textWithoutBullet)}</p>`);
      return;
    }

    // 4. Single-line normal summary in a styled custom template -> flush with template (no forced bullet)
    if (styleOpts?.textColor && cleanPoints.length === 1) {
      flushUl();
      plainLines.push(textWithoutBullet);
      htmlParts.push(`<p style="${pStyle}">${formatPointInner(textWithoutBullet)}</p>`);
      return;
    }

    // 5. Clinical finding (even with "Suggested clinical correlation..." appended) -> ALWAYS INCLUDE BULLET POINT
    plainLines.push(`• ${textWithoutBullet}`);
    currentUlItems.push(textWithoutBullet);
  });

  flushUl();

  return {
    plain: plainLines.join('\n'),
    html: htmlParts.join('')
  };
}

export function escapeHtml(text: string): string {
  if (!text) return '';
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Detects whether a line is an anatomical subheading (e.g. C.T. SCAN OF BRAIN, MRI SPINE, etc.)
 */
export function isAnatomicalSubheading(text: string): boolean {
  if (!text) return false;
  const clean = text.replace(/^BOLD::/i, '').replace(/[*_~`#]+/g, '').trim();
  if (!clean || clean.length > 90) return false;
  // NEVER match IMPRESSION or Clinical Profile
  if (/^IMPRESSION/i.test(clean) || /^Clinical\s*(Profile|History)/i.test(clean)) return false;
  // Never match lines ending with colon or containing lead-in verbs
  if (/:$|\b(?:shows|reveals|demonstrates|noted|seen|evaluated|show):?$/i.test(clean)) return false;
  if (/^(?:C\.?T\.?\s*SCAN\s+OF|CT\s+SCAN\s+OF|MRI\s+OF|MRI\s+SCAN\s+OF|ULTRASOUND\s+OF|USG\s+OF|X-?RAY\s+OF)\s+[A-Z0-9\s\(\)\-\/\&]+$/i.test(clean)) {
    return true;
  }
  return false;
}

function isPatientHeaderLine(text: string): boolean {
  if (!text) return false;
  const clean = text.replace(/^BOLD::/i, '').trim();
  return /^-{2,}\s*PATIENT\b/i.test(clean) || /^PATIENT\s+\d+\s*(?:REPORT\b|:)/i.test(clean);
}

/**
 * Robustly detects if a line is the primary examination title / study heading.
 * Handles all modality prefixes (CT, MRI, USG, X-Ray, etc.), contrast/plain variants,
 * uppercase/mixed-case formatting, anatomical scan study titles, and per-patient headers
 * inside multi-patient reports.
 */
export function isReportTitle(text: string, index: number = 0, allFindings?: string[]): boolean {
  if (!text) return false;
  const clean = text.replace(/^BOLD::/i, '').replace(/[*_~`#]+/g, '').trim();
  if (!clean) return false;

  // 1. Never match patient separators, IMPRESSION, Technique, Clinical Profile, or bullet points
  if (isPatientHeaderLine(text)) return false;
  if (/^(?:IMPRESSION|TECHNIQUE|CLINICAL\s*(?:PROFILE|HISTORY))/i.test(clean)) return false;
  if (/^[•\-\*]\s+/i.test(clean)) return false;

  // 2. Never match intro clauses, lead-in statements, or findings ending with colon or verbs (e.g. "shows:", "reveals:", "demonstrates:", "sections show:")
  if (/:$|\b(?:shows|reveals|demonstrates|noted|seen|evaluated|show):?$/i.test(clean)) return false;

  // 3. Determine the start index of the current patient's section (supports multi-patient reports)
  let sectionStart = 0;
  if (allFindings && index > 0) {
    for (let p = index - 1; p >= 0; p--) {
      if (isPatientHeaderLine(allFindings[p] || '')) {
        sectionStart = p + 1;
        break;
      }
    }
  }

  // Check if this is the first non-profile finding in the current patient section
  let isEarlyLine = index === sectionStart;
  if (!isEarlyLine && allFindings && index === sectionStart + 1) {
    const firstClean = allFindings[sectionStart]?.replace(/^BOLD::/i, '').replace(/[*_~`#]+/g, '').trim() || '';
    if (/^Clinical\s*(Profile|History):/i.test(firstClean) || isPatientHeaderLine(allFindings[sectionStart] || '')) {
      isEarlyLine = true;
    }
  }

  // 4. Each patient report section can only have ONE primary exam title!
  if (allFindings && index > sectionStart) {
    for (let prev = sectionStart; prev < index; prev++) {
      const prevClean = allFindings[prev]?.replace(/^BOLD::/i, '').replace(/[*_~`#]+/g, '').trim() || '';
      if (!prevClean) continue;
      if (isPatientHeaderLine(prevClean)) continue;
      if (/^(?:IMPRESSION|TECHNIQUE|CLINICAL\s*(?:PROFILE|HISTORY))/i.test(prevClean)) continue;
      if (isReportTitle(prevClean, prev)) {
        return false;
      }
    }
  }

  // A primary report title MUST be an early line in the report (or current patient section)
  if (!isEarlyLine) {
    return false;
  }

  // Exact known title match
  if (clean.toUpperCase() === 'C.T.SCAN OF BRAIN (PLAIN)') return true;

  // Any modality prefix (CT, C.T., MRI, MR, M.R.I., USG, ULTRASOUND, X-RAY, XRAY, NCCT, CECT, HRCT, PET-CT, PET/CT, DEXA, MAMMOGRAM)
  if (/^(?:MRI|M\.R\.I\.|MR|CT|C\.?T\.?|USG|ULTRASOUND|X-?RAY|NCCT|CECT|HRCT|PET-?CT|PET\/CT|DEXA|MAMMOGRAM)\b/i.test(clean)) {
    if (clean.length < 110 && !clean.endsWith('.')) {
      return true;
    }
  }

  // Modality descriptors at start (e.g. "Contrast CT", "Plain and Contrast CT", "High Resolution CT")
  if (/^(?:PLAIN|CONTRAST|NON-?CONTRAST|CONTRAST\s+ENHANCED|HIGH\s+RESOLUTION)\s+(?:CT|C\.?T\.?|MRI|MR|SCAN)\b/i.test(clean)) {
    if (clean.length < 110 && !clean.endsWith('.')) return true;
  }

  // Phrases like "SCAN OF ...", "STUDY OF ...", "EXAMINATION OF ...", "... VIEW"
  if (/^(?:SCAN\s+OF|STUDY\s+OF|EXAMINATION\s+OF)\b/i.test(clean)) {
    if (clean.length < 110 && !clean.endsWith('.')) return true;
  }

  // Anatomical scan titles (e.g. "CHEST PA VIEW", "KNEE AP AND LATERAL VIEW")
  if (/VIEW\s*$/i.test(clean) && clean.length < 80) {
    return true;
  }

  // All-caps heading at index 0 or early line
  if (clean === clean.toUpperCase() && clean.length > 4 && clean.length < 110 && !clean.endsWith('.')) {
    return true;
  }

  return false;
}

export function findingsToStandardHtml(findings: string[]): { html: string; plainText: string } {
  if (!findings || findings.length === 0) {
    return { html: '', plainText: '' };
  }

  const htmlParagraphs: string[] = [];
  const plainParagraphs: string[] = [];
  const pStyle = "font-family: 'Times New Roman', serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal; mso-line-height-rule: exactly;";
  let sectionStartIdx = 0;
  let seenGreeting = false;
  let seenPatientHeaderTable = false;

  for (let idx = 0; idx < findings.length; idx++) {
    const raw = findings[idx];
    if (!raw || typeof raw !== 'string') continue;
    const rawTag = stripStyleTags(raw.trim());
    const trimmed = rawTag.text.trim();
    if (!trimmed) continue;

    // 0. Patient separator
    if (isPatientHeaderLine(trimmed)) {
      const cleanHeader = trimmed.replace(/^BOLD::/i, '').trim();
      plainParagraphs.push(cleanHeader);
      htmlParagraphs.push(`<p style="font-family: 'Times New Roman', serif; font-size: 12pt; margin-top: 14pt; margin-bottom: 6pt; line-height: normal;"><strong><u>${escapeHtml(cleanHeader)}</u></strong></p>`);
      sectionStartIdx = idx + 1;
      seenGreeting = false;
      seenPatientHeaderTable = false;
      continue;
    }

    // 0.5 Greeting deduplication
    if (isGreetingLine(trimmed)) {
      if (seenGreeting) continue;
      seenGreeting = true;
      const cleanGreet = trimmed.replace(/^BOLD::/i, '').trim();
      plainParagraphs.push(cleanGreet);
      htmlParagraphs.push(`<p style="${pStyle}">${rawTag.bold ? `<strong>${escapeHtml(cleanGreet)}</strong>` : escapeHtml(cleanGreet)}</p>`);
      continue;
    }

    // Check if first line of report or patient section has Clinical Profile glued to scan title
    if (idx === sectionStartIdx) {
      const matchGlued = trimmed.match(/^(.*?)(?:Clinical\s*profile:?|Clinical\s*history:?)\s*(.*)$/i);
      if (matchGlued && matchGlued[1].trim().length > 0 && matchGlued[1].trim().length < 110 && !matchGlued[1].trim().endsWith('.')) {
        const titlePart = matchGlued[1].trim().replace(/^BOLD::/i, '').replace(/[*_]+$/g, '').trim();
        const profilePart = matchGlued[2].trim().replace(/^BOLD::/i, '').trim();
        const titleUpper = titlePart.toUpperCase();
        plainParagraphs.push(titleUpper);
        htmlParagraphs.push(`<p style="text-align:center; font-family: 'Times New Roman', serif; font-size: 12pt; margin: 0; margin-bottom: 12pt; line-height: normal;"><strong><u>${escapeHtml(titleUpper)}</u></strong></p>`);

        const profStyle = parseClinicalProfileStyle(profilePart ? `Clinical Profile: ${profilePart}` : 'Clinical Profile: Routine evaluation.');
        plainParagraphs.push(profStyle.text);
        htmlParagraphs.push(clinicalProfileStyleToHtml(profStyle));
        continue;
      }
    }

    const isBold = trimmed.startsWith('BOLD::') || rawTag.bold;
    const clean = trimmed.replace(/^BOLD::/i, '').trim();
    if (!clean) continue;

    // 1. Clinical profile check
    if (isClinicalProfileFinding(clean)) {
      const profStyle = parseClinicalProfileStyle(raw.trim());
      plainParagraphs.push(profStyle.text);
      htmlParagraphs.push(clinicalProfileStyleToHtml(profStyle));
      continue;
    }

    // 1.5 Omit generic technique placeholder if template lacked technique
    if (/^(?:Standard imaging protocol was performed|Standard protocol was followed)\.?$/i.test(clean)) {
      continue;
    }

    // 2. Exam Title (first line or early line)
    if (isReportTitle(clean, idx, findings)) {
      const title = clean.replace(/[*_~`#]+/g, '').trim().toUpperCase();
      plainParagraphs.push(title);
      htmlParagraphs.push(`<p style="text-align:center; font-family: 'Times New Roman', serif; font-size: 12pt; margin: 0; margin-bottom: 12pt; line-height: normal;"><strong><u>${escapeHtml(title)}</u></strong></p>`);
      continue;
    }

    // 3. Anatomical Subheadings (C.T. SCAN OF BRAIN, C.T. SCAN OF NECK, etc.)
    if (isAnatomicalSubheading(clean)) {
      const sub = clean.replace(/[*_~`#]+/g, '').trim().toUpperCase();
      plainParagraphs.push(sub);
      htmlParagraphs.push(`<p style="text-align:center; font-family: 'Times New Roman', serif; font-size: 12pt; margin-top: 12pt; margin-bottom: 6pt; line-height: normal;"><strong><u>${escapeHtml(sub)}</u></strong></p>`);
      continue;
    }

    // 4. IMPRESSION section
    if (clean.toUpperCase().startsWith('IMPRESSION:')) {
      const parts = clean.replace(/^IMPRESSION:\s*/i, '').split('###').map(p => p.trim()).filter(Boolean);
      const imp = formatImpressionOutput('IMPRESSION:', parts);
      plainParagraphs.push(imp.plain);
      htmlParagraphs.push(imp.html);
      continue;
    }

    // 5. Patient separator
    if (clean.startsWith('--- PATIENT') || clean.startsWith('PATIENT:')) {
      plainParagraphs.push(clean);
      htmlParagraphs.push(`<p style="font-family: 'Times New Roman', serif; font-size: 12pt; margin-top: 14pt; margin-bottom: 6pt; line-height: normal;"><strong><u>${escapeHtml(clean)}</u></strong></p>`);
      seenGreeting = false;
      seenPatientHeaderTable = false;
      continue;
    }

    // 6. Markdown table (deduplicate mid-body patient header tables)
    if (clean.includes('|')) {
      const isPipeLine = (s: string) => {
        const t = stripLiteralStyleTags(s).replace(/^BOLD::/i, '').trim();
        return t.includes('|') && parseTableRow(t).length >= 2 && !/^(clinical\s*(profile|history):|c\.t\.|mri|x-ray|usg)/i.test(t);
      };
      if (isPipeLine(clean)) {
        const tableLines: string[] = clean.includes('###')
          ? clean.split('###').map(l => l.trim()).filter(Boolean)
          : [clean];
        if (!clean.includes('###')) {
          const startIsHeader = isPatientHeaderTableRows([parseTableRow(clean)]);
          while (idx + 1 < findings.length && isPipeLine(findings[idx + 1])) {
            const nextClean = stripLiteralStyleTags(findings[idx + 1]).replace(/^BOLD::/i, '').trim();
            const nextIsHeader = isPatientHeaderTableRows([parseTableRow(nextClean)]);
            if (nextIsHeader !== startIsHeader) break;
            idx++;
            tableLines.push(nextClean);
          }
        }
        const rows = tableLines
          .filter(l => !/^\|?(\s*:?-+:?\s*\|)+\s*$/.test(l.trim()))
          .map(l => parseTableRow(l));
        if (isPatientHeaderTableRows(rows)) {
          if (seenPatientHeaderTable) continue;
          seenPatientHeaderTable = true;
        }
        plainParagraphs.push(tableToPlainText(tableLines));
        htmlParagraphs.push(parseMarkdownTable(tableLines));
        continue;
      }
    }

    // 7. Multi-line or single-line finding within this single bar/box
    const parts = clean.includes('###')
      ? clean.split('###').map(p => p.trim()).filter(Boolean)
      : clean.includes('\n')
      ? clean.split(/\r?\n/).map(p => p.trim()).filter(Boolean)
      : [clean];

    plainParagraphs.push(parts.join('\n'));

    const innerHtml = parts
      .map(p => {
        let content = escapeHtml(p);
        if (rawTag.underline) content = `<u>${content}</u>`;
        if (isBold) content = `<strong>${content}</strong>`;
        if (rawTag.italic === true) content = `<em>${content}</em>`;
        return content;
      })
      .join('<br>');
    htmlParagraphs.push(`<p style="${pStyle}">${innerHtml}</p>`);
  }

  // Double newline (\n\n) between separate boxes in plain text creates the 1-row empty gap,
  // and an explicit empty paragraph creates the 1-row empty gap in NeoRad PACS and MS Word!
  const EMPTY_ROW_HTML = `<p style="font-family: 'Times New Roman', serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal;"><br></p>`;
  return {
    html: htmlParagraphs.join(`\n${EMPTY_ROW_HTML}\n`),
    plainText: plainParagraphs.join('\n\n')
  };
}

export function sanitizeHtmlForClipboard(html: string, preserveColors = false): string {
  if (!html) return '';

  const CLIPBOARD_STYLE = preserveColors
    ? `<style>
p {
  margin: 0 !important;
  margin-top: 0 !important;
  margin-bottom: 0 !important;
  padding: 0 !important;
  line-height: normal !important;
  mso-para-margin: 0 !important;
  mso-para-margin-top: 0 !important;
  mso-para-margin-bottom: 0 !important;
  mso-line-height-rule: exactly;
}
ul, ol {
  margin-top: 2pt !important;
  margin-bottom: 2pt !important;
  padding-left: 20pt !important;
}
li {
  margin-top: 0 !important;
  margin-bottom: 1pt !important;
  line-height: normal !important;
}
</style>`
    : `<style>
p, li, ul, ol, span, strong, em, b, u, div, font {
  font-family: 'Times New Roman', Times, serif !important;
  font-size: 12pt !important;
}
p {
  margin: 0 !important;
  margin-top: 0 !important;
  margin-bottom: 0 !important;
  padding: 0 !important;
  line-height: normal !important;
  mso-para-margin: 0 !important;
  mso-para-margin-top: 0 !important;
  mso-para-margin-bottom: 0 !important;
  mso-line-height-rule: exactly;
}
ul, ol {
  margin-top: 2pt !important;
  margin-bottom: 2pt !important;
  padding-left: 20pt !important;
}
li {
  margin-top: 0 !important;
  margin-bottom: 1pt !important;
  line-height: normal !important;
}
</style>`;

  if (typeof document !== 'undefined') {
    const temp = document.createElement('div');
    temp.innerHTML = html;

    const toRemove = temp.querySelectorAll('script, style, meta, link');
    toRemove.forEach(el => el.remove());

    // 0. Strip any literal [STYLE:...] tags from text nodes (converting [STYLE:bold] prefix into <strong>)
    const walker = document.createTreeWalker(temp, NodeFilter.SHOW_TEXT);
    const textNodes: Text[] = [];
    let cur = walker.nextNode();
    while (cur) {
      if ((cur.nodeValue || '').match(/\[STYLE:[^\]]*\]/i)) {
        textNodes.push(cur as Text);
      }
      cur = walker.nextNode();
    }
    textNodes.forEach(tn => {
      const parsed = stripStyleTags(tn.nodeValue || '');
      if (parsed.bold || parsed.underline) {
        const frag = document.createDocumentFragment();
        let node: Node = document.createTextNode(parsed.text);
        if (parsed.underline) {
          const u = document.createElement('u');
          u.appendChild(node);
          node = u;
        }
        if (parsed.bold) {
          const st = document.createElement('strong');
          st.appendChild(node);
          node = st;
        }
        frag.appendChild(node);
        tn.parentNode?.replaceChild(frag, tn);
      } else {
        tn.nodeValue = parsed.text;
      }
    });

    // 1. Convert <h1>-<h4> to styled <p>, preserving all Word-safe styles when preserveColors=true
    const headings = temp.querySelectorAll('h1, h2, h3, h4');
    headings.forEach(h => {
      const p = document.createElement('p');
      const text = stripLiteralStyleTags(h.textContent?.trim() || '');
      const sm = preserveColors ? getInlineStyleMap(h) : {};
      const fontCss = preserveColors && sm['font-family'] ? sm['font-family'] : "'Times New Roman', serif";
      const fontAttr = fontCss.split(',')[0].replace(/['"]/g, '').trim() || 'Times New Roman';
      const sizeCss = preserveColors && sm['font-size'] ? sm['font-size'] : '12pt';
      const colorHex = preserveColors ? parseCssColorToHex(sm['color']) : undefined;
      const colorCss = colorHex ? `color: #${colorHex}; ` : '';
      const bgCss = preserveColors && sm['background-color'] ? `background-color: ${sm['background-color']}; ` : '';
      const fw = (sm['font-weight'] || '').toLowerCase();
      const isBold = preserveColors ? !(fw === 'normal' || fw === '400' || fw === '300') : true;
      const isItalic = preserveColors && /^(?:italic|oblique)$/i.test(sm['font-style'] || '');
      const isImpression = /^IMPRESSION/i.test(text);
      const isH1 = h.tagName.toLowerCase() === 'h1';
      const isUnderline = isImpression || isH1 || (text === text.toUpperCase() && !isPatientHeaderLine(text)) || /underline/i.test(sm['text-decoration'] || '');
      const alignVal = sm['text-align'] || (isH1 || (text === text.toUpperCase() && !isImpression && !isPatientHeaderLine(text)) ? 'center' : '');
      const alignCss = alignVal ? `text-align: ${alignVal}; ` : '';
      const marginBottom = isImpression ? '4pt' : isH1 ? '8pt' : '4pt';
      const ttVal = sm['text-transform'] || (isH1 ? 'uppercase' : '');
      const displayText = ttVal === 'uppercase' ? text.toUpperCase() : text;
      const innerStyle = `${colorCss}font-family: ${fontCss}; font-size: ${sizeCss};${isBold ? ' font-weight: bold;' : ''}${isItalic ? ' font-style: italic;' : ''}${isUnderline ? ' text-decoration: underline;' : ''}`;

      let innerHtml = escapeHtml(displayText);
      if (colorHex) {
        innerHtml = `<font color="#${colorHex}" face="${escapeHtml(fontAttr)}">${innerHtml}</font>`;
      }
      if (isUnderline) innerHtml = `<u style="${innerStyle}">${innerHtml}</u>`;
      if (isItalic) innerHtml = `<em style="${innerStyle}">${innerHtml}</em>`;
      if (isBold) innerHtml = `<strong style="${innerStyle}">${innerHtml}</strong>`;
      else innerHtml = `<span style="${innerStyle}">${innerHtml}</span>`;

      p.innerHTML = innerHtml;
      p.setAttribute('style', `${alignCss}${colorCss}${bgCss}font-family: ${fontCss}; font-size: ${sizeCss};${isBold ? ' font-weight: bold;' : ''}${isItalic ? ' font-style: italic;' : ''}${isUnderline ? ' text-decoration: underline;' : ''} margin: 0; margin-top: 0; margin-bottom: ${marginBottom}; padding: 0; line-height: normal; mso-line-height-rule: exactly;`);
      h.replaceWith(p);
    });

    // 2. Unwrap generic container divs (preserve styles on block-free divs)
    const wrappers = temp.querySelectorAll('div, section, article, header');
    wrappers.forEach(wrap => {
      const hasBlockChildren = wrap.querySelector('p, ul, ol, table');
      if (!hasBlockChildren) {
        const p = document.createElement('p');
        if (preserveColors) {
          const st = wrap.getAttribute('style');
          if (st) p.setAttribute('style', st);
        }
        p.innerHTML = wrap.innerHTML;
        wrap.replaceWith(p);
      } else {
        while (wrap.firstChild) {
          wrap.parentNode?.insertBefore(wrap.firstChild, wrap);
        }
        wrap.remove();
      }
    });

    // 3. Deduplicate repeated greeting paragraphs and duplicate mid-body patient header tables
    let seenGreeting = false;
    let seenHeaderTable = false;
    const topChildren = Array.from(temp.children);
    topChildren.forEach(el => {
      const tag = el.tagName.toLowerCase();
      const txt = (el.textContent || '').replace(/[\u00a0\u200b]+/g, ' ').trim();
      if (isPatientHeaderLine(txt)) {
        seenGreeting = false;
        seenHeaderTable = false;
        return;
      }
      if (tag === 'p' && isGreetingLine(txt)) {
        if (seenGreeting) {
          // Also remove an immediately following empty spacer paragraph if present
          const next = el.nextElementSibling;
          if (next && next.tagName.toLowerCase() === 'p' && !(next.textContent || '').replace(/[\u00a0\u200b]+/g, '').trim() && !next.querySelector('img')) {
            next.remove();
          }
          el.remove();
          return;
        }
        seenGreeting = true;
      } else if (tag === 'table') {
        const rows = parseHtmlTableRows(el.outerHTML);
        if (isPatientHeaderTableRows(rows)) {
          if (seenHeaderTable) {
            const next = el.nextElementSibling;
            if (next && next.tagName.toLowerCase() === 'p' && !(next.textContent || '').replace(/[\u00a0\u200b]+/g, '').trim() && !next.querySelector('img')) {
              next.remove();
            }
            el.remove();
            return;
          }
          seenHeaderTable = true;
        }
      }
    });

    // 4. Enhance tables for Word paste (preserve red/custom border + inline cell styling + legacy attributes)
    if (preserveColors) {
      const tables = Array.from(temp.querySelectorAll('table'));
      tables.forEach((tbl, tIdx) => {
        const rows = parseHtmlTableRows(tbl.outerHTML);
        const isHdrTbl = isPatientHeaderTableRows(rows) || (tIdx === 0 && rows.length <= 4 && /NAME|REF|DATE/i.test(rows.flat().join(' ')));
        enhanceTableNodeForWord(tbl, isHdrTbl);
      });
    }

    // 5. Group consecutive <p> elements that start with a bullet character into a semantic <ul>
    const paras = Array.from(temp.querySelectorAll('p')).filter(p => !p.closest('table'));
    let currentBulletGroup: HTMLElement[] = [];

    const flushBulletGroup = () => {
      if (currentBulletGroup.length > 0) {
        const ul = document.createElement('ul');
        ul.setAttribute('style', 'list-style-type: disc; margin: 4pt 0 6pt 0; padding-left: 24pt;');
        currentBulletGroup[0].parentNode?.insertBefore(ul, currentBulletGroup[0]);

        currentBulletGroup.forEach(p => {
          const li = document.createElement('li');
          const sm = preserveColors ? getInlineStyleMap(p) : {};
          const innerStyled = preserveColors ? p.querySelector('span[style], strong[style], em[style], u[style], font') : null;
          const ism = innerStyled ? getInlineStyleMap(innerStyled) : {};
          const fontCss = preserveColors ? (sm['font-family'] || ism['font-family'] || "'Times New Roman', serif") : "'Times New Roman', serif";
          const fontAttr = fontCss.split(',')[0].replace(/['"]/g, '').trim() || 'Times New Roman';
          const sizeCss = preserveColors ? (sm['font-size'] || ism['font-size'] || '12pt') : '12pt';
          const colorHex = preserveColors
            ? (parseCssColorToHex(sm['color']) || parseCssColorToHex(ism['color']) || (innerStyled ? parseCssColorToHex(innerStyled.getAttribute('color') || undefined) : undefined))
            : undefined;
          const colorCss = colorHex ? ` color: #${colorHex};` : '';
          const isBold = preserveColors
            ? (/^(?:bold|[6-9]00)$/i.test(sm['font-weight'] || ism['font-weight'] || '') || Boolean(p.querySelector('strong, b')))
            : true;
          const isItalic = preserveColors
            ? (/^(?:italic|oblique)$/i.test(sm['font-style'] || ism['font-style'] || '') || Boolean(p.querySelector('em, i')))
            : false;
          const isUnderline = preserveColors
            ? (/underline/i.test(sm['text-decoration'] || ism['text-decoration'] || '') || Boolean(p.querySelector('u')))
            : false;

          let inner = stripLiteralStyleTags(p.innerHTML.trim());
          inner = inner.replace(/^(?:<strong>|<b>)?(?:\s*•\s*|\s*&bull;\s*|\s*&#8226;\s*|\s*[–—\-*]\s*)+/i, (m) => {
            return m.toLowerCase().includes('strong') ? '<strong>' : (m.toLowerCase().includes('b') ? '<b>' : '');
          }).trim();
          inner = inner.replace(/^<(strong|b)>\s*(?:•|&bull;|&#8226;|[–—\-*])\s*/i, '<$1>');
          const plainContent = inner
            .replace(/^<font[^>]*>/i, '').replace(/<\/font>$/i, '')
            .replace(/^<strong[^>]*>/i, '').replace(/<\/strong>$/i, '')
            .replace(/^<b[^>]*>/i, '').replace(/<\/b>$/i, '')
            .replace(/^<em[^>]*>/i, '').replace(/<\/em>$/i, '')
            .replace(/^<u[^>]*>/i, '').replace(/<\/u>$/i, '');

          const itemStyle = `font-family: ${fontCss}; font-size: ${sizeCss};${colorCss}${isBold ? ' font-weight: bold;' : ''}${isItalic ? ' font-style: italic;' : ''}${isUnderline ? ' text-decoration: underline;' : ''}`;
          let wrapped = preserveColors
            ? (colorHex ? `<font color="#${colorHex}" face="${escapeHtml(fontAttr)}">${plainContent}</font>` : plainContent)
            : `<font face="Times New Roman" size="3">${plainContent}</font>`;
          if (isUnderline) wrapped = `<u style="${itemStyle}">${wrapped}</u>`;
          if (isItalic) wrapped = `<em style="${itemStyle}">${wrapped}</em>`;
          if (isBold) wrapped = `<strong style="${itemStyle}">${wrapped}</strong>`;
          else if (preserveColors) wrapped = `<span style="${itemStyle}">${wrapped}</span>`;

          li.innerHTML = wrapped;
          li.setAttribute('style', `${itemStyle} margin-bottom: 3pt; line-height: 1.4;`);
          ul.appendChild(li);
          p.remove();
        });
        currentBulletGroup = [];
      }
    };

    paras.forEach(p => {
      const text = p.textContent?.trim() || '';
      if (/^(?:•|&bull;|&#8226;|[-*])\s+/.test(text) || /^•/.test(text)) {
        currentBulletGroup.push(p);
      } else {
        flushBulletGroup();
      }
    });
    flushBulletGroup();

    // 6. Preserve native lists: keep original color/font/size/bold/italic/underline when preserveColors=true
    const lists = temp.querySelectorAll('ul, ol');
    lists.forEach(list => {
      const isOrdered = list.tagName.toLowerCase() === 'ol';
      list.setAttribute('style', `list-style-type: ${isOrdered ? 'decimal' : 'disc'}; margin: 4pt 0 6pt 0; padding-left: 24pt;`);
      list.removeAttribute('class');
      list.removeAttribute('id');

      const items = list.querySelectorAll('li');
      items.forEach(li => {
        const sm = preserveColors ? getInlineStyleMap(li) : {};
        const innerStyled = preserveColors ? li.querySelector('strong[style], span[style], em[style], u[style], font') : null;
        const ism = innerStyled ? getInlineStyleMap(innerStyled) : {};
        const fontCss = preserveColors ? (sm['font-family'] || ism['font-family'] || "'Times New Roman', serif") : "'Times New Roman', serif";
        const fontAttr = fontCss.split(',')[0].replace(/['"]/g, '').trim() || 'Times New Roman';
        const sizeCss = preserveColors ? (sm['font-size'] || ism['font-size'] || '12pt') : '12pt';
        const colorHex = preserveColors
          ? (parseCssColorToHex(sm['color']) || parseCssColorToHex(ism['color']) || (innerStyled ? parseCssColorToHex(innerStyled.getAttribute('color') || undefined) : undefined))
          : undefined;
        const colorCss = colorHex ? ` color: #${colorHex};` : '';
        const isBold = preserveColors
          ? (/^(?:bold|[6-9]00)$/i.test(sm['font-weight'] || ism['font-weight'] || '') || Boolean(li.querySelector('strong, b')))
          : true;
        const isItalic = preserveColors
          ? (/^(?:italic|oblique)$/i.test(sm['font-style'] || ism['font-style'] || '') || Boolean(li.querySelector('em, i')))
          : false;
        const isUnderline = preserveColors
          ? (/underline/i.test(sm['text-decoration'] || ism['text-decoration'] || '') || Boolean(li.querySelector('u')))
          : false;

        let cleanLi = stripLiteralStyleTags(li.innerHTML.trim()).replace(/^(?:•|&bull;|&#8226;|[–—\-*]|\s)+/, '').trim();
        cleanLi = cleanLi.replace(/^<(strong|b)>\s*(?:•|&bull;|&#8226;|[–—\-*])\s*/i, '<$1>');
        const plainTextOnly = cleanLi
          .replace(/^<strong[^>]*>/i, '').replace(/<\/strong>$/i, '')
          .replace(/^<b[^>]*>/i, '').replace(/<\/b>$/i, '')
          .replace(/^<em[^>]*>/i, '').replace(/<\/em>$/i, '')
          .replace(/^<u[^>]*>/i, '').replace(/<\/u>$/i, '')
          .replace(/^<font[^>]*>/i, '').replace(/<\/font>$/i, '');

        const itemStyle = `font-family: ${fontCss}; font-size: ${sizeCss};${colorCss}${isBold ? ' font-weight: bold;' : ''}${isItalic ? ' font-style: italic;' : ''}${isUnderline ? ' text-decoration: underline;' : ''}`;
        if (preserveColors) {
          let wrapped = colorHex
            ? `<font color="#${colorHex}" face="${escapeHtml(fontAttr)}">${plainTextOnly}</font>`
            : plainTextOnly;
          if (isUnderline) wrapped = `<u style="${itemStyle}">${wrapped}</u>`;
          if (isItalic) wrapped = `<em style="${itemStyle}">${wrapped}</em>`;
          if (isBold) wrapped = `<strong style="${itemStyle}">${wrapped}</strong>`;
          else wrapped = `<span style="${itemStyle}">${wrapped}</span>`;
          li.innerHTML = wrapped;
          li.setAttribute('style', serializeFilteredStyle(sm, {
            'font-family': fontCss,
            'font-size': sizeCss,
            ...(colorHex ? { color: `#${colorHex}` } : {}),
            ...(isBold ? { 'font-weight': 'bold' } : {}),
            ...(isItalic ? { 'font-style': 'italic' } : {}),
            ...(isUnderline ? { 'text-decoration': 'underline' } : {}),
            'margin-bottom': '3pt',
            'line-height': '1.4',
          }));
        } else {
          li.innerHTML = `<strong style="font-family: 'Times New Roman', serif; font-size: 12pt;"><font face="Times New Roman" size="3">${plainTextOnly}</font></strong>`;
          li.setAttribute('style', `font-family: 'Times New Roman', serif; font-size: 12pt; margin-bottom: 3pt; line-height: 1.4;`);
        }
        li.removeAttribute('class');
        li.removeAttribute('id');
      });
    });

    // 7. Standardize paragraphs while preserving ALL Word-safe styles when preserveColors=true
    const allParas = temp.querySelectorAll('p');
    allParas.forEach(p => {
      // Eliminate any duplicate or stacked bullets in paragraphs
      p.innerHTML = p.innerHTML.replace(/(?:•\s*){2,}/g, '• ')
                               .replace(/(?:&bull;\s*){2,}/g, '&bull; ')
                               .replace(/(?:&#8226;\s*){2,}/g, '&#8226; ')
                               .replace(/•\s*&bull;/g, '• ')
                               .replace(/&bull;\s*•/g, '• ');
      const sm = getInlineStyleMap(p);
      const s = p.getAttribute('style') || '';
      const isCentered = s.includes('text-align:center') || s.includes('text-align: center');
      const isRight = s.includes('text-align:right') || s.includes('text-align: right');
      const isJustify = s.includes('text-align:justify') || s.includes('text-align: justify');
      const alignCss = isCentered ? 'text-align:center; ' : isRight ? 'text-align:right; ' : isJustify ? 'text-align:justify; ' : '';

      if (preserveColors) {
        const fontCss = sm['font-family'] || "'Times New Roman', serif";
        const sizeCss = sm['font-size'] || '12pt';
        const colorHex = parseCssColorToHex(sm['color']);
        const filtered = serializeFilteredStyle(sm, {
          'font-family': fontCss,
          'font-size': sizeCss,
          ...(colorHex ? { color: `#${colorHex}` } : {}),
          margin: sm['margin'] || '0',
          padding: sm['padding'] || '0',
          'line-height': sm['line-height'] || 'normal',
          'mso-line-height-rule': 'exactly',
        });
        p.setAttribute('style', filtered);

        // Propagate p color/font/size to direct inline children lacking explicit color so Android Word doesn't reset to black
        if (colorHex) {
          const fontAttr = fontCss.split(',')[0].replace(/['"]/g, '').trim() || 'Times New Roman';
          p.querySelectorAll('strong, b, em, i, u, span').forEach(ch => {
            const cSm = getInlineStyleMap(ch);
            if (!cSm['color']) {
              ch.setAttribute('style', serializeFilteredStyle(cSm, {
                color: `#${colorHex}`,
                'font-family': cSm['font-family'] || fontCss,
                'font-size': cSm['font-size'] || sizeCss,
              }));
            }
          });
          // Ensure direct strong/em/u/span text has a <font color> for Android Word
          if (p.textContent?.trim() && !p.querySelector('font') && !p.closest('table')) {
            const existing = p.innerHTML;
            p.innerHTML = `<font color="#${colorHex}" face="${escapeHtml(fontAttr)}">${existing}</font>`;
          }
        }
      } else {
        p.setAttribute('style', `${alignCss}font-family: 'Times New Roman', serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal; mso-line-height-rule: exactly;`);
      }
    });

    // 8. Clean class/id attributes and filter inline style props cleanly on all supported tags
    const KEEP_STYLE_TAGS = new Set([
      'p', 'table', 'tr', 'td', 'th', 'ul', 'ol', 'li',
      'strong', 'font', 'span', 'em', 'i', 'u', 'b', 'img',
    ]);
    const allEls = temp.querySelectorAll('*');
    allEls.forEach(el => {
      el.removeAttribute('class');
      el.removeAttribute('id');
      const tag = el.tagName.toLowerCase();
      if (!KEEP_STYLE_TAGS.has(tag)) {
        el.removeAttribute('style');
      } else if (preserveColors && el.hasAttribute('style')) {
        const sm = getInlineStyleMap(el);
        const filtered = serializeFilteredStyle(sm);
        if (filtered) el.setAttribute('style', filtered);
        else el.removeAttribute('style');
      }
    });

    return `${CLIPBOARD_STYLE}\n${temp.innerHTML}`;
  }

  // Non-DOM fallback: strip [STYLE:...], deduplicate greetings & mid-body header tables, and keep inline styles when preserveColors=true
  let out = stripLiteralStyleTags(html);
  if (preserveColors) {
    // Deduplicate repeated greeting paragraphs
    let seenG = false;
    out = out.replace(/<p\b[^>]*>([\s\S]*?)<\/p>/gi, (full, inner) => {
      const plain = inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (isGreetingLine(plain)) {
        if (seenG) return '';
        seenG = true;
      }
      return full;
    });
    // Deduplicate mid-body patient header tables and upgrade remaining tables with Word attributes
    let seenHdr = false;
    out = out.replace(/<table\b[\s\S]*?<\/table>/gi, (tblHtml) => {
      const rows = parseHtmlTableRows(tblHtml);
      if (isPatientHeaderTableRows(rows)) {
        if (seenHdr) return '';
        seenHdr = true;
        return enhanceHeaderTableForWord(tblHtml);
      }
      return tblHtml;
    });
    out = out
      .replace(/<h1\b([^>]*)>([\s\S]*?)<\/h1>/gi, (_m, attrs, inner) => {
        const stM = attrs.match(/style="([^"]*)"/i);
        const st = stM ? stM[1] : "text-align:center; font-family: 'Times New Roman', serif; font-size: 12pt; font-weight: bold; text-decoration: underline;";
        return `<p style="${st}"><strong><u>${inner}</u></strong></p>`;
      })
      .replace(/<h[2-6]\b([^>]*)>([\s\S]*?)<\/h[2-6]>/gi, (_m, attrs, inner) => {
        const stM = attrs.match(/style="([^"]*)"/i);
        const st = stM ? stM[1] : "font-family: 'Times New Roman', serif; font-size: 12pt; font-weight: bold;";
        return `<p style="${st}"><strong>${inner}</strong></p>`;
      })
      .replace(/<div\b[^>]*>/gi, '')
      .replace(/<\/div>/gi, '')
      .replace(/\s(?:class|id)="[^"]*"/gi, '');
    return `${CLIPBOARD_STYLE}\n${out}`;
  }

  return `${CLIPBOARD_STYLE}\n` + out
    .replace(/<div[^>]*>/gi, '<p style="font-family: \'Times New Roman\', serif; font-size: 12pt;">')
    .replace(/<\/div>/gi, '</p>')
    .replace(/<h1[^>]*>(.*?)<\/h1>/gi, '<p style="text-align:center; font-family: \'Times New Roman\', serif; font-size: 12pt;"><strong><u>$1</u></strong></p>')
    .replace(/<h[2-6][^>]*>(.*?)<\/h[2-6]>/gi, '<p style="font-family: \'Times New Roman\', serif; font-size: 12pt;"><strong>$1</strong></p>')
    .replace(/<p>/gi, '<p style="font-family: \'Times New Roman\', serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal;">')
    .replace(/\sclass="[^"]*"/gi, '');
}

/**
 * Converts findings array into clean HTML suitable for rich text editor and Word/RTF.
 * When `styleProfile` is provided (from an uploaded .docx template), preserves exact original
 * colors (e.g. #FF0000 red greeting/title/IMPRESSION:, #0000FF blue normal impression),
 * font family/size, XML header/footer bands, top patient header table, and RADIOLOGIST footer line.
 */
export function findingsToRichHtml(findings: string[], styleProfile?: DocxStyleProfile): string {
  if (!findings || findings.length === 0) return '';

  const fontName = (styleProfile?.defaultFont || 'Times New Roman').replace(/['"]/g, '').trim();
  const fontCss = formatCssFont(fontName);
  const sizePt = styleProfile?.defaultSizePt || 12;
  const sizeCss = `${sizePt}pt`;
  const rc = styleProfile?.roleColors;

  const colorHexNoHash = (c?: string, fallback = '0f172a') => (c ? c.replace(/^#/, '').toUpperCase() : fallback);
  const colorHex = (c?: string, fallback = '#0f172a') => (c ? `#${c.replace(/^#/, '').toUpperCase()}` : fallback);
  const bodyColor = colorHex(rc?.bodyColor, '#334155');
  const impHeaderColor = rc?.impressionHeaderColor;
  const impTextColor = rc?.impressionTextColor;

  const isPipeRow = (s: string) => {
    const clean = stripLiteralStyleTags(s).replace(/^BOLD::/i, '').trim();
    if (!clean || !clean.includes('|')) return false;
    if (/^(clinical\s*(profile|history):|c\.t\.|mri|x-ray|usg)/i.test(clean)) return false;
    if (clean.includes('###')) {
      const rows = clean.split('###').map(r => r.trim()).filter(Boolean);
      return rows.length >= 1 && rows.some(r => r.includes('|'));
    }
    return parseTableRow(clean).length >= 2;
  };

  // Helper to pre-scan one patient section (starting at sectionStartIdx until next patient separator)
  const scanPatientSection = (startIdx: number) => {
    const demographics: Record<string, string> = {};
    let firstGreetingText: string | undefined;
    let firstGreetingRaw: string | undefined;
    for (let i = startIdx; i < findings.length; i++) {
      const raw = (findings[i] || '').trim();
      if (!raw) continue;
      if (i > startIdx && isPatientHeaderLine(stripLiteralStyleTags(raw))) break;
      const stripped = stripStyleTags(raw).text.trim();
      if (isGreetingLine(stripped)) {
        if (!firstGreetingText) {
          firstGreetingText = stripped.replace(/^BOLD::/i, '').trim();
          firstGreetingRaw = raw;
        }
        continue;
      }
      if (stripped.includes('<table')) {
        const rows = parseHtmlTableRows(stripped);
        if (isPatientHeaderTableRows(rows)) {
          const extracted = extractDemographicsFromRows(rows);
          for (const [k, v] of Object.entries(extracted)) {
            if (k === 'AGE_SEX') {
              if (shouldReplaceAgeSex(demographics.AGE_SEX, v)) demographics.AGE_SEX = v;
            } else if (!demographics[k]) {
              demographics[k] = v;
            }
          }
        }
        continue;
      }
      if (isPipeRow(stripped)) {
        const lines: string[] = stripped.includes('###')
          ? stripped.split('###').map(l => l.trim()).filter(Boolean)
          : [stripped];
        if (!stripped.includes('###')) {
          const startIsHeader = isPatientHeaderTableRows([parseTableRow(stripped)]);
          while (i + 1 < findings.length && isPipeRow(findings[i + 1])) {
            const nextClean = stripLiteralStyleTags(findings[i + 1]).replace(/^BOLD::/i, '').trim();
            const nextIsHeader = isPatientHeaderTableRows([parseTableRow(nextClean)]);
            if (nextIsHeader !== startIsHeader) break;
            i++;
            lines.push(nextClean);
          }
        }
        const rows = lines
          .filter(l => !/^\|?(\s*:?-+:?\s*\|)+\s*$/.test(l.trim()))
          .map(l => parseTableRow(l));
        if (isPatientHeaderTableRows(rows)) {
          const extracted = extractDemographicsFromRows(rows);
          for (const [k, v] of Object.entries(extracted)) {
            if (k === 'AGE_SEX') {
              if (shouldReplaceAgeSex(demographics.AGE_SEX, v)) demographics.AGE_SEX = v;
            } else if (!demographics[k]) {
              demographics[k] = v;
            }
          }
        }
      }
    }
    return { demographics, firstGreetingText, firstGreetingRaw };
  };

  const renderGreetingHtml = (greetText: string): string => {
    const lineStyle = lookupLineStyle(styleProfile, greetText);
    const cleanGreet = stripLiteralStyleTags(greetText).replace(/^BOLD::/i, '').trim();
    const gHex = colorHexNoHash(lineStyle?.color || rc?.greetingColor || rc?.titleColor, '0f172a');
    const gFontName = (lineStyle?.font || fontName).replace(/['"]/g, '').trim();
    const gFont = formatCssFont(gFontName);
    const gSize = lineStyle?.sizePt ? `${lineStyle.sizePt}pt` : sizeCss;
    const gBold = lineStyle?.bold ?? Boolean(styleProfile);
    const gItalic = Boolean(lineStyle?.italic);
    const gAlign = lineStyle?.align ? `text-align: ${lineStyle.align}; ` : '';
    const styleStr = `color: #${gHex}; font-family: ${gFont}; font-size: ${gSize};${gBold ? ' font-weight: bold;' : ''}${gItalic ? ' font-style: italic;' : ''}`;
    let inner = `<font color="#${gHex}" face="${escapeHtml(gFontName)}">${escapeHtml(cleanGreet)}</font>`;
    if (gItalic) inner = `<em style="${styleStr}">${inner}</em>`;
    if (gBold) inner = `<strong style="${styleStr}">${inner}</strong>`;
    return `<p style="margin: 0 0 8pt 0; ${gAlign}${styleStr}">${inner}</p>`;
  };

  const renderSectionChrome = (startIdx: number) => {
    const scan = scanPatientSection(startIdx);
    let renderedHeaderTable = false;
    let renderedGreeting = false;
    if (styleProfile?.hasTopHeaderTable && styleProfile.topHeaderTableHtml) {
      const enhancedTable = enhanceHeaderTableForWord(styleProfile.topHeaderTableHtml, scan.demographics);
      htmlParts.push(`<div class="docx-header-table" style="margin-bottom: 10pt; font-family: ${fontCss}; font-size: ${sizeCss};">${enhancedTable}</div>`);
      renderedHeaderTable = true;
    }
    const greetingToShow = scan.firstGreetingText || styleProfile?.greetingText;
    if (greetingToShow) {
      htmlParts.push(renderGreetingHtml(greetingToShow));
      renderedGreeting = true;
    }
    return { renderedHeaderTable, renderedGreeting };
  };

  const htmlParts: string[] = [];
  let isFirst = true;
  let sectionStartIdx = 0;
  let hasRenderedFooterLine = false;
  let hasRenderedSignatureHtml = false;
  let hasExplicitDoctorOverride = false;
  let renderedFooterKeys = new Set<string>();
  let inImpressionSection = false;
  const profileFooterKeySet = new Set(
    (styleProfile?.footerLines || []).map(fl => normStyleLookupKey(fl)).filter(Boolean)
  );
  const templateImpressionTextStyle: DocxTextStyle | undefined = (() => {
    if (!styleProfile?.roleColors.impressionTextColor) return undefined;
    const target = styleProfile.roleColors.impressionTextColor.replace(/^#/, '').toUpperCase();
    return Object.values(styleProfile.lineStyles).find(
      s => s.color && s.color.replace(/^#/, '').toUpperCase() === target
    );
  })();

  const renderFooterLineHtml = (rawFoot: string, marginTopPt = 14, forceBold?: boolean): string => {
    const cleanFoot = rawFoot.replace(/^BOLD::/i, '').trim();
    const lineStyle = lookupLineStyle(styleProfile, cleanFoot);
    const fHex = colorHexNoHash(lineStyle?.color || rc?.footerColor, '0f172a');
    const fFontName = (lineStyle?.font || fontName).replace(/['"]/g, '').trim();
    const fFont = formatCssFont(fFontName);
    const fSize = lineStyle?.sizePt ? `${lineStyle.sizePt}pt` : sizeCss;
    const fAlign = lineStyle?.align ? `text-align: ${lineStyle.align}; ` : '';
    const fBold = forceBold !== undefined ? forceBold : (lineStyle?.bold !== false);
    const fItalic = Boolean(lineStyle?.italic);
    const innerText = escapeHtml(cleanFoot);
    let inner = `<font color="#${fHex}" face="${escapeHtml(fFontName)}">${innerText}</font>`;
    if (fItalic) inner = `<em style="color: #${fHex}; font-family: ${fFont}; font-size: ${fSize}; font-style: italic;">${inner}</em>`;
    if (fBold) inner = `<strong style="color: #${fHex}; font-family: ${fFont}; font-size: ${fSize}; font-weight: bold;">${inner}</strong>`;
    return `<p class="docx-footer-line" style="margin: ${marginTopPt}pt 0 0 0; ${fAlign}color: #${fHex}; font-family: ${fFont}; font-size: ${fSize};${fBold ? ' font-weight: bold;' : ''}${fItalic ? ' font-style: italic;' : ''} white-space: pre-wrap;">${inner}</p>`;
  };

  const wrapWithSignatureIfReady = (footerLineHtml: string, includeSig: boolean): string => {
    if (includeSig && styleProfile?.signatureHtml && !hasRenderedSignatureHtml && !hasExplicitDoctorOverride) {
      hasRenderedSignatureHtml = true;
      return `<div class="docx-signature-block" style="margin-top: 12pt; page-break-inside: avoid; break-inside: avoid;">${styleProfile.signatureHtml}${footerLineHtml}</div>`;
    }
    return footerLineHtml;
  };

  if (styleProfile?.hasXmlHeader && styleProfile.headerHtml) {
    htmlParts.push(`<div class="docx-template-header" style="margin-bottom: 10pt; font-family: ${fontCss}; font-size: ${sizeCss};">${styleProfile.headerHtml}</div>`);
  }

  const firstNonEmptyFinding = findings.find(f => (f || '').trim().length > 0) || '';
  const startsWithPatientSeparator = isPatientHeaderLine(stripLiteralStyleTags(firstNonEmptyFinding.trim()));

  let hasRenderedHeaderTable = false;
  let hasRenderedGreeting = false;
  if (!startsWithPatientSeparator) {
    const initialChrome = renderSectionChrome(0);
    hasRenderedHeaderTable = initialChrome.renderedHeaderTable;
    hasRenderedGreeting = initialChrome.renderedGreeting;
  }

  for (let idx = 0; idx < findings.length; idx++) {
    const rawFinding = findings[idx];
    if (!rawFinding || typeof rawFinding !== 'string') continue;
    const rawTrimmed = rawFinding.trim();
    if (!rawTrimmed) continue;
    const styleTagInfo = stripStyleTags(rawTrimmed);
    const trimmed = styleTagInfo.text.trim();
    if (!trimmed) continue;

    // 0. Patient separator (resets per-patient chrome & <h1> title tracking)
    if (isPatientHeaderLine(trimmed)) {
      const cleanTitle = trimmed.replace(/^BOLD::/i, '').trim();
      htmlParts.push(`<h2 style="margin-top: 24px; margin-bottom: 12px; font-size: ${sizeCss}; font-weight: bold; border-bottom: 2px solid #3b82f6; padding-bottom: 4px; color: #1d4ed8; font-family: ${fontCss};">${escapeHtml(cleanTitle)}</h2>`);
      isFirst = true;
      inImpressionSection = false;
      hasRenderedFooterLine = false;
      hasRenderedSignatureHtml = false;
      hasExplicitDoctorOverride = false;
      renderedFooterKeys = new Set<string>();
      sectionStartIdx = idx + 1;
      const chrome = renderSectionChrome(sectionStartIdx);
      hasRenderedHeaderTable = chrome.renderedHeaderTable;
      hasRenderedGreeting = chrome.renderedGreeting;
      continue;
    }

    // 0.5 Greeting line (already rendered canonically once right after header table!)
    if (isGreetingLine(trimmed)) {
      if (!hasRenderedGreeting) {
        htmlParts.push(renderGreetingHtml(trimmed));
        hasRenderedGreeting = true;
      }
      continue;
    }

    // 0.55 Explicit RADIOLOGIST: / REPORTED BY: / CONSULTANT RADIOLOGIST: override directive
    const explicitSigMatch = trimmed
      .replace(/^BOLD::/i, '')
      .trim()
      .match(/^(?:RADIOLOGIST|REPORTED\s*BY|CONSULTANT\s*RADIOLOGIST)\s*:\s*(.+)$/i);
    if (explicitSigMatch) {
      inImpressionSection = false;
      const candidateSig = explicitSigMatch[1].trim();
      if (!candidateSig || isPlaceholderRadiologistText(candidateSig)) {
        continue;
      }
      const isSameAsTemplate =
        Boolean(styleProfile?.radiologistName) &&
        isSameRadiologistNameLocal(styleProfile!.radiologistName!, candidateSig);
      if (isSameAsTemplate && styleProfile?.radiologistName) {
        const key = normStyleLookupKey(styleProfile.radiologistName);
        if (!renderedFooterKeys.has(key)) {
          htmlParts.push(wrapWithSignatureIfReady(renderFooterLineHtml(styleProfile.radiologistName, 2), true));
          renderedFooterKeys.add(key);
        }
      } else {
        hasExplicitDoctorOverride = true;
        const key = normStyleLookupKey(candidateSig);
        if (!renderedFooterKeys.has(key)) {
          htmlParts.push(renderFooterLineHtml(candidateSig, 14, true));
          renderedFooterKeys.add(key);
        }
      }
      hasRenderedFooterLine = true;
      continue;
    }

    // 0.6 RADIOLOGIST / bottom doctor signature visual footer line (strictly guarded away from top headers & Ref By)
    const isNearReportBottom = inImpressionSection || idx >= Math.max(1, findings.length - 5);
    const isKnownProfileFooter = profileFooterKeySet.has(normStyleLookupKey(trimmed));
    if (
      isRadiologistFooterLine(trimmed) &&
      (isNearReportBottom || isKnownProfileFooter || isPlaceholderRadiologistText(trimmed))
    ) {
      inImpressionSection = false;
      // If template already embeds a real doctor name, suppress echoed bare RADIOLOGIST placeholder lines
      if (isPlaceholderRadiologistText(trimmed) && styleProfile?.radiologistName) {
        continue;
      }
      const cleanFoot = trimmed.replace(/^BOLD::/i, '').trim();
      const key = normStyleLookupKey(cleanFoot);
      if (renderedFooterKeys.has(key)) {
        continue;
      }
      const isSameDocAsProfile =
        !styleProfile?.radiologistName ||
        isSameRadiologistNameLocal(styleProfile.radiologistName, cleanFoot);
      const canAttachSig = isSameDocAsProfile && !DOC_REG_NO_RE.test(cleanFoot);
      const marginTop = hasRenderedSignatureHtml && canAttachSig ? 2 : (hasRenderedFooterLine ? 2 : 12);
      htmlParts.push(wrapWithSignatureIfReady(renderFooterLineHtml(cleanFoot, marginTop), canAttachSig));
      renderedFooterKeys.add(key);
      hasRenderedFooterLine = true;
      continue;
    }

    // Check if line 0 or section start has "Clinical profile:" glued to the scan title
    if (idx === sectionStartIdx || isFirst) {
      const matchGlued = trimmed.match(/^(.*?)(?:Clinical\s*profile:?|Clinical\s*history:?)\s*(.*)$/i);
      if (matchGlued && matchGlued[1].trim().length > 0 && matchGlued[1].trim().length < 110 && !matchGlued[1].trim().endsWith('.')) {
        const titleText = matchGlued[1].trim().replace(/^BOLD::/i, '').replace(/[*_]+$/g, '').trim();
        let profText = matchGlued[2].trim().replace(/^BOLD::/i, '').trim();
        profText = profText ? cleanClinicalProfileText(`Clinical Profile: ${profText}`) : '';
        const tLineStyle = lookupLineStyle(styleProfile, titleText);
        const tHex = colorHexNoHash(tLineStyle?.color || rc?.titleColor, '0f172a');
        const tFontName = (tLineStyle?.font || fontName).replace(/['"]/g, '').trim();
        const tFont = formatCssFont(tFontName);
        const tSize = tLineStyle?.sizePt ? `${tLineStyle.sizePt}pt` : sizeCss;
        const tBold = tLineStyle?.bold !== false;
        const tUnderline = tLineStyle?.underline !== false;
        const tAlign = tLineStyle?.align || 'center';
        const tStyle = `margin-bottom: 14px; font-size: ${tSize};${tBold ? ' font-weight: bold;' : ''} text-align: ${tAlign};${tUnderline ? ' text-decoration: underline;' : ''} color: #${tHex}; font-family: ${tFont}; text-transform: uppercase;`;
        let tInner = `<font color="#${tHex}" face="${escapeHtml(tFontName)}">${escapeHtml(titleText)}</font>`;
        if (tUnderline) tInner = `<u style="color: #${tHex}; font-family: ${tFont}; font-size: ${tSize}; text-decoration: underline;">${tInner}</u>`;
        if (tBold) tInner = `<strong style="color: #${tHex}; font-family: ${tFont}; font-size: ${tSize}; font-weight: bold;">${tInner}</strong>`;
        htmlParts.push(`<h1 style="${tStyle}">${tInner}</h1>`);
        const profStyle = parseClinicalProfileStyle(profText || 'Clinical Profile: Routine evaluation.');
        if (styleTagInfo.bold) profStyle.bold = true;
        if (styleTagInfo.underline) profStyle.underline = true;
        if (styleTagInfo.italic === false) profStyle.italic = false;
        const profHtml = clinicalProfileStyleToHtml(profStyle, {
          color: rc?.bodyColor,
          font: fontName,
          sizePt,
        });
        htmlParts.push(`<p class="clinical-profile" style="margin-bottom: 14px; color: ${bodyColor}; font-family: ${fontCss}; font-size: ${sizeCss};">${profHtml.replace(/^<p[^>]*>|<\/p>$/g, '')}</p>`);
        isFirst = false;
        continue;
      }
    }

    // 1. Clinical profile line
    if (isClinicalProfileFinding(rawTrimmed)) {
      const profStyle = parseClinicalProfileStyle(rawTrimmed);
      const lineStyle = lookupLineStyle(styleProfile, trimmed);
      const pColorHex = colorHexNoHash(lineStyle?.color || rc?.bodyColor, '334155');
      const pFontName = (lineStyle?.font || fontName).replace(/['"]/g, '').trim();
      const pFont = formatCssFont(pFontName);
      const pSizeNum = lineStyle?.sizePt || sizePt;
      const profHtml = clinicalProfileStyleToHtml(profStyle, {
        color: pColorHex,
        font: pFontName,
        sizePt: pSizeNum,
      });
      htmlParts.push(`<p class="clinical-profile" style="margin-bottom: 14px; color: #${pColorHex}; font-family: ${pFont}; font-size: ${pSizeNum}pt;">${profHtml.replace(/^<p[^>]*>|<\/p>$/g, '')}</p>`);
      isFirst = false;
      continue;
    }

    // 2. Raw HTML Table (strip duplicate mid-body patient header tables!)
    if (trimmed.startsWith('<table') || trimmed.includes('<table')) {
      const rows = parseHtmlTableRows(trimmed);
      if (isPatientHeaderTableRows(rows)) {
        if (hasRenderedHeaderTable) {
          continue;
        }
        hasRenderedHeaderTable = true;
        htmlParts.push(enhanceHeaderTableForWord(trimmed));
        isFirst = false;
        continue;
      }
      htmlParts.push(trimmed);
      isFirst = false;
      continue;
    }

    // 3. Multi-line Markdown Table encoded with ###
    if (trimmed.includes('|') && trimmed.includes('###')) {
      const lines = trimmed.split('###').map(l => l.trim()).filter(Boolean);
      if (lines.length > 0 && lines.every(l => l.includes('|'))) {
        const rows = lines
          .filter(l => !/^\|?(\s*:?-+:?\s*\|)+\s*$/.test(l.trim()))
          .map(l => parseTableRow(l));
        if (isPatientHeaderTableRows(rows)) {
          if (hasRenderedHeaderTable) continue;
          hasRenderedHeaderTable = true;
        }
        const tableHtml = parseMarkdownTable(lines);
        if (tableHtml) {
          htmlParts.push(tableHtml);
          isFirst = false;
          continue;
        }
      }
    }

    // 4. Consecutive Table rows (strip duplicate mid-body patient header tables without swallowing adjacent clinical tables!)
    if (isTableRowFinding(trimmed)) {
      const startIsHeader = isPatientHeaderTableRows([parseTableRow(trimmed)]);
      const tableLines: string[] = [trimmed];
      while (idx + 1 < findings.length && isTableRowFinding(findings[idx + 1])) {
        const nextClean = stripLiteralStyleTags(findings[idx + 1]).trim();
        const nextIsHeader = isPatientHeaderTableRows([parseTableRow(nextClean)]);
        if (nextIsHeader !== startIsHeader) break;
        idx++;
        tableLines.push(nextClean);
      }
      const rows = tableLines
        .filter(l => !/^\|?(\s*:?-+:?\s*\|)+\s*$/.test(l.trim()))
        .map(l => parseTableRow(l));
      if (isPatientHeaderTableRows(rows)) {
        if (hasRenderedHeaderTable) continue;
        hasRenderedHeaderTable = true;
      }
      const tableHtml = parseMarkdownTable(tableLines);
      if (tableHtml) {
        htmlParts.push(tableHtml);
        isFirst = false;
        continue;
      }
    }

    // 5. Impression section (starts with IMPRESSION:### or IMPRESSION:)
    if (trimmed.replace(/^BOLD::/i, '').trim().toUpperCase().startsWith('IMPRESSION:')) {
      inImpressionSection = true;
      const cleanImp = trimmed.replace(/^BOLD::/i, '').trim();
      const parts = cleanImp.replace(/^IMPRESSION:\s*/i, '').split('###').map(p => p.trim()).filter(Boolean);
      const impLineStyle = lookupLineStyle(styleProfile, 'IMPRESSION:');
      const firstPtStyle = (parts.length > 0 ? lookupLineStyle(styleProfile, parts[0]) : undefined) || templateImpressionTextStyle;
      const imp = formatImpressionOutput(
        'IMPRESSION:',
        parts,
        styleProfile
          ? {
              headerColor: impHeaderColor || impLineStyle?.color,
              headerFont: impLineStyle?.font || fontName,
              headerSizePt: impLineStyle?.sizePt || sizePt,
              headerBold: impLineStyle?.bold !== false,
              headerUnderline: impLineStyle?.underline !== false,
              headerItalic: Boolean(impLineStyle?.italic),
              textColor: impTextColor || firstPtStyle?.color,
              textFont: firstPtStyle?.font || impLineStyle?.font || fontName,
              textSizePt: firstPtStyle?.sizePt || impLineStyle?.sizePt || sizePt,
              boldText: firstPtStyle?.bold !== false,
              italicText: Boolean(firstPtStyle?.italic),
              underlineText: Boolean(firstPtStyle?.underline),
              font: impLineStyle?.font || fontName,
              sizePt: impLineStyle?.sizePt || sizePt,
            }
          : undefined
      );
      htmlParts.push(`<div class="impression-section" style="margin-top: 20px; margin-bottom: 16px; font-family: ${fontCss}; font-size: ${sizeCss};">${imp.html}</div>`);
      isFirst = false;
      continue;
    }

    // 6. Patient separator fallback
    if (trimmed.startsWith('BOLD::--- PATIENT') || trimmed.startsWith('--- PATIENT')) {
      const cleanTitle = trimmed.replace('BOLD::', '').trim();
      htmlParts.push(`<h2 style="margin-top: 24px; margin-bottom: 12px; font-size: ${sizeCss}; font-weight: bold; border-bottom: 2px solid #3b82f6; padding-bottom: 4px; color: #1d4ed8; font-family: ${fontCss};">${escapeHtml(cleanTitle)}</h2>`);
      isFirst = true;
      inImpressionSection = false;
      sectionStartIdx = idx + 1;
      const chrome = renderSectionChrome(sectionStartIdx);
      hasRenderedHeaderTable = chrome.renderedHeaderTable;
      hasRenderedGreeting = chrome.renderedGreeting;
      continue;
    }

    // 7. Report title (index 0, patient section start, or all-caps exam header)
    if (isReportTitle(trimmed, idx, findings) || (isFirst && idx <= sectionStartIdx + 1 && !trimmed.endsWith('.') && trimmed.length < 110 && !trimmed.includes(':'))) {
      const cleanTitle = trimmed
        .replace(/^BOLD::/i, '')
        .replace(/\s*clinical\s*(profile|history)\s*:?.*$/i, '')
        .trim();
      const tLineStyle = lookupLineStyle(styleProfile, cleanTitle);
      const tHex = colorHexNoHash(tLineStyle?.color || rc?.titleColor, '0f172a');
      const tFontName = (tLineStyle?.font || fontName).replace(/['"]/g, '').trim();
      const tFont = formatCssFont(tFontName);
      const tSize = tLineStyle?.sizePt ? `${tLineStyle.sizePt}pt` : sizeCss;
      const tAlign = tLineStyle?.align || 'center';
      const tBold = tLineStyle?.bold !== false;
      const tUnderline = tLineStyle?.underline !== false;
      const tItalic = Boolean(tLineStyle?.italic);
      const tStyle = `margin-bottom: 14px; font-size: ${tSize};${tBold ? ' font-weight: bold;' : ''}${tItalic ? ' font-style: italic;' : ''} text-align: ${tAlign};${tUnderline ? ' text-decoration: underline;' : ''} color: #${tHex}; font-family: ${tFont}; text-transform: uppercase;`;
      let tInner = `<font color="#${tHex}" face="${escapeHtml(tFontName)}">${escapeHtml(cleanTitle)}</font>`;
      if (tUnderline) tInner = `<u style="color: #${tHex}; font-family: ${tFont}; font-size: ${tSize}; text-decoration: underline;">${tInner}</u>`;
      if (tItalic) tInner = `<em style="color: #${tHex}; font-family: ${tFont}; font-size: ${tSize}; font-style: italic;">${tInner}</em>`;
      if (tBold) tInner = `<strong style="color: #${tHex}; font-family: ${tFont}; font-size: ${tSize}; font-weight: bold;">${tInner}</strong>`;
      htmlParts.push(`<h1 style="${tStyle}">${tInner}</h1>`);
      isFirst = false;
      continue;
    }

    // 8. Anatomical Subheadings (C.T. SCAN OF BRAIN, C.T. SCAN OF CHEST, etc.)
    if (/^(?:C\.?T\.?\s*SCAN\s+OF|CT\s+SCAN\s+OF|MRI\s+OF|ULTRASOUND\s+OF|USG\s+OF|X-?RAY\s+OF)\s+[A-Z\s\(\)\-\/\&]+$/i.test(trimmed)) {
      const hLineStyle = lookupLineStyle(styleProfile, trimmed);
      const hHex = colorHexNoHash(hLineStyle?.color || rc?.headingColor || rc?.titleColor, '0f172a');
      const hFontName = (hLineStyle?.font || fontName).replace(/['"]/g, '').trim();
      const hFont = formatCssFont(hFontName);
      const hSize = hLineStyle?.sizePt ? `${hLineStyle.sizePt}pt` : sizeCss;
      const hInner = `<strong style="color: #${hHex}; font-family: ${hFont}; font-size: ${hSize}; font-weight: bold;"><u style="color: #${hHex}; font-family: ${hFont}; font-size: ${hSize}; text-decoration: underline;"><font color="#${hHex}" face="${escapeHtml(hFontName)}">${escapeHtml(trimmed)}</font></u></strong>`;
      htmlParts.push(`<h2 style="margin-top: 20px; margin-bottom: 10px; font-size: ${hSize}; font-weight: bold; text-align: center; text-decoration: underline; color: #${hHex}; font-family: ${hFont};">${hInner}</h2>`);
      isFirst = false;
      continue;
    }

    // 9. Findings with BOLD:: / [STYLE:bold] (dictated modifications/abnormalities) or normal template findings
    const isBold = trimmed.startsWith('BOLD::') || styleTagInfo.bold;
    const content = trimmed.replace(/^BOLD::/i, '');
    const exactLineStyle = lookupLineStyle(styleProfile, content);
    const lineStyle = exactLineStyle || (inImpressionSection ? templateImpressionTextStyle : undefined);
    const isShortHeading = content.endsWith(':') && content.length < 70;
    const pHex = colorHexNoHash(
      exactLineStyle?.color ||
        (inImpressionSection
          ? (impTextColor || templateImpressionTextStyle?.color || rc?.bodyColor)
          : isShortHeading
            ? (rc?.headingColor || rc?.titleColor)
            : rc?.bodyColor),
      isBold ? '0f172a' : '334155'
    );
    const pFontName = (lineStyle?.font || fontName).replace(/['"]/g, '').trim();
    const pFont = formatCssFont(pFontName);
    const pSize = lineStyle?.sizePt ? `${lineStyle.sizePt}pt` : sizeCss;
    const pAlign = lineStyle?.align ? `text-align: ${lineStyle.align}; ` : '';
    const effectiveBold = isBold || Boolean(lineStyle?.bold);
    const effectiveUnderline = styleTagInfo.underline || Boolean(lineStyle?.underline);
    const effectiveItalic = styleTagInfo.italic !== undefined ? styleTagInfo.italic : Boolean(lineStyle?.italic);
    const pDeco = effectiveUnderline ? 'text-decoration: underline; ' : '';
    const pItalic = effectiveItalic ? 'font-style: italic; ' : '';
    const pWeight = effectiveBold ? 'font-weight: bold; ' : '';

    const parts = content.includes('###')
      ? content.split('###').map(p => p.trim()).filter(Boolean)
      : content.includes('\n')
      ? content.split(/\r?\n/).map(p => p.trim()).filter(Boolean)
      : [content];

    const formatLineRun = (p: string) => {
      const segs = p.split(/(\*\*[^*]+\*\*)/g).filter(Boolean);
      const rendered = segs.map(seg => {
        if (seg.startsWith('**') && seg.endsWith('**') && seg.length > 4) {
          return `<strong style="color: #${pHex}; font-family: ${pFont}; font-size: ${pSize}; font-weight: bold;"><font color="#${pHex}" face="${escapeHtml(pFontName)}">${escapeHtml(seg.slice(2, -2))}</font></strong>`;
        }
        return escapeHtml(seg);
      }).join('');
      let inner = rendered;
      if (effectiveUnderline) inner = `<u style="color: #${pHex}; font-family: ${pFont}; font-size: ${pSize}; text-decoration: underline;">${inner}</u>`;
      if (effectiveItalic) inner = `<em style="color: #${pHex}; font-family: ${pFont}; font-size: ${pSize}; font-style: italic;">${inner}</em>`;
      if (effectiveBold) inner = `<strong style="color: #${pHex}; font-family: ${pFont}; font-size: ${pSize}; font-weight: bold;">${inner}</strong>`;
      else if (styleProfile) inner = `<font color="#${pHex}" face="${escapeHtml(pFontName)}">${inner}</font>`;
      return inner;
    };

    const innerHtml = parts.map(formatLineRun).join('<br>');

    htmlParts.push(`<p style="margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal; ${pAlign}${pWeight}${pDeco}${pItalic}color: #${pHex}; font-family: ${pFont}; font-size: ${pSize};">${innerHtml}</p>`);
    isFirst = false;
  }

  // Append embedded signature image + visual footer lines (e.g. doctor name/credentials, RADIOLOGIST, disclaimer)
  // if template has them and findings omitted them (deduplicating any lines already emitted).
  if (styleProfile?.footerLines && styleProfile.footerLines.length > 0) {
    for (const fl of styleProfile.footerLines) {
      const flKey = normStyleLookupKey(fl);
      if (renderedFooterKeys.has(flKey)) continue;
      if (hasExplicitDoctorOverride) {
        if (
          isPlaceholderRadiologistText(fl) ||
          DOC_REG_NO_RE.test(fl.trim()) ||
          (styleProfile.radiologistName && isSameRadiologistNameLocal(styleProfile.radiologistName, fl))
        ) {
          continue;
        }
      }
      const isDocLine = isRadiologistFooterLine(fl) && !DOC_REG_NO_RE.test(fl.trim());
      const marginTop = hasRenderedSignatureHtml && isDocLine ? 2 : (hasRenderedFooterLine ? 2 : 12);
      htmlParts.push(wrapWithSignatureIfReady(renderFooterLineHtml(fl, marginTop), isDocLine));
      renderedFooterKeys.add(flKey);
      hasRenderedFooterLine = true;
    }
  }
  if (styleProfile?.signatureHtml && !hasRenderedSignatureHtml && !hasExplicitDoctorOverride) {
    htmlParts.push(
      `<div class="docx-signature-block" style="margin-top: 12pt; page-break-inside: avoid; break-inside: avoid;">${styleProfile.signatureHtml}</div>`
    );
    hasRenderedSignatureHtml = true;
  }
  if (styleProfile?.hasXmlFooter && styleProfile.footerHtml) {
    htmlParts.push(`<div class="docx-template-footer" style="margin-top: 16pt; font-family: ${fontCss}; font-size: ${sizeCss};">${styleProfile.footerHtml}</div>`);
  }

  const EMPTY_ROW_HTML = `<p style="font-family: ${fontCss}; font-size: ${sizeCss}; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal;"><br></p>`;
  return htmlParts.join(`\n${EMPTY_ROW_HTML}\n`);
}

export function escapeRtf(text: string): string {
  if (!text) return '';
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const code = text.charCodeAt(i);
    if (c === '\\') {
      out += '\\\\';
    } else if (c === '{') {
      out += '\\{';
    } else if (c === '}') {
      out += '\\}';
    } else if (c === '\n' || c === '\r') {
      out += ' ';
    } else if (code < 128) {
      out += c;
    } else {
      out += `\\u${code}?`;
    }
  }
  return out;
}

/**
 * Generates a clean RTF 1.5 document preserving template colors (\cf), font, margins,
 * and header/footer bands when `styleProfile` (or inline CSS colors) are present.
 */
export function generateRtfDocument(
  htmlOrText: string,
  title = 'Radiology Report',
  styleProfile?: DocxStyleProfile
): string {
  const cleanTitle = (title || 'Radiology Report')
    .replace(/^BOLD::/i, '')
    .replace(/\s*clinical\s*(profile|history)\s*:?.*$/i, '')
    .trim();

  const defaultFont = (styleProfile?.defaultFont || 'Times New Roman').replace(/[;{}]/g, '');
  const defaultFs = Math.round((styleProfile?.defaultSizePt || 12) * 2);
  const m = styleProfile?.marginsPt;
  const margl = m ? Math.round(m.left * 20) : 1440;
  const margr = m ? Math.round(m.right * 20) : 1440;
  const margt = m ? Math.round(m.top * 20) : 1440;
  const margb = m ? Math.round(m.bottom * 20) : 1440;

  // Dynamic RTF color table (index 1-based; 0 is auto)
  const colorList: string[] = ['000000', 'FF0000', '0000FF', '1E40AF', '0F172A'];
  const colorIndexMap = new Map<string, number>();
  colorList.forEach((hex, idx) => colorIndexMap.set(hex, idx + 1));

  const getColorIdx = (rawCssColor?: string): number | undefined => {
    const hex = parseCssColorToHex(rawCssColor) || (rawCssColor && /^[0-9a-f]{6}$/i.test(rawCssColor.replace(/^#/, '')) ? rawCssColor.replace(/^#/, '').toUpperCase() : undefined);
    if (!hex) return undefined;
    const existing = colorIndexMap.get(hex);
    if (existing !== undefined) return existing;
    const nextIdx = colorList.length + 1;
    colorList.push(hex);
    colorIndexMap.set(hex, nextIdx);
    return nextIdx;
  };

  // Seed role colors into color table upfront
  if (styleProfile?.roleColors) {
    Object.values(styleProfile.roleColors).forEach(c => {
      if (c) getColorIdx(c);
    });
  }

  const cfPrefix = (hexOrCss?: string): string => {
    const idx = getColorIdx(hexOrCss);
    return idx ? `\\cf${idx} ` : '';
  };
  const resetCf = '\\cf1 ';

  const paragraphs: string[] = [];

  if (typeof document !== 'undefined') {
    const tempDiv = document.createElement('div');
    tempDiv.innerHTML = htmlOrText;

    const processInlineRuns = (node: Node, inheritedColor?: string): string => {
      if (node.nodeType === Node.TEXT_NODE) {
        const parsed = stripStyleTags(node.textContent || '');
        let txt = escapeRtf(parsed.text);
        if (parsed.underline) txt = `\\ul ${txt}\\ul0 `;
        if (parsed.bold) txt = `\\b ${txt}\\b0 `;
        if (parsed.italic === true) txt = `\\i ${txt}\\i0 `;
        return txt;
      }
      if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as HTMLElement;
        const tag = el.tagName.toUpperCase();
        const sm = getInlineStyleMap(el);
        const rawColor = sm['color'] || (tag === 'FONT' ? el.getAttribute('color') || undefined : undefined);
        const ownColor = rawColor || inheritedColor;
        const hasOwnColor = Boolean(rawColor && rawColor !== inheritedColor);
        let inner = '';
        for (let i = 0; i < el.childNodes.length; i++) {
          inner += processInlineRuns(el.childNodes[i], ownColor);
        }
        const colorStart = hasOwnColor ? cfPrefix(ownColor) : '';
        const colorEnd = hasOwnColor ? (inheritedColor ? cfPrefix(inheritedColor) : resetCf) : '';
        const cssBold = /^(?:bold|[6-9]00)$/i.test(sm['font-weight'] || '');
        const cssItalic = /^(?:italic|oblique)$/i.test(sm['font-style'] || '');
        const cssUnderline = /underline/i.test(sm['text-decoration'] || '');

        let result = inner;
        if (tag === 'U' || cssUnderline) result = `\\ul ${result.trim()}\\ul0 `;
        if (tag === 'EM' || tag === 'I' || cssItalic) result = `\\i ${result.trim()}\\i0 `;
        if (tag === 'STRONG' || tag === 'B' || cssBold) result = `\\b ${result.trim()}\\b0 `;
        if (colorStart) return `${colorStart}${result}${colorEnd}`;
        return result;
      }
      return '';
    };

    let seenH1 = false;
    let seenGreeting = false;
    let seenHeaderTable = false;

    const processBlock = (node: Node) => {
      if (node.nodeType === Node.ELEMENT_NODE) {
        const el = node as HTMLElement;
        const tag = el.tagName.toUpperCase();
        const sm = getInlineStyleMap(el);

        if (tag === 'H1') {
          seenH1 = true;
          const text = stripLiteralStyleTags(el.innerText || el.textContent || '')
            .replace(/^BOLD::/i, '')
            .replace(/\s*clinical\s*(profile|history)\s*:?.*$/i, '')
            .trim();
          const c = sm['color'] || styleProfile?.roleColors.titleColor;
          paragraphs.push(`\\pard\\qc\\sa180\\sb60${cfPrefix(c)}\\b\\ul\\fs${defaultFs} ${escapeRtf(text)}\\ul0\\b0${resetCf}\\par`);
          return;
        }

        if (tag === 'H2' || tag === 'H3') {
          const text = stripLiteralStyleTags(el.innerText || el.textContent || '').trim();
          if (isPatientHeaderLine(text)) {
            seenGreeting = false;
            seenHeaderTable = false;
          }
          const c = sm['color'] || styleProfile?.roleColors.headingColor;
          paragraphs.push(`\\pard\\sa60\\sb140\\sl276\\slmult1${cfPrefix(c)}\\b\\fs${defaultFs} ${escapeRtf(text)}\\b0${resetCf}\\par`);
          return;
        }

        if (el.classList.contains('clinical-profile')) {
          const parsed = stripStyleTags(el.innerText || el.textContent || '');
          const text = parsed.text.trim();
          const c = sm['color'] || styleProfile?.roleColors.bodyColor;
          const hasBold = parsed.bold || Boolean(el.querySelector('strong, b'));
          const hasUl = parsed.underline || Boolean(el.querySelector('u'));
          const hasEm = parsed.italic === true || Boolean(el.querySelector('em, i'));
          paragraphs.push(`\\pard\\sa40\\sb0\\sl240\\slmult1${cfPrefix(c)}${hasBold ? '\\b' : ''}${hasUl ? '\\ul' : ''}${hasEm ? '\\i' : ''}\\fs${defaultFs} ${escapeRtf(text)}${hasEm ? '\\i0' : ''}${hasUl ? '\\ul0' : ''}${hasBold ? '\\b0' : ''}${resetCf}\\par`);
          return;
        }

        if (tag === 'UL' || tag === 'OL') {
          const isOrdered = tag === 'OL';
          const lis = el.querySelectorAll(':scope > li');
          lis.forEach((li, liIdx) => {
            const liStyle = getInlineStyleMap(li);
            const liColor = liStyle['color'] || sm['color'];
            let liRuns = '';
            for (let i = 0; i < li.childNodes.length; i++) {
              liRuns += processInlineRuns(li.childNodes[i], liColor);
            }
            const cleanLi = liRuns.replace(/^(?:•|&bull;|&#8226;|[-*]|\s)+/, '').trim();
            if (cleanLi) {
              const marker = isOrdered ? `${liIdx + 1}. ` : '\\bullet   ';
              const liHasBold = Boolean(li.querySelector('strong, b')) || /font-weight\s*:\s*(?:bold|[6-9]00)/i.test(li.getAttribute('style') || '');
              paragraphs.push(`\\pard\\fi-360\\li720\\sa20\\sl240\\slmult1\\f0\\fs${defaultFs}${cfPrefix(liColor)}${liHasBold ? '\\b' : ''}${marker}${cleanLi}${liHasBold ? '\\b0' : ''}${resetCf}\\par`);
            }
          });
          return;
        }

        if (el.classList.contains('impression-section')) {
          const children = Array.from(el.childNodes);
          const hasHeadingChild = children.some((c) => {
            if (c.nodeType !== Node.ELEMENT_NODE) return false;
            const cel = c as HTMLElement;
            return /^(?:FINAL\s+)?IMPRESSION\b|^OPINION:?$/i.test((cel.textContent || '').trim());
          });
          if (!hasHeadingChild) {
            const hColor = styleProfile?.roleColors.impressionHeaderColor;
            paragraphs.push(`\\pard\\sa80\\sb160\\f0${cfPrefix(hColor)}\\b\\ul\\fs${defaultFs} IMPRESSION:\\ul0\\b0${resetCf}\\par`);
          }
          for (let i = 0; i < children.length; i++) {
            processBlock(children[i]);
          }
          return;
        }

        if (tag === 'TABLE') {
          const tblRowsData = parseHtmlTableRows(el.outerHTML);
          if (isPatientHeaderTableRows(tblRowsData)) {
            if (seenHeaderTable) return;
            seenHeaderTable = true;
          }
          const rows = el.querySelectorAll('tr');
          if (rows.length > 0) {
            let maxCols = 1;
            rows.forEach(r => {
              const cellCount = r.querySelectorAll('th, td').length;
              if (cellCount > maxCols) maxCols = cellCount;
            });

            const totalTwips = 9360;
            const colTwips = Math.floor(totalTwips / maxCols);
            const tblBdrHex =
              parseCssColorToHex(el.getAttribute('bordercolor') || undefined) ||
              parseCssColorToHex(sm['border-color']) ||
              extractColorFromBorderCss(sm['border']);

            rows.forEach(r => {
              const cells = r.querySelectorAll('th, td');
              if (cells.length === 0) return;

              let rowDef = `\\trowd\\trgaph108\\trleft0`;
              let currentRight = 0;
              cells.forEach(c => {
                currentRight += colTwips;
                const cSm = getInlineStyleMap(c);
                const cBdrHex =
                  parseCssColorToHex(c.getAttribute('bordercolor') || undefined) ||
                  parseCssColorToHex(cSm['border-color']) ||
                  extractColorFromBorderCss(cSm['border']) ||
                  tblBdrHex;
                const bColorIdx = cBdrHex ? getColorIdx(cBdrHex) : undefined;
                const brdColorCmd = bColorIdx ? `\\brdrcf${bColorIdx}` : '';
                rowDef += `\\clbrdrt\\brdrs\\brdrw10${brdColorCmd}\\clbrdrl\\brdrs\\brdrw10${brdColorCmd}\\clbrdrb\\brdrs\\brdrw10${brdColorCmd}\\clbrdrr\\brdrs\\brdrw10${brdColorCmd}\\cellx${currentRight}`;
              });
              paragraphs.push(rowDef);

              let rowCells = '';
              cells.forEach(c => {
                const isHeader = c.tagName.toUpperCase() === 'TH';
                const cSm = getInlineStyleMap(c);
                let cellRuns = '';
                for (let i = 0; i < c.childNodes.length; i++) {
                  cellRuns += processInlineRuns(c.childNodes[i], cSm['color']);
                }
                const content = cellRuns.trim();
                const formatted = isHeader ? `\\b ${content}\\b0 ` : content;
                rowCells += `\\pard\\intbl\\sl240\\slmult1\\fs${defaultFs}${cfPrefix(cSm['color'])} ${formatted || ' '}${resetCf}\\cell `;
              });
              rowCells += `\\row`;
              paragraphs.push(rowCells);
            });
          }
          return;
        }

        if (tag === 'P') {
          const rawText = stripLiteralStyleTags(el.innerText || el.textContent || '').replace(/[\u200B\u00A0]/g, '').trim();
          if (isPatientHeaderLine(rawText)) {
            seenGreeting = false;
            seenHeaderTable = false;
          }
          if (isGreetingLine(rawText)) {
            if (seenGreeting) return;
            seenGreeting = true;
          }
          const pStyle = el.getAttribute('style') || '';
          const alignCmd = /text-align\s*:\s*center/i.test(pStyle)
            ? '\\qc'
            : /text-align\s*:\s*right/i.test(pStyle)
              ? '\\qr'
              : /text-align\s*:\s*justify/i.test(pStyle)
                ? '\\qj'
                : '';
          if (!rawText) {
            paragraphs.push(`\\pard\\sa0\\sb0\\sl240\\slmult1\\fs${defaultFs}\\par`);
          } else {
            const pColor = sm['color'];
            let pRuns = '';
            for (let i = 0; i < el.childNodes.length; i++) {
              pRuns += processInlineRuns(el.childNodes[i], pColor);
            }
            if (pRuns.trim()) {
              paragraphs.push(`\\pard${alignCmd}\\sa0\\sb0\\sl240\\slmult1\\fs${defaultFs}${cfPrefix(pColor)} ${pRuns.trim()}${resetCf}\\par`);
            }
          }
          return;
        }

        for (let i = 0; i < el.childNodes.length; i++) {
          processBlock(el.childNodes[i]);
        }
      } else if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) {
        const parsed = stripStyleTags(node.textContent.trim());
        paragraphs.push(`\\pard\\sa0\\sb0\\sl240\\slmult1\\fs${defaultFs} ${parsed.bold ? '\\b ' : ''}${escapeRtf(parsed.text)}${parsed.bold ? '\\b0 ' : ''}\\par`);
      }
    };

    for (let i = 0; i < tempDiv.childNodes.length; i++) {
      processBlock(tempDiv.childNodes[i]);
    }

    if (!seenH1 && paragraphs.length === 0 && cleanTitle) {
      paragraphs.unshift(`\\pard\\qc\\sa180\\sb60\\b\\ul\\fs${defaultFs} ${escapeRtf(cleanTitle)}\\ul0\\b0\\par`);
    }
  } else {
    // Non-DOM fallback: strip [STYLE:...], deduplicate greetings & mid-body header tables
    const cleanedHtml = stripLiteralStyleTags(htmlOrText).replace(/<table\b[\s\S]*?<\/table>/gi, (tblHtml) => {
      const rows = parseHtmlTableRows(tblHtml);
      if (isPatientHeaderTableRows(rows)) {
        return `\n${rows.map(r => r.join(' | ')).join('\n')}\n`;
      }
      return `\n${rows.map(r => r.join('\t')).join('\n')}\n`;
    });
    const rawLines = cleanedHtml.replace(/<[^>]+>/g, '\n').split('\n').map(l => l.trim()).filter(Boolean);
    let inImp = false;
    let seenGreetingFb = false;
    let seenHeaderRowFb = false;
    for (let idx = 0; idx < rawLines.length; idx++) {
      const st = stripStyleTags(rawLines[idx]);
      const line = st.text.trim();
      if (!line) continue;
      if (isPatientHeaderLine(line)) {
        seenGreetingFb = false;
        seenHeaderRowFb = false;
        inImp = false;
        paragraphs.push(`\\pard\\sa60\\sb140\\sl276\\slmult1\\b\\fs${defaultFs} ${escapeRtf(line)}\\b0\\par`);
      } else if (isGreetingLine(line)) {
        if (seenGreetingFb) continue;
        seenGreetingFb = true;
        paragraphs.push(`\\pard\\sa80\\sb0${cfPrefix(styleProfile?.roleColors.greetingColor)}\\b\\fs${defaultFs} ${escapeRtf(line)}\\b0${resetCf}\\par`);
      } else if (line.includes('|') && isPatientHeaderTableRows([parseTableRow(line)])) {
        if (seenHeaderRowFb) continue;
        // Collect consecutive header rows belonging to the same top table
        const hdrBlock: string[] = [line];
        while (idx + 1 < rawLines.length && rawLines[idx + 1].includes('|')) {
          const nextRow = rawLines[idx + 1].trim();
          if (isPatientHeaderTableRows([parseTableRow(nextRow)]) || /\b(?:REF\.?\s*BY|DATE|ID[\s\-]*NO|AGE|SEX)\b/i.test(nextRow)) {
            hdrBlock.push(nextRow);
            idx++;
          } else {
            break;
          }
        }
        seenHeaderRowFb = true;
        hdrBlock.forEach(hr => {
          paragraphs.push(`\\pard\\sa20\\sb0${cfPrefix(styleProfile?.roleColors.greetingColor)}\\b\\fs${defaultFs} ${escapeRtf(hr)}\\b0${resetCf}\\par`);
        });
      } else if (idx === 0 || isReportTitle(line, idx, rawLines)) {
        const cleanH1 = line.replace(/\s*clinical\s*(profile|history)\s*:?.*$/i, '').trim();
        paragraphs.push(`\\pard\\qc\\sa180\\sb60${cfPrefix(styleProfile?.roleColors.titleColor)}\\b\\ul\\fs${defaultFs} ${escapeRtf(cleanH1)}\\ul0\\b0${resetCf}\\par`);
      } else if (/^\*?\s*clinical\s*(profile|history):/i.test(line)) {
        const cleanProf = cleanClinicalProfileText(line);
        paragraphs.push(`\\pard\\sa40\\sb0\\sl240\\slmult1${st.bold ? '\\b' : ''}${st.underline ? '\\ul' : ''}${st.italic === false ? '' : '\\i'}\\fs${defaultFs} ${escapeRtf(cleanProf)}${st.italic === false ? '' : '\\i0'}${st.underline ? '\\ul0' : ''}${st.bold ? '\\b0' : ''}\\par`);
      } else if (line.toUpperCase() === 'IMPRESSION:' || line.toUpperCase().startsWith('IMPRESSION:')) {
        inImp = true;
        paragraphs.push(`\\pard\\sa80\\sb160${cfPrefix(styleProfile?.roleColors.impressionHeaderColor)}\\b\\ul\\fs${defaultFs} IMPRESSION:\\ul0\\b0${resetCf}\\par`);
      } else if (inImp && !isRadiologistFooterLine(line)) {
        paragraphs.push(`\\pard\\sa40\\sb0\\sl240\\slmult1${cfPrefix(styleProfile?.roleColors.impressionTextColor)}\\b\\fs${defaultFs} ${escapeRtf(line)}\\b0${resetCf}\\par`);
      } else {
        paragraphs.push(`\\pard\\sa0\\sb0\\sl240\\slmult1${cfPrefix(styleProfile?.roleColors.bodyColor)}${st.bold ? '\\b' : ''}\\fs${defaultFs} ${escapeRtf(line)}${st.bold ? '\\b0' : ''}${resetCf}\\par`);
      }
    }
  }

  const rtfColorEntries = colorList
    .map(hex => {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      return `\\red${r}\\green${g}\\blue${b};`;
    })
    .join('');

  const stripHtmlText = (h?: string) => (h || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const rtfHeaderText = stripHtmlText(styleProfile?.headerHtml);
  const rtfFooterText = stripHtmlText(styleProfile?.footerHtml) || (styleProfile?.footerLines?.join(' ') || '');
  const rtfHeaderBlock = rtfHeaderText
    ? `{\\header \\pard\\qc\\fs${Math.max(16, defaultFs - 4)} ${escapeRtf(rtfHeaderText)}\\par}\n`
    : '';
  const rtfFooterBlock = rtfFooterText
    ? `{\\footer \\pard\\qc\\fs${Math.max(16, defaultFs - 4)} ${escapeRtf(rtfFooterText)}\\par}\n`
    : '';

  const rtfBody = paragraphs.join('\n');

  return `{\\rtf1\\ansi\\ansicpg1252\\deff0\\nouicompat\\deflang1033
{\\fonttbl{\\f0\\fswiss\\fcharset0 ${defaultFont};}{\\f1\\froman\\fcharset0 Times New Roman;}{\\f2\\fnil\\fcharset2 Symbol;}}
{\\colortbl ;${rtfColorEntries}}
\\viewkind4\\uc1
\\paperw12240\\paperh15840\\margl${margl}\\margr${margr}\\margt${margt}\\margb${margb}
${rtfHeaderBlock}${rtfFooterBlock}\\f0\\fs${defaultFs}\\lang1033
${rtfBody}
}`;
}

/**
 * Generates a full Microsoft Word-compatible HTML (.doc) document.
 * When `styleProfile` is present, omits generic green/blue callout boxes and preserves exact font/margins.
 */
export function generateWordHtmlDoc(
  bodyHtml: string,
  title = 'Radiology Report',
  styleProfile?: DocxStyleProfile
): string {
  const cleanTitle = stripLiteralStyleTags(title || 'Radiology Report')
    .replace(/^BOLD::/i, '')
    .replace(/\s*clinical\s*(profile|history)\s*:?.*$/i, '')
    .trim();

  // Strip literal [STYLE:...] tags and deduplicate greetings / mid-body header tables cleanly
  let safeBodyHtml = stripLiteralStyleTags(bodyHtml || '');
  if (typeof document !== 'undefined') {
    const tmp = document.createElement('div');
    tmp.innerHTML = safeBodyHtml;
    let seenGreeting = false;
    let seenHeaderTable = false;
    Array.from(tmp.children).forEach(el => {
      const tag = el.tagName.toLowerCase();
      const txt = (el.textContent || '').replace(/[\u00a0\u200b]+/g, ' ').trim();
      if (isPatientHeaderLine(txt)) {
        seenGreeting = false;
        seenHeaderTable = false;
        return;
      }
      if (tag === 'p' && isGreetingLine(txt)) {
        if (seenGreeting) {
          el.remove();
          return;
        }
        seenGreeting = true;
      } else if (tag === 'table' || el.classList.contains('docx-header-table')) {
        const tbl = tag === 'table' ? el : el.querySelector('table');
        if (tbl && isPatientHeaderTableRows(parseHtmlTableRows(tbl.outerHTML))) {
          if (seenHeaderTable) {
            el.remove();
            return;
          }
          seenHeaderTable = true;
          enhanceTableNodeForWord(tbl, true);
        }
      }
    });
    safeBodyHtml = tmp.innerHTML;
  } else {
    let seenG = false;
    safeBodyHtml = safeBodyHtml.replace(/<p\b[^>]*>([\s\S]*?)<\/p>/gi, (full, inner) => {
      const plain = inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (isGreetingLine(plain)) {
        if (seenG) return '';
        seenG = true;
      }
      return full;
    });
    let seenH = false;
    safeBodyHtml = safeBodyHtml.replace(/<table\b[\s\S]*?<\/table>/gi, (tblHtml) => {
      if (isPatientHeaderTableRows(parseHtmlTableRows(tblHtml))) {
        if (seenH) return '';
        seenH = true;
        return enhanceHeaderTableForWord(tblHtml);
      }
      return tblHtml;
    });
  }

  const fontFamily = (styleProfile?.defaultFont || 'Times New Roman').replace(/['"]/g, '');
  const fontSizePt = styleProfile?.defaultSizePt || 12;
  const m = styleProfile?.marginsPt;
  const pageMargin = m ? `${m.top}pt ${m.right}pt ${m.bottom}pt ${m.left}pt` : '1.0in';
  const bodyColor = styleProfile?.roleColors.bodyColor ? `#${styleProfile.roleColors.bodyColor}` : '#111827';
  const titleColor = styleProfile?.roleColors.titleColor ? `#${styleProfile.roleColors.titleColor}` : undefined;
  const profileCss = styleProfile
    ? `.clinical-profile { font-style: italic; }`
    : `.clinical-profile { background-color: #f8fafc; padding: 6pt 10pt; border-left: 3pt solid #0284c7; font-style: italic; }`;
  const impressionCss = styleProfile
    ? `.impression-section { margin-top: 12pt; }`
    : `.impression-section { margin-top: 14pt; padding: 8pt 10pt; background-color: #f0fdf4; border: 1pt solid #bbf7d0; }`;
  const tableCss = styleProfile
    ? `table { width: 100%; border-collapse: collapse; margin: 12pt 0; }
  th, td { padding: 4pt 6pt; text-align: left; vertical-align: top; }`
    : `table { width: 100%; border-collapse: collapse; margin: 12pt 0; border: 1pt solid #cbd5e1; }
  th, td { border: 1pt solid #cbd5e1; padding: 6pt 8pt; text-align: left; }
  th { background-color: #f1f5f9; font-weight: bold; }`;

  return `<!DOCTYPE html>
<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'>
<head>
<meta charset='utf-8'>
<title>${escapeHtml(cleanTitle)}</title>
<!--[if gte mso 9]>
<xml>
<w:WordDocument>
<w:View>Print</w:View>
<w:Zoom>100</w:Zoom>
<w:DoNotOptimizeForBrowser/>
</w:WordDocument>
</xml>
<![endif]-->
<style>
  @page {
    size: 8.5in 11.0in;
    margin: ${pageMargin};
  }
  body {
    font-family: '${fontFamily}', serif;
    font-size: ${fontSizePt}pt;
    line-height: normal;
    color: ${bodyColor};
  }
  h1 { font-size: ${fontSizePt}pt; font-weight: bold; text-align: center; margin-bottom: 12pt; text-decoration: underline;${titleColor ? ` color: ${titleColor};` : ''} }
  h2 { font-size: ${fontSizePt}pt; font-weight: bold; margin-top: 14pt; margin-bottom: 6pt;${styleProfile ? '' : ' color: #1e40af; border-bottom: 1pt solid #cbd5e1;'} }
  h3 { font-size: ${fontSizePt}pt; font-weight: bold; margin-top: 12pt; margin-bottom: 4pt; }
  p { margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal; mso-para-margin: 0; }
  strong { font-weight: bold; }
  ${profileCss}
  ${impressionCss}
  ul { margin-top: 4pt; margin-bottom: 8pt; padding-left: 18pt; }
  li { margin-bottom: 4pt; }
  ${tableCss}
</style>
</head>
<body>
${safeBodyHtml}
</body>
</html>`;
}

/**
 * Triggers download of a string or blob as a file.
 * Handles Android mobile browsers, Android APK WebViews, and desktop browsers safely.
 */
export function downloadFile(content: string | Blob, fileName: string, mimeType: string) {
  const blob = typeof content === 'string' ? new Blob([content], { type: mimeType }) : content;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();

  setTimeout(() => {
    try {
      if (document.body.contains(a)) {
        document.body.removeChild(a);
      }
      window.URL.revokeObjectURL(url);
    } catch {
      // Ignore cleanup error
    }
  }, 60000);
}

/**
 * Helper to download a docx blob cleanly
 */
export function downloadDocxBlob(blob: Blob, filename: string): void {
  downloadFile(blob, filename, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
}

/**
 * Tokenizes markdown inline styles (**bold**, *italics*) into docx TextRuns
 */
function parseMarkdownRuns(text: string): TextRun[] {
  const runs: TextRun[] = [];
  const parts = text.split(/(\*\*.*?\*\*|\*.*?\*)/g);
  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith('**') && part.endsWith('**') && part.length >= 4) {
      runs.push(
        new TextRun({
          text: part.slice(2, -2),
          bold: true,
          font: 'Times New Roman',
          size: 24,
          color: '0F172A',
        })
      );
    } else if (part.startsWith('*') && part.endsWith('*') && part.length >= 2) {
      runs.push(
        new TextRun({
          text: part.slice(1, -1),
          italics: true,
          font: 'Times New Roman',
          size: 24,
          color: '334155',
        })
      );
    } else {
      runs.push(
        new TextRun({
          text: part,
          font: 'Times New Roman',
          size: 24,
          color: '334155',
        })
      );
    }
  }
  return runs.length > 0 ? runs : [new TextRun({ text, font: 'Times New Roman', size: 24 })];
}

/**
 * Generates an authentic binary Microsoft Word (.docx) file from Markdown text.
 */
export async function generateDocxFromMarkdown(markdown: string, title = 'Expert Notes'): Promise<Blob> {
  const lines = markdown.split('\n');
  const paragraphs: (Paragraph | Table)[] = [];

  const cleanTitle = (title || 'Expert Notes')
    .replace(/^BOLD::/i, '')
    .replace(/\s*clinical\s*(profile|history)\s*:?.*$/i, '')
    .trim();

  if (cleanTitle) {
    paragraphs.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        alignment: AlignmentType.CENTER,
        spacing: { before: 200, after: 160 },
        children: [
          new TextRun({
            text: cleanTitle,
            bold: true,
            size: 24,
            font: 'Times New Roman',
            color: '0F172A',
          }),
        ],
      })
    );
  }

  for (let idx = 0; idx < lines.length; idx++) {
    const trimmed = lines[idx].trim();
    if (!trimmed) continue;

    // Handle Markdown Table Rows
    if (isTableRowFinding(trimmed)) {
      const tableLines: string[] = [trimmed];
      while (idx + 1 < lines.length && isTableRowFinding(lines[idx + 1])) {
        idx++;
        tableLines.push(lines[idx].trim());
      }

      const tableRows: TableRow[] = [];
      tableLines.forEach((tLine, rIdx) => {
        const cells = parseTableRow(tLine);
        const isHeader = rIdx === 0;
        const tableCells = cells.map(c => {
          const isBold = c.startsWith('BOLD::');
          const clean = c.replace(/^BOLD::/, '');
          return new TableCell({
            children: [
              new Paragraph({
                spacing: { before: 80, after: 80 },
                children: [
                  new TextRun({
                    text: clean,
                    bold: isHeader || isBold,
                    font: 'Times New Roman',
                    size: 24,
                    color: isHeader ? '0F172A' : '334155',
                  }),
                ],
              }),
            ],
            shading: isHeader ? { fill: 'F1F5F9' } : undefined,
          });
        });
        tableRows.push(new TableRow({ children: tableCells }));
      });

      if (tableRows.length > 0) {
        paragraphs.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: tableRows,
          })
        );
      }
      continue;
    }

    if (trimmed.startsWith('# ')) {
      paragraphs.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_1,
          spacing: { before: 240, after: 120 },
          children: parseMarkdownRuns(trimmed.slice(2)),
        })
      );
    } else if (trimmed.startsWith('## ')) {
      paragraphs.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 200, after: 100 },
          children: parseMarkdownRuns(trimmed.slice(3)),
        })
      );
    } else if (trimmed.startsWith('### ')) {
      paragraphs.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_3,
          spacing: { before: 160, after: 80 },
          children: parseMarkdownRuns(trimmed.slice(4)),
        })
      );
    } else if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      paragraphs.push(
        new Paragraph({
          bullet: { level: 0 },
          spacing: { after: 20, line: 240 },
          children: parseMarkdownRuns(trimmed.slice(2)),
        })
      );
    } else {
      paragraphs.push(
        new Paragraph({
          spacing: { after: 120, before: 0, line: 240 },
          children: parseMarkdownRuns(trimmed),
        })
      );
    }
  }

  const documentDoc = new Document({
    styles: DOCX_TIMES_12PT_STYLES,
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: 1440,
              right: 1440,
              bottom: 1440,
              left: 1440,
            },
          },
        },
        children: paragraphs,
      },
    ],
  });

  return await Packer.toBlob(documentDoc);
}

const DOCX_LIST_NUMBERING_CONFIG = [
  {
    reference: 'raddoc-bullet-list',
    levels: [0, 1, 2, 3].map((level) => ({
      level,
      format: LevelFormat.BULLET,
      text: level === 0 ? '\u2022' : level === 1 ? 'o' : '\u25AA',
      alignment: AlignmentType.LEFT,
      style: {
        paragraph: {
          indent: { left: 400 + level * 360, hanging: 200 },
        },
        run: {
          font: 'Times New Roman',
          size: 24,
          color: '0F172A',
        },
      },
    })),
  },
  {
    reference: 'raddoc-bullet-list-bold',
    levels: [0, 1, 2, 3].map((level) => ({
      level,
      format: LevelFormat.BULLET,
      text: level === 0 ? '\u2022' : level === 1 ? 'o' : '\u25AA',
      alignment: AlignmentType.LEFT,
      style: {
        paragraph: {
          indent: { left: 400 + level * 360, hanging: 200 },
        },
        run: {
          font: 'Times New Roman',
          size: 24,
          bold: true,
          color: '0F172A',
        },
      },
    })),
  },
  {
    reference: 'raddoc-ordered-list',
    levels: [0, 1, 2, 3].map((level) => ({
      level,
      format: LevelFormat.DECIMAL,
      text: `%${level + 1}.`,
      alignment: AlignmentType.LEFT,
      style: {
        paragraph: {
          indent: { left: 400 + level * 360, hanging: 240 },
        },
        run: {
          font: 'Times New Roman',
          size: 24,
          color: '0F172A',
        },
      },
    })),
  },
];

interface InlineRunStyle {
  bold?: boolean;
  italics?: boolean;
  underline?: boolean;
  strike?: boolean;
  superScript?: boolean;
  subScript?: boolean;
  color?: string;
  font?: string;
  size?: number;
  textTransform?: 'uppercase' | 'lowercase' | 'capitalize' | 'none';
}

const CSS_NAMED_COLORS: Record<string, string> = {
  black: '000000',
  white: 'FFFFFF',
  red: 'FF0000',
  green: '008000',
  blue: '0000FF',
  navy: '000080',
  gray: '808080',
  grey: '808080',
  silver: 'C0C0C0',
  maroon: '800000',
  purple: '800080',
  teal: '008080',
  orange: 'FFA500',
};

function getInlineStyleMap(el: Element): Record<string, string> {
  const map: Record<string, string> = {};
  const raw = el.getAttribute('style');
  if (!raw) return map;
  const declarations = raw.split(';');
  for (const decl of declarations) {
    const colonIdx = decl.indexOf(':');
    if (colonIdx <= 0) continue;
    const prop = decl.slice(0, colonIdx).trim().toLowerCase();
    const val = decl.slice(colonIdx + 1).replace(/!important/gi, '').trim();
    if (prop && val) {
      map[prop] = val;
    }
  }
  return map;
}

function parseCssColorToHex(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const val = raw.trim().toLowerCase();
  if (!val || val === 'transparent' || val === 'inherit' || val === 'initial' || val === 'unset') {
    return undefined;
  }
  if (CSS_NAMED_COLORS[val]) return CSS_NAMED_COLORS[val];

  const hex3 = val.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
  if (hex3) {
    return `${hex3[1]}${hex3[1]}${hex3[2]}${hex3[2]}${hex3[3]}${hex3[3]}`.toUpperCase();
  }
  const hex6 = val.match(/^#([0-9a-f]{6})$/i);
  if (hex6) {
    return hex6[1].toUpperCase();
  }
  const rgb = val.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
  if (rgb) {
    if (rgb[4] !== undefined && parseFloat(rgb[4]) <= 0) return undefined;
    const toHex = (n: string) => Math.max(0, Math.min(255, parseInt(n, 10))).toString(16).padStart(2, '0');
    return `${toHex(rgb[1])}${toHex(rgb[2])}${toHex(rgb[3])}`.toUpperCase();
  }
  return undefined;
}

function parseCssLengthToTwips(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const val = raw.trim().toLowerCase();
  if (val === '0') return 0;
  const m = val.match(/^(-?[\d.]+)\s*(px|pt|em|rem|in|cm|mm)?$/i);
  if (!m) return undefined;
  const num = parseFloat(m[1]);
  if (isNaN(num)) return undefined;
  const unit = (m[2] || 'px').toLowerCase();
  switch (unit) {
    case 'pt': return Math.max(0, Math.round(num * 20));
    case 'px': return Math.max(0, Math.round(num * 15));
    case 'em':
    case 'rem': return Math.max(0, Math.round(num * 240));
    case 'in': return Math.max(0, Math.round(num * 1440));
    case 'cm': return Math.max(0, Math.round(num * 567));
    case 'mm': return Math.max(0, Math.round(num * 56.7));
    default: return undefined;
  }
}

function parseMarginTopBottomTwips(styleMap: Record<string, string>): { before?: number; after?: number } {
  let before: number | undefined;
  let after: number | undefined;
  if (styleMap['margin']) {
    const parts = styleMap['margin'].split(/\s+/).filter(Boolean);
    if (parts.length === 1) {
      before = parseCssLengthToTwips(parts[0]);
      after = before;
    } else if (parts.length === 2 || parts.length === 3) {
      before = parseCssLengthToTwips(parts[0]);
      after = parseCssLengthToTwips(parts.length === 2 ? parts[0] : parts[2]);
    } else if (parts.length >= 4) {
      before = parseCssLengthToTwips(parts[0]);
      after = parseCssLengthToTwips(parts[2]);
    }
  }
  if (styleMap['margin-top'] !== undefined) {
    before = parseCssLengthToTwips(styleMap['margin-top']);
  }
  if (styleMap['margin-bottom'] !== undefined) {
    after = parseCssLengthToTwips(styleMap['margin-bottom']);
  }
  return { before, after };
}

function parseCssFontSizeToHalfPoints(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const val = raw.trim().toLowerCase();
  const m = val.match(/^([\d.]+)\s*(pt|px|em|rem)?$/i);
  if (!m) return undefined;
  const num = parseFloat(m[1]);
  if (isNaN(num) || num <= 0) return undefined;
  const unit = (m[2] || 'pt').toLowerCase();
  switch (unit) {
    case 'pt': return Math.round(num * 2);
    case 'px': return Math.round(num * 1.5);
    case 'em':
    case 'rem': return Math.round(num * 24);
    default: return undefined;
  }
}

function parseCssFontFamily(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const first = raw.split(',')[0]?.trim().replace(/^['"]|['"]$/g, '').trim();
  if (!first || /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|-apple-system)$/i.test(first)) {
    return undefined;
  }
  return first;
}

function parseAlignment(el: Element, styleMap: Record<string, string>): (typeof AlignmentType)[keyof typeof AlignmentType] | undefined {
  const align = (styleMap['text-align'] || el.getAttribute('align') || '').trim().toLowerCase();
  switch (align) {
    case 'center': return AlignmentType.CENTER;
    case 'right': return AlignmentType.RIGHT;
    case 'justify': return AlignmentType.JUSTIFIED;
    case 'left': return AlignmentType.LEFT;
    default: return undefined;
  }
}

function parseBorderCss(raw: string | undefined): { style: typeof BorderStyle.SINGLE; size: number; color: string } | undefined {
  if (!raw) return undefined;
  const lower = raw.trim().toLowerCase();
  if (!lower || lower === 'none' || /^0(?:px|pt)?\b/.test(lower)) return undefined;
  const tokens = raw.trim().match(/(?:rgba?\([^)]*\)|\S+)/gi) || [];
  let widthPt = 0.75;
  let color: string | undefined;
  for (const tok of tokens) {
    const t = tok.toLowerCase();
    if (t === 'solid' || t === 'dashed' || t === 'dotted' || t === 'double') continue;
    const lenMatch = t.match(/^([\d.]+)(px|pt)$/);
    if (lenMatch) {
      const n = parseFloat(lenMatch[1]);
      widthPt = lenMatch[2] === 'pt' ? n : n * 0.75;
      continue;
    }
    const parsedColor = parseCssColorToHex(tok);
    if (parsedColor) color = parsedColor;
  }
  if (widthPt <= 0) return undefined;
  // Word border size is in eighths of a point (minimum 4 = 0.5pt)
  const size = Math.max(4, Math.min(24, Math.round(widthPt * 8)));
  return {
    style: BorderStyle.SINGLE,
    size,
    color: color || 'CBD5E1',
  };
}

function applyTextTransform(text: string, transform?: InlineRunStyle['textTransform']): string {
  if (!transform || transform === 'none') return text;
  if (transform === 'uppercase') return text.toUpperCase();
  if (transform === 'lowercase') return text.toLowerCase();
  if (transform === 'capitalize') {
    return text.replace(/\b\w/g, (ch) => ch.toUpperCase());
  }
  return text;
}

function applyElementInlineStyles(el: HTMLElement, inherited: InlineRunStyle): InlineRunStyle {
  const tag = el.tagName.toLowerCase();
  const styleMap = getInlineStyleMap(el);
  const next: InlineRunStyle = { ...inherited };

  if (tag === 'strong' || tag === 'b') next.bold = true;
  if (tag === 'em' || tag === 'i') next.italics = true;
  if (tag === 'u') next.underline = true;
  if (tag === 's' || tag === 'del' || tag === 'strike') next.strike = true;
  if (tag === 'sup') next.superScript = true;
  if (tag === 'sub') next.subScript = true;

  if (tag === 'font') {
    const face = el.getAttribute('face');
    if (face) {
      const parsedFace = parseCssFontFamily(face);
      if (parsedFace) next.font = parsedFace;
    }
    const fSize = el.getAttribute('size');
    if (fSize) {
      const sizeMap: Record<string, number> = { '1': 16, '2': 20, '3': 24, '4': 28, '5': 36, '6': 48, '7': 72 };
      if (sizeMap[fSize]) next.size = sizeMap[fSize];
    }
    const fColor = parseCssColorToHex(el.getAttribute('color') || undefined);
    if (fColor) next.color = fColor;
  }

  const fw = styleMap['font-weight']?.toLowerCase();
  if (fw) {
    if (fw === 'bold' || fw === 'bolder' || parseInt(fw, 10) >= 600) next.bold = true;
    else if (fw === 'normal' || fw === 'lighter' || (parseInt(fw, 10) > 0 && parseInt(fw, 10) <= 500)) next.bold = false;
  }

  const fs = styleMap['font-style']?.toLowerCase();
  if (fs) {
    if (fs === 'italic' || fs === 'oblique') next.italics = true;
    else if (fs === 'normal') next.italics = false;
  }

  const td = (styleMap['text-decoration'] || styleMap['text-decoration-line'] || '').toLowerCase();
  if (td) {
    if (td.includes('none')) {
      next.underline = false;
      next.strike = false;
    }
    if (td.includes('underline')) next.underline = true;
    if (td.includes('line-through')) next.strike = true;
  }

  const color = parseCssColorToHex(styleMap['color']);
  if (color) next.color = color;

  const fontSize = parseCssFontSizeToHalfPoints(styleMap['font-size']);
  if (fontSize) next.size = fontSize;

  const fontFamily = parseCssFontFamily(styleMap['font-family']);
  if (fontFamily) next.font = fontFamily;

  const tt = styleMap['text-transform']?.toLowerCase();
  if (tt === 'uppercase' || tt === 'lowercase' || tt === 'capitalize' || tt === 'none') {
    next.textTransform = tt;
  }

  return next;
}

function isEmptySpacerElement(el: HTMLElement): boolean {
  if (el.querySelector('img, table, hr, ul, ol')) return false;
  const rawText = (el.textContent || '').replace(/[\u200B\u00A0]/g, '').trim();
  if (rawText.length > 0) return false;
  return true;
}

function getDirectTableRows(tableEl: HTMLElement): HTMLElement[] {
  const rows: HTMLElement[] = [];
  for (let i = 0; i < tableEl.children.length; i++) {
    const child = tableEl.children[i] as HTMLElement;
    const tag = child.tagName.toLowerCase();
    if (tag === 'tr') {
      rows.push(child);
    } else if (tag === 'thead' || tag === 'tbody' || tag === 'tfoot') {
      for (let j = 0; j < child.children.length; j++) {
        const sub = child.children[j] as HTMLElement;
        if (sub.tagName.toLowerCase() === 'tr') rows.push(sub);
      }
    }
  }
  return rows;
}

function getDirectListItems(listEl: HTMLElement): HTMLElement[] {
  const items: HTMLElement[] = [];
  for (let i = 0; i < listEl.children.length; i++) {
    const child = listEl.children[i] as HTMLElement;
    if (child.tagName.toLowerCase() === 'li') items.push(child);
  }
  return items;
}

/**
 * Generates an authentic binary Microsoft Word (.docx) file from HTML content.
 * Faithfully preserves RTF editor / HTML formatting: underlined centered uppercase H1 title,
 * heading colors/alignment/underlines/borders, clinical profile exact italic/bold/underline state,
 * single underlined IMPRESSION heading (no duplicates), crisp single-row blank spacers,
 * inline CSS formatting, bullet vs ordered lists (including nested lists), and styled tables.
 */
export async function generateDocxFromHtml(html: string, title = 'Radiology Report'): Promise<Blob> {
  const paragraphs: (Paragraph | Table)[] = [];

  const cleanTitle = (title || 'Radiology Report')
    .replace(/^BOLD::/i, '')
    .replace(/\s*clinical\s*(profile|history)\s*:?.*$/i, '')
    .trim();

  if (typeof document === 'undefined') {
    return generateDocxFromMarkdown(html.replace(/<[^>]+>/g, '\n'), cleanTitle);
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const body = doc.body;

  const hasBodyContent = (body.textContent || '').replace(/[\u200B\u00A0]/g, '').trim().length > 0 || Boolean(body.querySelector('table, img, ul, ol'));
  if (cleanTitle && !hasBodyContent) {
    paragraphs.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        alignment: AlignmentType.CENTER,
        spacing: { before: 0, after: 120, line: 240 },
        children: [
          new TextRun({
            text: cleanTitle,
            bold: true,
            underline: {},
            size: 24,
            font: 'Times New Roman',
            color: '0F172A',
          }),
        ],
      })
    );
  }

  type InlineRunSpec =
    | { kind: 'text'; text: string; styles: InlineRunStyle }
    | { kind: 'break' };

  function makeTextRun(text: string, styles: InlineRunStyle): TextRun {
    const resolvedBold = !!styles.bold;
    return new TextRun({
      text: applyTextTransform(text, styles.textTransform),
      bold: resolvedBold || undefined,
      italics: styles.italics || undefined,
      underline: styles.underline ? {} : undefined,
      strike: styles.strike || undefined,
      superScript: styles.superScript || undefined,
      subScript: styles.subScript || undefined,
      font: styles.font || 'Times New Roman',
      size: styles.size || 24,
      color: styles.color || '0F172A',
    });
  }

  function collectInlineRunSpecs(
    node: Node,
    inheritedStyles: InlineRunStyle = {},
    isRoot = true
  ): InlineRunSpec[] {
    const specs: InlineRunSpec[] = [];

    if (node.nodeType === Node.TEXT_NODE) {
      const rawText = node.textContent || '';
      if (!rawText) return specs;
      const st = stripStyleTags(rawText);
      const text = st.text;
      if (!text) return specs;
      const nodeStyles: InlineRunStyle = {
        ...inheritedStyles,
        ...(st.bold ? { bold: true } : {}),
        ...(st.underline ? { underline: true } : {}),
        ...(st.italic !== undefined ? { italics: st.italic } : {}),
      };

      if (text.includes('BOLD::')) {
        const parts = text.split(/(BOLD::[^\n]*)/g);
        for (const part of parts) {
          if (part.startsWith('BOLD::')) {
            specs.push({ kind: 'text', text: part.replace(/^BOLD::/, ''), styles: { ...nodeStyles, bold: true } });
          } else if (part) {
            specs.push({ kind: 'text', text: part, styles: nodeStyles });
          }
        }
      } else {
        specs.push({ kind: 'text', text, styles: nodeStyles });
      }
      return specs;
    }

    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as HTMLElement;
      const tag = el.tagName.toLowerCase();

      if (tag === 'script' || tag === 'style') return specs;
      if (tag === 'br') {
        specs.push({ kind: 'break' });
        return specs;
      }

      const newStyles = isRoot ? inheritedStyles : applyElementInlineStyles(el, inheritedStyles);

      for (let i = 0; i < el.childNodes.length; i++) {
        specs.push(...collectInlineRunSpecs(el.childNodes[i], newStyles, false));
      }
    }

    // Trim trailing soft breaks produced by contentEditable when text precedes them
    if (isRoot) {
      while (specs.length > 1 && specs[specs.length - 1].kind === 'break') {
        specs.pop();
      }
    }

    return specs;
  }

  function parseInlineRuns(
    node: Node,
    inheritedStyles: InlineRunStyle = {},
    options: { isRoot?: boolean; stripLeadingBullet?: boolean } = {}
  ): TextRun[] {
    const { isRoot = true, stripLeadingBullet = false } = options;
    const specs = collectInlineRunSpecs(node, inheritedStyles, isRoot);

    if (stripLeadingBullet) {
      for (const spec of specs) {
        if (spec.kind !== 'text') continue;
        if (!spec.text.trim()) continue;
        spec.text = spec.text
          .replace(/^\s*(?:•|&bull;|&#8226;|\u2022)\s*/, '')
          .replace(/^\s*[-*]\s+/, '');
        break;
      }
    }

    return specs
      .filter((spec) => spec.kind === 'break' || spec.text.length > 0)
      .map((spec) => (spec.kind === 'break' ? new TextRun({ break: 1 }) : makeTextRun(spec.text, spec.styles)));
  }

  function buildListParagraphs(
    listEl: HTMLElement,
    level: number,
    inheritedStyles: InlineRunStyle,
    target: (Paragraph | Table)[]
  ) {
    const isOrdered = listEl.tagName.toLowerCase() === 'ol';
    const listStyles = applyElementInlineStyles(listEl, inheritedStyles);
    const listStyleMap = getInlineStyleMap(listEl);
    const listMargins = parseMarginTopBottomTwips(listStyleMap);
    const listItems = getDirectListItems(listEl);
    const clampedLevel = Math.min(level, 3);

    listItems.forEach((li, liIdx) => {
      const liStyles = applyElementInlineStyles(li, listStyles);
      const liStyleMap = getInlineStyleMap(li);
      const liMargins = parseMarginTopBottomTwips(liStyleMap);
      const liAlign = parseAlignment(li, liStyleMap);

      // Separate inline content of this <li> from any nested <ul>/<ol>
      const inlineFragment = doc.createElement('span');
      const nestedLists: HTMLElement[] = [];

      for (let i = 0; i < li.childNodes.length; i++) {
        const child = li.childNodes[i];
        if (child.nodeType === Node.ELEMENT_NODE) {
          const childTag = (child as HTMLElement).tagName.toLowerCase();
          if (childTag === 'ul' || childTag === 'ol') {
            nestedLists.push(child as HTMLElement);
            continue;
          }
        }
        inlineFragment.appendChild(child.cloneNode(true));
      }

      const textContent = (inlineFragment.textContent || '').replace(/[\u200B\u00A0]/g, '').trim();
      if (textContent.length > 0) {
        const runs = parseInlineRuns(inlineFragment, liStyles, { isRoot: true, stripLeadingBullet: !isOrdered });
        const hasBoldRun = Boolean(liStyles.bold) || Boolean(inlineFragment.querySelector('strong, b'));
        const isFirst = liIdx === 0;
        const isLast = liIdx === listItems.length - 1;
        if (runs.length > 0) {
          target.push(
            new Paragraph({
              numbering: {
                reference: isOrdered
                  ? 'raddoc-ordered-list'
                  : hasBoldRun
                    ? 'raddoc-bullet-list-bold'
                    : 'raddoc-bullet-list',
                level: clampedLevel,
              },
              alignment: liAlign,
              spacing: {
                before: liMargins.before ?? (isFirst ? (listMargins.before ?? 0) : 0),
                after: liMargins.after ?? (isLast ? (listMargins.after ?? 20) : 20),
                line: 240,
              },
              children: runs,
            })
          );
        }
      }

      nestedLists.forEach((nested) => {
        buildListParagraphs(nested, level + 1, liStyles, target);
      });
    });
  }

  function buildTableElement(tableEl: HTMLElement): Table | null {
    const rows = getDirectTableRows(tableEl);
    if (rows.length === 0) return null;

    const tableStyleMap = getInlineStyleMap(tableEl);
    const tableBorderParsed =
      parseBorderCss(tableStyleMap['border']) ||
      parseBorderCss(tableStyleMap['border-top']) ||
      parseBorderCss(tableStyleMap['border-bottom']);

    const firstCell = tableEl.querySelector('th, td') as HTMLElement | null;
    const firstCellStyleMap = firstCell ? getInlineStyleMap(firstCell) : {};
    const cellBorderParsed =
      parseBorderCss(firstCellStyleMap['border']) ||
      parseBorderCss(firstCellStyleMap['border-top']);

    const hasBorderAttr = tableEl.getAttribute('border') !== '0' && tableEl.getAttribute('border') !== null;
    const resolvedBorder = cellBorderParsed || tableBorderParsed || (hasBorderAttr
      ? { style: BorderStyle.SINGLE, size: 6, color: '000000' }
      : { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' });

    // Compute consistent column grid widths summing to 9360 twips (6.5 in printable width on Letter w/ 1in margins)
    let maxCols = 1;
    rows.forEach((r) => {
      let colSum = 0;
      for (let i = 0; i < r.children.length; i++) {
        const ch = r.children[i] as HTMLElement;
        const chTag = ch.tagName.toLowerCase();
        if (chTag === 'th' || chTag === 'td') {
          colSum += Math.max(1, parseInt(ch.getAttribute('colspan') || '1', 10) || 1);
        }
      }
      if (colSum > maxCols) maxCols = colSum;
    });
    const baseColWidth = Math.floor(9360 / maxCols);
    const columnWidths = Array.from({ length: maxCols }, (_, idx) =>
      idx === maxCols - 1 ? 9360 - baseColWidth * (maxCols - 1) : baseColWidth
    );

    const tableRows: TableRow[] = [];
    rows.forEach((r) => {
      const rowParentTag = r.parentElement?.tagName.toLowerCase();
      const rowStyleMap = getInlineStyleMap(r);
      const rowBgHex = parseCssColorToHex(rowStyleMap['background-color'] || rowStyleMap['background']);

      const cells: HTMLElement[] = [];
      for (let i = 0; i < r.children.length; i++) {
        const ch = r.children[i] as HTMLElement;
        const chTag = ch.tagName.toLowerCase();
        if (chTag === 'th' || chTag === 'td') cells.push(ch);
      }
      if (cells.length === 0) return;

      const tableCells: TableCell[] = [];
      cells.forEach((c) => {
        const cTag = c.tagName.toLowerCase();
        const isHeader = cTag === 'th' || rowParentTag === 'thead';
        const cStyleMap = getInlineStyleMap(c);
        const cBgHex =
          parseCssColorToHex(cStyleMap['background-color'] || cStyleMap['background']) ||
          rowBgHex ||
          (isHeader ? 'F1F5F9' : undefined);
        const cAlign = parseAlignment(c, cStyleMap);
        const cVAlignRaw = (cStyleMap['vertical-align'] || c.getAttribute('valign') || '').toLowerCase();
        const cVAlign =
          cVAlignRaw === 'middle' || cVAlignRaw === 'center'
            ? VerticalAlign.CENTER
            : cVAlignRaw === 'bottom'
              ? VerticalAlign.BOTTOM
              : VerticalAlign.TOP;

        const colSpanAttr = parseInt(c.getAttribute('colspan') || '1', 10);
        const rowSpanAttr = parseInt(c.getAttribute('rowspan') || '1', 10);
        const colSpan = colSpanAttr > 1 ? colSpanAttr : undefined;
        const rowSpan = rowSpanAttr > 1 ? rowSpanAttr : undefined;

        // Parse padding from inline CSS if present
        let padTop = 80;
        let padBottom = 80;
        let padLeft = 120;
        let padRight = 120;
        if (cStyleMap['padding']) {
          const pp = cStyleMap['padding'].split(/\s+/).filter(Boolean);
          if (pp.length === 1) {
            const v = parseCssLengthToTwips(pp[0]);
            if (v !== undefined) { padTop = padBottom = padLeft = padRight = v; }
          } else if (pp.length >= 2) {
            const v = parseCssLengthToTwips(pp[0]);
            const h = parseCssLengthToTwips(pp[1]);
            if (v !== undefined) { padTop = padBottom = v; }
            if (h !== undefined) { padLeft = padRight = h; }
          }
        }

        const baseCellStyle = applyElementInlineStyles(
          c,
          isHeader ? { bold: true, color: '0F172A' } : { color: '0F172A' }
        );

        const cellChildren: Paragraph[] = [];
        const hasBlockInCell = Array.from(c.children).some((ch) =>
          ['p', 'div', 'ul', 'ol', 'h1', 'h2', 'h3', 'h4'].includes(ch.tagName.toLowerCase())
        );

        if (hasBlockInCell) {
          for (let k = 0; k < c.childNodes.length; k++) {
            const cn = c.childNodes[k];
            if (cn.nodeType === Node.TEXT_NODE) {
              const t = (cn.textContent || '').trim();
              if (t) {
                cellChildren.push(
                  new Paragraph({
                    alignment: cAlign,
                    spacing: { before: 0, after: 0, line: 240 },
                    children: [makeTextRun(t, baseCellStyle)],
                  })
                );
              }
            } else if (cn.nodeType === Node.ELEMENT_NODE) {
              const cel = cn as HTMLElement;
              const celTag = cel.tagName.toLowerCase();
              if (celTag === 'ul' || celTag === 'ol') {
                const listNodes: (Paragraph | Table)[] = [];
                buildListParagraphs(cel, 0, baseCellStyle, listNodes);
                listNodes.forEach((n) => {
                  if (n instanceof Paragraph) cellChildren.push(n);
                });
              } else {
                const runs = parseInlineRuns(cel, applyElementInlineStyles(cel, baseCellStyle));
                if (runs.length > 0) {
                  cellChildren.push(
                    new Paragraph({
                      alignment: parseAlignment(cel, getInlineStyleMap(cel)) ?? cAlign,
                      spacing: { before: 0, after: 0, line: 240 },
                      children: runs,
                    })
                  );
                }
              }
            }
          }
        } else {
          const runs = parseInlineRuns(c, baseCellStyle);
          cellChildren.push(
            new Paragraph({
              alignment: cAlign,
              spacing: { before: 0, after: 0, line: 240 },
              children: runs.length > 0 ? runs : [new TextRun({ text: ' ', font: 'Times New Roman', size: 24 })],
            })
          );
        }

        if (cellChildren.length === 0) {
          cellChildren.push(
            new Paragraph({
              children: [new TextRun({ text: ' ', font: 'Times New Roman', size: 24 })],
            })
          );
        }

        tableCells.push(
          new TableCell({
            children: cellChildren,
            shading: cBgHex ? { fill: cBgHex } : undefined,
            verticalAlign: cVAlign,
            columnSpan: colSpan,
            rowSpan: rowSpan,
            margins: { top: padTop, bottom: padBottom, left: padLeft, right: padRight },
          })
        );
      });

      tableRows.push(new TableRow({ children: tableCells, tableHeader: rowParentTag === 'thead' || undefined }));
    });

    if (tableRows.length === 0) return null;

    return new Table({
      width: { size: 9360, type: WidthType.DXA },
      columnWidths,
      borders: {
        top: resolvedBorder,
        bottom: resolvedBorder,
        left: resolvedBorder,
        right: resolvedBorder,
        insideHorizontal: resolvedBorder,
        insideVertical: resolvedBorder,
      },
      rows: tableRows,
    });
  }

  function processBlockNode(
    node: Node,
    inheritedStyles: InlineRunStyle = {},
    inheritedAlignment?: (typeof AlignmentType)[keyof typeof AlignmentType]
  ) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent || '').trim();
      if (text) {
        paragraphs.push(
          new Paragraph({
            alignment: inheritedAlignment,
            spacing: { before: 0, after: 0, line: 240 },
            children: parseInlineRuns(node, inheritedStyles),
          })
        );
      }
      return;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'meta' || tag === 'link') return;

    const styleMap = getInlineStyleMap(el);
    const margins = parseMarginTopBottomTwips(styleMap);
    const alignment = parseAlignment(el, styleMap) ?? inheritedAlignment;
    const bottomBorder = parseBorderCss(styleMap['border-bottom']);

    // Horizontal rule
    if (tag === 'hr') {
      paragraphs.push(
        new Paragraph({
          spacing: { before: 80, after: 80 },
          border: {
            bottom: { style: BorderStyle.SINGLE, size: 6, color: 'CBD5E1', space: 1 },
          },
          children: [],
        })
      );
      return;
    }

    // Headings
    if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4' || tag === 'h5' || tag === 'h6') {
      const isH1 = tag === 'h1';
      const defaultStyle: InlineRunStyle = isH1
        ? { ...inheritedStyles, bold: true, underline: true, color: '0F172A', textTransform: 'uppercase' }
        : { ...inheritedStyles, bold: true, color: '0F172A' };
      const headingStyle = applyElementInlineStyles(el, defaultStyle);
      const runs = parseInlineRuns(el, headingStyle);
      if (runs.length === 0) return;

      const headingLevel =
        tag === 'h1'
          ? HeadingLevel.HEADING_1
          : tag === 'h2'
            ? HeadingLevel.HEADING_2
            : tag === 'h3'
              ? HeadingLevel.HEADING_3
              : undefined;

      paragraphs.push(
        new Paragraph({
          heading: headingLevel,
          alignment: alignment ?? (isH1 ? AlignmentType.CENTER : AlignmentType.LEFT),
          spacing: {
            before: margins.before ?? 0,
            after: margins.after ?? 0,
            line: 240,
          },
          border: bottomBorder
            ? { bottom: { ...bottomBorder, space: 4 } }
            : undefined,
          children: runs,
        })
      );
      return;
    }

    // Lists (unordered & ordered, with proper nesting)
    if (tag === 'ul' || tag === 'ol') {
      buildListParagraphs(el, 0, inheritedStyles, paragraphs);
      return;
    }

    // Clinical profile paragraph — preserve exact <em>/<strong>/<u> tags without forcing bold or italic
    if (el.classList.contains('clinical-profile')) {
      const profStyle = applyElementInlineStyles(el, { ...inheritedStyles, color: inheritedStyles.color || '334155' });
      const runs = parseInlineRuns(el, profStyle);
      if (runs.length > 0) {
        paragraphs.push(
          new Paragraph({
            alignment,
            spacing: {
              before: margins.before ?? 0,
              after: margins.after ?? 0,
              line: 240,
            },
            children: runs,
          })
        );
      }
      return;
    }

    // Impression section container — do NOT duplicate IMPRESSION: heading if already present inside
    if (el.classList.contains('impression-section')) {
      const hasImpressionHeading = Array.from(el.querySelectorAll('p, h1, h2, h3, h4, h5, h6, div')).some((child) =>
        /^(?:FINAL\s+)?IMPRESSION\b|^OPINION:?$/i.test((child.textContent || '').trim())
      );
      if (!hasImpressionHeading) {
        paragraphs.push(
          new Paragraph({
            spacing: { before: margins.before ?? 120, after: 40, line: 240 },
            children: [
              new TextRun({
                text: 'IMPRESSION:',
                bold: true,
                underline: {},
                color: '0F172A',
                font: 'Times New Roman',
                size: 24,
              }),
            ],
          })
        );
      }
      const sectionStyle = applyElementInlineStyles(el, inheritedStyles);
      for (let i = 0; i < el.childNodes.length; i++) {
        processBlockNode(el.childNodes[i], sectionStyle, alignment);
      }
      return;
    }

    // Tables
    if (tag === 'table') {
      const captionEl = el.querySelector(':scope > caption');
      if (captionEl && (captionEl.textContent || '').trim()) {
        paragraphs.push(
          new Paragraph({
            spacing: { before: 80, after: 40, line: 240 },
            children: parseInlineRuns(captionEl, { bold: true, color: '0F172A' }),
          })
        );
      }
      const table = buildTableElement(el);
      if (table) {
        paragraphs.push(table);
      }
      return;
    }

    const BLOCK_TAGS = new Set([
      'p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
      'ul', 'ol', 'section', 'article', 'table', 'blockquote',
      'hr', 'pre', 'thead', 'tbody', 'tfoot', 'tr',
    ]);
    const hasBlockChildren = Array.from(el.children).some((c) =>
      BLOCK_TAGS.has(c.tagName.toLowerCase())
    );

    const blockStyle = applyElementInlineStyles(el, inheritedStyles);

    if (hasBlockChildren) {
      for (let i = 0; i < el.childNodes.length; i++) {
        processBlockNode(el.childNodes[i], blockStyle, alignment);
      }
      return;
    }

    // Crisp single-row blank spacer (e.g., <p><br></p>, <p></p>, <p>&nbsp;</p>)
    if (isEmptySpacerElement(el)) {
      paragraphs.push(
        new Paragraph({
          spacing: { before: 0, after: 0, line: 240 },
          children: [new TextRun({ text: '', font: 'Times New Roman', size: 24 })],
        })
      );
      return;
    }

    const indentLeft = parseCssLengthToTwips(styleMap['padding-left'] || styleMap['margin-left']);
    const runs = parseInlineRuns(el, blockStyle);
    if (runs.length > 0) {
      paragraphs.push(
        new Paragraph({
          alignment,
          indent: indentLeft ? { left: indentLeft } : undefined,
          spacing: {
            before: margins.before ?? 0,
            after: margins.after ?? 0,
            line: 240,
          },
          children: runs,
        })
      );
    }
  }

  for (let i = 0; i < body.childNodes.length; i++) {
    processBlockNode(body.childNodes[i]);
  }

  if (paragraphs.length === 0) {
    paragraphs.push(
      new Paragraph({
        children: [new TextRun({ text: 'No report content', font: 'Times New Roman', size: 24 })],
      })
    );
  }

  const documentDoc = new Document({
    title: cleanTitle || 'Radiology Report',
    styles: DOCX_TIMES_12PT_STYLES,
    numbering: {
      config: DOCX_LIST_NUMBERING_CONFIG,
    },
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: 1440,
              right: 1440,
              bottom: 1440,
              left: 1440,
            },
          },
        },
        children: paragraphs,
      },
    ],
  });

  return await Packer.toBlob(documentDoc);
}

/**
 * Generates an authentic binary Microsoft Word (.docx) file from an array of findings.
 * Includes proper OpenXML structure with 1-inch margins, centered bold underlined title,
 * clean italic clinical profile, bold abnormal findings, and bulleted impression.
 */
export async function generateDocxFromFindings(findings: string[], title = 'Radiology Report'): Promise<Blob> {
  const paragraphs: Paragraph[] = [];

  const cleanTitle = (title || 'Radiology Report')
    .replace(/^BOLD::/i, '')
    .replace(/\s*clinical\s*(profile|history)\s*:?.*$/i, '')
    .trim();

  let hasEmittedTitle = false;

  for (let idx = 0; idx < findings.length; idx++) {
    const raw = (findings[idx] || '').trim();
    if (!raw) continue;

    // Check if line 0 has clinical profile attached
    if (idx === 0) {
      const matchGlued = raw.match(/^(.*?)(?:Clinical\s*profile:?|Clinical\s*history:?)\s*(.*)$/i);
      if (matchGlued && matchGlued[1].trim().length > 0) {
        const scanTitle = matchGlued[1].trim().replace(/^BOLD::/i, '').trim();
        const prof = matchGlued[2].trim().replace(/^BOLD::/i, '').trim();

        paragraphs.push(
          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            alignment: AlignmentType.CENTER,
            spacing: { before: 200, after: 140 },
            children: [
              new TextRun({
                text: scanTitle,
                bold: true,
                underline: {},
                size: 24,
                font: 'Times New Roman',
                color: '0F172A',
              }),
            ],
          })
        );
        hasEmittedTitle = true;

        if (prof) {
          paragraphs.push(
            new Paragraph({
              spacing: { before: 100, after: 120 },
              children: [
                new TextRun({
                  text: `Clinical Profile: ${prof}`,
                  italics: true,
                  font: 'Times New Roman',
                  size: 24,
                  color: '334155',
                }),
              ],
            })
          );
        }
        continue;
      }
    }

    // Title line at index 0 or per-patient section start
    if (!hasEmittedTitle && isReportTitle(raw, idx, findings)) {
      const examName = raw
        .replace(/^BOLD::/i, '')
        .replace(/\s*clinical\s*(profile|history)\s*:?.*$/i, '')
        .trim();
      paragraphs.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_1,
          alignment: AlignmentType.CENTER,
          spacing: { before: 200, after: 140 },
          children: [
            new TextRun({
              text: examName,
              bold: true,
              underline: {},
              size: 24,
              font: 'Times New Roman',
              color: '0F172A',
            }),
          ],
        })
      );
      hasEmittedTitle = true;
      continue;
    }

    // Clinical profile
    if (isClinicalProfileFinding(raw)) {
      const profStyle = parseClinicalProfileStyle(raw);
      paragraphs.push(
        new Paragraph({
          spacing: { before: 100, after: 120 },
          children: [
            new TextRun({
              text: profStyle.text,
              italics: profStyle.italic,
              bold: profStyle.bold,
              underline: profStyle.underline ? {} : undefined,
              font: 'Times New Roman',
              size: 24,
              color: '334155',
            }),
          ],
        })
      );
      continue;
    }

    // Impression
    if (raw.startsWith('IMPRESSION:')) {
      paragraphs.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_3,
          spacing: { before: 200, after: 100 },
          children: [
            new TextRun({
              text: 'IMPRESSION:',
              bold: true,
              underline: {},
              font: 'Times New Roman',
              size: 24,
              color: '0F172A',
            }),
          ],
        })
      );
      const parts = raw.replace('IMPRESSION:', '').split('###').map((p) => p.trim()).filter(Boolean);
      for (const pt of parts) {
        const isExplicitNoBullet = /^\[NO_BULLET\]\s*/i.test(pt) ||
          /^NO_BULLET::\s*/i.test(pt) ||
          /^(?:please\s*)?(?:add\s+this\s+point\s+without\s+bullet|add\s+without\s+bullet|without\s+bullet|no\s+bullet)(?:\s*(?:in|to)\s*impression)?(?:\s*:)?\s*/i.test(pt);
        let cleanPt = pt
          .replace(/^\[NO_BULLET\]\s*/i, '')
          .replace(/^NO_BULLET::\s*/i, '')
          .replace(/^(?:please\s*)?(?:add\s+this\s+point\s+without\s+bullet|add\s+without\s+bullet|without\s+bullet|no\s+bullet)(?:\s*(?:in|to)\s*impression)?(?:\s*:)?\s*/i, '')
          .trim();
        const textWithoutBullet = cleanPt.replace(/^(?:•|&bull;|&#8226;|[-*]|\s)+/, '').trim();
        if (!textWithoutBullet) continue;

        const isStandaloneCorrelation = isPureCorrelationOrRecommendation(textWithoutBullet);
        const isLeadIn = /^findings\s+(?:are\s+)?s\/?o(?:\s*:)?$/i.test(textWithoutBullet);

        if (isExplicitNoBullet || isStandaloneCorrelation || isLeadIn) {
          paragraphs.push(
            new Paragraph({
              spacing: { after: 20, line: 240 },
              children: [
                new TextRun({
                  text: textWithoutBullet,
                  bold: true,
                  font: 'Times New Roman',
                  size: 24,
                  color: '0F172A',
                }),
              ],
            })
          );
        } else {
          paragraphs.push(
            new Paragraph({
              bullet: { level: 0 },
              spacing: { after: 20, line: 240 },
              children: [
                new TextRun({
                  text: textWithoutBullet,
                  bold: true,
                  font: 'Times New Roman',
                  size: 24,
                  color: '0F172A',
                }),
              ],
            })
          );
        }
      }
      continue;
    }

    // Patient separator
    if (isPatientHeaderLine(raw)) {
      const cleanPatient = raw.replace(/^BOLD::/i, '').trim();
      hasEmittedTitle = false;
      paragraphs.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 240, after: 120 },
          children: [
            new TextRun({
              text: cleanPatient,
              bold: true,
              font: 'Times New Roman',
              size: 24,
              color: '1D4ED8',
            }),
          ],
        })
      );
      continue;
    }

    // Findings with BOLD:: (dictated abnormality modifications)
    if (raw.startsWith('BOLD::')) {
      const content = raw.replace(/^BOLD::/, '');
      paragraphs.push(
        new Paragraph({
          spacing: { after: 120, before: 0, line: 240 },
          children: [
            new TextRun({
              text: content,
              bold: true,
              font: 'Times New Roman',
              size: 24,
              color: '0F172A',
            }),
          ],
        })
      );
    } else {
      paragraphs.push(
        new Paragraph({
          spacing: { after: 120, before: 0, line: 240 },
          children: [
            new TextRun({
              text: raw,
              font: 'Times New Roman',
              size: 24,
              color: '334155',
            }),
          ],
        })
      );
    }
  }

  const documentDoc = new Document({
    styles: DOCX_TIMES_12PT_STYLES,
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: 1440,
              right: 1440,
              bottom: 1440,
              left: 1440,
            },
          },
        },
        children: paragraphs,
      },
    ],
  });

  return await Packer.toBlob(documentDoc);
}
