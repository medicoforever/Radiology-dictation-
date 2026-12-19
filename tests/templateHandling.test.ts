import test from 'node:test';
import assert from 'node:assert/strict';
import {
  processAudio,
  resolveCustomInstructionsAndTemplate,
  preRankTemplateCandidates,
  suggestTemplatesWithDecision2,
  evaluateClinicalQaDecisions,
} from '../services/geminiService';
import {
  GEMINI_TRANSCRIBE_LIVE_MODEL_ID,
  applyAugnitoVoiceCommand,
  buildTranscribeLiveSetupPayload,
  classifyLiveUtteranceWithDecision2,
} from '../services/transcribeLiveService';
import {
  aggregateStyleDecisionStats,
  buildTextAnalysisChunks,
  redactPhiFromReportText,
  splitMultiReportText,
  stripHtmlToPlainText,
  stripRtfToPlainText,
  computeExactStyleCounts,
  detectStyleConflicts,
  buildFrontierHandoffPrompt,
  classifyReportSubModality,
  scanTemplatesForContradictions,
  REGEX_COVERED_TRAIT_IDS,
} from '../services/styleLearningService';
import {
  ALL_STYLE_TRAITS,
  buildDecisionQuestionsForTraits,
  getStyleTraitMap,
  selectApplicableStyleTraits,
  type StyleTraitCategory,
  type StyleTraitSpec,
} from '../services/styleTraits';
import {
  findBuiltinTemplates,
  detectAndExtractTemplate,
  extractSpokenTemplateDirective,
  normalizeTemplateTagId,
  extractTemplateTagIds,
  canonicalizeTemplateIdToken,
  mergeTemplateImages,
  buildCombinedTemplateBundle,
  findTemplateByIdOrNumber,
  getTemplateDisplayId,
  getBuiltInTemplateNumber,
  resolveBuiltInTemplateByNumber,
  splitMultiPatientFindings,
  joinMultiPatientFindings,
} from '../services/templateHandling';
import fs from 'node:fs';
import path from 'node:path';
import {
  findingsToRichHtml,
  findingsToStandardHtml,
  generateRtfDocument,
  generateWordHtmlDoc,
  isReportTitle,
  parseZip,
} from '../services/docxService';
import { normalizeDocxXmlPart } from '../services/docxAstService';

// Built at runtime so the retired hospital acronym never appears literally in source.
const LEGACY_ACRONYM = ['K', 'M', 'C', 'H'].join('');
const legacyBrandingRe = new RegExp(LEGACY_ACRONYM, 'i');
import {
  getSavedCustomInstructions,
  syncSavedCustomInstructions,
  isTemplateAttachmentPrompt,
} from '../services/storageService';
import { executeAutonomousPlan } from '../services/autonomousAgentService';
import { resetApiKeyHealthState, setUserApiKeys } from '../services/apiKeyService';
import { REPORT_TEMPLATES } from '../constants';

test('normalizeTemplateTagId and extractTemplateTagIds handle built-in and custom IDs uniformly', () => {
  assert.equal(normalizeTemplateTagId({ id: 'tpl_001', name: 'A' }), 'tpl_001');
  assert.equal(normalizeTemplateTagId({ id: 'builtin_tpl_012', templateId: '12', name: 'B' }), 'tpl_012');
  assert.equal(normalizeTemplateTagId({ id: 'custom_1700', templateId: 'c1', isCustom: true, name: 'C' }), 'C1');

  assert.deepEqual(
    extractTemplateTagIds('[TEMPLATE_ID: 1, tpl_015, c2, C2, builtin_tpl_003] Use combined'),
    ['tpl_001', 'tpl_015', 'C2', 'tpl_003']
  );
  assert.deepEqual(extractTemplateTagIds('No template tag here'), []);
});

test('mergeTemplateImages deduplicates identical image payloads while preserving order', () => {
  const merged = mergeTemplateImages(
    [{ data: 'aaa', mimeType: 'image/png' }, { data: 'bbb', mimeType: 'image/jpeg' }],
    [{ data: 'bbb', mimeType: 'image/jpeg' }, { data: 'ccc', mimeType: 'image/png' }]
  );
  assert.deepEqual(merged, [
    { data: 'aaa', mimeType: 'image/png' },
    { data: 'bbb', mimeType: 'image/jpeg' },
    { data: 'ccc', mimeType: 'image/png' },
  ]);
});

test('findBuiltinTemplates resolves both padded tpl_XXX and bare numeric IDs', () => {
  const firstTwo = REPORT_TEMPLATES.slice(0, 2);
  const firstNum = String(parseInt(firstTwo[0].id.replace('tpl_', ''), 10));
  const secondNum = String(parseInt(firstTwo[1].id.replace('tpl_', ''), 10));

  const byBareNumbers = findBuiltinTemplates(`[TEMPLATE_ID: ${firstNum}, ${secondNum}] Use combined report templates`);
  assert.equal(byBareNumbers.length, 2);
  assert.equal(byBareNumbers[0].id, firstTwo[0].id);
  assert.equal(byBareNumbers[1].id, firstTwo[1].id);

  const byMixed = findBuiltinTemplates(`[TEMPLATE_ID: C1, ${firstTwo[1].id}] Use combined`);
  assert.equal(byMixed.length, 1);
  assert.equal(byMixed[0].id, firstTwo[1].id);
});

test('buildCombinedTemplateBundle constructs combined bundle with custom images & section blocks', async () => {
  const customA = {
    id: 'custom_101',
    templateId: 'C1',
    name: 'Custom Pelvis Layout',
    isCustom: true,
    lines: ['PELVIS MRI', 'Uterus unremarkable.', 'IMPRESSION:###Normal pelvis.'],
    images: [{ data: 'imgA', mimeType: 'image/png' }],
  };
  const customB = {
    id: 'custom_102',
    templateId: 'C2',
    name: 'Custom Hip Supplement',
    isCustom: true,
    lines: ['RIGHT HIP MRI', 'No labral tear.', 'IMPRESSION:###Normal right hip.'],
    images: [{ data: 'imgB', mimeType: 'image/png' }, { data: 'imgA', mimeType: 'image/png' }],
  };

  const bundle = await buildCombinedTemplateBundle([customA, customB]);
  assert.equal(bundle.name, 'Custom Pelvis Layout + Custom Hip Supplement');
  assert.match(bundle.promptText, /^\[TEMPLATE_ID: C1, C2\]/);
  assert.match(bundle.promptText, /Use combined report templates:/i);
  assert.ok(bundle.docxData?.extractedText.includes('=== TEMPLATE: Custom Pelvis Layout ==='));
  assert.ok(bundle.docxData?.extractedText.includes('=== TEMPLATE: Custom Hip Supplement ==='));
  assert.equal(bundle.images.length, 2);
});

test('detectAndExtractTemplate handles mixed custom + built-in combinations and custom image templates', () => {
  const builtin = REPORT_TEMPLATES[0];
  const promptMixed = `[TEMPLATE_ID: C1, ${builtin.id}] Use combined report templates: "Custom Neck" and "${builtin.name}". Merge cleanly.`;
  const docxMixed = {
    name: `Custom Neck + ${builtin.name}.docx`,
    size: 1200,
    extractedText: `=== TEMPLATE: Custom Neck ===\nThyroid normal.\n\n=== TEMPLATE: ${builtin.name} ===\n${builtin.content}`,
  };

  const detectedMixed = detectAndExtractTemplate(promptMixed, null, docxMixed);
  assert.equal(detectedMixed.isTemplateMode, true);
  assert.equal(detectedMixed.templateName, `Custom Neck + ${builtin.name}`);
  assert.ok(detectedMixed.templateContextPrompt.includes('ACTIVE COMBINED RADIOLOGY REPORT TEMPLATES (2 TEMPLATES COMBINED)'));

  const singleCustomImg = detectAndExtractTemplate(
    '[TEMPLATE_ID: C1] Merged with template: My Custom Ultrasound.',
    [{ data: 'base64img', mimeType: 'image/png' }],
    null
  );
  assert.equal(singleCustomImg.isTemplateMode, true);
  assert.equal(singleCustomImg.templateName, 'My Custom Ultrasound');
  assert.equal(singleCustomImg.templateType, 'image');
});

