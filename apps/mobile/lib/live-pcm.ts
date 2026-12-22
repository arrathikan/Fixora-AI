const SAMPLE_RATE = 16_000;
const CHUNK_SAMPLES = 640;

/** Resamples continuous microphone PCM and emits bounded 40 ms PCM16 chunks. */
export class PcmChunker {
  private rate = 0;
  private tail = new Float32Array(0);
  private position = 0;
  private output = new Int16Array(CHUNK_SAMPLES);
  private used = 0;

  push(samples: Float32Array, rate: number, send: (bytes: Uint8Array) => void) {
    if (!Number.isFinite(rate) || rate < 8_000 || rate > 96_000) throw new Error("Unsupported microphone sample rate.");
    if (this.rate !== rate) {
      const changed = this.rate !== 0;
      this.reset();
      this.rate = rate;
      if (changed) throw new Error("The microphone format changed. Re-enable the microphone to continue.");
    }
    const input = new Float32Array(this.tail.length + samples.length);
    input.set(this.tail); input.set(samples, this.tail.length);
    const step = rate / SAMPLE_RATE;
    while (this.position + 1 < input.length) {
      const left = Math.floor(this.position);
      const fraction = this.position - left;
      const sample = input[left] + (input[left + 1] - input[left]) * fraction;
      const bounded = Number.isFinite(sample) ? Math.max(-1, Math.min(1, sample)) : 0;
      this.output[this.used++] = Math.round(bounded < 0 ? bounded * 32768 : bounded * 32767);
      if (this.used === CHUNK_SAMPLES) {
        const bytes = new Uint8Array(CHUNK_SAMPLES * 2);
        const view = new DataView(bytes.buffer);
        for (let i = 0; i < CHUNK_SAMPLES; i++) view.setInt16(i * 2, this.output[i], true);
        this.used = 0;
        send(bytes);
      }
      this.position += step;
    }
    const consumed = Math.min(input.length, Math.floor(this.position));
    this.tail = input.slice(consumed);
    this.position -= consumed;
  }

  reset() { this.rate = 0; this.used = 0; this.tail = new Float32Array(0); this.position = 0; }
}

export function pcmLevel(samples: Float32Array) {
  if (samples.length === 0) return 0;
  let energy = 0;
  for (const sample of samples) energy += Number.isFinite(sample) ? sample * sample : 0;
  return Math.min(1, Math.sqrt(energy / samples.length));
}

export function decodePcmSamples(bytes: Uint8Array, sampleRate: 16_000 | 24_000 = 16_000) {
  if (sampleRate !== 16_000 && sampleRate !== 24_000) throw new Error("Unsupported live audio sample rate.");
  if (bytes.length < sampleRate * .04 || bytes.length > sampleRate * .2 || bytes.length % 2 !== 0) throw new Error("Invalid live audio frame.");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const samples = new Float32Array(bytes.length / 2);
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(2 * i, true) / 32768;
  return samples;
}
