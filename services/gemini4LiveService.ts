import {
  RADIOLOGY_CUSTOM_VOCABULARY,
  ROBOTICS_SYSTEM_INSTRUCTION,
} from '../constants';
import {
  getCandidateKeysForOperation,
  markApiKeyDispatched,
  recordApiKeyFailure,
} from './apiKeyService';
import {
  CustomDocxInput,
  resolveCustomInstructionsAndTemplate,
} from './geminiService';

export const GEMINI_4_LIVE_MODEL_ID = 'gemini-4-live';
export const GEMINI_4_LIVE_WS_ENDPOINT =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

// Keep individual WebSocket audio turns <= 20s so Free Tier TPM/session bursts stay healthy.
export const GEMINI_4_LIVE_MAX_TURN_SEC = 20.0;
export const GEMINI_4_LIVE_MIN_TURN_SEC = 1.2;
export const GEMINI_4_LIVE_SILENCE_END_MS = 900;

export type Gemini4LiveEmitAction = 'append' | 'replace_all';

export interface Gemini4LiveTurnResult {
  action: Gemini4LiveEmitAction;
  findings: string[];
  inputTranscription: string;
  outputTranscription: string;
  usedToolCall: boolean;
}

export interface Gemini4LiveToolCall {
  id: string;
  name: string;
  action: Gemini4LiveEmitAction;
  findings: string[];
}

export interface ParsedGemini4LiveServerMessage {
  setupComplete: boolean;
  inputTranscriptionText: string;
  interimInputTranscriptionText: string;
  outputTranscriptionText: string;
  outputTextParts: string[];
  toolCalls: Gemini4LiveToolCall[];
  turnComplete: boolean;
  generationComplete: boolean;
  interrupted: boolean;
  interactionStatus?: string;
  sessionResumptionHandle?: string;
  goAwayTimeLeft?: string;
}

/**
 * Encodes little-endian Int16Array mono PCM samples to Base64 without blowing the call stack.
 */
