import React, { useState, useRef, useEffect, useMemo } from 'react';
import ChevronDownIcon from '../icons/ChevronDownIcon';
import SparklesIcon from '../icons/SparklesIcon';
import { useAudioRecorder } from '../../hooks/useAudioRecorder';
import { transcribeAudioForPrompt, findBuiltinTemplates } from '../../services/geminiService';
import { FileText, Eye } from 'lucide-react';
import MicIcon from '../icons/MicIcon';
import StopIcon from '../icons/StopIcon';
import Spinner from './Spinner';
import TemplateSelectionModal, { ModalTemplateItem } from './TemplateSelectionModal';
import StyleLearningModal from './StyleLearningModal';
import { REPORT_TEMPLATES, ReportTemplate } from '../../constants';
import ImageIcon from '../icons/ImageIcon';
import CloseIcon from '../icons/CloseIcon';
import TrashIcon from '../icons/TrashIcon';
import SearchIcon from '../icons/SearchIcon';
import { saveUserTemplate, getUserTemplates, deleteUserTemplate, deleteUploadedPack, deleteAllCustomTemplates, updateUploadedPackGlobalSkill, UserTemplate, getTemplateDisplayId, allotNextCustomTemplateId } from '../../services/templateStorage';
import { parseDocx } from '../../services/docxService';
import { getTemplateDocxBase64 } from '../../services/builtInTemplates';
import { getUpcomingTemplate, setUpcomingTemplate, clearUpcomingTemplate, subscribeToUpcomingTemplate, UpcomingTemplateConfig, buildCombinedTemplateBundle, extractTemplateTagIds } from '../../services/upcomingTemplateService';
import {
  inspectTemplatePack,
  importTemplatePack,
  exportCustomTemplatesAsZip,
  inferTemplateModality,
  getGlobalSkillForPackSource,
  AI_PACK_BUILDER_PROMPT,
  InspectedTemplatePack,
} from '../../services/templatePackService';

export interface DocxTemplateData {
  name: string;
  data?: string;
  size: number;
  extractedText: string;
  extractedHtml?: string;
  templatePrompt?: string;
  templateIds?: string[];
  templateMode?: 'single' | 'merge';
  skillPrompt?: string;
  isUserCustomTemplate?: boolean;
}

const readFileAsBase64 = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read DOCX bytes.'));
    reader.readAsDataURL(file);
  });

