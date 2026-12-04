// Generates the two bundled default sounds as tiny 16-bit mono WAV files.
// Synthesized from scratch so there is no third-party audio licensing to worry about.
// Run: node scripts/gen-sounds.js
'use strict';
const fs = require('fs');
const path = require('path');

const RATE = 22050;

function bell(freq, start, dur, gain) {
  return { freq, start, dur, gain };
}

function render(notes, totalSec) {
  const n = Math.ceil(totalSec * RATE);
  const buf = new Float64Array(n);
  for (const { freq, start, dur, gain } of notes) {
    const s0 = Math.floor(start * RATE);
    const len = Math.floor(dur * RATE);
    for (let i = 0; i < len && s0 + i < n; i++) {
      const t = i / RATE;
      const attack = Math.min(1, t / 0.004);
      const env = attack * Math.exp(-t * 7);
      const v = Math.sin(2 * Math.PI * freq * t) + 0.35 * Math.sin(2 * Math.PI * freq * 2.01 * t) * Math.exp(-t * 12);
      buf[s0 + i] += gain * env * v;
    }
  }
  let peak = 0;
  for (const v of buf) peak = Math.max(peak, Math.abs(v));
  const scale = peak > 0 ? 0.8 / peak : 1;
  const pcm = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const fade = i > n - 400 ? (n - i) / 400 : 1;
    pcm.writeInt16LE(Math.round(buf[i] * scale * fade * 32767), i * 2);
  }
  return wav(pcm);
}

function wav(pcm) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + pcm.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // mono
  h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

const out = path.join(__dirname, '..', 'media');
fs.mkdirSync(out, { recursive: true });

// "Done": a soft rising two-note chime.
fs.writeFileSync(path.join(out, 'done.wav'), render([
  bell(880, 0, 0.6, 1),
  bell(1318.5, 0.16, 0.7, 0.9),
], 0.9));

// "Waiting": ding-ding-ding.
fs.writeFileSync(path.join(out, 'waiting.wav'), render([
  bell(1318.5, 0, 0.3, 1),
  bell(1318.5, 0.14, 0.3, 1),
  bell(1318.5, 0.28, 0.45, 1),
], 0.75));

console.log('wrote media/done.wav, media/waiting.wav');
