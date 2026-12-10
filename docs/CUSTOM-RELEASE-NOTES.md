PhoneBox Custom 0.11.2 adds the Remote desktop page for Linux X11:

- View the laptop display on your paired phone.
- Enable control to click, drag, scroll, send text and use common keyboard shortcuts.
- Experimental extension controls require an existing virtual output. They are disabled when none is available.
- Stop sharing or return to view-only mode at any time. Sharing and control require separate permissions in the laptop widget settings.

Install the APK on the phone and the matching Linux agent on the laptop. The
feature sends approximately one image per second for light desktop work.
**Compatibility issue:** VKMS caused a black screen on this Intel/NVIDIA Mint
laptop; a reboot restored normal display. Keep that driver disabled and test
only mirroring/control on this laptop. See docs/REMOTE-DESKTOP.md for details.

The APK uses the same permanent signing key as 0.11.1 and updates it normally.
Your existing pairing should remain intact. The earlier experimental 0.11.0 APK
used a temporary key and needs a one-time manual replacement.
