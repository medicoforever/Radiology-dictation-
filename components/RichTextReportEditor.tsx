import React, { useState, useRef, useEffect, useMemo } from 'react';
import { findingsToRichHtml, generateRtfDocument, generateWordHtmlDoc, generateDocxFromHtml, downloadFile, findingsToStandardHtml, sanitizeHtmlForClipboard, stripLiteralStyleTags } from '../services/docxService';
import { extractDocxStyleProfile, mergeFindingsIntoDocxWithAstEngine, DocxStyleProfile } from '../services/docxAstService';
import { generateSingleDictationHTML } from '../services/htmlGenerator';
import { splitMultiPatientFindings, joinMultiPatientFindings, PatientReportSegment } from '../services/templateHandling';
import type { DocxTemplateData } from './ui/CustomPromptInput';
import CopyIcon from './icons/CopyIcon';
import DownloadIcon from './icons/DownloadIcon';
import SparklesIcon from './icons/SparklesIcon';
import QuickMacroInsertPopover from './QuickMacroInsertPopover';

interface RichTextReportEditorProps {
  findings: string[];
  templateName?: string | null;
  patientLabel?: string | null;
  disableInternalPatientTabs?: boolean;
  onUpdateFindings?: (newFindings: string[]) => void;
  onOpenMacrosModal?: () => void;
  customDocx?: DocxTemplateData | null;
}

