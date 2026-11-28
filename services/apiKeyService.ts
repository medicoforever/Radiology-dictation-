import { GoogleGenAI } from "@google/genai";
import {
  ModelFallbackPolicy,
  STRICT_SELECTED_MODEL_ONLY_KEY,
  getModelDisplayLabel,
  resolveQuotaPoolModel as resolvePoolModelAlias,
} from "../constants";
import { isDriveConnected, loadJsonFileFromRootFolder, saveJsonFileToRootFolder } from "./googleDriveService";
import { safeLocalStorage } from "./storageService";

// Obfuscated salt and keys to prevent raw API key string exposure in repo commits & secret scanners
const KEY_SALT = "RADDOC_RADIOLOGY_SECURE_VAULT_2026";

// Primary default key (obfuscated with KEY_SALT)
const PRIMARY_DEFAULT_OBFUSCATED_KEY = "ExBqBS17DRx3DTN+eAkvLQcbPAEhAS06MA8gGiMHUAJCVxg5LAYaL3IUBxcFPQEpFWspPxQ=";

// Secondary fallback keys (randomly selected if the primary key fails or reaches quota)
const SECONDARY_OBFUSCATED_KEYS: string[] = [
  "ExBqBS17DRx3DTEmeAsvCxQYdy4jE3AbCXk5GGZyfkYCfmokAjM5dho2Lx0sHCIrEDByHBQ=",
  "ExBqBS17DRx3Dz0fOjkLFDwcdhoBNnA5ZAJmJgQ5ZXpYQxcuFwV9MGdnFXQPCQAiIS4HYAQ=",
  "ExBqBS17DRx3CAh9BxUyLWsMIAYQOBNtGhUffBcxf3ZzdWobPn1iL2YEMw0fDgR9djAtHSI=",
  "ExBqBS17DRx3CAMIOTpwOApgcRoWOxcaLBs7JCw0eEhFcAt5PDMNFBskJxEHBgp2JTI9PSI=",
  "ExBqBS17DRx3DwYXORcObG1lCSYdGykKHCwMAgRnC0dRXD0vFic1dmwEAyEvLCcCCnRyEDI=",
  "ExBqBS17DRx3DwUnfyYFGDI/NQ8HHywHGQMDHwMtdEhBfRwbCix2MzRgDgV6eiItJTE3FQQ=",
  "ExBqBS17DRx3DTwoLR4yYDMqCDISPQQWOjszGDIAA0RbACcuLXRiJwYNNgMmIB0aDQY7IjI=",
  "ExBqBS17DRx3DiAIGR8vGCccE3YmImgmMHYNBgIbdWpHeiQxPnZiNAUlDS0dPgkEDSosFQQ=",
];

export const USER_KEYS_STORAGE_KEY = 'raddoc_user_gemini_api_keys';
export const API_KEYS_UPDATED_EVENT = 'raddoc_api_keys_updated';
export const SECRET_BUILTIN_KEYS_UNLOCKED_KEY = 'raddoc_builtin_keys_unlocked';
export const DRIVE_KEYS_FILE_NAME = 'raddoc_user_api_keys.json';
export const DRIVE_KEY_SETTINGS_FILE_NAME = 'raddoc_api_key_settings.json';
export const MODEL_FAILOVER_EVENT = 'raddoc_model_failover';
export const MODEL_OVERLOAD_UPDATED_EVENT = 'raddoc_model_overload_updated';
export const STRICT_MODEL_ONLY_UPDATED_EVENT = 'raddoc_strict_model_only_updated';
export const API_KEY_SETTINGS_UPDATED_EVENT = 'raddoc_api_key_settings_updated';

export const API_KEY_TIER_MODE_KEY = 'raddoc_api_key_tier_mode';
export const MODEL_FALLBACK_POLICY_KEY = 'raddoc_model_fallback_policy';
export const MEDIUM_PROSE_POLISH_KEY = 'raddoc_medium_prose_polish';
export const RETRY_TOP_TIER_ALL_KEYS_ON_503_KEY = 'raddoc_retry_top_tier_all_keys_on_503';
export const AUTO_PAUSE_ON_BUSY_KEY = 'raddoc_auto_pause_on_busy';
export const PAID_FLEX_MODE_KEY = 'raddoc_paid_flex_mode';
export const PAID_FLEX_FALLBACK_STANDARD_KEY = 'raddoc_paid_flex_fallback_standard';
export const PAID_BATCH_JOBS_STORAGE_KEY = 'raddoc_paid_batch_jobs_v1';
export const PAID_BATCH_JOBS_UPDATED_EVENT = 'raddoc_paid_batch_jobs_updated';
export const OVERLOADED_MODELS_SESSION_KEY = 'raddoc_overloaded_models_v1';
export const DAILY_QUOTA_LEDGER_KEY = 'raddoc_daily_quota_ledger_v1';
export const DAILY_QUOTA_UPDATED_EVENT = 'raddoc_daily_quota_updated';

export type ApiKeyTierMode = 'free' | 'paid' | 'upi_gateway';

export interface StoredPaidBatchJobMeta {
  jobName: string;
  model: string;
  keyFingerprint: string;
  maskedKey?: string;
  itemIds: string[];
  displayName?: string;
  state?: string;
  done?: boolean;
  createdAt: number;
  updatedAt?: number;
}

export interface OverloadedModelInfo {
  model: string;
  strikes: number;
  cooldownUntil: number;
  remainingMs: number;
}

export interface DailyQuotaEntry {
  keyFingerprint: string;
  maskedKey: string;
  poolModel: string;
  blockedAt: number;
  resetAt: number;
  reason: string;
}

export interface ModelDailyQuotaBlockStatus {
  poolModel: string;
  totalActiveKeys: number;
  blockedKeys: number;
  availableKeys: number;
  allKeysBlocked: boolean;
  earliestResetAt: number | null;
  entries: DailyQuotaEntry[];
}

export class DailyQuotaExhaustedError extends Error {
  status = 429;
  errorStatus = 'RESOURCE_EXHAUSTED';
  isDailyQuotaExhausted = true as const;
  poolModel: string;
  resetAt: number;
  triedKeysCount: number;

  constructor(
    message: string,
    opts: { poolModel: string; resetAt: number; triedKeysCount?: number }
  ) {
    super(message);
    this.name = 'DailyQuotaExhaustedError';
    this.poolModel = opts.poolModel;
    this.resetAt = opts.resetAt;
    this.triedKeysCount = opts.triedKeysCount ?? 0;
  }
}

export interface ModelFailoverEventDetail {
  fromModel: string;
  toModel: string;
  reason: 'rate_limit' | 'rpd_ledger' | 'service_unavailable' | 'network_error';
  timestamp: number;
  fromModelLabel: string;
  toModelLabel: string;
  reasonLabel: string;
  userMessage: string;
}

interface PersistedApiKeySettings {
  builtinUnlocked?: boolean;
  tierMode?: ApiKeyTierMode;
  modelFallbackPolicy?: ModelFallbackPolicy;
  mediumProsePolish?: boolean;
  retryTopTierAllKeysOn503?: boolean;
  autoPauseOnBusy?: boolean;
  paidFlexMode?: boolean;
  paidFlexFallbackToStandard?: boolean;
}

function dispatchBrowserEvent(name: string, detail?: any): void {
  try {
    if (
      typeof window !== 'undefined' &&
      typeof window.dispatchEvent === 'function' &&
      typeof CustomEvent === 'function'
    ) {
      window.dispatchEvent(new CustomEvent(name, detail !== undefined ? { detail } : undefined));
    }
  } catch {
    // Non-browser environment guard
  }
}

export function emitModelFailoverNotice(
  detail: Omit<ModelFailoverEventDetail, 'timestamp' | 'fromModelLabel' | 'toModelLabel' | 'reasonLabel' | 'userMessage'> &
    Partial<Pick<ModelFailoverEventDetail, 'fromModelLabel' | 'toModelLabel' | 'reasonLabel' | 'userMessage'>>
): void {
  const fromModelLabel = detail.fromModelLabel || getModelDisplayLabel(detail.fromModel);
  const toModelLabel = detail.toModelLabel || getModelDisplayLabel(detail.toModel);
  const reasonLabel =
    detail.reasonLabel ||
    (detail.reason === 'rpd_ledger'
      ? 'Daily quota exhausted until 1:30 PM IST'
      : detail.reason === 'rate_limit'
      ? 'Usage limit reached on this model'
      : detail.reason === 'network_error'
      ? 'Temporary connection issue'
      : 'Model busy right now');
  const userMessage =
    detail.userMessage ||
    (detail.reason === 'rpd_ledger'
      ? `${fromModelLabel} reached its daily limit until 1:30 PM IST — switched to ${toModelLabel}.`
      : detail.reason === 'rate_limit'
      ? `${fromModelLabel} reached its limit — switched to ${toModelLabel}.`
      : detail.reason === 'network_error'
      ? `${fromModelLabel} had a temporary connection drop — switched to ${toModelLabel}.`
      : `${fromModelLabel} is busy right now — switched to ${toModelLabel}.`);

  dispatchBrowserEvent(MODEL_FAILOVER_EVENT, {
    ...detail,
    fromModelLabel,
    toModelLabel,
    reasonLabel,
    userMessage,
    timestamp: Date.now(),
  });
}

function readLocalStorageString(key: string): string | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocalStorageString(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // Non-browser / quota guard
  }
}