test('extractSpokenTemplateDirective parses single, multi-ID, spoken-word, C-ID, and avoids clinical false positives', () => {
  // Single braced
  const single = extractSpokenTemplateDirective(['{template id 5}', 'Liver is enlarged.']);
  assert.deepEqual(single.templateIds, ['5']);
  assert.equal(single.templateId, '5');
  assert.deepEqual(single.cleanedFindings, ['Liver is enlarged.']);

  // Multiple braced on same or separate lines
  const multiBraced = extractSpokenTemplateDirective(['{template id 5, 15}', '{add template id C1}', 'Mild hepatomegaly.']);
  assert.deepEqual(multiBraced.templateIds, ['5', '15', 'C1']);
  assert.deepEqual(multiBraced.cleanedFindings, ['Mild hepatomegaly.']);

  // Multiple unbraced inline with clinical observation preserved
  const multiUnbraced = extractSpokenTemplateDirective([
    'add template id 5 and template id 15 liver shows a simple cyst',
  ]);
  assert.deepEqual(multiUnbraced.templateIds, ['5', '15']);
  assert.equal(multiUnbraced.mode, 'add');
  assert.deepEqual(multiUnbraced.cleanedFindings, ['liver shows a simple cyst']);

  // Spoken words + C-code + phonetic see
  const spokenMix = extractSpokenTemplateDirective([
    'combine template id see two, twelve and forty two',
    'Unremarkable pancreas.',
  ]);
  assert.deepEqual(spokenMix.templateIds, ['C2', 'twelve', 'forty two']);
  assert.deepEqual(spokenMix.cleanedFindings, ['Unremarkable pancreas.']);

  // Replace mode command
  const replaceDir = extractSpokenTemplateDirective(['switch to template id 8 instead']);
  assert.equal(replaceDir.mode, 'replace');
  assert.deepEqual(replaceDir.templateIds, ['8']);

  // Negative checks (no false positives on vertebral levels, measurements, vague template names)
  const noMatch = extractSpokenTemplateDirective([
    'C5-C6 disc osteophyte complex causing spinal canal narrowing.',
    '15 mm simple cortical cyst in the right kidney.',
    'Please add ct brain normal report without id.',
    'Please add 128 ml of intravenous contrast.',
  ]);
  assert.deepEqual(noMatch.templateIds, []);
  assert.equal(noMatch.templateId, null);
  assert.equal(noMatch.cleanedFindings.length, 4);
});

test('supplemental add_XXX template IDs (e.g. add_128) resolve across canonicalization, spoken extraction, lookup, and prompt tags', async () => {
  // 1. Canonicalization & [TEMPLATE_ID: ...] parsing
  assert.equal(canonicalizeTemplateIdToken('add_128'), 'tpl_add_128');
  assert.equal(canonicalizeTemplateIdToken('add 128'), 'tpl_add_128');
  assert.equal(canonicalizeTemplateIdToken('add underscore 5'), 'tpl_add_005');
  assert.deepEqual(
    extractTemplateTagIds('[TEMPLATE_ID: 1, add_128, add 45] Use combined'),
    ['tpl_001', 'tpl_add_128', 'tpl_add_045']
  );

  // 2. findBuiltinTemplates with add_128 and spaced [TEMPLATE_ID: add 128]
  const builtinMatches = findBuiltinTemplates('[TEMPLATE_ID: tpl_001, add_128] Use combined');
  assert.equal(builtinMatches.length, 2);
  assert.equal(builtinMatches[0].id, 'tpl_001');
  assert.equal(builtinMatches[1].id, 'tpl_add_128');

  const spacedTagMatch = findBuiltinTemplates('[TEMPLATE_ID: add 128]');
  assert.equal(spacedTagMatch.length, 1);
  assert.equal(spacedTagMatch[0].id, 'tpl_add_128');

  // 3. findTemplateByIdOrNumber across spoken and typed forms of add_128 and add_005
  for (const variant of [
    'add_128',
    'add 128',
    'add underscore 128',
    'tpl_add_128',
    'add one twenty eight',
    'add one hundred and twenty eight',
  ]) {
    const resolved = await findTemplateByIdOrNumber(variant);
    assert.ok(resolved, `Expected findTemplateByIdOrNumber("${variant}") to resolve`);
    assert.equal(resolved!.id, 'tpl_add_128');
  }
  const addFive = await findTemplateByIdOrNumber('add 5');
  assert.ok(addFive);
  assert.equal(addFive!.id, 'tpl_add_005');

  // 4. extractSpokenTemplateDirective for spoken & braced add_128 variants
  assert.deepEqual(
    extractSpokenTemplateDirective(['{template id add_128}', 'Normal study.']).templateIds,
    ['add_128']
  );
  assert.deepEqual(
    extractSpokenTemplateDirective(['{add_128}', 'Normal study.']).templateIds,
    ['add_128']
  );
  assert.deepEqual(
    extractSpokenTemplateDirective(['add template id add 128', 'Normal study.']).templateIds,
    ['add_128']
  );
  assert.deepEqual(
    extractSpokenTemplateDirective(['template id add underscore 128 liver is normal']).templateIds,
    ['add_128']
  );
  assert.deepEqual(
    extractSpokenTemplateDirective(['template id add one twenty eight']).templateIds,
    ['add_128']
  );
  const combinedSpoken = extractSpokenTemplateDirective([
    'use add_128 and template id 1 mild fatty liver',
  ]);
  assert.deepEqual(combinedSpoken.templateIds, ['add_128', '1']);
  assert.deepEqual(combinedSpoken.cleanedFindings, ['mild fatty liver']);
});

test('all 300 built-in templates expose easy sequential IDs 1-300 (73-300 for supplemental) while preserving legacy add_XXX support', async () => {
  assert.equal(getBuiltInTemplateNumber('tpl_001'), 1);
  assert.equal(getBuiltInTemplateNumber('tpl_072'), 72);
  assert.equal(getBuiltInTemplateNumber('tpl_add_001'), 73);
  assert.equal(getBuiltInTemplateNumber('tpl_add_128'), 200);
  assert.equal(getBuiltInTemplateNumber('tpl_add_228'), 300);

  assert.equal(resolveBuiltInTemplateByNumber(1)?.id, 'tpl_001');
  assert.equal(resolveBuiltInTemplateByNumber(72)?.id, 'tpl_072');
  assert.equal(resolveBuiltInTemplateByNumber(73)?.id, 'tpl_add_001');
  assert.equal(resolveBuiltInTemplateByNumber(200)?.id, 'tpl_add_128');
  assert.equal(resolveBuiltInTemplateByNumber(300)?.id, 'tpl_add_228');

  // Display badge never exposes awkward "add_128"
  assert.equal(getTemplateDisplayId({ id: 'builtin_tpl_add_128', isBuiltIn: true }), '200');
  assert.equal(getTemplateDisplayId({ id: 'tpl_add_128', templateId: 'add_128' }), '200');
  assert.equal(getTemplateDisplayId({ id: 'cust_2', templateId: 'C2' }), 'C2');

  // Canonicalization & prompt tags map "200" cleanly to tpl_add_128
  assert.equal(canonicalizeTemplateIdToken('200'), 'tpl_add_128');
  assert.equal(canonicalizeTemplateIdToken('73'), 'tpl_add_001');
  assert.deepEqual(extractTemplateTagIds('[TEMPLATE_ID: 1, 200]'), ['tpl_001', 'tpl_add_128']);
  const bySimpleNum = findBuiltinTemplates('[TEMPLATE_ID: 200]');
  assert.equal(bySimpleNum.length, 1);
  assert.equal(bySimpleNum[0].id, 'tpl_add_128');

  // Lookup by simple number or spoken number words resolves exact supplemental template
  const r200 = await findTemplateByIdOrNumber('200');
  assert.equal(r200?.id, 'tpl_add_128');
  assert.equal(r200?.templateId, '200');
  const rWord200 = await findTemplateByIdOrNumber('two hundred');
  assert.equal(rWord200?.id, 'tpl_add_128');
  const r300 = await findTemplateByIdOrNumber('300');
  assert.equal(r300?.id, 'tpl_add_228');

  // Spoken directive extraction with simple sequential IDs
  const spoken200 = extractSpokenTemplateDirective(['add template id 1 and template id 200']);
  assert.deepEqual(spoken200.templateIds, ['1', '200']);
});

test('splitMultiPatientFindings, docxService multi-patient headers, and RTF output preserve every patient exam title', () => {
  const combined = [
    '{template id 1}',
    'C.T.SCAN OF BRAIN (PLAIN)',
    '*Clinical Profile: H/o RTA.*',
    'BOLD::Right temporal contusion.',
    'IMPRESSION:###Right temporal contusion.',
    'BOLD::--- PATIENT 2: Jane Doe ---',
    '{template id 200}',
    'CHEST PA VIEW',
    '*Clinical Profile: Cough.*',
    'BOLD::Right lower zone consolidation.',
    'IMPRESSION:###Right lower lobe pneumonia.',
  ];

  const segments = splitMultiPatientFindings(combined);
  assert.equal(segments.length, 2);
  assert.equal(segments[0].label, 'Patient 1');
  assert.deepEqual(segments[0].templateIds, ['1']);
  assert.equal(segments[0].findings[0], 'C.T.SCAN OF BRAIN (PLAIN)');
  assert.equal(segments[1].patientName, 'Jane Doe');
  assert.equal(segments[1].label, 'Patient 2: Jane Doe');
  assert.deepEqual(segments[1].templateIds, ['200']);
  assert.equal(segments[1].findings[0], 'CHEST PA VIEW');

  const rejoined = joinMultiPatientFindings(segments);
  const resplit = splitMultiPatientFindings(rejoined);
  assert.equal(resplit.length, 2);
  assert.equal(resplit[1].patientName, 'Jane Doe');
  assert.equal(resplit[1].findings[0], 'CHEST PA VIEW');

  // Verify docxService recognizes BOTH Patient 1 and Patient 2 exam titles as <h1>
  const flatNoDirectives = rejoined;
  assert.equal(isReportTitle(flatNoDirectives[0], 0, flatNoDirectives), true);
  const p2HeaderIdx = flatNoDirectives.findIndex((l) => l.includes('PATIENT 2'));
  assert.ok(p2HeaderIdx > 0);
  assert.equal(isReportTitle(flatNoDirectives[p2HeaderIdx + 1], p2HeaderIdx + 1, flatNoDirectives), true);

  const richHtml = findingsToRichHtml(flatNoDirectives);
  const h1Matches = richHtml.match(/<h1\b/gi) || [];
  assert.equal(h1Matches.length, 2);
  assert.ok(richHtml.includes('C.T.SCAN OF BRAIN (PLAIN)'));
  assert.ok(richHtml.includes('CHEST PA VIEW'));

  const rtf = generateRtfDocument(richHtml, 'Multi Patient Report');
  assert.ok(rtf.includes('C.T.SCAN OF BRAIN (PLAIN)'));
  assert.ok(rtf.includes('CHEST PA VIEW'));
});

