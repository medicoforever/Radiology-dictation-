import {
  getCandidateKeysForOperation,
  markApiKeyDispatched,
  recordApiKeyFailure,
} from './apiKeyService';
import {
  GEMINI_4_LIVE_WS_ENDPOINT,
  buildGemini4LiveCustomVocabulary,
  int16ToBase64Pcm,
} from './gemini4LiveService';
import { CustomDocxInput, callDecisionsApi } from './geminiService';
import {
  RadiologyMacro,
  getMacroDictionaryStore,
  matchSpokenVoiceMacro,
} from './macroDictionaryService';

export const GEMINI_TRANSCRIBE_LIVE_MODEL_ID = 'gemini-transcribe-live-1';
export const GEMINI_TRANSCRIBE_LIVE_WS_ENDPOINT = GEMINI_4_LIVE_WS_ENDPOINT;

export type LiveUtteranceAction =
  | 'append'
  | 'new_line'
  | 'delete_last'
  | 'undo'
  | 'clear_all'
  | 'macro_cmd'
  | 'template_cmd'
  | 'impression'
  | 'ignore_chatter';

export interface LiveUtteranceClassification {
  action: LiveUtteranceAction;
  confidence: number;
  probabilities: Record<string, number>;
  usedDecision2: boolean;
}

export interface AugnitoCommandResult {
  findings: string[];
  undoStack: string[][];
  action: LiveUtteranceAction;
  commandApplied?: string;
  templateIdTriggered?: string;
  macroTriggeredName?: string;
  droppedAsChatter?: boolean;
}

const LIVE_EXTRA_VOCAB = [
  'FLAIR',
  'T2/FLAIR',
  'hyperdense',
  'hypodense',
  'isodense',
  'hyperintense',
  'hypointense',
  'pericholecystic',
  'retroperitoneal',
  'subarachnoid',
];

export function buildTranscribeLiveCustomVocabulary(
  customPrompt?: string,
  customDocx?: CustomDocxInput
): string[] {
  const base = buildGemini4LiveCustomVocabulary(customPrompt, customDocx);
  const seen = new Set(base.map((v) => v.toLowerCase()));
  const merged = [...base];

  const pushUnique = (term: string) => {
    const clean = term.replace(/\s+/g, ' ').trim();
    if (!clean || clean.length < 2 || clean.length > 64) return;
    if (seen.has(clean.toLowerCase())) return;
    seen.add(clean.toLowerCase());
    merged.unshift(clean);
  };

  // Bias saved user macro names so live transcription recognizes "macro <name>" reliably
  try {
    const store = getMacroDictionaryStore();
    for (const macro of store.macros || []) {
      if (macro.enabled === false || !macro.name) continue;
      if (merged.length >= 96) break;
      pushUnique(macro.name);
    }
  } catch {
    // Ignore storage unavailability (e.g. non-browser test env)
  }

  for (const term of LIVE_EXTRA_VOCAB) {
    if (merged.length >= 98) break;
    pushUnique(term);
  }
  return merged.slice(0, 98);
}

/**
 * Exact verified `BidiGenerateContent` setup payload for `gemini-transcribe-live-1`.
 * Must use `responseModalities: ['TEXT']` (AUDIO is rejected with close code 1007).
 */
export function buildTranscribeLiveSetupPayload(options?: {
  customPrompt?: string;
  customDocx?: CustomDocxInput;
  languageCodes?: string[];
}): Record<string, any> {
  const customVocabulary = buildTranscribeLiveCustomVocabulary(
    options?.customPrompt,
    options?.customDocx
  );
  return {
    model: `models/${GEMINI_TRANSCRIBE_LIVE_MODEL_ID}`,
    generationConfig: {
      responseModalities: ['TEXT'],
    },
    inputAudioTranscription: {
      languageCodes: options?.languageCodes || ['en-IN', 'en-US'],
      ...(customVocabulary.length > 0 ? { customVocabulary } : {}),
    },
  };
}

