import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  AVAILABLE_MODELS,
  DEFAULT_GEMINI_PROMPT,
  DEFAULT_SELECTED_MODEL,
  LIVE_DICTATION_MODELS,
  ROBOTICS_SYSTEM_INSTRUCTION,
  ROUTING_POLICY_FIELD_LABEL,
  ROUTING_POLICY_LABELS,
  USD_TO_INR_BASE,
  USD_TO_INR_WITH_GST,
  getEstimatedCostPer2MinInr,
  getLiveModelFallbackChain,
  getModelDisplayLabel,
  supportsBatchServiceTier,
  supportsFlexServiceTier,
} from '../constants';
import { safeLocalStorage } from '../services/storageService';
import {
  BUILTIN_VAULT_STORAGE_KEY,
  PAID_BATCH_JOBS_STORAGE_KEY,
  SECRET_BUILTIN_KEYS_UNLOCKED_KEY,
  deriveKeyBytes,
  executeWithApiKeyFailover,
  getApiKeyFingerprint,
  getApiKeyTierMode,
  getCandidateKeysForOperation,
  getDefaultApiKeys,
  getPrimaryDefaultApiKey,
  getRandomAIClient,
  getRawCandidateKeyPools,
  getSecondaryDefaultApiKeys,
  getStoredPaidBatchJob,
  getStoredPaidBatchJobs,
  getTotalActiveApiKeyCount,
  isBuiltinKeysUnlocked,
  isPaidDirectActive,
  isPaidFlexFallbackToStandardEnabled,
  isPaidFlexModeEnabled,
  lockBuiltinKeys,
  removeStoredPaidBatchJob,
  resetApiKeyHealthState,
  setApiKeyTierMode,
  setModelFallbackPolicy,
  setPaidFlexFallbackToStandardEnabled,
  setPaidFlexModeEnabled,
  setUserApiKeys,
  unlockBuiltinKeys,
} from '../services/apiKeyService';
import {
  FlexProgressUpdate,
  callGenerateContentRawWithOptimalThinking,
  callInteractionsWithFlex,
  cancelGeminiBatchJob,
  downloadGeminiBatchResults,
  executeWithFreeTierModelFallbackMeta,
  generateContentWithJsonFallbackMeta,
  mergeDictatedFindingsWithTemplate,
  pollGeminiBatchJob,
  processAudio,
  processLiveAudioChunk,
  resolveApiTargetModel,
  sendChatMessageWithFailover,
  submitGeminiBatchJob,
} from '../services/geminiService';
import {
  UPI_GATEWAY_CONFIG_KEY,
  UPI_GATEWAY_MAX_INLINE_BYTES,
  UPI_GATEWAY_PRESETS,
  UpiGatewayError,
  buildGatewayMessagesFromParts,
  canUpiGatewayHandleInputs,
  clearUpiGatewayConfig,
  deriveAudioFormat,
  getUpiGatewayConfig,
  getUpiGatewayPresetList,
  getUpiGatewaySupportedModels,
  getUpiGatewayUnsupportedModelReason,
  isUpiGatewayModelSupported,
  normalizeRozoCoinbasePaymentUrl,
  saveUpiGatewayConfig,
  testUpiGatewayConnection,
} from '../services/upiGatewayService';
import {
  GEMINI_4_LIVE_MODEL_ID,
  buildGemini4LiveSetupPayload,
  int16ToBase64Pcm,
  mergeGemini4LiveTurnFindings,
  parseGemini4LiveServerMessage,
} from '../services/gemini4LiveService';

const EXPECTED_SEVEN_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-robotics-er-2-preview',
  'gemini-3.6-flash',
  'gemini-3-flash-preview',
  'gemini-3.5-flash',
  'gemini-3.5-flash-lite',
] as const;

function createMockBrowserEnv() {
  const localMap = new Map<string, string>();
  const sessionMap = new Map<string, string>();
  const makeStorage = (map: Map<string, string>) => ({
    get length() {
      return map.size;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, val: string) {
      map.set(key, String(val));
    },
    removeItem(key: string) {
      map.delete(key);
    },
    clear() {
      map.clear();
    },
  });
  return {
    localMap,
    sessionMap,
    window: {
      localStorage: makeStorage(localMap),
      sessionStorage: makeStorage(sessionMap),
      dispatchEvent: () => true,
    },
  };
}

function makeTinyOggBlob(bytes = 64): Blob {
  const buf = new Uint8Array(Math.max(8, bytes));
  // OggS header magic bytes so detectAudioMimeFromHeader cleanly detects audio/ogg
  buf[0] = 0x4f;
  buf[1] = 0x67;
  buf[2] = 0x67;
  buf[3] = 0x53;
  return new Blob([buf], { type: 'audio/ogg' });
}

function makeTinyWavBlob(bytes = 64): Blob {
  const buf = new Uint8Array(Math.max(16, bytes));
  // RIFF....WAVE magic header
  buf[0] = 0x52;
  buf[1] = 0x49;
  buf[2] = 0x46;
  buf[3] = 0x46;
  buf[8] = 0x57;
  buf[9] = 0x41;
  buf[10] = 0x56;
  buf[11] = 0x45;
  return new Blob([buf], { type: 'audio/wav' });
}

function collectLiveSourceFiles(repoRoot: string): string[] {
  const ignoredDirs = new Set(['node_modules', 'dist', 'radiology-dictation-app', 'tests', '.git']);
  const results: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ignoredDirs.has(entry.name)) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (/\.(ts|tsx)$/i.test(entry.name)) {
        results.push(fullPath);
      }
    }
  };
  walk(repoRoot);
  return results;
}

