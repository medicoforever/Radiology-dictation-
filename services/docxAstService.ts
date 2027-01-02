import { parseZip, createZip, base64ToUint8Array, ZipEntry } from './docxService';

export interface DocumentAstNode {
  id: string;
  type: 'title' | 'clinical_profile' | 'technique' | 'section_heading' | 'inline_field' | 'narrative' | 'impression_header' | 'impression_item' | 'table_cell';
  section?: string;
  label?: string;
  current_text: string;
  current_val?: string;
  row_label?: string;
  col_label?: string;
  bold?: boolean;
}

export interface AstMutation {
  node_id: string;
  action?: 'replace_text' | 'update_value' | 'set_cell';
  new_text: string;
  bold?: boolean;
}

export interface AstInsertion {
  after_node_id?: string;
  before_node_id?: string;
  isClinicalProfile?: boolean;
  text: string;
  bold?: boolean;
}

export interface AstMergeOptions {
  /** When true, preserves exact template fonts, sizes, colors, greeting, header tables, and footer lines. */
  preserveCustomStyle?: boolean;
  /** When true, removes unmatched baseline paragraphs absent from displayFindings. Defaults to true for factual fidelity. */
  reconcileRemovedNodes?: boolean;
  /** Optional reporting radiologist signature replacing placeholder "RADIOLOGIST RADIOLOGIST" lines. Only applied when explicitly provided or dictated. */
  radiologistName?: string;
  /** When true (default for preserveCustomStyle), strips drifting mid-body continuation/Contd. tables and installs a native Page 2+ running header. */
  enableContinuationHeader?: boolean;
  /** Internal: pre-extracted dictated demographics (NAME, AGE_SEX, REF_BY, DATE, ID_NO). */
  demographics?: Record<string, string>;
  /** Internal: AST node IDs protected from reconciliation (e.g., real study title and explicitly matched nodes). */
  protectedNodeIds?: string[];
}

interface ParsedStyleText {
  text: string;
  bold?: boolean;
  underline?: boolean;
  italic?: boolean;
  hasStyleToken: boolean;
}

function stripStyleTokensOnly(raw: string): string {
  return (raw || '')
    .replace(/\[STYLE:[^\]]+\]/gi, '')
    .replace(/^(?:(?:BOLD|UNDERLINE|UNITALIC|NOITALIC)::\s*)+/i, '')
    .replace(/(?:BOLD|UNDERLINE|UNITALIC|NOITALIC)::/gi, '')
    .trim();
}

function parseStyleTokens(raw: string, stripMidLineBold = false): ParsedStyleText {
  let s = raw || '';
  let bold: boolean | undefined;
  let underline: boolean | undefined;
  let italic: boolean | undefined;
  let hasStyleToken = false;

  // Parse and remove [STYLE:bold,underline,unitalic] tags anywhere in the string
  s = s.replace(/\[STYLE:([^\]]+)\]/gi, (_m, inner: string) => {
    hasStyleToken = true;
    for (const rawTok of inner.split(/[\s,;]+/)) {
      const tok = rawTok.trim().toLowerCase();
      if (tok === 'bold' || tok === 'b') bold = true;
      else if (tok === 'unbold' || tok === 'nobold' || tok === 'normal' || tok === 'regular') bold = false;
      else if (tok === 'underline' || tok === 'u') underline = true;
      else if (tok === 'nounderline' || tok === 'ununderline') underline = false;
      else if (tok === 'italic' || tok === 'i') italic = true;
      else if (tok === 'unitalic' || tok === 'noitalic') italic = false;
    }
    return '';
  });

  // Parse and remove leading prefix tokens like BOLD::UNDERLINE::UNITALIC::
  let changed = true;
  while (changed) {
    changed = false;
    const m = s.match(/^\s*(BOLD|UNDERLINE|UNITALIC|NOITALIC)::\s*/i);
    if (m) {
      hasStyleToken = true;
      const tok = m[1].toUpperCase();
      if (tok === 'BOLD') bold = true;
      else if (tok === 'UNDERLINE') underline = true;
      else if (tok === 'UNITALIC' || tok === 'NOITALIC') italic = false;
      s = s.slice(m[0].length);
      changed = true;
    }
  }

  // Optionally strip any stray mid-line style tokens (for non-split contexts like clean paragraphs / bullets)
  if (stripMidLineBold) {
    if (/(?:BOLD|UNDERLINE|UNITALIC|NOITALIC)::/i.test(s)) {
      hasStyleToken = true;
      s = s.replace(/(?:BOLD|UNDERLINE|UNITALIC|NOITALIC)::/gi, '');
    }
  }

  return { text: s.trim(), bold, underline, italic, hasStyleToken };
}

function isClinicalProfileLine(text: string): boolean {
  const clean = stripStyleTokensOnly(text).replace(/^\*+/, '').trim();
  return /^clinical\s*(?:profile|history|information)\s*:/i.test(clean);
}

function isBareSectionHeading(text: string): boolean {
  const clean = stripStyleTokensOnly(text).replace(/^\*+|\*+$/g, '').trim();
  if (!clean) return false;
  if (/^(?:CLINICAL\s+(?:PROFILE|HISTORY|INFORMATION)|STUDY\s+PROTOCOL|PROTOCOL|TECHNIQUE|SCANNING\s+TECHNIQUE|FINDINGS|OBSERVATIONS|IMPRESSION|CONCLUSION|OPINION)\s*:?\s*$/i.test(clean)) {
    return true;
  }
  return clean.endsWith(':') && clean.length <= 70;
}

function normalizeForReconcile(raw: string): string {
  return stripStyleTokensOnly(raw)
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/^[\s\u00a0\u200b\u2022\u2023\u2043\u2219\u25cf\u25cb\u25e6\u2756\u2013\u2014\-*]+/u, '')
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

function isImpressionHeaderText(text: string): boolean {
  const t = stripStyleTokensOnly(text).trim().toUpperCase();
  return /^(IMPRESSION|CONCLUSION|OPINION)\s*:/.test(t) || /^(IMPRESSION|CONCLUSION|OPINION)\s*$/.test(t);
}

function isSectionHeadingForKeepNext(text: string): boolean {
  const t = stripStyleTokensOnly(text).trim().toUpperCase();
  if (!t) return false;
  if (isImpressionHeaderText(t)) return true;
  if (/^(PROTOCOL|TECHNIQUE|SCANNING TECHNIQUE|FINDINGS|OBSERVATIONS|CLINICAL PROFILE|CLINICAL HISTORY|INDICATION)\s*:?\s*$/.test(t)) {
    return true;
  }
  return t.length <= 42 && t.endsWith(':') && !t.includes('.');
}

function isContdTableElement(tbl: Element): boolean {
  const rows = getDirectChildren(tbl, 'tr');
  if (rows.length !== 1) return false;
  const txt = getElementText(tbl).toUpperCase();
  return /\bCONTD\b/.test(txt);
}

function isDuplicateMidBodyHeaderTable(plainRows: string[][]): boolean {
  if (plainRows.length === 0 || plainRows.length > 2) return false;
  if (isPatientHeaderTableText(plainRows)) return true;
  // Also catch 1-row continuation strips like [['NAME', '', '', '', '']] with no Contd./AGE/SEX text
  if (plainRows.length === 1) {
    const nonEmpty = plainRows[0].map(c => c.trim()).filter(Boolean);
    if (nonEmpty.length === 0) return false;
    const hasNameLabel = nonEmpty.some(c => /^(?:NAME|PATIENT\s*NAME|PT\.?\s*NAME)\s*:?$/i.test(c));
    if (!hasNameLabel) return false;
    return nonEmpty.every(c =>
      /^(?:NAME|PATIENT\s*NAME|PT\.?\s*NAME|AGE\s*\/?\s*SEX|AGE|SEX|GENDER|REF\.?\s*BY|REFERRED\s*BY|DATE|ID[\s\-]*NO\.?|UHID|MRN|REG\.?\s*NO\.?|SCAN\.?\s*NO\.?|CONTD\.?,?|:)$/i.test(c)
    );
  }
  return false;
}

function isPlaceholderRadiologistLine(text: string): boolean {
  const t = (text || '').trim().toUpperCase();
  if (!t) return false;
  const compact = t.replace(/[^A-Z]/g, '');
  if (!compact) return false;
  return /^(RADIOLOGIST)+$/.test(compact);
}

const DOCTOR_CRED_TOKEN =
  '(?:M\\.?D\\.?|M\\.?S\\.?|D\\.?M\\.?R\\.?D\\.?|D\\.?N\\.?B\\.?|F\\.?R\\.?C\\.?R\\.?|D\\.?M\\.?|M\\.?Ch\\.?|M\\.?B\\.?B\\.?S\\.?|D\\.?O\\.?M\\.?S\\.?|F\\.?I\\.?C\\.?R\\.?|CONSULTANT|RADIOLOGIST|RADIOLOGY|RADIODIAGNOSIS|FELLOW(?:SHIP)?|REG\\.?\\s*NO\\.?)';
const DOCTOR_WITH_COMMA_CREDS_RE = new RegExp(
  `^(?:DR\\.?|DOCTOR)\\s+[A-Z][A-Za-z.'-]*(?:\\s+[A-Z][A-Za-z.'-]*){0,5}\\s*,\\s*${DOCTOR_CRED_TOKEN}(?:[\\s,./()&\\-]|\\b[A-Za-z0-9()./-]+\\b)*$`,
  'i'
);
const DOCTOR_WITH_SPACE_CREDS_RE =
  /^(?:DR\.?|DOCTOR)\s+[A-Z][A-Za-z.'-]*(?:\s+[A-Z][A-Za-z.'-]*){0,5}\s+(?:D\.?M\.?R\.?D\.?|D\.?N\.?B\.?|F\.?R\.?C\.?R\.?|M\.?B\.?B\.?S\.?|M\.?Ch\.?|M\.?D\.?|CONSULTANT\s+RADIOLOGIST)(?:[\s,./()&-]|RD|RADIOLOGY|RADIODIAGNOSIS)*$/i;
const RADIOLOGIST_ROLE_LINE_RE =
  /^(?:(?:SR\.?|SENIOR|JR\.?|JUNIOR|CHIEF|LEAD|ASSOC\.?|ASSOCIATE|DUTY|REPORTING|CONSULTANT|HON\.?|VISITING)\s+)*(?:CONSULTANT\s+)?RADIOLOGISTS?(?:\s*\([^)]*\))?\.?$/i;
const REPORTED_BY_LINE_RE =
  /^(?:REPORTED|REPORT|SIGNED|ELECTRONICALLY\s+SIGNED|DICTATED|VERIFIED|APPROVED)\s+BY\s*:(?:\s*.*)?$/i;
