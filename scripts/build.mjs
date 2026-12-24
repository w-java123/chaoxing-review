import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const basePath = resolve(root, 'vendor', 'base.user.js');
const corePath = resolve(root, 'src', 'review-core.js');
const nativeExamPath = resolve(root, 'src', 'review-exam-native.js');
const bridgePath = resolve(root, 'src', 'review-bridge.js');
const outputPath = resolve(root, 'chaoxing-review.user.js');
const VERSION = '1.14.0';
const PUBLIC_REPO_URL = 'https://github.com/w-java123/chaoxing-review';
const SCRIPT_RAW_URL = 'https://raw.githubusercontent.com/w-java123/chaoxing-review/master/chaoxing-review.user.js';

function replaceMeta(source, key, value) {
  const pattern = new RegExp(`^// @${key}\\s+.*$`, 'm');
  if (!pattern.test(source)) throw new Error(`找不到用户脚本元数据 @${key}`);
  return source.replace(pattern, `// @${key}${key.length >= 12 ? ' ' : ' '.repeat(13 - key.length)}${value}`);
}

async function readNormalized(path) {
  const source = await readFile(path, 'utf8');
  return source.replace(/\r\n?/g, '\n');
}

let base = await readNormalized(basePath);
const core = await readNormalized(corePath);
const nativeExam = await readNormalized(nativeExamPath);
const bridge = await readNormalized(bridgePath);

base = replaceMeta(base, 'name', '学习通题目导出-本地复习版');
base = replaceMeta(base, 'namespace', 'local.chaoxing-review');
base = replaceMeta(base, 'version', VERSION);
base = replaceMeta(base, 'author', 'suyu, w-java123');
base = replaceMeta(base, 'description', '在原题目导出脚本上增加本地复习库：隐藏旧导出面板，保留可拖动悬浮入口、一键加入并直达刚加入的题库，原生读取考试与作业题目，自动收录官方答案或仅题目，文件夹分层整理，无计时刷题并逐题手动核对答案。');
base = base.replace(/^\/\/ @(?:downloadURL|updateURL|homepageURL|supportURL)\s+.*\r?\n/gm, '');
base = base.replace(
  /^(\/\/ @description\s+.*)$/m,
  [
    '$1',
    `// @homepageURL  ${PUBLIC_REPO_URL}`,
    `// @supportURL   ${PUBLIC_REPO_URL}/issues`,
    `// @downloadURL  ${SCRIPT_RAW_URL}`,
    `// @updateURL    ${SCRIPT_RAW_URL}`
  ].join('\n')
);

const closing = '\n})();';
const closingIndex = base.lastIndexOf(closing);
if (closingIndex < 0) throw new Error('基础脚本末尾结构不符合预期，无法注入复习库模块');

const output = [
  base.slice(0, closingIndex),
  '',
  core.trim(),
  '',
  nativeExam.trim(),
  '',
  bridge.trim(),
  base.slice(closingIndex)
].join('\n');

await writeFile(outputPath, output, 'utf8');
console.log(`已生成 ${outputPath}（${Buffer.byteLength(output, 'utf8')} bytes）`);