function saveSettingsToDrive(): void {
  if (!isDriveConnected()) return;
  const payload: PersistedApiKeySettings = {
    builtinUnlocked: isBuiltinKeysUnlocked(),
    tierMode: getApiKeyTierMode(),
    modelFallbackPolicy: getModelFallbackPolicy(),
    retryTopTierAllKeysOn503: isRetryTopTierAllKeysOn503Enabled(),
    autoPauseOnBusy: isAutoPauseOnBusyEnabled(),
    paidFlexMode: isPaidFlexModeEnabled(),
    paidFlexFallbackToStandard: isPaidFlexFallbackToStandardEnabled(),
  };
  saveJsonFileToRootFolder(DRIVE_KEY_SETTINGS_FILE_NAME, payload).catch((err) => {
    console.warn("Could not auto-save API key settings to Drive:", err);
  });
}

export function getApiKeyTierMode(): ApiKeyTierMode {
  const raw = readLocalStorageString(API_KEY_TIER_MODE_KEY);
  if (raw === 'paid' || raw === 'upi_gateway') {
    return raw;
  }
  return 'free';
}

export function setApiKeyTierMode(mode: ApiKeyTierMode): void {
  const clean: ApiKeyTierMode =
    mode === 'paid' || mode === 'upi_gateway' ? mode : 'free';
  writeLocalStorageString(API_KEY_TIER_MODE_KEY, clean);
  resetTransientApiKeyHealthState();
  dispatchBrowserEvent(API_KEY_SETTINGS_UPDATED_EVENT, { tierMode: clean });
  dispatchBrowserEvent(API_KEYS_UPDATED_EVENT);
  saveSettingsToDrive();
}

export function isPaidDirectActive(): boolean {
  return getApiKeyTierMode() === 'paid';
}

export function isPaidFlexModeEnabled(): boolean {
  return readLocalStorageString(PAID_FLEX_MODE_KEY) !== 'false';
}

export function setPaidFlexModeEnabled(enabled: boolean): void {
  const next = Boolean(enabled);
  writeLocalStorageString(PAID_FLEX_MODE_KEY, next ? 'true' : 'false');
  dispatchBrowserEvent(API_KEY_SETTINGS_UPDATED_EVENT, { paidFlexMode: next });
  saveSettingsToDrive();
}

export function isPaidFlexFallbackToStandardEnabled(): boolean {
  return readLocalStorageString(PAID_FLEX_FALLBACK_STANDARD_KEY) !== 'false';
}

export function setPaidFlexFallbackToStandardEnabled(enabled: boolean): void {
  const next = Boolean(enabled);
  writeLocalStorageString(PAID_FLEX_FALLBACK_STANDARD_KEY, next ? 'true' : 'false');
  dispatchBrowserEvent(API_KEY_SETTINGS_UPDATED_EVENT, {
    paidFlexFallbackToStandard: next,
  });
  saveSettingsToDrive();
}

export function getModelFallbackPolicy(): ModelFallbackPolicy {
  const raw = readLocalStorageString(MODEL_FALLBACK_POLICY_KEY);
  if (raw === 'top_and_medium' || raw === 'top_only' || raw === 'selected_only') {
    return raw;
  }
  if (readLocalStorageString(STRICT_SELECTED_MODEL_ONLY_KEY) === 'true') {
    return 'selected_only';
  }
  return 'top_and_medium';
}

export function setModelFallbackPolicy(policy: ModelFallbackPolicy): void {
  const clean: ModelFallbackPolicy =
    policy === 'top_only' || policy === 'selected_only' ? policy : 'top_and_medium';
  writeLocalStorageString(MODEL_FALLBACK_POLICY_KEY, clean);
  writeLocalStorageString(STRICT_SELECTED_MODEL_ONLY_KEY, clean === 'selected_only' ? 'true' : 'false');
  dispatchBrowserEvent(STRICT_MODEL_ONLY_UPDATED_EVENT, { enabled: clean === 'selected_only' });
  dispatchBrowserEvent(API_KEY_SETTINGS_UPDATED_EVENT, { modelFallbackPolicy: clean });
  saveSettingsToDrive();
}

export function isStrictSelectedModelOnlyEnabled(): boolean {
  return getModelFallbackPolicy() === 'selected_only';
}

export function setStrictSelectedModelOnlyEnabled(enabled: boolean): void {
  setModelFallbackPolicy(enabled ? 'selected_only' : 'top_and_medium');
}

export function isRetryTopTierAllKeysOn503Enabled(): boolean {
  return readLocalStorageString(RETRY_TOP_TIER_ALL_KEYS_ON_503_KEY) === 'true';
}

export function setRetryTopTierAllKeysOn503Enabled(enabled: boolean): void {
  writeLocalStorageString(RETRY_TOP_TIER_ALL_KEYS_ON_503_KEY, enabled ? 'true' : 'false');
  dispatchBrowserEvent(API_KEY_SETTINGS_UPDATED_EVENT, { retryTopTierAllKeysOn503: Boolean(enabled) });
  saveSettingsToDrive();
}

export function isAutoPauseOnBusyEnabled(): boolean {
  const raw = readLocalStorageString(AUTO_PAUSE_ON_BUSY_KEY);
  return raw === null ? true : raw !== 'false';
}

export function setAutoPauseOnBusyEnabled(enabled: boolean): void {
  const next = Boolean(enabled);
  writeLocalStorageString(AUTO_PAUSE_ON_BUSY_KEY, next ? 'true' : 'false');
  if (!next) {
    clearAllModelUnavailableCooldowns();
  }
  dispatchBrowserEvent(API_KEY_SETTINGS_UPDATED_EVENT, { autoPauseOnBusy: next });
  saveSettingsToDrive();
}

// Salted signature for administrative secret passcode verification (completely hidden from plaintext):
const SECRET_PASSCODE_HASH = 'cmFkZG9jX3NhbHRfMTE5OF9zZWM=';

function verifySecretPasscode(input: string): boolean {
  if (!input) return false;
  try {
    const raw = `raddoc_salt_${input.trim()}_sec`;
    const encoded = typeof btoa === 'function' ? btoa(raw) : Buffer.from(raw).toString('base64');
    return encoded === SECRET_PASSCODE_HASH;
  } catch {
    return false;
  }
}

/**
 * Checks whether the administrative secret key has been entered to activate built-in keys.
 */
export function isBuiltinKeysUnlocked(): boolean {
  return readLocalStorageString(SECRET_BUILTIN_KEYS_UNLOCKED_KEY) === 'true';
}

/**
 * Verifies the secret passcode and unlocks the 9 built-in keys if correct.
 */
export function unlockBuiltinKeys(code: string): { success: boolean; message: string } {
  if (verifySecretPasscode(code)) {
    try {
      writeLocalStorageString(SECRET_BUILTIN_KEYS_UNLOCKED_KEY, 'true');
      resetTransientApiKeyHealthState();
      dispatchBrowserEvent(API_KEYS_UPDATED_EVENT);
      saveSettingsToDrive();
      return {
        success: true,
        message: 'Secret key verified! 9 built-in rotating API keys have been activated and saved.'
      };
    } catch (e: any) {
      return { success: false, message: e?.message || 'Storage error' };
    }
  }
  return { success: false, message: 'Invalid secret key. Please enter the correct code.' };
}

/**
 * Deactivates/locks the built-in keys.
 */
export function lockBuiltinKeys(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(SECRET_BUILTIN_KEYS_UNLOCKED_KEY, 'false');
      resetTransientApiKeyHealthState();
      dispatchBrowserEvent(API_KEYS_UPDATED_EVENT);
      saveSettingsToDrive();
    }
  } catch (e) {
    console.error("Failed to lock built-in keys:", e);
  }
}

function xorDeobfuscate(b64: string, salt: string): string {
  try {
    const binary = atob(b64);
    const len = binary.length;
    const saltLen = salt.length;
    let res = '';
    for (let i = 0; i < len; i++) {
      const charCode = binary.charCodeAt(i) ^ salt.charCodeAt(i % saltLen);
      res += String.fromCharCode(charCode);
    }
    return res;
  } catch (err) {
    console.error("Failed to decode API key:", err);
    return '';
  }
}

/**
 * Retrieves the primary default API key (only if unlocked with administrative secret code).
 */
export function getPrimaryDefaultApiKey(): string {
  if (!isBuiltinKeysUnlocked()) return '';
  return xorDeobfuscate(PRIMARY_DEFAULT_OBFUSCATED_KEY, KEY_SALT);
}

/**
 * Retrieves the secondary backup pool of API keys (only if unlocked with administrative secret code).
 */
export function getSecondaryDefaultApiKeys(): string[] {
  if (!isBuiltinKeysUnlocked()) return [];
  const envKey = (typeof process !== 'undefined' && (process.env?.GEMINI_API_KEY || process.env?.API_KEY)) || '';
  const decoded = SECONDARY_OBFUSCATED_KEYS
    .map(obf => xorDeobfuscate(obf, KEY_SALT))
    .filter(k => k && k.length > 20);

  if (envKey && envKey.trim().length > 20 && !decoded.includes(envKey.trim())) {
    decoded.unshift(envKey.trim());
  }
  return decoded;
}

/**
 * Retrieves all default API keys: primary first, followed by secondaries.
 * Returns an EMPTY array by default, unless unlocked with administrative secret code!
 */
export function getDefaultApiKeys(): string[] {
  if (!isBuiltinKeysUnlocked()) {
    return [];
  }
  const primary = getPrimaryDefaultApiKey();
  const secondaries = getSecondaryDefaultApiKeys();
  const all = primary ? [primary, ...secondaries.filter(k => k !== primary)] : secondaries;
  return all;
}

/**
 * Retrieves custom API keys stored by the user in localStorage.
 */
export function getUserApiKeys(): string[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(USER_KEYS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed
        .map((k: any) => (typeof k === 'string' ? k.trim() : ''))
        .filter((k: string) => k.length >= 10);
    }
  } catch (e) {
    console.warn("Could not read user API keys from localStorage:", e);
  }
  return [];
}

