# Live media protocol version 1

The media gateway uses `/api/v1/live/ws/{session_id}`. Use WSS for production. For development, HTTP loopback or private-LAN configuration must be explicitly enabled on the client. A session UUID identifies the resource, and the socket's first JSON message carries the one-time authorization ticket.

## Control messages

All client controls are JSON objects containing `v: 1` and a `type`. The first message must contain `type: authenticate` and `ticket`, returned by the authenticated connection-ticket endpoint. The gateway consumes the ticket and validates the session and account before authorizing media.

| Client type | Behavior |
| --- | --- |
| `camera_enabled`, `camera_disabled` | Declare effective camera streaming state, subject to recorded consent. |
| `microphone_enabled`, `microphone_disabled` | Declare effective microphone streaming state, subject to recorded consent. |
| `pause`, `resume` | Request a lifecycle transition for the authorized connection. |
| `heartbeat` | Maintain connection state and receive a heartbeat response. |
| `session_end` | End the session. REST also supports an idempotent end request. |
| `test_audio` | Request the development-only known audio fixture. |

| Server type | Fields or behavior |
| --- | --- |
| `session_ready`, `connection_status` | `session_id`, `status` |
| `media_acknowledgement` | `media` (`audio` or `image`), `sequence`, optional `dropped` and `discontinuity` |
| `heartbeat` | Connection heartbeat |
| `error` | Fixed diagnostic `code` |
| `session_end` | Terminal `status` and session identity |
| `ai_ready` | `model`, `language`, `context_reset` when the provider connection is ready |
| `ai_unavailable`, `provider_error` | Fixed diagnostic `code` |
| `ai_status` | `state` (`listening`, `processing`, `speaking`) |
| `input_transcription`, `output_transcription` | Bounded `text` and `final` flag. Input captions may be incremental. Output is a complete checked transcript. |
| `ai_interrupted`, `turn_completed` | Cancel pending audio or mark completion of a response |
| `ai_session_ended` | Fixed `reason` |
| `usage_update` | Provider-reported cumulative `input_tokens`, `output_tokens`, `total_tokens`, and optional `estimated_cost_usd` |

Clients wait for `session_ready` before sending media. Controls do not upload any media data. Sender state is reset on a new socket so media sequence numbers are local to a connection. Control messages are bounded to 1,024 characters by the gateway. Structured errors contain no raw payloads or credentials.

## Binary messages

Each media message contains one 18-byte network-order header followed by the media payload. Multibyte header fields are big-endian. PCM samples are little-endian.

| Byte offset | Size | Data |
| --- | --- | --- |
| 0 | 1 | Protocol version (`1`) |
| 1 | 1 | Kind (`1` audio input, `2` image input, `3` test audio output, `4` AI audio output) |
| 2 | 4 | Unsigned sequence |
| 6 | 8 | Float64 capture timestamp in milliseconds since Unix epoch |
| 14 | 2 | Width in pixels, zero for audio |
| 16 | 2 | Height in pixels, zero for audio |
| 18 | Remaining | Binary media payload |

### PCM audio

- One channel, signed 16-bit little-endian PCM. Kind 1 input and kind 3 test audio are 16,000 samples per second, with payloads from 640 to 3,200 bytes (20–100 ms). Kind 4 AI output is 24,000 samples per second, with payloads from 960 to 4,800 bytes (20–100 ms). All payload lengths are even.
- Clients encode actual microphone buffers. Dropped or discontinuous chunks are identified by sequence and reported by protocol acknowledgements. Clients do not replay stale input.

### Sampled image frames

- JPEG, target 1 frame per second.
- A client uses a frame within 640 × 480 pixels, scaling portrait input to fit.
- Compressed payload at most 192 KiB; the gateway validates encoded dimensions against the header and rejects malformed JPEG headers.
- The gateway drops stale or over-budget frames and bounds the queue independently of the microphone queue.

### Backpressure

Clients gate media on authorization and current active state. The client acknowledgement window permits no more than eight unacknowledged audio chunks and one unacknowledged image. Web clients also check the socket's buffered-byte count. Native transport implementations may lack a usable `bufferedAmount` value; the acknowledgement window still bounds outstanding data. Server-side rate and byte limits apply independently, and image/audio queues have bounded capacity. No media is accumulated for retry or replay through connection interruption.

The gateway maintains an eight-chunk audio FIFO and a single latest-frame mailbox. Audio input beyond the FIFO is acknowledged as dropped, with a discontinuity flag. A newer image replaces a pending image. Input limits use server-monotonic token buckets of 32,000 audio payload bytes per second (9,600-byte burst), one image per second (single whole-frame burst with 100 ms of timing tolerance), and 80 messages per second (120-message burst). The processing queue discards media older than three seconds, and sender timestamps more than 30 seconds old are dropped. Timestamps more than 30 seconds in the future are rejected. Five protocol violations close the connection with code 1008. The Uvicorn Sans-I/O transport applies the maximum WebSocket message size and pauses socket reads while delivering inbound messages to the application.

The 440 Hz local test tone is a transport fixture and contains no speech or diagnostic advice. The server uses the same audio-output framing and only offers the fixture in development or test mode.

## Transport limits and security

The maximum binary WebSocket message is 18 + 196,608 bytes. Inputs outside supported types, dimensions, payload sizes, sequence or rate constraints receive an error or a dropped-frame acknowledgement; persistent protocol violations may close the connection. The server checks timestamps and discards stale media. Tickets travel only inside the authorized first message and expire independently of the socket's heartbeat and session duration.

| Close code | Meaning |
| --- | --- |
| `1000` | Session ended or ordinary closure |
| `1008` | Protocol or security policy violation |
| `1011` | Internal connection failure |
| `1013` | Connection capacity exceeded |
| `4401` | Invalid or expired connection authorization |
| `4403` | Ticket invalid, replayed, bound to another session or rejected origin |
| `4404` | Socket no longer owns the session connection |
| `4408` | Authentication, heartbeat or send timeout |
| `4409` | Connection claim conflicts with the session state |

The development audio source emits ten 20 ms chunks (200 ms total). The adapter output stream is independent of its input worker and feeds the same versioned binary audio output framing through a bounded queue. Pause and termination cancel pending output.

See [live streaming architecture and configuration](LIVE_MEDIA_STREAMING.md) for lifecycles, privacy, client setup and testing.

The optional AI connection and safety boundary are described in [multimodal AI](MULTIMODAL_AI.md). Clients accept kind 4 output only after `ai_ready` during an active session.
