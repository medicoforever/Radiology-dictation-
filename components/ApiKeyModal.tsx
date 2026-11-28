import React, { useState, useEffect, useCallback } from 'react';
import {
  Key,
  X,
  Plus,
  Trash2,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  RefreshCw,
  Shield,
  ShieldCheck,
  Eye,
  EyeOff,
  Sparkles,
  ExternalLink,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Clock,
  HelpCircle,
  Globe,
  Mic,
  MicOff,
  Zap,
  Check,
} from 'lucide-react';
import {
  ApiKeyTierMode,
  getApiKeyTierMode,
  setApiKeyTierMode,
  isPaidDirectActive,
  isPaidFlexModeEnabled,
  setPaidFlexModeEnabled,
  isPaidFlexFallbackToStandardEnabled,
  setPaidFlexFallbackToStandardEnabled,
  getUserApiKeys,
  addUserApiKey,
  removeUserApiKey,
  clearUserApiKeys,
  getDefaultApiKeys,
  getCandidateKeysForOperation,
  getTotalActiveApiKeyCount,
  maskApiKey,
  testApiKeyValidity,
  isBuiltinKeysUnlocked,
  unlockBuiltinKeys,
  lockBuiltinKeys,
  syncApiKeysWithGoogleDrive,
  API_KEYS_UPDATED_EVENT,
  API_KEY_SETTINGS_UPDATED_EVENT,
  OverloadedModelInfo,
  MODEL_OVERLOAD_UPDATED_EVENT,
  isAutoPauseOnBusyEnabled,
  setAutoPauseOnBusyEnabled,
  isRetryTopTierAllKeysOn503Enabled,
  setRetryTopTierAllKeysOn503Enabled,
  getOverloadedModelStates,
  clearModelTemporarilyUnavailable,
  clearAllModelUnavailableCooldowns,
  DAILY_QUOTA_UPDATED_EVENT,
  DailyQuotaEntry,
  getDailyQuotaLedger,
  clearDailyQuotaEntry,
  clearDailyQuotaLedger,
  getNextDailyQuotaResetAt,
  getBlockedModelsForApiKey,
} from '../services/apiKeyService';
import {
  UPI_GATEWAY_UPDATED_EVENT,
  UPI_GATEWAY_MAX_INLINE_BYTES,
  UpiGatewayProviderId,
  UpiGatewayConfig,
  UpiGatewayConnectionTestResult,
  UPI_GATEWAY_PRESETS,
  getUpiGatewayPresetList,
  getUpiGatewayConfig,
  saveUpiGatewayConfig,
  clearUpiGatewayConfig,
  hasUpiGatewayKey,
  getMaskedUpiGatewayKey,
  isUpiGatewayModelSupported,
  getUpiGatewayUnsupportedModelReason,
  testUpiGatewayConnection,
} from '../services/upiGatewayService';
import {
  AVAILABLE_MODELS,
  getModelDisplayLabel,
  supportsFlexServiceTier,
  supportsBatchServiceTier,
  getEstimatedCostPer2MinInr,
} from '../constants';
import type { HelpGuideTab } from './HelpGuideModal';

interface ApiKeyModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedModel?: string;
  onOpenHelpGuide?: (tab?: HelpGuideTab) => void;
}

function formatRemainingMs(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    return `${hrs}h ${remMins}m`;
  }
  if (mins > 0) {
    return `${mins}m ${secs.toString().padStart(2, '0')}s`;
  }
  return `${secs}s`;
}