export const RichTextReportEditor: React.FC<RichTextReportEditorProps> = ({
  findings,
  templateName,
  patientLabel = null,
  disableInternalPatientTabs = false,
  onUpdateFindings,
  onOpenMacrosModal,
  customDocx = null,
}) => {
  const editorRef = useRef<HTMLDivElement>(null);
  const [contentHtml, setContentHtml] = useState<string>('');
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [wordCount, setWordCount] = useState<number>(0);
  const [charCount, setCharCount] = useState<number>(0);
  const [isSynced, setIsSynced] = useState<boolean>(true);
  const lastInitialHtmlRef = useRef<string>('');
  const [activePatientIndex, setActivePatientIndex] = useState<number | null>(null);
  const [styleProfile, setStyleProfile] = useState<DocxStyleProfile | undefined>(undefined);
  const [preserveStyleOnCopy, setPreserveStyleOnCopy] = useState<boolean>(true);
  const styleProfileCacheKeyRef = useRef<string>('');

  // Extract original DOCX style profile (colors, fonts, margins, XML header/footer, top header table) on demand
  useEffect(() => {
    const b64 = customDocx?.data;
    if (!b64) {
      styleProfileCacheKeyRef.current = '';
      setStyleProfile(undefined);
      return;
    }
    const cacheKey = `${customDocx?.name || ''}:${b64.length}:${b64.slice(0, 32)}`;
    if (styleProfileCacheKeyRef.current === cacheKey) return;
    let cancelled = false;
    extractDocxStyleProfile(b64, customDocx?.name)
      .then((profile) => {
        if (cancelled) return;
        styleProfileCacheKeyRef.current = cacheKey;
        setStyleProfile(profile);
        setPreserveStyleOnCopy(true);
      })
      .catch((err) => {
        console.warn('Could not extract DOCX style profile:', err);
        if (!cancelled) setStyleProfile(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [customDocx?.data, customDocx?.name]);

  const patientSegments = useMemo<PatientReportSegment[]>(() => {
    if (disableInternalPatientTabs) return [];
    return splitMultiPatientFindings(findings);
  }, [findings, disableInternalPatientTabs]);

  const hasMultiPatients = !disableInternalPatientTabs && patientSegments.length > 1;

  useEffect(() => {
    if (!hasMultiPatients) {
      setActivePatientIndex(null);
    } else if (activePatientIndex !== null && activePatientIndex >= patientSegments.length) {
      setActivePatientIndex(0);
    }
  }, [hasMultiPatients, activePatientIndex, patientSegments.length]);

  const activePatientSegment =
    hasMultiPatients && activePatientIndex !== null
      ? (patientSegments[activePatientIndex] || null)
      : null;

  const displayedFindings = useMemo(() => {
    return activePatientSegment ? activePatientSegment.findings : findings;
  }, [activePatientSegment, findings]);

  const effectivePatientLabel = activePatientSegment?.label || patientLabel || null;

  // Convert displayed findings to rich HTML when findings, active patient, or DOCX styleProfile change
  useEffect(() => {
    const richHtml = findingsToRichHtml(displayedFindings, styleProfile);
    setContentHtml(richHtml);
    setIsSynced(true);
    lastInitialHtmlRef.current = richHtml;
    if (editorRef.current) {
      editorRef.current.innerHTML = richHtml;
      updateMetrics();
    }
  }, [displayedFindings, styleProfile]);

  const updateMetrics = () => {
    if (!editorRef.current) return;
    const text = editorRef.current.innerText || editorRef.current.textContent || '';
    setCharCount(text.length);
    const words = text.trim().split(/\s+/).filter(Boolean);
    setWordCount(words.length);
  };

  const handleInput = () => {
    if (!editorRef.current) return;
    setContentHtml(editorRef.current.innerHTML);
    setIsSynced(false);
    updateMetrics();
  };

  const executeCommand = (command: string, value: string | undefined = undefined) => {
    if (typeof document !== 'undefined') {
      document.execCommand(command, false, value);
      if (editorRef.current) {
        editorRef.current.focus();
        handleInput();
      }
    }
  };

  const handleInsertTable = () => {
    if (typeof document !== 'undefined' && editorRef.current) {
      editorRef.current.focus();
      const sampleTableHtml = `<table style="width: 100%; border-collapse: collapse; margin: 16px 0; border: 1px solid #cbd5e1; font-size: 13.5px;"><thead><tr style="background-color: #f1f5f9;"><th style="border: 1px solid #cbd5e1; padding: 8px 12px; text-align: left; font-weight: bold; color: #0f172a;">Parameter</th><th style="border: 1px solid #cbd5e1; padding: 8px 12px; text-align: left; font-weight: bold; color: #0f172a;">Measurement</th><th style="border: 1px solid #cbd5e1; padding: 8px 12px; text-align: left; font-weight: bold; color: #0f172a;">Reference / Status</th></tr></thead><tbody><tr><td style="border: 1px solid #cbd5e1; padding: 8px 12px; text-align: left; color: #334155;">Structure 1</td><td style="border: 1px solid #cbd5e1; padding: 8px 12px; text-align: left; color: #334155;">Normal</td><td style="border: 1px solid #cbd5e1; padding: 8px 12px; text-align: left; color: #334155;">Within normal limits</td></tr><tr style="background-color: #f8fafc;"><td style="border: 1px solid #cbd5e1; padding: 8px 12px; text-align: left; color: #334155;">Structure 2</td><td style="border: 1px solid #cbd5e1; padding: 8px 12px; text-align: left; color: #334155;">Normal</td><td style="border: 1px solid #cbd5e1; padding: 8px 12px; text-align: left; color: #334155;">Within normal limits</td></tr></tbody></table><p><br></p>`;
      document.execCommand('insertHTML', false, sampleTableHtml);
      handleInput();
    }
  };

  const handleCopyRichText = async () => {
    if (!editorRef.current) return;

    const keepColors = Boolean(styleProfile && preserveStyleOnCopy);
    let cleanHtml: string;
    let plainText: string;

    if (keepColors) {
      cleanHtml = sanitizeHtmlForClipboard(editorRef.current.innerHTML, true);
      plainText = editorRef.current.innerText || editorRef.current.textContent || '';
    } else if (!isSynced && editorRef.current) {
      cleanHtml = sanitizeHtmlForClipboard(editorRef.current.innerHTML, false);
      plainText = editorRef.current.innerText || editorRef.current.textContent || '';
    } else {
      const result = findingsToStandardHtml(displayedFindings);
      cleanHtml = sanitizeHtmlForClipboard(result.html, false);
      plainText = result.plainText || editorRef.current.innerText || editorRef.current.textContent || '';
    }
    // Clean any stacked bullets and stray literal [STYLE:...] tokens
    cleanHtml = stripLiteralStyleTags(cleanHtml).replace(/(?:•\s*){2,}/g, '• ').replace(/(?:&bull;\s*){2,}/g, '&bull; ');
    plainText = stripLiteralStyleTags(plainText).replace(/(?:•\s*){2,}/g, '• ');

    const tryExecCommandHtmlCopy = (): boolean => {
      try {
        let listenerFired = false;
        const onCopy = (e: ClipboardEvent) => {
          e.preventDefault();
          if (e.clipboardData) {
            e.clipboardData.setData('text/html', cleanHtml);
            e.clipboardData.setData('text/plain', plainText);
            listenerFired = true;
          }
        };
        document.addEventListener('copy', onCopy);
        const ok = document.execCommand('copy');
        document.removeEventListener('copy', onCopy);
        return Boolean(ok && listenerFired);
      } catch {
        return false;
      }
    };

    try {
      if (typeof window !== 'undefined' && navigator.clipboard && window.ClipboardItem) {
        const textBlob = new Blob([plainText], { type: 'text/plain' });
        const htmlBlob = new Blob([cleanHtml], { type: 'text/html' });
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/plain': textBlob,
            'text/html': htmlBlob,
          }),
        ]);
        setCopyStatus('Formatted Rich Text Copied!');
      } else if (tryExecCommandHtmlCopy()) {
        setCopyStatus('Formatted Rich Text Copied!');
      } else {
        await navigator.clipboard.writeText(plainText);
        setCopyStatus('Copied Text!');
      }
    } catch (err) {
      console.warn('Clipboard write error, falling back:', err);
      if (tryExecCommandHtmlCopy()) {
        setCopyStatus('Formatted Rich Text Copied!');
      } else {
        try {
          await navigator.clipboard.writeText(plainText);
          setCopyStatus('Copied Text!');
        } catch {
          setCopyStatus('Failed to copy');
        }
      }
    }

    setTimeout(() => setCopyStatus(null), 3500);
  };

  const handleCopyHtml = async () => {
    if (!editorRef.current) return;
    
    let cleanHtml: string;
    if (styleProfile && preserveStyleOnCopy) {
      cleanHtml = sanitizeHtmlForClipboard(editorRef.current.innerHTML, true);
    } else if (!isSynced && editorRef.current) {
      cleanHtml = sanitizeHtmlForClipboard(editorRef.current.innerHTML, false);
    } else {
      cleanHtml = findingsToStandardHtml(displayedFindings).html;
    }
    cleanHtml = stripLiteralStyleTags(cleanHtml);

    try {
      await navigator.clipboard.writeText(cleanHtml);
      setCopyStatus('HTML Copied!');
    } catch (err) {
      console.warn('Copy HTML error:', err);
      setCopyStatus('Failed to copy HTML');
    }
    setTimeout(() => setCopyStatus(null), 3500);
  };

  const getExportTitle = (labelOverride?: string | null) => {
    const baseTitle = templateName ? `${templateName} Report` : 'Radiology Merged Report';
    const label = labelOverride !== undefined ? labelOverride : effectivePatientLabel;
    return label ? `${label} - ${baseTitle}` : baseTitle;
  };

  const handleDownloadHtml = () => {
    if (!editorRef.current) return;
    const title = getExportTitle();
    const safeTitle = title
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
    const fontFamily = (styleProfile?.defaultFont || 'Times New Roman').replace(/['"]/g, '');
    const fontSizePt = styleProfile?.defaultSizePt || 12;
    const m = styleProfile?.marginsPt;
    const sheetPadding = m ? `${m.top}pt ${m.right}pt ${m.bottom}pt ${m.left}pt` : '48px';
    const pageMargin = m ? `${m.top}pt ${m.right}pt ${m.bottom}pt ${m.left}pt` : '1in';
    const bodyTextColor = styleProfile?.roleColors.bodyColor ? `#${styleProfile.roleColors.bodyColor}` : '#0f172a';
    const fullHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeTitle}</title>
  <style>
    * { box-sizing: border-box; }
    @page { size: auto; margin: ${pageMargin}; }
    body { font-family: '${fontFamily}', serif; font-size: ${fontSizePt}pt; line-height: 1.2; padding: 24px 16px; color: ${bodyTextColor}; max-width: 850px; margin: 0 auto; background: #f1f5f9; }
    .report-card { background: #ffffff; padding: ${sheetPadding}; border-radius: 8px; box-shadow: 0 2px 8px rgba(15,23,42,0.08); border: 1px solid #cbd5e1; overflow-x: auto; }
    h1 { font-family: '${fontFamily}', serif; font-size: ${fontSizePt}pt; font-weight: bold; text-align: center; text-decoration: underline; text-transform: uppercase; margin: 0 0 14px 0; line-height: 1.2;${styleProfile?.roleColors.titleColor ? ` color: #${styleProfile.roleColors.titleColor};` : ''} }
    h2 { font-family: '${fontFamily}', serif; font-size: ${fontSizePt}pt; font-weight: bold; margin: 0; line-height: 1.2; }
    h3 { font-family: '${fontFamily}', serif; font-size: ${fontSizePt}pt; font-weight: bold; margin: 0; line-height: 1.2; }
    p { font-family: '${fontFamily}', serif; font-size: ${fontSizePt}pt; margin: 0; line-height: 1.2; }
    strong { font-weight: bold; }
    .clinical-profile { font-family: '${fontFamily}', serif; font-size: ${fontSizePt}pt; margin: 0 0 14px 0; }
    .impression-section { font-family: '${fontFamily}', serif; font-size: ${fontSizePt}pt; margin: 16px 0 12px 0; }
    .docx-template-header { margin-bottom: 10pt; }
    .docx-template-footer { margin-top: 16pt; }
    .docx-header-table table { width: 100%; border-collapse: collapse; margin-bottom: 10pt; }
    ul, ol { padding-left: 20pt; margin: 2pt 0 4pt 0; }
    li { font-family: '${fontFamily}', serif; font-size: ${fontSizePt}pt; margin: 0 0 1pt 0; line-height: 1.2; }
    table { width: 100%; border-collapse: collapse; margin: 12px 0; font-family: '${fontFamily}', serif; font-size: ${fontSizePt}pt; }
    th, td { border: 1px solid #000000; padding: 4px 8px; text-align: left; vertical-align: top; }
    ${styleProfile ? '' : 'th { background: #f1f5f9; font-weight: bold; color: #0f172a; }'}
    @media (max-width: 640px) {
      body { padding: 12px 8px; }
      .report-card { padding: 20px 16px; }
    }
    @media print {
      body { background: #ffffff; padding: 0; max-width: none; }
      .report-card { border: none; box-shadow: none; border-radius: 0; padding: 0; }
    }
  </style>
</head>
<body>
  <div class="report-card">
    ${editorRef.current.innerHTML}
  </div>
</body>
</html>`;
    const fileName = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')}-${new Date().toISOString().slice(0, 10)}.html`;
    downloadFile(fullHtml, fileName, 'text/html');
  };

  const [isExportingDocx, setIsExportingDocx] = useState<boolean>(false);

  const handleDownloadWordDoc = async () => {
    if (!editorRef.current) return;
    const title = getExportTitle();
    const fileName = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')}-${new Date().toISOString().slice(0, 10)}.docx`;
    setIsExportingDocx(true);
    try {
      // Prefer surgical AST merge directly into the original template DOCX when available
      // so exact original headers, footers, logos, top tables, margins, fonts, and red/blue colors survive.
      let docxBlob: Blob | null = null;
      if (customDocx?.data && isSynced) {
        try {
          docxBlob = await mergeFindingsIntoDocxWithAstEngine(customDocx.data, displayedFindings, {
            preserveCustomStyle: true,
          });
        } catch (astErr) {
          console.warn('AST DOCX merge failed, falling back to HTML-to-DOCX:', astErr);
        }
      }
      if (!docxBlob) {
        docxBlob = await generateDocxFromHtml(editorRef.current.innerHTML, title);
      }
      downloadFile(docxBlob, fileName, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    } catch (err) {
      console.error('Failed to export genuine docx, falling back to legacy doc format:', err);
      const htmlDoc = generateWordHtmlDoc(editorRef.current.innerHTML, title, styleProfile);
      const fallbackName = fileName.replace(/\.docx$/i, '.doc');
      downloadFile(htmlDoc, fallbackName, 'application/msword');
    } finally {
      setIsExportingDocx(false);
    }
  };

  const handleDownloadRtf = () => {
    if (!editorRef.current) return;
    const title = getExportTitle();
    const rtfDoc = generateRtfDocument(editorRef.current.innerHTML, title, styleProfile);
    const fileName = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')}-${new Date().toISOString().slice(0, 10)}.rtf`;
    downloadFile(rtfDoc, fileName, 'application/rtf');
  };

  const handleDownloadAllSeparateHtmls = () => {
    if (!hasMultiPatients) return;
    const dateStamp = new Date().toISOString().slice(0, 10);
    patientSegments.forEach((seg, idx) => {
      const slug = `${seg.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')}-${dateStamp}`;
      const htmlDoc = generateSingleDictationHTML(seg.findings, undefined, styleProfile);
      setTimeout(() => {
        downloadFile(htmlDoc, `${slug || `patient-${idx + 1}`}.html`, 'text/html;charset=utf-8');
      }, idx * 180);
    });
  };

  const handleDownloadAllSeparateDocxs = () => {
    if (!hasMultiPatients) return;
    const dateStamp = new Date().toISOString().slice(0, 10);
    patientSegments.forEach((seg, idx) => {
      const title = getExportTitle(seg.label);
      const slug = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')}-${dateStamp}`;
      setTimeout(async () => {
        try {
          let docxBlob: Blob | null = null;
          if (customDocx?.data) {
            try {
              docxBlob = await mergeFindingsIntoDocxWithAstEngine(customDocx.data, seg.findings, {
                preserveCustomStyle: true,
              });
            } catch (astErr) {
              console.warn('AST separate DOCX merge failed, falling back to HTML-to-DOCX:', astErr);
            }
          }
          if (!docxBlob) {
            docxBlob = await generateDocxFromHtml(findingsToRichHtml(seg.findings, styleProfile), title);
          }
          downloadFile(docxBlob, `${slug || `patient-${idx + 1}`}.docx`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
        } catch (err) {
          console.error('Failed to export separate docx, falling back to doc:', err);
          const htmlDoc = generateWordHtmlDoc(findingsToRichHtml(seg.findings, styleProfile), title, styleProfile);
          downloadFile(htmlDoc, `${slug || `patient-${idx + 1}`}.doc`, 'application/msword');
        }
      }, idx * 240);
    });
  };

  const handleDownloadAllSeparateRtfs = () => {
    if (!hasMultiPatients) return;
    const dateStamp = new Date().toISOString().slice(0, 10);
    patientSegments.forEach((seg, idx) => {
      const title = getExportTitle(seg.label);
      const slug = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '')}-${dateStamp}`;
      const rtfDoc = generateRtfDocument(findingsToRichHtml(seg.findings, styleProfile), title, styleProfile);
      setTimeout(() => {
        downloadFile(rtfDoc, `${slug || `patient-${idx + 1}`}.rtf`, 'application/rtf');
      }, idx * 180);
    });
  };

  const handlePrint = () => {
    if (!editorRef.current) return;
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      window.print();
      return;
    }
    const title = getExportTitle();
    const safeTitle = title
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
    const fontFamily = (styleProfile?.defaultFont || 'Times New Roman').replace(/['"]/g, '');
    const fontSizePt = styleProfile?.defaultSizePt || 12;
    const m = styleProfile?.marginsPt;
    const pageMargin = m ? `${m.top}pt ${m.right}pt ${m.bottom}pt ${m.left}pt` : '1in';
    const bodyTextColor = styleProfile?.roleColors.bodyColor ? `#${styleProfile.roleColors.bodyColor}` : '#0f172a';
    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>${safeTitle}</title>
          <style>
            @page { size: 8.5in 11in; margin: ${pageMargin}; }
            body { font-family: '${fontFamily}', serif; font-size: ${fontSizePt}pt; margin: 0; color: ${bodyTextColor}; line-height: 1.2; }
            h1 { font-size: ${fontSizePt}pt; font-weight: bold; text-align: center; text-decoration: underline; text-transform: uppercase; margin: 0 0 14px 0;${styleProfile?.roleColors.titleColor ? ` color: #${styleProfile.roleColors.titleColor};` : ''} }
            h2, h3 { font-size: ${fontSizePt}pt; font-weight: bold; margin: 0; }
            p { margin: 0; line-height: 1.2; }
            strong { font-weight: bold; }
            .clinical-profile { margin: 0 0 14px 0; }
            .impression-section { margin: 16px 0 12px 0; }
            ul, ol { padding-left: 20pt; margin: 2pt 0 4pt 0; }
            li { margin: 0 0 1pt 0; line-height: 1.2; }
            table { width: 100%; border-collapse: collapse; margin: 12px 0; font-size: ${fontSizePt}pt; }
            th, td { border: 1px solid #000000; padding: 4px 8px; text-align: left; }
            ${styleProfile ? '' : 'th { background: #f1f5f9; font-weight: bold; }'}
          </style>
        </head>
        <body>
          ${editorRef.current.innerHTML}
        </body>
      </html>
    `);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => {
      printWindow.print();
      printWindow.close();
    }, 250);
  };

  const handleSyncBackToFindings = () => {
    if (!editorRef.current || !onUpdateFindings) return;
    const text = editorRef.current.innerText || editorRef.current.textContent || '';
    const paragraphs = text
      .split(/\n\s*\n/)
      .map(p => p.trim())
      .filter(Boolean);
    
    if (paragraphs.length > 0) {
      const sanitized = paragraphs.map(p => {
        if (/^clinical\s*(profile|history):/i.test(p.replace(/^[*_\s]+/, ''))) {
          const inner = p
            .replace(/^[*_\s]+/, '')
            .replace(/[*_\s]+$/, '')
            .replace(/\.\*+$/, '.')
            .replace(/[*_\s]+$/, '')
            .replace(/^Clinical\s*(Profile|History)\s*:?\s*/i, 'Clinical Profile: ')
            .replace(/^Clinical Profile:\s*\*+/i, 'Clinical Profile: ')
            .replace(/[*_\s]+$/, '')
            .replace(/^[*_\s]+/, '')
            .trim();
          return inner;
        }
        return p;
      });
      if (hasMultiPatients && activePatientIndex !== null) {
        const updatedSegments = patientSegments.map((seg, idx) =>
          idx === activePatientIndex ? { ...seg, findings: sanitized } : seg
        );
        onUpdateFindings(joinMultiPatientFindings(updatedSegments));
      } else {
        onUpdateFindings(sanitized);
      }
      setIsSynced(true);
    }
  };

  return (
    <div id="rich-text-format-editor" className="w-full mb-8 bg-white dark:bg-slate-900 rounded-2xl border border-blue-200 dark:border-blue-900/60 shadow-lg overflow-hidden transition-all">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-blue-700 via-blue-600 to-indigo-700 text-white px-5 py-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="bg-white/20 text-white text-[11px] font-bold px-2.5 py-0.5 rounded-full uppercase tracking-wider">
              {effectivePatientLabel ? effectivePatientLabel : 'Primary Editor'}
            </span>
            <span className="text-xs text-blue-100 font-medium">
              {templateName ? `Template: ${templateName}` : 'Merged Report'}
            </span>
          </div>
          <h2 className="text-lg sm:text-xl font-extrabold tracking-tight mt-1">
            Formatted Report Editor (Word / PACS Ready)
          </h2>
          <p className="text-xs text-blue-100/90 mt-0.5">
            Edit text &amp; bolding live, mark abnormal findings, and copy for PACS/RIS or download as Word (.docx) or RTF.
          </p>
        </div>

        {/* Top Header Actions */}
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 self-stretch sm:self-auto w-full sm:w-auto sm:justify-end">
          {hasMultiPatients && (
            <>
              <button
                type="button"
                onClick={handleDownloadAllSeparateHtmls}
                className="flex items-center justify-center gap-1 px-2.5 py-2 sm:py-1.5 min-h-[38px] sm:min-h-0 bg-emerald-800/90 hover:bg-emerald-900 text-white font-bold text-xs rounded-lg shadow-sm transition-all cursor-pointer touch-manipulation"
                title="Download a separate HTML file for each patient report"
              >
                <DownloadIcon className="w-3.5 h-3.5 shrink-0" />
                <span>All HTMLs ({patientSegments.length})</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadAllSeparateDocxs}
                className="flex items-center justify-center gap-1 px-2.5 py-2 sm:py-1.5 min-h-[38px] sm:min-h-0 bg-blue-900/90 hover:bg-blue-950 text-white font-bold text-xs rounded-lg shadow-sm transition-all cursor-pointer touch-manipulation"
                title="Download a separate Word (.docx) file for each patient report"
              >
                <DownloadIcon className="w-3.5 h-3.5 shrink-0" />
                <span>All DOCXs ({patientSegments.length})</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadAllSeparateRtfs}
                className="flex items-center justify-center gap-1 px-2.5 py-2 sm:py-1.5 min-h-[38px] sm:min-h-0 bg-indigo-900/90 hover:bg-indigo-950 text-white font-bold text-xs rounded-lg shadow-sm transition-all cursor-pointer touch-manipulation"
                title="Download a separate RTF file for each patient report"
              >
                <DownloadIcon className="w-3.5 h-3.5 shrink-0" />
                <span>All RTFs ({patientSegments.length})</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={handleCopyRichText}
            className="flex items-center justify-center gap-1 px-2 sm:px-3 py-2 sm:py-1.5 min-h-[38px] sm:min-h-0 bg-white text-blue-800 hover:bg-blue-50 font-bold text-[11px] sm:text-xs rounded-lg shadow-sm transition-all cursor-pointer active:scale-95 touch-manipulation whitespace-nowrap"
            title="Copy formatted rich text to paste into PACS, RIS, or MS Word with bolding intact and zero boxes"
          >
            <CopyIcon className="w-3.5 h-3.5 text-blue-700 shrink-0" />
            <span>{copyStatus || 'Copy Rich Text'}</span>
          </button>
          <button
            type="button"
            onClick={handleCopyHtml}
            className="flex items-center justify-center gap-1 px-2 sm:px-2.5 py-2 sm:py-1.5 min-h-[38px] sm:min-h-0 bg-blue-100 hover:bg-white text-blue-900 font-bold text-[11px] sm:text-xs rounded-lg shadow-sm transition-all cursor-pointer touch-manipulation whitespace-nowrap"
            title="Copy clean HTML markup of the merged template"
          >
            <CopyIcon className="w-3.5 h-3.5 text-blue-800 shrink-0" />
            <span>Copy HTML</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadHtml}
            className="flex items-center justify-center gap-1 px-2 sm:px-2.5 py-2 sm:py-1.5 min-h-[38px] sm:min-h-0 bg-emerald-700/90 hover:bg-emerald-800 text-white font-bold text-[11px] sm:text-xs rounded-lg shadow-sm transition-all cursor-pointer touch-manipulation whitespace-nowrap"
            title="Download formatted report as standalone HTML (.html) file"
          >
            <DownloadIcon className="w-3.5 h-3.5 shrink-0" />
            <span>HTML (.html)</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadWordDoc}
            disabled={isExportingDocx}
            className="flex items-center justify-center gap-1 px-2 sm:px-2.5 py-2 sm:py-1.5 min-h-[38px] sm:min-h-0 bg-blue-800/80 hover:bg-blue-900 text-white font-bold text-[11px] sm:text-xs rounded-lg shadow-sm transition-all cursor-pointer disabled:opacity-50 touch-manipulation whitespace-nowrap"
            title="Download authentic Microsoft Word document (.docx) - opens cleanly without corruption on Android, iOS, Windows, and Mac"
          >
            <DownloadIcon className="w-3.5 h-3.5 shrink-0" />
            <span>{isExportingDocx ? 'Generating...' : 'Word (.docx)'}</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadRtf}
            className="flex items-center justify-center gap-1 px-2 sm:px-2.5 py-2 sm:py-1.5 min-h-[38px] sm:min-h-0 bg-indigo-800/80 hover:bg-indigo-900 text-white font-bold text-[11px] sm:text-xs rounded-lg shadow-sm transition-all cursor-pointer touch-manipulation whitespace-nowrap"
            title="Download standard Rich Text Format (.rtf) file"
          >
            <DownloadIcon className="w-3.5 h-3.5 shrink-0" />
            <span>RTF (.rtf)</span>
          </button>
          <button
            type="button"
            onClick={handlePrint}
            className="flex items-center justify-center gap-1 px-2 sm:px-2.5 py-2 sm:py-1.5 min-h-[38px] sm:min-h-0 bg-white/15 hover:bg-white/25 text-white font-semibold text-[11px] sm:text-xs rounded-lg transition-all cursor-pointer touch-manipulation whitespace-nowrap"
            title="Print or Save as PDF"
          >
            🖨️ Print
          </button>
        </div>
      </div>

      {hasMultiPatients && (
        <div className="bg-blue-50/90 dark:bg-slate-800/95 border-b border-blue-200 dark:border-slate-700 px-3 sm:px-4 py-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar sm:flex-wrap">
          <span className="text-[11px] font-bold text-blue-900 dark:text-blue-200 mr-1 shrink-0">Patient View:</span>
          <button
            type="button"
            onClick={() => setActivePatientIndex(null)}
            className={`px-2.5 py-1.5 sm:py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer shrink-0 ${
              activePatientIndex === null
                ? 'bg-blue-600 text-white shadow-2xs'
                : 'bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-600 hover:bg-blue-100/60'
            }`}
          >
            All Combined ({patientSegments.length})
          </button>
          {patientSegments.map((seg, idx) => (
            <button
              key={seg.id || `rtf-pt-${idx}`}
              type="button"
              onClick={() => setActivePatientIndex(idx)}
              className={`px-2.5 py-1.5 sm:py-1 rounded-lg text-xs font-semibold transition-colors cursor-pointer shrink-0 ${
                activePatientIndex === idx
                  ? 'bg-blue-600 text-white shadow-2xs'
                  : 'bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-600 hover:bg-blue-100/60'
              }`}
            >
              {seg.label}
            </button>
          ))}
        </div>
      )}

      {/* Formatting Toolbar */}
      <div className="bg-slate-50 dark:bg-slate-800/90 border-b border-slate-200 dark:border-slate-700 px-3 sm:px-4 py-2 flex items-center gap-2 overflow-x-auto no-scrollbar sm:flex-wrap select-none">
        {/* Style selection */}
        <select
          onChange={(e) => executeCommand('formatBlock', e.target.value)}
          defaultValue="p"
          className="text-xs bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-md px-2 h-9 sm:h-7 max-w-[116px] sm:max-w-none text-slate-700 dark:text-slate-200 font-medium focus:outline-none focus:ring-1 focus:ring-blue-500 cursor-pointer shrink-0"
          title="Change text style"
        >
          <option value="p">Paragraph</option>
          <option value="h1">Heading 1 (Title)</option>
          <option value="h2">Heading 2 (Section)</option>
          <option value="h3">Heading 3 (Subheading)</option>
        </select>

        <div className="h-5 w-px bg-slate-300 dark:bg-slate-600 mx-0.5 hidden sm:block" />

        {/* Text formatting: Bold, Italic, Underline */}
        <div className="flex items-center rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 overflow-hidden shadow-xs shrink-0">
          <button
            type="button"
            onClick={() => executeCommand('bold')}
            className="w-9 h-9 sm:w-7 sm:h-7 flex items-center justify-center font-bold text-sm text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-600 active:bg-blue-100 touch-manipulation"
            title="Bold (Ctrl+B)"
          >
            B
          </button>
          <button
            type="button"
            onClick={() => executeCommand('italic')}
            className="w-9 h-9 sm:w-7 sm:h-7 flex items-center justify-center italic text-sm text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-600 active:bg-blue-100 border-l border-slate-200 dark:border-slate-600 touch-manipulation"
            title="Italic (Ctrl+I)"
          >
            I
          </button>
          <button
            type="button"
            onClick={() => executeCommand('underline')}
            className="w-9 h-9 sm:w-7 sm:h-7 flex items-center justify-center underline text-sm text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-600 active:bg-blue-100 border-l border-slate-200 dark:border-slate-600 touch-manipulation"
            title="Underline (Ctrl+U)"
          >
            U
          </button>
        </div>

        <div className="h-5 w-px bg-slate-300 dark:bg-slate-600 mx-0.5 hidden sm:block" />

        {/* Alignment */}
        <div className="flex items-center rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 overflow-hidden shadow-xs shrink-0">
          <button
            type="button"
            onClick={() => executeCommand('justifyLeft')}
            className="px-2.5 sm:px-2 h-9 sm:h-7 flex items-center justify-center text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-600 touch-manipulation"
            title="Align Left"
          >
            ⇤
          </button>
          <button
            type="button"
            onClick={() => executeCommand('justifyCenter')}
            className="px-2.5 sm:px-2 h-9 sm:h-7 flex items-center justify-center text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-600 border-l border-slate-200 dark:border-slate-600 touch-manipulation"
            title="Align Center"
          >
            ⇥⇤
          </button>
          <button
            type="button"
            onClick={() => executeCommand('justifyRight')}
            className="px-2.5 sm:px-2 h-9 sm:h-7 flex items-center justify-center text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-600 border-l border-slate-200 dark:border-slate-600 touch-manipulation"
            title="Align Right"
          >
            ⇥
          </button>
        </div>

        <div className="h-5 w-px bg-slate-300 dark:bg-slate-600 mx-0.5 hidden sm:block" />

        {/* Lists */}
        <div className="flex items-center rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 overflow-hidden shadow-xs shrink-0">
          <button
            type="button"
            onClick={() => executeCommand('insertUnorderedList')}
            className="px-2.5 h-9 sm:h-7 flex items-center justify-center text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-600 whitespace-nowrap touch-manipulation"
            title="Bullet List"
          >
            • List
          </button>
          <button
            type="button"
            onClick={() => executeCommand('insertOrderedList')}
            className="px-2.5 h-9 sm:h-7 flex items-center justify-center text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-600 border-l border-slate-200 dark:border-slate-600 whitespace-nowrap touch-manipulation"
            title="Numbered List"
          >
            1. List
          </button>
        </div>

        {/* Table insert */}
        <div className="flex items-center rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-700 overflow-hidden shadow-xs shrink-0">
          <button
            type="button"
            onClick={handleInsertTable}
            className="px-2.5 h-9 sm:h-7 flex items-center justify-center gap-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-600 whitespace-nowrap touch-manipulation"
            title="Insert Measurement/Report Table"
          >
            <span className="text-sm">⊞</span> Table
          </button>
        </div>

        <div className="shrink-0">
          <QuickMacroInsertPopover
            compact
            buttonLabel="Macro"
            onOpenManagerModal={onOpenMacrosModal}
            onInsertMacroFindings={(expandedLines) => {
              if (onUpdateFindings) {
                if (hasMultiPatients && activePatientIndex !== null) {
                  const updatedSegments = patientSegments.map((seg, idx) =>
                    idx === activePatientIndex
                      ? { ...seg, findings: [...seg.findings, ...expandedLines] }
                      : seg
                  );
                  onUpdateFindings(joinMultiPatientFindings(updatedSegments));
                } else {
                  onUpdateFindings([...findings, ...expandedLines]);
                }
              } else if (editorRef.current) {
                const htmlSnippet = expandedLines
                  .map(line => `<p><strong>${line.replace(/^BOLD::/i, '')}</strong></p>`)
                  .join('');
                editorRef.current.focus();
                document.execCommand('insertHTML', false, htmlSnippet);
                handleInput();
              }
            }}
          />
        </div>

        <div className="h-5 w-px bg-slate-300 dark:bg-slate-600 mx-0.5 hidden sm:block" />

        {/* Undo / Redo & Clear */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => executeCommand('undo')}
            className="w-9 h-9 sm:w-7 sm:h-7 flex items-center justify-center text-xs text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-md hover:bg-slate-100 dark:hover:bg-slate-600 touch-manipulation"
            title="Undo (Ctrl+Z)"
          >
            ↶
          </button>
          <button
            type="button"
            onClick={() => executeCommand('redo')}
            className="w-9 h-9 sm:w-7 sm:h-7 flex items-center justify-center text-xs text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-md hover:bg-slate-100 dark:hover:bg-slate-600 touch-manipulation"
            title="Redo (Ctrl+Y)"
          >
            ↷
          </button>
          <button
            type="button"
            onClick={() => executeCommand('removeFormat')}
            className="px-2.5 h-9 sm:h-7 flex items-center justify-center text-xs text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-md hover:bg-slate-100 dark:hover:bg-slate-600 touch-manipulation"
            title="Clear Formatting"
          >
            Tx
          </button>
        </div>

        {/* Sync status */}
        <div className="ml-auto flex items-center gap-2 shrink-0 pl-1">
          {styleProfile && (
            <button
              type="button"
              onClick={() => setPreserveStyleOnCopy(prev => !prev)}
              className={`text-[11px] font-semibold px-2 py-1 rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                preserveStyleOnCopy
                  ? 'bg-emerald-100 hover:bg-emerald-200 text-emerald-900 border-emerald-300 dark:bg-emerald-900/40 dark:text-emerald-200 dark:border-emerald-700'
                  : 'bg-white hover:bg-slate-100 text-slate-600 border-slate-300 dark:bg-slate-700 dark:text-slate-300 dark:border-slate-600'
              }`}
              title="Toggle preserving original template colors/fonts when copying rich text"
            >
              {preserveStyleOnCopy ? '🎨 Colors ON' : 'Plain PACS Copy'}
            </button>
          )}
          {!isSynced && onUpdateFindings && (
            <button
              type="button"
              onClick={handleSyncBackToFindings}
              className="text-xs font-semibold px-2.5 py-1.5 sm:py-1 bg-amber-100 hover:bg-amber-200 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200 rounded-md border border-amber-300 dark:border-amber-700 transition-colors whitespace-nowrap"
              title="Apply edits back to the findings cards below"
            >
              Sync to Findings
            </button>
          )}
          <span className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
            {wordCount}w • {charCount}c
          </span>
        </div>
      </div>

      {/* Editable Document Canvas - Styled as bright mode document paper in both light and dark themes */}
      <div className="w-full p-2.5 sm:p-6 bg-slate-200/90 dark:bg-slate-950/90 min-h-[300px] sm:min-h-[380px] max-h-[70vh] sm:max-h-[750px] overflow-y-auto overflow-x-auto block">
        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          onInput={handleInput}
          onCopy={(e) => {
            const selection = window.getSelection();
            if (selection && selection.rangeCount > 0 && !selection.isCollapsed) {
              const range = selection.getRangeAt(0);
              const container = document.createElement('div');
              container.appendChild(range.cloneContents());
              const cleanHtml = stripLiteralStyleTags(sanitizeHtmlForClipboard(container.innerHTML, Boolean(styleProfile && preserveStyleOnCopy)));
              const plainText = stripLiteralStyleTags(selection.toString());
              e.preventDefault();
              if (e.clipboardData) {
                e.clipboardData.setData('text/html', cleanHtml);
                e.clipboardData.setData('text/plain', plainText);
              }
            }
          }}
          className="w-full max-w-4xl mx-auto bg-white text-slate-900 border border-slate-300 rounded-xl p-4 sm:p-10 shadow-lg focus:outline-none focus:ring-2 focus:ring-blue-500 font-serif text-sm sm:text-base selection:bg-blue-200 selection:text-blue-900 break-words overflow-x-auto"
          style={{ 
            minHeight: '300px', 
            height: 'auto',
            backgroundColor: '#ffffff', 
            color: styleProfile?.roleColors.bodyColor ? `#${styleProfile.roleColors.bodyColor}` : '#0f172a',
            fontFamily: styleProfile?.defaultFont ? `'${styleProfile.defaultFont.replace(/['"]/g, '')}', serif` : "'Times New Roman', Times, serif",
            fontSize: styleProfile?.defaultSizePt ? `${styleProfile.defaultSizePt}pt` : '12pt',
            lineHeight: '1.2',
            boxSizing: 'border-box',
          }}
        />
      </div>

      {/* Footer Info */}
      <div className="bg-slate-100 dark:bg-slate-800/70 px-5 py-2.5 border-t border-slate-200 dark:border-slate-700/60 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
        <div className="flex items-center gap-2">
          <span className="inline-block w-2 h-2 rounded-full bg-emerald-500" />
          <span>Formatted Report Editor is active for viewing and editing your merged template.</span>
        </div>
        <div>
          <span>The standard structured HTML report & individual findings are available directly below.</span>
        </div>
      </div>
    </div>
  );
};

export default RichTextReportEditor;
