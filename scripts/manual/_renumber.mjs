// 一次性工具：把说明书里的图号改成与章节阅读顺序一致（仅改文字，不改图片文件名）。
// 映射：10→6, 11→7, 6→8, 7→9, 8→10, 9→11，其余不变。
import fs from 'node:fs';

const MAP = { '13': '11', '11': '12', '12': '13', '14': '15', '15': '14' };
const files = ['docs/manual/GiteaArchive-manual-zh-CN.md', 'docs/manual/GiteaArchive-manual-en-US.md'];

for (const file of files) {
  let text = fs.readFileSync(file, 'utf8');
  // 第一阶段：老的 6..11 换成占位符，避免互相覆盖
  text = text.replace(/图 (\d+)/g, (m, n) => (MAP[n] ? `图 @@${n}@@` : m));
  text = text.replace(/Figure (\d+)/g, (m, n) => (MAP[n] ? `Figure @@${n}@@` : m));
  // 第二阶段：占位符换成新图号
  text = text.replace(/图 @@(\d+)@@/g, (m, n) => `图 ${MAP[n]}`);
  text = text.replace(/Figure @@(\d+)@@/g, (m, n) => `Figure ${MAP[n]}`);
  fs.writeFileSync(file, text, 'utf8');
  console.log(`renumbered: ${file}`);
}
