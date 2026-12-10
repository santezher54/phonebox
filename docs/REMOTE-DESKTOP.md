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
4. With the virtual driver enabled, press **Extend desktop** to enable a detected
   virtual output at 1280 × 720 to the right of the primary display. The view
   selects the virtual output. Switch back to control mode to interact with it.
5. Move a window right from the laptop or use **Move window right** after focusing
   it, then select the virtual display. **Stop second screen** disables only the
   virtual output. **Stop desktop view** stops screen capture.

Changing the selected display or changing extension mode returns the view to
view-only mode. It does not silently send input to a different screen.

## Laptop prerequisites

Linux X11, Python 3 with Pillow's XCB capture support, xrandr and xdotool are
required. This laptop has Pillow and libxdo; the xdotool executable is installed
only for the user at `~/.local/share/PhoneBox/tools/bin/xdotool`.

This laptop's Cinnamon session ignores logical monitors created with only
`xrandr --setmonitor`, so those are not presented as working extended displays.
Its installed `vkms` kernel module creates a real output and works with Xorg's
automatic GPU hotplug. To enable it after a reboot, run on the laptop:

```sh
pkexec /usr/sbin/modprobe vkms
```

Mint can request local administrator authorization. No persistent boot setting,
Xorg configuration or automatic-start setting is changed. Output names may vary,
for example `Virtual-2-1`; the app discovers them rather than hard-coding one.

The normal pairing keys and TLS certificate must be preserved when updating the
agent. Back up its application folder and configuration before deployment.
