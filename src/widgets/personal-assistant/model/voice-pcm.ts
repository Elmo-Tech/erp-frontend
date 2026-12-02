// Continuous PCM, not sparse analyser snapshots or headerless recorder fragments.
export const PCM_PROCESSOR = `class VoicePCM extends AudioWorkletProcessor {
 process(inputs, outputs) {
  const mic = inputs[0]?.[0];
  if (mic) {
   const reference = inputs[1]?.[0] || new Float32Array(mic.length);
   this.port.postMessage({ mic: mic.slice(), reference: reference.slice() });
  }
  for (const output of outputs) for (const channel of output) channel.fill(0);
  return true;
 }
}
registerProcessor('assistant-voice-pcm', VoicePCM);`;

export function encodeWav(frames: Float32Array[], sampleRate: number): Blob {
 const count = frames.reduce((sum, frame) => sum + frame.length, 0);
 const bytes = new ArrayBuffer(44 + count * 2);
 const view = new DataView(bytes);
 const label = (offset: number, text: string) => {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
 };
 label(0, 'RIFF'); view.setUint32(4, 36 + count * 2, true);
 label(8, 'WAVE'); label(12, 'fmt '); view.setUint32(16, 16, true);
 view.setUint16(20, 1, true); view.setUint16(22, 1, true);
 view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true);
 view.setUint16(32, 2, true); view.setUint16(34, 16, true);
 label(36, 'data'); view.setUint32(40, count * 2, true);
 let offset = 44;
 for (const frame of frames) for (const sample of frame) {
  const clipped = Math.max(-1, Math.min(1, sample));
  view.setInt16(offset, Math.round(clipped * (clipped < 0 ? 32768 : 32767)), true);
  offset += 2;
 }
 return new Blob([bytes], { type: 'audio/wav' });
}

export class BargeDetector {
 private noise = 0.003;
 private voiced = 0;
 private candidate = 0;
 private gap = 0;
 // The caller pins candidate onset plus its pre-roll until confirmation or expiry.
 get candidateMs() { return this.candidate; }
 private reference: number[] = [];
 private microphone: number[] = [];
 // Accumulate render quanta into 20ms windows; inspect delayed reference up to 120ms.
 feed(mic: Float32Array, reference: Float32Array, rate: number): boolean {
  const stride = Math.max(1, Math.round(rate / 8000));
  for (let i = 0; i < mic.length; i += stride) {
   this.microphone.push(mic[i]);
   this.reference.push(reference[i] ?? 0);
  }
  if (this.microphone.length < 160) return false;
  const samples = this.microphone.splice(0);
  const energy = samples.reduce((sum, value) => sum + value * value, 0);
  const rms = Math.sqrt(energy / samples.length);
  let correlation = 0;
  let referenceRms = 0;
  for (let lag = 0; lag <= 960; lag += 4) {
   let dot = 0, refEnergy = 0;
   const start = this.reference.length - samples.length - lag;
   if (start < 0) break;
   for (let i = 0; i < samples.length; i++) {
    const ref = this.reference[start + i];
    dot += samples[i] * ref; refEnergy += ref * ref;
   }
   referenceRms = Math.max(referenceRms, Math.sqrt(refEnergy / samples.length));
   correlation = Math.max(correlation, Math.abs(dot) / Math.sqrt(energy * refEnergy || 1));
  }
  this.reference = this.reference.slice(-1120);
  const correlatedEcho = correlation > 0.55;
  const echo = correlatedEcho || (referenceRms > 0.01 && rms < referenceRms * 0.12);
  const voice = !echo && rms > Math.max(0.018, this.noise * 3.5);
  if (!voice) this.noise = this.noise * 0.98 + Math.min(rms, 0.012) * 0.02;
  const duration = samples.length / 8;
  // Natural phonemes have brief closures/pauses: accumulate voiced evidence,
  // not uninterrupted loudness. Echo still vetoes immediately; silence releases
  // after 80ms, and an unconfirmed candidate can never live beyond 600ms.
  if (this.candidate) this.candidate += duration;
  if (voice) {
   if (!this.candidate) this.candidate = duration;
   this.voiced += duration;
   this.gap = 0;
  } else if (this.candidate) this.gap += duration;
  if (correlatedEcho || this.gap >= 80 || this.candidate > 600) {
   this.candidate = voice && !echo ? duration : 0;
   this.voiced = voice && !echo ? duration : 0;
   this.gap = 0;
  }
  return this.voiced >= 240;
 }
}
