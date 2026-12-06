/**
 * Safe LocalStorage Service
 *
 * Provides fault-tolerant, quota-managed access to window.localStorage.
 * - Prevents QuotaExceededError from crashing React components.
 * - Auto-purges temporary/cached data when quota is reached.
 * - Safely handles corrupted JSON and private browsing restrictions.
 */

const TEMPORARY_CACHE_KEYS = [
  'in_flight_recording_meta',
  'has_unsaved_session',
  'radiologyDictationBatchDriveFolder',
  'radiologyDictationBatchDriveSyncedHash',
  'last_app_error',
  'dictate_changes_audio_meta',
];


let cachedTabId: string | null = null;

export function getTabId(): string {
  if (cachedTabId) return cachedTabId;
  if (typeof window === 'undefined') return 'tab_ssr';
  try {
    let id = window.sessionStorage?.getItem('raddoc_tab_id');
    if (!id) {
      id = 'tab_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 7);
      window.sessionStorage?.setItem('raddoc_tab_id', id);
    }
    cachedTabId = id;
    return id;
  } catch (_) {
    cachedTabId = 'tab_' + Date.now();
    return cachedTabId;
  }
}

export function getSingleModeStorageKey(tabId = getTabId()): string {
  return `radiologyDictationSingleMode_${tabId}`;
}

export function getSingleModeAudioKey(tabId = getTabId()): string {
  return `single_mode_audio_${tabId}`;
}

export function getSingleModeCompactedAudioKey(tabId = getTabId()): string {
  return `single_mode_compacted_audio_${tabId}`;
}

export function getBatchModeStorageKey(tabId = getTabId()): string {
  return `radiologyDictationBatchMode_${tabId}`;
}

export interface TabHeartbeat {
  tabId: string;
  status: 'recording' | 'processing' | 'idle';
  timestamp: number;
}

export function markTabActive(status: 'recording' | 'processing' | 'idle'): void {
  try {
    const tabId = getTabId();
    safeLocalStorage.setItem(`tab_heartbeat_${tabId}`, {
      tabId,
      status,
      timestamp: Date.now(),
    });
  } catch (_) {}
}

export function isTabHeartbeatAlive(tabId?: string, maxAgeMs = 25000): boolean {
  if (!tabId) return false;
  try {
    const hb = safeLocalStorage.getItem<TabHeartbeat | null>(`tab_heartbeat_${tabId}`, null);
    if (!hb) return false;
    return Date.now() - hb.timestamp < maxAgeMs && hb.status !== 'idle';
  } catch (_) {
    return false;
  }
}

export function isLocalStorageAvailable(): boolean {
  try {
    const testKey = '__test_storage_availability__';
    window.localStorage.setItem(testKey, testKey);
    window.localStorage.removeItem(testKey);
    return true;
  } catch (_) {
    return false;
  }
}

