"""On-demand X11 display discovery and JPEG capture. No files or persistent process."""
import base64
import io
import json
import os
import re
import subprocess
import sys


def screens(text):
    result = []
    pattern = r"^\s*\d+:\s+[+*]*(\S+)\s+(\d+)/\d+x(\d+)/\d+([+-]\d+)([+-]\d+)"
    for line in text.splitlines():
        match = re.match(pattern, line)
        if not match:
            continue
        name, width, height, x, y = match.groups()
        width, height, x, y = map(int, (width, height, x, y))
        if 0 < width <= 8192 and 0 < height <= 8192 and width * height <= 40000000:
            result.append(dict(id=name, width=width, height=height, x=x, y=y))
    return result[:8]


def main(request):
    if os.environ.get("WAYLAND_DISPLAY"):
        raise ValueError("X11 is required")
    output = subprocess.run(["/usr/bin/xrandr", "--listmonitors"], check=True,
                            capture_output=True, text=True, timeout=3).stdout
    monitors = screens(output)
    if not monitors:
        raise ValueError("No active display")
    if request.get("action") == "status":
        return dict(screens=monitors, extensionAvailable=len(monitors) > 1)
    if request.get("action") != "frame":
        raise ValueError("Unknown action")
    monitor = next((m for m in monitors if m["id"] == request.get("screen")), None)
    if monitor is None:
        raise ValueError("Unknown display")
    from PIL import ImageGrab
    image = ImageGrab.grab(xdisplay=os.environ.get("DISPLAY"))
    x, y = monitor["x"], monitor["y"]
    if x < 0 or y < 0 or x + monitor["width"] > image.width or y + monitor["height"] > image.height:
        raise ValueError("Display changed")
    image = image.crop((x, y, x + monitor["width"], y + monitor["height"])).convert("RGB")
    image.thumbnail((1280, 900))
    output = io.BytesIO()
    image.save(output, format="JPEG", quality=65)
    return dict(jpeg=base64.b64encode(output.getvalue()).decode("ascii"))


if __name__ == "__main__":
    try:
        request = json.loads(sys.stdin.read(4096))
        print(json.dumps(main(request)))
    except Exception:
        # Never include screen contents, request text, paths or environment in a diagnostic.
        print(json.dumps(dict(error="Desktop capture is unavailable. Check X11 and Python Pillow.")))
        sys.exit(1)