test('exact 7-model invariant, Flex/Batch capability helpers, and 2-min INR cost estimators', () => {
  assert.equal(USD_TO_INR_BASE, 93);
  assert.equal(USD_TO_INR_WITH_GST, 93 * 1.18);
  assert.equal(ROUTING_POLICY_FIELD_LABEL, 'Backup Model Switching');
  assert.equal(ROUTING_POLICY_LABELS.top_and_medium.optionLabel, 'Auto Switch (Use Any Backup When Busy)');
  assert.equal(
    ROUTING_POLICY_LABELS.top_only.optionLabel,
    'Chosen Model + Best 2 Backups (4 Hydrogen & 3.8 Flash)'
  );
  assert.equal(ROUTING_POLICY_LABELS.selected_only.optionLabel, 'Never Switch (Stay on Chosen Model Only)');

  assert.equal(AVAILABLE_MODELS.length, 7);
  assert.equal(LIVE_DICTATION_MODELS.length, 8);
  assert.deepEqual(
    AVAILABLE_MODELS.map((m) => m.value),
    [...EXPECTED_SEVEN_MODELS]
  );
  assert.deepEqual(
    LIVE_DICTATION_MODELS.map((m) => m.value),
    [
      'gemini-4-hydrogen',
      'gemini-3.8-flash',
      'gemini-4-live',
      'gemini-robotics-er-2-preview',
      'gemini-3.6-flash',
      'gemini-3-flash-preview',
      'gemini-3.5-flash',
      'gemini-3.5-flash-lite',
    ]
  );

  // Legacy 3.1-pro migration
  assert.equal(resolveApiTargetModel('gemini-3.1-pro-preview'), DEFAULT_SELECTED_MODEL);
  assert.equal(resolveApiTargetModel('models/gemini-3.1-pro-preview'), DEFAULT_SELECTED_MODEL);

  // Flex capability: false for robotics & internal non-dictation models, true for the other 6
  assert.equal(supportsFlexServiceTier('gemini-robotics-er-2-preview'), false);
  assert.equal(supportsFlexServiceTier('models/gemini-robotics-er-2-preview'), false);
  assert.equal(supportsFlexServiceTier('gemini-3.5-transcribe'), false);
  assert.equal(supportsFlexServiceTier('gemini-decision-1'), false);
  for (const m of EXPECTED_SEVEN_MODELS) {
    if (m === 'gemini-robotics-er-2-preview') {
      assert.equal(supportsFlexServiceTier(m), false);
    } else {
      assert.equal(supportsFlexServiceTier(m), true, `Expected Flex supported for ${m}`);
    }
    assert.equal(supportsBatchServiceTier(m), true, `Expected Batch supported for ${m}`);
  }
  assert.equal(supportsBatchServiceTier('gemini-3.5-transcribe'), false);
  assert.equal(supportsBatchServiceTier('gemini-decision-1'), false);

  // Cost estimator returns finite values and 50% off for flex/batch
  for (const m of EXPECTED_SEVEN_MODELS) {
    const freeCost = getEstimatedCostPer2MinInr(m, 'free');
    const stdCost = getEstimatedCostPer2MinInr(m, 'paid_standard');
    const flexCost = getEstimatedCostPer2MinInr(m, 'paid_flex');
    const batchCost = getEstimatedCostPer2MinInr(m, 'paid_batch');
    const upiCost = getEstimatedCostPer2MinInr(m, 'upi_gateway');

    assert.equal(freeCost.inrPer2Min, 0);
    assert.equal(freeCost.usdPer2Min, 0);
    assert.ok(Number.isFinite(stdCost.inrPer2Min) && stdCost.inrPer2Min > 0);
    assert.ok(Number.isFinite(flexCost.inrPer2Min) && flexCost.inrPer2Min > 0);
    assert.ok(Number.isFinite(batchCost.inrPer2Min) && batchCost.inrPer2Min > 0);
    assert.ok(Number.isFinite(upiCost.inrPer2Min) && upiCost.inrPer2Min > 0);

    // Batch is 50% off standard across all 7 models
    assert.equal(batchCost.supportsRequestedTier, true);
    assert.ok(
      Math.abs(batchCost.usdPer2Min - stdCost.usdPer2Min * 0.5) < 0.0001,
      `Expected 50% batch discount for ${m}`
    );

    if (m === 'gemini-robotics-er-2-preview') {
      assert.equal(flexCost.supportsRequestedTier, false);
      assert.equal(flexCost.inrPer2Min, stdCost.inrPer2Min);
      assert.ok(flexCost.fallbackNote && flexCost.fallbackNote.toLowerCase().includes('standard'));
      assert.equal(upiCost.supportsRequestedTier, false);
      assert.match(upiCost.plainEnglishSummary, /OpenRouter \(UPI\)/);
      assert.equal(/AICredits|AIRouter/i.test(upiCost.plainEnglishSummary), false);
    } else {
      assert.equal(flexCost.supportsRequestedTier, true);
      assert.ok(
        Math.abs(flexCost.usdPer2Min - stdCost.usdPer2Min * 0.5) < 0.0001,
        `Expected 50% flex discount for ${m}`
      );
      assert.equal(upiCost.supportsRequestedTier, true);
      assert.match(upiCost.discountLabel, /Voice Audio \+ Text/i);
      assert.match(upiCost.plainEnglishSummary, /14\.5 MB/);
    }
  }
});

test('zero-exclusion & zero-leak filesystem check across live TS/TSX source files', () => {
  const repoRoot = path.resolve('.');
  const forbiddenRootEntries = [
    'functions',
    'firebase.json',
    '.firebaserc',
    'firestore.rules',
    'firestore.indexes.json',
    'CLOUD_SETUP_AND_BILLING_SAFETY.md',
    path.join('services', 'cloudProxyService.ts'),
  ];
  for (const rel of forbiddenRootEntries) {
    assert.equal(fs.existsSync(path.join(repoRoot, rel)), false, `Forbidden path exists: ${rel}`);
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  const allDeps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  assert.equal('razorpay' in allDeps, false, 'package.json must not depend on razorpay');

  const liveFiles = collectLiveSourceFiles(repoRoot);
  assert.ok(liveFiles.length > 0, 'Expected live TS/TSX source files');

  for (const filePath of liveFiles) {
    const rel = path.relative(repoRoot, filePath).replace(/\\/g, '/');
    const content = fs.readFileSync(filePath, 'utf8');
    const lines = content.split(/\r?\n/);

    // No carbon/argon/neon extra models
    assert.equal(/gemini-4-(carbon|argon|neon)/i.test(content), false, `Forbidden model in ${rel}`);
    // No cloud proxy service symbols
    assert.equal(
      /cloudProxyService|proxyInteractionsCreate|proxyInteractionsGet|isCloudProxyActive/i.test(content),
      false,
      `Forbidden cloudProxy reference in ${rel}`
    );
    // No stellar-depth-416917 in live TS/TSX code (firebase-applet-config.json is strictly Drive Auth)
    assert.equal(/stellar-depth-416917/i.test(content), false, `Forbidden projectId leak in ${rel}`);
    // No Firestore SDK or billing tables
    assert.equal(
      /firebase\/firestore|@firebase\/firestore|getFirestore|firestore/i.test(content),
      false,
      `Forbidden firestore reference in ${rel}`
    );
    // No plaintext vault passcode, static salt, removed UPI gateways, velona, or stale routing/UI jargon
    assert.equal(/\b1198\b/.test(content), false, `Plaintext passcode leak in ${rel}`);
    assert.equal(/cmFkZG9jX3NhbHRfMTE5OF9zZWM=|KEY_SALT/.test(content), false, `Static vault salt leak in ${rel}`);
    assert.equal(
      /aicredits|airouter|custom_openai|velona/i.test(content),
      false,
      `Removed UPI provider or velona reference in ${rel}`
    );
    assert.equal(
      /9\s+built-in|Built-In\s+9-Key|Secret\s+Keys|secret\s+key|secret\s+code|Backup\s+Model\s+Routing|Auto\s+\(Top\s+\+\s+Backup\)|Riley\s+Brown|Zero-Read/i.test(content),
      false,
      `Stale secret/jargon leak in ${rel}`
    );
    // No Razorpay SDK / Cloud Wallet integration
    lines.forEach((line, idx) => {
      if (/razorpay/i.test(line)) {
        assert.equal(
          /checkout\.razorpay|razorpay_order|razorpay_payment|razorpayWallet|new\s+Razorpay|import.*razorpay|require\(['"]razorpay/i.test(line),
          false,
          `Forbidden Razorpay SDK/wallet integration at ${rel}:${idx + 1}: ${line}`
        );
        assert.match(line, /Razorpay\s+UPI/i, `Unexpected razorpay mention at ${rel}:${idx + 1}: ${line}`);
      }
    });

    // No gemini-3.1-pro-preview or Gemini 3.1 Pro anywhere outside intentional resolveApiTargetModel migration
    lines.forEach((line, idx) => {
      if (/gemini-3\.1-pro|Gemini\s+3\.1\s+Pro/i.test(line)) {
        assert.equal(rel, 'services/geminiService.ts', `Unexpected 3.1-pro reference at ${rel}:${idx + 1}: ${line}`);
        assert.ok(
          idx + 1 >= 235 && idx + 1 <= 265,
          `3.1-pro in services/geminiService.ts must only be inside resolveApiTargetModel migration (got line ${idx + 1})`
        );
      }
    });
  }
});

test('strict Paid Mode key pool isolation: excludes all built-in keys and uses custom Paid keys only', async () => {
  const prevWindow = (globalThis as any).window;
  const prevFetch = globalThis.fetch;
  const mockEnv = createMockBrowserEnv();
  (globalThis as any).window = mockEnv.window;

  try {
    resetApiKeyHealthState();
    setApiKeyTierMode('paid');
    setPaidFlexModeEnabled(false);
    unlockBuiltinKeys('1198');
    setUserApiKeys([]);

    assert.equal(isPaidDirectActive(), true);
    assert.equal(getApiKeyTierMode(), 'paid');
    assert.equal(isBuiltinKeysUnlocked(), true);
    assert.equal(getDefaultApiKeys().length, 9);

    // Even with vault unlocked, Paid Mode exposes 0 candidate keys when no custom Paid key exists
    const emptyPools = getRawCandidateKeyPools('gemini-4-hydrogen');
    assert.deepEqual(emptyPools, { customKeys: [], builtinKeys: [] });
    assert.equal(getTotalActiveApiKeyCount(), 0);

    const emptyCandidates = getCandidateKeysForOperation('gemini-4-hydrogen');
    assert.deepEqual(emptyCandidates.candidateKeys, []);
    assert.equal(emptyCandidates.totalActiveKeys, 0);
    assert.equal(emptyCandidates.hasBuiltinBackup, false);
    assert.throws(() => getRandomAIClient(), /Paid Google Key is active, but no paid key is saved/);

    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls++;
      throw new Error('fetch must not be called when Paid Mode has 0 custom keys');
    }) as any;

    await assert.rejects(
      () => processAudio(makeTinyOggBlob(), 'gemini-4-hydrogen'),
      /Paid Google Key is active, but no paid key is saved/
    );
    await assert.rejects(
      () => executeWithApiKeyFailover(async () => 'never', { selectedModel: 'gemini-4-hydrogen' }),
      /Paid Google Key is active, but no paid key is saved/
    );
    assert.equal(fetchCalls, 0);

    // With custom Paid key saved while 9 built-in keys remain unlocked -> ONLY custom Paid key is used
    const paidKey = 'AIzaSyPaidDirectIsolationKey01';
    setUserApiKeys([paidKey]);

    const paidPools = getRawCandidateKeyPools('gemini-4-hydrogen');
    assert.deepEqual(paidPools, { customKeys: [paidKey], builtinKeys: [] });
    assert.equal(getTotalActiveApiKeyCount(), 1);

    const paidCandidates = getCandidateKeysForOperation('gemini-4-hydrogen');
    assert.deepEqual(paidCandidates.candidateKeys, [paidKey]);
    assert.equal(paidCandidates.isCustom, true);
    assert.equal(paidCandidates.hasBuiltinBackup, false);

    const seenKeys: string[] = [];
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      const headers = (init?.headers || {}) as Record<string, string>;
      seenKeys.push(headers['x-goog-api-key'] || '');
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [{ text: JSON.stringify({ findings: ['BOLD::Paid custom key dictation ok.'] }) }],
              },
            },
          ],
        }),
        { status: 200 }
      );
    }) as any;

    const result = await processAudio(makeTinyOggBlob(), 'gemini-4-hydrogen');
    assert.deepEqual(seenKeys, [paidKey]);
    assert.deepEqual(Array.from(result), ['BOLD::Paid custom key dictation ok.']);

    // Switching back to free mode restores access to custom + 9 built-in keys (10 total)
    setApiKeyTierMode('free');
    const freePools = getRawCandidateKeyPools('gemini-4-hydrogen');
    assert.equal(freePools.customKeys.length, 1);
    assert.equal(freePools.builtinKeys.length, 9);
    assert.equal(getTotalActiveApiKeyCount(), 10);
  } finally {
    setApiKeyTierMode('free');
    setPaidFlexModeEnabled(true);
    lockBuiltinKeys();
    setUserApiKeys([]);
    resetApiKeyHealthState();
    (globalThis as any).window = prevWindow;
    globalThis.fetch = prevFetch;
  }
});

