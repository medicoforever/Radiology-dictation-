import { parseZip, createZip, parseDocx, base64ToUint8Array, ZipEntry } from './docxService';
import {
  BulkSaveTemplatesResult,
  getUserTemplates,
  saveUserTemplatesBulk,
  UserTemplate,
} from './templateStorage';

export interface TemplatePackSourceOption {
  id: string;
  label: string;
  kind: 'docx_folder' | 'json_entry';
  folderPrefix?: string; // '' means all .docx in zip
  jsonEntryName?: string;
  count: number;
  withSkillsCount: number;
  hasGlobalSkill: boolean;
  globalSkillFileName?: string;
}

export interface InspectedTemplatePack {
  fileName: string;
  fileType: 'zip' | 'json';
  sources: TemplatePackSourceOption[];
  defaultSourceId: string;
  totalDocxCount: number;
  totalSkillTxtCount: number;
  globalSkillPrompt?: string;
  globalSkillFileName?: string;
  packManifestName?: string;
  hasSignature?: boolean;
  signatureFileName?: string;
  radiologistName?: string;
  /** Internal parsed entries reused on import without re-reading the file */
  _zipEntries?: Map<string, ZipEntry>;
  _skillByNum?: Map<string, string>;
  _skillByStem?: Map<string, string>;
  _globalSkillByPrefix?: Map<string, { text: string; fileName: string }>;
  _jsonTemplates?: UserTemplate[];
}

export interface ImportTemplatePackOptions {
  sourceId: string;
  includeSkills: boolean;
  includeGlobalSkill?: boolean;
  globalSkillOverride?: string;
  duplicateMode: 'skip' | 'overwrite';
  onProgress?: (done: number, total: number, currentName: string) => void;
}

export type ModalityCode = 'CT' | 'MRI' | 'DX' | 'US' | 'PROC' | 'CUSTOM';

/**
 * Copy-paste prompt any user can give to Gemini, ChatGPT, or Claude alongside their raw
 * radiology Word templates to produce a clean, privacy-scrubbed, ready-to-import .zip pack.
 */
export const AI_PACK_BUILDER_PROMPT = `You are a radiology template pack engineer. Convert the raw Word report files I attach (plus my optional signature image such as signature.png / sign.jpg and desired reporting radiologist name, if provided) into ONE clean, ready-to-import .zip pack for my radiology dictation app.

CRITICAL RULES:
1. PRIVACY & NORMALIZATION (every .docx):
   - Preserve the ORIGINAL Word .docx file formatting (exact fonts, font sizes, red/blue/black colors, margins, logos/images, bordered header table, and footer layout).
   - Blank ONLY the patient demographic VALUES inside the top header table (Name, Age/Sex, Ref By, Date, ID-No) — keep the labels, borders, fonts, and colors intact. Also check inside textboxes (<w:txbxContent>) and Word headers/footers.
   - Keep zero real patient names, phones, emails, dates, or old doctor names anywhere.
   - Remove abnormal findings from the normal baseline template body & IMPRESSION — move any removed abnormal phrasing into that template's per-template *_skill.txt instead.
   - Replace laterality placeholders with [SIDE] and measurement blanks with [___] (never produce "[SIDE] x").
   - Give every file a clear sequential filename including modality, protocol, and sex if applicable (e.g., 001_CT ABDOMEN & PELVIS (CONTRAST - MALE).docx).

2. TWO-TIER OPTIONAL SKILLS (ZERO BLOAT — DO NOT REPEAT SHARED RULES IN EVERY FILE):
   - Create ONE root file: \`global_skill.txt\` containing ONLY rules shared across my whole scan center:
     • Exact modality style matrix (e.g., CT = red #FF0000 titles/IMPRESSION & blue #0000FF normal impression; MRI = black; X-Ray = red; USG = colonless IMPRESSION)
     • Greeting line (e.g., "Thanks for your reference.") & footer/signature rules — explicitly keep the baked-in bottom signature image + reporting radiologist name untouched and NEVER emit or duplicate a generic "RADIOLOGIST" line (only override if a different doctor is explicitly dictated)
     • House phrasing/spelling preferences, IMPRESSION style (non-verb, bulleted vs flush), and limited-protocol rules (e.g., DWI-only prunes unperformed sequences and contradicted "no infarct" lines)
     • Zero-fabrication demographics rule (fill only dictated header values; leave undictated fields blank)
   - Create \`skills/<NNN>_<template_name>_skill.txt\` ONLY for templates that actually have UNIQUE rules:
     • Moved abnormal phrasing / grading criteria from that source report
     • Special measurement tables to preserve (e.g., spine levels, follicular grid, elastography, AV fistula Doppler)
     • Any template-specific pitfalls, exceptions, or typos to handle cleanly
     (Skip creating an empty/boilerplate *_skill.txt for simple normal templates!)

3. OPTIONAL SIGNATURE IMAGE & RADIOLOGIST NAME:
   - If I attach a signature image (e.g., \`signature.png\` or \`sign.jpg\`) and/or specify my desired reporting radiologist name:
     • Cleanly crop the signature to a tight white or transparent stamp (dark crisp ink, no borders/shadows), save a root copy as \`signature.png\`, and size it ~1.4–1.6 in wide (proportional height).
     • Embed it immediately ABOVE the reporting radiologist name/credentials line at the bottom of EVERY \`.docx\`, with \`<w:keepNext/>\` on the signature image paragraph so Word never splits the signature from the name across a page break.
     • Replace any old doctor names, credentials, or literal \`RADIOLOGIST\` placeholders at the bottom so ONLY my desired radiologist name + signature appear.
     • Record \`radiologistName\` and \`signatureFile\` in \`pack_manifest.json\`.
   - If I do NOT provide a signature image or radiologist name, remove any old doctor names and leave a clean \`RADIOLOGIST\` footer placeholder.

4. PACK LAYOUT (inside ONE .zip):
   - \`global_skill.txt\` (optional — shared center rules)
   - \`signature.png\` (optional — clean cropped signature image)
   - \`pack_manifest.json\` (optional): {"packName": "<My Scan Center>", "globalSkillFile": "global_skill.txt", "radiologistName": "DR. <FULL NAME>, <QUALIFICATIONS>", "signatureFile": "signature.png"}
   - \`templates/<MODALITY>/<NNN>_<NAME>.docx\` (CT, MRI, DX, US, PROC)
   - \`skills/<NNN>_<NAME>_skill.txt\` (optional — only where unique rules exist)

5. Verify before returning:
   - Every .docx opens cleanly as a valid ZIP/XML with zero leftover patient PII, zero leftover old doctor names, zero abnormal leaks, and (if provided) the signature image properly linked right above the radiologist name with \`<w:keepNext/>\`.
   - Output the final downloadable .zip plus a short index summary (total count per modality, which templates have unique skills, signature/name status, and any missing templates or quirks found).`;

