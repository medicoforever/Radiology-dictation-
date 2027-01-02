import { parseMarkdownTable, cleanClinicalProfileText, isTableRowFinding, formatImpressionOutput, isReportTitle, isAnatomicalSubheading, findingsToRichHtml, stripStyleTags, stripLiteralStyleTags, parseTableRow } from './docxService';
import type { DocxStyleProfile } from './docxAstService';

// A batch type used for report generation
interface ReportBatch {
    id: string;
    name: string;
    findings: string[] | null;
}

const getEmbeddedScript = () => `
// Embedded script for standalone HTML report functionality
(function() {
    function initReport() {
        // --- STATE ---
        let multiSelectMode = false;
        const selections = {}; // { [batchId]: Set<number> }
        let notificationTimeout = null;

        let reorderBatchId = null;
        let mergeBatchId = null;
        const lastMerges = {}; // { [batchId]: { containerHTML: string } }
        let dragStartInfo = null; // { batchId, index, element }

        const deleteUndoStates = {}; // { [batchId]: { html: string, timer: any, interval: any, seconds: number } }

        // --- DOM ELEMENTS ---
        const notificationEl = document.getElementById('notification');
        const multiSelectToggle = document.getElementById('multi-select-toggle');
        const undoToast = document.getElementById('undo-toast');
        const undoCountdownEl = document.getElementById('undo-countdown');
        const toastUndoBtn = document.getElementById('toast-undo-btn');
        
        // --- HELPER FUNCTIONS ---
        const showNotification = (text) => {
            if (!notificationEl) return;
            if (notificationTimeout) clearTimeout(notificationTimeout);
            notificationEl.textContent = text;
            notificationEl.classList.remove('opacity-0');
            notificationTimeout = setTimeout(() => {
                notificationEl.classList.add('opacity-0');
            }, 2500);
        };

        const escapeHtml = (text) => {
            if (!text) return '';
            return text
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#039;');
        };

        const isPureCorrelationOrRecommendation = (text) => {
            if (!text) return false;
            const s = text.replace(/^[*_\\s]+|[*_\\s]+$/g, '').trim();
            return /^(?:suggested\\s+)?clinical\\s+correlation(?:\\s*[\\/&,]\\s*review)?(?:\\s+as\\s+indicated)?\\.?$/i.test(s.replace(/[.]+$/, '')) ||
                   /^suggested\\s+(?:clinical\\s+correlation|review(?:\\s+as\\s+indicated)?)\\.?$/i.test(s.replace(/[.]+$/, '')) ||
                   /^(?:please\\s+)?correlate\\s+clinically$/i.test(s) ||
                   /^(?:clinical\\s+review|clinical\\s+follow-up)(?:\\s+as\\s+indicated)?$/i.test(s);
        };

        const formatImpressionOutputClient = (title, points) => {
            const cleanTitle = (title || 'IMPRESSION:').replace(/^[*_\\s]+|[*_\\s]+$/g, '').trim().toUpperCase();
            const cleanPoints = (points || []).map(p => p.replace(/^BOLD::/i, '').trim()).filter(Boolean);
            const pStyle = "font-family: Times New Roman, serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 8pt; padding: 0; line-height: normal; mso-line-height-rule: exactly;";

            if (cleanPoints.length === 0) {
                return {
                    plain: cleanTitle,
                    html: '<p style="' + pStyle + '"><strong style="font-family: Times New Roman, serif; font-size: 12pt; text-decoration: underline;">' + cleanTitle + '</strong></p>'
                };
            }

            const plainLines = [cleanTitle];
            const htmlParts = ['<p style="' + pStyle + ' margin-top: 6pt;"><strong style="font-family: Times New Roman, serif; font-size: 12pt; text-decoration: underline;">' + cleanTitle + '</strong></p>'];

            let currentUlItems = [];
            const flushUl = () => {
                if (currentUlItems.length > 0) {
                    htmlParts.push(
                        '<ul style="list-style-type: disc; margin: 2pt 0 4pt 0; padding-left: 20pt;">' +
                        currentUlItems.map(item => '<li style="font-family: Times New Roman, serif; font-size: 12pt; margin: 0; margin-bottom: 1pt; line-height: normal;"><strong style="font-family: Times New Roman, serif; font-size: 12pt;"><font face="Times New Roman" size="3">' + escapeHtml(item) + '</font></strong></li>').join('') +
                        '</ul>'
                    );
                    currentUlItems = [];
                }
            };

            cleanPoints.forEach(pt => {
                const isExplicitNoBullet = /^\\[NO_BULLET\\]\\s*/i.test(pt) ||
                    /^NO_BULLET::\\s*/i.test(pt) ||
                    /^(?:please\\s*)?(?:add\\s+this\\s+point\\s+without\\s+bullet|add\\s+without\\s+bullet|without\\s+bullet|no\\s+bullet)(?:\\s*(?:in|to)\\s*impression)?(?:\\s*:)?\\s*/i.test(pt);

                let cleanPt = pt
                    .replace(/^\\[NO_BULLET\\]\\s*/i, '')
                    .replace(/^NO_BULLET::\\s*/i, '')
                    .replace(/^(?:please\\s*)?(?:add\\s+this\\s+point\\s+without\\s+bullet|add\\s+without\\s+bullet|without\\s+bullet|no\\s+bullet)(?:\\s*(?:in|to)\\s*impression)?(?:\\s*:)?\\s*/i, '')
                    .trim();

                const textWithoutBullet = cleanPt.replace(/^(?:•|&bull;|&#8226;|[-*]|\\s)+/, '').trim();
                const isStandaloneCorrelation = isPureCorrelationOrRecommendation(textWithoutBullet);
                const isLeadIn = /^findings\\s+(?:are\\s+)?s\\/?o(?:\\s*:)?$/i.test(textWithoutBullet);

                if (isExplicitNoBullet || isStandaloneCorrelation || isLeadIn) {
                    flushUl();
                    plainLines.push(textWithoutBullet);
                    htmlParts.push('<p style="' + pStyle + '"><strong>' + escapeHtml(textWithoutBullet) + '</strong></p>');
                    return;
                }

                plainLines.push('• ' + textWithoutBullet);
                currentUlItems.push(textWithoutBullet);
            });

            flushUl();

            return {
                plain: plainLines.join('\\n'),
                html: htmlParts.join('')
            };
        };

        const hideTopUndoButton = (batchId) => {
            const btn = document.querySelector('.top-undo-btn[data-batch-id="' + batchId + '"]');
            if (btn) btn.classList.add('hidden');
        };

        const showTopUndoButton = (batchId, seconds) => {
            const btn = document.querySelector('.top-undo-btn[data-batch-id="' + batchId + '"]');
            if (btn) {
                btn.textContent = seconds ? ('Undo (' + seconds + 's)') : 'Undo';
                btn.classList.remove('hidden');
            }
        };

        const hideUndoToast = () => {
            if (undoToast) {
                undoToast.classList.add('opacity-0', 'pointer-events-none');
            }
        };

        const undoDeletion = (batchId) => {
            const state = deleteUndoStates[batchId];
            if (!state) return;
            if (state.timer) clearTimeout(state.timer);
            if (state.interval) clearInterval(state.interval);
            
            const container = document.querySelector('[data-batch-findings-container-id="' + batchId + '"]');
            if (container && state.html) {
                container.innerHTML = state.html;
                reIndexFindings(batchId);
                container.querySelectorAll('.finding-item').forEach(el => {
                    addFindingEventListeners(el, batchId);
                });
            }
            
            delete deleteUndoStates[batchId];
            hideTopUndoButton(batchId);
            hideUndoToast();
            showNotification('Finding restored!');
        };

        const startDeleteUndoTimer = (batchId) => {
            let seconds = 15;
            showTopUndoButton(batchId, seconds);

            if (undoToast) {
                if (undoCountdownEl) undoCountdownEl.textContent = seconds + 's';
                undoToast.classList.remove('opacity-0', 'pointer-events-none');
                
                if (toastUndoBtn) {
                    toastUndoBtn.onclick = () => undoDeletion(batchId);
                }

                const interval = setInterval(() => {
                    seconds -= 1;
                    if (undoCountdownEl) undoCountdownEl.textContent = seconds + 's';
                    const currentTopBtn = document.querySelector('.top-undo-btn[data-batch-id="' + batchId + '"]');
                    if (currentTopBtn) currentTopBtn.textContent = 'Undo (' + seconds + 's)';
                    if (seconds <= 0) {
                        clearInterval(interval);
                    }
                }, 1000);

                const timer = setTimeout(() => {
                    clearInterval(interval);
                    hideUndoToast();
                    hideTopUndoButton(batchId);
                    delete deleteUndoStates[batchId];
                }, 15000);

                if (deleteUndoStates[batchId]) {
                    deleteUndoStates[batchId].timer = timer;
                    deleteUndoStates[batchId].interval = interval;
                    deleteUndoStates[batchId].seconds = seconds;
                }
            }
        };

        const handleDeleteFinding = (batchId, findingEl) => {
            const container = document.querySelector('[data-batch-findings-container-id="' + batchId + '"]');
            if (!container) return;

            if (deleteUndoStates[batchId]) {
                if (deleteUndoStates[batchId].timer) clearTimeout(deleteUndoStates[batchId].timer);
                if (deleteUndoStates[batchId].interval) clearInterval(deleteUndoStates[batchId].interval);
            }

            deleteUndoStates[batchId] = {
                html: container.innerHTML,
                timer: null,
                interval: null,
                seconds: 15
            };

            const idx = parseInt(findingEl.dataset.findingIndex, 10);
            if (selections[batchId]) {
                selections[batchId].delete(idx);
            }

            findingEl.remove();
            reIndexFindings(batchId);
            startDeleteUndoTimer(batchId);
        };

        const copyToClipboard = async (plainText, htmlText) => {
            const CLIPBOARD_STYLE = '<style>' +
'p, li, ul, ol, span, strong, em, b, u, div, font { font-family: Times New Roman, Times, serif !important; font-size: 12pt !important; } ' +
'p { margin: 0 !important; margin-top: 0 !important; margin-bottom: 0 !important; padding: 0 !important; line-height: normal !important; mso-para-margin: 0 !important; mso-line-height-rule: exactly; } ' +
'ul, ol { margin-top: 2pt !important; margin-bottom: 2pt !important; padding-left: 20pt !important; } ' +
'li { margin-top: 0 !important; margin-bottom: 1pt !important; line-height: normal !important; }' +
'</style>';
            const fullHtml = CLIPBOARD_STYLE + '\\n' + htmlText;

            // Strategy 1: Async Clipboard API with ClipboardItem
            if (navigator.clipboard && window.ClipboardItem) {
                try {
                    const htmlBlob = new Blob([fullHtml], { type: 'text/html' });
                    const textBlob = new Blob([plainText], { type: 'text/plain' });
                    const clipboardItem = new ClipboardItem({
                        'text/html': htmlBlob,
                        'text/plain': textBlob,
                    });
                    await navigator.clipboard.write([clipboardItem]);
                    return true;
                } catch (err) {
                    console.warn('ClipboardItem write failed, trying execCommand copy listener.', err);
                }
            }

            // Strategy 2: document.execCommand with custom copy event listener (Robust on file:/// and offline)
            try {
                let copyListenerSucceeded = false;
                const copyListener = (e) => {
                    e.preventDefault();
                    if (e.clipboardData) {
                        e.clipboardData.setData('text/html', fullHtml);
                        e.clipboardData.setData('text/plain', plainText);
                        copyListenerSucceeded = true;
                    }
                };
                document.addEventListener('copy', copyListener);
                const successful = document.execCommand('copy');
                document.removeEventListener('copy', copyListener);
                if (successful && copyListenerSucceeded) {
                    return true;
                }
            } catch (execErr) {
                console.warn('execCommand copy listener failed, trying writeText.', execErr);
            }

            // Strategy 3: navigator.clipboard.writeText
            if (navigator.clipboard && navigator.clipboard.writeText) {
                try {
                    await navigator.clipboard.writeText(plainText);
                    return true;
                } catch (fallbackErr) {
                    console.warn('writeText failed, falling back to temp container.', fallbackErr);
                }
            }

            // Strategy 4: Selectable container copy fallback
            try {
                const tempDiv = document.createElement('div');
                tempDiv.contentEditable = 'true';
                tempDiv.style.position = 'fixed';
                tempDiv.style.top = '0';
                tempDiv.style.left = '0';
                tempDiv.style.opacity = '0.01';
                tempDiv.style.pointerEvents = 'none';
                tempDiv.innerHTML = fullHtml;
                document.body.appendChild(tempDiv);
                
                const range = document.createRange();
                range.selectNodeContents(tempDiv);
                const sel = window.getSelection();
                if (sel) {
                    sel.removeAllRanges();
                    sel.addRange(range);
                }
                const successful = document.execCommand('copy');
                if (sel) sel.removeAllRanges();
                document.body.removeChild(tempDiv);
                return Boolean(successful);
            } catch (execErr) {
                console.error('Copy execution failed entirely.', execErr);
                return false;
            }
        };
        
        const isClinicalProfileFinding = (text) => {
            const clean = text.replace(/^BOLD::/i, '').replace(/\\[STYLE:[^\\]]*\\]/gi, '').replace(/^[*_\\s]+|[*_\\s]+$/g, '').trim();
            return /^clinical\\s*(profile|history):/i.test(clean);
        };

        const cleanClinicalProfileText = (text) => {
            let inner = text.replace(/^BOLD::/i, '').replace(/\\[STYLE:[^\\]]*\\]/gi, '').trim();
            inner = inner.replace(/^[*_\\s]+/, '');
            inner = inner.replace(/[*_\\s]+$/, '');
            inner = inner.replace(/\\.\\*+$/, '.');
            inner = inner.replace(/[*_\\s]+$/, '').trim();
            inner = inner.replace(/^Clinical\\s*(Profile|History)\\s*:?\\s*/i, 'Clinical Profile: ');
            inner = inner.replace(/^Clinical Profile:\\s*\\*+/i, 'Clinical Profile: ');
            inner = inner.replace(/[*_\\s]+$/, '').trim();
            inner = inner.replace(/^[*_\\s]+/, '').trim();
            return inner.trim();
        };

        const getCopyContent = (findingEl) => {
            const rawFinding = decodeURIComponent(findingEl.dataset.findingRaw || '');
            const tableEl = findingEl.querySelector('table');
            if (tableEl) {
                const plainText = tableEl.innerText || tableEl.textContent || rawFinding;
                const htmlText = tableEl.outerHTML.replace(/\\[STYLE:[^\\]]*\\]/gi, '');
                return { plainText: plainText.replace(/\\[STYLE:[^\\]]*\\]/gi, ''), htmlText };
            }

            const hasStyleBold = /\\[STYLE:[^\\]]*\\bbold\\b[^\\]]*\\]/i.test(rawFinding);
            const isBold = rawFinding.includes('BOLD::') || hasStyleBold;
            const cleanFinding = rawFinding.replace(/BOLD::/g, '').replace(/\\[STYLE:[^\\]]*\\]/gi, '').trim();
            const findingTextEl = findingEl.querySelector('.finding-text');
            const isTitle = (findingTextEl && findingTextEl.classList.contains('text-center') && findingTextEl.classList.contains('font-bold')) ||
                            cleanFinding.trim() === 'C.T.SCAN OF BRAIN (PLAIN)' || 
                            /^(?:MRI|CT|C\.?T\.?|USG|ULTRASOUND|X-?RAY|NCCT|CECT|HRCT|PET-?CT|DEXA)\b/i.test(cleanFinding);
            const isClinicalProfile = isClinicalProfileFinding(cleanFinding);
            const parts = cleanFinding.split('###');
            const isStructured = parts.length > 1;
            const cleanTitleCandidate = parts[0].replace(/[*_]/g, '').trim().toUpperCase();
            const startsWithImpression = cleanFinding.replace(/[*_]/g, '').trim().toUpperCase().startsWith('IMPRESSION:');
            const isImpression = (isStructured && cleanTitleCandidate === 'IMPRESSION:') || startsWithImpression;
            const isItalic = !isImpression && (isClinicalProfile || (!isStructured && cleanFinding.startsWith('*') && cleanFinding.endsWith('*')));

            const pStyle = "font-family: Times New Roman, serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal; mso-line-height-rule: exactly;";

            let plainText, htmlText;

            if (isTitle) {
                const titleUpper = cleanFinding.toUpperCase();
                plainText = titleUpper;
                htmlText = '<p style="text-align:center; font-family: Times New Roman, serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal; mso-line-height-rule: exactly;"><strong><u>' + escapeHtml(titleUpper) + '</u></strong></p>';
            } else if (isClinicalProfile) {
                plainText = cleanClinicalProfileText(cleanFinding);
                htmlText = '<p style="' + pStyle + '"><em>' + escapeHtml(plainText) + '</em></p>';
            } else if (isImpression) {
                let title = 'IMPRESSION:';
                let points = [];
                if (isStructured) {
                    title = parts[0].replace(/[*_]/g, '').trim();
                    points = parts.slice(1);
                } else {
                    const lines = cleanFinding.split(/\\r?\\n/).map(l => l.trim()).filter(Boolean);
                    if (lines.length > 1) {
                        title = lines[0].replace(/[*_]/g, '').trim();
                        points = lines.slice(1);
                    } else {
                        title = 'IMPRESSION:';
                        const body = cleanFinding.replace(/^[*_\\s]*IMPRESSION:\\s*/i, '').trim();
                        points = body ? [body] : [];
                    }
                }
                const imp = formatImpressionOutputClient(title, points);
                plainText = imp.plain;
                htmlText = imp.html;
            } else if (isStructured) {
                plainText = parts.join('\\n');
                const innerParts = parts.map(p => isBold ? ('<strong>' + escapeHtml(p) + '</strong>') : escapeHtml(p)).join('<br>');
                htmlText = '<p style="' + pStyle + '">' + innerParts + '</p>';
            } else {
                if (isItalic) {
                    plainText = cleanFinding.startsWith('*') && cleanFinding.endsWith('*') ? cleanFinding.slice(1, -1) : cleanFinding;
                    htmlText = '<p style="' + pStyle + '"><em>' + escapeHtml(plainText) + '</em></p>';
                } else {
                    const lines = cleanFinding.split('\\n').filter(Boolean);
                    if (lines.length > 1) {
                        plainText = cleanFinding;
                        const innerLines = lines.map(l => isBold ? ('<strong>' + escapeHtml(l) + '</strong>') : escapeHtml(l)).join('<br>');
                        htmlText = '<p style="' + pStyle + '">' + innerLines + '</p>';
                    } else {
                        plainText = cleanFinding;
                        htmlText = isBold ? ('<p style="' + pStyle + '"><strong>' + escapeHtml(cleanFinding) + '</strong></p>') : ('<p style="' + pStyle + '">' + escapeHtml(cleanFinding) + '</p>');
                    }
                }
            }
            return { plainText, htmlText };
        };
        
        const reIndexFindings = (batchId) => {
            const findings = document.querySelectorAll(\`.finding-item[data-batch-id="\${batchId}"]\`);
            findings.forEach((finding, index) => {
                finding.dataset.findingIndex = index.toString();
            });
        };

        const updateFindingSelection = (batchId, index, shouldSelect) => {
            if (!selections[batchId]) {
                selections[batchId] = new Set();
            }
            const findingEl = document.querySelector(\`.finding-item[data-batch-id="\${batchId}"][data-finding-index="\${index}"]\`);
            if (!findingEl) return;
            const checkboxEl = findingEl.querySelector('[role="checkbox"] > div');
            
            if (shouldSelect) {
                selections[batchId].add(index);
                findingEl.classList.add('selected');
                if (checkboxEl) {
                    checkboxEl.classList.add('bg-blue-600', 'border-blue-600');
                    checkboxEl.classList.remove('border-slate-400', 'bg-white');
                    checkboxEl.textContent = '✓';
                    checkboxEl.style.color = '#ffffff';
                    checkboxEl.style.fontSize = '11px';
                    checkboxEl.style.fontWeight = 'bold';
                    checkboxEl.style.display = 'flex';
                    checkboxEl.style.alignItems = 'center';
                    checkboxEl.style.justifyContent = 'center';
                }
            } else {
                selections[batchId].delete(index);
                findingEl.classList.remove('selected');
                if (checkboxEl) {
                    checkboxEl.classList.remove('bg-blue-600', 'border-blue-600');
                    checkboxEl.classList.add('border-slate-400', 'bg-white');
                    checkboxEl.textContent = '';
                }
            }
            updateSelectAllButtons(batchId);
        };

        const copyBatchSelection = async (batchId) => {
            const selection = selections[batchId];
            if (!selection || selection.size === 0) {
                showNotification('Selection cleared.');
                return;
            }

            const sortedIndices = Array.from(selection).sort((a, b) => a - b);
            
            let plainTexts = [];
            let htmlTexts = [];

            sortedIndices.forEach(i => {
                const findingEl = document.querySelector('.finding-item[data-batch-id="' + batchId + '"][data-finding-index="' + i + '"]');
                if (findingEl) {
                    const { plainText, htmlText } = getCopyContent(findingEl);
                    plainTexts.push(plainText);
                    htmlTexts.push(htmlText);
                }
            });
            
            const EMPTY_ROW_HTML = '<p style="font-family: Times New Roman, serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal;"><br></p>';
            const plainText = plainTexts.join('\\n\\n');
            const htmlText = htmlTexts.join(EMPTY_ROW_HTML);

            const success = await copyToClipboard(plainText, htmlText);
            const totalValid = document.querySelectorAll('.finding-item[data-batch-id="' + batchId + '"]').length;
            const isSubset = selection.size > 0 && selection.size < totalValid;
            const deselectedCount = totalValid - selection.size;
            const notificationText = success
                ? (isSubset
                    ? 'Copied ' + selection.size + ' finding' + (selection.size > 1 ? 's' : '') + ' (' + deselectedCount + ' deselected)!'
                    : 'Copied ' + selection.size + ' finding' + (selection.size > 1 ? 's' : '') + '!')
                : 'Copy failed!';
            showNotification(notificationText);
        };

        const handleSelectAll = async (batchId) => {
            const findings = document.querySelectorAll('.finding-item[data-batch-id="' + batchId + '"]');
            if (findings.length === 0) return;
            if (!multiSelectMode) {
                toggleMultiSelectMode(true);
            }
            if (!selections[batchId]) {
                selections[batchId] = new Set();
            }
            findings.forEach(el => {
                const idx = parseInt(el.dataset.findingIndex, 10);
                updateFindingSelection(batchId, idx, true);
            });
            updateSelectAllButtons(batchId);
            await copyBatchSelection(batchId);
            showNotification('Selected & copied all ' + findings.length + ' findings! Click any to deselect.');
        };

        const handleDeselectAll = (batchId) => {
            if (selections[batchId]) {
                selections[batchId].forEach(idx => {
                    updateFindingSelection(batchId, idx, false);
                });
                selections[batchId].clear();
            }
            updateSelectAllButtons(batchId);
            showNotification('All findings deselected.');
        };

        const updateSelectAllButtons = (batchId) => {
            const findings = document.querySelectorAll('.finding-item[data-batch-id="' + batchId + '"]');
            const selection = selections[batchId];
            const isAllSelected = selection && findings.length > 0 && selection.size === findings.length;
            
            document.querySelectorAll('.select-all-btn[data-batch-id="' + batchId + '"]').forEach(btn => {
                btn.textContent = isAllSelected ? 'Deselect All' : 'Select All';
            });
            const bannerBtn = document.getElementById('banner-select-all-btn');
            if (bannerBtn) {
                bannerBtn.textContent = isAllSelected ? 'Deselect All' : 'Select All';
            }
        };
        
        const toggleMultiSelectMode = (enabled) => {
            multiSelectMode = enabled;
            if (multiSelectToggle) {
                multiSelectToggle.checked = enabled;
            }
            if (enabled) {
                if (reorderBatchId || mergeBatchId) {
                    reorderBatchId = null;
                    mergeBatchId = null;
                    updateUIForModes();
                }
            } else {
                Object.keys(selections).forEach(batchId => {
                    if (selections[batchId]) {
                        selections[batchId].forEach(index => {
                            updateFindingSelection(batchId, index, false);
                        });
                        selections[batchId].clear();
                    }
                });
                showNotification('Selection cleared.');
            }
        };

        // --- EDITING LOGIC ---
        let currentEditing = null; // { batchId, index, originalHTML }
        
        const cancelAllEdits = () => {
            if (!currentEditing) return;
            const { batchId, index, originalHTML } = currentEditing;
            const findingEl = document.querySelector(\`.finding-item[data-batch-id="\${batchId}"][data-finding-index="\${index}"]\`);
            if (findingEl) {
                const tempDiv = document.createElement('div');
                tempDiv.innerHTML = originalHTML;
                while (findingEl.firstChild) { findingEl.removeChild(findingEl.firstChild); }
                while (tempDiv.firstChild) { findingEl.appendChild(tempDiv.firstChild); }
                addFindingEventListeners(findingEl, batchId);
            }
            currentEditing = null;
        };

        const startEditing = (findingEl, batchId, index) => {
            cancelAllEdits();

            const originalHTML = findingEl.innerHTML;
            currentEditing = { batchId, index, originalHTML: originalHTML };
            
            const { plainText } = getCopyContent(findingEl);

            findingEl.innerHTML = \`
                <div class="flex flex-col gap-2">
                    <textarea class="w-full p-2 border rounded-md font-semibold text-slate-700 focus:ring-2 focus:ring-blue-500 focus:outline-none" rows="3"></textarea>
                    <div class="flex justify-end gap-2">
                        <button class="edit-cancel text-sm font-semibold py-1 px-3 rounded-lg bg-slate-200 text-slate-700 hover:bg-slate-300">Cancel</button>
                        <button class="edit-save text-sm font-semibold py-1 px-3 rounded-lg bg-blue-600 text-white hover:bg-blue-700">Save</button>
                    </div>
                </div>
            \`;
            const textarea = findingEl.querySelector('textarea');
            textarea.value = plainText;
            textarea.rows = Math.max(3, plainText.split('\\n').length);
            textarea.focus();

            findingEl.querySelector('.edit-save').addEventListener('click', () => {
                const newText = findingEl.querySelector('textarea').value;
                const oldRawFinding = decodeURIComponent(findingEl.dataset.findingRaw || '');
                const isBold = oldRawFinding.startsWith('BOLD::');
                
                const newClean = newText.split('\\n').filter(Boolean).join('###');
                const newRawFinding = (isBold ? 'BOLD::' : '') + newClean;
                
                const tempDiv = document.createElement('div');
                tempDiv.innerHTML = originalHTML;
                while (findingEl.firstChild) { findingEl.removeChild(findingEl.firstChild); }
                while (tempDiv.firstChild) { findingEl.appendChild(tempDiv.firstChild); }

                findingEl.dataset.findingRaw = encodeURIComponent(newRawFinding);
                
                const newParts = newClean.split('###');
                const textEl = findingEl.querySelector('.finding-text');
                const isTitle = newClean.trim() === 'C.T.SCAN OF BRAIN (PLAIN)' || /^(?:MRI|CT|C\.?T\.?|USG|ULTRASOUND|X-?RAY|NCCT|CECT|HRCT|PET-?CT|DEXA)\b/i.test(newClean) || /^(?:C\.?T\.?\s*SCAN\s+OF|CT\s+SCAN\s+OF|MRI\s+OF|MRI\s+SCAN\s+OF|ULTRASOUND\s+OF|USG\s+OF|X-?RAY\s+OF)\s+[A-Z0-9\s\(\)\-\/\&]+$/i.test(newClean) || /VIEW\s*$/i.test(newClean);
                const isClinicalProfile = isClinicalProfileFinding(newClean);
                const isImpression = newParts.length > 1 && newParts[0].trim().toUpperCase() === 'IMPRESSION:';
                const isItalic = isClinicalProfile || (newParts.length === 1 && newClean.startsWith('*') && newClean.endsWith('*'));

                if (isTitle) {
                    textEl.className = 'finding-text text-slate-700 cursor-pointer text-center font-bold underline uppercase';
                    textEl.innerHTML = newClean.toUpperCase();
                } else if (isClinicalProfile) {
                    const profText = cleanClinicalProfileText(newClean);
                    textEl.className = 'finding-text text-slate-700 cursor-pointer italic';
                    textEl.innerHTML = profText;
                    findingEl.dataset.findingRaw = encodeURIComponent((isBold ? 'BOLD::' : '') + profText);
                } else if (isImpression) {
                    textEl.className = 'finding-text text-slate-700 cursor-pointer';
                    let listHtml = '';
                    let inUl = false;
                    newParts.slice(1).forEach(p => {
                        const cleanP = p.replace(/^BOLD::/i, '').trim();
                        const isPureCorr = /^(?:suggested\\s+)?clinical\\s+correlation(?:\\s*[\\/\\&,]\\s*review)?(?:\\s+as\\s+indicated)?\\.?$/i.test(cleanP.replace(/[.]+$/, '')) ||
                                           /^suggested\\s+(?:clinical\\s+correlation|review(?:\\s+as\\s+indicated)?)\\.?$/i.test(cleanP.replace(/[.]+$/, ''));
                        const isLeadIn = /^findings\\s+(?:are\\s+)?s\\/?o(?:\\s*:)?$/i.test(cleanP);
                        const cText = cleanP.replace(/^(?:•|&bull;|&#8226;|[-*]|\s)+/, '').trim();
                        if (isPureCorr || isLeadIn) {
                            if (inUl) { listHtml += '</ul>'; inUl = false; }
                            listHtml += \`<div class="font-bold">\${cText}</div>\`;
                        } else {
                            if (!inUl) { listHtml += '<ul class="list-disc pl-5 space-y-1 font-bold my-1">'; inUl = true; }
                            listHtml += \`<li class="leading-relaxed">\${cText}</li>\`;
                        }
                    });
                    if (inUl) { listHtml += '</ul>'; }
                    textEl.innerHTML = \`<strong class="underline uppercase">\${newParts[0]}</strong><div class="mt-1 space-y-1">\${listHtml}</div>\`;
                } else if (newParts.length > 1) {
                    textEl.className = 'finding-text text-slate-700 cursor-pointer';
                    textEl.innerHTML = \`<strong class="font-bold">\${newParts[0]}</strong>\${newParts.slice(1).map(p => \`<span class="block font-semibold">\${p}</span>\`).join('')}\`;
                } else {
                    textEl.className = \`finding-text text-slate-700 cursor-pointer \${isItalic ? 'italic' : isBold ? 'font-bold' : ''}\`;
                    textEl.innerHTML = isItalic ? newClean.slice(1, -1) : newClean;
                }
                
                addFindingEventListeners(findingEl, batchId);
                currentEditing = null;
            });

            findingEl.querySelector('.edit-cancel').addEventListener('click', () => {
                const tempDiv = document.createElement('div');
                tempDiv.innerHTML = originalHTML;
                while (findingEl.firstChild) { findingEl.removeChild(findingEl.firstChild); }
                while (tempDiv.firstChild) { findingEl.appendChild(tempDiv.firstChild); }
                addFindingEventListeners(findingEl, batchId);
                currentEditing = null;
            });
        };

        // --- REORDER/MERGE LOGIC ---
        const updateUIForModes = () => {
            document.querySelectorAll('[data-batch-findings-container-id]').forEach(container => {
                const batchId = container.dataset.batchFindingsContainerId;
                const reorderBtn = document.querySelector(\`.reorder-toggle-btn[data-batch-id="\${batchId}"]\`);
                const mergeBtn = document.querySelector(\`.merge-toggle-btn[data-batch-id="\${batchId}"]\`);

                if (batchId === reorderBatchId) {
                    container.classList.add('reorder-mode');
                    container.classList.remove('merge-mode');
                    if (reorderBtn) reorderBtn.textContent = 'Done';
                    if (mergeBtn) mergeBtn.textContent = 'Merge';
                } else if (batchId === mergeBatchId) {
                    container.classList.add('merge-mode');
                    container.classList.remove('reorder-mode');
                    if (mergeBtn) mergeBtn.textContent = 'Done';
                    if (reorderBtn) reorderBtn.textContent = 'Reorder';
                } else {
                    container.classList.remove('reorder-mode', 'merge-mode');
                    if (reorderBtn) reorderBtn.textContent = 'Reorder';
                    if (mergeBtn) mergeBtn.textContent = 'Merge';
                }
            });
        };
        
        const hideUndoButton = (batchId) => {
            const undoBtn = document.querySelector(\`.undo-merge-btn[data-batch-id="\${batchId}"]\`);
            if (undoBtn) undoBtn.classList.add('hidden');
            delete lastMerges[batchId];
        };

        const toggleReorderMode = (batchId) => {
            if (multiSelectMode) toggleMultiSelectMode(false);
            cancelAllEdits();
            hideUndoButton(batchId);
            mergeBatchId = null;
            reorderBatchId = reorderBatchId === batchId ? null : batchId;
            updateUIForModes();
        };

        const toggleMergeMode = (batchId) => {
            if (multiSelectMode) toggleMultiSelectMode(false);
            cancelAllEdits();
            hideUndoButton(batchId);
            reorderBatchId = null;
            mergeBatchId = mergeBatchId === batchId ? null : batchId;
            updateUIForModes();
        };

        const undoMerge = (batchId) => {
            const undoState = lastMerges[batchId];
            if (!undoState) return;
            const container = document.querySelector(\`[data-batch-findings-container-id="\${batchId}"]\`);
            if (!container) return;
            container.innerHTML = undoState.containerHTML;
            reIndexFindings(batchId);
            container.querySelectorAll('.finding-item').forEach(findingEl => {
                const id = findingEl.dataset.batchId;
                addFindingEventListeners(findingEl, id);
            });
            hideUndoButton(batchId);
        };

        // --- EVENT LISTENER ATTACHMENT ---
        const addFindingEventListeners = (findingEl, batchId) => {
            const selectionHandle = findingEl.querySelector('.selection-handle');
            const editBtn = findingEl.querySelector('.edit-btn');
            const deleteBtn = findingEl.querySelector('.delete-btn');
            
            // Entire finding item bar is clickable (matching React UI behavior)
            findingEl.addEventListener('click', async (e) => {
                if (e.target.closest('.edit-btn') || 
                    e.target.closest('.delete-btn') || 
                    e.target.closest('.selection-handle') || 
                    e.target.closest('.drag-handle-container') || 
                    e.target.closest('button') || 
                    e.target.closest('textarea') ||
                    e.target.closest('input')) {
                    return;
                }
                if (currentEditing || reorderBatchId || mergeBatchId) return;
                const currentIndex = parseInt(findingEl.dataset.findingIndex, 10);
                
                if (multiSelectMode) {
                    const selection = selections[batchId] || new Set();
                    const isSelected = selection.has(currentIndex);
                    updateFindingSelection(batchId, currentIndex, !isSelected);
                    await copyBatchSelection(batchId);
                    return;
                }

                const { plainText, htmlText } = getCopyContent(findingEl);
                const success = await copyToClipboard(plainText, htmlText);
                
                if (success) {
                    updateFindingSelection(batchId, currentIndex, true);
                    setTimeout(() => updateFindingSelection(batchId, currentIndex, false), 500);
                    showNotification('Copied!');
                } else {
                    showNotification('Copy failed!');
                }
            });

            if (selectionHandle) {
                selectionHandle.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (currentEditing || reorderBatchId || mergeBatchId) return;
                    if (!multiSelectMode) {
                        toggleMultiSelectMode(true);
                    }
                    const currentIndex = parseInt(findingEl.dataset.findingIndex, 10);
                    const selection = selections[batchId] || new Set();
                    const isSelected = selection.has(currentIndex);
                    updateFindingSelection(batchId, currentIndex, !isSelected);
                    copyBatchSelection(batchId);
                });
            }

            if (editBtn) {
                editBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (reorderBatchId || mergeBatchId) return;
                    const currentIndex = parseInt(findingEl.dataset.findingIndex, 10);
                    startEditing(findingEl, batchId, currentIndex);
                });
            }

            if (deleteBtn) {
                deleteBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (reorderBatchId || mergeBatchId) return;
                    handleDeleteFinding(batchId, findingEl);
                });
            }

            // Drag and Drop Listeners
            findingEl.addEventListener('dragstart', (e) => {
                if (reorderBatchId !== batchId && mergeBatchId !== batchId) {
                    e.preventDefault();
                    return;
                }
                const currentIndex = parseInt(findingEl.dataset.findingIndex, 10);
                dragStartInfo = { batchId, index: currentIndex, element: findingEl };
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', JSON.stringify({ batchId, index: currentIndex }));
                setTimeout(() => findingEl.classList.add('dragging'), 0);
            });

            findingEl.addEventListener('dragend', () => {
                findingEl.classList.remove('dragging');
                dragStartInfo = null;
            });

            findingEl.addEventListener('dragover', (e) => {
                e.preventDefault();
            });

            findingEl.addEventListener('dragenter', (e) => {
                e.preventDefault();
                const currentIndex = parseInt(findingEl.dataset.findingIndex, 10);
                if (mergeBatchId === batchId && dragStartInfo && dragStartInfo.index !== currentIndex) {
                    findingEl.classList.add('drag-over');
                }
            });

            findingEl.addEventListener('dragleave', () => {
                findingEl.classList.remove('drag-over');
            });

            findingEl.addEventListener('drop', (e) => {
                e.preventDefault();
                findingEl.classList.remove('drag-over');
                if (!dragStartInfo || dragStartInfo.batchId !== batchId) return;
                const sourceIndex = dragStartInfo.index;
                const targetIndex = parseInt(findingEl.dataset.findingIndex, 10);
                if (sourceIndex === targetIndex) return;

                // Reorder
                if (reorderBatchId === batchId) {
                    const container = findingEl.parentNode;
                    const sourceEl = dragStartInfo.element;
                    const targetEl = findingEl;
                    if (sourceIndex < targetIndex) {
                        container.insertBefore(sourceEl, targetEl.nextSibling);
                    } else {
                        container.insertBefore(sourceEl, targetEl);
                    }
                    reIndexFindings(batchId);
                }

                // Merge
                if (mergeBatchId === batchId) {
                    const container = findingEl.parentNode;
                    lastMerges[batchId] = { containerHTML: container.innerHTML };

                    const sourceEl = dragStartInfo.element;
                    const targetEl = findingEl;
                    const sourceData = getCopyContent(sourceEl);
                    const targetData = getCopyContent(targetEl);
                    
                    const mergedRaw = targetData.plainText + ' ' + sourceData.plainText;
                    targetEl.dataset.findingRaw = encodeURIComponent(mergedRaw);
                    const targetTextEl = targetEl.querySelector('.finding-text');
                    const sourceTextEl = sourceEl.querySelector('.finding-text');
                    if (targetTextEl && sourceTextEl) {
                        targetTextEl.innerHTML += ' ' + sourceTextEl.innerHTML;
                    }
                    
                    sourceEl.remove();
                    reIndexFindings(batchId);
                    const undoBtn = document.querySelector(\`.undo-merge-btn[data-batch-id="\${batchId}"]\`);
                    if (undoBtn) undoBtn.classList.remove('hidden');
                }
            });
        };

        // --- INITIALIZATION ---
        if (multiSelectToggle) {
            multiSelectToggle.addEventListener('change', () => toggleMultiSelectMode(multiSelectToggle.checked));
        }
        
        document.querySelectorAll('.finding-item').forEach(findingEl => {
            const batchId = findingEl.dataset.batchId;
            addFindingEventListeners(findingEl, batchId);
        });

        document.querySelectorAll('.copy-all-btn').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                const batchId = e.currentTarget.dataset.batchId;
                const findingElements = document.querySelectorAll('.finding-item[data-batch-id="' + batchId + '"]');
                
                if (findingElements.length === 0) return;

                let plainTexts = [];
                let htmlTexts = [];

                findingElements.forEach(el => {
                    const { plainText, htmlText } = getCopyContent(el);
                    plainTexts.push(plainText);
                    htmlTexts.push(htmlText);
                });

                const EMPTY_ROW_HTML = '<p style="font-family: Times New Roman, serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal;"><br></p>';
                const plainText = plainTexts.join('\\n\\n');
                const htmlText = htmlTexts.join(EMPTY_ROW_HTML);
                const success = await copyToClipboard(plainText, htmlText);

                if (success) {
                    showNotification('Copied all ' + findingElements.length + ' findings!');
                    e.currentTarget.textContent = 'Copied!';
                    setTimeout(() => { e.currentTarget.textContent = 'Copy All'; }, 2000);
                } else {
                    showNotification('Copy failed!');
                }
            });
        });

        document.querySelectorAll('.select-all-btn').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                const batchId = e.currentTarget.dataset.batchId;
                const findings = document.querySelectorAll('.finding-item[data-batch-id="' + batchId + '"]');
                const selection = selections[batchId];
                const isAllSelected = selection && findings.length > 0 && selection.size === findings.length;
                if (isAllSelected) {
                    handleDeselectAll(batchId);
                } else {
                    await handleSelectAll(batchId);
                }
            });
        });

        const bannerSelectAllBtn = document.getElementById('banner-select-all-btn');
        if (bannerSelectAllBtn) {
            bannerSelectAllBtn.addEventListener('click', async () => {
                const firstBatch = document.querySelector('.finding-item')?.dataset.batchId || 'single';
                const findings = document.querySelectorAll('.finding-item[data-batch-id="' + firstBatch + '"]');
                const selection = selections[firstBatch];
                const isAllSelected = selection && findings.length > 0 && selection.size === findings.length;
                if (isAllSelected) {
                    handleDeselectAll(firstBatch);
                } else {
                    await handleSelectAll(firstBatch);
                }
            });
        }

        document.querySelectorAll('.top-undo-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const batchId = e.currentTarget.dataset.batchId;
                undoDeletion(batchId);
            });
        });

        const copyAllTranscriptsBtn = document.getElementById('copy-all-transcripts');
        if (copyAllTranscriptsBtn) {
            copyAllTranscriptsBtn.addEventListener('click', async () => {
                const batches = Array.from(document.querySelectorAll('[data-batch-container-id]'));
                let plainText = '';
                let htmlParts = [];
                const EMPTY_ROW_HTML = '<p style="font-family: Times New Roman, serif; font-size: 12pt; margin: 0; margin-top: 0; margin-bottom: 0; padding: 0; line-height: normal;"><br></p>';

                batches.forEach(batchEl => {
                    const batchId = batchEl.dataset.batchContainerId;
                    const headingEl = batchEl.querySelector('h3');
                    const batchName = headingEl ? headingEl.textContent : 'Batch';
                    const findingElements = document.querySelectorAll('.finding-item[data-batch-id="' + batchId + '"]');
                    
                    if (findingElements.length > 0) {
                        let batchPlainText = [];
                        let batchHtmlTexts = [];

                        findingElements.forEach(el => {
                            const { plainText: findingPlainText, htmlText: findingHtmlText } = getCopyContent(el);
                            batchPlainText.push(findingPlainText);
                            batchHtmlTexts.push(findingHtmlText);
                        });

                        plainText += '[' + batchName + ']\\n' + batchPlainText.join('\\n\\n') + '\\n\\n';
                        htmlParts.push('<h3>' + escapeHtml(batchName) + '</h3>' + batchHtmlTexts.join(EMPTY_ROW_HTML));
                    }
                });

                if (plainText.length === 0) return;

                const fullHtml = htmlParts.join(EMPTY_ROW_HTML);
                const success = await copyToClipboard(plainText.trim(), fullHtml.trim());
                if (success) {
                    copyAllTranscriptsBtn.textContent = 'Copied!';
                    setTimeout(() => { copyAllTranscriptsBtn.textContent = 'Copy All Transcripts'; }, 2000);
                }
            });
        }

        document.querySelectorAll('.reorder-toggle-btn').forEach(btn => {
            btn.addEventListener('click', () => toggleReorderMode(btn.dataset.batchId));
        });
        document.querySelectorAll('.merge-toggle-btn').forEach(btn => {
            btn.addEventListener('click', () => toggleMergeMode(btn.dataset.batchId));
        });
        document.querySelectorAll('.undo-merge-btn').forEach(btn => {
            btn.addEventListener('click', () => undoMerge(btn.dataset.batchId));
        });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initReport);
    } else {
        initReport();
    }
})();
`;