test('callInteractionsWithFlex: omits Api-Revision, sends exact x-goog-api-key + Content-Type & response_format, polls GET, issues DELETE, bypasses Robotics/live_chunk, and falls back on 503 & switchToInstantSignal', async () => {
  const prevWindow = (globalThis as any).window;
  const prevFetch = globalThis.fetch;
  const mockEnv = createMockBrowserEnv();
  (globalThis as any).window = mockEnv.window;

  const paidKey = 'AIzaSyPaidFlexInteractionKey01';

  try {
    resetApiKeyHealthState();
    setApiKeyTierMode('paid');
    setPaidFlexModeEnabled(true);
    setPaidFlexFallbackToStandardEnabled(true);
    setUserApiKeys([paidKey]);

    // 1) Happy path: POST /v1beta/interactions -> poll GET -> DELETE -> returns findings text
    const recordedCalls: Array<{ method: string; url: string; headers: Record<string, string>; body?: any }> = [];
    let pollStep = 0;

    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const method = (init?.method || 'GET').toUpperCase();
      const headers = Object.fromEntries(
        Object.entries((init?.headers || {}) as Record<string, string>)
      );
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : undefined;
      recordedCalls.push({ method, url: String(url), headers, body: parsedBody });

      if (method === 'POST' && String(url).endsWith('/v1beta/interactions')) {
        return new Response(JSON.stringify({ id: 'inter_flex_001', status: 'in_progress' }), { status: 200 });
      }
      if (method === 'GET' && String(url).endsWith('/v1beta/interactions/inter_flex_001')) {
        pollStep++;
        if (pollStep === 1) {
          return new Response(JSON.stringify({ id: 'inter_flex_001', status: 'in_progress' }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            id: 'inter_flex_001',
            status: 'completed',
            outputs: [{ type: 'text', text: '{"findings":["BOLD::Flex interaction succeeded."]}' }],
          }),
          { status: 200 }
        );
      }
      if (method === 'DELETE' && String(url).endsWith('/v1beta/interactions/inter_flex_001')) {
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected fetch ${method} ${url}`);
    }) as any;

    const flexStages: FlexProgressUpdate['stage'][] = [];
    const schemaInput = {
      type: 'OBJECT',
      properties: { findings: { type: 'ARRAY', items: { type: 'STRING' } } },
    };

    const flexText = await callInteractionsWithFlex({
      apiKey: paidKey,
      model: 'gemini-4-hydrogen',
      parts: [
        { text: 'Transcribe radiology audio' },
        { inlineData: { mimeType: 'audio/ogg', data: 'T2dnUw==' } },
      ],
      responseMimeType: 'application/json',
      responseSchema: schemaInput,
      pollIntervalMs: 5,
      onFlexProgress: (u) => flexStages.push(u.stage),
    });

    await new Promise((r) => setTimeout(r, 0));

    assert.equal(flexText, '{"findings":["BOLD::Flex interaction succeeded."]}');
    assert.ok(flexStages.includes('submitting'));
    assert.ok(flexStages.includes('polling'));
    assert.ok(flexStages.includes('completed'));

    const postCall = recordedCalls.find((c) => c.method === 'POST');
    assert.ok(postCall, 'Expected POST /v1beta/interactions');
    assert.equal(postCall!.url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
    const postHeaderKeysLower = Object.keys(postCall!.headers).map((k) => k.toLowerCase());
    assert.equal(postHeaderKeysLower.includes('api-revision'), false, 'Api-Revision header must NEVER be sent');
    assert.deepEqual(new Set(postHeaderKeysLower), new Set(['x-goog-api-key', 'content-type']));
    assert.equal(postCall!.headers['x-goog-api-key'], paidKey);
    assert.equal(postCall!.headers['Content-Type'], 'application/json');

    assert.equal(postCall!.body.service_tier, 'flex');
    assert.equal(postCall!.body.background, true);
    assert.equal('response_mime_type' in postCall!.body, false);
    assert.deepEqual(postCall!.body.response_format, {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: { findings: { type: 'array', items: { type: 'string' } } },
      },
    });

    const getCalls = recordedCalls.filter((c) => c.method === 'GET');
    assert.equal(getCalls.length, 2);
    assert.equal(getCalls[0].url, 'https://generativelanguage.googleapis.com/v1beta/interactions/inter_flex_001');
    assert.equal(getCalls[0].headers['x-goog-api-key'], paidKey);

    const deleteCalls = recordedCalls.filter((c) => c.method === 'DELETE');
    assert.equal(deleteCalls.length, 1);
    assert.equal(deleteCalls[0].url, 'https://generativelanguage.googleapis.com/v1beta/interactions/inter_flex_001');
    assert.equal(deleteCalls[0].headers['x-goog-api-key'], paidKey);

    // 2) Bypass Flex for gemini-robotics-er-2-preview (routes straight to Standard :generateContent)
    recordedCalls.length = 0;
    const roboticsStages: FlexProgressUpdate['stage'][] = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      recordedCalls.push({
        method: (init?.method || 'GET').toUpperCase(),
        url: String(url),
        headers: (init?.headers || {}) as Record<string, string>,
        body,
      });
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: '{"findings":["BOLD::Robotics standard ok."]}' }] } }],
        }),
        { status: 200 }
      );
    }) as any;

    const roboticsText = await callInteractionsWithFlex({
      apiKey: paidKey,
      model: 'gemini-robotics-er-2-preview',
      parts: [{ text: 'Transcribe' }],
      systemInstruction: ROBOTICS_SYSTEM_INSTRUCTION,
      responseMimeType: 'application/json',
      responseSchema: schemaInput,
      onFlexProgress: (u) => roboticsStages.push(u.stage),
    });
    assert.equal(roboticsText, '{"findings":["BOLD::Robotics standard ok."]}');
    assert.equal(recordedCalls.some((c) => c.url.includes('/interactions')), false);
    assert.equal(recordedCalls.length, 1);
    assert.ok(recordedCalls[0].url.includes('/models/gemini-robotics-er-2-preview:generateContent'));
    assert.equal(recordedCalls[0].body.generationConfig.temperature, 0);
    assert.ok(roboticsStages.includes('fallback_standard'));

    // 3) Bypass Flex for 'live_chunk' even when Paid Flex mode is ON
    recordedCalls.length = 0;
    const liveChunkRes = await callGenerateContentRawWithOptimalThinking({
      apiKey: paidKey,
      model: 'gemini-4-hydrogen',
      parts: [{ text: 'Live chunk' }],
      taskType: 'live_chunk',
    });
    assert.equal(liveChunkRes.text, '{"findings":["BOLD::Robotics standard ok."]}');
    assert.equal(recordedCalls.some((c) => c.url.includes('/interactions')), false);
    assert.ok(recordedCalls[0].url.includes('/models/gemini-4-hydrogen:generateContent'));

    // 4) Shed 503 on Flex -> falls back cleanly to Standard :generateContent
    recordedCalls.length = 0;
    const shedStages: FlexProgressUpdate['stage'][] = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      recordedCalls.push({
        method: (init?.method || 'GET').toUpperCase(),
        url: String(url),
        headers: (init?.headers || {}) as Record<string, string>,
      });
      if (String(url).includes('/v1beta/interactions')) {
        return new Response(JSON.stringify({ error: { message: '503 Flex capacity shed' } }), { status: 503 });
      }
      if (String(url).includes('/models/gemini-4-hydrogen:generateContent')) {
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"findings":["BOLD::Fallback standard after 503."]}' }] } }],
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as any;

    const shedResult = await callInteractionsWithFlex({
      apiKey: paidKey,
      model: 'gemini-4-hydrogen',
      parts: [{ text: 'Transcribe' }],
      onFlexProgress: (u) => shedStages.push(u.stage),
    });
    assert.equal(shedResult, '{"findings":["BOLD::Fallback standard after 503."]}');
    assert.ok(shedStages.includes('fallback_standard'));
    assert.ok(recordedCalls.some((c) => c.url.includes('/v1beta/interactions')));
    assert.ok(recordedCalls.some((c) => c.url.includes('/models/gemini-4-hydrogen:generateContent')));

    // With fallback toggle OFF, 503 does NOT fall back to standard
    setPaidFlexFallbackToStandardEnabled(false);
    recordedCalls.length = 0;
    await assert.rejects(
      () =>
        callInteractionsWithFlex({
          apiKey: paidKey,
          model: 'gemini-4-hydrogen',
          parts: [{ text: 'Transcribe' }],
        }),
      /503/
    );
    assert.equal(recordedCalls.some((c) => c.url.includes(':generateContent')), false);

    // 5) switchToInstantSignal abort during Flex polling -> cancels Flex best-effort DELETE & returns Standard Paid result
    setPaidFlexFallbackToStandardEnabled(false); // switchToInstantSignal must work regardless of shed auto-fallback
    recordedCalls.length = 0;
    const switchController = new AbortController();
    const switchStages: FlexProgressUpdate['stage'][] = [];

    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const method = (init?.method || 'GET').toUpperCase();
      recordedCalls.push({
        method,
        url: String(url),
        headers: (init?.headers || {}) as Record<string, string>,
      });
      if (method === 'POST' && String(url).endsWith('/v1beta/interactions')) {
        return new Response(JSON.stringify({ id: 'inter_switch_999', status: 'in_progress' }), { status: 200 });
      }
      if (method === 'DELETE' && String(url).endsWith('/v1beta/interactions/inter_switch_999')) {
        return new Response(null, { status: 204 });
      }
      if (method === 'POST' && String(url).includes('/models/gemini-4-hydrogen:generateContent')) {
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{"findings":["BOLD::Switched to instant ok."]}' }] } }],
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected fetch ${method} ${url}`);
    }) as any;

    const switchedResult = await callInteractionsWithFlex({
      apiKey: paidKey,
      model: 'gemini-4-hydrogen',
      parts: [{ text: 'Transcribe' }],
      pollIntervalMs: 5000,
      switchToInstantSignal: switchController.signal,
      onFlexProgress: (u) => {
        switchStages.push(u.stage);
        if (u.stage === 'polling') {
          switchController.abort();
        }
      },
    });
    await new Promise((r) => setTimeout(r, 0));

    assert.equal(switchedResult, '{"findings":["BOLD::Switched to instant ok."]}');
    assert.ok(switchStages.includes('fallback_standard'));
    assert.ok(recordedCalls.some((c) => c.method === 'DELETE' && c.url.endsWith('/inter_switch_999')));
    assert.ok(recordedCalls.some((c) => c.url.includes('/models/gemini-4-hydrogen:generateContent')));
  } finally {
    setApiKeyTierMode('free');
    setPaidFlexModeEnabled(true);
    setPaidFlexFallbackToStandardEnabled(true);
    setUserApiKeys([]);
    resetApiKeyHealthState();
    (globalThis as any).window = prevWindow;
    globalThis.fetch = prevFetch;
  }
});

