# Pane zoom fixture readiness

The 4x4 zoom regression waits for the default memory limit to unload background
panes, then checks selection and native focus after their history is restored.
Chromium focuses those history entries during restoration; the runtime returns
that automatic focus to the selected pane while human input still selects panes.
The case retains exact overlay positioning, shield shortcuts, and editor Undo
assertions across repeated zoom cycles.

The full pane zoom Check exposed an agent-identity fixture calling the CLI before
its isolated socket was listening. It now waits for status, verifies the process
ID, and uses `--no-start` for every CLI request. The automation lease fixture
uses the same readiness check and selects and focuses its pane before sending
native reload shortcuts through macOS. Its reload and direct-command denial
assertions retain their existing deadlines. Repeat both cases in focused CI.

# Reddit integration check fixture readiness

The full Reddit integration Check exposed two existing fixture races. The local
site safety fixture now waits for its isolated control server, verifies its
process ID, and uses `--no-start` for every CLI request. The Vim page-key fixture
resets through its configured `gg` action and verifies position zero before the
next key. A direct page scroll could be overwritten by the preceding keyboard
animation, even after two rendered frames. Repeat both cases in focused CI;
keep the exact scroll and safety assertions.

# November 10 release fixture readiness

The agent-notice fixture could issue its first CLI request after the renderer
opened but before the control socket was listening. It now waits for status
from its own process before the first request and after restoration, and every
CLI call uses `--no-start` to keep startup failures attached to that fixture.

The download fixture created a background session without loading its profile.
Calling Electron's partition API directly at that point could bypass the
runtime's download listener. It now loads and waits for the local fixture in
that background pane before starting the transfer. The selected default pane,
profile isolation, completed-transfer and CLI ownership assertions remain.

Repeat both cases in CI before the full release suite.

The CLI agent fixture also launched more than thirty Node processes inside one
five-second test deadline. Its existing assertions are now grouped into separate
isolated socket cases. Each child command retains its five-second bound; the
suite no longer gives the combined process startup cost a single deadline.

# Restart fixtures wait for their own control server

The two direct browser restarts in the recovery fixtures waited only for
`app.whenReady()`, which precedes runtime startup and socket binding. Both now
reuse the shared launch helper's control-socket check and require the response
PID to match their newly launched process. This prevents a CLI startup attempt
against an isolated profile while restore is still running. Repeat both recovery
cases in CI. The Bot settings fixture also waits for its isolated control server
before its first CLI request and after relaunch.

# Remote layout pan after native resizing

Linux exposed a pan being set while the chrome renderer still had the previous
native window size. Its pending ResizeObserver then recentered the viewport.
The fixture now waits for renderer dimensions to match native content bounds
and for pan origins to reflect the new viewport before setting the requested
100 by 120 pixel pan. The native offset assertion remains exact. Repeat both
status-bar positions in the Portable hosts workflow.

# Headless capture socket readiness

The November 7 full Check exposed capture fixtures issuing their first CLI
status command before the isolated control socket was listening. With installed
app discovery now restricted to installed bundles, the CLI correctly declined
to launch a checkout. The capture and proxy fixtures poll status with `--no-start` before
sending commands, so readiness never launches another browser. Repeat all four
headless capture cases in CI; frame, reconnect and crash assertions retain their
existing deadlines.

The Stop-session fixture also picked a hidden overlay left by an earlier run
because every overlay has the same URL. Single-run overlay fixtures now resolve
the page by its run ID through the small overlay-state channel. Repeat the Stop
case with the other plugin cases to exercise retained hidden views.

# Social browsing scroll and overlay delivery

Four active social panes exposed 60-second wheel acknowledgement stalls and
multi-megabyte state broadcasts on every overlay refresh. Scroll commands now
bound each CDP acknowledgement to two seconds and the whole gesture to five,
propagate plugin cancellation, and merge missed animation frames. The returned
`scroll` timings report duration, wheel count, total CDP time and slowest wheel.
Unit fixtures cover delayed replies, missing replies and cancellation without
replaying late input. Overlay refreshes have their own deduplicated IPC channel;
only browser-state changes publish the full model. Repeat the four-pane overlay
case and native wheel cases in CI. The native scroll fixture checks multiple
visible steps, exact endpoints and lock ordering; frame count and per-event sine
shape belong to the deterministic unit fixture because busy renderers merge steps.

# Session age color boundaries

The full Check on `49dff00` showed the visit-color fixture rendering "23h ago"
at its exact one-day clock offset. A slightly newer published visit timestamp
keeps that row in the today range. The GUI fixture now samples thirty minutes,
two hours and two days, retaining the color assertions in both tree and recent
views. Unit tests continue checking the exact one-hour and one-day boundaries.
Repeat the session visit color case in focused CI.

# Prompt feed observations

GP captures took 64–98 ms and most API answers arrived within a second, but the
second DOM inspection waited for the two-second social command interval. Declared
observation evaluations now run outside input scheduling. Native input releases
return after delivery while their cooldown continues to hold subsequent input.
The fixture holds a raw key lease, requires a real page observation to return,
and verifies that a queued ordinary evaluation waits until release and cooldown.
Repeat it with viewport capture and agent scroll cases.

# Prompt observation and viewport capture

A feed trace showed roughly one second inside screenshot capture even after the
runner moved it ahead of pointer input. The screenshot was waiting for social
command pacing, and page evaluation returned its value only after the action
cooldown. Screenshots now check policy without waiting for that pacing delay.
Observation results return as soon as evaluation completes while their domain
and pane remain locked for the full cooldown before subsequent input. Clicks,
keys, navigation, session limits and warnings retain their existing checks.

Unit regressions hold the cooldown clock, require a returned observation, and
verify that the next input remains blocked, including after a failed read. The
policy fixture checks immediate screenshots and an expired session. Repeat the
native viewport capture case alongside agent input and feedback cases in CI.

