# s2blood.views

The S2Blood desktop client's main views as a standalone Blood 0.0.26 package: the sidebar, the
composer, the search palette and the settings page. It depends on `ui` and `ui.tokens` only and
talks to no server, so the desktop app (`desktop/`) can adopt it one view at a time.

| File | Namespace | What it is |
| --- | --- | --- |
| `src/sidebar_view.blood` | `s2blood.views.sidebar` | Environments with link state and `RO` badges, a thread filter, `+ New Thread`, and the Pinned / Working / Unread / Active / Settled sections. Active and Settled group threads by project. Rows carry a status dot, title, project badge, age and Settle / Pin / Archive on hover. |
| `src/composer_view.blood` | `s2blood.views.composer` | A multi-line draft, the provider / model / reasoning picker, runtime (`approval-required`, `full-access`) and interaction (`default`, `plan`) modes, the branch and worktree pill, `@` file mentions and attachment chips, and Send / Queue / Interrupt / Stop. |
| `src/search_palette.blood` | `s2blood.views.search` | Ctrl/Cmd+K: fuzzy search over thread titles and the six commands. |
| `src/settings_view.blood` | `s2blood.views.settings` | Theme, connected environments, adding one by pairing code or read-only token, and the shortcut reference. |
| `src/workbench.blood` | `s2blood.views.workbench` | The four wired into one window. A reference for the app, and what the end-to-end test drives. |
| `src/theme.blood` | `s2blood.views` | Colours for the dark and light themes, and the small parts the views share. |
| `src/views_tests.blood` | `s2blood.views.tests` | Unit and headless tests. |

## Using a view

Each view is a state struct, a `Msg`, an `update` that returns an `Intent`, and a `draw`:

```blood
enum Msg { Sidebar { msg: s2blood.views.sidebar.Msg }, ... }

fn wrap(move msg: s2blood.views.sidebar.Msg) -> Msg { Msg.Sidebar { msg: move msg } }

// in draw
v.scope("sidebar", wrap) { mut v => s2blood.views.sidebar.draw(app.sidebar, mut v) }

// in update
match s2blood.views.sidebar.update(mut app.sidebar, move msg) {
    s2blood.views.sidebar.Intent.Open { thread } => ...   // tell the server, show the thread
    ...
}
```

A view changes its own state at once, so the window answers without waiting, and the intent tells
the host what to send to the server. `workbench.blood` shows all four together, including the
focus moves between the palette and the composer.

Things a host has to do:

- Call `Sidebar.set_height` with the window's height on open and on resize.
- Draw the palette last in the root `v.stack`, so it covers the window while open.
- Call `Composer.set_read_only` and set `Composer.turn` when the open thread changes. A locked
  composer takes no typing, shows no picker or mention menu, and sends nothing. `Workbench` does
  this itself on every message; call `Workbench.sync_composer` after changing its `sidebar`
  directly.
- Give back a message the server did not take. The composer empties itself when it hands over a
  `Send`, `Queue` or `Interrupt`, so call `Workbench.restore` with the submission, or
  `Composer.recover` and `Composer.unqueue` on a composer of your own. The message returns above
  anything written since, with its attachments.
- Focus the composer with `composer.line_id(<the id it is scoped under>)`.
- Treat `Intent.Pair` and `Intent.AddReadOnly` as secrets. The form clears its copy when it hands
  the code or token over, and when the page closes. Answer with `Settings.added` or
  `Settings.failed`.
- Keep environment indices the same in the sidebar and on the settings page. `Intent.Remove`
  only marks the card as going, so no index shifts under a later Reconnect or Remove. Drop the
  environment from both when the server confirms: `Workbench.set_data` replaces the data of
  every view at once, and `Workbench.added` and `Workbench.set_link` change both lists together.
  A host that embeds the settings page alone uses `Settings.removed`.
- The sidebar keeps its filter as typed and matches on it without the spaces around it.
  `Sidebar.reveal` drops an environment or text filter that would hide the thread it reveals.

## Keys

| Keys | Does |
| --- | --- |
| Ctrl/Cmd+K | Open or close the palette |
| Enter | Send, or queue while a turn runs |
| Shift+Enter | New line |
| Ctrl/Cmd+Enter | Interrupt the turn and send now |
| `@` | Mention a file; Up, Down and Enter or Tab pick one |
| Ctrl/Cmd+N, E, B, I, `,` | New thread, switch environment, toggle sidebar, toggle inspector, settings |
| Ctrl/Cmd+Shift+L | Toggle theme |

The palette and the composer bind their own keys. The command shortcuts in the last two rows are
bound by `workbench.blood`; a host that does not use it binds them itself.

## Scale

The sidebar keeps a flat row list that it rebuilds only when data, the filter or a fold changes,
and a frame declares only the rows under the viewport. The tests check that 12,000 threads draw
no more nodes than 120 do.

The palette folds every title to lower case once and keeps a letter mask per title. A keystroke
scores only the titles that hold every letter of the query and keeps the best 50. The test ranks
8 queries over 11,568 threads and requires under 5 ms each; an unoptimized test build measured
about 0.4 ms.

## Read-only environments

A thread in a read-only environment opens, but nothing can be changed: the sidebar offers no
Settle, Pin or Archive for it, and the composer shows an `RO` badge, disables Send and the
pickers, and ignores Enter. `update` refuses the same messages, so a host cannot send by mistake.

## Tests

```sh
cd desktop/views
blood check
blood test
```

The tests run through `ui.Window.headless`, so they open no window and need no GPU. Fixtures use
`*.example.test` addresses and made-up thread titles only.

## Limits

- The connection form masks pairing codes and tokens while they are typed.
- The composer keeps the draft as one text field per line. A long line scrolls sideways rather
  than wrapping, and a selection cannot span lines.
- On Linux `ui` draws system symbols as plain glyphs, so the hover actions show as `✓`, `◆` and `=`.
- The workbench's transcript and inspector are placeholders; they are not part of this package's job.