test('Paid Async Batch (submit, poll, download, cancel): inline + >14.5MB JSONL upload, keyFingerprint-only persistence, and pinnedKeyFingerprint enforcement', async () => {
  const prevWindow = (globalThis as any).window;
  const prevFetch = globalThis.fetch;
  const mockEnv = createMockBrowserEnv();
  (globalThis as any).window = mockEnv.window;

  const keyA = 'AIzaSyBatchPinnedProjectKeyA01';
  const keyB = 'AIzaSyBatchOtherProjectKeyB02';
  const fpA = getApiKeyFingerprint(keyA);

  try {
    resetApiKeyHealthState();
    setApiKeyTierMode('paid');
    setUserApiKeys([keyA]);

    // 1) Inline batch submission with Robotics ER-2 Preview (checks temperature=0, systemInstruction, keyFingerprint-only persistence)
    const calls: Array<{ method: string; url: string; apiKey: string; headers: Record<string, string>; body?: any }> = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const headers = Object.fromEntries(
        Object.entries((init?.headers || {}) as Record<string, string>)
      );
      const apiKey = headers['x-goog-api-key'] || '';
      let body: any;
      if (typeof init?.body === 'string') {
        try {
          body = JSON.parse(init.body);
        } catch {
          body = init.body;
        }
      }
      const method = (init?.method || 'GET').toUpperCase();
      calls.push({ method, url: String(url), apiKey, headers, body });

      if (method === 'POST' && String(url).includes(':batchGenerateContent')) {
        return new Response(
          JSON.stringify({
            name: 'batches/batch_inline_001',
            metadata: { state: 'JOB_STATE_PENDING' },
            done: false,
          }),
          { status: 200 }
        );
      }
      if (method === 'GET' && String(url).endsWith('/v1beta/batches/batch_inline_001')) {
        return new Response(
          JSON.stringify({
            name: 'batches/batch_inline_001',
            metadata: {
              state: 'JOB_STATE_SUCCEEDED',
              batchStats: { requestCount: 2, successfulRequestCount: 2, failedRequestCount: 0 },
              output: { responsesFile: 'files/batch_results_001' },
            },
            done: true,
          }),
          { status: 200 }
        );
      }
      if (method === 'GET' && String(url).includes('/download/v1beta/files/batch_results_001:download')) {
        const jsonlOut = [
          JSON.stringify({
            key: 'case_1',
            response: { candidates: [{ content: { parts: [{ text: '{"findings":["BOLD::Case 1 normal."]}' }] } }] },
          }),
          JSON.stringify({
            key: 'case_2',
            response: { candidates: [{ content: { parts: [{ text: '{"findings":["BOLD::Case 2 infarct."]}' }] } }] },
          }),
        ].join('\n');
        return new Response(jsonlOut, { status: 200 });
      }
      if (method === 'POST' && String(url).endsWith('/v1beta/batches/batch_inline_001:cancel')) {
        return new Response(JSON.stringify({}), { status: 200 });
      }
      throw new Error(`Unexpected Batch fetch: ${method} ${url}`);
    }) as any;

    const inlineStatus = await submitGeminiBatchJob(
      [
        { id: 'case_1', name: 'Case 1', audioBlobs: [makeTinyOggBlob(48)] },
        { id: 'case_2', name: 'Case 2', audioBlobs: [makeTinyWavBlob(48)] },
      ],
      'gemini-robotics-er-2-preview',
      { displayName: 'Evening Inline Batch' }
    );

    assert.equal(inlineStatus.jobName, 'batches/batch_inline_001');
    assert.equal(inlineStatus.inputMode, 'inline');
    assert.equal(inlineStatus.keyFingerprint, fpA);
    assert.equal(inlineStatus.done, false);

    const submitCall = calls.find((c) => c.url.includes(':batchGenerateContent'));
    assert.ok(submitCall);
    assert.equal(submitCall!.apiKey, keyA);
    const req0 = submitCall!.body.batch.input_config.requests.requests[0].request;
    assert.equal(req0.generationConfig.temperature, 0);
    assert.equal(req0.systemInstruction.parts[0].text, ROBOTICS_SYSTEM_INSTRUCTION);

    // Persistence stores keyFingerprint ONLY (never raw API key!)
    const rawStored = mockEnv.localMap.get(PAID_BATCH_JOBS_STORAGE_KEY) || '';
    assert.ok(rawStored.includes(fpA));
    assert.equal(rawStored.includes(keyA), false, 'Raw API key must NEVER be persisted in localStorage');
    const storedMeta = getStoredPaidBatchJob('batches/batch_inline_001')!;
    assert.equal(storedMeta.keyFingerprint, fpA);
    assert.equal('apiKey' in storedMeta, false);

    // Even if an external dirty payload with apiKey exists, validateAndCleanStorage strips it
    mockEnv.localMap.set(
      PAID_BATCH_JOBS_STORAGE_KEY,
      JSON.stringify({
        'batches/dirty_1': { jobName: 'batches/dirty_1', keyFingerprint: fpA, apiKey: keyA, itemIds: [] },
      })
    );
    safeLocalStorage.validateAndCleanStorage();
    assert.equal((mockEnv.localMap.get(PAID_BATCH_JOBS_STORAGE_KEY) || '').includes(keyA), false);

    // Restore clean job entry & add keyB FIRST in user keys -> poll + download MUST still pin keyA!
    mockEnv.localMap.set(PAID_BATCH_JOBS_STORAGE_KEY, rawStored);
    setUserApiKeys([keyB, keyA]);
    calls.length = 0;

    const polled = await pollGeminiBatchJob('batches/batch_inline_001');
    assert.equal(polled.done, true);
    assert.equal(polled.state, 'JOB_STATE_SUCCEEDED');
    assert.equal(polled.results?.length, 2);
    assert.deepEqual(polled.results?.[0].findings, ['BOLD::Case 1 normal.']);
    assert.deepEqual(polled.results?.[1].findings, ['BOLD::Case 2 infarct.']);

    const directDownload = await downloadGeminiBatchResults('files/batch_results_001', {
      jobName: 'batches/batch_inline_001',
    });
    assert.equal(directDownload.length, 2);
    assert.ok(calls.length >= 3);
    for (const c of calls) {
      assert.equal(c.apiKey, keyA, `Expected pinned keyA on ${c.method} ${c.url}`);
    }

    // Cancel enforces pinned key and updates/removes stored job
    calls.length = 0;
    const cancelled = await cancelGeminiBatchJob('batches/batch_inline_001');
    assert.equal(cancelled.state, 'JOB_STATE_CANCELLED');
    assert.equal(cancelled.done, true);
    assert.equal(calls[0].apiKey, keyA);
    assert.equal(getStoredPaidBatchJob('batches/batch_inline_001')?.state, 'JOB_STATE_CANCELLED');

    // If pinned keyA is removed, poll & download fail fast without calling fetch
    setUserApiKeys([keyB]);
    calls.length = 0;
    await assert.rejects(
      () => pollGeminiBatchJob('batches/batch_inline_001'),
      /missing from Billing & API Keys|no longer saved in Billing & API Keys/
    );
    await assert.rejects(
      () => downloadGeminiBatchResults('files/batch_results_001', { jobName: 'batches/batch_inline_001' }),
      /missing from Billing & API Keys|no longer saved in Billing & API Keys/
    );
    assert.equal(calls.length, 0);

    await setUserApiKeys([keyA]);
    await cancelGeminiBatchJob('batches/batch_inline_001', { removeFromStorage: true });
    assert.equal(getStoredPaidBatchJob('batches/batch_inline_001'), null);
    removeStoredPaidBatchJob('batches/batch_inline_001');
    assert.deepEqual(getStoredPaidBatchJobs(), {});

    // 2) >14.5 MB Batch Payload triggers JSONL Files API upload + single pinned key
    setUserApiKeys([keyA]);
    const bigUploadCalls: Array<{ method: string; url: string; apiKey: string; headers: Record<string, string>; jsonlBody?: string; body?: any }> = [];
    let uploadSeq = 0;

    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const method = (init?.method || 'GET').toUpperCase();
      const headers = Object.fromEntries(
        Object.entries((init?.headers || {}) as Record<string, string>)
      );
      const apiKey = headers['x-goog-api-key'] || '';
      let jsonlBody: string | undefined;
      let body: any;
      if (init?.body instanceof Blob) {
        if (init.body.type === 'application/jsonl') {
          jsonlBody = await init.body.text();
        }
      } else if (typeof init?.body === 'string') {
        try {
          body = JSON.parse(init.body);
        } catch {
          body = init.body;
        }
      }
      bigUploadCalls.push({ method, url: String(url), apiKey, headers, jsonlBody, body });

      if (method === 'POST' && String(url).endsWith('/upload/v1beta/files')) {
        uploadSeq++;
        return new Response(null, {
          status: 200,
          headers: { 'x-goog-upload-url': `https://generativelanguage.googleapis.com/upload/session_${uploadSeq}` },
        });
      }
      if (method === 'POST' && String(url).includes('/upload/session_')) {
        return new Response(
          JSON.stringify({
            file: {
              name: 'files/batch_jsonl_input_999',
              uri: 'https://generativelanguage.googleapis.com/v1beta/files/batch_jsonl_input_999',
              mimeType: 'application/jsonl',
              state: 'ACTIVE',
            },
          }),
          { status: 200 }
        );
      }
      if (method === 'POST' && String(url).includes(':batchGenerateContent')) {
        return new Response(
          JSON.stringify({
            name: 'batches/batch_jsonl_999',
            metadata: { state: 'JOB_STATE_PENDING' },
            done: false,
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected large-batch fetch: ${method} ${url}`);
    }) as any;

    // Two 8 MB audio blobs -> each <= 14.5 MB inline, combined base64 JSON > 14.5 MB -> automatic JSONL file upload
    const eightMb = 8 * 1024 * 1024;
    const largeStatus = await submitGeminiBatchJob(
      [
        { id: 'big_1', name: 'Big 1', audioBlobs: [makeTinyOggBlob(eightMb)] },
        { id: 'big_2', name: 'Big 2', audioBlobs: [makeTinyOggBlob(eightMb)] },
      ],
      'gemini-4-hydrogen',
      { displayName: 'Large JSONL Batch' }
    );

    assert.equal(largeStatus.inputMode, 'file');
    assert.equal(largeStatus.jobName, 'batches/batch_jsonl_999');

    const jsonlStart = bigUploadCalls.find(
      (c) => c.url.endsWith('/upload/v1beta/files') && c.headers['X-Goog-Upload-Header-Content-Type'] === 'application/jsonl'
    );
    assert.ok(jsonlStart, 'Expected resumable start for application/jsonl upload');
    const jsonlFinalize = bigUploadCalls.find((c) => typeof c.jsonlBody === 'string');
    assert.ok(jsonlFinalize, 'Expected JSONL blob uploaded to resumable upload URL');
    const jsonlLines = jsonlFinalize!.jsonlBody!.trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(jsonlLines.length, 2);
    assert.equal(jsonlLines[0].key, 'big_1');
    assert.equal(jsonlLines[1].key, 'big_2');

    const batchSubmitBody = bigUploadCalls.find((c) => c.url.includes(':batchGenerateContent'))?.body;
    assert.equal(batchSubmitBody.batch.input_config.file_name, 'files/batch_jsonl_input_999');
    assert.equal('requests' in batchSubmitBody.batch.input_config, false);
    for (const c of bigUploadCalls) {
      assert.equal(c.apiKey, keyA);
    }
  } finally {
    setApiKeyTierMode('free');
    setUserApiKeys([]);
    resetApiKeyHealthState();
    (globalThis as any).window = prevWindow;
    globalThis.fetch = prevFetch;
  }
});

test('upiGatewayService + geminiService: enforces OpenRouter-only preset, inline audio <=14.5MB (ogg/wav) on 6/7 models, rejects Robotics & >14.5MB upfront, cleans legacy providers, and runs text/template/chat', async () => {
  const prevWindow = (globalThis as any).window;
  const prevFetch = globalThis.fetch;
  const mockEnv = createMockBrowserEnv();
  (globalThis as any).window = mockEnv.window;

  try {
    resetApiKeyHealthState();

    // 1) OpenRouter-only preset & exact 6/7 model coverage
    assert.deepEqual(Object.keys(UPI_GATEWAY_PRESETS), ['openrouter']);
    const presetIds = getUpiGatewayPresetList().map((p) => p.id);
    assert.deepEqual(presetIds, ['openrouter']);
    assert.equal(UPI_GATEWAY_PRESETS.openrouter.supportsBrowserAudio, true);
    assert.equal(UPI_GATEWAY_PRESETS.openrouter.displayName, 'OpenRouter (UPI)');
    assert.equal(UPI_GATEWAY_MAX_INLINE_BYTES, Math.floor(14.5 * 1024 * 1024));

    const openRouterConfig = {
      providerId: 'openrouter' as const,
      baseUrl: 'https://openrouter.ai/api/v1',
      apiKey: 'sk-or-123456',
    };
    assert.equal(getUpiGatewaySupportedModels(openRouterConfig).length, 6);
    assert.equal(isUpiGatewayModelSupported('gemini-robotics-er-2-preview', openRouterConfig), false);
    assert.equal(isUpiGatewayModelSupported('gemini-4-hydrogen', openRouterConfig), true);
    assert.equal(isUpiGatewayModelSupported('gemini-3.8-flash', openRouterConfig), true);

    // Storage cleanup strips removed legacy providers while preserving valid openrouter config
    mockEnv.localMap.set(
      UPI_GATEWAY_CONFIG_KEY,
      JSON.stringify({ providerId: 'aicredits', baseUrl: 'https://api.aicredits.in/v1', apiKey: 'sk-legacy' })
    );
    safeLocalStorage.validateAndCleanStorage();
    assert.equal(mockEnv.localMap.has(UPI_GATEWAY_CONFIG_KEY), false);

    assert.equal(deriveAudioFormat('audio/ogg; codecs=opus'), 'ogg');
    assert.equal(deriveAudioFormat('audio/wav'), 'wav');

    // 2) OpenRouter: ogg & wav inline audio <=14.5MB converted to input_audio on /chat/completions for 4-hydrogen & 3.8-flash; robotics & >14.5MB rejected upfront
    setApiKeyTierMode('upi_gateway');
    saveUpiGatewayConfig({
      providerId: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      apiKey: 'sk-or-test-key-123456',
    });
    safeLocalStorage.validateAndCleanStorage();
    assert.equal(getUpiGatewayConfig().providerId, 'openrouter');

    const openRouterCalls: Array<{ method: string; url: string; body?: any; auth: string }> = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const method = (init?.method || 'GET').toUpperCase();
      const headers = (init?.headers || {}) as Record<string, string>;
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      openRouterCalls.push({ method, url: String(url), body, auth: headers.Authorization || '' });

      if (method === 'GET' && String(url).endsWith('/models')) {
        const rows = [
          'google/gemini-4-hydrogen',
          'google/gemini-3.8-flash',
          'google/gemini-3.6-flash',
          'google/gemini-3-flash-preview',
          'google/gemini-3.5-flash',
          'google/gemini-3.5-flash-lite',
        ].map((id) => ({ id }));
        return new Response(JSON.stringify({ data: rows }), { status: 200 });
      }
      if (method === 'POST' && String(url).endsWith('/chat/completions')) {
        const msgText = JSON.stringify(body?.messages || '');
        const hasAudio = msgText.includes('input_audio');
        const reply = hasAudio
          ? JSON.stringify({ findings: ['BOLD::OpenRouter audio ok.'] })
          : msgText.includes('findings') || msgText.includes('template') || msgText.includes('Clinical')
          ? JSON.stringify({ findings: ['BOLD::OpenRouter text report ok.', 'IMPRESSION:###Normal text note.'] })
          : 'Follow-up chat answer from OpenRouter.';
        return new Response(
          JSON.stringify({ choices: [{ message: { content: reply } }] }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected OpenRouter fetch ${method} ${url}`);
    }) as any;

    const conn = await testUpiGatewayConnection();
    assert.equal(conn.ok, true);
    assert.equal(conn.audioSupported, true);
    assert.equal(conn.matchedAppModels.length, 6);
    assert.match(conn.message, /6\/7 models ready/i);
    assert.equal(/aicredits|airouter|velona/i.test(conn.message), false);

    openRouterCalls.length = 0;
    const oggOut = await processAudio(makeTinyOggBlob(128), 'gemini-4-hydrogen');
    assert.deepEqual(Array.from(oggOut), ['BOLD::OpenRouter audio ok.']);
    const wavOut = await processAudio(makeTinyWavBlob(128), 'gemini-3.8-flash');
    assert.deepEqual(Array.from(wavOut), ['BOLD::OpenRouter audio ok.']);

    assert.equal(openRouterCalls.length, 2);
    assert.equal(openRouterCalls[0].url, 'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(openRouterCalls[0].auth, 'Bearer sk-or-test-key-123456');
    assert.equal(openRouterCalls[0].body.model, 'google/gemini-4-hydrogen');
    const userParts0 = openRouterCalls[0].body.messages.find((m: any) => m.role === 'user').content;
    assert.equal(userParts0.some((p: any) => p.type === 'input_audio' && p.input_audio?.format === 'ogg'), true);

    assert.equal(openRouterCalls[1].url, 'https://openrouter.ai/api/v1/chat/completions');
    assert.equal(openRouterCalls[1].body.model, 'google/gemini-3.8-flash');
    const userParts1 = openRouterCalls[1].body.messages.find((m: any) => m.role === 'user').content;
    assert.equal(userParts1.some((p: any) => p.type === 'input_audio' && p.input_audio?.format === 'wav'), true);

    // Direct helper builds input_audio cleanly and enforces 14.5MB inline cap
    const builtMsgs = buildGatewayMessagesFromParts([
      { text: 'Prompt' },
      { inlineData: { mimeType: 'audio/ogg; codecs=opus', data: 'T2dnUw==' } },
    ], undefined);
    const builtAudioPart = (builtMsgs[0].content as any[]).find((p) => p.type === 'input_audio');
    assert.deepEqual(builtAudioPart, { type: 'input_audio', input_audio: { data: 'T2dnUw==', format: 'ogg' } });

    const overCheck = canUpiGatewayHandleInputs({
      hasAudio: true,
      audioSizeBytes: UPI_GATEWAY_MAX_INLINE_BYTES + 1,
      audioMimeTypes: ['audio/ogg'],
      model: 'gemini-4-hydrogen',
    });
    assert.equal(overCheck.supported, false);
    assert.match(overCheck.reason || '', /14\.5 MB/i);

    // Reject robotics & >14.5MB audio upfront on OpenRouter with ZERO fetch calls
    openRouterCalls.length = 0;
    await assert.rejects(
      () => processAudio(makeTinyOggBlob(128), 'gemini-robotics-er-2-preview'),
      (err: any) => err instanceof UpiGatewayError && /Robotics/i.test(err.plainEnglishMessage)
    );
    const oversizedBlob = makeTinyOggBlob(UPI_GATEWAY_MAX_INLINE_BYTES + 1024);
    await assert.rejects(
      () => processAudio(oversizedBlob, 'gemini-4-hydrogen'),
      (err: any) => err instanceof UpiGatewayError && /14\.5 MB/i.test(err.plainEnglishMessage)
    );
    const liveRoboticsBlocked = await processLiveAudioChunk(makeTinyOggBlob(64), 'gemini-robotics-er-2-preview');
    assert.ok(liveRoboticsBlocked.error && /Robotics/i.test(liveRoboticsBlocked.error));
    assert.equal(openRouterCalls.length, 0);

    // Text / Template / Chat calls succeed cleanly on OpenRouter /chat/completions
    const textMeta = await generateContentWithJsonFallbackMeta('gemini-4-hydrogen', [
      { text: 'Format clinical note: Normal brain.' },
    ]);
    assert.equal(textMeta.winningModel, 'gemini-4-hydrogen');
    assert.ok(textMeta.text.includes('OpenRouter text report ok'));

    const merged = await mergeDictatedFindingsWithTemplate(
      ['BOLD::Small hepatic cyst.'],
      { name: 'USG Abdomen', lines: ['USG ABDOMEN', 'Liver normal.', 'IMPRESSION:###Normal.'] },
      'gemini-3.8-flash'
    );
    assert.ok(merged.length >= 1);

    const chatRes = await sendChatMessageWithFailover(null, 'Summarize key finding.', 'gemini-4-hydrogen');
    assert.equal(chatRes.text, 'Follow-up chat answer from OpenRouter.');
    assert.equal(chatRes.activeModel, 'gemini-4-hydrogen');

    assert.equal(openRouterCalls.length, 3);
    for (const call of openRouterCalls) {
      assert.equal(call.url, 'https://openrouter.ai/api/v1/chat/completions');
      assert.equal(call.body.max_tokens, 4096);
    }
  } finally {
    clearUpiGatewayConfig();
    setApiKeyTierMode('free');
    setUserApiKeys([]);
    resetApiKeyHealthState();
    (globalThis as any).window = prevWindow;
    globalThis.fetch = prevFetch;
  }
});

