# Remote desktop and an additional screen on Linux Mint

The Remote desktop page can show the laptop's existing display, send clicks,
drags, scrolling and text, or show a real extended virtual display. It uses the
existing paired TLS connection, not a public VNC server. This first version sends
approximately one JPEG snapshot per second; it is for desktop controls and light
work, not video playback or fast games.

## Try the immersive viewer (Custom 0.11.4)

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

Responsive mode waits 160 ms after each completed snapshot, Battery saver 750 ms.
Actual rate depends on capture time and the network. This remains bounded JPEG
capture (up to 1280 × 900), not video streaming. Zoom adds no source pixels and
remote drags are applied on release. No virtual display driver is enabled by the UI.

## Laptop prerequisites

Linux X11, Python 3 with Pillow's XCB capture support, xrandr and xdotool are
required. This laptop has Pillow and libxdo; the xdotool executable is installed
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