# Focused test verification

## Viewport screenshot flicker

CDP clips temporarily resize the native page view, including when the requested
clip matches the visible viewport. Device emulation can also be reapplied by
Chromium's screenshot handler. Viewport screenshots now share the native surface
copy used by previews, swipe history, and remote streams, keeping hidden pages hidden. Plugins
can request an in-memory JPEG and bound its final pixel dimensions after capture.
The plugin regression checks visible and hidden desktop/device pages, preserved
viewport and window state, PNG file capture, and a JPEG no larger than 768 pixels.
Repeat this case with the native rendering check in focused CI.

## Excluded website list rendering

The full Check on `1480f86` scrolled the excluded website list before the final
bulk additions reached the renderer. Configuration commands return before the
batched state publication, so an overflowing list can still gain rows after
scrolling. The fixture now waits for all fifteen rows before scrolling and
retains the bottom-position, height, search, and removal assertions. Repeat the
Bot protection case in focused CI verification.

## Pane movement setup

The full Check on `3e8d834` found the pane-movement fixture starting with another
pane focused after its split pages initialized. The case now selects its intended
pane after loading those pages and waits for native focus before moving them.
Its layout, retained selection, live-page identity, profile, and native attachment
assertions keep their existing deadlines. Repeat it with the adjacent pane-join
and window-movement cases.

## Remote data-channel observer ordering

The October 28 Portable hosts failure decoded all seven streams but observed
only six open control channels. Repeated Linux runs reproduced it on both x64
and ARM. Channel events and native WebRTC stats showed the seventh channel open,
while its JavaScript `readyState` had returned to `connecting`.

Chromium 152's [transferable-channel initialization](https://chromium.googlesource.com/chromium/src/+/refs/tags/152.0.7977.78/third_party/blink/renderer/modules/peerconnection/rtc_data_channel.cc)
defers observer registration and posts state snapshots across threads. The
observed regression is consistent with a stale snapshot arriving after opening.
BMUX-owned remote renderers now disable channel transfer to register observers
synchronously; these channels stay in their original renderer. The hidden test
viewers share those preferences and retain channel events and native stats on
failure. Verify the capture cases with repetitions on both Linux architectures
and macOS, retaining all seven open channels and delivered control messages.

## October 27 full-suite failures

The full Check on `e8b8516` found two stale fixture assumptions. Profile settings
retain the native page beneath a focused chrome overlay; the Bot settings case
now verifies the attached page, native stacking, and chrome focus. Click mode
also retains the page's last-agent button after manual input. Its fixture still
requires no interactive click-action buttons and checks that the address bar's
only button is Last agent, with the existing overflow and native input assertions
intact.

The 371-case serial suite reached case 257 at the 30-minute step deadline.
Check now runs static checks once, then divides the complete Electron suite into
two shards on separate disposable desktops. Each shard keeps one GUI worker,
the existing deadlines, and zero retries. Focused dispatches run their selected
tests once before applying `repeat_each`; they do not duplicate them across shards.
Failure artifacts use `electron-test-results-1` and `electron-test-results-2`.

## Proxy guidance in failed panes

Failed network loads in proxied panes show connection guidance beside Reload.
The pane's retained connection determines the note, even after the profile's
new-pane default changes. Loopback and private IPs are recognized directly;
custom hostnames use the browser host's system resolver, including hosts-file
entries. Unresolved, public, and mixed DNS answers keep the wording conditional.
Late DNS results cannot restore a note after navigation or pane disposal.

The local proxy fixture checks a failed tunnel, conditional hostname guidance,
floating-pane rendering, successful recovery, and a direct pane without proxy
help. Keep the existing pane-proxy, navigation-error, HTTP/2 Reload, and floating
pane cases in focused verification.

## Remote capture and control interruptions

The Capterra host log recorded invalid `CopyOutputResultSender` messages, three
GPU process exits, and fatal browser shutdown while a viewer was connected.
Live polling, stream startup, connection refresh, and cached previews previously
used independent compositor captures. These callers now share one pending native
capture per page, including across viewer reconnects, and keep hidden pages hidden.
Empty captures during navigation leave the previous video frame intact.

The capture fixture supplies empty startup and live frames while still requiring
decoded video, changing page pixels, an open data channel, and stable visibility.
The native host flow also checks that a new stream event preserves control and
viewport dimensions. Viewer unit regressions fail on the original implementation:
brief connection interruptions immediately disconnected the viewer, and overlapping
failure notifications scheduled reconnect more than once. Recovery now has a
five-second window; failed connections still disconnect immediately.

## HTTP/2 navigation recovery

A failed HTTP/2 navigation can finish Chromium's internal error document after
reporting its failure. Clearing the failure on that completion hid the error and
left a blank pane. An active stream in another pane can also keep a rejecting
HTTP/2 connection pooled, so an ordinary reload reuses the failed connection.

The error now survives the internal document. Reload replaces that profile's
connections after `ERR_HTTP2_PROTOCOL_ERROR`, preserving cookies and storage.
Page context menus use the same reload path. A replacement navigation or closed
pane cancels the pending recovery before it can load an outdated destination.

The isolated HTTP/2 fixture holds a streaming response, rejects requests on the
initial connection, waits for the error document to finish, then clicks Reload.
It requires a fresh connection, a visible native page, and a retained cookie.
Keep the existing restored streaming-page reload, navigation failure/commit,
abort, TLS, and renderer crash recovery cases in focused verification.

## Agent activity after pane ID reuse

A queued agent command could outlive its closed pane and run on a newly opened
human pane with the same numeric ID. The isolated lifecycle fixture reproduced
this by holding a domain action in another pane, closing the queued target, and
opening a replacement before releasing the domain. The original implementation
returned success for the stale command.