test('canonical ROUTING_POLICY_LABELS interpolation in strict selected_only errors (zero stale Routing/Auto labels)', async () => {
  const prevWindow = (globalThis as any).window;
  const mockEnv = createMockBrowserEnv();
  (globalThis as any).window = mockEnv.window;

  try {
    resetApiKeyHealthState();
    setApiKeyTierMode('free');
    lockBuiltinKeys();
    setUserApiKeys(['AIzaSyCanonicalRoutingCheck01']);
    setModelFallbackPolicy('selected_only');

    await assert.rejects(
      () =>
        executeWithFreeTierModelFallbackMeta('gemini-4-hydrogen', async () => {
          const err: any = new Error('model overloaded');
          err.status = 503;
          throw err;
        }),
      (err: any) => {
        const msg = String(err?.message || '');
        assert.ok(msg.includes(ROUTING_POLICY_FIELD_LABEL));
        assert.ok(msg.includes(ROUTING_POLICY_LABELS.selected_only.optionLabel));
        assert.ok(msg.includes(ROUTING_POLICY_LABELS.top_and_medium.optionLabel));
        assert.equal(/Backup Model Routing|Auto \(Top \+ Backup\)/i.test(msg), false);
        return true;
      }
    );
  } finally {
    setModelFallbackPolicy('top_and_medium');
    setUserApiKeys([]);
    resetApiKeyHealthState();
    (globalThis as any).window = prevWindow;
  }
});