export const safeLocalStorage = {
  /**
   * Safely retrieves and JSON-parses an item from localStorage.
   * Returns defaultValue if missing, malformed, or if storage is inaccessible.
   */
  getItem<T>(key: string, defaultValue: T): T {
    try {
      if (typeof window === 'undefined' || !window.localStorage) {
        return defaultValue;
      }
      const raw = window.localStorage.getItem(key);
      if (raw === null || raw === undefined) {
        return defaultValue;
      }
      return JSON.parse(raw) as T;
    } catch (e) {
      console.warn(`safeLocalStorage: Failed to parse item for key "${key}". Using default value.`, e);
      return defaultValue;
    }
  },

  /**
   * Safely retrieves a raw string from localStorage.
   */
  getRaw(key: string, fallback = ''): string {
    try {
      if (typeof window === 'undefined' || !window.localStorage) {
        return fallback;
      }
      const val = window.localStorage.getItem(key);
      return val !== null ? val : fallback;
    } catch (_) {
      return fallback;
    }
  },

  /**
   * Safely writes a JSON-serializable value to localStorage.
   * If a QuotaExceededError is encountered, automatically clears temporary caches and retries.
   * Never throws an uncaught exception.
   */
  setItem(key: string, value: any): boolean {
    try {
      if (typeof window === 'undefined' || !window.localStorage) {
        return false;
      }
      const serialized = typeof value === 'string' ? value : JSON.stringify(value);
      try {
        window.localStorage.setItem(key, serialized);
        return true;
      } catch (writeErr: any) {
        const isQuotaError = 
          writeErr?.name === 'QuotaExceededError' || 
          writeErr?.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
          writeErr?.code === 22 || 
          writeErr?.code === 1014;

        if (isQuotaError) {
          console.warn(`safeLocalStorage: Quota exceeded when writing "${key}". Purging temporary caches...`);
          this.clearTemporaryCaches();
          try {
            window.localStorage.setItem(key, serialized);
            return true;
          } catch (retryErr) {
            console.error(`safeLocalStorage: Storage still full after cleanup. Could not persist "${key}".`, retryErr);
            return false;
          }
        }
        console.error(`safeLocalStorage: Unexpected error writing "${key}":`, writeErr);
        return false;
      }
    } catch (outerErr) {
      console.error(`safeLocalStorage: Serialization error for "${key}":`, outerErr);
      return false;
    }
  },

  /**
   * Safely writes a raw string to localStorage.
   */
  setRaw(key: string, value: string): boolean {
    return this.setItem(key, value);
  },

  /**
   * Safely removes an item from localStorage.
   */
  removeItem(key: string): void {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(key);
      }
    } catch (e) {
      console.warn(`safeLocalStorage: Failed to remove key "${key}":`, e);
    }
  },

  /**
   * Clears temporary caches to free up space without affecting user API keys or settings.
   */
  clearTemporaryCaches(): void {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      for (const k of TEMPORARY_CACHE_KEYS) {
        try {
          window.localStorage.removeItem(k);
        } catch (_) {}
      }
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (
          k &&
          (k.startsWith('has_unsaved_session_') ||
            k.startsWith('in_flight_recording_meta_') ||
            k.startsWith('tab_heartbeat_') ||
            k.startsWith('dictate_changes_audio_meta'))
        ) {
          try {
            window.localStorage.removeItem(k);
          } catch (_) {}
        }
      }
    } catch (_) {}
  },

  /**
   * Validates all stored JSON items in localStorage.
   * Purges any truncated or invalid JSON entries that could crash the application.
   */
  validateAndCleanStorage(): void {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return;
      const jsonKeys = [
        'radiologyDictationSingleMode',
        'radiologyDictationBatchMode',
        'radiologyErrorCheckEnabled',
        'radiologyExperimentalAudioFilter',
        'user_api_keys',
        'raddoc_user_gemini_api_keys',
        'raddoc_builtin_keys_unlocked',
        'raddoc_builtin_keys_vault',
        'raddoc_strict_selected_model_only',
        'raddoc_medium_prose_polish',
        'raddoc_retry_top_tier_all_keys_on_503',
        'radiology_custom_macros_dictionary',
        'upcoming_report_template',
        'radiologyBatchGlobalImages',
      ];

      for (const k of jsonKeys) {
        try {
          const raw = window.localStorage.getItem(k);
          if (raw) {
            JSON.parse(raw); // test validity
          }
        } catch (e) {
          console.warn(`safeLocalStorage: Removing corrupted key "${k}":`, e);
          window.localStorage.removeItem(k);
        }
      }

      const enumKeys: Record<string, Set<string>> = {
        raddoc_api_key_tier_mode: new Set(['free', 'paid', 'upi_gateway']),
        raddoc_model_fallback_policy: new Set(['top_and_medium', 'top_only', 'selected_only']),
        raddoc_auto_pause_on_busy: new Set(['true', 'false']),
        raddoc_paid_flex_mode: new Set(['true', 'false']),
        raddoc_paid_flex_fallback_standard: new Set(['true', 'false']),
      };
      for (const [k, allowed] of Object.entries(enumKeys)) {
        try {
          const raw = window.localStorage.getItem(k);
          if (raw !== null && !allowed.has(raw)) {
            console.warn(`safeLocalStorage: Removing invalid enum value for key "${k}"`);
            window.localStorage.removeItem(k);
          }
        } catch (_) {}
      }

      try {
        const batchJobsRaw = window.localStorage.getItem('raddoc_paid_batch_jobs_v1');
        if (batchJobsRaw !== null) {
          const parsed = JSON.parse(batchJobsRaw);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            console.warn('safeLocalStorage: Removing invalid paid batch jobs metadata');
            window.localStorage.removeItem('raddoc_paid_batch_jobs_v1');
          } else {
            const cleaned: Record<string, any> = {};
            let mutated = false;
            for (const [jobName, meta] of Object.entries(parsed)) {
              if (
                meta &&
                typeof meta === 'object' &&
                !Array.isArray(meta) &&
                typeof (meta as any).jobName === 'string' &&
                (meta as any).jobName.length > 0 &&
                typeof (meta as any).keyFingerprint === 'string' &&
                (meta as any).keyFingerprint.length > 0
              ) {
                const copy = { ...(meta as Record<string, any>) };
                if ('apiKey' in copy) {
                  delete copy.apiKey;
                  mutated = true;
                }
                cleaned[jobName] = copy;
              } else {
                mutated = true;
              }
            }
            if (Object.keys(cleaned).length === 0) {
              window.localStorage.removeItem('raddoc_paid_batch_jobs_v1');
            } else if (mutated) {
              window.localStorage.setItem('raddoc_paid_batch_jobs_v1', JSON.stringify(cleaned));
            }
          }
        }
      } catch (e) {
        console.warn('safeLocalStorage: Removing corrupted paid batch jobs metadata:', e);
        window.localStorage.removeItem('raddoc_paid_batch_jobs_v1');
      }

      try {
        const upiRaw = window.localStorage.getItem('raddoc_upi_gateway_config_v1');
        if (upiRaw !== null) {
          const parsed = JSON.parse(upiRaw);
          const validProviders = new Set(['openrouter']);
          if (
            !parsed ||
            typeof parsed !== 'object' ||
            Array.isArray(parsed) ||
            typeof parsed.providerId !== 'string' ||
            !validProviders.has(parsed.providerId) ||
            typeof parsed.baseUrl !== 'string' ||
            typeof parsed.apiKey !== 'string'
          ) {
            console.warn('safeLocalStorage: Removing invalid or legacy UPI gateway config');
            window.localStorage.removeItem('raddoc_upi_gateway_config_v1');
          }
        }
      } catch (e) {
        console.warn('safeLocalStorage: Removing corrupted UPI gateway config:', e);
        window.localStorage.removeItem('raddoc_upi_gateway_config_v1');
      }

      try {
        const vaultRaw = window.localStorage.getItem('raddoc_builtin_keys_vault');
        if (vaultRaw !== null) {
          const parsed = JSON.parse(vaultRaw);
          if (
            !parsed ||
            typeof parsed !== 'object' ||
            Array.isArray(parsed) ||
            parsed.v !== 2 ||
            typeof parsed.token !== 'string' ||
            parsed.token.length < 16
          ) {
            console.warn('safeLocalStorage: Removing invalid vault token');
            window.localStorage.removeItem('raddoc_builtin_keys_vault');
          }
        }
      } catch (e) {
        console.warn('safeLocalStorage: Removing corrupted vault token:', e);
        window.localStorage.removeItem('raddoc_builtin_keys_vault');
      }

      try {
        const ledgerRaw = window.localStorage.getItem('raddoc_daily_quota_ledger_v1');
        if (ledgerRaw !== null) {
          const parsed = JSON.parse(ledgerRaw);
          if (!Array.isArray(parsed)) {
            console.warn('safeLocalStorage: Removing non-array daily quota ledger');
            window.localStorage.removeItem('raddoc_daily_quota_ledger_v1');
          } else {
            const now = Date.now();
            const validEntries = parsed.filter(
              (entry: any) =>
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
            if (validEntries.length === 0) {
              window.localStorage.removeItem('raddoc_daily_quota_ledger_v1');
            } else if (validEntries.length !== parsed.length) {
              window.localStorage.setItem('raddoc_daily_quota_ledger_v1', JSON.stringify(validEntries));
            }
          }
        }
      } catch (e) {
        console.warn('safeLocalStorage: Removing corrupted daily quota ledger:', e);
        window.localStorage.removeItem('raddoc_daily_quota_ledger_v1');
      }

      try {
        const overloadedRaw = window.sessionStorage?.getItem('raddoc_overloaded_models_v1');
        if (overloadedRaw) {
          JSON.parse(overloadedRaw);
        }
      } catch (e) {
        console.warn('safeLocalStorage: Removing corrupted sessionStorage overloaded models state:', e);
        window.sessionStorage?.removeItem('raddoc_overloaded_models_v1');
      }
    } catch (_) {}
  },

  /**
   * Calculates total localStorage usage in bytes and item counts for diagnostics.
   */
  getStorageUsage(): { usedBytes: number; keyCount: number; keys: { key: string; size: number }[] } {
    try {
      if (typeof window === 'undefined' || !window.localStorage) {
        return { usedBytes: 0, keyCount: 0, keys: [] };
      }
      let usedBytes = 0;
      const keys: { key: string; size: number }[] = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k) {
          const val = window.localStorage.getItem(k) || '';
          const size = (k.length + val.length) * 2; // ~2 bytes per UTF-16 character
          usedBytes += size;
          keys.push({ key: k, size });
        }
      }
      return { usedBytes, keyCount: keys.length, keys };
    } catch (_) {
      return { usedBytes: 0, keyCount: 0, keys: [] };
    }
  }
};

