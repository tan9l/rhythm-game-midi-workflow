#!/usr/bin/env node
// 零依赖 MIDI 节拍导出工具：将标准 SMF MIDI（Type 0/1）转为按轨道/小节的纯文本拍点表，供 AI 直接排音游谱面。
// 用法：node scripts/midi_dump.mjs <file.mid> [轨道名关键字] [--pitch] [--json] [--bars=1-16]

import fs from 'node:fs';

const args = process.argv.slice(2);
if (!args.length || args.includes('-h') || args.includes('--help')) {
  console.log('用法: node scripts/midi_dump.mjs <file.mid> [轨道名关键字] [--pitch] [--json] [--bars=起始-结束]');
  process.exit(0);
}

const file = args.find(a => !a.startsWith('-'));
const flags = new Set(args.filter(a => a.startsWith('-')));
const filterArg = args.filter(a => !a.startsWith('-'))[1] || '';
const filt = filterArg.toLowerCase();
const showPitch = flags.has('--pitch');
const asJson = flags.has('--json');
const barsFlag = args.find(a => a.startsWith('--bars='));
let barMin = 1, barMax = Infinity;
if (barsFlag) {
  const m = barsFlag.slice(7).match(/^(\d+)(?:-(\d+))?$/);
  if (m) { barMin = +m[1]; barMax = m[2] ? +m[2] : barMin; }
}

const buf = fs.readFileSync(file);
let p = 0;
const rd = n => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + buf[p++]; return v; };
const vlq = () => { let v = 0, b; do { b = buf[p++]; v = (v << 7) | (b & 127); } while (b & 128); return v; };

if (buf.toString('latin1', 0, 4) !== 'MThd') {
  console.error('错误: 不是有效的标准 MIDI 文件 (缺少 MThd 头)');
  process.exit(1);
}
p = 8;
const format = rd(2);
const numTracks = rd(2);
const tpq = rd(2);
if (tpq & 0x8000) {
  console.error('错误: 暂不支持 SMPTE 时间编码，请使用每四分音符 tick (TPQ) 编码');
  process.exit(1);
}
p = 14;

const tempos = [];
const timeSigs = [];
const tracks = [];

for (let t = 0; t < numTracks; t++) {
  if (p + 8 > buf.length) break;
  const id = buf.toString('latin1', p, p + 4);
  p += 4;
  const len = rd(4);
  const end = p + len;
  if (id !== 'MTrk') { p = end; continue; }

  let tick = 0, run = 0, name = '', ch = -1;
  const on = [];
  while (p < end) {
    tick += vlq();
    let st = buf[p];
    if (st & 0x80) { p++; run = st; } else { st = run; }
    const ty = st & 0xf0;
    if (st === 0xff) {
      const mt = buf[p++];
      const l = vlq();
      if (mt === 0x03) name = buf.subarray(p, p + l).toString('utf8').replace(/\0/g, '').trim();
      else if (mt === 0x51 && l === 3) {
        const us = (buf[p] << 16) | (buf[p + 1] << 8) | buf[p + 2];
        tempos.push({ tick, bpm: +(60_000_000 / us).toFixed(2) });
      } else if (mt === 0x58 && l >= 2) {
        timeSigs.push({ tick, num: buf[p], den: 1 << buf[p + 1] });
      }
      p += l;
    } else if (st === 0xf0 || st === 0xf7) {
      p += vlq();
    } else if (ty === 0x90) {
      const k = buf[p++], v = buf[p++];
      ch = st & 15;
      if (v > 0) on.push([tick, k, v, ch]);
    } else if (ty === 0xc0 || ty === 0xd0) {
      p += 1;
    } else {
      p += 2;
    }
  }
  p = end;
  tracks.push({ index: t, name: name || `Track ${t}`, ch, on });
}

const ts = timeSigs[0] || { num: 4, den: 4 };
const beatsPerBar = ts.num * (4 / ts.den);
const bpmList = [...new Set(tempos.map(x => x.bpm))];
const mainBpm = bpmList[0] || 120;
let maxTick = 0;
for (const T of tracks) for (const [tk] of T.on) if (tk > maxTick) maxTick = tk;
const totalBars = Math.ceil((maxTick / tpq) / beatsPerBar);

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const pitchName = k => `${NOTE_NAMES[k % 12]}${Math.floor(k / 12) - 1}`;

const filtered = tracks.filter(T => {
  if (!T.on.length) return false;
  if (!filt) return true;
  const label = `${T.name} ch${T.ch + 1} ${T.ch === 9 ? 'drum drums percussion' : ''}`.toLowerCase();
  return label.includes(filt);
});

const result = {
  file,
  format,
  tpq,
  bpm: mainBpm,
  tempoChanges: tempos.length > 1 ? tempos : undefined,
  timeSig: `${ts.num}/${ts.den}`,
  beatsPerBar,
  totalBars,
  estDurationSec: +((totalBars * beatsPerBar * 60) / mainBpm).toFixed(2),
  tracks: [],
};

for (const T of filtered) {
  const bars = {};
  for (const [tk, k, v, noteCh] of T.on) {
    const b = tk / tpq;
    const bar = Math.floor(b / beatsPerBar + 1e-6) + 1;
    if (bar < barMin || bar > barMax) continue;
    const pos = +(b - (bar - 1) * beatsPerBar).toFixed(2);
    const isDrum = noteCh === 9;
    const token = isDrum ? `${pos}:${k}` : (showPitch ? `${pos}:${pitchName(k)}` : `${pos}`);
    (bars[bar] = bars[bar] || []).push(token);
  }
  const compactBars = {};
  for (const bar of Object.keys(bars).sort((a, b) => +a - +b)) {
    compactBars[bar] = [...new Set(bars[bar])];
  }
  result.tracks.push({ name: T.name, ch: T.ch + 1, isDrum: T.ch === 9, notes: T.on.length, bars: compactBars });
}

if (asJson) {
  console.log(JSON.stringify(result, null, 2));
  process.exit(0);
}

console.log(`# ${file}`);
console.log(`BPM: ${bpmList.length ? bpmList.join(', ') : '120 (默认)'} | 拍号: ${result.timeSig} (${beatsPerBar} 拍/小节) | 总小节: ~${totalBars} | 约 ${result.estDurationSec}s | TPQ: ${tpq}`);
if (bpmList.length > 1) {
  console.log(`⚠ 警告: 检测到 ${bpmList.length} 个速度事件，音游曲建议全程固定 BPM`);
}
for (const T of result.tracks) {
  console.log(`\n=== ${T.name} (ch ${T.ch}${T.isDrum ? ' 鼓组' : ''}, ${T.notes} notes)`);
  for (const [bar, items] of Object.entries(T.bars)) {
    console.log(`${String(bar).padStart(3)} | ${items.join(' ')}`);
  }
}
