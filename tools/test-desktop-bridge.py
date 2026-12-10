"""Validate display discovery without touching a real display or capturing it."""
import importlib.util
from pathlib import Path
import unittest

path = Path(__file__).resolve().parent.parent / 'agent/PhoneBox.Agent/Unix/DesktopBridge.py'
spec = importlib.util.spec_from_file_location('desktop_bridge', path)
bridge = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bridge)


class ScreensTests(unittest.TestCase):
    def test_two_displays_keep_their_real_positions(self):
        screens = bridge.screens('Monitors: 2\n 0: +*eDP-1 1920/344x1080/194+0+0 eDP-1\n 1: +HDMI-1 1280/300x720/169+1920+0 HDMI-1')
        self.assertEqual([s['id'] for s in screens], ['eDP-1', 'HDMI-1'])
        self.assertEqual(screens[1]['x'], 1920)
        self.assertEqual(screens[1]['height'], 720)

    def test_malformed_or_excessive_displays_are_not_captured(self):
        self.assertEqual(bridge.screens(' 0: bad 0/0x1080/200+0+0\n 1: giant 99999/1x99999/1+0+0'), [])
        self.assertEqual(bridge.screens('not a monitor'), [])


if __name__ == '__main__':
    unittest.main()