export const ApiKeyModal: React.FC<ApiKeyModalProps> = ({
  isOpen,
  onClose,
  selectedModel,
  onOpenHelpGuide,
}) => {
  const [tierMode, setTierMode] = useState<ApiKeyTierMode>(() => getApiKeyTierMode());
  const [paidFlexMode, setPaidFlexMode] = useState<boolean>(() => isPaidFlexModeEnabled());
  const [paidFlexFallback, setPaidFlexFallback] = useState<boolean>(() => isPaidFlexFallbackToStandardEnabled());
  const [showUpiPrepayChecklist, setShowUpiPrepayChecklist] = useState<boolean>(true);

  const [upiConfig, setUpiConfig] = useState<UpiGatewayConfig>(() => getUpiGatewayConfig());
  const [upiProviderId, setUpiProviderId] = useState<UpiGatewayProviderId>(() => getUpiGatewayConfig().providerId);
  const [upiBaseUrl, setUpiBaseUrl] = useState<string>(() => getUpiGatewayConfig().baseUrl);
  const [upiApiKeyInput, setUpiApiKeyInput] = useState<string>(() => getUpiGatewayConfig().apiKey);
  const [upiCustomDisplayName, setUpiCustomDisplayName] = useState<string>(() => getUpiGatewayConfig().customDisplayName || '');
  const [showUpiKeyInput, setShowUpiKeyInput] = useState<boolean>(false);
  const [isTestingUpi, setIsTestingUpi] = useState<boolean>(false);
  const [upiTestResult, setUpiTestResult] = useState<UpiGatewayConnectionTestResult | null>(null);

  const [userKeys, setUserKeys] = useState<string[]>([]);
  const [newKeyInput, setNewKeyInput] = useState('');
  const [showKeyInput, setShowKeyInput] = useState(false);
  const [testingKey, setTestingKey] = useState<string | null>(null);
  const [keyValidationStatus, setKeyValidationStatus] = useState<
    Record<string, { valid: boolean; message?: string }>
  >({});
  const [bannerMessage, setBannerMessage] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);
  const [isTestingFailover, setIsTestingFailover] = useState(false);
  const [failoverTestResult, setFailoverTestResult] = useState<string | null>(null);
  const [secretKeyInput, setSecretKeyInput] = useState('');
  const [isUnlocked, setIsUnlocked] = useState(() => isBuiltinKeysUnlocked());
  const [showGuide, setShowGuide] = useState(false);

  // Active key count & multi-key Top-Tier retry preference
  const [totalActiveKeys, setTotalActiveKeys] = useState<number>(() => getTotalActiveApiKeyCount());
  const [retryTopTierAllKeys, setRetryTopTierAllKeys] = useState<boolean>(() =>
    isRetryTopTierAllKeysOn503Enabled()
  );

  // Temporary busy model pauses & daily quota ledger state
  const [autoPauseOnBusy, setAutoPauseOnBusy] = useState<boolean>(() => isAutoPauseOnBusyEnabled());
  const [overloadedModels, setOverloadedModels] = useState<OverloadedModelInfo[]>(() =>
    getOverloadedModelStates()
  );
  const [dailyQuotaEntries, setDailyQuotaEntries] = useState<DailyQuotaEntry[]>(() =>
    getDailyQuotaLedger()
  );
  const [nowTs, setNowTs] = useState<number>(() => Date.now());

  const refreshState = useCallback(() => {
    setTierMode(getApiKeyTierMode());
    setPaidFlexMode(isPaidFlexModeEnabled());
    setPaidFlexFallback(isPaidFlexFallbackToStandardEnabled());
    const latestUpi = getUpiGatewayConfig();
    setUpiConfig(latestUpi);
    setUserKeys(getUserApiKeys());
    setIsUnlocked(isBuiltinKeysUnlocked());
    setTotalActiveKeys(getTotalActiveApiKeyCount());
    setRetryTopTierAllKeys(isRetryTopTierAllKeysOn503Enabled());
    setAutoPauseOnBusy(isAutoPauseOnBusyEnabled());
    setOverloadedModels(getOverloadedModelStates());
    setDailyQuotaEntries(getDailyQuotaLedger());
    setNowTs(Date.now());
  }, []);

  useEffect(() => {
    if (isOpen) {
      refreshState();
      const cfg = getUpiGatewayConfig();
      setUpiProviderId(cfg.providerId);
      setUpiBaseUrl(cfg.baseUrl);
      setUpiApiKeyInput(cfg.apiKey);
      setUpiCustomDisplayName(cfg.customDisplayName || '');
      setBannerMessage(null);
      setFailoverTestResult(null);
      setUpiTestResult(null);
      setSecretKeyInput('');
      syncApiKeysWithGoogleDrive()
        .then(() => refreshState())
        .catch(() => {});
    }

    const handleKeyUpdate = () => refreshState();
    const handleOverloadUpdate = () => setOverloadedModels(getOverloadedModelStates());
    const handleDailyQuotaUpdate = () => setDailyQuotaEntries(getDailyQuotaLedger());
    const handleUpiUpdate = () => {
      const cfg = getUpiGatewayConfig();
      setUpiConfig(cfg);
      refreshState();
    };

    window.addEventListener(API_KEYS_UPDATED_EVENT, handleKeyUpdate);
    window.addEventListener(API_KEY_SETTINGS_UPDATED_EVENT, handleKeyUpdate);
    window.addEventListener(MODEL_OVERLOAD_UPDATED_EVENT, handleOverloadUpdate);
    window.addEventListener(DAILY_QUOTA_UPDATED_EVENT, handleDailyQuotaUpdate);
    window.addEventListener(UPI_GATEWAY_UPDATED_EVENT, handleUpiUpdate);

    return () => {
      window.removeEventListener(API_KEYS_UPDATED_EVENT, handleKeyUpdate);
      window.removeEventListener(API_KEY_SETTINGS_UPDATED_EVENT, handleKeyUpdate);
      window.removeEventListener(MODEL_OVERLOAD_UPDATED_EVENT, handleOverloadUpdate);
      window.removeEventListener(DAILY_QUOTA_UPDATED_EVENT, handleDailyQuotaUpdate);
      window.removeEventListener(UPI_GATEWAY_UPDATED_EVENT, handleUpiUpdate);
    };
  }, [isOpen, refreshState]);

  // Live countdown ticker for active temporary pauses and daily quota reset countdown while modal is open
  useEffect(() => {
    if (!isOpen) return;
    const timer = setInterval(() => {
      const now = Date.now();
      setNowTs(now);
      setOverloadedModels(getOverloadedModelStates());
      setDailyQuotaEntries(getDailyQuotaLedger(now));
    }, 1000);
    return () => clearInterval(timer);
  }, [isOpen]);

  if (!isOpen) return null;

  const defaultKeysCount = getDefaultApiKeys().length;
  const isUsingCustomKeys = userKeys.length > 0;

  const handleSelectTierMode = (nextMode: ApiKeyTierMode) => {
    setApiKeyTierMode(nextMode);
    setTierMode(nextMode);
    setBannerMessage(null);
    setFailoverTestResult(null);
    setUpiTestResult(null);
    refreshState();
  };

  const handleSelectUpiPreset = (providerId: UpiGatewayProviderId) => {
    const preset = UPI_GATEWAY_PRESETS[providerId];
    setUpiProviderId(providerId);
    setUpiBaseUrl(preset.baseUrl);
    setUpiTestResult(null);
    setBannerMessage(null);
  };

  const handleSaveUpiGateway = () => {
    const saved = saveUpiGatewayConfig({
      providerId: upiProviderId,
      baseUrl: upiProviderId === 'custom_openai' ? upiBaseUrl.trim() : UPI_GATEWAY_PRESETS[upiProviderId].baseUrl,
      apiKey: upiApiKeyInput.trim(),
      customDisplayName: upiProviderId === 'custom_openai' ? upiCustomDisplayName.trim() : undefined,
    });
    setApiKeyTierMode('upi_gateway');
    setTierMode('upi_gateway');
    setUpiConfig(saved);
    refreshState();
    setBannerMessage({
      type: hasUpiGatewayKey(saved) ? 'success' : 'info',
      text: hasUpiGatewayKey(saved)
        ? `${UPI_GATEWAY_PRESETS[saved.providerId].displayName} gateway saved and activated.`
        : `${UPI_GATEWAY_PRESETS[saved.providerId].displayName} preset selected. Paste your gateway API key to send requests.`,
    });
  };

  const handleClearUpiGateway = () => {
    clearUpiGatewayConfig();
    const resetCfg = getUpiGatewayConfig();
    setUpiConfig(resetCfg);
    setUpiProviderId(resetCfg.providerId);
    setUpiBaseUrl(resetCfg.baseUrl);
    setUpiApiKeyInput('');
    setUpiCustomDisplayName('');
    setUpiTestResult(null);
    refreshState();
    setBannerMessage({ type: 'info', text: 'UPI gateway configuration cleared.' });
  };

  const handleTestUpiGateway = async () => {
    setIsTestingUpi(true);
    setUpiTestResult(null);
    try {
      const res = await testUpiGatewayConnection({
        providerId: upiProviderId,
        baseUrl: upiProviderId === 'custom_openai' ? upiBaseUrl.trim() : UPI_GATEWAY_PRESETS[upiProviderId].baseUrl,
        apiKey: upiApiKeyInput.trim(),
        customDisplayName: upiProviderId === 'custom_openai' ? upiCustomDisplayName.trim() : undefined,
      });
      setUpiTestResult(res);
    } finally {
      setIsTestingUpi(false);
    }
  };

  const handleAddKey = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const raw = newKeyInput.trim();
    if (!raw) return;

    const keysToProcess = raw
      .split(/[\n,;]+/)
      .map((k) =>
        k
          .trim()
          .replace(/^(?:export\s+)?(?:GEMINI_API_KEY|GOOGLE_API_KEY|API_KEY)\s*=\s*/i, '')
          .replace(/^Bearer\s+/i, '')
          .replace(/^['"`]+|['"`]+$/g, '')
          .trim()
      )
      .filter((k) => k.length >= 10);

    if (keysToProcess.length === 0) {
      setBannerMessage({
        type: 'error',
        text: 'Please enter a valid Gemini API key (e.g. AQ...., AIzaSy...).',
      });
      return;
    }

    let addedCount = 0;
    for (const key of keysToProcess) {
      if (addUserApiKey(key)) {
        addedCount++;
      }
    }

    setNewKeyInput('');
    refreshState();
    setBannerMessage({
      type: 'success',
      text: isPaidDirectActive()
        ? addedCount === 1
          ? 'Paid Google API Key added! Strictly isolated to your billed key(s) — 9 free keys are excluded.'
          : `${addedCount} Paid Google API Keys added! Strictly isolated to your billed keys.`
        : addedCount === 1
          ? 'API Key added! Custom keys are prioritized first with LRU + 60s RPM rotation.'
          : `${addedCount} API Keys added! LRU rotation & automatic failover will run across your keys.`,
    });
  };

  const handleRemoveKey = (key: string) => {
    removeUserApiKey(key);
    refreshState();
    setBannerMessage({ type: 'info', text: 'API Key removed.' });
  };

  const handleClearAll = () => {
    if (window.confirm('Are you sure you want to remove all your custom API keys?')) {
      clearUserApiKeys();
      refreshState();
      setKeyValidationStatus({});
      setBannerMessage({ type: 'info', text: 'All custom keys cleared.' });
    }
  };

  const handleUnlockSecretKey = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const res = unlockBuiltinKeys(secretKeyInput);
    if (res.success) {
      setIsUnlocked(true);
      setSecretKeyInput('');
      refreshState();
      setBannerMessage({ type: 'success', text: res.message });
    } else {
      setBannerMessage({ type: 'error', text: res.message });
    }
  };

  const handleLockSecretKey = () => {
    lockBuiltinKeys();
    setIsUnlocked(false);
    refreshState();
    setBannerMessage({ type: 'info', text: 'Built-in 9-key pool deactivated.' });
  };

  const handleTestKey = async (key: string) => {
    setTestingKey(key);
    try {
      const res = await testApiKeyValidity(key);
      setKeyValidationStatus((prev) => ({
        ...prev,
        [key]: { valid: res.valid, message: res.valid ? 'Active & Valid' : res.error || 'Invalid key' },
      }));
    } finally {
      setTestingKey(null);
    }
  };

  const handleRunFailoverTest = async () => {
    setIsTestingFailover(true);
    setFailoverTestResult('Initiating key priority & failover test...');
    try {
      const startTime = Date.now();
      const targetModel = selectedModel || 'gemini-4-hydrogen';
      const { candidateKeys, isCustom, totalActiveKeys: activeCount, dailyBlockedCount, earliestDailyResetAt } = getCandidateKeysForOperation(targetModel);
      if (!candidateKeys || candidateKeys.length === 0) {
        if (activeCount > 0 && dailyBlockedCount > 0) {
          const resetCountdown = formatRemainingMs(Math.max(0, (earliestDailyResetAt || getNextDailyQuotaResetAt()) - Date.now()));
          setFailoverTestResult(
            `All ${activeCount} configured key(s) reached daily quota for ${getModelDisplayLabel(targetModel)} until 1:30 PM IST (reset in ${resetCountdown}). Choose a backup model or reset the ledger.`
          );
          return;
        }
        setFailoverTestResult(
          tierMode === 'paid'
            ? 'No Paid Google API key configured. Add your billed AI Studio key above (the 9 free built-in keys are never used in Paid Mode).'
            : 'No API keys configured. Add a free Gemini API key or unlock the 9-key pool.'
        );
        return;
      }
      const firstKeyToTry = candidateKeys[0];
      const res = await testApiKeyValidity(firstKeyToTry);
      const elapsed = Date.now() - startTime;

      if (res.valid) {
        setFailoverTestResult(
          tierMode === 'paid'
            ? `Success! Paid Google key ${maskApiKey(firstKeyToTry)} verified in ${elapsed}ms. Active model: ${getModelDisplayLabel(targetModel)} (9 free keys excluded).`
            : isCustom
              ? `Success! Custom key ${maskApiKey(firstKeyToTry)} verified in ${elapsed}ms. Active model: ${getModelDisplayLabel(targetModel)}.`
              : `Success! Built-in key ${maskApiKey(firstKeyToTry)} verified in ${elapsed}ms. Pool has ${defaultKeysCount} keys.`
        );
      } else {
        setFailoverTestResult(`Key ${maskApiKey(firstKeyToTry)} responded: ${res.error}.`);
      }
    } catch (e: any) {
      setFailoverTestResult(`Test encountered: ${e?.message || 'Error'}`);
    } finally {
      setIsTestingFailover(false);
    }
  };

  const activeUpiPreset = UPI_GATEWAY_PRESETS[upiConfig.providerId];
  const draftUpiPreset = UPI_GATEWAY_PRESETS[upiProviderId];
  const draftUpiConfig: UpiGatewayConfig = {
    providerId: upiProviderId,
    baseUrl: upiProviderId === 'custom_openai' ? upiBaseUrl.trim() : draftUpiPreset.baseUrl,
    apiKey: upiApiKeyInput.trim(),
    customDisplayName: upiProviderId === 'custom_openai' ? upiCustomDisplayName.trim() : undefined,
  };
  const upiPresets = getUpiGatewayPresetList();
  const isUpiConfigured = hasUpiGatewayKey(upiConfig);

  const renderCustomKeysManager = (isPaidSection: boolean) => (
    <div className="space-y-3">
      {/* Add Custom API Key Form */}
      <div className="space-y-2.5">
        <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          {isPaidSection ? 'Add Paid Google AI Studio API Key(s)' : 'Add Custom Gemini API Key(s)'}
        </label>
        <div className="relative">
          <input
            type={showKeyInput ? 'text' : 'password'}
            value={newKeyInput}
            onChange={(e) => setNewKeyInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddKey();
              }
            }}
            placeholder={
              isPaidSection
                ? 'Paste your billed Google AI Studio API key (AIzaSy..., or comma separated)'
                : 'Paste any Gemini API key (AQ...., AIzaSy..., or comma/newline separated)'
            }
            className="w-full px-3.5 py-2.5 pr-28 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800/60 border border-slate-300 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500 text-slate-900 dark:text-slate-100 placeholder-slate-400 font-mono"
          />
          <button
            type="button"
            onClick={() => setShowKeyInput(!showKeyInput)}
            className="absolute right-16 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors cursor-pointer"
            title={showKeyInput ? 'Hide Key' : 'Show Key'}
          >
            {showKeyInput ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => handleAddKey()}
            disabled={!newKeyInput.trim()}
            className="absolute right-2 top-1/2 -translate-y-1/2 px-2.5 py-1 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-40 disabled:pointer-events-none rounded-lg transition-colors flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add
          </button>
        </div>
        <p className="text-[11px] text-slate-500 dark:text-slate-400">
          {isPaidSection ? (
            <>
              Stored locally in browser <code className="font-mono">localStorage</code> (and your Google Drive if signed in). Never shares requests with the 9 free keys.
            </>
          ) : (
            <>
              Accepts any format (<code className="font-mono">AQ....</code>, <code className="font-mono">AIzaSy...</code>). Keys stay in browser <code className="font-mono">localStorage</code> (and your Google Drive if connected).
            </>
          )}
        </p>
      </div>

      {/* Configured Custom Keys List */}
      {userKeys.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {isPaidSection ? `Your Paid Google Keys (${userKeys.length})` : `Your Configured Keys (${userKeys.length})`}
            </span>
            <button
              type="button"
              onClick={handleClearAll}
              className="text-xs text-rose-500 hover:text-rose-600 dark:hover:text-rose-400 font-medium cursor-pointer"
            >
              Clear all custom keys
            </button>
          </div>
          <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
            {userKeys.map((key, index) => {
              const status = keyValidationStatus[key];
              const isCurrentTesting = testingKey === key;
              const blockedModels = getBlockedModelsForApiKey(key, nowTs);
              return (
                <div
                  key={`${key}-${index}`}
                  className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/60 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <Key className={`w-4 h-4 shrink-0 ${isPaidSection ? 'text-indigo-500' : 'text-emerald-500'}`} />
                    <span className="font-mono font-medium truncate text-slate-700 dark:text-slate-200">
                      {maskApiKey(key)}
                    </span>
                    {!isPaidSection && blockedModels.map((entry) => (
                      <span
                        key={`${entry.keyFingerprint}::${entry.poolModel}`}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-200 border border-rose-200 dark:border-rose-800/70"
                        title={`Daily quota exhausted until 1:30 PM IST (${formatRemainingMs(Math.max(0, entry.resetAt - nowTs))} left)`}
                      >
                        <AlertCircle className="w-3 h-3 shrink-0" />
                        {getModelDisplayLabel(entry.poolModel)} • 1:30 PM IST
                      </span>
                    ))}
                    {status && (
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          status.valid
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                        }`}
                      >
                        {status.valid ? <CheckCircle2 className="w-3 h-3" /> : <AlertCircle className="w-3 h-3" />}
                        {status.message}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleTestKey(key)}
                      disabled={isCurrentTesting}
                      className="px-2 py-1 rounded-lg text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className={`w-3 h-3 ${isCurrentTesting ? 'animate-spin' : ''}`} />
                      Test
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveKey(key)}
                      className="p-1 rounded-lg text-slate-400 hover:text-rose-500 dark:hover:text-rose-400 transition-colors cursor-pointer"
                      title="Remove key"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200">
      <div
        className="bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden text-slate-800 dark:text-slate-100"
        role="dialog"
        aria-modal="true"
        aria-labelledby="api-keys-modal-title"
      >
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-800/40">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2.5 rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 shrink-0">
              <Key className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 id="api-keys-modal-title" className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
                API Billing Mode &amp; Routing
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Free (₹0), Paid Google Key (UPI Prepay + 50% Flex &amp; Batch), or Indian UPI Gateways
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {onOpenHelpGuide && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenHelpGuide('upi_paid_savings');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors cursor-pointer"
                title="Open UPI Prepay & 50% Savings Guide"
              >
                <HelpCircle className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Guide</span>
              </button>
            )}
            <button
              onClick={onClose}
              className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              aria-label="Close modal"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5 flex-1">
          {bannerMessage && (
            <div
              className={`p-3.5 rounded-xl text-xs sm:text-sm font-medium flex items-start gap-2.5 ${
                bannerMessage.type === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800'
                  : bannerMessage.type === 'error'
                  ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800'
                  : 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800'
              }`}
            >
              {bannerMessage.type === 'success' && <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />}
              {bannerMessage.type === 'error' && <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />}
              {bannerMessage.type === 'info' && <Shield className="w-4 h-4 shrink-0 mt-0.5" />}
              <span>{bannerMessage.text}</span>
            </div>
          )}

          {/* 3-Mode Billing Selector */}
          <div className="space-y-2">
            <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Select Active Billing &amp; Key Mode
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2" role="tablist" aria-label="API Billing Modes">
              <button
                type="button"
                role="tab"
                aria-selected={tierMode === 'free'}
                onClick={() => handleSelectTierMode('free')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  tierMode === 'free'
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500 ring-1 ring-emerald-500/40 shadow-xs'
                    : 'bg-slate-50/70 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                    Free Mode (₹0)
                  </span>
                  {tierMode === 'free' && <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                  Free Google keys + 9-key backup pool
                </p>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={tierMode === 'paid'}
                onClick={() => handleSelectTierMode('paid')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  tierMode === 'paid'
                    ? 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-500 ring-1 ring-indigo-500/40 shadow-xs'
                    : 'bg-slate-50/70 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                    Paid Google Key
                  </span>
                  {tierMode === 'paid' && <CheckCircle2 className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                  UPI Prepay + 50% Flex &amp; Batch
                </p>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={tierMode === 'upi_gateway'}
                onClick={() => handleSelectTierMode('upi_gateway')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  tierMode === 'upi_gateway'
                    ? 'bg-teal-50 dark:bg-teal-950/40 border-teal-500 ring-1 ring-teal-500/40 shadow-xs'
                    : 'bg-slate-50/70 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                    Indian UPI Gateways
                  </span>
                  {tierMode === 'upi_gateway' && <CheckCircle2 className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                  OpenRouter / AICredits / AIRouter
                </p>
              </button>
            </div>
          </div>

          {/* Active Route Summary Pill */}
          <div
            className={`p-4 rounded-xl border transition-all ${
              tierMode === 'paid'
                ? userKeys.length > 0
                  ? 'bg-gradient-to-br from-indigo-500/5 to-violet-500/10 border-indigo-500/30 dark:border-indigo-500/20'
                  : 'bg-gradient-to-br from-rose-500/5 to-amber-500/10 border-rose-500/30 dark:border-rose-500/20'
                : tierMode === 'upi_gateway'
                ? isUpiConfigured
                  ? 'bg-gradient-to-br from-teal-500/5 to-emerald-500/10 border-teal-500/30 dark:border-teal-500/20'
                  : 'bg-gradient-to-br from-amber-500/5 to-orange-500/10 border-amber-500/30 dark:border-amber-500/20'
                : isUsingCustomKeys
                ? 'bg-gradient-to-br from-emerald-500/5 to-teal-500/10 border-emerald-500/30 dark:border-emerald-500/20'
                : isUnlocked
                ? 'bg-gradient-to-br from-purple-500/5 to-indigo-500/10 border-purple-500/30 dark:border-purple-500/20'
                : 'bg-gradient-to-br from-amber-500/5 to-orange-500/10 border-amber-500/30 dark:border-amber-500/20'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <div className="flex items-center gap-2">
                <span
                  className={`w-2.5 h-2.5 rounded-full animate-pulse ${
                    tierMode === 'paid'
                      ? userKeys.length > 0
                        ? 'bg-indigo-500'
                        : 'bg-rose-500'
                      : tierMode === 'upi_gateway'
                      ? isUpiConfigured
                        ? 'bg-teal-500'
                        : 'bg-amber-500'
                      : isUsingCustomKeys
                      ? 'bg-emerald-500'
                      : isUnlocked
                      ? 'bg-purple-500'
                      : 'bg-amber-500'
                  }`}
                />
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Active Connection
                </span>
              </div>
              <span
                className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${
                  tierMode === 'paid'
                    ? userKeys.length > 0
                      ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/50 dark:text-indigo-200'
                      : 'bg-rose-100 text-rose-800 dark:bg-rose-900/50 dark:text-rose-200'
                    : tierMode === 'upi_gateway'
                    ? isUpiConfigured
                      ? 'bg-teal-100 text-teal-800 dark:bg-teal-900/50 dark:text-teal-200'
                      : 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300'
                    : isUsingCustomKeys
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300'
                    : isUnlocked
                    ? 'bg-purple-100 text-purple-800 dark:bg-purple-900/50 dark:text-purple-300'
                    : 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300'
                }`}
              >
                {tierMode === 'paid'
                  ? userKeys.length > 0
                    ? `Paid Google (${userKeys.length} key${userKeys.length === 1 ? '' : 's'}) • ${paidFlexMode ? '50% Flex ON' : 'Instant Speed'}`
                    : 'Paid Mode — Add Your Billed Key'
                  : tierMode === 'upi_gateway'
                  ? `${activeUpiPreset.displayName} • ${
                      isUpiConfigured
                        ? activeUpiPreset.supportsBrowserAudio
                          ? 'Voice + Text Ready'
                          : 'Text / Notes Only'
                        : 'Key Required'
                    }`
                  : isUsingCustomKeys && isUnlocked
                  ? `Custom (${userKeys.length}) + 9 Backup Keys`
                  : isUsingCustomKeys
                  ? `Custom Free Keys Active (${userKeys.length})`
                  : isUnlocked
                  ? 'Built-In Pool Active (9 Keys)'
                  : 'No API Key Configured'}
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {tierMode === 'paid' ? (
                userKeys.length > 0 ? (
                  <>
                    Strictly using <strong>ONLY your Paid Google key(s)</strong> (9 free keys are excluded). Google Paid Tier sets{' '}
                    <strong>Used to improve our products: No</strong>.{' '}
                    {paidFlexMode
                      ? '50% Off Flex Mode is ON for 6/7 models (Robotics ER-2 and Live Stream run Instant Paid).'
                      : 'Running at Instant Standard Paid speed across all 7 models.'}
                  </>
                ) : (
                  <>
                    Paid Mode never falls back to the 9 shared free keys. Add your billed Google AI Studio API key below or switch back to Free Mode.
                  </>
                )
              ) : tierMode === 'upi_gateway' ? (
                isUpiConfigured ? (
                  activeUpiPreset.supportsBrowserAudio ? (
                    <>
                      Using <strong>{activeUpiPreset.displayName}</strong> ({getMaskedUpiGatewayKey(upiConfig)}). Supports{' '}
                      <strong>Voice Audio + Text on 6/7 models</strong> (keep Silence Trim ON, max{' '}
                      <strong>{(UPI_GATEWAY_MAX_INLINE_BYTES / (1024 * 1024)).toFixed(1)} MB</strong>; excludes Robotics ER-2).
                    </>
                  ) : (
                    <>
                      Using <strong>{activeUpiPreset.displayName}</strong> ({getMaskedUpiGatewayKey(upiConfig)}). This gateway supports{' '}
                      <strong>Text / Pasted Notes / .txt / .docx / Image Templates / Q&amp;A Only</strong> — live microphone recording is blocked.
                    </>
                  )
                ) : (
                  <>
                    Select a UPI gateway preset below, paste your gateway API key, and click <strong>Save &amp; Activate Gateway</strong>.
                  </>
                )
              ) : isUsingCustomKeys ? (
                <>
                  Your custom keys are prioritized <strong>strictly first</strong> using LRU + 60s request pacing
                  {isUnlocked ? ' with the 9 built-in keys available automatically as backup.' : '.'}
                </>
              ) : isUnlocked ? (
                <>
                  The 9 built-in rotating keys are active with automatic busy-model backup switching and 60s request pacing.
                </>
              ) : (
                <>
                  Add your free Gemini API key or unlock the 9-key pool to start dictating.
                </>
              )}
            </p>
          </div>

          {tierMode === 'free' && (
          <div className="space-y-5">
            {/* Temporary Busy Model Pauses Panel */}
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/40 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-amber-500" />
                  <span className="text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100">
                    Temporary Busy Model Pauses
                  </span>
                </div>
                {overloadedModels.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      clearAllModelUnavailableCooldowns();
                      setOverloadedModels([]);
                      setBannerMessage({
                        type: 'info',
                        text: 'All temporary model pauses cleared. Primary models will be retried immediately.',
                      });
                    }}
                    className="px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-100 hover:bg-amber-200 text-amber-900 dark:bg-amber-900/50 dark:hover:bg-amber-800/70 dark:text-amber-200 transition-colors cursor-pointer"
                  >
                    Clear All Pauses
                  </button>
                )}
              </div>

              {/* Auto-Pause Busy Models Toggle */}
              <div className="p-3 rounded-lg bg-white dark:bg-slate-900/80 border border-slate-200 dark:border-slate-700/70 flex items-start justify-between gap-3">
                <div className="space-y-0.5">
                  <label
                    htmlFor="modal-auto-pause-busy-models-toggle"
                    className="text-xs font-bold text-slate-800 dark:text-slate-100 block cursor-pointer"
                  >
                    Auto-Pause Busy Models
                  </label>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                    {autoPauseOnBusy
                      ? 'ON: Automatically skips busy models for 5m–60m to avoid repeated stalls. Turning OFF stops 5m–60m auto-skips and always tries your chosen model first.'
                      : 'OFF: Auto-pause is OFF — stops 5m–60m auto-skips and always tries your chosen model first.'}
                  </p>
                </div>
                <button
                  id="modal-auto-pause-busy-models-toggle"
                  type="button"
                  onClick={() => {
                    const next = !autoPauseOnBusy;
                    setAutoPauseOnBusyEnabled(next);
                    setAutoPauseOnBusy(next);
                    setOverloadedModels(getOverloadedModelStates());
                    setBannerMessage({
                      type: 'info',
                      text: next
                        ? 'Auto-Pause Busy Models turned ON (busy models pause 5m–60m automatically).'
                        : 'Auto-Pause Busy Models turned OFF — cleared pauses; your chosen model is always tried first.',
                    });
                  }}
                  className={`relative inline-flex h-5 w-10 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer mt-0.5 ${
                    autoPauseOnBusy ? 'bg-amber-500' : 'bg-slate-300 dark:bg-slate-600'
                  }`}
                  role="switch"
                  aria-checked={autoPauseOnBusy}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition ${
                      autoPauseOnBusy ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {!autoPauseOnBusy ? (
                <p className="text-xs text-slate-600 dark:text-slate-300 flex items-center gap-1.5 font-medium">
                  <Shield className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
                  Auto-pause is OFF — busy models are never skipped automatically (always tries your chosen model first).
                </p>
              ) : overloadedModels.length === 0 ? (
                <p className="text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5 font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  All models ready — no active pauses (busy models pause briefly on their own to protect your daily quota).
                </p>
              ) : (
                <div className="space-y-2">
                  {overloadedModels.map((item) => (
                    <div
                      key={item.model}
                      className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800/70 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0 flex flex-wrap items-center gap-2">
                        <span className="font-bold text-slate-800 dark:text-slate-100">
                          {getModelDisplayLabel(item.model)}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 dark:bg-amber-900/60 dark:text-amber-200 font-semibold text-[11px]">
                          Busy right now • paused {formatRemainingMs(item.remainingMs)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          clearModelTemporarilyUnavailable(item.model);
                          setOverloadedModels(getOverloadedModelStates());
                        }}
                        className="px-2.5 py-1 rounded-md text-[11px] font-bold bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer"
                      >
                        Try Again
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Daily Quota Ledger Panel (Resets 1:30 PM IST) */}
            {(() => {
              const nextResetAt = getNextDailyQuotaResetAt(nowTs);
              const resetCountdown = formatRemainingMs(Math.max(0, nextResetAt - nowTs));
              return (
                <div className="p-4 rounded-xl border border-rose-200/80 dark:border-rose-800/60 bg-rose-50/40 dark:bg-rose-950/20 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
                      <span className="text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100">
                        Daily Quota Ledger (Resets 1:30 PM IST)
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-100 text-rose-800 dark:bg-rose-900/60 dark:text-rose-200">
                        Reset in {resetCountdown}
                      </span>
                    </div>
                    {dailyQuotaEntries.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          clearDailyQuotaLedger();
                          setDailyQuotaEntries([]);
                          setBannerMessage({
                            type: 'info',
                            text: 'Daily Quota Ledger reset. All key + model pairs are eligible to be tried again.',
                          });
                        }}
                        className="px-2.5 py-1 rounded-lg text-xs font-bold bg-rose-100 hover:bg-rose-200 text-rose-900 dark:bg-rose-900/60 dark:hover:bg-rose-800/80 dark:text-rose-200 transition-colors cursor-pointer"
                      >
                        Reset Daily Quota Ledger
                      </button>
                    )}
                  </div>
                  {dailyQuotaEntries.length === 0 ? (
                    <p className="text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5 font-medium">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      No daily quota blocks recorded — exhausted (Key, Model) pairs automatically skip until 1:30 PM IST with 0 wasted calls.
                    </p>
                  ) : (
                    <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                      {dailyQuotaEntries.map((entry) => {
                        const entryRemaining = formatRemainingMs(Math.max(0, entry.resetAt - nowTs));
                        return (
                          <div
                            key={`${entry.keyFingerprint}::${entry.poolModel}`}
                            className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800/70 flex flex-wrap items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0 flex flex-wrap items-center gap-2">
                              <span className="font-mono font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                                {entry.maskedKey}
                              </span>
                              <span className="font-bold text-slate-800 dark:text-slate-100">
                                {getModelDisplayLabel(entry.poolModel)}
                              </span>
                              <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-900 dark:bg-rose-900/60 dark:text-rose-200 font-semibold text-[11px]">
                                Blocked until 1:30 PM IST ({entryRemaining})
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                clearDailyQuotaEntry(entry.keyFingerprint, entry.poolModel);
                                setDailyQuotaEntries(getDailyQuotaLedger(Date.now()));
                              }}
                              className="px-2.5 py-1 rounded-md text-[11px] font-bold bg-slate-200 hover:bg-slate-300 text-slate-800 dark:bg-slate-700 dark:hover:bg-slate-600 dark:text-slate-100 transition-colors cursor-pointer"
                            >
                              Clear
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* >= 2 Keys Top-Tier Retry Option */}
            {totalActiveKeys >= 2 && (
              <div className="p-4 rounded-xl border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/40 dark:bg-indigo-950/20 flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <label
                    htmlFor="modal-retry-top-tier-toggle"
                    className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white block cursor-pointer"
                  >
                    Try All Keys on Top Models When Busy (Uses Extra Quota)
                  </label>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                    You have <strong>{totalActiveKeys} active keys</strong>. If you only dictate a few cases a day, turning this on keeps trying{' '}
                    <strong>Gemini 4 Hydrogen</strong> and <strong>Gemini 3.8 Flash</strong> across all {totalActiveKeys} keys when Google is busy before switching to a backup model, even though it uses extra daily quota.
                  </p>
                </div>
                <button
                  id="modal-retry-top-tier-toggle"
                  type="button"
                  onClick={() => {
                    const next = !retryTopTierAllKeys;
                    setRetryTopTierAllKeysOn503Enabled(next);
                    setRetryTopTierAllKeys(next);
                  }}
                  className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer mt-0.5 ${
                    retryTopTierAllKeys ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-600'
                  }`}
                  role="switch"
                  aria-checked={retryTopTierAllKeys}
                >
                  <span
                    className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                      retryTopTierAllKeys ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            )}

              {renderCustomKeysManager(false)}

              {/* Administrative Secret Key (1198 9-Key Backup Pool) */}
              <div className="p-4 rounded-xl border border-purple-200 dark:border-purple-800/70 bg-purple-50/40 dark:bg-purple-950/20 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                    <span className="text-xs sm:text-sm font-bold text-purple-900 dark:text-purple-200">
                      Built-In 9-Key Backup Pool (Secret Code)
                    </span>
                  </div>
                  {isUnlocked && (
                    <span className="text-[10px] sm:text-xs font-bold px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 dark:bg-purple-900/60 dark:text-purple-300">
                      ✓ 9 Keys Active
                    </span>
                  )}
                </div>

                {isUnlocked ? (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-purple-800 dark:text-purple-300">
                    <p>
                      9 built-in rotating keys are unlocked ({isUsingCustomKeys ? 'active as automatic backup after your custom keys' : 'active as primary pool'}).
                    </p>
                    <button
                      type="button"
                      onClick={handleLockSecretKey}
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-purple-200 dark:bg-purple-900/60 text-purple-900 dark:text-purple-200 hover:bg-purple-300 transition-colors shrink-0 cursor-pointer self-start sm:self-auto"
                    >
                      Lock / Deactivate
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <input
                      type="password"
                      value={secretKeyInput}
                      onChange={(e) => setSecretKeyInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleUnlockSecretKey();
                        }
                      }}
                      placeholder="Enter administrative passcode..."
                      className="flex-1 px-3 py-2 text-xs sm:text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-500 font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => handleUnlockSecretKey()}
                      disabled={!secretKeyInput.trim()}
                      className="px-4 py-2 text-xs font-bold text-white bg-purple-600 hover:bg-purple-700 disabled:opacity-50 rounded-xl transition-colors cursor-pointer shrink-0"
                    >
                      Unlock 9 Keys
                    </button>
                  </div>
                )}
              </div>

              {/* Failover Engine Verification */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/30 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-amber-500" />
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                      Failover Engine Test
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleRunFailoverTest}
                    disabled={isTestingFailover}
                    className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${isTestingFailover ? 'animate-spin' : ''}`} />
                    Test Engine
                  </button>
                </div>
                {failoverTestResult && (
                  <div className="p-2.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-700 dark:text-slate-300">
                    {failoverTestResult}
                  </div>
                )}
              </div>

              {/* Collapsible 1-Minute Free Key Guide */}
              <div className="p-3.5 rounded-xl border border-blue-200 dark:border-blue-800/80 bg-blue-50/50 dark:bg-blue-950/20 space-y-2.5">
                <button
                  type="button"
                  onClick={() => setShowGuide((g) => !g)}
                  className="w-full flex items-center justify-between text-left cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                    <span className="text-xs sm:text-sm font-bold text-blue-900 dark:text-blue-200">
                      1-Minute Guide: How to Get a Free Gemini API Key
                    </span>
                  </div>
                  {showGuide ? <ChevronUp className="w-4 h-4 text-blue-600" /> : <ChevronDown className="w-4 h-4 text-blue-600" />}
                </button>
                {showGuide && (
                  <ol className="space-y-2 text-xs text-slate-700 dark:text-slate-300 pt-1 list-decimal list-inside">
                    <li>
                      Open{' '}
                      <a
                        href="https://aistudio.google.com/app/apikey"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-bold text-blue-600 dark:text-blue-400 underline"
                      >
                        aistudio.google.com/app/apikey <ExternalLink className="w-3 h-3" />
                      </a>{' '}
                      and sign in with Gmail.
                    </li>
                    <li>
                      Click <strong>Create project</strong> first (required before Create API key appears).
                    </li>
                    <li>
                      Click <strong>Create API key</strong> inside that project, copy it, and paste above.
                    </li>
                  </ol>
                )}
              </div>
          </div>
          )}

          {tierMode === 'paid' && (
            <div className="space-y-5">
              {/* Strict Isolation + Zero-Training Privacy Notice */}
              <div className="p-4 rounded-xl border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/50 dark:bg-indigo-950/25 space-y-2">
                <div className="flex items-center gap-2 text-indigo-900 dark:text-indigo-200">
                  <ShieldCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <span className="text-xs sm:text-sm font-bold">
                    Strict Paid Key Isolation &amp; Privacy Guarantee
                  </span>
                </div>
                <ul className="text-xs text-slate-700 dark:text-slate-300 space-y-1 list-disc list-inside leading-relaxed">
                  <li>
                    <strong>Uses ONLY your Paid Google key(s) below:</strong> Never falls back to or leaks into the 9 shared free built-in keys.
                  </li>
                  <li>
                    <strong>Privacy Guarantee:</strong> Google Paid Tier sets <code className="font-mono font-semibold">Used to improve our products: No</code> so your dictation audio and radiology findings are not used for model training.
                  </li>
                  <li>
                    <strong>Instant Retry When Busy:</strong> Free-tier 1:30 PM IST daily locks do not block your Paid key pool.
                  </li>
                </ul>
              </div>

              {/* Paid Key List & Tester */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900/40 space-y-3">
                {renderCustomKeysManager(true)}
                <div className="pt-2 border-t border-slate-200/80 dark:border-slate-700/60 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs text-slate-600 dark:text-slate-300">
                    Verify Paid key connectivity &amp; strict isolation:
                  </span>
                  <button
                    type="button"
                    onClick={handleRunFailoverTest}
                    disabled={isTestingFailover}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isTestingFailover ? 'animate-spin' : ''}`} />
                    Test Paid Key
                  </button>
                </div>
                {failoverTestResult && (
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-700 dark:text-slate-300">
                    {failoverTestResult}
                  </div>
                )}
              </div>

              {/* Flex Discount & Auto-Fallback Toggles */}
              <div className="space-y-3">
                <div className="p-4 rounded-xl border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/40 dark:bg-indigo-950/20 flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="modal-paid-flex-mode-toggle"
                      className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5 cursor-pointer"
                    >
                      <Zap className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                      50% Off Flex Mode (Default ON)
                    </label>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                      Runs <strong>6 of 7 models</strong> at half price via Gemini Interactions Flex (~10–40s wait, switchable to Instant anytime).{' '}
                      <strong>Gemini Robotics ER-2</strong> and <strong>Live Stream</strong> automatically run in Instant Paid speed.
                    </p>
                  </div>
                  <button
                    id="modal-paid-flex-mode-toggle"
                    type="button"
                    onClick={() => {
                      const next = !paidFlexMode;
                      setPaidFlexModeEnabled(next);
                      setPaidFlexMode(next);
                    }}
                    className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer mt-0.5 ${
                      paidFlexMode ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-600'
                    }`}
                    role="switch"
                    aria-checked={paidFlexMode}
                  >
                    <span
                      className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                        paidFlexMode ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/40 flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="modal-paid-flex-fallback-toggle"
                      className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white block cursor-pointer"
                    >
                      Auto-Switch to Instant Paid if Flex is Busy
                    </label>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                      If the Flex queue takes too long or returns busy, automatically switch the report to Instant Paid speed without losing your recording.
                    </p>
                  </div>
                  <button
                    id="modal-paid-flex-fallback-toggle"
                    type="button"
                    onClick={() => {
                      const next = !paidFlexFallback;
                      setPaidFlexFallbackToStandardEnabled(next);
                      setPaidFlexFallback(next);
                    }}
                    className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer mt-0.5 ${
                      paidFlexFallback ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-600'
                    }`}
                    role="switch"
                    aria-checked={paidFlexFallback}
                  >
                    <span
                      className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                        paidFlexFallback ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* Live 2-Min Report Cost Table (Exact 7 Models) */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/60 dark:bg-slate-800/30 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                    Estimated Cost per 2-Min Audio Report (All 7 Models)
                  </span>
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                    6/7 Flex • 7/7 Async Batch
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-[11px] sm:text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400">
                        <th className="py-1.5 pr-2 font-bold">Model</th>
                        <th className="py-1.5 px-2 font-bold">Instant Paid</th>
                        <th className="py-1.5 px-2 font-bold">50% Off Flex</th>
                        <th className="py-1.5 pl-2 font-bold">50% Async Batch</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/70 dark:divide-slate-700/60">
                      {AVAILABLE_MODELS.map((m) => {
                        const instantInfo = getEstimatedCostPer2MinInr(m.value, 'paid_standard');
                        const flexInfo = getEstimatedCostPer2MinInr(m.value, 'paid_flex');
                        const batchInfo = getEstimatedCostPer2MinInr(m.value, 'paid_batch');
                        const hasFlex = supportsFlexServiceTier(m.value);
                        const hasBatch = supportsBatchServiceTier(m.value);
                        const isSelected = selectedModel === m.value;
                        return (
                          <tr
                            key={m.value}
                            className={isSelected ? 'bg-indigo-50/70 dark:bg-indigo-950/30 font-semibold' : ''}
                          >
                            <td className="py-2 pr-2 text-slate-800 dark:text-slate-100">
                              <div className="flex flex-wrap items-center gap-1">
                                <span>{m.label}</span>
                                {isSelected && (
                                  <span className="text-[10px] px-1.5 py-0.2 rounded bg-indigo-100 text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-200">
                                    Active
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-2 px-2 font-mono text-slate-700 dark:text-slate-200">
                              {instantInfo.formattedInr}
                            </td>
                            <td className="py-2 px-2 font-mono">
                              {hasFlex ? (
                                <span className="text-emerald-700 dark:text-emerald-300 font-semibold">
                                  {flexInfo.formattedInr}
                                </span>
                              ) : (
                                <span className="text-[10px] font-sans font-semibold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200">
                                  Always Instant Paid
                                </span>
                              )}
                            </td>
                            <td className="py-2 pl-2 font-mono text-indigo-700 dark:text-indigo-300">
                              {hasBatch ? batchInfo.formattedInr : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  Estimates assume ~2 min dictation (~3,840 audio tokens + report output at ₹86/$).{' '}
                  <strong>Gemini Robotics ER-2</strong> always runs Instant Paid for live single reports (supports 50% discount in Batch mode).
                </p>
              </div>

              {/* Collapsible India INR Prepay via UPI (Zero Credit Card) Safety Checklist */}
              <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/40 dark:bg-emerald-950/20 space-y-2.5">
                <button
                  type="button"
                  onClick={() => setShowUpiPrepayChecklist((v) => !v)}
                  className="w-full flex items-center justify-between text-left cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span className="text-xs sm:text-sm font-bold text-emerald-900 dark:text-emerald-200">
                      India INR Prepay via UPI (Zero Credit Card) — Safety Checklist
                    </span>
                  </div>
                  {showUpiPrepayChecklist ? (
                    <ChevronUp className="w-4 h-4 text-emerald-600" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-emerald-600" />
                  )}
                </button>
                {showUpiPrepayChecklist && (
                  <ol className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 pt-1 list-decimal list-inside leading-relaxed">
                    <li>
                      Open{' '}
                      <a
                        href="https://aistudio.google.com/api-keys"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-bold text-blue-600 dark:text-blue-400 underline"
                      >
                        aistudio.google.com/api-keys <ExternalLink className="w-3 h-3" />
                      </a>{' '}
                      and click <strong>Set up Billing</strong> on your Paid project (zero credit card needed).
                    </li>
                    <li>
                      Select <strong>Manual Payments / Prepay</strong> and top up <strong>~$5 (~₹500–₹1,000 + 18% GST)</strong> via{' '}
                      <strong>Pay with UPI</strong> QR, NetBanking, or Debit card.
                    </li>
                    <li>
                      <strong>Auto-Reload OFF:</strong> Keep automatic recharge turned <strong>OFF</strong> so charges stop cleanly if prepaid INR balance hits ₹0.
                    </li>
                    <li>
                      <strong>AI Studio Spend Caps &amp; Cloud Budget Alerts:</strong> Set monthly Cloud Billing alerts (50%, 90%, 100%) and AI Studio project spend caps immediately.
                    </li>
                    <li>
                      <strong>$300 Free Trial Excluded:</strong> Manual UPI prepay accounts do not enroll in the credit-card $300 trial, protecting you from accidental post-trial card billing.
                    </li>
                    <li>
                      <strong>UPI AutoPay Primary-Method Backup Rule:</strong> Do not set recurring UPI AutoPay as your primary billing method (Indian bank AutoPay mandates often fail or block). Use manual one-time <strong>Pay with UPI</strong> QR prepay (keep NetBanking/Debit as backup if prompted).
                    </li>
                  </ol>
                )}
              </div>
            </div>
          )}

          {tierMode === 'upi_gateway' && (
            <div className="space-y-5">
              {/* Preset Selector */}
              <div className="space-y-2">
                <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Choose Indian UPI Gateway Preset
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {upiPresets.map((preset) => {
                    const isSelected = upiProviderId === preset.id;
                    const isOpenRouter = preset.id === 'openrouter';
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleSelectUpiPreset(preset.id)}
                        className={`p-3 rounded-xl border text-left transition-all cursor-pointer space-y-1.5 ${
                          isSelected
                            ? isOpenRouter
                              ? 'bg-emerald-50/80 dark:bg-emerald-950/35 border-emerald-500 ring-1 ring-emerald-500/40'
                              : 'bg-teal-50/80 dark:bg-teal-950/35 border-teal-500 ring-1 ring-teal-500/40'
                            : 'bg-slate-50/70 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white leading-tight">
                            {preset.displayName}
                          </span>
                          {isSelected && <Check className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />}
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          {preset.supportsBrowserAudio ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200">
                              <Mic className="w-3 h-3" />
                              Voice Audio + Text (6/7)
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200">
                              <MicOff className="w-3 h-3" />
                              Text / Notes / Templates / Q&amp;A Only
                            </span>
                          )}
                          <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-700/70 text-slate-700 dark:text-slate-200">
                            {preset.id === 'aicredits'
                              ? '₹50 UPI'
                              : preset.id === 'airouter'
                              ? '~$1 UPI'
                              : preset.id === 'openrouter'
                              ? 'upi.rozo.ai'
                              : 'Custom CORS'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                          {preset.minTopUpSummary}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Highlight OpenRouter Audio Rules OR Text-Only Warning OR Custom CORS Warning */}
              <div
                className={`p-3.5 rounded-xl border text-xs space-y-1.5 ${
                  draftUpiPreset.supportsBrowserAudio
                    ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                    : 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                }`}
              >
                <div className="font-bold flex items-center gap-1.5">
                  {draftUpiPreset.supportsBrowserAudio ? (
                    <Mic className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  )}
                  <span>
                    {draftUpiPreset.supportsBrowserAudio
                      ? 'Voice Audio + Text Enabled (Keep Silence Trim ON • Max 14.5 MB • Excludes Robotics ER-2)'
                      : 'Text, Pasted Notes, .txt/.docx, Image Templates, QA & Q&A Only — Mic Recording Blocked'}
                  </span>
                </div>
                <p className="leading-relaxed opacity-95">{draftUpiPreset.audioLimitationReason}</p>
                <p className="text-[11px] opacity-90">
                  <strong>Pricing &amp; Retention:</strong> {draftUpiPreset.pricingOverheadNote} • {draftUpiPreset.privacyRetentionNote}
                </p>
                {draftUpiPreset.corsWarning && (
                  <p className="text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                    CORS Warning: {draftUpiPreset.corsWarning}
                  </p>
                )}
              </div>

              {/* Explicit velona.in Exclusion Note */}
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/40 text-xs text-slate-600 dark:text-slate-300 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                <div>
                  <strong className="text-slate-800 dark:text-slate-100">Why velona.in is excluded:</strong>{' '}
                  <code className="font-mono">velona.in</code> blocks browser CORS requests without a backend proxy server, and this dictation tool runs 100% locally in your browser with zero backend proxy.
                </div>
              </div>

              {/* Gateway Endpoint & API Key Form */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900/40 space-y-3">
                {upiProviderId === 'custom_openai' && (
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                      Gateway Label (Optional)
                    </label>
                    <input
                      type="text"
                      value={upiCustomDisplayName}
                      onChange={(e) => setUpiCustomDisplayName(e.target.value)}
                      placeholder="e.g. Clinic OpenAI Gateway"
                      className="w-full px-3 py-2 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800/60 border border-slate-300 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                    Gateway Base URL
                  </label>
                  <div className="relative">
                    <Globe className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="url"
                      value={upiBaseUrl}
                      onChange={(e) => setUpiBaseUrl(e.target.value)}
                      readOnly={upiProviderId !== 'custom_openai'}
                      placeholder="https://openrouter.ai/api/v1"
                      className={`w-full pl-9 pr-3 py-2 text-xs sm:text-sm border border-slate-300 dark:border-slate-700 rounded-xl font-mono focus:outline-none focus:ring-2 focus:ring-teal-500 ${
                        upiProviderId !== 'custom_openai'
                          ? 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 cursor-not-allowed'
                          : 'bg-slate-50 dark:bg-slate-800/60 text-slate-900 dark:text-slate-100'
                      }`}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                    Gateway API Key
                  </label>
                  <div className="relative">
                    <input
                      type={showUpiKeyInput ? 'text' : 'password'}
                      value={upiApiKeyInput}
                      onChange={(e) => setUpiApiKeyInput(e.target.value)}
                      placeholder={`Paste your ${draftUpiPreset.displayName} API key`}
                      className="w-full px-3.5 py-2.5 pr-10 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800/60 border border-slate-300 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-teal-500 font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowUpiKeyInput((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                      title={showUpiKeyInput ? 'Hide Key' : 'Show Key'}
                    >
                      {showUpiKeyInput ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleTestUpiGateway}
                    disabled={isTestingUpi}
                    className="px-3 py-2 text-xs font-semibold rounded-xl bg-slate-200 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-100 transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isTestingUpi ? 'animate-spin' : ''}`} />
                    Test Connection
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveUpiGateway}
                    className="px-3.5 py-2 text-xs font-semibold rounded-xl bg-teal-600 hover:bg-teal-700 text-white transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Save &amp; Activate Gateway
                  </button>
                  <button
                    type="button"
                    onClick={handleClearUpiGateway}
                    className="px-3 py-2 text-xs font-semibold rounded-xl border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer"
                  >
                    Clear
                  </button>
                  {draftUpiPreset.docsUrl && (
                    <a
                      href={draftUpiPreset.docsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400 underline"
                    >
                      Docs <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>

                {upiTestResult && (
                  <div
                    className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                      upiTestResult.ok
                        ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
                        : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
                    }`}
                  >
                    <div className="font-bold flex flex-wrap items-center gap-2">
                      <span>{upiTestResult.message}</span>
                      {typeof upiTestResult.latencyMs === 'number' && (
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white/70 dark:bg-slate-900/50">
                          {upiTestResult.latencyMs}ms
                        </span>
                      )}
                      {upiTestResult.corsBlocked && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-200 text-rose-900 font-bold">
                          CORS Blocked
                        </span>
                      )}
                      {upiTestResult.authFailed && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-200 text-rose-900 font-bold">
                          Auth Failed
                        </span>
                      )}
                      {upiTestResult.balanceLow && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-200 text-amber-900 font-bold">
                          Top Up UPI Balance (402)
                        </span>
                      )}
                    </div>
                    {upiTestResult.matchedAppModels.length > 0 && (
                      <p className="text-[11px]">
                        Matched models: {upiTestResult.matchedAppModels.map(getModelDisplayLabel).join(', ')}
                      </p>
                    )}
                    {upiTestResult.warnings.length > 0 && (
                      <ul className="list-disc list-inside text-[11px] space-y-0.5 opacity-90">
                        {upiTestResult.warnings.map((w, i) => (
                          <li key={i}>{w}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              {/* Visual Model Support Matrix (Exact 7 Models) */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/40 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    Model Compatibility on {draftUpiPreset.displayName}
                  </span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      draftUpiPreset.supportsBrowserAudio
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200'
                    }`}
                  >
                    {draftUpiPreset.supportsBrowserAudio ? 'Voice Audio + Text' : 'Text / Notes / Templates / Q&A Only'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {AVAILABLE_MODELS.map((m) => {
                    const supported = isUpiGatewayModelSupported(m.value, draftUpiConfig);
                    const reason = supported ? null : getUpiGatewayUnsupportedModelReason(m.value, draftUpiConfig);
                    return (
                      <span
                        key={m.value}
                        title={reason || `${m.label} supported on ${draftUpiPreset.displayName}`}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                          supported
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-800/70'
                            : 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/70 line-through opacity-80'
                        }`}
                      >
                        {supported ? <CheckCircle2 className="w-3 h-3 shrink-0" /> : <AlertCircle className="w-3 h-3 shrink-0" />}
                        {m.label}
                      </span>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* Privacy Note */}
          <div className="p-3 rounded-xl bg-slate-100/70 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-700/60 flex items-start gap-2.5 text-xs text-slate-500 dark:text-slate-400">
            <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold text-slate-700 dark:text-slate-300">Privacy &amp; Clinical Note:</span> Custom keys remain in browser <code className="font-mono text-[11px]">localStorage</code> (and your personal Google Drive if connected) and are sent directly to Google Gemini.
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 sm:px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 text-xs sm:text-sm font-semibold rounded-xl bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer shadow-sm"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