Agent commands now retain their original pane object across action queues,
page queues, safety waits, and page creation. Closing the pane clears its active
agent state, and late command completion cannot update the replacement's input
lock. Navigation completion and native view destruction also check their owner.
The regression requires the stale command to fail, leaves the replacement without
agent ownership, verifies that metadata commands do not claim it, and types into
its native page immediately. Repeat it with the existing numeric pane reopen case;
retain the normal input lock, agent identity, scrolling, and plugin hook cases.

## Renderer closing and numeric pane reuse

The full Check on `fdb5ce0f` found two closing-fixture failures. A popup could
destroy its inspection target before the command that scheduled `window.close`
returned. The fixture now closes that popup from its opener's renderer, keeping
the command target alive while retaining the popup-removal and background-polling
assertions.

The numeric-ID case split a blank pane and closed it during initialization,
without checking the close result. It now waits for the document, requires a
successful close, and verifies removal before expecting that ID to be reused.
Repeat both cases with the existing internal-window and pane reopen case.

## Google search helper input locks

Loading a Google search with the result navigation hooks enabled registered its
keyboard helper as agent control and locked human input for twenty seconds. The
existing fixture waited for that lock to expire, hiding the problem. Requiring
an empty lock list immediately after installation reproduced the failure in Tart.

The helper now uses document-bound `script.install`, which installs in an isolated
world like a userscript without recording agent activity. Ordinary plugin CDP
operations retain their activity guards. The Google fixtures require immediate
native arrow-key input after loading, interrupted installation, and new-tab
creation, and verify typing in the new search page. Unit cases cover document
changes between installation steps and the required CDP capability.

## Remote viewer layout with extensions

The October 22 remote-view screenshot showed the stream at the window origin,
covering its native status and address bars. The earlier layout fixtures had no
extensions installed. With a profile extension loaded, reconciliation passed the
app-owned viewer to that profile's extension host; its session mismatch threw
before native bounds were applied, leaving the initial 1280 by 800 view in place.
Adding an extension to the existing remote-picker test reproduced the bounds
failure in Tart. Remote viewers now stay outside profile extension tracking.
The regression checks native bounds, centering, scrolling, and screenshot pixels
with top and bottom status bars. The live remote-host flow also loads an extension
and verifies the viewer bounds before exercising control and navigation.

## October 15 full-suite failures

The full Check on `d3d3d5a` retained assumptions from before search-first address
suggestions, inline Vim controls, tighter tab spacing, and persistent window
numbers. The bookmark import fixture now selects the bookmark option explicitly;
the address-drag case checks the mode indicator at the original address origin;
the status case expects the current four-pixel tab gap; and window movement uses
persistent source numbers while keeping destination indices positional. Existing
native focus, selection, layout overflow, cross-session movement, and page-state
assertions remain in place. The file-picker fixture's navigation was separately
updated on `c7a843c` to avoid inheriting Vim address editing state.

The packaging test on `c7a843c` appeared to install over a running application.
A diagnostic check established that its copied and re-signed Apple `sleep`
executable actually exited with SIGSEGV before installation on the macOS runner.
The fixture now compiles its own waiting executable and polls its process path
before installation. It still verifies the original inode and signed bundle
while running, then checks installation and signature after process exit.

The full release check on `b5fefa7` reached case 214 of 306 at its 20-minute
workflow deadline on a slower runner. It also exposed two independent fixture
assumptions: the final idle-unload case reused a profile whose ten-minute
automation session had expired, and the extension case opened its popup before
the newly selected page finished navigating. Idle unloading now owns a fresh
profile and session. The extension case waits for that exact pane's fixture,
disables unrelated filter downloads, and uses bounded test application shutdown
for its restarts. Automation guard coverage stays in the dedicated safety suite.
The serial GUI step has a 30-minute overall budget and its job has 35 minutes;
individual deadlines, one GUI worker, and zero retries are unchanged.

Traced extension repetitions in Tart found a native macOS crash immediately
after closing the item window. Electron 44.3.0's matching Breakpad symbols place
it in `RenderWidgetHostViewBase::OnShowWithPageVisibility`, through
`BrowserWindow::OnWindowShow` during native close. Playwright 1.63's `Page.close`
closes the WebContents directly before the owning window finishes closing.
The fixture now disposes its BrowserWindow and waits for the page to close,
avoiding AppKit's nested `performClose` loop during fixture cleanup. Its separate
Cmd+W assertion still exercises normal application closing.
Restored-window readiness has a bounded 15-second poll, separate from its
two-minute test deadline. Crashes still fail through `closeTestApplication`.
New-pane readiness uses Playwright's new-window event and that page's URL and
heading, avoiding competing debugger clients during target initialization.

The full main run on `b86e186` completed 301 cases with four skips and two
remaining fixture failures. The first native picker navigation exceeded the
fixture socket's five-second deadline; its retained page state already contained
the upload input after timeout. Navigation now has a separate 20-second socket
budget while other commands keep five seconds. The streaming recovery case
counted a new HTTP request before the replacement document was parsed. It now
counts only main-page requests and polls the existing RPC inspection assertion
until the recovered content is usable. Native picker assertions, the recovery
command, test deadlines, and zero retries remain unchanged.

The full release-branch run on `4b68b70` completed 302 cases with four skips
and two intermittent failures; main's independent run passed on the same source.
Eight Tart repetitions reproduced a floating Cmd+W failure and three missing
unload prompts. The float case now loads its own pages and waits for the intended
native page to have focus before sending Cmd+W. It retains both floating-pane
and window-close assertions.

The unload prompt exposed a production ownership race: address suggestions park
the native page behind a snapshot, so `confirmUnload` could find no visible native
parent and silently cancel navigation. A regression keeping the address overlay
open failed twice against the old source. Prompt ownership now falls back to the
page's logical visible client, preferring the focused client, without activating
or selecting another window. The fixture also uses a valid isolated keyboard
configuration so unrelated filter downloads remain disabled. Verify the complete
site-dialogs file and the existing floating Cmd+W case with repetitions.