const CustomPromptInput: React.FC<{
  prompt: string;
  onPromptChange: (prompt: string) => void;
  className?: string;
  images?: Array<{ data: string; mimeType: string }>;
  onImagesChange?: (images: Array<{ data: string; mimeType: string }>) => void;
  customDocx?: DocxTemplateData | null;
  onCustomDocxChange?: (docx: DocxTemplateData | null) => void;
  isLiveMode?: boolean;
  selectedModel?: string;
  onTemplateApplied?: (prompt: string, docx?: DocxTemplateData | null) => void;
}> = ({ prompt, onPromptChange, className, images = [], onImagesChange, customDocx, onCustomDocxChange, isLiveMode = false, selectedModel, onTemplateApplied }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [previewingTemplate, setPreviewingTemplate] = useState<ModalTemplateItem | null>(null);
  const [isStyleModalOpen, setIsStyleModalOpen] = useState(false);
  const { isRecording, startRecording, stopRecording, error: recorderError } = useAudioRecorder('prompt_voice');
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [transcriptionError, setTranscriptionError] = useState<string | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const dragCounter = useRef(0);

  // Custom template management states
  const [savedTemplates, setSavedTemplates] = useState<UserTemplate[]>([]);
  const [activeTab, setActiveTab] = useState<'saved' | 'create' | 'builtin'>('saved');
  const [templateName, setTemplateName] = useState('');
  const [templateText, setTemplateText] = useState('');
  const [templateSkillPrompt, setTemplateSkillPrompt] = useState('');
  const [editingCustomTemplateId, setEditingCustomTemplateId] = useState<string | null>(null);
  const [templateImages, setTemplateImages] = useState<Array<{ data: string; mimeType: string }>>([]);
  const [templateDocx, setTemplateDocx] = useState<DocxTemplateData | null>(null);
  const [isParsingDocx, setIsParsingDocx] = useState(false);
  const [docxParseError, setDocxParseError] = useState<string | null>(null);
  const [templateSaveSuccess, setTemplateSaveSuccess] = useState(false);
  const [templateSaveError, setTemplateSaveError] = useState<string | null>(null);
  const [appliedTemplateName, setAppliedTemplateName] = useState<string | null>(null);
  const [deletingTemplateId, setDeletingTemplateId] = useState<string | null>(null);
  const [activeUpcoming, setActiveUpcoming] = useState<UpcomingTemplateConfig | null>(() => getUpcomingTemplate());
  const [selectedSavedTemplateIds, setSelectedSavedTemplateIds] = useState<string[]>([]);
  const templateFileInputRef = useRef<HTMLInputElement>(null);
  const templateDocxInputRef = useRef<HTMLInputElement>(null);
  const templatePackInputRef = useRef<HTMLInputElement>(null);

  // Universal .zip / .json template pack import/export states
  const [inspectedPack, setInspectedPack] = useState<InspectedTemplatePack | null>(null);
  const [selectedPackSourceId, setSelectedPackSourceId] = useState('');
  const [packIncludeSkills, setPackIncludeSkills] = useState(true);
  const [packIncludeGlobalSkill, setPackIncludeGlobalSkill] = useState(true);
  const [packGlobalSkillDraft, setPackGlobalSkillDraft] = useState('');
  const [showPackGlobalSkillEditor, setShowPackGlobalSkillEditor] = useState(false);
  const [showPackGuide, setShowPackGuide] = useState(false);
  const [showFullAiPrompt, setShowFullAiPrompt] = useState(false);
  const [copiedAiPrompt, setCopiedAiPrompt] = useState(false);
  const [packDuplicateMode, setPackDuplicateMode] = useState<'skip' | 'overwrite'>('skip');
  const [isInspectingPack, setIsInspectingPack] = useState(false);
  const [isImportingPack, setIsImportingPack] = useState(false);
  const [isExportingPack, setIsExportingPack] = useState(false);
  const [packProgress, setPackProgress] = useState<{ done: number; total: number; label: string } | null>(null);
  const [packMessage, setPackMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [editingPackKey, setEditingPackKey] = useState<string | null>(null);
  const [editingPackGlobalSkill, setEditingPackGlobalSkill] = useState('');
  const [isSavingPackGlobalSkill, setIsSavingPackGlobalSkill] = useState(false);

  const applyInspectedPackState = (pack: InspectedTemplatePack) => {
    setInspectedPack(pack);
    setSelectedPackSourceId(pack.defaultSourceId);
    const defaultSource = pack.sources.find(s => s.id === pack.defaultSourceId) || pack.sources[0];
    setPackIncludeSkills(Boolean(defaultSource && defaultSource.withSkillsCount > 0));
    const detectedGlobal = getGlobalSkillForPackSource(pack, pack.defaultSourceId);
    setPackGlobalSkillDraft(detectedGlobal?.text || '');
    setPackIncludeGlobalSkill(Boolean(detectedGlobal?.text));
    setShowPackGlobalSkillEditor(false);
  };

  const handleCopyAiPackPrompt = async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(AI_PACK_BUILDER_PROMPT);
      } else {
        const ta = document.createElement('textarea');
        ta.value = AI_PACK_BUILDER_PROMPT;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedAiPrompt(true);
      setTimeout(() => setCopiedAiPrompt(false), 3000);
    } catch {
      setShowFullAiPrompt(true);
    }
  };

  const handleTemplatePackSelect = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (event.target) event.target.value = '';
    if (!file) return;
    setPackMessage(null);
    setIsInspectingPack(true);
    try {
      const pack = await inspectTemplatePack(file);
      applyInspectedPackState(pack);
      setActiveTab('saved');
    } catch (err) {
      setInspectedPack(null);
      setPackMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to read template pack file.',
      });
    } finally {
      setIsInspectingPack(false);
    }
  };

  const handleConfirmPackImport = async () => {
    if (!inspectedPack) return;
    setIsImportingPack(true);
    setPackMessage(null);
    setPackProgress({ done: 0, total: 1, label: 'Starting import...' });
    try {
      const hasDraftGlobal = packGlobalSkillDraft.trim().length > 0;
      const result = await importTemplatePack(inspectedPack, {
        sourceId: selectedPackSourceId || inspectedPack.defaultSourceId,
        includeSkills: packIncludeSkills,
        includeGlobalSkill: packIncludeGlobalSkill && hasDraftGlobal,
        globalSkillOverride: hasDraftGlobal ? packGlobalSkillDraft : '',
        duplicateMode: packDuplicateMode,
        onProgress: (done, total, currentName) => {
          setPackProgress({ done, total, label: currentName });
        },
      });
      await loadSavedTemplates();
      setInspectedPack(null);
      setPackGlobalSkillDraft('');
      setShowPackGlobalSkillEditor(false);
      setPackMessage({
        type: 'success',
        text: `Imported ${result.added} new, ${result.updated} updated, ${result.skipped} skipped (${result.totalCustom} custom total).`,
      });
      setTimeout(() => setPackMessage(null), 6000);
    } catch (err) {
      setPackMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to import template pack.',
      });
    } finally {
      setIsImportingPack(false);
      setPackProgress(null);
    }
  };

  const handleExportCustomPack = async () => {
    setIsExportingPack(true);
    setPackMessage(null);
    try {
      const { blob, count, fileName } = await exportCustomTemplatesAsZip();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      setPackMessage({
        type: 'success',
        text: `Exported ${count} custom template${count === 1 ? '' : 's'} to ${fileName}.`,
      });
      setTimeout(() => setPackMessage(null), 5000);
    } catch (err) {
      setPackMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to export custom templates.',
      });
    } finally {
      setIsExportingPack(false);
    }
  };

  const [deletingPackKey, setDeletingPackKey] = useState<string | null>(null);

  const customTemplatesList = useMemo(
    () => savedTemplates.filter(t => !t.isBuiltIn && !t.id.startsWith('builtin_') && !t.id.startsWith('tpl_')),
    [savedTemplates]
  );

  const uploadedPacks = useMemo(() => {
    const groups = new Map<string, { key: string; name: string; count: number; latestAt: number; globalSkillPrompt?: string; perTemplateSkillsCount: number }>();
    for (const tpl of customTemplatesList) {
      const key = tpl.sourcePackId || tpl.sourcePackName;
      if (!key) continue;
      const name = tpl.sourcePackName || tpl.sourcePackId || 'Uploaded Pack';
      const hasTplSkill = Boolean(tpl.skillPrompt && tpl.skillPrompt.trim());
      const gSkill = tpl.globalSkillPrompt && tpl.globalSkillPrompt.trim() ? tpl.globalSkillPrompt.trim() : undefined;
      const existing = groups.get(key);
      if (existing) {
        existing.count += 1;
        if (hasTplSkill) existing.perTemplateSkillsCount += 1;
        if (!existing.globalSkillPrompt && gSkill) existing.globalSkillPrompt = gSkill;
        if ((tpl.createdAt || 0) > existing.latestAt) existing.latestAt = tpl.createdAt || 0;
      } else {
        groups.set(key, {
          key,
          name,
          count: 1,
          latestAt: tpl.createdAt || 0,
          globalSkillPrompt: gSkill,
          perTemplateSkillsCount: hasTplSkill ? 1 : 0,
        });
      }
    }
    return Array.from(groups.values()).sort((a, b) => b.latestAt - a.latestAt);
  }, [customTemplatesList]);

  const handleSavePackGlobalSkill = async (packKey: string, packName: string) => {
    setIsSavingPackGlobalSkill(true);
    setPackMessage(null);
    try {
      const { updated } = await updateUploadedPackGlobalSkill(packKey, editingPackGlobalSkill);
      await loadSavedTemplates();
      setEditingPackKey(null);
      setPackMessage({
        type: 'success',
        text: editingPackGlobalSkill.trim()
          ? `Saved global skill for "${packName}" (${updated} template${updated === 1 ? '' : 's'} updated).`
          : `Cleared global skill for "${packName}" (${updated} template${updated === 1 ? '' : 's'} updated).`,
      });
      setTimeout(() => setPackMessage(null), 5000);
    } catch (err) {
      setPackMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to save global pack skill.',
      });
    } finally {
      setIsSavingPackGlobalSkill(false);
    }
  };

  const handleDeleteUploadedPack = async (packKey: string, packName: string, count: number) => {
    const confirmed = window.confirm(
      `Delete uploaded pack "${packName}" and all ${count} template${count === 1 ? '' : 's'} imported from it?\n\nYour 300 built-in templates and other custom templates will NOT be affected.`
    );
    if (!confirmed) return;

    setDeletingPackKey(packKey);
    setPackMessage(null);
    try {
      const removedIds = new Set(
        customTemplatesList
          .filter(t => (t.sourcePackId || t.sourcePackName) === packKey)
          .map(t => t.id)
      );
      const result = await deleteUploadedPack(packKey);
      setSelectedSavedTemplateIds(prev => prev.filter(id => !removedIds.has(id)));
      await loadSavedTemplates();
      setPackMessage({
        type: 'success',
        text: `Deleted ${result.deleted} template${result.deleted === 1 ? '' : 's'} from "${packName}" (${result.totalCustom} custom remaining).`,
      });
      setTimeout(() => setPackMessage(null), 6000);
    } catch (err) {
      setPackMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete uploaded pack.',
      });
    } finally {
      setDeletingPackKey(null);
    }
  };

  const handleDeleteAllCustom = async () => {
    if (customTemplatesList.length === 0) return;
    const confirmed = window.confirm(
      `Delete ALL ${customTemplatesList.length} custom template${customTemplatesList.length === 1 ? '' : 's'} (including all uploaded packs)?\n\nYour 300 built-in templates will NOT be affected.`
    );
    if (!confirmed) return;

    setDeletingPackKey('__all__');
    setPackMessage(null);
    try {
      const removedIds = new Set(customTemplatesList.map(t => t.id));
      const result = await deleteAllCustomTemplates();
      setSelectedSavedTemplateIds(prev => prev.filter(id => !removedIds.has(id)));
      await loadSavedTemplates();
      setPackMessage({
        type: 'success',
        text: `Deleted all ${result.deleted} custom template${result.deleted === 1 ? '' : 's'}. Built-in templates are untouched.`,
      });
      setTimeout(() => setPackMessage(null), 6000);
    } catch (err) {
      setPackMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete custom templates.',
      });
    } finally {
      setDeletingPackKey(null);
    }
  };

  const toggleSavedTemplateSelection = (tmplId: string) => {
    setSelectedSavedTemplateIds(prev => {
      if (prev.includes(tmplId)) {
        return prev.filter(id => id !== tmplId);
      } else {
        return [...prev, tmplId];
      }
    });
  };

  const handleApplySavedCombination = async (forUpcoming = false) => {
    if (selectedSavedTemplateIds.length === 0) return;
    const selected = selectedSavedTemplateIds
      .map(id => savedTemplates.find(t => t.id === id))
      .filter((t): t is UserTemplate => Boolean(t));
    if (selected.length === 0) return;

    if (selected.length === 1) {
      await handleApplyCustomTemplate(selected[0], forUpcoming);
      setSelectedSavedTemplateIds([]);
      return;
    }

    const reportTemplates = selected.map(t => {
      const cleanId = t.id.startsWith('builtin_') ? t.id.replace('builtin_', '') : t.id;
      return {
        id: cleanId,
        templateId: t.templateId,
        name: t.name,
        category: t.category || (t.id.includes('ct') ? 'CT' : t.id.includes('mri') ? 'MRI' : 'GENERAL'),
        modality: t.modality || (t.id.includes('ct') ? 'CT' : t.id.includes('mri') ? 'MRI' : undefined),
        lines: t.lines && t.lines.length > 0 ? t.lines : (t.text ? t.text.split('\n').filter(Boolean) : []),
        content: t.text || (t.lines ? t.lines.join('\n') : ''),
        docxBase64: t.docxFile?.data,
        fileName: t.docxFile?.name,
        images: t.images || [],
        isCustom: !t.isBuiltIn && !t.id.startsWith('builtin_'),
      };
    });

    if (forUpcoming) {
      await setUpcomingTemplate(reportTemplates);
      setActiveUpcoming(getUpcomingTemplate());
    }

    await handleSelectTemplate(reportTemplates);
    setSelectedSavedTemplateIds([]);
  };

  const activeTemplateDisplayName = useMemo(() => {
    if (appliedTemplateName) {
      return appliedTemplateName;
    }
    const tagSource = [customDocx?.templatePrompt, prompt].filter(Boolean).join('\n');
    const promptTagIds = extractTemplateTagIds(tagSource);
    if (promptTagIds.length > 0) {
      const matchedBuiltins = findBuiltinTemplates(tagSource);
      const resolvedNames = promptTagIds.map(tagId => {
        const cleanNorm = tagId.replace(/^builtin_/i, '').toLowerCase();
        const builtinMatch = matchedBuiltins.find(b => b.id.toLowerCase() === cleanNorm);
        if (builtinMatch) return builtinMatch.name;
        const customMatch = savedTemplates.find(st =>
          (st.templateId && st.templateId.toLowerCase() === cleanNorm) ||
          st.id.replace(/^builtin_/i, '').toLowerCase() === cleanNorm
        );
        return customMatch?.name || tagId;
      });
      if (resolvedNames.length > 0) {
        return resolvedNames.join(' + ');
      }
    }
    const singlePromptMatch = tagSource.match(/Merged with template:\s*([^\n.]+?)(?:\.|\n|$)/i);
    if (singlePromptMatch && singlePromptMatch[1]) {
      return singlePromptMatch[1].trim();
    }
    const matched = findBuiltinTemplates(tagSource);
    if (matched.length > 0) {
      return matched.map(t => t.name).join(' + ');
    }
    if (customDocx) {
      return customDocx.name;
    }
    if (activeUpcoming) {
      return activeUpcoming.name;
    }
    return null;
  }, [appliedTemplateName, activeUpcoming, prompt, customDocx, savedTemplates]);

  const isCombinedTemplateActive = useMemo(() => {
    const tagSource = [customDocx?.templatePrompt, prompt].filter(Boolean).join('\n');
    if (customDocx?.templateMode === 'merge') return true;
    if (extractTemplateTagIds(tagSource).length > 1) return true;
    if ((customDocx?.extractedText?.match(/===\s*TEMPLATE:/gi)?.length ?? 0) > 1) return true;
    if (activeTemplateDisplayName && (activeTemplateDisplayName.includes('+') || activeTemplateDisplayName.toLowerCase().includes('combined'))) {
      return true;
    }
    const matched = findBuiltinTemplates(tagSource);
    return matched.length > 1;
  }, [activeTemplateDisplayName, prompt, customDocx]);

  const handleClearActiveTemplates = () => {
    if (onCustomDocxChange) {
      onCustomDocxChange(null);
    }
    if (onImagesChange) {
      onImagesChange([]);
    }
    setAppliedTemplateName(null);
    setSelectedSavedTemplateIds([]);
    clearUpcomingTemplate();
    setActiveUpcoming(null);
  };

  useEffect(() => {
    setActiveUpcoming(getUpcomingTemplate());
    const unsub = subscribeToUpcomingTemplate(setActiveUpcoming);
    return unsub;
  }, []);

  // Load saved templates from browser database
  const loadSavedTemplates = async () => {
    try {
      const templates = await getUserTemplates();
      setSavedTemplates(templates);
    } catch (err) {
      console.warn('Failed to load user templates:', err);
    }
  };

  useEffect(() => {
    if (isOpen) {
      loadSavedTemplates();
    }
  }, [isOpen]);

  const handleMicClick = async () => {
    setTranscriptionError(null);
    if (isRecording) {
      setIsTranscribing(true);
      try {
        const audioBlob = await stopRecording();
        if (audioBlob && audioBlob.size > 0) {
          const transcript = await transcribeAudioForPrompt(audioBlob, selectedModel);
          const newPrompt = prompt ? `${prompt} ${transcript}` : transcript;
          onPromptChange(newPrompt);
        }
      } catch (err) {
        setTranscriptionError(err instanceof Error ? err.message : 'An unknown error occurred during transcription.');
      } finally {
        setIsTranscribing(false);
      }
    } else {
      await startRecording();
    }
  };

  const [savedSearchQuery, setSavedSearchQuery] = useState('');
  const [savedModalityFilter, setSavedModalityFilter] = useState<'ALL' | 'CT' | 'MRI' | 'USER'>('ALL');

  const filteredSavedTemplates = useMemo(() => {
    let list = savedTemplates;
    if (savedModalityFilter === 'CT') {
      list = list.filter(t => (t.modality || t.category || '').toUpperCase().includes('CT'));
    } else if (savedModalityFilter === 'MRI') {
      list = list.filter(t => (t.modality || t.category || '').toUpperCase().includes('MRI'));
    } else if (savedModalityFilter === 'USER') {
      list = list.filter(t => !t.isBuiltIn);
    }
    if (savedSearchQuery.trim()) {
      const q = savedSearchQuery.toLowerCase().trim();
      list = list.filter(t => {
        const dId = getTemplateDisplayId(t).toLowerCase();
        const idSearch = `id:${dId} id ${dId} #${dId} ${dId} ${t.id}`.toLowerCase();
        return t.name.toLowerCase().includes(q) || idSearch.includes(q);
      });
    }
    return list;
  }, [savedTemplates, savedModalityFilter, savedSearchQuery]);

  const handleSelectTemplate = async (template: ReportTemplate | ReportTemplate[]) => {
    const items = Array.isArray(template) ? template : [template];
    const bundle = await buildCombinedTemplateBundle(items);

    if (onCustomDocxChange) {
      onCustomDocxChange(bundle.docxData);
    }
    if (onImagesChange && bundle.images.length > 0) {
      onImagesChange(bundle.images);
    }
    if (onTemplateApplied) {
      onTemplateApplied(bundle.promptText, bundle.docxData);
    }

    setAppliedTemplateName(
      items.length > 1
        ? `Merged (${items.length}): ${bundle.name}`
        : `Template: ${bundle.name}`
    );
    setIsModalOpen(false);
    setTimeout(() => setAppliedTemplateName(null), 4000);
  };

  const handleProcessDocxFile = async (file: File, isTemplateCreation = false) => {
    setIsParsingDocx(true);
    setDocxParseError(null);
    try {
      const [parsed, docxBase64] = await Promise.all([
        parseDocx(file),
        readFileAsBase64(file).catch(() => ''),
      ]);
      const docxData: DocxTemplateData = {
        name: parsed.fileName,
        ...(docxBase64 ? { data: docxBase64 } : {}),
        size: parsed.fileSize,
        extractedText: parsed.text,
        extractedHtml: parsed.html,
      };

      if (isTemplateCreation) {
        setTemplateDocx(docxData);
        if (!templateName.trim()) {
          setTemplateName(parsed.fileName.replace(/\.[^/.]+$/, ''));
        }
        if (!templateText.trim()) {
          setTemplateText(parsed.text);
        }
      } else {
        if (onCustomDocxChange) {
          onCustomDocxChange({
            ...docxData,
            templateMode: 'single',
            isUserCustomTemplate: true,
          });
        }
        setAppliedTemplateName(`DOCX ${parsed.fileName}`);
        setTimeout(() => setAppliedTemplateName(null), 4000);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to parse DOCX file.';
      setDocxParseError(msg);
    } finally {
      setIsParsingDocx(false);
    }
  };

  const processFiles = (files: FileList | null) => {
    if (files && files.length > 0) {
      // Check for DOCX files or ZIP/JSON template packs
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const lower = file.name.toLowerCase();
        if (lower.endsWith('.docx') || file.type.includes('wordprocessingml')) {
          handleProcessDocxFile(file, false);
          return;
        }
        if (lower.endsWith('.zip') || file.type.includes('zip')) {
          setPackMessage(null);
          setIsInspectingPack(true);
          setIsModalOpen(true);
          setActiveTab('saved');
          inspectTemplatePack(file)
            .then((pack) => {
              applyInspectedPackState(pack);
            })
            .catch((err) => {
              setInspectedPack(null);
              setPackMessage({
                type: 'error',
                text: err instanceof Error ? err.message : 'Failed to read template pack file.',
              });
            })
            .finally(() => setIsInspectingPack(false));
          return;
        }
      }

      if (onImagesChange) {
        const newImagesPromises = Array.from(files).map(file => {
          return new Promise<{ data: string; mimeType: string } | null>(resolve => {
            if (file.type.startsWith('image/')) {
              const reader = new FileReader();
              reader.onloadend = () => {
                if (reader.result) {
                  const base64data = (reader.result as string).split(',')[1];
                  resolve({ data: base64data, mimeType: file.type });
                } else {
                  resolve(null);
                }
              };
              reader.readAsDataURL(file);
            } else {
              resolve(null);
            }
          });
        });

        Promise.all(newImagesPromises).then(newImages => {
          const validNewImages = newImages.filter((img): img is { data: string; mimeType: string } => img !== null);
          if (onImagesChange) {
            onImagesChange([...images, ...validNewImages]);
          }
        });
      }
    }
  };

  const processTemplateFiles = (files: FileList | null) => {
    if (files && files.length > 0) {
      // If docx file is uploaded, process it
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        if (file.name.toLowerCase().endsWith('.docx') || file.type.includes('wordprocessingml')) {
          handleProcessDocxFile(file, true);
          return;
        }
      }

      const newImagesPromises = Array.from(files).map(file => {
        return new Promise<{ data: string; mimeType: string } | null>(resolve => {
          if (file.type.startsWith('image/')) {
            const reader = new FileReader();
            reader.onloadend = () => {
              if (reader.result) {
                const base64data = (reader.result as string).split(',')[1];
                resolve({ data: base64data, mimeType: file.type });
              } else {
                resolve(null);
              }
            };
            reader.readAsDataURL(file);
          } else {
            resolve(null);
          }
        });
      });

      Promise.all(newImagesPromises).then(newImages => {
        const validNewImages = newImages.filter((img): img is { data: string; mimeType: string } => img !== null);
        setTemplateImages(prev => [...prev, ...validNewImages]);
      });
    }
  };

  const handleTemplateImageSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    processTemplateFiles(event.target.files);
    if (event.target) {
      event.target.value = "";
    }
  };

  const handleTemplateDocxSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (event.target.files && event.target.files.length > 0) {
      handleProcessDocxFile(event.target.files[0], true);
    }
    if (event.target) {
      event.target.value = "";
    }
  };

  const handleRemoveImage = (indexToRemove: number) => {
    if (onImagesChange) {
      onImagesChange(images.filter((_, index) => index !== indexToRemove));
    }
  };

  const handleRemoveTemplateImage = (indexToRemove: number) => {
    setTemplateImages(prev => prev.filter((_, index) => index !== indexToRemove));
  };

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragCounter.current++;
    if (!isLiveMode) {
        setIsDraggingOver(true);
    }
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      dragCounter.current--;
      if (dragCounter.current === 0) {
          setIsDraggingOver(false);
      }
  };
  
  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
  };
  
  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      dragCounter.current = 0;
      setIsDraggingOver(false);
      if (!isLiveMode) {
          processFiles(e.dataTransfer.files);
      }
  };

  const handleSaveCustomTemplate = async () => {
    if (!templateName.trim()) {
      setTemplateSaveError('Please provide a name for the template.');
      return;
    }

    try {
      setTemplateSaveError(null);
      const existing = editingCustomTemplateId
        ? savedTemplates.find(t => t.id === editingCustomTemplateId)
        : undefined;
      const allotted = existing
        ? {
            id: existing.id,
            templateId: existing.templateId || getTemplateDisplayId(existing),
            templateNumber: existing.templateNumber,
          }
        : allotNextCustomTemplateId(savedTemplates);
      const cleanedText = templateText.trim() || (templateDocx?.extractedText || '');
      const cleanedSkill = templateSkillPrompt.trim() || undefined;
      const inferredModality =
        existing?.modality ||
        inferTemplateModality(templateDocx?.name || templateName.trim(), cleanedText);
      await saveUserTemplate({
        id: allotted.id,
        templateId: allotted.templateId,
        templateNumber: allotted.templateNumber,
        name: templateName.trim(),
        text: cleanedText,
        lines: cleanedText ? cleanedText.split('\n').map(l => l.trim()).filter(Boolean) : undefined,
        skillPrompt: cleanedSkill,
        globalSkillPrompt: existing?.globalSkillPrompt,
        sourcePackId: existing?.sourcePackId,
        sourcePackName: existing?.sourcePackName,
        images: templateImages,
        docxFile: templateDocx || undefined,
        modality: inferredModality,
        category: existing?.category || inferredModality,
      });

      setTemplateSaveSuccess(true);
      setTemplateName('');
      setTemplateText('');
      setTemplateSkillPrompt('');
      setEditingCustomTemplateId(null);
      setTemplateImages([]);
      setTemplateDocx(null);
      
      await loadSavedTemplates();
      setActiveTab('saved');

      setTimeout(() => {
        setTemplateSaveSuccess(false);
      }, 4000);
    } catch (err) {
      setTemplateSaveError('Failed to save the template to your browser.');
    }
  };

  const handleStartEditCustomTemplate = (tmpl: UserTemplate) => {
    setEditingCustomTemplateId(tmpl.id);
    setTemplateName(tmpl.name || '');
    setTemplateText(tmpl.text || tmpl.docxFile?.extractedText || (tmpl.lines ? tmpl.lines.join('\n') : ''));
    setTemplateSkillPrompt(tmpl.skillPrompt || '');
    setTemplateImages(tmpl.images || []);
    setTemplateDocx(
      tmpl.docxFile
        ? {
            name: tmpl.docxFile.name,
            data: tmpl.docxFile.data,
            size: tmpl.docxFile.size,
            extractedText: tmpl.docxFile.extractedText || tmpl.text || '',
            extractedHtml: tmpl.docxFile.extractedHtml,
          }
        : null
    );
    setTemplateSaveError(null);
    setActiveTab('create');
  };

  const handleDeleteCustomTemplate = async (id: string) => {
    // Built-in templates cannot be deleted
    if (id.startsWith('builtin_') || id.startsWith('tpl_')) {
      setDeletingTemplateId(null);
      return;
    }
    try {
      await deleteUserTemplate(id);
      setDeletingTemplateId(null);
      await loadSavedTemplates();
    } catch (err) {
      console.warn('Failed to delete template:', err);
    }
  };

  const handleApplyCustomTemplate = async (template: UserTemplate, forUpcoming = false) => {
    const bundle = await buildCombinedTemplateBundle(template);

    if (forUpcoming) {
      await setUpcomingTemplate({
        ...template,
        docxBase64: bundle.docxData?.data,
        lines: bundle.lines,
        text: bundle.promptText,
        skillPrompt: template.skillPrompt,
      });
      setActiveUpcoming(getUpcomingTemplate());
    }

    if (onImagesChange) {
      onImagesChange(bundle.images.length > 0 ? bundle.images : (template.images || []));
    }
    if (onCustomDocxChange) {
      onCustomDocxChange(bundle.docxData);
    }
    if (onTemplateApplied) {
      onTemplateApplied(bundle.promptText, bundle.docxData);
    }
    setAppliedTemplateName(forUpcoming ? `${template.name} (Active for Upcoming Reports)` : template.name);
    setTimeout(() => {
      setAppliedTemplateName(null);
    }, 4000);
  };

  const buildPreviewItemFromUserTemplate = (t: UserTemplate): ModalTemplateItem => {
    const cleanId = t.id.startsWith('builtin_') ? t.id.replace('builtin_', '') : t.id;
    const rawText = t.docxFile?.extractedText || t.text || (t.lines ? t.lines.join('\n') : '');
    const lines = t.lines && t.lines.length > 0
      ? t.lines
      : (rawText ? rawText.split('\n').map(l => l.trim()).filter(Boolean) : [t.name]);
    const isCustom = !t.isBuiltIn && !t.id.startsWith('builtin_');
    return {
      id: cleanId,
      templateId: t.templateId,
      name: t.name,
      category: t.category || (isCustom ? 'CUSTOM' : (cleanId.includes('ct') ? 'CT' : cleanId.includes('mri') ? 'MRI' : 'GENERAL')),
      modality: t.modality || (isCustom ? 'CUSTOM' : (cleanId.includes('ct') ? 'CT' : cleanId.includes('mri') ? 'MRI' : undefined)),
      description: t.docxFile?.name
        ? `${isCustom ? 'Custom ' : ''}DOCX template (${t.docxFile.name})`
        : t.images?.length
          ? `${isCustom ? 'Custom ' : ''}template (${t.images.length} image ${t.images.length === 1 ? 'guide' : 'guides'})`
          : (isCustom ? 'Custom saved report template' : 'Built-in clinical report template'),
      lines,
      content: rawText || t.name,
      docxBase64: t.docxFile?.data,
      fileName: t.docxFile?.name,
      images: t.images || [],
      skillPrompt: t.skillPrompt,
      globalSkillPrompt: t.globalSkillPrompt,
      isCustom,
    };
  };

  const handlePreviewSavedTemplate = (tmpl: UserTemplate) => {
    setPreviewingTemplate(buildPreviewItemFromUserTemplate(tmpl));
    setIsModalOpen(true);
  };

  const handlePreviewActiveTemplate = () => {
    // 1. If a DOCX bundle is attached directly, try matching a single saved/built-in template first, else show the bundle contents
    const tagSource = [customDocx?.templatePrompt, prompt].filter(Boolean).join('\n');
    const tagIds = extractTemplateTagIds(tagSource);
    if (tagIds.length === 1) {
      const norm = tagIds[0].replace(/^builtin_/i, '').toLowerCase();
      const matchedSaved = savedTemplates.find(t =>
        (t.templateId && t.templateId.toLowerCase() === norm) ||
        t.id.replace(/^builtin_/i, '').toLowerCase() === norm
      );
      if (matchedSaved) {
        handlePreviewSavedTemplate(matchedSaved);
        return;
      }
      const matchedBuiltin = REPORT_TEMPLATES.find(t => t.id.replace(/^builtin_/i, '').toLowerCase() === norm);
      if (matchedBuiltin) {
        setPreviewingTemplate(matchedBuiltin);
        setIsModalOpen(true);
        return;
      }
    }

    if (customDocx) {
      const text = customDocx.extractedText || '';
      const lines = text ? text.split('\n').map(l => l.trim()).filter(Boolean) : [customDocx.name];
      setPreviewingTemplate({
        id: customDocx.templateIds?.[0] || `active_docx_${customDocx.name}`,
        name: customDocx.name,
        category: 'CUSTOM',
        modality: customDocx.templateMode === 'merge' ? 'MERGED' : 'DOCX',
        description: `Attached Word template (${(customDocx.size / 1024).toFixed(1)} KB)`,
        lines,
        content: text || customDocx.name,
        docxBase64: customDocx.data,
        fileName: customDocx.name,
        images,
        skillPrompt: customDocx.skillPrompt,
        isCustom: customDocx.isUserCustomTemplate,
      });
      setIsModalOpen(true);
      return;
    }

    if (activeUpcoming) {
      const norm = (activeUpcoming.id || '').replace(/^builtin_/i, '').toLowerCase();
      const matchedSaved = savedTemplates.find(t =>
        t.id.replace(/^builtin_/i, '').toLowerCase() === norm || t.name === activeUpcoming.name
      );
      if (matchedSaved) {
        handlePreviewSavedTemplate(matchedSaved);
        return;
      }
      const text = activeUpcoming.promptText || (activeUpcoming.lines ? activeUpcoming.lines.join('\n') : '');
      setPreviewingTemplate({
        id: activeUpcoming.id || `upcoming_${activeUpcoming.name}`,
        name: activeUpcoming.name,
        category: 'CUSTOM',
        modality: 'TEMPLATE',
        description: 'Active template for upcoming reports',
        lines: activeUpcoming.lines && activeUpcoming.lines.length > 0
          ? activeUpcoming.lines
          : (text ? text.split('\n').map(l => l.trim()).filter(Boolean) : [activeUpcoming.name]),
        content: text || activeUpcoming.name,
        images: activeUpcoming.images || images,
        skillPrompt: activeUpcoming.skillPrompt,
      });
      setIsModalOpen(true);
      return;
    }

    setPreviewingTemplate(null);
    setIsModalOpen(true);
  };

  return (
    <div className={`w-full ${className}`}>
      <TemplateSelectionModal 
        isOpen={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          setPreviewingTemplate(null);
        }}
        templates={REPORT_TEMPLATES}
        onSelectTemplate={handleSelectTemplate}
        currentPrompt={customDocx?.templatePrompt || prompt}
        initialPreviewTemplate={previewingTemplate}
      />
      <button
        onClick={() => setIsOpen(!isOpen)}
        className="w-full flex justify-between items-center p-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-750 transition-colors border border-slate-200/55 dark:border-slate-700/50"
        aria-expanded={isOpen}
        aria-controls="custom-prompt-container"
      >
        <div className="flex items-center gap-2 flex-wrap">
            <SparklesIcon className="w-5 h-5 text-yellow-500 shrink-0" />
            <span className="font-semibold text-slate-800 dark:text-slate-200 text-sm">Custom Instructions & Templates</span>
            {activeTemplateDisplayName && (
              <span className="text-[11px] font-bold bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-200 px-2.5 py-0.5 rounded-full border border-blue-300 dark:border-blue-700">
                ✓ {activeTemplateDisplayName}
              </span>
            )}
        </div>
        <ChevronDownIcon className={`w-5 h-5 text-slate-500 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {appliedTemplateName && (
        <div className="mt-2 p-2.5 text-xs text-green-800 bg-green-50 dark:bg-green-950/60 dark:text-green-200 rounded-xl border border-green-300 dark:border-green-800 flex justify-between items-center animate-fade-in shadow-xs">
          <span className="flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-green-500 animate-ping shrink-0"></span>
            <span>✓ Template <strong>"{appliedTemplateName}"</strong> loaded &amp; ready to merge with dictation!</span>
          </span>
          <button 
            type="button" 
            onClick={() => setAppliedTemplateName(null)}
            className="text-green-600 hover:text-green-800 font-bold ml-2 text-sm cursor-pointer"
          >
            &times;
          </button>
        </div>
      )}
      {isOpen && (
        <div 
            id="custom-prompt-container" 
            className={`relative mt-2 space-y-4 p-4 border-2 border-dashed rounded-xl bg-white dark:bg-slate-900 transition-colors duration-200 ${
                isDraggingOver
                ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-900/10'
                : 'border-slate-200 dark:border-slate-800'
            }`}
            onDragEnter={handleDragEnter}
            onDragLeave={handleDragLeave}
            onDragOver={handleDragOver}
            onDrop={handleDrop}
        >
            {isDraggingOver && (
                <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-white/95 dark:bg-slate-900/95 pointer-events-none rounded-xl">
                    <ImageIcon className="w-12 h-12 text-blue-500 animate-bounce" />
                    <p className="mt-2 text-lg font-semibold text-blue-600 dark:text-blue-400">
                        Drop images here to add to current template
                    </p>
                </div>
            )}

          {/* Report Template Selector & Multi-Combine Bar */}
          <div className="p-3 sm:p-3.5 bg-slate-50 dark:bg-slate-950/60 rounded-xl border border-slate-200/80 dark:border-slate-800 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="p-2 rounded-xl bg-blue-100 dark:bg-blue-900/60 text-blue-600 dark:text-blue-300 shrink-0">
                <FileText className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs sm:text-sm font-bold text-slate-800 dark:text-slate-100">
                    {activeTemplateDisplayName ? (
                      <span className="text-blue-600 dark:text-blue-400">Report Template: {activeTemplateDisplayName}</span>
                    ) : (
                      <span>Report Template: <span className="text-slate-500 font-normal">None (Standard Free-form)</span></span>
                    )}
                  </span>
                  {isCombinedTemplateActive && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 border border-blue-200 dark:border-blue-800 flex items-center gap-1">
                      <SparklesIcon className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                      Merged Report
                    </span>
                  )}
                  {customDocx?.skillPrompt && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                      🧠 Skill Rules Active
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {activeTemplateDisplayName 
                    ? 'Template attached cleanly — your Custom Instructions box below remains separate and active.'
                    : 'Choose 1 template or tick Merge on 2+ templates to combine them.'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              {(activeTemplateDisplayName || customDocx) && (
                <button
                  type="button"
                  onClick={handlePreviewActiveTemplate}
                  className="flex items-center gap-1 px-3 py-2 text-xs font-bold rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-blue-50 dark:hover:bg-blue-950/50 text-slate-700 dark:text-slate-200 hover:text-blue-700 dark:hover:text-blue-300 transition-colors cursor-pointer"
                  title="Preview contents of the currently attached template"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>View</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => { setPreviewingTemplate(null); setIsModalOpen(true); }}
                className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-95 text-white transition-all shadow-sm cursor-pointer"
                title="Select one template or merge two or more templates"
              >
                <SparklesIcon className="w-3.5 h-3.5" />
                <span>{activeTemplateDisplayName ? 'Change / Merge Templates' : 'Select / Merge Templates'}</span>
              </button>
              {activeTemplateDisplayName && (
                <button
                  type="button"
                  onClick={handleClearActiveTemplates}
                  className="text-xs text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 font-semibold px-2 py-1.5 transition-colors cursor-pointer"
                  title="Remove only the attached template (keeps Custom Instructions intact)"
                >
                  Remove
                </button>
              )}
            </div>
          </div>

          {appliedTemplateName && (
            <div className="p-3 text-xs text-green-700 bg-green-50 dark:bg-green-950/40 dark:text-green-300 rounded-lg border border-green-200 dark:border-green-900/50 flex justify-between items-center animate-fade-in shadow-sm">
              <span className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-green-500 animate-pulse"></span>
                Template <strong>"{appliedTemplateName}"</strong> loaded! Instructions & reference images have been applied.
              </span>
              <button 
                type="button" 
                onClick={() => setAppliedTemplateName(null)}
                className="text-green-500 hover:text-green-700 font-bold ml-2 text-sm"
              >
                &times;
              </button>
            </div>
          )}

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Custom Instructions (Separate from Templates — Persists Until Changed or Cleared)
              </label>
              <div className="flex items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsStyleModalOpen(true)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300 cursor-pointer"
                  title="Scan old reports with Free-Tier Decision 2 (0 output tokens) + exact regex counts to build a copy-paste prompt for Gemini / GPT / Codex / Claude / Antigravity"
                >
                  <SparklesIcon className="w-3.5 h-3.5" />
                  <span>Learn Style from Files</span>
                </button>
                {prompt.trim().length > 0 && (
                  <button
                    type="button"
                    onClick={() => onPromptChange('')}
                    className="text-xs font-semibold text-red-600 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 cursor-pointer shrink-0"
                    title="Clear only your custom instructions (keeps any attached template)"
                  >
                    Clear Instructions
                  </button>
                )}
              </div>
            </div>
            <div className="relative">
              <textarea
                value={prompt}
                onChange={(e) => onPromptChange(e.target.value)}
                placeholder="e.g., 'Make all headings and fonts capital.' or 'Always report sizes in cm.' (Never overwritten by templates.)"
                className="w-full p-3 pr-12 border border-slate-200 dark:border-slate-700 rounded-lg text-sm bg-slate-50 text-slate-900 placeholder-slate-400 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 focus:outline-none dark:bg-slate-950 dark:text-white dark:placeholder-slate-500 min-h-[80px]"
                rows={3}
                aria-label="Custom instructions for the AI model"
              />
              <button
                type="button"
                onClick={handleMicClick}
                disabled={isTranscribing}
                title={isRecording ? 'Stop recording custom instructions' : `Dictate custom instructions using ${selectedModel || 'selected AI model'}`}
                className={`absolute bottom-3 right-3 p-2 rounded-full text-white transition-all shadow-md disabled:opacity-50 disabled:cursor-not-allowed ${
                  isRecording
                    ? 'bg-red-600 hover:bg-red-700 animate-pulse scale-105'
                    : 'bg-blue-600 hover:bg-blue-700 hover:scale-105'
                }`}
                aria-label={isRecording ? 'Stop dictating' : 'Dictate custom instructions'}
              >
                {isTranscribing ? (
                  <Spinner className="w-4 h-4 text-white" />
                ) : isRecording ? (
                  <StopIcon className="w-4 h-4" />
                ) : (
                  <MicIcon className="w-4 h-4" />
                )}
              </button>
            </div>
            {(recorderError || transcriptionError) && (
              <p className="text-xs text-red-500 mt-1">
                {recorderError || transcriptionError}
              </p>
            )}
          </div>

          {/* Current Reference Images View */}
          {!isLiveMode && images.length > 0 && (
            <div className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-100 dark:border-slate-800 rounded-lg">
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-400 mb-2 flex items-center gap-1.5">
                <ImageIcon className="w-3.5 h-3.5 text-blue-500" />
                Active Template Reference Images ({images.length}):
              </p>
              <div className="flex flex-wrap gap-2">
                {images.map((img, index) => (
                  <div key={index} className="relative w-16 h-16 border border-slate-200 dark:border-slate-700 rounded-md p-0.5 bg-white dark:bg-slate-900">
                    <img
                      src={`data:${img.mimeType};base64,${img.data}`}
                      alt={`Template preview ${index + 1}`}
                      className="object-contain w-full h-full rounded"
                    />
                    <button
                      type="button"
                      onClick={() => handleRemoveImage(index)}
                      className="absolute -top-1.5 -right-1.5 bg-red-600 hover:bg-red-700 text-white rounded-full p-0.5 shadow-md transition-colors"
                      aria-label={`Remove image ${index + 1}`}
                    >
                      <CloseIcon className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Active DOCX Template Badge */}
          {customDocx && (
            <div className="p-3 bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/60 rounded-lg flex items-center justify-between gap-3 shadow-xs">
              <div className="flex items-center gap-2.5 overflow-hidden">
                <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center font-bold text-xs flex-shrink-0 shadow-sm">
                  DOCX
                </div>
                <div className="overflow-hidden">
                  <p className="text-xs font-bold text-blue-950 dark:text-blue-200 truncate">
                    {customDocx.name}
                  </p>
                  <p className="text-[10px] text-blue-700 dark:text-blue-400">
                    {(customDocx.size / 1024).toFixed(1)} KB • Word template active for merging & RTF editor
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 flex-shrink-0">
                <button
                  type="button"
                  onClick={handlePreviewActiveTemplate}
                  className="flex items-center gap-1 text-xs font-bold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 px-2 py-1 rounded border border-blue-200 dark:border-blue-800 bg-white/80 dark:bg-slate-900/60 transition-colors cursor-pointer"
                  title="Preview contents of attached Word template"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>View</span>
                </button>
                <button
                  type="button"
                  onClick={() => onCustomDocxChange && onCustomDocxChange(null)}
                  className="text-xs font-bold text-red-600 dark:text-red-400 hover:text-red-700 px-2 py-1 rounded hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors flex-shrink-0 cursor-pointer"
                  title="Remove attached DOCX template"
                >
                  Remove
                </button>
              </div>
            </div>
          )}
          
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
            <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2 mb-3">
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-300">
                Template Repository
              </p>
              
              {/* Tab Toggles */}
              <div className="grid grid-cols-3 sm:flex border border-slate-200 dark:border-slate-700 rounded-lg p-0.5 bg-slate-100 dark:bg-slate-800 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => { setActiveTab('saved'); loadSavedTemplates(); }}
                  className={`text-[11px] font-bold px-2 sm:px-2.5 py-1.5 sm:py-1 min-h-[36px] sm:min-h-0 rounded-md transition-all truncate ${
                    activeTab === 'saved'
                      ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-300 shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  My Templates ({savedTemplates.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('create')}
                  className={`text-[11px] font-bold px-2 sm:px-2.5 py-1.5 sm:py-1 min-h-[36px] sm:min-h-0 rounded-md transition-all truncate ${
                    activeTab === 'create'
                      ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-300 shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {editingCustomTemplateId ? 'Edit Template' : '+ New Template'}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('builtin')}
                  className={`text-[11px] font-bold px-2 sm:px-2.5 py-1.5 sm:py-1 min-h-[36px] sm:min-h-0 rounded-md transition-all truncate ${
                    activeTab === 'builtin'
                      ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-300 shadow-sm'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  Built-In
                </button>
              </div>
            </div>

            {/* TAB CONTENTS */}

            {/* A. SAVED CUSTOM TEMPLATES TAB */}
            {activeTab === 'saved' && (
              <div className="space-y-3">
                {templateSaveSuccess && (
                  <div className="p-2 text-xs text-green-700 bg-green-50 dark:bg-green-950/40 dark:text-green-300 border border-green-150 rounded-lg text-center animate-pulse">
                    ✓ Custom template saved permanently to your browser database!
                  </div>
                )}

                {/* Filter and Search Bar for Templates */}
                <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center justify-between pb-1">
                  <div className="relative flex-1">
                    <input
                      type="text"
                      value={savedSearchQuery}
                      onChange={(e) => setSavedSearchQuery(e.target.value)}
                      placeholder="Filter templates..."
                      className="w-full py-1.5 pl-8 pr-6 text-xs border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                    <div className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400">
                      <SearchIcon className="w-3.5 h-3.5" />
                    </div>
                    {savedSearchQuery && (
                      <button
                        type="button"
                        onClick={() => setSavedSearchQuery('')}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-slate-400 hover:text-slate-600"
                      >
                        ✕
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800/80 p-0.5 rounded-lg flex-shrink-0 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setSavedModalityFilter('ALL')}
                      className={`px-2 py-1 rounded-md font-semibold transition-all ${
                        savedModalityFilter === 'ALL'
                          ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-300 shadow-xs'
                          : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                      }`}
                    >
                      All ({savedTemplates.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSavedModalityFilter('CT')}
                      className={`px-2 py-1 rounded-md font-semibold transition-all ${
                        savedModalityFilter === 'CT'
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                      }`}
                    >
                      CT
                    </button>
                    <button
                      type="button"
                      onClick={() => setSavedModalityFilter('MRI')}
                      className={`px-2 py-1 rounded-md font-semibold transition-all ${
                        savedModalityFilter === 'MRI'
                          ? 'bg-purple-600 text-white shadow-xs'
                          : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                      }`}
                    >
                      MRI
                    </button>
                    <button
                      type="button"
                      onClick={() => setSavedModalityFilter('USER')}
                      className={`px-2 py-1 rounded-md font-semibold transition-all ${
                        savedModalityFilter === 'USER'
                          ? 'bg-amber-600 text-white shadow-xs'
                          : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                      }`}
                    >
                      My Uploads
                    </button>
                  </div>
                </div>

                {/* Universal Template Pack Import / Export Bar (.zip / .json) */}
                <div className="flex flex-col gap-2 px-2.5 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/70">
                  <input
                    type="file"
                    ref={templatePackInputRef}
                    onChange={handleTemplatePackSelect}
                    className="hidden"
                    accept=".zip,.json,application/zip,application/x-zip-compressed,application/json"
                  />
                  <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => templatePackInputRef.current?.click()}
                      disabled={isInspectingPack || isImportingPack}
                      className="col-span-2 sm:col-span-1 inline-flex items-center justify-center gap-1.5 text-xs sm:text-[11px] font-bold px-3 py-2 sm:py-1.5 min-h-[42px] sm:min-h-0 rounded-lg sm:rounded-md bg-blue-600 hover:bg-blue-700 active:scale-[0.99] disabled:opacity-60 text-white shadow-xs transition-all cursor-pointer"
                      title="Upload a .zip of .docx files (with optional global_skill.txt and *_skill.txt files) or a .json template pack — saved privately to your browser & Google Drive"
                    >
                      {isInspectingPack ? <Spinner className="w-3.5 h-3.5 text-white" /> : <span>📦</span>}
                      <span>{isInspectingPack ? 'Reading Pack...' : 'Import Pack (.zip / .json)'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowPackGuide(prev => !prev)}
                      className={`inline-flex items-center justify-center gap-1 text-[11px] font-semibold px-2.5 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 rounded-lg sm:rounded-md border transition-colors cursor-pointer ${
                        showPackGuide
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800/70'
                      }`}
                      title="Step-by-step guide and copy-paste AI prompt to prepare your custom template .zip pack"
                    >
                      <span>{showPackGuide ? '✕' : '✨'}</span>
                      <span className="truncate">{showPackGuide ? 'Hide Guide' : 'ZIP Guide & AI Prompt'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleExportCustomPack}
                      disabled={isExportingPack || isImportingPack || deletingPackKey !== null || customTemplatesList.length === 0}
                      className="inline-flex items-center justify-center gap-1 text-[11px] font-semibold px-2.5 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 rounded-lg sm:rounded-md bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
                      title="Export your custom templates (original .docx + optional global & per-template skills + manifest JSON) as a backup ZIP"
                    >
                      {isExportingPack ? <Spinner className="w-3 h-3 text-blue-600" /> : <span>⬇️</span>}
                      <span>Export (.zip)</span>
                    </button>
                    {customTemplatesList.length > 0 && (
                      <button
                        type="button"
                        onClick={() => { void handleDeleteAllCustom(); }}
                        disabled={isImportingPack || deletingPackKey !== null}
                        className="col-span-2 sm:col-span-1 sm:ml-auto inline-flex items-center justify-center gap-1 text-[11px] font-semibold px-2.5 py-2 sm:py-1.5 min-h-[38px] sm:min-h-0 rounded-lg sm:rounded-md bg-red-50 dark:bg-red-950/40 hover:bg-red-100 dark:hover:bg-red-900/50 disabled:opacity-40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800/70 transition-colors cursor-pointer"
                        title="Delete all custom templates at once (your 300 built-in templates are never affected)"
                      >
                        {deletingPackKey === '__all__' ? <Spinner className="w-3 h-3 text-red-600" /> : <TrashIcon className="w-3 h-3" />}
                        <span>Delete All Custom ({customTemplatesList.length})</span>
                      </button>
                    )}
                  </div>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    Private — stored in your browser &amp; Google Drive only. Your 300 built-in templates are never modified.
                  </p>
                </div>

                {/* Collapsible 3-Step ZIP Guide & Copy-Paste AI Builder Prompt */}
                {showPackGuide && (
                  <div className="p-3 sm:p-3.5 rounded-xl bg-gradient-to-br from-indigo-50 via-white to-blue-50 dark:from-indigo-950/50 dark:via-slate-900 dark:to-slate-900 border border-indigo-200/90 dark:border-indigo-800/80 space-y-3 shadow-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h5 className="text-xs sm:text-[13px] font-bold text-indigo-950 dark:text-indigo-100">
                          How to Add Custom Templates (Single or Bulk ZIP)
                        </h5>
                        <p className="text-[11px] sm:text-[10px] text-slate-600 dark:text-slate-300 mt-0.5 leading-relaxed">
                          Pick the simplest option — single Word uploads work immediately (preserving embedded signatures), and bulk ZIPs can optionally include shared AI rules, per-template rules, and your radiologist name + signature image.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowPackGuide(false)}
                        className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                        aria-label="Close ZIP guide"
                      >
                        ✕
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div className="p-2.5 rounded-lg bg-white/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-700/80 space-y-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[11px] font-bold text-slate-800 dark:text-slate-100">1. Single .docx</span>
                          <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">Default</span>
                        </div>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-relaxed">
                          Use <strong>+ New Template</strong> to add one Word file. Colors, tables, fonts &amp; embedded signature/name stay intact automatically.
                        </p>
                      </div>

                      <div className="p-2.5 rounded-lg bg-white/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-700/80 space-y-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[11px] font-bold text-slate-800 dark:text-slate-100">2. Plain .zip</span>
                          <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300">Fast</span>
                        </div>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-relaxed">
                          Zip your clean normal <code>.docx</code> files together (any folder layout). Skills &amp; signature assets are optional.
                        </p>
                      </div>

                      <div className="p-2.5 rounded-lg bg-indigo-50/80 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-700/70 space-y-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[11px] font-bold text-indigo-950 dark:text-indigo-100">3. Smart .zip</span>
                          <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded-full bg-indigo-600 text-white">Best</span>
                        </div>
                        <p className="text-[10px] text-indigo-800/90 dark:text-indigo-200/90 leading-relaxed">
                          Include <code>global_skill.txt</code> + optional <code>signature.png</code> / doctor name + <code>skills/*_skill.txt</code> only for unique templates.
                        </p>
                      </div>
                    </div>

                    <div className="rounded-lg bg-slate-900 dark:bg-slate-950 text-slate-100 p-2.5 text-[10px] font-mono overflow-x-auto leading-relaxed border border-slate-700/80">
                      <div className="text-slate-400 mb-1 font-sans text-[9px] font-bold uppercase tracking-wider">Optional Smart ZIP Layout</div>
                      <pre className="m-0 whitespace-pre">{`my_scan_center_pack.zip
├── global_skill.txt                (optional — center-wide style & rules)
├── signature.png                   (optional — cropped sign, ~1.4–1.6 in wide)
├── pack_manifest.json              (optional — packName, radiologistName, signatureFile)
├── templates/CT/001_CT_BRAIN.docx  (original clean .docx files)
└── skills/001_CT_BRAIN_skill.txt   (optional — unique rules/tables only)`}</pre>
                    </div>

                    <div className="space-y-2">
                      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                        <button
                          type="button"
                          onClick={() => { void handleCopyAiPackPrompt(); }}
                          className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 rounded-lg text-xs font-bold shadow-xs transition-all cursor-pointer ${
                            copiedAiPrompt
                              ? 'bg-emerald-600 text-white'
                              : 'bg-indigo-600 hover:bg-indigo-700 text-white'
                          }`}
                        >
                          <span>{copiedAiPrompt ? '✓' : '📋'}</span>
                          <span>{copiedAiPrompt ? 'Copied! Paste into Gemini / ChatGPT / Claude' : 'Copy AI Agent Prompt'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowFullAiPrompt(prev => !prev)}
                          className="inline-flex items-center justify-center gap-1 px-3 py-2 min-h-[40px] sm:min-h-0 rounded-lg text-[11px] font-semibold bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                        >
                          <span>{showFullAiPrompt ? 'Hide Prompt Text' : 'Preview Prompt Text'}</span>
                        </button>
                      </div>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-relaxed">
                        <strong>Don&apos;t want to organize files manually?</strong> Copy the prompt above, attach your raw Word reports (+ optional <strong>signature image</strong> &amp; desired <strong>radiologist name</strong>) to Gemini, ChatGPT, or Claude, and ask it to build the <code>.zip</code>. Verify no patient names remain before importing.
                      </p>
                      {showFullAiPrompt && (
                        <textarea
                          readOnly
                          value={AI_PACK_BUILDER_PROMPT}
                          onFocus={(e) => e.currentTarget.select()}
                          rows={9}
                          className="w-full p-2.5 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200 font-mono text-[11px] sm:text-[10px] leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500"
                        />
                      )}
                    </div>
                  </div>
                )}

                {/* Uploaded Packs (.zip / .json) — Edit global skill or 1-click delete entire pack */}
                {uploadedPacks.length > 0 && (
                  <div className="px-2.5 py-2.5 rounded-xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-800/60 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-amber-900 dark:text-amber-300">
                        Uploaded Packs ({uploadedPacks.length})
                      </span>
                      <span className="text-[10px] text-amber-700/80 dark:text-amber-400/80">
                        Edit shared pack rules or delete all templates from a pack
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {uploadedPacks.map(pack => {
                        const isEditingThisPack = editingPackKey === pack.key;
                        return (
                          <div
                            key={pack.key}
                            className="p-2 rounded-lg bg-white/95 dark:bg-slate-900/85 border border-amber-200/70 dark:border-amber-800/50 space-y-2"
                          >
                            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-[11px]">
                              <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                                <span className="shrink-0">📦</span>
                                <span className="font-semibold text-slate-800 dark:text-slate-100 truncate max-w-[200px] sm:max-w-[260px]" title={pack.name}>
                                  {pack.name}
                                </span>
                                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-200 font-bold shrink-0">
                                  {pack.count}
                                </span>
                                {pack.globalSkillPrompt && (
                                  <span
                                    className="text-[9px] px-1.5 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-200 font-bold shrink-0"
                                    title="This pack has shared global skill rules applied to all its templates"
                                  >
                                    Global Skill
                                  </span>
                                )}
                                {pack.perTemplateSkillsCount > 0 && (
                                  <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-200 font-semibold shrink-0">
                                    {pack.perTemplateSkillsCount} tpl skills
                                  </span>
                                )}
                              </div>
                              <div className="grid grid-cols-2 sm:flex items-center gap-1.5 w-full sm:w-auto shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (isEditingThisPack) {
                                      setEditingPackKey(null);
                                    } else {
                                      setEditingPackKey(pack.key);
                                      setEditingPackGlobalSkill(pack.globalSkillPrompt || '');
                                    }
                                  }}
                                  disabled={isSavingPackGlobalSkill || deletingPackKey !== null || isImportingPack}
                                  className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 sm:py-1 min-h-[38px] sm:min-h-0 rounded-md bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 disabled:opacity-50 text-indigo-700 dark:text-indigo-200 border border-indigo-200 dark:border-indigo-800 text-[10px] font-bold transition-colors cursor-pointer"
                                  title="View or edit the shared global_skill.txt rules for every template in this pack"
                                >
                                  <span>{isEditingThisPack ? 'Close' : pack.globalSkillPrompt ? 'Edit Global Skill' : '+ Global Skill'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => { void handleDeleteUploadedPack(pack.key, pack.name, pack.count); }}
                                  disabled={deletingPackKey !== null || isImportingPack || isSavingPackGlobalSkill}
                                  className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 sm:py-1 min-h-[38px] sm:min-h-0 rounded-md bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-[10px] font-bold transition-colors cursor-pointer"
                                  title={`Delete all ${pack.count} templates imported from ${pack.name}`}
                                >
                                  {deletingPackKey === pack.key ? (
                                    <Spinner className="w-2.5 h-2.5 text-white" />
                                  ) : (
                                    <TrashIcon className="w-2.5 h-2.5" />
                                  )}
                                  <span>{deletingPackKey === pack.key ? 'Deleting...' : 'Delete Pack'}</span>
                                </button>
                              </div>
                            </div>

                            {isEditingThisPack && (
                              <div className="pt-2 border-t border-amber-200/70 dark:border-amber-800/40 space-y-2">
                                <label className="block text-[10px] font-bold uppercase tracking-wider text-indigo-800 dark:text-indigo-300">
                                  Global Pack Skill (applies to all {pack.count} templates in this pack)
                                </label>
                                <textarea
                                  value={editingPackGlobalSkill}
                                  onChange={(e) => setEditingPackGlobalSkill(e.target.value)}
                                  rows={5}
                                  placeholder="Shared center-wide rules: modality color/font rules, greeting/footer style, IMPRESSION formatting, zero-fabrication demographics..."
                                  className="w-full p-2 rounded-lg border border-indigo-200 dark:border-indigo-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-xs sm:text-[11px] leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500"
                                />
                                <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
                                  <span className="text-[10px] text-slate-500 dark:text-slate-400">
                                    Leave blank and save to clear global rules for this pack. Built-in templates are unaffected.
                                  </span>
                                  <div className="flex items-center gap-1.5 justify-end shrink-0">
                                    <button
                                      type="button"
                                      onClick={() => setEditingPackKey(null)}
                                      disabled={isSavingPackGlobalSkill}
                                      className="px-3 py-1.5 min-h-[38px] sm:min-h-0 rounded-md text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => { void handleSavePackGlobalSkill(pack.key, pack.name); }}
                                      disabled={isSavingPackGlobalSkill}
                                      className="inline-flex items-center justify-center gap-1 px-3 py-1.5 min-h-[38px] sm:min-h-0 rounded-md bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-[11px] font-bold cursor-pointer"
                                    >
                                      {isSavingPackGlobalSkill && <Spinner className="w-3 h-3 text-white" />}
                                      <span>{isSavingPackGlobalSkill ? 'Saving...' : 'Save Global Skill'}</span>
                                    </button>
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Pack status message */}
                {packMessage && (
                  <div
                    className={`p-2.5 rounded-lg text-[11px] font-semibold border flex items-start justify-between gap-2 ${
                      packMessage.type === 'success'
                        ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                        : 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
                    }`}
                  >
                    <span className="leading-relaxed">{packMessage.text}</span>
                    <button
                      type="button"
                      onClick={() => setPackMessage(null)}
                      className="text-current opacity-70 hover:opacity-100 font-bold cursor-pointer shrink-0 p-0.5"
                    >
                      ✕
                    </button>
                  </div>
                )}

                {/* Pack preview & options card */}
                {inspectedPack && (() => {
                  const activeSource =
                    inspectedPack.sources.find(s => s.id === selectedPackSourceId) ||
                    inspectedPack.sources[0];
                  const detectedGlobalInfo = getGlobalSkillForPackSource(inspectedPack, activeSource.id);
                  const hasGlobalDraft = packGlobalSkillDraft.trim().length > 0;
                  return (
                    <div className="p-3 sm:p-3.5 bg-indigo-50/90 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 rounded-xl flex flex-col gap-2.5 shadow-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h5 className="text-xs font-bold text-indigo-950 dark:text-indigo-100 break-words">
                            📦 Ready to import: {inspectedPack.packManifestName || inspectedPack.fileName}
                          </h5>
                          <p className="text-[11px] sm:text-[10px] text-indigo-700 dark:text-indigo-300 mt-0.5 leading-relaxed">
                            {activeSource.count} templates selected
                            {detectedGlobalInfo?.text
                              ? ` • global skill (${detectedGlobalInfo.fileName})`
                              : ' • no global skill file'}
                            {activeSource.withSkillsCount > 0
                              ? ` • ${activeSource.withSkillsCount} template skills`
                              : ' • no per-template skills'}
                          </p>
                          {(inspectedPack.signatureFileName || inspectedPack.radiologistName) && (
                            <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                              <span
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200 border border-emerald-200/80 dark:border-emerald-700/70 max-w-full"
                                title={[
                                  inspectedPack.radiologistName ? `Radiologist: ${inspectedPack.radiologistName}` : '',
                                  inspectedPack.signatureFileName ? `Signature file: ${inspectedPack.signatureFileName}` : '',
                                ].filter(Boolean).join(' • ')}
                              >
                                <span aria-hidden="true">✍️</span>
                                <span className="truncate">
                                  {inspectedPack.signatureFileName && inspectedPack.radiologistName
                                    ? 'Signature & Name included'
                                    : inspectedPack.signatureFileName
                                      ? `Signature included (${inspectedPack.signatureFileName})`
                                      : 'Radiologist name included'}
                                </span>
                              </span>
                              {inspectedPack.radiologistName && (
                                <span className="text-[10px] font-semibold text-indigo-800 dark:text-indigo-200 truncate max-w-[220px] sm:max-w-[320px]">
                                  {inspectedPack.radiologistName}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                        {!isImportingPack && (
                          <button
                            type="button"
                            onClick={() => {
                              setInspectedPack(null);
                              setShowPackGlobalSkillEditor(false);
                            }}
                            className="text-[11px] font-bold text-slate-500 hover:text-red-600 cursor-pointer shrink-0 px-1.5 py-0.5"
                          >
                            Cancel
                          </button>
                        )}
                      </div>

                      {inspectedPack.sources.length > 1 && (
                        <div>
                          <label className="block text-[10px] font-bold uppercase tracking-wider text-indigo-800 dark:text-indigo-300 mb-1">
                            Choose Pack / Folder Inside ZIP
                          </label>
                          <select
                            value={selectedPackSourceId}
                            onChange={(e) => {
                              const nextId = e.target.value;
                              setSelectedPackSourceId(nextId);
                              const nextSrc = inspectedPack.sources.find(s => s.id === nextId);
                              if (nextSrc) {
                                setPackIncludeSkills(nextSrc.withSkillsCount > 0);
                              }
                              const nextGlobal = getGlobalSkillForPackSource(inspectedPack, nextId);
                              setPackGlobalSkillDraft(nextGlobal?.text || '');
                              setPackIncludeGlobalSkill(Boolean(nextGlobal?.text));
                            }}
                            disabled={isImportingPack}
                            className="w-full text-xs p-2 sm:p-1.5 rounded-lg sm:rounded-md border border-indigo-200 dark:border-indigo-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                          >
                            {inspectedPack.sources.map(src => (
                              <option key={src.id} value={src.id}>
                                {src.label}
                                {src.hasGlobalSkill ? ' — global skill' : ''}
                                {src.withSkillsCount > 0 ? ` — ${src.withSkillsCount} tpl skills` : ''}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      <div className="space-y-2 text-[11px]">
                        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                          <label className={`inline-flex items-center gap-2 font-medium ${activeSource.withSkillsCount > 0 ? 'text-slate-800 dark:text-slate-200 cursor-pointer' : 'text-slate-400 cursor-not-allowed'}`}>
                            <input
                              type="checkbox"
                              checked={packIncludeSkills && activeSource.withSkillsCount > 0}
                              disabled={isImportingPack || activeSource.withSkillsCount === 0}
                              onChange={(e) => setPackIncludeSkills(e.target.checked)}
                              className="w-4 h-4 sm:w-3.5 sm:h-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                            />
                            <span>Include matching per-template skills (optional)</span>
                          </label>

                          <div className="inline-flex items-center gap-1 bg-white dark:bg-slate-900 p-0.5 rounded-lg border border-indigo-200 dark:border-indigo-800 text-[11px] sm:text-[10px] self-start sm:self-auto">
                            <button
                              type="button"
                              disabled={isImportingPack}
                              onClick={() => setPackDuplicateMode('skip')}
                              className={`px-2.5 py-1.5 sm:py-0.5 rounded-md font-semibold cursor-pointer ${packDuplicateMode === 'skip' ? 'bg-indigo-600 text-white' : 'text-slate-600 dark:text-slate-400'}`}
                            >
                              Skip Existing
                            </button>
                            <button
                              type="button"
                              disabled={isImportingPack}
                              onClick={() => setPackDuplicateMode('overwrite')}
                              className={`px-2.5 py-1.5 sm:py-0.5 rounded-md font-semibold cursor-pointer ${packDuplicateMode === 'overwrite' ? 'bg-indigo-600 text-white' : 'text-slate-600 dark:text-slate-400'}`}
                            >
                              Overwrite
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-indigo-200/70 dark:border-indigo-800/60">
                          <label className={`inline-flex items-center gap-2 font-medium ${hasGlobalDraft ? 'text-slate-800 dark:text-slate-200 cursor-pointer' : 'text-slate-500 dark:text-slate-400 cursor-not-allowed'}`}>
                            <input
                              type="checkbox"
                              checked={packIncludeGlobalSkill && hasGlobalDraft}
                              disabled={isImportingPack || !hasGlobalDraft}
                              onChange={(e) => setPackIncludeGlobalSkill(e.target.checked)}
                              className="w-4 h-4 sm:w-3.5 sm:h-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                            />
                            <span>Apply global pack skill (optional)</span>
                          </label>
                          <button
                            type="button"
                            disabled={isImportingPack}
                            onClick={() => setShowPackGlobalSkillEditor(prev => !prev)}
                            className="text-[11px] sm:text-[10px] font-bold text-indigo-700 dark:text-indigo-300 hover:underline cursor-pointer"
                          >
                            {showPackGlobalSkillEditor
                              ? 'Hide global skill'
                              : hasGlobalDraft
                                ? 'View / edit global skill'
                                : '+ Add global skill rules'}
                          </button>
                        </div>

                        {showPackGlobalSkillEditor && (
                          <div className="space-y-1">
                            <textarea
                              value={packGlobalSkillDraft}
                              onChange={(e) => {
                                const val = e.target.value;
                                setPackGlobalSkillDraft(val);
                                if (val.trim().length > 0) setPackIncludeGlobalSkill(true);
                              }}
                              rows={5}
                              disabled={isImportingPack}
                              placeholder="Optional shared rules for every template in this pack (style matrix, greeting/footer, IMPRESSION conventions, zero-fabrication demographics)..."
                              className="w-full p-2 rounded-lg border border-indigo-200 dark:border-indigo-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 text-xs sm:text-[11px] leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500"
                            />
                            <p className="text-[10px] text-indigo-700/80 dark:text-indigo-300/80">
                              Stored per pack, deduplicated during multi-template merging, and editable anytime under Uploaded Packs.
                            </p>
                          </div>
                        )}
                      </div>

                      {packProgress && (
                        <div className="flex flex-col gap-1">
                          <div className="flex items-center justify-between text-[10px] text-indigo-800 dark:text-indigo-200 font-semibold">
                            <span className="truncate max-w-[75%]">Importing: {packProgress.label}</span>
                            <span>{packProgress.done} / {packProgress.total}</span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-indigo-200 dark:bg-indigo-900 overflow-hidden">
                            <div
                              className="h-full bg-indigo-600 transition-all duration-150"
                              style={{ width: `${Math.min(100, Math.round((packProgress.done / Math.max(1, packProgress.total)) * 100))}%` }}
                            />
                          </div>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={handleConfirmPackImport}
                        disabled={isImportingPack}
                        className="w-full py-2.5 sm:py-2 px-3 min-h-[44px] sm:min-h-0 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white text-xs font-bold rounded-lg shadow-xs flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                      >
                        {isImportingPack ? (
                          <>
                            <Spinner className="w-3.5 h-3.5 text-white" />
                            <span>Saving to Browser &amp; Syncing to Drive...</span>
                          </>
                        ) : (
                          <span>✓ Import {activeSource.count} Templates</span>
                        )}
                      </button>
                    </div>
                  );
                })()}

                {/* Combined Selection Bar for My Templates */}
                {selectedSavedTemplateIds.length > 0 && (
                  <div className="p-2.5 bg-blue-50 dark:bg-blue-950/70 border border-blue-300 dark:border-blue-700/80 rounded-xl flex flex-col gap-2 shadow-xs animate-fade-in">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-blue-900 dark:text-blue-100 min-w-0">
                        <SparklesIcon className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                        <span className="truncate">Combined Selection ({selectedSavedTemplateIds.length} Templates)</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedSavedTemplateIds([])}
                        className="text-[11px] font-semibold text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 cursor-pointer shrink-0"
                      >
                        Clear
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1 max-h-20 overflow-y-auto">
                      {selectedSavedTemplateIds.map((id, idx) => {
                        const t = savedTemplates.find(st => st.id === id);
                        if (!t) return null;
                        return (
                          <span
                            key={id}
                            className="inline-flex items-center gap-1 text-[11px] font-medium bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 px-2 py-0.5 rounded-md border border-blue-200 dark:border-blue-800"
                          >
                            <span className="w-3.5 h-3.5 rounded-full bg-blue-600 text-white text-[9px] flex items-center justify-center font-bold shrink-0">{idx + 1}</span>
                            <span className="truncate max-w-[120px]">{t.name}</span>
                            <button
                              type="button"
                              onClick={() => toggleSavedTemplateSelection(id)}
                              className="text-slate-400 hover:text-red-500 font-bold ml-0.5 cursor-pointer"
                            >
                              ✕
                            </button>
                          </span>
                        );
                      })}
                    </div>
                    <div className="flex items-center gap-2 pt-1 border-t border-blue-200 dark:border-blue-800">
                      <button
                        type="button"
                        onClick={() => handleApplySavedCombination(false)}
                        className="flex-1 py-1.5 px-3 bg-blue-600 hover:bg-blue-700 active:scale-95 text-white text-xs font-bold rounded-lg shadow-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                      >
                        <span>✓ Use Combined ({selectedSavedTemplateIds.length} Templates)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleApplySavedCombination(true)}
                        className="py-1.5 px-3 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white text-xs font-bold rounded-lg shadow-xs flex items-center justify-center gap-1 transition-all cursor-pointer shrink-0"
                        title="Set combined templates active for upcoming dictations"
                      >
                        <span>📌 Upcoming</span>
                      </button>
                    </div>
                  </div>
                )}

                {filteredSavedTemplates.length === 0 ? (
                  <div className="text-center py-6 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl bg-slate-50/50 dark:bg-slate-950/35">
                    <SparklesIcon className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-2" />
                    <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">No matching templates found</p>
                    <p className="text-xs text-slate-400 dark:text-slate-500 mt-1 mb-3">Try adjusting your search query or modality filters.</p>
                    <button
                      type="button"
                      onClick={() => { setSavedSearchQuery(''); setSavedModalityFilter('ALL'); }}
                      className="text-xs font-bold py-1.5 px-3 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 dark:bg-blue-950/40 dark:text-blue-300 border border-blue-100 dark:border-blue-900/50 transition-colors"
                    >
                      Reset Filters
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-72 overflow-y-auto pr-1">
                    {filteredSavedTemplates.map((tmpl) => {
                      const isConfirming = deletingTemplateId === tmpl.id;
                      const isCT = (tmpl.modality || tmpl.category || '').toUpperCase().includes('CT');
                      const isMRI = (tmpl.modality || tmpl.category || '').toUpperCase().includes('MRI');
                      const isSelectedForCombine = selectedSavedTemplateIds.includes(tmpl.id);
                      const combineIndex = selectedSavedTemplateIds.indexOf(tmpl.id);

                      return (
                        <div 
                          key={tmpl.id}
                          className={`p-3 border rounded-xl transition-all flex flex-col justify-between gap-2.5 ${
                            isSelectedForCombine
                              ? 'bg-blue-50/90 dark:bg-blue-950/60 border-blue-400 dark:border-blue-600 ring-1 ring-blue-400 shadow-xs'
                              : 'bg-slate-50/30 dark:bg-slate-950/30 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                          }`}
                        >
                          <div>
                            <div className="flex justify-between items-start gap-1.5">
                              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleSavedTemplateSelection(tmpl.id);
                                  }}
                                  className={`p-1 rounded-lg border transition-all shrink-0 cursor-pointer ${
                                    isSelectedForCombine
                                      ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                                      : 'bg-white hover:bg-blue-50 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-400 border-slate-300 dark:border-slate-600 hover:border-blue-400'
                                  }`}
                                  title={isSelectedForCombine ? `Remove ${tmpl.name} from combined selection` : `Select ${tmpl.name} to combine with another template`}
                                >
                                  {isSelectedForCombine ? (
                                    <span className="w-3.5 h-3.5 flex items-center justify-center font-bold text-[10px]">
                                      {combineIndex + 1}
                                    </span>
                                  ) : (
                                    <span className="w-3.5 h-3.5 flex items-center justify-center text-[10px] text-slate-400 font-bold">
                                      +
                                    </span>
                                  )}
                                </button>
                                <h4
                                  onClick={() => handlePreviewSavedTemplate(tmpl)}
                                  className="font-bold text-sm text-slate-800 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 break-words whitespace-normal leading-snug flex items-center gap-1.5 flex-wrap cursor-pointer transition-colors"
                                  title="Tap to preview full template contents"
                                >
                                  <span>{tmpl.name}</span>
                                  <span className="text-[11px] font-mono font-bold px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 shrink-0" title={`Dictate "template id ${getTemplateDisplayId(tmpl)}" in audio to merge this template`}>
                                    ID: {getTemplateDisplayId(tmpl)}
                                  </span>
                                </h4>
                              </div>
                              
                              {tmpl.isBuiltIn ? (
                                <span 
                                  className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800/80 px-1.5 py-0.5 rounded border border-slate-200/80 dark:border-slate-700/80 flex-shrink-0 select-none"
                                  title="Built-in clinical template (permanent, non-deletable)"
                                >
                                  <span className="text-[10px]">🔒</span> Built-in
                                </span>
                              ) : !isConfirming ? (
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => handleStartEditCustomTemplate(tmpl)}
                                    className="text-[10px] font-bold text-blue-600 dark:text-blue-400 hover:underline px-1.5 py-0.5 rounded hover:bg-blue-50 dark:hover:bg-blue-950/30 transition-colors cursor-pointer"
                                    title="Edit custom template and its skill rules"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setDeletingTemplateId(tmpl.id)}
                                    className="text-slate-400 hover:text-red-500 p-0.5 rounded-md hover:bg-red-50 dark:hover:bg-red-950/20 transition-all flex-shrink-0"
                                    title="Delete custom template permanently"
                                  >
                                    <TrashIcon className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ) : (
                                <div className="flex items-center gap-1 text-[10px] bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/30 p-1 rounded-md">
                                  <span className="text-red-600 dark:text-red-400 font-bold px-0.5">Delete?</span>
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteCustomTemplate(tmpl.id)}
                                    className="bg-red-600 text-white py-0.5 px-1.5 rounded text-[9px] font-bold hover:bg-red-700"
                                  >
                                    Yes
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setDeletingTemplateId(null)}
                                    className="bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300 py-0.5 px-1 rounded text-[9px] font-bold hover:bg-slate-300"
                                  >
                                    No
                                  </button>
                                </div>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 mt-1">
                              {!tmpl.isBuiltIn && (
                                <span className="text-[9px] bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 font-bold px-1.5 py-0.5 rounded border border-amber-200/80 dark:border-amber-900/50">
                                  Custom
                                </span>
                              )}
                              {(isCT || isMRI) && (
                                <span className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded ${
                                  isCT 
                                    ? 'bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200 dark:border-blue-900' 
                                    : 'bg-purple-50 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300 border border-purple-200 dark:border-purple-900'
                                }`}>
                                  {isCT ? 'CT' : 'MRI'}
                                </span>
                              )}
                              {tmpl.docxFile && (
                                <span className="text-[9px] bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-bold px-1.5 py-0.5 rounded border border-indigo-200 dark:border-indigo-900/50 flex items-center gap-1">
                                  📄 DOCX: {tmpl.docxFile.name} ({(tmpl.docxFile.size / 1024).toFixed(1)} KB)
                                </span>
                              )}
                              {tmpl.text && !tmpl.docxFile && (
                                <span className="text-[9px] bg-slate-100 dark:bg-slate-800 font-semibold px-1.5 py-0.5 rounded text-slate-600 dark:text-slate-400">
                                  📝 Text content
                                </span>
                              )}
                              {tmpl.images && tmpl.images.length > 0 && (
                                <span className="text-[9px] bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400 font-bold px-1.5 py-0.5 rounded border border-blue-100 dark:border-blue-900/40">
                                  📷 {tmpl.images.length} {tmpl.images.length === 1 ? 'screenshot' : 'screenshots'}
                                </span>
                              )}
                              {tmpl.globalSkillPrompt && tmpl.globalSkillPrompt.trim() && (
                                <span
                                  className="text-[9px] bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 font-bold px-1.5 py-0.5 rounded border border-indigo-200 dark:border-indigo-900/50"
                                  title="Inherits shared pack-level global skill rules"
                                >
                                  🌐 Global Skill
                                </span>
                              )}
                              {tmpl.skillPrompt && tmpl.skillPrompt.trim() && (
                                <span className="text-[9px] bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 font-bold px-1.5 py-0.5 rounded border border-emerald-200 dark:border-emerald-900/50">
                                  🧠 Skill Rules
                                </span>
                              )}
                              {!tmpl.isBuiltIn && (
                                <span className="text-[9px] text-slate-400 dark:text-slate-500">
                                  • {new Date(tmpl.createdAt).toLocaleDateString()}
                                </span>
                              )}
                            </div>

                            {(tmpl.text || tmpl.docxFile?.extractedText) ? (
                              <button
                                type="button"
                                onClick={() => handlePreviewSavedTemplate(tmpl)}
                                className="w-full text-left mt-2 p-2 rounded border border-slate-200/70 dark:border-slate-800/70 bg-white dark:bg-slate-950/50 hover:border-blue-400 dark:hover:border-blue-600 transition-colors cursor-pointer group"
                                title="Tap to view full template contents"
                              >
                                <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 italic leading-relaxed font-mono">
                                  "{tmpl.text || tmpl.docxFile?.extractedText}"
                                </p>
                                <span className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold text-blue-600 dark:text-blue-400 group-hover:underline">
                                  <Eye className="w-3 h-3" /> Tap to view full template
                                </span>
                              </button>
                            ) : (tmpl.docxFile || (tmpl.images && tmpl.images.length > 0)) ? (
                              <button
                                type="button"
                                onClick={() => handlePreviewSavedTemplate(tmpl)}
                                className="w-full text-left mt-2 p-2 rounded border border-dashed border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950/40 hover:border-blue-400 dark:hover:border-blue-600 text-[11px] font-semibold text-blue-600 dark:text-blue-400 flex items-center gap-1.5 transition-colors cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  {tmpl.docxFile
                                    ? 'View Word template contents & layout'
                                    : `View ${tmpl.images.length} reference ${tmpl.images.length === 1 ? 'screenshot' : 'screenshots'}`}
                                </span>
                              </button>
                            ) : null}
                          </div>

                          {activeUpcoming && (activeUpcoming.id === tmpl.id || activeUpcoming.name === tmpl.name || (tmpl.id.startsWith('builtin_') && activeUpcoming.id === tmpl.id.replace('builtin_', ''))) ? (
                            <div className="w-full mt-1.5 flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handlePreviewSavedTemplate(tmpl)}
                                className="py-1 px-2 text-xs font-bold rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/50 hover:text-blue-700 dark:hover:text-blue-300 flex items-center gap-1 shrink-0 transition-colors cursor-pointer"
                                title="Preview full template contents"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>View</span>
                              </button>
                              <div className="flex-1 min-w-0 p-1.5 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 flex items-center justify-between text-xs text-emerald-800 dark:text-emerald-200">
                                <span className="font-bold text-[11px] truncate flex items-center gap-1">
                                  <span>📌</span> Active
                                </span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    clearUpcomingTemplate();
                                    setActiveUpcoming(null);
                                  }}
                                  className="text-[11px] font-bold text-red-600 dark:text-red-400 hover:underline px-1 py-0.5 rounded cursor-pointer shrink-0"
                                >
                                  Remove
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="w-full mt-1.5 flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handlePreviewSavedTemplate(tmpl)}
                                className="py-1 px-2 text-xs font-bold text-center rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/50 hover:text-blue-700 dark:hover:text-blue-300 transition-colors flex items-center gap-1 shrink-0 cursor-pointer"
                                title="View full template contents"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>View</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  if (selectedSavedTemplateIds.length >= 2 && isSelectedForCombine) {
                                    handleApplySavedCombination(false);
                                  } else {
                                    handleApplyCustomTemplate(tmpl, false);
                                  }
                                }}
                                className="flex-1 py-1 px-2.5 text-xs font-bold text-center rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 transition-colors cursor-pointer"
                                title={selectedSavedTemplateIds.length >= 2 && isSelectedForCombine ? `Use combined ${selectedSavedTemplateIds.length} templates for this report` : "Use this template for current report only"}
                              >
                                {selectedSavedTemplateIds.length >= 2 && isSelectedForCombine ? `Apply Combined (${selectedSavedTemplateIds.length})` : 'Use Template'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  if (selectedSavedTemplateIds.length >= 2 && isSelectedForCombine) {
                                    handleApplySavedCombination(true);
                                  } else {
                                    handleApplyCustomTemplate(tmpl, true);
                                  }
                                }}
                                className="py-1 px-2 text-xs font-bold text-center rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 transition-colors flex items-center gap-1 shrink-0 cursor-pointer"
                                title="Use this template for upcoming reports in Single & Batch dictations"
                              >
                                <span>📌</span>
                                <span className="text-[11px]">{selectedSavedTemplateIds.length >= 2 && isSelectedForCombine ? `Upcoming (${selectedSavedTemplateIds.length})` : 'Upcoming'}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* B. CREATE CUSTOM TEMPLATE TAB */}
            {activeTab === 'create' && (
              <div className="space-y-3 bg-slate-50/50 dark:bg-slate-950/40 p-3 rounded-xl border border-slate-100 dark:border-slate-800 animate-fade-in">
                <div>
                  <div className="flex items-center justify-between gap-2 flex-wrap mb-1">
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Template Name <span className="text-red-500">*</span>
                    </label>
                    <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 flex items-center gap-1">
                      Allotted ID: {allotNextCustomTemplateId(savedTemplates).templateId}
                    </span>
                  </div>
                  <p className="text-[10px] text-indigo-600 dark:text-indigo-400 mb-1.5">
                    🎙️ Voice shortcut: Once saved, dictate <strong className="font-mono">"template id {allotNextCustomTemplateId(savedTemplates).templateId}"</strong> in your audio to merge this template directly!
                  </p>
                  <input
                    type="text"
                    value={templateName}
                    onChange={(e) => setTemplateName(e.target.value)}
                    placeholder="e.g., Chest CT - Double screenshot reference"
                    className="w-full p-2 border border-slate-200 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>

                {/* DOCX Template Upload Section */}
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                    Template Word Document (.docx) (Optional)
                  </label>

                  {templateDocx ? (
                    <div className="p-3 bg-blue-50/70 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800/70 rounded-lg flex items-center justify-between gap-2 shadow-xs">
                      <div className="flex items-center gap-2.5 overflow-hidden">
                        <div className="w-8 h-8 rounded-lg bg-blue-600 text-white flex items-center justify-center font-bold text-xs flex-shrink-0">
                          DOCX
                        </div>
                        <div className="overflow-hidden">
                          <p className="text-xs font-bold text-blue-950 dark:text-blue-200 truncate">
                            {templateDocx.name}
                          </p>
                          <p className="text-[10px] text-blue-700 dark:text-blue-400">
                            {(templateDocx.size / 1024).toFixed(1)} KB • Extracted {templateDocx.extractedText.split(/\s+/).filter(Boolean).length} words
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setTemplateDocx(null)}
                        className="text-xs font-bold text-red-600 dark:text-red-400 hover:text-red-700 px-2 py-1 rounded hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
                      >
                        Remove
                      </button>
                    </div>
                  ) : (
                    <div>
                      <input
                        type="file"
                        ref={templateDocxInputRef}
                        onChange={handleTemplateDocxSelect}
                        className="hidden"
                        accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                      />
                      <button
                        type="button"
                        onClick={() => templateDocxInputRef.current?.click()}
                        disabled={isParsingDocx}
                        className="w-full text-xs font-bold py-2.5 px-3 border border-dashed border-slate-300 dark:border-slate-700 hover:border-blue-500 dark:hover:border-blue-500 rounded-lg text-slate-600 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 bg-white dark:bg-slate-900 flex items-center justify-center gap-2 transition-colors shadow-xs"
                      >
                        {isParsingDocx ? (
                          <>
                            <Spinner className="w-4 h-4 text-blue-600" />
                            <span>Extracting text & formatting from Word document...</span>
                          </>
                        ) : (
                          <>
                            <span className="text-base">📄</span>
                            <span>Upload .docx Template (Word Document)</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}

                  {docxParseError && (
                    <p className="text-xs text-red-500 mt-1">{docxParseError}</p>
                  )}
                  <p className="mt-1 text-[10px] text-slate-400 dark:text-slate-500">
                    Upload your institution's Word template. All sections and normal wording will be parsed and stored locally.{' '}
                    <button
                      type="button"
                      onClick={() => {
                        setActiveTab('saved');
                        setShowPackGuide(true);
                      }}
                      className="text-blue-600 dark:text-blue-400 font-semibold hover:underline cursor-pointer"
                    >
                      Have many templates? Import a .zip / get AI prompt →
                    </button>
                  </p>
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                    Template Report Draft / Section Layout (Optional)
                  </label>
                  <textarea
                    value={templateText}
                    onChange={(e) => setTemplateText(e.target.value)}
                    placeholder="Paste report headings and normal baseline lines here..."
                    className="w-full p-2.5 border border-slate-200 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none min-h-[110px]"
                    rows={4}
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                    Template AI Skill / Clinical Rules (Optional — Activated Only for This Template)
                  </label>
                  <textarea
                    value={templateSkillPrompt}
                    onChange={(e) => setTemplateSkillPrompt(e.target.value)}
                    placeholder="e.g., 'Always mention Tirads category and size in mm. Keep impression to 1 crisp line.'"
                    className="w-full p-2 border border-slate-200 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:ring-2 focus:ring-blue-500 focus:outline-none min-h-[54px]"
                    rows={2}
                  />
                  <p className="mt-1 text-[10px] text-slate-400 dark:text-slate-500">
                    Like built-in template skills, these directives stay dormant until this custom template is selected or invoked by voice ID.
                  </p>
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                    Template Screenshots or Layout Images (Optional)
                  </label>
                  
                  {templateImages.length > 0 && (
                    <div className="flex flex-wrap gap-2 mb-2 p-2 bg-white dark:bg-slate-900 rounded-lg border border-slate-100 dark:border-slate-800">
                      {templateImages.map((img, index) => (
                        <div key={index} className="relative w-14 h-14 border border-slate-200 dark:border-slate-700 rounded-md p-0.5 bg-slate-50 dark:bg-slate-800">
                          <img
                            src={`data:${img.mimeType};base64,${img.data}`}
                            alt={`Upload preview ${index + 1}`}
                            className="object-contain w-full h-full rounded"
                          />
                          <button
                            type="button"
                            onClick={() => handleRemoveTemplateImage(index)}
                            className="absolute -top-1.5 -right-1.5 bg-red-600 hover:bg-red-700 text-white rounded-full p-0.5 shadow-md"
                          >
                            <CloseIcon className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <input
                    type="file"
                    ref={templateFileInputRef}
                    onChange={handleTemplateImageSelect}
                    className="hidden"
                    accept="image/*"
                    multiple
                  />
                  
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => templateFileInputRef.current?.click()}
                      className="w-full text-xs font-bold py-2 px-3 border border-dashed border-slate-300 dark:border-slate-700 hover:border-blue-500 dark:hover:border-blue-500 rounded-lg text-slate-600 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 bg-white dark:bg-slate-900 flex items-center justify-center gap-1.5 transition-colors shadow-sm"
                    >
                      <ImageIcon className="w-4 h-4 text-blue-500 animate-pulse" />
                      Add Screenshots or Images ({templateImages.length})
                    </button>
                    {templateImages.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setTemplateImages([])}
                        className="text-xs font-semibold py-2 px-3 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 hover:bg-red-50 text-slate-500 hover:text-red-600 transition-colors"
                      >
                        Clear
                      </button>
                    )}
                  </div>

                  <p className="mt-2 text-[10px] text-slate-500 dark:text-slate-400 leading-relaxed bg-blue-50/40 dark:bg-blue-950/15 p-2.5 rounded-lg border border-blue-100/20 dark:border-blue-900/20">
                    ℹ️ <strong>How to replicate your template:</strong> Upload your Word .docx template or take screenshots of your report layout. You can combine .docx files, screenshots, and custom text guidelines for seamless merging.
                  </p>
                </div>

                {templateSaveError && (
                  <p className="text-xs text-red-500">{templateSaveError}</p>
                )}

                <div className="flex justify-end gap-2 pt-1 border-t border-slate-200/50 dark:border-slate-800/50">
                  <button
                    type="button"
                    onClick={() => {
                      setTemplateName('');
                      setTemplateText('');
                      setTemplateSkillPrompt('');
                      setEditingCustomTemplateId(null);
                      setTemplateImages([]);
                      setTemplateDocx(null);
                      setTemplateSaveError(null);
                      setActiveTab('saved');
                    }}
                    className="text-xs font-semibold py-1.5 px-3 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-850 text-slate-600 dark:text-slate-400"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveCustomTemplate}
                    className="text-xs font-bold py-1.5 px-4 rounded-lg bg-blue-600 text-white hover:bg-blue-700 shadow-md transition-all flex items-center gap-1.5"
                  >
                    💾 {editingCustomTemplateId ? 'Update Custom Template' : 'Save Template Permanently'}
                  </button>
                </div>
              </div>
            )}

            {/* C. BUILT-IN TEMPLATES TAB */}
            {activeTab === 'builtin' && (
              <div className="text-center py-6 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl bg-slate-50/50 dark:bg-slate-950/35 animate-fade-in">
                <SparklesIcon className="w-8 h-8 text-blue-500 mx-auto mb-2" />
                <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">Standard Built-In Templates</p>
                <p className="text-xs text-slate-400 dark:text-slate-500 mt-1 mb-4">Choose from our pre-configured radiology report structures.</p>
                <button 
                  type="button"
                  onClick={() => { setPreviewingTemplate(null); setIsModalOpen(true); }}
                  className="text-xs font-bold py-2 px-4 rounded-lg bg-blue-500 text-white hover:bg-blue-600 shadow-sm transition-colors"
                >
                  Select Built-In Template...
                </button>
              </div>
            )}

          </div>
        </div>
      )}
      <StyleLearningModal
        isOpen={isStyleModalOpen}
        onClose={() => setIsStyleModalOpen(false)}
        existingPrompt={prompt}
        onApplyInstructions={onPromptChange}
      />
    </div>
  );
};

export default CustomPromptInput;
