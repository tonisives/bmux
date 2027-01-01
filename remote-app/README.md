# bmux remote

One Expo/Metro app for web, iOS and Android. The native apps are free companions
to a bmux account. Relay and rented boxes are purchased on the web.

## Development

Run commands from this directory:

```sh
pnpm install --frozen-lockfile --child-concurrency=4
pnpm check
pnpm web
pnpm ios
pnpm android
pnpm export:web
```

Web uses the page's own origin for cookies and signaling. Serve its export with
the connection service. Native builds default to `https://remote.bmux.cc` and
the separate `@tonisives/bmux-remote` EAS project. `EXPO_PUBLIC_REMOTE_ORIGIN`
and `EXPO_PUBLIC_EAS_PROJECT_ID` override those defaults. Production needs
APNs/FCM credentials and provisioning for `cc.bmux.remote`.
Supply the Android Firebase client configuration through the
`GOOGLE_SERVICES_JSON` file environment variable in EAS.

The native viewer uses react-native-webrtc and requires a development or release
build. Expo Go does not include that module. Generated native projects are
ignored; app.config.ts and the lockfile are the sources of configuration.

iOS uses Expo's scene lifecycle through `expo-build-properties` for Xcode 27 and
iOS 27. Generate a fresh native project with
`pnpm exec expo prebuild --clean --platform ios --no-install`, then run
`pnpm verify:ios` before installing pods or building. This checks the scene
manifest, React Native window startup and app/development-client URL schemes.

iOS development builds open Expo's native server chooser. The remote Metro
server at `https://metro-mobile.bmux.cc` is available from the first launch;
choose it or use **Enter URL manually** to connect to another server. Expo keeps
successfully opened URLs in its native history. Reopening shows the chooser,
and its Settings tab can enable automatic launch of the most recent server.
That explicit preference keeps a saved server ahead of an expired default entry.
`BMUX_DEV_METRO_URL` changes the built-in remote entry when generating the native
project. Changes to this native setup require rebuilding the development app.

## Client behavior

- Machines, sessions, windows and pages use the same tree layout across platforms.
- Demo opens a list with two local pages, Docs and Notes, without sign-in or a
  live view. Notes is editable after taking control.
- Sessions, Settings and Search are the three bottom tabs. The bell opens
  notifications. Machine setup and the included browser are in Settings.
- Web windows and native tablets place sessions beside the browser. Phones show
  the list or the page, including in landscape.
- The page title opens details, controls and page switching. The browser fills
  the area below its title bar.
- Opening a page or attention request starts in Watch.
- Zoom and pan are local. Fit viewport explicitly changes the host viewport
  while its viewer owns the control lease.
- Backgrounding closes the live view and releases control. Returning reconnects
  to the same host generation and page.
- Attention links and push data carry an opaque attention ID. The app resolves
  the authenticated target and checks its host generation, session and pane.
- Open requests mark their matching pages. The notification inbox shows the
  computer, session, page and checking/completed status.
- Native login credentials and per-account signing seeds use SecureStore.
- Notifications use Expo tokens. Settings offers Enable notifications and shows
  the registration status. Returning from
  system settings rechecks permission without prompting.

The shared signed viewer lives in remote/web/client.ts. Platform adapters supply
WebRTC, storage, signing, WebSocket and lifecycle behavior without changing web
Origin checks.

## Integration status

The standalone web export, iOS simulator Release build and Android arm64 Release
build compile. The native PKCE client, rotating-token storage and sign-out
adapter follow the shared mobile contract. The backend implementation is still
in progress. INTEGRATION.md records the integration behavior and runtime checks.
No desktop Origin header is used.

The client includes the revisioned attention inbox and Resume flow, default
profile discovery, session/page creation, host-side proxy setup and testing,
stream quality, and included browser opening. Backend/host integration and real
device verification remain release gates. A resume acknowledgement is not
treated as script verification.

The local Android Release APK uses Expo's generated development signing key.
Store uploads require the separate production credentials and app records.

## Verification

`pnpm check` covers coordinate conversion, stale attention targets, push/link
parsing and native/browser signing interoperability. The parent viewer unit
tests cover platform injection, signed offers and watch-only opening. The Remote
app workflow exports web, checks the generated iOS scene setup and compiles both
native projects. Its iOS 27 simulator smoke test launches the Release app, checks
that its process stays alive and saves a screenshot. A separate Debug build
checks the actual native server chooser, editable URL, a connection to a
disposable Metro server, and saved history after reopening. Shared browser changes
additionally require Check and Portable hosts on the final commit.

The `ios` job compiles the app, and the `ios-launch` job downloads and launches it
on a fresh machine. `node scripts/ios-launch-smoke.mjs prepare` starts the newest
iOS 27 simulator that supports the device. `pnpm smoke:ios` requires that prepared
simulator; `node scripts/ios-launch-smoke.mjs cleanup` runs even if a check fails. The `remote-app-ios-launch` artifact includes the screenshot, runtime
inventory, command timings and boot/install diagnostics.
The `remote-app-ios-dev-launcher` artifact includes the Debug launcher screenshot,
native UI test screenshots and hierarchy, Metro log and test result. The Swift
bootstrap check covers upgrade migration, preserving manually saved servers and
launch preferences, duplicate entries and restoring an expired default entry.

Before starting the simulator for Debug, the workflow uses the CocoaPods Ruby
environment to run `ruby scripts/add-ios-launcher-tests.rb`, which creates and
compiles the launcher test. `pnpm smoke:ios:launcher` requires that compiled test, the built Debug app and the prepared simulator. Its Metro server
runs only for that check and stops when the check finishes. The simulator app is
uploaded after a successful compile even if a later launch or UI check fails.

The chooser runner is a standalone XCTest project with no application build
dependency. To verify harness or JavaScript UI changes against a retained Debug app, dispatch
`remote-app.yml` with `retained_app_run` set to its build run ID. It invokes the
separate Remote chooser workflow without cancelling a normal app build. The
same dispatch also checks and exports the current web app, then runs its browser
test. Reuse
requires successful native compilation and startup, an unchanged native build
job, native configuration, dependencies and assets, and the original artifact's verified SHA-256
digest. A fresh iOS 27 simulator runs the same launch and chooser assertions;
the artifact includes provenance, screenshots, test counts and cleanup results.
Source-only changes under `src/` are served by a fresh Metro fixture. Its receipt
records the checkout SHA, source tree and bundle hash separately from the
retained native executable hashes.

Clawtab theme attribution is recorded in THIRD_PARTY_NOTICES.md.

## Adaptive iPhone layout

The app uses Expo SDK 58 and React Native 0.88. Native builds require Xcode 27.1 or newer. Scene support is supplied by Expo itself.

The workspace measures its available content bounds. At 768 points it shows sessions beside the browser; smaller windows show the selected page with a back action. Left and right safe areas are excluded when deciding whether navigation fits. Reserved display divisions place panels beside a vertical fold or above and below a horizontal fold. If two panels cannot fit, the active panel uses the larger clear region. The list remains mounted while hidden, preserving its disclosure and scroll state. Browser selection and control ownership do not change on resize, and resizing never requests control or resizes the host browser automatically.

iOS forms use native page sheets and their own safe area provider, so the system places them on the appropriate side of a fold. CI builds both native configurations with Xcode 27.1 and launches on a standard iPhone and iPhone Duo. Geometry tests cover fold placement; browser tests cover page and input continuity across compact, open, portrait and narrow app windows. Native hinge transitions still need Device Hub review.