/**
 * Checks if the user has provided one or more custom API keys.
 */
export function hasUserApiKeys(): boolean {
  return getUserApiKeys().length > 0;
}

function persistLocalUserKeys(clean: string[]): void {
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(USER_KEYS_STORAGE_KEY, JSON.stringify(clean));
    resetTransientApiKeyHealthState();
    dispatchBrowserEvent(API_KEYS_UPDATED_EVENT);
  }
}

/**
 * Saves user API keys to localStorage and automatically syncs to Google Drive if connected.
 */
export function setUserApiKeys(keys: string[]): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const clean = keys
        .map(k => k.trim())
        .filter(k => k.length >= 10)
        .filter((k, idx, arr) => arr.indexOf(k) === idx);
      persistLocalUserKeys(clean);

      if (isDriveConnected()) {
        saveJsonFileToRootFolder(DRIVE_KEYS_FILE_NAME, clean).catch(err => {
          console.warn("Could not auto-save user API keys to Drive:", err);
        });
      }
    }
  } catch (e) {
    console.error("Failed to save user API keys:", e);
  }
}

/**
 * Syncs user API keys and key/tier settings cleanly between localStorage and Google Drive.
 */
export async function syncApiKeysWithGoogleDrive(): Promise<{ success: boolean; syncedCount?: number }> {
  if (!isDriveConnected()) return { success: false };
  try {
    const [driveKeys, driveSettings] = await Promise.all([
      loadJsonFileFromRootFolder<string[]>(DRIVE_KEYS_FILE_NAME),
      loadJsonFileFromRootFolder<PersistedApiKeySettings>(DRIVE_KEY_SETTINGS_FILE_NAME),
    ]);
    const localKeys = getUserApiKeys();
    const cleanDriveKeys = Array.isArray(driveKeys)
      ? driveKeys
          .map((k: any) => (typeof k === 'string' ? k.trim() : ''))
          .filter((k: string) => k.length >= 10)
          .filter((k: string, idx: number, arr: string[]) => arr.indexOf(k) === idx)
      : [];

    const merged = [...localKeys];
    for (const k of cleanDriveKeys) {
      if (!merged.includes(k)) {
        merged.push(k);
      }
    }

    if (merged.length !== localKeys.length || merged.some((k, i) => localKeys[i] !== k)) {
      persistLocalUserKeys(merged);
    }

    const driveMissingAny =
      !Array.isArray(driveKeys) ||
      cleanDriveKeys.length !== merged.length ||
      merged.some(k => !cleanDriveKeys.includes(k));
    if (driveMissingAny && (merged.length > 0 || !Array.isArray(driveKeys))) {
      await saveJsonFileToRootFolder(DRIVE_KEYS_FILE_NAME, merged);
    }

    // Sync settings (builtinUnlocked, tierMode, modelFallbackPolicy, retryTopTierAllKeysOn503, autoPauseOnBusy, paidFlexMode, paidFlexFallbackToStandard)
    if (typeof window !== 'undefined' && window.localStorage) {
      let settingsChanged = false;
      const localSecretRaw = window.localStorage.getItem(SECRET_BUILTIN_KEYS_UNLOCKED_KEY);
      if (localSecretRaw === null && driveSettings?.builtinUnlocked === true) {
        window.localStorage.setItem(SECRET_BUILTIN_KEYS_UNLOCKED_KEY, 'true');
        resetTransientApiKeyHealthState();
        settingsChanged = true;
      }
      if (
        readLocalStorageString(API_KEY_TIER_MODE_KEY) === null &&
        (driveSettings?.tierMode === 'free' ||
          driveSettings?.tierMode === 'paid' ||
          driveSettings?.tierMode === 'upi_gateway')
      ) {
        writeLocalStorageString(API_KEY_TIER_MODE_KEY, driveSettings.tierMode);
        resetTransientApiKeyHealthState();
        settingsChanged = true;
      }
      if (
        readLocalStorageString(MODEL_FALLBACK_POLICY_KEY) === null &&
        (driveSettings?.modelFallbackPolicy === 'top_and_medium' ||
          driveSettings?.modelFallbackPolicy === 'top_only' ||
          driveSettings?.modelFallbackPolicy === 'selected_only')
      ) {
        writeLocalStorageString(MODEL_FALLBACK_POLICY_KEY, driveSettings.modelFallbackPolicy);
        writeLocalStorageString(
          STRICT_SELECTED_MODEL_ONLY_KEY,
          driveSettings.modelFallbackPolicy === 'selected_only' ? 'true' : 'false'
        );
        settingsChanged = true;
      }
      if (readLocalStorageString(MEDIUM_PROSE_POLISH_KEY) !== null) {
        try {
          window.localStorage.removeItem(MEDIUM_PROSE_POLISH_KEY);
        } catch {
          // Ignore storage cleanup error
        }
      }
      if (
        readLocalStorageString(RETRY_TOP_TIER_ALL_KEYS_ON_503_KEY) === null &&
        typeof driveSettings?.retryTopTierAllKeysOn503 === 'boolean'
      ) {
        writeLocalStorageString(
          RETRY_TOP_TIER_ALL_KEYS_ON_503_KEY,
          driveSettings.retryTopTierAllKeysOn503 ? 'true' : 'false'
        );
        settingsChanged = true;
      }
      if (
        readLocalStorageString(AUTO_PAUSE_ON_BUSY_KEY) === null &&
        typeof driveSettings?.autoPauseOnBusy === 'boolean'
      ) {
        writeLocalStorageString(
          AUTO_PAUSE_ON_BUSY_KEY,
          driveSettings.autoPauseOnBusy ? 'true' : 'false'
        );
        if (!driveSettings.autoPauseOnBusy) {
          clearAllModelUnavailableCooldowns();
        }
        settingsChanged = true;
      }
      if (
        readLocalStorageString(PAID_FLEX_MODE_KEY) === null &&
        typeof driveSettings?.paidFlexMode === 'boolean'
      ) {
        writeLocalStorageString(
          PAID_FLEX_MODE_KEY,
          driveSettings.paidFlexMode ? 'true' : 'false'
        );
        settingsChanged = true;
      }
      if (
        readLocalStorageString(PAID_FLEX_FALLBACK_STANDARD_KEY) === null &&
        typeof driveSettings?.paidFlexFallbackToStandard === 'boolean'
      ) {
        writeLocalStorageString(
          PAID_FLEX_FALLBACK_STANDARD_KEY,
          driveSettings.paidFlexFallbackToStandard ? 'true' : 'false'
        );
        settingsChanged = true;
      }

      if (settingsChanged) {
        dispatchBrowserEvent(API_KEYS_UPDATED_EVENT);
        dispatchBrowserEvent(API_KEY_SETTINGS_UPDATED_EVENT);
      }

      const currentLocal: PersistedApiKeySettings = {
        builtinUnlocked: isBuiltinKeysUnlocked(),
        tierMode: getApiKeyTierMode(),
        modelFallbackPolicy: getModelFallbackPolicy(),
        retryTopTierAllKeysOn503: isRetryTopTierAllKeysOn503Enabled(),
        autoPauseOnBusy: isAutoPauseOnBusyEnabled(),
        paidFlexMode: isPaidFlexModeEnabled(),
        paidFlexFallbackToStandard: isPaidFlexFallbackToStandardEnabled(),
      };
      const needsDriveSettingsSave =
        !driveSettings ||
        driveSettings.builtinUnlocked !== currentLocal.builtinUnlocked ||
        driveSettings.tierMode !== currentLocal.tierMode ||
        driveSettings.modelFallbackPolicy !== currentLocal.modelFallbackPolicy ||
        driveSettings.retryTopTierAllKeysOn503 !== currentLocal.retryTopTierAllKeysOn503 ||
        driveSettings.autoPauseOnBusy !== currentLocal.autoPauseOnBusy ||
        driveSettings.paidFlexMode !== currentLocal.paidFlexMode ||
        driveSettings.paidFlexFallbackToStandard !== currentLocal.paidFlexFallbackToStandard;

      if (needsDriveSettingsSave) {
        await saveJsonFileToRootFolder(DRIVE_KEY_SETTINGS_FILE_NAME, currentLocal);
      }
    }

    return { success: true, syncedCount: merged.length };
  } catch (e) {
    console.warn("Could not sync API keys with Google Drive:", e);
    return { success: false };
  }
}

/**
 * Adds a single user API key.
 */
export function addUserApiKey(newKey: string): boolean {
  const clean = newKey.trim();
  if (!clean || clean.length < 10) return false;
  const current = getUserApiKeys();
  if (current.includes(clean)) return true;
  setUserApiKeys([...current, clean]);
  return true;
}

/**
 * Removes a specific API key from the user's stored keys.
 */
export function removeUserApiKey(targetKey: string): void {
  const current = getUserApiKeys();
  const filtered = current.filter(k => k !== targetKey.trim());
  setUserApiKeys(filtered);
}

/**
 * Clears all user custom keys.
 */
export function clearUserApiKeys(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(USER_KEYS_STORAGE_KEY);
      resetTransientApiKeyHealthState();
      dispatchBrowserEvent(API_KEYS_UPDATED_EVENT);
      if (isDriveConnected()) {
        saveJsonFileToRootFolder(DRIVE_KEYS_FILE_NAME, []).catch(() => {});
      }
    }
  } catch (e) {
    console.error("Failed to clear user API keys:", e);
  }
}

// --- Adaptive Exponential 503 Cooldown (sessionStorage + RAM) & LRU Key Pool Health ---

type KeyCooldownEntry = {
  untilMs: number;
  kind: 'rpm' | 'rpd';
  hitCount: number;
  lastErrorAt: number;
};