export function int16ToBase64Pcm(samples: Int16Array): string {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

/**
 * Builds up to 95 radiology biasing terms for `inputAudioTranscription.customVocabulary`
 * (combining `RADIOLOGY_CUSTOM_VOCABULARY` + key uppercase/medical terms from active templates).
 */
export function buildGemini4LiveCustomVocabulary(
  customPrompt?: string,
  customDocx?: CustomDocxInput
): string[] {
  const seen = new Set<string>();
  const vocab: string[] = [];

  const pushTerm = (raw: string) => {
    const clean = raw.replace(/\s+/g, ' ').trim();
    if (!clean || clean.length < 2 || clean.length > 64) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    vocab.push(clean);
  };

  // High-value clinical terms prone to acoustic confusion in live radiology dictation
  for (const term of [
    'partial empty sella',
    'sella turcica',
    'suprasellar cistern',
    'quadrigeminal cistern',
    'tegmen tympani',
    'hemotympanum',
    'cholelithiasis',
    'pericholecystic',
    'emphysematous cystitis',
    'perivesical',
    'spondylolysis',
    'anterolisthesis',
    'intradiscal',
    'brachiocephalic',
    'permcath',
    'scaphoid',
    'trapezium',
    'pisiform',
    'hemoperitoneum',
    'lateroconal fascia',
    'AAST',
    ...RADIOLOGY_CUSTOM_VOCABULARY,
  ]) {
    if (vocab.length >= 90) break;
    pushTerm(term);
  }

  const templateSource = `${customPrompt || ''} ${customDocx?.extractedText || customDocx?.text || ''}`;
  if (templateSource.trim()) {
    const medicalTokens = templateSource.match(/\b[A-Za-z][A-Za-z0-9/-]{3,32}\b/g) || [];
    for (const tok of medicalTokens) {
      if (vocab.length >= 98) break;
      if (/^[A-Z0-9-]{2,}$/.test(tok) || /(sis|tis|oma|pathy|ectomy|stomy|gram|plasty|sella|artery|vein)$/i.test(tok)) {
        pushTerm(tok);
      }
    }
  }

  return vocab;
}

/**
 * Builds strict live-dictation system instructions for `gemini-4-live`, reusing
 * `ROBOTICS_SYSTEM_INSTRUCTION` spoken-grounding and active custom template instructions.
 */
export function buildGemini4LiveSystemInstruction(
  customPrompt?: string,
  customImages?: Array<{ data: string; mimeType: string }> | null,
  customDocx?: CustomDocxInput
): string {
  const { instructionsText, templateContext } = resolveCustomInstructionsAndTemplate(
    customPrompt,
    customImages,
    customDocx
  );

  return `${ROBOTICS_SYSTEM_INSTRUCTION}

${templateContext}
${instructionsText}

GEMINI 4 LIVE STREAMING PROTOCOL (MANDATORY):
1. Whenever the radiologist finishes a spoken turn, IMMEDIATELY call the tool \`emit_radiology_findings\` and DO NOT speak aloud (keep any verbal audio completely empty).
2. Normal Dictation Turns (\`action: "append"\`):
   - Emit ONLY the new radiology finding(s) or clinical profile spoken in the CURRENT audio turn.
   - Do NOT repeat previously emitted lines.
   - Use "*Clinical Profile: ...*" for clinical history, "BOLD::..." for body findings, and "IMPRESSION:###• ..." ONLY if explicitly dictated/requested.
   - NEVER add unspoken filler words such as "also" ("also noted") and NEVER fabricate unmentioned findings or impressions.
3. Spoken Voice Edit / Undo / Revision Turns (\`action: "replace_all"\`):
   - Trigger \`action: "replace_all"\` ONLY if the speaker gives an explicit editing command (e.g., "delete last finding", "remove last line", "scratch that", "undo", "it is not X, Y", "change previous...") and return the full corrected array of findings; otherwise ALWAYS use \`action: "append"\`.`;
}

/**
 * Constructs the initial `BidiGenerateContentSetup` payload verified empirically for `gemini-4-live`.
 */
export function buildGemini4LiveSetupPayload(options?: {
  customPrompt?: string;
  customImages?: Array<{ data: string; mimeType: string }> | null;
  customDocx?: CustomDocxInput;
  resumptionHandle?: string | null;
}): Record<string, any> {
  const customVocabulary = buildGemini4LiveCustomVocabulary(
    options?.customPrompt,
    options?.customDocx
  );
  const systemText = buildGemini4LiveSystemInstruction(
    options?.customPrompt,
    options?.customImages,
    options?.customDocx
  );

  const setup: Record<string, any> = {
    model: `models/${GEMINI_4_LIVE_MODEL_ID}`,
    generationConfig: {
      responseModalities: ['AUDIO'],
      thinkingConfig: { thinkingLevel: 'MINIMAL' },
    },
    realtimeInputConfig: {
      automaticActivityDetection: { disabled: true },
    },
    contextWindowCompression: {
      slidingWindow: {},
    },
    sessionResumption: options?.resumptionHandle
      ? { handle: options.resumptionHandle }
      : {},
    inputAudioTranscription: customVocabulary.length > 0 ? { customVocabulary } : {},
    outputAudioTranscription: {},
    tools: [
      {
        functionDeclarations: [
          {
            name: 'emit_radiology_findings',
            description:
              'Record newly dictated radiology findings (action="append") or replace the full findings list on explicit voice edit/undo commands (action="replace_all"). Never add unspoken words like "also".',
            behavior: 'BLOCKING',
            parameters: {
              type: 'OBJECT',
              properties: {
                action: {
                  type: 'STRING',
                  enum: ['append', 'replace_all'],
                  description:
                    'Use "append" for new findings in the current turn, or "replace_all" only for undo/edit commands modifying earlier lines.',
                },
                findings: {
                  type: 'ARRAY',
                  items: { type: 'STRING' },
                  description:
                    'Cleanly formatted findings strings (*Clinical Profile: ...*, BOLD::..., IMPRESSION:###• ...).',
                },
              },
              required: ['action', 'findings'],
            },
          },
        ],
      },
    ],
    systemInstruction: {
      parts: [{ text: systemText }],
    },
  };

  return setup;
}

/**
 * Parses raw WebSocket JSON frames from `BidiGenerateContent`.
 */
export function parseGemini4LiveServerMessage(rawJson: string): ParsedGemini4LiveServerMessage {
  let msg: any = {};
  try {
    msg = JSON.parse(rawJson);
  } catch {
    msg = {};
  }

  const sc = msg.serverContent || {};
  const parts = Array.isArray(sc.modelTurn?.parts) ? sc.modelTurn.parts : [];
  const outputTextParts: string[] = [];
  for (const p of parts) {
    if (!p?.thought && typeof p?.text === 'string' && p.text.trim()) {
      outputTextParts.push(p.text);
    }
  }

  const toolCalls: Gemini4LiveToolCall[] = [];
  if (Array.isArray(msg.toolCall?.functionCalls)) {
    for (const fc of msg.toolCall.functionCalls) {
      if (fc?.name !== 'emit_radiology_findings') continue;
      const args = fc.args || {};
      const rawAction = String(args.action || 'append').toLowerCase();
      const action: Gemini4LiveEmitAction = rawAction === 'replace_all' ? 'replace_all' : 'append';
      const rawArr = Array.isArray(args.findings) ? args.findings : [];
      const findings = rawArr
        .map((item: any) => String(item ?? '').trim())
        .filter(Boolean);
      toolCalls.push({
        id: String(fc.id || ''),
        name: fc.name,
        action,
        findings,
      });
    }
  }

  return {
    setupComplete: msg.setupComplete !== undefined,
    inputTranscriptionText: typeof sc.inputTranscription?.text === 'string' ? sc.inputTranscription.text : '',
    interimInputTranscriptionText:
      typeof sc.interimInputTranscription?.text === 'string' ? sc.interimInputTranscription.text : '',
    outputTranscriptionText: typeof sc.outputTranscription?.text === 'string' ? sc.outputTranscription.text : '',
    outputTextParts,
    toolCalls,
    turnComplete: sc.turnComplete === true,
    generationComplete: sc.generationComplete === true,
    interrupted: sc.interrupted === true,
    interactionStatus: typeof sc.interactionStatus === 'string' ? sc.interactionStatus : undefined,
    sessionResumptionHandle:
      typeof msg.sessionResumptionUpdate?.newHandle === 'string' && msg.sessionResumptionUpdate.resumable !== false
        ? msg.sessionResumptionUpdate.newHandle
        : undefined,
    goAwayTimeLeft: typeof msg.goAway?.timeLeft === 'string' ? msg.goAway.timeLeft : undefined,
  };
}

/**
 * Applies a turn result onto accumulated session findings without duplicating consecutive identical lines.
 */
export function mergeGemini4LiveTurnFindings(
  existingFindings: string[],
  action: Gemini4LiveEmitAction,
  turnFindings: string[]
): string[] {
  const cleanedTurn = (turnFindings || []).map((f) => String(f || '').trim()).filter(Boolean);
  if (cleanedTurn.length === 0) return [...existingFindings];

  if (action === 'replace_all') {
    return cleanedTurn;
  }

  const next = [...existingFindings];
  const tailNorm = new Set(
    next.slice(-3).map((x) => x.replace(/^BOLD::\s*/i, '').trim().toLowerCase())
  );
  for (const item of cleanedTurn) {
    const norm = item.replace(/^BOLD::\s*/i, '').trim().toLowerCase();
    if (!norm || tailNorm.has(norm)) continue;
    next.push(item);
    tailNorm.add(norm);
  }
  return next;
}

function classifyLiveCloseError(code: number, reason: string): {
  status: number;
  isQuotaOrAuth: boolean;
  message: string;
} {
  const low = (reason || '').toLowerCase();
  if (
    code === 1008 ||
    low.includes('api key') ||
    low.includes('permission_denied') ||
    low.includes('unauthenticated')
  ) {
    return { status: 403, isQuotaOrAuth: true, message: reason || 'API key unauthorized for Gemini 4 Live.' };
  }
  if (
    code === 1011 &&
    (low.includes('exhausted') || low.includes('quota') || low.includes('rate'))
  ) {
    return { status: 429, isQuotaOrAuth: true, message: reason || 'Quota exhausted on Gemini 4 Live.' };
  }
  if (low.includes('quota') || low.includes('resource has been exhausted')) {
    return { status: 429, isQuotaOrAuth: true, message: reason || 'Quota exhausted on Gemini 4 Live.' };
  }
  return {
    status: code || 503,
    isQuotaOrAuth: false,
    message: reason || `WebSocket closed (code ${code})`,
  };
}

export interface Gemini4LiveSessionCallbacks {
  onStatus?: (message: string) => void;
  onInterimCaption?: (captionText: string) => void;
}

export class Gemini4LiveSession {
  private ws: WebSocket | null = null;
  private currentApiKey: string | null = null;
  private resumptionHandle: string | null = null;
  private goAwayRequested = false;
  private isClosed = false;
  private inActiveTurn = false;
  private pendingTurnInTr: string[] = [];
  private pendingTurnOutTr: string[] = [];
  private pendingTurnText: string[] = [];
  private pendingToolCalls: Gemini4LiveToolCall[] = [];
  private awaitingTurnResolve: ((result: Gemini4LiveTurnResult) => void) | null = null;
  private awaitingTurnReject: ((err: Error) => void) | null = null;
  private turnGraceTimer: ReturnType<typeof setTimeout> | null = null;
  private turnTimeoutTimer: ReturnType<typeof setTimeout> | null = null;

  private customPrompt?: string;
  private customImages?: Array<{ data: string; mimeType: string }> | null;
  private customDocx?: CustomDocxInput;
  private callbacks?: Gemini4LiveSessionCallbacks;

  constructor(options?: {
    customPrompt?: string;
    customImages?: Array<{ data: string; mimeType: string }> | null;
    customDocx?: CustomDocxInput;
    callbacks?: Gemini4LiveSessionCallbacks;
  }) {
    this.customPrompt = options?.customPrompt;
    this.customImages = options?.customImages;
    this.customDocx = options?.customDocx;
    this.callbacks = options?.callbacks;
  }

  public isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN && !this.isClosed;
  }

  public async connect(): Promise<void> {
    if (this.isClosed) {
      throw new Error('Gemini 4 Live session was closed.');
    }
    if (this.isConnected() && !this.goAwayRequested) {
      return;
    }

    const { candidateKeys, dailyBlockedCount } = getCandidateKeysForOperation(GEMINI_4_LIVE_MODEL_ID);
    if (!candidateKeys || candidateKeys.length === 0) {
      throw new Error(
        dailyBlockedCount > 0
          ? 'Daily free limit reached for Gemini 4 Live on saved keys until 1:30 PM IST.'
          : 'No Gemini API keys available for Gemini 4 Live.'
      );
    }

    let lastErr: Error | null = null;
    for (const apiKey of candidateKeys) {
      if (this.isClosed) break;
      try {
        await this.openSingleKeySocket(apiKey);
        this.currentApiKey = apiKey;
        this.goAwayRequested = false;
        markApiKeyDispatched(apiKey, GEMINI_4_LIVE_MODEL_ID);
        return;
      } catch (err: any) {
        lastErr = err instanceof Error ? err : new Error(String(err));
        recordApiKeyFailure(apiKey, GEMINI_4_LIVE_MODEL_ID, err);
      }
    }

    throw lastErr || new Error('Unable to connect to Gemini 4 Live WebSocket.');
  }

  private openSingleKeySocket(apiKey: string): Promise<void> {
    this.teardownSocketOnly();

    return new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(`${GEMINI_4_LIVE_WS_ENDPOINT}?key=${encodeURIComponent(apiKey)}`);
      this.ws = ws;

      const setupTimeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { ws.close(); } catch {}
          reject(new Error('Gemini 4 Live WebSocket setup timed out after 10s.'));
        }
      }, 10000);

      ws.onopen = () => {
        const setupPayload = buildGemini4LiveSetupPayload({
          customPrompt: this.customPrompt,
          customImages: this.customImages,
          customDocx: this.customDocx,
          resumptionHandle: this.resumptionHandle,
        });
        ws.send(JSON.stringify({ setup: setupPayload }));
      };

      ws.onmessage = async (event: MessageEvent) => {
        let raw = '';
        if (typeof event.data === 'string') {
          raw = event.data;
        } else if (event.data instanceof ArrayBuffer) {
          raw = new TextDecoder().decode(event.data);
        } else if (typeof Blob !== 'undefined' && event.data instanceof Blob) {
          raw = await event.data.text();
        }
        const parsed = parseGemini4LiveServerMessage(raw);

        if (parsed.sessionResumptionHandle) {
          this.resumptionHandle = parsed.sessionResumptionHandle;
        }
        if (parsed.goAwayTimeLeft) {
          this.goAwayRequested = true;
        }

        if (parsed.setupComplete && !settled) {
          settled = true;
          clearTimeout(setupTimeout);
          resolve();
          return;
        }

        if (parsed.interimInputTranscriptionText) {
          this.callbacks?.onInterimCaption?.(parsed.interimInputTranscriptionText);
        }
        if (parsed.inputTranscriptionText) {
          this.pendingTurnInTr.push(parsed.inputTranscriptionText);
        }
        if (parsed.outputTranscriptionText) {
          this.pendingTurnOutTr.push(parsed.outputTranscriptionText);
        }
        if (parsed.outputTextParts.length > 0) {
          this.pendingTurnText.push(...parsed.outputTextParts);
        }

        if (parsed.toolCalls.length > 0) {
          this.pendingToolCalls.push(...parsed.toolCalls);
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                toolResponse: {
                  functionResponses: parsed.toolCalls.map((tc) => ({
                    id: tc.id,
                    name: tc.name,
                    response: { ok: true },
                    scheduling: 'SILENT',
                  })),
                },
              })
            );
          }
          if (this.awaitingTurnResolve) {
            this.scheduleTurnResolution(350);
          }
        } else if (
          (parsed.turnComplete || parsed.interactionStatus === 'IDLE') &&
          this.awaitingTurnResolve &&
          (this.pendingTurnOutTr.length > 0 ||
            this.pendingTurnInTr.length > 0 ||
            this.pendingTurnText.length > 0)
        ) {
          this.scheduleTurnResolution(250);
        }
      };

      ws.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(setupTimeout);
          reject(new Error('Gemini 4 Live WebSocket connection error.'));
        }
      };

      ws.onclose = (ev: CloseEvent) => {
        clearTimeout(setupTimeout);
        const classified = classifyLiveCloseError(ev.code, ev.reason);
        if (this.currentApiKey && classified.isQuotaOrAuth) {
          const errObj: any = new Error(classified.message);
          errObj.status = classified.status;
          recordApiKeyFailure(this.currentApiKey, GEMINI_4_LIVE_MODEL_ID, errObj);
        }
        if (!settled) {
          settled = true;
          const errObj: any = new Error(classified.message);
          errObj.status = classified.status;
          reject(errObj);
          return;
        }
        if (this.awaitingTurnReject && !this.isClosed) {
          this.clearTurnTimers();
          const rej = this.awaitingTurnReject;
          this.awaitingTurnResolve = null;
          this.awaitingTurnReject = null;
          const errObj: any = new Error(classified.message);
          errObj.status = classified.status;
          rej(errObj);
        }
      };
    });
  }

  public async beginTurn(): Promise<void> {
    if (this.isClosed) throw new Error('Session closed');
    if (!this.isConnected() || this.goAwayRequested) {
      await this.connect();
    }
    this.pendingTurnInTr = [];
    this.pendingTurnOutTr = [];
    this.pendingTurnText = [];
    this.pendingToolCalls = [];
    if (this.ws && this.ws.readyState === WebSocket.OPEN && !this.inActiveTurn) {
      this.ws.send(JSON.stringify({ realtimeInput: { activityStart: {} } }));
      this.inActiveTurn = true;
      if (this.currentApiKey) {
        markApiKeyDispatched(this.currentApiKey, GEMINI_4_LIVE_MODEL_ID);
      }
    }
  }

  public sendPcmChunk(pcm16: Int16Array): void {
    if (!this.inActiveTurn || !this.ws || this.ws.readyState !== WebSocket.OPEN || pcm16.length === 0) {
      return;
    }
    this.ws.send(
      JSON.stringify({
        realtimeInput: {
          audio: {
            data: int16ToBase64Pcm(pcm16),
            mimeType: 'audio/pcm;rate=16000',
          },
        },
      })
    );
  }

  private clearTurnTimers(): void {
    if (this.turnGraceTimer) {
      clearTimeout(this.turnGraceTimer);
      this.turnGraceTimer = null;
    }
    if (this.turnTimeoutTimer) {
      clearTimeout(this.turnTimeoutTimer);
      this.turnTimeoutTimer = null;
    }
  }

  private scheduleTurnResolution(delayMs: number): void {
    if (this.turnGraceTimer) clearTimeout(this.turnGraceTimer);
    this.turnGraceTimer = setTimeout(() => {
      if (!this.awaitingTurnResolve) return;
      this.clearTurnTimers();
      const resolve = this.awaitingTurnResolve;
      this.awaitingTurnResolve = null;
      this.awaitingTurnReject = null;

      const inputTranscription = this.pendingTurnInTr.join('').trim();
      const outputTranscription = this.pendingTurnOutTr.join('').trim();

      if (this.pendingToolCalls.length > 0) {
        const lastCall = this.pendingToolCalls[this.pendingToolCalls.length - 1];
        const findings =
          lastCall.action === 'replace_all'
            ? lastCall.findings
            : this.pendingToolCalls.flatMap((tc) => tc.findings);
        resolve({
          action: lastCall.action,
          findings,
          inputTranscription,
          outputTranscription,
          usedToolCall: true,
        });
        return;
      }

      // Clean fallback if turn completed with transcript text instead of toolCall
      const fallbackText = outputTranscription || this.pendingTurnText.join(' ').trim() || inputTranscription;
      const lines = fallbackText
        ? fallbackText
            .split(/\n+/)
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
      resolve({
        action: 'append',
        findings: lines,
        inputTranscription,
        outputTranscription,
        usedToolCall: false,
      });
    }, delayMs);
  }

  public async endTurnAndAwaitResult(timeoutMs = 15000): Promise<Gemini4LiveTurnResult> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return {
        action: 'append',
        findings: [],
        inputTranscription: '',
        outputTranscription: '',
        usedToolCall: false,
      };
    }

    return new Promise((resolve, reject) => {
      this.awaitingTurnResolve = resolve;
      this.awaitingTurnReject = reject;

      if (this.inActiveTurn) {
        try {
          this.ws!.send(JSON.stringify({ realtimeInput: { activityEnd: {} } }));
        } catch (err) {
          this.inActiveTurn = false;
          this.clearTurnTimers();
          reject(err instanceof Error ? err : new Error(String(err)));
          return;
        }
        this.inActiveTurn = false;
      }

      // Already received tool call during streaming before activityEnd
      if (this.pendingToolCalls.length > 0) {
        this.scheduleTurnResolution(300);
      }

      this.turnTimeoutTimer = setTimeout(() => {
        if (!this.awaitingTurnResolve) return;
        this.clearTurnTimers();
        const res = this.awaitingTurnResolve;
        this.awaitingTurnResolve = null;
        this.awaitingTurnReject = null;
        const inputTranscription = this.pendingTurnInTr.join('').trim();
        const outputTranscription = this.pendingTurnOutTr.join('').trim();
        const fallback = outputTranscription || inputTranscription;
        res({
          action: 'append',
          findings: fallback ? [fallback] : [],
          inputTranscription,
          outputTranscription,
          usedToolCall: false,
        });
      }, timeoutMs);
    });
  }

  private teardownSocketOnly(): void {
    this.clearTurnTimers();
    this.inActiveTurn = false;
    this.awaitingTurnResolve = null;
    this.awaitingTurnReject = null;
    if (this.ws) {
      try {
        this.ws.onopen = null;
        this.ws.onmessage = null;
        this.ws.onerror = null;
        this.ws.onclose = null;
        this.ws.close();
      } catch {}
      this.ws = null;
    }
  }

  public close(): void {
    this.isClosed = true;
    this.teardownSocketOnly();
  }
}
