# Remote desktop viewer on Linux Mint

The Remote desktop page shows the laptop's existing display and sends mouse
input, scrolling and text over its existing paired TLS connection. Bounded JPEG
snapshots suit light desktop work; the rate depends on capture time and the
network, with Responsive and Battery saver refresh options.

## Try the immersive viewer (Custom 0.11.6)

Install the matching phone APK and Linux agent, then open **Pantallas** and press
**Connect**. The canvas fills the app viewport automatically; only a compact dock
and connection status sit over the image. Disconnect stops capture and restores
the panel. Android Back or Escape exits the enlarged view.

The dock's input selector makes the permission state explicit:

- **View only**: inspect the display; no input reaches the laptop.
- **Direct touch**: tap a target to click it, hold for a right click, or drag then
  release to move an object. Two fingers pan the canvas; pinch to zoom.
- **Touchpad**: slide one finger to move a relative pointer; tap anywhere to click
  at the pointer, hold for a right click, and use two fingers to scroll. Double tap
  then hold and drag moves an object when released. Pinch still zooms the canvas.

Control modes require the separate laptop widget control permission. A small
local cursor gives immediate touchpad feedback; mouse movement requests are
coalesced and serialized with clicks. Pending inputs are discarded when modes,
displays or visibility change. No remote mouse button is left held between requests.

**Keyboard** opens a separate text entry sheet and common keys. **Fit screen**
restores the whole display. The menu holds display selection, 50–800% scaling,
Fit/Fill/Actual size and Responsive/Battery saver refresh settings. The controls
follow [spacedesk's documented absolute/relative interaction model](https://manual.spacedesk.net/MouseKeyboardTouchscreenAndPenIn.html);
this project does not use its proprietary driver or streaming engine.

## Image quality and video

**Continuous video** uses VP8 in WebM over the same paired TLS API. High quality
caps at 1920 × 1080 and 12 Mbps; Balanced caps at 1280 × 720 and 6 Mbps; Economy
caps at 960 × 540 and 2.5 Mbps. It does not upscale smaller displays. Responsive
requests 30 fps and Battery saver 15 fps; actual performance depends on encoding,
network and phone decoding. The viewer keeps a short buffer and skips accumulated
latency. Two encoders at most may run, and disconnect/background/permission
revocation terminates capture. A geometry change stops the stream rather than
continuing to capture an obsolete rectangle.

**High-quality snapshots** use PNG at native resolution, bounded to 3840 × 2160,
when High quality is selected. Balanced uses JPEG quality 85 up to 1920 × 1080;
Economy uses JPEG quality 65 up to 1280 × 900. Zoom adds no source pixels.
Unsupported video playback falls back to snapshots. No screen frames are stored
by the agent, and no extra public streaming port is opened.

## Laptop prerequisites

Linux X11, Python 3 with Pillow's XCB capture support, xrandr and xdotool are
required. Continuous video also needs GStreamer 1.x with ximagesrc, vp8enc and
webmmux. This laptop has Pillow and libxdo; the xdotool executable is installed
only for the user at `~/.local/share/PhoneBox/tools/bin/xdotool`.

## Virtual display compatibility incident

On this Intel/NVIDIA Linux Mint laptop, loading the VKMS virtual display driver
caused the local screen to become black. A reboot restored the physical display
and unloaded VKMS. The driver was loaded only for the running session; no boot
configuration was installed. **Do not load VKMS again on this laptop.**

For this laptop, test only viewing and controlling the existing `eDP-1` display.
Extended desktop support is experimental and is not validated for this hardware.
The app cannot load a kernel module: extension buttons require an already
available virtual output and remain disabled when none exists. Do not interpret
successful display detection or JPEG capture as proof of display-driver stability.

The normal pairing keys and TLS certificate must be preserved when updating the
agent. Back up its application folder and configuration before deployment.

## Extension remains blocked on this laptop

A second, bounded trial used a spare **Intel DP-1** connector without loading any
kernel module. The GPU rejected the mode with `Configure crtc 1 failed`. The
independent 20-second watchdog removed the trial output and mode; the user
confirmed the laptop screen stayed normal. No output or driver was left enabled.
The user has no HDMI display emulator. A compatible virtual-display backend or
hardware emulator is required before claiming a genuine extended desktop.
EVDI is only being checked offline for compatibility, not installed or hot-loaded.
