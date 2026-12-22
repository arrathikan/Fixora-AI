import { useCallback, useEffect, useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { Camera, HybridFrameConverter, useCameraDevice, useFrameOutput } from "react-native-vision-camera";
import { createSynchronizable, scheduleOnRN } from "react-native-worklets";

const sampleIntervalMs = Math.max(1000, Math.min(10000, Number(process.env.EXPO_PUBLIC_LIVE_SAMPLE_INTERVAL_MS) || 1000));

export function LiveCamera({ facing, sending, sample, failed, ready }: {
  facing: "front" | "back"; sending: boolean;
  sample(bytes: Uint8Array, width: number, height: number, capturedAt: number): void;
  failed(message: string): void; ready(): void;
}) {
  const device = useCameraDevice(facing);
  const pending = useMemo(() => createSynchronizable(false, { fixedType: true }), []);
  const last = useMemo(() => createSynchronizable(0, { fixedType: true }), []);
  const enabled = useMemo(() => createSynchronizable(false, { fixedType: true }), []);
  useEffect(() => { enabled.setBlocking(sending); return () => enabled.setBlocking(false); }, [enabled, sending]);
  const deliver = useCallback((buffer: ArrayBuffer, width: number, height: number, time: number) => {
    try { if (enabled.getBlocking()) sample(new Uint8Array(buffer), width, height, time); }
    finally { pending.setBlocking(false); }
  }, [enabled, pending, sample]);
  const frameFailed = useCallback(() => { pending.setBlocking(false); failed("Camera sample conversion stopped. Enable the camera again to retry."); }, [failed, pending]);
  const output = useFrameOutput({
    targetResolution: { width: 640, height: 480 }, pixelFormat: "yuv", dropFramesWhileBusy: true,
    onFrame(frame) {
      "worklet";
      try {
        const now = Date.now();
        if (!enabled.getBlocking() || now - last.getBlocking() < sampleIntervalMs || pending.getBlocking()) return;
        last.setBlocking(now); pending.setBlocking(true);
        // The negotiated output can differ by device. Reject oversized native
        // buffers rather than copying full-resolution frames to JS.
        if (frame.width * frame.height > 1280 * 960) throw new Error("Camera output too large");
        const image = HybridFrameConverter.convertFrameToImage(frame);
        try {
          const scale = Math.min(1, 640 / image.width, 480 / image.height);
          const resized = scale < 1 ? image.resize(Math.max(1, Math.floor(image.width * scale)), Math.max(1, Math.floor(image.height * scale))) : image;
          try {
            const encoded = resized.toEncodedImageData("jpg", 65);
            if (encoded.width > 640 || encoded.height > 480 || encoded.buffer.byteLength > 192 * 1024) {
              pending.setBlocking(false); return;
            }
            // The asynchronous RN handoff owns a bounded copy; no frame or
            // image HybridObject leaves the camera runtime.
            scheduleOnRN(deliver, encoded.buffer.slice(0), encoded.width, encoded.height, now);
          } finally { if (resized !== image) resized.dispose(); }
        } finally { image.dispose(); }
      } catch { enabled.setBlocking(false); scheduleOnRN(frameFailed); }
      finally { frame.dispose(); }
    },
  });
  useEffect(() => { if (!device) failed("This camera is unavailable."); }, [device, failed]);
  if (!device) return null;
  return <View style={styles.preview} accessibilityLabel="Live device camera preview">
    <Camera style={StyleSheet.absoluteFill} device={device} isActive outputs={sending ? [output] : []}
      resizeMode="contain" onPreviewStarted={ready} onError={() => failed("The camera could not be started.")}
      onInterruptionStarted={() => failed("The camera was interrupted. Enable it again when ready.")} />
  </View>;
}

const styles = StyleSheet.create({ preview: { width: "100%", overflow: "hidden", minHeight: 220, aspectRatio: 4 / 3, borderRadius: 10, backgroundColor: "#0b1420" } });