function capitalizeFirst(s: string): string {
  if (!s) return s;
  const trimmed = s.trimStart();
  const leading = s.slice(0, s.length - trimmed.length);
  if (!trimmed) return s;
  return leading + trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/**
 * Augnito-style inline punctuation, measurement, and radiology shorthand formatter.
 * Also splits on spoken "next line" / "new line" / "new finding" / "new paragraph".
 */
export function formatAugnitoText(raw: string): {
  segments: string[];
  startsWithNewLine: boolean;
  markBold: boolean;
  startsImpression: boolean;
} {
  let text = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!text) {
    return { segments: [], startsWithNewLine: false, markBold: false, startsImpression: false };
  }

  let markBold = false;
  if (/\b(?:mark as bold|make (?:it|this) bold|bold that)\b/i.test(text)) {
    markBold = true;
    text = text.replace(/\b(?:mark as bold|make (?:it|this) bold|bold that)\b/gi, ' ');
  }

  let startsImpression = false;
  if (/^(?:start|begin|add|insert)?\s*(?:impression(?:\s+section)?|summary(?:\s+section)?)\s*[:.,]?\s*$/i.test(text)) {
    return { segments: [], startsWithNewLine: true, markBold, startsImpression: true };
  }
  const impPrefix = text.match(/^(?:start|begin)?\s*impression(?:\s+section)?\s*[:.,-]?\s+(.+)$/i);
  if (impPrefix) {
    startsImpression = true;
    text = impPrefix[1];
  }

  let startsWithNewLine = false;
  if (/^(?:next\s+line|new\s+line|next\s+finding|new\s+finding|new\s+paragraph|line\s+break)\b[,.\s]*/i.test(text)) {
    startsWithNewLine = true;
    text = text.replace(/^(?:next\s+line|new\s+line|next\s+finding|new\s+finding|new\s+paragraph|line\s+break)\b[,.\s]*/i, '');
  }

  // Spoken punctuation & structural tokens
  text = text
    .replace(/\b(?:full\s*stop|period)\b/gi, ' . ')
    .replace(/\bcomma\b/gi, ' , ')
    .replace(/\bsemi[\s-]*colon\b/gi, ' ; ')
    .replace(/\bcolon\b/gi, ' : ')
    .replace(/\bquestion\s+mark\b/gi, ' ? ')
    .replace(/\bexclamation\s+(?:mark|point)\b/gi, ' ! ')
    .replace(/\b(?:open\s+bracket|open\s+parenthesis|left\s+bracket)\b/gi, ' ( ')
    .replace(/\b(?:close\s+bracket|close\s+parenthesis|right\s+bracket)\b/gi, ' ) ')
    .replace(/\b(?:dash|hyphen)\b/gi, ' - ')
    .replace(/\b(\d+(?:\.\d+)?)\s*percent\b/gi, '$1%')
    .replace(/\b(\d+(?:\.\d+)?)\s+(?:into|by)\s+(\d+(?:\.\d+)?)(?:\s+(?:into|by)\s+(\d+(?:\.\d+)?))?\s*(mm|cm|m)\b/gi, (_, a, b, c, unit) =>
      c ? `${a} x ${b} x ${c} ${unit.toLowerCase()}` : `${a} x ${b} ${unit.toLowerCase()}`
    )
    .replace(/\bright\s+more\s+than\s+left\b/gi, '(R > L)')
    .replace(/\bleft\s+more\s+than\s+right\b/gi, '(L > R)')
    .replace(/\bstatus\s+post\b/gi, 'S/p')
    .replace(/\bcomplaints\s+of\b/gi, 'C/o')
    .replace(/\bhistory\s+of\b/gi, 'H/o');

  // Split inline line breaks
  const rawParts = text.split(/\b(?:next\s+line|new\s+line|next\s+finding|new\s+finding|new\s+paragraph|line\s+break)\b/i);
  const segments = rawParts
    .map((part) => {
      let p = part
        .replace(/\s+/g, ' ')
        .replace(/\s+([.,;:!?])/g, '$1')
        .replace(/\(\s+/g, '(')
        .replace(/\s+\)/g, ')')
        .replace(/([.,;:!?])([A-Za-z0-9])/g, '$1 $2')
        .replace(/\.{2,}/g, '.')
        .replace(/,{2,}/g, ',')
        .replace(/\s*-\s*/g, (m, off, str) => {
          const prev = str[off - 1];
          const next = str[off + m.length];
          if (/\d/.test(prev || '') && /\d/.test(next || '')) return '-';
          return ' - ';
        })
        .trim();
      p = p.replace(/([.!?]\s+)([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase());
      return capitalizeFirst(p);
    })
    .filter(Boolean);

  return { segments, startsWithNewLine, markBold, startsImpression };
}

function pushUndo(undoStack: string[][], current: string[]): string[][] {
  const next = [...undoStack, [...current]];
  if (next.length > 25) next.shift();
  return next;
}

function stripFormattingPrefix(line: string): { prefix: string; body: string } {
  const boldMatch = line.match(/^(BOLD::\s*)(.*)$/i);
  if (boldMatch) return { prefix: boldMatch[1], body: boldMatch[2] };
  const impMatch = line.match(/^(IMPRESSION:\s*###\s*•?\s*)(.*)$/i);
  if (impMatch) return { prefix: impMatch[1], body: impMatch[2] };
  return { prefix: '', body: line };
}

/**
 * Deterministic Augnito-style voice formatting, macro, template, and basic undo/delete engine.
 * Deliberately excludes previous-sentence semantic editing (which requires a generative LLM
 * like Hydrogen/Helium rather than pure Live Transcribe + Decision 2).
 */
export function applyAugnitoVoiceCommand(
  currentFindings: string[],
  rawUtterance: string,
  undoStack: string[][],
  options?: {
    decisionAction?: LiveUtteranceAction;
    decisionConfidence?: number;
    macroMatcher?: (utterance: string) => { matchedMacro: RadiologyMacro; expandedFindings: string[] } | null;
  }
): AugnitoCommandResult {
  const raw = String(rawUtterance || '').replace(/\s+/g, ' ').trim();
  if (!raw) {
    return { findings: currentFindings, undoStack, action: 'ignore_chatter', droppedAsChatter: true };
  }

  // If `gemini-decision-2` strongly classified this turn as ambient/ward chatter, drop it.
  if (
    options?.decisionAction === 'ignore_chatter' &&
    (options.decisionConfidence ?? 0) >= 0.60
  ) {
    return {
      findings: currentFindings,
      undoStack,
      action: 'ignore_chatter',
      commandApplied: 'Dropped non-clinical chatter',
      droppedAsChatter: true,
    };
  }

  const lower = raw.toLowerCase().replace(/[.?!,;:]+$/g, '').trim();

  // 1. Template ID voice trigger ("add template id 1", "add template id C1", "insert template 200")
  const tplMatch = raw.match(
    /\b(?:add|apply|load|insert|use)\s+template(?:\s+(?:id|number|no\.?))?\s+([a-z0-9][a-z0-9_-]*)/i
  );
  if (tplMatch && tplMatch[1]) {
    const idToken = tplMatch[1].trim().replace(/[.,;:!?]+$/, '');
    return {
      findings: currentFindings,
      undoStack,
      action: 'template_cmd',
      commandApplied: `Loading template ${idToken}...`,
      templateIdTriggered: idToken,
    };
  }

  // 2. Macro voice trigger ("macro <name>", "insert macro <name>", or exact saved macro trigger)
  const isExplicitMacroPhrase = /\b(?:insert\s+|add\s+|apply\s+)?macro\s+.+/i.test(raw);
  const matcher = options?.macroMatcher || matchSpokenVoiceMacro;
  try {
    const macroHit = matcher(raw);
    if (macroHit && macroHit.expandedFindings.length > 0) {
      const next = [...currentFindings, ...macroHit.expandedFindings];
      return {
        findings: next,
        undoStack: pushUndo(undoStack, currentFindings),
        action: 'macro_cmd',
        commandApplied: `Inserted macro "${macroHit.matchedMacro.name}"`,
        macroTriggeredName: macroHit.matchedMacro.name,
      };
    }
  } catch {
    // Fail open safely if macro store unavailable
  }
  if (isExplicitMacroPhrase && options?.decisionAction === 'macro_cmd') {
    return {
      findings: currentFindings,
      undoStack,
      action: 'macro_cmd',
      commandApplied: `No matching saved macro found for "${raw}"`,
    };
  }

  // 3. Undo / Revert last change
  if (
    /^(?:undo|undo that|undo last|undo delete|undo last (?:change|edit|action)|revert|revert back|revert that|bring it back|restore last)$/i.test(lower) ||
    (options?.decisionAction === 'undo' && (options.decisionConfidence ?? 0) >= 0.72)
  ) {
    if (undoStack.length === 0) {
      return { findings: currentFindings, undoStack, action: 'undo', commandApplied: 'Nothing to undo' };
    }
    const nextUndo = [...undoStack];
    const prevFindings = nextUndo.pop()!;
    return {
      findings: prevFindings,
      undoStack: nextUndo,
      action: 'undo',
      commandApplied: 'Reverted last change',
    };
  }

  // 4. Clear all
  if (
    /^(?:clear all|clear report|clear everything|delete everything|erase all|erase report|start over|reset report)$/i.test(lower) ||
    (options?.decisionAction === 'clear_all' && (options.decisionConfidence ?? 0) >= 0.80)
  ) {
    return {
      findings: [],
      undoStack: pushUndo(undoStack, currentFindings),
      action: 'clear_all',
      commandApplied: 'Cleared report',
    };
  }

  // 5. Delete last word
  if (/^(?:delete|remove|erase)\s+(?:the\s+)?last\s+word$/i.test(lower)) {
    if (currentFindings.length === 0) {
      return { findings: currentFindings, undoStack, action: 'delete_last', commandApplied: 'No text to delete' };
    }
    const next = [...currentFindings];
    const { prefix, body } = stripFormattingPrefix(next[next.length - 1]);
    const words = body.trim().split(/\s+/).filter(Boolean);
    words.pop();
    if (words.length === 0) {
      next.pop();
    } else {
      next[next.length - 1] = `${prefix}${words.join(' ')}`;
    }
    return {
      findings: next,
      undoStack: pushUndo(undoStack, currentFindings),
      action: 'delete_last',
      commandApplied: 'Deleted last word',
    };
  }

  // 6. Delete last line / finding / "scratch that"
  if (
    /^(?:scratch that|delete that|remove that|cancel that|delete last(?: line| finding| entry| dictation)?|remove last(?: line| finding)?|erase last(?: line| finding)?|delete previous(?: line| finding)?)$/i.test(lower) ||
    (options?.decisionAction === 'delete_last' && (options.decisionConfidence ?? 0) >= 0.72)
  ) {
    if (currentFindings.length === 0) {
      return { findings: currentFindings, undoStack, action: 'delete_last', commandApplied: 'No line to delete' };
    }
    const next = [...currentFindings];
    next.pop();
    return {
      findings: next,
      undoStack: pushUndo(undoStack, currentFindings),
      action: 'delete_last',
      commandApplied: 'Deleted last finding',
    };
  }

  // 7. Standalone "next line" / "new paragraph"
  if (/^(?:next\s+line|new\s+line|next\s+finding|new\s+finding|new\s+paragraph|line\s+break)$/i.test(lower)) {
    return {
      findings: currentFindings,
      undoStack,
      action: 'new_line',
      commandApplied: 'Ready for next line',
    };
  }

  // 8. Normal dictation with inline Augnito formatting & line splits
  const formatted = formatAugnitoText(raw);
  if (formatted.startsImpression && formatted.segments.length === 0) {
    const next = [...currentFindings];
    const hasImp = next.some((l) => /^IMPRESSION:/i.test(l));
    if (!hasImp) {
      next.push('IMPRESSION:###• ');
    }
    return {
      findings: next,
      undoStack: pushUndo(undoStack, currentFindings),
      action: 'impression',
      commandApplied: 'Started IMPRESSION section',
    };
  }

  if (formatted.segments.length === 0) {
    return { findings: currentFindings, undoStack, action: 'append' };
  }

  const next = [...currentFindings];
  const isBarePunctuation = /^[.,;:!?)\]-]+$/.test(formatted.segments[0]);
  if (isBarePunctuation && next.length > 0 && !formatted.startsWithNewLine && !formatted.startsImpression) {
    next[next.length - 1] = `${next[next.length - 1].replace(/\s+$/, '')}${formatted.segments[0]}`;
    formatted.segments.slice(1).forEach((seg) => {
      next.push(formatted.markBold ? `BOLD::${seg}` : seg);
    });
    return {
      findings: next,
      undoStack: pushUndo(undoStack, currentFindings),
      action: 'append',
    };
  }

  const startInImpression =
    formatted.startsImpression ||
    (options?.decisionAction === 'impression' && (options.decisionConfidence ?? 0) >= 0.72);

  formatted.segments.forEach((seg) => {
    if (startInImpression) {
      next.push(`IMPRESSION:###• ${seg}`);
    } else if (formatted.markBold) {
      next.push(`BOLD::${seg}`);
    } else {
      next.push(seg);
    }
  });

  return {
    findings: next,
    undoStack: pushUndo(undoStack, currentFindings),
    action: startInImpression ? 'impression' : formatted.startsWithNewLine ? 'new_line' : 'append',
  };
}

/**
 * Classifies a finalized live transcript utterance via `gemini-decision-2` (`$0` output tokens).
 * Drops Tamil/English ward side-talk and routes formatting/macro/template/basic undo commands.
 * Fails open safely to `'append'` on network/quota errors so clinical dictation is never lost.
 */
export async function classifyLiveUtteranceWithDecision2(
  utterance: string,
  recentContext: string[] = [],
  options?: {
    abortSignal?: AbortSignal;
    decisionCaller?: (input: string, questions: Record<string, any>, abortSignal?: AbortSignal) => Promise<any>;
  }
): Promise<LiveUtteranceClassification> {
  const clean = String(utterance || '').trim();
  if (!clean) {
    return { action: 'ignore_chatter', confidence: 1, probabilities: { ignore_chatter: 1 }, usedDecision2: false };
  }

  const contextBlock = recentContext.slice(-4).join('\n');
  const input = contextBlock
    ? `Recent report lines:\n${contextBlock}\n\nLatest spoken utterance:\n${clean}`
    : `Latest spoken utterance:\n${clean}`;

  const questions = {
    utterance_action: {
      type: 'choice',
      instructions:
        'Classify this single live radiology dictation utterance into exactly one action. Choose ignore_chatter for Tamil/non-English phone calls, ward instructions, greetings, or side-conversations unrelated to patient imaging findings.',
      criteria: {
        append: 'Normal medical/radiology dictation text or patient clinical history to append to the report.',
        new_line: 'Command to start a new line, next line, new paragraph, or new finding.',
        delete_last: 'Command to delete/remove/scratch the last spoken word or last finding line.',
        undo: 'Command to undo or revert the previous addition or deletion.',
        clear_all: 'Command to clear, erase, or reset the entire report.',
        macro_cmd: 'Command asking to insert or trigger a saved text macro (e.g., "macro normal liver").',
        template_cmd: 'Command asking to add, load, or apply a report template by ID or name (e.g., "add template id 12").',
        impression: 'Command starting or dictating the IMPRESSION / summary section.',
        ignore_chatter: 'Non-clinical side-talk, Tamil/regional phone call, ward logistics, staff chat, or filler unrelated to the radiology report.',
      },
    },
  };

  try {
    const caller = options?.decisionCaller || callDecisionsApi;
    const data = await caller(input, questions, options?.abortSignal);
    const ans = data?.decisions?.utterance_action || data?.answers?.utterance_action;
    const choice = String(ans?.choice || 'append') as LiveUtteranceAction;
    const validActions = new Set<LiveUtteranceAction>([
      'append', 'new_line', 'delete_last', 'undo', 'clear_all',
      'macro_cmd', 'template_cmd', 'impression', 'ignore_chatter',
    ]);
    const action: LiveUtteranceAction = validActions.has(choice) ? choice : 'append';
    const probabilities: Record<string, number> =
      ans?.probabilities && typeof ans.probabilities === 'object' ? ans.probabilities : {};
    const confidence =
      typeof probabilities[action] === 'number'
        ? probabilities[action]
        : typeof ans?.confidence === 'number'
          ? ans.confidence
          : 0.5;
    return { action, confidence, probabilities, usedDecision2: true };
  } catch {
    return { action: 'append', confidence: 0, probabilities: {}, usedDecision2: false };
  }
}

export interface GeminiTranscribeLiveCallbacks {
  onInterim?: (text: string) => void;
  onFinalUtterance?: (text: string) => void;
  onStatus?: (message: string) => void;
  onError?: (err: Error) => void;
}

/**
 * Pure WebSocket streaming client for `gemini-transcribe-live-1` (Augnito-style).
 * Streams continuous 16kHz mono PCM audio and receives low-latency `TEXT` interims & finals
 * with ZERO audio output tokens and ZERO Hydrogen/Helium model calls.
 */
export class GeminiTranscribeLiveSession {
  private ws: WebSocket | null = null;
  private connected = false;
  private closed = false;
  private customPrompt?: string;
  private customDocx?: CustomDocxInput;
  private callbacks: GeminiTranscribeLiveCallbacks;
  private activeApiKey: string | null = null;
  private finalWaitResolver: (() => void) | null = null;
  private finalWaitTimer: any = null;

  constructor(options?: {
    customPrompt?: string;
    customDocx?: CustomDocxInput;
    callbacks?: GeminiTranscribeLiveCallbacks;
  }) {
    this.customPrompt = options?.customPrompt;
    this.customDocx = options?.customDocx;
    this.callbacks = options?.callbacks || {};
  }

  public isConnected(): boolean {
    return this.connected && !!this.ws && this.ws.readyState === WebSocket.OPEN;
  }

  public async connect(): Promise<void> {
    if (this.isConnected()) return;
    this.closed = false;

    const { candidateKeys } = getCandidateKeysForOperation(GEMINI_TRANSCRIBE_LIVE_MODEL_ID);
    if (!candidateKeys || candidateKeys.length === 0) {
      throw new Error('No Gemini API key available for Live Transcription.');
    }

    let lastErr: any = null;
    for (const apiKey of candidateKeys.slice(0, 4)) {
      if (this.closed) throw new Error('Live session cancelled.');
      try {
        await this.openWithKey(apiKey);
        this.activeApiKey = apiKey;
        markApiKeyDispatched(apiKey, GEMINI_TRANSCRIBE_LIVE_MODEL_ID);
        return;
      } catch (err: any) {
        lastErr = err;
        recordApiKeyFailure(apiKey, GEMINI_TRANSCRIBE_LIVE_MODEL_ID, err);
      }
    }

    throw lastErr || new Error('Could not connect to Gemini Transcribe Live 1 WebSocket.');
  }

  private openWithKey(apiKey: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const url = `${GEMINI_TRANSCRIBE_LIVE_WS_ENDPOINT}?key=${encodeURIComponent(apiKey)}`;
      const ws = new WebSocket(url);
      let setupDone = false;

      const setupTimeout = setTimeout(() => {
        if (!setupDone) {
          try { ws.close(); } catch {}
          reject(new Error('Gemini Transcribe Live 1 setup timed out.'));
        }
      }, 10000);

      ws.onopen = () => {
        const setup = buildTranscribeLiveSetupPayload({
          customPrompt: this.customPrompt,
          customDocx: this.customDocx,
        });
        ws.send(JSON.stringify({ setup }));
      };

      ws.onmessage = async (event: MessageEvent) => {
        let raw = '';
        try {
          if (typeof event.data === 'string') {
            raw = event.data;
          } else if (event.data && typeof (event.data as Blob).text === 'function') {
            raw = await (event.data as Blob).text();
          } else {
            return;
          }
          const msg = JSON.parse(raw);

          if (msg.error) {
            const err = new Error(msg.error.message || 'Transcribe Live WebSocket error');
            if (!setupDone) {
              clearTimeout(setupTimeout);
              try { ws.close(); } catch {}
              reject(err);
              return;
            }
            this.callbacks.onError?.(err);
            return;
          }

          if (msg.setupComplete !== undefined && !setupDone) {
            setupDone = true;
            clearTimeout(setupTimeout);
            this.ws = ws;
            this.connected = true;
            this.callbacks.onStatus?.('🎙️ Gemini Transcribe Live 1 connected (Augnito-style). Speak clearly...');
            resolve();
            return;
          }

          const sc = msg.serverContent;
          if (sc?.interimInputTranscription?.text) {
            this.callbacks.onInterim?.(String(sc.interimInputTranscription.text));
          }
          if (sc?.inputTranscription?.text) {
            const finalText = String(sc.inputTranscription.text).trim();
            if (finalText) {
              this.callbacks.onFinalUtterance?.(finalText);
              if (this.finalWaitResolver) {
                if (this.finalWaitTimer) clearTimeout(this.finalWaitTimer);
                this.finalWaitTimer = setTimeout(() => {
                  const r = this.finalWaitResolver;
                  this.finalWaitResolver = null;
                  r?.();
                }, 900);
              }
            }
          }
          if (sc?.turnComplete && this.finalWaitResolver) {
            if (this.finalWaitTimer) clearTimeout(this.finalWaitTimer);
            const r = this.finalWaitResolver;
            this.finalWaitResolver = null;
            r();
          }
        } catch {
          // Ignore malformed keepalive frames
        }
      };

      ws.onerror = () => {
        if (!setupDone) {
          clearTimeout(setupTimeout);
          reject(new Error('WebSocket error connecting to Gemini Transcribe Live 1.'));
        }
      };

      ws.onclose = (ev) => {
        clearTimeout(setupTimeout);
        this.connected = false;
        if (!setupDone) {
          reject(new Error(`Transcribe Live 1 closed before setup (${ev?.code || 0}${ev?.reason ? `: ${ev.reason}` : ''}).`));
        } else if (this.finalWaitResolver) {
          if (this.finalWaitTimer) clearTimeout(this.finalWaitTimer);
          const r = this.finalWaitResolver;
          this.finalWaitResolver = null;
          r();
        }
      };
    });
  }

  public sendPcmChunk(pcm16: Int16Array): void {
    if (!this.isConnected() || !this.ws || pcm16.length === 0) return;
    try {
      const data = int16ToBase64Pcm(pcm16);
      this.ws.send(
        JSON.stringify({
          realtimeInput: {
            audio: {
              mimeType: 'audio/pcm;rate=16000',
              data,
            },
          },
        })
      );
    } catch (err: any) {
      this.callbacks.onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  }

  /**
   * Flushes 1s trailing silence + `audioStreamEnd: true` and waits briefly for final transcripts.
   */
  public async flushAndWait(timeoutMs: number = 3000): Promise<void> {
    if (!this.isConnected() || !this.ws) return;
    try {
      const silence = new Int16Array(16000);
      this.sendPcmChunk(silence);
      this.ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
    } catch {
      return;
    }

    await new Promise<void>((resolve) => {
      this.finalWaitResolver = resolve;
      this.finalWaitTimer = setTimeout(() => {
        this.finalWaitResolver = null;
        resolve();
      }, timeoutMs);
    });
  }

  public close(): void {
    this.closed = true;
    this.connected = false;
    if (this.finalWaitTimer) {
      clearTimeout(this.finalWaitTimer);
      this.finalWaitTimer = null;
    }
    if (this.finalWaitResolver) {
      const r = this.finalWaitResolver;
      this.finalWaitResolver = null;
      r();
    }
    if (this.ws) {
      try { this.ws.close(); } catch {}
      this.ws = null;
    }
    this.activeApiKey = null;
  }
}
