"""Monitor lifecycle contract tests. No display, module or external command is changed."""
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch, Mock

path=Path(__file__).resolve().parents[1]/'agent/PhoneBox.Agent/Unix/VirtualMonitorWorker.py'
spec=importlib.util.spec_from_file_location('monitor_worker',path)
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
BASE='Screen 0: current 1920 x 1080\neDP-1 connected primary 1920x1080+0+0 (normal)\nDP-1 disconnected (normal)\n'
EXT='Screen 0: current 3200 x 1080\neDP-1 connected primary 1920x1080+0+0 (normal)\nDP-1 disconnected 1280x720+1920+0 (normal)\n'
MODEL='Modeline "1280x720_60.00" 74.50 1280 1344 1472 1664 720 723 728 748 -hsync +vsync\n'
class Fake:
 def __init__(self,fail=False):self.calls=[];self.ext=False;self.fail=fail
 def __call__(self,args):
  self.calls.append(args)
  if args[-1]=='--query':return EXT if self.ext else BASE
  if args[0]=='/usr/bin/cvt':return MODEL
  if '--mode' in args:
   if self.fail:raise RuntimeError('Crtc rejected')
   self.ext=True
  if '--off' in args:self.ext=False
  return ''
class MonitorTests(unittest.TestCase):
 def test_evdi_can_connect_after_the_library_five_second_startup_wait(self):
  queries=0
  def query(args):
   nonlocal queries
   self.assertEqual(args,['/usr/bin/xrandr','--query'])
   queries+=1
   return BASE+('DVI-I-2-1 connected (normal)\n' if queries>66 else 'DVI-I-2-1 disconnected (normal)\n')
  process=Mock();process.poll.return_value=None
  worker=m.Monitor('/fixed/helper',execute=query)
  worker.configure=Mock(return_value={'id':'DVI-I-2-1','width':1280,'height':720,'x':1920,'y':0})
  with patch.object(m.os.path,'isdir',return_value=True),patch.object(m.os.path,'isfile',return_value=True),patch.object(m.subprocess,'Popen',return_value=process),patch.object(m.time,'sleep'):
   rect=worker.open({'mode':'extend','backend':'evdi'})
  self.assertEqual(rect['id'],'DVI-I-2-1');self.assertTrue(worker.owned)
  worker.configure.assert_called_once()
 def test_mirror_never_changes_or_disables_an_existing_display(self):
  fake=Fake();worker=m.Monitor(execute=fake)
  rect=worker.open({'mode':'mirror','screen':'eDP-1'})
  self.assertEqual((rect['x'],rect['y'],rect['width']),(0,0,1920))
  worker.close();self.assertTrue(all(call[-1]=='--query' for call in fake.calls))
 def test_randr_requires_an_explicit_unused_connector(self):
  fake=Fake();worker=m.Monitor(execute=fake)
  with self.assertRaises(ValueError):worker.open({'mode':'extend','backend':'randr','screen':'eDP-1'})
  self.assertFalse(any('--newmode' in call for call in fake.calls))
 def test_owned_output_is_positioned_and_only_that_output_is_disabled(self):
  fake=Fake();worker=m.Monitor(execute=fake)
  rect=worker.open({'mode':'extend','backend':'randr','screen':'DP-1'})
  self.assertEqual(rect['x'],1920);self.assertEqual(rect['width'],1280)
  worker.close()
  self.assertIn(['/usr/bin/xrandr','--output','DP-1','--off'],fake.calls)
  self.assertFalse(any('--off' in call and 'eDP-1' in call for call in fake.calls))
 def test_failed_initial_enable_is_still_cleaned(self):
  fake=Fake(fail=True);worker=m.Monitor(execute=fake)
  with self.assertRaises(RuntimeError):worker.open({'mode':'extend','backend':'randr','screen':'DP-1'})
  worker.close();self.assertTrue(any('--delmode' in call for call in fake.calls))
  self.assertTrue(any('--rmmode' in call for call in fake.calls))
 def test_unknown_settings_do_not_create_a_mode(self):
  fake=Fake();worker=m.Monitor(execute=fake);worker.output='DP-1';worker.owned=True
  with self.assertRaises(ValueError):worker.configure({'width':99999,'height':99999})
  self.assertFalse(any('--newmode' in call for call in fake.calls))
 def test_existing_secondary_is_adopted_without_owning_or_switching_it_off(self):
  calls=[]
  def query(args):calls.append(args);return BASE+'HDMI-1 connected 1280x720+1920+0 (normal)\n'
  worker=m.Monitor(execute=query);worker.open({'mode':'extend','backend':'existing','screen':'HDMI-1'})
  self.assertFalse(worker.owned);worker.close();self.assertTrue(all(call[-1]=='--query' for call in calls))
if __name__=='__main__':unittest.main()
