# Remote desktop and an additional screen on Linux Mint

The Remote desktop page can show the laptop's existing display, send clicks,
drags, scrolling and text, or show a real extended virtual display. It uses the
existing paired TLS connection, not a public VNC server. This first version sends
approximately one JPEG snapshot per second; it is for desktop controls and light
work, not video playback or fast games.

## Try it

1. Install the matching Custom APK and Linux agent. Add the **Remote desktop**
   template to the layout. The widget's sharing and control options are off by
   default; enable them explicitly on the laptop.
2. Open that page on the paired phone and press **Start desktop view**.
3. Select `eDP-1` to mirror the laptop. **View only** switches to control mode
   when the widget's control permission is enabled. Tap to click; drag and release
   to move; the toolbar offers right/double click, scrolling, keys and text.
4. On separately validated hardware with an existing virtual output, press **Extend desktop** to enable a detected
   virtual output at 1280 × 720 to the right of the primary display. The view
   selects the virtual output. Switch back to control mode to interact with it.
5. Move a window right from the laptop or use **Move window right** after focusing
   it, then select the virtual display. **Stop second screen** disables only the
   virtual output. **Stop desktop view** stops screen capture.

Changing the selected display or changing extension mode returns the view to
view-only mode. It does not silently send input to a different screen.

## Canvas zoom and touch controls (Custom 0.11.3)

- **Fit screen** keeps the whole display visible. **Fill canvas** fills the area
  while preserving proportions and cropping its edges. **Actual size** uses the
  display's reported pixel dimensions, within the zoom limit.
- Change zoom from 50% to 800% with the slider or buttons. Pinch with two fingers
  to zoom around their centre. Two fingers move the zoomed view without sending
  clicks to the laptop. **Move view** lets one finger move the view as well.
- With control enabled and Move view off, tap to click and drag then release to
  drag on the laptop. Hold still for a right click; Double click remains available
  in the toolbar. Touch gestures never navigate to another panel page.
- **Expand view** uses the whole app viewport. Hide the controls for more canvas.
  Exit using its button, Android Back or Escape. This expands the phone's view;
  it does not change the laptop's resolution or activate a virtual display.
- The source remains a bounded JPEG snapshot (up to 1280 × 900); zoom enlarges
  that image and does not add pixels or improve the approximately one-frame-per-second refresh rate.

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
