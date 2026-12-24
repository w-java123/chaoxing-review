(function () {
  'use strict';

  const core = globalThis.CxrReviewCore;
  if (!core || isInIframe) return;

  function cxrHideLegacyExportUi() {
    try {
      if (document.getElementById('cxr-hide-legacy-export-ui')) return;
      const style = document.createElement('style');
      style.id = 'cxr-hide-legacy-export-ui';
      style.textContent = '.xxt-own-ui { display: none !important; }';
      (document.head || document.documentElement).appendChild(style);
    } catch (_) {}
  }

  cxrHideLegacyExportUi();

  const CXR_LIBRARY_KEY = 'cxr_review_library_v1';
  const CXR_DOCK_POSITION_KEY = 'cxr_review_dock_position_v1';
  const CXR_REVIEW_TAB_HASH = '#cxr-review-library';
  const cxrImageDataUrlCache = new Map();
  let reviewApp = null;

  function cxrReviewTabTarget() {
    try {
      const hash = String(location.hash || '');
      if (hash === CXR_REVIEW_TAB_HASH) return { standalone: true, examId: '' };
      if (!hash.startsWith(`${CXR_REVIEW_TAB_HASH}?`)) return null;
      const params = new URLSearchParams(hash.slice(CXR_REVIEW_TAB_HASH.length + 1));
      return { standalone: true, examId: String(params.get('exam') || '').trim() };
    } catch (_) {
      return null;
    }
  }

  function cxrReviewTabUrl(examId) {
    const url = new URL('/', location.href);
    const id = String(examId || '').trim();
    url.hash = id ? `${CXR_REVIEW_TAB_HASH}?exam=${encodeURIComponent(id)}` : CXR_REVIEW_TAB_HASH;
    return url.href;
  }

  function cxrOpenReviewTab(examId) {
    try {
      return !!window.open(cxrReviewTabUrl(examId), '_blank');
    } catch (_) {
      return false;
    }
  }

  function cxrCloseReviewTab() {
    try { window.close(); } catch (_) {}
    try {
      if (!window.closed) location.replace(location.pathname + location.search);
    } catch (_) {}
  }

  function cxrPrepareStandaloneReviewDocument() {
    try { document.title = '复习库'; } catch (_) {}
    const root = document.documentElement;
    if (root) {
      root.style.setProperty('background', '#f3f6fb', 'important');
      root.style.setProperty('overflow', 'hidden', 'important');
    }
    if (document.body) document.body.style.setProperty('display', 'none', 'important');
  }

  function cxrReadStorageRaw(key) {
    try {
      if (typeof GM_getValue === 'function') {
        const value = GM_getValue(key, '');
        if (!value || typeof value.then !== 'function') {
          if (value) return value;
        }
      }
    } catch (_) {}
    try { return localStorage.getItem(key) || ''; } catch (_) { return ''; }
  }

  function cxrWriteStorageRaw(key, serialized) {
    const value = typeof serialized === 'string' ? serialized : JSON.stringify(serialized);
    let gmWritten = false;
    let gmError = null;
    try {
      if (typeof GM_setValue === 'function') {
        const result = GM_setValue(key, value);
        if (!result || typeof result.then !== 'function') gmWritten = true;
        else gmError = new Error('脚本管理器使用了异步存储接口');
      }
    } catch (error) {
      gmError = error;
    }
    if (!gmWritten) {
      try {
        localStorage.setItem(key, value);
        gmWritten = true;
      } catch (error) {
        throw new Error((gmError && gmError.message) || (error && error.message) || '本地存储空间不足');
      }
    }
    return true;
  }

  function cxrReadLibraryRaw() {
    return cxrReadStorageRaw(CXR_LIBRARY_KEY);
  }

  function cxrWriteLibraryRaw(serialized) {
    return cxrWriteStorageRaw(CXR_LIBRARY_KEY, serialized);
  }

  function cxrFindTitle(extracted) {
    let title = String((extracted && extracted.title) || '').replace(/\s+/g, ' ').trim();
    if (!title) {
      const titleEl = document.querySelector('.mark_title, .newTestTitle, .TestTitle_name, .exam-title, .test-title');
      if (titleEl) {
        try { title = decodeFontCipherText((titleEl.textContent || '').trim(), titleEl); }
        catch (_) { title = (titleEl.textContent || '').trim(); }
      }
    }
    if (!title) {
      title = String(document.title || '').replace(/\s+/g, ' ').trim()
        .replace(/\s*[-_—|]\s*学习通.*$/i, '')
        .replace(/^考试预览\s*[-_—|]?\s*/, '');
    }
    return title.replace(/\s+/g, ' ').trim().substring(0, 160) || '未命名考试';
  }

  function cxrSourceInfo(hasQuestionIframe) {
    const context = (hasQuestionIframe && (window.__xxt_iframe_context || window.__xxt_last_iframe_context)) || {};
    let href = String(context.href || location.href);
    try {
      const url = new URL(href, location.href);
      url.hash = '';
      href = url.href;
    } catch (_) {}
    return { sourceUrl: href, sourceKey: href };
  }

  function cxrExtractionLabel(sourceMode, sourceUrl, nativePaper) {
    const href = String(sourceUrl || '');
    const isWork = !!(nativePaper && nativePaper.kind === 'work')
      || sourceMode === 'native-work'
      || sourceMode === 'native-work-api'
      || /\/work\/(?:dowork|view)(?:[/?#]|$)/i.test(href)
      || /[?&](?:workId|workid|workRelationId)=/i.test(href);
    const viaApi = sourceMode === 'native' || sourceMode === 'native-work-api';
    return `${viaApi ? '接口读取' : '页面读取'}（${isWork ? '作业' : '考试'}）`;
  }

  function cxrDeclaredOfficialAnswer(rawQuestion) {
    if (!rawQuestion) return false;
    if (rawQuestion.correctAnswerSource === 'full-score' || rawQuestion.correctAnswerSource === 'my-answer-editable') {
      return false;
    }
    return hasRichContent(rawQuestion.correctAnswerContent)
      || !!String(rawQuestion.correctAnswer || '').trim();
  }

  function cxrBytesToDataUrl(bytes, mime) {
    const normalizedMime = String(mime || 'image/png').split(';')[0].trim().toLowerCase() || 'image/png';
    return `data:${normalizedMime};base64,${bytesToBase64(bytes)}`;
  }

  function cxrHeaderMime(headers) {
    const match = String(headers || '').match(/content-type\s*:\s*([^\r\n]+)/i);
    return match ? match[1].trim() : '';
  }

  async function cxrLoadImageDataUrl(url) {
    if (!url) return '';
    if (/^data:image\//i.test(url)) return url;
    if (cxrImageDataUrlCache.has(url)) return cxrImageDataUrlCache.get(url);
    const pending = (async () => {
      try {
        const asset = await fetchImageAsset(url);
        if (asset && asset.data) {
          const mime = asset.type === 'jpg' ? 'image/jpeg' : `image/${asset.type}`;
          return cxrBytesToDataUrl(asset.data, mime);
        }
      } catch (_) {}

      if (typeof GM_xmlhttpRequest !== 'function') return '';
      return await new Promise(resolve => {
        let settled = false;
        const finish = value => {
          if (settled) return;
          settled = true;
          resolve(value || '');
        };
        try {
          GM_xmlhttpRequest({
            method: 'GET',
            url,
            responseType: 'blob',
            timeout: 12000,
            onload: async response => {
              try {
                const body = response && response.response;
                if (!body) return finish('');
                const mime = (body.type || cxrHeaderMime(response.responseHeaders) || 'image/png').split(';')[0].trim();
                if (typeof body.arrayBuffer === 'function') {
                  const buffer = await body.arrayBuffer();
                  return finish(cxrBytesToDataUrl(new Uint8Array(buffer), mime));
                }
                if (body instanceof ArrayBuffer || (typeof ArrayBuffer !== 'undefined' && body.byteLength != null)) {
                  return finish(cxrBytesToDataUrl(new Uint8Array(body), mime));
                }
                finish('');
              } catch (_) { finish(''); }
            },
            onerror: () => finish(''),
            ontimeout: () => finish(''),
            onabort: () => finish('')
          });
        } catch (_) { finish(''); }
      });
    })();
    cxrImageDataUrlCache.set(url, pending);
    return pending;
  }

  async function cxrInlineContent(content, stats, baseUrl) {
    const parts = core.model.normalizeContent(content);
    const output = [];
    for (const part of parts) {
      if (part.type !== 'image') {
        output.push(part);
        continue;
      }
      let dataUrl = part.dataUrl || '';
      if (!dataUrl) {
        let resolved = part.url || '';
        if (resolved && !/^data:image\//i.test(resolved)) {
          try { resolved = new URL(resolved, baseUrl || location.href).href; } catch (_) {}
        }
        dataUrl = await cxrLoadImageDataUrl(resolved);
      }
      if (!dataUrl) stats.failed += 1;
      output.push({
        ...part,
        url: part.url || '',
        ...(dataUrl ? { dataUrl } : {})
      });
    }
    return output;
  }

  async function cxrBuildReviewPayload(extracted, hasQuestionIframe, extractionSource = 'page') {
    const sourceInfo = cxrSourceInfo(hasQuestionIframe);
    const baseUrl = sourceInfo.sourceUrl || location.href;
    const sourceMode = extractionSource === 'native'
      || extractionSource === 'native-work'
      || extractionSource === 'native-work-api'
      ? extractionSource : 'page';
    const nativePaper = sourceMode !== 'page' && extracted && extracted.nativePaper
      ? extracted.nativePaper : null;
    const stats = { failed: 0 };
    const questions = [];
    const results = (extracted && extracted.results) || {};
    const typeOrder = [];
    const rawOrder = Array.isArray(extracted.typeOrder) ? extracted.typeOrder : [];
    for (const type of [...rawOrder, ...Object.keys(results)]) {
      if (type && !typeOrder.includes(type) && Array.isArray(results[type]) && results[type].length) {
        typeOrder.push(type);
      }
    }
    let officialCount = 0;
    for (const type of typeOrder) {
      for (const rawQuestion of results[type] || []) {
        const declaredOfficial = cxrDeclaredOfficialAnswer(rawQuestion);
        const clone = { ...rawQuestion };
        if (!declaredOfficial) {
          clone.correctAnswer = '';
          clone.correctAnswerContent = [];
          clone.answer = '';
          clone.rightAnswer = '';
          clone.correct = '';
        }
        const normalized = normalizeBankQuestion(clone);
        if (!normalized) continue;
        const stemContent = await cxrInlineContent(normalized.stemContent || rawQuestion.stemContent || rawQuestion.stem, stats, baseUrl);
        const options = [];
        for (const option of normalized.options || []) {
          options.push({
            letter: option.letter,
            text: option.text,
            content: await cxrInlineContent(option.content || option.text, stats, baseUrl)
          });
        }
        let answerContent = [];
        if (declaredOfficial) {
          answerContent = await cxrInlineContent(normalized.correctAnswerContent || normalized.correctAnswer || '', stats, baseUrl);
        }
        const answerText = declaredOfficial ? String(normalized.correctAnswer || '').trim() : '';
        const hasOfficialAnswer = declaredOfficial && (!!answerText || hasRichContent(answerContent));
        if (hasOfficialAnswer) officialCount += 1;
        const stem = String(normalized.stem || rawQuestion.stem || '').trim();
        if (!stem && !hasRichContent(stemContent)) continue;
        questions.push({
          type,
          stem,
          stemContent,
          options,
          hasOfficialAnswer,
          correctAnswer: hasOfficialAnswer ? answerText : '',
          correctAnswerContent: hasOfficialAnswer ? answerContent : [],
          explanation: normalized.explanation || rawQuestion.explanation || rawQuestion.analysis || ''
        });
      }
    }
    if (!questions.length) throw new Error('没有识别到可保存的题目，请确认题目已经显示在页面上');
    let answerNote = `${officialCount} 道题带官方答案，${questions.length - officialCount} 道题只保存题目`;
    const sourceLabel = cxrExtractionLabel(sourceMode, sourceInfo.sourceUrl, nativePaper);
    if (nativePaper) {
      const expanded = nativePaper.expandedSubQuestions > 0
        ? `${sourceLabel} ${nativePaper.paperCount} 题（含 ${nativePaper.expandedSubQuestions} 道复合小题，拆分为 ${questions.length} 道可作答题目）`
        : `${sourceLabel}共 ${questions.length} 题`;
      const missingCount = questions.length - officialCount;
      answerNote = `${expanded}，${officialCount} 道带官方答案`
        + (missingCount > 0 ? `，${missingCount} 道只保存题目` : '');
    } else if (sourceMode === 'page') {
      answerNote = `${sourceLabel}：${answerNote}`;
    }
    return {
      title: cxrFindTitle(extracted),
      sourceUrl: sourceInfo.sourceUrl,
      sourceKey: sourceInfo.sourceKey,
      typeOrder: typeOrder.filter(type => questions.some(question => question.type === type)),
      questions,
      imageFailed: stats.failed,
      extractionSource: sourceMode,
      nativePaper,
      answerNote
    };
  }

  function cxrSleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  async function cxrWaitForIframeQuestions(timeout = 12000) {
    const startedAt = Date.now();
    const previousSignature = window.__xxt_ignore_iframe_signature || '';
    const previousMessageAt = window.__xxt_last_iframe_message_at || 0;
    let nextRequestAt = 0;
    while (Date.now() - startedAt < timeout) {
      const now = Date.now();
      const iframeData = window.__xxt_iframe_data;
      const signature = iframeDataSignature(iframeData);
      const isFreshMessage = (window.__xxt_last_iframe_message_at || 0) > previousMessageAt;
      if (iframeData && hasQuestions(iframeData) && signature && (isFreshMessage || signature !== previousSignature)) {
        return extract({ preferIframe: true, iframeOnly: true });
      }
      if (now >= nextRequestAt) {
        requestIframeExtraction();
        nextRequestAt = now + 900;
      }
      await cxrSleep(180);
    }
    return emptyExtractResult();
  }

  async function cxrExtractExamForReview() {
    try { await prepareFontCipherDecoder(document); } catch (_) {}
    const hasQuestionIframe = pageHasQuestionIframe();
    let extracted = emptyExtractResult();
    let extractionSource = 'page';
    try {
      const nativePaper = await CxrExamNative.collectReviewPaper(document);
      if (nativePaper && hasQuestions(nativePaper)) {
        extracted = nativePaper;
        extractionSource = 'native';
      }
    } catch (_) {}
    if (!hasQuestions(extracted) && typeof CxrExamNative.collectReviewWork === 'function') {
      try {
        const nativeWork = await CxrExamNative.collectReviewWork(document);
        if (nativeWork && hasQuestions(nativeWork)) {
          extracted = nativeWork;
          extractionSource = nativeWork.extractionSource || 'native-work';
        }
      } catch (_) {}
    }
    const navigationPending = Date.now() - (window.__xxt_navigation_started_at || 0) < 6000;
    if (!hasQuestions(extracted)) {
      extracted = (navigationPending && hasQuestionIframe)
        ? emptyExtractResult()
        : extractFromRoot(document);
    }
    if (!hasQuestions(extracted)) {
      if (!hasQuestionIframe) {
        await cxrSleep(800);
        if (!pageHasQuestionIframe()) {
          throw new Error('当前页面没有识别到题目，请打开显示题目内容的考试或作业页面后重试');
        }
      }
      window.__xxt_iframe_data = null;
      window.__xxt_iframe_context = null;
      window.__xxt_navigation_started_at = Date.now();
      requestIframeExtraction();
      extracted = await cxrWaitForIframeQuestions(12000);
    }
    if (!hasQuestions(extracted)) {
      throw new Error('题目仍在加载或尚未显示，请等页面显示完整后重试');
    }
    return cxrBuildReviewPayload(extracted, hasQuestionIframe, extractionSource);
  }

  function cxrInitReviewLibrary() {
    if (reviewApp) return;
    const reviewTarget = cxrReviewTabTarget();
    const standalone = !!reviewTarget;
    if (standalone) cxrPrepareStandaloneReviewDocument();
    const settings = {
      storageRead: cxrReadLibraryRaw,
      storageWrite: cxrWriteLibraryRaw,
      extractExam: cxrExtractExamForReview,
      dockStorageRead: () => cxrReadStorageRaw(CXR_DOCK_POSITION_KEY),
      dockStorageWrite: serialized => cxrWriteStorageRaw(CXR_DOCK_POSITION_KEY, serialized)
    };
    if (standalone) {
      settings.standalone = true;
      settings.closeLibraryTab = cxrCloseReviewTab;
    } else {
      settings.openLibraryTab = cxrOpenReviewTab;
    }
    reviewApp = core.createReviewApp(settings);
    if (standalone) {
      if (reviewTarget.examId) reviewApp.openExam(reviewTarget.examId);
      else reviewApp.openLibrary();
    }
  }

  withDocumentBody(cxrInitReviewLibrary);
})();