The release candidate's full Check passed all 305 Electron cases. Main's
independent run on the same `98dfa80` source passed 304 but timed out waiting for
Playwright's popup-close notification after native fixture disposal. Eight local
repetitions did not reproduce that remaining CI failure. The test-only follow-up
defers native destruction until its inspector call returns, checks native window
destruction separately, then waits for the target-close notification with the
same five-second deadline. Its isolated config now includes the required keyboard
mapping and asserts that parsing succeeded, so filter downloads are disabled.
Keep the ordinary Cmd+W closing assertion and verify repeated extension runs on
GitHub's macOS desktop before merging.

## October 10 full-suite failures

The full Check on `edc450b` found five outdated or shared-state GUI assumptions:
selected-link menus now include translation and native copy actions; the session
picker focuses the active window rather than its session heading; floating URL
spacing includes the pane ID; autocomplete completes the current host or path
segment; and proxy fixtures must not inherit another case's unfinished provider
draft. The affected tests retain their selection, spacing, credentials, and native
undo assertions using the current behavior and an independent proxy profile.

A diagnostic repetition also retained an unfinished Electron `insertCSS` call.
Style insertion uses renderer IPC, and an outgoing document's missing reply held
the style queue and subsequent userscript refreshes indefinitely. Navigation and
disposal now release that document's pending style work. Current-document native
style calls have the same three-second bound as page-tools debugger calls, and
late insertion replies remove their abandoned sheets. Unit cases retain a reply
past navigation and never resolve another reply, verifying queue recovery, stale
sheet cleanup, and the reported timeout. Verify the browser-tools file with its
preceding configuration cases and repetitions, with tracing off.

Keep local verification to typecheck, lint, and unit tests for the changed feature.
Run affected GUI tests in GitHub Actions or Tart. The full suite runs on main in
CI; it does not need to run on the working desktop for every edit.

## Select the affected behavior

Search existing assertions when changing a control, label, selection rule, or
shared test helper. Include its existing callers and relevant states, such as
blank and loaded panes. A newly added test alone may miss an existing route.

For example, changes to pane profile controls affect profile selection, opening
settings, and proxy settings. A useful pattern is:

```sh
gh workflow run check.yml -R tonisives/bmux --ref YOUR_BRANCH \
  -f test_pattern='profile icon|pane address shows profile|saved proxy settings|proxy toggle|profile proxy settings|blank pane can change profile|new sessions use the saved preference'
```

For a reproduced timing failure, repeat just its affected cases four to eight
times with `-F repeat_each=8`. Repetitions expose failures; they do not retry a
failed assertion or turn a failing run green.

## Verify the commit being merged

Commit and push the implementation branch before dispatching. Incorporate main
before the final verification if main changed behavior covered by these tests.
Wait for the selected run to finish:

```sh
gh run list -R tonisives/bmux --workflow Check --branch YOUR_BRANCH
gh run watch RUN_ID -R tonisives/bmux --exit-status
gh run view RUN_ID -R tonisives/bmux --json headSha,conclusion,url
git rev-parse HEAD
```

The tested SHA must match the implementation commit being merged. Record the run
URL and selected tests in the task result. A queued run, a run on an earlier
commit, or a green Portable hosts run does not verify the macOS GUI cases.

## Diagnose a failure

Check the first failed action and download `electron-test-results`. Profile and
command tests save native focus and mouse delivery records on failure. For their
DOM action traces, dispatch the affected cases with `-F trace=true`; failed traces
are saved as `trace.zip`. Tracing is off by default because recording snapshots
adds work and can change the timing of a race. Confirm a timing fix with tracing
off.

Wait for observable readiness: the intended pane is selected, a newly mounted
control has finished taking focus, navigation has committed, or a native view is
attached. Avoid fixed sleeps, forced DOM clicks, and blanket timeout increases.
Keep test-owned state and cleanup independent of preceding tests.

## Findings from the September 30 profile regression

`f2ddc6a` moved profile controls from the status bar into pane address bars.
Opening settings in a blank pane then required a picker with an autofocus select.
While a blank pane initializes, its profile control can change from the settings
route to the profile picker route. The helper chose between those routes using an
immediate label count, before clicking. The failed snapshot still showed the picker
and URL prompt, with no settings dialog. A trace also showed the chosen button
label disappearing before the click. The same case failed in several later main runs.
An isolated CI repetition reproduced it five times out of eight, so earlier tests
were not required to trigger the failure.

The helper now matches both labels, clicks once, and waits for the dialog or picker
that actually opened. It also waits for the picker's autofocus before clicking
settings. Assertions about the selected profile, saved proxies, and credentials
remain in place.

Earlier failures had different causes: shared recovery profile state, unbounded
Electron shutdown, and native window focus or remote signaling deadlines. Fixing
one case did not validate later changes to a different UI route. Keep verification
bound to the changed behavior and the exact commit.

## Remote ownership refresh

The subsequent Linux arm64 run found a viewer still displaying `Controlling`
after the host reported `CONTROL_EXPIRED` following a desktop takeover. A
periodic broadcast alone did not update the controls within the test deadline.
Viewers now request current state when they regain focus or become visible, and
after ownership errors. These are read-only refreshes; rejected input is not
retried. Local unit tests cover refresh, hidden views, listener cleanup, and
ownership errors. The existing Linux GUI case verifies the desktop takeover and
viewer reacquisition through the actual windows and data channel.

Repetition also exposed an attached viewer assertion running before signaling
finished: its video element already existed, but its state and controls did not.
That case now waits for the pane selector within the existing signaling deadline
and verifies a decoded video frame before checking control availability. Remote
test failures also retain native focus and input delivery diagnostics.