test('processAudio splits 2+ patients, resolves per-patient spoken template IDs independently, and supports 1 manual template across 2 patients', async () => {
  const prevWindow = (globalThis as any).window;
  const prevFetch = globalThis.fetch;
  const localMap = new Map<string, string>();
  (globalThis as any).window = {
    localStorage: {
      getItem: (k: string) => localMap.get(k) ?? null,
      setItem: (k: string, v: string) => localMap.set(k, String(v)),
      removeItem: (k: string) => localMap.delete(k),
    },
    sessionStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    dispatchEvent: () => true,
  };

  try {
    resetApiKeyHealthState();
    setUserApiKeys(['AIzaSyMultiPatientTestKey01']);

    const mergePromptsSeen: string[] = [];
    let callIdx = 0;
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      if (!String(_url).includes('generativelanguage.googleapis.com')) {
        return new Response('Not Found', { status: 404 });
      }
      callIdx++;
      const body = JSON.parse(String(init?.body || '{}'));
      const promptText = (body.contents?.[0]?.parts || []).map((p: any) => p.text || '').join('\n');

      // Initial audio pass returns 2 patients with distinct spoken template IDs
      if (callIdx === 1) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        findings: [
                          '{template id 1}',
                          'BOLD::Small right frontal contusion.',
                          'BOLD::--- PATIENT 2: Rahul ---',
                          '{template id 200}',
                          'BOLD::Bilateral maxillary sinusitis.',
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }

      mergePromptsSeen.push(promptText);
      const isPatient2 = promptText.includes('Bilateral maxillary sinusitis');
      const mergedFindings = isPatient2
        ? [
            REPORT_TEMPLATES[199].lines?.[0] || REPORT_TEMPLATES[199].name,
            '*Clinical Profile:*',
            'BOLD::Bilateral maxillary sinusitis.',
            'IMPRESSION:###Bilateral maxillary sinusitis.',
          ]
        : [
            REPORT_TEMPLATES[0].lines?.[0] || REPORT_TEMPLATES[0].name,
            '*Clinical Profile:*',
            'BOLD::Small right frontal contusion.',
            'IMPRESSION:###Right frontal contusion.',
          ];

      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: JSON.stringify({ findings: mergedFindings }) }] } }],
        }),
        { status: 200 }
      );
    }) as any;

    const audioBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/ogg' });
    const result = await processAudio(audioBlob, 'gemini-4-hydrogen');

    assert.equal(Array.isArray(result), true);
    assert.equal(result.patientReports?.length, 2);
    assert.deepEqual(result.patientReports?.[0].templateIds, ['1']);
    assert.equal(result.patientReports?.[0].templateName, REPORT_TEMPLATES[0].name);
    assert.deepEqual(result.patientReports?.[1].templateIds, ['200']);
    assert.equal(result.patientReports?.[1].templateName, REPORT_TEMPLATES[199].name);
    assert.equal(result.patientReports?.[1].patientName, 'Rahul');
    assert.equal(result.some((l) => l.includes('{template id')), false);
    assert.equal(mergePromptsSeen.length, 2);

    // 2) Single manual template + 2 dictated patients merges each patient separately
    callIdx = 0;
    mergePromptsSeen.length = 0;
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      if (!String(_url).includes('generativelanguage.googleapis.com')) {
        return new Response('Not Found', { status: 404 });
      }
      callIdx++;
      const body = JSON.parse(String(init?.body || '{}'));
      const promptText = (body.contents?.[0]?.parts || []).map((p: any) => p.text || '').join('\n');
      if (callIdx === 1) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        findings: [
                          REPORT_TEMPLATES[0].name,
                          'BOLD::Patient one normal brain.',
                          'BOLD::--- PATIENT 2 REPORT ---',
                          REPORT_TEMPLATES[0].name,
                          'BOLD::Patient two lacunar infarct.',
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      mergePromptsSeen.push(promptText);
      const isP2 = promptText.includes('lacunar infarct');
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      findings: [
                        REPORT_TEMPLATES[0].name,
                        '*Clinical Profile:*',
                        isP2 ? 'BOLD::Patient two lacunar infarct.' : 'Normal parenchyma.',
                        isP2 ? 'IMPRESSION:###Lacunar infarct.' : 'IMPRESSION:###Normal study.',
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 }
      );
    }) as any;

    const manualRes = await processAudio(
      audioBlob,
      'gemini-4-hydrogen',
      `[TEMPLATE_ID: ${REPORT_TEMPLATES[0].id}] Use "${REPORT_TEMPLATES[0].name}"`
    );
    assert.equal(manualRes.patientReports?.length, 2);
    assert.equal(mergePromptsSeen.length, 2);
    assert.ok(manualRes.patientReports?.[0].findings.some((l) => l.includes('Normal study')));
    assert.ok(manualRes.patientReports?.[1].findings.some((l) => l.includes('Lacunar infarct')));
  } finally {
    resetApiKeyHealthState();
    (globalThis as any).window = prevWindow;
    globalThis.fetch = prevFetch;
  }
});

test('executeAutonomousPlan resolves and strips per-patient spoken and structured templateIds independently', async () => {
  const prevWindow = (globalThis as any).window;
  const prevFetch = globalThis.fetch;
  const localMap = new Map<string, string>();
  (globalThis as any).window = {
    localStorage: {
      getItem: (k: string) => localMap.get(k) ?? null,
      setItem: (k: string, v: string) => localMap.set(k, String(v)),
      removeItem: (k: string) => localMap.delete(k),
    },
    sessionStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    dispatchEvent: () => true,
  };

  try {
    resetApiKeyHealthState();
    setUserApiKeys(['AIzaSyAutoPlanKey00001']);

    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}'));
      const promptText = (body.contents?.[0]?.parts || []).map((p: any) => p.text || '').join('\n');
      const isSecond = promptText.includes('Hepatic steatosis');
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      findings: [
                        isSecond ? REPORT_TEMPLATES[199].name : REPORT_TEMPLATES[0].name,
                        '*Clinical Profile:*',
                        isSecond ? 'BOLD::Hepatic steatosis.' : 'BOLD::Normal brain.',
                        isSecond ? 'IMPRESSION:###Fatty liver.' : 'IMPRESSION:###Normal brain.',
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 }
      );
    }) as any;

    let appliedBatches: any[] = [];
    const routingPhases: string[] = [];
    let resolvedInfo: { requestedModel: string; winningModel: string } | null = null;
    const execRes = await executeAutonomousPlan(
      {
        summary: '2 patients with per-patient template IDs',
        totalPatientsDetected: 2,
        globalDirectives: { saveToDrive: false, downloadHtml: false, syncToWorkstation: false },
        patients: [
          {
            patientId: 'pt_1',
            patientName: 'Patient 1',
            targetMode: 'batch',
            templateIds: ['1'],
            findings: ['Normal brain.'],
          },
          {
            patientId: 'pt_2',
            patientName: 'Patient 2',
            targetMode: 'batch',
            findings: ['{template id 200}', 'Hepatic steatosis.'],
          },
        ],
      },
      {
        selectedModel: 'gemini-4-hydrogen',
        onRoutingUpdate: (u) => routingPhases.push(`${u.phase}:${u.activeModel}`),
        onModelResolved: (info) => {
          resolvedInfo = info;
        },
        onApplyBatchReports: (batches) => {
          appliedBatches = batches;
        },
      }
    );

    assert.equal(execRes.success, true);
    assert.equal(execRes.winningModel, 'gemini-4-hydrogen');
    assert.equal(execRes.requestedModel, 'gemini-4-hydrogen');
    assert.deepEqual(resolvedInfo, { requestedModel: 'gemini-4-hydrogen', winningModel: 'gemini-4-hydrogen' });
    assert.ok(routingPhases.includes('attempting:gemini-4-hydrogen'));
    assert.equal(execRes.batchPatients.length, 2);
    assert.equal(execRes.batchPatients[0].templateUsed, REPORT_TEMPLATES[0].name);
    assert.equal(execRes.batchPatients[1].templateUsed, REPORT_TEMPLATES[199].name);
    assert.equal(appliedBatches.length, 2);
    assert.equal(appliedBatches[1].findings.some((f: string) => f.includes('{template id')), false);
  } finally {
    resetApiKeyHealthState();
    (globalThis as any).window = prevWindow;
    globalThis.fetch = prevFetch;
  }
});

