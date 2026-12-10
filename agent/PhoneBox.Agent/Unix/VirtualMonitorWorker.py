"""Private JSON-lines worker. Never loads kernel modules or opens a network port.
EOF, lease expiry and SIGTERM restore only outputs created by this worker.
"""
import json
import os
import re
import select
import shlex
import signal
import subprocess
import sys
import time
import uuid

PRESETS = {(1280, 720), (1920, 1080), (2560, 1440), (3840, 2160)}
POSITIONS = {'right', 'left', 'above', 'below', 'mirror'}
ROTATIONS = {'normal', 'left', 'right', 'inverted'}


def run(args):
    return subprocess.run(args, check=True, capture_output=True, text=True, timeout=4).stdout


def outputs(query):
    result = {}
    pattern = r'^(\S+) (connected|disconnected)( primary)?(?: (\d+)x(\d+)\+(-?\d+)\+(-?\d+))?'
    for line in query.splitlines():
        m = re.match(pattern, line)
        if not m:
            continue
        name, connected, primary, w, h, x, y = m.groups()
        result[name] = dict(id=name, connected=connected == 'connected', primary=bool(primary),
                            width=int(w or 0), height=int(h or 0), x=int(x or 0), y=int(y or 0))
    return result


class Monitor:
    def __init__(self, helper='', execute=run):
        self.run = execute
        self.helper = helper
        self.output = None
        self.owned = False
        self.modes = []
        self.process = None
        self.prefix = 'PhoneBox-' + uuid.uuid4().hex[:12]
        self.base = None
        self.original = {}
        self.applied = {}
        self.active_mode = None
        self.rotation = "normal"

    def state(self):
        return outputs(self.run(['/usr/bin/xrandr', '--query']))

    def rectangle(self):
        item = self.state().get(self.output)
        if not item or item['width'] < 1 or item['height'] < 1:
            raise ValueError('Monitor is unavailable')
        if item['x'] < 0 or item['y'] < 0:
            raise ValueError('Negative coordinates are unsupported by this capture backend')
        if self.owned and item['primary']:
            raise ValueError('Owned output became primary; restore it locally first')
        return {key: item[key] for key in ('id', 'width', 'height', 'x', 'y')}

    def open(self, req):
        if self.output is not None:
            raise ValueError('A monitor is already open')
        before = self.state()
        primary = next((s for s in before.values() if s['primary'] and s['width']), None)
        if not primary:
            raise ValueError('No physical primary display')
        self.base = primary['id']
        self.original = before
        if req.get('mode') == 'mirror':
            name = req.get('screen') or self.base
            if name not in before or not before[name]['width']:
                raise ValueError('Choose an active display for mirroring')
            self.output = name
            return self.rectangle()
        if req.get('mode') != 'extend':
            raise ValueError('Unknown display mode')
        backend = req.get('backend', 'evdi')
        if backend == 'existing':
            name = req.get('screen')
            if not name or name == self.base:
                name = next((s['id'] for s in before.values() if s['width'] and not s['primary']), None)
            if name not in before or before[name]['primary'] or not before[name]['width']:
                raise ValueError('An active secondary output is required')
            self.output = name  # Adopt without altering/turning off someone else's monitor.
            return self.rectangle()
        if backend == 'evdi':
            if not os.path.isdir('/sys/module/evdi') or not self.helper or not os.path.isfile(self.helper):
                raise ValueError('EVDI must be prepared locally before starting an extended session')
            self.process = subprocess.Popen([self.helper, '--run'], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            for _ in range(30):
                time.sleep(.1)
                after = self.state()
                found = next((s for s in after.values() if s['connected'] and not s['primary'] and
                              (s['id'] not in before or not before[s['id']]['connected']) and s['id'].startswith('DVI-')), None)
                if found:
                    self.output = found['id']
                    break
                if self.process.poll() is not None:
                    break
            if self.output is None:
                raise ValueError('EVDI did not expose a secondary connector')
        elif backend == 'randr':
            name = req.get('screen')
            item = before.get(name)
            if not item or item['connected'] or item['primary'] or item['width']:
                raise ValueError('RandR requires an explicitly selected unused output')
            if not re.fullmatch(r'(DP|HDMI)-[0-9-]+', name):
                raise ValueError('Unsupported RandR connector')
            self.output = name
        else:
            raise ValueError('Unsupported backend')
        self.owned = True
        return self.configure(req)

    def configure(self, req):
        if not self.owned:
            raise ValueError('Only session-created displays can be configured')
        w, h, hz = req.get('width', 1280), req.get('height', 720), req.get('refreshHz', 60)
        position, rotation = req.get('position', 'right'), req.get('rotation', 'normal')
        if (w, h) not in PRESETS or hz not in (30, 60) or position not in POSITIONS or rotation not in ROTATIONS:
            raise ValueError('Unsupported monitor configuration')
        if len(self.modes) >= 8:
            raise ValueError('Close and reopen the session before adding more modes')
        mode = self.prefix + '-' + str(len(self.modes))
        lines = self.run(['/usr/bin/cvt', str(w), str(h), str(hz)])
        line = next((line for line in lines.splitlines() if line.startswith('Modeline ')), None)
        fields = shlex.split(line or '')[2:]
        if len(fields) != 11 or not all(re.fullmatch(r'[0-9.]+|[+-][hv]sync', v, re.I) for v in fields):
            raise ValueError('Invalid CVT timing')
        old = self.state().get(self.output)
        old_mode = self.active_mode
        old_rotation = self.rotation
        self.run(['/usr/bin/xrandr', '--newmode', mode, *fields])
        self.modes.append(mode)  # Track before applying: a failed partial apply must still be cleaned up.
        try:
            self.run(['/usr/bin/xrandr', '--addmode', self.output, mode])
            where = '--same-as' if position == 'mirror' else '--right-of' if position == 'right' else '--left-of' if position == 'left' else '--above' if position == 'above' else '--below'
            self.run(['/usr/bin/xrandr', '--output', self.output, '--mode', mode, '--rotate', rotation, where, self.base])
            result = self.rectangle()
            primary = self.state().get(self.base)
            if not primary or not primary['primary']:
                raise ValueError('Primary display changed unexpectedly')
            self.active_mode, self.rotation = mode, rotation
            self.applied = self.state()
            return result
        except Exception:
            # For an established session restore its former configuration; an initial failure closes it.
            if old_mode and old and old['width']:
                try:
                    self.run(['/usr/bin/xrandr', '--output', self.output, '--mode', old_mode, '--rotate', old_rotation, '--pos', f"{old['x']}x{old['y']}"])
                except Exception:
                    pass
            raise

    def close(self):
        if self.owned and self.output:
            try:
                state = self.state().get(self.output)
                if state and state['primary'] and self.state().get(self.base, {}).get('width'):
                    self.run(['/usr/bin/xrandr', '--output', self.base, '--primary'])
                    state = self.state().get(self.output)
                if state and not state['primary']:
                    self.run(['/usr/bin/xrandr', '--output', self.output, '--off'])
            except Exception:
                pass
            # Restore coordinates normalized by --left-of/--above only if nobody changed them meanwhile.
            try:
                current = self.state()
            except Exception:
                current = {}
            for name, original in self.original.items():
                if name == self.output or not original['width'] or name not in self.applied:
                    continue
                if current.get(name) == self.applied[name] and (original['x'], original['y']) != (current[name]['x'], current[name]['y']):
                    try:
                        self.run(['/usr/bin/xrandr', '--output', name, '--pos', f"{original['x']}x{original['y']}"])
                    except Exception:
                        pass
            for mode in reversed(self.modes):
                for args in (['--delmode', self.output, mode], ['--rmmode', mode]):
                    try:
                        self.run(['/usr/bin/xrandr', *args])
                    except Exception:
                        pass
        if self.process:
            self.process.terminate()
            try:
                self.process.wait(timeout=3)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait(timeout=3)
        self.output = None


def main():
    monitor = Monitor(sys.argv[1] if len(sys.argv) > 1 else '')
    stopping = False
    def stop(*_):
        nonlocal stopping
        stopping = True
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    expires = time.monotonic() + 20
    try:
        while not stopping and time.monotonic() < expires:
            if not select.select([sys.stdin], [], [], 1)[0]:
                continue
            line = sys.stdin.readline(8193)
            if not line:
                break
            try:
                if len(line) > 8192:
                    raise ValueError('Request too large')
                req = json.loads(line)
                op = req.get('operation')
                if op == 'open':
                    result = monitor.open(req)
                elif op == 'configure':
                    result = monitor.configure(req)
                elif op == 'renew':
                    result = monitor.rectangle()
                elif op == 'close':
                    break
                else:
                    raise ValueError('Unknown operation')
                expires = time.monotonic() + 20
                print(json.dumps(dict(ok=True, rectangle=result, owned=monitor.owned)), flush=True)
            except Exception:
                # Fixed diagnostic: never echo requests, tokens, environment or process output.
                print(json.dumps(dict(ok=False, error='Monitor operation failed; check the locally prepared backend.')), flush=True)
                if monitor.output is None or not monitor.modes and monitor.owned:
                    break
    finally:
        monitor.close()


if __name__ == '__main__':
    main()
