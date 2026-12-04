// Edit the approved departure: quieter rise, stronger impact, unchanged tail.
// node tools/audio/audition/jump-depart-accent-01/render.mjs
import { readFileSync, writeFileSync } from "node:fs";

const input = new URL("../jump-depart-impact-01/jump_depart.wav", import.meta.url);
const output = new URL("jump_depart.wav", import.meta.url);
const wav = readFileSync(input);
let format, data;
for (let at = 12; at + 8 <= wav.length;) {
  const id = wav.toString("ascii", at, at + 4), size = wav.readUInt32LE(at + 4);
  if (id === "fmt ") format = { encoding: wav.readUInt16LE(at + 8), channels: wav.readUInt16LE(at + 10), rate: wav.readUInt32LE(at + 12), bits: wav.readUInt16LE(at + 22) };
  if (id === "data") data = wav.subarray(at + 8, at + 8 + size);
  at += 8 + size + size % 2;
}
if (!data || format?.encoding !== 1 || format.channels !== 1 || format.rate !== 48000 || format.bits !== 24)
  throw new Error("Expected approved 48 kHz mono PCM24 departure WAV");
const points = [[0, 0.55], [0.445, 0.55], [0.475, 1.3], [0.58, 1.3], [0.78, 1], [3, 1]];
const pcm = Buffer.alloc(data.length), frames = data.length / 3;
let peak = 0, segment = 0;
for (let i = 0; i < frames; i++) {
  const t = i / format.rate;
  while (segment < points.length - 2 && t > points[segment + 1][0]) segment++;
  const [t0, g0] = points[segment], [t1, g1] = points[segment + 1];
  const x = Math.max(0, Math.min(1, (t - t0) / (t1 - t0)));
  const gain = g0 + (g1 - g0) * (x * x * (3 - 2 * x));
  const sample = Math.round(data.readIntLE(i * 3, 3) * gain);
  if (sample < -8388608 || sample > 8388607) throw Error("Edited signal would clip");
  peak = Math.max(peak, Math.abs(sample) / 8388608);
  pcm.writeIntLE(sample, i * 3, 3);
}
const header = Buffer.alloc(44);
header.write("RIFF", 0); header.writeUInt32LE(36 + pcm.length, 4); header.write("WAVEfmt ", 8);
header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
header.writeUInt32LE(format.rate, 24); header.writeUInt32LE(format.rate * 3, 28); header.writeUInt16LE(3, 32); header.writeUInt16LE(24, 34);
header.write("data", 36); header.writeUInt32LE(pcm.length, 40);
writeFileSync(output, Buffer.concat([header, pcm]));
console.log(`Duration ${frames / format.rate}s; peak ${peak.toFixed(4)}; impact begins ~0.475s`);