const getHTMLTemplate = (title: string, content: string): string => `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${title}</title>
    <script src="https://cdn.tailwindcss.com"></script>
    <style>
      /* Standalone & Offline-Safe Stylesheet (Works 100% without internet or CDNs) */
      *, *::before, *::after {
        box-sizing: border-box;
        margin: 0;
        padding: 0;
      }

      body {
        background-color: #f1f5f9;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
        color: #1e293b;
        line-height: 1.5;
        -webkit-font-smoothing: antialiased;
        -moz-osx-font-smoothing: grayscale;
      }

      .max-w-3xl {
        max-width: 52rem;
        margin-left: auto;
        margin-right: auto;
        padding: 1.5rem 1rem;
      }
      @media (min-width: 640px) {
        .max-w-3xl {
          padding: 2.5rem 1.5rem;
        }
      }

      /* Header */
      header {
        text-align: center;
        margin-bottom: 2rem;
      }
      header h1, .text-4xl {
        font-size: 1.875rem;
        line-height: 2.25rem;
        font-weight: 700;
        color: #0f172a;
      }
      @media (min-width: 640px) {
        header h1, .text-4xl {
          font-size: 2.25rem;
          line-height: 2.5rem;
        }
      }
      header p, .text-slate-600 {
        color: #475569;
        font-size: 0.95rem;
        margin-top: 0.5rem;
      }

      /* Main Container Card */
      main {
        background-color: #ffffff;
        border-radius: 1rem;
        box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.06), 0 8px 10px -6px rgba(0, 0, 0, 0.04);
        border: 1px solid #e2e8f0;
        padding: 1.5rem;
      }
      @media (min-width: 640px) {
        main {
          padding: 2rem;
        }
      }

      /* Flex and Grid Utilities */
      .flex { display: flex; }
      .justify-between { justify-content: space-between; }
      .items-center { align-items: center; }
      .justify-end { justify-content: flex-end; }
      .flex-col { flex-direction: column; }
      .gap-1 { gap: 0.25rem; }
      .gap-2 { gap: 0.5rem; }
      .gap-4 { gap: 1rem; }
      .mb-4 { margin-bottom: 1rem; }
      .mb-6 { margin-bottom: 1.5rem; }
      .mb-8 { margin-bottom: 2rem; }
      .mt-0\.5, .mt-0_5 { margin-top: 0.125rem; }
      .mt-1 { margin-top: 0.25rem; }
      .mt-2 { margin-top: 0.5rem; }
      .mt-8 { margin-top: 2rem; }
      .text-center { text-align: center; }

      /* Typography */
      h2, .text-2xl {
        font-size: 1.35rem;
        font-weight: 700;
        color: #1e293b;
      }
      h3 {
        font-size: 1.1rem;
        font-weight: 600;
        color: #1e293b;
      }
      .text-xs { font-size: 0.75rem; }
      .text-sm { font-size: 0.875rem; }
      .text-slate-400 { color: #94a3b8; }
      .text-slate-500 { color: #64748b; }
      .text-slate-600 { color: #475569; }
      .text-slate-700 { color: #334155; }
      .text-slate-800 { color: #1e293b; }
      .font-medium { font-weight: 500; }
      .font-semibold { font-weight: 600; }
      .font-bold { font-weight: 700; }
      .underline { text-decoration: underline; }
      .uppercase { text-transform: uppercase; }
      .italic { font-style: italic; }

      /* Action Buttons */
      button {
        font-family: inherit;
        outline: none;
      }
      .undo-merge-btn {
        display: inline-flex;
        align-items: center;
        font-size: 0.8125rem;
        font-weight: 600;
        padding: 0.35rem 0.85rem;
        border-radius: 0.5rem;
        border: none;
        background-color: #facc15;
        color: #713f12;
        cursor: pointer;
        transition: background-color 0.2s;
      }
      .undo-merge-btn:hover {
        background-color: #eab308;
      }
      .merge-toggle-btn, .reorder-toggle-btn, .copy-all-btn, .select-all-btn, #copy-all-transcripts {
        display: inline-flex;
        align-items: center;
        font-size: 0.8125rem;
        font-weight: 600;
        padding: 0.35rem 0.85rem;
        border-radius: 0.5rem;
        border: none;
        background-color: #e2e8f0;
        color: #334155;
        cursor: pointer;
        transition: all 0.2s;
      }
      .select-all-btn {
        background-color: #dbeafe !important;
        color: #1e40af !important;
      }
      .select-all-btn:hover {
        background-color: #bfdbfe !important;
        color: #1e3a8a !important;
      }
      .merge-toggle-btn:hover, .reorder-toggle-btn:hover, .copy-all-btn:hover, #copy-all-transcripts:hover {
        background-color: #cbd5e1;
        color: #0f172a;
      }
      .hidden {
        display: none !important;
      }

      /* Findings List & Items */
      .space-y-3 > * + * {
        margin-top: 0.75rem;
      }
      .space-y-4 > * + * {
        margin-top: 1rem;
      }

      .finding-item {
        position: relative;
        padding: 0.85rem 2.75rem 0.85rem 2.75rem;
        background-color: #f8fafc;
        border-left: 4px solid #3b82f6;
        border-top: 1px solid #f1f5f9;
        border-right: 1px solid #f1f5f9;
        border-bottom: 1px solid #f1f5f9;
        border-radius: 0 0.6rem 0.6rem 0;
        transition: all 0.2s ease-in-out;
        cursor: pointer;
        user-select: text;
      }
      .finding-item:hover {
        background-color: #f1f5f9;
        border-left-color: #2563eb;
      }
      .finding-item.selected {
        background-color: #dbeafe !important;
        border-left-color: #2563eb !important;
        box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.08), 0 2px 4px -2px rgba(0, 0, 0, 0.06);
      }

      /* Selection Checkbox Handle */
      .finding-item .selection-handle {
        position: absolute;
        left: 0;
        top: 0;
        bottom: 0;
        width: 2.5rem;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
      }
      .finding-item .selection-handle div {
        width: 1.15rem;
        height: 1.15rem;
        border-radius: 9999px;
        border: 2px solid #94a3b8;
        background-color: #ffffff;
        transition: all 0.2s ease-in-out;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .finding-item:hover .selection-handle div {
        border-color: #3b82f6;
      }
      .finding-item.selected .selection-handle div,
      .selection-handle div.bg-blue-600 {
        background-color: #2563eb !important;
        border-color: #2563eb !important;
      }
      .finding-item.selected .selection-handle div::after,
      .selection-handle div.bg-blue-600::after {
        content: '✓';
        color: #ffffff;
        font-size: 10px;
        font-weight: 700;
        display: flex;
        align-items: center;
        justify-content: center;
      }

      /* Drag handle / Reorder & Merge */
      .finding-item .drag-handle-container {
        display: none;
        position: absolute;
        left: 0;
        top: 0;
        bottom: 0;
        width: 2.5rem;
        align-items: center;
        justify-content: center;
      }
      .reorder-mode .finding-item .selection-handle,
      .merge-mode .finding-item .selection-handle,
      .reorder-mode .finding-item .edit-btn-container,
      .merge-mode .finding-item .edit-btn-container {
        display: none !important;
      }
      .reorder-mode .finding-item .drag-handle-container,
      .merge-mode .finding-item .drag-handle-container {
        display: flex !important;
      }
      .reorder-handle, .merge-handle {
        display: none;
        width: 1.25rem;
        height: 1.25rem;
      }
      .reorder-mode .reorder-handle {
        display: block;
        color: #94a3b8;
      }
      .merge-mode .merge-handle {
        display: block;
        color: #64748b;
      }
      .reorder-mode .finding-item { cursor: grab; }
      .merge-mode .finding-item { cursor: copy; }
      .finding-item.dragging { opacity: 0.5; background: #e2e8f0; }
      .finding-item.drag-over { border: 2px dashed #22c55e !important; }

      /* Finding Text Content */
      .finding-text {
        font-size: 0.95rem;
        color: #334155;
        line-height: 1.6;
        word-break: break-word;
      }
      .finding-text ul {
        list-style-type: disc;
        margin-top: 0.35rem;
        padding-left: 1.25rem;
      }
      .finding-text li {
        margin-bottom: 0.25rem;
      }
      .finding-text span.block {
        display: block;
        margin-top: 0.2rem;
      }

      /* Edit Button Container */
      .edit-btn-container {
        position: absolute;
        right: 0.5rem;
        top: 50%;
        transform: translateY(-50%);
        display: flex;
        align-items: center;
        gap: 0.25rem;
        opacity: 0;
        transition: opacity 0.2s ease-in-out;
        background-color: #f1f5f9;
        padding: 0.25rem;
        border-radius: 0.375rem;
        box-shadow: 0 1px 2px rgba(0, 0, 0, 0.05);
      }
      .finding-item:hover .edit-btn-container {
        opacity: 1;
      }
      .edit-btn {
        background: none;
        border: none;
        padding: 0.25rem;
        color: #64748b;
        border-radius: 9999px;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        transition: all 0.15s;
      }
      .edit-btn:hover {
        color: #2563eb;
        background-color: #e2e8f0;
      }
      .edit-btn svg {
        width: 1.25rem;
        height: 1.25rem;
      }

      /* Textarea & Editing */
      textarea {
        width: 100%;
        padding: 0.5rem 0.75rem;
        border: 1px solid #cbd5e1;
        border-radius: 0.5rem;
        font-family: inherit;
        font-size: 0.95rem;
        font-weight: 600;
        color: #334155;
        line-height: 1.5;
        resize: vertical;
        outline: none;
        transition: border-color 0.2s, box-shadow 0.2s;
      }
      textarea:focus {
        border-color: #2563eb;
        box-shadow: 0 0 0 2px rgba(37, 99, 235, 0.2);
      }
      .edit-cancel {
        font-size: 0.8125rem;
        font-weight: 600;
        padding: 0.35rem 0.85rem;
        border-radius: 0.5rem;
        border: none;
        background-color: #e2e8f0;
        color: #334155;
        cursor: pointer;
      }
      .edit-cancel:hover {
        background-color: #cbd5e1;
      }
      .edit-save {
        font-size: 0.8125rem;
        font-weight: 600;
        padding: 0.35rem 0.85rem;
        border-radius: 0.5rem;
        border: none;
        background-color: #2563eb;
        color: #ffffff;
        cursor: pointer;
      }
      .edit-save:hover {
        background-color: #1d4ed8;
      }

      /* Notification Toast */
      #notification {
        position: fixed;
        bottom: 1.25rem;
        right: 1.25rem;
        background-color: #0f172a;
        color: #ffffff;
        font-size: 0.875rem;
        font-weight: 600;
        padding: 0.65rem 1.15rem;
        border-radius: 0.5rem;
        box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.2);
        z-index: 9999;
        transition: all 0.3s ease-in-out;
        pointer-events: none;
      }
      .opacity-0 {
        opacity: 0;
        transform: translateY(0.5rem);
      }

      /* Multi-select bottom floating banner */
      #multi-select-banner {
        position: fixed;
        bottom: 1.25rem;
        left: 50%;
        transform: translateX(-50%);
        z-index: 9000;
        background-color: #1e293b;
        color: #ffffff;
        border-radius: 9999px;
        box-shadow: 0 10px 25px rgba(0, 0, 0, 0.3);
        display: flex;
        align-items: center;
        gap: 1rem;
        padding: 0.5rem 1.25rem;
        transition: all 0.3s ease-in-out;
      }
      .sr-only {
        position: absolute;
        width: 1px;
        height: 1px;
        padding: 0;
        margin: -1px;
        overflow: hidden;
        clip: rect(0, 0, 0, 0);
        white-space: nowrap;
        border-width: 0;
      }
      .relative { position: relative; }
      .toggle-track {
        width: 3rem;
        height: 1.5rem;
        background-color: #475569;
        border-radius: 9999px;
        transition: background-color 0.2s;
        cursor: pointer;
      }
      .toggle-thumb {
        position: absolute;
        left: 0.25rem;
        top: 0.25rem;
        background-color: #ffffff;
        width: 1rem;
        height: 1rem;
        border-radius: 9999px;
        transition: transform 0.2s;
        cursor: pointer;
      }
      #multi-select-toggle:checked ~ .toggle-track {
        background-color: #2563eb !important;
      }
      #multi-select-toggle:checked ~ .toggle-thumb {
        transform: translateX(1.5rem) !important;
      }

      /* Batch cards */
      .border {
        border: 1px solid #e2e8f0;
      }
      .rounded-lg {
        border-radius: 0.75rem;
      }
      .p-4 {
        padding: 1rem;
      }
      .bg-slate-100 {
        background-color: #f8fafc;
      }
      .bg-white {
        background-color: #ffffff;
      }

      /* Tables */
      table {
        width: 100%;
        border-collapse: collapse;
        margin: 1rem 0;
        font-size: 0.875rem;
      }
      th, td {
        border: 1px solid #cbd5e1;
        padding: 0.5rem 0.75rem;
        text-align: left;
        vertical-align: top;
      }
      th {
        background-color: #f1f5f9;
        font-weight: 700;
        color: #0f172a;
      }
      tr:nth-child(even) td {
        background-color: #f8fafc;
      }

      /* Footer */
      footer {
        text-align: center;
        margin-top: 2rem;
        font-size: 0.875rem;
        color: #64748b;
      }
    </style>
</head>
<body class="bg-slate-100 font-sans">
    <div class="max-w-3xl mx-auto p-4 sm:p-8">
        <header class="text-center mb-8">
            <h1 class="text-4xl font-bold text-slate-800">${title}</h1>
            <p class="text-slate-600 mt-2">This is a standalone report. AI and audio features are not available.</p>
        </header>
        <main class="bg-white rounded-2xl shadow-xl p-4 sm:p-8 pb-32 sm:pb-36">
            ${content}
        </main>
        <footer class="text-center mt-8 text-sm text-slate-500">
          <p>Generated from ☯️RADDOC's Dictation app</p>
        </footer>
    </div>
    
    <div id="notification" class="fixed bottom-4 right-4 bg-slate-800 text-white text-sm font-bold py-2 px-4 rounded-lg shadow-lg z-50 transition-all duration-300 ease-in-out opacity-0" role="alert"></div>

    <!-- 15-Second Retrieval Undo Toast -->
    <div id="undo-toast" class="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 bg-slate-900 text-white text-sm font-medium py-2 px-4 rounded-full shadow-2xl flex items-center gap-3 border border-slate-700 transition-all duration-300 ease-in-out opacity-0 pointer-events-none">
        <span>Finding deleted.</span>
        <button id="toast-undo-btn" class="bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold px-3 py-1 rounded-full text-xs shadow transition-colors flex items-center gap-1 cursor-pointer">
            Undo (<span id="undo-countdown">15s</span>)
        </button>
    </div>

    <div id="multi-select-banner" class="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 bg-slate-800 text-white rounded-full shadow-lg flex items-center gap-3 px-5 py-2 transition-all duration-300 ease-in-out">
        <p class="text-sm font-semibold">Multi-select Mode</p>
        <button id="banner-select-all-btn" class="text-xs font-bold py-1 px-3 rounded-full bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer">Select All</button>
        <label for="multi-select-toggle" class="flex items-center cursor-pointer select-none">
            <span class="mr-2 text-sm font-medium text-slate-300">OFF</span>
            <div class="relative">
                <input 
                    type="checkbox" 
                    id="multi-select-toggle" 
                    class="sr-only peer"
                />
                <div class="toggle-track w-12 h-6 bg-slate-600 rounded-full peer-checked:bg-blue-600 transition-colors cursor-pointer"></div>
                <div class="toggle-thumb absolute left-1 top-1 bg-white w-4 h-4 rounded-full transition-transform peer-checked:translate-x-6 cursor-pointer"></div>
            </div>
            <span class="ml-2 text-sm font-medium">ON</span>
        </label>
    </div>

    <script type="text/javascript">
      ${getEmbeddedScript()}
    </script>
</body>
</html>
`;

