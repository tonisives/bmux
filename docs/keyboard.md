# Keyboard

The default prefix is Control+B. Press the next key within 1.6 seconds.

| Key | Action |
| --- | --- |
| 1–9 | Select internal window 1–9 |
| ' | Prompt for an internal window index to select |
| c | New internal window |
| n / p | Next / previous internal window |
| % | Split pane side by side |
| " | Split pane above and below |
| ! | Break the selected pane into a new internal window |
| . | Move the current internal window to an index |
| o | Next pane |
| z | Toggle the selected pane between split and full-window views |
| s | Show sessions |
| : | Open the command prompt across the current window |
| ? | Show help and shortcuts |
| , / r | Rename internal window |
| x | Close pane |
| & | Close internal window |
| $ | Rename session |
| ( / ) | Previous / next session |
| d | Detach client |

Press prefix then `'`, type the number shown on a window's status tab, and press
Enter. Indices above 9 work, and moving a window keeps its number. Escape cancels;
an unknown index keeps the prompt open. The configurable action is `select-window`.

## Native tmux shortcut audit

Compared with [tmux's default prefix bindings](https://github.com/tmux/tmux/blob/master/key-bindings.c),
these browser-relevant bindings are still missing:

| Prefix key | tmux action | Current bmux support |
| --- | --- | --- |
| Arrow keys | Select the pane in that direction | `pane-left`, `pane-down`, `pane-up`, and `pane-right` actions exist; no default prefix bindings |
| w | Choose a window | The `s` session picker also lists windows; no `w` binding |
| l / ; | Select the last window / pane | `select-window -t :!` selects the last window; no default bindings or last-pane action |
| { / } | Swap the pane backward / forward | `swap-pane -U` / `swap-pane -D` commands exist; no default bindings |
| Ctrl+O / Alt+O | Rotate panes forward / backward | `rotate-window` / `rotate-window -D` commands exist; no default bindings |
| Ctrl+arrows / Alt+arrows | Resize a pane | `resize-pane` command exists; no default bindings |
| Space / Alt+1–7 | Cycle / select pane layouts | No equivalent layout presets |
| q | Display pane numbers and select one | No numbered pane picker |
| f | Find a window or pane | The session picker can search windows; no `f` binding |

Existing differences: `r` renames a window (tmux refreshes its client), `E`
renumbers windows (tmux spreads panes evenly), and `(`/`)` cycle sessions
(tmux cycles attached clients). Window numbering starts at 1, so `0` is unbound.
Terminal copy mode, paste buffers, suspend, and clock bindings have no direct
browser equivalent.

Common direct shortcuts:

| Shortcut | Action |
| --- | --- |
| Command+1–9 | Select internal window 1–9 |
| Command+N | Open another native browser window |
| Command+Shift+N | Create a private session and switch to it |
| Command+L | Open the selected pane's address bar |
| Command+T / Command+W | New / close internal window; closing a session's last window removes the session |
| Command+Shift+T (macOS) / Control+Shift+T (Linux and Windows) | Reopen the most recently closed internal window |
| Command+Shift+[ / Command+Shift+] | Previous / next internal window |
| Command+Right Shift / Command+Left Shift | Move the current internal window right / left, wrapping at the ends |
| Command+R | Reload |
| Command+F (macOS) / Control+F (Linux and Windows) | Find in page |
| Hyper+W (Command+Control+Option+Shift+W) | Search sessions in insert mode. Press Escape to navigate. |
| Command+Shift+W | Detach the client |
| Command+D | Bookmark the current page and choose its folder |
| Command+E | Show extensions |
| Command+, / Command+. | Back / forward in window history |
| Command+Shift+, | Open settings |
| Command+Shift+. | Pin or unpin window |
| Command+. (macOS) / Control+. (Linux and Windows) | Pin or unpin the current window |
| F1 | Show help and shortcuts |
| Escape | Dismiss a prompt or stop loading |

Find replaces the active pane’s address bar and highlights matches as you type.
Press Enter to keep the current match and return to the page. This works with
Command+F, Control+F and the [Vim-style `/` shortcut](#two-letter-sequences).
When `n/N` appears, press `n` for the next match or `N` for the previous one.
Both wrap around. Click the read-only query or use Find again to edit it.
Escape closes Find and clears the highlights.
Up and Down step through previous searches. Searches in private sessions are not saved.
With [Vim motions on pages](#vim-motions-on-pages-labs), Enter starts Normal mode
on the match instead, so `v` selects from there and `n/N` move between matches.
The shortcuts `find-next` and `find-previous` only
apply during a search and leave text fields alone by default.

Window tabs show a colored age since the last agent action or page interaction (mouse movement, clicking, scrolling, or typing): `jn` for under a minute, then `13m`, `2h`, or `3d`. Ages update while idle: green under an hour, amber under a day, and red from one day onward. Opening, selecting, or focusing a window does not reset its activity age. Hover the age for the full activity time; the sessions picker retains separate last-visit times. Pinned windows keep their compact icon.

Right-click a status bar tab and choose **Pin Window** to keep it on the left as an icon. Choose **Unpin Window** to restore its label after the pinned windows. Pins persist with the session, and window movement stays within the pinned or regular group. The shortcut action is `toggle-window-pin`.

On macOS, swipe horizontally with two fingers over a page to go back or forward.
Navigation happens when scrolling settles. Short or reversed swipes cancel;
horizontal page scrolling and widgets that handle the gesture keep their input.

## Click mode

For a reference lookup, activate Click Mode, press `f`, then type its link hint.
Use `h` or `l` for a left or right split. See [Floating panes](floating-panes.md)
for docking, or the [Click Mode walkthrough](https://bmux.cc/articles/click-mode/)
for captures. Hint labels depend on the current page and may change.

Double-tap Option to show keyboard hints over clickable elements in the selected pane. Type a hint to click its element. Click mode works directly in bmux, including page frames, without a browser extension or Accessibility permission.

| Key | Action |
| --- | --- |
| r | Use right-click for the selected hint |
| c | Use Command-click for the selected hint |
| d | Use double-click for the selected hint |
| n | Return to a normal click |
| f | Show link hints and open the selected link in a floating pane |
| h | Show link hints and open the selected link in a split on the left |
| l | Show link hints and open the selected link in a split on the right |
| Backspace | Remove the last hint character |
| Escape | Close click mode |

Choose a pane action before typing its link hint. The pane actions show hints for links only. Click mode only targets web content. It does not place hints over bmux's status bar or dialogs. Use the `click-mode` action to assign another shortcut or prefix binding.

Pickers support typing to search, Up/Down to select, Enter to confirm, and Escape to clear or close. Open `?` or press F1 to see active shortcuts and commands.

In session and bookmark lists, press `x` then `y` to delete the selected window, session, bookmark, or folder. The next row stays selected; at the end, selection moves to the previous row. Press `n` or Escape to cancel.

In the bookmark editor, press `/` from a folder row to search folders, use Up/Down and Enter to select one, or create a new folder inside the selected folder.

## Command prompt

Press Control+B, then `:`, or click `:` in the status bar. Type a command or part of its name. Tab completes the selected result and Enter runs it.

```text
open https://example.com
new-session -s work --profile professional
session personal
new-window -n research
close-system-window
split-window -h --profile bot
pane-left
save-layout development
restore-layout development --confirm
bookmark
bookmarks
history
sessions
profiles
activity
help
```

Control+R/S moves through command history. Shift+Enter runs the text exactly as entered.

## Configuration

Edit `~/.config/bmux/config.yaml`, or press Command+,. Changes reload automatically. Omitted bindings keep their defaults. Set a binding to `null` to disable it.

```yaml
statusBar: top
showBuildId: false
showTabCloseButtons: false
sound: allow
clickMode:
  enabled: true
  doubleTapModifier: Option
  hintCharacters: asfghjklqwetyuiopzxvbm
  showInput: true
  fontSize: 12
  opacity: 0.95
  backgroundColor: "#ffcc00"
  textColor: "#000000"
keyboard:
  prefix: Ctrl+B
  prefixTimeoutMs: 1600
  shortcuts:
    Cmd+1: select-window-1
    Cmd+R: reload
    Cmd+Shift+R: hard-reload
    Cmd+L: address
    Cmd+N: new-client
    Cmd+Shift+N: new-private-session
    Cmd+T: new-window
    Cmd+W: close-window
    Cmd+Shift+W: detach
    CmdOrCtrl+F: find
    Cmd+Ctrl+Alt+Shift+W: sessions
    Cmd+E: extensions
    Cmd+Shift+,: settings
    Escape: stop
  prefixBindings:
    "1": select-window-1
    ":": command
    "?": help
    c: new-window
    ",": rename-window
    "&": close-window
    "$": rename-session
    "(": previous-session
    ")": next-session
```

Set `showBuildId: true` to show a compact UTC build date (`261023.0652`) at the right of the status bar. Click it to open General settings with the version, commit, and full ISO 8601 build timestamp. It reloads live and defaults to off.

Set `showTabCloseButtons: true` when you want close buttons on the internal-window labels. When the labels run out of room, only the selected one keeps its button; hover over another to show it.

Set `sound: ask` to mute every website until you allow it. While a muted site plays, its window label shows a muted speaker; click it to allow sound for that site. You can also use Site information > Permissions > Sound. There is no prompt. Choices are saved per site and profile, and a blocked site stays muted when `sound` is `allow`.

`clickMode.doubleTapModifier` accepts `Option`, `Command`, `Control`, `Shift`, `Escape`, or `null`. Hint characters must be unique letters or digits and cannot include `r`, `c`, `d`, or `n`, which select click actions. The action-first link keys `f`, `h`, and `l` are ignored if present in an older `hintCharacters` setting. Click mode settings reload with the rest of the file.

Configured shortcuts take precedence over website shortcuts and native menu defaults. Multiple shortcuts can use the same action.

To make Command+W close the selected floating pane, while continuing to close the internal window for a tiled pane, use:

```yaml
keyboard:
  shortcuts:
    Cmd+W: close-pane-or-window
```

Pane movement actions are `pane-left`, `pane-down`, `pane-up`, and `pane-right`. Split actions are `split-right` and `split-down`. Assign any of them under `keyboard.shortcuts` or `keyboard.prefixBindings`.

### Optional follow-up keys

A shortcut with a `followUp` map runs its main action immediately. The next
non-modifier key can run one of the mapped actions. Other keys go through the
usual browser handling. `timeoutMs` defaults to `prefixTimeoutMs` and accepts
250 to 10,000 milliseconds.

```yaml
keyboard:
  shortcuts:
    Cmd+G:
      action: switchc -t work
      timeoutMs: 2000
      followUp:
        t: switchc -t tasks
        s: switchc -t support
```

Replace the session names with your own. Here Cmd+G opens `work` immediately,
and `t` or `s` can switch again within two seconds.

### Two-letter sequences

Page scrolling actions are `scroll-up`, `scroll-down`, `scroll-half-up`, `scroll-half-down`, `scroll-top`, and `scroll-bottom`. A two letter binding such as `gg` goes under `keyboard.sequences`. Sequence keys use `prefixTimeoutMs` for the interval between letters. For Vim style page controls that leave text fields alone:

```yaml
keyboard:
  shortcuts:
    j: { action: scroll-down, when: pane-not-editing }
    k: { action: scroll-up, when: pane-not-editing }
    d: { action: scroll-half-down, when: pane-not-editing }
    u: { action: scroll-half-up, when: pane-not-editing }
    Shift+G: { action: scroll-bottom, when: pane-not-editing }
    r: { action: reload, when: pane-not-editing }
    Shift+R: { action: hard-reload, when: pane-not-editing }
    /: { action: find, when: pane-not-editing }
  sequences:
    gg: { action: scroll-top, when: pane-not-editing }
```

Window reordering actions are `move-window`, `move-window-left`, `move-window-right`, `move-window-first`, and `move-window-last`. Prefix then `.` prompts for the one-based destination index. Modifier-only shortcuts can distinguish the physical Shift keys with `ShiftLeft` and `ShiftRight`; the defaults use `Cmd+ShiftRight` to move the current window one position right and `Cmd+ShiftLeft` to move it one position left. Directional movement wraps to the opposite end at the boundary. The shortcuts run when the Shift key is released and are canceled if another key is pressed while it is held.

In the command finder, `movew` is an alias for `move-window`. Enter `movew` to
open the index prompt, or `movew -t 2` to move the current window to position 2
within its session. From the shell, use `bmux movew -c CLIENT -t 2`.

`BMUX_CONFIG` selects another configuration file. Normal instances respect `XDG_CONFIG_HOME`. Isolated `BMUX_DATA_DIR` instances use their own `config.yaml`.

### Conditional shortcuts

The single-letter Vim-style example above is optional, not enabled by default.

In Vim-enabled URL, rename, bookmark search, and website editors, use `f` followed
by a character to find it forward, or `F` to find it backward. `2f/` finds the
second slash; `;` repeats the find and `,` reverses its direction. `t`/`T` stop
one character before the match. These motions also extend Visual selections and
work with operators such as `df/` or `cF/`. Escape cancels an unfinished find. In URL and rename fields, Escape in Normal
mode closes the editor; from Insert or Visual mode, press Escape twice.

With **Vim editing** enabled in General settings (`vimEditing: true`), focus a
website text field and press **Ctrl+E** (the default `vim-editor` shortcut).
Change the shortcut under `keyboard.shortcuts`, for example `Cmd+E: vim-editor` and `Ctrl+E: null`. This works
with text inputs, textareas, and contenteditable composers, including frames and
open shadow roots. Password, disabled, and read-only fields keep their native editing.

With [Vim motions on pages](#vim-motions-on-pages-labs) on, fields are edited in
place instead. Otherwise the editor replaces the field in the page layout; it does not open a popup.
It uses the field's width and colors, and taller editors move the surrounding
content down. The editor starts in Normal mode. Use `i` to type, Vim motions and operators to
edit, and Escape to return from Insert or Visual mode. Escape in Normal mode or
`:wq`, `zz`, or `ZZ` saves and restores focus to the original field. Edits update
the original field live, so website character counts and controlled inputs react
while you type. Cursor and visual selections also follow Vim in regular inputs
and textareas. `:w` marks the current text as saved without closing; `:q` restores
the last saved text, or the opening text if you have not used `:w`. The editor
uses relative line numbers and highlights Visual selections. Editing does not
submit the website's form, but its normal input handlers and autosave can run.

The original field stays mounted and hidden while editing, then returns when
you exit. If the page independently changes its text,
removes the field, or rejects an update, the editor keeps your draft and reports the problem. Rich-text
editing writes plain text through the browser's editing commands; embedded media
and formatting are not part of the Vim draft. Custom editors that reject native
text insertion can still be edited normally.
Merge it into your existing `keyboard` mapping without replacing unrelated
preferences. Website shortcuts outside editable fields can still conflict:
configured bmux bindings take precedence. See the
[Vim navigation walkthrough](https://bmux.cc/articles/vim-navigation/) for a
scrolling and text-input demonstration.

### Vim motions on pages (Labs)

Turn on **Vim motions on pages** in Settings > Labs (`labs.pageMotions: true`).
Press the `vim-editor` shortcut to start and Escape to exit; after a search, the
first Escape clears the highlights. Starting again resumes where you left off.
While you type in a text field, the shortcut starts Normal mode at the caret, and
pressing it again goes back to typing. Escape never starts the mode. Once it is on,
Escape in a field returns to Normal mode, unless the website uses Escape itself.
The mode stays on when a link leads to another page, and a pane or window opened
from a link starts with it.

| Keys | Action |
| --- | --- |
| `h j k l`, `w b e`, `0 ^ $`, `f F t T ; ,`, `gg G`, `{ }`, `H M L`, counts | Move |
| `y` + motion, `yy`, `yip` | Copy to the clipboard |
| `v`, `V` | Select, then `y` to copy |
| `*`, `#`, `/`, `?`, `n`, `N` | Search the whole page and highlight matches. `/` and `?` use the Find bar |
| `Ctrl+H`, `Ctrl+J`, `Ctrl+K`, `Ctrl+L` | Move to the section on that side |
| `Ctrl+D`, `Ctrl+U`, `Ctrl+F`, `Ctrl+B`, `Ctrl+E`, `Ctrl+Y`, `zz`, `zt`, `zb` | Scroll. `Ctrl+E` starts and leaves the mode by default; bind `vim-editor` to another key to scroll with it |
| `i`, `a`, `I`, `A`, `o`, `O` | Type in the field under the cursor, or open the search a button leads to. Escape returns to Normal mode |
| `x`, `d`, `c`, `s`, `r`, `J`, `p`, `>`, `<`, `~`, `u`, `Ctrl+R`, `.` | Edit the field under the cursor, with counts, registers and selections |
| Enter | Follow the link or press the button under the cursor, or toggle the checkbox of a list item |
| Shift+Enter | On a link, open a menu beside it: Cmd click, right pane, left pane, floating pane and other clicks. Choose with its key, or with `j`, `k` and Enter |

Sidebars, columns and floating bars are separate sections; the rest of the page is
one section. When a page has more than one, borders split the window between them
like panes, and the current one has a soft edge. Click a section to go there. Buttons without text, such as icons and
checkboxes, and linked pictures are one stop on their line, and `Enter` presses them. Relative line numbers
show in the current section, and each section keeps its own cursor. Counts, `gg`
and `G` stay inside it; `j` and `k` continue into the next one at its edge. With
`Ctrl+H/J/K/L` bound to pane selection, sections come first and panes follow at
the edge of the page.

The cursor hovers what it rests on, so link effects, tooltips and buttons that show on
hover appear as with a mouse. Moving the mouse takes over until the next key.

`j`, `k` and scrolling keep the cursor's place across the window, also where letters
have different widths, and stay in the same column of a table.
While the page scrolls, the cursor stays on its text, then moves along at the edge
of the window.

The text of a field is part of the page. A border with an `editable` label marks the
field the cursor is in, and you type in the website's own editor. `gg` and `G` stay
inside a field with several lines. Password fields are one stop. Code editors such
as GitHub's render only the lines in view: `gg`, `G`, `VG` and `dG` cover the whole
file, while `/` and `*` search the rendered lines.

Copied paragraphs drop soft wraps. The mode covers one frame. Text drawn on a canvas and closed shadow roots are not reachable.

A shortcut can specify an action and a context. For example, use Command+Z to
zoom the active pane while retaining Undo in text fields:

```yaml
keyboard:
  shortcuts:
    Cmd+Z:
      action: toggle-pane-zoom
      when: pane-not-editing
```

`pane-not-editing` requires page focus in the active pane, outside text fields.
While Vim motions are on, it covers shortcuts with a modifier that the motions do
not use. For example, `Ctrl+O: { action: back, when: pane-not-editing }` goes back
in page history, and leaves Ctrl+O alone while you type.
By default, Tab and Shift+Tab use this context to switch windows only when a
page field is not focused. In a field, they move focus through the page.
The URL bar, browser prompts, website inputs, and editable page content retain
their normal keyboard behavior. If focus cannot be determined, the shortcut is
not intercepted. This includes unknown focusable controls and closed shadow
roots. Selecting ordinary page text does not count as focusing a text field.

`when: always` (or omitting `when`) preserves global shortcut behavior. Existing
string values remain valid, and `null` disables a binding. Prefix bindings keep
their existing behavior. Contexts appear alongside bindings in shortcut help.

Window numbers stay with their windows when reordered, pinned, or closed. Numeric selection shortcuts and command targets use these numbers. Prefix then `E` renumbers the current session in its displayed order, starting at 1. The command finder accepts `renumber-windows`; the tmux-style command is `move-window -r` (or `movew -r -t SESSION:`). Moving to an index still uses the destination position in the list.

Use `switchc -t %29` in the command prompt to select a pane across sessions.
See [switch-client](switch-client.md) for session cycling, zoom, read-only mode
and one-key tables.

Cmd+Z toggles pane zoom when a page is focused outside text fields. Text fields keep native undo.
