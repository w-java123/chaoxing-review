import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const basePath = resolve(root, 'vendor', 'base.user.js');
const corePath = resolve(root, 'src', 'review-core.js');
const bridgePath = resolve(root, 'src', 'review-bridge.js');
const outputPath = resolve(root, 'chaoxing-review.user.js');

function replaceMeta(source, key, value) {
  const pattern = new RegExp(`^// @${key}\\s+.*$`, 'm');
  if (!pattern.test(source)) throw new Error(`找不到用户脚本元数据 @${key}`);
  return source.replace(pattern, `// @${key}${key.length >= 12 ? ' ' : ' '.repeat(13 - key.length)}${value}`);
}

let base = await readFile(basePath, 'utf8');
const core = await readFile(corePath, 'utf8');
const bridge = await readFile(bridgePath, 'utf8');

base = replaceMeta(base, 'name', '学习通题目导出-本地复习版');
base = replaceMeta(base, 'namespace', 'local.chaoxing-review');
base = replaceMeta(base, 'version', '1.12.0-review.1');
base = replaceMeta(base, 'description', '在原题目导出脚本上增加本地复习库：考试页面一键加入，自动收录官方答案或仅题目，文件夹分层整理，无计时刷题并逐题手动核对答案。');
base = base.replace(/^\/\/ @downloadURL .*\r?\n/m, '');
base = base.replace(/^\/\/ @updateURL .*\r?\n/m, '');

const closing = '\n})();';
const closingIndex = base.lastIndexOf(closing);
if (closingIndex < 0) throw new Error('基础脚本末尾结构不符合预期，无法注入复习库模块');

const output = [
  base.slice(0, closingIndex),
  '',
  '  // ==================== 本地复习库（在基础脚本之后注入） ====================',
  core.trim(),
  '',
  bridge.trim(),
  base.slice(closingIndex)
].join('\n');

await writeFile(outputPath, output, 'utf8');
console.log(`已生成 ${outputPath}（${Buffer.byteLength(output, 'utf8')} bytes）`);