## Guarded reload and crash recovery

`662ac1a` enabled automation safety by default; `8697a7f` extended its accounting
to blank panes. The guard used the normal automation helper, which waits for an
initial navigation to finish. Consequently, CLI reload could not interrupt a
fixture with an unfinished load. Inspecting a crashed renderer also prevented
reload from reaching its recovery code. Both existing browser cases failed in
the full Check after the focused profile cases passed.

Reload and navigation inspect the current document without waiting for navigation.
Input and read commands still wait to inspect the loaded page for warnings.
Their first access must create unloaded panes with normal navigation enabled;
creating a blank renderer first can prevent restored pages from waking correctly.
Reload and navigation can recover a crashed renderer with no document to inspect;
the policy still checks persisted warnings, session limits, cooldowns, and pacing.
The warning test also checks that reload cannot bypass a latched warning.

Bound fixture CLI calls and diagnostic capture, and label steps that can wait on
renderer IPC. A dead renderer must produce a useful failure instead of consuming
the whole workflow deadline or hiding the original assertion during teardown.

Use asynchronous CLI calls when fixture HTTP servers run in the test worker.
Synchronous child processes block that server while commands wait for its page,
turning a valid navigation check into a deadlock. Create each test's artifact
directory independently. When multiple devices are enrolled, revoke the intended
viewer by its fingerprint; database row order does not identify it. Retain the
Electron child process at launch for fixtures that exercise disconnections, so
cleanup can still wait for or kill it after Playwright disposes its dispatcher.

Linux native window tests need a desktop window manager as well as Xvfb. The test
image starts Openbox and waits for its readiness property before Playwright.
The browser test container permits up to 1 GiB of shared memory for Chromium's
multiple windows and live video surfaces; this is a limit, not reserved memory.
These resources are confined to CI test containers.

Exit diagnostics confirmed that viewer reloads could also terminate Electron with
`SIGSEGV`. Remote capture now uses one shared `capturePage` poller per pane at ten
frames per second, matching the transport's capture cadence. It avoids native
frame-subscription teardown and concurrent per-viewer capture loops. Unit tests
cover bounded concurrency, shared viewers, cleanup, failed captures, and stale
frames arriving after a reconnect. The Linux GUI repetitions continue to exercise
reload, signaling, native window handoff, and actual decoded frames.
Wait for decoded video dimensions after browser history navigation too: controls
can be ready while the video dimensions are still zero, making click coordinates
invalid. Assert finite coordinates before sending native pointer input.

For a native Linux crash, dispatch `portable.yml` with `-f native_crashes=true`.
The disposable runner enables core dumps and retains only GDB stack frames in
the failure artifact; core files are removed inside the container. This is off
by default and adds no debugger or GUI workload to the local machine. A passing
repetition followed by a crash on the same source needs a native stack, rather
than another unchanged run or a larger timeout.

Decoded Linux stacks identified `WebContents::IsFocused()` calling
`aura::Window::GetToplevelWindow()` on a missing native view. Electron 44.3.0's
global focus lookup enumerates the hidden offscreen transport too. Focus events
and even fixture shutdown could therefore crash the host. The transport now uses
a normal hidden window with background throttling disabled; its canvas streaming
does not require offscreen window rendering. The capture test queries global
native focus while the transport is active to exercise this regression directly.
Fixture shutdown also reports native crash signals instead of accepting them as
a successful close after the body assertions pass.

## Native window handoff

The October 1 x64 Portable hosts failure reached desktop takeover and lease
release, then failed waiting for the viewer's native window to regain focus.
The fixture requested focus once and only observed it afterward. The retained
diagnostic timed out, so it does not establish why that activation was lost.

The fixture now raises and requests focus for the intended window while it is
unfocused, and observes native acknowledgement on a later poll. Both handoffs
use the existing five-second assertion deadline. Desktop client selection,
lease release, page resizing, and viewer reacquisition remain separate assertions;
requesting fixture focus does not retry application input or ownership operations.
Verify this timing change with repeated Portable hosts runs on both architectures.

The first sixteen-repeat verification then found two x64 watch timeouts, before
the native handoff. Host capture could emit its offer while its promise was still
pending; an immediate answer could look up a stream that had not yet been
registered and be discarded. The host now holds that initial offer until
registration, and discards it if opening is canceled. Unit tests reproduce the premature offer on
the original implementation and check answer delivery and canceled opening.

A later 32-repeat ARM run reported a watch timeout after viewer reload while the
native process remained responsive. The relay's disconnect notification awaits
authorization; a replacement socket can register during that wait. The old
notification must recheck both the disconnected identity and its target before
sending, so it cannot tear down the replacement stream. Deferred-authorization
unit cases fail with the original notification loop and cover both replacement
viewers and replacement hosts. The Linux fixture retains transport offer and
connection states on failure without recording SDP, keys, or credentials.

The transport diagnostics then found a new host peer still gathering ICE
candidates after 25 seconds, with no offer published. Waiting for every TURN
route can therefore exhaust the watch deadline even when direct candidates are
available. New hosts and viewers exchange descriptions immediately and send
subsequent candidates through the signed signaling channel. Watch and connection
identities prevent late candidates or answers from reaching a replacement peer;
candidates arriving before its description are buffered. Older peers retain the
complete-description path. Unit cases cover pending gathering and compatibility,
and the Linux viewer flow suppresses the gathering-complete notification while
still requiring actual candidates, negotiated data channels, and decoded video.

The subsequent ARM run negotiated every connection but missed the first control
click after switching the viewer from mobile to desktop layout. Its fixture now
resizes the real native viewer window, observes the resulting viewport dimensions,
and checks that the desktop session row is visible before clicking. This avoids
device-metrics emulation running ahead of the native input surface. The control
lease and visible controlling-state assertions retain their existing deadlines.

## Bundled plugin completion