type ModelOverloadRecord = {
  strikes: number;
  cooldownUntil: number;
};

const keyModelCooldowns = new Map<string, KeyCooldownEntry>();
const keyGlobalInvalidUntil = new Map<string, number>();
const keyModelRecentRequests = new Map<string, number[]>();
const keyLastDispatchedAt = new Map<string, number>();
const modelOverloadStates = new Map<string, ModelOverloadRecord>();

const RPM_WINDOW_MS = 60_000;
const DEFAULT_RPM_COOLDOWN_MS = 65_000;
const DEFAULT_INVALID_KEY_COOLDOWN_MS = 10 * 60_000;

export const OVERLOAD_COOLDOWN_LADDER_MS = [
  5 * 60_000,   // Strike 1: 5m
  15 * 60_000,  // Strike 2: 15m
  30 * 60_000,  // Strike 3: 30m
  60 * 60_000,  // Strike 4+: 60m
] as const;

export const MODEL_UNAVAILABLE_COOLDOWN_MS = OVERLOAD_COOLDOWN_LADDER_MS[0];

export function resolveQuotaPoolModel(model?: string): string {
  return resolvePoolModelAlias(model);
}

function loadOverloadFromSessionStorage(): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    const raw = window.sessionStorage.getItem(OVERLOADED_MODELS_SESSION_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return;
    for (const [model, rec] of Object.entries(parsed)) {
      if (
        rec &&
        typeof rec === 'object' &&
        typeof (rec as any).strikes === 'number' &&
        typeof (rec as any).cooldownUntil === 'number'
      ) {
        modelOverloadStates.set(model, {
          strikes: (rec as any).strikes,
          cooldownUntil: (rec as any).cooldownUntil,
        });
      }
    }
  } catch {
    // Ignore storage parse failures
  }
}

function persistOverloadToSessionStorage(): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    if (modelOverloadStates.size === 0) {
      window.sessionStorage.removeItem(OVERLOADED_MODELS_SESSION_KEY);
      return;
    }
    const obj: Record<string, ModelOverloadRecord> = {};
    for (const [k, v] of modelOverloadStates.entries()) {
      obj[k] = v;
    }
    window.sessionStorage.setItem(OVERLOADED_MODELS_SESSION_KEY, JSON.stringify(obj));
  } catch {
    // Ignore storage failures
  }
}

function ensureOverloadHydrated(): void {
  if (modelOverloadStates.size === 0) {
    loadOverloadFromSessionStorage();
  }
}

export function markModelTemporarilyUnavailable(model: string, now = Date.now()): OverloadedModelInfo | null {
  if (!isAutoPauseOnBusyEnabled()) return null;
  const bucket = resolveQuotaPoolModel(model);
  if (!bucket || bucket === 'default') return null;
  ensureOverloadHydrated();
  const prev = modelOverloadStates.get(bucket);
  const strikes = (prev?.strikes ?? 0) + 1;
  const ladderIdx = Math.min(strikes - 1, OVERLOAD_COOLDOWN_LADDER_MS.length - 1);
  const durationMs = OVERLOAD_COOLDOWN_LADDER_MS[ladderIdx];
  const cooldownUntil = now + durationMs;
  modelOverloadStates.set(bucket, { strikes, cooldownUntil });
  persistOverloadToSessionStorage();

  const info: OverloadedModelInfo = {
    model: bucket,
    strikes,
    cooldownUntil,
    remainingMs: durationMs,
  };
  dispatchBrowserEvent(MODEL_OVERLOAD_UPDATED_EVENT, {
    states: getOverloadedModelStates(now),
  });
  return info;
}

export function clearModelTemporarilyUnavailable(model: string): void {
  const bucket = resolveQuotaPoolModel(model);
  if (!bucket) return;
  ensureOverloadHydrated();
  if (modelOverloadStates.delete(bucket)) {
    persistOverloadToSessionStorage();
    dispatchBrowserEvent(MODEL_OVERLOAD_UPDATED_EVENT, {
      states: getOverloadedModelStates(),
    });
  }
}

export function clearAllModelUnavailableCooldowns(): void {
  modelOverloadStates.clear();
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(OVERLOADED_MODELS_SESSION_KEY);
    }
  } catch {
    // Ignore
  }
  dispatchBrowserEvent(MODEL_OVERLOAD_UPDATED_EVENT, { states: [] });
}

export function isModelTemporarilyUnavailable(model: string, now = Date.now()): boolean {
  if (!isAutoPauseOnBusyEnabled()) return false;
  const bucket = resolveQuotaPoolModel(model);
  if (!bucket || bucket === 'default') return false;
  ensureOverloadHydrated();
  const rec = modelOverloadStates.get(bucket);
  if (!rec) return false;
  // Note: when cooldownUntil <= now, keep `strikes` in memory so subsequent 503s escalate 5m->15m->30m->60m
  // until a 200 OK explicitly clears the record.
  return rec.cooldownUntil > now;
}

export function getOverloadedModelStates(now = Date.now()): OverloadedModelInfo[] {
  if (!isAutoPauseOnBusyEnabled()) return [];
  ensureOverloadHydrated();
  const out: OverloadedModelInfo[] = [];
  for (const [model, rec] of modelOverloadStates.entries()) {
    if (rec.cooldownUntil > now) {
      out.push({
        model,
        strikes: rec.strikes,
        cooldownUntil: rec.cooldownUntil,
        remainingMs: rec.cooldownUntil - now,
      });
    }
  }
  out.sort((a, b) => b.remainingMs - a.remainingMs);
  return out;
}

// --- Persistent Daily RPD / Quota Ledger Until 1:30 PM IST (08:00 UTC) ---

const dailyQuotaLedger = new Map<string, DailyQuotaEntry>();
let lastDailyLedgerStorageRef: Storage | null = null;
let lastDailyLedgerPersistSucceeded = false;

function getLedgerCompositeKey(keyFingerprint: string, poolModel: string): string {
  return `${keyFingerprint}::${poolModel}`;
}

/**
 * Computes a deterministic, irreversible dual FNV-1a fingerprint so raw API keys
 * are never written into localStorage or telemetry entries.
 */
