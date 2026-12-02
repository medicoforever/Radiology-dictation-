import React, { useState, useEffect, useCallback } from 'react';
import {
  Key,
  X,
  Plus,
  Trash2,
  CheckCircle2,
  AlertCircle,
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
  Mic,
  Zap,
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
  UpiGatewayConfig,
  UpiGatewayConnectionTestResult,
  UPI_GATEWAY_PRESETS,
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
  EXTERNAL_PROVIDERS_UPDATED_EVENT,
  ExternalProviderConfig,
  ExternalProviderTestResult,
  getExternalProviderConfig,
  saveExternalProviderConfig,
  clearExternalProviderConfig,
  hasGroqKey,
  hasDeepgramKey,
  hasAssemblyAiKey,
  hasCloudflareProxy,
  getMaskedExternalKey,
  getAllExternalSelectableModels,
  testGroqConnection,
  testDeepgramConnection,
  testAssemblyAiConnection,
  testCloudflareProxyConnection,
} from '../services/externalProviderService';
import {
  AVAILABLE_MODELS,
  USD_TO_INR_BASE,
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
  const [activeModalTab, setActiveModalTab] = useState<'free' | 'paid' | 'upi_gateway' | 'external'>(() => getApiKeyTierMode());
  const [paidFlexMode, setPaidFlexMode] = useState<boolean>(() => isPaidFlexModeEnabled());
  const [paidFlexFallback, setPaidFlexFallback] = useState<boolean>(() => isPaidFlexFallbackToStandardEnabled());
  const [showUpiPrepayChecklist, setShowUpiPrepayChecklist] = useState<boolean>(true);

  const [upiConfig, setUpiConfig] = useState<UpiGatewayConfig>(() => getUpiGatewayConfig());
  const [upiApiKeyInput, setUpiApiKeyInput] = useState<string>(() => getUpiGatewayConfig().apiKey);
  const [showUpiKeyInput, setShowUpiKeyInput] = useState<boolean>(false);
  const [showOpenRouterSteps, setShowOpenRouterSteps] = useState<boolean>(true);
  const [isTestingUpi, setIsTestingUpi] = useState<boolean>(false);
  const [upiTestResult, setUpiTestResult] = useState<UpiGatewayConnectionTestResult | null>(null);

  // External non-Gemini providers state
  const [externalConfig, setExternalConfig] = useState<ExternalProviderConfig>(() => getExternalProviderConfig());
  const [groqKeyInput, setGroqKeyInput] = useState<string>(() => getExternalProviderConfig().groqApiKey);
  const [showGroqKey, setShowGroqKey] = useState<boolean>(false);
  const [groqSttModel, setGroqSttModel] = useState<'whisper-large-v3-turbo' | 'whisper-large-v3'>(
    () => getExternalProviderConfig().groqSttModel
  );
  const [isTestingGroq, setIsTestingGroq] = useState<boolean>(false);
  const [groqTestResult, setGroqTestResult] = useState<ExternalProviderTestResult | null>(null);

  const [deepgramKeyInput, setDeepgramKeyInput] = useState<string>(() => getExternalProviderConfig().deepgramApiKey);
  const [showDeepgramKey, setShowDeepgramKey] = useState<boolean>(false);
  const [deepgramSttModel, setDeepgramSttModel] = useState<'nova-3-medical' | 'nova-3'>(
    () => getExternalProviderConfig().deepgramSttModel
  );
  const [isTestingDeepgram, setIsTestingDeepgram] = useState<boolean>(false);
  const [deepgramTestResult, setDeepgramTestResult] = useState<ExternalProviderTestResult | null>(null);

  const [assemblyKeyInput, setAssemblyKeyInput] = useState<string>(() => getExternalProviderConfig().assemblyAiApiKey);
  const [showAssemblyKey, setShowAssemblyKey] = useState<boolean>(false);
  const [isTestingAssembly, setIsTestingAssembly] = useState<boolean>(false);
  const [assemblyTestResult, setAssemblyTestResult] = useState<ExternalProviderTestResult | null>(null);

  const [cfUrlInput, setCfUrlInput] = useState<string>(() => getExternalProviderConfig().cloudflareProxyUrl);
  const [cfTokenInput, setCfTokenInput] = useState<string>(() => getExternalProviderConfig().cloudflareProxyToken);
  const [isTestingCf, setIsTestingCf] = useState<boolean>(false);
  const [cfTestResult, setCfTestResult] = useState<ExternalProviderTestResult | null>(null);

  const [openRouterCustomSlugInput, setOpenRouterCustomSlugInput] = useState<string>(
    () => getExternalProviderConfig().openRouterCustomModel
  );
  const [showAdvancedExternalProviders, setShowAdvancedExternalProviders] = useState<boolean>(false);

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
    setExternalConfig(getExternalProviderConfig());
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
      setUpiApiKeyInput(cfg.apiKey);
      const extCfg = getExternalProviderConfig();
      setExternalConfig(extCfg);
      setGroqKeyInput(extCfg.groqApiKey);
      setGroqSttModel(extCfg.groqSttModel);
      setDeepgramKeyInput(extCfg.deepgramApiKey);
      setDeepgramSttModel(extCfg.deepgramSttModel);
      setAssemblyKeyInput(extCfg.assemblyAiApiKey);
      setCfUrlInput(extCfg.cloudflareProxyUrl);
      setCfTokenInput(extCfg.cloudflareProxyToken);
      setOpenRouterCustomSlugInput(extCfg.openRouterCustomModel);
      setBannerMessage(null);
      setFailoverTestResult(null);
      setUpiTestResult(null);
      setGroqTestResult(null);
      setDeepgramTestResult(null);
      setAssemblyTestResult(null);
      setCfTestResult(null);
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
    const handleExternalUpdate = () => {
      const extCfg = getExternalProviderConfig();
      setExternalConfig(extCfg);
      refreshState();
    };

    window.addEventListener(API_KEYS_UPDATED_EVENT, handleKeyUpdate);
    window.addEventListener(API_KEY_SETTINGS_UPDATED_EVENT, handleKeyUpdate);
    window.addEventListener(MODEL_OVERLOAD_UPDATED_EVENT, handleOverloadUpdate);
    window.addEventListener(DAILY_QUOTA_UPDATED_EVENT, handleDailyQuotaUpdate);
    window.addEventListener(UPI_GATEWAY_UPDATED_EVENT, handleUpiUpdate);
    window.addEventListener(EXTERNAL_PROVIDERS_UPDATED_EVENT, handleExternalUpdate);

    return () => {
      window.removeEventListener(API_KEYS_UPDATED_EVENT, handleKeyUpdate);
      window.removeEventListener(API_KEY_SETTINGS_UPDATED_EVENT, handleKeyUpdate);
      window.removeEventListener(MODEL_OVERLOAD_UPDATED_EVENT, handleOverloadUpdate);
      window.removeEventListener(DAILY_QUOTA_UPDATED_EVENT, handleDailyQuotaUpdate);
      window.removeEventListener(UPI_GATEWAY_UPDATED_EVENT, handleUpiUpdate);
      window.removeEventListener(EXTERNAL_PROVIDERS_UPDATED_EVENT, handleExternalUpdate);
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

  const isUsingCustomKeys = userKeys.length > 0;
  const openRouterPreset = UPI_GATEWAY_PRESETS.openrouter;
  const externalModelsStatus = getAllExternalSelectableModels(externalConfig);
  const connectedExternalCount = externalModelsStatus.filter((m) => m.connected).length;

  const handleSelectTierMode = (nextMode: ApiKeyTierMode) => {
    setApiKeyTierMode(nextMode);
    setTierMode(nextMode);
    setActiveModalTab(nextMode);
    setBannerMessage(null);
    setFailoverTestResult(null);
    setUpiTestResult(null);
    refreshState();
  };

  const handleSaveOpenRouterNonGeminiKey = () => {
    const savedUpi = saveUpiGatewayConfig({
      providerId: 'openrouter',
      baseUrl: openRouterPreset.baseUrl,
      apiKey: upiApiKeyInput.trim(),
    });
    const savedExt = saveExternalProviderConfig({
      openRouterCustomModel: openRouterCustomSlugInput.trim().replace(/^openrouter:/, ''),
    });
    setUpiConfig(savedUpi);
    setExternalConfig(savedExt);
    refreshState();
    setBannerMessage({
      type: hasUpiGatewayKey(savedUpi) ? 'success' : 'info',
      text: hasUpiGatewayKey(savedUpi)
        ? 'OpenRouter key & custom slug saved! Non-Gemini OpenRouter models are now unlocked.'
        : 'Saved custom slug. Paste your sk-or-v1-... OpenRouter key to unlock OpenRouter models.',
    });
  };

  const handleSaveGroq = () => {
    const saved = saveExternalProviderConfig({
      groqApiKey: groqKeyInput.trim(),
      groqSttModel,
    });
    setExternalConfig(saved);
    refreshState();
    setBannerMessage({
      type: hasGroqKey(saved) ? 'success' : 'info',
      text: hasGroqKey(saved)
        ? `Groq Free connected (${groqSttModel} + GPT-OSS 120B / Qwen 3.8)!`
        : 'Groq key cleared.',
    });
  };

  const handleTestGroq = async () => {
    setIsTestingGroq(true);
    setGroqTestResult(null);
    try {
      const res = await testGroqConnection(groqKeyInput.trim());
      setGroqTestResult(res);
    } finally {
      setIsTestingGroq(false);
    }
  };

  const handleClearGroq = () => {
    setGroqKeyInput('');
    setGroqTestResult(null);
    const saved = saveExternalProviderConfig({ groqApiKey: '' });
    setExternalConfig(saved);
    refreshState();
  };

  const handleSaveDeepgram = () => {
    const saved = saveExternalProviderConfig({
      deepgramApiKey: deepgramKeyInput.trim(),
      deepgramSttModel,
    });
    setExternalConfig(saved);
    refreshState();
    setBannerMessage({
      type: hasDeepgramKey(saved) ? 'success' : 'info',
      text: hasDeepgramKey(saved)
        ? `Deepgram (${deepgramSttModel}) saved! $200 free credit (~46,000+ min) ready.`
        : 'Deepgram key cleared.',
    });
  };

  const handleTestDeepgram = async () => {
    setIsTestingDeepgram(true);
    setDeepgramTestResult(null);
    try {
      const res = await testDeepgramConnection(deepgramKeyInput.trim(), deepgramSttModel);
      setDeepgramTestResult(res);
    } finally {
      setIsTestingDeepgram(false);
    }
  };

  const handleClearDeepgram = () => {
    setDeepgramKeyInput('');
    setDeepgramTestResult(null);
    const saved = saveExternalProviderConfig({ deepgramApiKey: '' });
    setExternalConfig(saved);
    refreshState();
  };

  const handleSaveAssembly = () => {
    const saved = saveExternalProviderConfig({
      assemblyAiApiKey: assemblyKeyInput.trim(),
    });
    setExternalConfig(saved);
    refreshState();
    setBannerMessage({
      type: hasAssemblyAiKey(saved) ? 'success' : 'info',
      text: hasAssemblyAiKey(saved)
        ? 'AssemblyAI ($50 free credit) saved and unlocked!'
        : 'AssemblyAI key cleared.',
    });
  };

  const handleTestAssembly = async () => {
    setIsTestingAssembly(true);
    setAssemblyTestResult(null);
    try {
      const res = await testAssemblyAiConnection(assemblyKeyInput.trim());
      setAssemblyTestResult(res);
    } finally {
      setIsTestingAssembly(false);
    }
  };

  const handleClearAssembly = () => {
    setAssemblyKeyInput('');
    setAssemblyTestResult(null);
    const saved = saveExternalProviderConfig({ assemblyAiApiKey: '' });
    setExternalConfig(saved);
    refreshState();
  };

  const handleSaveCloudflare = () => {
    const saved = saveExternalProviderConfig({
      cloudflareProxyUrl: cfUrlInput.trim().replace(/\/+$/, ''),
      cloudflareProxyToken: cfTokenInput.trim(),
    });
    setExternalConfig(saved);
    refreshState();
    setBannerMessage({
      type: hasCloudflareProxy(saved) ? 'success' : 'info',
      text: hasCloudflareProxy(saved)
        ? 'Cloudflare Workers AI Proxy saved! Whisper Large v3 Turbo + Llama 3.3 70B ready.'
        : 'Cloudflare Worker URL cleared.',
    });
  };

  const handleTestCloudflare = async () => {
    setIsTestingCf(true);
    setCfTestResult(null);
    try {
      const res = await testCloudflareProxyConnection(cfUrlInput.trim(), cfTokenInput.trim());
      setCfTestResult(res);
    } finally {
      setIsTestingCf(false);
    }
  };

  const handleClearCloudflare = () => {
    setCfUrlInput('');
    setCfTokenInput('');
    setCfTestResult(null);
    const saved = saveExternalProviderConfig({ cloudflareProxyUrl: '', cloudflareProxyToken: '' });
    setExternalConfig(saved);
    refreshState();
  };

  const handleSaveUpiGateway = () => {
    const saved = saveUpiGatewayConfig({
      providerId: 'openrouter',
      baseUrl: openRouterPreset.baseUrl,
      apiKey: upiApiKeyInput.trim(),
    });
    setApiKeyTierMode('upi_gateway');
    setTierMode('upi_gateway');
    setUpiConfig(saved);
    refreshState();
    setBannerMessage({
      type: hasUpiGatewayKey(saved) ? 'success' : 'info',
      text: hasUpiGatewayKey(saved)
        ? 'OpenRouter (UPI) saved and activated.'
        : 'OpenRouter (UPI) selected. Paste your OpenRouter (sk-or-v1-...) key to send requests.',
    });
  };

  const handleClearUpiGateway = () => {
    clearUpiGatewayConfig();
    const resetCfg = getUpiGatewayConfig();
    setUpiConfig(resetCfg);
    setUpiApiKeyInput('');
    setUpiTestResult(null);
    refreshState();
    setBannerMessage({ type: 'info', text: 'OpenRouter configuration cleared.' });
  };

  const handleTestUpiGateway = async () => {
    setIsTestingUpi(true);
    setUpiTestResult(null);
    try {
      const res = await testUpiGatewayConnection({
        providerId: 'openrouter',
        baseUrl: openRouterPreset.baseUrl,
        apiKey: upiApiKeyInput.trim(),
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

    if (!isPaidDirectActive() && raw.length < 12 && !/^(?:AQ\.|AIza)/i.test(raw) && !/[\n,;]/.test(raw)) {
      const accessRes = unlockBuiltinKeys(raw);
      if (accessRes.success) {
        setIsUnlocked(true);
        setNewKeyInput('');
        refreshState();
        setBannerMessage({ type: 'success', text: 'Access activated.' });
        return;
      }
    }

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
          ? 'Paid Google API Key added! Strictly isolated to your own billed key(s).'
          : `${addedCount} Paid Google API Keys added! Strictly isolated to your own billed keys.`
        : addedCount === 1
          ? 'API Key added! Automatically prioritized with healthy rotation across your keys.'
          : `${addedCount} API Keys added! Automatic key rotation and busy-model switching will run across your keys.`,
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
      setBannerMessage({ type: 'info', text: 'All API keys cleared.' });
    }
  };

  const handleDeactivateDefaultAccess = () => {
    lockBuiltinKeys();
    setIsUnlocked(false);
    refreshState();
    setBannerMessage({ type: 'info', text: 'Default access deactivated.' });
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
            `All ${activeCount} configured key(s) reached daily quota for ${getModelDisplayLabel(targetModel)} until 1:30 PM IST (reset in ${resetCountdown}). Choose a backup model or reset Daily Free Limit Status.`
          );
          return;
        }
        setFailoverTestResult(
          tierMode === 'paid'
            ? 'No Paid Google API key configured. Add your billed Google AI Studio key above.'
            : 'No API keys configured. Add a free Gemini API key above.'
        );
        return;
      }
      const firstKeyToTry = candidateKeys[0];
      const res = await testApiKeyValidity(firstKeyToTry);
      const elapsed = Date.now() - startTime;

      if (res.valid) {
        setFailoverTestResult(
          tierMode === 'paid'
            ? `Success! Paid Google key ${maskApiKey(firstKeyToTry)} verified in ${elapsed}ms. Active model: ${getModelDisplayLabel(targetModel)}.`
            : isCustom
              ? `Success! Custom key ${maskApiKey(firstKeyToTry)} verified in ${elapsed}ms. Active model: ${getModelDisplayLabel(targetModel)}.`
              : `Success! Active key ${maskApiKey(firstKeyToTry)} verified in ${elapsed}ms. Active model: ${getModelDisplayLabel(targetModel)}.`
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

  const draftOpenRouterConfig: UpiGatewayConfig = {
    providerId: 'openrouter',
    baseUrl: openRouterPreset.baseUrl,
    apiKey: upiApiKeyInput.trim(),
  };
  const isUpiConfigured = hasUpiGatewayKey(upiConfig);

  const renderCustomKeysManager = (isPaidSection: boolean) => (
    <div className="space-y-3">
      {/* Add API Key Form */}
      <div className="space-y-2.5">
        <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          {isPaidSection ? 'Add Paid Google AI Studio API Key(s)' : 'Add Gemini API Key'}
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
              Saved privately on this device in your browser (and your Google Drive if signed in). Strictly isolated to your own billed key(s).
            </>
          ) : (
            <>
              Accepts any format (<code className="font-mono">AQ....</code>, <code className="font-mono">AIzaSy...</code>). Saved privately on this device in your browser (and your Google Drive if connected).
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
                Billing &amp; API Keys
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Free Mode (₹0), Paid Google Key (UPI Prepay + 50% Flex &amp; Offline Batch), or OpenRouter (UPI)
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

          {/* 4-Tab Billing & Provider Selector */}
          <div className="space-y-2">
            <span className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Select Active Billing &amp; Key Mode
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2" role="tablist" aria-label="Billing & API Key Modes">
              <button
                type="button"
                role="tab"
                aria-selected={activeModalTab === 'free'}
                onClick={() => handleSelectTierMode('free')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  activeModalTab === 'free'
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
                  Free Google AI Studio API key(s)
                </p>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeModalTab === 'paid'}
                onClick={() => handleSelectTierMode('paid')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  activeModalTab === 'paid'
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
                aria-selected={activeModalTab === 'upi_gateway'}
                onClick={() => handleSelectTierMode('upi_gateway')}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  activeModalTab === 'upi_gateway'
                    ? 'bg-teal-50 dark:bg-teal-950/40 border-teal-500 ring-1 ring-teal-500/40 shadow-xs'
                    : 'bg-slate-50/70 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                    OpenRouter (UPI)
                  </span>
                  {tierMode === 'upi_gateway' && <CheckCircle2 className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                  via upi.rozo.ai • Voice + Text
                </p>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeModalTab === 'external'}
                onClick={() => {
                  setActiveModalTab('external');
                  setBannerMessage(null);
                }}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  activeModalTab === 'external'
                    ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-500 ring-1 ring-amber-500/40 shadow-xs'
                    : 'bg-slate-50/70 dark:bg-slate-800/40 border-slate-200 dark:border-slate-700 hover:border-slate-300 dark:hover:border-slate-600'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                    Non-Gemini (Free/Alt)
                  </span>
                  {connectedExternalCount > 0 && (
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 shrink-0">
                      {connectedExternalCount}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                  Groq Free • Nemotron :free • Deepgram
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
                : isUsingCustomKeys || isUnlocked
                ? 'bg-gradient-to-br from-emerald-500/5 to-teal-500/10 border-emerald-500/30 dark:border-emerald-500/20'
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
                      : isUsingCustomKeys || isUnlocked
                      ? 'bg-emerald-500'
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
                    : isUsingCustomKeys || isUnlocked
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300'
                    : 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300'
                }`}
              >
                {tierMode === 'paid'
                  ? userKeys.length > 0
                    ? `Paid Google (${userKeys.length} key${userKeys.length === 1 ? '' : 's'}) • ${paidFlexMode ? '50% Off Flex ON' : 'Instant Speed'}`
                    : 'Paid Google Key — Add Your Billed Key'
                  : tierMode === 'upi_gateway'
                  ? `OpenRouter (UPI) • ${isUpiConfigured ? 'Voice + Text Ready' : 'Key Required'}`
                  : isUsingCustomKeys
                  ? `Free Keys Active (${userKeys.length})`
                  : isUnlocked
                  ? 'Default Access Active'
                  : 'No API Key Configured'}
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {tierMode === 'paid' ? (
                userKeys.length > 0 ? (
                  <>
                    Strictly using <strong>ONLY your Paid Google key(s)</strong>. Google Paid Tier sets{' '}
                    <strong>Used to improve our products: No</strong>.{' '}
                    {paidFlexMode
                      ? '50% Off Flex is ON for 6/7 models (Robotics ER-2 and Live Dictation run at Instant Speed).'
                      : 'Running at Instant Speed across all 7 models.'}
                  </>
                ) : (
                  <>
                    Paid Google Key uses only your billed Google AI Studio API key. Add your billed key below or switch back to Free Mode (₹0).
                  </>
                )
              ) : tierMode === 'upi_gateway' ? (
                isUpiConfigured ? (
                  <>
                    Using <strong>OpenRouter (UPI)</strong> ({getMaskedUpiGatewayKey(upiConfig)}). Supports{' '}
                    <strong>Voice Audio + Text on 6/7 models</strong> (keep Silence Trim ON so recordings stay within{' '}
                    <strong>{(UPI_GATEWAY_MAX_INLINE_BYTES / (1024 * 1024)).toFixed(1)} MB</strong>; excludes Robotics ER-2 Preview).
                  </>
                ) : (
                  <>
                    Paste your OpenRouter (<code className="font-mono">sk-or-v1-...</code>) API key below and click{' '}
                    <strong>Save &amp; Activate</strong>.
                  </>
                )
              ) : isUsingCustomKeys ? (
                <>
                  Your Gemini API keys are active with automatic request pacing and busy-model failover.
                </>
              ) : isUnlocked ? (
                <>
                  Default access is active with automatic busy-model backup switching and request pacing.
                </>
              ) : (
                <>
                  Add your free Google AI Studio Gemini API key below to start dictating.
                </>
              )}
            </p>
          </div>

          {activeModalTab === 'free' && (
          <div className="space-y-5">
            {/* Free Tier Quota Reality & 1 Key vs Multiple Keys Guide */}
            <div className="p-4 rounded-xl border border-blue-200 dark:border-blue-800/70 bg-blue-50/50 dark:bg-blue-950/25 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <HelpCircle className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span>Free Quota Reality &amp; 1 Key vs Multiple Keys</span>
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 dark:bg-blue-900/60 dark:text-blue-200">
                  Resets 1:30 PM IST
                </span>
              </div>
              <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                <strong>Important:</strong> Free Top models like <strong>Gemini 4 Hydrogen</strong> give only ~<strong>20 requests/day per key</strong>, and <strong>even a Busy server error still consumes 1 quota</strong> without giving output. <strong>Gemini Robotics ER-2 Preview</strong> is currently the <strong>most stable</strong> model (rarely busy).
              </p>
              <ul className="space-y-1 text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed list-disc list-inside">
                <li><strong>1 Free Key:</strong> Keep <strong>Auto-Pause Busy Models ON</strong> + <strong>Auto Switch</strong>, or pick <strong>Robotics ER-2 Preview</strong> for steady error-free reporting.</li>
                <li><strong>Few Keys (2–4 Free Keys):</strong> Gives 2x–4x daily quota. Keep <strong>Retry All Keys OFF</strong> during peak hours so 1 busy wave doesn&apos;t burn all keys; turn ON only for a few critical cases/day.</li>
                <li><strong>Many Keys (5+ Free Keys):</strong> Smooth key rotation + Daily Limit Ledger automatically skips exhausted Key + Model pairs until 1:30 PM IST.</li>
              </ul>
            </div>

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
                      ? 'ON: Skips busy models for 5m–60m because even a Busy failure burns 1 free daily quota without output. Turning OFF always tries your chosen model first.'
                      : 'OFF: Auto-pause is OFF — stops 5m–60m auto-skips and always tries your chosen model first (note: busy attempts still count against daily quota).'}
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

            {/* Daily Free Limit Status Panel (Resets 1:30 PM IST) */}
            {(() => {
              const nextResetAt = getNextDailyQuotaResetAt(nowTs);
              const resetCountdown = formatRemainingMs(Math.max(0, nextResetAt - nowTs));
              return (
                <div className="p-4 rounded-xl border border-rose-200/80 dark:border-rose-800/60 bg-rose-50/40 dark:bg-rose-950/20 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
                      <span className="text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100">
                        Daily Free Limit Status (Resets 1:30 PM IST)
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
                            text: 'Daily Free Limit Status reset. All keys and models can be tried again.',
                          });
                        }}
                        className="px-2.5 py-1 rounded-lg text-xs font-bold bg-rose-100 hover:bg-rose-200 text-rose-900 dark:bg-rose-900/60 dark:hover:bg-rose-800/80 dark:text-rose-200 transition-colors cursor-pointer"
                      >
                        Reset Daily Limit Status
                      </button>
                    )}
                  </div>
                  {dailyQuotaEntries.length === 0 ? (
                    <p className="text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5 font-medium">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      All keys &amp; models are ready — if any key reaches Google&apos;s daily free limit, it pauses until 1:30 PM IST automatically.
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
                    Retry All Keys on Top Models (Uses Extra Quota)
                  </label>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                    When 2 or more keys are active, turning this on keeps trying{' '}
                    <strong>Gemini 4 Hydrogen</strong> and <strong>Gemini 3.8 Flash</strong> across every available key when Google is busy before switching to a backup model, even though it uses extra daily quota.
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

              {isUnlocked && (
                <div className="px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700/70 bg-slate-50/70 dark:bg-slate-800/40 flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-2 font-medium text-emerald-700 dark:text-emerald-300">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" />
                    Default Access Active
                  </span>
                  <button
                    type="button"
                    onClick={handleDeactivateDefaultAccess}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-200/80 hover:bg-slate-300 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                  >
                    Deactivate
                  </button>
                </div>
              )}

              {/* Connection & Backup Verification */}
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/30 border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-amber-500" />
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                      Connection &amp; Backup Test
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleRunFailoverTest}
                    disabled={isTestingFailover}
                    className="px-2.5 py-1 text-xs font-semibold rounded-lg bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${isTestingFailover ? 'animate-spin' : ''}`} />
                    Test Connection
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

          {activeModalTab === 'paid' && (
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
                    <strong>Uses ONLY your Paid Google key(s) below:</strong> Strictly isolated to your own billed project and never mixes with Free Mode (₹0) keys.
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
                      Runs <strong>6 of 7 models</strong> at half price using Google&apos;s 50% Off Flex queue (~15–45s wait, switchable to Instant Speed anytime).{' '}
                      <strong>Gemini Robotics ER-2</strong> and <strong>Live Dictation</strong> automatically run at Instant Speed.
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
                      If the 50% Off Flex queue takes too long or returns busy, automatically switch the report to Instant Speed without losing your recording.
                    </p>
                  </div>
                  <button
                    type="button"
                    id="modal-paid-flex-fallback-toggle"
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

                {/* Non-Stacking Flex vs Offline Queue Batch + ~75-85% Real Savings Clarity */}
                <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/50 dark:bg-amber-950/20 space-y-2 text-xs">
                  <div className="font-bold text-amber-950 dark:text-amber-200">
                    Important: 50% Off Flex + Offline Queue Batch Do NOT Stack to 75% Off
                  </div>
                  <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                    Enabling both 50% Off Flex and Offline Queue Batch does not combine into a 75% discount — both are separate{' '}
                    <strong>50%-off</strong> tiers (<strong>50% Off Flex</strong> = single fast-ish ~15–45s queue;{' '}
                    <strong>Offline Queue Batch</strong> = background minutes–hours queue in Batch Mode, where switching back to Immediate Output gives instant/live results).
                  </p>
                  <div className="text-slate-700 dark:text-slate-300 leading-relaxed">
                    <strong>How to actually save ~75–85% total:</strong>{' '}
                    (1) Keep <strong>Silence Trim ON</strong> (₹0, trims 40–65% silent pauses before upload), (2) use{' '}
                    <strong>50% Off Flex</strong> or <strong>Offline Queue Batch</strong>, (3) pick{' '}
                    <strong>Gemini 3.8 Flash</strong> (~₹0.38/report vs ~₹0.77 on 4 Hydrogen), and (4) keep templates/custom instructions consistent (<strong>Repeat-Template Discount</strong>: Gemini 3+ automatically discounts repeated prompt text).
                  </div>
                </div>
              </div>

              {/* Live 2-Min Report Cost Table (Exact 7 Models) */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/60 dark:bg-slate-800/30 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                    Estimated Cost per 2-Min Audio Report (All 7 Models)
                  </span>
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                    6/7 Flex • 7/7 Offline Batch
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-[11px] sm:text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400">
                        <th className="py-1.5 pr-2 font-bold">Model</th>
                        <th className="py-1.5 px-2 font-bold">Instant Speed</th>
                        <th className="py-1.5 px-2 font-bold">50% Off Flex</th>
                        <th className="py-1.5 pl-2 font-bold">50% Offline Batch</th>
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
                                  Always Instant Speed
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
                  Estimates assume ~2 min dictation (~3,840 audio tokens + report output at ₹{USD_TO_INR_BASE}/$ + 18% GST).{' '}
                  <strong>Gemini Robotics ER-2</strong> always runs at Instant Speed for live single reports (supports 50% discount in Offline Batch mode).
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

          {activeModalTab === 'upi_gateway' && (
            <div className="space-y-5">
              {/* OpenRouter Voice Audio + Text Highlight */}
              <div className="p-4 rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 text-xs text-emerald-950 dark:text-emerald-200 space-y-2">
                <div className="font-bold text-xs sm:text-sm flex items-center gap-2">
                  <Mic className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>OpenRouter (UPI via upi.rozo.ai) — Voice Audio + Text Supported</span>
                </div>
                <p className="leading-relaxed">
                  Supports direct browser <strong>Voice Audio + Text</strong> on <strong>6/7 models</strong> (
                  <em>Gemini 4 Hydrogen, Gemini 3.8 Flash, 3.6 Flash, 3 Flash Preview, 3.5 Flash, 3.5 Flash Lite</em> — excludes{' '}
                  <strong>Gemini Robotics ER-2 Preview</strong>). Keep <strong>Silence Trim ON</strong> so recordings stay within{' '}
                  <strong>{(UPI_GATEWAY_MAX_INLINE_BYTES / (1024 * 1024)).toFixed(1)} MB</strong>.
                </p>
                <p className="text-[11px] opacity-90">
                  <strong>Fees &amp; Limits:</strong> Top-ups via <code className="font-mono">upi.rozo.ai</code> carry ~11.3% combined bridge fees (+10% on 3.8 Flash) and do not include Google&apos;s 50% Off Flex or Offline Queue Batch tiers.
                </p>
              </div>

              {/* Clean OpenRouter API Key Form (No Custom Base URL Textbox) */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-slate-900/40 space-y-3">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                    OpenRouter API Key (sk-or-v1-...)
                  </label>
                  <div className="relative">
                    <input
                      type={showUpiKeyInput ? 'text' : 'password'}
                      value={upiApiKeyInput}
                      onChange={(e) => setUpiApiKeyInput(e.target.value)}
                      placeholder="sk-or-v1-..."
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
                    Save &amp; Activate
                  </button>
                  <button
                    type="button"
                    onClick={handleClearUpiGateway}
                    className="px-3 py-2 text-xs font-semibold rounded-xl border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors cursor-pointer"
                  >
                    Clear
                  </button>
                  <a
                    href="https://openrouter.ai/settings/keys"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-blue-600 dark:text-blue-400 underline"
                  >
                    OpenRouter Keys <ExternalLink className="w-3 h-3" />
                  </a>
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
                          Browser Connection Blocked
                        </span>
                      )}
                      {upiTestResult.authFailed && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-200 text-rose-900 font-bold">
                          Key Not Accepted
                        </span>
                      )}
                      {upiTestResult.balanceLow && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-200 text-amber-900 font-bold">
                          Add OpenRouter Credits (Empty Balance)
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

              {/* Interactive Step-by-Step UPI via upi.rozo.ai Guide */}
              <div className="p-4 rounded-xl border border-teal-200 dark:border-teal-800/70 bg-teal-50/40 dark:bg-teal-950/20 space-y-2.5">
                <button
                  type="button"
                  onClick={() => setShowOpenRouterSteps((v) => !v)}
                  className="w-full flex items-center justify-between text-left cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <BookOpen className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
                    <span className="text-xs sm:text-sm font-bold text-teal-950 dark:text-teal-200">
                      Step-by-Step UPI Top-Up Guide via upi.rozo.ai
                    </span>
                  </div>
                  {showOpenRouterSteps ? (
                    <ChevronUp className="w-4 h-4 text-teal-600" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-teal-600" />
                  )}
                </button>
                {showOpenRouterSteps && (
                  <ol className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 pt-1 list-decimal list-inside leading-relaxed">
                    <li>
                      Open{' '}
                      <a
                        href="https://openrouter.ai"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-bold text-blue-600 dark:text-blue-400 underline"
                      >
                        openrouter.ai <ExternalLink className="w-3 h-3" />
                      </a>{' '}
                      and create/sign in to your account.
                    </li>
                    <li>
                      Go to <strong>Credits → Add Credits</strong>, enter an amount (e.g., <strong>$5</strong>), pick{' '}
                      <strong>Crypto / Coinbase</strong>, and copy the generated Coinbase top-up link.
                    </li>
                    <li>
                      Open{' '}
                      <a
                        href="https://upi.rozo.ai"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-bold text-blue-600 dark:text-blue-400 underline"
                      >
                        upi.rozo.ai <ExternalLink className="w-3 h-3" />
                      </a>
                      , paste that Coinbase link, verify OTP if asked, and pay using <strong>GPay, PhonePe, Paytm, or BHIM UPI</strong>.
                    </li>
                    <li>
                      Once credits arrive in OpenRouter, visit <strong>Settings → Keys → Create API Key</strong> and copy your{' '}
                      <code className="font-mono">sk-or-v1-...</code> key.
                    </li>
                    <li>
                      Paste the <code className="font-mono">sk-or-v1-...</code> key above, click <strong>Test Connection</strong>, then{' '}
                      <strong>Save &amp; Activate</strong>.
                    </li>
                    <li>
                      Keep <strong>Silence Trim ON</strong> in the main Settings Bar (keeps files well under{' '}
                      <strong>14.5 MB</strong>) and pick <strong>Gemini 4 Hydrogen</strong> or <strong>Gemini 3.8 Flash</strong>.
                    </li>
                  </ol>
                )}
              </div>

              {/* Visual Model Support Matrix (Exact 7 Models) */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/40 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    Model Compatibility on OpenRouter (UPI)
                  </span>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                    Voice Audio + Text (6/7 Models)
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {AVAILABLE_MODELS.map((m) => {
                    const supported = isUpiGatewayModelSupported(m.value, draftOpenRouterConfig);
                    const reason = supported ? null : getUpiGatewayUnsupportedModelReason(m.value, draftOpenRouterConfig);
                    return (
                      <span
                        key={m.value}
                        title={reason || `${m.label} supports Voice Audio + Text on OpenRouter`}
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

          {activeModalTab === 'external' && (
            <div className="space-y-5">
              {/* Overview & Same-Prompt Comparison Highlight */}
              <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/25 text-xs text-amber-950 dark:text-amber-100 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-xs sm:text-sm flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>Connect Non-Gemini Free &amp; Low-Cost Models (Browser Direct)</span>
                  </div>
                  <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-white/80 dark:bg-slate-900/70 border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200">
                    {connectedExternalCount} / {externalModelsStatus.length} Ready
                  </span>
                </div>
                <p className="leading-relaxed">
                  Connect free or ultra-low-cost alternatives below — they appear automatically in your model selector and inside{' '}
                  <strong>⚖️ Compare Models</strong> so you can compare <strong>Gemini Robotics ER-2</strong> vs{' '}
                  <strong>OpenRouter Nemotron / MiMo / Qwen / Voxtral</strong> vs <strong>Groq Whisper Free</strong> vs{' '}
                  <strong>Deepgram Medical ($200 credit)</strong> on the <strong>exact same audio &amp; prompt</strong>.
                </p>
              </div>

              {/* Card 1: OpenRouter Free & Low-Cost Non-Gemini Audio/Text Models */}
              <div className="p-4 rounded-xl border border-teal-200 dark:border-teal-800/70 bg-white dark:bg-slate-900/70 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <span>1. OpenRouter (Audio + Text — ₹0 Free &amp; Ultra-Cheap)</span>
                    </h4>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Same <code className="font-mono">sk-or-v1-...</code> key unlocks NVIDIA Nemotron Omni 30B (Free), Xiaomi MiMo v2.6 Flash, Qwen 3.8 Omni Flash, Voxtral Small, DeepSeek v3.2 &amp; Custom Slugs.
                    </p>
                  </div>
                  <a
                    href="https://openrouter.ai/settings/keys"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-teal-600 dark:text-teal-400 hover:underline shrink-0"
                  >
                    Get OpenRouter Key <ExternalLink className="w-3 h-3" />
                  </a>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      OpenRouter API Key (<code className="font-mono">sk-or-v1-...</code>)
                    </label>
                    <div className="relative">
                      <input
                        type={showUpiKeyInput ? 'text' : 'password'}
                        value={upiApiKeyInput}
                        onChange={(e) => setUpiApiKeyInput(e.target.value)}
                        placeholder="sk-or-v1-..."
                        className="w-full pr-9 pl-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-teal-500 outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowUpiKeyInput((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                        title={showUpiKeyInput ? 'Hide key' : 'Show key'}
                      >
                        {showUpiKeyInput ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Optional Custom OpenRouter Model Slug
                    </label>
                    <input
                      type="text"
                      value={openRouterCustomSlugInput}
                      onChange={(e) => setOpenRouterCustomSlugInput(e.target.value)}
                      placeholder="e.g. nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free"
                      className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-teal-500 outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleTestUpiGateway}
                    disabled={isTestingUpi}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-teal-300 dark:border-teal-700 text-teal-700 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/50 cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isTestingUpi ? 'animate-spin' : ''}`} />
                    Test OpenRouter
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveOpenRouterNonGeminiKey}
                    className="px-3.5 py-1.5 text-xs font-bold rounded-lg bg-teal-600 hover:bg-teal-700 text-white cursor-pointer"
                  >
                    Save OpenRouter Key &amp; Slug
                  </button>
                  {hasUpiGatewayKey(upiConfig) && (
                    <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300">
                      Saved: {getMaskedUpiGatewayKey(upiConfig)}
                    </span>
                  )}
                </div>

                {upiTestResult && (
                  <div
                    className={`p-2.5 rounded-lg text-xs border ${
                      upiTestResult.ok
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                        : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                    }`}
                  >
                    {upiTestResult.message}
                  </div>
                )}
              </div>

              {/* Card 2: Groq Free Tier */}
              <div className="p-4 rounded-xl border border-orange-200 dark:border-orange-800/70 bg-white dark:bg-slate-900/70 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <span>2. Groq Free Tier (Whisper Large v3 Turbo → GPT-OSS 120B / Qwen 3.8)</span>
                    </h4>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Free tier (~2,000 audio sec/hr + 1,000+ LLM req/day). Ultra-fast 2-step pipeline with radiology prompt hinting.
                    </p>
                  </div>
                  <a
                    href="https://console.groq.com/keys"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-orange-600 dark:text-orange-400 hover:underline shrink-0"
                  >
                    Get Free Groq Key <ExternalLink className="w-3 h-3" />
                  </a>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Groq API Key (<code className="font-mono">gsk_...</code>)
                    </label>
                    <div className="relative">
                      <input
                        type={showGroqKey ? 'text' : 'password'}
                        value={groqKeyInput}
                        onChange={(e) => setGroqKeyInput(e.target.value)}
                        placeholder="gsk_..."
                        className="w-full pr-9 pl-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-orange-500 outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowGroqKey((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                      >
                        {showGroqKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Whisper Model
                    </label>
                    <select
                      value={groqSttModel}
                      onChange={(e) => setGroqSttModel(e.target.value === 'whisper-large-v3' ? 'whisper-large-v3' : 'whisper-large-v3-turbo')}
                      className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      <option value="whisper-large-v3-turbo">whisper-large-v3-turbo (Fastest)</option>
                      <option value="whisper-large-v3">whisper-large-v3 (Higher Accuracy)</option>
                    </select>
                  </div>
                </div>

                <p className="text-[11px] text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded-lg px-2.5 py-1.5">
                  <strong>Privacy note:</strong> Keep dictated patient names out of audio unless Zero Data Retention (ZDR) is enabled in your Groq console settings.
                </p>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleTestGroq}
                    disabled={isTestingGroq}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-orange-300 dark:border-orange-700 text-orange-700 dark:text-orange-300 hover:bg-orange-50 dark:hover:bg-orange-950/50 cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isTestingGroq ? 'animate-spin' : ''}`} />
                    Test Groq
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveGroq}
                    className="px-3.5 py-1.5 text-xs font-bold rounded-lg bg-orange-600 hover:bg-orange-700 text-white cursor-pointer"
                  >
                    Save Groq Key
                  </button>
                  {hasGroqKey(externalConfig) && (
                    <button
                      type="button"
                      onClick={handleClearGroq}
                      className="px-2.5 py-1.5 text-xs font-semibold rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                  {hasGroqKey(externalConfig) && (
                    <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300">
                      Connected: {getMaskedExternalKey(externalConfig.groqApiKey)}
                    </span>
                  )}
                </div>

                {groqTestResult && (
                  <div
                    className={`p-2.5 rounded-lg text-xs border ${
                      groqTestResult.ok
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                        : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                    }`}
                  >
                    {groqTestResult.message}
                  </div>
                )}
              </div>

              {/* Card 3: Deepgram Medical ($200 Free Credit) */}
              <div className="p-4 rounded-xl border border-indigo-200 dark:border-indigo-800/70 bg-white dark:bg-slate-900/70 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                      3. Deepgram Nova-3 Medical ($200 Free Credit ≈ 46,000 min)
                    </h4>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Clinical medical vocabulary STT + radiology keyterms, paired automatically with Free Groq GPT-OSS 120B, OpenRouter Qwen, or Gemini 3.8 Flash.
                    </p>
                  </div>
                  <a
                    href="https://console.deepgram.com/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline shrink-0"
                  >
                    Claim $200 Credit <ExternalLink className="w-3 h-3" />
                  </a>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Deepgram API Key
                    </label>
                    <div className="relative">
                      <input
                        type={showDeepgramKey ? 'text' : 'password'}
                        value={deepgramKeyInput}
                        onChange={(e) => setDeepgramKeyInput(e.target.value)}
                        placeholder="dg_... / Token"
                        className="w-full pr-9 pl-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:ring-2 focus:ring-indigo-500 outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowDeepgramKey((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                      >
                        {showDeepgramKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                      Deepgram Model
                    </label>
                    <select
                      value={deepgramSttModel}
                      onChange={(e) => setDeepgramSttModel(e.target.value === 'nova-3' ? 'nova-3' : 'nova-3-medical')}
                      className="w-full px-2.5 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                    >
                      <option value="nova-3-medical">nova-3-medical (Clinical)</option>
                      <option value="nova-3">nova-3 (General + Multilingual)</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleTestDeepgram}
                    disabled={isTestingDeepgram}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isTestingDeepgram ? 'animate-spin' : ''}`} />
                    Test Deepgram CORS
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveDeepgram}
                    className="px-3.5 py-1.5 text-xs font-bold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer"
                  >
                    Save Deepgram Key
                  </button>
                  {hasDeepgramKey(externalConfig) && (
                    <button
                      type="button"
                      onClick={handleClearDeepgram}
                      className="px-2.5 py-1.5 text-xs font-semibold rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                  {hasDeepgramKey(externalConfig) && (
                    <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300">
                      Connected: {getMaskedExternalKey(externalConfig.deepgramApiKey)}
                    </span>
                  )}
                </div>

                {deepgramTestResult && (
                  <div
                    className={`p-2.5 rounded-lg text-xs border ${
                      deepgramTestResult.ok
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                        : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                    }`}
                  >
                    {deepgramTestResult.message}
                  </div>
                )}
              </div>

              {/* Card 4: Collapsible AssemblyAI ($50 Free) & Cloudflare Workers AI Free Proxy */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/40 space-y-3">
                <button
                  type="button"
                  onClick={() => setShowAdvancedExternalProviders((v) => !v)}
                  className="w-full flex items-center justify-between text-left cursor-pointer"
                >
                  <div>
                    <span className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
                      4. Advanced: AssemblyAI ($50 Credit) &amp; Cloudflare Workers AI Free Proxy (10k neurons/day)
                    </span>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Optional extra non-Gemini engines &amp; serverless free edge worker support
                    </p>
                  </div>
                  {showAdvancedExternalProviders ? (
                    <ChevronUp className="w-4 h-4 text-slate-500" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-slate-500" />
                  )}
                </button>

                {showAdvancedExternalProviders && (
                  <div className="pt-2 space-y-4 border-t border-slate-200 dark:border-slate-700">
                    {/* AssemblyAI */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-bold text-slate-800 dark:text-slate-200">
                          AssemblyAI API Key ($50 Free Credit ≈ 333 hrs)
                        </label>
                        <a
                          href="https://www.assemblyai.com/app/account"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline inline-flex items-center gap-1"
                        >
                          AssemblyAI Key <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <div className="relative flex-1 min-w-[200px]">
                          <input
                            type={showAssemblyKey ? 'text' : 'password'}
                            value={assemblyKeyInput}
                            onChange={(e) => setAssemblyKeyInput(e.target.value)}
                            placeholder="AssemblyAI API key..."
                            className="w-full pr-9 pl-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                          />
                          <button
                            type="button"
                            onClick={() => setShowAssemblyKey((v) => !v)}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 cursor-pointer"
                          >
                            {showAssemblyKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={handleTestAssembly}
                          disabled={isTestingAssembly}
                          className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-600 cursor-pointer"
                        >
                          {isTestingAssembly ? 'Testing...' : 'Test'}
                        </button>
                        <button
                          type="button"
                          onClick={handleSaveAssembly}
                          className="px-3 py-1.5 text-xs font-bold rounded-lg bg-slate-800 dark:bg-slate-700 text-white cursor-pointer"
                        >
                          Save
                        </button>
                        {hasAssemblyAiKey(externalConfig) && (
                          <button type="button" onClick={handleClearAssembly} className="px-2 text-xs text-rose-500 cursor-pointer">
                            Clear
                          </button>
                        )}
                      </div>
                      {assemblyTestResult && (
                        <p className={`text-[11px] ${assemblyTestResult.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                          {assemblyTestResult.message}
                        </p>
                      )}
                    </div>

                    {/* Cloudflare Workers AI Proxy */}
                    <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-700">
                      <label className="block text-xs font-bold text-slate-800 dark:text-slate-200">
                        Cloudflare Workers AI Edge Proxy URL (Free 10,000 Neurons/day)
                      </label>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <input
                          type="url"
                          value={cfUrlInput}
                          onChange={(e) => setCfUrlInput(e.target.value)}
                          placeholder="https://raddoc-cf-ai.your-subdomain.workers.dev"
                          className="px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                        <input
                          type="password"
                          value={cfTokenInput}
                          onChange={(e) => setCfTokenInput(e.target.value)}
                          placeholder="Optional Bearer auth token"
                          className="px-3 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                        />
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={handleTestCloudflare}
                          disabled={isTestingCf}
                          className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 dark:border-slate-600 cursor-pointer"
                        >
                          {isTestingCf ? 'Testing...' : 'Test Proxy'}
                        </button>
                        <button
                          type="button"
                          onClick={handleSaveCloudflare}
                          className="px-3 py-1.5 text-xs font-bold rounded-lg bg-slate-800 dark:bg-slate-700 text-white cursor-pointer"
                        >
                          Save Worker URL
                        </button>
                        {hasCloudflareProxy(externalConfig) && (
                          <button type="button" onClick={handleClearCloudflare} className="px-2 text-xs text-rose-500 cursor-pointer">
                            Clear
                          </button>
                        )}
                      </div>
                      {cfTestResult && (
                        <p className={`text-[11px] ${cfTestResult.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                          {cfTestResult.message}
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Ready Non-Gemini Models Status Pills */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-800/40 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    Selectable Non-Gemini Models in Model Picker &amp; Comparison Modal
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Green = Ready Now
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {externalModelsStatus.map((m) => (
                    <span
                      key={m.value}
                      title={m.requiresNote || `${m.label} (${m.estInrSummary})`}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                        m.connected
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-800/70'
                          : 'bg-slate-100 text-slate-500 border-slate-200 dark:bg-slate-900 dark:text-slate-400 dark:border-slate-700'
                      }`}
                    >
                      {m.connected ? <CheckCircle2 className="w-3 h-3 shrink-0" /> : <Key className="w-3 h-3 shrink-0" />}
                      <span>{m.label}</span>
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Privacy Note */}
          <div className="p-3 rounded-xl bg-slate-100/70 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-700/60 flex items-start gap-2.5 text-xs text-slate-500 dark:text-slate-400">
            <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
            <div>
              <span className="font-semibold text-slate-700 dark:text-slate-300">Privacy &amp; Clinical Note:</span> Custom keys remain privately on this device in your browser (and your personal Google Drive if connected) and are sent directly to{' '}
              <strong>
                {activeModalTab === 'external'
                  ? 'your chosen provider (OpenRouter / Groq / Deepgram / AssemblyAI / Cloudflare)'
                  : tierMode === 'upi_gateway'
                  ? 'OpenRouter'
                  : 'Google Gemini'}
              </strong>.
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
