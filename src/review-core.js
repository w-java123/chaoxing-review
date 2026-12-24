(function (global) {
  'use strict';

  const ROOT_ID = 'root';
  const LIBRARY_SCHEMA_VERSION = 1;
  const CHOICE_TYPES = new Set(['单选', '多选', '判断']);
  const TYPE_ORDER = ['单选', '多选', '判断', '填空', '简答', '论述', '计算', '分析', '材料', '不确定'];
  const TYPE_LABELS = {
    '单选': '单选题',
    '多选': '多选题',
    '判断': '判断题',
    '填空': '填空题',
    '简答': '简答题',
    '论述': '论述题',
    '计算': '计算题',
    '分析': '分析题',
    '材料': '材料题',
    '不确定': '待归类'
  };
  const CN_NUMBERS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二'];

  function normalizeExtractionSource(value) {
    return value === 'native' || value === 'native-work' || value === 'native-work-api' ? value : 'page';
  }

  function extractionSourceMeta(value, sourceUrl) {
    const normalized = normalizeExtractionSource(value);
    const href = text(sourceUrl);
    const isWork = normalized === 'native-work'
      || normalized === 'native-work-api'
      || /\/work\/(?:dowork|view)(?:[/?#]|$)/i.test(href)
      || /[?&](?:workId|workid|workRelationId)=/i.test(href);
    const viaApi = normalized === 'native' || normalized === 'native-work-api';
    return {
      label: `${viaApi ? '接口读取' : '页面读取'}（${isWork ? '作业' : '考试'}）`,
      kindLabel: isWork ? '作业' : '考试',
      viaApi
    };
  }

  function text(value) {
    return value == null ? '' : String(value);
  }

  function cleanLine(value, maxLength) {
    const normalized = text(value).replace(/\s+/g, ' ').trim();
    return maxLength ? normalized.substring(0, maxLength) : normalized;
  }

  function escapeHtml(value) {
    return text(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function cloneJson(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function hashText(value) {
    const input = text(value);
    let hash = 2166136261;
    for (let index = 0; index < input.length; index += 1) {
      hash ^= input.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
  }

  function defaultId(prefix) {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }

  function normalizeContent(content) {
    let source = content;
    if (!Array.isArray(source)) {
      if (typeof source === 'string' || typeof source === 'number') {
        source = [{ type: 'text', text: String(source) }];
      } else if (source && typeof source === 'object' && Array.isArray(source.content)) {
        source = source.content;
      } else if (source && typeof source === 'object' && (source.text || source.value)) {
        source = [{ type: 'text', text: String(source.text || source.value) }];
      } else {
        return [];
      }
    }
    const result = [];
    for (const rawPart of source) {
      if (typeof rawPart === 'string' || typeof rawPart === 'number') {
        const value = String(rawPart);
        if (value) result.push({ type: 'text', text: value });
        continue;
      }
      if (!rawPart || typeof rawPart !== 'object') continue;
      if (rawPart.type === 'text' && text(rawPart.text)) {
        result.push({ type: 'text', text: text(rawPart.text) });
      } else if (rawPart.type === 'break') {
        result.push({ type: 'break' });
      } else if (rawPart.type === 'image' && (rawPart.dataUrl || rawPart.url)) {
        const image = {
          type: 'image',
          url: text(rawPart.url),
          alt: text(rawPart.alt)
        };
        if (rawPart.dataUrl) image.dataUrl = text(rawPart.dataUrl);
        result.push(image);
      }
    }
    return result;
  }

  function hasRichContent(content) {
    return normalizeContent(content).some(part => part.type === 'image' || (part.type === 'text' && part.text.trim()));
  }

  function plainContent(content) {
    let value = '';
    for (const part of normalizeContent(content)) {
      if (part.type === 'text') value += part.text;
      else if (part.type === 'image') value += part.alt ? `[图片: ${part.alt}]` : '[图片]';
      else if (part.type === 'break') value += '\n';
    }
    return value.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  function contentIdentity(content) {
    return normalizeContent(content).map(part => {
      if (part.type === 'text') return `t:${part.text.replace(/\s+/g, ' ').trim()}`;
      if (part.type === 'image') return `i:${part.url || part.alt || 'image'}:${part.alt || ''}`;
      return 'b';
    }).join('|');
  }

  function normalizeTypeOrder(rawTypeOrder, questions) {
    const present = new Set((questions || []).map(question => question.type).filter(Boolean));
    const ordered = [];
    const push = type => {
      if (!type || ordered.includes(type)) return;
      if (present.size && !present.has(type)) return;
      ordered.push(type);
    };
    if (Array.isArray(rawTypeOrder)) rawTypeOrder.forEach(push);
    TYPE_ORDER.forEach(push);
    for (const type of present) push(type);
    return ordered;
  }

  function isChoiceType(type) {
    return CHOICE_TYPES.has(type);
  }

  function normalizePractice(type, practice) {
    const source = practice && typeof practice === 'object' ? practice : {};
    const response = isChoiceType(type)
      ? [...new Set((Array.isArray(source.response) ? source.response : [])
          .map(value => text(value).trim().toUpperCase())
          .filter(value => /^[A-H]$/.test(value)))]
      : text(source.response);
    if (isChoiceType(type) && type !== '多选' && response.length > 1) response.splice(1);
    const resultValues = new Set(['correct', 'wrong', 'self', 'missing']);
    const selfValues = new Set(['correct', 'wrong']);
    return {
      response,
      revealed: !!source.revealed,
      result: resultValues.has(source.result) ? source.result : null,
      selfResult: selfValues.has(source.selfResult) ? source.selfResult : null
    };
  }

  function stableQuestionId(type, question, usedIds) {
    const stemKey = contentIdentity(question.stemContent) || cleanLine(question.stem);
    const optionKey = (question.options || []).map(option =>
      `${option.letter}:${contentIdentity(option.content) || cleanLine(option.text)}`
    ).join('|');
    const base = `q-${hashText(`${type}|${stemKey}|${optionKey}`)}`;
    const seen = usedIds.get(base) || 0;
    usedIds.set(base, seen + 1);
    return seen ? `${base}-${seen + 1}` : base;
  }

  function normalizeQuestion(rawQuestion, fallbackType, usedIds) {
    if (!rawQuestion || typeof rawQuestion !== 'object') return null;
    const type = cleanLine(rawQuestion.type || fallbackType || '不确定', 12) || '不确定';
    const stemContent = normalizeContent(rawQuestion.stemContent || rawQuestion.stem || '');
    let stem = cleanLine(rawQuestion.stem);
    if (!stem) stem = plainContent(stemContent).replace(/\s+/g, ' ').trim();
    if (!stem && !hasRichContent(stemContent)) return null;
    const rawOptions = Array.isArray(rawQuestion.options) ? rawQuestion.options : [];
    const options = rawOptions.map((rawOption, index) => {
      const option = typeof rawOption === 'string'
        ? { letter: String.fromCharCode(65 + index), text: rawOption, content: [{ type: 'text', text: rawOption }] }
        : (rawOption && typeof rawOption === 'object' ? rawOption : {});
      const letter = cleanLine(option.letter || String.fromCharCode(65 + index), 1).toUpperCase();
      const content = normalizeContent(option.content || option.text || '');
      const optionText = cleanLine(option.text) || plainContent(content).replace(/\s+/g, ' ').trim();
      return { letter, text: optionText, content };
    }).filter(option => /^[A-H]$/.test(option.letter) && (option.text || hasRichContent(option.content)));

    const officialDeclared = rawQuestion.hasOfficialAnswer === true;
    let answerContent = officialDeclared ? normalizeContent(rawQuestion.correctAnswerContent || rawQuestion.correctAnswer || '') : [];
    let answerText = officialDeclared ? (cleanLine(rawQuestion.correctAnswer) || plainContent(answerContent).replace(/\s+/g, ' ').trim()) : '';
    const hasOfficialAnswer = officialDeclared && (!!answerText || hasRichContent(answerContent));
    if (!hasOfficialAnswer) {
      answerContent = [];
      answerText = '';
    }

    const normalized = {
      type,
      stem,
      stemContent,
      options,
      hasOfficialAnswer,
      correctAnswer: answerText,
      correctAnswerContent: answerContent,
      explanation: text(rawQuestion.explanation).trim().slice(0, 4000)
    };
    normalized.id = cleanLine(rawQuestion.id, 80) || stableQuestionId(type, normalized, usedIds);
    normalized.practice = normalizePractice(type, rawQuestion.practice);
    if (!hasOfficialAnswer) {
      normalized.practice.revealed = false;
      normalized.practice.result = null;
      normalized.practice.selfResult = null;
    }
    return normalized;
  }

  function normalizeExamQuestion(question, usedIds) {
    const normalized = normalizeQuestion(question, question && question.type, usedIds);
    if (!normalized) return null;
    if (question && question.id) normalized.id = cleanLine(question.id, 80);
    return normalized;
  }

  function normalizeExam(rawExam, usedExamIds) {
    if (!rawExam || typeof rawExam !== 'object') return null;
    const usedQuestionIds = new Map();
    const rawQuestions = Array.isArray(rawExam.questions) ? rawExam.questions : [];
    const questions = rawQuestions.map(question => normalizeExamQuestion(question, usedQuestionIds)).filter(Boolean);
    if (!questions.length) return null;
    let id = cleanLine(rawExam.id, 100);
    if (!id || usedExamIds.has(id)) id = defaultId('exam');
    usedExamIds.add(id);
    const addedAt = Number.isFinite(Number(rawExam.addedAt)) ? Number(rawExam.addedAt) : Date.now();
    const updatedAt = Number.isFinite(Number(rawExam.updatedAt)) ? Number(rawExam.updatedAt) : addedAt;
    return {
      id,
      folderId: cleanLine(rawExam.folderId, 100) || ROOT_ID,
      title: cleanLine(rawExam.title, 160) || '未命名考试',
      sourceUrl: text(rawExam.sourceUrl).substring(0, 4096),
      sourceKey: text(rawExam.sourceKey).substring(0, 4096),
      extractionSource: normalizeExtractionSource(rawExam.extractionSource),
      addedAt,
      updatedAt,
      typeOrder: normalizeTypeOrder(rawExam.typeOrder, questions),
      questions
    };
  }

  function createEmptyLibrary() {
    return {
      schemaVersion: LIBRARY_SCHEMA_VERSION,
      rootId: ROOT_ID,
      defaultFolderId: ROOT_ID,
      folders: [],
      exams: []
    };
  }

  function normalizeFolders(rawFolders) {
    const folders = [];
    const ids = new Set([ROOT_ID]);
    const source = Array.isArray(rawFolders) ? rawFolders : [];
    for (const raw of source) {
      if (!raw || typeof raw !== 'object') continue;
      let id = cleanLine(raw.id, 100) || defaultId('folder');
      if (ids.has(id)) id = defaultId('folder');
      ids.add(id);
      const createdAt = Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : Date.now();
      folders.push({
        id,
        parentId: cleanLine(raw.parentId, 100) || ROOT_ID,
        name: cleanLine(raw.name, 80) || '未命名文件夹',
        createdAt,
        updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : createdAt
      });
    }
    const byId = new Map(folders.map(folder => [folder.id, folder]));
    for (const folder of folders) {
      if (folder.parentId === folder.id || (folder.parentId !== ROOT_ID && !byId.has(folder.parentId))) {
        folder.parentId = ROOT_ID;
      }
    }
    for (const folder of folders) {
      const seen = new Set([folder.id]);
      let parentId = folder.parentId;
      while (parentId !== ROOT_ID) {
        if (seen.has(parentId)) {
          folder.parentId = ROOT_ID;
          break;
        }
        seen.add(parentId);
        parentId = byId.get(parentId)?.parentId || ROOT_ID;
      }
    }
    return folders;
  }

  function normalizeLibrary(raw) {
    const library = createEmptyLibrary();
    if (!raw || typeof raw !== 'object') return library;
    library.folders = normalizeFolders(raw.folders);
    const folderIds = new Set([ROOT_ID, ...library.folders.map(folder => folder.id)]);
    const usedExamIds = new Set();
    library.exams = (Array.isArray(raw.exams) ? raw.exams : [])
      .map(exam => normalizeExam(exam, usedExamIds))
      .filter(Boolean);
    for (const exam of library.exams) {
      exam.folderId = folderIds.has(exam.folderId) ? exam.folderId : ROOT_ID;
    }
    library.defaultFolderId = folderIds.has(raw.defaultFolderId) ? raw.defaultFolderId : ROOT_ID;
    return library;
  }

  function folderExists(library, folderId) {
    return folderId === ROOT_ID || (library.folders || []).some(folder => folder.id === folderId);
  }

  function getFolder(library, folderId) {
    if (folderId === ROOT_ID) return { id: ROOT_ID, parentId: null, name: '总文件夹' };
    return (library.folders || []).find(folder => folder.id === folderId) || null;
  }

  function getFolderPath(library, folderId) {
    const path = [];
    const seen = new Set();
    let current = getFolder(library, folderId);
    while (current && current.id !== ROOT_ID && !seen.has(current.id)) {
      seen.add(current.id);
      path.unshift(current);
      current = getFolder(library, current.parentId);
    }
    return [{ id: ROOT_ID, name: '总文件夹' }, ...path];
  }

  function folderPathLabel(library, folderId) {
    return getFolderPath(library, folderId).map(folder => folder.name).join(' / ');
  }

  function childrenFolders(library, parentId) {
    return (library.folders || [])
      .filter(folder => folder.parentId === parentId)
      .sort((left, right) => left.createdAt - right.createdAt || left.name.localeCompare(right.name, 'zh-CN'));
  }

  function createFolder(library, parentId, rawName, options = {}) {
    const name = cleanLine(rawName, 80);
    if (!name) throw new Error('文件夹名称不能为空');
    const validParentId = folderExists(library, parentId) ? parentId : ROOT_ID;
    const duplicate = childrenFolders(library, validParentId)
      .some(folder => folder.name.toLocaleLowerCase() === name.toLocaleLowerCase());
    if (duplicate) throw new Error('当前文件夹里已经有同名文件夹');
    const now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
    const folder = {
      id: options.id || defaultId('folder'),
      parentId: validParentId,
      name,
      createdAt: now,
      updatedAt: now
    };
    library.folders.push(folder);
    return folder;
  }

  function renameFolder(library, folderId, rawName, now = Date.now()) {
    const folder = (library.folders || []).find(item => item.id === folderId);
    if (!folder) throw new Error('找不到这个文件夹');
    const name = cleanLine(rawName, 80);
    if (!name) throw new Error('文件夹名称不能为空');
    const duplicate = childrenFolders(library, folder.parentId)
      .some(item => item.id !== folder.id && item.name.toLocaleLowerCase() === name.toLocaleLowerCase());
    if (duplicate) throw new Error('当前文件夹里已经有同名文件夹');
    folder.name = name;
    folder.updatedAt = now;
    return folder;
  }

  function folderHasContents(library, folderId) {
    return (library.folders || []).some(folder => folder.parentId === folderId)
      || (library.exams || []).some(exam => exam.folderId === folderId);
  }

  function deleteFolder(library, folderId) {
    if (folderId === ROOT_ID) throw new Error('总文件夹不能删除');
    const index = (library.folders || []).findIndex(folder => folder.id === folderId);
    if (index < 0) throw new Error('找不到这个文件夹');
    if (folderHasContents(library, folderId)) throw new Error('文件夹里还有内容，请先移走或删除里面的考试和子文件夹');
    library.folders.splice(index, 1);
    if (library.defaultFolderId === folderId) library.defaultFolderId = ROOT_ID;
  }

  function listAllFolders(library) {
    const result = [];
    const walk = (parentId, depth) => {
      for (const folder of childrenFolders(library, parentId)) {
        result.push({ ...folder, depth, pathLabel: folderPathLabel(library, folder.id) });
        walk(folder.id, depth + 1);
      }
    };
    walk(ROOT_ID, 0);
    return result;
  }

  function collectSubtreeFolderIds(library, folderId) {
    const ids = new Set([folderId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const folder of library.folders || []) {
        if (ids.has(folder.parentId) && !ids.has(folder.id)) {
          ids.add(folder.id);
          changed = true;
        }
      }
    }
    return ids;
  }

  function folderStats(library, folderId) {
    const ids = collectSubtreeFolderIds(library, folderId);
    const directFolders = childrenFolders(library, folderId).length;
    const exams = (library.exams || []).filter(exam => ids.has(exam.folderId));
    return {
      directFolders,
      totalFolders: Math.max(0, ids.size - 1),
      totalExams: exams.length,
      totalQuestions: exams.reduce((sum, exam) => sum + exam.questions.length, 0)
    };
  }

  function moveExam(library, examId, targetFolderId, now = Date.now()) {
    const exam = (library.exams || []).find(item => item.id === examId);
    if (!exam) throw new Error('找不到这场考试');
    if (!folderExists(library, targetFolderId)) throw new Error('目标文件夹不存在');
    exam.folderId = targetFolderId;
    exam.updatedAt = now;
    return exam;
  }

  function renameExam(library, examId, rawTitle, now = Date.now()) {
    const exam = (library.exams || []).find(item => item.id === examId);
    if (!exam) throw new Error('找不到这场考试');
    const title = cleanLine(rawTitle, 160);
    if (!title) throw new Error('考试名称不能为空');
    exam.title = title;
    exam.updatedAt = now;
    return exam;
  }

  function renameQuestionFolder(library, examId, rawTitle) {
    return renameExam(library, examId, rawTitle);
  }

  function deleteExam(library, examId) {
    const index = (library.exams || []).findIndex(item => item.id === examId);
    if (index < 0) throw new Error('找不到这场考试');
    library.exams.splice(index, 1);
  }

  function setDefaultFolder(library, folderId) {
    if (!folderExists(library, folderId)) throw new Error('目标文件夹不存在');
    library.defaultFolderId = folderId;
    return folderId;
  }

  function sameExamPayload(exam, payload) {
    if (payload.sourceKey && exam.sourceKey && payload.sourceKey === exam.sourceKey) return true;
    if (payload.sourceUrl && exam.sourceUrl && payload.sourceUrl === exam.sourceUrl) return true;
    if (!payload.sourceKey && !payload.sourceUrl) {
      const firstId = payload.questions && payload.questions[0] && payload.questions[0].id;
      return exam.title === cleanLine(payload.title, 160)
        && exam.questions.length === (payload.questions || []).length
        && (!firstId || exam.questions[0]?.id === firstId);
    }
    return false;
  }

  function isMetaOnlyQuestionStem(stem) {
    const value = cleanLine(stem);
    return !value || /^[（(【\[]?(?:单选题|多选题|单项选择题|多项选择题|填空题|判断题|简答题|论述题|问答题|选择题|计算题|案例分析题|名词解释题|编程题|程序设计题|配伍题|配比选择题|连线题|匹配题|排序题|完形填空题)(?:\s*[,，]\s*\d+(?:\.\d+)?\s*分)?[）)】\]]?$/.test(value);
  }

  function questionOptionSignature(question) {
    return (question.options || []).map(option => `${option.letter}:${option.text}`).join('|');
  }

  function addOrUpdateExam(library, payload, options = {}) {
    if (!payload || typeof payload !== 'object') throw new Error('没有可保存的考试数据');
    const now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
    const makeId = typeof options.makeId === 'function' ? options.makeId : defaultId;
    const usedQuestionIds = new Map();
    const typeOrder = normalizeTypeOrder(payload.typeOrder, []);
    const incomingQuestions = (Array.isArray(payload.questions) ? payload.questions : [])
      .map(question => normalizeQuestion(question, question && question.type, usedQuestionIds))
      .filter(Boolean);
    if (!incomingQuestions.length) throw new Error('没有提取到任何题目');
    const incoming = {
      title: cleanLine(payload.title, 160) || '未命名考试',
      sourceUrl: text(payload.sourceUrl).substring(0, 4096),
      sourceKey: text(payload.sourceKey).substring(0, 4096),
      extractionSource: normalizeExtractionSource(payload.extractionSource),
      questions: incomingQuestions,
      typeOrder: normalizeTypeOrder(payload.typeOrder || typeOrder, incomingQuestions)
    };
    const existing = (library.exams || []).find(exam => sameExamPayload(exam, incoming));
    if (existing) {
      const oldPractice = new Map(existing.questions.map(question => [question.id, cloneJson(question.practice)]));
      const oldQuestions = existing.questions.slice();
      existing.sourceUrl = incoming.sourceUrl || existing.sourceUrl;
      existing.sourceKey = incoming.sourceKey || existing.sourceKey;
      existing.extractionSource = incoming.extractionSource;
      existing.updatedAt = now;
      existing.typeOrder = incoming.typeOrder;
      existing.questions = incoming.questions.map((question, index) => {
        let practice = oldPractice.get(question.id);
        const previous = oldQuestions[index];
        if (!practice && previous && isMetaOnlyQuestionStem(previous.stem)
          && previous.type === question.type
          && questionOptionSignature(previous) === questionOptionSignature(question)) {
          practice = cloneJson(previous.practice || {});
        }
        return {
          ...question,
          practice: practice || question.practice
        };
      });
      return { library, exam: existing, isNew: false };
    }
    const targetFolderId = folderExists(library, payload.folderId)
      ? payload.folderId
      : (folderExists(library, library.defaultFolderId) ? library.defaultFolderId : ROOT_ID);
    const exam = {
      id: makeId('exam'),
      folderId: targetFolderId,
      title: incoming.title,
      sourceUrl: incoming.sourceUrl,
      sourceKey: incoming.sourceKey,
      extractionSource: incoming.extractionSource,
      addedAt: now,
      updatedAt: now,
      typeOrder: incoming.typeOrder,
      questions: incoming.questions
    };
    library.exams.push(exam);
    return { library, exam, isNew: true };
  }

  function listFolderContents(library, folderId) {
    const validFolderId = folderExists(library, folderId) ? folderId : ROOT_ID;
    const folders = childrenFolders(library, validFolderId);
    const exams = (library.exams || [])
      .filter(exam => exam.folderId === validFolderId)
      .sort((left, right) => right.addedAt - left.addedAt || right.updatedAt - left.updatedAt
        || right.id.localeCompare(left.id));
    return { folders, exams };
  }

  function getExam(library, examId) {
    return (library.exams || []).find(exam => exam.id === examId) || null;
  }

  function latestAddedExam(library) {
    let latest = null;
    for (const exam of library.exams || []) {
      if (!latest
        || exam.addedAt > latest.addedAt
        || (exam.addedAt === latest.addedAt && exam.updatedAt > latest.updatedAt)
        || (exam.addedAt === latest.addedAt && exam.updatedAt === latest.updatedAt && exam.id.localeCompare(latest.id) > 0)) {
        latest = exam;
      }
    }
    return latest;
  }

  function normalizeComparableText(value) {
    return text(value).replace(/\u00a0/g, ' ').replace(/\s+/g, '').toLocaleLowerCase();
  }

  function optionLetterByText(question, matcher) {
    const option = (question.options || []).find(item => matcher(item.text || ''));
    return option ? option.letter : '';
  }

  function answerToLetters(question) {
    if (!question || !question.hasOfficialAnswer) return [];
    const rawAnswer = cleanLine(question.correctAnswer);
    if (!rawAnswer) return [];
    const directLetters = rawAnswer.toUpperCase().replace(/[\s,，、;；|/]/g, '');
    const options = question.options || [];
    if (question.type === '判断') {
      if (/^[A-H]$/.test(rawAnswer.toUpperCase()) && options.some(option => option.letter === rawAnswer.toUpperCase())) {
        return [rawAnswer.toUpperCase()];
      }
      if (/^(正确|对|是|√|✓|true|t|1)$/i.test(rawAnswer.trim())) {
        const letter = optionLetterByText(question, optionText =>
          /^(正确|对|是|√|✓|true|t|1)[。.]?$/i.test(optionText.trim()));
        return [letter || 'A'];
      }
      if (/^(错误|错|否|×|✕|✖|false|f|0)$/i.test(rawAnswer.trim())) {
        const letter = optionLetterByText(question, optionText =>
          /^(错误|错|否|×|✕|✖|false|f|0)[。.]?$/i.test(optionText.trim()));
        return [letter || 'B'];
      }
      const byText = options.find(option => normalizeComparableText(option.text) === normalizeComparableText(rawAnswer));
      if (byText) return [byText.letter];
      return [];
    }
    if (/^[A-H](?:[\s,，、;；|/]*[A-H])*$/i.test(rawAnswer.trim()) && /^[A-H,\s，、;；|/]+$/i.test(rawAnswer.trim())) {
      return [...new Set(directLetters.split(''))].filter(letter => /[A-H]/.test(letter));
    }
    const matched = options.find(option => normalizeComparableText(option.text) === normalizeComparableText(rawAnswer));
    return matched ? [matched.letter] : [];
  }

  function responseLetters(question) {
    const response = question && question.practice && Array.isArray(question.practice.response)
      ? question.practice.response : [];
    return [...new Set(response.map(letter => text(letter).toUpperCase()).filter(letter => /^[A-H]$/.test(letter)))].sort();
  }

  function responseText(question) {
    const response = question && question.practice ? question.practice.response : '';
    return Array.isArray(response) ? response.join('') : text(response);
  }

  function hasResponse(question) {
    if (!question) return false;
    if (isChoiceType(question.type)) return responseLetters(question).length > 0;
    return !!responseText(question).trim();
  }

  function hasOfficialAnswer(question) {
    return !!(question && question.hasOfficialAnswer
      && (cleanLine(question.correctAnswer) || hasRichContent(question.correctAnswerContent)));
  }

  function isAnswerRevealed(question) {
    return !!(question && question.practice && question.practice.revealed && hasOfficialAnswer(question));
  }

  function gradeQuestion(question) {
    if (!hasOfficialAnswer(question)) return { status: 'missing', label: '未提取到官方答案' };
    if (isChoiceType(question.type)) {
      const official = answerToLetters(question);
      const selected = responseLetters(question);
      if (!official.length || !selected.length) return { status: 'self', label: '请对照官方答案' };
      const correct = official.slice().sort().join('') === selected.slice().sort().join('');
      return correct
        ? { status: 'correct', label: '回答正确' }
        : { status: 'wrong', label: '回答错误' };
    }
    if (question.type === '填空') {
      const official = normalizeComparableText(question.correctAnswer);
      const current = normalizeComparableText(responseText(question));
      if (official && current && official === current) return { status: 'correct', label: '填写正确' };
      return { status: 'self', label: '请对照参考答案' };
    }
    return { status: 'self', label: '请对照参考答案' };
  }

  function getExamProgress(exam) {
    const questions = exam && Array.isArray(exam.questions) ? exam.questions : [];
    let answered = 0;
    let revealed = 0;
    let correct = 0;
    let wrong = 0;
    let official = 0;
    for (const question of questions) {
      if (hasResponse(question)) answered += 1;
      if (hasOfficialAnswer(question)) official += 1;
      if (isAnswerRevealed(question)) {
        revealed += 1;
        const result = question.practice.result;
        const self = question.practice.selfResult;
        if (result === 'correct' || self === 'correct') correct += 1;
        else if (result === 'wrong' || self === 'wrong') wrong += 1;
      }
    }
    return {
      total: questions.length,
      official,
      missing: Math.max(0, questions.length - official),
      answered,
      revealed,
      correct,
      wrong
    };
  }

  function formatTimestamp(timestamp) {
    const date = new Date(Number(timestamp) || Date.now());
    if (Number.isNaN(date.getTime())) return '';
    const pad = value => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  const APP_CSS = `
    :host {
      all: initial;
      position: fixed;
      inset: 0;
      z-index: 2147483000;
      pointer-events: none;
      color: #18233a;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei", sans-serif;
      font-size: 14px;
      line-height: 1.55;
    }
    :host, :host * { box-sizing: border-box; }
    button, input, select, textarea { font: inherit; }
    button { cursor: pointer; }
    button:disabled { cursor: not-allowed; }
    .cxr-dock {
      position: fixed;
      right: 22px;
      bottom: 88px;
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 8px;
      width: max-content;
      max-width: calc(100vw - 16px);
      pointer-events: auto;
      user-select: none;
      touch-action: none;
    }
    .cxr-dock.is-dragging .cxr-dock-btn { transition: none; transform: none; box-shadow: 0 12px 30px rgba(31, 51, 91, .24); }
    .cxr-dock-grip {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      min-height: 22px;
      padding: 0 9px;
      border: 1px solid rgba(37, 99, 235, .15);
      border-radius: 999px;
      background: rgba(255, 255, 255, .9);
      color: #70809a;
      font-size: 11px;
      font-weight: 650;
      box-shadow: 0 5px 14px rgba(31, 51, 91, .1);
      cursor: grab;
      backdrop-filter: blur(8px);
    }
    .cxr-dock.is-dragging .cxr-dock-grip { cursor: grabbing; }
    .cxr-dock-grip svg { width: 13px; height: 13px; }
    .cxr-dock-btn {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      min-height: 38px;
      padding: 0 14px;
      border: 1px solid rgba(37, 99, 235, .18);
      border-radius: 999px;
      background: rgba(255, 255, 255, .96);
      color: #243553;
      font-weight: 650;
      box-shadow: 0 8px 24px rgba(31, 51, 91, .16);
      transition: transform .15s ease, box-shadow .15s ease, background .15s ease;
      backdrop-filter: blur(8px);
    }
    .cxr-dock-btn:hover:not(:disabled) { transform: translateY(-1px); box-shadow: 0 11px 28px rgba(31, 51, 91, .22); }
    .cxr-dock-btn:disabled { opacity: .66; }
    .cxr-dock-btn svg { width: 16px; height: 16px; flex: 0 0 auto; }
    .cxr-dock-btn.cxr-dock-add { background: #2563eb; border-color: #2563eb; color: #fff; }
    .cxr-dock-btn.cxr-dock-add:hover:not(:disabled) { background: #1d4ed8; }
    .cxr-dock-btn.cxr-dock-latest { border-color: rgba(47, 103, 246, .28); color: #2457d8; }
    .cxr-dock-btn.cxr-dock-latest:hover:not(:disabled) { background: #edf3ff; }
    :host(.cxr-standalone) .cxr-dock { display: none; }
    .cxr-overlay {
      position: fixed;
      inset: 0;
      z-index: 4;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      pointer-events: auto;
      background: #f3f6fb;
      color: #18233a;
    }
    .cxr-toasts {
      position: fixed;
      left: 50%;
      bottom: 28px;
      z-index: 30;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
      width: min(720px, calc(100vw - 40px));
      transform: translateX(-50%);
      pointer-events: none;
    }
    .cxr-toast {
      max-width: 100%;
      padding: 10px 16px;
      border: 1px solid rgba(15, 23, 42, .1);
      border-radius: 11px;
      background: rgba(20, 31, 53, .95);
      color: #fff;
      font-size: 13px;
      font-weight: 600;
      box-shadow: 0 12px 34px rgba(15, 23, 42, .25);
      animation: cxr-toast-in .18s ease-out;
    }
    .cxr-toast.success { background: #0f766e; }
    .cxr-toast.warning { background: #b45309; }
    .cxr-toast.error { background: #b91c1c; }
    @keyframes cxr-toast-in { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
    .cxr-dialog-layer { position: fixed; inset: 0; z-index: 25; pointer-events: none; }
    .cxr-dialog-backdrop {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      background: rgba(15, 23, 42, .42);
      pointer-events: auto;
      backdrop-filter: blur(2px);
    }
    .cxr-dialog {
      width: min(460px, 100%);
      padding: 22px;
      border: 1px solid rgba(148, 163, 184, .25);
      border-radius: 18px;
      background: #fff;
      box-shadow: 0 28px 80px rgba(15, 23, 42, .26);
    }
    .cxr-dialog h3 { margin: 0 0 10px; color: #16233d; font-size: 18px; line-height: 1.35; }
    .cxr-dialog p { margin: 0 0 16px; color: #5b6b85; font-size: 14px; line-height: 1.7; white-space: pre-wrap; }
    .cxr-dialog-input, .cxr-dialog-select {
      width: 100%;
      height: 42px;
      padding: 0 12px;
      border: 1px solid #cfd8e8;
      border-radius: 10px;
      outline: none;
      background: #fff;
      color: #18233a;
      font-size: 14px;
    }
    .cxr-dialog-input:focus, .cxr-dialog-select:focus { border-color: #3b6cf6; box-shadow: 0 0 0 3px rgba(59, 108, 246, .13); }
    .cxr-dialog-error { min-height: 20px; margin-top: 7px; color: #c2410c; font-size: 12px; }
    .cxr-dialog-actions { display: flex; justify-content: flex-end; gap: 10px; margin-top: 18px; }
    .cxr-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      min-height: 36px;
      padding: 0 14px;
      border: 1px solid #d3dcec;
      border-radius: 10px;
      background: #fff;
      color: #30415f;
      font-size: 13px;
      font-weight: 650;
      transition: background .15s ease, border-color .15s ease, color .15s ease, transform .15s ease;
    }
    .cxr-btn:hover:not(:disabled) { border-color: #9fb4dc; background: #f8faff; color: #1e4fcf; }
    .cxr-btn:disabled { opacity: .48; }
    .cxr-btn-primary { border-color: #2f67f6; background: #2f67f6; color: #fff; box-shadow: 0 6px 16px rgba(47, 103, 246, .2); }
    .cxr-btn-primary:hover:not(:disabled) { border-color: #2156dc; background: #2156dc; color: #fff; }
    .cxr-btn-danger { border-color: #f0c4c4; color: #b42318; }
    .cxr-btn-danger:hover:not(:disabled) { border-color: #e59a9a; background: #fff5f5; color: #991b1b; }

    .cxr-lib-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 20px;
      flex: 0 0 auto;
      min-height: 72px;
      padding: 12px 28px;
      border-bottom: 1px solid #dfe6f1;
      background: rgba(255, 255, 255, .96);
      box-shadow: 0 3px 14px rgba(40, 64, 102, .05);
    }
    .cxr-lib-brand { display: flex; align-items: center; gap: 12px; min-width: 170px; }
    .cxr-lib-logo {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 40px;
      height: 40px;
      border-radius: 12px;
      background: linear-gradient(145deg, #2f67f6, #244fd7);
      color: #fff;
      box-shadow: 0 8px 18px rgba(47, 103, 246, .25);
    }
    .cxr-lib-logo svg { width: 22px; height: 22px; }
    .cxr-lib-brand strong { display: block; font-size: 19px; line-height: 1.25; letter-spacing: .01em; }
    .cxr-lib-brand small { display: block; margin-top: 2px; color: #7a889f; font-size: 11px; }
    .cxr-lib-tools { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 10px; }
    .cxr-default-picker { display: inline-flex; align-items: center; gap: 8px; color: #5c6d88; font-size: 12px; }
    .cxr-default-picker select {
      max-width: 210px;
      height: 36px;
      padding: 0 30px 0 11px;
      border: 1px solid #d4ddec;
      border-radius: 10px;
      background: #f8faff;
      color: #263a5e;
      outline: none;
    }
    .cxr-default-picker select:focus { border-color: #6b92f5; }
    .cxr-lib-nav {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 18px;
      flex: 0 0 auto;
      padding: 16px 30px 8px;
    }
    .cxr-breadcrumbs { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; min-width: 0; }
    .cxr-crumb {
      border: 0;
      border-radius: 7px;
      padding: 4px 8px;
      background: transparent;
      color: #64748b;
      font-size: 13px;
      font-weight: 600;
    }
    button.cxr-crumb:hover { background: #e7efff; color: #2457d8; }
    .cxr-crumb.is-current { color: #172a4f; background: #eaf1ff; }
    .cxr-crumb-sep { color: #9aa9bd; }
    .cxr-lib-summary { flex: 0 0 auto; color: #7a889f; font-size: 12px; }
    .cxr-lib-body { flex: 1 1 auto; overflow: auto; padding: 12px 30px 38px; }
    .cxr-lib-panel {
      max-width: 1180px;
      margin: 0 auto;
      overflow: hidden;
      border: 1px solid #dde6f2;
      border-radius: 16px;
      background: #fff;
      box-shadow: 0 12px 36px rgba(44, 67, 107, .07);
    }
    .cxr-row { display: flex; align-items: stretch; min-height: 78px; border-bottom: 1px solid #eef2f8; }
    .cxr-row:last-child { border-bottom: 0; }
    .cxr-row:hover { background: #fbfdff; }
    .cxr-row-main {
      display: flex;
      align-items: center;
      gap: 15px;
      flex: 1 1 auto;
      min-width: 0;
      padding: 14px 10px 14px 20px;
      border: 0;
      background: transparent;
      text-align: left;
    }
    .cxr-row-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 42px;
      height: 42px;
      flex: 0 0 auto;
      border-radius: 12px;
    }
    .cxr-row-icon svg { width: 22px; height: 22px; }
    .cxr-folder-icon { background: #fff5d8; color: #d99400; }
    .cxr-exam-icon { background: #e9f1ff; color: #2f67f6; }
    .cxr-row-copy { min-width: 0; flex: 1 1 auto; }
    .cxr-row-title { display: block; overflow: hidden; color: #1d2c48; font-size: 15px; font-weight: 700; text-overflow: ellipsis; white-space: nowrap; }
    .cxr-row-meta { display: block; overflow: hidden; margin-top: 4px; color: #7a889f; font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
    .cxr-row-meta b { color: #2f67f6; font-weight: 700; }
    .cxr-row-progress { width: 142px; flex: 0 0 auto; padding: 0 8px; }
    .cxr-progress-text { display: flex; align-items: center; justify-content: space-between; color: #7a889f; font-size: 11px; }
    .cxr-progress-text strong { color: #30486f; font-size: 12px; }
    .cxr-progress-track { height: 6px; margin-top: 6px; overflow: hidden; border-radius: 99px; background: #e8eef7; }
    .cxr-progress-fill { height: 100%; border-radius: inherit; background: linear-gradient(90deg, #4d7efa, #2f67f6); }
    .cxr-row-actions { display: flex; align-items: center; flex: 0 0 auto; gap: 5px; padding: 0 16px 0 8px; }
    .cxr-link-btn {
      min-height: 30px;
      padding: 0 8px;
      border: 0;
      border-radius: 7px;
      background: transparent;
      color: #61728d;
      font-size: 12px;
      font-weight: 650;
    }
    .cxr-link-btn:hover { background: #edf3ff; color: #2457d8; }
    .cxr-link-btn.cxr-link-primary { color: #2f67f6; }
    .cxr-link-btn.cxr-link-danger:hover { background: #fff1f1; color: #b42318; }
    .cxr-row-chevron { margin-left: 2px; color: #a7b4c7; font-size: 24px; line-height: 1; }
    .cxr-empty { padding: 74px 24px 80px; text-align: center; }
    .cxr-empty-icon {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 72px;
      height: 72px;
      border-radius: 24px;
      background: #eef4ff;
      color: #4e7bf3;
    }
    .cxr-empty-icon svg { width: 36px; height: 36px; }
    .cxr-empty h3 { margin: 17px 0 7px; color: #23324d; font-size: 18px; }
    .cxr-empty p { max-width: 470px; margin: 0 auto; color: #7a889f; font-size: 13px; line-height: 1.8; }
    .cxr-empty .cxr-btn { margin-top: 20px; }

    .cxr-practice { background: #f5f7fb; }
    .cxr-practice-top {
      display: grid;
      grid-template-columns: minmax(0, auto) minmax(0, 1fr) auto;
      align-items: center;
      column-gap: 12px;
      flex: 0 0 auto;
      min-height: 56px;
      padding: 0 20px;
      background: #2d3e65;
      color: #fff;
      box-shadow: 0 4px 14px rgba(25, 40, 72, .16);
    }
    .cxr-top-left, .cxr-top-right { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .cxr-top-left { justify-self: start; }
    .cxr-top-right { justify-self: end; }
    .cxr-top-back, .cxr-top-original, .cxr-top-end {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      flex: 0 0 auto;
      height: 34px;
      padding: 0 11px;
      border: 1px solid rgba(255, 255, 255, .18);
      border-radius: 8px;
      background: rgba(255, 255, 255, .07);
      color: #f6f8ff;
      font-size: 13px;
      font-weight: 600;
      text-decoration: none;
      white-space: nowrap;
    }
    .cxr-top-end { justify-self: end; background: #3d72f2; border-color: #5a89f5; }
    .cxr-top-back:hover, .cxr-top-original:hover { background: rgba(255, 255, 255, .15); }
    .cxr-top-end:hover { background: #2f63e0; }
    .cxr-top-title { min-width: 0; text-align: center; }
    .cxr-top-title strong { display: inline-block; max-width: min(55vw, 720px); overflow: hidden; font-size: 17px; vertical-align: middle; text-overflow: ellipsis; white-space: nowrap; }
    .cxr-top-title span { display: inline-block; margin-left: 10px; padding: 3px 8px; border: 1px solid rgba(255, 255, 255, .22); border-radius: 999px; color: #cbd8ff; font-size: 11px; font-weight: 650; vertical-align: middle; }
    .cxr-top-title .cxr-top-source.is-native { border-color: rgba(120, 232, 190, .46); background: rgba(45, 178, 130, .24); color: #d8fff0; }
    .cxr-top-title .cxr-top-source.is-page { border-color: rgba(255, 213, 132, .48); background: rgba(225, 148, 26, .24); color: #ffe8b5; }
    .cxr-practice-layout {
      --cxr-left-width: 252px;
      --cxr-right-width: 308px;
      position: relative;
      display: grid;
      grid-template-columns: var(--cxr-left-width) minmax(0, 1fr) var(--cxr-right-width);
      flex: 1 1 auto;
      min-height: 0;
    }
    .cxr-practice-layout.is-left-collapsed { grid-template-columns: 0 minmax(0, 1fr) var(--cxr-right-width); }
    .cxr-practice-layout.is-right-collapsed { grid-template-columns: var(--cxr-left-width) minmax(0, 1fr) 0; }
    .cxr-practice-layout.is-left-collapsed.is-right-collapsed { grid-template-columns: 0 minmax(0, 1fr) 0; }
    .cxr-practice-layout.is-left-collapsed .cxr-practice-left,
    .cxr-practice-layout.is-right-collapsed .cxr-practice-side { display: none; }
    .cxr-side-handle {
      position: absolute;
      top: 40%;
      z-index: 3;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 26px;
      height: 76px;
      padding: 0;
      border: 1px solid #d5dfef;
      border-radius: 10px;
      background: #fff;
      color: #60718d;
      box-shadow: 0 6px 16px rgba(37, 58, 102, .16);
      transform: translateY(-50%);
      transition: background .15s ease, border-color .15s ease, color .15s ease, box-shadow .15s ease;
    }
    .cxr-side-handle svg { width: 16px; height: 16px; }
    .cxr-side-handle:hover { border-color: #b8ceff; background: #edf3ff; color: #2f67f6; box-shadow: 0 8px 20px rgba(47, 103, 246, .2); }
    .cxr-side-handle[aria-expanded="false"] { border-color: #aac5ff; background: #eef4ff; color: #2f67f6; }
    .cxr-side-handle-left { left: calc(var(--cxr-left-width) - 13px); }
    .cxr-side-handle-right { right: calc(var(--cxr-right-width) - 13px); }
    .cxr-practice-layout.is-left-collapsed .cxr-side-handle-left { left: 0; border-radius: 0 10px 10px 0; }
    .cxr-practice-layout.is-right-collapsed .cxr-side-handle-right { right: 0; border-radius: 10px 0 0 10px; }
    .cxr-practice-left {
      grid-column: 1;
      overflow: auto;
      padding: 28px 22px 30px;
      border-right: 1px solid #e1e7f1;
      background: #f5f7fb;
    }
    .cxr-practice-left h2 { margin: 0 0 18px; color: #25334d; font-size: 18px; line-height: 1.5; word-break: break-word; }
    .cxr-mode-card {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 13px 14px;
      border: 1px solid #dce6f8;
      border-radius: 12px;
      background: #fff;
      color: #2f67f6;
      font-weight: 750;
      box-shadow: 0 5px 16px rgba(53, 86, 148, .06);
    }
    .cxr-mode-card svg { width: 20px; height: 20px; flex: 0 0 auto; }
    .cxr-mode-card small { display: block; margin-top: 1px; color: #8a97aa; font-size: 11px; font-weight: 500; }
    .cxr-practice-stats { margin: 22px 2px 0; }
    .cxr-practice-stat { display: flex; align-items: baseline; justify-content: space-between; padding: 11px 0; border-bottom: 1px solid #e7ecf4; }
    .cxr-practice-stat span { color: #7a889f; font-size: 13px; }
    .cxr-practice-stat strong { color: #263a5e; font-size: 17px; }
    .cxr-practice-stat strong.cxr-source-value { font-size: 14px; font-weight: 750; }
    .cxr-practice-stat strong.cxr-source-value.is-native { color: #147a58; }
    .cxr-practice-stat strong.cxr-source-value.is-page { color: #94620a; }
    .cxr-left-note { margin-top: 22px; padding: 12px 13px; border-left: 3px solid #7da0fb; border-radius: 0 8px 8px 0; background: #edf3ff; color: #60718d; font-size: 12px; line-height: 1.75; }
    .cxr-practice-main { grid-column: 2; position: relative; overflow: auto; padding: 26px clamp(24px, 4vw, 64px) 80px; background: #fff; scroll-behavior: smooth; }
    .cxr-practice-main-inner { max-width: 940px; margin: 0 auto; }
    .cxr-question { padding: 0 0 30px; margin: 0 0 6px; border-bottom: 1px solid #edf1f6; scroll-margin-top: 18px; }
    .cxr-question:last-child { border-bottom: 0; }
    .cxr-q-head { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; color: #8693a8; font-size: 13px; }
    .cxr-q-number { font-weight: 650; color: #55647c; }
    .cxr-q-type { color: #6d7c94; }
    .cxr-q-state { margin-left: auto; padding: 3px 9px; border-radius: 999px; background: #f0f4fa; color: #7a889f; font-size: 11px; font-weight: 650; }
    .cxr-q-state.is-answered { background: #e8f1ff; color: #2f67f6; }
    .cxr-q-state.is-revealed { background: #e9f8ef; color: #17814a; }
    .cxr-stem { margin: 10px 0 15px; color: #1f2d46; font-size: 15px; line-height: 1.9; word-break: break-word; }
    .cxr-stem p { margin: 0 0 8px; }
    .cxr-rich-img { display: block; max-width: min(100%, 760px); height: auto; margin: 10px 0; border-radius: 4px; }
    .cxr-img-missing { color: #9a6a1d; font-size: 12px; }
    .cxr-options { display: flex; flex-direction: column; gap: 8px; margin: 14px 0 16px; }
    .cxr-option {
      display: flex;
      align-items: flex-start;
      gap: 12px;
      width: 100%;
      min-height: 48px;
      padding: 11px 14px;
      border: 1px solid transparent;
      border-radius: 5px;
      background: #f8f9fb;
      color: #33425b;
      text-align: left;
      transition: background .15s ease, border-color .15s ease, box-shadow .15s ease;
    }
    .cxr-option:hover:not(:disabled) { background: #f0f5ff; border-color: #cfdfff; }
    .cxr-option:disabled { cursor: default; }
    .cxr-option-letter {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 28px;
      flex: 0 0 auto;
      border: 1px solid #d8e0ec;
      border-radius: 50%;
      background: #fff;
      color: #50617c;
      font-size: 13px;
      font-weight: 700;
    }
    .cxr-option-content { flex: 1 1 auto; padding-top: 2px; font-size: 14px; line-height: 1.75; word-break: break-word; }
    .cxr-option-content .cxr-rich-img { max-width: min(100%, 540px); margin: 5px 0; }
    .cxr-option.is-selected { border-color: #c4d6ff; background: #eef4ff; color: #23479e; }
    .cxr-option.is-selected .cxr-option-letter { border-color: #3d70ee; background: #3d70ee; color: #fff; }
    .cxr-option.is-correct { border-color: #b8e5ca; background: #f0fbf4; color: #16633a; }
    .cxr-option.is-correct .cxr-option-letter { border-color: #25a35a; background: #25a35a; color: #fff; }
    .cxr-option.is-wrong { border-color: #f1c5c5; background: #fff4f4; color: #9c2727; }
    .cxr-option.is-wrong .cxr-option-letter { border-color: #dc4c4c; background: #dc4c4c; color: #fff; }
    .cxr-answer-input {
      display: block;
      width: 100%;
      min-height: 92px;
      margin: 8px 0 15px;
      padding: 12px 14px;
      border: 1px solid #d6dfec;
      border-radius: 9px;
      outline: none;
      resize: vertical;
      background: #fbfcff;
      color: #22324e;
      font-size: 14px;
      line-height: 1.75;
    }
    .cxr-answer-input:focus { border-color: #5f86ee; box-shadow: 0 0 0 3px rgba(74, 119, 238, .11); background: #fff; }
    .cxr-answer-input:disabled { background: #f8fafc; color: #52627b; }
    .cxr-q-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin-top: 12px; }
    .cxr-reveal-btn { min-width: 138px; }
    .cxr-action-hint { color: #93a0b4; font-size: 12px; }
    .cxr-q-result { padding: 5px 11px; border-radius: 999px; font-size: 12px; font-weight: 750; background: #eef2f8; color: #50627e; }
    .cxr-q-result.correct { background: #e9f8ef; color: #158048; }
    .cxr-q-result.wrong { background: #ffeded; color: #b42318; }
    .cxr-q-result.self { background: #fff5df; color: #a35a00; }
    .cxr-q-result.missing { background: #fff1dc; color: #9a5b00; }
    .cxr-self-btn { border-color: #d6dfec; }
    .cxr-self-btn.is-active.is-correct { border-color: #24a35b; background: #eaf8ef; color: #147a43; }
    .cxr-self-btn.is-active.is-wrong { border-color: #dc4c4c; background: #fff0f0; color: #a62121; }
    .cxr-answer-panel {
      margin-top: 15px;
      padding: 16px 17px;
      border: 1px solid #cfe9d9;
      border-left: 4px solid #29a45f;
      border-radius: 10px;
      background: #f5fbf7;
      color: #234235;
    }
    .cxr-answer-panel.is-missing { border-color: #f0dfc1; border-left-color: #e69621; background: #fffaf1; color: #5c4520; }
    .cxr-answer-title { margin-bottom: 7px; color: #157c44; font-size: 12px; font-weight: 800; letter-spacing: .04em; }
    .cxr-answer-panel.is-missing .cxr-answer-title { color: #a15b00; }
    .cxr-answer-content { color: #1c4f34; font-size: 14px; line-height: 1.85; word-break: break-word; }
    .cxr-answer-panel.is-missing .cxr-answer-content { color: #69532f; }
    .cxr-answer-content .cxr-rich-img { max-width: min(100%, 620px); margin: 9px 0; background: #fff; }
    .cxr-answer-compare { margin-top: 12px; padding-top: 10px; border-top: 1px dashed #cde3d4; color: #516b5e; font-size: 12px; line-height: 1.75; white-space: pre-wrap; }
    .cxr-answer-explanation { margin-top: 10px; padding-top: 9px; border-top: 1px dashed #cde3d4; color: #4e6258; font-size: 13px; line-height: 1.8; }
    .cxr-answer-explanation strong { color: #264a39; }

    .cxr-practice-side { grid-column: 3; display: flex; flex-direction: column; min-height: 0; border-left: 1px solid #e1e7f1; background: #fff; }
    .cxr-side-top { flex: 0 0 auto; padding: 18px 20px 12px; border-bottom: 1px solid #edf1f6; }
    .cxr-legend { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 12px; margin-bottom: 15px; color: #78869d; font-size: 11px; }
    .cxr-legend span { display: inline-flex; align-items: center; gap: 6px; }
    .cxr-legend i { display: inline-block; width: 10px; height: 10px; border: 1px solid #cbd5e1; border-radius: 2px; background: #fff; }
    .cxr-legend .current i { border-color: #2f67f6; background: #2f67f6; }
    .cxr-legend .answered i { border-color: #8db5ff; background: #dbe8ff; }
    .cxr-legend .correct i { border-color: #49b876; background: #dcf5e6; }
    .cxr-legend .wrong i { border-color: #e16a6a; background: #ffe1e1; }
    .cxr-side-title { color: #293a57; font-size: 14px; font-weight: 750; }
    .cxr-answer-card-scroll { flex: 1 1 auto; overflow: auto; padding: 6px 20px 28px; }
    .cxr-card-group { padding-top: 18px; }
    .cxr-card-group h4 { margin: 0 0 10px; color: #394b68; font-size: 13px; }
    .cxr-card-group h4 span { color: #94a0b2; font-size: 11px; font-weight: 500; }
    .cxr-number-grid { display: flex; flex-wrap: wrap; gap: 8px; }
    .cxr-number-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 34px;
      height: 34px;
      border: 1px solid #a7c4ff;
      border-radius: 5px;
      background: #dbe8ff;
      color: #2f5ebd;
      font-size: 12px;
      font-weight: 700;
    }
    .cxr-number-btn:hover { border-color: #3d70ee; }
    .cxr-number-btn.is-current { border-color: #2f67f6; background: #2f67f6; color: #fff; box-shadow: 0 4px 10px rgba(47, 103, 246, .25); }
    .cxr-number-btn.is-answered:not(.is-current) { background: #fff; color: #3464c4; }
    .cxr-number-btn.is-correct:not(.is-current) { border-color: #68bf8e; background: #e3f7eb; color: #147a43; }
    .cxr-number-btn.is-wrong:not(.is-current) { border-color: #e78b8b; background: #ffe6e6; color: #b42318; }
    .cxr-number-btn.is-checked:not(.is-current) { border-color: #b9c6d8; background: #edf2f8; color: #52627b; }
    @media (max-width: 1080px) {
      .cxr-practice-layout { --cxr-left-width: 215px; --cxr-right-width: 250px; }
      .cxr-row-progress { display: none; }
      .cxr-lib-header { align-items: flex-start; padding: 12px 18px; }
      .cxr-lib-tools { gap: 7px; }
      .cxr-default-picker span { display: none; }
      .cxr-lib-nav, .cxr-lib-body { padding-left: 18px; padding-right: 18px; }
    }
    @media (max-width: 820px) {
      .cxr-practice-layout,
      .cxr-practice-layout.is-left-collapsed,
      .cxr-practice-layout.is-right-collapsed,
      .cxr-practice-layout.is-left-collapsed.is-right-collapsed { grid-template-columns: 1fr; }
      .cxr-practice-left, .cxr-practice-side { display: none; }
      .cxr-practice-main { grid-column: 1; }
      .cxr-side-handle { display: none; }
      .cxr-practice-top { grid-template-columns: auto 1fr auto; padding: 0 10px; }
      .cxr-top-title span.cxr-top-mode { display: none; }
      .cxr-top-title span.cxr-top-source { display: inline-block; margin-left: 6px; padding: 2px 7px; }
      .cxr-top-title strong { max-width: min(32vw, 720px); }
      .cxr-lib-summary { display: none; }
      .cxr-row-actions .cxr-link-btn { padding: 0 6px; }
    }
  `;

  function safeImageUrl(value) {
    const url = text(value).trim();
    if (/^data:image\//i.test(url) || /^https?:\/\//i.test(url) || /^\/\//.test(url)) return url;
    return '';
  }

  function safeExternalUrl(value) {
    const url = text(value).trim();
    if (!/^https?:\/\//i.test(url)) return '';
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : '';
    } catch (_) {
      return '';
    }
  }

  function contentHtml(content, fallbackText) {
    const parts = normalizeContent(content);
    if (!parts.length) {
      return escapeHtml(fallbackText || '').replace(/\n/g, '<br>');
    }
    return parts.map(part => {
      if (part.type === 'text') return `<span>${escapeHtml(part.text).replace(/\n/g, '<br>')}</span>`;
      if (part.type === 'break') return '<br>';
      if (part.type === 'image') {
        const source = safeImageUrl(part.dataUrl || part.url);
        const alt = escapeHtml(part.alt || '题目图片');
        if (!source) return `<span class="cxr-img-missing">[图片未能离线保存${part.alt ? `：${alt}` : ''}]</span>`;
        return `<img class="cxr-rich-img" src="${escapeHtml(source)}" alt="${alt}" loading="lazy">`;
      }
      return '';
    }).join('');
  }

  function folderOptionsHtml(library, selectedId) {
    const all = listAllFolders(library);
    const options = [`<option value="${ROOT_ID}"${selectedId === ROOT_ID ? ' selected' : ''}>总文件夹</option>`];
    for (const folder of all) {
      const indent = '\u3000'.repeat(folder.depth);
      options.push(`<option value="${escapeHtml(folder.id)}"${selectedId === folder.id ? ' selected' : ''}>${indent}${escapeHtml(folder.name)}</option>`);
    }
    return options.join('');
  }

  function resultPresentation(question) {
    if (!isAnswerRevealed(question)) return null;
    if (!hasResponse(question)) return { cls: 'self', label: '已查看答案，尚未作答' };
    if (question.practice.result === 'correct') return { cls: 'correct', label: '回答正确' };
    if (question.practice.result === 'wrong') return { cls: 'wrong', label: '回答错误' };
    if (question.practice.selfResult === 'correct') return { cls: 'correct', label: '自评：答对' };
    if (question.practice.selfResult === 'wrong') return { cls: 'wrong', label: '自评：答错' };
    return { cls: 'self', label: '请对照参考答案' };
  }

  function createReviewApp(userOptions = {}) {
    const doc = userOptions.document || global.document;
    if (!doc || typeof doc.createElement !== 'function') throw new Error('缺少浏览器 document，无法创建复习库界面');
    const options = {
      storageRead: () => '',
      storageWrite: () => true,
      extractExam: null,
      now: () => Date.now(),
      makeId: defaultId,
      confirmDelete: null,
      standalone: false,
      openLibraryTab: null,
      closeLibraryTab: null,
      dockStorageRead: () => '',
      dockStorageWrite: () => true,
      ...userOptions
    };
    let library = createEmptyLibrary();
    let loadError = '';
    let view = 'idle';
    let currentFolderId = ROOT_ID;
    let currentExamId = '';
    let currentQuestionIndex = 0;
    let leftSidebarCollapsed = false;
    let rightSidebarCollapsed = false;
    let addBusy = false;
    let saveTimer = null;
    let currentDialog = null;
    let scrollFrame = 0;
    let lastAddedExamId = '';
    let dockPosition = null;
    let suppressDockClick = false;

    const previousHost = doc.getElementById('cxr-review-root');
    if (previousHost) previousHost.remove();
    const host = doc.createElement('div');
    host.id = 'cxr-review-root';
    host.setAttribute('data-cxr-review-root', '1');
    if (options.standalone) host.classList.add('cxr-standalone');
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>${APP_CSS}</style>
      <div class="cxr-dock" role="group" aria-label="复习库快捷操作（可拖动）">
        <div class="cxr-dock-grip" data-cxr-dock-grip title="按住拖动位置" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="currentColor"><circle cx="8" cy="6" r="1.7"/><circle cx="16" cy="6" r="1.7"/><circle cx="8" cy="12" r="1.7"/><circle cx="16" cy="12" r="1.7"/><circle cx="8" cy="18" r="1.7"/><circle cx="16" cy="18" r="1.7"/></svg>
          <span>拖动</span>
        </div>
        <button type="button" class="cxr-dock-btn cxr-dock-add" data-cxr-action="add-exam">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
          <span data-cxr-add-label>加入复习库</span>
        </button>
        <button type="button" class="cxr-dock-btn cxr-dock-latest" data-cxr-action="open-latest-exam" title="还没有加入过考试" disabled>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H10l2 2h6.5A2.5 2.5 0 0 1 21 9.5v8A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5z"/><path d="M9 13h6M12.5 10.5 15 13l-2.5 2.5"/></svg>
          <span>打开刚加入的题库</span>
        </button>
        <button type="button" class="cxr-dock-btn" data-cxr-action="open-library" title="在新标签页打开复习库">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H10l2 2h6.5A2.5 2.5 0 0 1 21 9.5v8A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5z"/></svg>
          <span>打开复习库</span>
        </button>
      </div>
      <div class="cxr-stage"></div>
      <div class="cxr-toasts" aria-live="polite"></div>
      <div class="cxr-dialog-layer"></div>
    `;
    (doc.documentElement || doc.body).appendChild(host);

    const dock = shadow.querySelector('.cxr-dock');
    const dockAdd = shadow.querySelector('.cxr-dock-add');
    const dockAddLabel = shadow.querySelector('[data-cxr-add-label]');
    const dockLatest = shadow.querySelector('.cxr-dock-latest');
    const stage = shadow.querySelector('.cxr-stage');
    const toastLayer = shadow.querySelector('.cxr-toasts');
    const dialogLayer = shadow.querySelector('.cxr-dialog-layer');
    const win = doc.defaultView || global;

    function dockLatestExam() {
      return (lastAddedExamId && getExam(library, lastAddedExamId)) || latestAddedExam(library);
    }

    function renderDock() {
      if (!dock || !dockAdd || !dockAddLabel) return;
      dockAdd.disabled = addBusy;
      dockAddLabel.textContent = addBusy ? '正在保存…' : '加入复习库';
      if (dockLatest) {
        const latest = dockLatestExam();
        dockLatest.disabled = addBusy || !latest;
        dockLatest.title = addBusy ? '正在保存本次加入的考试…' : (latest ? `在新标签页打开：${latest.title}` : '还没有加入过考试');
      }
    }

    function clampDockPosition(left, top) {
      const width = dock ? dock.offsetWidth : 0;
      const height = dock ? dock.offsetHeight : 0;
      const viewportWidth = Number(win && win.innerWidth) || (doc.documentElement && doc.documentElement.clientWidth) || 0;
      const viewportHeight = Number(win && win.innerHeight) || (doc.documentElement && doc.documentElement.clientHeight) || 0;
      const margin = 8;
      const maxLeft = Math.max(margin, viewportWidth - width - margin);
      const maxTop = Math.max(margin, viewportHeight - height - margin);
      const safeLeft = Number.isFinite(Number(left)) ? Number(left) : margin;
      const safeTop = Number.isFinite(Number(top)) ? Number(top) : margin;
      return {
        left: Math.round(Math.min(Math.max(margin, safeLeft), maxLeft)),
        top: Math.round(Math.min(Math.max(margin, safeTop), maxTop))
      };
    }

    function applyDockPosition(position) {
      if (!dock) return;
      if (!position) {
        dockPosition = null;
        dock.style.left = '';
        dock.style.top = '';
        dock.style.right = '';
        dock.style.bottom = '';
        return;
      }
      const clamped = clampDockPosition(position.left, position.top);
      dockPosition = clamped;
      dock.style.left = `${clamped.left}px`;
      dock.style.top = `${clamped.top}px`;
      dock.style.right = 'auto';
      dock.style.bottom = 'auto';
    }

    function restoreDockPosition() {
      try {
        const raw = options.dockStorageRead();
        if (!raw) return;
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (!parsed || !Number.isFinite(Number(parsed.left)) || !Number.isFinite(Number(parsed.top))) return;
        applyDockPosition({ left: Number(parsed.left), top: Number(parsed.top) });
      } catch (_) {}
    }

    function persistDockPosition() {
      if (!dockPosition || typeof options.dockStorageWrite !== 'function') return;
      try { options.dockStorageWrite(JSON.stringify(dockPosition)); } catch (_) {}
    }

    function handleViewportResize() {
      if (!dock || !dock.isConnected || !dockPosition) return;
      applyDockPosition(dockPosition);
    }

    function bindDockDrag() {
      if (!dock) return;
      let drag = null;
      const onPointerMove = event => {
        if (!drag || event.pointerId !== drag.pointerId) return;
        const dx = event.clientX - drag.startX;
        const dy = event.clientY - drag.startY;
        if (!drag.moved) {
          if (Math.hypot(dx, dy) < 5) return;
          drag.moved = true;
          dock.classList.add('is-dragging');
          try { dock.setPointerCapture(event.pointerId); } catch (_) {}
        }
        event.preventDefault();
        applyDockPosition({ left: drag.startLeft + dx, top: drag.startTop + dy });
      };
      const finishDrag = event => {
        if (!drag || (event && event.pointerId !== drag.pointerId)) return;
        const active = drag;
        drag = null;
        win.removeEventListener('pointermove', onPointerMove, true);
        win.removeEventListener('pointerup', finishDrag, true);
        win.removeEventListener('pointercancel', finishDrag, true);
        dock.classList.remove('is-dragging');
        try {
          if (dock.hasPointerCapture && dock.hasPointerCapture(active.pointerId)) dock.releasePointerCapture(active.pointerId);
        } catch (_) {}
        if (!active.moved) return;
        suppressDockClick = true;
        setTimeout(() => { suppressDockClick = false; }, 0);
        persistDockPosition();
      };
      dock.addEventListener('pointerdown', event => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        if (drag) finishDrag();
        const rect = dock.getBoundingClientRect();
        drag = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          startLeft: rect.left,
          startTop: rect.top,
          moved: false
        };
        win.addEventListener('pointermove', onPointerMove, true);
        win.addEventListener('pointerup', finishDrag, true);
        win.addEventListener('pointercancel', finishDrag, true);
      });
      dock.addEventListener('click', event => {
        if (!suppressDockClick) return;
        suppressDockClick = false;
        event.preventDefault();
        event.stopPropagation();
      }, true);
    }

    function toast(message, type = 'info', duration = 3200) {
      const item = doc.createElement('div');
      item.className = `cxr-toast ${type}`;
      item.textContent = text(message);
      toastLayer.appendChild(item);
      setTimeout(() => item.remove(), duration);
    }

    function loadLibrary() {
      loadError = '';
      try {
        const raw = options.storageRead();
        if (!raw) {
          library = createEmptyLibrary();
        } else {
          const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
          library = normalizeLibrary(parsed);
        }
      } catch (error) {
        library = createEmptyLibrary();
        loadError = error && error.message ? error.message : String(error);
        toast(`读取复习库失败：${loadError}`, 'error', 5200);
      }
    }

    function saveNow() {
      if (loadError) {
        toast('原复习库读取失败，为避免覆盖原数据，本次不会写入；请刷新页面后重试', 'error', 5200);
        return false;
      }
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      try {
        const result = options.storageWrite(JSON.stringify(library));
        if (result === false) throw new Error('浏览器没有接受写入');
        return true;
      } catch (error) {
        toast(`保存复习库失败：${error && error.message ? error.message : error}`, 'error', 5600);
        return false;
      }
    }

    function scheduleSave() {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        saveTimer = null;
        saveNow();
      }, 220);
    }

    function openDialog(config) {
      if (currentDialog) closeDialog(null);
      return new Promise(resolve => {
        currentDialog = { ...config, resolve };
        dialogLayer.innerHTML = `
          <div class="cxr-dialog-backdrop" role="presentation">
            <div class="cxr-dialog" role="dialog" aria-modal="true" aria-label="${escapeHtml(config.title)}">
              <h3>${escapeHtml(config.title)}</h3>
              ${config.bodyHtml || ''}
              <div class="cxr-dialog-error" data-dialog-error></div>
              <div class="cxr-dialog-actions">
                <button type="button" class="cxr-btn" data-cxr-action="dialog-cancel">取消</button>
                <button type="button" class="cxr-btn ${config.danger ? 'cxr-btn-danger' : 'cxr-btn-primary'}" data-cxr-action="dialog-ok">${escapeHtml(config.confirmText || '确定')}</button>
              </div>
            </div>
          </div>`;
        const focusTarget = dialogLayer.querySelector('[data-dialog-input], [data-cxr-action="dialog-ok"]');
        if (focusTarget) {
          setTimeout(() => {
            try { focusTarget.focus(); if (focusTarget.select) focusTarget.select(); } catch (_) {}
          }, 0);
        }
      });
    }

    function closeDialog(value) {
      if (!currentDialog) return;
      const resolve = currentDialog.resolve;
      currentDialog = null;
      dialogLayer.innerHTML = '';
      resolve(value);
    }

    function submitDialog() {
      if (!currentDialog) return;
      let value = true;
      try {
        value = currentDialog.read ? currentDialog.read(dialogLayer) : true;
        const error = currentDialog.validate ? currentDialog.validate(value) : '';
        if (error) {
          const errorNode = dialogLayer.querySelector('[data-dialog-error]');
          if (errorNode) errorNode.textContent = error;
          return;
        }
      } catch (error) {
        const errorNode = dialogLayer.querySelector('[data-dialog-error]');
        if (errorNode) errorNode.textContent = error && error.message ? error.message : String(error);
        return;
      }
      closeDialog(value);
    }

    function promptText(title, defaultValue, placeholder, confirmText = '确定') {
      return openDialog({
        title,
        confirmText,
        bodyHtml: `<input class="cxr-dialog-input" data-dialog-input type="text" maxlength="160" value="${escapeHtml(defaultValue || '')}" placeholder="${escapeHtml(placeholder || '')}" autocomplete="off">`,
        read: root => root.querySelector('[data-dialog-input]').value.trim(),
        validate: value => value ? '' : '名称不能为空'
      });
    }

    function confirmAction(title, message, confirmText = '删除', danger = true) {
      if (typeof options.confirmDelete === 'function') {
        return Promise.resolve(options.confirmDelete({ title, message, confirmText, danger }));
      }
      return openDialog({
        title,
        confirmText,
        danger,
        bodyHtml: `<p>${escapeHtml(message)}</p>`
      });
    }

    function pickFolder(exam) {
      return openDialog({
        title: `移动“${exam.title}”`,
        confirmText: '移到这个文件夹',
        bodyHtml: `<select class="cxr-dialog-select" data-dialog-input>${folderOptionsHtml(library, exam.folderId)}</select>`,
        read: root => root.querySelector('[data-dialog-input]').value,
        validate: value => folderExists(library, value) ? '' : '目标文件夹不存在'
      });
    }

    function renderBreadcrumbs() {
      const path = getFolderPath(library, currentFolderId);
      return path.map((folder, index) => {
        const current = index === path.length - 1;
        const label = `<span class="cxr-crumb${current ? ' is-current' : ''}">${escapeHtml(folder.name)}</span>`;
        const control = current
          ? label
          : `<button type="button" class="cxr-crumb" data-cxr-action="open-folder" data-folder-id="${escapeHtml(folder.id)}">${escapeHtml(folder.name)}</button>`;
        return `${control}${current ? '' : '<span class="cxr-crumb-sep">›</span>'}`;
      }).join('');
    }

    function renderFolderRow(folder) {
      const stats = folderStats(library, folder.id);
      const meta = `${stats.totalExams} 场考试 · ${stats.totalQuestions} 道题${stats.directFolders ? ` · ${stats.directFolders} 个子文件夹` : ''}`;
      return `
        <div class="cxr-row">
          <button type="button" class="cxr-row-main" data-cxr-action="open-folder" data-folder-id="${escapeHtml(folder.id)}">
            <span class="cxr-row-icon cxr-folder-icon">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H10l2 2h6.5A2.5 2.5 0 0 1 21 9.5v8A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5z"/></svg>
            </span>
            <span class="cxr-row-copy">
              <span class="cxr-row-title">${escapeHtml(folder.name)}</span>
              <span class="cxr-row-meta">${meta}</span>
            </span>
          </button>
          <div class="cxr-row-actions">
            <button type="button" class="cxr-link-btn" data-cxr-action="rename-folder" data-folder-id="${escapeHtml(folder.id)}">重命名</button>
            <button type="button" class="cxr-link-btn cxr-link-danger" data-cxr-action="delete-folder" data-folder-id="${escapeHtml(folder.id)}">删除</button>
            <span class="cxr-row-chevron" aria-hidden="true">›</span>
          </div>
        </div>`;
    }

    function renderExamRow(exam) {
      const progress = getExamProgress(exam);
      const percent = progress.total ? Math.round(progress.revealed / progress.total * 100) : 0;
      const sourceMeta = extractionSourceMeta(exam.extractionSource, exam.sourceUrl);
      const sourceLabel = sourceMeta.label;
      const answerMeta = progress.missing
        ? `<b>${progress.official}</b> 题有官方答案 · ${progress.missing} 题仅题目`
        : `全部 <b>${progress.official}</b> 题有官方答案`;
      return `
        <div class="cxr-row">
          <button type="button" class="cxr-row-main" data-cxr-action="open-exam" data-exam-id="${escapeHtml(exam.id)}">
            <span class="cxr-row-icon cxr-exam-icon">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3.5h10a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2Z"/><path d="M8.5 9h7M8.5 13h7M8.5 17h4.5"/></svg>
            </span>
            <span class="cxr-row-copy">
              <span class="cxr-row-title">${escapeHtml(exam.title)}</span>
              <span class="cxr-row-meta">${exam.questions.length} 题 · ${answerMeta} · ${sourceLabel} · 加入于 ${escapeHtml(formatTimestamp(exam.addedAt))}</span>
            </span>
          </button>
          <div class="cxr-row-progress" title="已核对 ${progress.revealed} / ${progress.total} 题">
            <div class="cxr-progress-text"><span>已核对</span><strong>${progress.revealed} / ${progress.total}</strong></div>
            <div class="cxr-progress-track"><div class="cxr-progress-fill" style="width:${percent}%"></div></div>
          </div>
          <div class="cxr-row-actions">
            <button type="button" class="cxr-link-btn cxr-link-primary" data-cxr-action="open-exam" data-exam-id="${escapeHtml(exam.id)}">刷题</button>
            <button type="button" class="cxr-link-btn" data-cxr-action="move-exam" data-exam-id="${escapeHtml(exam.id)}">移动</button>
            <button type="button" class="cxr-link-btn" data-cxr-action="rename-exam" data-exam-id="${escapeHtml(exam.id)}">改名</button>
            <button type="button" class="cxr-link-btn cxr-link-danger" data-cxr-action="delete-exam" data-exam-id="${escapeHtml(exam.id)}">删除</button>
          </div>
        </div>`;
    }

    function renderLibraryMarkup() {
      const contents = listFolderContents(library, currentFolderId);
      const stats = folderStats(library, currentFolderId);
      const totalQuestions = library.exams.reduce((sum, exam) => sum + exam.questions.length, 0);
      const rows = [
        ...contents.folders.map(renderFolderRow),
        ...contents.exams.map(renderExamRow)
      ].join('');
      const empty = !rows;
      const defaultLabel = folderPathLabel(library, library.defaultFolderId);
      return `
        <section class="cxr-overlay cxr-library">
          <header class="cxr-lib-header">
            <div class="cxr-lib-brand">
              <span class="cxr-lib-logo"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H12v17H6.5A2.5 2.5 0 0 1 4 17.5z"/><path d="M20 5.5A2.5 2.5 0 0 0 17.5 3H12v17h5.5a2.5 2.5 0 0 0 2.5-2.5z"/></svg></span>
              <div><strong>复习库</strong><small>本地保存 · 不自动清理，只由你手动删除</small></div>
            </div>
            <div class="cxr-lib-tools">
              <label class="cxr-default-picker" title="新考试加入复习库时默认放到这里">
                <span>新考试默认加入</span>
                <select data-cxr-role="default-folder" aria-label="新考试默认加入文件夹">${folderOptionsHtml(library, library.defaultFolderId)}</select>
              </label>
              <button type="button" class="cxr-btn cxr-btn-primary" data-cxr-action="new-folder">＋ 新建文件夹</button>
              <button type="button" class="cxr-btn" data-cxr-action="close-overlay">${options.standalone ? '关闭标签页' : '关闭'}</button>
            </div>
          </header>
          <div class="cxr-lib-nav">
            <nav class="cxr-breadcrumbs" aria-label="文件夹位置">${renderBreadcrumbs()}</nav>
            <div class="cxr-lib-summary">本层 ${contents.folders.length} 个文件夹、${contents.exams.length} 场考试 · 全库 ${library.folders.length} 个文件夹、${library.exams.length} 场考试、${totalQuestions} 道题</div>
          </div>
          <main class="cxr-lib-body">
            <div class="cxr-lib-panel">
              ${empty ? `
                <div class="cxr-empty">
                  <span class="cxr-empty-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H10l2 2h6.5A2.5 2.5 0 0 1 21 9.5v8A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5z"/></svg></span>
                  <h3>${currentFolderId === ROOT_ID ? '总文件夹还是空的' : '这个文件夹还是空的'}</h3>
                  <p>${currentFolderId === ROOT_ID
                    ? `先新建 Linux操作系统 等文件夹来整理考试；在考试页面点击“加入复习库”，新考试默认会放进“${escapeHtml(defaultLabel)}”。`
                    : '可以在考试页面点击“加入复习库”，新考试会进入默认文件夹；也可以回到题库，把已有考试移动到这里。'}</p>
                  <button type="button" class="cxr-btn cxr-btn-primary" data-cxr-action="new-folder">＋ 在当前文件夹新建子文件夹</button>
                </div>` : rows}
            </div>
          </main>
        </section>`;
    }

    function renderOption(question, option, index, questionIndex) {
      const letters = responseLetters(question);
      const selected = letters.includes(option.letter);
      const revealed = isAnswerRevealed(question);
      const official = revealed ? answerToLetters(question) : [];
      const classes = ['cxr-option'];
      if (selected) classes.push('is-selected');
      if (revealed && official.includes(option.letter)) classes.push('is-correct');
      if (revealed && selected && official.length && !official.includes(option.letter)) classes.push('is-wrong');
      return `
        <button type="button" class="${classes.join(' ')}" data-cxr-action="select-option" data-index="${questionIndex}" data-letter="${escapeHtml(option.letter)}"${revealed ? ' disabled' : ''}>
          <span class="cxr-option-letter">${escapeHtml(option.letter)}</span>
          <span class="cxr-option-content">${contentHtml(option.content, option.text)}</span>
        </button>`;
    }

    function renderQuestionCard(question, index) {
      const hasOfficial = hasOfficialAnswer(question);
      const revealed = isAnswerRevealed(question);
      const answered = hasResponse(question);
      const result = resultPresentation(question);
      const stateLabel = !hasOfficial
        ? (answered ? '已作答 · 无官方答案' : '仅题目 · 无官方答案')
        : (revealed
          ? (result ? result.label : '已核对')
          : (answered ? '已作答 · 答案未查看' : '未作答'));
      const stateClass = revealed ? ' is-revealed' : (answered ? ' is-answered' : '');
      const choices = isChoiceType(question.type) && question.options.length > 0;
      const answerValue = choices ? '' : responseText(question);
      const optionsHtml = choices
        ? `<div class="cxr-options">${question.options.map(option => renderOption(question, option, index, index)).join('')}</div>`
        : `<textarea class="cxr-answer-input" data-cxr-answer-input data-index="${index}" placeholder="在这里写下你的答案（只保存在本机复习库）"${revealed ? ' disabled' : ''}>${escapeHtml(answerValue)}</textarea>`;
      let actions = '';
      if (!revealed) {
        actions = hasOfficial ? `
          <div class="cxr-q-actions">
            <button type="button" class="cxr-btn cxr-btn-primary cxr-reveal-btn" data-cxr-action="reveal-question" data-index="${index}">查看本题答案</button>
            <span class="cxr-action-hint">无需先作答；只会展开当前题</span>
          </div>` : '';
      } else {
        const canSelf = hasOfficialAnswer(question) && answered && question.practice.result === 'self';
        const selfButtons = canSelf ? `
          <button type="button" class="cxr-btn cxr-self-btn${question.practice.selfResult === 'correct' ? ' is-active is-correct' : ''}" data-cxr-action="self-mark" data-index="${index}" data-verdict="correct">我答对了</button>
          <button type="button" class="cxr-btn cxr-self-btn${question.practice.selfResult === 'wrong' ? ' is-active is-wrong' : ''}" data-cxr-action="self-mark" data-index="${index}" data-verdict="wrong">我答错了</button>` : '';
        const nextButton = index < currentExamQuestions().length - 1
          ? `<button type="button" class="cxr-btn" data-cxr-action="next-question" data-index="${index}">下一题 →</button>` : '';
        actions = `
          <div class="cxr-q-actions">
            <span class="cxr-q-result ${result ? result.cls : ''}">${escapeHtml(result ? result.label : '已核对')}</span>
            ${selfButtons}
            <button type="button" class="cxr-btn" data-cxr-action="redo-question" data-index="${index}">重做本题</button>
            ${nextButton}
          </div>`;
      }
      let answerPanel = '';
      if (revealed) {
        const official = hasOfficialAnswer(question);
        const officialHtml = official
          ? contentHtml(question.correctAnswerContent, question.correctAnswer)
          : '加入复习库时没有提取到官方正确答案，这道题只保存了题目。';
        let compareLine = '';
        if (official && answered) {
          const yourAnswer = choices ? responseLetters(question).join('、') : responseText(question);
          const officialText = question.correctAnswer || plainContent(question.correctAnswerContent) || '见上方答案';
          compareLine = `<div class="cxr-answer-compare">你的作答：${escapeHtml(yourAnswer)}<br>官方答案：${escapeHtml(officialText)}</div>`;
        }
        const explanation = question.explanation
          ? `<div class="cxr-answer-explanation"><strong>解析：</strong>${escapeHtml(question.explanation).replace(/\n/g, '<br>')}</div>` : '';
        answerPanel = `
          <div class="cxr-answer-panel${official ? '' : ' is-missing'}">
            <div class="cxr-answer-title">${official ? '官方正确答案' : '未提取到官方答案'}</div>
            <div class="cxr-answer-content">${officialHtml}</div>
            ${compareLine}
            ${explanation}
          </div>`;
      }
      return `
        <article class="cxr-question" id="cxr-question-${index}" data-qindex="${index}">
          <div class="cxr-q-head">
            <span class="cxr-q-number">${index + 1}.</span>
            <span class="cxr-q-type">（${escapeHtml(TYPE_LABELS[question.type] || question.type)}）</span>
            <span class="cxr-q-state${stateClass}">${escapeHtml(stateLabel)}</span>
          </div>
          <div class="cxr-stem">${contentHtml(question.stemContent, question.stem)}</div>
          ${optionsHtml}
          ${actions}
          ${answerPanel}
        </article>`;
    }

    function currentExamQuestions() {
      const exam = getExam(library, currentExamId);
      return exam ? exam.questions : [];
    }

    function renderNumberButton(question, index) {
      const answered = hasResponse(question);
      const revealed = isAnswerRevealed(question);
      const classes = ['cxr-number-btn'];
      if (index === currentQuestionIndex) classes.push('is-current');
      if (answered && !revealed) classes.push('is-answered');
      if (revealed) {
        const result = resultPresentation(question);
        if (result && result.cls === 'correct') classes.push('is-correct');
        else if (result && result.cls === 'wrong') classes.push('is-wrong');
        else classes.push('is-checked');
      }
      return `<button type="button" class="${classes.join(' ')}" data-cxr-action="jump-question" data-index="${index}" title="第 ${index + 1} 题">${index + 1}</button>`;
    }

    function renderPracticeMarkup() {
      const exam = getExam(library, currentExamId);
      if (!exam) return renderLibraryMarkup();
      const progress = getExamProgress(exam);
      const sourceMeta = extractionSourceMeta(exam.extractionSource, exam.sourceUrl);
      const sourceIsNative = sourceMeta.viaApi;
      const sourceLabel = sourceMeta.label;
      const sourceClass = sourceIsNative ? 'is-native' : 'is-page';
      const sourceTitle = sourceMeta.viaApi
        ? sourceMeta.kindLabel === '作业'
          ? '题目来源：学习通作业原生接口只读读取'
          : '题目来源：学习通考试作答页原生整卷接口'
        : `题目来源：学习通${sourceMeta.kindLabel}页面内容读取（接口未返回可用题目时自动回退）`;
      const originalExamUrl = safeExternalUrl(exam.sourceUrl);
      const originalExamLink = originalExamUrl
        ? `<a class="cxr-top-original" href="${escapeHtml(originalExamUrl)}" target="_blank" rel="noopener noreferrer" title="在新标签页打开原学习通考试页面">返回原考试 ↗</a>`
        : '';
      const layoutClasses = ['cxr-practice-layout'];
      if (leftSidebarCollapsed) layoutClasses.push('is-left-collapsed');
      if (rightSidebarCollapsed) layoutClasses.push('is-right-collapsed');
      const typeOrder = normalizeTypeOrder(exam.typeOrder, exam.questions);
      const groups = typeOrder.map((type, groupIndex) => {
        const numbered = exam.questions
          .map((question, index) => ({ question, index }))
          .filter(item => item.question.type === type);
        if (!numbered.length) return '';
        return `
          <div class="cxr-card-group">
            <h4>${CN_NUMBERS[groupIndex] || groupIndex + 1}、${escapeHtml(TYPE_LABELS[type] || type)} <span>（${numbered.length} 题）</span></h4>
            <div class="cxr-number-grid">${numbered.map(item => renderNumberButton(item.question, item.index)).join('')}</div>
          </div>`;
      }).join('');
      return `
        <section class="cxr-overlay cxr-practice">
          <header class="cxr-practice-top">
            <div class="cxr-top-left">
              <button type="button" class="cxr-top-back" data-cxr-action="back-to-library">← 返回复习库</button>
              ${originalExamLink}
            </div>
            <div class="cxr-top-title"><strong>${escapeHtml(exam.title)}</strong><span class="cxr-top-mode">复习模式</span><span class="cxr-top-source ${sourceClass}" title="${escapeHtml(sourceTitle)}">来源：${sourceLabel}</span></div>
            <div class="cxr-top-right">
              <button type="button" class="cxr-top-end" data-cxr-action="end-review">结束复习</button>
            </div>
          </header>
          <div class="${layoutClasses.join(' ')}">
            <aside class="cxr-practice-left" id="cxr-practice-left">
              <h2>${escapeHtml(exam.title)}</h2>
              <div class="cxr-mode-card">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4h14v16H5z"/><path d="M8.5 9h7M8.5 13h5"/></svg>
                <div>复习模式<small>不计时，不会提交到学习通</small></div>
              </div>
              <div class="cxr-practice-stats">
                <div class="cxr-practice-stat"><span>题目来源</span><strong class="cxr-source-value ${sourceClass}" title="${escapeHtml(sourceTitle)}">${sourceLabel}</strong></div>
                <div class="cxr-practice-stat"><span>题目总数</span><strong>${progress.total}</strong></div>
                <div class="cxr-practice-stat"><span>有官方答案</span><strong>${progress.official}</strong></div>
                <div class="cxr-practice-stat"><span>已作答</span><strong data-cxr-counter="answered">${progress.answered}</strong></div>
                <div class="cxr-practice-stat"><span>已核对</span><strong data-cxr-counter="revealed">${progress.revealed}</strong></div>
                <div class="cxr-practice-stat"><span>核对正确</span><strong data-cxr-counter="correct">${progress.correct}</strong></div>
                <div class="cxr-practice-stat"><span>核对错误</span><strong data-cxr-counter="wrong">${progress.wrong}</strong></div>
              </div>
              <div class="cxr-left-note">所有答案和解析默认隐藏。只有收录到官方答案的题才显示“查看本题答案”，无需先作答，点击只会打开这一题；下一题仍然隐藏。</div>
            </aside>
            <main class="cxr-practice-main">
              <div class="cxr-practice-main-inner">
                ${exam.questions.map((question, index) => renderQuestionCard(question, index)).join('')}
              </div>
            </main>
            <aside class="cxr-practice-side" id="cxr-practice-side">
              <div class="cxr-side-top">
                <div class="cxr-legend">
                  <span class="current"><i></i>当前题目</span>
                  <span class="answered"><i></i>已作答</span>
                  <span class="correct"><i></i>核对正确</span>
                  <span class="wrong"><i></i>核对错误</span>
                </div>
                <div class="cxr-side-title">答题卡</div>
              </div>
              <div class="cxr-answer-card-scroll">
                ${groups}
                <div class="cxr-side-title" style="margin-top:20px">复习进度</div>
                <div class="cxr-row-meta" style="white-space:normal;margin-top:7px">已有 ${progress.official} 题带官方答案${progress.missing ? `，${progress.missing} 题只保存了题目` : ''}。已核对 ${progress.revealed} / ${progress.total} 题。</div>
              </div>
            </aside>
            <button type="button" class="cxr-side-handle cxr-side-handle-left" data-cxr-action="toggle-left-sidebar" aria-controls="cxr-practice-left" aria-expanded="${leftSidebarCollapsed ? 'false' : 'true'}" aria-label="${leftSidebarCollapsed ? '展开左栏' : '收起左栏'}" title="${leftSidebarCollapsed ? '展开左栏' : '收起左栏'}">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${leftSidebarCollapsed ? 'm9 6 6 6-6 6' : 'm15 6-6 6 6 6'}"/></svg>
            </button>
            <button type="button" class="cxr-side-handle cxr-side-handle-right" data-cxr-action="toggle-right-sidebar" aria-controls="cxr-practice-side" aria-expanded="${rightSidebarCollapsed ? 'false' : 'true'}" aria-label="${rightSidebarCollapsed ? '展开右栏' : '收起右栏'}" title="${rightSidebarCollapsed ? '展开右栏' : '收起右栏'}">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${rightSidebarCollapsed ? 'm15 6-6 6 6 6' : 'm9 6 6 6-6 6'}"/></svg>
            </button>
          </div>
        </section>`;
    }

    function renderDockState() {
      renderDock();
    }

    function renderPractice(options = {}) {
      const preserveScroll = options.preserveScroll === true;
      const oldMain = shadow.querySelector('.cxr-practice-main');
      const oldScroll = preserveScroll && oldMain ? oldMain.scrollTop : 0;
      stage.innerHTML = renderPracticeMarkup();
      const main = shadow.querySelector('.cxr-practice-main');
      if (main) {
        main.style.scrollBehavior = 'auto';
        main.scrollTop = preserveScroll ? oldScroll : 0;
        main.style.scrollBehavior = '';
      }
    }

    function render() {
      if (view === 'library') stage.innerHTML = renderLibraryMarkup();
      else if (view === 'practice') {
        if (!getExam(library, currentExamId)) {
          view = 'library';
          currentFolderId = ROOT_ID;
          stage.innerHTML = renderLibraryMarkup();
        } else {
          renderPractice({ preserveScroll: false });
        }
      } else {
        stage.innerHTML = '';
      }
      renderDockState();
    }

    function refreshDock() {
      renderDock();
    }

    function updateCurrentNumber() {
      const buttons = shadow.querySelectorAll('.cxr-number-btn');
      buttons.forEach(button => button.classList.toggle('is-current', Number(button.dataset.index) === currentQuestionIndex));
    }

    function scrollToQuestion(index, smooth = true) {
      const questions = currentExamQuestions();
      if (index < 0 || index >= questions.length) return;
      currentQuestionIndex = index;
      updateCurrentNumber();
      const main = shadow.querySelector('.cxr-practice-main');
      const card = shadow.querySelector(`#cxr-question-${index}`);
      if (main && card) {
        const top = Math.max(0, card.offsetTop - main.offsetTop - 18);
        if (smooth && typeof main.scrollTo === 'function') main.scrollTo({ top, behavior: 'smooth' });
        else main.scrollTop = top;
      }
    }

    function updateCurrentFromScroll() {
      const main = shadow.querySelector('.cxr-practice-main');
      if (!main) return;
      const viewport = main.getBoundingClientRect();
      const targetY = viewport.top + Math.min(170, viewport.height * 0.32);
      let bestIndex = currentQuestionIndex;
      let bestDistance = Infinity;
      shadow.querySelectorAll('.cxr-question').forEach(card => {
        const rect = card.getBoundingClientRect();
        if (rect.bottom < viewport.top + 8 || rect.top > viewport.bottom - 8) return;
        const distance = Math.abs(Math.min(Math.max(targetY, rect.top), rect.bottom) - targetY);
        if (distance < bestDistance) {
          bestDistance = distance;
          bestIndex = Number(card.dataset.qindex);
        }
      });
      if (bestIndex !== currentQuestionIndex) {
        currentQuestionIndex = bestIndex;
        updateCurrentNumber();
      }
    }

    function updatePracticeCounters() {
      const exam = getExam(library, currentExamId);
      if (!exam) return;
      const progress = getExamProgress(exam);
      shadow.querySelectorAll('[data-cxr-counter]').forEach(node => {
        const key = node.dataset.cxrCounter;
        if (Object.prototype.hasOwnProperty.call(progress, key)) node.textContent = String(progress[key]);
      });
    }

    function syncQuestionDom(index) {
      const questions = currentExamQuestions();
      const question = questions[index];
      if (!question) return;
      const card = shadow.querySelector(`#cxr-question-${index}`);
      if (card) {
        const badge = card.querySelector('.cxr-q-state');
        if (badge) {
          const answered = hasResponse(question);
          badge.textContent = !hasOfficialAnswer(question)
            ? (answered ? '已作答 · 无官方答案' : '仅题目 · 无官方答案')
            : (answered ? '已作答 · 答案未查看' : '未作答');
          badge.classList.toggle('is-answered', answered);
          badge.classList.remove('is-revealed');
        }
      }
      const numberButton = shadow.querySelector(`.cxr-number-btn[data-index="${index}"]`);
      if (numberButton) {
        const temp = document.createElement('span');
        temp.innerHTML = renderNumberButton(question, index);
        const fresh = temp.firstElementChild;
        numberButton.className = fresh.className;
      }
      updatePracticeCounters();
    }

    async function addCurrentExam() {
      if (addBusy) return;
      if (typeof options.extractExam !== 'function') {
        toast('当前脚本没有接入考试提取功能', 'error');
        return;
      }
      addBusy = true;
      refreshDock();
      try {
        const payload = await options.extractExam();
        loadLibrary();
        const result = addOrUpdateExam(library, {
          ...payload,
          folderId: library.defaultFolderId
        }, { now: options.now(), makeId: options.makeId });
        library = result.library;
        if (!saveNow()) return;
        lastAddedExamId = result.exam.id;
        const folderLabel = folderPathLabel(library, result.exam.folderId);
        let message = result.isNew
          ? `已加入复习库：${folderLabel} / ${result.exam.title}`
          : `已更新原有考试：${result.exam.title}`;
        const imageFailed = Number(payload.imageFailed || 0);
        if (imageFailed > 0) message += `（${imageFailed} 张图片未能离线保存）`;
        if (payload.answerNote) message += `；${payload.answerNote}`;
        toast(message, 'success', 5000);
      } catch (error) {
        toast(`加入失败：${error && error.message ? error.message : error}`, 'error', 5400);
      } finally {
        addBusy = false;
        refreshDock();
      }
    }

    async function handleAction(action, target) {
      if (!action) return;
      if (action === 'dialog-cancel') { closeDialog(null); return; }
      if (action === 'dialog-ok') { submitDialog(); return; }
      if (action === 'add-exam') { await addCurrentExam(); return; }
      if (action === 'open-latest-exam') {
        loadLibrary();
        renderDock();
        const latest = dockLatestExam();
        if (!latest) {
          toast('复习库里还没有考试，请先点击“加入复习库”', 'warning', 4200);
          return;
        }
        if (typeof options.openLibraryTab === 'function') {
          const opened = options.openLibraryTab(latest.id);
          if (opened === false) toast('未能打开新标签页，请允许此站点打开弹出窗口后重试', 'warning', 4800);
          return;
        }
        openExam(latest.id);
        return;
      }
      if (action === 'open-library') {
        if (typeof options.openLibraryTab === 'function') {
          const opened = options.openLibraryTab();
          if (opened === false) toast('未能打开新标签页，请允许此站点打开弹出窗口后重试', 'warning', 4800);
          return;
        }
        loadLibrary();
        currentFolderId = ROOT_ID;
        currentExamId = '';
        view = 'library';
        render();
        return;
      }
      if (action === 'close-overlay') {
        if (saveTimer) saveNow();
        if (typeof options.closeLibraryTab === 'function') {
          options.closeLibraryTab();
          return;
        }
        view = 'idle';
        currentExamId = '';
        render();
        return;
      }
      if (action === 'open-folder') {
        const id = target.dataset.folderId || ROOT_ID;
        currentFolderId = folderExists(library, id) ? id : ROOT_ID;
        view = 'library';
        render();
        return;
      }
      if (action === 'new-folder') {
        const name = await promptText('新建文件夹', '', '例如：Linux操作系统', '新建');
        if (name === null) return;
        try {
          const folder = createFolder(library, currentFolderId, name, { now: options.now(), id: options.makeId('folder') });
          if (saveNow()) {
            render();
            toast(`已新建文件夹：${folder.name}`, 'success');
          }
        } catch (error) { toast(error.message, 'warning'); }
        return;
      }
      if (action === 'rename-folder') {
        const folder = getFolder(library, target.dataset.folderId);
        if (!folder || folder.id === ROOT_ID) return;
        const name = await promptText('重命名文件夹', folder.name, '文件夹名称', '保存');
        if (name === null) return;
        try {
          renameFolder(library, folder.id, name, options.now());
          if (saveNow()) { render(); toast('文件夹已重命名', 'success'); }
        } catch (error) { toast(error.message, 'warning'); }
        return;
      }
      if (action === 'delete-folder') {
        const folder = getFolder(library, target.dataset.folderId);
        if (!folder || folder.id === ROOT_ID) return;
        if (folderHasContents(library, folder.id)) {
          toast('文件夹里还有内容，请先移走或删除里面的考试和子文件夹', 'warning', 4200);
          return;
        }
        const confirmed = await confirmAction('删除文件夹', `确定手动删除文件夹“${folder.name}”吗？\n删除后不可恢复。`, '确认删除');
        if (!confirmed) return;
        try {
          deleteFolder(library, folder.id);
          if (saveNow()) { render(); toast('文件夹已删除', 'success'); }
        } catch (error) { toast(error.message, 'warning'); }
        return;
      }
      if (action === 'open-exam') {
        const exam = getExam(library, target.dataset.examId);
        if (!exam) return;
        currentFolderId = exam.folderId;
        currentExamId = exam.id;
        currentQuestionIndex = 0;
        view = 'practice';
        render();
        return;
      }
      if (action === 'move-exam') {
        const exam = getExam(library, target.dataset.examId);
        if (!exam) return;
        const targetFolderId = await pickFolder(exam);
        if (targetFolderId === null || targetFolderId === exam.folderId) return;
        try {
          moveExam(library, exam.id, targetFolderId, options.now());
          if (saveNow()) { render(); toast(`已移动到：${folderPathLabel(library, targetFolderId)}`, 'success'); }
        } catch (error) { toast(error.message, 'warning'); }
        return;
      }
      if (action === 'rename-exam') {
        const exam = getExam(library, target.dataset.examId);
        if (!exam) return;
        const title = await promptText('重命名考试', exam.title, '考试名称', '保存');
        if (title === null) return;
        try {
          renameExam(library, exam.id, title, options.now());
          if (saveNow()) { render(); toast('考试已重命名', 'success'); }
        } catch (error) { toast(error.message, 'warning'); }
        return;
      }
      if (action === 'delete-exam') {
        const exam = getExam(library, target.dataset.examId);
        if (!exam) return;
        const progress = getExamProgress(exam);
        const confirmed = await confirmAction('删除考试', `确定手动删除“${exam.title}”吗？\n这场考试有 ${progress.total} 道题，题库和刷题记录会一起删除，且不可恢复。`, '确认删除');
        if (!confirmed) return;
        try {
          deleteExam(library, exam.id);
          if (saveNow()) { render(); toast('考试已删除', 'success'); }
        } catch (error) { toast(error.message, 'warning'); }
        return;
      }
      if (action === 'back-to-library' || action === 'end-review') {
        if (saveTimer) saveNow();
        currentExamId = '';
        view = 'library';
        render();
        return;
      }
      if (action === 'toggle-left-sidebar' || action === 'toggle-right-sidebar') {
        if (action === 'toggle-left-sidebar') leftSidebarCollapsed = !leftSidebarCollapsed;
        else rightSidebarCollapsed = !rightSidebarCollapsed;
        renderPractice({ preserveScroll: true });
        const nextFocus = shadow.querySelector(`[data-cxr-action="${action}"]`);
        if (nextFocus) {
          try { nextFocus.focus({ preventScroll: true }); } catch (_) {}
        }
        return;
      }
      if (action === 'select-option') {
        const index = Number(target.dataset.index);
        const exam = getExam(library, currentExamId);
        const question = exam && exam.questions[index];
        if (!question || isAnswerRevealed(question) || !isChoiceType(question.type)) return;
        const letter = text(target.dataset.letter).toUpperCase();
        const selected = responseLetters(question);
        if (question.type === '多选') {
          question.practice.response = selected.includes(letter)
            ? selected.filter(item => item !== letter)
            : [...selected, letter].sort();
        } else {
          question.practice.response = [letter];
        }
        saveNow();
        renderPractice({ preserveScroll: true });
        return;
      }
      if (action === 'reveal-question') {
        const index = Number(target.dataset.index);
        const exam = getExam(library, currentExamId);
        const question = exam && exam.questions[index];
        if (!question || !hasOfficialAnswer(question) || isAnswerRevealed(question)) return;
        const result = gradeQuestion(question);
        question.practice.revealed = true;
        question.practice.result = result.status;
        if (result.status !== 'self') question.practice.selfResult = null;
        saveNow();
        renderPractice({ preserveScroll: true });
        return;
      }
      if (action === 'self-mark') {
        const index = Number(target.dataset.index);
        const verdict = target.dataset.verdict;
        const exam = getExam(library, currentExamId);
        const question = exam && exam.questions[index];
        if (!question || !isAnswerRevealed(question) || !['correct', 'wrong'].includes(verdict)) return;
        if (!hasResponse(question) || question.practice.result !== 'self') return;
        question.practice.selfResult = verdict;
        saveNow();
        renderPractice({ preserveScroll: true });
        return;
      }
      if (action === 'redo-question') {
        const index = Number(target.dataset.index);
        const exam = getExam(library, currentExamId);
        const question = exam && exam.questions[index];
        if (!question) return;
        question.practice = {
          response: isChoiceType(question.type) ? [] : '',
          revealed: false,
          result: null,
          selfResult: null
        };
        saveNow();
        renderPractice({ preserveScroll: true });
        return;
      }
      if (action === 'jump-question') {
        scrollToQuestion(Number(target.dataset.index), true);
        return;
      }
      if (action === 'next-question') {
        scrollToQuestion(Number(target.dataset.index) + 1, true);
      }
    }

    shadow.addEventListener('click', event => {
      const target = event.target && typeof event.target.closest === 'function'
        ? event.target.closest('[data-cxr-action]') : null;
      if (!target) return;
      event.preventDefault();
      void handleAction(target.dataset.cxrAction, target);
    });

    shadow.addEventListener('change', event => {
      const select = event.target && typeof event.target.closest === 'function'
        ? event.target.closest('[data-cxr-role="default-folder"]') : null;
      if (!select) return;
      try {
        setDefaultFolder(library, select.value);
        if (saveNow()) toast(`新考试默认加入：${folderPathLabel(library, select.value)}`, 'success');
      } catch (error) {
        toast(error.message, 'warning');
        render();
      }
    });

    shadow.addEventListener('input', event => {
      const field = event.target && typeof event.target.closest === 'function'
        ? event.target.closest('[data-cxr-answer-input]') : null;
      if (!field) return;
      const index = Number(field.dataset.index);
      const question = currentExamQuestions()[index];
      if (!question || isAnswerRevealed(question)) return;
      question.practice.response = field.value;
      scheduleSave();
      syncQuestionDom(index);
    });

    shadow.addEventListener('scroll', event => {
      const target = event.target;
      if (!target || typeof target.classList !== 'function' || !target.classList.contains('cxr-practice-main')) return;
      if (scrollFrame) return;
      scrollFrame = (global.requestAnimationFrame || (callback => setTimeout(callback, 16)))(() => {
        scrollFrame = 0;
        updateCurrentFromScroll();
      });
    }, true);

    shadow.addEventListener('keydown', event => {
      if (!currentDialog) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        closeDialog(null);
      } else if (event.key === 'Enter' && event.target && event.target.matches && event.target.matches('input[data-dialog-input]')) {
        event.preventDefault();
        submitDialog();
      }
    });

    loadLibrary();
    renderDock();
    restoreDockPosition();
    bindDockDrag();
    if (win && typeof win.addEventListener === 'function') win.addEventListener('resize', handleViewportResize);

    function openExam(examId) {
      loadLibrary();
      const exam = getExam(library, examId);
      if (!exam) {
        currentFolderId = ROOT_ID;
        currentExamId = '';
        view = 'library';
        render();
        toast('找不到要打开的考试，已回到复习库', 'warning', 4200);
        return false;
      }
      currentFolderId = exam.folderId;
      currentExamId = exam.id;
      currentQuestionIndex = 0;
      view = 'practice';
      render();
      return true;
    }

    return {
      openExam,
      openLibrary() {
        loadLibrary();
        currentFolderId = ROOT_ID;
        currentExamId = '';
        view = 'library';
        render();
      },
      close() {
        if (saveTimer) saveNow();
        view = 'idle';
        currentExamId = '';
        render();
      },
      destroy() {
        if (saveTimer) saveNow();
        if (win && typeof win.removeEventListener === 'function') win.removeEventListener('resize', handleViewportResize);
        host.remove();
      },
      getState() {
        return { view, currentFolderId, currentExamId, currentQuestionIndex, library: cloneJson(library) };
      }
    };
  }

  const model = {
    ROOT_ID,
    LIBRARY_SCHEMA_VERSION,
    TYPE_ORDER,
    TYPE_LABELS,
    text,
    cleanLine,
    escapeHtml,
    hashText,
    defaultId,
    normalizeContent,
    hasRichContent,
    plainContent,
    normalizeLibrary,
    createEmptyLibrary,
    folderExists,
    getFolder,
    getFolderPath,
    folderPathLabel,
    childrenFolders,
    createFolder,
    renameFolder,
    folderHasContents,
    deleteFolder,
    listAllFolders,
    folderStats,
    moveExam,
    renameExam,
    deleteExam,
    setDefaultFolder,
    addOrUpdateExam,
    listFolderContents,
    getExam,
    latestAddedExam,
    isChoiceType,
    answerToLetters,
    responseLetters,
    responseText,
    hasResponse,
    hasOfficialAnswer,
    isAnswerRevealed,
    gradeQuestion,
    getExamProgress,
    formatTimestamp
  };

  const api = { model, createReviewApp };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.CxrReviewCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
