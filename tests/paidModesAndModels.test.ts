import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  AVAILABLE_MODELS,
  DEFAULT_SELECTED_MODEL,
  LIVE_DICTATION_MODELS,
  ROBOTICS_SYSTEM_INSTRUCTION,
  getEstimatedCostPer2MinInr,
  supportsBatchServiceTier,
  supportsFlexServiceTier,
} from '../constants';
import { safeLocalStorage } from '../services/storageService';
import {
  PAID_BATCH_JOBS_STORAGE_KEY,
  executeWithApiKeyFailover,
  getApiKeyFingerprint,
  getApiKeyTierMode,
  getCandidateKeysForOperation,
  getDefaultApiKeys,
  getRandomAIClient,
  getRawCandidateKeyPools,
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
  continueAudioDictation,
  downloadGeminiBatchResults,
  generateContentWithJsonFallbackMeta,
  mergeDictatedFindingsWithTemplate,
  modifyFindingWithAudio,
  modifyReportWithAudio,
  pollGeminiBatchJob,
  processAudio,
  processLiveAudioChunk,
  resolveApiTargetModel,
  sendChatMessageWithFailover,
  submitGeminiBatchJob,
  transcribeAudioForPrompt,
} from '../services/geminiService';
import {
  UPI_GATEWAY_MAX_INLINE_BYTES,
  UPI_GATEWAY_PRESETS,
  UpiGatewayError,
  buildGatewayMessagesFromParts,
  canUpiGatewayHandleInputs,
  clearUpiGatewayConfig,
  deriveAudioFormat,
  getUpiGatewayPresetList,
  getUpiGatewaySupportedModels,
  isUpiGatewayModelSupported,
  saveUpiGatewayConfig,
  testUpiGatewayConnection,
} from '../services/upiGatewayService';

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
  assert.equal(AVAILABLE_MODELS.length, 7);
  assert.equal(LIVE_DICTATION_MODELS.length, 7);
  assert.deepEqual(
    AVAILABLE_MODELS.map((m) => m.value),
    [...EXPECTED_SEVEN_MODELS]
  );
  assert.deepEqual(
    LIVE_DICTATION_MODELS.map((m) => m.value),
    [...EXPECTED_SEVEN_MODELS]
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
    } else {
      assert.equal(flexCost.supportsRequestedTier, true);
      assert.ok(
        Math.abs(flexCost.usdPer2Min - stdCost.usdPer2Min * 0.5) < 0.0001,
        `Expected 50% flex discount for ${m}`
      );
      assert.equal(upiCost.supportsRequestedTier, true);
    }
  }
});

test('zero-exclusion filesystem check: no 3.1-pro (outside resolveApiTargetModel), carbon/argon/neon, cloudProxy, firestore billing, razorpay SDK, or functions/', () => {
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
    // No Razorpay SDK / Cloud Wallet integration (only non-code prose explaining external gateway checkout like "Razorpay UPI" may appear)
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
          idx + 1 >= 235 && idx + 1 <= 260,
          `3.1-pro in services/geminiService.ts must only be inside resolveApiTargetModel migration (got line ${idx + 1})`
        );
      }
    });
  }
});