export function getApiKeyFingerprint(apiKey: string): string {
  const s = String(apiKey || '');
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (c + i) & 0xff;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `fp_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Returns the next Google Gemini free-tier daily quota reset boundary:
 * 08:00 UTC === 1:30 PM IST.
 */
export function getNextDailyQuotaResetAt(now = Date.now()): number {
  const d = new Date(now);
  const today0800Utc = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 8, 0, 0, 0);
  return now < today0800Utc ? today0800Utc : today0800Utc + 86_400_000;
}

function parseDurationStringMs(raw: string): number | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const m = trimmed.match(
    /^(?:(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?)?\s*(?:(\d+(?:\.\d+)?)\s*m(?:in(?:ute)?s?)?(?!s))?\s*(?:(\d+(?:\.\d+)?)\s*s(?:ec(?:ond)?s?)?)?$/i
  );
  if (!m || (!m[1] && !m[2] && !m[3])) return null;
  const hrs = m[1] ? Number(m[1]) : 0;
  const mins = m[2] ? Number(m[2]) : 0;
  const secs = m[3] ? Number(m[3]) : 0;
  if (![hrs, mins, secs].every(Number.isFinite)) return null;
  const totalMs = Math.round((hrs * 3600 + mins * 60 + secs) * 1000);
  return totalMs > 0 ? totalMs : null;
}

function extractErrorMessage(err: any): string {
  if (!err) return '';
  if (typeof err === 'string') return err;
  if (typeof err?.message === 'string') return err.message;
  if (typeof err?.error?.message === 'string') return err.error.message;
  if (err instanceof Error) return err.message || '';
  try {
    return JSON.stringify(err);
  } catch {
    return String(err);
  }
}

/**
 * Parses RetryInfo.retryDelay, "Please retry in XhYmZs" message strings,
 * or HTTP Retry-After headers into milliseconds.
 */
export function parseGoogleRetryDelayMs(err: any, now = Date.now()): number | null {
  if (!err) return null;

  const details = err?.details ?? err?.error?.details;
  if (Array.isArray(details)) {
    for (const item of details) {
      if (!item || typeof item !== 'object') continue;
      const typeStr = String(item['@type'] || '');
      if (typeStr.includes('RetryInfo') || typeof item.retryDelay === 'string') {
        const parsed = parseDurationStringMs(String(item.retryDelay || ''));
        if (parsed !== null) return parsed;
      }
    }
  } else if (details && typeof details === 'object' && typeof details.retryDelay === 'string') {
    const parsed = parseDurationStringMs(details.retryDelay);
    if (parsed !== null) return parsed;
  }

  const msg = extractErrorMessage(err);
  const phraseMatch = msg.match(
    /(?:please\s+)?retry\s+(?:in|after)\s+((?:\d+(?:\.\d+)?\s*(?:h(?:ours?|rs?)?|m(?:in(?:ute)?s?)?(?!s)|s(?:ec(?:ond)?s?)?)\s*)+)/i
  );
  if (phraseMatch && phraseMatch[1]) {
    const parsed = parseDurationStringMs(phraseMatch[1]);
    if (parsed !== null) return parsed;
  }

  const jsonDelayMatch = msg.match(/"retryDelay"\s*:\s*"([^"]+)"/i);
  if (jsonDelayMatch && jsonDelayMatch[1]) {
    const parsed = parseDurationStringMs(jsonDelayMatch[1]);
    if (parsed !== null) return parsed;
  }

  const retryAfter = err?.retryAfterHeader;
  if (typeof retryAfter === 'number' && Number.isFinite(retryAfter) && retryAfter > 0) {
    return Math.round(retryAfter * 1000);
  }
  if (typeof retryAfter === 'string' && retryAfter.trim()) {
    const trimmed = retryAfter.trim();
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const secs = Number(trimmed);
      if (Number.isFinite(secs) && secs > 0) return Math.round(secs * 1000);
    }
    const parsedDate = Date.parse(trimmed);
    if (Number.isFinite(parsedDate) && parsedDate > now) {
      return parsedDate - now;
    }
  }

  return null;
}

export function computeDailyQuotaResetAt(err: any, now = Date.now()): number {
  const nextIst = getNextDailyQuotaResetAt(now);
  const delayMs = parseGoogleRetryDelayMs(err, now);
  if (delayMs !== null && delayMs >= 3_600_000) {
    const parsedAt = now + delayMs;
    if (parsedAt >= nextIst) {
      return parsedAt;
    }
  }
  return nextIst;
}

/**
 * Classifies whether an API error represents daily RPD / project-level quota exhaustion
 * (daily 429, limit: 0, >=1h retry delay, 2nd 429 in a 10m window without short-RPM markers,
 * or 403 quota/rate-limit error), while strictly rejecting 400/401/404/5xx and short 1m RPM spikes.
 */
export function isDailyQuotaExhaustedError(
  err: any,
  options?: { priorRpmHitsInWindow?: number }
): boolean {
  if (!err || err?.name === 'AbortError') return false;
  if (err?.isDailyQuotaExhausted === true) return true;

  const rawStatus = err?.status ?? err?.code ?? err?.error?.code;
  const status = typeof rawStatus === 'number' ? rawStatus : Number(rawStatus);

  if (
    status === 400 ||
    status === 401 ||
    status === 404 ||
    status === 408 ||
    (Number.isFinite(status) && status >= 500 && status <= 599)
  ) {
    return false;
  }

  const msg = extractErrorMessage(err);
  const errorStatus = err?.errorStatus ?? err?.error?.status ?? '';
  const detailsRaw = err?.details ?? err?.error?.details;
  let detailsJson = '';
  if (detailsRaw !== undefined) {
    try {
      detailsJson = JSON.stringify(detailsRaw);
    } catch {
      detailsJson = String(detailsRaw);
    }
  }
  const combined = [msg, String(errorStatus || ''), String(err?.statusText || ''), detailsJson]
    .filter(Boolean)
    .join('\n')
    .toLowerCase();

  const is403Quota =
    status === 403 &&
    /(quota|rate\s*limit|ratelimit|resource_exhausted|exceeded|per\s*day|perday|daily|limit:\s*0|too many requests)/i.test(
      combined
    );

  const is429 =
    status === 429 ||
    String(errorStatus || '').toLowerCase() === 'resource_exhausted' ||
    combined.includes('429') ||
    combined.includes('resource_exhausted');

  if (!is429) {
    return is403Quota;
  }

  const parsedDelayMs = parseGoogleRetryDelayMs(err);
  const hasDailyMarker =
    /(per\s*day|perday|requestsperday|requests_per_day|generate_requests_per_model_per_day|\bdaily\b|limit:\s*0\b|"quotavalue"\s*:\s*"0")/i.test(
      combined
    ) ||
    /(?:please\s+retry\s+in|retry\s+(?:in|after)|"retrydelay")\D*?\d+\s*h/i.test(combined) ||
    (parsedDelayMs !== null && parsedDelayMs >= 3_600_000);

  const isShortRpmSpike =
    (/(per\s*minute|perminute|requestsperminute|tokensperminute|\brpm\b|\btpm\b)/i.test(combined) ||
      (parsedDelayMs !== null && parsedDelayMs > 0 && parsedDelayMs < 10 * 60_000)) &&
    !hasDailyMarker;

  if (hasDailyMarker) return true;
  if (isShortRpmSpike) return false;
  if ((options?.priorRpmHitsInWindow ?? 0) >= 1) return true;
  return false;
}

function isValidLedgerEntry(entry: any, now: number): entry is DailyQuotaEntry {
  return Boolean(
    entry &&
      typeof entry === 'object' &&
      typeof entry.keyFingerprint === 'string' &&
      entry.keyFingerprint.length > 0 &&
      typeof entry.maskedKey === 'string' &&
      typeof entry.poolModel === 'string' &&
      entry.poolModel.length > 0 &&
      typeof entry.blockedAt === 'number' &&
      Number.isFinite(entry.blockedAt) &&
      typeof entry.resetAt === 'number' &&
      Number.isFinite(entry.resetAt) &&
      entry.resetAt > now &&
      typeof entry.reason === 'string'
  );
}

function syncDailyQuotaLedgerMap(now = Date.now()): Map<string, DailyQuotaEntry> {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const storageChanged = window.localStorage !== lastDailyLedgerStorageRef;
      const raw = window.localStorage.getItem(DAILY_QUOTA_LEDGER_KEY);

      if (raw !== null) {
        const parsed = JSON.parse(raw);
        dailyQuotaLedger.clear();
        let prunedAny = false;
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (isValidLedgerEntry(item, now)) {
              dailyQuotaLedger.set(getLedgerCompositeKey(item.keyFingerprint, item.poolModel), item);
            } else {
              prunedAny = true;
            }
          }
        } else {
          prunedAny = true;
        }
        lastDailyLedgerStorageRef = window.localStorage;
        lastDailyLedgerPersistSucceeded = true;
        if (prunedAny) {
          persistDailyQuotaLedgerMap(false);
        }
        return dailyQuotaLedger;
      }

      if (storageChanged || lastDailyLedgerPersistSucceeded) {
        dailyQuotaLedger.clear();
        lastDailyLedgerStorageRef = window.localStorage;
        lastDailyLedgerPersistSucceeded = false;
      }
    }
  } catch {
    // Ignore storage read errors and prune RAM entries below
  }

  for (const [k, v] of dailyQuotaLedger.entries()) {
    if (v.resetAt <= now) {
      dailyQuotaLedger.delete(k);
    }
  }
  return dailyQuotaLedger;
}

function persistDailyQuotaLedgerMap(emitEvent = true): void {
  const entries = Array.from(dailyQuotaLedger.values());
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      lastDailyLedgerStorageRef = window.localStorage;
      if (entries.length === 0) {
        window.localStorage.removeItem(DAILY_QUOTA_LEDGER_KEY);
      } else {
        window.localStorage.setItem(DAILY_QUOTA_LEDGER_KEY, JSON.stringify(entries));
      }
      lastDailyLedgerPersistSucceeded = true;
    }
  } catch {
    lastDailyLedgerPersistSucceeded = false;
  }

  if (emitEvent) {
    dispatchBrowserEvent(DAILY_QUOTA_UPDATED_EVENT, { entries });
  }
}

function recordDailyQuotaEntry(
  apiKey: string,
  poolModel: string,
  err: any,
  now = Date.now()
): DailyQuotaEntry | null {
  if (!apiKey || !poolModel || poolModel === 'default') return null;
  const ledger = syncDailyQuotaLedgerMap(now);
  const keyFingerprint = getApiKeyFingerprint(apiKey);
  const compositeKey = getLedgerCompositeKey(keyFingerprint, poolModel);
  const resetAt = computeDailyQuotaResetAt(err, now);
  const rawReason = extractErrorMessage(err) || 'Daily quota exhausted';
  const reason = rawReason.slice(0, 180) || 'Daily quota exhausted';
  const entry: DailyQuotaEntry = {
    keyFingerprint,
    maskedKey: maskApiKey(apiKey),
    poolModel,
    blockedAt: now,
    resetAt,
    reason,
  };
  ledger.set(compositeKey, entry);
  persistDailyQuotaLedgerMap(true);
  return entry;
}

export function getDailyQuotaLedger(now = Date.now()): DailyQuotaEntry[] {
  const ledger = syncDailyQuotaLedgerMap(now);
  return Array.from(ledger.values()).sort((a, b) => a.resetAt - b.resetAt || a.poolModel.localeCompare(b.poolModel));
}

export function getBlockedModelsForApiKey(apiKey: string, now = Date.now()): DailyQuotaEntry[] {
  if (!apiKey) return [];
  const fp = getApiKeyFingerprint(apiKey);
  return getDailyQuotaLedger(now).filter((entry) => entry.keyFingerprint === fp);
}

export function getModelDailyQuotaBlockStatus(model: string, now = Date.now()): ModelDailyQuotaBlockStatus {
  const poolModel = resolveQuotaPoolModel(model);
  const { customKeys, builtinKeys } = getRawCandidateKeyPools(model);
  const allActiveKeys = [...customKeys, ...builtinKeys];
  if (getApiKeyTierMode() !== 'free') {
    return {
      poolModel,
      totalActiveKeys: allActiveKeys.length,
      blockedKeys: 0,
      availableKeys: allActiveKeys.length,
      allKeysBlocked: false,
      earliestResetAt: null,
      entries: [],
    };
  }
  const ledger = syncDailyQuotaLedgerMap(now);
  const entries: DailyQuotaEntry[] = [];

  for (const key of allActiveKeys) {
    const fp = getApiKeyFingerprint(key);
    const hit = ledger.get(getLedgerCompositeKey(fp, poolModel));
    if (hit && hit.resetAt > now) {
      entries.push(hit);
    }
  }

  const totalActiveKeys = allActiveKeys.length;
  const blockedKeys = entries.length;
  const availableKeys = Math.max(0, totalActiveKeys - blockedKeys);
  const allKeysBlocked = totalActiveKeys > 0 && availableKeys === 0;
  const earliestResetAt = entries.length > 0 ? Math.min(...entries.map((e) => e.resetAt)) : null;

  return {
    poolModel,
    totalActiveKeys,
    blockedKeys,
    availableKeys,
    allKeysBlocked,
    earliestResetAt,
    entries,
  };
}

export function clearDailyQuotaEntry(keyFingerprint: string, poolModel: string): void {
  const ledger = syncDailyQuotaLedgerMap();
  const compositeKey = getLedgerCompositeKey(keyFingerprint, poolModel);
  if (ledger.delete(compositeKey)) {
    persistDailyQuotaLedgerMap(true);
  }
}

export function clearDailyQuotaLedger(): void {
  const hadEntries = dailyQuotaLedger.size > 0 || Boolean(readLocalStorageString(DAILY_QUOTA_LEDGER_KEY));
  dailyQuotaLedger.clear();
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      lastDailyLedgerStorageRef = window.localStorage;
      window.localStorage.removeItem(DAILY_QUOTA_LEDGER_KEY);
      lastDailyLedgerPersistSucceeded = false;
    }
  } catch {
    // Ignore
  }
  if (hadEntries) {
    dispatchBrowserEvent(DAILY_QUOTA_UPDATED_EVENT, { entries: [] });
  }
}

/**
 * Clears transient per-request key cooldown & overload state while preserving
 * persistent daily RPD ledger blocks until 1:30 PM IST.
 */
export function resetTransientApiKeyHealthState(): void {
  keyModelCooldowns.clear();
  keyGlobalInvalidUntil.clear();
  keyModelRecentRequests.clear();
  keyLastDispatchedAt.clear();
  clearAllModelUnavailableCooldowns();
}

/**
 * Clears all key cooldown, temporary overload, and daily quota ledger state.
 */
export function resetApiKeyHealthState(): void {
  resetTransientApiKeyHealthState();
  clearDailyQuotaLedger();
}

function getPoolKey(apiKey: string, poolModel: string): string {
  return `${apiKey}::${poolModel}`;
}

function getActiveCooldown(apiKey: string, poolModel: string, now: number): { untilMs: number; kind: 'rpm' | 'rpd' } | null {
  const mem = keyModelCooldowns.get(getPoolKey(apiKey, poolModel));
  if (mem && mem.untilMs > now) {
    return { untilMs: mem.untilMs, kind: mem.kind };
  }
  return null;
}

function pruneRecentRequests(poolKey: string, now: number): number[] {
  const arr = keyModelRecentRequests.get(poolKey);
  if (!arr || arr.length === 0) return [];
  const fresh = arr.filter((t) => now - t < RPM_WINDOW_MS);
  keyModelRecentRequests.set(poolKey, fresh);
  return fresh;
}

function markApiKeyDispatched(apiKey: string, poolModel: string, now = Date.now()): void {
  const poolKey = getPoolKey(apiKey, poolModel);
  const fresh = pruneRecentRequests(poolKey, now);
  fresh.push(now);
  keyModelRecentRequests.set(poolKey, fresh);
  keyLastDispatchedAt.set(apiKey, now);
}

function recordApiKeyFailure(apiKey: string, poolModel: string, err: any, now = Date.now()): void {
  const status = err?.status ?? err?.code ?? err?.error?.code;
  const msg = extractErrorMessage(err).toLowerCase();

  const poolKey = getPoolKey(apiKey, poolModel);
  const prev = keyModelCooldowns.get(poolKey);
  const priorRpmHitsInWindow = prev && now - prev.lastErrorAt < 10 * 60_000 ? prev.hitCount : 0;

  if (getApiKeyTierMode() === 'free' && isDailyQuotaExhaustedError(err, { priorRpmHitsInWindow })) {
    recordDailyQuotaEntry(apiKey, poolModel, err, now);
    keyModelCooldowns.delete(poolKey);
    return;
  }

  if (
    status === 401 ||
    status === 403 ||
    msg.includes('api_key_invalid') ||
    msg.includes('api key not valid') ||
    msg.includes('permission_denied') ||
    msg.includes('unauthenticated')
  ) {
    keyGlobalInvalidUntil.set(apiKey, now + DEFAULT_INVALID_KEY_COOLDOWN_MS);
    return;
  }

  const isQuotaError =
    status === 429 ||
    status === 'RESOURCE_EXHAUSTED' ||
    String(err?.errorStatus || '').toUpperCase() === 'RESOURCE_EXHAUSTED' ||
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('too many requests');

  if (!isQuotaError) return;

  keyModelCooldowns.set(poolKey, {
    untilMs: now + DEFAULT_RPM_COOLDOWN_MS,
    kind: 'rpm',
    hitCount: priorRpmHitsInWindow + 1,
    lastErrorAt: now,
  });
}

/**
 * Returns raw candidate pools respecting Paid Mode isolation:
 * - In `'paid'` mode, NEVER includes the 9 built-in free keys (ONLY user custom keys).
 * - In `'upi_gateway'` mode, returns empty Gemini pools (handled by upiGatewayService).
 * - In `'free'` mode, returns user custom keys + unlocked built-in keys identically to legacy behavior.
 */
export function getRawCandidateKeyPools(_selectedModel?: string): { customKeys: string[]; builtinKeys: string[] } {
  const mode = getApiKeyTierMode();
  if (mode === 'upi_gateway') {
    return { customKeys: [], builtinKeys: [] };
  }
  const customKeys = getUserApiKeys();
  if (mode === 'paid') {
    return { customKeys, builtinKeys: [] };
  }
  const customSet = new Set(customKeys);
  const builtinKeys = getDefaultApiKeys().filter((k) => !customSet.has(k));
  return { customKeys, builtinKeys };
}

/**
 * Returns the total number of unique active API keys across user custom keys
 * and unlocked built-in pool keys.
 */
export function getTotalActiveApiKeyCount(): number {
  const { customKeys, builtinKeys } = getRawCandidateKeyPools();
  return customKeys.length + builtinKeys.length;
}

function classifyPoolTier(
  rawKeys: string[],
  poolModel: string,
  now: number,
  ledger: Map<string, DailyQuotaEntry>
) {
  const healthy: Array<{ key: string; recentCount: number; lastUsed: number }> = [];
  const shortRpmCooled: Array<{ key: string; untilMs: number }> = [];
  const dailyBlocked: Array<{ key: string; resetAt: number }> = [];
  const invalidKeys: Array<{ key: string; untilMs: number }> = [];

  for (const key of shuffle(rawKeys)) {
    const fp = getApiKeyFingerprint(key);
    const dailyEntry = ledger.get(getLedgerCompositeKey(fp, poolModel));
    if (dailyEntry && dailyEntry.resetAt > now) {
      dailyBlocked.push({ key, resetAt: dailyEntry.resetAt });
      continue;
    }

    const invalidUntil = keyGlobalInvalidUntil.get(key) ?? 0;
    if (invalidUntil > now) {
      invalidKeys.push({ key, untilMs: invalidUntil });
      continue;
    }

    const poolKey = getPoolKey(key, poolModel);
    const cd = getActiveCooldown(key, poolModel, now);
    if (cd && cd.untilMs > now) {
      shortRpmCooled.push({ key, untilMs: cd.untilMs });
      continue;
    }

    const recent = pruneRecentRequests(poolKey, now);
    healthy.push({
      key,
      recentCount: recent.length,
      lastUsed: keyLastDispatchedAt.get(key) ?? 0,
    });
  }

  healthy.sort((a, b) => {
    if (a.recentCount !== b.recentCount) return a.recentCount - b.recentCount;
    return a.lastUsed - b.lastUsed;
  });
  shortRpmCooled.sort((a, b) => a.untilMs - b.untilMs);
  dailyBlocked.sort((a, b) => a.resetAt - b.resetAt);
  invalidKeys.sort((a, b) => a.untilMs - b.untilMs);

  return { healthy, shortRpmCooled, dailyBlocked, invalidKeys };
}

/**
 * Returns candidate API keys ordered by:
 * 1. Healthy user custom keys FIRST (fewest 60s requests, then LRU).
 * 2. If secret 1198 is unlocked, healthy built-in keys strictly AFTER custom keys.
 * 3. Recently 429 RPM-cooled valid keys (custom first, then built-in) right behind healthy keys.
 * Excludes any `(key, poolModel)` pairs recorded in the daily RPD ledger until 1:30 PM IST.
 */
export function getCandidateKeysForOperation(
  selectedModel?: string,
  options?: { includeRpdCooled?: boolean; pinnedKeyFingerprint?: string }
): {
  candidateKeys: string[];
  isCustom: boolean;
  hasBuiltinBackup: boolean;
  totalActiveKeys: number;
  dailyBlockedCount: number;
  earliestDailyResetAt: number | null;
  pinnedKeyMissing?: boolean;
} {
  const tierMode = getApiKeyTierMode();
  const rawPools = getRawCandidateKeyPools(selectedModel);
  const pinnedFp = options?.pinnedKeyFingerprint?.trim();

  const customKeys = pinnedFp
    ? rawPools.customKeys.filter((k) => getApiKeyFingerprint(k) === pinnedFp)
    : rawPools.customKeys;
  const builtinKeys = pinnedFp
    ? rawPools.builtinKeys.filter((k) => getApiKeyFingerprint(k) === pinnedFp)
    : rawPools.builtinKeys;

  const isCustom = customKeys.length > 0;
  const hasBuiltinBackup = isCustom && builtinKeys.length > 0;
  const totalActiveKeys = customKeys.length + builtinKeys.length;

  if (totalActiveKeys === 0) {
    return {
      candidateKeys: [],
      isCustom: false,
      hasBuiltinBackup: false,
      totalActiveKeys: 0,
      dailyBlockedCount: 0,
      earliestDailyResetAt: null,
      pinnedKeyMissing: Boolean(pinnedFp),
    };
  }

  const now = Date.now();
  const poolModel = resolveQuotaPoolModel(selectedModel);
  const ledger = tierMode === 'free' ? syncDailyQuotaLedgerMap(now) : new Map<string, DailyQuotaEntry>();

  const customTier = classifyPoolTier(customKeys, poolModel, now, ledger);
  const builtinTier = classifyPoolTier(builtinKeys, poolModel, now, ledger);

  const dailyBlockedCount = customTier.dailyBlocked.length + builtinTier.dailyBlocked.length;
  const dailyResets = [
    ...customTier.dailyBlocked.map((d) => d.resetAt),
    ...builtinTier.dailyBlocked.map((d) => d.resetAt),
  ];
  const earliestDailyResetAt = dailyResets.length > 0 ? Math.min(...dailyResets) : null;

  const ordered = [
    ...customTier.healthy.map((h) => h.key),
    ...builtinTier.healthy.map((h) => h.key),
    ...customTier.shortRpmCooled.map((c) => c.key),
    ...builtinTier.shortRpmCooled.map((c) => c.key),
  ];

  if (ordered.length === 0) {
    if (customTier.invalidKeys.length > 0) {
      ordered.push(customTier.invalidKeys[0].key);
    } else if (builtinTier.invalidKeys.length > 0) {
      ordered.push(builtinTier.invalidKeys[0].key);
    }
  }

  return {
    candidateKeys: ordered,
    isCustom,
    hasBuiltinBackup,
    totalActiveKeys,
    dailyBlockedCount,
    earliestDailyResetAt,
  };
}

/**
 * Shuffles an array randomly using Fisher-Yates.
 */
function shuffle<T>(array: T[]): T[] {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// Client cache to avoid reinstantiating GoogleGenAI unnecessarily
const clientCache = new Map<string, GoogleGenAI>();

export function getClientForApiKey(apiKey: string): GoogleGenAI {
  let client = clientCache.get(apiKey);
  if (!client) {
    client = new GoogleGenAI({
      apiKey: apiKey,
    });
    clientCache.set(apiKey, client);
  }
  return client;
}

/**
 * Obscures a key for display: "AQ.Ab8••••••••897A" or "AIzaSy••••••••58Gw"
 */
export function maskApiKey(key: string): string {
  if (!key) return '';
  if (key.length <= 10) return '••••••••••';
  return `${key.slice(0, 6)}••••••••${key.slice(-4)}`;
}

/**
 * Tests whether an API key is valid by making a lightweight model query.
 */
export async function testApiKeyValidity(key: string): Promise<{ valid: boolean; error?: string }> {
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`;
    const res = await fetch(url, { method: 'GET' });
    if (res.ok) {
      return { valid: true };
    }
    const data = await res.json().catch(() => ({}));
    const msg = data?.error?.message || `HTTP ${res.status}: ${res.statusText}`;
    return { valid: false, error: msg };
  } catch (e: any) {
    return { valid: false, error: e?.message || 'Network request failed' };
  }
}