A later full main run found the bundled Python heading action still `running`
at the test's five-second completion deadline. Its fixture allowed unrelated
live filter downloads and compilation. Plugin fixtures now disable those updates,
like the other isolated GUI fixtures. The heading case records the prompt's run
ID, verifies that submission removes the picker, and checks that exact run and
its `scrolled` result. Post-prompt Python/CLI work has a separate fifteen-second
deadline; other plugin waits keep their existing deadlines. A missing submission
still fails at the picker assertion. Repeated verification includes the preceding
hide/reactivate and password prompt case, as well as heading completion.

## Tooltip fixture readiness

The subsequent Check on `7747eaa` found the tooltip hidden with no text after
hovering the first tab. The fixture launched five pages without waiting for them,
resized the native window, and changed status bar placement immediately before
hovering. The renderer's status attribute alone does not establish native page
bounds or a fresh mouseenter after those layout changes.

The fixture now waits for those pages and for native page bounds to match the
renderer at the requested window width. It moves the pointer to Help before
entering the tab, and observes tooltip dismissal before the next hover. The
existing text, native stacking, top/bottom placement, and long-title boundary
assertions keep their deadlines. Repeated CI includes the preceding constrained
tab-width case to exercise its retained pointer and window state.

Those repetitions still exposed disappearing or missing tooltips. The hovered
target was not the selected tab, while the strip's layout effect keeps the
selected tab in view. The fixture now explicitly selects each target and observes
its selection before hovering. Failures retain a bounded pointer/scroll timeline
before detaching the native window, so future failures can distinguish lost hover
from tooltip rendering or stacking.

## Bookmark page focus

Closing the bookmark picker can request page focus before the selected native
view has usable layout bounds. The old focus command fell back to the browser
controls and discarded the request; attaching the page afterward left Vim
scrolling disabled. Focus requests now retain the selected client and pane until
attachment, and a new UI focus request, overlay, or selection cancels them.

The bookmark regression checks mouse and Enter opening with native j/k input.
Its mobile case holds layout IPC while requesting focus, then verifies focus and
scrolling after attachment. It also requests UI focus before releasing layout to
check cancellation. The deferred-focus assertion fails on the original code.

## Split-pane navigation readiness

The full Check on `70bfa2d` then found the ad-blocking case calling `locator` on
an undefined page. Its split RPC returns before the new pane's navigation appears
in Playwright's page list; address controls can mount before that navigation.
The fixture now waits for the intended URL and completed document load before
reading it. It checks the fixture heading and the advertisement's presence too,
so a missing or incomplete document cannot satisfy a hidden-ad assertion. The
existing independent blocking and reload assertions remain in place.

## Interrupted userscript refresh

The October 2 Check on `863db90` reported the early script disabled with no
current page-tools error, but the next document still observed its original
`before-inline` value. A registration refresh discarded every installed script
identifier before sending Chromium the first removal command. If any removal
failed, remaining registrations became untracked; a successful later refresh
could clear the error while leaving those old scripts active.

Registration cleanup now removes each identifier from its list only after
Chromium acknowledges removal. A targeted unit test interrupts cleanup, disables
the script, refreshes again, and executes the installed main-world registrations
in a fresh document. It reproduces the stale value on the original implementation.
The GUI case also reenables and disables the modified script on distinct document
URLs, checking both the page's early observation and the script's global value.
Repeat the browser-tools file in CI to include settings, CSS, CSP, and profile
changes without running GUI tests on the local desktop or enabling retries.

## Independent live stylesheet refresh

The October 4 Check on `0227ea9` retained the old user CSS after a file edit.
Its failure diagnostics showed a page-tools refresh error, with valid script
files. The error did not identify the failed CDP stage. Refresh previously ran
registration, appearance, user CSS, and cosmetics in sequence: a failure before
user CSS prevented the edit from applying, and the unchanged file produced no
later watcher event to recover it.

These operations now settle independently within the existing per-tab refresh
queue. A registration or appearance failure still reports an error, including
the failed stage, while user CSS can update. No command is retried and no watcher
or test deadline is increased. Unit tests inject failures in registration and
isolated-world creation; both reproduce stale CSS on the prior implementation,
verify replacement on the new one, and check recovery without duplicate sheets.
Repeat the existing browser-tools GUI file to exercise automatic file watching,
script enable/disable, navigation, profile scoping, and strict CSP together.

The first file repetition passed the CSS assertion but exposed failed script
registration later in the same case. Eight repetitions of that case alone then
passed, so verification must retain its preceding settings and navigation cases.
Command diagnostics now report only a method and a fixed cause category, without
page URLs or script contents. Cleanup also accepts Chromium's specific
`Script not found` response as completed removal, while retaining ownership for
timeouts and other failures. Chromium's [browser-side removal](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/content/browser/devtools/protocol/page_handler.cc)
erases its registration before forwarding to the renderer; the renderer can
report the entry absent. A unit test models that completed removal followed by
the missing-entry response and verifies disabled scripts stay absent.

Further repetition found an enabled script missing with no refresh error or
pending operation. An explicit refresh can be followed by a config/file watcher
refresh during the next navigation. Removing and reinstalling identical sources
creates an unnecessary interval without the document-start script. Each tab now
remembers successfully installed sources and preserves their registrations when
unchanged. Failed installation and debugger detachment invalidate that memory.
The unit coverage verifies no registration changes for CSS-only edits and
duplicate refreshes, plus registration after a new debugger session. Current
appearance and CSS still refresh independently. Fixture RPCs have labelled
15-second steps; opt-in tracing records unfinished operation names and durations
without their page data.

## Pointer fixture layout readiness