function isGlobalSkillPath(cleanPath: string): boolean {
  const lower = cleanPath.toLowerCase();
  const base = lower.split('/').pop() || '';
  if (!base.endsWith('.txt') && !base.endsWith('.md')) return false;
  return /^(?:00[\s._-]*)?(?:global[\s._-]*skill|pack[\s._-]*skill|shared[\s._-]*skill)(?:s)?\.(?:txt|md)$/i.test(base);
}

function isPackManifestJsonPath(cleanPath: string): boolean {
  const base = (cleanPath.split('/').pop() || '').toLowerCase();
  return base === 'pack_manifest.json' || base === 'manifest.json';
}

function isSignatureAssetPath(cleanPath: string): boolean {
  const parts = cleanPath.split('/').filter(Boolean);
  if (parts.length === 0 || parts.length > 2) return false;
  const base = parts[parts.length - 1];
  return /^(?:signature|sign)\.(?:png|jpe?g)$/i.test(base);
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function isIgnoredZipPath(rawPath: string): boolean {
  const p = rawPath.replace(/\\/g, '/');
  if (!p || p.endsWith('/')) return true;
  if (p.includes('__MACOSX/')) return true;
  const base = p.split('/').pop() || '';
  if (!base || base.startsWith('~$') || base.startsWith('.')) return true;
  const lower = base.toLowerCase();
  if (lower === 'thumbs.db' || lower === 'desktop.ini' || lower === '.ds_store') return true;
  return false;
}

export function inferTemplateModality(pathOrName: string, sampleText?: string): ModalityCode {
  const upperPath = (pathOrName || '').toUpperCase();
  const upperText = (sampleText || '').slice(0, 350).toUpperCase();

  // Check explicit folder names first
  if (/\/(USG|USG_DOPPLER|ULTRASOUND|US)\//.test(upperPath)) return 'US';
  if (/\/(X-RAY|XRAY|DX|RADIOGRAPH)\//.test(upperPath)) return 'DX';
  if (/\/(PROCEDURES?|PROC)\//.test(upperPath)) return 'PROC';
  if (/\/MRI\//.test(upperPath)) return 'MRI';
  if (/\/CT\//.test(upperPath)) return 'CT';

  // Check title/filename + header text
  const combined = `${upperPath} ${upperText}`;
  if (/\b(USG|ULTRASOUND|SONOGRAPHY|SONOGRAM|NEUROSONO|FOLLICULAR|FETAL\s+ECHO|ELASTOGRAPHY|DOPPLER)\b/.test(combined)) {
    return 'US';
  }
  if (/\b(FNAC|TRUCUT|GUIDED\s*-?\s*BIOPSY|PROCEDURE)\b/.test(combined)) {
    return 'PROC';
  }
  if (/\b(X[\s-]*RAY|RADIOGRAPH|CHEST\s+P\.?A|CHEST\s+A\.?P|IVP)\b/.test(combined) && !/\b(CT|C\.T|MRI|M\.R\.I)\b/.test(upperPath)) {
    return 'DX';
  }
  if (/\b(MRI|M\.R\.I|MRCP|MRA\b|MRV\b|MR[\s-]+(?:BRAIN|SPINE|KNEE|HIP|SHOULDER|PELVIS|ABDOMEN|ANKLE|WRIST|ELBOW|PROSTATE))\b/.test(combined)) {
    return 'MRI';
  }
  if (/\b(CT|C\.T|CECT|HRCT|CTPA|ANGIOGRAM|AORTOGRAM|VENOGRAM|CISTERNOGRAM|ENTEROGRAPHY|UROGRAM)\b/.test(combined)) {
    return 'CT';
  }
  return 'CUSTOM';
}

export function cleanTemplateDisplayName(fileName: string): string {
  const base = (fileName.split('/').pop() || fileName).replace(/\.docx$/i, '');
  return base
    .replace(/^\d{1,4}[\s._-]+/, '') // strip leading "001_" numeric index
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || base;
}

function extractLeadingIndex(fileName: string): string | null {
  const base = (fileName.split('/').pop() || '').trim();
  const cMatch = base.match(/^(C\d{1,4})(?:[._\s-]+|$)/i);
  if (cMatch) {
    const num = parseInt(cMatch[1].slice(1), 10);
    return Number.isFinite(num) ? `C${num}` : cMatch[1].toUpperCase();
  }
  const m = base.match(/^(\d{1,4})(?:[._\s-]+|$)/);
  return m ? String(parseInt(m[1], 10)) : null;
}

function normalizeMatchStem(fileName: string): string {
  const base = (fileName.split('/').pop() || '')
    .replace(/\.docx$/i, '')
    .replace(/_skill\.txt$|\.skill\.txt$|\.txt$/i, '')
    .replace(/^(?:C)?\d{1,4}[\s._-]+/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return base;
}

function findMatchingSkill(
  docxPath: string,
  skillByNum: Map<string, string>,
  skillByStem: Map<string, string>
): string | undefined {
  const num = extractLeadingIndex(docxPath);
  if (num && skillByNum.has(num)) {
    return skillByNum.get(num);
  }
  const stem = normalizeMatchStem(docxPath);
  if (stem && skillByStem.has(stem)) {
    return skillByStem.get(stem);
  }
  return undefined;
}

function normalizeJsonTemplateList(raw: unknown): UserTemplate[] {
  if (!Array.isArray(raw)) {
    throw new Error('JSON file must contain an array of templates.');
  }
  const out: UserTemplate[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name.trim() : '';
    if (!name) continue;
    const isBuiltIn = Boolean(obj.isBuiltIn);
    const id = typeof obj.id === 'string' ? obj.id : '';
    if (isBuiltIn || id.startsWith('builtin_') || id.startsWith('tpl_')) continue;

    const text = typeof obj.text === 'string' ? obj.text : '';
    const lines = Array.isArray(obj.lines)
      ? obj.lines.filter((l): l is string => typeof l === 'string')
      : text
        ? text.split('\n').map(l => l.trim()).filter(Boolean)
        : undefined;
    const docxRaw = obj.docxFile && typeof obj.docxFile === 'object' ? (obj.docxFile as Record<string, unknown>) : undefined;
    const docxFile =
      docxRaw && typeof docxRaw.name === 'string'
        ? {
            name: docxRaw.name,
            data: typeof docxRaw.data === 'string' ? docxRaw.data : undefined,
            size: typeof docxRaw.size === 'number' ? docxRaw.size : 0,
            extractedText: typeof docxRaw.extractedText === 'string' ? docxRaw.extractedText : text,
            extractedHtml: typeof docxRaw.extractedHtml === 'string' ? docxRaw.extractedHtml : undefined,
          }
        : undefined;

    const rawMod = typeof obj.modality === 'string' ? obj.modality.trim().toUpperCase() : '';
    const modality = rawMod || inferTemplateModality(name, text || docxFile?.extractedText);
    const category = typeof obj.category === 'string' && obj.category.trim() ? obj.category.trim() : modality;

    out.push({
      id: id || '',
      templateId: typeof obj.templateId === 'string' ? obj.templateId : undefined,
      templateNumber: typeof obj.templateNumber === 'number' ? obj.templateNumber : undefined,
      name,
      text: text || docxFile?.extractedText || (lines ? lines.join('\n') : ''),
      lines,
      images: Array.isArray(obj.images) ? (obj.images as Array<{ data: string; mimeType: string }>) : [],
      docxFile,
      skillPrompt: typeof obj.skillPrompt === 'string' && obj.skillPrompt.trim() ? obj.skillPrompt : undefined,
      globalSkillPrompt: typeof obj.globalSkillPrompt === 'string' && obj.globalSkillPrompt.trim() ? obj.globalSkillPrompt : undefined,
      createdAt: typeof obj.createdAt === 'number' ? obj.createdAt : Date.now(),
      isBuiltIn: false,
      modality,
      category,
    });
  }
  return out;
}

/**
 * Inspects a user-selected .zip or .json template pack WITHOUT writing to IndexedDB yet.
 * Works with:
 *   1. Plain .zip of .docx files (nested or flat, with or without skills)
 *   2. .zip of .docx files + optional matching *_skill.txt files
 *   3. Standalone .json pack (raddoc_custom_templates.json / *_WITH_SKILLS.json) or .json inside a .zip
 */
export async function inspectTemplatePack(file: File): Promise<InspectedTemplatePack> {
  const lowerName = file.name.toLowerCase();

  if (lowerName.endsWith('.json') || file.type === 'application/json') {
    const rawText = await file.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new Error('Could not parse this JSON file. Please verify it is valid JSON.');
    }
    const templates = normalizeJsonTemplateList(parsed);
    if (templates.length === 0) {
      throw new Error('No valid custom templates were found in this JSON file.');
    }
    const withSkills = templates.filter(t => Boolean(t.skillPrompt && t.skillPrompt.trim())).length;
    const jsonGlobalSkill = templates.find(t => t.globalSkillPrompt && t.globalSkillPrompt.trim())?.globalSkillPrompt?.trim();
    return {
      fileName: file.name,
      fileType: 'json',
      sources: [
        {
          id: 'json_root',
          label: `${file.name} (${templates.length} templates)`,
          kind: 'json_entry',
          count: templates.length,
          withSkillsCount: withSkills,
          hasGlobalSkill: Boolean(jsonGlobalSkill),
          globalSkillFileName: jsonGlobalSkill ? file.name : undefined,
        },
      ],
      defaultSourceId: 'json_root',
      totalDocxCount: templates.filter(t => Boolean(t.docxFile?.data)).length,
      totalSkillTxtCount: withSkills,
      globalSkillPrompt: jsonGlobalSkill,
      globalSkillFileName: jsonGlobalSkill ? file.name : undefined,
      hasSignature: false,
      _jsonTemplates: templates,
    };
  }

  if (!lowerName.endsWith('.zip') && !file.type.includes('zip')) {
    throw new Error('Please select a .zip or .json template pack file.');
  }

  const buffer = await file.arrayBuffer();
  const entries = await parseZip(buffer);
  const decoder = new TextDecoder('utf-8');

  const docxPaths: string[] = [];
  const jsonPaths: string[] = [];
  const skillByNum = new Map<string, string>();
  const skillByStem = new Map<string, string>();
  const globalSkillByPrefix = new Map<string, { text: string; fileName: string }>();
  let packManifestName: string | undefined;
  let manifestGlobalSkillText: string | undefined;
  let manifestGlobalSkillFile: string | undefined;
  let manifestRadiologistName: string | undefined;
  let manifestSignatureFile: string | undefined;
  let manifestDepth = Infinity;
  let detectedSignatureFileName: string | undefined;
  let detectedSignatureDepth = Infinity;
  let detectedSignatureIsPreferred = false;

  const normalizeManifestRelPath = (p: string): string =>
    p.replace(/\\/g, '/').replace(/^\.\//, '').trim().toLowerCase();

  for (const [rawPath, entry] of entries.entries()) {
    const cleanPath = rawPath.replace(/\\/g, '/');
    if (isIgnoredZipPath(cleanPath)) continue;
    const lowerPath = cleanPath.toLowerCase();

    if (lowerPath.endsWith('.docx')) {
      docxPaths.push(cleanPath);
    } else if (isSignatureAssetPath(cleanPath)) {
      const parts = cleanPath.split('/').filter(Boolean);
      const depth = parts.length - 1;
      const shortFile = parts[parts.length - 1] || cleanPath;
      const isPreferred = /^signature\./i.test(shortFile);
      if (
        depth < detectedSignatureDepth ||
        (depth === detectedSignatureDepth && isPreferred && !detectedSignatureIsPreferred)
      ) {
        detectedSignatureFileName = shortFile;
        detectedSignatureDepth = depth;
        detectedSignatureIsPreferred = isPreferred;
      }
    } else if (isGlobalSkillPath(cleanPath)) {
      const globalText = decoder.decode(entry.data).trim();
      if (!globalText) continue;
      // Store under folder prefix (e.g. '' for root, or '01_CORE_SCAN_CENTER/' for subfolder)
      const parts = cleanPath.split('/');
      parts.pop();
      // If placed inside a "skills/" folder, associate it with the parent directory
      if (parts.length > 0 && parts[parts.length - 1].toLowerCase() === 'skills') {
        parts.pop();
      }
      const prefix = parts.length > 0 ? `${parts.join('/')}/` : '';
      const shortFile = cleanPath.split('/').pop() || cleanPath;
      globalSkillByPrefix.set(prefix, { text: globalText, fileName: shortFile });
    } else if (isPackManifestJsonPath(cleanPath)) {
      const depth = cleanPath.split('/').filter(Boolean).length - 1;
      if (depth < manifestDepth) {
        try {
          const manifest = JSON.parse(decoder.decode(entry.data)) as Record<string, unknown>;
          manifestDepth = depth;
          packManifestName =
            typeof manifest.packName === 'string' && manifest.packName.trim()
              ? manifest.packName.trim()
              : undefined;
          manifestGlobalSkillText =
            typeof manifest.globalSkill === 'string' && manifest.globalSkill.trim()
              ? manifest.globalSkill.trim()
              : undefined;
          manifestGlobalSkillFile =
            typeof manifest.globalSkillFile === 'string' && manifest.globalSkillFile.trim()
              ? manifest.globalSkillFile.trim()
              : undefined;
          manifestRadiologistName =
            typeof manifest.radiologistName === 'string' && manifest.radiologistName.trim()
              ? manifest.radiologistName.trim()
              : undefined;
          manifestSignatureFile =
            typeof manifest.signatureFile === 'string' && manifest.signatureFile.trim()
              ? manifest.signatureFile.trim()
              : undefined;
        } catch {
          // Ignore malformed manifest
        }
      }
    } else if (lowerPath.endsWith('.json')) {
      jsonPaths.push(cleanPath);
    } else if (
      lowerPath.endsWith('.txt') &&
      (lowerPath.includes('skill') || lowerPath.includes('skills/')) &&
      !/readme/i.test(cleanPath)
    ) {
      const skillText = decoder.decode(entry.data).trim();
      if (!skillText) continue;
      const num = extractLeadingIndex(cleanPath);
      if (num) skillByNum.set(num, skillText);
      const stem = normalizeMatchStem(cleanPath);
      if (stem) skillByStem.set(stem, skillText);
    }
  }

  // If manifest referenced a specific globalSkillFile path and we haven't captured it yet, load it
  if (!manifestGlobalSkillText && manifestGlobalSkillFile) {
    const targetLower = normalizeManifestRelPath(manifestGlobalSkillFile);
    for (const [rawPath, entry] of entries.entries()) {
      const cleanPath = rawPath.replace(/\\/g, '/');
      if (isIgnoredZipPath(cleanPath)) continue;
      if (cleanPath.toLowerCase() === targetLower || cleanPath.toLowerCase().endsWith(`/${targetLower}`)) {
        const text = decoder.decode(entry.data).trim();
        if (text) {
          globalSkillByPrefix.set('', { text, fileName: cleanPath.split('/').pop() || cleanPath });
        }
        break;
      }
    }
  } else if (manifestGlobalSkillText && !globalSkillByPrefix.has('')) {
    globalSkillByPrefix.set('', { text: manifestGlobalSkillText, fileName: 'pack_manifest.json' });
  }

  // Resolve signatureFile from pack_manifest.json first, falling back to any root/wrapper signature image
  let resolvedSignatureFileName: string | undefined;
  if (manifestSignatureFile) {
    const targetLower = normalizeManifestRelPath(manifestSignatureFile);
    for (const rawPath of entries.keys()) {
      const cleanPath = rawPath.replace(/\\/g, '/');
      if (isIgnoredZipPath(cleanPath)) continue;
      if (cleanPath.toLowerCase() === targetLower || cleanPath.toLowerCase().endsWith(`/${targetLower}`)) {
        resolvedSignatureFileName = cleanPath.split('/').pop() || cleanPath;
        break;
      }
    }
  }
  if (!resolvedSignatureFileName && detectedSignatureFileName) {
    resolvedSignatureFileName = detectedSignatureFileName;
  }

  const resolveGlobalSkillForPrefix = (folderPrefix: string): { text: string; fileName: string } | undefined => {
    if (globalSkillByPrefix.has(folderPrefix)) return globalSkillByPrefix.get(folderPrefix);
    // Walk up parent directories to find shared root wrapper global_skill.txt
    const parts = folderPrefix.split('/').filter(Boolean);
    while (parts.length > 0) {
      parts.pop();
      const parentPrefix = parts.length > 0 ? `${parts.join('/')}/` : '';
      if (globalSkillByPrefix.has(parentPrefix)) return globalSkillByPrefix.get(parentPrefix);
    }
    if (globalSkillByPrefix.has('')) return globalSkillByPrefix.get('');
    // Fallback if zip has exactly one global skill file inside a shared root wrapper folder
    if (globalSkillByPrefix.size === 1) return Array.from(globalSkillByPrefix.values())[0];
    return undefined;
  };

  const sources: TemplatePackSourceOption[] = [];

  // Build folder-level choices if zip contains .docx files grouped into distinct sub-packs
  if (docxPaths.length > 0) {
    // Strip a single shared top-level wrapper folder when computing sub-pack options
    const segLists = docxPaths.map(p => p.split('/'));
    const hasSharedRoot =
      segLists.every(s => s.length >= 2) &&
      segLists.every(s => s[0] === segLists[0][0]);
    const depthIdx = hasSharedRoot ? 1 : 0;
    const sharedRootPrefix = hasSharedRoot ? `${segLists[0][0]}/` : '';

    const byGroup = new Map<string, string[]>();
    for (const p of docxPaths) {
      const parts = p.split('/');
      if (parts.length > depthIdx + 1) {
        const prefix = parts.slice(0, depthIdx + 1).join('/') + '/';
        const list = byGroup.get(prefix) || [];
        list.push(p);
        byGroup.set(prefix, list);
      }
    }

    const totalWithSkills = docxPaths.filter(p => Boolean(findMatchingSkill(p, skillByNum, skillByStem))).length;
    const rootGlobal = resolveGlobalSkillForPrefix(sharedRootPrefix);
    sources.push({
      id: 'docx_all',
      label: `All .docx templates in ZIP (${docxPaths.length})`,
      kind: 'docx_folder',
      folderPrefix: '',
      count: docxPaths.length,
      withSkillsCount: totalWithSkills,
      hasGlobalSkill: Boolean(rootGlobal),
      globalSkillFileName: rootGlobal?.fileName,
    });

    if (byGroup.size >= 2) {
      for (const [prefix, paths] of Array.from(byGroup.entries()).sort((a, b) => a[0].localeCompare(b[0]))) {
        const shortLabel = prefix.split('/').filter(Boolean).pop() || prefix;
        const withSkills = paths.filter(p => Boolean(findMatchingSkill(p, skillByNum, skillByStem))).length;
        const groupGlobal = resolveGlobalSkillForPrefix(prefix);
        sources.push({
          id: `folder:${prefix}`,
          label: `${shortLabel} (${paths.length} .docx)`,
          kind: 'docx_folder',
          folderPrefix: prefix,
          count: paths.length,
          withSkillsCount: withSkills,
          hasGlobalSkill: Boolean(groupGlobal),
          globalSkillFileName: groupGlobal?.fileName,
        });
      }
    }
  }

  // Also expose embedded JSON packs inside the zip (super fast import!)
  for (const jp of jsonPaths.sort()) {
    const entry = entries.get(jp) || entries.get(jp.replace(/\//g, '\\'));
    if (!entry) continue;
    try {
      const parsed = normalizeJsonTemplateList(JSON.parse(decoder.decode(entry.data)));
      if (parsed.length > 0) {
        const withSkills = parsed.filter(t => Boolean(t.skillPrompt && t.skillPrompt.trim())).length;
        const jsonParts = jp.split('/');
        jsonParts.pop();
        const jsonPrefix = jsonParts.length > 0 ? `${jsonParts.join('/')}/` : '';
        const jsonGlobal =
          parsed.find(t => t.globalSkillPrompt && t.globalSkillPrompt.trim())?.globalSkillPrompt?.trim() ||
          resolveGlobalSkillForPrefix(jsonPrefix)?.text;
        const shortName = jp.split('/').pop() || jp;
        sources.push({
          id: `json:${jp}`,
          label: `JSON Pack: ${shortName} (${parsed.length})`,
          kind: 'json_entry',
          jsonEntryName: jp,
          count: parsed.length,
          withSkillsCount: withSkills,
          hasGlobalSkill: Boolean(jsonGlobal),
          globalSkillFileName: jsonGlobal ? (resolveGlobalSkillForPrefix(jsonPrefix)?.fileName || shortName) : undefined,
        });
      }
    } catch {
      // Ignore unrelated/invalid JSON files inside arbitrary zips
    }
  }

  if (sources.length === 0) {
    throw new Error('No .docx templates or valid template pack .json files were found in this ZIP.');
  }

  const defaultGlobal = resolveGlobalSkillForPrefix(sources[0].folderPrefix || '');

  return {
    fileName: file.name,
    fileType: 'zip',
    sources,
    defaultSourceId: sources[0].id,
    totalDocxCount: docxPaths.length,
    totalSkillTxtCount: Math.max(skillByNum.size, skillByStem.size),
    globalSkillPrompt: defaultGlobal?.text,
    globalSkillFileName: defaultGlobal?.fileName,
    packManifestName,
    hasSignature: Boolean(resolvedSignatureFileName),
    signatureFileName: resolvedSignatureFileName,
    radiologistName: manifestRadiologistName,
    _zipEntries: entries,
    _skillByNum: skillByNum,
    _skillByStem: skillByStem,
    _globalSkillByPrefix: globalSkillByPrefix,
  };
}

export function getGlobalSkillForPackSource(
  pack: InspectedTemplatePack,
  sourceId: string
): { text: string; fileName: string } | undefined {
  const source = pack.sources.find(s => s.id === sourceId) || pack.sources[0];
  if (!source) return undefined;
  if (source.kind === 'json_entry' && pack._jsonTemplates) {
    const t = pack._jsonTemplates.find(item => item.globalSkillPrompt && item.globalSkillPrompt.trim());
    if (t?.globalSkillPrompt) {
      return { text: t.globalSkillPrompt.trim(), fileName: pack.fileName };
    }
  }
  const map = pack._globalSkillByPrefix;
  if (map && map.size > 0) {
    const targetPrefix = source.folderPrefix ||
      (source.jsonEntryName ? `${source.jsonEntryName.split('/').slice(0, -1).join('/')}/`.replace(/^\/$/, '') : '');
    if (map.has(targetPrefix)) return map.get(targetPrefix);
    const parts = targetPrefix.split('/').filter(Boolean);
    while (parts.length > 0) {
      parts.pop();
      const parent = parts.length > 0 ? `${parts.join('/')}/` : '';
      if (map.has(parent)) return map.get(parent);
    }
    if (map.has('')) return map.get('');
    if (map.size === 1) return Array.from(map.values())[0];
  }
  if (pack.globalSkillPrompt) {
    return { text: pack.globalSkillPrompt, fileName: pack.globalSkillFileName || 'global_skill.txt' };
  }
  return undefined;
}

/**
 * Parses and imports the chosen source from an inspected .zip or .json pack
 * in ONE single IndexedDB transaction + ONE single Google Drive sync.
 */
export async function importTemplatePack(
  pack: InspectedTemplatePack,
  options: ImportTemplatePackOptions
): Promise<BulkSaveTemplatesResult> {
  const source = pack.sources.find(s => s.id === options.sourceId) || pack.sources[0];
  if (!source) {
    throw new Error('Selected template pack source is no longer available.');
  }

  const sourcePackName = (pack.packManifestName || pack.fileName || source.label || 'Uploaded Pack').trim();
  const packSlug = sourcePackName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'pack';
  const sourcePackId = `pack_${packSlug}`;

  const includeGlobal = options.includeGlobalSkill !== false;
  const resolvedSourceGlobal = getGlobalSkillForPackSource(pack, source.id)?.text;
  const effectiveGlobalSkill = includeGlobal
    ? ((options.globalSkillOverride !== undefined ? options.globalSkillOverride : resolvedSourceGlobal) || '').trim() || undefined
    : undefined;

  const incoming: Array<Omit<UserTemplate, 'createdAt' | 'id' | 'templateId' | 'templateNumber'>> = [];

  if (source.kind === 'json_entry') {
    let templates = pack._jsonTemplates;
    if (!templates && source.jsonEntryName && pack._zipEntries) {
      const entry =
        pack._zipEntries.get(source.jsonEntryName) ||
        pack._zipEntries.get(source.jsonEntryName.replace(/\//g, '\\'));
      if (!entry) throw new Error('Could not read selected JSON pack inside ZIP.');
      templates = normalizeJsonTemplateList(JSON.parse(new TextDecoder('utf-8').decode(entry.data)));
    }
    if (!templates || templates.length === 0) {
      throw new Error('Selected JSON pack contains no custom templates.');
    }

    const total = templates.length;
    for (let i = 0; i < total; i++) {
      const t = templates[i];
      options.onProgress?.(i + 1, total, t.name);
      const itemGlobalSkill = includeGlobal
        ? (options.globalSkillOverride !== undefined
            ? (options.globalSkillOverride.trim() || undefined)
            : (t.globalSkillPrompt?.trim() || effectiveGlobalSkill))
        : undefined;
      incoming.push({
        name: t.name,
        text: t.text,
        lines: t.lines,
        images: t.images || [],
        docxFile: t.docxFile,
        skillPrompt: options.includeSkills ? t.skillPrompt : undefined,
        globalSkillPrompt: itemGlobalSkill,
        modality: t.modality || inferTemplateModality(t.name, t.text),
        category: t.category || t.modality || inferTemplateModality(t.name, t.text),
        sourcePackId,
        sourcePackName,
      });
    }
  } else {
    const entries = pack._zipEntries;
    const skillByNum = pack._skillByNum || new Map<string, string>();
    const skillByStem = pack._skillByStem || new Map<string, string>();
    if (!entries) {
      throw new Error('ZIP contents unavailable. Please re-select the file.');
    }

    const prefix = source.folderPrefix || '';
    const matchingEntries: Array<{ path: string; entry: ZipEntry }> = [];
    for (const [rawPath, entry] of entries.entries()) {
      const cleanPath = rawPath.replace(/\\/g, '/');
      if (isIgnoredZipPath(cleanPath)) continue;
      if (!cleanPath.toLowerCase().endsWith('.docx')) continue;
      if (prefix && !cleanPath.startsWith(prefix)) continue;
      matchingEntries.push({ path: cleanPath, entry });
    }
    matchingEntries.sort((a, b) => a.path.localeCompare(b.path));

    const total = matchingEntries.length;
    for (let i = 0; i < total; i++) {
      const { path, entry } = matchingEntries[i];
      const baseFileName = path.split('/').pop() || 'template.docx';
      const displayName = cleanTemplateDisplayName(baseFileName);
      options.onProgress?.(i + 1, total, displayName);

      // Copy bytes to a clean Blob so parseDocx (mammoth) works identically to single upload
      const cleanBytes = new Uint8Array(entry.data.byteLength);
      cleanBytes.set(entry.data);
      const docxBlob = new File(
        [cleanBytes],
        baseFileName,
        { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }
      );

      let extractedText = '';
      let extractedHtml: string | undefined;
      try {
        const parsed = await parseDocx(docxBlob);
        extractedText = parsed.text || '';
        extractedHtml = parsed.html || undefined;
      } catch {
        // Still preserve the raw binary .docx even if mammoth encounters an exotic Word feature
        extractedText = displayName;
      }

      const docxBase64 = uint8ToBase64(cleanBytes);
      const matchedSkill = options.includeSkills
        ? findMatchingSkill(path, skillByNum, skillByStem)
        : undefined;
      const modality = inferTemplateModality(path, extractedText);

      incoming.push({
        name: displayName,
        text: extractedText,
        lines: extractedText
          ? extractedText.split('\n').map(l => l.trim()).filter(Boolean)
          : undefined,
        images: [],
        docxFile: {
          name: baseFileName,
          data: docxBase64,
          size: cleanBytes.byteLength,
          extractedText,
          extractedHtml,
        },
        skillPrompt: matchedSkill,
        globalSkillPrompt: effectiveGlobalSkill,
        modality,
        category: modality === 'CUSTOM' ? 'CUSTOM' : modality,
        sourcePackId,
        sourcePackName,
      });
    }
  }

  return saveUserTemplatesBulk(incoming, { duplicateMode: options.duplicateMode });
}

function safeFileSegment(name: string): string {
  return name.replace(/[\\/*?:"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'template';
}

/**
 * Exports all user-created custom templates (never built-ins) as a universal ZIP containing:
 *  - Optional global_skill.txt (when a shared pack skill exists)
 *  - Optional pack_manifest.json
 *  - Original style-preserved .docx files (or .txt if text-only)
 *  - Optional skills/*_skill.txt files
 *  - raddoc_custom_templates.json manifest for lossless 1-click re-import
 */
export async function exportCustomTemplatesAsZip(): Promise<{ blob: Blob; count: number; fileName: string }> {
  const all = await getUserTemplates();
  const customOnly = all.filter(t => !t.isBuiltIn && !t.id.startsWith('builtin_') && !t.id.startsWith('tpl_'));
  if (customOnly.length === 0) {
    throw new Error('No custom templates to export yet.');
  }

  const encoder = new TextEncoder();
  const entries = new Map<string, Uint8Array>();

  const uniqueGlobals = Array.from(
    new Set(customOnly.map(t => (t.globalSkillPrompt || '').trim()).filter(Boolean))
  );
  if (uniqueGlobals.length === 1) {
    entries.set('global_skill.txt', encoder.encode(uniqueGlobals[0]));
  }

  entries.set(
    'pack_manifest.json',
    encoder.encode(
      JSON.stringify(
        {
          packName: `Custom Templates Backup`,
          templateCount: customOnly.length,
          ...(uniqueGlobals.length === 1 ? { globalSkillFile: 'global_skill.txt' } : {}),
        },
        null,
        2
      )
    )
  );

  entries.set(
    'README_TEMPLATE_PACK.txt',
    encoder.encode(
      [
        'RADDOC Custom Template Pack Format',
        '==================================',
        '- global_skill.txt (optional): Shared rules applied to every template in this pack (including keeping baked-in bottom signature images + radiologist names intact and never duplicating RADIOLOGIST).',
        '- signature.png (optional): Clean cropped signature image (or signature.jpg / sign.png / sign.jpg), sized ~1.4–1.6 in wide and placed immediately above the radiologist name with <w:keepNext/> in each .docx.',
        '- pack_manifest.json (optional): Supports "packName", "globalSkillFile", "radiologistName", and "signatureFile".',
        '- templates/<MODALITY>/<NNN>_<NAME>.docx: Original style-preserved Word templates (embedded signature images are preserved byte-for-byte on import).',
        '- skills/<NNN>_<NAME>_skill.txt (optional): Template-specific abnormal phrasing / table rules.',
        '- raddoc_custom_templates.json: Lossless backup manifest for fast 1-click re-import.',
      ].join('\n')
    )
  );

  customOnly.forEach((tpl, idx) => {
    const num = String(idx + 1).padStart(3, '0');
    const modFolder = (tpl.modality || tpl.category || 'CUSTOM').toUpperCase().replace(/[^A-Z0-9_-]/g, '') || 'CUSTOM';
    const baseName = `${num}_${safeFileSegment(tpl.name)}`;

    if (tpl.docxFile?.data) {
      try {
        entries.set(`templates/${modFolder}/${baseName}.docx`, base64ToUint8Array(tpl.docxFile.data));
      } catch {
        entries.set(`templates/${modFolder}/${baseName}.txt`, encoder.encode(tpl.text || tpl.name));
      }
    } else if (tpl.text) {
      entries.set(`templates/${modFolder}/${baseName}.txt`, encoder.encode(tpl.text));
    }

    if (tpl.skillPrompt && tpl.skillPrompt.trim()) {
      entries.set(`skills/${baseName}_skill.txt`, encoder.encode(tpl.skillPrompt.trim()));
    }
  });

  entries.set('raddoc_custom_templates.json', encoder.encode(JSON.stringify(customOnly, null, 2)));
  const blob = await createZip(entries);
  const dateTag = new Date().toISOString().slice(0, 10);
  return {
    blob,
    count: customOnly.length,
    fileName: `raddoc_custom_templates_${dateTag}.zip`,
  };
}
