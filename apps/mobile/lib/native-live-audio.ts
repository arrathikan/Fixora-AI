import { AudioContext, AudioManager, AudioRecorder, type AudioBufferQueueSourceNode } from "react-native-audio-api";
import { decodePcmSamples, pcmLevel, PcmChunker } from "./live-pcm";

const MAX_QUEUED_SAMPLES = 16_000;

export class NativeLiveAudio {
  private recorder: AudioRecorder | null = null;
  private context: AudioContext | null = null;
  private playback: AudioBufferQueueSourceNode | null = null;
  private pending = new Map<string, number>();
  private queuedSamples = 0;
  private generation = 0;
  private listening = false;
  private playbackEnabled = false;
  private playbackActivity: ((playing: boolean) => void) | null = null;
  private operation: Promise<void> = Promise.resolve();
  private readonly chunker = new PcmChunker();

  static async requestMicrophone() { return await AudioManager.requestRecordingPermissions() === "Granted"; }

  private serialize(task: () => Promise<void>) {
    const result = this.operation.then(task);
    this.operation = result.catch(() => {});
    return result;
  }

  private async releaseRecorder() {
    const recorder = this.recorder;
    this.recorder = null;
    if (!recorder) return;
    recorder.clearOnAudioReady(); recorder.clearOnError();
    if (recorder.isRecording() || recorder.isPaused()) await recorder.stop();
  }

  private async releasePlayback() {
    const source = this.playback;
    const context = this.context;
    this.playback = null; this.context = null;
    this.pending.clear(); this.queuedSamples = 0;
    this.playbackActivity?.(false);
    this.playbackActivity = null;
    if (source) {
      source.onbufferended = null;
      source.clearBuffers();
      try { source.stop(); } catch { /* start may not have completed */ }
      source.disconnect();
    }
    if (context) await context.close();
  }

  startMicrophone(send: (bytes: Uint8Array, capturedAt: number) => void, level: (value: number) => void, failed: () => void) {
    const generation = ++this.generation;
    this.listening = true; this.playbackEnabled = false;
    return this.serialize(async () => {
      await this.releaseRecorder(); await this.releasePlayback();
      if (!this.listening || generation !== this.generation) return;
      this.chunker.reset();
      AudioManager.setSystemOptions({ ios: { category: "playAndRecord", mode: "voiceChat", options: ["defaultToSpeaker", "allowBluetoothHFP"] } });
      await AudioManager.setAudioSessionActivity(true);
      if (!this.listening || generation !== this.generation) return;
      const recorder = new AudioRecorder();
      this.recorder = recorder;
      const onError = () => { if (generation === this.generation) { this.listening = false; failed(); } };
      recorder.onError(onError);
      const result = recorder.onAudioReady({ sampleRate: 16_000, bufferLength: 640, channelCount: 1 }, ({ buffer, numFrames }) => {
        if (!this.listening || generation !== this.generation) return;
        try {
          const samples = buffer.getChannelData(0).subarray(0, numFrames);
          level(pcmLevel(samples));
          let capturedAt = Date.now() - 40;
          this.chunker.push(samples, buffer.sampleRate, bytes => {
            if (this.listening && generation === this.generation) send(bytes, capturedAt);
            capturedAt += 40;
          });
        } catch { onError(); }
      });
      if (result.status !== "success") throw new Error("The microphone stream could not be configured.");
      const started = await recorder.start();
      if (started.status !== "success") throw new Error("The microphone stream could not be started.");
    }).catch(async error => { await this.close().catch(() => {}); throw error; });
  }

  /** Stop capture immediately at the callback boundary and release the native stream. */
  stopMicrophone() {
    this.generation++; this.listening = false; this.chunker.reset();
    return this.serialize(async () => {
      await this.releaseRecorder();
      if (!this.playbackEnabled) await AudioManager.setAudioSessionActivity(false);
    });
  }

  preparePlayback(activity?: (playing: boolean) => void) {
    const generation = ++this.generation;
    this.listening = false; this.playbackEnabled = true;
    return this.serialize(async () => {
      await this.releaseRecorder(); await this.releasePlayback();
      if (!this.playbackEnabled || generation !== this.generation) return;
      AudioManager.setSystemOptions({ ios: { category: "playback", mode: "default" } });
      await AudioManager.setAudioSessionActivity(true);
      if (!this.playbackEnabled || generation !== this.generation) return;
      const context = new AudioContext();
      this.context = context;
      this.playbackActivity = activity ?? null;
      const source = context.createBufferQueueSource();
      source.connect(context.destination);
      source.onbufferended = event => {
        this.queuedSamples -= this.pending.get(event.bufferId) ?? 0;
        this.pending.delete(event.bufferId);
        if (this.pending.size === 0) this.playbackActivity?.(false);
      };
      this.playback = source;
      source.start();
    }).catch(async error => { await this.close().catch(() => {}); throw error; });
  }

  play(bytes: Uint8Array) {
    if (!this.playbackEnabled || !this.context || !this.playback) return false;
    const samples = decodePcmSamples(bytes);
    if (this.queuedSamples + samples.length > MAX_QUEUED_SAMPLES) return false;
    const buffer = this.context.createBuffer(1, samples.length, 16_000);
    buffer.copyToChannel(samples, 0);
    const identifier = this.playback.enqueueBuffer(buffer);
    this.pending.set(identifier, samples.length); this.queuedSamples += samples.length;
    this.playbackActivity?.(true);
    return true;
  }

  close() {
    this.generation++; this.listening = false; this.playbackEnabled = false; this.chunker.reset();
    return this.serialize(async () => {
      try { await this.releaseRecorder(); }
      finally { try { await this.releasePlayback(); } finally { await AudioManager.setAudioSessionActivity(false); } }
    });
  }
}