const isHtmlGreetingLine = (text: string): boolean =>
    /^thanks\s+for\s+(?:your\s+)?(?:kind\s+)?refer/i.test(stripLiteralStyleTags(text).replace(/^BOLD::/i, '').trim());

const isHtmlPatientSeparator = (text: string): boolean => {
    const clean = stripLiteralStyleTags(text).replace(/^BOLD::/i, '').trim();
    return /^-{2,}\s*PATIENT\b/i.test(clean) || /^PATIENT\s+\d+\s*(?:REPORT\b|:)/i.test(clean);
};

const isHtmlPatientHeaderRowOrTable = (raw: string): boolean => {
    const clean = stripLiteralStyleTags(raw).replace(/^BOLD::/i, '').trim();
    if (!clean) return false;
    let joined = '';
    if (clean.includes('<table')) {
        joined = clean.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
    } else if (clean.includes('|')) {
        const rows = clean.split('###').map(r => r.trim()).filter(Boolean).map(r => parseTableRow(r));
        if (rows.length === 0 || rows.length > 5) return false;
        joined = rows.flat().join(' ').toUpperCase();
    } else {
        return false;
    }
    if (!joined) return false;
    if (/\bCONTD\b/.test(joined)) return true;
    let hits = 0;
    if (/\bNAME\b|\bPATIENT(?:\s*NAME)?\b/.test(joined)) hits++;
    if (/\bAGE\b|\bSEX\b|\bGENDER\b/.test(joined)) hits++;
    if (/\bDATE\b/.test(joined)) hits++;
    if (/\bREF\.?\s*BY\b|\bREFERRED\s*BY\b|\bREF\.?\b/.test(joined)) hits++;
    if (/\bID[\s\-]*NO\.?\b|\bUHID\b|\bMRN\b/.test(joined)) hits++;
    return hits >= 2;
};

