# PhoneBox Custom updates

## Release a new version

1. Finish and test the code changes.
2. Run `python3 scripts/release-custom.py 0.11.2` with the next desired version.
   It increments Android's version code and retains the package and certificate.
3. Update `docs/CUSTOM-RELEASE-NOTES.md` with the changes for users.
4. Commit and push the changes, including `android/custom-release.json`, to main.

The **PhoneBox Custom update** workflow builds the release APK, runs Android lint
and unit tests, verifies its package, version and permanent signing certificate,
tests the desktop helper and pairing/desktop permissions, and publishes the matching
Linux agent. The latest GitHub release contains `PhoneBox-<version>.apk`,
`PhoneBoxAgent-<version>-linux-x64.zip` and `SHA256SUMS-<version>.txt`. The phone's existing updater understands those asset names.
It will not overwrite an existing release. The previous release's version code
and certificate are checked before publication.

Manual retries are available through Actions → PhoneBox Custom update → Run
workflow, before a release has been published. Editing code without increasing
the release metadata does not publish an unfinished version.

## Signing and recovery

The release package stays `net.oxog.phonebox.deskpanel.custom`. Custom release
builds fail if the permanent key is missing; they never fall back to debug signing.
The public certificate's SHA-256 fingerprint is in `android/custom-release.json`.
The PKCS#12 key and password are stored outside the checkout, under the user's
protected `~/.config/phonebox-custom-signing/` directory, separate from the app's
settings so uninstalling or purging PhoneBox does not remove the signing key. Back up that entire directory
to a protected external location. Losing this key prevents normal updates to
installed copies signed by it. Never commit or publish the keystore or password.

GitHub Actions uses four encrypted repository secrets:
`PHONEBOX_CUSTOM_KEYSTORE_BASE64`, `PHONEBOX_CUSTOM_STORE_PASSWORD`,
`PHONEBOX_CUSTOM_KEY_ALIAS`, and `PHONEBOX_CUSTOM_KEY_PASSWORD`. The signing file
is restored only on the build runner and removed afterward; it is not uploaded
as an artifact. The workflow verifies the APK signer against the public fingerprint.

## Phones and the desktop agent

The laptop's update source must be `santezher54/phonebox`. Automatic installation
is disabled on this laptop to avoid the official USB installer targeting the
separate official package; update checks and paired Wi-Fi APK delivery still work.
Each phone must run the permanently signed custom app, be paired over Wi-Fi,
and be able to reach the running desktop agent. On ordinary Android phones the
user taps the update notice and confirms installation. The first update can also
ask for permission to install apps from PhoneBox Custom. Updates are not silent.

The experimental 0.11.0 APK had a temporary signature. Export anything needed
from it and replace that experimental **PhoneBox Custom** once with the stable
signed APK, then pair again. Do not remove the separate official PhoneBox app.
Later custom releases use the same key and update without uninstalling.

The original PhoneBox app cannot install a Custom APK over itself; its package
is different. Do not mix official and custom APKs or use the official app's USB
installer for custom builds. The desktop service remains manual-start on this
laptop, as requested; it must be running to deliver update notifications.

## Pairing QR codes

The custom agent opens `https://santezher54.github.io/phonebox/pair/`, with pairing
details in the URL fragment only. This project's published pairing page pins
Android intents to `net.oxog.phonebox.deskpanel.custom`; it never offers an
ambiguous `phonebox://` fallback that could open the official app. Use Chrome
on Android if a browser does not support intent links. PhoneBox Custom 0.11.1
already accepts the resulting link; this fix does not need a new phone APK.

After updating the desktop agent, close any old QR dialog, refresh settings and
generate a new QR. Old QR codes point at the upstream page and expire anyway.
The **PhoneBox Custom Linux agent** workflow tests pairing and produces the
desktop binary when the agent needs to be updated independently of the APK.
For desktop viewing and extension prerequisites, see [REMOTE-DESKTOP.md](REMOTE-DESKTOP.md).

## Update from a QR code

The permanent QR in `tools/pages/update-qr.png` opens
`https://santezher54.github.io/phonebox/update/`. It carries no pairing code,
does not expire, and never launches the already installed app. The page queries
the latest public GitHub release and offers its versioned Custom APK directly.
Android still asks the user to open the download and confirm the update.
The pairing QR page offers the same download option before its pairing controls.
An API failure leaves a link to the latest release page for manual download.
No new phone APK or desktop agent is required for this web page change.