The concurrent October 4 Check on `88bad22` selected the upper-right pane but
recorded a cursor at the old full-height right pane's center. The pointer fixture
previously waited for the lower pane's document, then immediately sent shortcuts;
that did not establish that native view bounds matched the new split layout.
It now waits for all visible native page bounds to match the renderer after
splitting and zoom changes, and waits for the initial page focus handoff. Its
isolated configuration also disables unrelated live filter updates. Shortcut,
autorepeat, zoom, scroll, and background no-warp assertions remain in place.

## Floating address focus and the full-suite budget

The October 3 Check on `b84cd17` entered a second floating-pane URL before the
first submission finished returning native keyboard focus to the page. The
history test now clicks the address field before editing and waits for the native
page-focus handoff after navigation. Both tiled and floating cases passed 12
repetitions each on `85a587d`, and passed again in its full-suite run.

That full run hit the workflow's 12-minute limit after 139 passing tests and three
skips, without a failed assertion. The same suite had previously finished in
9.5 minutes; several tests were slower on this runner, including the real idle
unload wait. Check now allows 20 minutes for the serial GUI suite and 25 minutes
for the job. Individual test deadlines, one GUI worker, zero retries, and the
affected-tests-only local policy are unchanged. A suite timeout remains a failure
and retains diagnostics; the extra budget lets healthy tests finish on slower
hosted runners as the suite grows.

The next full branch run exposed two other fixture assumptions. At the scaled
iPhone home indicator, flooring the screenshot coordinate selected an
antialiased RGB 51 edge; the nearest pixel in the retained image was RGB 17.
Screenshot samples now round to the nearest physical pixel while retaining the
same dark-indicator and white-bar thresholds. The bookmark scrolling case waits
for a complete, scrollable document and the fixture background in a captured
native frame before sending its first key. Focus, scroll, and mobile reattachment
assertions remain in place; native key delivery is not retried.
Chromium can reject capture with `UnknownVizError` before that first frame is
available. The existing five-second readiness poll treats only that error as
not ready; other capture errors fail immediately.

The full run on `154f960` passed those GUI cases but failed an automation lease
check with an empty CLI response after 1.8 minutes. That fixture still used
`spawnSync` for expected-denial commands. A CLI readiness check can wait for the
page while the synchronous call blocks the Node event loop serving that page.
The fixture now awaits asynchronous CLI subprocesses with a 20-second process
deadline, preserves valid JSON denial replies, and reports actual process errors.
It also disables unrelated external filter updates. `AGENTS.md` records the
asynchronous-fixture rule; the local affected-tests-only policy is unchanged.

## Vim initialization at document start

The release website checks reproduced page errors on cold feature-page navigation:
CodeMirror reads `document.documentElement.style` when its bundle evaluates, but
Chromium's new-document hook can run before the root element exists. Later page
tools refreshes could recover the editor, masking the initial failure in functional
checks. Keyboard focus observation still starts immediately; Vim initialization
now waits for DOMContentLoaded only when the root is absent. The regression
asserts no page errors on initial navigation and three reloads, and opens the real
inline editor after every reload. Website QA retains page errors with their stack
and URL and attaches each listener once.

The v0.1.10 release check also exposed a packaging fixture deadline: the detached
installer polls once per second, but Vitest's default `expect.poll` budget is only
one second. The worker had correctly preserved the running bundle and was still
waiting to promote it when the assertion expired. The fixture now allows five
seconds for process discovery, promotion, and staged cleanup, with a fifteen-second
test deadline. Executable identity, original inode/content, post-exit contents,
cleanup, and code-signature assertions remain required.

## Apple ticket verification connection loss

Both v0.1.9 and v0.1.10 hit a CloudKit `NSURLErrorDomain` connection loss
(`-1005`) during `stapler validate`, after signing and notarization succeeded.
Ticket validation now retries that specific exit-68/network-error combination at
most twice, five seconds apart. Invalid tickets, other exit codes, and exhausted
network attempts still fail; Developer ID, Gatekeeper, architecture, and update
metadata checks remain required. Four subprocess tests exercise recovery, the
retry limit, invalid tickets, and unrelated errors through the full DMG/ZIP
verification script with disposable tool stubs.

## October 31 fixture readiness

The full Check on `fbddfe7` waited for an icon on a newly created inactive
window that had never loaded its page. The cache restoration fixture now
creates the window blank and explicitly navigates that pane before checking its
icon and restarting, avoiding a second navigation racing its initial load. All
three restored panes must still remain unloaded after restart.

The same commit's native iOS launcher run tapped Demo while asynchronous sign-in
setup could still add the Apple button and move the centered welcome controls.
The fixture now observes the enabled, hittable Google button before capturing
the welcome screen and tapping Demo. Demo navigation, page layout, rotation,
and remembered-server assertions retain their existing deadlines.

## Reply composer Vim teardown

The inline editor previously moved itself into the document body when a page
removed its field, leaving a detached reply visible over the timeline. It now
ends the session when the field disappears or the composer is hidden, while
still reattaching next to a connected field after a sibling redraw. Pending
native writes restore their temporary styles once; teardown cannot be followed
by a late callback hiding the native field again. Closing also stops new
focus-driven synchronization before awaiting the final write.

The page-Vim fixtures remove a reply dialog, hide a Draft.js composer during
paste, reopen it for four Vim/native editing cycles, and check stacking against
a page formatting toolbar. Repeat the whole website Vim group to retain the
preceding focus and selection cases.

## November 2 native interaction fixtures

The full Check on `0046aa3` found address fixtures creating panes through the
agent CLI. Blank panes with agent metadata skipped automatic address editing;
`f48e386` narrowed that suppression to plugin-created browsing panes. The history
case now resolves its client's renderer and waits for pane removal before reusing
its ID. Agent navigation can also leave an input lock above a floating address
field, so the human drag case creates its pane through the UI bridge and waits
for its document before requesting focus. The restored floating-layout case
requires a successful close after its document readiness wait.

