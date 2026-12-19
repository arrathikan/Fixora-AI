/* Audio worklet: stream 20 ms of 16 kHz mono PCM16 without monitoring microphone audio. */
/* global AudioWorkletProcessor, registerProcessor, sampleRate */
class FixoraPcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.sourceFrames = sampleRate / 16000;
    this.filled = 0;
    this.sum = 0;
    this.chunk = new ArrayBuffer(640);
    this.samples = new DataView(this.chunk);
    this.index = 0;
    this.energy = 0;
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;

    // Integrate input over each output interval, including fractional samples across blocks.
    for (const sample of channel) {
      let available = 1;
      while (available > 1e-8) {
        const used = Math.min(available, this.sourceFrames - this.filled);
        this.sum += sample * used;
        this.filled += used;
        available -= used;
        if (this.filled + 1e-8 < this.sourceFrames) continue;
        const mono = Math.max(-1, Math.min(1, this.sum / this.sourceFrames));
        this.samples.setInt16(this.index * 2, Math.round(mono < 0 ? mono * 32768 : mono * 32767), true);
        this.energy += mono * mono;
        this.index += 1;
        this.filled = 0;
        this.sum = 0;
        if (this.index === 320) {
          this.port.postMessage({ pcm: this.chunk, level: Math.sqrt(this.energy / 320) }, [this.chunk]);
          this.chunk = new ArrayBuffer(640);
          this.samples = new DataView(this.chunk);
          this.index = 0;
          this.energy = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor("fixora-pcm", FixoraPcmProcessor);