test('processAudio propagates winningModel when spoken template merge fails over to a backup model', async () => {
  const prevWindow = (globalThis as any).window;
  const prevFetch = globalThis.fetch;
  const localMap = new Map<string, string>();
  (globalThis as any).window = {
    localStorage: {
      getItem: (k: string) => localMap.get(k) ?? null,
      setItem: (k: string, v: string) => localMap.set(k, String(v)),
      removeItem: (k: string) => localMap.delete(k),
    },
    sessionStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    dispatchEvent: () => true,
  };

  try {
    resetApiKeyHealthState();
    setUserApiKeys(['AIzaSyMergeFailoverKey01']);

    let callNum = 0;
    globalThis.fetch = (async (url: string) => {
      const u = String(url);
      callNum++;
      // Stage-1 dictation transcription succeeds on gemini-4-hydrogen
      if (callNum === 1 && u.includes('gemini-4-hydrogen')) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        findings: ['{template id 1}', 'BOLD::Small right subdural hematoma.'],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      // Stage-2 merge fails 503 on gemini-4-hydrogen / gemini-helium and succeeds on gemini-3.8-flash
      if (u.includes('gemini-4-hydrogen') || u.includes('gemini-helium')) {
        return new Response(JSON.stringify({ error: { message: 'busy' } }), { status: 503 });
      }
      if (u.includes('gemini-3.8-flash')) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        findings: [
                          REPORT_TEMPLATES[0].name,
                          '*Clinical Profile:*',
                          'BOLD::Small right subdural hematoma.',
                          'IMPRESSION:###Right subdural hematoma.',
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected URL: ${u}`);
    }) as any;

    let resolvedInfo: any = null;
    const out = await processAudio(
      new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/ogg' }),
      'gemini-4-hydrogen',
      undefined,
      null,
      undefined,
      null,
      undefined,
      {
        onModelResolved: (info) => {
          resolvedInfo = info;
        },
      }
    );

    assert.equal(out.requestedModel, 'gemini-4-hydrogen');
    assert.equal(out.winningModel, 'gemini-3.8-flash');
    assert.deepEqual(resolvedInfo, { requestedModel: 'gemini-4-hydrogen', winningModel: 'gemini-3.8-flash' });
  } finally {
    resetApiKeyHealthState();
    (globalThis as any).window = prevWindow;
    globalThis.fetch = prevFetch;
  }
});

test('templatesData.json and built-in templates contain zero legacy hospital branding and zero oversized (>24) heading XML sizes', async () => {
  for (const tpl of REPORT_TEMPLATES) {
    assert.equal(legacyBrandingRe.test(tpl.name), false, `Found legacy branding in name of ${tpl.id}`);
    assert.equal(legacyBrandingRe.test(tpl.content || ''), false, `Found legacy branding in content of ${tpl.id}`);
    assert.equal(legacyBrandingRe.test(tpl.skillPrompt || ''), false, `Found legacy branding in skillPrompt of ${tpl.id}`);
    assert.equal(
      (tpl.lines || []).some((line) => legacyBrandingRe.test(line)),
      false,
      `Found legacy branding in lines of ${tpl.id}`
    );
  }

  const jsonPath = path.resolve(process.cwd(), 'public/templatesData.json');
  const rawJson = JSON.parse(fs.readFileSync(jsonPath, 'utf-8')) as Array<Record<string, any>>;
  assert.ok(rawJson.length > 0);

  const decoder = new TextDecoder();
  for (const tpl of rawJson) {
    for (const key of ['title', 'content', 'skillPrompt', 'category', 'modality']) {
      if (typeof tpl[key] === 'string') {
        assert.equal(legacyBrandingRe.test(tpl[key]), false, `Found legacy branding in ${tpl.id}.${key}`);
      }
    }
    if (Array.isArray(tpl.lines)) {
      for (const line of tpl.lines) {
        assert.equal(legacyBrandingRe.test(String(line)), false, `Found legacy branding in ${tpl.id}.lines`);
      }
    }
    if (typeof tpl.docxBase64 === 'string' && tpl.docxBase64) {
      const bytes = Uint8Array.from(Buffer.from(tpl.docxBase64, 'base64'));
      const entries = await parseZip(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      for (const [entryName, entry] of entries.entries()) {
        if (!entryName.endsWith('.xml')) continue;
        const xml = decoder.decode(entry.data);
        assert.equal(legacyBrandingRe.test(xml), false, `Found legacy branding in ${tpl.id} -> ${entryName}`);
        if (entryName === 'word/document.xml' || entryName === 'word/styles.xml') {
          const oversized = [...xml.matchAll(/<w:sz(?:Cs)?\b[^>]*\bw:val=["'](\d+)["']/gi)]
            .map((m) => parseInt(m[1], 10))
            .filter((val) => val > 24);
          assert.deepEqual(oversized, [], `Oversized heading font (>24 half-pts) in ${tpl.id} -> ${entryName}`);
        }
      }
    }
  }
});

test('HTML, RTF, and DOCX AST heading formatters standardize headings to Times New Roman 12pt and sanitize legacy branding runs', () => {
  const sampleFindings = [
    'MRI BRAIN PLAIN',
    '*Clinical Profile:* Headache.',
    'Normal cerebral parenchyma.',
    'IMPRESSION:###No acute intracranial abnormality.',
  ];
  const { html: standardHtml } = findingsToStandardHtml(sampleFindings);
  assert.match(standardHtml, /font-size:\s*12pt/i);
  assert.doesNotMatch(standardHtml, /font-size:\s*(13|14|16)pt/i);

  const wordHtml = generateWordHtmlDoc(standardHtml, 'MRI BRAIN PLAIN');
  assert.match(wordHtml, /h1\s*\{[^}]*font-size:\s*12pt/i);
  assert.match(wordHtml, /h2\s*\{[^}]*font-size:\s*12pt/i);
  assert.doesNotMatch(wordHtml, /h1\s*\{[^}]*font-size:\s*16pt/i);

  const rtf = generateRtfDocument(standardHtml, 'MRI BRAIN PLAIN');
  assert.match(rtf, /\\fs24 /);
  assert.doesNotMatch(rtf, /\\fs28 /);

  const dirtyXml =
    `<w:p><w:r><w:rPr><w:rFonts w:asciiTheme="minorHAnsi" w:hAnsiTheme="minorHAnsi"/><w:sz w:val="32"/><w:szCs w:val="28"/></w:rPr><w:t>${LEGACY_ACRONYM} Stroke Code Proforma</w:t></w:r></w:p>`;
  const cleanedXml = normalizeDocxXmlPart(dirtyXml, true);
  assert.equal(legacyBrandingRe.test(cleanedXml), false);
  assert.match(cleanedXml, /<w:t>Stroke Code Proforma<\/w:t>/);
  assert.match(cleanedXml, /<w:sz w:val="24"\/>/);
  assert.match(cleanedXml, /<w:szCs w:val="24"\/>/);
  assert.match(cleanedXml, /Times New Roman/);
});

test('custom instruction persistence saves freehand prompts across resets, skips template tags, and clears when emptied', () => {
  const store = new Map<string, string>();
  const prevWindow = (globalThis as any).window;
  (globalThis as any).window = {
    localStorage: {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => { store.set(k, String(v)); },
      removeItem: (k: string) => { store.delete(k); },
      get length() { return store.size; },
      key: (i: number) => Array.from(store.keys())[i] ?? null,
    },
  };

  try {
    assert.equal(getSavedCustomInstructions(), '');

    syncSavedCustomInstructions('Always list impression points concisely');
    assert.equal(getSavedCustomInstructions(), 'Always list impression points concisely');

    assert.equal(isTemplateAttachmentPrompt('[TEMPLATE_ID: 12] Use template'), true);
    syncSavedCustomInstructions('[TEMPLATE_ID: 12] Use template');
    assert.equal(getSavedCustomInstructions(), 'Always list impression points concisely');

    syncSavedCustomInstructions('Updated rule: report sizes in mm');
    assert.equal(getSavedCustomInstructions(), 'Updated rule: report sizes in mm');

    syncSavedCustomInstructions('');
    assert.equal(getSavedCustomInstructions(), '');
  } finally {
    (globalThis as any).window = prevWindow;
  }
});

test('separated custom instructions stay intact when template + skill rules attach via docxData', async () => {
  const customWithSkill = {
    id: 'cust_99',
    templateId: 'C9',
    name: 'My Thyroid Custom Template',
    isCustom: true,
    lines: ['USG NECK', 'Thyroid gland normal in size and echotexture.', 'IMPRESSION:###Normal thyroid.'],
    images: [{ data: 'img_thyroid_b64', mimeType: 'image/png' }],
    skillPrompt: 'Always state ACR TI-RADS category for any thyroid nodule.',
  };

  const bundle = await buildCombinedTemplateBundle(customWithSkill);
  assert.ok(bundle.docxData);
  assert.match(bundle.docxData!.templatePrompt || '', /\[TEMPLATE_ID: C9\]/);
  assert.equal(bundle.docxData!.skillPrompt, 'Always state ACR TI-RADS category for any thyroid nodule.');
  assert.equal(bundle.images.length, 1);

  const userOnlyPrompt = 'make all fonts capital';
  const detected = detectAndExtractTemplate(userOnlyPrompt, bundle.images, bundle.docxData);
  assert.equal(detected.isTemplateMode, true);
  assert.equal(detected.userInstructions, 'make all fonts capital');
  assert.match(detected.templateContextPrompt, /Always state ACR TI-RADS category/);

  const liveResolved = resolveCustomInstructionsAndTemplate(userOnlyPrompt, bundle.images, bundle.docxData);
  assert.equal(liveResolved.hasTemplate, true);
  assert.match(liveResolved.instructionsText, /make all fonts capital/);
  assert.doesNotMatch(liveResolved.instructionsText, /\[TEMPLATE_ID:/);
  assert.match(liveResolved.templateContext, /Always state ACR TI-RADS category/);
});

test('spoken add template id produces separate reports by default and only merges when merge/combine is spoken', () => {
  const directNoId = extractSpokenTemplateDirective(['add template 15 mild hepatomegaly']);
  assert.deepEqual(directNoId.templateIds, ['15']);
  assert.equal(directNoId.wantsMerge, false);
  assert.deepEqual(directNoId.cleanedFindings, ['mild hepatomegaly']);

  const twoSeparate = [
    '{add template id 1}',
    'Normal CT brain.',
    '{add template id 200}',
    'Right lower lobe consolidation.',
  ];
  const sepDir = extractSpokenTemplateDirective(twoSeparate);
  assert.equal(sepDir.wantsMerge, false);
  assert.deepEqual(sepDir.templateIds, ['1', '200']);

  const splitSegs = splitMultiPatientFindings(twoSeparate);
  assert.equal(splitSegs.length, 2);
  assert.deepEqual(splitSegs[0].templateIds, ['1']);
  assert.deepEqual(splitSegs[1].templateIds, ['200']);

  const explicitMerge = extractSpokenTemplateDirective([
    '{merge template id 1, 200}',
    'Normal brain and right lower zone consolidation.',
  ]);
  assert.equal(explicitMerge.wantsMerge, true);
  assert.deepEqual(explicitMerge.templateIds, ['1', '200']);
});

test('processAudio splits 2+ spoken template IDs without explicit merge into separate reports while keeping custom instructions', async () => {
  const prevWindow = (globalThis as any).window;
  const prevFetch = globalThis.fetch;
  const localMap = new Map<string, string>();
  (globalThis as any).window = {
    localStorage: {
      getItem: (k: string) => localMap.get(k) ?? null,
      setItem: (k: string, v: string) => { localMap.set(k, String(v)); },
      removeItem: (k: string) => { localMap.delete(k); },
    },
  };

  try {
    resetApiKeyHealthState();
    setUserApiKeys(['AIzaSySeparateDefaultTest01']);

    const requestBodies: string[] = [];
    let callIdx = 0;
    globalThis.fetch = (async (_url: string, init?: any) => {
      callIdx++;
      requestBodies.push(String(init?.body || ''));
      if (callIdx === 1) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        findings: ['{add template id 1, 200}', 'BOLD::No acute intracranial or thoracic abnormality.'],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      const isSecond = callIdx === 3;
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      findings: isSecond
                        ? [REPORT_TEMPLATES[199].name, 'BOLD::LUNGS ARE CLEAR.', 'IMPRESSION:###NORMAL CHEST.']
                        : [REPORT_TEMPLATES[0].name, 'BOLD::BRAIN PARENCHYMA IS NORMAL.', 'IMPRESSION:###NORMAL BRAIN.'],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 }
      );
    }) as any;

    const result = await processAudio(
      new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/ogg' }),
      'gemini-3.8-flash',
      'make all fonts capital'
    );

    assert.equal(result.patientReports?.length, 2);
    assert.deepEqual(result.patientReports?.[0].templateIds, ['1']);
    assert.deepEqual(result.patientReports?.[1].templateIds, ['200']);
    assert.ok(requestBodies.slice(1).every((b) => b.includes('make all fonts capital')));
  } finally {
    resetApiKeyHealthState();
    (globalThis as any).window = prevWindow;
    globalThis.fetch = prevFetch;
  }
});

test('Smart Ranked Template Suggester (gemini-decision-2 choice) ranks custom & built-in candidates without auto-overwriting', async () => {
  const pool = [
    {
      isCustom: false,
      templateObj: {
        id: 'tpl_001',
        name: 'CT Brain Plain',
        description: 'Plain brain CT',
        content: 'Cerebral parenchyma ventricles basal ganglia',
        modality: 'CT',
        lines: ['BOLD::Both cerebral hemispheres are normal.'],
      },
    },
    {
      isCustom: true,
      templateObj: {
        id: 'C1',
        name: 'Custom Stroke CT Brain',
        description: 'Custom template',
        content: 'Acute infarct ASPECTS score hemisphere',
        modality: 'CT',
        lines: ['BOLD::No acute intracranial hemorrhage.'],
      },
    },
    {
      isCustom: false,
      templateObj: {
        id: 'tpl_020',
        name: 'MRI Lumbar Spine',
        description: 'Spine MRI',
        content: 'Vertebral bodies intervertebral discs thecal sac',
        modality: 'MRI',
        lines: ['BOLD::Lumbar lordosis is maintained.'],
      },
    },
  ];

  const preRanked = preRankTemplateCandidates(
    'CT Brain plain study shows acute hypodense infarct in the right MCA territory with mild mass effect.',
    pool,
    10
  );
  assert.equal(preRanked[0].templateObj.modality, 'CT');
  assert.equal(preRanked[2].templateObj.id, 'tpl_020');

  let capturedQuestion: any = null;
  const suggestions = await suggestTemplatesWithDecision2(
    [
      'CT Brain plain study.',
      'BOLD::Acute hypodense infarct in the right MCA territory.',
      'IMPRESSION:###Acute right MCA infarct.',
    ],
    {
      candidatePool: pool,
      maxSuggestions: 3,
      decisionCaller: async (_input, questions) => {
        capturedQuestion = questions.best_template;
        return {
          answers: {
            best_template: {
              type: 'choice',
              choice: 'c0',
              confidence: 0.72,
              probabilities: { c0: 0.72, c1: 0.24, c2: 0.04 },
            },
          },
        };
      },
    }
  );

  assert.equal(capturedQuestion.type, 'choice');
  assert.equal(suggestions.length, 3);
  assert.equal(suggestions[0].rank, 1);
  assert.equal(suggestions[0].probability, 0.72);
  assert.equal(suggestions[1].rank, 2);
  assert.equal(suggestions[2].rank, 3);
  assert.ok(suggestions[0].probability > suggestions[1].probability);
  assert.ok(suggestions[1].probability > suggestions[2].probability);
});

test('Augnito-style Gemini Transcribe Live 1 engine: TEXT-only setup, formatting, macro & template triggers, undo, chatter drop, no sentence-edit', async () => {
  const setup = buildTranscribeLiveSetupPayload({ customPrompt: 'check suprasellar cistern' });
  assert.equal(setup.model, `models/${GEMINI_TRANSCRIBE_LIVE_MODEL_ID}`);
  assert.deepEqual(setup.generationConfig.responseModalities, ['TEXT']);
  assert.ok(setup.inputAudioTranscription.customVocabulary.some((v: string) => /flair/i.test(v)));

  // Inline formatting & split on "next line"
  let state: string[] = [];
  let undo: string[][] = [];
  let res = applyAugnitoVoiceCommand(
    state,
    'liver is normal full stop next line spleen measures 10 into 5 cm full stop',
    undo
  );
  state = res.findings;
  undo = res.undoStack;
  assert.deepEqual(state, ['Liver is normal.', 'Spleen measures 10 x 5 cm.']);

  // Previous-sentence editing commands are intentionally disabled in Live Transcribe mode
  const nonEdit = applyAugnitoVoiceCommand(state, 'change 10 x 5 cm to 11 x 6 cm', undo);
  assert.equal(nonEdit.action, 'append');
  assert.equal(state[1], 'Spleen measures 10 x 5 cm.');

  // Delete last finding & undo restores it cleanly
  res = applyAugnitoVoiceCommand(state, 'delete last finding', undo);
  state = res.findings;
  undo = res.undoStack;
  assert.deepEqual(state, ['Liver is normal.']);

  res = applyAugnitoVoiceCommand(state, 'undo', undo);
  state = res.findings;
  undo = res.undoStack;
  assert.deepEqual(state, ['Liver is normal.', 'Spleen measures 10 x 5 cm.']);

  // Delete last word
  res = applyAugnitoVoiceCommand(state, 'delete last word', undo);
  state = res.findings;
  undo = res.undoStack;
  assert.equal(state[1], 'Spleen measures 10 x 5');

  // Spoken macro trigger expands saved macro lines directly
  res = applyAugnitoVoiceCommand(state, 'macro normal gallbladder', undo, {
    macroMatcher: (utt) =>
      /normal gallbladder/i.test(utt)
        ? {
            matchedMacro: {
              id: 'm1',
              name: 'normal gallbladder',
              text: 'BOLD::Gallbladder is well distended with normal wall thickness.',
            },
            expandedFindings: ['BOLD::Gallbladder is well distended with normal wall thickness.'],
          }
        : null,
  });
  state = res.findings;
  undo = res.undoStack;
  assert.equal(res.action, 'macro_cmd');
  assert.equal(res.macroTriggeredName, 'normal gallbladder');
  assert.equal(state[state.length - 1], 'BOLD::Gallbladder is well distended with normal wall thickness.');

  // Spoken template command triggers lookup cleanly without polluting clinical text
  res = applyAugnitoVoiceCommand(state, 'add template id 200', undo);
  assert.equal(res.action, 'template_cmd');
  assert.equal(res.templateIdTriggered, '200');
  assert.deepEqual(res.findings, state);

  // Lookup resolves built-in template 200 cleanly
  const resolvedTpl = await findTemplateByIdOrNumber(res.templateIdTriggered!);
  assert.ok(resolvedTpl && resolvedTpl.id === 'tpl_add_128');

  // Decision-2 chatter classifier drops Tamil/ward chatter conservatively
  const cls = await classifyLiveUtteranceWithDecision2(
    'Anna ward la irundhu call pannunga',
    state,
    {
      decisionCaller: async () => ({
        answers: {
          utterance_action: {
            type: 'choice',
            choice: 'ignore_chatter',
            confidence: 0.97,
            probabilities: { ignore_chatter: 0.97, append: 0.03 },
          },
        },
      }),
    }
  );
  assert.equal(cls.action, 'ignore_chatter');
  assert.equal(cls.usedDecision2, true);
  res = applyAugnitoVoiceCommand(state, 'Anna ward la irundhu call pannunga', undo, {
    decisionAction: cls.action,
    decisionConfidence: cls.confidence,
  });
  assert.equal(res.droppedAsChatter, true);
  assert.deepEqual(res.findings, state);

  // Fail-open safely on Decision-2 network error
  const failOpen = await classifyLiveUtteranceWithDecision2(
    'Gallbladder wall is normal',
    state,
    {
      decisionCaller: async () => {
        throw new Error('HTTP 429');
      },
    }
  );
  assert.equal(failOpen.action, 'append');
  assert.equal(failOpen.usedDecision2, false);
});

test('evaluateClinicalQaDecisions runs single-pass multimodal audio + report faithfulness checks and falls back safely', async () => {
  const sampleAudio = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/ogg; codecs=opus' });
  let capturedInput: any = null;
  let capturedQuestions: any = null;

  const mmRes = await evaluateClinicalQaDecisions(
    [
      'CT Brain Plain',
      'BOLD::Hypodense extra-axial bleed in right frontal region.',
      'IMPRESSION:###Right frontal bleed.',
    ],
    undefined,
    {
      audioBlob: sampleAudio,
      decisionCaller: async (input, questions) => {
        capturedInput = input;
        capturedQuestions = questions;
        return {
          answers: {
            has_laterality_contradiction: { noul: 0.02, confidence: 0.98 },
            has_normal_vs_abnormal_contradiction: { noul: 0.01, confidence: 0.99 },
            impression_contradicts_or_omits_finding: { noul: 0.05, confidence: 0.95 },
            impression_contains_numbers: { noul: 0.01, confidence: 0.99 },
            audio_finding_dropped: { noul: 0.08, confidence: 0.92 },
            audio_term_flip: { noul: 0.94, confidence: 0.94 },
            audio_laterality_flip: { noul: 0.03, confidence: 0.97 },
            audio_unspoken_addition: { noul: 0.04, confidence: 0.96 },
            critical_finding_urgency: { score: 2.5, confidence: 0.85, probabilities: { '3': 0.6 } },
            report_completeness: { score: 2.8, confidence: 0.9, probabilities: { '3': 0.8 } },
          },
        };
      },
    }
  );

  assert.ok(Array.isArray(capturedInput));
  assert.equal(capturedInput[0].type, 'text');
  assert.equal(capturedInput[1].type, 'audio');
  assert.equal(capturedInput[1].mime_type, 'audio/ogg');
  assert.ok(capturedQuestions.audio_finding_dropped);
  assert.ok(capturedQuestions.audio_term_flip);
  assert.ok(capturedQuestions.audio_laterality_flip);
  assert.ok(capturedQuestions.audio_unspoken_addition);
  assert.equal(mmRes?.assessment.audioFaithfulnessChecked, true);
  assert.equal(mmRes?.assessment.triggeredRules.length, 1);
  assert.equal(mmRes?.assessment.triggeredRules[0].id, 'audio_term_flip');

  // Falls back cleanly to text-only if multimodal call fails
  let callCount = 0;
  const fbRes = await evaluateClinicalQaDecisions(
    ['CT Brain Plain', 'BOLD::Normal brain parenchyma.'],
    undefined,
    {
      audioBlob: sampleAudio,
      decisionCaller: async (input) => {
        callCount++;
        if (Array.isArray(input)) {
          throw new Error('HTTP 400 unsupported audio');
        }
        return {
          answers: {
            has_laterality_contradiction: { noul: 0.01, confidence: 0.99 },
            has_normal_vs_abnormal_contradiction: { noul: 0.01, confidence: 0.99 },
            impression_contradicts_or_omits_finding: { noul: 0.01, confidence: 0.99 },
            impression_contains_numbers: { noul: 0.01, confidence: 0.99 },
            critical_finding_urgency: { score: 0, confidence: 0.95, probabilities: { '0': 0.95 } },
            report_completeness: { score: 2, confidence: 0.9, probabilities: { '2': 0.9 } },
          },
        };
      },
    }
  );

  assert.equal(callCount, 2);
  assert.equal(fbRes?.assessment.audioFaithfulnessChecked, false);
  assert.equal(fbRes?.assessment.triggeredRules.length, 0);
});

test('styleLearningService: PHI redaction, multi-report splitting, RTF/HTML stripping, chunk packing, and Decision-2 stats aggregation', () => {
  const rawMerged = [
    'Patient Name: John Doe',
    'MRN: 123456',
    'Mobile: 9876543210',
    'Email: doc@hospital.example',
    'CT BRAIN PLAIN',
    'No acute intracranial haemorrhage. Normal cerebral parenchyma.',
    'IMPRESSION:',
    '• Normal study.',
    '--------------------',
    'Patient Name: Jane Smith',
    'UHID: 998877',
    'MRI LUMBAR SPINE',
    'Disc bulge measures 4 x 3 mm. No significant oedema.',
    'IMPRESSION:',
    '• Mild lumbar disc bulge.',
  ].join('\n');

  const redacted = redactPhiFromReportText(rawMerged);
  assert.equal(redacted.includes('John Doe'), false);
  assert.equal(redacted.includes('Jane Smith'), false);
  assert.equal(redacted.includes('9876543210'), false);
  assert.equal(redacted.includes('doc@hospital.example'), false);
  assert.ok(redacted.includes('CT BRAIN PLAIN'));
  assert.ok(redacted.includes('haemorrhage'));

  const split = splitMultiReportText(redacted);
  assert.equal(split.length, 2);
  assert.ok(split[0].includes('CT BRAIN PLAIN'));
  assert.ok(split[1].includes('MRI LUMBAR SPINE'));

  const chunks = buildTextAnalysisChunks('mixed_upload', split, 200);
  assert.equal(chunks.length, 2);
  assert.equal(chunks.reduce((s, c) => s + c.reportCount, 0), 2);

  assert.equal(stripRtfToPlainText('{\\rtf1\\ansi Liver is normal.\\par Spleen is normal.}'), 'Liver is normal.\nSpleen is normal.');
  assert.equal(stripHtmlToPlainText('<p><b>LIVER:</b> Normal&nbsp;size.</p>'), 'LIVER: Normal size.');

  const stats = aggregateStyleDecisionStats([
    {
      spelling_variant: { probabilities: { british: 0.92, american: 0.05, mixed: 0.03 } },
      impression_format: { probabilities: { bulleted: 0.88, numbered: 0.06, paragraph: 0.04, mixed: 0.02 } },
      impression_has_numbers: { noul: 0.12 },
      headings_all_caps: { noul: 0.91 },
      verbosity_level: { score: 1.4 },
    },
    {
      spelling_variant: { probabilities: { british: 0.84, american: 0.1, mixed: 0.06 } },
      impression_format: { probabilities: { bulleted: 0.8, numbered: 0.1, paragraph: 0.05, mixed: 0.05 } },
      impression_has_numbers: { noul: 0.18 },
      headings_all_caps: { noul: 0.85 },
      verbosity_level: { score: 1.8 },
    },
  ]);

  assert.equal(stats.batchesAnalyzed, 2);
  assert.ok(stats.lines.some((l) => /BRITISH English spelling \(88%\)/.test(l)));
  assert.ok(stats.lines.some((l) => /bulleted \(84%\)/.test(l)));
  assert.ok(stats.lines.some((l) => /Avoid numbers\/measurements in Impression \(85%\)/.test(l)));
  assert.ok(stats.lines.some((l) => /ALL CAPS headings\/titles \(88%\)/.test(l)));
  assert.ok(stats.lines.some((l) => /Overall Verbosity: standard full-sentence \(score 1\.6\/3\)/.test(l)));
  assert.equal(stats.totalTaxonomyTraits, 240);
  assert.equal(stats.evaluatedTraitCount, 5);
  assert.equal(stats.promotedRuleCount, 5);
});

test('Decision-2 Frontier Prompt Builder: exact regex counts, conflict detection, and handoff prompt header', () => {
  const sample = [
    'CT BRAIN PLAIN',
    'CLINICAL PROFILE: Headache.',
    'Brain parenchyma is visualized well. No evidence of haemorrhage.',
    'Cerebellum is visualized. Ventricles visualized. Lesion measures 2.4 x 1.2 cm.',
    'IMPRESSION:',
    'No significant abnormality detected.',
  ].join('\n');

  const exact = computeExactStyleCounts(sample);
  assert.equal(exact.orthography.izeVerbs, 3);
  assert.equal(exact.orthography.iseVerbs, 0);
  assert.equal(exact.lexicon.visualized, 3);
  assert.equal(exact.orthography.britishDiphthongs, 1);
  assert.equal(exact.measurements.dimLowercaseXSpaced, 1);
  assert.equal(exact.measurements.unitSpaced, 1);
  assert.equal(exact.structure.impressionHeaders, 1);
  assert.equal(exact.lexicon.noEvidenceOf, 1);

  const mockStats = {
    batchesAnalyzed: 1,
    traits: {},
    lines: ['- [Verb suffix (-ise vs -ize)] Use -ise/-ised/-isation verb endings. (76%)'],
    rawVector: {
      ise_ize_verb_suffix: {
        id: 'ise_ize_verb_suffix',
        category: 'spelling_language' as const,
        label: 'Verb suffix (-ise vs -ize)',
        type: 'choice' as const,
        batchesEvaluated: 1,
        promoted: true,
        choice: 'ise',
        choiceProb: 0.76,
      },
      tone_check: {
        id: 'tone_check',
        category: 'lexicon_hedging' as const,
        label: 'Tone balance',
        type: 'noul' as const,
        batchesEvaluated: 1,
        promoted: false,
        noul: 0.51,
      },
    },
    evaluatedTraitCount: 2,
    totalTaxonomyTraits: 240,
    promotedRuleCount: 1,
    promotedRulesByCategory: {
      spelling_language: ['Use -ise/-ised/-isation verb endings.'],
    },
  };

  const conflicts = detectStyleConflicts(exact, mockStats);
  assert.equal(conflicts.length, 1);
  assert.match(conflicts[0], /Verb suffix mismatch/i);

  const prompt = buildFrontierHandoffPrompt({
    fileNames: ['ct_brain_old.pdf', 'mri_spine_old.docx'],
    filesProcessed: 2,
    filesSkipped: [],
    estimatedReports: 42,
    exactCounts: exact,
    statsSummary: mockStats,
    conflicts,
    hasBinaryOnlyFiles: true,
  });

  assert.match(prompt, /Copy and paste this \*\*entire exact prompt\*\*/i);
  assert.match(prompt, /ALSO upload \/ attach the exact same old report file\(s\)/i);
  assert.match(prompt, /Antigravity/i);
  assert.match(prompt, /Claude Code/i);
  assert.match(prompt, /Codex/i);
  assert.match(prompt, /CONFLICT:/);
  assert.match(prompt, /`-ize` verbs: 3 vs `-ise` verbs: 0/);
  assert.match(prompt, /Notable Borderline \/ Mixed Traits/);
});

test('Decision-2 v2 upgrades: sub-modality isolation, regex pruning, confidence gating, no mod_* noRules, contradiction scanner, and local QA digit check', async () => {
  // 1. Sub-modality isolation keeps CT Brain parenchymal separate from CTA & Stroke Code
  assert.equal(classifyReportSubModality('CT BRAIN PLAIN\nCerebral parenchyma normal.'), 'ct_brain_parenchymal');
  assert.equal(classifyReportSubModality('CT ANGIOGRAPHY OF BRAIN\nBilateral ICAs normal.'), 'ct_angio_brain');
  assert.equal(classifyReportSubModality('CT BRAIN STROKE CODE\nNIHSS: 10\nLast known well: 2h'), 'ct_stroke_code');
  assert.equal(classifyReportSubModality('MRI LUMBAR SPINE\nL4-L5 disc bulge.'), 'mri_spine');
  assert.equal(classifyReportSubModality('DOPPLER CAROTID AND VERTEBRAL ARTERIES'), 'usg_doppler');

  // 2. Deterministic regex traits are pruned out of Decision-2 payloads
  assert.ok(REGEX_COVERED_TRAIT_IDS.has('ise_ize_verb_suffix'));
  assert.ok(REGEX_COVERED_TRAIT_IDS.has('gray_vs_grey_matter'));
  assert.ok(REGEX_COVERED_TRAIT_IDS.has('impression_has_numbers'));

  // 3. Confidence gating & disabling destructive noRule on modality_specific/grading_classifications
  const testTraits = [
    {
      id: 'mod_ct_brain_pf',
      category: 'modality_specific' as const,
      label: 'Posterior fossa',
      question: { type: 'noul' as const, instructions: 'Has PF?', criteria: { true_description: 'yes', false_description: 'no' } },
      yesRule: 'Include posterior fossa.',
      noRule: 'Do not inject posterior fossa.',
    },
    {
      id: 'global_low_conf',
      category: 'lexicon_hedging' as const,
      label: 'Low confidence trait',
      question: { type: 'noul' as const, instructions: 'Hedge?', criteria: { true_description: 'yes', false_description: 'no' } },
      yesRule: 'Use hedging.',
    },
  ];
  const gated = aggregateStyleDecisionStats(
    [
      {
        mod_ct_brain_pf: { noul: 0.05, confidence: 0.95 }, // would trigger noRule if allowed
        global_low_conf: { noul: 0.95, confidence: 0.40 }, // dropped by confidence < 0.55 gate
      },
    ],
    testTraits
  );
  assert.equal(gated.promotedRuleCount, 0);

  // 4. Per-template contradiction scanner flags defects & passes clean templates
  const flags = await scanTemplatesForContradictions(
    [
      { label: 'Doppler Venous', text: 'Mild diffuse subcutaneous edema is seen. No significant subcutaneous edema is seen. IMPRESSION: Normal.' },
      { label: 'CT Brain Clean', text: 'Cerebral parenchyma appears normal with no focal lesion. Ventricles are normal. IMPRESSION: Normal study.' },
    ],
    {
      decisionCaller: async (input) => {
        const isBuggy = input.includes('Mild diffuse subcutaneous edema');
        return {
          answers: {
            has_internal_contradiction: { noul: isBuggy ? 0.92 : 0.01, confidence: 0.95 },
            contradiction_subtype: { choice: isBuggy ? 'mutually_exclusive_findings' : 'none', confidence: 0.96 },
          },
        };
      },
    }
  );
  assert.equal(flags.length, 1);
  assert.equal(flags[0].label, 'Doppler Venous');
  assert.equal(flags[0].subtype, 'mutually_exclusive_findings');

  // 5. Handoff prompt renders Section 3B contradiction flags & zero-placeholder rule
  const p = buildFrontierHandoffPrompt({
    fileNames: ['a.docx'],
    filesProcessed: 1,
    filesSkipped: [],
    estimatedReports: 2,
    exactCounts: computeExactStyleCounts('IMPRESSION:\nNormal.'),
    statsSummary: gated,
    conflicts: [],
    contradictionFlags: flags,
    hasBinaryOnlyFiles: false,
  });
  assert.match(p, /Internal Template Contradictions Detected/);
  assert.match(p, /mutually_exclusive_findings/);
  assert.match(p, /zero-placeholder safety rule/i);

  // 6. Clinical QA computes impression_contains_numbers locally without sending it to Decision-2
  let sentQKeys: string[] = [];
  const qa = await evaluateClinicalQaDecisions(
    ['CT Brain Plain', 'BOLD::Normal brain.', 'IMPRESSION:###Subdural bleed measuring 8 mm.'],
    undefined,
    {
      decisionCaller: async (_input, questions) => {
        sentQKeys = Object.keys(questions);
        return {
          answers: {
            has_laterality_contradiction: { noul: 0.01, confidence: 0.99 },
            has_normal_vs_abnormal_contradiction: { noul: 0.01, confidence: 0.99 },
            impression_contradicts_or_omits_finding: { noul: 0.01, confidence: 0.99 },
            critical_finding_urgency: { score: 2.0, confidence: 0.9, probabilities: { '2': 0.9 } },
            report_completeness: { score: 2.5, confidence: 0.9, probabilities: { '3': 0.6 } },
          },
        };
      },
    }
  );
  assert.equal(sentQKeys.includes('impression_contains_numbers'), false);
  const numRule = qa?.assessment.rules.find((r) => r.id === 'impression_contains_numbers');
  assert.equal(numRule?.probability, 1);
  assert.equal(numRule?.triggered, true);
});

test('styleTraits taxonomy: 240 valid unique traits, zero branding, valid RegExp/rules, and strict Decisions API projection', () => {
  assert.equal(ALL_STYLE_TRAITS.length, 240);
  const traitMap = getStyleTraitMap();
  assert.equal(traitMap.size, 240);

  const validCategories = new Set<StyleTraitCategory>([
    'spelling_language',
    'typography_structure',
    'measurements_units',
    'lexicon_hedging',
    'negatives_normal_phrasing',
    'impression_recommendations',
    'grading_classifications',
    'modality_specific',
  ]);
  const seenIds = new Set<string>();

  for (const trait of ALL_STYLE_TRAITS) {
    assert.equal(seenIds.has(trait.id), false, `Duplicate trait ID: ${trait.id}`);
    seenIds.add(trait.id);
    assert.equal(validCategories.has(trait.category), true, `Invalid category on ${trait.id}: ${trait.category}`);
    assert.equal(legacyBrandingRe.test(JSON.stringify(trait)), false, `Legacy branding in trait ${trait.id}`);
    assert.ok(trait.label.trim().length > 0, `Empty label on ${trait.id}`);

    if (trait.applicabilityPattern !== undefined) {
      assert.ok(trait.applicabilityPattern.trim().length > 0, `Empty applicabilityPattern on ${trait.id}`);
      assert.doesNotThrow(
        () => new RegExp(trait.applicabilityPattern!, 'i'),
        `Invalid applicabilityPattern RegExp on ${trait.id}: ${trait.applicabilityPattern}`
      );
    }

    const q = trait.question;
    assert.ok(q.instructions.trim().length > 0, `Empty instructions on ${trait.id}`);
    if (q.type === 'noul') {
      assert.deepEqual(Object.keys(q.criteria).sort(), ['false_description', 'true_description'], `Bad noul criteria keys on ${trait.id}`);
      assert.ok(q.criteria.true_description.trim().length > 0, `Empty true_description on ${trait.id}`);
      assert.ok(q.criteria.false_description.trim().length > 0, `Empty false_description on ${trait.id}`);
    } else if (q.type === 'choice') {
      const keys = Object.keys(q.criteria);
      assert.ok(keys.length >= 2 && keys.length <= 6, `Choice criteria key count out of range on ${trait.id}: ${keys.length}`);
      for (const k of keys) {
        assert.ok(q.criteria[k].trim().length > 0, `Empty choice criterion ${k} on ${trait.id}`);
      }
      if (trait.choiceRules) {
        for (const ruleKey of Object.keys(trait.choiceRules)) {
          assert.ok(keys.includes(ruleKey), `choiceRules key "${ruleKey}" missing from criteria on ${trait.id}`);
        }
      }
    } else if (q.type === 'score') {
      assert.ok(Array.isArray(q.criteria) && q.criteria.length >= 3 && q.criteria.length <= 5, `Score criteria length out of range on ${trait.id}`);
      for (const c of q.criteria) {
        assert.ok(c.trim().length > 0, `Empty score criterion on ${trait.id}`);
      }
      if (trait.scoreRules) {
        assert.equal(trait.scoreRules.length, q.criteria.length, `scoreRules length mismatch on ${trait.id}`);
      }
    } else {
      assert.fail(`Unexpected question type on ${trait.id}`);
    }
  }

  const projected = buildDecisionQuestionsForTraits(ALL_STYLE_TRAITS.slice(0, 5));
  assert.equal(Object.keys(projected).length, 5);
  for (const [, entry] of Object.entries(projected)) {
    assert.deepEqual(Object.keys(entry).sort(), ['criteria', 'instructions', 'type']);
  }
});

test('selectApplicableStyleTraits includes global traits and isolates modality-specific grading traits', () => {
  const globalCount = ALL_STYLE_TRAITS.filter((t) => !t.applicabilityPattern).length;
  assert.ok(globalCount > 0);
  const emptySelected = selectApplicableStyleTraits('');
  assert.equal(emptySelected.length, globalCount);

  const ctBrainText = 'CT BRAIN PLAIN\nNo acute intracranial haemorrhage. Ventricles are normal. Midline shift absent.\nIMPRESSION: Normal study.';
  const ctBrainSelected = selectApplicableStyleTraits(ctBrainText);
  const ctBrainIds = new Set(ctBrainSelected.map((t) => t.id));
  for (const trait of ALL_STYLE_TRAITS) {
    if (!trait.applicabilityPattern) {
      assert.ok(ctBrainIds.has(trait.id), `Global trait missing on CT Brain: ${trait.id}`);
    }
  }
  const ctBrainLeaks = ctBrainSelected.filter((t) => /bosniak|pfirrmann|bi-rads|birads|ti-rads|tirads|pi-rads|pirads|li-rads|lirads/i.test(`${t.id} ${t.label}`));
  assert.deepEqual(ctBrainLeaks.map((t) => t.id), []);

  const renalText = 'CECT ABDOMEN AND PELVIS\nRight renal simple cortical cyst with thin septa evaluated per Bosniak classification.\nIMPRESSION: Bosniak II cyst.';
  const renalSelected = selectApplicableStyleTraits(renalText);
  assert.ok(renalSelected.some((t) => /bosniak/i.test(`${t.id} ${t.label}`)));
  assert.equal(renalSelected.some((t) => /pfirrmann|bi-rads|birads/i.test(`${t.id} ${t.label}`)), false);

  const spineText = 'MRI LUMBAR SPINE\nL4-L5 intervertebral disc desiccation and bulge impinging on thecal sac.\nIMPRESSION: Degenerative disc disease.';
  const spineSelected = selectApplicableStyleTraits(spineText);
  assert.ok(spineSelected.some((t) => /pfirrmann/i.test(`${t.id} ${t.label}`)));
  assert.equal(spineSelected.some((t) => /bosniak|bi-rads|birads/i.test(`${t.id} ${t.label}`)), false);

  const mammoText = 'BILATERAL MAMMOGRAPHY\nScattered fibroglandular breast density. No suspicious microcalcifications.\nIMPRESSION: BI-RADS 2 benign.';
  const mammoSelected = selectApplicableStyleTraits(mammoText);
  assert.ok(mammoSelected.some((t) => /bi-rads|birads/i.test(`${t.id} ${t.label}`)));
  assert.equal(mammoSelected.some((t) => /bosniak|pfirrmann/i.test(`${t.id} ${t.label}`)), false);
});

test('aggregateStyleDecisionStats averages only evaluated batches and promotes only high-confidence rules', () => {
  const gradingNoul = ALL_STYLE_TRAITS.find(
    (t) => t.category === 'grading_classifications' && t.question.type === 'noul' && Boolean(t.yesRule)
  );
  assert.ok(gradingNoul, 'Expected at least one grading noul trait with yesRule');

  const summary = aggregateStyleDecisionStats([
    {
      headings_all_caps: { noul: 0.90 },
      headings_have_colon: { noul: 0.52 },
      spelling_variant: { probabilities: { british: 0.08, american: 0.07, mixed: 0.85 } },
      dimension_separator: { probabilities: { lowercase_x: 0.50, unicode_times: 0.45, word_by: 0.03, mixed: 0.02 } },
      [gradingNoul.id]: { noul: 0.92 },
    },
    {
      headings_all_caps: { noul: 0.86 },
      headings_have_colon: { noul: 0.48 },
      spelling_variant: { probabilities: { british: 0.05, american: 0.05, mixed: 0.90 } },
      dimension_separator: { probabilities: { lowercase_x: 0.52, unicode_times: 0.42, word_by: 0.04, mixed: 0.02 } },
    },
  ]);

  assert.equal(summary.batchesAnalyzed, 2);
  assert.equal(summary.totalTaxonomyTraits, 240);
  assert.equal(summary.evaluatedTraitCount, 5);
  assert.equal(summary.promotedRuleCount, 2);

  assert.equal(summary.rawVector.headings_all_caps.batchesEvaluated, 2);
  assert.equal(summary.rawVector.headings_all_caps.noul, 0.88);
  assert.equal(summary.rawVector.headings_all_caps.promoted, true);

  // Weak/uncertain (~0.50) and mixed/low-confidence choice traits remain in rawVector but are NOT promoted
  assert.equal(summary.rawVector.headings_have_colon.noul, 0.5);
  assert.equal(summary.rawVector.headings_have_colon.promoted, false);
  assert.equal(summary.rawVector.spelling_variant.choice, 'mixed');
  assert.equal(summary.rawVector.spelling_variant.promoted, false);
  assert.equal(summary.rawVector.dimension_separator.promoted, false);
  assert.equal(summary.lines.some((l) => /colon|spelling|separator/i.test(l)), false);

  // Sparse modality/grading trait evaluated in only 1 batch is NOT diluted by batch 2
  assert.equal(summary.rawVector[gradingNoul.id].batchesEvaluated, 1);
  assert.equal(summary.rawVector[gradingNoul.id].noul, 0.92);
  assert.equal(summary.rawVector[gradingNoul.id].promoted, true);
  assert.ok(summary.promotedRulesByCategory.grading_classifications?.includes(gradingNoul.yesRule!));

  // Custom traitList supports custom thresholds cleanly
  const customTraits: StyleTraitSpec[] = [
    {
      id: 'custom_noul',
      category: 'typography_structure',
      label: 'Custom Noul',
      yesThreshold: 0.95,
      yesRule: 'Always apply custom rule.',
      noRule: 'Never apply custom rule.',
      question: {
        type: 'noul',
        instructions: 'Custom check.',
        criteria: { true_description: 'Yes', false_description: 'No' },
      },
    },
  ];
  const customStats = aggregateStyleDecisionStats([{ custom_noul: { noul: 0.85 } }], customTraits);
  assert.equal(customStats.totalTaxonomyTraits, 1);
  assert.equal(customStats.promotedRuleCount, 0);
  assert.equal(customStats.rawVector.custom_noul.promoted, false);
});
