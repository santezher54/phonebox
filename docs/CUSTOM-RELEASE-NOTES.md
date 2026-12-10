PhoneBox Custom 0.11.6 improves screen quality and adds continuous video.

- Continuous VP8/WebM video targets up to 1080p at 30 fps, with bounded buffering and a paired TLS connection. Actual rate depends on the laptop, phone and network.
- High-quality snapshots preserve native screen pixels (up to 4K) using lossless PNG for crisp text. Balanced and lower-bandwidth presets are available.
- Playback stops on disconnect, backgrounding, permission revocation or a changed monitor geometry; snapshots remain a fallback if video is unavailable.

Update both the phone APK and matching Linux agent. Linux video requires GStreamer
with ximagesrc, vp8enc and webmmux; they are present on this laptop. Pairing and
signing identity remain unchanged.

This release does not turn the phone into an extended monitor on this laptop.
The Intel spare-output trial was rejected by the GPU and automatically reverted.
VKMS remains disabled after its earlier black-screen incident. A compatible
virtual-display backend or a physical display emulator is still needed for true
extension; no replacement kernel driver has been installed or loaded.
