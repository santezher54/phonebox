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
        if not line[match.end():].strip():
            continue  # A logical monitor with no output is not an extended display on Cinnamon.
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
    query = subprocess.run(["/usr/bin/xrandr", "--query"], check=True, capture_output=True, text=True, timeout=3).stdout
    virtual = re.search(r"^(Virtual-[0-9]+(?:-[0-9]+)?) connected(?: primary)?(?: (\d+)x(\d+)[+-]\d+[+-]\d+)?", query, re.M)
    if not monitors:
        raise ValueError("No active display")
    if request.get("action") == "status":
        return dict(screens=monitors, extensionAvailable=len(monitors) > 1, virtualAvailable=virtual is not None,
                    virtualActive=virtual is not None and virtual.group(2) is not None)
    if request.get("action") in ("extend", "stop-extension"):
        if virtual is None:
            raise ValueError("Virtual display driver is not enabled")
        if request["action"] == "stop-extension":
            args = ["--output", virtual.group(1), "--off"]
        else:
            primary = re.search(r"^([A-Za-z0-9_.-]+) connected primary \d+x\d+[+-]\d+[+-]\d+", query, re.M)
            if primary is None or primary.group(1) == virtual.group(1):
                raise ValueError("No physical primary display")
            args = ["--output", virtual.group(1), "--mode", "1280x720", "--right-of", primary.group(1)]
        subprocess.run(["/usr/bin/xrandr", *args], check=True, capture_output=True, timeout=4)
        return dict(ok=True)
    if request.get("action") != "frame":
        raise ValueError("Unknown action")
    monitor = next((m for m in monitors if m["id"] == request.get("screen")), None)
    if monitor is None:
        raise ValueError("Unknown display")
    from PIL import ImageGrab
    dimensions = re.search(r"current (\d+) x (\d+)", query)
    if dimensions is None or int(dimensions.group(1)) * int(dimensions.group(2)) > 40000000:
        raise ValueError("Desktop is too large")
    image = ImageGrab.grab(xdisplay=os.environ.get("DISPLAY"))
    x, y = monitor["x"], monitor["y"]
    if x < 0 or y < 0 or x + monitor["width"] > image.width or y + monitor["height"] > image.height:
        raise ValueError("Display changed")
    image = image.crop((x, y, x + monitor["width"], y + monitor["height"])).convert("RGB")
    quality = request.get("quality", "balanced")
    if quality not in ("eco", "balanced", "sharp"):
        raise ValueError("Unknown quality")
    image.thumbnail((3840, 2160) if quality == "sharp" else (1920, 1080) if quality == "balanced" else (1280, 900))
    output = io.BytesIO()
    if quality == "sharp":
        image.save(output, format="PNG", compress_level=1)
    else:
        image.save(output, format="JPEG", quality=85 if quality == "balanced" else 65)
    return dict(jpeg=base64.b64encode(output.getvalue()).decode("ascii"), mime="image/png" if quality == "sharp" else "image/jpeg")


if __name__ == "__main__":
    try:
        request = json.loads(sys.stdin.read(4096))
        print(json.dumps(main(request)))
    except Exception:
        # Never include screen contents, request text, paths or environment in a diagnostic.
        print(json.dumps(dict(error="Desktop capture is unavailable. Check X11 and Python Pillow.")))
        sys.exit(1)
