PhoneBox Custom 0.11.2 adds the Remote desktop page for Linux X11:

- View the laptop display on your paired phone.
- Enable control to click, drag, scroll, send text and use common keyboard shortcuts.
- On a laptop with an enabled virtual display driver, extend the desktop with a 1280 × 720 second screen and move windows between displays.
- Stop sharing or return to view-only mode at any time. Sharing and control require separate permissions in the laptop widget settings.

Install the APK on the phone and the matching Linux agent on the laptop. The
feature sends approximately one image per second for light desktop work.
See docs/REMOTE-DESKTOP.md in the repository for setup, including the local
administrator step to enable the virtual display driver after reboot.

The APK uses the same permanent signing key as 0.11.1 and updates it normally.
Your existing pairing should remain intact. The earlier experimental 0.11.0 APK
used a temporary key and needs a one-time manual replacement.