test('stealth PBKDF2 vault verification: matches Node pbkdf2Sync, blocks wrong/spoofed unlocks, decrypts 9 keys neutrally, and cleans on lock', () => {
  const prevWindow = (globalThis as any).window;
  const mockEnv = createMockBrowserEnv();
  (globalThis as any).window = mockEnv.window;

  try {
    lockBuiltinKeys();

    // 1) Pure-TS 2048-round PBKDF2-HMAC-SHA256 matches Node crypto.pbkdf2Sync byte-for-byte
    const expectedPbkdf2 = crypto.pbkdf2Sync('1198', 'raddoc_vault_kdf_v2_2026', 2048, 32, 'sha256');
    const derived = deriveKeyBytes('1198', 'raddoc_vault_kdf_v2_2026', 2048);
    assert.deepEqual(Buffer.from(derived), expectedPbkdf2);

    // 2) Wrong code stays locked with neutral error
    const badAttempt = unlockBuiltinKeys('9999');
    assert.equal(badAttempt.success, false);
    assert.equal(badAttempt.message, 'Invalid access code.');
    assert.equal(isBuiltinKeysUnlocked(), false);
    assert.deepEqual(getDefaultApiKeys(), []);

    // 3) Spoofed unlocked flag without valid vault token stays locked
    mockEnv.localMap.set(SECRET_BUILTIN_KEYS_UNLOCKED_KEY, 'true');
    mockEnv.localMap.set(BUILTIN_VAULT_STORAGE_KEY, JSON.stringify({ v: 2, token: 'AAAA' }));
    assert.equal(isBuiltinKeysUnlocked(), false);
    assert.equal(getPrimaryDefaultApiKey(), '');
    assert.deepEqual(getDefaultApiKeys(), []);
    safeLocalStorage.validateAndCleanStorage();
    assert.equal(mockEnv.localMap.has(BUILTIN_VAULT_STORAGE_KEY), false);

    // 4) Valid code unlocks cleanly with neutral message (no count/secret/pool leak) and decrypts all 9 vault keys
    const okAttempt = unlockBuiltinKeys('1198');
    assert.equal(okAttempt.success, true);
    assert.equal(okAttempt.message, 'Access activated.');
    assert.equal(/\b9\b|built-in|secret|pool/i.test(okAttempt.message), false);
    assert.equal(isBuiltinKeysUnlocked(), true);
    const primaryKey = getPrimaryDefaultApiKey();
    assert.ok(primaryKey.length >= 30 && /^(?:AIzaSy|AQ\.)/.test(primaryKey) && !/\s/.test(primaryKey));
    assert.equal(getSecondaryDefaultApiKeys().length, 8);
    const allKeys = getDefaultApiKeys();
    assert.equal(allKeys.length, 9);
    for (const k of allKeys) {
      assert.ok(k.length >= 30 && /^(?:AIzaSy|AQ\.)/.test(k) && !/\s/.test(k));
    }

    // Valid vault survives validateAndCleanStorage
    safeLocalStorage.validateAndCleanStorage();
    assert.equal(isBuiltinKeysUnlocked(), true);

    // 5) Locking clears vault token and disables default keys
    lockBuiltinKeys();
    assert.equal(isBuiltinKeysUnlocked(), false);
    assert.equal(mockEnv.localMap.has(BUILTIN_VAULT_STORAGE_KEY), false);
    assert.deepEqual(getDefaultApiKeys(), []);
  } finally {
    lockBuiltinKeys();
    resetApiKeyHealthState();
    (globalThis as any).window = prevWindow;
  }
});

