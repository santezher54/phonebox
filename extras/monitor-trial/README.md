# EVDI one-boot compatibility trial

The Intel/NVIDIA Mint laptop is running kernel `7.0.0-43-generic`. VKMS previously
caused a black screen; a separate Intel DP-1 trial was rejected and reverted. The
user has no HDMI display emulator. Genuine extension remains unverified.

The official EVDI **v1.15.1** module and library have been compiled locally against
this exact kernel. The local bundle is in `dist/monitor-trial/`, including original
source and licenses, hashes, module, library and an independent monitor helper.
Compilation is not proof of GPU or compositor stability. No EVDI code has been
installed or loaded. The helper's generated EDID passes checksum validation and
announces a 1280 × 720 preferred test mode; the helper only opens an existing EVDI
card and never adds one or loads a module.

## Concrete proposed action, requiring user authorization

Run the root installer only after the user authorizes a one-boot driver trial:

```sh
python3 extras/monitor-trial/install-once.py dist/monitor-trial
pkexec /usr/bin/python3 /absolute/repo/extras/monitor-trial/install-once.py /absolute/repo/dist/monitor-trial --install
```

The first command only verifies hashes and kernel metadata. The second copies
`evdi.ko` to `/lib/modules/7.0.0-43-generic/updates/phonebox-trial/`, installs
`/etc/systemd/system/phonebox-evdi-trial.service`, creates a root-owned rollback
script and a next-boot marker under `/var/lib/phonebox-monitor-trial/`, refreshes
module dependencies and enables the unit. It neither loads a module now nor
reboots, changes Xorg configuration, enables PhoneBox autostart or touches pairing.

At the next user-initiated boot the unit removes its marker and syncs the disk **before** loading
EVDI, after Intel's driver and before the display manager. The reason is EVDI's
own warning that adding a GPU dynamically to an already running Xorg can crash it.
If that trial causes trouble, a subsequent reboot skips the trial because the
marker has already been removed. This recovery design cannot guarantee that a
new driver will not cause a crash or require a forced shutdown.

The user chooses when to save work and reboot. After login, verify the physical
screen first. Only then run `dist/monitor-trial/phonebox-monitor --check` and test
`--run` to announce the virtual output. That userspace trial is also unvalidated
and should initially be time-bounded. Do not enable the failed VKMS driver.

## Remove the staged trial

```sh
pkexec /usr/bin/python3 /var/lib/phonebox-monitor-trial/remove.py
```

This disables the unit, removes the marker and the unchanged trial module, and
refreshes systemd/module metadata. It never unloads a running driver; reboot to
complete removal if EVDI is loaded. Refuse to replace an existing trial or install
for a different kernel. Rebuild after a kernel upgrade.

Sources: [official EVDI release](https://github.com/DisplayLink/evdi/releases/tag/v1.15.1),
[EVDI module setup and hotplug warning](https://github.com/DisplayLink/evdi/blob/main/module/README.md).

## First hardware result — 2026-12-10

The user authorized staging the one-boot trial and subsequently rebooted. The unit
loaded EVDI before Xorg; the user confirmed the physical laptop screen was normal.
An initial PhoneBox attempt timed out because the helper needed about 6.5 seconds
to connect, beyond the worker's original three-second discovery window. The worker
now allows eight seconds of polling, with a 20-second RPC deadline and 25-second
client deadline. Backend detection checks the loaded module directory rather than
an optional sysfs version file.

With that correction, a supervised 20-second trial created `DVI-I-2-1` at
1280×720, offset +1920+0, alongside primary `eDP-1` at 1920×1080. The user
confirmed the physical image remained normal. Closing the worker removed the
additional active monitor. This does not enable persistent module loading or
validate all resolutions, frame rates or phone playback. The earlier preparation
notes above describe the bundle before installation.
