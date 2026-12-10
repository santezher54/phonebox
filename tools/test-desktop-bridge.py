"""Validate display discovery without touching a real display or capturing it."""
import importlib.util
from pathlib import Path
import unittest
from types import SimpleNamespace
from unittest.mock import patch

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
        self.assertEqual(bridge.screens(' 0: fake 820/170x720/150+1920+0 '), [])

    def test_extension_uses_only_discovered_outputs_and_fixed_geometry(self):
        monitor = ' 0: +*eDP-1 1920/344x1080/194+0+0 eDP-1'
        query = 'Screen 0: current 1920 x 1080\neDP-1 connected primary 1920x1080+0+0\nVirtual-2-1 connected (normal)\n'
        with patch.object(bridge.subprocess, 'run', side_effect=[SimpleNamespace(stdout=monitor), SimpleNamespace(stdout=query), SimpleNamespace(stdout='')]) as run:
            self.assertEqual(bridge.main({'action': 'extend', 'screen': 'anything;exec'}), {'ok': True})
            self.assertEqual(run.call_args_list[-1].args[0], ['/usr/bin/xrandr', '--output', 'Virtual-2-1', '--mode', '1280x720', '--right-of', 'eDP-1'])

    def test_sharp_capture_preserves_native_pixels_without_jpeg_loss(self):
        import base64, io
        from PIL import Image
        monitor = ' 0: +*eDP-1 1920/344x1080/194+0+0 eDP-1'
        query = 'Screen 0: current 1920 x 1080\neDP-1 connected primary 1920x1080+0+0'
        original = Image.new('RGB', (1920,1080), (16,127,240))
        with patch.object(bridge, 'native_capture', return_value=SimpleNamespace(monitors=lambda:bridge.screens(monitor), image=lambda rect:original)):
            frame = bridge.main({'action':'frame','screen':'eDP-1','quality':'sharp'})
        image = Image.open(io.BytesIO(base64.b64decode(frame['jpeg'])))
        self.assertEqual(frame['mime'],'image/png')
        self.assertEqual(image.size,(1920,1080))
        self.assertEqual(image.getpixel((100,100)),(16,127,240))

    def test_capture_of_an_unknown_output_never_reads_another_monitor(self):
        from unittest.mock import Mock
        capture=SimpleNamespace(monitors=lambda:[dict(id='primary',width=1920,height=1080,x=0,y=0)],image=Mock())
        with patch.object(bridge,'native_capture',return_value=capture):
            with self.assertRaises(ValueError):bridge.main({'action':'frame','screen':'removed-output'})
        capture.image.assert_not_called()

    def test_balanced_capture_is_bounded_for_wifi(self):
        import base64,io
        from PIL import Image
        capture=SimpleNamespace(monitors=lambda:[dict(id='virtual',width=1920,height=1080,x=1920,y=0)],image=lambda rect:Image.new('RGB',(1920,1080),(20,40,80)))
        with patch.object(bridge,'native_capture',return_value=capture):
            frame=bridge.main({'action':'frame','screen':'virtual','quality':'balanced'})
        self.assertEqual(frame['mime'],'image/jpeg')
        self.assertEqual(Image.open(io.BytesIO(base64.b64decode(frame['jpeg']))).size,(1280,720))

    def test_extension_without_a_real_virtual_output_is_refused(self):
        monitor = ' 0: +*eDP-1 1920/344x1080/194+0+0 eDP-1'
        with patch.object(bridge.subprocess, 'run', side_effect=[SimpleNamespace(stdout=monitor), SimpleNamespace(stdout='eDP-1 connected primary 1920x1080+0+0')]):
            with self.assertRaises(ValueError): bridge.main({'action': 'extend'})


if __name__ == '__main__':
    unittest.main()