const renderFindingsList = (findings: string[], batchId: string): string => {
    const dedupedFindings: string[] = [];
    let seenGreeting = false;
    let seenHeaderTable = false;
    for (const f of (findings || [])) {
        if (!f || !f.trim()) continue;
        if (isHtmlPatientSeparator(f)) {
            seenGreeting = false;
            seenHeaderTable = false;
            dedupedFindings.push(f);
            continue;
        }
        if (isHtmlGreetingLine(f)) {
            if (seenGreeting) continue;
            seenGreeting = true;
            dedupedFindings.push(f);
            continue;
        }
        if (isHtmlPatientHeaderRowOrTable(f)) {
            if (seenHeaderTable) continue;
            seenHeaderTable = true;
            dedupedFindings.push(f);
            continue;
        }
        dedupedFindings.push(f);
    }

    const validFindings = dedupedFindings;
    if (!validFindings || validFindings.length === 0) {
        return '<p class="text-slate-500">No findings were transcribed.</p>';
    }
    return `
        <div class="space-y-3" data-batch-findings-container-id="${batchId}">
            ${validFindings.map((finding, index) => {
                const stInfo = stripStyleTags(finding);
                const isBold = stInfo.text.includes('BOLD::') || stInfo.bold;
                const cleanFinding = stInfo.text.replace(/BOLD::/g, '').trim();
                const isTitle = isReportTitle(cleanFinding, index, validFindings) || isAnatomicalSubheading(cleanFinding);

                const parts = cleanFinding.split('###');
                const isStructured = parts.length > 1;
                const title = parts[0];
                const points = parts.slice(1);
                
                const isClinicalProfile = /^clinical\s*(profile|history):/i.test(cleanFinding.replace(/^[*_\s]+/, ''));
                const cleanTitleCandidate = title.replace(/[*_]/g, '').trim().toUpperCase();
                const startsWithImpression = cleanFinding.replace(/[*_]/g, '').trim().toUpperCase().startsWith('IMPRESSION:');
                const isImpression = (isStructured && cleanTitleCandidate === 'IMPRESSION:') || startsWithImpression;
                const isItalic = !isImpression && (isClinicalProfile ? stInfo.italic !== false : (!isStructured && cleanFinding.startsWith('*') && cleanFinding.endsWith('*')));
                const textToDisplay = isClinicalProfile 
                    ? cleanClinicalProfileText(cleanFinding) 
                    : isTitle
                    ? cleanFinding.toUpperCase()
                    : isItalic 
                    ? cleanFinding.slice(1, -1) 
                    : title;
                const isTable = cleanFinding.includes('<table') || isTableRowFinding(cleanFinding) || parts.every(p => p.includes('|'));
                
                let findingContent;
                let textContainerClasses = '';

                if (isTable) {
                    if (cleanFinding.includes('<table')) {
                        findingContent = cleanFinding;
                    } else {
                        findingContent = parseMarkdownTable(parts) || cleanFinding;
                    }
                } else if (isTitle) {
                    findingContent = cleanFinding.toUpperCase();
                    textContainerClasses = 'text-center font-bold underline uppercase';
                } else if (isClinicalProfile) {
                    findingContent = cleanClinicalProfileText(cleanFinding);
                    textContainerClasses = `${isItalic ? 'italic ' : ''}${isBold ? 'font-bold ' : ''}${stInfo.underline ? 'underline' : ''}`.trim();
                } else if (isImpression) {
                    let listHtml = '';
                    let inUl = false;
                    points.forEach(p => {
                        const cleanP = stripLiteralStyleTags(p).replace(/^BOLD::/i, '').trim();
                        const isPureCorr = /^(?:suggested\s+)?clinical\s+correlation(?:\s*[\/\&,]\s*review)?(?:\s+as\s+indicated)?\.?$/i.test(cleanP.replace(/[.]+$/, '')) ||
                                           /^suggested\s+(?:clinical\s+correlation|review(?:\s+as\s+indicated)?)\.?$/i.test(cleanP.replace(/[.]+$/, ''));
                        const isLeadIn = /^findings\s+(?:are\s+)?s\/?o(?:\s*:)?$/i.test(cleanP);
                        const cText = cleanP.replace(/^(?:•|&bull;|&#8226;|[-*]|\s)+/, '').trim();
                        if (isPureCorr || isLeadIn) {
                            if (inUl) { listHtml += '</ul>'; inUl = false; }
                            listHtml += `<div class="font-bold">${cText}</div>`;
                        } else {
                            if (!inUl) { listHtml += '<ul class="list-disc pl-5 space-y-1 font-bold my-1">'; inUl = true; }
                            listHtml += `<li class="leading-relaxed">${cText}</li>`;
                        }
                    });
                    if (inUl) { listHtml += '</ul>'; }
                    findingContent = `
                        <strong class="underline uppercase">${title}</strong>
                        <div class="mt-1 space-y-1">
                            ${listHtml}
                        </div>
                    `;
                } else if (isStructured) {
                    findingContent = `<strong class="font-bold">${title}</strong>${points.map(p => `<span class="block font-semibold">${p}</span>`).join('')}`;
                } else {
                    findingContent = textToDisplay;
                    textContainerClasses = `${isItalic ? 'italic ' : ''}${isBold ? 'font-bold ' : ''}${stInfo.underline ? 'underline' : ''}`.trim();
                }

                return `
                <div
                    class="finding-item relative group p-3 pl-10 border-l-4 rounded-r-lg transition-all duration-200 bg-slate-50 border-blue-500"
                    data-batch-id="${batchId}"
                    data-finding-index="${index}"
                    data-finding-raw="${encodeURIComponent(cleanFinding ? (isBold ? `BOLD::${cleanFinding}` : cleanFinding) : finding)}"
                    draggable="true"
                >
                    <div
                        class="selection-handle absolute left-0 top-0 bottom-0 w-8 flex items-center justify-center cursor-pointer"
                        role="checkbox"
                        aria-label="Toggle selection for this finding"
                    >
                        <div class="w-4 h-4 rounded-full border-2 transition-colors border-slate-400 bg-white group-hover:border-blue-500"></div>
                    </div>

                    <div class="drag-handle-container absolute left-0 top-0 bottom-0 w-8 hidden items-center justify-center" aria-hidden="true">
                        <svg class="reorder-handle w-5 h-5 text-slate-400" viewBox="0 0 24 24" fill="currentColor">
                            <circle cx="10" cy="6" r="1.5" /><circle cx="14" cy="6" r="1.5" /><circle cx="10" cy="12" r="1.5" /><circle cx="14" cy="12" r="1.5" /><circle cx="10" cy="18" r="1.5" /><circle cx="14" cy="18" r="1.5" />
                        </svg>
                        <svg class="merge-handle w-5 h-5 text-slate-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <path d="M8 6h10a2 2 0 0 1 2 2v10" /><path d="M4 18V8a2 2 0 0 1 2-2h2" /><polyline points="12 18 8 14 12 10" />
                        </svg>
                    </div>

                    <div class="finding-text text-slate-700 cursor-pointer ${textContainerClasses}">${findingContent}</div>
                    <div class="edit-btn-container absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity bg-slate-100 p-1 rounded-md shadow-sm">
                        <button class="edit-btn p-1 text-slate-600 hover:text-blue-600 rounded-full hover:bg-slate-200 transition-colors" aria-label="Edit text" title="Edit row">
                            <svg xmlns="http://www.w3.org/2000/svg" class="w-5 h-5" viewBox="0 0 20 20" fill="currentColor"><path d="M17.414 2.586a2 2 0 00-2.828 0L7 10.172V13h2.828l7.586-7.586a2 2 0 000-2.828z" /><path fill-rule="evenodd" d="M2 6a2 2 0 012-2h4a1 1 0 010 2H4v10h10v-4a1 1 0 112 0v4a2 2 0 01-2 2H4a2 2 0 01-2-2V6z" clip-rule="evenodd" /></svg>
                        </button>
                    </div>
                </div>
            `}).join('')}
        </div>
    `;
};