test('strict Paid Mode key pool isolation: excludes all 9 built-in keys and uses custom Paid keys only', async () => {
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

    // Even with 9 built-in keys unlocked, Paid Mode exposes 0 candidate keys when no custom Paid key exists
    const emptyPools = getRawCandidateKeyPools('gemini-4-hydrogen');
    assert.deepEqual(emptyPools, { customKeys: [], builtinKeys: [] });
    assert.equal(getTotalActiveApiKeyCount(), 0);

    const emptyCandidates = getCandidateKeysForOperation('gemini-4-hydrogen');
    assert.deepEqual(emptyCandidates.candidateKeys, []);
    assert.equal(emptyCandidates.totalActiveKeys, 0);
    assert.equal(emptyCandidates.hasBuiltinBackup, false);
    assert.throws(() => getRandomAIClient(), /Paid Mode is active, but no Paid Gemini API key/);

    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls++;
      throw new Error('fetch must not be called when Paid Mode has 0 custom keys');
    }) as any;

    await assert.rejects(
      () => processAudio(makeTinyOggBlob(), 'gemini-4-hydrogen'),
      /Paid Mode is active, but no Paid Gemini API key/
    );
    await assert.rejects(
      () => executeWithApiKeyFailover(async () => 'never', { selectedModel: 'gemini-4-hydrogen' }),
      /Paid Mode is active, but no Paid Gemini API key/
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
    await assert.rejects(() => pollGeminiBatchJob('batches/batch_inline_001'), /no longer saved in 'API Keys'/);
    await assert.rejects(
      () => downloadGeminiBatchResults('files/batch_results_001', { jobName: 'batches/batch_inline_001' }),
      /no longer saved in 'API Keys'/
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

test('upiGatewayService + geminiService: excludes velona, routes openrouter inline audio <=14.5MB (ogg/wav) as input_audio on 4-hydrogen/3.8-flash (rejects robotics), and rejects browser audio on aicredits (6/7) & airouter (5/7) while running text/template/chat', async () => {
  const prevWindow = (globalThis as any).window;
  const prevFetch = globalThis.fetch;
  const mockEnv = createMockBrowserEnv();
  (globalThis as any).window = mockEnv.window;

  try {
    resetApiKeyHealthState();

    // 1) Preset exclusions & exact model coverage
    assert.equal('velona' in UPI_GATEWAY_PRESETS, false);
    const presetIds = getUpiGatewayPresetList().map((p) => p.id);
    assert.deepEqual(presetIds, ['openrouter', 'aicredits', 'airouter', 'custom_openai']);
    for (const p of getUpiGatewayPresetList()) {
      assert.equal(p.id.includes('velona'), false);
      assert.equal(p.baseUrl.includes('velona'), false);
    }
    assert.equal(UPI_GATEWAY_MAX_INLINE_BYTES, Math.floor(14.5 * 1024 * 1024));

    assert.equal(UPI_GATEWAY_PRESETS.openrouter.supportsBrowserAudio, true);
    assert.equal(UPI_GATEWAY_PRESETS.aicredits.supportsBrowserAudio, false);
    assert.equal(UPI_GATEWAY_PRESETS.airouter.supportsBrowserAudio, false);

    assert.equal(getUpiGatewaySupportedModels({ providerId: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'sk-or-123456' }).length, 6);
    assert.equal(getUpiGatewaySupportedModels({ providerId: 'aicredits', baseUrl: 'https://api.aicredits.in/v1', apiKey: 'sk-ac-123456' }).length, 6);
    assert.equal(getUpiGatewaySupportedModels({ providerId: 'airouter', baseUrl: 'https://api.airouter.in/v1', apiKey: 'sk-ar-123456' }).length, 5);
    assert.equal(isUpiGatewayModelSupported('gemini-robotics-er-2-preview', { providerId: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', apiKey: 'sk-or-123456' }), false);
    assert.equal(isUpiGatewayModelSupported('gemini-3-flash-preview', { providerId: 'airouter', baseUrl: 'https://api.airouter.in/v1', apiKey: 'sk-ar-123456' }), false);
    assert.equal(isUpiGatewayModelSupported('gemini-3-flash-preview', { providerId: 'aicredits', baseUrl: 'https://api.aicredits.in/v1', apiKey: 'sk-ac-123456' }), true);

    assert.equal(deriveAudioFormat('audio/ogg; codecs=opus'), 'ogg');
    assert.equal(deriveAudioFormat('audio/wav'), 'wav');

    // 2) OpenRouter: ogg & wav inline audio <=14.5MB converted to input_audio on /chat/completions for 4-hydrogen & 3.8-flash; robotics & >14.5MB rejected upfront
    setApiKeyTierMode('upi_gateway');
    saveUpiGatewayConfig({
      providerId: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      apiKey: 'sk-or-test-key-123456',
    });

    const openRouterCalls: Array<{ url: string; body: any; auth: string }> = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const headers = (init?.headers || {}) as Record<string, string>;
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      openRouterCalls.push({ url: String(url), body, auth: headers.Authorization || '' });
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify({ findings: ['BOLD::OpenRouter audio ok.'] }) } }],
        }),
        { status: 200 }
      );
    }) as any;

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
    assert.equal(openRouterCalls.length, 0);

    // 3) aicredits (6/7) & airouter (5/7): reject browser audio upfront cleanly with UpiGatewayError while succeeding on text/template/chat calls
    for (const provider of [
      { id: 'aicredits' as const, baseUrl: 'https://api.aicredits.in/v1', expectedModels: 6 },
      { id: 'airouter' as const, baseUrl: 'https://api.airouter.in/v1', expectedModels: 5 },
    ]) {
      saveUpiGatewayConfig({
        providerId: provider.id,
        baseUrl: provider.baseUrl,
        apiKey: `sk-${provider.id}-test-9999`,
      });

      const gwCalls: Array<{ method: string; url: string; body?: any }> = [];
      globalThis.fetch = (async (url: string, init?: RequestInit) => {
        const method = (init?.method || 'GET').toUpperCase();
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        gwCalls.push({ method, url: String(url), body });

        if (method === 'GET' && String(url).endsWith('/models')) {
          const allGoogleRows = [
            'google/gemini-4-hydrogen',
            'google/gemini-3.8-flash',
            'google/gemini-3.6-flash',
            ...(provider.id === 'aicredits' ? ['google/gemini-3-flash-preview'] : []),
            'google/gemini-3.5-flash',
            'google/gemini-3.5-flash-lite',
          ].map((id) => ({ id }));
          return new Response(JSON.stringify({ data: allGoogleRows }), { status: 200 });
        }
        if (method === 'POST' && String(url).endsWith('/chat/completions')) {
          const msgText = JSON.stringify(body?.messages || '');
          const reply = msgText.includes('findings') || msgText.includes('template') || msgText.includes('Clinical')
            ? JSON.stringify({ findings: ['BOLD::Gateway text report ok.', 'IMPRESSION:###Normal text note.'] })
            : 'Follow-up chat answer from gateway.';
          return new Response(
            JSON.stringify({ choices: [{ message: { content: reply } }] }),
            { status: 200 }
          );
        }
        throw new Error(`Unexpected ${provider.id} fetch ${method} ${url}`);
      }) as any;

      const conn = await testUpiGatewayConnection();
      assert.equal(conn.ok, true);
      assert.equal(conn.audioSupported, false);
      assert.equal(conn.matchedAppModels.length, provider.expectedModels);

      // Zero fetch calls for every audio entrypoint
      gwCalls.length = 0;
      await assert.rejects(
        () => processAudio(makeTinyOggBlob(64), 'gemini-4-hydrogen'),
        (err: any) => err instanceof UpiGatewayError && err.isNonRetryable === true
      );
      await assert.rejects(
        () => continueAudioDictation('Prior line.', makeTinyOggBlob(64), undefined, 'gemini-4-hydrogen'),
        (err: any) => err instanceof UpiGatewayError && err.isNonRetryable === true
      );
      await assert.rejects(
        () => modifyFindingWithAudio('Prior finding.', makeTinyOggBlob(64), undefined, 'gemini-4-hydrogen'),
        (err: any) => err instanceof UpiGatewayError && err.isNonRetryable === true
      );
      await assert.rejects(
        () => modifyReportWithAudio(['Prior finding.'], makeTinyOggBlob(64), 'gemini-4-hydrogen'),
        (err: any) => err instanceof UpiGatewayError && err.isNonRetryable === true
      );
      await assert.rejects(
        () => transcribeAudioForPrompt(makeTinyOggBlob(64), 'gemini-4-hydrogen'),
        (err: any) => err instanceof UpiGatewayError && err.isNonRetryable === true
      );
      await assert.rejects(
        () => sendChatMessageWithFailover(null, makeTinyOggBlob(64), 'gemini-4-hydrogen'),
        (err: any) => err instanceof UpiGatewayError && err.isNonRetryable === true
      );
      const liveBlocked = await processLiveAudioChunk(makeTinyOggBlob(64), 'gemini-4-hydrogen');
      assert.ok(liveBlocked.error && liveBlocked.error.length > 0);
      assert.equal(gwCalls.length, 0, `${provider.id} must reject all browser audio calls with 0 network requests`);

      // Text / Template / Chat calls succeed cleanly on /chat/completions
      const textMeta = await generateContentWithJsonFallbackMeta('gemini-4-hydrogen', [
        { text: 'Format clinical note: Normal brain.' },
      ]);
      assert.equal(textMeta.winningModel, 'gemini-4-hydrogen');
      assert.ok(textMeta.text.includes('Gateway text report ok'));

      const merged = await mergeDictatedFindingsWithTemplate(
        ['BOLD::Small hepatic cyst.'],
        { name: 'USG Abdomen', lines: ['USG ABDOMEN', 'Liver normal.', 'IMPRESSION:###Normal.'] },
        'gemini-3.8-flash'
      );
      assert.ok(merged.length >= 1);

      const chatRes = await sendChatMessageWithFailover(null, 'Summarize key finding.', 'gemini-4-hydrogen');
      assert.equal(chatRes.text, 'Follow-up chat answer from gateway.');
      assert.equal(chatRes.activeModel, 'gemini-4-hydrogen');

      assert.equal(gwCalls.length, 3);
      for (const call of gwCalls) {
        assert.equal(call.url, `${provider.baseUrl}/chat/completions`);
        assert.equal(call.body.max_tokens, 4096);
      }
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
