#!/usr/bin/env node
// 零依赖 WAV 第一拍测量与对齐工具：测起音时间、时长、峰值 dBFS，支持裁掉开头多余静音和按整小节裁循环曲。
// 用法：node scripts/wav_first_beat.mjs <in.wav> [--threshold=0.05] [--trim-to=out.wav] [--bpm=120 --loop-bars=16]

import fs from 'node:fs';

const args = process.argv.slice(2);
if (!args.length || args.includes('-h') || args.includes('--help')) {
  console.log('用法: node scripts/wav_first_beat.mjs <in.wav> [--threshold=0.05] [--lead-ms=0] [--trim-to=out.wav] [--bpm=120 --loop-bars=16]');
  process.exit(0);
}

const file = args.find(a => !a.startsWith('-'));
const getOpt = (k, def) => {
  const hit = args.find(a => a.startsWith(`--${k}=`));
  return hit ? hit.slice(k.length + 3) : def;
};

const threshold = parseFloat(getOpt('threshold', '0.05'));
const leadMs = parseFloat(getOpt('lead-ms', '0'));
const trimTo = getOpt('trim-to', '');
const bpm = parseFloat(getOpt('bpm', '0'));
const loopBars = parseFloat(getOpt('loop-bars', '0'));
const beatsPerBar = parseFloat(getOpt('beats-per-bar', '4'));

const buf = fs.readFileSync(file);
if (buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WAVE') {
  console.error('错误: 不是有效的 RIFF/WAVE 文件');
  process.exit(1);
}

let audioFormat = 0, channels = 0, sampleRate = 0, bitsPerSample = 0, blockAlign = 0;
let dataOffset = -1, dataSize = 0;

let p = 12;
while (p + 8 <= buf.length) {
  const id = buf.toString('latin1', p, p + 4);
  const sz = buf.readUInt32LE(p + 4);
  const body = p + 8;
  if (id === 'fmt ') {
    audioFormat = buf.readUInt16LE(body);
    channels = buf.readUInt16LE(body + 2);
    sampleRate = buf.readUInt32LE(body + 4);
    blockAlign = buf.readUInt16LE(body + 12);
    bitsPerSample = buf.readUInt16LE(body + 14);
  } else if (id === 'data') {
    dataOffset = body;
    dataSize = Math.min(sz, buf.length - body);
    break;
  }
  p = body + sz + (sz & 1);
}

if (dataOffset < 0 || !sampleRate || !blockAlign) {
  console.error('错误: 缺少 fmt 或 data 块');
  process.exit(1);
}
if (audioFormat !== 1 && audioFormat !== 3) {
  console.error(`错误: 不支持的 WAV 编码格式 (${audioFormat})，仅支持 PCM(1) 或 IEEE Float(3)`);
  process.exit(1);
}

const totalFrames = Math.floor(dataSize / blockAlign);
const bytesPerSample = bitsPerSample / 8;

function readSample(offset) {
  if (audioFormat === 3 && bitsPerSample === 32) return buf.readFloatLE(offset);
  if (bitsPerSample === 16) return buf.readInt16LE(offset) / 32768;
  if (bitsPerSample === 24) {
    let v = buf[offset] | (buf[offset + 1] << 8) | (buf[offset + 2] << 16);
    if (v & 0x800000) v |= ~0xffffff;
    return v / 8388608;
  }
  if (bitsPerSample === 32) return buf.readInt32LE(offset) / 2147483648;
  throw new Error(`不支持的位深: ${bitsPerSample}-bit`);
}

let peak = 0;
const env = new Float32Array(totalFrames);
for (let f = 0; f < totalFrames; f++) {
  let maxCh = 0;
  const base = dataOffset + f * blockAlign;
  for (let c = 0; c < channels; c++) {
    const a = Math.abs(readSample(base + c * bytesPerSample));
    if (a > maxCh) maxCh = a;
  }
  env[f] = maxCh;
  if (maxCh > peak) peak = maxCh;
}

const peakDb = peak > 0 ? +(20 * Math.log10(peak)).toFixed(2) : -Infinity;
const trig = peak * threshold;
let onsetFrame = 0;
while (onsetFrame < totalFrames && env[onsetFrame] < trig) onsetFrame++;
const onsetSec = +(onsetFrame / sampleRate).toFixed(4);
const onsetMs = +(onsetSec * 1000).toFixed(1);
const durationSec = +(totalFrames / sampleRate).toFixed(3);

console.log(`文件: ${file}`);
console.log(`参数: ${sampleRate} Hz | ${bitsPerSample}-bit ${audioFormat === 3 ? 'Float' : 'PCM'} | ${channels} 声道 | 总长 ${durationSec}s`);
console.log(`峰值: ${peakDb} dBFS${peakDb > -1 ? '  ⚠ 高于 -1 dBFS，建议降低增益防削顶' : '  (正常)'}`);
console.log(`第一拍起音 (阈值 ${(threshold * 100).toFixed(0)}% 峰值): ${onsetSec}s (${onsetMs} ms, 第 ${onsetFrame} 帧)`);
if (onsetMs > 10) {
  console.log(`提示: 开头空白超过 10ms，游戏里请设 offset=${onsetSec}，或用 --trim-to=aligned.wav 裁齐第一拍`);
} else {
  console.log('对拍检查: 第一拍已在 10ms 内，可直接对齐播放');
}

let expectedSec = 0;
if (bpm > 0 && loopBars > 0) {
  expectedSec = +((loopBars * beatsPerBar * 60) / bpm).toFixed(4);
  const effectiveSec = +(durationSec - onsetSec).toFixed(4);
  console.log(`循环目标 (${loopBars} 小节 @ ${bpm} BPM): ${expectedSec}s | 去除开头后现长 ${effectiveSec}s (差 ${(effectiveSec - expectedSec).toFixed(4)}s)`);
}

if (trimTo) {
  const startFrame = Math.max(0, onsetFrame - Math.round((leadMs / 1000) * sampleRate));
  let endFrame = totalFrames;
  if (expectedSec > 0) {
    endFrame = Math.min(totalFrames, startFrame + Math.round(expectedSec * sampleRate));
  }
  const outFrames = Math.max(0, endFrame - startFrame);
  const outBytes = outFrames * blockAlign;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'latin1');
  header.writeUInt32LE(36 + outBytes, 4);
  header.write('WAVE', 8, 'latin1');
  header.write('fmt ', 12, 'latin1');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(audioFormat, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * blockAlign, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'latin1');
  header.writeUInt32LE(outBytes, 40);

  const slice = buf.subarray(dataOffset + startFrame * blockAlign, dataOffset + endFrame * blockAlign);
  fs.writeFileSync(trimTo, Buffer.concat([header, slice]));
  console.log(`已写出对齐文件: ${trimTo} (${(outFrames / sampleRate).toFixed(4)}s, 裁掉开头 ${(startFrame / sampleRate * 1000).toFixed(1)}ms)`);
}