The capture stress case completed its stream assertions but stalled while
closing the final viewer. Teardown now observes all seven data channels closed,
closes the viewer's peers, and releases its video sources before destroying the
native window. Repeat all four cases together; focus, selection, streaming,
reconnect, and window-removal assertions retain their existing deadlines.

## Scrolled popup before a native swipe

A full Check failed the held-swipe pixel assertion for a new noopener pane. Its
screenshot still showed the page before scrolling, although scrollY was already
400. The fixture now verifies the native page background and fixed header before
beginning the gesture. The held-frame colors, scroll position, fixed header and
private history-image assertions remain unchanged.

# Bookmark filter overview identity

The overview fixture opens several panes with the same search URL. Finding a
Playwright page by URL can select another pane and send a summary click to the
wrong view. The fixture now marks the requested pane through its CDP connection
and finds the page with that exact marker. Native summary clicks also wait for
the selected pane and completed layout. Repeat the bookmark filter cases with
the visual check when changing the overview.

## November 4 full-suite balance

The full Check on `879724a` reached 192 of 197 cases on its first desktop before
the 30-minute step deadline; its second desktop finished in about twenty minutes.
Two device-setting busy checks and the combined extension/pointer case failed
in that run, then all three passed together in focused CI. The shared command
fixture is being repeated to check for setup history. The full suite now uses
three shards, retaining one GUI worker per desktop, every test, zero retries,
and the existing assertion, test and workflow deadlines.

## Unsaved changes with address suggestions

The November 7 full Check found two site-dialog fixtures still waiting for the
native page to detach while address suggestions were open. The address overlay
now keeps pages attached. Both fixtures wait for the suggestion list and visible
native page before navigating. The Escape, Enter, prompt focus, page visibility,
and unsaved content assertions remain in place.

The pane-address geometry fixture also checks the visible native page rather
than a captured snapshot. The pin-window fixture uses the current Cmd+Shift+.
binding; Cmd+. is window history forward. Repeat both cases together when
changing address overlays or the pin binding.


## Scaled feed scrolling and pane overlays

Locked desktop viewports retain CSS dimensions while Emulation scales their
native input surface. Agent wheel calls now transform only their native target
coordinates; DOM hit testing and scroll distance remain in CSS pixels. The
nested-feed fixture locks a 1512 by 900 viewport at 37.5 percent, observes more
than ten wheel and scroll updates, and requires an exact 300 pixel feed advance. The same fixture clicks a local
comment button through native agent input at its CSS position; cursor animation
and hit testing retain CSS coordinates while native mouse events are scaled.

Every visible pane owns a separate plugin overlay. Each renderer receives its
own run state and uses a separate transient session so one pane's zoom cannot
change another overlay's zoom. The four-pane fixture exercises independent
start, pause and close controls, page zoom, and drag clamping within each pane. Zoom changes retain the preferred popup size
so zooming back restores its previous dimensions. Hidden
windows still detach overlays, and page captures still exclude plugin controls.

## Rich composer replacement events

A replacement `beforeinput` sent before selecting a rich composer's contents can
be consumed by Lexical: the editor updates its model and cancels the event.
Treating that cancellation as a rejected write leaves the native draft ahead of
Vim's synchronization checkpoint. Later writes and save-and-exit commands then
stop at the external-change check. Rich composers now receive their replacement
through native editing or their paste handler, after focus and selection settle.
Input and textarea fields retain their cancellable replacement event.

The shadow-root Lexical fixture types through the page keyboard without
refocusing between keys. It checks the live model, retained Vim focus, `:wq`,
`ZZ`, Escape, and native editing after exit. Repeat it with the website Vim group.

# Parallel browsing state publication

A bounded four-platform pass reproduced 97% browser-process CPU while the app
was unfocused. The workspace state was 4 MB: profile history accounted for about
1.36 MB, previews 1.87 MB and favicons 0.50 MB. Each observation saved agent
activity and scheduled another full-state IPC broadcast. Overlay refreshes also
reapplied unchanged native bounds, zoom and visibility.

Agent activity now batches publication at 250 ms while native input locks still
update synchronously. Human changes publish immediately and cancel redundant
agent updates. Saved activity and session timestamps retain their existing
persistence. Overlay content updates preserve native geometry unless it changes.
Timer fixtures cover four concurrent observation streams, final delivery and
cancellation; geometry fixtures cover unchanged and changed bounds and zoom.
Repeat the four-pane overlay, agent cursor, observation and reused-pane lifecycle
cases with the visual and packaged-app checks. The live CPU baseline is from the
old running app; measure the new build after its normal installation on exit.

Shared social recording settings update through IPC. Wait for both the main-process setting and the rendered checkbox state before reversing a toggle; an RPC state read can precede the renderer update.

The keyboard-scroll GUI case checks delivered scroll events and exact endpoints, key accumulation, wheel-handler bypass, nested scrolling and reduced motion. Chromium may coalesce a short animation into one scroll event on a busy desktop. Intermediate animation positions and pending-key accumulation are checked with a controlled frame clock in keyboard-scroll.unit.test.ts.

Use a native click followed by auto-waited checkbox and saved-state assertions for IPC-controlled recording toggles. Playwright check/uncheck requires the DOM property to change immediately after the click, while React restores the controlled value until the asynchronous settings response arrives. Do not retry the click.

# Unidentified agent fixture readiness

The December 26 full Check ran this fixture's first CLI command after the
renderer opened but before its control socket was listening, so the CLI looked
for an installed app. The fixture now waits for control status first. Repeat the
case in focused CI; its icon, cursor and panel assertions are unchanged.

# Remote viewer address after navigation

A viewer command's state reply is sent before its navigation commits. The next
update came from the five-second host timer, the same length as the viewer
assertion after Back, so Portable hosts failed intermittently on both
architectures. The host now sends state when a page navigates. The assertion
keeps its deadline; repeat the remote host case in Portable hosts.