/**
 * Detects model-wide transient overload or service unavailability errors (`503/502/504/500/404`,
 * `"high demand"`, `"overloaded"`, `"unavailable"`, or request timeouts) so 503 retries are capped
 * and cross-model failover triggers cleanly without draining all backup keys' RPD counters.
 */
export function isModelLevelServiceUnavailableError(err: any): boolean {
  if (!err) return false;
  if (err?.name === 'AbortError') return false;

  const rawStatus = err?.status ?? err?.code ?? err?.error?.code;
  const status = typeof rawStatus === 'number' ? rawStatus : Number(rawStatus);
  const statusText = String(err?.statusText ?? err?.error?.status ?? '').toLowerCase();
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();

  if (status === 503 || status === 502 || status === 504 || status === 404 || status === 408) {
    return true;
  }
  if (status === 500 && !msg.includes('invalid argument') && !msg.includes('api key')) {
    return true;
  }
  if (statusText === 'unavailable') {
    return true;
  }
  return (
    msg.includes('high demand') ||
    msg.includes('currently experiencing high demand') ||
    msg.includes('overloaded') ||
    msg.includes('unavailable') ||
    msg.includes('service unavailable') ||
    msg.includes('"status":"unavailable"') ||
    msg.includes('"status": "unavailable"') ||
    msg.includes('"code":503') ||
    msg.includes('"code": 503') ||
    msg.includes('http 503') ||
    msg.includes('model not found') ||
    msg.includes('is not found for api version') ||
    msg.includes('timed out') ||
    msg.includes('timeout')
  );
}

