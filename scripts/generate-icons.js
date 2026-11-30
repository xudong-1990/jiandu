/**
 * 由 build/icon.svg 生成各平台图标：
 * - build/icon.png   1024×1024，electron-builder 自动转成 mac icns / win ico
 * - build/icon.ico   多尺寸 Windows 图标，窗口与安装包使用
 * - src/renderer/icon.svg / favicon.ico  Web 页面 favicon
 */
const fs = require('fs/promises');
const path = require('path');
const sharp = require('sharp');

const root = path.join(__dirname, '..');
const svgPath = path.join(root, 'build', 'icon.svg');
const smallSvgPath = path.join(root, 'build', 'icon-small.svg');
const icoSizes = [16, 24, 32, 48, 64, 128, 256];

function makeIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);

  const entries = [];
  let offset = header.length + images.length * 16;
  for (const { size, buffer } of images) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size === 256 ? 0 : size, 0);
    entry.writeUInt8(size === 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(buffer.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += buffer.length;
  }
  return Buffer.concat([header, ...entries, ...images.map((x) => x.buffer)]);
}

(async () => {
  const svg = await fs.readFile(svgPath);
  const smallSvg = await fs.readFile(smallSvgPath);
  await fs.mkdir(path.join(root, 'build'), { recursive: true });
  await fs.mkdir(path.join(root, 'src', 'renderer'), { recursive: true });

  await sharp(svg).resize(1024, 1024).png({ compressionLevel: 9 }).toFile(path.join(root, 'build', 'icon.png'));

  const images = [];
  for (const size of icoSizes) {
    // 小尺寸用简化稿：减少笔画噪声，保留竹简、编绳与朱印轮廓
    const source = size <= 32 ? smallSvg : svg;
    const buffer = await sharp(source).resize(size, size).png({ compressionLevel: 9 }).toBuffer();
    images.push({ size, buffer });
  }
  const ico = makeIco(images);
  await fs.writeFile(path.join(root, 'build', 'icon.ico'), ico);
  await fs.writeFile(path.join(root, 'src', 'renderer', 'favicon.ico'), ico);
  await fs.copyFile(svgPath, path.join(root, 'src', 'renderer', 'icon.svg'));

  console.log(`icons generated: build/icon.png, build/icon.ico (${icoSizes.join(', ')}), src/renderer/icon.svg, src/renderer/favicon.ico`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
