"""X11 discovery and region-only snapshots with a cursor; optional private JSON-lines worker."""
import base64
import io
import json
import os
import re
import subprocess
import sys
import select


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
    if request.get("action") == "frame":
        return capture_frame(request)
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
    raise ValueError("Unknown action")


# Xlib/XRandR/XFixes ABI declarations follow the distro development headers.
# Capture and cursor coordinates use the selected monitor's root-window offset.
class NativeCapture:
    def __init__(self):
        import ctypes as c
        self.c = c
        class Monitor(c.Structure):
            _fields_ = [('name',c.c_ulong),('primary',c.c_int),('automatic',c.c_int),('noutput',c.c_int),('x',c.c_int),('y',c.c_int),('width',c.c_int),('height',c.c_int),('mwidth',c.c_int),('mheight',c.c_int),('outputs',c.POINTER(c.c_ulong))]
        class XImage(c.Structure):
            _fields_ = [('width',c.c_int),('height',c.c_int),('xoffset',c.c_int),('format',c.c_int),('data',c.c_void_p),('byte_order',c.c_int),('bitmap_unit',c.c_int),('bitmap_bit_order',c.c_int),('bitmap_pad',c.c_int),('depth',c.c_int),('bytes_per_line',c.c_int),('bits_per_pixel',c.c_int),('red_mask',c.c_ulong),('green_mask',c.c_ulong),('blue_mask',c.c_ulong)]
        class Cursor(c.Structure):
            _fields_ = [('x',c.c_short),('y',c.c_short),('width',c.c_ushort),('height',c.c_ushort),('xhot',c.c_ushort),('yhot',c.c_ushort),('serial',c.c_ulong),('pixels',c.POINTER(c.c_ulong)),('atom',c.c_ulong),('name',c.c_char_p)]
        self.x = c.CDLL('libX11.so.6'); self.randr = c.CDLL('libXrandr.so.2'); self.fixes = c.CDLL('libXfixes.so.3')
        def bind(lib,name,args,result):
            fn=getattr(lib,name);fn.argtypes=args;fn.restype=result;return fn
        bind(self.x,'XOpenDisplay',[c.c_char_p],c.c_void_p)
        bind(self.x,'XCloseDisplay',[c.c_void_p],c.c_int)
        bind(self.x,'XDefaultRootWindow',[c.c_void_p],c.c_ulong)
        bind(self.x,'XGetAtomName',[c.c_void_p,c.c_ulong],c.c_void_p)
        bind(self.x,'XFree',[c.c_void_p],c.c_int)
        bind(self.x,'XGetImage',[c.c_void_p,c.c_ulong,c.c_int,c.c_int,c.c_uint,c.c_uint,c.c_ulong,c.c_int],c.POINTER(XImage))
        bind(self.x,'XDestroyImage',[c.POINTER(XImage)],c.c_int)
        bind(self.randr,'XRRGetMonitors',[c.c_void_p,c.c_ulong,c.c_int,c.POINTER(c.c_int)],c.POINTER(Monitor))
        bind(self.randr,'XRRFreeMonitors',[c.POINTER(Monitor)],None)
        bind(self.fixes,'XFixesGetCursorImage',[c.c_void_p],c.POINTER(Cursor))
        # An external mode change can race XGetImage; let that request fail instead of terminating the worker.
        self.on_error=c.CFUNCTYPE(c.c_int,c.c_void_p,c.c_void_p)(lambda *_:0)
        bind(self.x,'XSetErrorHandler',[type(self.on_error)],c.c_void_p)(self.on_error)
        self.display=self.x.XOpenDisplay(None)
        if not self.display:raise ValueError('X11 display unavailable')
        self.root=self.x.XDefaultRootWindow(self.display)
    def close(self):
        if self.display:self.x.XCloseDisplay(self.display);self.display=None
    def monitors(self):
        c=self.c;count=c.c_int();items=self.randr.XRRGetMonitors(self.display,self.root,1,c.byref(count));result=[]
        if not items:raise ValueError('Monitor discovery unavailable')
        try:
            for i in range(min(count.value,8)):
                item=items[i]
                if item.noutput<1 or not (0<item.width<=8192 and 0<item.height<=8192) or item.width*item.height>40000000:continue
                name=self.x.XGetAtomName(self.display,item.name)
                if not name:continue
                try:label=c.string_at(name).decode('utf-8')
                finally:self.x.XFree(name)
                result.append(dict(id=label,width=item.width,height=item.height,x=item.x,y=item.y))
        finally:self.randr.XRRFreeMonitors(items)
        return result
    def image(self,rect):
        from PIL import Image
        c=self.c;x,y,w,h=(rect[k] for k in ('x','y','width','height'))
        if x<0 or y<0:raise ValueError('Unsupported capture offset')
        image=self.x.XGetImage(self.display,self.root,x,y,w,h,c.c_ulong(-1),2)
        if not image:raise ValueError('Display changed')
        try:
            info=image.contents
            if (info.bits_per_pixel,info.byte_order,info.red_mask,info.green_mask,info.blue_mask)!=(32,0,0xff0000,0xff00,0xff):raise ValueError('Unsupported pixel layout')
            if info.bytes_per_line<w*4 or info.bytes_per_line>w*4+4096:raise ValueError('Invalid image stride')
            result=Image.frombytes('RGB',(w,h),c.string_at(info.data,info.bytes_per_line*h),'raw','BGRX',info.bytes_per_line)
        finally:self.x.XDestroyImage(image)
        cursor=self.fixes.XFixesGetCursorImage(self.display)
        if cursor:
            try:
                p=cursor.contents
                if 0<p.width<=256 and 0<p.height<=256 and p.pixels:
                    left,top=p.x-p.xhot-x,p.y-p.yhot-y
                    if left<w and top<h and left+p.width>0 and top+p.height>0:
                        data=bytearray()
                        for i in range(p.width*p.height):
                            argb=p.pixels[i];a=(argb>>24)&255
                            # XFixes stores premultiplied ARGB; Pillow's mask expects straight alpha.
                            data.extend((min(255,((argb>>16)&255)*255//a) if a else 0,min(255,((argb>>8)&255)*255//a) if a else 0,min(255,(argb&255)*255//a) if a else 0,a))
                        pointer=Image.frombytes('RGBA',(p.width,p.height),bytes(data));result.paste(pointer,(left,top),pointer)
            finally:self.x.XFree(cursor)
        return result

_native = None

def native_capture():
    global _native
    if _native is None:_native=NativeCapture()
    return _native

def capture_frame(request):
    quality=request.get('quality','balanced')
    if quality not in ('eco','balanced','sharp'):raise ValueError('Unknown quality')
    capture=native_capture()
    monitor=next((m for m in capture.monitors() if m['id']==request.get('screen')),None)
    if monitor is None:raise ValueError('Unknown display')
    image=capture.image(monitor)
    image.thumbnail((3840,2160) if quality=='sharp' else (1280,720) if quality=='balanced' else (960,540))
    output=io.BytesIO()
    if quality=='sharp':image.save(output,format='PNG',compress_level=1)
    else:image.save(output,format='JPEG',quality=78 if quality=='balanced' else 65)
    return dict(jpeg=base64.b64encode(output.getvalue()).decode('ascii'),mime='image/png' if quality=='sharp' else 'image/jpeg')


if __name__ == "__main__":
    try:
        if '--serve' in sys.argv:
            while select.select([sys.stdin], [], [], 15)[0]:
                line=sys.stdin.readline(4097)
                if not line:break
                try:
                    if len(line)>4096:raise ValueError('Request too large')
                    print(json.dumps(main(json.loads(line))),flush=True)
                except Exception:
                    print(json.dumps(dict(error='Desktop capture is unavailable.')),flush=True)
        else:
            print(json.dumps(main(json.loads(sys.stdin.read(4096)))))
    except Exception:
        print(json.dumps(dict(error='Desktop capture is unavailable.')))
        sys.exit(1)
    finally:
        if _native is not None:_native.close()
