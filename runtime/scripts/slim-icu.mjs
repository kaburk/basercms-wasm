// php-wasm に同梱の ICU データ（icu.dat、約31MB）から、日本語・英語に要らないものを外した軽い icu.dat を作る
// 使い方: node runtime/scripts/slim-icu.mjs <元の icu.dat> <書き出し先>
//
// ICU の「共通データ」形式（CmnD）を直接読み書きする（icupkg は要らない）
//   [ヘッダ（headerSize バイト）][項目数 uint32][項目ごとに 名前の位置・データの位置 uint32×2][名前…][データ…（16バイト境界）]
//   位置はどれも、項目数の位置からの相対。項目は名前の順に並んでいる（ICU は二分探索する）
import fs from 'node:fs';

// 残すロケール（親をたどる先も含める。en_GB → en_001 → en → root）
const KEEP_LOCALE = /^(root|en|ja)(_[A-Za-z0-9_]+)?$/;
// 残す文字コード変換表（ICU に組み込みの UTF-8・UTF-16・Latin-1・ASCII のほかに、日本語のもの）
const KEEP_CNV = /^(ibm-943_P15A-2003|ibm-943_P130-1999|ibm-33722_P12A_P12A-2004_U2|ibm-33722_P12A_P12A-2009_U2|ibm-33722_P120-1999|ibm-1390_P110-2003|ibm-5348_P100-1997|ibm-1252_P100-2000)\.cnv$/;

export function slimIcu(src) {
  const buf = fs.readFileSync(src);
  const headerSize = buf.readUInt16LE(0);
  if (buf[2] !== 0xda || buf[3] !== 0x27) throw new Error('ICU のデータファイルではありません');
  if (buf.toString('ascii', 4 + 8, 4 + 12) !== 'CmnD') throw new Error('ICU の共通データ（CmnD）ではありません');
  if (buf[4 + 4] !== 0) throw new Error('ビッグエンディアンのデータには未対応です');

  const toc = headerSize;
  const count = buf.readUInt32LE(toc);
  const items = [];
  for (let i = 0; i < count; i++) {
    const nameOff = buf.readUInt32LE(toc + 4 + i * 8);
    const dataOff = buf.readUInt32LE(toc + 8 + i * 8);
    const end = buf.indexOf(0, toc + nameOff);
    items.push({ name: buf.toString('ascii', toc + nameOff, end), dataOff });
  }
  for (let i = 0; i < count; i++) items[i].data = buf.subarray(toc + items[i].dataOff, i + 1 < count ? toc + items[i + 1].dataOff : buf.length);

  const kept = items.filter(({ name }) => keep(name.slice(name.indexOf('/') + 1)));

  // 書き出し：ヘッダはそのまま、目次・名前・データを作り直す
  const tocLen = 4 + kept.length * 8;
  const names = Buffer.concat(kept.map((it) => Buffer.from(`${it.name}\0`, 'ascii')));
  let pos = align16(tocLen + names.length);
  const offsets = kept.map((it) => { const o = pos; pos = align16(pos + it.data.length); return o; });
  const out = Buffer.alloc(headerSize + pos);
  buf.copy(out, 0, 0, headerSize);
  out.writeUInt32LE(kept.length, toc);
  let nameOff = tocLen;
  kept.forEach((it, i) => {
    out.writeUInt32LE(nameOff, toc + 4 + i * 8);
    out.writeUInt32LE(offsets[i], toc + 8 + i * 8);
    nameOff += it.name.length + 1;
    it.data.copy(out, toc + offsets[i]);
  });
  names.copy(out, toc + tocLen);
  return { out, before: count, after: kept.length };
}

/** 項目の名前（"icudt74l/" を外したもの）を見て、残すかどうか */
function keep(rel) {
  const parts = rel.split('/');
  const file = parts.at(-1);
  if (file.endsWith('.cnv')) return KEEP_CNV.test(file);
  if (file.endsWith('.res') && file !== 'res_index.res' && file !== 'pool.res') {
    const base = file.slice(0, -4);
    // ロケールのデータ（af.res、zh_Hant_TW.res など）だけを選ぶ。supplementalData.res などの共通のデータは残す
    if (/^[a-z]{2,3}(_[A-Za-z0-9]*)*$/.test(base) || base === 'root') return KEEP_LOCALE.test(base);
  }
  return true;
}

const align16 = (n) => (n + 15) & ~15;

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const [src, dest] = process.argv.slice(2);
  if (!src || !dest) { console.error('使い方: node slim-icu.mjs <元の icu.dat> <書き出し先>'); process.exit(1); }
  const { out, before, after } = slimIcu(src);
  fs.writeFileSync(dest, out);
  console.log(`icu.dat: ${before}項目 → ${after}項目、${(fs.statSync(src).size / 1048576).toFixed(1)}MB → ${(out.length / 1048576).toFixed(1)}MB`);
}
