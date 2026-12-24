  // 考试作答页 / 自测区原生整卷读取。
  // 移植自 suyu-ops/chaoxing-question-exporter v2.2.3（GPL-3.0）的
  // fetchExamPaperResult 及其解析函数，仅保留复习库需要的只读取卷能力。
  const CxrExamNative = (() => {
    'use strict';

    const PAPER_FETCH_CONCURRENCY = 6;
    const UNSURE = QUESTION_BANK_UNSURE;

    const TYPE_RULES = [
      { test: /配比选择|配比题|配伍|连线|匹配题|matching/i, type: UNSURE },
      { test: /排序题|排序|ordering/i, type: UNSURE },
      { test: /程序设计|编程题|编程|程序题|programming|coding/i, type: UNSURE },
      { test: /完形填空|完型填空|选词填空|cloze/i, type: UNSURE },
      { test: /文件上传|上传题|语音题|听力|阅读理解|reading\s*comprehension|资料题|写作题|口语题|共用选项题/i, type: UNSURE },
      { test: /多项选择|多选|不定项|multiple[\s_-]*choice|checkbox/i, type: '多选' },
      { test: /判断|正误|是非|true[\s_/或-]*(?:or[\s_-]*)?false|judg(e|ment)/i, type: '判断' },
      { test: /填空|fill[\s_-]*(?:in[\s_-]*)?(?:the[\s_-]*)?blank/i, type: '填空' },
      { test: /简答|问答|论述|名词解释|案例分析|计算题|essay|subjective/i, type: '简答' },
      { test: /单项选择|单选|选择|single[\s_-]*choice|radio/i, type: '单选' }
    ];

    function detectTypeFromText(value) {
      const source = String(value || '');
      if (!source.trim()) return null;
      for (const rule of TYPE_RULES) {
        if (rule.test.test(source)) return rule.type;
      }
      return null;
    }

    function detectTypeFromLabelText(value) {
      return detectTypeFromText(value);
    }

    function resolveExtractType(value) {
      return detectTypeFromLabelText(value) || UNSURE;
    }

    function readExamAnsweringParams(root) {
      if (!root || !root.querySelector) return null;
      const read = id => {
        const el = root.querySelector('#' + id);
        if (!el) return '';
        return String(el.value || el.getAttribute('value') || '').trim();
      };
      const courseId = read('courseId');
      const classId = read('classId');
      const testPaperId = read('testPaperId');
      const testUserRelationId = read('testUserRelationId');
      const enc = read('enc');
      if (!courseId || !classId || !testPaperId || !testUserRelationId || !enc) return null;
      return {
        courseId, classId, testPaperId, testUserRelationId, enc,
        encRemainTime: read('encRemainTime'),
        encLastUpdateTime: read('encLastUpdateTime'),
        cpi: read('cpi'),
        openc: read('openc'),
        examsystem: read('examsystem') || '0',
        qbanksystem: read('qbanksystem') || '0',
        qbankbackurl: read('qbankbackurl'),
        selftest: read('selftestMode') === '1'
      };
    }

    function resolveExamApiBase(root) {
      let href = '';
      try {
        href = (root && root.ownerDocument && root.ownerDocument.location && root.ownerDocument.location.href) || '';
      } catch (_) { href = ''; }
      if (!href) { try { href = location.href; } catch (_) { href = ''; } }
      const matched = String(href).match(/^(https?:\/\/[^/?#]+)(\/.*?)\/exam\/test\/reVersionTestStartNew/i);
      if (matched) return matched[1] + matched[2];
      try { return location.origin + '/exam-ans'; } catch (_) { return ''; }
    }

    function buildExamPreviewUrl(base, params) {
      const query = new URLSearchParams({
        courseId: params.courseId,
        classId: params.classId,
        start: '0',
        cpi: params.cpi,
        examRelationId: params.testPaperId,
        examRelationAnswerId: params.testUserRelationId,
        newMooc: 'true',
        openc: params.openc,
        monitorStatus: '-1',
        monitorOp: '-1',
        remainTimeParam: params.encRemainTime,
        relationAnswerLastUpdateTime: params.encLastUpdateTime,
        enc: params.enc
      });
      return base + '/mooc2/exam/preview?' + query.toString();
    }

    function buildExamQuestionUrl(base, params, start) {
      const query = new URLSearchParams({
        keyboardDisplayRequiresUserAction: '1',
        answeredView: '1',
        getTheNextQuestion: '1',
        start: String(start),
        courseId: params.courseId,
        classId: params.classId,
        tId: params.testPaperId,
        id: params.testUserRelationId,
        p: '1',
        remainTimeParam: params.encRemainTime,
        relationAnswerLastUpdateTime: params.encLastUpdateTime,
        enc: params.enc,
        monitorStatus: '-1',
        monitorOp: '-1',
        examsystem: params.examsystem,
        qbanksystem: params.qbanksystem,
        qbankbackurl: params.qbankbackurl,
        cpi: params.cpi,
        openc: params.openc,
        newMooc: 'true',
        webSnapshotMonitor: '0'
      });
      return base + '/exam/test/reVersionTestStartNew?' + query.toString();
    }

    function fetchExamHtml(url, timeoutMs = 12000) {
      return new Promise(resolve => {
        let settled = false;
        let timer = 0;
        const activeTimeout = Math.max(1000, Number(timeoutMs) || 12000);
        const done = value => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          resolve(String(value || ''));
        };
        const viaGm = () => {
          if (settled) return;
          if (typeof GM_xmlhttpRequest !== 'function') { done(''); return; }
          try {
            GM_xmlhttpRequest({
              method: 'GET',
              url,
              timeout: activeTimeout,
              onload: response => done(Number(response.status) === 200 ? response.responseText : ''),
              onerror: () => done(''),
              ontimeout: () => done(''),
              onabort: () => done('')
            });
          } catch (_) { done(''); }
        };
        try {
          const controller = typeof AbortController === 'function' ? new AbortController() : null;
          if (controller) timer = setTimeout(() => { try { controller.abort(); } catch (_) {} }, activeTimeout);
          fetch(url, { credentials: 'include', signal: controller ? controller.signal : undefined })
            .then(response => (response && response.ok ? response.text() : ''))
            .then(text => {
              if (timer) { clearTimeout(timer); timer = 0; }
              if (text) done(text);
              else viaGm();
            })
            .catch(() => {
              if (timer) { clearTimeout(timer); timer = 0; }
              viaGm();
            });
        } catch (_) { viaGm(); }
      });
    }

    function parseExamHtmlDocument(html) {
      try { return new DOMParser().parseFromString(String(html || ''), 'text/html'); }
      catch (_) { return null; }
    }

    async function poolRun(items, limit, worker) {
      const out = new Array(items.length);
      let cursor = 0;
      const size = Math.max(1, Math.min(limit, items.length));
      const runners = [];
      for (let i = 0; i < size; i++) {
        runners.push((async () => {
          while (cursor < items.length) {
            const index = cursor++;
            try { out[index] = await worker(items[index], index); }
            catch (_) { out[index] = null; }
          }
        })());
      }
      await Promise.all(runners);
      return out;
    }

    function examQuestionIdOf(qEl) {
      if (!qEl || !qEl.getAttribute) return '';
      const attr = String(qEl.getAttribute('data') || qEl.getAttribute('data-question-id') || '').trim();
      if (/^\d+$/.test(attr)) return attr;
      const input = qEl.querySelector('input[name="questionId"]');
      const value = input ? String(input.value || input.getAttribute('value') || '').trim() : '';
      return /^\d+$/.test(value) ? value : '';
    }

    function extractOptionFromAnswerBg(bg, index) {
      const numOption = bg.querySelector('.num_option, .num_option_dx');
      const answerP = bg.querySelector('.answer_p');
      if (numOption && answerP) {
        const rawLetter = (numOption.textContent || '').trim()
          || (numOption.getAttribute('data') || '').trim()
          || String.fromCharCode(65 + index);
        const match = rawLetter.match(/^([A-H])(?:[.、．)）])?$/i);
        const letter = match ? match[1].toUpperCase() : String.fromCharCode(65 + index);
        const content = extractRichContent(answerP);
        const text = richTextOnly(content);
        if (text || hasRichContent(content)) return { letter, text, content };
      }
      return null;
    }

    function extractOptionFromBeforeAfterLi(li, index) {
      if (!li) return null;
      const numOption = li.querySelector('.num_option');
      const after = li.querySelector('.fl.after, .after');
      if (!numOption || !after) return null;
      const rawLetter = (numOption.textContent || '').trim()
        || (numOption.getAttribute('data') || '').trim()
        || String.fromCharCode(65 + index);
      const match = rawLetter.match(/^([A-H])(?:[.、．)）])?$/i);
      const letter = match ? match[1].toUpperCase() : String.fromCharCode(65 + index);
      const content = extractRichContent(after);
      const text = richTextOnly(content);
      if (!text && !hasRichContent(content)) return null;
      return { letter, text, content };
    }

    function isMatchingQuestion(qLi) {
      if (!qLi || !qLi.querySelector) return false;
      if (qLi.querySelector('.B_stem .order_answer, .order_answer')) return true;
      return !!qLi.querySelector('dl.mark_sort p.B_daan, p.B_daan');
    }

    function extractChoiceOptions(qDiv) {
      if (isMatchingQuestion(qDiv)) return [];
      const options = [];
      const seenNodes = new Set();
      const byLetter = new Map();
      const sources = [
        ['.Zy_ulTop > li.before-after', 'beforeAfter'],
        ['.Zy_ulTop.qtDetail > li', 'legacy'],
        ['.Zy_ulTop > li', 'legacy'],
        ['.mark_letter > li', 'legacy'],
        ['.answerBg', 'answerBg'],
        ['.answer_bg', 'practice']
      ];
      sources.forEach(([selector, kind]) => {
        qDiv.querySelectorAll(selector).forEach(node => {
          if (seenNodes.has(node)) return;
          seenNodes.add(node);
          const parsed = kind === 'answerBg'
            ? extractOptionFromAnswerBg(node, options.length)
            : kind === 'beforeAfter'
              ? extractOptionFromBeforeAfterLi(node, options.length)
              : kind === 'legacy'
                ? extractOptionFromLegacyLi(node, options.length)
                : extractPracticeOption(node, options.length);
          if (!parsed || !/^[A-H]$/i.test(parsed.letter || '')) return;
          parsed.letter = parsed.letter.toUpperCase();
          const previous = byLetter.get(parsed.letter);
          if (!previous) {
            byLetter.set(parsed.letter, parsed);
            options.push(parsed);
          } else if (!hasRichContent(previous.content) && hasRichContent(parsed.content)) {
            const position = options.indexOf(previous);
            if (position >= 0) options[position] = parsed;
            byLetter.set(parsed.letter, parsed);
          }
        });
      });
      return options.sort((a, b) => a.letter.localeCompare(b.letter));
    }

    function stripReadingSubPrefix(content) {
      const parts = (content || []).map(part => part.type === 'text' ? { ...part } : part);
      for (const part of parts) {
        if (part.type !== 'text' || !part.text.trim()) continue;
        part.text = part.text.replace(/^\s*[（(]\s*\d{1,3}\s*[)）]\s*/, '');
        break;
      }
      return stripQuestionPrefix(normalizeRichContent(parts));
    }

    function extractExamQuestionStemContent(qEl) {
      const nameEl = qEl.querySelector('.mark_name')
        || qEl.querySelector('.Zy_TItle')
        || qEl.querySelector('.qtContent');
      if (!nameEl) return [];
      const cloned = nameEl.cloneNode(true);
      cloned.querySelectorAll('.qnoRow, .colorShallow, .newZy_TItle, i.fl, .num_option').forEach(node => node.remove());
      return stripQuestionPrefix(extractRichContent(cloned));
    }

    function examQuestionNumberOf(qEl, index) {
      const qno = qEl.querySelector('.qnoText, .qno, .q_num, .questionNum');
      const nameEl = qEl.querySelector('.mark_name');
      const text = String((qno && qno.textContent) || (nameEl && nameEl.textContent) || '');
      const dotted = text.match(/(\d{1,4})\s*[.、．)）]/);
      if (dotted) return Number(dotted[1]);
      const leading = text.match(/^\s*(\d{1,4})/);
      return leading ? Number(leading[1]) : index + 1;
    }

    function applyExamEyeAnswer(q, qEl) {
      if (!q || !qEl) return false;
      const eye = qEl.querySelector('.eye_over');
      if (!eye) return false;
      const textOf = el => String((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
      const mine = textOf(eye.querySelector('.myanswer'));
      const right = textOf(eye.querySelector('.yoursanswer'));
      if (mine) {
        q.myAnswer = mine;
      } else {
        const saved = Array.from(qEl.querySelectorAll('input[name]')).find(input =>
          /^answer\d+$/.test(String(input.getAttribute('name') || '').trim()));
        const value = saved ? String(saved.value || saved.getAttribute('value') || '').trim() : '';
        if (value) q.myAnswer = value;
      }
      if (right) {
        q.correctAnswer = right;
        q.correctAnswerContent = [{ type: 'text', text: right }];
      }
      const analysisEl = Array.from(eye.querySelectorAll('.status3'))
        .find(el => !(el.closest && el.closest('.selfTestMarTop16')));
      const analysis = textOf(analysisEl);
      if (analysis) q.explanation = analysis;
      const difficulty = textOf(eye.querySelector('.selfTestMarTop16 .status3'));
      if (difficulty) q.difficulty = difficulty;
      const scoreInput = qEl.querySelector('#questionScore, input[name="questionScore"]');
      if (scoreInput) {
        const maxScore = toScoreNumber(scoreInput.value || scoreInput.getAttribute('value'));
        if (maxScore !== null) q.maxScore = maxScore;
      }
      return true;
    }

    function examCompositeSubItems(qEl) {
      if (!qEl || !qEl.querySelectorAll) return [];
      return Array.from(qEl.querySelectorAll('.reading_answer'))
        .filter(el => !(el.parentElement && el.parentElement.closest('.reading_answer')));
    }

    function examSubOptions(subItem) {
      const rows = [];
      const seen = new Set();
      subItem.querySelectorAll('.stem_answer .hoverDiv, .stem_answer .answerBg, .stem_answer > .clearfix')
        .forEach(node => { if (!seen.has(node)) { seen.add(node); rows.push(node); } });
      const options = [];
      rows.forEach(node => {
        const parsed = extractOptionFromAnswerBg(node, options.length);
        if (!parsed || !/^[A-H]$/i.test(parsed.letter || '')) return;
        parsed.letter = parsed.letter.toUpperCase();
        if (options.some(o => o.letter === parsed.letter)) return;
        options.push(parsed);
      });
      return options.sort((a, b) => a.letter.localeCompare(b.letter));
    }

    function examSubStemContent(subItem) {
      const titEl = subItem && subItem.querySelector('.reader_answer_tit');
      if (!titEl) return [];
      return stripReadingSubPrefix(extractRichContent(titEl));
    }

    function buildExamCompositeQuestion(qEl, index, typeText) {
      const subItems = examCompositeSubItems(qEl);
      if (!subItems.length) return null;
      const subQuestions = [];
      subItems.forEach(subItem => {
        const stemContent = examSubStemContent(subItem);
        if (!hasRichContent(stemContent)) return;
        const typeLabel = subItem.querySelector('.read_type');
        const subType = typeLabel
          ? (detectTypeFromLabelText(typeLabel.textContent || '') || UNSURE)
          : UNSURE;
        const sub = {
          label: '(' + (subQuestions.length + 1) + ')',
          stem: formatRichForText(stemContent),
          stemContent,
          options: examSubOptions(subItem),
          correctAnswer: '',
          correctAnswerContent: [],
          myAnswer: '',
          explanation: '',
          isWrong: false,
          subType
        };
        applyExamEyeAnswer(sub, subItem);
        subQuestions.push(sub);
      });
      if (!subQuestions.length) return null;
      const sharedStem = extractExamQuestionStemContent(qEl);
      const hasShared = hasRichContent(sharedStem);
      const startInput = qEl.querySelector('input[name="start"]');
      const rawStart = startInput ? String(startInput.value || startInput.getAttribute('value') || '').trim() : '';
      return {
        qid: examQuestionIdOf(qEl),
        startIndex: /^\d+$/.test(rawStart) ? Number(rawStart) : index,
        qnum: examQuestionNumberOf(qEl, index),
        type: UNSURE,
        stem: hasShared ? formatRichForText(sharedStem) : subQuestions[0].stem,
        stemContent: hasShared ? sharedStem : subQuestions[0].stemContent,
        options: [],
        correctAnswer: '',
        correctAnswerContent: [],
        myAnswer: '',
        explanation: '',
        isWrong: false,
        compositeType: typeText || '阅读理解',
        hasSharedStem: hasShared,
        sharedStemContent: hasShared ? sharedStem : [],
        subQuestions
      };
    }

    function buildExamFillBlanksQuestion(qEl, index, typeText) {
      const box = qEl && qEl.querySelector('.fillBlanksChoose');
      if (!box) return null;
      const textEl = box.querySelector('.textContent');
      if (!textEl) return null;
      const cloned = textEl.cloneNode(true);
      const ownerDoc = cloned.ownerDocument;
      cloned.querySelectorAll('.textTarget').forEach(node => {
        node.replaceWith(ownerDoc.createTextNode('____'));
      });
      const stemContent = stripQuestionPrefix(extractRichContent(cloned));
      if (!hasRichContent(stemContent)) return null;
      const options = Array.from(box.querySelectorAll('.blanksBox > span[data-choose-name]'))
        .map(node => {
          const letter = String(node.getAttribute('data-choose-name') || '').trim().toUpperCase();
          if (!/^[A-H]$/.test(letter)) return null;
          const content = extractRichContent(node);
          const text = richTextOnly(content);
          if (!text && !hasRichContent(content)) return null;
          return { letter, text, content };
        })
        .filter(Boolean)
        .sort((a, b) => a.letter.localeCompare(b.letter));
      const startInput = qEl.querySelector('input[name="start"]');
      const rawStart = startInput ? String(startInput.value || startInput.getAttribute('value') || '').trim() : '';
      const question = {
        qid: examQuestionIdOf(qEl),
        startIndex: /^\d+$/.test(rawStart) ? Number(rawStart) : index,
        qnum: examQuestionNumberOf(qEl, index),
        type: UNSURE,
        stem: formatRichForText(stemContent),
        stemContent,
        options,
        correctAnswer: '',
        correctAnswerContent: [],
        myAnswer: '',
        explanation: '',
        isWrong: false,
        compositeType: typeText || '选词填空'
      };
      applyExamEyeAnswer(question, qEl);
      if (/^\s*\[/.test(question.myAnswer || '')) {
        let parsed = null;
        try { parsed = JSON.parse(question.myAnswer); } catch (_) { parsed = null; }
        question.myAnswer = Array.isArray(parsed)
          ? parsed.map(item => String((item && item.content) || '').trim()).filter(Boolean).join('；')
          : '';
      }
      return question;
    }

    function parseExamPaperQuestions(doc) {
      const out = [];
      if (!doc || !doc.querySelectorAll) return out;
      Array.from(doc.querySelectorAll('.questionLi')).forEach((qEl, index) => {
        const typeInput = qEl.querySelector('input[name^="typeName"]');
        const typeText = typeInput ? String(typeInput.value || typeInput.getAttribute('value') || '') : '';
        const composite = buildExamCompositeQuestion(qEl, index, typeText);
        if (composite) { out.push(composite); return; }
        const fillBlanks = buildExamFillBlanksQuestion(qEl, index, typeText);
        if (fillBlanks) { out.push(fillBlanks); return; }
        const stemContent = extractExamQuestionStemContent(qEl);
        if (!hasRichContent(stemContent)) return;
        const type = resolveExtractType(typeText || findQuestionTypeText(qEl, qEl.querySelector('.mark_name')));
        const startInput = qEl.querySelector('input[name="start"]');
        const rawStart = startInput ? String(startInput.value || startInput.getAttribute('value') || '').trim() : '';
        const question = {
          qid: examQuestionIdOf(qEl),
          startIndex: /^\d+$/.test(rawStart) ? Number(rawStart) : index,
          qnum: examQuestionNumberOf(qEl, index),
          type,
          stem: formatRichForText(stemContent),
          stemContent,
          options: extractChoiceOptions(qEl),
          correctAnswer: '',
          correctAnswerContent: [],
          myAnswer: '',
          explanation: '',
          isWrong: false
        };
        applyExamEyeAnswer(question, qEl);
        out.push(question);
      });
      return out;
    }

    function readWorkAnsweringParams(root) {
      if (!root || !root.querySelector) return null;
      let href = '';
      try { href = root.location && root.location.href || ''; } catch (_) {}
      if (!href) {
        try { href = root.ownerDocument && root.ownerDocument.location && root.ownerDocument.location.href || ''; } catch (_) {}
      }
      if (!href) { try { href = location.href; } catch (_) {} }
      let url = null;
      try { url = new URL(href); } catch (_) {}
      const path = String((url && url.pathname) || href || '');
      const isWorkPath = /\/mooc2\/work\/dowork(?:\/|$)/i.test(path) || /\/work\/dowork(?:\/|$)/i.test(path);
      const read = id => {
        const el = root.querySelector('#' + id);
        if (!el) return '';
        return String(el.value || el.getAttribute('value') || '').trim();
      };
      const fromUrl = (...names) => {
        if (!url) return '';
        for (const name of names) {
          const value = String(url.searchParams.get(name) || '').trim();
          if (value) return value;
        }
        return '';
      };
      const workId = read('workId') || fromUrl('workId', 'workid');
      if (!isWorkPath && !workId) return null;
      const totalQuestionNum = parseInt(
        read('totalQuestionNum') || fromUrl('totalQuestionNum', 'totalQuestionNum') || '0',
        10
      );
      return {
        href,
        courseId: read('courseId') || fromUrl('courseId', 'courseid'),
        classId: read('classId') || fromUrl('classId', 'clazzId'),
        cpi: read('cpi') || fromUrl('cpi'),
        workId,
        answerId: read('answerId') || fromUrl('answerId', 'answerid'),
        enc: read('enc') || fromUrl('enc'),
        standardEnc: read('standardEnc') || fromUrl('standardEnc'),
        encWork: read('enc_work') || fromUrl('enc_work'),
        knowledgeId: read('knowledgeId') || fromUrl('knowledgeId', 'knowledgeid'),
        jobid: read('jobid') || fromUrl('jobid', 'jobId'),
        originJobId: read('originJobId') || fromUrl('originJobId', 'originJobid'),
        oldWorkId: read('oldWorkId') || fromUrl('oldWorkId', 'oldWorkid'),
        type: read('type') || fromUrl('type'),
        ktoken: read('ktoken') || fromUrl('ktoken'),
        totalQuestionNum: Number.isFinite(totalQuestionNum) ? totalQuestionNum : 0
      };
    }

    function resolveWorkApiUrl(root, params) {
      if (!params || !params.workId || !params.courseId || !params.classId || !params.enc) return '';
      let href = '';
      try { href = root.location && root.location.href || ''; } catch (_) {}
      if (!href) {
        try { href = root.ownerDocument && root.ownerDocument.location && root.ownerDocument.location.href || ''; } catch (_) {}
      }
      if (!href) { try { href = location.href; } catch (_) {} }
      const matched = String(href).match(/^(https?:\/\/[^/?#]+)(\/.*?)?\/mooc2\/work\/dowork/i);
      let endpoint = '';
      if (matched) endpoint = matched[1] + (matched[2] || '') + '/api/work';
      else {
        try { endpoint = location.origin + '/mooc-ans/api/work'; } catch (_) {}
      }
      if (!endpoint) return '';
      const query = new URLSearchParams({
        api: '1',
        workId: params.workId,
        needRedirect: 'true',
        skipHeader: 'true',
        clazzId: params.classId,
        cpi: params.cpi || '',
        enc: params.enc,
        mooc2: '1',
        courseid: params.courseId,
        ut: 's'
      });
      if (params.jobid) query.set('jobid', params.jobid);
      if (params.originJobId) query.set('originJobId', params.originJobId);
      if (params.oldWorkId) query.set('oldWorkId', params.oldWorkId);
      if (params.knowledgeId) query.set('knowledgeid', params.knowledgeId);
      if (params.ktoken) query.set('ktoken', params.ktoken);
      if (params.type) query.set('type', params.type);
      return endpoint + '?' + query.toString();
    }

    function resolveWorkReviewUrl(root, params) {
      if (!params || !params.workId) return '';
      let href = '';
      try { href = root.location && root.location.href || ''; } catch (_) {}
      if (!href) {
        try { href = root.ownerDocument && root.ownerDocument.location && root.ownerDocument.location.href || ''; } catch (_) {}
      }
      if (!href) { try { href = location.href; } catch (_) {} }
      let reviewUrl = null;
      try { reviewUrl = new URL(href); } catch (_) { return ''; }
      if (!/\/mooc2\/work\/dowork(?:\/|$)/i.test(reviewUrl.pathname)) return '';
      reviewUrl.pathname = reviewUrl.pathname.replace(/\/dowork$/i, '/view');
      reviewUrl.hash = '';
      reviewUrl.searchParams.set('selectTimes', '0');
      return reviewUrl.href;
    }

    function extractWorkOfficialAnswerContent(qEl) {
      if (!qEl || !qEl.querySelector) return [];
      const direct = qEl.querySelector('.newAnswerBx .correctAnswerBx .correctAnswer .answerCon');
      if (direct) {
        const content = stripAnswerLabel(extractRichContent(direct));
        if (hasRichContent(content)) return content;
      }
      const marked = qEl.querySelector(
        '.mark_answer, .rightAnswerContent, .mark_key .colorGreen, .mark_fill.colorGreen, .newAnswerBx .correctAnswerBx'
      );
      if (!marked) return [];
      const content = extractCorrectAnswerContent(qEl);
      return hasRichContent(content) ? content : [];
    }

    function resolveWorkQuestionType(qEl, markName) {
      const directSources = [
        qEl.getAttribute('typename'),
        qEl.getAttribute('data-type-name'),
        qEl.getAttribute('data-question-type'),
        qEl.getAttribute('data-type'),
        markName && markName.querySelector('.colorShallow')
          ? markName.querySelector('.colorShallow').textContent : '',
        qEl.querySelector('.newZy_TItle, .questionType, .question_type, .typeName, .type_name')
          ? qEl.querySelector('.newZy_TItle, .questionType, .question_type, .typeName, .type_name').textContent : ''
      ];
      for (const source of directSources) {
        const detected = detectTypeFromLabelText(source);
        if (detected) return detected;
      }
      let sibling = qEl.previousElementSibling;
      for (let count = 0; sibling && count < 4; count += 1, sibling = sibling.previousElementSibling) {
        if (!sibling.matches || !sibling.matches('.type_tit, .newTestType, h2')) continue;
        return detectTypeFromLabelText(sibling.textContent || '') || UNSURE;
      }
      return UNSURE;
    }

    function parseWorkPaperQuestions(doc) {
      const out = [];
      if (!doc || !doc.querySelectorAll) return out;
      let candidates = Array.from(doc.querySelectorAll(
        '.questionLi[typename], .questionLi.singleQuesId, .questionLi[data]'
      ));
      if (!candidates.length) candidates = Array.from(doc.querySelectorAll('.questionLi'));
      if (!candidates.length) candidates = Array.from(doc.querySelectorAll('.TiMu.newTiMu, .TiMu'));
      const seenNodes = new Set();
      const seenIds = new Set();
      candidates.forEach(candidate => {
        if (!candidate || seenNodes.has(candidate) || candidate.closest('.xxt-own-ui')) return;
        const isTiMu = candidate.matches && candidate.matches('.TiMu');
        const parentQuestion = candidate.parentElement && candidate.parentElement.closest
          && candidate.parentElement.closest(isTiMu ? '.TiMu' : '.questionLi');
        if (parentQuestion) return;
        seenNodes.add(candidate);
        const qid = examQuestionIdOf(candidate);
        if (qid && seenIds.has(qid)) return;
        const markName = candidate.querySelector('.mark_name');
        const type = resolveWorkQuestionType(candidate, markName);
        const stemContent = extractExamQuestionStemContent(candidate);
        if (!hasRichContent(stemContent)) return;
        const officialContent = extractWorkOfficialAnswerContent(candidate);
        if (qid) seenIds.add(qid);
        out.push({
          qid,
          qnum: examQuestionNumberOf(candidate, out.length),
          type,
          stem: formatRichForText(stemContent),
          stemContent,
          options: extractChoiceOptions(candidate),
          correctAnswer: richTextOnly(officialContent),
          correctAnswerContent: officialContent,
          myAnswer: '',
          explanation: '',
          isWrong: false
        });
      });
      return out;
    }

    function mergeExamPaperAnswers(baseList, answerList) {
      const byId = new Map();
      const usedIds = new Set();
      baseList.forEach(question => {
        if (!question.qid) return;
        byId.set(question.qid, question);
        usedIds.add(question.qid);
      });
      const fill = (dest, src) => {
        if (!dest.correctAnswer && !dest.correctAnswerContent.length
          && (src.correctAnswer || (src.correctAnswerContent && src.correctAnswerContent.length))) {
          dest.correctAnswer = src.correctAnswer || '';
          dest.correctAnswerContent = src.correctAnswerContent || [];
        }
        for (const key of ['myAnswer', 'explanation', 'difficulty']) {
          if (!dest[key] && src[key]) dest[key] = src[key];
        }
        if (dest.maxScore == null && src.maxScore != null) dest.maxScore = src.maxScore;
      };
      (answerList || []).forEach(answer => {
        if (!answer || !answer.qid) return;
        const target = byId.get(answer.qid);
        if (target) {
          fill(target, answer);
          if (target.subQuestions && target.subQuestions.length && answer.subQuestions && answer.subQuestions.length) {
            const subs = answer.subQuestions;
            target.subQuestions.forEach((sub, index) => {
              const sameId = sub.qid && subs.find(item => item.qid === sub.qid);
              const matches = sub.stem ? subs.filter(item => item.stem === sub.stem) : [];
              const sameOrder = subs.length === target.subQuestions.length && subs[index];
              const candidate = sameId || (matches.length === 1 ? matches[0] : sameOrder);
              if (!candidate || (sub.qid && candidate.qid && sub.qid !== candidate.qid)) return;
              if (!sameId && sub.stem && candidate.stem && sub.stem !== candidate.stem) return;
              fill(sub, candidate);
            });
          }
          return;
        }
        if (usedIds.has(answer.qid)) return;
        usedIds.add(answer.qid);
        baseList.push(answer);
      });
      return baseList;
    }

    function hasNativeAnswer(question) {
      if (!question) return false;
      if (String(question.correctAnswer || '').trim() || hasRichContent(question.correctAnswerContent)) return true;
      return Array.isArray(question.subQuestions) && question.subQuestions.some(hasNativeAnswer);
    }

    function leafType(raw, parent) {
      const declared = raw.subType || raw.type || '';
      const detected = resolveExtractType(declared);
      if (detected !== UNSURE) return detected;
      if (parent && parent.compositeType === '选词填空') return '填空';
      if (raw.compositeType === '选词填空') return '填空';
      return UNSURE;
    }

    function toReviewExtraction(list) {
      const results = Object.fromEntries(QUESTION_BANK_SLOTS.map(type => [type, []]));
      const typeOrder = [];
      let leafCount = 0;
      let answeredLeafCount = 0;
      let compositeParents = 0;
      let expandedSubQuestions = 0;
      const pushLeaf = (raw, parent) => {
        if (!raw) return;
        const type = results[leafType(raw, parent)] ? leafType(raw, parent) : UNSURE;
        let stem = String(raw.stem || '').trim();
        let stemContent = Array.isArray(raw.stemContent) ? raw.stemContent : [];
        if (parent && parent.hasSharedStem && hasRichContent(parent.sharedStemContent)) {
          stemContent = normalizeRichContent([
            ...parent.sharedStemContent,
            { type: 'break' },
            ...stemContent
          ]);
          stem = formatRichForText(stemContent);
        }
        if (!stem && !hasRichContent(stemContent)) return;
        const leaf = {
          type,
          stem,
          stemContent,
          options: Array.isArray(raw.options) ? raw.options : [],
          correctAnswer: raw.correctAnswer || '',
          correctAnswerContent: Array.isArray(raw.correctAnswerContent) ? raw.correctAnswerContent : [],
          explanation: raw.explanation || ''
        };
        results[type].push(leaf);
        if (!typeOrder.includes(type)) typeOrder.push(type);
        leafCount += 1;
        if (hasNativeAnswer(raw)) answeredLeafCount += 1;
      };
      list.forEach(raw => {
        if (Array.isArray(raw.subQuestions) && raw.subQuestions.length) {
          compositeParents += 1;
          expandedSubQuestions += raw.subQuestions.length;
          raw.subQuestions.forEach(sub => pushLeaf(sub, raw));
          return;
        }
        pushLeaf(raw, null);
      });
      return {
        results,
        typeOrder,
        extractionSource: 'native',
        nativePaper: {
          paperCount: list.length,
          compositeParents,
          expandedSubQuestions,
          leafCount,
          answeredLeafCount
        }
      };
    }

    async function collectReviewPaper(root) {
      const debug = { ok: false, stage: 'start', questions: 0, answers: 0 };
      try {
        const params = readExamAnsweringParams(root);
        if (!params) { debug.stage = 'not-answering-page'; return null; }
        const base = resolveExamApiBase(root);
        if (!base) { debug.stage = 'no-api-base'; return null; }
        debug.stage = 'preview';
        const previewHtml = await fetchExamHtml(buildExamPreviewUrl(base, params));
        const baseList = previewHtml ? parseExamPaperQuestions(parseExamHtmlDocument(previewHtml)) : [];
        if (!baseList.length) { debug.stage = 'preview-empty'; return null; }
        debug.questions = baseList.length;
        debug.stage = 'answers';
        const answerList = await poolRun(
          baseList.map(question => question.startIndex),
          PAPER_FETCH_CONCURRENCY,
          async start => {
            const html = await fetchExamHtml(buildExamQuestionUrl(base, params, start));
            if (!html) return null;
            const parsed = parseExamPaperQuestions(parseExamHtmlDocument(html));
            return parsed.length ? parsed[0] : null;
          }
        );
        const merged = mergeExamPaperAnswers(baseList, answerList.filter(Boolean));
        const extracted = toReviewExtraction(merged);
        debug.ok = extracted.nativePaper.leafCount > 0;
        debug.stage = debug.ok ? 'done' : 'empty';
        debug.answers = extracted.nativePaper.answeredLeafCount;
        return debug.ok ? extracted : null;
      } catch (error) {
        debug.stage = 'error';
        debug.error = String((error && error.message) || error || '').slice(0, 160);
        return null;
      } finally {
        try { window.__cxr_native_exam_debug = debug; } catch (_) {}
      }
    }

    async function collectReviewWork(root) {
      const debug = { ok: false, stage: 'start', questions: 0, answers: 0, method: '' };
      try {
        const params = readWorkAnsweringParams(root);
        if (!params) { debug.stage = 'not-work-page'; return null; }
        const domList = parseWorkPaperQuestions(root);
        let list = domList;
        let method = domList.length ? 'dom' : '';
        debug.questions = domList.length;
        const expected = Math.max(0, Number(params.totalQuestionNum) || 0);
        const needsApi = !domList.length || expected <= 0 || domList.length < expected;
        if (needsApi) {
          debug.stage = 'work-api';
          const apiUrl = resolveWorkApiUrl(root, params);
          if (apiUrl) {
            const apiHtml = await fetchExamHtml(apiUrl, 6000);
            const apiList = apiHtml ? parseWorkPaperQuestions(parseExamHtmlDocument(apiHtml)) : [];
            if (apiList.length && apiList.length >= list.length) {
              list = apiList;
              method = 'api';
              debug.questions = list.length;
            }
          }
        }
        if (!list.length) { debug.stage = 'empty'; return null; }
        if (!list.some(hasNativeAnswer) && params.answerId) {
          debug.stage = 'work-review';
          const reviewUrl = resolveWorkReviewUrl(root, params);
          if (reviewUrl) {
            const reviewHtml = await fetchExamHtml(reviewUrl, 4000);
            const reviewList = reviewHtml ? parseWorkPaperQuestions(parseExamHtmlDocument(reviewHtml)) : [];
            const matchingAnswers = reviewList.filter(answer =>
              answer.qid && list.some(question => question.qid === answer.qid && hasNativeAnswer(answer))
            );
            if (matchingAnswers.length) mergeExamPaperAnswers(list, matchingAnswers);
          }
        }
        const extracted = toReviewExtraction(list);
        extracted.extractionSource = method === 'api' ? 'native-work-api' : 'native-work';
        extracted.nativePaper.kind = 'work';
        extracted.nativePaper.method = method || 'dom';
        debug.ok = extracted.nativePaper.leafCount > 0;
        debug.stage = debug.ok ? 'done' : 'empty';
        debug.answers = extracted.nativePaper.answeredLeafCount;
        debug.method = extracted.nativePaper.method;
        return debug.ok ? extracted : null;
      } catch (error) {
        debug.stage = 'error';
        debug.error = String((error && error.message) || error || '').slice(0, 160);
        return null;
      } finally {
        try { window.__cxr_work_native_debug = debug; } catch (_) {}
      }
    }

    return { collectReviewPaper, collectReviewWork };
  })();
