import { AudioContext, AudioManager, AudioRecorder, type AudioBufferQueueSourceNode } from "react-native-audio-api";
import { decodePcmSamples, pcmLevel, PcmChunker } from "./live-pcm";

const MAX_QUEUED_SECONDS = 3;
type OutputRate = 16_000 | 24_000;

/** One serialized native audio lifecycle with independent capture and playback. */
export class NativeLiveAudio {
  private recorder: AudioRecorder | null = null;
  private context: AudioContext | null = null;
  private playback: AudioBufferQueueSourceNode | null = null;
  private pending = new Map<string, number>();
  private queuedSamples = 0;
  private microphoneGeneration = 0;
  private playbackGeneration = 0;
  private listening = false;
  private playbackEnabled = false;
  private outputRate: OutputRate = 16_000;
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
    try {
      recorder.clearOnAudioReady(); recorder.clearOnError();
    } finally {
      if (recorder.isRecording() || recorder.isPaused()) await recorder.stop();
    }
  }

  private async releasePlayback() {
    const source = this.playback;
    const context = this.context;
    this.playback = null; this.context = null;
    this.pending.clear(); this.queuedSamples = 0;
    this.playbackActivity?.(false);
    this.playbackActivity = null;
    try {
      if (source) {
        try {
          source.onbufferended = null;
          source.clearBuffers();
        } finally {
          try { source.stop(); } catch { /* start may not have completed */ }
          source.disconnect();
        }
      }
    } finally {
      if (context) { context.onerror = null; await context.close(); }
    }
  }

  private configureCommunication(duplex: boolean) {
    AudioManager.setSystemOptions({
      ios: { category: "playAndRecord", mode: "voiceChat", options: ["defaultToSpeaker", "allowBluetoothHFP"] },
      ...(duplex ? { android: { mode: "inCommunication", communicationDevice: "systemDefault" } } : {}),
    });
  }

  startMicrophone(send: (bytes: Uint8Array, capturedAt: number) => void, level: (value: number) => void, failed: () => void, duplex = false) {
    const generation = ++this.microphoneGeneration;
    this.listening = true;
    return this.serialize(async () => {
      await this.releaseRecorder();
      if (!this.listening || generation !== this.microphoneGeneration) return;
      this.chunker.reset();
      this.configureCommunication(duplex);
      await AudioManager.setAudioSessionActivity(true);
      if (!this.listening || generation !== this.microphoneGeneration) return;
      const recorder = new AudioRecorder(duplex ? { iosVoiceProcessing: true, androidInputPreset: "voiceCommunication" } : undefined);
      this.recorder = recorder;
      const onError = () => { if (generation === this.microphoneGeneration) { this.listening = false; failed(); } };
      recorder.onError(onError);
      const result = recorder.onAudioReady({ sampleRate: 16_000, bufferLength: 640, channelCount: 1 }, ({ buffer, numFrames }) => {
        if (!this.listening || generation !== this.microphoneGeneration) return;
        try {
          const samples = buffer.getChannelData(0).subarray(0, numFrames);
          level(pcmLevel(samples));
          let capturedAt = Date.now() - 40;
          this.chunker.push(samples, buffer.sampleRate, bytes => {
            if (this.listening && generation === this.microphoneGeneration) send(bytes, capturedAt);
            capturedAt += 40;
          });
        } catch { onError(); }
      });
      if (result.status !== "success") throw new Error("The microphone stream could not be configured.");
      const started = await recorder.start();
      if (started.status !== "success") throw new Error("The microphone stream could not be started.");
    }).catch(async error => {
      if (generation === this.microphoneGeneration) await this.stopMicrophone().catch(() => {});
      throw error;
    });
  }

  /** Stop capture without clearing a running AI response. */
  stopMicrophone() {
    this.microphoneGeneration++; this.listening = false; this.chunker.reset();
    return this.serialize(async () => {
      await this.releaseRecorder();
      if (!this.playbackEnabled) await AudioManager.setAudioSessionActivity(false);
    });
  }

  preparePlayback(activity?: (playing: boolean) => void, sampleRate: OutputRate = 16_000, failed?: () => void) {
    const generation = ++this.playbackGeneration;
    this.playbackEnabled = true;
    const duplex = sampleRate === 24_000;
    if (!duplex) { this.listening = false; this.microphoneGeneration++; this.chunker.reset(); }
    return this.serialize(async () => {
      if (!duplex) await this.releaseRecorder();
      await this.releasePlayback();
      if (!this.playbackEnabled || generation !== this.playbackGeneration) return;
      this.outputRate = sampleRate;
      if (duplex) this.configureCommunication(true);
      else AudioManager.setSystemOptions({ ios: { category: "playback", mode: "default" } });
      await AudioManager.setAudioSessionActivity(true);
      if (!this.playbackEnabled || generation !== this.playbackGeneration) return;
      const context = new AudioContext(duplex ? { androidOutputProfile: "voiceCommunication" } : undefined);
      this.context = context;
      context.onerror = () => {
        if (generation === this.playbackGeneration) { void this.stopPlayback().catch(() => {}); failed?.(); }
      };
      this.playbackActivity = activity ?? null;
      // The native queue consumes frames at the audio context's hardware rate.
      // Match the source PCM clock, including 24 kHz speech on 44.1/48 kHz devices.
      const source = context.createBufferQueueSource({ playbackRate: sampleRate / context.sampleRate });
      source.connect(context.destination);
      source.onbufferended = event => {
        if (this.playback !== source || generation !== this.playbackGeneration) return;
        const queued = this.pending.get(event.bufferId);
        if (queued === undefined) return;
        this.queuedSamples -= queued;
        this.pending.delete(event.bufferId);
        if (this.pending.size === 0) this.playbackActivity?.(false);
      };
      this.playback = source;
      source.start();
    }).catch(async error => {
      if (generation === this.playbackGeneration) await this.stopPlayback().catch(() => {});
      throw error;
    });
  }

  play(bytes: Uint8Array, sampleRate: OutputRate = 16_000) {
    if (!this.playbackEnabled || !this.context || !this.playback || sampleRate !== this.outputRate) return false;
    const samples = decodePcmSamples(bytes, sampleRate);
    if (this.queuedSamples + samples.length > MAX_QUEUED_SECONDS * sampleRate) return false;
    const buffer = this.context.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(samples, 0);
    const identifier = this.playback.enqueueBuffer(buffer);
    this.pending.set(identifier, samples.length); this.queuedSamples += samples.length;
    this.playbackActivity?.(true);
    return true;
  }

  /** Barge-in discards all previous output while preserving the microphone and reusable queue. */
  clearPlayback() {
    try { this.playback?.clearBuffers(); }
    finally {
      this.pending.clear(); this.queuedSamples = 0;
      this.playbackActivity?.(false);
    }
  }

  stopPlayback() {
    this.playbackGeneration++; this.playbackEnabled = false;
    try { this.clearPlayback(); } catch { /* releasePlayback still stops the native context. */ }
    return this.serialize(async () => {
      await this.releasePlayback();
      if (!this.listening) await AudioManager.setAudioSessionActivity(false);
    });
  }

  close() {
    this.microphoneGeneration++; this.playbackGeneration++;
    this.listening = false; this.playbackEnabled = false; this.chunker.reset();
    try { this.clearPlayback(); } catch { /* Closing the native context releases any queued output. */ }
    return this.serialize(async () => {
      try { await this.releaseRecorder(); }
      finally { try { await this.releasePlayback(); } finally { await AudioManager.setAudioSessionActivity(false); } }
    });
  }
}