export const generateSingleDictationHTML = (
    findings: string[],
    timestamp?: number | Date,
    styleProfile?: DocxStyleProfile
): string => {
    if (styleProfile) {
        const bodyHtml = findingsToRichHtml(findings, styleProfile);
        const fontFamily = styleProfile.defaultFont || 'Times New Roman';
        const fontSizePt = styleProfile.defaultSizePt || 12;
        const m = styleProfile.marginsPt || { top: 54, right: 54, bottom: 54, left: 54 };
        const safeFont = fontFamily.replace(/['"]/g, '');
        return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Radiology Report</title>
  <style>
    * { box-sizing: border-box; }
    @page { size: auto; margin: ${m.top}pt ${m.right}pt ${m.bottom}pt ${m.left}pt; }
    body {
      font-family: '${safeFont}', serif;
      font-size: ${fontSizePt}pt;
      line-height: 1.25;
      color: #${styleProfile.roleColors.bodyColor || '000000'};
      background: #f1f5f9;
      margin: 0;
      padding: 24px 16px;
    }
    .report-sheet {
      max-width: 850px;
      margin: 0 auto;
      background: #ffffff;
      padding: ${m.top}pt ${m.right}pt ${m.bottom}pt ${m.left}pt;
      border: 1px solid #cbd5e1;
      box-shadow: 0 2px 10px rgba(15, 23, 42, 0.08);
    }
    .docx-template-header { margin-bottom: 10px; padding-bottom: 6px; border-bottom: 1px solid #cbd5e1; }
    .docx-template-footer { margin-top: 16px; padding-top: 6px; border-top: 1px solid #cbd5e1; }
    .docx-header-table table { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
    table { width: 100%; border-collapse: collapse; }
    p { margin: 0; padding: 0; }
    @media print {
      body { background: #ffffff; padding: 0; }
      .report-sheet { border: none; box-shadow: none; max-width: none; padding: 0; }
    }
  </style>
</head>
<body>
  <div class="report-sheet">
    ${bodyHtml}
  </div>
</body>
</html>`;
    }

    const formattedDate = timestamp 
        ? new Date(timestamp).toLocaleString(undefined, { 
            weekday: 'short', 
            year: 'numeric', 
            month: 'short', 
            day: 'numeric', 
            hour: '2-digit', 
            minute: '2-digit', 
            second: '2-digit' 
          })
        : null;

    const content = `
        <div class="flex justify-between items-center mb-4">
            <div>
                <h2 class="text-2xl font-bold text-slate-800">Corrected Findings</h2>
                ${formattedDate ? `<p class="text-xs text-slate-500 font-medium mt-0.5">Dictated: ${formattedDate}</p>` : ''}
            </div>
            ${findings.length > 0 ? `
            <div class="flex items-center gap-2">
                <button class="top-undo-btn hidden text-sm font-semibold py-1 px-3 rounded-lg bg-amber-400 text-amber-950 hover:bg-amber-500 transition-colors cursor-pointer" data-batch-id="single">Undo</button>
                <button class="undo-merge-btn hidden text-sm font-semibold py-1 px-3 rounded-lg bg-yellow-400 text-yellow-900 hover:bg-yellow-500 transition-colors" data-batch-id="single">Undo Merge</button>
                <button class="merge-toggle-btn text-sm font-semibold py-1 px-3 rounded-lg transition-colors bg-slate-200 text-slate-700 hover:bg-slate-300" data-batch-id="single">Merge</button>
                <button class="reorder-toggle-btn text-sm font-semibold py-1 px-3 rounded-lg transition-colors bg-slate-200 text-slate-700 hover:bg-slate-300" data-batch-id="single">Reorder</button>
                <button class="select-all-btn text-sm font-semibold py-1 px-3 rounded-lg transition-colors bg-blue-100 text-blue-800 hover:bg-blue-200 cursor-pointer" data-batch-id="single">Select All</button>
                <button class="copy-all-btn text-sm font-semibold py-1 px-3 rounded-lg transition-colors bg-slate-200 text-slate-700 hover:bg-slate-300" data-batch-id="single">Copy All</button>
            </div>
            ` : ''}
        </div>
        
        <p class="text-slate-600 mb-6">Click any finding to copy it. Use the buttons above for advanced editing, or use Multi-select Mode at the bottom to copy multiple findings.</p>

        ${renderFindingsList(findings, 'single')}
    `;
    return getHTMLTemplate('Radiology Dictation Report', content);
};

export const generateBatchDictationHTML = (batches: ReportBatch[], timestamp?: number | Date): string => {
    const processedBatches = batches.filter(b => b.findings && b.findings.length > 0);
    const formattedDate = timestamp 
        ? new Date(timestamp).toLocaleString(undefined, { 
            weekday: 'short', 
            year: 'numeric', 
            month: 'short', 
            day: 'numeric', 
            hour: '2-digit', 
            minute: '2-digit', 
            second: '2-digit' 
          })
        : null;

    const content = `
        <div class="flex justify-between items-center mb-4">
            <div>
                <h2 class="text-2xl font-bold text-slate-800">Processed Transcripts</h2>
                ${formattedDate ? `<p class="text-xs text-slate-500 font-medium mt-0.5">Batch Processed: ${formattedDate}</p>` : ''}
            </div>
            ${processedBatches.length > 0 ? `
            <button
                id="copy-all-transcripts"
                class="text-sm font-semibold py-1 px-3 rounded-lg transition-colors bg-slate-200 text-slate-700 hover:bg-slate-300"
            >
                Copy All Transcripts
            </button>
            ` : ''}
        </div>

        <div class="space-y-4">
        ${batches.map(batch => batch.findings ? `
            <div class="border rounded-lg" data-batch-container-id="${batch.id}">
                <div class="p-4 bg-slate-100">
                    <h3 class="font-semibold">${batch.name}</h3>
                </div>
                <div class="p-4 bg-white">
                    <div class="flex justify-end items-center mb-4 gap-2">
                         <button class="top-undo-btn hidden text-sm font-semibold py-1 px-3 rounded-lg bg-amber-400 text-amber-950 hover:bg-amber-500 transition-colors cursor-pointer" data-batch-id="${batch.id}">Undo</button>
                         <button class="undo-merge-btn hidden text-sm font-semibold py-1 px-3 rounded-lg bg-yellow-400 text-yellow-900 hover:bg-yellow-500 transition-colors" data-batch-id="${batch.id}">Undo Merge</button>
                         <button class="merge-toggle-btn text-sm font-semibold py-1 px-3 rounded-lg transition-colors bg-slate-200 text-slate-700 hover:bg-slate-300" data-batch-id="${batch.id}">Merge</button>
                         <button class="reorder-toggle-btn text-sm font-semibold py-1 px-3 rounded-lg transition-colors bg-slate-200 text-slate-700 hover:bg-slate-300" data-batch-id="${batch.id}">Reorder</button>
                         <button class="select-all-btn text-sm font-semibold py-1 px-3 rounded-lg transition-colors bg-blue-100 text-blue-800 hover:bg-blue-200 cursor-pointer" data-batch-id="${batch.id}">Select All</button>
                         <button class="copy-all-btn text-sm font-semibold py-1 px-3 rounded-lg transition-colors bg-slate-200 text-slate-700 hover:bg-slate-300" data-batch-id="${batch.id}">Copy All</button>
                    </div>
                    ${renderFindingsList(batch.findings, batch.id)}
                </div>
            </div>
        ` : '').join('')}
        </div>
    `;
    return getHTMLTemplate('Batch Dictation Report', content);
};
