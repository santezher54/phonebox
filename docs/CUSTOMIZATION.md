# Personal customization workspace

Start here for changes to the panel design and widgets. Keep the upstream folder
structure so updates and existing build commands continue to work.

## Preview the design

From the repository root:

```sh
bash scripts/preview.sh
```

Open <http://127.0.0.1:8790/panel/> for the phone panel or
<http://127.0.0.1:8790/settings/> for the layout editor. Stop the server with
Ctrl+C. To use another port, run `bash scripts/preview.sh 8791`.

The preview uses simulated data. Saved layouts belong to this browser's local
storage, not the installed PhoneBox configuration or tracked source files.
Reload after source changes. Export any layout you want to keep from the editor.
No Android phone, .NET SDK or Android SDK is needed for this preview.

## Where to edit

| Change | Source |
| --- | --- |
| Panel colors, spacing, typography and widget styles | `android/app/src/main/assets/www/style.css` |
| Widget rendering and interaction | `android/app/src/main/assets/www/widgets/` |
| Panel navigation, pages and data handling | `android/app/src/main/assets/www/main.js` |
| Widget names, sizes and options in the editor | `agent/PhoneBox.Agent/widgets.json` |
| Reusable panel layouts | `agent/PhoneBox.Agent/templates.json` |
| Desktop settings and layout editor | `agent/PhoneBox.Agent/settings.html` |
| Preview data and API mocks | `tools/pages/demo.js` |
| Shared translations | `android/app/src/main/assets/www/i18n.js` and `locale-*.js` alongside it |

## Work plan

- [x] Download the upstream source.
- [x] Identify the design and widget entry points.
- [x] Add a preview command that works from any working directory.
- [x] Choose a dashboard with more charts and system information.
- [x] Add the Telemetry template and review it in the preview.
- [x] Check phone landscape (780 × 360) and portrait (390 × 844) layouts.
- [ ] Build and try a customized installation after reviewing the design.

The Telemetry template contains CPU, GPU, RAM and ping summary tiles; CPU/GPU,
memory and network history charts; memory and disk usage; and top CPU processes.
It uses existing widgets and the current theme, without new polling or external
services. In the preview, choose page **Telemetry** from the navigation dots or
the page picker. The preview uses simulated values, not this laptop's readings.

An importable page is available at
[`extras/customization/telemetry-page.json`](../extras/customization/telemetry-page.json).
In the settings page's layout editor, use **Import** to add this page, then save
the configuration when you want to apply it. The checked-out template itself is
included in future source builds; it does not update the installed application.
The preview screenshot beside that JSON file is a visual reference using demo data.

## Listening room

The **Listening room** template is a full-screen music player. The existing
Now playing widget now offers **Player layout → Immersive**; Classic remains
the default. The immersive view uses large cover art, the existing album-color
ambient tint, prominent transport buttons, seek progress and volume. In portrait,
the cover and track information stack above the controls. No additional external
connections, audio capture or animations are introduced.

Choose **Listening room** in the preview page picker. An importable layout is at
[`extras/customization/music-studio-page.json`](../extras/customization/music-studio-page.json).
Importing the layout alone into the stock app does not install the new CSS and
JavaScript. To use this design on the phone, build and install a customized Android
APK. Rebuild the desktop agent too for its embedded preview and updated catalog.
Keep the current installed version until the preview design has been reviewed.

Debug APKs are named **PhoneBox Custom** and use the application ID
`net.oxog.phonebox.deskpanel.custom`. They can be installed alongside the upstream
app. Pair the custom app over Wi-Fi using the desktop agent's QR code; the
upstream agent's USB installer still targets the official package. Release builds
keep the upstream application ID unless the custom release option is passed.
The signed custom release workflow uses the permanent key and the same custom
package. See [CUSTOM-UPDATES.md](CUSTOM-UPDATES.md) for publication, signing backup
and the one-time migration from the experimental debug APK.

Validation: source consistency checks and 41 browser tests passed, including
landscape/portrait fit, track switching, seeking, play/pause, artwork fit and
compact volume controls. Preview values and cover art are simulated.

## Validate and build

Run the source consistency check after changes:

```sh
python3 tools/check-release.py
```

For UI changes, follow the browser checks in [DEVELOPMENT.md](DEVELOPMENT.md).
A new widget also needs its catalog entry, icon, demo mock and other integration
points listed in [CONTRIBUTING.md](../CONTRIBUTING.md). Keep UI compatibility with
the supported Android WebViews and use the existing translation functions.

The laptop currently has Python 3.12 and Node.js 26. The upstream browser tooling
documents Node.js 22; compatibility with the installed Node version has not been
tested. The .NET SDK and Java were not found on PATH during setup. Full agent
builds require .NET 10; Android builds require JDK 17 and Android SDK Platform 35.
See [DEVELOPMENT.md](DEVELOPMENT.md) before installing build dependencies.

The installed desktop agent remains separate from this checkout. For future
agent development, use an isolated configuration and port as described under
"Isolated agent runs" in the development guide. Do not run a development agent
against the user's regular configuration.
