// Rebuild the audition candidate from the user-approved CC0 recording.
// Run with: node tools/audio/audition/fleet-alert-sequence-02/render.mjs
import { readFileSync, writeFileSync } from "node:fs";

const input = new URL("../../../../assets/sounds/searched%20CC0/832414__qubodup__factory-warning-buzzer.wav", import.meta.url);
const output = new URL("fleet_alert.wav", import.meta.url);
const wav = readFileSync(input);
let format, data;
for (let at = 12; at + 8 <= wav.length;) {
  const id = wav.toString("ascii", at, at + 4), size = wav.readUInt32LE(at + 4);
  if (id === "fmt ") format = { encoding: wav.readUInt16LE(at + 8), channels: wav.readUInt16LE(at + 10), rate: wav.readUInt32LE(at + 12), bits: wav.readUInt16LE(at + 22) };
  if (id === "data") data = wav.subarray(at + 8, at + 8 + size);
  at += 8 + size + size % 2;
}
if (!data || format?.encoding !== 1 || format.channels !== 1 || format.rate !== 48000 || format.bits !== 24)
  throw new Error("Expected the approved 48 kHz mono PCM24 recording");

// Preserve 2 seconds of each original alarm; retain the entire final residual tail.
// The first two releases fade over 35 ms; every onset fades over 4 ms.
// Digital silence between the first two pulses is 100 ms. No gain or pitch change.
const rate = format.rate, body = Math.round(2.0 * rate), gap = Math.round(0.1 * rate), tail = Math.floor(data.length / 3) - Math.round(2.0 * rate);
const onsetFade = Math.round(0.004 * rate), firstRelease = Math.round(0.035 * rate);
const length = 3 * body + 2 * gap + tail;
const pcm = Buffer.alloc(length * 3);
for (let pulse = 0; pulse < 3; pulse++) {
  const start = pulse * (body + gap), frames = body + (pulse === 2 ? tail : 0);
  for (let i = 0; i < frames; i++) {
    let envelope = Math.min(1, i / onsetFade);
    if (pulse < 2 && i >= body - firstRelease)
      envelope *= Math.cos(((i - (body - firstRelease)) / firstRelease) * Math.PI / 2);
    if (pulse === 2 && i >= frames - onsetFade)
      envelope *= Math.cos(((i - (frames - onsetFade)) / onsetFade) * Math.PI / 2);
    const value = Math.round(data.readIntLE(i * 3, 3) * envelope);
    pcm.writeIntLE(Math.max(-8388608, Math.min(8388607, value)), (start + i) * 3, 3);
  }
}
const header = Buffer.alloc(44);
header.write("RIFF", 0); header.writeUInt32LE(36 + pcm.length, 4); header.write("WAVEfmt ", 8);
header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 3, 28); header.writeUInt16LE(3, 32); header.writeUInt16LE(24, 34);
header.write("data", 36); header.writeUInt32LE(pcm.length, 40);
writeFileSync(output, Buffer.concat([header, pcm]));
console.log(`Wrote ${output.pathname}: ${length / rate}s, pulse starts 0 / 2.10 / 4.20s`);
