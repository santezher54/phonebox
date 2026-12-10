"""Reviewable one-boot driver trial. --check never changes system state.
No driver is loaded by this installer. No Xorg configuration is changed.
"""
import argparse,hashlib,json,os,shutil,subprocess
from pathlib import Path

UNIT='phonebox-evdi-trial.service'
STATE=Path('/var/lib/phonebox-monitor-trial')

def main():
 parser=argparse.ArgumentParser(description=__doc__)
 parser.add_argument('package',type=Path)
 parser.add_argument('--install',action='store_true',help='root only: stage one next-boot trial; do not load a module now')
 args=parser.parse_args();package=args.package.resolve()
 data=json.loads((package/'manifest.json').read_text())
 kernel=os.uname().release
 if kernel!=data['kernel']: raise SystemExit('Kernel changed: rebuild the trial package first')
 for filename,digest in data['sha256'].items():
  if Path(filename).name!=filename: raise SystemExit('Invalid manifest filename')
  if hashlib.sha256((package/filename).read_bytes()).hexdigest()!=digest: raise SystemExit('Trial package hash mismatch')
 vermagic=subprocess.check_output(['/usr/sbin/modinfo','-F','vermagic',str(package/'evdi.ko')],text=True).strip()
 if not vermagic.startswith(kernel+' '):raise SystemExit('Module kernel mismatch')
 print('Package hashes and kernel match. This does not establish display-driver stability.')
 if not args.install:
  print('CHECK ONLY: no system changes. Proposed: install module and stage exactly one next boot before Xorg.');return
 if os.geteuid()!=0:raise SystemExit('--install requires local administrator authorization')
 if Path('/sys/module/evdi').exists() or Path('/sys/module/vkms').exists():raise SystemExit('A virtual driver is already loaded; no changes made')
 target=Path('/lib/modules')/kernel/'updates/phonebox-trial/evdi.ko'
 unit=Path('/etc/systemd/system')/UNIT
 if target.exists() or unit.exists() or STATE.exists():raise SystemExit('Existing trial found; remove/review it before installing another')
 # All prerequisites are checked before writing. The marker is created last.
 try:
  target.parent.mkdir(parents=True,exist_ok=True)
  shutil.copyfile(package/'evdi.ko',target);target.chmod(0o644)
  shutil.copyfile(package/UNIT,unit);unit.chmod(0o644)
  STATE.mkdir(mode=0o700)
  removal='''#!/usr/bin/python3
import hashlib,os,subprocess
from pathlib import Path
if os.geteuid()!=0:raise SystemExit('Run with local administrator authorization')
unit=Path('/etc/systemd/system/phonebox-evdi-trial.service')
marker=Path('/var/lib/phonebox-monitor-trial/next-boot')
subprocess.run(['systemctl','disable','phonebox-evdi-trial.service'],check=False)
marker.unlink(missing_ok=True)
unit.unlink(missing_ok=True)
module=Path(MODULE_PATH)
if module.exists() and hashlib.sha256(module.read_bytes()).hexdigest()==MODULE_HASH:module.unlink()
subprocess.run(['/usr/sbin/depmod','-a',KERNEL],check=False)
subprocess.run(['systemctl','daemon-reload'],check=False)
state=Path('/var/lib/phonebox-monitor-trial')
(state/'remove.py').unlink(missing_ok=True)
try:state.rmdir()
except OSError:pass
print('Next-boot trial removed. No running driver was unloaded. Reboot if EVDI is loaded.')
'''.replace('MODULE_PATH',repr(str(target))).replace('MODULE_HASH',repr(data['sha256']['evdi.ko'])).replace('KERNEL',repr(kernel))
  remove=STATE/'remove.py';remove.write_text(removal);remove.chmod(0o700)
  subprocess.run(['/usr/sbin/depmod','-a',kernel],check=True)
  subprocess.run(['systemctl','daemon-reload'],check=True)
  subprocess.run(['systemctl','enable',UNIT],check=True)
  (STATE/'next-boot').write_text('one trial\n');(STATE/'next-boot').chmod(0o600)
 except Exception:
  subprocess.run(['systemctl','disable',UNIT],check=False)
  target.unlink(missing_ok=True);unit.unlink(missing_ok=True)
  if STATE.exists():shutil.rmtree(STATE)
  subprocess.run(['/usr/sbin/depmod','-a',kernel],check=False)
  subprocess.run(['systemctl','daemon-reload'],check=False)
  raise
 print('Staged for exactly the next boot. The marker is removed BEFORE loading EVDI.')
 print('No module was loaded now. A second reboot skips this trial if the first causes trouble.')
 print('Remove with: pkexec /usr/bin/python3 /var/lib/phonebox-monitor-trial/remove.py')

if __name__=='__main__':main()