export const SAVED_CUSTOM_INSTRUCTIONS_KEY = 'raddoc_saved_custom_instructions';

/**
 * Returns true when a prompt string represents an auto-generated template attachment
 * rather than user-authored freehand custom instructions.
 */
export function isTemplateAttachmentPrompt(prompt: string): boolean {
  const trimmed = (prompt || '').trim();
  return /^\[TEMPLATE_ID:/i.test(trimmed) || /^Use the attached DOCX report template \(/i.test(trimmed);
}

/**
 * Reads the persisted custom instruction string so it survives reloads and new dictations
 * until the user explicitly changes or empties the box.
 */
export function getSavedCustomInstructions(): string {
  return safeLocalStorage.getRaw(SAVED_CUSTOM_INSTRUCTIONS_KEY, '');
}

/**
 * Saves user-authored custom instructions to localStorage, or clears them when emptied.
 */
export function syncSavedCustomInstructions(prompt: string): void {
  if (!prompt || !prompt.trim()) {
    safeLocalStorage.removeItem(SAVED_CUSTOM_INSTRUCTIONS_KEY);
    return;
  }
  if (!isTemplateAttachmentPrompt(prompt)) {
    safeLocalStorage.setRaw(SAVED_CUSTOM_INSTRUCTIONS_KEY, prompt);
  }
}