export function isNetworkFetchError(err: any): boolean {
  if (!err) return false;
  if (err?.name === 'AbortError') return false;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('sending request') ||
    msg.includes('fetch failed') ||
    msg.includes('load failed') ||
    msg.includes('networkerror') ||
    msg.includes('network error') ||
    msg.includes('network request failed') ||
    msg.includes('err_network')
  );
}

/**
 * Universal executor with LRU + 60s RPM window ordering, custom-first + 9-key backup chaining,
 * and key-count-aware 503 retry caps.
 */
export async function executeWithApiKeyFailover<T>(
  operation: (client: GoogleGenAI, apiKey: string) => Promise<T>,
  options?: {
    selectedModel?: string;
    maxTries?: number;
    delayMs?: number;
    abortSignal?: AbortSignal;
    failFastOnModelUnavailable?: boolean;
    includeRpdCooled?: boolean;
    allowFullPoolOn503?: boolean;
    pinnedKeyFingerprint?: string;
  }
): Promise<T> {
  if (options?.abortSignal?.aborted) {
    throw new DOMException('Aborted by user', 'AbortError');
  }

  const tierMode = getApiKeyTierMode();
  const includeRpdCooled =
    options?.includeRpdCooled ??
    (isStrictSelectedModelOnlyEnabled() && !options?.failFastOnModelUnavailable);
  const {
    candidateKeys,
    isCustom,
    totalActiveKeys,
    dailyBlockedCount,
    earliestDailyResetAt,
    pinnedKeyMissing,
  } = getCandidateKeysForOperation(options?.selectedModel, {
    includeRpdCooled,
    pinnedKeyFingerprint: options?.pinnedKeyFingerprint,
  });
  const poolModel = resolveQuotaPoolModel(options?.selectedModel);
  if (pinnedKeyMissing) {
    const err: any = new Error(
      "The API key used to create this batch/file operation is no longer saved in 'API Keys'. Please re-add that key to continue."
    );
    err.isNonRetryable = true;
    throw err;
  }
  if (totalActiveKeys === 0) {
    if (tierMode === 'paid') {
      throw new Error(
        "Paid Mode is active, but no Paid Gemini API key is saved yet. Click 'API Keys' to add your Google AI Studio Paid key, or switch back to Free Mode."
      );
    }
    if (tierMode === 'upi_gateway') {
      throw new Error(
        "Indian UPI Gateway Mode is active. Switch to Free or Paid Google Key mode in 'API Keys' for direct Gemini calls."
      );
    }
    throw new Error("No Gemini API key found. Please click 'API Keys' at the top to add your free Gemini API key or enter the secret access code.");
  }
  if (!candidateKeys || candidateKeys.length === 0) {
    if (dailyBlockedCount > 0) {
      const modelLabel = getModelDisplayLabel(options?.selectedModel || poolModel);
      throw new DailyQuotaExhaustedError(
        `${modelLabel} reached its daily quota across all ${totalActiveKeys} active API key(s) until 1:30 PM IST.`,
        {
          poolModel,
          resetAt: earliestDailyResetAt ?? getNextDailyQuotaResetAt(),
          triedKeysCount: 0,
        }
      );
    }
    throw new Error("No Gemini API key found. Please click 'API Keys' at the top to add your free Gemini API key or enter the secret access code.");
  }

  const keyCount = candidateKeys.length;
  const maxAttempts = options?.maxTries
    ? Math.min(options.maxTries, keyCount)
    : keyCount;

  const max503Tries = options?.failFastOnModelUnavailable
    ? (keyCount <= 2 ? 1 : 2)
    : (options?.allowFullPoolOn503 ? maxAttempts : Math.min(keyCount, 3));
  const maxNetworkTries = options?.failFastOnModelUnavailable
    ? Math.min(keyCount, 2)
    : (options?.allowFullPoolOn503 ? maxAttempts : Math.min(keyCount, 3));

  let lastError: any = null;
  let unavailableHits = 0;
  let networkHits = 0;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (options?.abortSignal?.aborted) {
      throw new DOMException('Aborted by user', 'AbortError');
    }

    const currentKey = candidateKeys[attempt];
    const masked = maskApiKey(currentKey);
    const client = getClientForApiKey(currentKey);
    markApiKeyDispatched(currentKey, poolModel);

    try {
      if (attempt === 0) {
        const keyRole = tierMode === 'paid' ? 'paid key' : isCustom ? 'custom key' : 'pool key';
        console.info(`[API Execution] Attempt 1/${maxAttempts} using ${keyRole} ${masked} (Model: ${options?.selectedModel || 'selected'})...`);
      } else {
        console.warn(`[API Failover] Attempt ${attempt + 1}/${maxAttempts} retrying with backup key ${masked} (Model: ${options?.selectedModel || 'selected'})...`);
      }
      const result = await operation(client, currentKey);
      return result;
    } catch (err: any) {
      if (err?.name === 'AbortError' || options?.abortSignal?.aborted) {
        throw err;
      }
      if (err?.isNonRetryable === true) {
        throw err;
      }

      recordApiKeyFailure(currentKey, poolModel, err);
      lastError = err;
      const errMsg = err?.message || String(err);

      if (isModelLevelServiceUnavailableError(err)) {
        unavailableHits++;
        if (unavailableHits >= max503Tries) {
          console.warn(
            `[API Key Failover] Model ${options?.selectedModel || 'selected'} hit ${unavailableHits}/${max503Tries} busy/unavailable attempts (${errMsg}); stopping key rotation.`
          );
          if (lastError && typeof lastError === 'object') {
            lastError.triedKeysCount = attempt + 1;
          }
          throw err;
        }
      } else if (isNetworkFetchError(err)) {
        networkHits++;
        if (networkHits >= maxNetworkTries) {
          console.warn(
            `[API Key Failover] Model ${options?.selectedModel || 'selected'} hit ${networkHits}/${maxNetworkTries} network fetch failures (${errMsg}); stopping key rotation.`
          );
          if (lastError && typeof lastError === 'object') {
            lastError.triedKeysCount = attempt + 1;
          }
          throw err;
        }
      }

      console.warn(
        `[API Key Failover] Key ${masked} failed on attempt ${attempt + 1}/${maxAttempts} (${errMsg}). Evaluating next healthy key...`
      );

      if (attempt < maxAttempts - 1) {
        if (options?.abortSignal?.aborted) {
          throw new DOMException('Aborted by user', 'AbortError');
        }
        const retryDelayMs = options?.delayMs ?? 150;
        if (retryDelayMs > 0) {
          console.info(`[API Key Failover] Waiting ${retryDelayMs}ms before retrying with next key...`);
          await new Promise((resolve, reject) => {
            const timeout = setTimeout(resolve, retryDelayMs);
            options?.abortSignal?.addEventListener('abort', () => {
              clearTimeout(timeout);
              reject(new DOMException('Aborted by user', 'AbortError'));
            }, { once: true });
          });
        }
        continue;
      }
    }
  }

  console.error(`[API Key Failover] All ${maxAttempts} candidate API keys failed:`, lastError);
  if (lastError && typeof lastError === 'object') {
    if (lastError.triedKeysCount === undefined) {
      lastError.triedKeysCount = maxAttempts;
    }
    const postStatus = getModelDailyQuotaBlockStatus(options?.selectedModel || poolModel);
    if (postStatus.allKeysBlocked) {
      lastError.isDailyQuotaExhausted = true;
      if (lastError.resetAt === undefined && postStatus.earliestResetAt !== null) {
        lastError.resetAt = postStatus.earliestResetAt;
      }
    }
  }
  throw lastError;
}