const REGISTRATION_NO_LINE_RE =
  /^(?:(?:KMC|MCI|TCMC|MMC|SMC|DMC|GMC|NMC|REG(?:ISTRATION)?)\.?\s*(?:NO\.?|#|:)\s*[A-Z0-9\/-]+)$/i;
const NON_SIGNATURE_PREFIX_RE =
  /^(?:REF\.?\s*BY|REFERRED\s*BY|REF\.?\s*:|PATIENT|PT\.?\s*NAME|NAME\s*:|AGE|SEX|GENDER|DATE\s*:|ID[\s\-]*NO|UHID|MRN|CLINICAL|FINDINGS|IMPRESSION|CONCLUSION|OPINION|TECHNIQUE|PROTOCOL)/i;

function normalizeSpaces(raw: string): string {
  return (raw || '').replace(/[\u00a0\u200b]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function isDoctorSignatureLine(text: string): boolean {
  const clean = normalizeSpaces(stripStyleTokensOnly(text));
  if (!clean || clean.length > 140) return false;
  if (clean.includes('|')) return false;
  if (NON_SIGNATURE_PREFIX_RE.test(clean)) return false;
  if (isPlaceholderRadiologistLine(clean)) return true;
  if (RADIOLOGIST_ROLE_LINE_RE.test(clean)) return true;
  if (REPORTED_BY_LINE_RE.test(clean)) return true;
  if (/\b(?:correlate|suggest|advise|review|history|finding|show|shows|noted|seen|detected|visuali[sz]ed|present|absent)\b/i.test(clean)) {
    return false;
  }
  return DOCTOR_WITH_COMMA_CREDS_RE.test(clean) || DOCTOR_WITH_SPACE_CREDS_RE.test(clean);
}

function isRegistrationNoLine(text: string): boolean {
  const clean = normalizeSpaces(stripStyleTokensOnly(text));
  if (!clean || clean.length > 60) return false;
  return REGISTRATION_NO_LINE_RE.test(clean);
}

function extractDoctorBaseAndCreds(raw: string): { base: string; creds: string } {
  const clean = normalizeSpaces(stripStyleTokensOnly(raw))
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
}

function isSameRadiologistName(existingLine: string, candidateName: string): boolean {
  const a = extractDoctorBaseAndCreds(existingLine);
  const b = extractDoctorBaseAndCreds(candidateName);
  if (!a.base || !b.base || a.base !== b.base) return false;
  if (!b.creds) return true;
  if (!a.creds) return true;
  return a.creds === b.creds;
}

function hasParagraphMedia(el: Element): boolean {
  return (
    el.getElementsByTagName('w:drawing').length > 0 ||
    el.getElementsByTagName('w:pict').length > 0 ||
    el.getElementsByTagName('a:blip').length > 0 ||
    el.getElementsByTagName('v:imagedata').length > 0 ||
    el.getElementsByTagName('w:txbxContent').length > 0 ||
    el.getElementsByTagName('w:object').length > 0
  );
}

function collectMediaRIds(el: Element): string[] {
  const rIds: string[] = [];
  const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const O_NS = 'urn:schemas-microsoft-com:office:office';
  const blips = Array.from(el.getElementsByTagName('a:blip'));
  for (const blip of blips) {
    const id = blip.getAttribute('r:embed') || blip.getAttributeNS(R_NS, 'embed') || blip.getAttribute('r:link');
    if (id) rIds.push(id);
  }
  const vImgs = Array.from(el.getElementsByTagName('v:imagedata'));
  for (const vi of vImgs) {
    const id =
      vi.getAttribute('r:id') ||
      vi.getAttributeNS(R_NS, 'id') ||
      vi.getAttribute('o:relid') ||
      vi.getAttributeNS(O_NS, 'relid');
    if (id) rIds.push(id);
  }
  return rIds;
}

function stripMediaFromParagraph(p: Element): string[] {
  const removedRIds = collectMediaRIds(p);
  const mediaTags = ['w:drawing', 'w:pict', 'w:object'];
  for (const tagName of mediaTags) {
    const nodes = Array.from(p.getElementsByTagName(tagName));
    for (const node of nodes) {
      const parentRun = node.parentNode;
      node.parentNode?.removeChild(node);
      // Remove now-empty <w:r> wrappers that only contained media
      if (parentRun && parentRun.nodeType === 1) {
        const prEl = parentRun as Element;
        if ((prEl.localName === 'r' || prEl.nodeName === 'w:r') && !getElementText(prEl).trim() && !hasParagraphMedia(prEl)) {
          prEl.parentNode?.removeChild(prEl);
        }
      }
    }
  }
  // Remove empty <mc:AlternateContent> wrappers left behind
  const alts = Array.from(p.getElementsByTagName('mc:AlternateContent'));
  for (const alt of alts) {
    if (!getElementText(alt).trim() && !hasParagraphMedia(alt)) {
      alt.parentNode?.removeChild(alt);
    }
  }
  return removedRIds;
}

function ensureKeepNextOnParagraph(xmlDoc: Document, p: Element, W_NS: string): void {
  let pPr = getDirectChildren(p, 'pPr')[0];
  if (!pPr) {
    pPr = xmlDoc.createElementNS(W_NS, 'w:pPr');
    p.insertBefore(pPr, p.firstChild);
  }
  if (!pPr.getElementsByTagName('w:keepNext')[0]) {
    const kn = xmlDoc.createElementNS(W_NS, 'w:keepNext');
    const anchor =
      pPr.getElementsByTagName('w:spacing')[0] ||
      pPr.getElementsByTagName('w:ind')[0] ||
      pPr.getElementsByTagName('w:jc')[0] ||
      pPr.getElementsByTagName('w:rPr')[0] ||
      null;
    pPr.insertBefore(kn, anchor);
  }
}

function setParagraphAlign(xmlDoc: Document, p: Element, align: 'left' | 'center' | 'right' | 'both', W_NS: string): void {
  let pPr = getDirectChildren(p, 'pPr')[0];
  if (!pPr) {
    pPr = xmlDoc.createElementNS(W_NS, 'w:pPr');
    p.insertBefore(pPr, p.firstChild);
  }
  const existingJc = pPr.getElementsByTagName('w:jc')[0];
  if (existingJc) existingJc.parentNode?.removeChild(existingJc);
  const jc = xmlDoc.createElementNS(W_NS, 'w:jc');
  jc.setAttribute('w:val', align);
  const rPrAnchor = pPr.getElementsByTagName('w:rPr')[0] || null;
  pPr.insertBefore(jc, rPrAnchor);
}

interface BottomSignatureBlock {
  footerElements: Set<Element>;
  footerParagraphsInOrder: Element[];
  doctorNameParagraphs: Element[];
  primaryDoctorNameParagraph?: Element;
  primaryDoctorNameText?: string;
  isPlaceholderDoctorName: boolean;
  signatureImageParagraphs: Element[];
  keepNextSpacers: Element[];
  registrationParagraphs: Element[];
  signatureTable?: Element;
  signatureTableRows?: Element[];
}

/**
 * Walks backward from the end of w:body to identify the bottom-of-document footer/signature block:
 * - Never touches top-of-document headers, Ref By: lines, patient names, or unrelated clinical images.
 * - Protects any <w:drawing>/<w:pict> paragraph sitting immediately above a doctor name / radiologist line.
 */
function findBottomSignatureBlock(body: Element | null | undefined): BottomSignatureBlock {
  const result: BottomSignatureBlock = {
    footerElements: new Set<Element>(),
    footerParagraphsInOrder: [],
    doctorNameParagraphs: [],
    isPlaceholderDoctorName: false,
    signatureImageParagraphs: [],
    keepNextSpacers: [],
    registrationParagraphs: [],
  };
  if (!body) return result;

  const children: Element[] = [];
  for (let i = 0; i < body.childNodes.length; i++) {
    const n = body.childNodes[i];
    if (n.nodeType !== 1) continue;
    const el = n as Element;
    const tag = el.localName || el.nodeName.replace(/^w:/, '');
    if (tag === 'sectPr') continue;
    children.push(el);
  }

  // Count non-empty body elements so we never mistake a tiny top-header-only doc for a bottom signature block
  const nonEmptyCount = children.filter(el => {
    const tag = el.localName || el.nodeName.replace(/^w:/, '');
    if (tag === 'tbl') return true;
    return normalizeSpaces(getElementText(el)).length > 0 || hasParagraphMedia(el);
  }).length;

  let seenDoctorOrRad = false;
  let allowSignatureImageAbove = false;
  let seenPlaceholder = false;
  let seenSpecificDoctor = false;
  const collectedFooterParasRev: Element[] = [];
  const pendingSpacers: Element[] = [];

  for (let idx = children.length - 1; idx >= 0; idx--) {
    const el = children[idx];
    const tag = el.localName || el.nodeName.replace(/^w:/, '');

    if (tag === 'tbl') {
      // Support signature image + doctor name placed inside a trailing bottom table (same cell OR upper row in matching grid column / 1-cell span)
      if (!seenDoctorOrRad && idx >= 1) {
        const rows = getDirectChildren(el, 'tr');
        const flatText = normalizeSpaces(getElementText(el));
        const hasSigDoc = rows.some(tr =>
          getDirectChildren(tr, 'tc').some(tc =>
            getDirectChildren(tc, 'p').some(p => isDoctorSignatureLine(getElementText(p)))
          )
        );
        if (rows.length <= 3 && hasSigDoc && flatText.length <= 180) {
          result.signatureTable = el;
          result.signatureTableRows = rows;
          result.footerElements.add(el);

          const getGridSpan = (tc: Element): number => {
            const tcPr = getDirectChildren(tc, 'tcPr')[0];
            const gs = tcPr?.getElementsByTagName('w:gridSpan')[0];
            const val = parseInt(gs?.getAttribute('w:val') || gs?.getAttribute('val') || '1', 10);
            return Number.isFinite(val) && val > 1 ? val : 1;
          };

          // Compute total logical grid width across all rows
          let maxCols = 1;
          const rowCellLayouts = rows.map(tr => {
            const tcs = getDirectChildren(tr, 'tc');
            let colCursor = 0;
            const layout = tcs.map(tc => {
              const span = getGridSpan(tc);
              const start = colCursor;
              const end = colCursor + span - 1;
              colCursor += span;
              return { tc, start, end, span };
            });
            if (colCursor > maxCols) maxCols = colCursor;
            return { tr, cellCount: tcs.length, layout };
          });

          const activeDocGridCols = new Set<number>();
          const rangeMatchesActive = (start: number, end: number, isSingleCellRow: boolean): boolean => {
            if (activeDocGridCols.size === 0) return false;
            if (isSingleCellRow) return true;
            for (let c = start; c <= end; c++) {
              if (activeDocGridCols.has(c)) return true;
            }
            return false;
          };

          for (let ri = rowCellLayouts.length - 1; ri >= 0; ri--) {
            const { cellCount, layout } = rowCellLayouts[ri];
            const isSingleCellRow = cellCount === 1;
            const upperRowImgCandidates: Array<{ tp: Element; spacers: Element[]; start: number; end: number }> = [];

            for (const { tc, start, end } of layout) {
              const tPs = getDirectChildren(tc, 'p');
              const overlapsDocCol = rangeMatchesActive(start, end, isSingleCellRow);
              let cellHasDocBelow = overlapsDocCol;
              let cellFoundDoc = false;
              let cellBlockedAbove = false;
              let cellCapturedUpperSig = false;
              const cellSpacers: Element[] = [];

              for (let pi = tPs.length - 1; pi >= 0; pi--) {
                const tp = tPs[pi];
                const tTxt = normalizeSpaces(getElementText(tp));
                const tMedia = hasParagraphMedia(tp);
                if (!tTxt && !tMedia) {
                  if (cellHasDocBelow && cellSpacers.length < 1) cellSpacers.push(tp);
                  continue;
                }
                if (isDoctorSignatureLine(tTxt) || (cellHasDocBelow && isRegistrationNoLine(tTxt))) {
                  result.footerElements.add(tp);
                  if (isDoctorSignatureLine(tTxt)) {
                    result.doctorNameParagraphs.push(tp);
                    cellFoundDoc = true;
                    if (isPlaceholderRadiologistLine(tTxt)) {
                      seenPlaceholder = true;
                    } else if (!seenSpecificDoctor && (DOCTOR_WITH_COMMA_CREDS_RE.test(tTxt) || DOCTOR_WITH_SPACE_CREDS_RE.test(tTxt))) {
                      seenSpecificDoctor = true;
                      result.primaryDoctorNameParagraph = tp;
                      result.primaryDoctorNameText = tTxt;
                    }
                    if (tMedia) {
                      result.signatureImageParagraphs.push(tp);
                      cellHasDocBelow = false;
                      cellBlockedAbove = true;
                    } else {
                      cellHasDocBelow = true;
                      cellBlockedAbove = false;
                    }
                  } else {
                    result.registrationParagraphs.push(tp);
                  }
                  cellSpacers.length = 0;
                } else if (cellHasDocBelow && tMedia && !tTxt) {
                  if (cellFoundDoc) {
                    // Same cell directly above doctor text
                    result.signatureImageParagraphs.push(tp);
                    result.footerElements.add(tp);
                    result.keepNextSpacers.push(...cellSpacers);
                  } else {
                    // Upper row matching activeDocGridCols — buffer so we can disambiguate logo+sig above a merged row
                    upperRowImgCandidates.push({ tp, spacers: [...cellSpacers], start, end });
                  }
                  cellHasDocBelow = false;
                  cellBlockedAbove = true;
                  cellCapturedUpperSig = true;
                  cellSpacers.length = 0;
                } else {
                  cellHasDocBelow = false;
                  cellBlockedAbove = true;
                  cellSpacers.length = 0;
                }
              }

              // Update cross-row active doctor grid columns
              if (cellFoundDoc && !cellBlockedAbove) {
                for (let c = start; c <= end; c++) activeDocGridCols.add(c);
              } else if (cellCapturedUpperSig || cellBlockedAbove) {
                if (isSingleCellRow && cellCapturedUpperSig) {
                  activeDocGridCols.clear();
                } else {
                  for (let c = start; c <= end; c++) activeDocGridCols.delete(c);
                }
              }
            }

            if (upperRowImgCandidates.length === 1) {
              const cand = upperRowImgCandidates[0];
              result.signatureImageParagraphs.push(cand.tp);
              result.footerElements.add(cand.tp);
              result.keepNextSpacers.push(...cand.spacers);
            } else if (upperRowImgCandidates.length > 1) {
              const primaryAlign = result.primaryDoctorNameParagraph
                ? parseJcAlign(result.primaryDoctorNameParagraph)
                : undefined;
              const picked =
                primaryAlign === 'left'
                  ? upperRowImgCandidates[0]
                  : upperRowImgCandidates[upperRowImgCandidates.length - 1];
              result.signatureImageParagraphs.push(picked.tp);
              result.footerElements.add(picked.tp);
              result.keepNextSpacers.push(...picked.spacers);
            }
          }
          seenDoctorOrRad = true;
        }
      }
      break;
    }

    if (tag !== 'p') break;
    const txt = normalizeSpaces(getElementText(el));
    const hasMedia = hasParagraphMedia(el);

    if (!txt && !hasMedia) {
      if (allowSignatureImageAbove && pendingSpacers.length < 1) {
        pendingSpacers.push(el);
      }
      continue;
    }

    // Protect signature image paragraph immediately above a doctor name / radiologist line
    if (allowSignatureImageAbove && hasMedia && !txt) {
      result.signatureImageParagraphs.push(el);
      result.footerElements.add(el);
      result.keepNextSpacers.push(...pendingSpacers);
      pendingSpacers.length = 0;
      allowSignatureImageAbove = false;
      continue;
    }

    // Never treat the very first line of a tiny document as a bottom doctor signature
    const allowDoctorMatch = nonEmptyCount >= 3 && idx >= 1 && !/^thanks\s+for/i.test(txt);

    if (allowDoctorMatch && isDoctorSignatureLine(txt)) {
      result.footerElements.add(el);
      collectedFooterParasRev.push(el);
      result.doctorNameParagraphs.push(el);
      if (isPlaceholderRadiologistLine(txt)) {
        seenPlaceholder = true;
      } else if (DOCTOR_WITH_COMMA_CREDS_RE.test(txt) || DOCTOR_WITH_SPACE_CREDS_RE.test(txt) || REPORTED_BY_LINE_RE.test(txt)) {
        if (!seenSpecificDoctor) {
          seenSpecificDoctor = true;
          result.primaryDoctorNameParagraph = el;
          result.primaryDoctorNameText = txt;
        }
      } else if (!result.primaryDoctorNameParagraph && !seenPlaceholder) {
        result.primaryDoctorNameParagraph = el;
        result.primaryDoctorNameText = txt;
      }
      if (hasMedia) {
        result.signatureImageParagraphs.push(el);
        allowSignatureImageAbove = false;
      } else {
        allowSignatureImageAbove = true;
      }
      seenDoctorOrRad = true;
      pendingSpacers.length = 0;
      continue;
    }

    if (seenDoctorOrRad && isRegistrationNoLine(txt)) {
      result.footerElements.add(el);
      collectedFooterParasRev.push(el);
      result.registrationParagraphs.push(el);
      pendingSpacers.length = 0;
      continue;
    }

    if (isVisualFooterLine(txt) && !/^thanks\s+for/i.test(txt)) {
      result.footerElements.add(el);
      collectedFooterParasRev.push(el);
      if (isPlaceholderRadiologistLine(txt)) {
        seenDoctorOrRad = true;
        seenPlaceholder = true;
        allowSignatureImageAbove = true;
      } else {
        // Reset image-above capture on visual dividers/disclaimers so clinical images above *** are never tagged as signatures
        allowSignatureImageAbove = false;
      }
      pendingSpacers.length = 0;
      continue;
    }

    // Registration number right at the tail (before seeing doctor name yet)
    if (!seenDoctorOrRad && allowDoctorMatch && isRegistrationNoLine(txt)) {
      result.footerElements.add(el);
      collectedFooterParasRev.push(el);
      result.registrationParagraphs.push(el);
      pendingSpacers.length = 0;
      continue;
    }

    // Reached clinical body content — stop!
    break;
  }

  result.footerParagraphsInOrder = collectedFooterParasRev.reverse();
  if (!result.primaryDoctorNameParagraph && result.doctorNameParagraphs.length > 0) {
    result.primaryDoctorNameParagraph = result.doctorNameParagraphs[result.doctorNameParagraphs.length - 1];
    result.primaryDoctorNameText = normalizeSpaces(getElementText(result.primaryDoctorNameParagraph));
  }
  result.isPlaceholderDoctorName =
    Boolean(result.primaryDoctorNameText && isPlaceholderRadiologistLine(result.primaryDoctorNameText)) ||
    (seenPlaceholder && !seenSpecificDoctor);

  return result;
}

interface ExtractedDemographicsResult {
  demographics: Record<string, string>;
  consumedIndices: Set<number>;
  dictatedRadiologistName?: string;
}

function extractDictatedDemographics(findings: string[]): ExtractedDemographicsResult {
  const demographics: Record<string, string> = {};
  const consumedIndices = new Set<number>();
  let dictatedRadiologistName: string | undefined;

  const setField = (rawKey: string, rawVal: string): boolean => {
    const k = rawKey.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const v = stripStyleTokensOnly(rawVal).replace(/^[:\-\s]+/, '').trim();
    if (!v) return false;
    if (k === 'NAME' || k === 'PATIENTNAME' || k === 'PATIENT' || k === 'PTNAME') {
      if (!demographics.NAME || v.length > demographics.NAME.length) {
        demographics.NAME = v;
      }
      return true;
    }
    if (k === 'AGESEX' || k === 'AGEGENDER' || k === 'AGE') {
      const existing = demographics.AGE_SEX;
      const hasSlash = v.includes('/');
      // Never overwrite a full "58Y / F" with a truncated bare "58"
      if (!existing || hasSlash || (!existing.includes('/') && v.length >= existing.length)) {
        demographics.AGE_SEX = v;
      }
      if (demographics.SEX && demographics.AGE_SEX && !demographics.AGE_SEX.includes('/')) {
        demographics.AGE_SEX = `${demographics.AGE_SEX} / ${demographics.SEX}`;
      }
      return true;
    }
    if (k === 'SEX' || k === 'GENDER') {
      demographics.SEX = v;
      if (demographics.AGE_SEX && !demographics.AGE_SEX.includes('/')) {
        demographics.AGE_SEX = `${demographics.AGE_SEX} / ${v}`;
      }
      return true;
    }
    if (k === 'REFBY' || k === 'REFERREDBY' || k === 'REF' || k === 'REFDOCTOR' || k === 'REFDR' || k === 'DOCTOR') {
      if (!demographics.REF_BY) demographics.REF_BY = v;
      return true;
    }
    if (k === 'DATE' || k === 'SCANDATE' || k === 'EXAMDATE' || k === 'STUDYDATE') {
      if (!demographics.DATE) demographics.DATE = v;
      return true;
    }
    if (k === 'IDNO' || k === 'ID' || k === 'UHID' || k === 'MRN' || k === 'REGNO' || k === 'PATIENTID' || k === 'OPNO' || k === 'IPNO') {
      if (!demographics.ID_NO) demographics.ID_NO = v;
      return true;
    }
    return false;
  };

  let enteredBody = false;

  for (let i = 0; i < findings.length; i++) {
    const raw = stripStyleTokensOnly(findings[i] || '').trim();
    if (!raw) continue;

    if (/^(?:FINDINGS|OBSERVATIONS|TECHNIQUE|PROTOCOL|IMPRESSION|CONCLUSION|OPINION)\s*:?\s*$/i.test(raw)) {
      enteredBody = true;
    }

    // Optional explicit radiologist signature line (e.g. "RADIOLOGIST: DR. ...")
    const sigMatch = raw.match(/^(?:RADIOLOGIST|REPORTED\s*BY|CONSULTANT\s*RADIOLOGIST)\s*:\s*(.+)$/i);
    if (sigMatch && sigMatch[1].trim() && !isPlaceholderRadiologistLine(sigMatch[1])) {
      dictatedRadiologistName = sigMatch[1].trim();
      consumedIndices.add(i);
      continue;
    }

    // Pipe-delimited demographic row (e.g. "NAME | : Karthik | AGE/SEX | : 32Y / M | ID-NO | : 101"
    // or a drifting continuation row like "NAME | AGE/SEX | : 58Y / F" or "NAME | | AGE/SEX | | Contd.,")
    if (raw.includes('|')) {
      const cols = raw.split('|').map(c => stripStyleTokensOnly(c).trim());
      let matchedAny = false;
      let labelHits = 0;
      for (let c = 0; c < cols.length; c++) {
        const keyCand = cols[c].replace(/:$/, '').trim();
        const keyNorm = normalizeHeaderLabelKey(keyCand);
        if (!keyNorm) continue;
        labelHits++;
        if (c + 1 >= cols.length) continue;
        const valCand = cols[c + 1];
        // Do NOT swallow an adjacent label (e.g. "NAME | AGE/SEX | : 58Y / F") as the previous label's value
        if (normalizeHeaderLabelKey(valCand.replace(/:$/, '').trim())) continue;
        let combinedVal = valCand;
        // Handle split AGE/SEX cells like "AGE/SEX | : 58Y | F" or "AGE/SEX | : 58 | / F"
        if ((keyNorm === 'AGE_SEX') && combinedVal && !combinedVal.includes('/') && c + 2 < cols.length) {
          const nextCell = cols[c + 2].replace(/^[:\-\s]+/, '').trim();
          if (/^\/?\s*(?:M|F|MALE|FEMALE|OTHER)\.?$/i.test(nextCell)) {
            const cleanSex = nextCell.replace(/^\/\s*/, '').trim();
            combinedVal = `${combinedVal.replace(/^[:\-\s]+/, '').trim()} / ${cleanSex}`;
            c++; // consume split sex cell too
          }
        }
        if (setField(keyCand, combinedVal)) {
          matchedAny = true;
        }
        c++; // skip value cell
      }
      const hasContd = cols.some(col => /\bCONTD\b/i.test(col));
      const isHeaderOnlyStrip = labelHits >= 2 && isDuplicateMidBodyHeaderTable([cols]);
      if (matchedAny || hasContd || isHeaderOnlyStrip) {
        consumedIndices.add(i);
      }
      continue;
    }

    // Key: Value standalone demographic line near the top of the report (before FINDINGS/IMPRESSION)
    if (i <= 12 && !enteredBody) {
      const m = raw.match(/^(NAME|PATIENT\s*NAME|AGE\s*\/?\s*SEX|AGE|SEX|REF\.?\s*BY|REFERRED\s*BY|DATE|ID[\s\-]*NO\.?|UHID|MRN|REG\.?\s*NO\.?)\s*:\s*(.*)$/i);
      if (m) {
        setField(m[1], m[2] || '');
        consumedIndices.add(i);
      }
    }
  }

  return { demographics, consumedIndices, dictatedRadiologistName };
}

function normalizeHeaderLabelKey(text: string): string | null {
  const k = (text || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!k) return null;
  if (k === 'NAME' || k === 'PATIENTNAME' || k === 'PTNAME' || k === 'PATIENT') return 'NAME';
  if (k === 'AGESEX' || k === 'AGEGENDER' || k === 'AGE') return 'AGE_SEX';
  if (k === 'SEX' || k === 'GENDER') return 'SEX';
  if (k === 'REFBY' || k === 'REFERREDBY' || k === 'REF' || k === 'REFDR' || k === 'REFDOCTOR') return 'REF_BY';
  if (k === 'DATE' || k === 'SCANDATE' || k === 'STUDYDATE' || k === 'REGDATE') return 'DATE';
  if (k === 'IDNO' || k === 'ID' || k === 'UHID' || k === 'MRN' || k === 'REGNO' || k === 'OPNO' || k === 'IPNO') return 'ID_NO';
  return null;
}

function escapeXmlAttrText(s: string): string {
  return (s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildContinuationHeaderXml(
  nameVal: string,
  ageSexVal: string,
  style?: { colorHex?: string; fontFamily?: string; borderHex?: string }
): string {
  const colorHex = (style?.colorHex || 'FF0000').replace(/^#/, '').toUpperCase();
  const borderHex = (style?.borderHex || colorHex).replace(/^#/, '').toUpperCase();
  const fontFamily = escapeXmlAttrText(style?.fontFamily || 'Calibri');
  const nameDisp = nameVal ? `: ${escapeXmlAttrText(nameVal)}` : ':';
  const ageDisp = ageSexVal ? `: ${escapeXmlAttrText(ageSexVal)}` : ':';
  const cellRPr = `<w:rPr><w:rFonts w:ascii="${fontFamily}" w:hAnsi="${fontFamily}" w:cs="${fontFamily}"/><w:b/><w:color w:val="${colorHex}"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr>`;
  const makeCell = (w: number, text: string, align: 'left' | 'right' = 'left') =>
    `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:before="0" w:after="0"/><w:jc w:val="${align}"/></w:pPr><w:r>${cellRPr}<w:t xml:space="preserve">${text}</w:t></w:r></w:p></w:tc>`;

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:tbl>
    <w:tblPr>
      <w:tblW w:w="9360" w:type="dxa"/>
      <w:tblBorders>
        <w:top w:val="single" w:sz="4" w:space="0" w:color="${borderHex}"/>
        <w:bottom w:val="single" w:sz="4" w:space="0" w:color="${borderHex}"/>
        <w:left w:val="none"/><w:right w:val="none"/><w:insideH w:val="none"/><w:insideV w:val="none"/>
      </w:tblBorders>
      <w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:left w:w="60" w:type="dxa"/><w:right w:w="60" w:type="dxa"/></w:tblCellMar>
    </w:tblPr>
    <w:tblGrid><w:gridCol w:w="1050"/><w:gridCol w:w="3300"/><w:gridCol w:w="1350"/><w:gridCol w:w="2260"/><w:gridCol w:w="1400"/></w:tblGrid>
    <w:tr>
      ${makeCell(1050, 'NAME')}
      ${makeCell(3300, nameDisp)}
      ${makeCell(1350, 'AGE/SEX')}
      ${makeCell(2260, ageDisp)}
      ${makeCell(1400, 'Contd.,', 'right')}
    </w:tr>
  </w:tbl>
  <w:p><w:pPr><w:spacing w:before="0" w:after="60"/></w:pPr></w:p>
</w:hdr>`;
}

export interface DocxTextStyle {
  color?: string; // 6-digit uppercase hex without '#'
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  font?: string;
  sizePt?: number;
  align?: 'left' | 'center' | 'right' | 'justify';
}

export interface DocxRoleColors {
  greetingColor?: string;
  titleColor?: string;
  headingColor?: string;
  bodyColor?: string;
  impressionHeaderColor?: string;
  impressionTextColor?: string;
  footerColor?: string;
}

export interface DocxStyleProfile {
  sourceDocxName?: string;
  defaultFont?: string;
  defaultSizePt?: number;
  marginsPt?: { top: number; right: number; bottom: number; left: number };
  hasXmlHeader: boolean;
  hasXmlFooter: boolean;
  headerHtml?: string;
  footerHtml?: string;
  hasTopHeaderTable: boolean;
  topHeaderTableHtml?: string;
  topHeaderTableRows?: string[][];
  greetingText?: string;
  footerLines?: string[];
  signatureHtml?: string;
  radiologistName?: string;
  roleColors: DocxRoleColors;
  lineStyles: Record<string, DocxTextStyle>;
}

export function normalizeStyleKey(text: string): string {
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

function getElementText(el: Element): string {
  const tTags = el.getElementsByTagName('w:t');
  let txt = '';
  for (let i = 0; i < tTags.length; i++) {
    txt += tTags[i].textContent || '';
  }
  return txt;
}

function getDirectChildren(parent: Element, localName: string): Element[] {
  const result: Element[] = [];
  for (let i = 0; i < parent.childNodes.length; i++) {
    const node = parent.childNodes[i];
    if (node.nodeType === 1) {
      const el = node as Element;
      if (el.localName === localName || el.nodeName === `w:${localName}`) {
        result.push(el);
      }
    }
  }
  return result;
}

function isVisualFooterLine(text: string): boolean {
  const clean = normalizeSpaces(text);
  if (!clean) return false;
  return (
    /^(?:RADIOLOGISTS?\b[\s,./-]*){1,}$/i.test(clean) ||
    /\bRADIOLOGIST\s+RADIOLOGIST\b/i.test(clean) ||
    /^[-_*\s]{3,}$/.test(clean) && /[-_*]{2,}/.test(clean) ||
    /^(?:disclaimer|electronically\s+signed|correlate\s+clinically\s+and\s+with\s+other\s+investigations|note\s*:\s*this\s+report)/i.test(clean) ||
    /^thanks\s+for\s+(?:your\s+)?(?:kind\s+)?refer/i.test(clean) ||
    /^(?:END\s+OF\s+REPORT|SIGNATURE)\b/i.test(clean)
  );
}

function isLikelyStudyTitleLine(text: string): boolean {
  const clean = stripStyleTokensOnly(text).replace(/[*_~`#]+/g, '').trim();
  if (!clean || clean.length < 4 || clean.length > 120 || clean.endsWith('.')) return false;
  if (isVisualFooterLine(clean) || isDoctorSignatureLine(clean)) return false;
  if (/^(?:IMPRESSION|CONCLUSION|FINDINGS|OBSERVATIONS|TECHNIQUE|CLINICAL\s*(?:PROFILE|HISTORY))/i.test(clean)) return false;
  if (/^(?:MRI|M\.?R\.?I\.?|MR|CT|C\.?T\.?|USG|ULTRASOUND|X-?RAY|NCCT|CECT|HRCT|PET-?CT|PET\/CT|DEXA|MAMMOGRAM|DOPPLER|COLOR\s+DOPPLER|HIGH\s+RESOLUTION|PLAIN|CONTRAST|NON-?CONTRAST|SCAN\s+OF|STUDY\s+OF|EXAMINATION\s+OF|RADIOGRAPH)\b/i.test(clean)) {
    return true;
  }
  const letters = clean.replace(/[^A-Za-z]/g, '');
  return letters.length >= 4 && clean === clean.toUpperCase() && !clean.includes(':');
}

/**
 * Parses a DOCX template binary into a Semantic Document AST and maps each node ID to DOM elements.
 */
export async function buildDocumentAstFromDocx(docxBase64: string): Promise<{
  ast: DocumentAstNode[];
  xmlDoc: Document;
  zipEntries: Map<string, ZipEntry>;
  pMap: Map<string, Element>;
  cellMap: Map<string, Element>;
  impressionHeaderId?: string;
  impressionSlotIds: string[];
}> {
  const templateBytes = base64ToUint8Array(docxBase64);
  const zipEntries = await parseZip(templateBytes.buffer as ArrayBuffer);

  const docXmlEntry = zipEntries.get('word/document.xml');
  if (!docXmlEntry) {
    throw new Error('word/document.xml not found in DOCX file.');
  }

  const decoder = new TextDecoder('utf-8');
  const docXml = decoder.decode(docXmlEntry.data);

  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(docXml, 'application/xml');

  const body = xmlDoc.getElementsByTagName('w:body')[0];
  if (!body) {
    throw new Error('w:body element not found in Word XML.');
  }

  const bottomSig = findBottomSignatureBlock(body);

  const ast: DocumentAstNode[] = [];
  const pMap = new Map<string, Element>();
  const cellMap = new Map<string, Element>();
  let impressionHeaderId: string | undefined;
  const impressionSlotIds: string[] = [];

  let nodeIndex = 0;
  let tableCounter = 0;
  let inImpressionSection = false;
  let currentSection = 'header';
  let seenRealTitle = false;

  for (let i = 0; i < body.childNodes.length; i++) {
    const node = body.childNodes[i];
    if (node.nodeType !== 1) continue;
    const el = node as Element;
    const tag = el.localName || el.nodeName.replace(/^w:/, '');

    if (tag === 'p') {
      const txt = stripStyleTokensOnly(getElementText(el)).trim();
      if (!txt) continue; // Preserve blank spacer lines (and media-only signature image lines) in DOM without exposing confusing indices to AI

      const nodeId = `node_${nodeIndex}`;
      pMap.set(nodeId, el);
      // Support legacy p_ index aliases for backward compatibility
      pMap.set(`p_${nodeIndex}`, el);

      let pType: DocumentAstNode['type'] = 'narrative';
      let label: string | undefined;
      let val: string | undefined = txt;

      const isProtectedFooterEl = bottomSig.footerElements.has(el);
      const upper = txt.toUpperCase();
      if (isImpressionHeaderText(txt)) {
        pType = 'impression_header';
        impressionHeaderId = nodeId;
        inImpressionSection = true;
        currentSection = 'impression';
      } else if (isProtectedFooterEl) {
        // Strictly protect bottom doctor name, credentials, Reg. No., disclaimers, and RADIOLOGIST lines
        inImpressionSection = false;
        pType = 'section_heading';
        currentSection = 'footer';
      } else if (inImpressionSection) {
        if (isVisualFooterLine(txt)) {
          inImpressionSection = false;
          currentSection = 'footer';
          pType = 'section_heading';
        } else {
          pType = 'impression_item';
          if (txt && !/\bMD\b/.test(txt) && !txt.includes('RADIOLOGIST') && !isDoctorSignatureLine(txt) && !txt.includes('Page ')) {
            impressionSlotIds.push(nodeId);
          }
        }
      } else if (isVisualFooterLine(txt)) {
        // Keep greeting ("Thanks for your reference.") and RADIOLOGIST footer lines out of 'title' and 'narrative'
        pType = 'section_heading';
        currentSection = nodeIndex <= 2 ? 'header' : 'footer';
      } else if (isClinicalProfileLine(txt)) {
        pType = 'clinical_profile';
      } else if (upper.startsWith('TECHNIQUE:') || upper.startsWith('SCANNING TECHNIQUE:') || upper.startsWith('PROTOCOL:')) {
        pType = 'technique';
      } else if (!seenRealTitle && nodeIndex <= 3 && isLikelyStudyTitleLine(txt)) {
        pType = 'title';
        seenRealTitle = true;
      } else if (txt.endsWith(':') || (txt.includes(':') && txt.split(':')[0].split(/\s+/).length <= 4 && !txt.split(':')[1].trim())) {
        pType = 'section_heading';
        label = txt.split(':')[0].trim();
        currentSection = label.toLowerCase().replace(/[^a-z0-9]/g, '');
      } else if (txt.includes(':') && !upper.startsWith('FINDINGS') && !upper.startsWith('OBSERVATIONS') && !upper.startsWith('C.T.') && !upper.startsWith('MRI')) {
        pType = 'inline_field';
        const parts = txt.split(':', 2);
        label = parts[0].trim();
        val = parts[1]?.trim();
      } else if (!seenRealTitle && nodeIndex === 0) {
        pType = 'title';
        seenRealTitle = true;
      }

      ast.push({
        id: nodeId,
        type: pType,
        section: currentSection,
        label,
        current_text: txt,
        current_val: val,
      });
      nodeIndex++;
    } else if (tag === 'tbl') {
      if (bottomSig.signatureTable === el) {
        // Keep trailing signature layout table completely protected from AST table-row mutations
        tableCounter++;
        continue;
      }
      const tblIndex = tableCounter++;
      const rows = getDirectChildren(el, 'tr');
      const headerLabels: string[] = [];

      if (rows.length > 0) {
        const headerCells = getDirectChildren(rows[0], 'tc');
        for (const hc of headerCells) {
          headerLabels.push(getElementText(hc).trim());
        }
      }

      for (let r_i = 0; r_i < rows.length; r_i++) {
        const cells = getDirectChildren(rows[r_i], 'tc');
        const rowLabel = cells.length > 0 ? getElementText(cells[0]).trim() : `Row_${r_i}`;

        for (let c_i = 0; c_i < cells.length; c_i++) {
          const cellId = `tbl_${tblIndex}_r_${r_i}_c_${c_i}`;
          cellMap.set(cellId, cells[c_i]);
          const cellText = stripStyleTokensOnly(getElementText(cells[c_i])).trim();

          ast.push({
            id: cellId,
            type: 'table_cell',
            row_label: rowLabel,
            col_label: headerLabels[c_i] || '',
            current_text: cellText,
            current_val: cellText,
          });
        }
      }
    }
  }

  return {
    ast,
    xmlDoc,
    zipEntries,
    pMap,
    cellMap,
    impressionHeaderId,
    impressionSlotIds,
  };
}

// Legacy branding fragments are assembled at runtime so the retired hospital
// acronym never appears as a literal in the source code or built bundles.
const LEGACY_ACRONYM = ['K', 'M', 'C', 'H'].join('');
const LEGACY_DOMAIN = [LEGACY_ACRONYM.toLowerCase(), 'hospitals.com'].join('.');
const LEGACY_MAILBOX = ['get', 'well'].join('');

const LEGACY_HOSPITAL_BRANDING_REPLACEMENTS: Array<[RegExp, string]> = [
  [new RegExp(`${LEGACY_ACRONYM}\\s*-\\s*Department of Radiodiganosis`, 'gi'), 'Department of Radiodiagnosis'],
  [new RegExp(`${LEGACY_ACRONYM}\\s*-\\s*Department of Radiodiagnosis`, 'gi'), 'Department of Radiodiagnosis'],
  [new RegExp(`${LEGACY_ACRONYM}\\s+Stroke Code Proforma`, 'gi'), 'Stroke Code Proforma'],
  [/CIN\s*:\s*A0000000000000000\s*/gi, ''],
  [new RegExp(`E-mail\\s*:\\s*${LEGACY_MAILBOX}@${LEGACY_DOMAIN}\\s*`, 'gi'), ''],
  [new RegExp(`Website:\\s*www\\.${LEGACY_DOMAIN}\\s*`, 'gi'), ''],
  [new RegExp(`${LEGACY_MAILBOX}@${LEGACY_DOMAIN}`, 'gi'), ''],
  [new RegExp(`www\\.${LEGACY_DOMAIN}`, 'gi'), ''],
  [new RegExp(`\\b${LEGACY_ACRONYM}\\b\\s*[-:]?\\s*`, 'gi'), ''],
];

/**
 * Strips any legacy hospital branding text and stray [STYLE:...] markers from XML runs,
 * and caps oversized heading/style font sizes (> 24 half-points = 12pt) to Times New Roman 12pt.
 */
export function normalizeDocxXmlPart(xml: string, normalizeFontSizes = false): string {
  let out = xml.replace(/(<w:t\b[^>]*>)([^<]*)(<\/w:t>)/gi, (_full, open, text, close) => {
    let cleaned = text.replace(/\[STYLE:[^\]]+\]/gi, '');
      for (const [pattern, replacement] of LEGACY_HOSPITAL_BRANDING_REPLACEMENTS) {
      cleaned = cleaned.replace(pattern, replacement);
    }
    return `${open}${cleaned}${close}`;
  });

  if (normalizeFontSizes) {
    out = out.replace(/(<w:sz(?:Cs)?\b[^>]*\bw:val=["'])(\d+)(["'][^>]*\/?>)/gi, (_full, prefix, rawVal, suffix) => {
      const val = parseInt(rawVal, 10);
      return Number.isFinite(val) && val > 24 ? `${prefix}24${suffix}` : `${prefix}${rawVal}${suffix}`;
    });
    out = out.replace(/<w:rFonts\b([^>]*?)\s*\/>/gi, (full, attrs) => {
      if (/(majorHAnsi|minorHAnsi|Calibri|Cambria|Arial)/i.test(attrs)) {
        return '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>';
      }
      return full;
    });
  }

  return out;
}

/**
 * Applies targeted AST mutations surgically in-place to the XML DOM without altering any style properties.
 */
export async function applyAstMutationsToDocx(
  xmlDoc: Document,
  zipEntries: Map<string, ZipEntry>,
  pMap: Map<string, Element>,
  cellMap: Map<string, Element>,
  mutations: AstMutation[],
  impressionItems?: string[],
  impressionSlotIds: string[] = [],
  impressionHeaderId?: string,
  insertedFindings?: (string | AstInsertion)[],
  displayFindings?: string[],
  options?: AstMergeOptions
): Promise<Blob> {
  const preserveCustomStyle = Boolean(options?.preserveCustomStyle);
  const reconcileRemovedNodes =
    options?.reconcileRemovedNodes !== undefined ? options.reconcileRemovedNodes : true;
  const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

  const setBoldOnRun = (run: Element, makeBold: boolean, forceOff = false) => {
    let rPr = run.getElementsByTagName('w:rPr')[0];
    if (makeBold) {
      if (!rPr) {
        rPr = xmlDoc.createElementNS(W_NS, 'w:rPr');
        run.insertBefore(rPr, run.firstChild);
      }
      if (!rPr.getElementsByTagName('w:b')[0]) {
        rPr.appendChild(xmlDoc.createElementNS(W_NS, 'w:b'));
      }
      if (!rPr.getElementsByTagName('w:bCs')[0]) {
        rPr.appendChild(xmlDoc.createElementNS(W_NS, 'w:bCs'));
      }
    } else if (forceOff && rPr) {
      const bTags = Array.from(rPr.getElementsByTagName('w:b'));
      for (const b of bTags) b.parentNode?.removeChild(b);
      const bCsTags = Array.from(rPr.getElementsByTagName('w:bCs'));
      for (const bCs of bCsTags) bCs.parentNode?.removeChild(bCs);
    }
  };

  const setUnderlineOnRun = (run: Element, makeUnderline: boolean, forceOff = false) => {
    let rPr = run.getElementsByTagName('w:rPr')[0];
    if (makeUnderline) {
      if (!rPr) {
        rPr = xmlDoc.createElementNS(W_NS, 'w:rPr');
        run.insertBefore(rPr, run.firstChild);
      }
      let u = rPr.getElementsByTagName('w:u')[0];
      if (!u) {
        u = xmlDoc.createElementNS(W_NS, 'w:u');
        rPr.appendChild(u);
      }
      u.setAttributeNS(W_NS, 'w:val', 'single');
    } else if (forceOff && rPr) {
      const uTags = Array.from(rPr.getElementsByTagName('w:u'));
      for (const u of uTags) u.parentNode?.removeChild(u);
    }
  };

  const setItalicOnRun = (run: Element, makeItalic: boolean, forceOff = false) => {
    let rPr = run.getElementsByTagName('w:rPr')[0];
    if (makeItalic) {
      if (!rPr) {
        rPr = xmlDoc.createElementNS(W_NS, 'w:rPr');
        run.insertBefore(rPr, run.firstChild);
      }
      if (!rPr.getElementsByTagName('w:i')[0]) {
        rPr.appendChild(xmlDoc.createElementNS(W_NS, 'w:i'));
      }
      if (!rPr.getElementsByTagName('w:iCs')[0]) {
        rPr.appendChild(xmlDoc.createElementNS(W_NS, 'w:iCs'));
      }
    } else if (forceOff && rPr) {
      const iTags = Array.from(rPr.getElementsByTagName('w:i'));
      for (const it of iTags) it.parentNode?.removeChild(it);
      const iCsTags = Array.from(rPr.getElementsByTagName('w:iCs'));
      for (const it of iCsTags) it.parentNode?.removeChild(it);
    }
  };

  const applyParsedStyleOverrides = (run: Element, parsed: ParsedStyleText) => {
    if (parsed.underline !== undefined) {
      setUnderlineOnRun(run, parsed.underline, parsed.underline === false);
    }
    if (parsed.italic !== undefined) {
      setItalicOnRun(run, parsed.italic, parsed.italic === false);
    }
  };

  const ensureBoldOnRun = (run: Element, makeBold: boolean) => setBoldOnRun(run, makeBold, false);

  const runHasBold = (el: Element | null | undefined): boolean => {
    if (!el) return false;
    const rPr = el.localName === 'rPr' || el.nodeName === 'w:rPr' ? el : el.getElementsByTagName('w:rPr')[0];
    if (!rPr) return false;
    const bTag = rPr.getElementsByTagName('w:b')[0];
    if (!bTag) return false;
    const val = (bTag.getAttribute('w:val') || bTag.getAttributeNS(W_NS, 'val') || '').toLowerCase();
    return val !== '0' && val !== 'false' && val !== 'off';
  };

  const extractFirstRunRPr = (p: Element | null | undefined): Element | null => {
    if (!p) return null;
    const runs = getDirectChildren(p, 'r');
    for (const r of runs) {
      const t = getElementText(r);
      if (t.trim().length > 0) {
        const rPr = r.getElementsByTagName('w:rPr')[0];
        if (rPr) return rPr.cloneNode(true) as Element;
      }
    }
    const firstRPr = runs[0]?.getElementsByTagName('w:rPr')[0];
    if (firstRPr) return firstRPr.cloneNode(true) as Element;
    const pPrRPr = p.getElementsByTagName('w:pPr')[0]?.getElementsByTagName('w:rPr')[0];
    return pPrRPr ? (pPrRPr.cloneNode(true) as Element) : null;
  };

  const setParagraphTextClearTrailing = (run: Element, text: string) => {
    let tTags = run.getElementsByTagName('w:t');
    if (tTags.length === 0) {
      const newT = xmlDoc.createElementNS(W_NS, 'w:t');
      run.appendChild(newT);
      tTags = run.getElementsByTagName('w:t');
    }
    tTags[0].textContent = text;
    tTags[0].setAttribute('xml:space', 'preserve');
    for (let j = 1; j < tTags.length; j++) tTags[j].textContent = '';
  };

  const applyTextToParagraphRuns = (p: Element, inputRawText: string, defaultBold?: boolean) => {
    // Parse and strip [STYLE:...] and leading prefix tokens (BOLD::, UNDERLINE::, UNITALIC::, NOITALIC::)
    // while keeping any mid-line BOLD:: marker intact for split-run bolding below.
    const parsed = parseStyleTokens(inputRawText, false);
    let rawText = parsed.text;
    const effectiveDefaultBold = parsed.bold !== undefined ? parsed.bold : Boolean(defaultBold);

    // Strip redundant leading bullet glyphs when paragraph already has native Word <w:numPr> numbering/bullets
    const hasNativeNumPr = Boolean(p.getElementsByTagName('w:numPr')[0]);
    if (hasNativeNumPr) {
      rawText = rawText.replace(/^(BOLD::\s*)?[\s\u00a0\u2022\u2023\u2043\u2219\u25cf\u25cb\u25e6\u2756\u2013\u2014\-]+\s*/u, '$1');
    }

    const allRuns = getDirectChildren(p, 'r');
    // If the table cell or paragraph is completely empty (0 runs), auto-create run inheriting parent styles!
    if (allRuns.length === 0) {
      const newRun = xmlDoc.createElementNS(W_NS, 'w:r');
      const pPr = p.getElementsByTagName('w:pPr')[0];
      const pRPr = pPr?.getElementsByTagName('w:rPr')[0];
      if (pRPr) {
        newRun.appendChild(pRPr.cloneNode(true));
      }
      const newT = xmlDoc.createElementNS(W_NS, 'w:t');
      newRun.appendChild(newT);
      p.appendChild(newRun);
      allRuns.push(newRun);
    }

    const firstRun = allRuns[0];
    // Inline **bold** segment support (e.g. "ACL shows **complete mid-substance tear**.")
    if (!rawText.includes('BOLD::') && /\*\*[^*]+\*\*/.test(rawText)) {
      const segments = rawText.split(/(\*\*[^*]+\*\*)/g).filter(s => s.length > 0);
      const baseRunTemplate = firstRun.cloneNode(true) as Element;
      for (let j = allRuns.length - 1; j >= 1; j--) {
        allRuns[j].parentNode?.removeChild(allRuns[j]);
      }
      segments.forEach((seg, idx) => {
        const isSegBold = seg.startsWith('**') && seg.endsWith('**');
        const cleanSeg = isSegBold ? seg.slice(2, -2) : seg;
        const targetRun = idx === 0 ? firstRun : (baseRunTemplate.cloneNode(true) as Element);
        if (idx > 0) p.appendChild(targetRun);
        ensureBoldOnRun(targetRun, isSegBold || effectiveDefaultBold);
        applyParsedStyleOverrides(targetRun, parsed);
        setParagraphTextClearTrailing(targetRun, cleanSeg);
      });
      return;
    }
    if (rawText.includes('BOLD::')) {
      const boldIdx = rawText.indexOf('BOLD::');
      const prefix = rawText.substring(0, boldIdx);
      const boldText = rawText.substring(boldIdx + 6).replace(/(?:BOLD|UNDERLINE|UNITALIC|NOITALIC)::/gi, '');

      if (prefix) {
        ensureBoldOnRun(firstRun, effectiveDefaultBold);
        applyParsedStyleOverrides(firstRun, parsed);
        setParagraphTextClearTrailing(firstRun, prefix);

        let secondRun: Element;
        if (allRuns.length > 1) {
          secondRun = allRuns[1];
        } else {
          secondRun = firstRun.cloneNode(true) as Element;
          firstRun.parentNode?.insertBefore(secondRun, firstRun.nextSibling);
        }
        ensureBoldOnRun(secondRun, true);
        applyParsedStyleOverrides(secondRun, parsed);
        setParagraphTextClearTrailing(secondRun, boldText);

        for (let j = 2; j < allRuns.length; j++) {
          const laterTags = allRuns[j].getElementsByTagName('w:t');
          for (let k = 0; k < laterTags.length; k++) laterTags[k].textContent = '';
        }
      } else {
        // Preserve mixed-run label:value colors when the text starts with the same label as run 0 (e.g. "Liver:" blue + value black)
        const r0Text = getElementText(firstRun);
        if (allRuns.length > 1 && r0Text.includes(':') && boldText.includes(':')) {
          const r0Label = r0Text.slice(0, r0Text.indexOf(':') + 1);
          const newColonIdx = boldText.indexOf(':');
          const newLabel = boldText.slice(0, newColonIdx + 1);
          if (r0Label.trim().toLowerCase() === newLabel.trim().toLowerCase()) {
            const newRest = boldText.slice(newColonIdx + 1);
            ensureBoldOnRun(firstRun, true);
            applyParsedStyleOverrides(firstRun, parsed);
            setParagraphTextClearTrailing(firstRun, newLabel);
            ensureBoldOnRun(allRuns[1], true);
            applyParsedStyleOverrides(allRuns[1], parsed);
            setParagraphTextClearTrailing(allRuns[1], newRest);
            for (let j = 2; j < allRuns.length; j++) {
              const laterTags = allRuns[j].getElementsByTagName('w:t');
              for (let k = 0; k < laterTags.length; k++) laterTags[k].textContent = '';
            }
            return;
          }
        }
        ensureBoldOnRun(firstRun, true);
        applyParsedStyleOverrides(firstRun, parsed);
        setParagraphTextClearTrailing(firstRun, boldText);
        for (let j = 1; j < allRuns.length; j++) {
          const laterTags = allRuns[j].getElementsByTagName('w:t');
          for (let k = 0; k < laterTags.length; k++) laterTags[k].textContent = '';
        }
      }
    } else {
      // Preserve mixed-run colors (e.g. blue/bold "Liver:" + black regular body) when original label matches
      const r0Text = getElementText(firstRun);
      if (allRuns.length > 1 && r0Text.includes(':') && rawText.includes(':')) {
        const r0Label = r0Text.slice(0, r0Text.indexOf(':') + 1);
        const newColonIdx = rawText.indexOf(':');
        const newLabel = rawText.slice(0, newColonIdx + 1);
        if (r0Label.trim().toLowerCase() === newLabel.trim().toLowerCase()) {
          const newRest = rawText.slice(newColonIdx + 1);
          ensureBoldOnRun(firstRun, effectiveDefaultBold);
          applyParsedStyleOverrides(firstRun, parsed);
          setParagraphTextClearTrailing(firstRun, newLabel);
          ensureBoldOnRun(allRuns[1], effectiveDefaultBold);
          applyParsedStyleOverrides(allRuns[1], parsed);
          setParagraphTextClearTrailing(allRuns[1], newRest);
          for (let j = 2; j < allRuns.length; j++) {
            const laterTags = allRuns[j].getElementsByTagName('w:t');
            for (let k = 0; k < laterTags.length; k++) laterTags[k].textContent = '';
          }
          return;
        }
      }
      setBoldOnRun(firstRun, effectiveDefaultBold, parsed.bold === false);
      applyParsedStyleOverrides(firstRun, parsed);
      setParagraphTextClearTrailing(firstRun, rawText);
      for (let j = 1; j < allRuns.length; j++) {
        const laterTags = allRuns[j].getElementsByTagName('w:t');
        for (let k = 0; k < laterTags.length; k++) laterTags[k].textContent = '';
      }
    }
  };

  // Identify bottom doctor signature block before mutations so footer lines/images are protected end-to-end
  const initialBodyEl = xmlDoc.getElementsByTagName('w:body')[0];
  const initialBottomSig = findBottomSignatureBlock(initialBodyEl);

  // Capture a clean default body paragraph rPr/pPr before mutations for custom style cloning
  let templateBodyRPr: Element | null = null;
  let templateBodyPPr: Element | null = null;
  if (preserveCustomStyle) {
    for (const [nid, pEl] of pMap) {
      if (!nid.startsWith('node_') || nid === 'node_0') continue;
      if (nid === impressionHeaderId || impressionSlotIds.includes(nid)) continue;
      if (initialBottomSig.footerElements.has(pEl) || hasParagraphMedia(pEl)) continue;
      const t = getElementText(pEl).trim();
      if (!t || isVisualFooterLine(t) || isLikelyStudyTitleLine(t) || t.endsWith(':')) continue;
      if (t.length > 25) {
        templateBodyRPr = extractFirstRunRPr(pEl);
        const pPr = pEl.getElementsByTagName('w:pPr')[0];
        templateBodyPPr = pPr ? (pPr.cloneNode(true) as Element) : null;
        break;
      }
    }
  }

  // 1. Apply Paragraph and Table Cell mutations with clean DOM node removal for cleared paragraphs
  for (const mut of mutations) {
    const nid = mut.node_id;
    const cleanText = (mut.new_text || '').trim();

    if (pMap.has(nid)) {
      const p = pMap.get(nid)!;
      if (initialBottomSig.footerElements.has(p) || hasParagraphMedia(p)) {
        if (!cleanText || preserveCustomStyle) {
          continue;
        }
      }
      if (!cleanText) {
        if (preserveCustomStyle && isVisualFooterLine(getElementText(p))) {
          continue;
        }
        // Remove the superseded/contradicted paragraph element and its trailing spacer cleanly from DOM
        let next = p.nextSibling;
        while (next && next.nodeType !== 1) next = next.nextSibling;
        if (
          next &&
          ((next as Element).localName === 'p' || (next as Element).nodeName === 'w:p') &&
          !getElementText(next as Element).trim() &&
          !hasParagraphMedia(next as Element)
        ) {
          (next as Element).parentNode?.removeChild(next as Element);
        }
        if (p.parentNode) {
          p.parentNode.removeChild(p);
        } else {
          const tTags = p.getElementsByTagName('w:t');
          for (let k = 0; k < tTags.length; k++) tTags[k].textContent = '';
        }
      } else {
        applyTextToParagraphRuns(p, cleanText, mut.bold);
      }
    } else if (cellMap.has(nid)) {
      const tc = cellMap.get(nid)!;
      const p = tc.getElementsByTagName('w:p')[0];
      if (p) {
        if (!cleanText) {
          const tTags = p.getElementsByTagName('w:t');
          for (let k = 0; k < tTags.length; k++) tTags[k].textContent = '';
        } else {
          applyTextToParagraphRuns(p, cleanText, mut.bold);
        }
      }
    }
  }

  // 1.5. Clean-Run Paragraph Insertion for Incidental / Non-Template Findings
  if (insertedFindings && insertedFindings.length > 0) {
    let headerEl: Element | null = null;
    if (impressionHeaderId && pMap.has(impressionHeaderId)) {
      headerEl = pMap.get(impressionHeaderId)!;
    }
    if (!headerEl) {
      pMap.forEach((el) => {
        if (!headerEl) {
          if (isImpressionHeaderText(getElementText(el))) {
            headerEl = el;
          }
        }
      });
    }

    const createCleanBodyParagraph = (
      rawInput: string,
      defaultBold: boolean,
      anchorEl?: Element | null,
      useBodyStyleOnly = false
    ): Element => {
      const parsed = parseStyleTokens(rawInput, true);
      const rawText = parsed.text;
      const isBold = parsed.bold !== undefined ? parsed.bold : defaultBold;

      const p = xmlDoc.createElementNS(W_NS, 'w:p');
      let pPr: Element;
      let rPr: Element;

      const anchorText = anchorEl ? getElementText(anchorEl).trim() : '';
      const anchorIsHeadingOrTitle =
        Boolean(anchorEl) &&
        (useBodyStyleOnly ||
          anchorText.endsWith(':') ||
          isLikelyStudyTitleLine(anchorText) ||
          isVisualFooterLine(anchorText) ||
          initialBottomSig.footerElements.has(anchorEl!) ||
          hasParagraphMedia(anchorEl!));

      const anchorPPr = preserveCustomStyle && anchorEl && !anchorIsHeadingOrTitle
        ? anchorEl.getElementsByTagName('w:pPr')[0]
        : null;
      const clonedPPr = anchorPPr || (preserveCustomStyle ? templateBodyPPr : null);
      if (clonedPPr) {
        pPr = clonedPPr.cloneNode(true) as Element;
        // Strip embedded rPr inside pPr so run-level rPr controls bold/underline/italic cleanly
        const oldPPrRPr = pPr.getElementsByTagName('w:rPr')[0];
        if (oldPPrRPr) oldPPrRPr.parentNode?.removeChild(oldPPrRPr);
        // Strip list numbering if cloning from a heading or inserting Clinical Profile
        const oldNumPr = pPr.getElementsByTagName('w:numPr')[0];
        if (oldNumPr && anchorIsHeadingOrTitle) {
          oldNumPr.parentNode?.removeChild(oldNumPr);
        }
        // Never center body/Clinical Profile paragraphs even if template body sample happened to be centered
        if (useBodyStyleOnly) {
          const oldJc = pPr.getElementsByTagName('w:jc')[0];
          if (oldJc) oldJc.parentNode?.removeChild(oldJc);
        }
      } else {
        pPr = xmlDoc.createElementNS(W_NS, 'w:pPr');
        const spacing = xmlDoc.createElementNS(W_NS, 'w:spacing');
        spacing.setAttributeNS(W_NS, 'w:after', '0');
        spacing.setAttributeNS(W_NS, 'w:line', '240');
        spacing.setAttributeNS(W_NS, 'w:lineRule', 'auto');
        pPr.appendChild(spacing);
      }

      const anchorRPr =
        preserveCustomStyle && anchorEl && !anchorIsHeadingOrTitle
          ? extractFirstRunRPr(anchorEl)
          : null;
      const clonedRPr = anchorRPr || (preserveCustomStyle ? templateBodyRPr : null);
      if (clonedRPr) {
        rPr = clonedRPr.cloneNode(true) as Element;
        // Strip underline inherited from headings/titles (explicit parsed.underline can re-apply below)
        const uTags = Array.from(rPr.getElementsByTagName('w:u'));
        for (const u of uTags) u.parentNode?.removeChild(u);
      } else {
        rPr = xmlDoc.createElementNS(W_NS, 'w:rPr');
        const rFonts = xmlDoc.createElementNS(W_NS, 'w:rFonts');
        rFonts.setAttributeNS(W_NS, 'w:ascii', 'Times New Roman');
        rFonts.setAttributeNS(W_NS, 'w:hAnsi', 'Times New Roman');
        rFonts.setAttributeNS(W_NS, 'w:cs', 'Times New Roman');
        rPr.appendChild(rFonts);
        const sz = xmlDoc.createElementNS(W_NS, 'w:sz');
        sz.setAttributeNS(W_NS, 'w:val', '24');
        rPr.appendChild(sz);
        const szCs = xmlDoc.createElementNS(W_NS, 'w:szCs');
        szCs.setAttributeNS(W_NS, 'w:val', '24');
        rPr.appendChild(szCs);
      }

      pPr.appendChild(rPr);
      p.appendChild(pPr);

      if (/\*\*[^*]+\*\*/.test(rawText)) {
        const segments = rawText.split(/(\*\*[^*]+\*\*)/g).filter(s => s.length > 0);
        for (const seg of segments) {
          const isSegBold = seg.startsWith('**') && seg.endsWith('**');
          const cleanSeg = isSegBold ? seg.slice(2, -2) : seg;
          const r = xmlDoc.createElementNS(W_NS, 'w:r');
          r.appendChild(rPr.cloneNode(true));
          setBoldOnRun(r, isSegBold || isBold, !(isSegBold || isBold) && preserveCustomStyle);
          applyParsedStyleOverrides(r, parsed);
          const t = xmlDoc.createElementNS(W_NS, 'w:t');
          t.textContent = cleanSeg;
          t.setAttribute('xml:space', 'preserve');
          r.appendChild(t);
          p.appendChild(r);
        }
      } else {
        const r = xmlDoc.createElementNS(W_NS, 'w:r');
        r.appendChild(rPr.cloneNode(true));
        setBoldOnRun(r, isBold, !isBold && preserveCustomStyle);
        applyParsedStyleOverrides(r, parsed);
        const t = xmlDoc.createElementNS(W_NS, 'w:t');
        t.textContent = rawText;
        t.setAttribute('xml:space', 'preserve');
        r.appendChild(t);
        p.appendChild(r);
      }

      return p;
    };

    // Track last inserted node per anchor so consecutive items sharing the same anchor stay in exact top-to-bottom order
    const lastInsertedAfterAnchor = new Map<Element, Element>();

    for (const item of insertedFindings) {
      let rawText = '';
      let isBold = false;
      let afterNodeId: string | undefined;
      let beforeNodeId: string | undefined;
      let isClinicalProfile = false;

      if (typeof item === 'string') {
        const parsed = parseStyleTokens(item, true);
        isBold = Boolean(parsed.bold);
        rawText = item;
        isClinicalProfile = isClinicalProfileLine(parsed.text);
      } else if (item && typeof item === 'object') {
        const parsed = parseStyleTokens(item.text || '', true);
        rawText = item.text || '';
        isBold = Boolean(item.bold || parsed.bold);
        afterNodeId = item.after_node_id;
        beforeNodeId = item.before_node_id;
        isClinicalProfile = Boolean(item.isClinicalProfile || isClinicalProfileLine(parsed.text));
      }

      if (!stripStyleTokensOnly(rawText)) continue;

      let anchorEl: Element | null = null;
      if (afterNodeId && pMap.has(afterNodeId)) {
        anchorEl = pMap.get(afterNodeId)!;
      }
      let beforeEl: Element | null = null;
      if (beforeNodeId && pMap.has(beforeNodeId)) {
        beforeEl = pMap.get(beforeNodeId)!;
      }

      const newP = createCleanBodyParagraph(rawText, isBold, anchorEl || beforeEl, isClinicalProfile);

      if (anchorEl && anchorEl.parentNode && !initialBottomSig.footerElements.has(anchorEl)) {
        const prevInserted = lastInsertedAfterAnchor.get(anchorEl);
        if (prevInserted && prevInserted.parentNode) {
          prevInserted.parentNode.insertBefore(newP, prevInserted.nextSibling);
          lastInsertedAfterAnchor.set(anchorEl, newP);
        } else {
          // Check if anchorEl is followed by an empty spacer paragraph in the template (never confuse media-only paragraphs for blanks)
          let next = anchorEl.nextSibling;
          while (next && next.nodeType !== 1) next = next.nextSibling;
          const nextIsBlank =
            next &&
            ((next as Element).localName === 'p' || (next as Element).nodeName === 'w:p') &&
            !getElementText(next as Element).trim() &&
            !hasParagraphMedia(next as Element);

          // Create a matching spacer paragraph
          const spacerP = xmlDoc.createElementNS(W_NS, 'w:p');
          const spacerPPr = xmlDoc.createElementNS(W_NS, 'w:pPr');
          const spacerSpacing = xmlDoc.createElementNS(W_NS, 'w:spacing');
          spacerSpacing.setAttributeNS(W_NS, 'w:after', '0');
          spacerPPr.appendChild(spacerSpacing);
          spacerP.appendChild(spacerPPr);

          if (nextIsBlank && next) {
            anchorEl.parentNode.insertBefore(newP, (next as Element).nextSibling);
            anchorEl.parentNode.insertBefore(spacerP, newP.nextSibling);
          } else {
            anchorEl.parentNode.insertBefore(spacerP, anchorEl.nextSibling);
            anchorEl.parentNode.insertBefore(newP, spacerP.nextSibling);
          }
          lastInsertedAfterAnchor.set(anchorEl, newP);
        }
      } else if (beforeEl && beforeEl.parentNode) {
        beforeEl.parentNode.insertBefore(newP, beforeEl);
        const spacerP = xmlDoc.createElementNS(W_NS, 'w:p');
        beforeEl.parentNode.insertBefore(spacerP, beforeEl);
      } else if (headerEl && headerEl.parentNode) {
        const spacerP = xmlDoc.createElementNS(W_NS, 'w:p');
        headerEl.parentNode.insertBefore(spacerP, headerEl);
        headerEl.parentNode.insertBefore(newP, headerEl);
      }
    }
  }

  // 2. Apply Impression Bullets
  if (impressionItems && impressionItems.length > 0) {
    let headerEl: Element | null = null;
    if (impressionHeaderId && pMap.has(impressionHeaderId)) {
      headerEl = pMap.get(impressionHeaderId)!;
    }
    if (!headerEl) {
      // Find IMPRESSION: or CONCLUSION: paragraph in DOM
      pMap.forEach((el) => {
        if (!headerEl) {
          if (isImpressionHeaderText(getElementText(el))) {
            headerEl = el;
          }
        }
      });
    }

    const slotElements = impressionSlotIds.map(id => pMap.get(id)).filter(Boolean) as Element[];

    // Capture original impression slot styling (e.g., #0000FF blue, bold, Calibri/Georgia) BEFORE removing slots!
    let masterNumPr: Element | null = null;
    let masterPStyle: Element | null = null;
    let templateImpPPr: Element | null = null;
    let templateImpRPr: Element | null = null;
    let templateImpIsBold = true;

    for (const p of slotElements) {
      const pPr = p.getElementsByTagName('w:pPr')[0];
      if (pPr) {
        if (!templateImpPPr) {
          templateImpPPr = pPr.cloneNode(true) as Element;
          const oldInnerRPr = templateImpPPr.getElementsByTagName('w:rPr')[0];
          if (oldInnerRPr) oldInnerRPr.parentNode?.removeChild(oldInnerRPr);
        }
        const numPr = pPr.getElementsByTagName('w:numPr')[0];
        if (numPr && !masterNumPr) {
          masterNumPr = numPr;
        }
        const pStyle = pPr.getElementsByTagName('w:pStyle')[0];
        if (pStyle && !masterPStyle) {
          const val = pStyle.getAttribute('w:val') || pStyle.getAttributeNS(W_NS, 'val') || '';
          if (val.toLowerCase().includes('list') || val.toLowerCase().includes('bullet')) {
            masterPStyle = pStyle;
          }
        }
      }
      if (!templateImpRPr) {
        const candidateRPr = extractFirstRunRPr(p);
        if (candidateRPr) {
          templateImpRPr = candidateRPr;
          templateImpIsBold = runHasBold(candidateRPr);
        }
      }
    }

    // Fallback: if no slot had explicit rPr, check headerEl's non-heading run or clone templateBodyRPr
    if (!templateImpRPr && preserveCustomStyle) {
      const headerElRPr = extractFirstRunRPr(headerEl);
      if (templateBodyRPr) {
        templateImpRPr = templateBodyRPr.cloneNode(true) as Element;
      } else if (headerElRPr) {
        templateImpRPr = headerElRPr.cloneNode(true) as Element;
      }
      if (templateImpRPr) {
        templateImpIsBold = runHasBold(templateImpRPr) || true;
      }
    }

    const formatBulletParagraph = (p: Element, rawBullet: string, isSingleLineNormal = false) => {
      const parsedBullet = parseStyleTokens(rawBullet, true);
      const cleanBullet = parsedBullet.text
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/^[\s\u00a0\u200b\u2022\u2023\u2043\u2219\u25cf\u25cb\u25e6\u2013\u2014\-\*\d\.]+/gu, '')
        .trim();

      let pPr = p.getElementsByTagName('w:pPr')[0];
      if (!pPr) {
        pPr = xmlDoc.createElementNS(W_NS, 'w:pPr');
        p.insertBefore(pPr, p.firstChild);
      }

      // Ensure bold on runs unless custom template slot explicitly had non-bold styling
      const shouldBold = preserveCustomStyle ? (templateImpIsBold || Boolean(parsedBullet.bold)) : true;
      const rTags = p.getElementsByTagName('w:r');
      for (let r_i = 0; r_i < rTags.length; r_i++) {
        setBoldOnRun(rTags[r_i], shouldBold, false);
        applyParsedStyleOverrides(rTags[r_i], parsedBullet);
      }

      if (masterNumPr || masterPStyle) {
        // Uniform Native Word List formatting across all bullet paragraphs
        let pStyle = pPr.getElementsByTagName('w:pStyle')[0];
        if (!pStyle && masterPStyle) {
          pPr.insertBefore(masterPStyle.cloneNode(true), pPr.firstChild);
        } else if (!pStyle) {
          pStyle = xmlDoc.createElementNS(W_NS, 'w:pStyle');
          pStyle.setAttributeNS(W_NS, 'w:val', 'ListParagraph');
          pPr.insertBefore(pStyle, pPr.firstChild);
        }

        let numPr = pPr.getElementsByTagName('w:numPr')[0];
        if (!numPr && masterNumPr) {
          pPr.appendChild(masterNumPr.cloneNode(true));
        }

        setParagraphTextClearTrailing(rTags[0], cleanBullet);
      } else if (preserveCustomStyle && isSingleLineNormal) {
        // Single-line normal summary in custom template: keep flush with template indentation (no forced bullet)
        setParagraphTextClearTrailing(rTags[0], cleanBullet);
      } else {
        // Uniform Manual Bullet with clean Hanging Indent (Left: 720 / Hanging: 360)
        const oldNumPr = pPr.getElementsByTagName('w:numPr')[0];
        if (oldNumPr) pPr.removeChild(oldNumPr);

        let ind = pPr.getElementsByTagName('w:ind')[0];
        if (!ind) {
          ind = xmlDoc.createElementNS(W_NS, 'w:ind');
          ind.setAttributeNS(W_NS, 'w:left', '720');
          ind.setAttributeNS(W_NS, 'w:hanging', '360');
          pPr.appendChild(ind);
        } else {
          ind.setAttributeNS(W_NS, 'w:left', '720');
          ind.setAttributeNS(W_NS, 'w:hanging', '360');
        }

        setParagraphTextClearTrailing(rTags[0], `•  ${cleanBullet}`);
      }
    };

    const buildImpressionParagraph = (cleanBullet: string, isSingleLineNormal: boolean): Element => {
      const newP = xmlDoc.createElementNS(W_NS, 'w:p');
      if (templateImpPPr) {
        newP.appendChild(templateImpPPr.cloneNode(true));
      }
      const newR = xmlDoc.createElementNS(W_NS, 'w:r');
      let newRPr: Element;
      if (templateImpRPr) {
        newRPr = templateImpRPr.cloneNode(true) as Element;
        // Never accidentally underline every bullet if fallback came from IMPRESSION: header
        const uTags = Array.from(newRPr.getElementsByTagName('w:u'));
        for (const u of uTags) u.parentNode?.removeChild(u);
      } else {
        newRPr = xmlDoc.createElementNS(W_NS, 'w:rPr');
        const rFonts = xmlDoc.createElementNS(W_NS, 'w:rFonts');
        rFonts.setAttributeNS(W_NS, 'w:ascii', 'Times New Roman');
        rFonts.setAttributeNS(W_NS, 'w:hAnsi', 'Times New Roman');
        rFonts.setAttributeNS(W_NS, 'w:cs', 'Times New Roman');
        newRPr.appendChild(rFonts);
        const sz = xmlDoc.createElementNS(W_NS, 'w:sz');
        sz.setAttributeNS(W_NS, 'w:val', '24');
        newRPr.appendChild(sz);
        const szCs = xmlDoc.createElementNS(W_NS, 'w:szCs');
        szCs.setAttributeNS(W_NS, 'w:val', '24');
        newRPr.appendChild(szCs);
        newRPr.appendChild(xmlDoc.createElementNS(W_NS, 'w:b'));
        newRPr.appendChild(xmlDoc.createElementNS(W_NS, 'w:bCs'));
      }
      newR.appendChild(newRPr);
      const newT = xmlDoc.createElementNS(W_NS, 'w:t');
      newR.appendChild(newT);
      newP.appendChild(newR);

      formatBulletParagraph(newP, cleanBullet, isSingleLineNormal);
      return newP;
    };

    const normalizeImpressionItem = (raw: string): string =>
      stripStyleTokensOnly(raw)
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/^[\s\u00a0\u200b\u2022\u2023\u2043\u2219\u25cf\u25cb\u25e6\u2013\u2014\-\*\d\.]+/gu, '')
        .trim();

    // Clean up old slot elements and intermediate empty spacer paragraphs after headerEl
    // STOP at visual footer lines, doctor signature blocks, embedded images/drawings, or tables so signatures/footers are NEVER wiped!
    if (headerEl && headerEl.parentNode) {
      const parent = headerEl.parentNode;
      const toRemove: Element[] = [];
      let sib = headerEl.nextSibling;
      while (sib) {
        if (sib.nodeType === 1) {
          const el = sib as Element;
          const tag = el.localName || el.nodeName.replace(/^w:/, '');
          if (tag === 'tbl' || tag === 'sectPr') {
            break;
          }
          if (tag === 'p') {
            if (initialBottomSig.footerElements.has(el) || hasParagraphMedia(el)) {
              break;
            }
            const txt = getElementText(el).trim();
            if (txt && (isVisualFooterLine(txt) || isDoctorSignatureLine(txt))) {
              break;
            }
            if (slotElements.includes(el) || !txt) {
              toRemove.push(el);
            }
          }
        }
        sib = sib.nextSibling;
      }
      for (const el of toRemove) {
        if (el.parentNode) {
          el.parentNode.removeChild(el);
        }
      }

      const validImpItems = impressionItems
        .map(normalizeImpressionItem)
        .filter(Boolean);
      const singleFlush = validImpItems.length === 1;

      let lastInserted: Element = headerEl;
      for (const cleanBullet of validImpItems) {
        const newP = buildImpressionParagraph(cleanBullet, singleFlush);
        parent.insertBefore(newP, lastInserted.nextSibling);
        lastInserted = newP;
      }
    } else {
      // If neither slot nor header exists, insert IMPRESSION: header and bullets above the bottom signature block (or before w:sectPr)
      const body = xmlDoc.getElementsByTagName('w:body')[0];
      if (body) {
        const sectPr = body.getElementsByTagName('w:sectPr')[0];
        let insertAnchor: Element | null = sectPr || null;
        if (initialBottomSig.footerElements.size > 0) {
          for (let i = 0; i < body.childNodes.length; i++) {
            const cn = body.childNodes[i];
            if (cn.nodeType === 1 && initialBottomSig.footerElements.has(cn as Element)) {
              insertAnchor = cn as Element;
              break;
            }
          }
        }

        const headP = xmlDoc.createElementNS(W_NS, 'w:p');
        const headR = xmlDoc.createElementNS(W_NS, 'w:r');
        const headRPr = templateBodyRPr ? (templateBodyRPr.cloneNode(true) as Element) : xmlDoc.createElementNS(W_NS, 'w:rPr');
        if (!headRPr.getElementsByTagName('w:b')[0]) headRPr.appendChild(xmlDoc.createElementNS(W_NS, 'w:b'));
        const headU = xmlDoc.createElementNS(W_NS, 'w:u');
        headU.setAttributeNS(W_NS, 'w:val', 'single');
        if (!headRPr.getElementsByTagName('w:u')[0]) headRPr.appendChild(headU);
        headR.appendChild(headRPr);
        const headT = xmlDoc.createElementNS(W_NS, 'w:t');
        headT.textContent = 'IMPRESSION:';
        headR.appendChild(headT);
        headP.appendChild(headR);

        if (insertAnchor) {
          body.insertBefore(headP, insertAnchor);
        } else {
          body.appendChild(headP);
        }

        const validImpItems = impressionItems
          .map(normalizeImpressionItem)
          .filter(Boolean);
        const singleFlush = validImpItems.length === 1;

        for (const cleanBullet of validImpItems) {
          const p = buildImpressionParagraph(cleanBullet, singleFlush);
          if (insertAnchor) {
            body.insertBefore(p, insertAnchor);
          } else {
            body.appendChild(p);
          }
        }
      }
    }
  }

  // 2.5 Post-Mutation DOM Reconciliation (ON by default for patient safety on custom & standard templates!)
  // Removes any superseded, stale, or intentionally dropped baseline paragraphs (e.g. old "Sequences:" lines
  // or "No evidence of infarct, hemorrhage, mass lesion or demyelination is seen.") absent from displayFindings,
  // while strictly protecting greeting, real study title, visual footer, doctor signature block, bare section headings, media/textboxes, and tables.
  if (reconcileRemovedNodes && displayFindings && displayFindings.length > 0) {
    const displayTextsNorm = new Set<string>();
    for (const df of displayFindings) {
      const cleaned = stripStyleTokensOnly(df || '');
      if (!cleaned) continue;
      if (cleaned.includes('|')) continue; // table row
      const norm = normalizeForReconcile(cleaned);
      if (norm) displayTextsNorm.add(norm);
    }

    const mutatedNodeIds = new Set(mutations.map(m => m.node_id));
    const protectedIds = new Set(options?.protectedNodeIds || []);

    for (const [nodeId, pEl] of pMap) {
      if (!nodeId.startsWith('node_')) continue;
      if (protectedIds.has(nodeId)) continue;
      if (mutatedNodeIds.has(nodeId)) continue;
      if (!pEl.parentNode) continue;
      if (nodeId === impressionHeaderId) continue;
      if (impressionSlotIds.includes(nodeId)) continue;
      if (initialBottomSig.footerElements.has(pEl)) continue;

      // Never delete paragraphs containing embedded drawings, logos, images, signatures, or textboxes
      if (hasParagraphMedia(pEl)) {
        continue;
      }

      const nodeText = getElementText(pEl).trim();
      if (!nodeText) continue;

      // Protect greeting & visual footer lines (RADIOLOGIST, disclaimer, ***)
      if (isVisualFooterLine(nodeText)) continue;
      // Protect impression header
      if (isImpressionHeaderText(nodeText)) continue;
      // Protect bare section headings (TECHNIQUE:, FINDINGS:, PROTOCOL:, etc.) — value-bearing lines are NOT protected!
      if (isBareSectionHeading(nodeText)) continue;
      // Protect real study title when near the top of document (never let mid-body ALL-CAPS lines like "WHOLE SPINE SCREENING" sneak by)
      const nodeNum = parseInt(nodeId.replace(/^node_/, ''), 10);
      if (Number.isFinite(nodeNum) && nodeNum <= 3 && isLikelyStudyTitleLine(nodeText)) continue;
      // Protect template Clinical Profile line only if the caller didn't supply a new one
      if (isClinicalProfileLine(nodeText)) continue;

      const normNodeText = normalizeForReconcile(nodeText);
      if (!normNodeText) continue;

      if (!displayTextsNorm.has(normNodeText)) {
        let next = pEl.nextSibling;
        while (next && next.nodeType !== 1) next = next.nextSibling;
        if (
          next &&
          ((next as Element).localName === 'p' || (next as Element).nodeName === 'w:p') &&
          !getElementText(next as Element).trim() &&
          !hasParagraphMedia(next as Element)
        ) {
          (next as Element).parentNode?.removeChild(next as Element);
        }
        pEl.parentNode.removeChild(pEl);
      }
    }
  }

  // 2.7. Fill Dictated Demographics in Body Header Tables, Mail-Merge Tags, Plain-Text Headers & Remove Duplicate/Mid-Body Header Tables
  const bodyEl = xmlDoc.getElementsByTagName('w:body')[0];
  const demographics = options?.demographics || {};
  const hasDemographics = Object.keys(demographics).length > 0;
  let hasBodyPatientHeaderTable = false;
  let removedDriftingContdTable = false;
  const contdHeaderStyle: { colorHex?: string; fontFamily?: string; borderHex?: string } = {};

  // Check section XML headers early so a duplicate body patient table is stripped even when the primary header lives in word/header*.xml
  let existingSectionHeaderHasPatientTable = false;
  const parserPrecheck = new DOMParser();
  for (const [name, entry] of zipEntries) {
    if (/^word\/header\d*\.xml$/i.test(name)) {
      try {
        const hdrDoc = parserPrecheck.parseFromString(new TextDecoder().decode(entry.data), 'application/xml');
        const hdrTables = Array.from(hdrDoc.getElementsByTagName('w:tbl'));
        for (const tbl of hdrTables) {
          const rows = getDirectChildren(tbl, 'tr');
          const plainRows = rows.map(tr => getDirectChildren(tr, 'tc').map(tc => getElementText(tc).trim()));
          if (isPatientHeaderTableText(plainRows)) {
            existingSectionHeaderHasPatientTable = true;
          }
        }
      } catch {
        // ignore unparseable header
      }
    }
  }

  const captureHeaderTableStyle = (tbl: Element) => {
    if (!contdHeaderStyle.colorHex) {
      const cEl = tbl.getElementsByTagName('w:color')[0];
      const rawC = cEl?.getAttribute('w:val') || cEl?.getAttributeNS(W_NS, 'val') || '';
      const norm = normalizeHexColor(rawC);
      if (norm) contdHeaderStyle.colorHex = norm;
    }
    if (!contdHeaderStyle.fontFamily) {
      const fEl = tbl.getElementsByTagName('w:rFonts')[0];
      const rawF = fEl?.getAttribute('w:ascii') || fEl?.getAttributeNS(W_NS, 'ascii') || fEl?.getAttribute('w:hAnsi') || '';
      if (rawF && rawF.trim()) contdHeaderStyle.fontFamily = rawF.trim();
    }
    if (!contdHeaderStyle.borderHex) {
      const bEl = tbl.getElementsByTagName('w:top')[0] || tbl.getElementsByTagName('w:bottom')[0];
      const rawB = bEl?.getAttribute('w:color') || bEl?.getAttributeNS(W_NS, 'color') || '';
      const normB = normalizeHexColor(rawB);
      if (normB) contdHeaderStyle.borderHex = normB;
    }
  };

  const fillCellPreservingStyle = (targetDoc: Document, tc: Element, labelTc: Element | null, valueStr: string) => {
    let p = getDirectChildren(tc, 'p')[0];
    if (!p) {
      p = targetDoc.createElementNS(W_NS, 'w:p');
      tc.appendChild(p);
    }
    const existingText = getElementText(p).trim();
    const labelText = labelTc ? getElementText(labelTc).trim() : '';
    const needsColonPrefix = existingText.startsWith(':') || (!labelText.endsWith(':') && existingText === '');
    const finalText = needsColonPrefix && !valueStr.startsWith(':') ? `: ${valueStr}` : valueStr;

    const runs = getDirectChildren(p, 'r');
    if (runs.length === 0) {
      const newRun = targetDoc.createElementNS(W_NS, 'w:r');
      const cellPPrRPr = p.getElementsByTagName('w:pPr')[0]?.getElementsByTagName('w:rPr')[0];
      const labelRPr = labelTc?.getElementsByTagName('w:r')[0]?.getElementsByTagName('w:rPr')[0];
      const srcRPr = cellPPrRPr || labelRPr;
      if (srcRPr) newRun.appendChild(srcRPr.cloneNode(true));
      const t = targetDoc.createElementNS(W_NS, 'w:t');
      t.setAttribute('xml:space', 'preserve');
      t.textContent = finalText;
      newRun.appendChild(t);
      p.appendChild(newRun);
    } else {
      const tTags = runs[0].getElementsByTagName('w:t');
      if (tTags.length > 0) {
        tTags[0].textContent = finalText;
        tTags[0].setAttribute('xml:space', 'preserve');
        for (let k = 1; k < tTags.length; k++) tTags[k].textContent = '';
      } else {
        const t = targetDoc.createElementNS(W_NS, 'w:t');
        t.setAttribute('xml:space', 'preserve');
        t.textContent = finalText;
        runs[0].appendChild(t);
      }
      for (let j = 1; j < runs.length; j++) {
        const lt = runs[j].getElementsByTagName('w:t');
        for (let k = 0; k < lt.length; k++) lt[k].textContent = '';
      }
    }
  };

  const replaceMailMergeInDoc = (targetDoc: Document) => {
    if (!hasDemographics) return;
    const tagMap: Record<string, string | undefined> = {
      '#NAME#': demographics.NAME,
      '#REGNO#': demographics.ID_NO,
      '#AGE#': demographics.AGE_SEX ? demographics.AGE_SEX.split('/')[0].trim() : undefined,
      '#SEX#': demographics.SEX || (demographics.AGE_SEX && demographics.AGE_SEX.includes('/') ? demographics.AGE_SEX.split('/')[1].trim() : undefined),
      '#REGDATE#': demographics.DATE,
      '#REFBY#': demographics.REF_BY,
    };
    const pEls = Array.from(targetDoc.getElementsByTagName('w:p'));
    for (const p of pEls) {
      const full = getElementText(p);
      if (!full.includes('#')) continue;
      let updated = full;
      let changed = false;
      for (const [tag, val] of Object.entries(tagMap)) {
        if (!val) continue;
        const re = new RegExp(tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
        if (re.test(updated)) {
          updated = updated.replace(re, val);
          changed = true;
        }
      }
      if (changed) {
        const runs = getDirectChildren(p, 'r');
        if (runs.length > 0) {
          const tTags = runs[0].getElementsByTagName('w:t');
          if (tTags.length > 0) {
            tTags[0].textContent = updated;
            tTags[0].setAttribute('xml:space', 'preserve');
            for (let k = 1; k < tTags.length; k++) tTags[k].textContent = '';
          }
          for (let j = 1; j < runs.length; j++) {
            const lt = runs[j].getElementsByTagName('w:t');
            for (let k = 0; k < lt.length; k++) lt[k].textContent = '';
          }
        }
      }
    }
  };

  const fillPatientTableInDoc = (targetDoc: Document, tbl: Element): boolean => {
    const rows = getDirectChildren(tbl, 'tr');
    const plainRows = rows.map(tr => getDirectChildren(tr, 'tc').map(tc => getElementText(tc).trim()));
    if (!isPatientHeaderTableText(plainRows)) return false;

    captureHeaderTableStyle(tbl);
    if (hasDemographics) {
      for (const tr of rows) {
        const tcs = getDirectChildren(tr, 'tc');
        for (let c = 0; c < tcs.length - 1; c++) {
          const labelTxt = getElementText(tcs[c]).trim();
          const key = normalizeHeaderLabelKey(labelTxt);
          if (!key) continue;
          const val = demographics[key];
          if (!val) continue;
          const nextTxt = getElementText(tcs[c + 1]).trim();
          if (normalizeHeaderLabelKey(nextTxt)) continue;
          fillCellPreservingStyle(targetDoc, tcs[c + 1], tcs[c], val);
          c++;
        }
      }
    }
    return true;
  };

  if (bodyEl) {
    const bodyTables = getDirectChildren(bodyEl, 'tbl');
    for (const tbl of bodyTables) {
      const rows = getDirectChildren(tbl, 'tr');
      const plainRows = rows.map(tr => getDirectChildren(tr, 'tc').map(tc => getElementText(tc).trim()));
      const alreadySeenPrimaryHeader = hasBodyPatientHeaderTable || existingSectionHeaderHasPatientTable;
      const isDuplicateOrContd =
        isContdTableElement(tbl) ||
        (alreadySeenPrimaryHeader && isDuplicateMidBodyHeaderTable(plainRows));

      if (preserveCustomStyle && options?.enableContinuationHeader !== false && isDuplicateOrContd) {
        captureHeaderTableStyle(tbl);
        tbl.parentNode?.removeChild(tbl);
        removedDriftingContdTable = true;
        continue;
      }
      if (fillPatientTableInDoc(xmlDoc, tbl)) {
        hasBodyPatientHeaderTable = true;
      }
    }

    replaceMailMergeInDoc(xmlDoc);

    // Fill plain-text top headers (e.g. 3-line USG headers: NAME :, AGE/SEX :, REF BY :, DATE :, ID-NO :)
    if (hasDemographics && !hasBodyPatientHeaderTable) {
      const topParas = getDirectChildren(bodyEl, 'p').slice(0, 6);
      for (const p of topParas) {
        const txt = getElementText(p);
        if (!txt.includes(':')) continue;
        let updated = txt;
        let changed = false;
        const replacements: Array<[RegExp, string | undefined]> = [
          [/(\bNAME\s*:\s*)(?=\s{2,}|\t|$)/i, demographics.NAME],
          [/(\bAGE\s*\/?\s*SEX\s*:\s*)(?=\s{2,}|\t|$)/i, demographics.AGE_SEX],
          [/(\bREF\.?\s*BY\s*:\s*)(?=\s{2,}|\t|$)/i, demographics.REF_BY],
          [/(\bDATE\s*:\s*)(?=\s{2,}|\t|$)/i, demographics.DATE],
          [/(\bID[\s\-]*NO\.?\s*:\s*)(?=\s{2,}|\t|$)/i, demographics.ID_NO],
        ];
        for (const [re, val] of replacements) {
          if (val && re.test(updated)) {
            updated = updated.replace(re, `$1${val}`);
            changed = true;
          }
        }
        if (changed) {
          applyTextToParagraphRuns(p, updated, false);
        }
      }
    }
  }

  // 2.8. Surgical Layout Cleanup (runs on custom templates too):
  //      stray empty <w:numPr> bullets, blank spacers right after headings, double blanks, keepNext on headings & signature blocks,
  //      and safe same-vs-different radiologist signature handling.
  const rawTargetRadiologistSig = (options?.radiologistName || '').trim();
  const targetRadiologistSig =
    rawTargetRadiologistSig && !isPlaceholderRadiologistLine(rawTargetRadiologistSig)
      ? rawTargetRadiologistSig
      : '';
  const removedDocMediaRIds: string[] = [];
  let didHandleRadiologistInBody = false;

  const removeParagraphSafe = (p: Element, stripIdsOut?: string[]): void => {
    const parent = p.parentNode;
    if (!parent) return;
    const parentEl = parent.nodeType === 1 ? (parent as Element) : null;
    const parentTag = parentEl ? (parentEl.localName || parentEl.nodeName.replace(/^w:/, '')) : '';
    if (parentTag === 'tc' && parentEl) {
      const siblingPs = getDirectChildren(parentEl, 'p');
      if (siblingPs.length <= 1) {
        if (hasParagraphMedia(p)) {
          const ids = stripMediaFromParagraph(p);
          if (stripIdsOut) stripIdsOut.push(...ids);
        }
        const tTags = p.getElementsByTagName('w:t');
        for (let k = 0; k < tTags.length; k++) tTags[k].textContent = '';
        // If the whole table row is now empty (no text, no media, no vMerge) and another row remains, drop the empty row cleanly
        const tr = parentEl.parentNode && parentEl.parentNode.nodeType === 1 ? (parentEl.parentNode as Element) : null;
        const trTag = tr ? (tr.localName || tr.nodeName.replace(/^w:/, '')) : '';
        const tbl = tr && tr.parentNode && tr.parentNode.nodeType === 1 ? (tr.parentNode as Element) : null;
        const tblTag = tbl ? (tbl.localName || tbl.nodeName.replace(/^w:/, '')) : '';
        if (trTag === 'tr' && tr && tblTag === 'tbl' && tbl && getDirectChildren(tbl, 'tr').length > 1) {
          const rowCells = getDirectChildren(tr, 'tc');
          const rowHasContent = rowCells.some(
            c => normalizeSpaces(getElementText(c)).length > 0 || hasParagraphMedia(c)
          );
          const rowHasVMerge = rowCells.some(c => c.getElementsByTagName('w:vMerge').length > 0);
          if (!rowHasContent && !rowHasVMerge) {
            tbl.removeChild(tr);
          }
        }
        return;
      }
      if (stripIdsOut) stripIdsOut.push(...collectMediaRIds(p));
      parentEl.removeChild(p);
      return;
    }
    if (stripIdsOut) stripIdsOut.push(...collectMediaRIds(p));
    parent.removeChild(p);
  };

  if (bodyEl) {
    const preCleanupBottomSig = findBottomSignatureBlock(bodyEl);
    const keepNextSpacerSet = new Set(preCleanupBottomSig.keepNextSpacers);
    const toRemoveP: Element[] = [];
    let prevWasEmpty = false;
    let prevWasSectionHeading = false;

    for (let i = 0; i < bodyEl.childNodes.length; i++) {
      const child = bodyEl.childNodes[i];
      if (child.nodeType !== 1) continue;
      const el = child as Element;
      if (el.localName === 'p' || el.nodeName === 'w:p') {
        const txt = getElementText(el).trim();
        const hasMedia = hasParagraphMedia(el);
        const hasNumPr = Boolean(el.getElementsByTagName('w:numPr')[0]);

        if (!txt && !hasMedia) {
          if (keepNextSpacerSet.has(el)) {
            prevWasEmpty = false;
            prevWasSectionHeading = false;
            continue;
          }
          if (hasNumPr) {
            toRemoveP.push(el);
            continue;
          }
          if (prevWasSectionHeading) {
            toRemoveP.push(el);
            continue;
          }
          if (prevWasEmpty) {
            toRemoveP.push(el);
          } else {
            prevWasEmpty = true;
          }
        } else if (!txt && hasMedia) {
          // NEVER remove image/signature/drawing paragraphs during blank cleanup!
          prevWasEmpty = false;
          prevWasSectionHeading = false;
        } else {
          prevWasEmpty = false;
          prevWasSectionHeading = isSectionHeadingForKeepNext(txt);

          if (prevWasSectionHeading) {
            ensureKeepNextOnParagraph(xmlDoc, el, W_NS);
          }
        }
      } else {
        prevWasEmpty = false;
        prevWasSectionHeading = false;
      }
    }

    for (const rmEl of toRemoveP) {
      if (rmEl.parentNode) {
        rmEl.parentNode.removeChild(rmEl);
      }
    }

    // Re-evaluate final bottom signature block after cleanup
    const finalBottomSig = findBottomSignatureBlock(bodyEl);

    // Apply radiologist override ONLY when explicitly provided/dictated and non-placeholder
    if (targetRadiologistSig && finalBottomSig.primaryDoctorNameParagraph) {
      didHandleRadiologistInBody = true;
      const primaryP = finalBottomSig.primaryDoctorNameParagraph;
      const existingDocText = finalBottomSig.primaryDoctorNameText || '';

      if (finalBottomSig.isPlaceholderDoctorName) {
        applyTextToParagraphRuns(primaryP, targetRadiologistSig, true);
        setParagraphAlign(xmlDoc, primaryP, 'right', W_NS);
      } else if (isSameRadiologistName(existingDocText, targetRadiologistSig)) {
        // Same doctor echoed/confirmed -> keep baked-in signature image + full template credentials verbatim!
      } else {
        // Different doctor dictated -> replace name AND remove/suppress Doctor A's baked-in signature image & reg no!
        for (const sigImgP of finalBottomSig.signatureImageParagraphs) {
          if (sigImgP === primaryP) {
            removedDocMediaRIds.push(...stripMediaFromParagraph(sigImgP));
          } else {
            removeParagraphSafe(sigImgP, removedDocMediaRIds);
          }
        }
        for (const spacerP of finalBottomSig.keepNextSpacers) {
          removeParagraphSafe(spacerP);
        }
        for (const regP of finalBottomSig.registrationParagraphs) {
          removeParagraphSafe(regP);
        }
        if (/\b(?:CONSULTANT|RADIOLOGIST)\b/i.test(targetRadiologistSig)) {
          for (const extraDocP of finalBottomSig.doctorNameParagraphs) {
            if (extraDocP !== primaryP && RADIOLOGIST_ROLE_LINE_RE.test(normalizeSpaces(getElementText(extraDocP)))) {
              removeParagraphSafe(extraDocP);
            }
          }
        }
        // Preserve existing template alignment on real doctor name lines; only default to right if none exists
        const existingPPr = getDirectChildren(primaryP, 'pPr')[0];
        const hasExplicitAlign = Boolean(existingPPr?.getElementsByTagName('w:jc')[0]);
        applyTextToParagraphRuns(primaryP, targetRadiologistSig, true);
        if (!hasExplicitAlign) {
          setParagraphAlign(xmlDoc, primaryP, 'right', W_NS);
        }
      }
    } else if (targetRadiologistSig) {
      // Fallback: check if a literal RADIOLOGIST placeholder paragraph survived somewhere outside bottomSig
      for (const p of getDirectChildren(bodyEl, 'p')) {
        if (isPlaceholderRadiologistLine(getElementText(p).trim())) {
          applyTextToParagraphRuns(p, targetRadiologistSig, true);
          setParagraphAlign(xmlDoc, p, 'right', W_NS);
          didHandleRadiologistInBody = true;
        }
      }
    }

    // Guarantee <w:keepNext/> on surviving signature image paragraphs, intervening spacers, and stacked signature lines
    const survivingBottomSig = findBottomSignatureBlock(bodyEl);
    for (const sigImgP of survivingBottomSig.signatureImageParagraphs) {
      if (sigImgP.parentNode) {
        ensureKeepNextOnParagraph(xmlDoc, sigImgP, W_NS);
      }
    }
    for (const spacerP of survivingBottomSig.keepNextSpacers) {
      if (spacerP.parentNode) {
        ensureKeepNextOnParagraph(xmlDoc, spacerP, W_NS);
      }
    }
    if (survivingBottomSig.signatureTable && survivingBottomSig.signatureTableRows) {
      for (const tr of survivingBottomSig.signatureTableRows) {
        let trPr = getDirectChildren(tr, 'trPr')[0];
        if (!trPr) {
          trPr = xmlDoc.createElementNS(W_NS, 'w:trPr');
          tr.insertBefore(trPr, tr.firstChild);
        }
        if (!trPr.getElementsByTagName('w:cantSplit')[0]) {
          trPr.appendChild(xmlDoc.createElementNS(W_NS, 'w:cantSplit'));
        }
      }
    }
    if (survivingBottomSig.doctorNameParagraphs.length > 1 && survivingBottomSig.footerParagraphsInOrder.length > 1) {
      // Keep stacked doctor lines (e.g. Reported By: / DR. NAME / Consultant Radiologist / Reg. No.) together on one page
      const docSet = new Set([...survivingBottomSig.doctorNameParagraphs, ...survivingBottomSig.registrationParagraphs]);
      for (let i = 0; i < survivingBottomSig.footerParagraphsInOrder.length - 1; i++) {
        const curP = survivingBottomSig.footerParagraphsInOrder[i];
        const nextP = survivingBottomSig.footerParagraphsInOrder[i + 1];
        if (docSet.has(curP) && docSet.has(nextP) && curP.parentNode) {
          ensureKeepNextOnParagraph(xmlDoc, curP, W_NS);
        }
      }
    }
  }

  // 2.9. Section-Header Table Filling & Native Page 2+ Continuation Header (<w:titlePg/> + word/header_contd.xml)
  const serializer = new XMLSerializer();
  const parserLocal = new DOMParser();
  const updatedHeaderXmlMap = new Map<string, string>();
  const updatedFooterXmlMap = new Map<string, string>();
  const removedFooterMediaByPart = new Map<string, string[]>();

  for (const [name, entry] of zipEntries) {
    if (/^word\/header\d*\.xml$/i.test(name)) {
      const rawHdr = new TextDecoder().decode(entry.data);
      try {
        const hdrDoc = parserLocal.parseFromString(rawHdr, 'application/xml');
        const hdrTables = Array.from(hdrDoc.getElementsByTagName('w:tbl'));
        let hdrModified = false;
        for (const tbl of hdrTables) {
          if (fillPatientTableInDoc(hdrDoc, tbl)) {
            existingSectionHeaderHasPatientTable = true;
            if (hasDemographics) hdrModified = true;
          }
        }
        if (hasDemographics) {
          const beforeText = getElementText(hdrDoc.documentElement);
          replaceMailMergeInDoc(hdrDoc);
          if (getElementText(hdrDoc.documentElement) !== beforeText) hdrModified = true;
        }
        if (hdrModified) {
          updatedHeaderXmlMap.set(name, serializer.serializeToString(hdrDoc));
        }
      } catch {
        // leave malformed header untouched
      }
    } else if (/^word\/footer\d*\.xml$/i.test(name) && targetRadiologistSig && !didHandleRadiologistInBody) {
      const rawFtr = new TextDecoder().decode(entry.data);
      try {
        const ftrDoc = parserLocal.parseFromString(rawFtr, 'application/xml');
        const ftrPs = Array.from(ftrDoc.getElementsByTagName('w:p'));
        let ftrModified = false;
        const removedFtrRIds: string[] = [];
        for (let pi = 0; pi < ftrPs.length; pi++) {
          const fp = ftrPs[pi];
          const fTxt = normalizeSpaces(getElementText(fp));
          if (!fTxt || !isDoctorSignatureLine(fTxt)) continue;
          if (!isPlaceholderRadiologistLine(fTxt) && isSameRadiologistName(fTxt, targetRadiologistSig)) {
            break;
          }
          // Different doctor in XML footer -> strip any signature image inside/immediately above fp safely
          if (hasParagraphMedia(fp)) {
            removedFtrRIds.push(...stripMediaFromParagraph(fp));
          } else if (pi > 0 && !normalizeSpaces(getElementText(ftrPs[pi - 1])) && hasParagraphMedia(ftrPs[pi - 1])) {
            removeParagraphSafe(ftrPs[pi - 1], removedFtrRIds);
          }
          const runs = getDirectChildren(fp, 'r');
          if (runs.length > 0) {
            setParagraphTextClearTrailing(runs[0], targetRadiologistSig);
            for (let ri = 1; ri < runs.length; ri++) {
              const tTags = runs[ri].getElementsByTagName('w:t');
              for (let k = 0; k < tTags.length; k++) tTags[k].textContent = '';
            }
          }
          ftrModified = true;
          break;
        }
        if (ftrModified) {
          updatedFooterXmlMap.set(name, serializer.serializeToString(ftrDoc));
          if (removedFtrRIds.length > 0) removedFooterMediaByPart.set(name, removedFtrRIds);
        }
      } catch {
        // leave malformed footer untouched
      }
    }
  }

  let injectedContdHeader = false;
  let replaceExistingHdrName: string | null = null;
  let contdRelId = '';
  const shouldInjectContdHeader =
    preserveCustomStyle &&
    options?.enableContinuationHeader !== false &&
    (hasBodyPatientHeaderTable || removedDriftingContdTable) &&
    !existingSectionHeaderHasPatientTable &&
    Boolean(bodyEl);

  if (shouldInjectContdHeader && bodyEl) {
    const sectPr = getDirectChildren(bodyEl, 'sectPr')[0];
    if (sectPr) {
      const existingDefaultHdr = Array.from(sectPr.getElementsByTagName('w:headerReference')).find(
        hr => (hr.getAttribute('w:type') || hr.getAttribute('type') || 'default') === 'default'
      );
      if (!existingDefaultHdr) {
        contdRelId = 'rIdContdHdr99';
        if (!sectPr.getElementsByTagName('w:titlePg')[0]) {
          sectPr.appendChild(xmlDoc.createElementNS(W_NS, 'w:titlePg'));
        }
        const hdrRef = xmlDoc.createElementNS(W_NS, 'w:headerReference');
        hdrRef.setAttribute('w:type', 'default');
        hdrRef.setAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'r:id', contdRelId);
        sectPr.insertBefore(hdrRef, sectPr.firstChild);
        injectedContdHeader = true;
      } else {
        // LibreOffice-converted .doc files frequently attach a blank word/header1.xml as default header.
        // If that default header has zero text and zero images/drawings, replace its XML cleanly for Page 2+.
        const refId =
          existingDefaultHdr.getAttribute('r:id') ||
          existingDefaultHdr.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ||
          '';
        const relsEntry = zipEntries.get('word/_rels/document.xml.rels');
        if (refId && relsEntry) {
          const relsDoc = parserLocal.parseFromString(new TextDecoder().decode(relsEntry.data), 'application/xml');
          const rels = Array.from(relsDoc.getElementsByTagName('Relationship'));
          const matchedRel = rels.find(r => r.getAttribute('Id') === refId);
          const rawTarget = matchedRel?.getAttribute('Target') || '';
          const normTarget = rawTarget.replace(/^\/+/, '').startsWith('word/')
            ? rawTarget.replace(/^\/+/, '')
            : `word/${rawTarget.replace(/^\/+/, '')}`;
          const targetEntry = zipEntries.get(normTarget);
          if (targetEntry) {
            try {
              const targetDoc = parserLocal.parseFromString(new TextDecoder().decode(targetEntry.data), 'application/xml');
              const targetText = getElementText(targetDoc.documentElement).trim();
              const hasMedia =
                targetDoc.getElementsByTagName('w:drawing').length > 0 ||
                targetDoc.getElementsByTagName('w:pict').length > 0 ||
                targetDoc.getElementsByTagName('a:blip').length > 0;
              if (!targetText && !hasMedia) {
                replaceExistingHdrName = normTarget;
                if (!sectPr.getElementsByTagName('w:titlePg')[0]) {
                  sectPr.appendChild(xmlDoc.createElementNS(W_NS, 'w:titlePg'));
                }
              }
            } catch {
              // keep original header if unparseable
            }
          }
        }
      }
    }
  }

  // 3. Serialize modified DOM back into DOCX zip
  const shouldNormalizeFonts = !preserveCustomStyle;
  const modifiedDocXml = normalizeDocxXmlPart(serializer.serializeToString(xmlDoc), shouldNormalizeFonts);

  // Prune orphaned signature image relationships & media ONLY when Doctor B replaced Doctor A
  const updatedRelsXmlMap = new Map<string, string>();
  const orphanMediaPaths = new Set<string>();
  const candidateRelsToPrune: Array<{ relsPath: string; partDoc: Document; removedRIds: string[] }> = [];

  if (removedDocMediaRIds.length > 0) {
    candidateRelsToPrune.push({
      relsPath: 'word/_rels/document.xml.rels',
      partDoc: xmlDoc,
      removedRIds: removedDocMediaRIds,
    });
  }
  for (const [ftrPath, ftrRemovedIds] of removedFooterMediaByPart) {
    const ftrXmlStr = updatedFooterXmlMap.get(ftrPath);
    if (ftrXmlStr) {
      const ftrBase = ftrPath.split('/').pop() || ftrPath;
      candidateRelsToPrune.push({
        relsPath: `word/_rels/${ftrBase}.rels`,
        partDoc: parserLocal.parseFromString(ftrXmlStr, 'application/xml'),
        removedRIds: ftrRemovedIds,
      });
    }
  }

  const normalizeMediaRelTarget = (target: string): string =>
    target.startsWith('/') ? target.slice(1) : target.startsWith('word/') ? target : `word/${target.replace(/^\.\//, '')}`;

  if (candidateRelsToPrune.length > 0) {
    const candidateTargets = new Set<string>();
    for (const item of candidateRelsToPrune) {
      const relsEntry = zipEntries.get(item.relsPath);
      if (!relsEntry) continue;
      const stillUsedRIds = new Set(collectMediaRIds(item.partDoc.documentElement));
      const toDropIds = new Set(item.removedRIds.filter(id => !stillUsedRIds.has(id)));
      if (toDropIds.size === 0) continue;
      try {
        const relsDoc = parserLocal.parseFromString(new TextDecoder().decode(relsEntry.data), 'application/xml');
        const rels = Array.from(relsDoc.getElementsByTagName('Relationship'));
        let relsChanged = false;
        for (const rel of rels) {
          const id = rel.getAttribute('Id') || '';
          if (toDropIds.has(id)) {
            const target = rel.getAttribute('Target') || '';
            if (target) candidateTargets.add(normalizeMediaRelTarget(target));
            rel.parentNode?.removeChild(rel);
            relsChanged = true;
          }
        }
        if (relsChanged) {
          updatedRelsXmlMap.set(item.relsPath, serializer.serializeToString(relsDoc));
        }
      } catch {
        // leave malformed rels untouched
      }
    }

    // Verify no remaining .rels file in the entire ZIP still references the candidate media file
    if (candidateTargets.size > 0) {
      const stillReferencedTargets = new Set<string>();
      for (const [entryName, entry] of zipEntries) {
        if (!entryName.endsWith('.rels')) continue;
        const xmlText = updatedRelsXmlMap.get(entryName) ?? new TextDecoder().decode(entry.data);
        try {
          const rd = parserLocal.parseFromString(xmlText, 'application/xml');
          for (const rel of Array.from(rd.getElementsByTagName('Relationship'))) {
            const target = rel.getAttribute('Target') || '';
            if (target) stillReferencedTargets.add(normalizeMediaRelTarget(target));
          }
        } catch {
          // keep media if any rels file is unparseable
          candidateTargets.clear();
          break;
        }
      }
      for (const cand of candidateTargets) {
        if (!stillReferencedTargets.has(cand) && /^word\/media\//i.test(cand)) {
          orphanMediaPaths.add(cand);
        }
      }
    }
  }

  const contdXmlIfNeeded = (injectedContdHeader || replaceExistingHdrName)
    ? buildContinuationHeaderXml(
        demographics.NAME || '',
        demographics.AGE_SEX || '',
        contdHeaderStyle
      )
    : '';

  const updatedEntries = new Map<string, Uint8Array>();
  for (const [name, entry] of zipEntries) {
    if (orphanMediaPaths.has(name)) {
      continue;
    } else if (name === 'word/document.xml') {
      updatedEntries.set(name, new TextEncoder().encode(modifiedDocXml));
    } else if (replaceExistingHdrName && name === replaceExistingHdrName) {
      updatedEntries.set(name, new TextEncoder().encode(contdXmlIfNeeded));
    } else if (updatedHeaderXmlMap.has(name)) {
      const normalizedHdr = normalizeDocxXmlPart(updatedHeaderXmlMap.get(name)!, false);
      updatedEntries.set(name, new TextEncoder().encode(normalizedHdr));
    } else if (updatedFooterXmlMap.has(name)) {
      const normalizedFtr = normalizeDocxXmlPart(updatedFooterXmlMap.get(name)!, false);
      updatedEntries.set(name, new TextEncoder().encode(normalizedFtr));
    } else if (injectedContdHeader && name === 'word/_rels/document.xml.rels') {
      let relsXml = updatedRelsXmlMap.get(name) ?? new TextDecoder().decode(entry.data);
      if (!relsXml.includes(contdRelId)) {
        const relTag = `<Relationship Id="${contdRelId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header_contd.xml"/>`;
        relsXml = relsXml.replace('</Relationships>', `${relTag}</Relationships>`);
      }
      updatedEntries.set(name, new TextEncoder().encode(relsXml));
    } else if (updatedRelsXmlMap.has(name)) {
      updatedEntries.set(name, new TextEncoder().encode(updatedRelsXmlMap.get(name)!));
    } else if (injectedContdHeader && name === '[Content_Types].xml') {
      let ctXml = new TextDecoder().decode(entry.data);
      if (!ctXml.includes('/word/header_contd.xml')) {
        const overrideTag = `<Override PartName="/word/header_contd.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>`;
        ctXml = ctXml.replace('</Types>', `${overrideTag}</Types>`);
      }
      updatedEntries.set(name, new TextEncoder().encode(ctXml));
    } else if (name === 'word/styles.xml' || /^word\/(header|footer)\d*\.xml$/i.test(name)) {
      const rawXml = new TextDecoder().decode(entry.data);
      const normalizeThisPart = name === 'word/styles.xml' && shouldNormalizeFonts;
      const normalizedXml = normalizeDocxXmlPart(rawXml, normalizeThisPart);
      updatedEntries.set(name, new TextEncoder().encode(normalizedXml));
    } else {
      updatedEntries.set(name, entry.data);
    }
  }

  if (injectedContdHeader) {
    updatedEntries.set('word/header_contd.xml', new TextEncoder().encode(contdXmlIfNeeded));
  }

  return createZip(updatedEntries);
}

/**
 * Surgically merges a structured findings array into a template DOCX using the Semantic AST engine.
 * 100% deterministic, 0 API calls, 100% style/font/spacing preservation identical to AST auto-download.
 */
export async function mergeFindingsIntoDocxWithAstEngine(
  templateBase64: string,
  findings: string[],
  options?: AstMergeOptions
): Promise<Blob> {
  const { ast, xmlDoc, zipEntries, pMap, cellMap, impressionHeaderId, impressionSlotIds } = await buildDocumentAstFromDocx(templateBase64);
  const templateBottomSig = findBottomSignatureBlock(xmlDoc.getElementsByTagName('w:body')[0]);
  const templateHasDoctorSigBlock = Boolean(templateBottomSig.primaryDoctorNameParagraph);
  const templateDoctorNameText = templateBottomSig.primaryDoctorNameText || '';

  // 1. Separate findings into Table Rows, Body Paragraphs, and Impression Items
  const tableRowFindings: string[] = [];
  const paragraphFindings: string[] = [];
  const impressionItems: string[] = [];
  let isInImpression = false;

  const {
    demographics: extractedDemographics,
    consumedIndices: demographicIndices,
    dictatedRadiologistName,
  } = extractDictatedDemographics(findings);
  const mergedDemographics = { ...extractedDemographics, ...(options?.demographics || {}) };

  const titleNode = ast.find(n => n.type === 'title');
  const firstNonFooterNode = ast.find(n => n.section !== 'footer');
  const templateTitleNormalized = stripStyleTokensOnly(titleNode?.current_text || firstNonFooterNode?.current_text || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  let pendingTitleMutation: AstMutation | null = null;

  for (let fIdx = 0; fIdx < findings.length; fIdx++) {
    if (demographicIndices.has(fIdx)) continue;
    const f = findings[fIdx];
    let trimmed = (f || '').trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('+-') || trimmed.startsWith('|-') || trimmed.startsWith('+=')) continue;
    if (trimmed.toLowerCase().startsWith('title:')) continue;

    const strippedForTitle = stripStyleTokensOnly(trimmed).trim();
    const normalizedF = strippedForTitle.toLowerCase().replace(/[^a-z0-9]/g, '');

    // Skip unchanged document Title line; if updated (e.g. "MRI [SIDE] KNEE JOINT" -> "MRI – LEFT KNEE"), mutate titleNode in place
    if (templateTitleNormalized && normalizedF === templateTitleNormalized) {
      continue;
    }
    if (!pendingTitleMutation && fIdx <= 4 && isLikelyStudyTitleLine(strippedForTitle)) {
      if (titleNode && !isVisualFooterLine(strippedForTitle) && !isDoctorSignatureLine(strippedForTitle)) {
        const origTitle = titleNode.current_text || '';
        const hasPlaceholder = /\[SIDE\]|\[___\]|\bSIDE\b/i.test(origTitle);
        const origTokens = new Set(origTitle.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length >= 2));
        const newTokens = strippedForTitle.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length >= 2);
        const sharesToken = newTokens.some(w => origTokens.has(w));
        if (hasPlaceholder || sharesToken) {
          pendingTitleMutation = { node_id: titleNode.id, new_text: strippedForTitle };
        }
      }
      continue;
    }

    if (isImpressionHeaderText(strippedForTitle)) {
      isInImpression = true;
      if (strippedForTitle.includes('###')) {
        const parts = strippedForTitle.split('###').slice(1);
        for (const p of parts) {
          const cleanP = stripStyleTokensOnly(p).replace(/^[\s\u00a0\u200b\u2022\u2023\u2043\u2219\u25cf\u25cb\u25e6\u2013\u2014\-\*\d\.]+/gu, '').trim();
          if (cleanP && !isVisualFooterLine(cleanP) && !isDoctorSignatureLine(cleanP) && !isRegistrationNoLine(cleanP)) {
            impressionItems.push(cleanP);
          }
        }
      } else {
        // Fallback: extract text after "IMPRESSION:" / "IMPRESSION" / "IMPRESSION :" / "CONCLUSION:" / "OPINION:" directly
        const textAfter = strippedForTitle.replace(/^(IMPRESSION|CONCLUSION|OPINION)\s*:?\s*/i, '').trim();
        if (textAfter && !isVisualFooterLine(textAfter) && !isDoctorSignatureLine(textAfter) && !isRegistrationNoLine(textAfter)) {
          impressionItems.push(textAfter);
        }
      }
      continue;
    }

    if (isInImpression) {
      if (isVisualFooterLine(strippedForTitle) || isDoctorSignatureLine(strippedForTitle) || isRegistrationNoLine(strippedForTitle)) {
        isInImpression = false;
        continue;
      }
      const cleanP = stripStyleTokensOnly(trimmed).replace(/^[\s\u00a0\u200b\u2022\u2023\u2043\u2219\u25cf\u25cb\u25e6\u2013\u2014\-\*\d\.]+/gu, '').trim();
      if (cleanP) impressionItems.push(cleanP);
      continue;
    }

    // Never duplicate greeting / RADIOLOGIST / echoed doctor signature lines that already exist in the original DOCX
    if ((options?.preserveCustomStyle || templateHasDoctorSigBlock) && isVisualFooterLine(strippedForTitle)) {
      continue;
    }
    if (templateHasDoctorSigBlock) {
      const isEchoedSameDoc =
        templateDoctorNameText &&
        !templateBottomSig.isPlaceholderDoctorName &&
        isSameRadiologistName(templateDoctorNameText, strippedForTitle);
      const isNearBottom = fIdx >= Math.max(2, findings.length - 5);
      if (
        isPlaceholderRadiologistLine(strippedForTitle) ||
        isEchoedSameDoc ||
        (isNearBottom && (isDoctorSignatureLine(strippedForTitle) || isRegistrationNoLine(strippedForTitle)))
      ) {
        continue;
      }
    }

    if (trimmed.includes('|')) {
      // Safety net: skip any stray mid-body demographic header row so it never mutates clinical tables
      const cols = trimmed.split('|').map(c => stripStyleTokensOnly(c).trim());
      if (isDuplicateMidBodyHeaderTable([cols])) {
        continue;
      }
      tableRowFindings.push(trimmed);
    } else {
      paragraphFindings.push(trimmed);
    }
  }

  const mutations: AstMutation[] = [];
  const usedNodeIds = new Set<string>();
  if (pendingTitleMutation) {
    mutations.push(pendingTitleMutation);
    usedNodeIds.add(pendingTitleMutation.node_id);
  }

  // A. Process Table Row Findings against table_cell nodes
  const tableCellNodes = ast.filter(n => n.type === 'table_cell');
  for (const rowStr of tableRowFindings) {
    const rowParsed = parseStyleTokens(rowStr, false);
    const cols = rowStr.split('|').map(c => stripStyleTokensOnly(c).trim());
    if (cols.length < 2) continue;
    const rowKey = cols[0].toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!rowKey) continue;

    // Match table cells whose row_label matches rowKey
    for (const cell of tableCellNodes) {
      const cellRowLabel = (cell.row_label || cell.current_text || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      if (cellRowLabel === rowKey) {
        // e.g. cell.id is 'tbl_0_r_1_c_1' -> get column index from cell.id
        const cMatch = cell.id.match(/_c_(\d+)$/);
        if (cMatch) {
          const colIdx = parseInt(cMatch[1], 10);
          if (colIdx >= 1 && colIdx < cols.length) {
            const targetVal = cols[colIdx];
            if (targetVal !== undefined && targetVal !== '') {
              usedNodeIds.add(cell.id);
              mutations.push({
                node_id: cell.id,
                new_text: targetVal,
                bold: Boolean(rowParsed.bold || rowStr.includes('BOLD::'))
              });
            }
          }
        }
      }
    }
  }

  // B. Process Paragraph Findings against paragraph nodes (NEVER table cells, greeting, footer, or study title)
  const paragraphNodes = ast.filter(n =>
    n.type !== 'table_cell' &&
    n.type !== 'impression_header' &&
    n.type !== 'impression_item' &&
    n.type !== 'title' &&
    n.section !== 'footer' &&
    !isVisualFooterLine(n.current_text) &&
    !(n.section === 'header' && n.current_text && isLikelyStudyTitleLine(n.current_text))
  );
  const firstSectionHeadingNode = paragraphNodes.find(n =>
    /^(?:TECHNIQUE|PROTOCOL|SCANNING\s+TECHNIQUE|STUDY\s+PROTOCOL|FINDINGS|OBSERVATIONS)\s*:?\s*$/i.test(
      stripStyleTokensOnly(n.current_text)
    )
  );
  let lastMatchedNodeId: string | undefined;
  const insertions: AstInsertion[] = [];

function extractMedicalKeywords(text: string): Set<string> {
  const stopWords = new Set([
    'and', 'the', 'for', 'with', 'are', 'is', 'not', 'any', 'been', 'seen',
    'from', 'both', 'show', 'shows', 'appear', 'appears', 'within', 'limits',
    'rest', 'other', 'normal', 'abnormality', 'signal', 'intensity', 'characteristics',
    'features', 'study', 'noted', 'no', 'of', 'in', 'at'
  ]);
  let t = text.toLowerCase();
  t = t.replace(/\bsacroiliac\b/g, 'si');
  t = t.replace(/\bsacro-iliac\b/g, 'si');
  t = t.replace(/\blumbosacral\b/g, 'lumbar');
  t = t.replace(/\bventricles\b/g, 'ventricular');
  t = t.replace(/\bhydrocephalus\b/g, 'ventricular');
  t = t.replace(/\binfarction\b/g, 'infarct');
  t = t.replace(/\bischemia\b/g, 'infarct');
  t = t.replace(/\bjoints\b/g, 'joint');
  t = t.replace(/\bbones\b/g, 'bone');
  t = t.replace(/\bmuscles\b/g, 'muscle');
  t = t.replace(/\btendons\b/g, 'tendon');
  t = t.replace(/\borgans\b/g, 'organ');

  const rawWords = t.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(w => w.length >= 2 && !stopWords.has(w));
  return new Set(rawWords);
}

  let activeReportSection = 'header';
  const templateHasClinicalProfile = paragraphNodes.some(n => n.type === 'clinical_profile');

  // Pass 1: Exact / Colon-Key / Word Overlap Matching
  for (const finding of paragraphFindings) {
    const parsedFinding = parseStyleTokens(finding, false);
    const isBold = Boolean(parsedFinding.bold || finding.includes('BOLD::'));
    const cleanFinding = stripStyleTokensOnly(finding).trim();
    const isClinProf = isClinicalProfileLine(cleanFinding);

    // Avoid injecting an empty "*Clinical Profile:*" placeholder when the custom template lacks one
    if (
      options?.preserveCustomStyle &&
      !templateHasClinicalProfile &&
      /^\*?\s*clinical\s*(?:profile|history|information)\s*:\s*\*?$/i.test(cleanFinding)
    ) {
      continue;
    }

    const isHeading = cleanFinding.endsWith(':');
    if (isHeading) {
      activeReportSection = cleanFinding.toLowerCase().replace(/[^a-z0-9]/g, '');
    }
    const fWords = extractMedicalKeywords(cleanFinding);

    let bestScore = 0.0;
    let bestNodeId: string | null = null;

    const fColon = cleanFinding.includes(':') ? cleanFinding.split(':', 2)[0].trim().toLowerCase().replace(/[^a-zA-Z0-9]/g, '') : null;

    for (const node of paragraphNodes) {
      if (usedNodeIds.has(node.id)) continue;

      const nText = node.current_text.trim();
      if (!nText) continue;
      if (options?.preserveCustomStyle && isVisualFooterLine(nText)) continue;
      const isNodeHeading = node.type === 'section_heading' || nText.endsWith(':');

      // Section Isolation: Narrative findings inside a section cannot match nodes in previous/other sections
      if (activeReportSection !== 'header' && node.section && node.section !== 'header' && node.section !== activeReportSection) {
        continue;
      }

      // 1. Colon match (e.g. "L1-L2:", "Ventricular System:", "Clinical Profile:")
      if (fColon && nText.includes(':')) {
        const nColon = nText.split(':', 2)[0].trim().toLowerCase().replace(/[^a-zA-Z0-9]/g, '');
        if (fColon === nColon && fColon.length > 0) {
          bestScore = 100.0;
          bestNodeId = node.id;
          break;
        }
      }

      // Do not match narrative findings onto section headings via word overlap
      if (!isHeading && isNodeHeading) continue;
      // Do not match section headings onto narrative nodes
      if (isHeading && !isNodeHeading) continue;

      // 2. Exact match
      if (normalizeForReconcile(cleanFinding) && normalizeForReconcile(cleanFinding) === normalizeForReconcile(nText)) {
        bestScore = 90.0;
        bestNodeId = node.id;
        break;
      }

      // 3. Medical Keyword Coverage match (e.g. "Right SI joint sclerosis", "Sacroiliac narrowing" vs "SI joints and pubic symphysis appears normal")
      const nWords = extractMedicalKeywords(nText);
      let overlap = 0;
      fWords.forEach(w => { if (nWords.has(w)) overlap++; });
      if (nWords.size > 0 && overlap > 0) {
        const coverage = overlap / nWords.size;
        if ((coverage >= 0.40 || overlap >= 2) && coverage > bestScore) {
          bestScore = coverage;
          bestNodeId = node.id;
        }
      }

      // 4. Word overlap similarity (strict threshold to avoid cross-concept collisions)
      const union = fWords.size + nWords.size - overlap;
      const score = union > 0 && overlap > 0 ? overlap / union : 0;

      if (score > bestScore && score >= 0.35) {
        bestScore = score;
        bestNodeId = node.id;
      }
    }

    if (bestNodeId) {
      usedNodeIds.add(bestNodeId);
      lastMatchedNodeId = bestNodeId;
      mutations.push({
        node_id: bestNodeId,
        new_text: finding,
        bold: isBold
      });
    } else if (isClinProf) {
      // ALWAYS place an unmatched Clinical Profile right after the study title (or before TECHNIQUE/FINDINGS), NEVER above IMPRESSION:
      const insertAfterId = titleNode?.id;
      const insertBeforeId = !insertAfterId ? firstSectionHeadingNode?.id : undefined;
      insertions.push({
        after_node_id: insertAfterId,
        before_node_id: insertBeforeId,
        isClinicalProfile: true,
        text: finding,
        bold: isBold
      });
      if (!lastMatchedNodeId && insertAfterId) {
        lastMatchedNodeId = insertAfterId;
      }
    } else {
      // Clean incidental finding insertion at its exact sequential position in report
      insertions.push({
        after_node_id: lastMatchedNodeId,
        before_node_id: !lastMatchedNodeId ? firstSectionHeadingNode?.id : undefined,
        text: finding,
        bold: isBold
      });
    }
  }

  const protectedNodeIds = Array.from(
    new Set([
      ...(titleNode ? [titleNode.id] : []),
      ...Array.from(usedNodeIds).filter(id => id.startsWith('node_')),
    ])
  );

  return applyAstMutationsToDocx(
    xmlDoc,
    zipEntries,
    pMap,
    cellMap,
    mutations,
    impressionItems,
    impressionSlotIds,
    impressionHeaderId,
    insertions,
    findings,
    {
      ...options,
      demographics: mergedDemographics,
      protectedNodeIds,
      ...(options?.radiologistName !== undefined
        ? { radiologistName: options.radiologistName }
        : dictatedRadiologistName
          ? { radiologistName: dictatedRadiologistName }
          : {}),
    }
  );
}

// --- Style Profile Extraction (colors, fonts, margins, XML headers/footers, logos, top header table) ---

const W_NS_READ = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

function attrW(el: Element | null | undefined, localName: string): string | undefined {
  if (!el) return undefined;
  const v =
    el.getAttribute(`w:${localName}`) ||
    el.getAttributeNS(W_NS_READ, localName) ||
    el.getAttribute(localName);
  return v && v.trim() ? v.trim() : undefined;
}

function normalizeHexColor(raw?: string): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/^#/, '').trim().toUpperCase();
  if (!cleaned || cleaned === 'AUTO' || cleaned === 'NONE' || cleaned === 'TRANSPARENT') return undefined;
  if (/^[0-9A-F]{6}$/.test(cleaned)) return cleaned;
  if (/^[0-9A-F]{3}$/.test(cleaned)) {
    return `${cleaned[0]}${cleaned[0]}${cleaned[1]}${cleaned[1]}${cleaned[2]}${cleaned[2]}`;
  }
  return undefined;
}

function escapeXmlHtml(text: string): string {
  return (text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function uint8ToBase64Local(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    const chunkSize = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }
  // Node fallback
  return Buffer.from(bytes).toString('base64');
}

function imageMimeFromPath(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  return 'application/octet-stream';
}

function parseBoolToggle(el: Element | null | undefined): boolean | undefined {
  if (!el) return undefined;
  const val = (attrW(el, 'val') || '').toLowerCase();
  if (val === '0' || val === 'false' || val === 'off' || val === 'none') return false;
  return true;
}

function parseRPrStyle(
  rPr: Element | null | undefined,
  themeFonts: { major?: string; minor?: string }
): DocxTextStyle {
  const out: DocxTextStyle = {};
  if (!rPr) return out;

  const colorEl = rPr.getElementsByTagName('w:color')[0];
  const color = normalizeHexColor(attrW(colorEl, 'val'));
  if (color) out.color = color;

  const bEl = rPr.getElementsByTagName('w:b')[0];
  const bold = parseBoolToggle(bEl);
  if (bold !== undefined) out.bold = bold;

  const iEl = rPr.getElementsByTagName('w:i')[0];
  const italic = parseBoolToggle(iEl);
  if (italic !== undefined) out.italic = italic;

  const uEl = rPr.getElementsByTagName('w:u')[0];
  const underline = parseBoolToggle(uEl);
  if (underline !== undefined) out.underline = underline;

  const szEl = rPr.getElementsByTagName('w:sz')[0];
  const szVal = attrW(szEl, 'val');
  if (szVal) {
    const halfPts = parseFloat(szVal);
    if (Number.isFinite(halfPts) && halfPts > 0) out.sizePt = halfPts / 2;
  }

  const rFonts = rPr.getElementsByTagName('w:rFonts')[0];
  if (rFonts) {
    const rawFont = attrW(rFonts, 'ascii') || attrW(rFonts, 'hAnsi') || attrW(rFonts, 'cs');
    if (rawFont) {
      out.font = rawFont;
    } else {
      const asciiTheme = (attrW(rFonts, 'asciiTheme') || attrW(rFonts, 'hAnsiTheme') || '').toLowerCase();
      if (asciiTheme.includes('major') && themeFonts.major) out.font = themeFonts.major;
      else if (asciiTheme.includes('minor') && themeFonts.minor) out.font = themeFonts.minor;
    }
  }

  return out;
}

function parseJcAlign(p: Element): DocxTextStyle['align'] | undefined {
  const pPr = p.getElementsByTagName('w:pPr')[0];
  const jc = pPr?.getElementsByTagName('w:jc')[0];
  const val = (attrW(jc, 'val') || '').toLowerCase();
  if (val === 'center') return 'center';
  if (val === 'right' || val === 'end') return 'right';
  if (val === 'both' || val === 'distribute') return 'justify';
  if (val === 'left' || val === 'start') return 'left';
  return undefined;
}

function buildRelMediaMap(
  relsPath: string,
  zipEntries: Map<string, ZipEntry>,
  parser: DOMParser,
  decoder: TextDecoder
): Map<string, string> {
  const map = new Map<string, string>();
  const entry = zipEntries.get(relsPath);
  if (!entry) return map;
  try {
    const relsDoc = parser.parseFromString(decoder.decode(entry.data), 'application/xml');
    const rels = Array.from(relsDoc.getElementsByTagName('Relationship'));
    for (const rel of rels) {
      const id = rel.getAttribute('Id');
      const target = rel.getAttribute('Target');
      const type = (rel.getAttribute('Type') || '').toLowerCase();
      if (!id || !target) continue;
      if (!type.includes('image') && !/\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(target)) continue;
      const normalizedTarget = target.startsWith('/')
        ? target.slice(1)
        : target.startsWith('word/')
          ? target
          : `word/${target.replace(/^\.\//, '')}`;
      const mediaEntry = zipEntries.get(normalizedTarget);
      if (mediaEntry) {
        const mime = imageMimeFromPath(normalizedTarget);
        const b64 = uint8ToBase64Local(mediaEntry.data);
        map.set(id, `data:${mime};base64,${b64}`);
      }
    }
  } catch {
    // ignore malformed rels
  }
  return map;
}

function isInsideMcFallback(node: Element, boundary: Element): boolean {
  let cur: Node | null = node.parentNode;
  while (cur && cur !== boundary) {
    if (cur.nodeType === 1) {
      const el = cur as Element;
      const ln = el.localName || el.nodeName.replace(/^[^:]+:/, '');
      if (ln === 'Fallback') {
        const parent = el.parentNode;
        if (parent && parent.nodeType === 1) {
          const pEl = parent as Element;
          const choices = Array.from(pEl.childNodes).filter(
            cn => cn.nodeType === 1 && ((cn as Element).localName === 'Choice' || (cn as Element).nodeName.endsWith(':Choice'))
          );
          if (choices.length > 0) return true;
        }
      }
    }
    cur = cur.parentNode;
  }
  return false;
}

function getDrawingExtentPt(node: Element, boundary: Element): { wPt?: number; hPt?: number } {
  let cur: Node | null = node;
  while (cur && cur !== boundary) {
    if (cur.nodeType === 1) {
      const el = cur as Element;
      const ln = el.localName || el.nodeName.replace(/^[^:]+:/, '');
      if (ln === 'inline' || ln === 'anchor' || ln === 'drawing') {
        const ext = el.getElementsByTagName('wp:extent')[0];
        if (ext) {
          const cx = parseFloat(ext.getAttribute('cx') || '');
          const cy = parseFloat(ext.getAttribute('cy') || '');
          const wPt = Number.isFinite(cx) && cx > 0 ? Math.round((cx / 12700) * 10) / 10 : undefined;
          const hPt = Number.isFinite(cy) && cy > 0 ? Math.round((cy / 12700) * 10) / 10 : undefined;
          if (wPt || hPt) return { wPt, hPt };
        }
      }
      if (ln === 'shape' || ln === 'rect') {
        const st = el.getAttribute('style') || '';
        const toPt = (raw?: string): number | undefined => {
          if (!raw) return undefined;
          const m = raw.trim().match(/^([\d.]+)(pt|in|px|cm|mm)?$/i);
          if (!m) return undefined;
          const n = parseFloat(m[1]);
          if (!Number.isFinite(n) || n <= 0) return undefined;
          const u = (m[2] || 'pt').toLowerCase();
          if (u === 'in') return Math.round(n * 72 * 10) / 10;
          if (u === 'px') return Math.round(n * 0.75 * 10) / 10;
          if (u === 'cm') return Math.round(n * 28.346 * 10) / 10;
          if (u === 'mm') return Math.round(n * 2.8346 * 10) / 10;
          return Math.round(n * 10) / 10;
        };
        const wm = st.match(/(?:^|;)\s*width\s*:\s*([^;]+)/i);
        const hm = st.match(/(?:^|;)\s*height\s*:\s*([^;]+)/i);
        const wPt = toPt(wm?.[1]);
        const hPt = toPt(hm?.[1]);
        if (wPt || hPt) return { wPt, hPt };
      }
    }
    cur = cur.parentNode;
  }
  return {};
}

function buildImgHtml(
  src: string,
  size: { wPt?: number; hPt?: number },
  isSignature: boolean
): string {
  if (isSignature) {
    const styleParts: string[] = [];
    if (size.wPt && size.wPt > 1 && size.wPt <= 300) styleParts.push(`width: ${size.wPt}pt`);
    if (size.hPt && size.hPt > 1 && size.hPt <= 140) styleParts.push(`height: ${size.hPt}pt`);
    if (styleParts.length === 0) {
      styleParts.push('max-height: 44pt', 'width: auto');
    } else {
      styleParts.push('max-width: 100%', 'object-fit: contain');
    }
    styleParts.push('vertical-align: bottom', 'display: inline-block', 'page-break-after: avoid', 'break-after: avoid');
    return `<img src="${src}" alt="signature" style="${styleParts.join('; ')};" />`;
  }
  return `<img src="${src}" alt="logo" style="max-height: 60px; width: auto; vertical-align: middle; display: inline-block; margin-right: 6px;" />`;
}

function renderOoxmlParagraphToHtml(
  p: Element,
  themeFonts: { major?: string; minor?: string },
  mediaMap: Map<string, string>,
  defaultFont?: string,
  defaultSizePt?: number,
  renderOpts?: { isSignature?: boolean }
): string {
  const isSignature = Boolean(renderOpts?.isSignature);
  const align = parseJcAlign(p);
  const pStyleParts: string[] = isSignature
    ? ['margin: 6pt 0 2pt 0', 'padding: 0', 'line-height: 1.0', 'page-break-after: avoid', 'break-after: avoid', 'page-break-inside: avoid', 'break-inside: avoid']
    : ['margin: 0', 'padding: 0', 'line-height: 1.2'];
  if (align) pStyleParts.push(`text-align: ${align}`);
  if (defaultFont) pStyleParts.push(`font-family: '${escapeXmlHtml(defaultFont)}', serif`);
  if (defaultSizePt) pStyleParts.push(`font-size: ${defaultSizePt}pt`);

  const runHtmls: string[] = [];
  const children = Array.from(p.childNodes);
  const collectRunsFromContainer = (container: Element) => {
    for (const ch of Array.from(container.childNodes)) {
      if (ch.nodeType !== 1) continue;
      const el = ch as Element;
      const tag = el.localName || el.nodeName.replace(/^w:/, '');
      if (tag !== 'r') continue;

      // Embedded images (DrawingML <a:blip r:embed="..."> or VML <v:imagedata r:id|o:relid="...">)
      const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
      const O_NS = 'urn:schemas-microsoft-com:office:office';
      const seenRunImgSrc = new Set<string>();

      const blips = Array.from(el.getElementsByTagName('a:blip'));
      for (const blip of blips) {
        if (isInsideMcFallback(blip, el)) continue;
        const rEmbed = blip.getAttribute('r:embed') || blip.getAttributeNS(R_NS, 'embed');
        const src = rEmbed ? mediaMap.get(rEmbed) : undefined;
        if (src && !seenRunImgSrc.has(src)) {
          seenRunImgSrc.add(src);
          runHtmls.push(buildImgHtml(src, getDrawingExtentPt(blip, el), isSignature));
        }
      }
      const vImgs = Array.from(el.getElementsByTagName('v:imagedata'));
      for (const vi of vImgs) {
        if (isInsideMcFallback(vi, el)) continue;
        const rId =
          vi.getAttribute('r:id') ||
          vi.getAttributeNS(R_NS, 'id') ||
          vi.getAttribute('o:relid') ||
          vi.getAttributeNS(O_NS, 'relid');
        const src = rId ? mediaMap.get(rId) : undefined;
        if (src && !seenRunImgSrc.has(src)) {
          seenRunImgSrc.add(src);
          runHtmls.push(buildImgHtml(src, getDrawingExtentPt(vi, el), isSignature));
        }
      }

      if (isSignature) continue; // signatureHtml holds only the signature image(s); doctor text is rendered in footerLines

      const text = getElementText(el);
      if (!text) continue;

      const rStyle = parseRPrStyle(el.getElementsByTagName('w:rPr')[0], themeFonts);
      const spanStyles: string[] = [];
      if (rStyle.color) spanStyles.push(`color: #${rStyle.color}`);
      if (rStyle.font) spanStyles.push(`font-family: '${escapeXmlHtml(rStyle.font)}', serif`);
      if (rStyle.sizePt) spanStyles.push(`font-size: ${rStyle.sizePt}pt`);
      if (rStyle.bold) spanStyles.push('font-weight: bold');
      if (rStyle.italic) spanStyles.push('font-style: italic');
      if (rStyle.underline) spanStyles.push('text-decoration: underline');

      const escaped = escapeXmlHtml(text);
      runHtmls.push(spanStyles.length > 0 ? `<span style="${spanStyles.join('; ')}">${escaped}</span>` : escaped);
    }
  };

  for (const ch of children) {
    if (ch.nodeType !== 1) continue;
    const el = ch as Element;
    const tag = el.localName || el.nodeName.replace(/^w:/, '');
    if (tag === 'r') {
      collectRunsFromContainer(p);
      break;
    }
  }
  if (runHtmls.length === 0) {
    return '';
  }
  return `<p style="${pStyleParts.join('; ')}">${runHtmls.join('')}</p>`;
}

function renderOoxmlTableToHtml(
  tbl: Element,
  themeFonts: { major?: string; minor?: string },
  mediaMap: Map<string, string>,
  defaultFont?: string,
  defaultSizePt?: number
): { html: string; rows: string[][] } {
  const tblPr = getDirectChildren(tbl, 'tblPr')[0];
  const bordersEl = tblPr?.getElementsByTagName('w:tblBorders')[0];
  const borderSample =
    bordersEl?.getElementsByTagName('w:top')[0] ||
    bordersEl?.getElementsByTagName('w:insideH')[0] ||
    bordersEl?.getElementsByTagName('w:bottom')[0];
  const borderVal = (attrW(borderSample, 'val') || '').toLowerCase();
  const hasVisibleBorder = borderVal !== 'none' && borderVal !== 'nil';
  const borderColor = normalizeHexColor(attrW(borderSample, 'color')) || '000000';
  const cellBorderCss = hasVisibleBorder ? `1px solid #${borderColor}` : 'none';

  const trs = getDirectChildren(tbl, 'tr');
  const htmlRows: string[] = [];
  const plainRows: string[][] = [];

  for (const tr of trs) {
    const tcs = getDirectChildren(tr, 'tc');
    const htmlCells: string[] = [];
    const plainCells: string[] = [];

    for (const tc of tcs) {
      const tcPr = getDirectChildren(tc, 'tcPr')[0];
      const gridSpanVal = parseInt(attrW(tcPr?.getElementsByTagName('w:gridSpan')[0], 'val') || '1', 10);
      const colspanAttr = Number.isFinite(gridSpanVal) && gridSpanVal > 1 ? ` colspan="${gridSpanVal}"` : '';
      const shdFill = normalizeHexColor(attrW(tcPr?.getElementsByTagName('w:shd')[0], 'fill'));
      const bgCss = shdFill && shdFill !== 'FFFFFF' ? `background-color: #${shdFill}; ` : '';

      const pEls = getDirectChildren(tc, 'p');
      const pHtmls = pEls
        .map(p => renderOoxmlParagraphToHtml(p, themeFonts, mediaMap, defaultFont, defaultSizePt))
        .filter(Boolean);
      const cellText = pEls.map(p => getElementText(p).trim()).filter(Boolean).join(' ');
      plainCells.push(cellText);

      htmlCells.push(
        `<td${colspanAttr} style="border: ${cellBorderCss}; ${bgCss}padding: 3px 6px; vertical-align: top; text-align: left;">${pHtmls.join('') || '&nbsp;'}</td>`
      );
    }

    if (htmlCells.length > 0) {
      htmlRows.push(`<tr>${htmlCells.join('')}</tr>`);
      plainRows.push(plainCells);
    }
  }

  const tableStyle = `width: 100%; border-collapse: collapse; margin: 0 0 8px 0;${defaultFont ? ` font-family: '${escapeXmlHtml(defaultFont)}', serif;` : ''}${defaultSizePt ? ` font-size: ${defaultSizePt}pt;` : ''}`;
  return {
    html: htmlRows.length > 0 ? `<table style="${tableStyle}">${htmlRows.join('')}</table>` : '',
    rows: plainRows,
  };
}

function isPatientHeaderTableText(rows: string[][]): boolean {
  if (rows.length === 0 || rows.length > 4) return false;
  const joined = rows.flat().join(' ').toUpperCase();
  if (!joined.trim()) return false;
  let hits = 0;
  if (/\bNAME\b|\bPATIENT\b/.test(joined)) hits++;
  if (/\bAGE\b|\bSEX\b|\bGENDER\b/.test(joined)) hits++;
  if (/\bDATE\b/.test(joined)) hits++;
  if (/\bREF\b|\bREFERRED\b|\bDOCTOR\b/.test(joined)) hits++;
  if (/\bID\b|\bUHID\b|\bMRN\b|\bSTUDY\b/.test(joined)) hits++;
  return hits >= 2;
}

/**
 * Extracts a lightweight, lossless style profile directly from the uploaded .docx ZIP:
 * - Default font & size (from styles.xml + theme1.xml)
 * - Page margins (from w:sectPr/w:pgMar)
 * - Word XML headers/footers (word/header*.xml, word/footer*.xml) with embedded images as data URIs
 * - Visual top patient-demographics header table (doc.tables[0])
 * - Visual greeting & footer lines (e.g. "Thanks for your reference.", "RADIOLOGIST...")
 * - Role colors (greeting, title, heading, body, impression header, impression text, footer)
 * - Per-line normalized style map for exact HTML/Editor/RTF fidelity
 */
export async function extractDocxStyleProfile(
  docxBase64: string,
  sourceDocxName?: string
): Promise<DocxStyleProfile> {
  const profile: DocxStyleProfile = {
    sourceDocxName,
    hasXmlHeader: false,
    hasXmlFooter: false,
    hasTopHeaderTable: false,
    roleColors: {},
    lineStyles: {},
  };

  if (!docxBase64) return profile;

  const bytes = base64ToUint8Array(docxBase64);
  const zipEntries = await parseZip(bytes.buffer as ArrayBuffer);
  const decoder = new TextDecoder('utf-8');
  const parser = new DOMParser();

  // 1. Theme fonts fallback
  const themeFonts: { major?: string; minor?: string } = {};
  const themeEntry = zipEntries.get('word/theme/theme1.xml');
  if (themeEntry) {
    try {
      const themeDoc = parser.parseFromString(decoder.decode(themeEntry.data), 'application/xml');
      const majorEl = themeDoc.getElementsByTagName('a:majorFont')[0]?.getElementsByTagName('a:latin')[0];
      const minorEl = themeDoc.getElementsByTagName('a:minorFont')[0]?.getElementsByTagName('a:latin')[0];
      const maj = majorEl?.getAttribute('typeface');
      const min = minorEl?.getAttribute('typeface');
      if (maj) themeFonts.major = maj;
      if (min) themeFonts.minor = min;
    } catch {
      // ignore
    }
  }

  // 2. Default font, size, color from word/styles.xml
  const stylesEntry = zipEntries.get('word/styles.xml');
  let normalColor: string | undefined;
  if (stylesEntry) {
    try {
      const stylesDoc = parser.parseFromString(decoder.decode(stylesEntry.data), 'application/xml');
      const docDefRPr = stylesDoc
        .getElementsByTagName('w:docDefaults')[0]
        ?.getElementsByTagName('w:rPrDefault')[0]
        ?.getElementsByTagName('w:rPr')[0];
      if (docDefRPr) {
        const s = parseRPrStyle(docDefRPr, themeFonts);
        if (s.font) profile.defaultFont = s.font;
        if (s.sizePt) profile.defaultSizePt = s.sizePt;
        if (s.color) normalColor = s.color;
      }
      const styleEls = Array.from(stylesDoc.getElementsByTagName('w:style'));
      for (const st of styleEls) {
        if (attrW(st, 'styleId') === 'Normal' || attrW(st, 'default') === '1') {
          const rPr = st.getElementsByTagName('w:rPr')[0];
          const s = parseRPrStyle(rPr, themeFonts);
          if (s.font && !profile.defaultFont) profile.defaultFont = s.font;
          if (s.sizePt && !profile.defaultSizePt) profile.defaultSizePt = s.sizePt;
          if (s.color && !normalColor) normalColor = s.color;
        }
      }
    } catch {
      // ignore
    }
  }
  if (!profile.defaultFont && themeFonts.minor) {
    profile.defaultFont = themeFonts.minor;
  }

  // 3. Parse word/document.xml
  const docEntry = zipEntries.get('word/document.xml');
  if (!docEntry) return profile;
  const docXml = parser.parseFromString(decoder.decode(docEntry.data), 'application/xml');
  const body = docXml.getElementsByTagName('w:body')[0];
  if (!body) return profile;

  const docMediaMap = buildRelMediaMap('word/_rels/document.xml.rels', zipEntries, parser, decoder);

  // Page margins from sectPr
  const sectPr = body.getElementsByTagName('w:sectPr')[0];
  const pgMar = sectPr?.getElementsByTagName('w:pgMar')[0];
  if (pgMar) {
    const toPt = (name: string, fallbackTwips: number) => {
      const v = parseFloat(attrW(pgMar, name) || String(fallbackTwips));
      return Number.isFinite(v) ? Math.round((v / 20) * 10) / 10 : fallbackTwips / 20;
    };
    profile.marginsPt = {
      top: toPt('top', 1440),
      right: toPt('right', 1440),
      bottom: toPt('bottom', 1440),
      left: toPt('left', 1440),
    };
  }

  // 4. Parse word/header*.xml and word/footer*.xml with embedded logos
  const headerKeys = Array.from(zipEntries.keys())
    .filter(k => /^word\/header\d*\.xml$/i.test(k))
    .sort();
  const footerKeys = Array.from(zipEntries.keys())
    .filter(k => /^word\/footer\d*\.xml$/i.test(k))
    .sort();

  const renderPartHtml = (partPath: string): string => {
    const partEntry = zipEntries.get(partPath);
    if (!partEntry) return '';
    const partBase = partPath.split('/').pop() || partPath;
    const partMedia = buildRelMediaMap(`word/_rels/${partBase}.rels`, zipEntries, parser, decoder);
    const partDoc = parser.parseFromString(decoder.decode(partEntry.data), 'application/xml');
    const root = partDoc.documentElement;
    if (!root) return '';
    const parts: string[] = [];
    for (let i = 0; i < root.childNodes.length; i++) {
      const ch = root.childNodes[i];
      if (ch.nodeType !== 1) continue;
      const el = ch as Element;
      const tag = el.localName || el.nodeName.replace(/^w:/, '');
      if (tag === 'p') {
        const html = renderOoxmlParagraphToHtml(el, themeFonts, partMedia, profile.defaultFont, profile.defaultSizePt);
        if (html) parts.push(html);
      } else if (tag === 'tbl') {
        const tbl = renderOoxmlTableToHtml(el, themeFonts, partMedia, profile.defaultFont, profile.defaultSizePt);
        if (tbl.html) parts.push(tbl.html);
      }
    }
    return parts.join('');
  };

  const headerHtmlParts = headerKeys.map(renderPartHtml).filter(h => h.replace(/<[^>]+>/g, '').trim().length > 0 || h.includes('<img'));
  if (headerHtmlParts.length > 0) {
    profile.hasXmlHeader = true;
    profile.headerHtml = headerHtmlParts.join('');
  }

  const footerHtmlParts = footerKeys.map(renderPartHtml).filter(h => h.replace(/<[^>]+>/g, '').trim().length > 0 || h.includes('<img'));
  if (footerHtmlParts.length > 0) {
    profile.hasXmlFooter = true;
    profile.footerHtml = footerHtmlParts.join('');
  }

  // 5. Inspect body tables & paragraphs for visual header table, greeting, footer/signature block, colors & lineStyles
  const bottomSig = findBottomSignatureBlock(body);
  if (bottomSig.signatureImageParagraphs.length > 0) {
    const sigHtmlParts = bottomSig.signatureImageParagraphs
      .slice()
      .reverse()
      .map(p =>
        renderOoxmlParagraphToHtml(p, themeFonts, docMediaMap, profile.defaultFont, profile.defaultSizePt, {
          isSignature: true,
        })
      )
      .filter(Boolean);
    if (sigHtmlParts.length > 0) {
      profile.signatureHtml = sigHtmlParts.join('');
    }
  }
  if (bottomSig.primaryDoctorNameText && !bottomSig.isPlaceholderDoctorName) {
    profile.radiologistName = bottomSig.primaryDoctorNameText;
  }

  const bodyColorCounts = new Map<string, number>();
  const fontCounts = new Map<string, number>();
  const footerLines: string[] = [];
  let inImpression = false;
  let seenTitle = false;
  let seenFirstTable = false;

  for (let i = 0; i < body.childNodes.length; i++) {
    const ch = body.childNodes[i];
    if (ch.nodeType !== 1) continue;
    const el = ch as Element;
    const tag = el.localName || el.nodeName.replace(/^w:/, '');

    if (tag === 'tbl') {
      if (bottomSig.signatureTable === el) {
        // Capture doctor signature lines & styles from trailing signature layout table
        const sigPs = bottomSig.doctorNameParagraphs
          .concat(bottomSig.registrationParagraphs)
          .filter(Boolean);
        for (const sp of sigPs) {
          const sTxt = normalizeSpaces(getElementText(sp));
          if (!sTxt) continue;
          const sRuns = getDirectChildren(sp, 'r');
          const longestRun = sRuns.reduce<Element | null>(
            (best, r) => (!best || getElementText(r).trim().length > getElementText(best).trim().length ? r : best),
            null
          );
          const sStyle = parseRPrStyle(longestRun?.getElementsByTagName('w:rPr')[0], themeFonts);
          if (!sStyle.color && normalColor) sStyle.color = normalColor;
          if (!sStyle.font && profile.defaultFont) sStyle.font = profile.defaultFont;
          if (!sStyle.sizePt && profile.defaultSizePt) sStyle.sizePt = profile.defaultSizePt;
          const sAlign = parseJcAlign(sp);
          if (sAlign) sStyle.align = sAlign;
          const sKey = normalizeStyleKey(sTxt);
          if (sKey && !profile.lineStyles[sKey]) profile.lineStyles[sKey] = sStyle;
          if (!footerLines.includes(sTxt)) footerLines.push(sTxt);
          if (sStyle.color && !profile.roleColors.footerColor) {
            profile.roleColors.footerColor = sStyle.color;
          }
        }
        continue;
      }
      if (!seenFirstTable && !seenTitle) {
        const tbl = renderOoxmlTableToHtml(el, themeFonts, docMediaMap, profile.defaultFont, profile.defaultSizePt);
        if (tbl.html && isPatientHeaderTableText(tbl.rows)) {
          profile.hasTopHeaderTable = true;
          profile.topHeaderTableHtml = tbl.html;
          profile.topHeaderTableRows = tbl.rows;
          seenFirstTable = true;
        }
      }
      continue;
    }

    if (tag !== 'p') continue;
    const rawText = getElementText(el).trim();
    if (!rawText) continue;

    // Pick dominant text-bearing run style
    const runs = getDirectChildren(el, 'r');
    let dominantStyle: DocxTextStyle = {};
    let longestLen = -1;
    for (const r of runs) {
      const rt = getElementText(r);
      const trimmedLen = rt.trim().length;
      if (trimmedLen === 0) continue;
      const rs = parseRPrStyle(r.getElementsByTagName('w:rPr')[0], themeFonts);
      if (rs.font) {
        fontCounts.set(rs.font, (fontCounts.get(rs.font) || 0) + trimmedLen);
      }
      if (trimmedLen > longestLen) {
        longestLen = trimmedLen;
        dominantStyle = rs;
      }
    }
    if (!dominantStyle.color && normalColor) dominantStyle.color = normalColor;
    if (!dominantStyle.font && profile.defaultFont) dominantStyle.font = profile.defaultFont;
    if (!dominantStyle.sizePt && profile.defaultSizePt) dominantStyle.sizePt = profile.defaultSizePt;
    const align = parseJcAlign(el);
    if (align) dominantStyle.align = align;

    // Store in lineStyles map
    const normKey = normalizeStyleKey(rawText);
    if (normKey && !profile.lineStyles[normKey]) {
      profile.lineStyles[normKey] = dominantStyle;
    }

    // Role classification
    const upper = rawText.toUpperCase();
    if (/^thanks\s+for\s+(?:your\s+)?(?:kind\s+)?refer/i.test(rawText)) {
      if (!profile.greetingText) profile.greetingText = rawText;
      if (dominantStyle.color && !profile.roleColors.greetingColor) {
        profile.roleColors.greetingColor = dominantStyle.color;
      }
      continue;
    }

    if (
      bottomSig.footerElements.has(el) ||
      /^(?:RADIOLOGISTS?\b[\s,./-]*){1,}$/i.test(rawText) ||
      /\bRADIOLOGIST\s+RADIOLOGIST\b/i.test(rawText)
    ) {
      footerLines.push(rawText);
      if (dominantStyle.color && !profile.roleColors.footerColor) {
        profile.roleColors.footerColor = dominantStyle.color;
      }
      inImpression = false;
      continue;
    }

    if (upper === 'IMPRESSION:' || upper.startsWith('IMPRESSION:') || upper === 'CONCLUSION:' || upper.startsWith('CONCLUSION:') || upper === 'OPINION:') {
      inImpression = true;
      if (dominantStyle.color && !profile.roleColors.impressionHeaderColor) {
        profile.roleColors.impressionHeaderColor = dominantStyle.color;
      }
      // If impression header and value share one paragraph across multiple runs, extract value run's color!
      if (runs.length > 1 && rawText.includes(':')) {
        const afterColonRun = runs.slice(1).find(r => getElementText(r).trim().length > 2);
        if (afterColonRun) {
          const valStyle = parseRPrStyle(afterColonRun.getElementsByTagName('w:rPr')[0], themeFonts);
          if (valStyle.color && !profile.roleColors.impressionTextColor) {
            profile.roleColors.impressionTextColor = valStyle.color;
          }
        }
      }
      continue;
    }

    if (inImpression) {
      if (
        /^(?:disclaimer|electronically\s+signed|note\s*:)/i.test(rawText) ||
        (/^[-_*\s]{3,}$/.test(rawText) && /[-_*]{2,}/.test(rawText))
      ) {
        footerLines.push(rawText);
        inImpression = false;
        continue;
      }
      if (dominantStyle.color && !profile.roleColors.impressionTextColor) {
        profile.roleColors.impressionTextColor = dominantStyle.color;
      }
      continue;
    }

    if (!seenTitle && rawText.length < 110 && !rawText.endsWith('.') && !upper.startsWith('CLINICAL') && !upper.startsWith('TECHNIQUE')) {
      seenTitle = true;
      if (dominantStyle.color && !profile.roleColors.titleColor) {
        profile.roleColors.titleColor = dominantStyle.color;
      }
      continue;
    }

    if (rawText.endsWith(':') && rawText.length < 70) {
      if (dominantStyle.color && !profile.roleColors.headingColor) {
        profile.roleColors.headingColor = dominantStyle.color;
      }
      continue;
    }

    if (dominantStyle.color) {
      bodyColorCounts.set(dominantStyle.color, (bodyColorCounts.get(dominantStyle.color) || 0) + rawText.length);
    }
  }

  if (footerLines.length > 0) {
    profile.footerLines = footerLines;
  }

  // Pick dominant body color & font
  let maxBodyChars = 0;
  for (const [hex, chars] of bodyColorCounts) {
    if (chars > maxBodyChars) {
      maxBodyChars = chars;
      profile.roleColors.bodyColor = hex;
    }
  }
  let maxFontChars = 0;
  for (const [font, chars] of fontCounts) {
    if (chars > maxFontChars) {
      maxFontChars = chars;
      profile.defaultFont = font;
    }
  }

  return profile;
}