test('Robotics prompt grounding removes "also noted" priming and bans unasked sentences', () => {
  assert.equal(/also noted/i.test(ROBOTICS_SYSTEM_INSTRUCTION), false);
  assert.equal(/there also|also there/i.test(ROBOTICS_SYSTEM_INSTRUCTION), false);
  assert.match(ROBOTICS_SYSTEM_INSTRUCTION, /ZERO UNASKED SENTENCES OR FILLER WORDS/i);
  assert.match(ROBOTICS_SYSTEM_INSTRUCTION, /NEVER insert additive filler words like "also"/i);
  assert.match(DEFAULT_GEMINI_PROMPT, /Strict Spoken Grounding \(Zero Extra Words\)/i);
});

test('Gemini 4 Live Hybrid service: setup payload, tool parser, findings merger, REST resolution, and fallback chain', () => {
  assert.equal(GEMINI_4_LIVE_MODEL_ID, 'gemini-4-live');
  assert.equal(getModelDisplayLabel('gemini-4-live'), 'Gemini 4 Live');
  assert.equal(resolveApiTargetModel('gemini-4-live'), DEFAULT_SELECTED_MODEL);
  assert.equal(supportsFlexServiceTier('gemini-4-live'), false);
  assert.equal(supportsBatchServiceTier('gemini-4-live'), false);
  assert.equal(isUpiGatewayModelSupported('gemini-4-live'), false);
  const upiReason = getUpiGatewayUnsupportedModelReason('gemini-4-live');
  assert.ok(upiReason && /WebSocket API/i.test(upiReason));

  const liveChain = getLiveModelFallbackChain('gemini-4-live', 'top_and_medium');
  assert.equal(liveChain[0], 'gemini-4-live');
  assert.equal(liveChain[1], 'gemini-4-hydrogen');
  assert.equal(liveChain[2], 'gemini-3.8-flash');

  // PCM int16 base64 round-trip
  const pcm = new Int16Array([0, 1200, -1200, 32767, -32768]);
  const b64 = int16ToBase64Pcm(pcm);
  const decoded = Buffer.from(b64, 'base64');
  assert.equal(decoded.length, pcm.byteLength);
  assert.equal(decoded.readInt16LE(2), 1200);
  assert.equal(decoded.readInt16LE(4), -1200);

  // Setup payload obeys Gemini 4 Live constraints (AUDIO modality, MINIMAL thinking, manual VAD, BLOCKING tool)
  const setup = buildGemini4LiveSetupPayload({
    customPrompt: 'Check partial empty sella and suprasellar cistern.',
    resumptionHandle: 'resume_tok_123',
  });
  assert.equal(setup.model, 'models/gemini-4-live');
  assert.deepEqual(setup.generationConfig.responseModalities, ['AUDIO']);
  assert.deepEqual(setup.generationConfig.thinkingConfig, { thinkingLevel: 'MINIMAL' });
  assert.deepEqual(setup.realtimeInputConfig, { automaticActivityDetection: { disabled: true } });
  assert.deepEqual(setup.contextWindowCompression, { slidingWindow: {} });
  assert.deepEqual(setup.sessionResumption, { handle: 'resume_tok_123' });
  assert.equal(setup.tools[0].functionDeclarations[0].name, 'emit_radiology_findings');
  assert.equal(setup.tools[0].functionDeclarations[0].behavior, 'BLOCKING');
  assert.ok(Array.isArray(setup.inputAudioTranscription.customVocabulary));
  assert.ok(setup.inputAudioTranscription.customVocabulary.includes('partial empty sella'));

  // Parse server tool call + transcripts
  const parsed = parseGemini4LiveServerMessage(
    JSON.stringify({
      serverContent: {
        inputTranscription: { text: 'Partial empty sella noted.' },
        turnComplete: true,
      },
      toolCall: {
        functionCalls: [
          {
            id: 'call_1',
            name: 'emit_radiology_findings',
            args: {
              action: 'append',
              findings: ['BOLD::Partial empty sella is noted.'],
            },
          },
        ],
      },
    })
  );
  assert.equal(parsed.toolCalls.length, 1);
  assert.equal(parsed.toolCalls[0].action, 'append');
  assert.deepEqual(parsed.toolCalls[0].findings, ['BOLD::Partial empty sella is noted.']);
  assert.equal(parsed.turnComplete, true);

  // Merge findings (deduplicate tail on append, overwrite on replace_all)
  const appended = mergeGemini4LiveTurnFindings(
    ['*Clinical Profile: Headache.*', 'BOLD::Partial empty sella is noted.'],
    'append',
    ['BOLD::Partial empty sella is noted.', 'BOLD::No acute infarct seen.']
  );
  assert.deepEqual(appended, [
    '*Clinical Profile: Headache.*',
    'BOLD::Partial empty sella is noted.',
    'BOLD::No acute infarct seen.',
  ]);
  const replaced = mergeGemini4LiveTurnFindings(appended, 'replace_all', ['BOLD::Normal brain parenchyma.']);
  assert.deepEqual(replaced, ['BOLD::Normal brain parenchyma.']);
});

