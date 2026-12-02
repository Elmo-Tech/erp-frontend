import { describe, expect, it } from "vitest";
import { BargeDetector, encodeWav, PCM_PROCESSOR } from "../model/voice-pcm";

async function bytes(blob: Blob): Promise<ArrayBuffer> {
 return new Promise((resolve) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result as ArrayBuffer);
  reader.readAsArrayBuffer(blob);
 });
}

describe("continuous voice PCM", () => {
 it("worklet forwards every render quantum and reference without audible mic output", () => {
  const packets: Array<{ mic: Float32Array; reference: Float32Array }> = [];
  class Processor { port = { postMessage: (data: typeof packets[number]) => packets.push(data) }; }
  let create!: new () => { process: (inputs: Float32Array[][], outputs: Float32Array[][]) => boolean };
  new Function("AudioWorkletProcessor", "registerProcessor", PCM_PROCESSOR)(Processor, (_name: string, constructor: typeof create) => { create = constructor; });
  const processor = new create();
  for (let i = 0; i < 3; i++) {
   const mic = Float32Array.from({ length: 128 }, (_, index) => i * 128 + index);
   const reference = mic.map((value) => -value);
   const output = new Float32Array(128).fill(1);
   expect(processor.process([[mic], [reference]], [[output]])).toBe(true);
   expect(Array.from(output).every((value) => value === 0)).toBe(true);
   mic.fill(0); // Posted snapshots must not alias browser-owned render buffers.
  }
  expect(packets.flatMap(({ mic }) => Array.from(mic))).toEqual(Array.from({ length: 384 }, (_, i) => i));
  expect(packets[1].reference[0]).toBe(-128);
 });
 it("encodes every frame as standalone mono PCM WAV with clipping and correct lengths", async () => {
  const wav = encodeWav([new Float32Array([-2, -0.5]), new Float32Array([0, 0.5, 2])], 48000);
  const view = new DataView(await bytes(wav));
  expect(wav.type).toBe("audio/wav");
  expect(wav.size).toBe(54);
  expect(view.getUint32(4, true)).toBe(46);
  expect(view.getUint16(22, true)).toBe(1);
  expect(view.getUint32(24, true)).toBe(48000);
  expect(view.getUint32(40, true)).toBe(10);
  expect([0, 1, 2, 3, 4].map((i) => view.getInt16(44 + i * 2, true))).toEqual([-32768, -16384, 0, 16384, 32767]);
 });

 it.each([20, 40, 60])("confirms 240ms of phonemes across %ims natural closures without losing candidate onset", (gap) => {
  const detector = new BargeDetector();
  let seed = 19;
  const voice = () => Float32Array.from({ length: 160 }, () => {
   seed = seed * 16807 % 2147483647;
   return (seed / 2147483647 * 2 - 1) * 0.1;
  });
  const quiet = new Float32Array(160);
  for (let syllable = 0; syllable < 6; syllable++) {
   expect(detector.feed(voice(), quiet, 8000)).toBe(false);
   expect(detector.feed(voice(), quiet, 8000)).toBe(syllable === 5);
   if (syllable < 5) for (let elapsed = 0; elapsed < gap; elapsed += 20) {
    expect(detector.feed(quiet, quiet, 8000)).toBe(false);
   }
  }
  expect(detector.candidateMs).toBe(240 + 5 * gap);
 });

 it("releases isolated clicks at 80ms and expires sparse candidates within 600ms", () => {
  const detector = new BargeDetector();
  const voice = new Float32Array(160).fill(0.08);
  const quiet = new Float32Array(160);
  for (let click = 0; click < 20; click++) {
   expect(detector.feed(voice, quiet, 8000)).toBe(false);
   for (let gap = 0; gap < 4; gap++) expect(detector.feed(quiet, quiet, 8000)).toBe(false);
   expect(detector.candidateMs).toBe(0);
  }
  // 20ms pulses with 60ms gaps cannot collect 240ms of evidence within 600ms.
  for (let pulse = 0; pulse < 30; pulse++) {
   expect(detector.feed(voice, quiet, 8000)).toBe(false);
   for (let gap = 0; gap < 3; gap++) expect(detector.feed(quiet, quiet, 8000)).toBe(false);
   expect(detector.candidateMs).toBeLessThanOrEqual(600);
  }
 });

 it("correlated echo cancels a partial voice candidate instead of bridging it", () => {
  const detector = new BargeDetector();
  const voice = Float32Array.from({ length: 160 }, (_, i) => Math.sin(i * 0.71) * 0.08);
  const quiet = new Float32Array(160);
  for (let frame = 0; frame < 5; frame++) expect(detector.feed(voice, quiet, 8000)).toBe(false);
  expect(detector.candidateMs).toBe(100);
  expect(detector.feed(voice, voice, 8000)).toBe(false);
  expect(detector.candidateMs).toBe(0);
  // Clear delayed reference history before a new user candidate.
  for (let frame = 0; frame < 8; frame++) detector.feed(quiet, quiet, 8000);
  for (let frame = 0; frame < 7; frame++) expect(detector.feed(voice, quiet, 8000)).toBe(false);
 });

 it("rejects delayed assistant echo plus mic noise but detects sustained independent voice", () => {
  const detector = new BargeDetector();
  let seed = 17;
  const random = () => {
   seed = seed * 16807 % 2147483647;
   return seed / 2147483647 * 2 - 1;
  };
  const history: number[] = Array(320).fill(0);
  for (let frame = 0; frame < 100; frame++) {
   const reference = Float32Array.from({ length: 160 }, () => random() * 0.1);
   history.push(...reference);
   const mic = Float32Array.from(history.splice(0, 160), (value) => value * 0.6 + random() * 0.003);
   expect(detector.feed(mic, reference, 8000)).toBe(false);
  }
  let detected = false;
  for (let frame = 0; frame < 12; frame++) {
   const reference = Float32Array.from({ length: 160 }, () => random() * 0.1);
   const mic = Float32Array.from({ length: 160 }, () => random() * 0.12);
   detected = detector.feed(mic, reference, 8000);
   if (frame < 11) expect(detected).toBe(false);
  }
  expect(detected).toBe(true);
 });
});