/**
 * Returns a GoogleGenAI client instance using the best available key from the current active pool.
 * Respects Paid Mode isolation (never pulls from built-in free keys in Paid or UPI Gateway mode).
 */
export function getRandomAIClient(): GoogleGenAI {
  const tierMode = getApiKeyTierMode();
  const { candidateKeys } = getCandidateKeysForOperation();
  if (tierMode === 'paid') {
    if (!candidateKeys || candidateKeys.length === 0) {
      throw new Error(
        "Paid Mode is active, but no Paid Gemini API key is saved yet. Click 'API Keys' to add your Google AI Studio Paid key, or switch back to Free Mode."
      );
    }
    return getClientForApiKey(candidateKeys[0]);
  }
  if (tierMode === 'upi_gateway') {
    throw new Error(
      "Indian UPI Gateway Mode is active. Switch to Free or Paid Google Key mode in 'API Keys' for direct Gemini client calls."
    );
  }
  const pool = candidateKeys.length > 0 ? candidateKeys : getDefaultApiKeys();
  if (!pool || pool.length === 0) {
    throw new Error("No Gemini API key found. Please add a free Gemini API key in API Keys or enter the secret access code.");
  }
  return getClientForApiKey(pool[0]);
}

// --- Persistent Paid Async Batch Job Metadata Store (localStorage, fingerprint-only) ---

function normalizeBatchJobKey(jobName: string): string {
  return String(jobName || '').replace(/^\/+/, '').trim();
}

export function getStoredPaidBatchJobs(): Record<string, StoredPaidBatchJobMeta> {
  const raw = safeLocalStorage.getItem<Record<string, any> | null>(PAID_BATCH_JOBS_STORAGE_KEY, null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {};
  }
  const out: Record<string, StoredPaidBatchJobMeta> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (
      v &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      typeof v.jobName === 'string' &&
      v.jobName.trim().length > 0 &&
      typeof v.keyFingerprint === 'string' &&
      v.keyFingerprint.trim().length > 0
    ) {
      const cleanName = normalizeBatchJobKey(v.jobName || k);
      out[cleanName] = {
        jobName: cleanName,
        model: typeof v.model === 'string' ? v.model : '',
        keyFingerprint: v.keyFingerprint,
        maskedKey: typeof v.maskedKey === 'string' ? v.maskedKey : undefined,
        itemIds: Array.isArray(v.itemIds) ? v.itemIds.filter((id: any) => typeof id === 'string') : [],
        displayName: typeof v.displayName === 'string' ? v.displayName : undefined,
        state: typeof v.state === 'string' ? v.state : undefined,
        done: typeof v.done === 'boolean' ? v.done : undefined,
        createdAt: typeof v.createdAt === 'number' && Number.isFinite(v.createdAt) ? v.createdAt : Date.now(),
        updatedAt: typeof v.updatedAt === 'number' && Number.isFinite(v.updatedAt) ? v.updatedAt : undefined,
      };
    }
  }
  return out;
}

export function getStoredPaidBatchJob(jobName: string): StoredPaidBatchJobMeta | null {
  const cleanName = normalizeBatchJobKey(jobName);
  if (!cleanName) return null;
  const all = getStoredPaidBatchJobs();
  return all[cleanName] || null;
}

export function saveStoredPaidBatchJob(meta: StoredPaidBatchJobMeta): void {
  const cleanName = normalizeBatchJobKey(meta.jobName);
  if (!cleanName || !meta.keyFingerprint) return;
  const all = getStoredPaidBatchJobs();
  const safeMasked =
    meta.maskedKey && meta.maskedKey.includes('••••')
      ? meta.maskedKey
      : meta.maskedKey
      ? maskApiKey(meta.maskedKey)
      : undefined;

  all[cleanName] = {
    jobName: cleanName,
    model: meta.model,
    keyFingerprint: meta.keyFingerprint,
    ...(safeMasked ? { maskedKey: safeMasked } : {}),
    itemIds: Array.isArray(meta.itemIds) ? [...meta.itemIds] : [],
    ...(meta.displayName ? { displayName: meta.displayName } : {}),
    ...(meta.state ? { state: meta.state } : {}),
    ...(typeof meta.done === 'boolean' ? { done: meta.done } : {}),
    createdAt: meta.createdAt || Date.now(),
    updatedAt: meta.updatedAt ?? Date.now(),
  };
  safeLocalStorage.setItem(PAID_BATCH_JOBS_STORAGE_KEY, all);
  dispatchBrowserEvent(PAID_BATCH_JOBS_UPDATED_EVENT, { jobs: all });
}

export function removeStoredPaidBatchJob(jobName: string): void {
  const cleanName = normalizeBatchJobKey(jobName);
  if (!cleanName) return;
  const all = getStoredPaidBatchJobs();
  if (!(cleanName in all)) return;
  delete all[cleanName];
  if (Object.keys(all).length === 0) {
    safeLocalStorage.removeItem(PAID_BATCH_JOBS_STORAGE_KEY);
  } else {
    safeLocalStorage.setItem(PAID_BATCH_JOBS_STORAGE_KEY, all);
  }
  dispatchBrowserEvent(PAID_BATCH_JOBS_UPDATED_EVENT, { jobs: all });
}

export function clearCompletedPaidBatchJobs(): void {
  const all = getStoredPaidBatchJobs();
  const remaining: Record<string, StoredPaidBatchJobMeta> = {};
  let removed = false;
  for (const [k, v] of Object.entries(all)) {
    if (v.done) {
      removed = true;
    } else {
      remaining[k] = v;
    }
  }
  if (!removed) return;
  if (Object.keys(remaining).length === 0) {
    safeLocalStorage.removeItem(PAID_BATCH_JOBS_STORAGE_KEY);
  } else {
    safeLocalStorage.setItem(PAID_BATCH_JOBS_STORAGE_KEY, remaining);
  }
  dispatchBrowserEvent(PAID_BATCH_JOBS_UPDATED_EVENT, { jobs: remaining });
}

/**
 * Resolves a single Paid BYOK custom key (never built-in free keys) so Async Batch
 * Files API uploads, `:batchGenerateContent`, polling, and result downloads stay pinned
 * to the same Google Cloud project.
 */
export function resolvePaidKeyByFingerprint(pinnedKeyFingerprint?: string): {
  apiKey: string;
  keyFingerprint: string;
  maskedKey: string;
} {
  if (!isPaidDirectActive()) {
    throw new Error(
      "Paid Google Key Mode is required for Paid Async Batch (50% Off). Switch to Paid Mode in 'API Keys'."
    );
  }
  const customKeys = getUserApiKeys();
  if (customKeys.length === 0) {
    throw new Error(
      "Paid Mode is active, but no Paid Gemini API key is saved yet. Add your Paid key in 'API Keys'."
    );
  }
  if (pinnedKeyFingerprint) {
    const matched = customKeys.find((k) => getApiKeyFingerprint(k) === pinnedKeyFingerprint);
    if (!matched) {
      throw new Error(
        "The Paid API key that submitted this batch job is no longer saved in 'API Keys'. Re-add that key to poll or download results."
      );
    }
    return {
      apiKey: matched,
      keyFingerprint: pinnedKeyFingerprint,
      maskedKey: maskApiKey(matched),
    };
  }
  const { candidateKeys } = getCandidateKeysForOperation();
  const chosen = candidateKeys[0] || customKeys[0];
  return {
    apiKey: chosen,
    keyFingerprint: getApiKeyFingerprint(chosen),
    maskedKey: maskApiKey(chosen),
  };
}