test('normalizeRozoCoinbasePaymentUrl converts wallet.coinbase.com QR links to hosted payments.coinbase.com URLs', () => {
  // Exact user QR payload (with stray whitespace around params)
  const qrInput =
    'https://wallet.coinbase.com/base-pay?paymentSessionId=paymentSession_59f83e3a-576b-4a53-95bb-58b55320c558&baseURL=https%3A%2F%2Fapi.cdp.coinbase.com%2f Platform Amount=10.50& asset=usdt';
  const res = normalizeRozoCoinbasePaymentUrl(qrInput);
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.convertedFromQr, true);
    assert.equal(res.sessionId, 'paymentSession_59f83e3a-576b-4a53-95bb-58b55320c558');
    assert.equal(
      res.url,
      'https://payments.coinbase.com/payment-sessions/paymentSession_59f83e3a-576b-4a53-95bb-58b55320c558'
    );
  }

  // Already-hosted URL passes through without marking convertedFromQr
  const hosted = normalizeRozoCoinbasePaymentUrl(
    'https://payments.coinbase.com/payment-sessions/paymentSession_abc123-xyz'
  );
  assert.equal(hosted.ok, true);
  if (hosted.ok) {
    assert.equal(hosted.convertedFromQr, false);
    assert.equal(hosted.url, 'https://payments.coinbase.com/payment-sessions/paymentSession_abc123-xyz');
  }

  // Bare paymentSession ID works
  const bare = normalizeRozoCoinbasePaymentUrl('paymentSession_abc123');
  assert.equal(bare.ok, true);
  if (bare.ok) {
    assert.equal(bare.convertedFromQr, true);
    assert.equal(bare.url, 'https://payments.coinbase.com/payment-sessions/paymentSession_abc123');
  }

  // Unrelated input fails clearly
  const bad = normalizeRozoCoinbasePaymentUrl('https://openrouter.ai/credits');
  assert.equal(bad.ok, false);
});
