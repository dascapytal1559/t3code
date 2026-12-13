# Fork changes

This fork tracks `pingdotgg/t3code` `main`. Each feature section says what it
does, shows a picture where one helps, then what each upstream sync must carry
forward, and ends with how much of it upstream has. A feature that is half in
the [FirstMate fork](https://github.com/dascapytal1559/firstmate/blob/main/FORK.md)
links to that half. The front page lists every feature section in this order. Keep this
list current. Pictures live in `fork/media/` and show made-up data. Fork text on
screen goes through upstream's translation calls, as
[Translating the UI](../docs/internals/14_i18n.md) describes, or lint fails. The
fork's keys show English in the other languages until someone translates them.
A field the fork adds to a thread or project shell must also be listed in
`OrchestrationV2ThreadShellPatch` (`packages/contracts/src/orchestrationV2.ts`)
and, as `"keep"`, in upstream's compact shell wire policy
(`orchestrationV2ShellWire.ts`, since 0.1.14); the typecheck names any that is
missing.
Earlier fork work is archived on the local branch
`archive/fork-legacy-2026-10-19` and is out of scope for syncs; take from it
only on request.

Fork tests follow upstream's test rules (since its nightly 20261211, #53201):
a server flow is a Story test, and new tests use no `vi.mock`, `vi.doMock` or
`Layer.mock`. The fork's stories are `story/**/fork-*.story.ts` under
`apps/server/src/orchestration-v2/`; a fork test a story cannot express is a
`*.fork.test.ts` beside the code. The fork's own tests that still mock are
listed in `oxlint-plugin-t3code/fork-mock-soup-allowlist.json`, read beside
upstream's legacy list in `vite.config.ts`; take a file off when it stops
mocking. Upstream's Story DSL carries a few fork additions, each marked
`Fork:`: `Story.act` (its server action may use the thread service and the
settings, which the replay harness exposes for it), a send's `context` (the voice-mode `listening` mark), a
response's `createdBy` and `creationSource`, and `Provider.turnInterrupted`'s
`retainRequests`. Upstream's own `senderThreadId` on a send replaced the fork's. Lint suppressions use
upstream's form, `// oxlint-disable[-next-line] effecttsgo/<rule> -- reason`.

## Its own app

The fork's desktop app runs beside the official T3 Code on one Mac. Neither app
can read or migrate the other's database.

|                          | Official                                         | Fork                                        |
| ------------------------ | ------------------------------------------------ | ------------------------------------------- |
| App name                 | T3 Code (Alpha, Beta)                            | T3 Code (Fork)                              |
| Bundle id                | `com.t3tools.t3code`                             | `com.t3tools.t3code.fork`                   |
| Data folder              | `~/.t3`                                          | `~/.t3-fork`                                |
| Electron profile         | `~/Library/Application Support/t3code-v2` (Beta) | `~/Library/Application Support/t3code-fork` |
| First backend port tried | 3773                                             | 3873                                        |

The values are in `apps/desktop/src/forkIdentity.ts`. The app name is
`productName` in `apps/desktop/package.json`. `T3CODE_HOME` still overrides the
data folder.

Four things are still shared with the official app:

- The `t3code://` link scheme. Both apps register it, so macOS picks which app
  opens sign-in and prompt links.
- The `t3` command. A fresh install of either app links `~/.local/bin/t3` to
  its own launcher (the fork's is `~/.t3-fork/bin/t3`) unless a link is
  already there, and Install or Remove in either app's Settings takes over or
  deletes the other app's link.
- The default Tailscale Serve port, 443. Do not turn on Tailscale Serve in both
  apps at the same port.
- The managed policy (`/Library/Application Support/T3Code/policy.json` or the
  `com.t3tools.t3code` managed preferences). A policy written for the official
  app restricts the fork too, except that the fork ignores its update feed
  (`limits.updates.feedUrl`), so it never gets one
  (`apps/desktop/src/updates/DesktopUpdatePolicy.ts`). Upstream's `t3 update`
  command does follow that feed, but the app never runs it: its server is
  desktop-managed (`apps/server/src/cloud/selfUpdate.ts`).

On macOS the SOCKS tunnel the app opens for another environment's `localhost`
tabs has no owner check, so any local process can use it while it runs. This is
upstream's documented gap (`docs/internals/05_remote.md`); it never starts for the
local environment. The same holds for a port forward the user starts from a
thread's **Servers** list or **Forwarded ports** in the command palette: it
listens on `127.0.0.1` until stopped, and any local process or web page can
reach it. Upstream's `enablePreviewTunnel` setting (managed-policy key too)
turns both off on the host that serves them.

Upstream: none.

## Its own phone app

The fork's phone app, T3 Fork, installs from TestFlight beside the App Store's
T3 Code and pairs with a fork desktop directly, over the local network or a
tailnet.

|                  | Official                                             | Fork                                                     |
| ---------------- | ---------------------------------------------------- | -------------------------------------------------------- |
| Home-screen name | T3 Code                                              | T3 Fork                                                  |
| Bundle id        | `com.t3tools.t3code`                                 | `capytal.phoneapps.t3fork`                               |
| Link scheme      | `t3code://`                                          | `t3code-fork://`                                         |
| Icon             | The T3 mark                                          | The T3 mark                                              |
| New versions     | Over the air from upstream's Expo channel, at launch | A new TestFlight build; the app never checks for updates |
| Apple team       | Upstream's                                           | `T3CODE_APPLE_TEAM_ID` at build time                     |

The values are in `apps/mobile/src/forkIdentity.json`; the production variant in
`apps/mobile/app.config.ts` reads them, and the widgets, share sheet and their
shared storage take theirs from the bundle id (`.widgets`, `.sharing`,
`group.capytal.phoneapps.t3fork`). Development and preview builds keep
upstream's ids. No variant carries upstream's Expo owner and project, its
associated domains (`clerk.t3.codes` and `app.t3.codes` list only upstream's
apps, so a copied `https://app.t3.codes/threads/…` link opens the browser) or
Sign in with Apple. With no `.env`, T3 Connect is compiled out, so the app has
no T3 Connect sign-in; its notifications come straight from your own computer
([Phone notifications](#phone-notifications)).

Links: the app opens `t3code-fork://` links and also understands `t3code://`
ones handed to it, such as widget taps, but does not register `t3code://`, so
the App Store app keeps that scheme on the phone. A pairing QR code scanned with
the Camera app therefore opens the App Store app; scan it inside T3 Fork.

Only T3 Fork carries the fork's phone-side changes, such as opening on an
agent's thread with the agents, Usage and Settings under the reply box
([Phone without a home](#phone-without-a-home)), or, when picked, a home of agent
tiles over a Workers section ([Phone home](#phone-home)) and agent tabs in a
thread's bar ([Phone thread bar](#phone-thread-bar)), a quote that takes over
the message box while it is cited ([Cite on the phone](#cite-on-the-phone)),
Cite in a Markdown or HTML file ([Cite from a Markdown or HTML file](#cite-from-a-markdown-or-html-file)), a
project's agent name heading its thread cards ([Agent names on cards](#agent-names-on-cards)),
a worker's thread answering FirstMate ([Reply box goes to FirstMate](#reply-box-goes-to-firstmate)),
T3's restart notice ([Clean restarts](#clean-restarts)),
reading an agent aloud with replies by headphone ([Voice mode](#voice-mode)),
notifications from your own computer ([Phone notifications](#phone-notifications)),
and screens whose parts share their edges ([Shared edges on the phone](#shared-edges-on-the-phone)).

### Phone without a home

T3 Fork has no home by default. It opens on the first agent's thread, and one
glass slab at the bottom holds the reply box and, under it, seats for the first
two agents, Usage and Settings.

<img src="media/phone-no-home.png" width="300" alt="Firstmate's thread on an iPhone: Firstmate as the title with no Back, the thread, then one glass slab at the bottom: the reply box, with headphones first inside it and +, model and send at its right, and under it the seats: Firstmate's letter in a soft yellow lens, Albert's letter tile with a green dot, Usage and Settings"> <img src="media/phone-no-home-dark.png" width="300" alt="The same thread in dark mode">

<img src="media/phone-no-home-seat-menu.png" width="300" alt="The same thread with Albert's seat held: a menu over the slab with Unpin, Voice and Voice mode"> <img src="media/phone-no-home-seat-menu-dark.png" width="300" alt="The same menu in dark mode">

The captain asked (3 Dec) for no home screen: the app opens on FirstMate's
thread, the agents and Usage sit in a nav at the bottom under the reply box,
and nothing floats at the top. On 4 Dec the reply box and the nav became one
glass slab, Settings took More's seat, and the rest of More moved to the
thread's options menu.

- **Launch:** the app opens on the first agent's thread (agents are the pinned
  threads, in pin order, as the tiles were), once per launch, as soon as the
  thread list knows it. A link or notification that opened a thread first wins.
  Until then the page under the thread stays blank, so the Workers list never
  flashes.
- **The slab:** one glass slab, 8 pt in from the screen's sides and bottom, its
  lower corners following the phone's. On a thread it holds the reply box and
  the seats under it (and voice mode's shelf over the box while it is on); on
  Usage, Settings and Workers, the seats alone. With the keyboard up the seats
  fade and the slab ends just above the keyboard.
- **Seats:** the first two agents, then Usage and Settings; with fewer than two
  agents, Workers takes the empty seat. An agent's seat is its letter on a
  small tile in its project's colour, with a dot in its status's colour while
  it has one (an unread finish counts). The page's own seat sits in a lens: an
  agent's tile grows into a lens of its colour, and Usage, Settings and Workers
  get a plain one. A seat shows its agent's thread in place, without the push
  slide, as a tab bar switches. A long press on an agent's seat offers what a
  tile's did: Voice mode (or End voice mode), Voice and Unpin.
- **Drawn by the app, not iOS's tab bar.** On iOS 27 a `UITabBar` always draws
  its own floating glass capsule and one neutral selection lens, whatever its
  appearance says, so it can neither sit inside the slab nor tint a lens in an
  agent's colour.
- **Agent's thread:** the bar holds the agent's name and the options menu, with
  no Back or tabs. The reply box reads headphones and the mic on its left; +,
  context, model and send on its right. Its buttons keep their own room at any
  width: the "Type here" placeholder gives way first, then attachment previews,
  which show only the whole tiles that fit (a count tile stands for the rest).
- **The options menu**, top right on a thread: the open thread's Agents (its
  subagents, when it has any; upstream's toolbar button on the split view and
  Android), Files, Terminal and Unpin, then Workers and the agents past the
  first two. End voice mode tops it while voice mode is on.
- **Workers** is the home's list as a page of its own: the threads the Workers
  section held, open, under a Workers title with search, and no agents. A
  worker opens over it with Back. It opens from a thread's options menu rather
  than a seat (unless fewer than two agents leave one free) because the seats
  hold the two agents, Usage and Settings, and the list already has search and
  the crew labels.
- **A home instead:** Settings → Appearance → Home → Tiles brings back the
  home, with its Chats, Usage and Settings bar and the agent tabs in a thread's
  bar ([Phone home](#phone-home), [Phone thread bar](#phone-thread-bar)). No
  home returns to this. The choice is kept on the phone as `phoneHome`. The two
  drawn homes of 3 Dec, Sea chart and Command deck, were removed on 5 Dec; a
  phone saved on either opens with no home.
- **iPhone only.** An iPad, a Duo and Android keep the tiles; their layouts have
  no single bottom bar to carry the nav.

Not covered: a new thread's draft shows no nav (Back leaves it); unpinning from
the nav shows no Undo notice, which only a home draws; Workers from a thread's
options menu slides back to the list as Back would; and a worker's page slides
in with its own copy of the nav.

Code: [BottomNav.tsx](../apps/mobile/src/features/home/BottomNav.tsx) for the
seats, their menus and the launch, with [launch-pending.ts](../apps/mobile/src/features/home/launch-pending.ts);
[BottomSlab.tsx](../apps/mobile/src/features/home/BottomSlab.tsx) and
[bottom-nav-inset.ts](../apps/mobile/src/features/home/bottom-nav-inset.ts) for
the slab;
`bottomNavThreadState` in [bottom-nav-navigation.ts](../apps/mobile/src/features/home/bottom-nav-navigation.ts)
and [in-place-routes.ts](../apps/mobile/src/native/in-place-routes.ts) for
switching in place; `ThreadBottomNav` and `PhoneThreadHeader` in
[ThreadHeader.tsx](../apps/mobile/src/features/threads/ThreadHeader.tsx); the
nav under a thread in [ThreadRouteScreen.tsx](../apps/mobile/src/features/threads/ThreadRouteScreen.tsx)
and [ThreadScreenHost.tsx](../apps/mobile/src/features/threads/ThreadScreenHost.tsx),
with the slab's glass behind the reply box in `ThreadDetailScreen.tsx`;
the reply box's lift, padding and plain field in `useComposerBottomInset`,
`useComposerDock` and `ComposerSurface` in
[ComposerSurface.tsx](../apps/mobile/src/components/ComposerSurface.tsx); the nav
under Usage, Settings and Workers in [WorkspaceNativeTabs.ios.tsx](../apps/mobile/src/features/layout/workspace/WorkspaceNativeTabs.ios.tsx);
and `useNoHome` in [use-phone-home.ts](../apps/mobile/src/features/home/use-phone-home.ts)
over [phoneHome.ts](../apps/mobile/src/lib/phoneHome.ts).

### Phone home

With a home picked ([Phone without a home](#phone-without-a-home)), T3 Fork's
home is the captain's agents as big tiles, then everything else in one Workers
section, with only Chats, Usage and Settings in the bar below.

<img src="media/phone-home.png" width="300" alt="The phone home: two square tiles, each a centred letter icon with the name below it, Approval in Firstmate's top-right corner and nothing in Albert's, then a closed Workers (7) section header, and a bar with only Chats, Usage and Settings">

The captain's words (3 Dec): "the top two... Firstmate and Albert, whitelisted,
two big square tiles", then "a section title and then... worker as a card...
each with 2 lines, you know, their usual styling, unmodified", and of the bar:
"So just a bottom nav with those 3 icons."

- **Header:** none. No brand title, no search and no environment or project
  filters; the tiles start under the status bar. A saved filter no longer
  narrows the iPhone home, since nothing there could clear it. Usage and
  Settings keep their headers.
- **Tiles:** every pinned top-level thread that is not crew is an agent tile, in
  pin order, two to a row: the first letter of its name (agent name or title)
  in its project's monogram colour, centred, with the name below it. Its status
  (Working, Waiting, Approval, Done) sits in the top-right corner, only when it
  has one, and a tile shows no time at all: no age and no timer ("icon centre,
  name below icon. status top right, only show if has content. remove "2m" or
  when started label entirely"). Tapping a tile opens the thread. So
  adding an agent is pinning its thread (long-press a card → Pin), and
  long-pressing a tile → Unpin returns it to Workers. An agent never also lists
  among the workers. A snoozed agent stays a tile.
- **Workers:** upstream's own section header ("Workers (7)", a rule, a
  chevron), closed by default, over the whole list exactly as upstream lays it
  out: pending tasks, pinned crew, threads, then the Working, Scheduled and
  Parked shelves (see [Parked and Scheduled](#parked-and-scheduled)), each as
  upstream's two-line card. Closed, it still lists the open
  thread; the phone remembers whether it is open (`threadListWorkersExpanded`).
  FirstMate's workers keep their crew labels ("Testing", "Waiting for captain")
  but no longer hang under FirstMate.
- **Bar:** Chats, Usage and Settings. Pull requests and issues stay off it on
  every phone and tablet layout, and no bar or list header carries a compose
  button; an iPad's empty detail column still offers a new chat.
- **Search** is gone from the iPhone home with its header; the iPad's sidebar
  keeps its search, filter and settings header over the same tiles and Workers.

Android keeps its header, filters and new-chat button; only its bar loses pull
requests and issues. Code: `resolveThreadListV2Agents` and
`buildThreadListV2ListItems` in [threadListV2.ts](../apps/mobile/src/features/threads/threadListV2.ts),
the tiles in [thread-list-v2-agent-tiles.tsx](../apps/mobile/src/features/threads/thread-list-v2-agent-tiles.tsx)
with their press and long-press menu in [home-agent.tsx](../apps/mobile/src/features/threads/home-agent.tsx),
`bareHome` in [WorkspaceRootScreen.tsx](../apps/mobile/src/features/layout/workspace/WorkspaceRootScreen.tsx),
and `FORK_HIDDEN_NAVIGATION_TABS` in [navigation-tab-order.ts](../apps/mobile/src/features/layout/workspace/navigation-tab-order.ts).

### Phone thread bar

On an iPhone with a home, an agent's thread trades its title for tabs of the
agents; with or without one, a thread's bar and reply box drop the controls the
captain did not use.

<img src="media/phone-thread-bar.png" width="300" alt="An iPhone thread bar: Back on the left, two letter tabs in the middle, A for Albert and F for Firstmate with Firstmate's highlighted, and a ••• button on the right">

<img src="media/phone-composer-model.png" width="300" alt="The reply box with a draft on its own row; the model button beside Send is only the model's icon, with no name, effort or caret">

The captain's words (3 Dec): "turn that top nav into... tabs. So first mate is
selected, but I can... click Albert directly from the tab", "we definitely don't
need git controls", and of the model button: "we'll just show the Opus icon is
enough."

- **Agent tabs:** an agent's thread (one of the home's tiles) shows every agent
  as its tile's letter icon in place of the title, the open one highlighted;
  VoiceOver reads each agent's name. Tapping another tab shows that agent's
  thread in place, so Back and the edge swipe still return to the home. Tabs
  narrow so at least six agents fit; past that they scroll, starting with the
  open one in view.
- **Worker threads** keep their title and project line.
- **Options:** the git menu is gone. Agents (when the thread has subagents),
  Files and Terminal (its scripts and Open new terminal) sit behind one •••
  button on every thread.
- **Without a home** ([Phone without a home](#phone-without-a-home)) an agent's
  thread shows its name and •••, with no Back or tabs; its ••• also holds
  Unpin, Workers and the agents past the first two. A worker's thread keeps
  Back, its title and its project line.
- **Back** stays the system Back. Hiding it for a quieter one of our own turns
  off iOS's edge swipe, and the system Back ignores the bar's tint, so a
  quieter Back needs a change to the bundled react-native-screens.
- **Model button:** the reply box's model button is only the model's icon, with
  its account badge and no caret. Upstream grew it into the model's name and
  effort ("Opus 5.5 · High") whenever a long draft moved the text onto its own
  row, which is why it sometimes showed text. The name and effort stay in its
  VoiceOver label and in the picker it opens.

The iPad's split view and Android keep upstream's thread bar; the model button
is icon-only everywhere. Code: `PhoneThreadHeader` in [ThreadHeader.tsx](../apps/mobile/src/features/threads/ThreadHeader.tsx),
[ThreadAgentTabs.tsx](../apps/mobile/src/features/threads/ThreadAgentTabs.tsx),
`resolveThreadListV2AgentThreads` (shared with the tiles) in [threadListV2.ts](../apps/mobile/src/features/threads/threadListV2.ts),
and [ComposerModelControl.tsx](../apps/mobile/src/components/ComposerModelControl.tsx).

### Cite on the phone

Citing a passage on the phone keeps it marked in the thread and turns the
message box into a box for that one quote, in the same colour, until the quote
is finished or dropped.

<img src="media/phone-cite-mode.png" width="300" alt="A thread on the phone with part of a sentence in the assistant's reply marked in blue; below it the message box, outlined in the same blue, holds a comment being typed, with a red bin on its left and a blue tick on its right">

The captain's words (3 Dec): "it holds that selection and then it highlights
that selection with a color... We also change the input box to have a border of
that color too, visually indicating that these two are connected", and of the
box: "we no longer get like a send button, we get like a tick button to
finalize the cite, or we get like a delete button."

- **Cite:** select text in an assistant's message and tap Cite. The passage
  stays marked, in the theme's focus colour (blue unless a theme changes it),
  and the box takes a border in that colour. The selection's handles go: the
  mark stands in for it. The keyboard stays down until the comment is tapped,
  so the marked passage and the box are seen together.
- **The box** takes the quote's comment and nothing else: "Add an optional
  comment…". The attachment, model and context controls are gone. A bin sits
  where the attachment button was, the dictation button stays where voice
  input is set up, and a tick stands where Send was. The message being drafted
  is kept underneath, as it was.
- **Tick** puts the quote into the draft as the usual chip, with the comment if
  one was typed. The border and the mark go, and the box is the composer again,
  the keyboard still up if it was. The comment can still be changed by tapping
  the chip, as before.
- **Bin** drops the quote and its comment; the draft is untouched.
- **Citing again** while a quote is open finishes the open one first, as the
  tick would, so a comment already typed is not lost.
- A queued message cannot be opened for editing while a quote is open: the
  edit needs the composer the quote has taken.
- In a worker's thread the box that replies to FirstMate is taken over the same
  way, and the chip lands in that reply.

The mark is drawn from where iOS says the selection sat, so it covers exactly
the selected text, across lines and inline code. It lives in memory: it stays
through leaving the thread and coming back, but not a restart, and it goes if
the message is laid out again at another width or text size, while the quote
stays open in the box. Android cannot say where a selection sits, so there the
box changes and the passage is not marked.

Upstream: Cite puts the chip straight into the composer and focuses it; a
comment is added afterwards by tapping the chip. Code: the box in
[CiteComposer.tsx](../apps/mobile/src/features/threads/CiteComposer.tsx), put in
place of the composer by `citing` in
[ThreadDetailScreen.tsx](../apps/mobile/src/features/threads/ThreadDetailScreen.tsx),
which parks the composer under it instead of unmounting it so the keyboard can
pass between the two; the open quote in
[pending-cite.ts](../apps/mobile/src/state/pending-cite.ts) and the step into the draft, which
voice mode shares, in
[citeDraft.ts](../apps/mobile/src/features/threads/citeDraft.ts); the mark in
[HeldSelectionMarks.tsx](../apps/mobile/src/components/HeldSelectionMarks.tsx)
and [heldSelection.ts](../apps/mobile/src/lib/heldSelection.ts), from rects read
by `readTextSelection` in
[T3TextSelectionRects.swift](../apps/mobile/modules/t3-native-controls/ios/T3TextSelectionRects.swift).

### Voice mode

On an iPhone, T3 Fork reads an agent's messages aloud and takes a spoken reply,
so a thread can be followed and answered with the phone locked and only
headphones to hand. The voice is made on the computer the thread runs on and
played on the phone.

<img src="media/voice-mode-button.png" width="300" alt="The bottom slab of an agent's thread: the message box with headphones as its first control, and the seats under it">
<img src="media/voice-mode-phone.png" width="300" alt="With voice mode on, its shelf sits over the message box in the slab: Reading, Speaker, a settings arrow and End; then Skip under 3 presses, Pause under 1 press and Reply under 2 presses; the box, with blue headphones, and the seats below">
<img src="media/voice-mode-home.png" width="300" alt="The phone's home with a bar above the agents: Albert, Voice mode, Waiting for the next message, with End">

- **Read aloud:** every message of yours, and every answer of the agent's, has
  a speaker button beside Copy. It reads that one message; a second tap stops
  it. Other apps' audio is lowered while it reads, not stopped.
- **Voice mode:** the headphones at the left of the message box in an
  agent's thread (the box's first control in the iPhone's slab, a round button
  beside it elsewhere) (a pinned thread, the ones a home shows as tiles or the nav
  as seats), or Voice mode in a tile's or seat's long-press menu. While it is on, each new message of that
  agent is read once it has finished arriving, in order, also with the phone
  locked. Nothing already on screen is read unasked, and nothing is read
  unasked while it is off. It takes the phone's audio, so music stops while it
  is on. The button is not in the header: a fourth header button cut the
  thread's title to five letters.
- **It stays on until ended:** End on the shelf, the headphones pressed again,
  End on the home's voice mode bar, End voice mode in the agent's long-press
  menu, or, without a home, End voice mode in the thread's options menu. Leaving the thread leaves it on: from any other page the
  agent is still read and the headphone
  gestures still work, and a reply goes out queued behind a turn still
  running. A reply holding files waits for the thread to be opened, since only
  the thread uploads them. While it is on, a home shows a bar above the
  agents with the agent's name and what voice mode is doing; a tap opens the
  thread.
- **Moving to another agent:** opening another agent's thread moves voice
  mode to it, with no off and on sounds, in that agent's own voice. A message
  being read stops there, and what the first agent still had queued is
  dropped; nothing already on the new agent's screen is read unasked. A
  recording in progress is thrown away, and words already in the first
  agent's reply box stay there as its draft. Opening a thread that is not an
  agent's (a worker's) leaves voice mode with its agent.
- **Replies to automatic wake-ups stay silent.** A message the agent writes
  because a scheduled task ran, another agent wrote to it or a background job
  finished is not read; only an answer to a message of yours is. Settings →
  Voice → Read replies to automatic wake-ups reads those too.
- **One press map for every control.** The AirPods stem, the iPhone's Action
  button, the shelf's buttons and the lock screen's follow one table, kept in
  one place (`voiceModeGestures` in
  [voiceModeMachine.ts](../apps/mobile/src/features/voice-mode/voiceModeMachine.ts));
  the shelf's and the lock screen's buttons are labelled from it, so screen,
  stem and button always agree. Press-and-hold never reaches an app (iOS keeps
  it for Siri or noise control), so three presses stand where a hold was asked
  for.

  | While                                      | 1 press                     | 2 presses                   | 3 presses                     |
  | ------------------------------------------ | --------------------------- | --------------------------- | ----------------------------- |
  | Reading                                    | Pause                       | Stop reading, start a reply | Skip to the next message      |
  | Paused: one press, headphones left, a call | Play from its sentence      | Start a reply               | Skip to the next message      |
  | Waiting, nothing to read                   | Read the last message again | Start a new message         | Send what is in the reply box |
  | Recording                                  | Keep the recording          | Keep it and send            | Throw the recording away      |
  | A reply is ready                           | Record more                 | Send                        | Take the newest recording out |

  Recording starts on two presses wherever it can start, so the hand never has
  to know whether something is being read first.

  A recording still being written down takes presses as a ready reply would,
  except that three throw it away. While the microphone opens only three
  presses act (throwing it away), and while a reply goes out none do; any
  other press with nothing to act on plays the "nothing" note.

  A button whose action takes a moment keeps its words, with a spinner for its
  icon, until the result shows, and takes no second tap: Reply and Add more
  until the microphone is open, Done until the recording is written down, Send
  until the reply has gone, and Read last, Play and Skip until the voice is
  heard. It shows on the shelf's button for that gesture however it was
  pressed; on the lock screen the button is dimmed with an hourglass. The
  headphones themselves are not held back. The headphones button spins while
  voice mode starts, and a message's speaker button while voice mode fetches
  its voice.

  - **The AirPods stem:** iOS counts the presses itself and hands the app one
    (play/pause), two (next track) or three (previous track).
  - **The iPhone's Action button:** a shortcut in the Shortcuts app runs T3
    Fork's Voice Reply action, chosen under iOS Settings → Action Button →
    Shortcut. Voice Reply is not an App Shortcut: one declared in the
    `t3-voice-mode` pod never reached the app's App Intents metadata, so it
    would not be listed there directly. The button has no click: each press
    is a hold until the buzz, iOS runs Voice Reply once per press, and the app
    counts them ([countedPresses.ts](../apps/mobile/src/features/voice-mode/countedPresses.ts)).
    Presses closer than Settings → Voice → Action button → Time between
    presses (2 s by default) make one run, which acts once that time passes
    with no further press, or at once on reaching the most presses that mean
    anything right now. A first press also acts at once where every longer run
    would end the same way, which today means keeping a recording (sending
    and throwing away both start by closing the microphone). So while reading,
    one press pauses and two start the reply only once that time has passed,
    since another press would make each something else. Recording cannot start with the app in the
    background, so the app has to be on screen: voice mode keeps the screen
    awake, and turns it off while the proximity sensor is covered, as in a
    call, so a pocket cannot press the shelf. Voice Reply returns whether
    voice mode took the press, so a shortcut can keep the button's Silent mode
    for when voice mode is off: Voice Reply, then If the result is false, Set
    Silent Mode to Toggle. That runs T3 Fork in the background on every press,
    so Silent mode is slower while T3 Fork is not running.

- **The microphone is voice mode's own choice**, under Settings → Voice →
  Voice mode microphone, not dictation's Preferred order. **AirPods
  microphone** (the default) records through the connected Bluetooth headset,
  so listening and speaking both go through it: at full quality where iOS 26
  can (certain AirPods models), otherwise over the headset's call link. On
  that link iOS keeps every headphone press from the app, so while it records
  the stem does nothing, the sound drops to call quality, and the shelf says
  to use its buttons or the lock screen's. **Phone microphone** records from
  the phone, which keeps the headset on its music link, so every press works
  while recording. With no Bluetooth headset connected, both record from the
  phone. The lock screen's buttons work in both, since they never go through
  the headphones.
- **A reply** is the thread's own reply box. Each recording is transcribed and
  added to it, by the transcriber chosen under Settings → Voice. Sending goes
  through the same send as the button, and ends the message that was
  interrupted. Only taking the recordings back out (three presses) resumes
  that message, from the start of the sentence it was cut in. The box emptied
  any other way, such as by the message box's own Send, also ends it, so a
  message is never read again unasked; one press with nothing being read
  reads the last one again.
- **With a quote open** ([Cite on the phone](#cite-on-the-phone) turns the
  message box into a quote box), starting a reply first puts the quote into the
  reply box, as the quote box's tick would, so a recording never lands in a
  quote. Sending by gesture does the same. A quote too long to fit shows the
  quote box's own alert and nothing is sent.
- **Every action has its own sound:** on, off, microphone open, recording
  kept, sent, thrown away, skipped, nothing to act on, and failed. They are a
  few struck notes synthesised in the app, so they need no sound files.
- **The shelf sits over the message box** while voice mode is on, in the same
  slab: voice is an add-on to the box, not a stand-in for it. The shelf shows
  what voice mode is doing, the device and how many messages wait, a menu with
  the agent's voice and the action sounds switch, End, and the three gestures
  as buttons, each labelled with what it would do right now, so everything
  works without headphones too. What you say lands in the message box as text
  you can edit, add to by typing (the keyboard stays up while it reads) and
  send with the box's own Send. The box's mic (dictation) leaves while voice
  mode is on, so the headphones are its one voice control; nothing else in the
  box moves. The shelf also names the last control the headphones sent, which
  shows what a given pair really sends. While `VOICE_MODE_DIAGNOSTICS` in
  [voiceModeDiagnostics.ts](../apps/mobile/src/features/voice-mode/voiceModeDiagnostics.ts)
  is on (it was for the AirPods recording test build; it is off now), that line instead shows iOS's port
  type for the microphone recording and the last three controls and mute
  changes received, numbered; it also opts into iOS's AirPods mute gesture,
  which is the only way to see a mute press. A quote being made shows in the
  message box's place under the shelf.

- **The microphone chip** shows on every screen while voice mode's microphone
  is open or a recording is being written down, so a headphone or Action
  button press never opens it unseen. It is dictation's half-round chip on
  the screen's side edge, shared by both: a red dot means listening (with the
  time for dictation, headphones for voice mode), a spinner means opening or
  writing down. Tap it for the agent, what voice mode is doing, and End, or the
  way out of an open microphone; the agent's name opens its thread while the
  thread exists, so an archived or deleted thread never strands voice mode. Drag
  it to either side and any height; it stays there across launches, kept as a
  side and a share of the height so it is never off screen after rotation.
  Upstream's dictation chip sits fixed on the right and shows only for
  dictation. Code:
  [GlobalVoiceInputControl.tsx](../apps/mobile/src/features/voice-input/GlobalVoiceInputControl.tsx),
  [microphoneChip.ts](../apps/mobile/src/features/voice-input/microphoneChip.ts),
  [microphoneChipPlace.ts](../apps/mobile/src/features/voice-input/microphoneChipPlace.ts).

- **On the lock screen and in the Dynamic Island** while voice mode is on, a
  Live Activity shows the agent, what voice mode is doing, End, and buttons
  for what can be done now, in the shelf's order and words: Skip, Pause and
  Reply while reading; Skip, Play and Reply while paused; Discard, Done and
  Send while recording; and so on. They
  work with the phone locked, since they never go through the headphones. A
  button that no longer fits what voice mode is doing does nothing. The app
  starts and updates it itself, with no relay, and ends it when voice mode
  ends; swiped away, it stays away until voice mode is next started. Pause
  holds the message as headphones leaving would, and Play (or one press) picks
  it up from its sentence.

#### The voice

<img src="media/voice-mode-voices.png" width="300" alt="The phone's voice list for an environment, headed British: Hugh, ticked, described as soft and close, then Maeve and Freya with their descriptions">

- **Made on the computer.** The thread's environment turns the text into sound
  with [Phonon 31m](https://huggingface.co/gradium/phonon-31m-en), a small
  open speech model (Apache 2.0) that runs on the processor, and the phone
  plays what comes back. The words never leave that computer and the phone,
  except for an ElevenLabs voice (below).
  The default voice is Hugh; Settings → Voice → Voice lists all 37 (British,
  American and character voices), each with a preview. The choice is kept on
  the phone and sent with each request, so two phones can differ.
- **Each agent can have its own,** so FirstMate and Albert sound different.
  Voice in an agent's long-press menu, or in the voice mode shelf's menu,
  opens the same list for that agent alone, with Same as Settings on
  top, plus a list of the phone's own voices for when the computer can't read.
  Each is a separate choice: one left on Same as Settings follows Settings →
  Voice. The speaker button reads in the agent's voice too, the user's own
  messages included. The captain asked for one choice the desktop shares (9
  Dec 2026): "save the choice per agent on the computer, so the phone and the
  desktop share one choice". So the computer's voice for an agent is kept by
  the computer the thread runs on, in its settings (`readAloudAgentVoices`,
  by thread), and the desktop's [read aloud](#read-aloud-mode) chip reads and
  writes the same one; choosing it needs a connection that may change
  settings there. An agent reads in its saved voice, else its project's, else
  this phone's Settings → Voice choice (the desktop: the computer's default).
  A saved voice the computer no longer offers is passed over. The phone's own
  voices are only on the phone, so that choice stays on the phone by thread.
  Choices of a computer voice made on the phone before 9 Dec 2026 were kept on
  the phone and were not carried over: pick them again once.
- **Downloaded once, from the phone.** Settings → Voice → Download Phonon 31m
  has the environment fetch the model and Hugh (62 MB) from Hugging Face.
  Every file is pinned to a revision and checked against its SHA-256, and sits
  with the voice-input models in the server's own state folder. Another voice
  is fetched the first time it is used (a quarter of a megabyte). Remove
  Phonon 31m deletes all of it. Both need a connection that may change settings there.
- **Albert speaks in his own ElevenLabs voice, Warm Melbourne.** The captain's
  words (4 Dec): "ElevenLabs is for Albert only; FirstMate stays on Phonon."
  He then swapped Warm London for an Australian voice: "Yeah lets go with warm
  melbourne adapted for australian". Warm London stays in the list, and the
  phone's voice picker groups Warm Melbourne under Australian.
  With an ElevenLabs key set on the environment (Settings → Voice → Read aloud mode
  and phone voice → ElevenLabs key, kept in the secret store like the transcription keys), the
  voice list gains the ElevenLabs voices `voiceCatalog.json` names, and the
  threads of the project a voice names (Albert's) read in it until the agent
  picks another; the agent's voice list then offers Project's voice where Same
  as Settings was. Only a piece read in such a voice leaves the computer, for
  ElevenLabs' Eleven v4 Turbo model, which returns MP3 in about two seconds.
  The characters sent are counted per day in
  `speech/elevenlabs-characters.json` in the server's state folder and logged
  ("ElevenLabs read aloud"), so real use can size the plan. A refusal (out of
  credits, a bad key) or no answer within nine seconds fails the piece, and the
  phone's own voice reads on.
- **A voice copied from a recording, made on the computer.** The captain then
  chose one for Albert (8 Dec): "Qwen3-TTS is the one ship it." The
  environment's `speechClipVoices` setting (its `settings.json`, never the
  repository, so a private voice never ships) lists voices a local read-aloud
  model copies from a WAV recording in the server's state folder, with the
  recording's words, the model (Qwen3-TTS 1.7B Base unless another that reads
  recorded voices is named), a locale and the projects it reads for. Once that
  model is downloaded (Settings → Voice → Read aloud) and the recording is in
  place, the voice joins the list, and the projects it names read in it ahead
  of any ElevenLabs voice the catalog gives them; an agent's own pick still
  wins. Every message is reworded for listening first, without cues. The
  model makes one piece at a time and loads again after ten idle minutes, so
  such a voice is given longer than others (below). An entry the settings
  cannot read is ignored with a warning in the server log and kept in
  `settings.json` exactly as written; the other voices and settings stay. Stopping a reading cancels the pieces already asked for.
- **Cues for a voice that performs them.** A voice's catalog entry declares the
  cues it performs (Warm London and Warm Melbourne: `[softly]`, `[sighs]`,
  `[laughs]`); Eleven v4
  acts them out, where a word-reading voice would say "laughs". For such a
  voice every message, short ones included, is reworded for listening with a
  few added rules: at most one cue and none on a plain confirmation or list,
  capitals on one word the message already emphasised, one ellipsis. That
  rewording gets five seconds; past it the message is read plainly. The server
  keeps a declared cue only before words it can shape, and removes every other
  `[cue]` for every voice, so none is ever said; the phone's own voice gets
  none either. The same voice says "plank 1:24" as "plank, one minute
  twenty-four", and can carry respellings for words it says wrong. The screen
  shows the message as written.
- **The phone's own voice is the fallback.** It reads when the model is not
  downloaded, the environment is not connected or runs a version without a
  voice, a piece fails, or a piece takes too long: ten seconds, or for a voice
  made by a local model 20 seconds plus 50 ms a character, counted once the
  piece before it is back. Then it reads the whole
  message if the first piece fails, the rest of it otherwise, in the agent's
  own phone voice if it has one. Settings → Voice → This phone's voice uses it
  always. Automatic picks a downloaded Enhanced or
  Premium voice when there is one; the standard voices are robotic, so
  download one in the Settings app under Accessibility, Spoken Content (Read &
  Speak on some iOS versions), Voices.
- **Speech starts early.** The phone asks for a message a piece at a time: the
  first sentence alone, then a few sentences at a time, a few clips ahead of
  the one playing. Stopping or skipping stops the asking too. On a Mac the
  sound travels as AAC (about 6 KB a second); elsewhere as WAV.
- **English only.** Phonon's voices speak English. For other languages choose
  This phone's voice.
- **Speed** (Slow, Normal, Fast, Faster) is applied on the phone to every
  voice, as a playback rate.

#### What is read

- **A short answer, while voice mode is on.** Every message sent on the thread
  while voice mode is on, spoken or typed, carries a mark (`listening` in its
  context). The server adds one line after the words when it hands them to the
  agent, `LISTENING_NOTE` in
  [orchestrationV2.ts](../packages/contracts/src/orchestrationV2.ts): the user
  will hear the reply, so answer in a few short plain sentences, answer first,
  no lists, tables, code, links or paths, and offer the detail instead of
  giving it. The transcript shows the message as it was sent. Slash commands
  and FirstMate's marked messages go out untouched. With voice mode off,
  replies are as long as ever, and the speaker button reads them whole.
- **Tidied by a fixed rule, twice.** The phone first turns the message's
  markdown into sentences: no markup, a link by its label, a path by its file
  name, and "a table with 4 rows is on screen" for what cannot be said. The
  server then makes plain words of what is left, before the model sees it
  ([spokenForm.ts](../apps/server/src/speech/spokenForm.ts)): "148" becomes
  "one hundred and forty-eight", "9:30 a.m." becomes "nine thirty in the
  morning", dates, money, percentages, versions and units are worded, a web
  address becomes "a link to example dot com", a path its file name
  ("session dot ts"), a commit or run id "an ID", and stray symbols are
  dropped. Speech models guess at digits and symbols,
  and guess differently per voice, so none reach one. The rules are English.
- **Rewrite for listening** (Settings → Voice, off by default) first rewords a
  long or structured message for the ear on the thread's environment (`POST
  /api/voice/rewrite-for-listening`, the model that cleans up dictation); it
  falls back to the phone's version after 20 seconds or on any failure. It is
  for the speaker button on an old, long message; in voice mode the short
  answer already does the work.

Not on Android: the native module is iOS only, so the buttons do not appear
there.

Shared with the desktop's [Read aloud mode](#read-aloud-mode), in
[packages/client-runtime/src/read-aloud](../packages/client-runtime/src/read-aloud/):
[environmentSpeechEngine.ts](../packages/client-runtime/src/read-aloud/environmentSpeechEngine.ts)
asks an environment for its voice a piece at a time with the device's own as
fallback, `agentMessages.ts` reports each finished message of the agent once
and whether the user asked for it, and `speakableText.ts` and `spokenText.ts`
turn markdown into words to say.

What a sync must carry forward, on the phone: the native module
[t3-voice-mode](../apps/mobile/modules/t3-voice-mode/) (the phone's speech, the
queue that plays the environment's clips, cue sounds, the reply recorder, the
headphone controls and the silent loop that keeps the app running while
locked, all on the app's one audio session); everything in
[features/voice-mode](../apps/mobile/src/features/voice-mode/), where
[voiceModeMachine.ts](../apps/mobile/src/features/voice-mode/voiceModeMachine.ts)
is the press map every control reads, as a pure reducer,
[activeSpeechEngine.ts](../apps/mobile/src/features/voice-mode/activeSpeechEngine.ts)
is the one file that picks the text-to-speech engine,
[agentVoice.ts](../apps/mobile/src/features/voice-mode/agentVoice.ts) picks an
agent's voice and
[voiceModeStore.ts](../apps/mobile/src/features/voice-mode/voiceModeStore.ts)
keeps voice mode running across screens and agents,
[voiceModeLiveActivity.ios.ts](../apps/mobile/src/features/voice-mode/voiceModeLiveActivity.ios.ts)
keeps the lock screen's
[VoiceModeActivity.tsx](../apps/mobile/src/widgets/VoiceModeActivity.tsx) in step
with it and routes its buttons, which use expo-widgets' own Live Activity
button intent, through
[voiceModeActivity.ts](../apps/mobile/src/features/voice-mode/voiceModeActivity.ts)
(installed in `App.tsx`); the calls into it from
`ThreadFeed.tsx`, `ThreadDetailScreen.tsx` (the headphones in the message box
through `ThreadComposer.tsx`'s `leading`, and the shelf over it through its
`voiceShelf`), `home-agent.tsx`, `HomeScreen.tsx`, `ThreadNavigationSidebar.tsx`,
`SettingsVoiceRouteScreen.tsx` and the `ThreadVoice` route in `Stack.tsx`; the
`listening` mark added in `threadOutboxDelivery.ts`; and the `readAloud*` phone
preferences.

On the server: the `speechSynthesis` capability and
[SpeechSynthesis.ts](../apps/server/src/speech/SpeechSynthesis.ts) behind
`/api/voice/speech` (status, `download`, `remove`, `speak`), with the engine in
[phonon.ts](../apps/server/src/speech/phonon.ts) (the `phonon-tts` package's
WebAssembly build on a worker thread, so a sentence being voiced does not
stall connected clients) and the pinned files and voice list in
[voiceCatalog.json](../apps/server/src/speech/voiceCatalog.json); `storedAs` in
`SpeechModelStore.ts`, which keeps a plainly named file such as `config.json`
under a name of its own;
`phonon-tts` in `scripts/lib/cli-external-packages.ts`, so the packaged server
ships it beside the bundle; `withListeningNote` at the two places a message
reaches a provider (`ProviderTurnStartService.ts`,
`ProviderTurnControlService.ts`, tested in `story/specs/fork-listening.story.ts`); the agents' saved voices,
`readAloudAgentVoices` in the server settings (merged per thread in
`applyServerSettingsPatch`), resolved by `agentVoiceId` in
[voices.ts](../packages/client-runtime/src/read-aloud/voices.ts), which also
groups voices by accent for both clients; and the `spokenRewrite` capability with
[SpokenRewrite.ts](../apps/server/src/speech/SpokenRewrite.ts) and its prompt
in [SpokenRewrite.ts](../apps/server/src/textGeneration/SpokenRewrite.ts). The
rewrite reuses upstream's transcript cleanup operation with its own prompt
rather than adding a text generation operation to every provider. Changing the
speech model is a change to `phonon.ts` and `voiceCatalog.json`; changing the
default voice is `voices.default` in the catalog. ElevenLabs voices are the
catalog's `elevenlabs` list (model, cues, durations, respellings and the
projects each voice is the default for by title), spoken by
[ElevenLabsSpeech.ts](../apps/server/src/speech/ElevenLabsSpeech.ts) with the
key in `cloudSpeechCredentials.elevenlabs`. Recorded voices are
`speechClipVoices` in the server settings, which `recordedVoices` and `stream`
in [LocalSpeechSynthesis.ts](../apps/server/src/speech/LocalSpeechSynthesis.ts)
read and `SpeechSynthesis.ts` lists and speaks; the clients' time per piece is
`timedVoiceRequest` in `environmentSpeechEngine.ts`; cues are kept or removed by
`keepSpeechCues` in `packages/shared/src/speech.ts` and `toSpokenForm`, and
placed by the rewrite prompt's performance rules.

Upstream: none.

### Shared edges on the phone

On the iPhone, things meant to share an edge or a centre line now do, and three
small targets are touched over 44 pt without looking any bigger.

<img src="media/phone-shared-edges.png" width="600" alt="The same thread twice. Before: under a reply the copy, share and branch marks, the Working line and the row icons each start at a different distance from the left, and the approval card is titled file-change. After: all of them start on the reply's own edge, shown by one green line, and the card is titled File change">

The captain's words (3 Dec): "The one thing that the design skill didn't turn up
was visual alignment, which is one thing that I care a lot about", and, of the
ten fixes a review board showed him as before and after pictures, "Yeah i agree
on all design fixes, all of them."

- **One screen edge.** The home's tiles and Workers list, Settings and every
  page under it, a thread's cards and the file preview sit 16 pt from each
  side, which is where iOS puts a bar's buttons. They sat 17.5 pt in (18 for the file preview): a spacing
  step is 3.5 pt in this app, so `px-5` cannot land on 16. The edge is one
  value, `--spacing-screen-edge` in
  [global.css](../apps/mobile/global.css), written `px-screen-edge`.
- **A thread's left edge.** Everything under a reply starts where the reply's
  text starts: the copy, share and branch marks (they sat 9 pt to the right,
  each centred in a wider touch box), the Working line and the icons of the
  rows under it. The copy mark under your own message ends on the bubble's
  edge, and the approval card sits on the feed's 16 pt edge. A mark lines up by
  what is drawn of it, so its row is pulled out by the empty part of its box
  (`messageMarkInset` in
  [ThreadFeed.tsx](../apps/mobile/src/features/threads/ThreadFeed.tsx)).
- **Settings.** A section's label starts on its rows' edge, in every grouped
  list, and so does everything else written outside a card: the notes under a
  list, a page's opening line, and the words at the right end of a label's
  line. They sat 7 pt in from the card, on no edge at all.
- **Bottom bar.** Centred on the screen. Its holder kept the insets (8 pt left,
  12 pt right) of a bar with a compose button beside it, which the fork
  removed.
- **Files list.** A file's name and a folder's name at one depth share a
  column; the room a file's row left for a chevron was 1.5 pt narrower than the
  chevron.
- **Home tile.** The icon and name are centred in the tile by what is drawn.
  The name's line keeps room under its letters for descenders, which pushed the
  pair 2.7 pt up.
- **Touch areas.** The Workers header and an agent's tab are each touched over
  44 pt of height (they were 17 and 35). Nothing drawn moves or grows: the
  header's extra height lies over the gaps around it, and a tab's highlight
  stays 35 pt inside its taller tab. A tab is still narrower than 44 pt once
  six agents share the bar.
- **Approval card.** Its title is the desktop's words for the five kinds of
  request ("File change", "Command"), not the name the request travels under
  ("file-change").

Not covered: sheets, which have no bar buttons to meet; and the
marks under a message on Android, whose glyphs were not measured. Usage was
rebuilt the same day ([Figures that read](#figures-that-read)) and sits on the
same 16 pt edge, which it keeps under a name of its own (`PAGE_EDGE` in
`UsageRouteScreen.tsx`).

What a sync must carry forward, in upstream's files: the `px-screen-edge`
padding on each Settings page, the diagnostics page,
`THREAD_LIST_V2_ROW_CONTENT_CLASS_NAME` and the section header in
[thread-list-v2-items.tsx](../apps/mobile/src/features/threads/thread-list-v2-items.tsx),
and the three cards over the reply box in `ThreadDetailScreen.tsx`; the
paddings and `messageMarkInset` in `ThreadFeed.tsx`, with the row paddings in
`thread-work-log.tsx` and `work-log-layout.tsx`; the label's padding in
[ListSection.tsx](../apps/mobile/src/components/ui/ListSection.tsx), and `px-4`
on every note and label a Settings page writes outside a card, where upstream
writes `px-2` (a note upstream adds later arrives 7 pt off the edge);
`DISCLOSURE_CHEVRON_SIZE` in
[FileTreeBrowser.tsx](../apps/mobile/src/features/files/FileTreeBrowser.tsx);
the preview's padding in `FileMarkdownPreview.tsx`; and `REQUEST_KIND_LABELS`
in [PendingApprovalCard.tsx](../apps/mobile/src/features/threads/PendingApprovalCard.tsx),
whose words are the desktop's `detailLabel` in
`TimelinePendingApprovalRow.tsx`; and the bar's equal insets in
[WorkspaceTabDock.ios.tsx](../apps/mobile/src/features/layout/workspace/WorkspaceTabDock.ios.tsx).
The fork's own files carry the rest: the tile in
`thread-list-v2-agent-tiles.tsx`, `TAB_TOUCH_HEIGHT` in `ThreadAgentTabs.tsx`
and the voice list's padding in `SettingsReadAloudVoiceRouteScreen.tsx`.

Upstream: none.

### Release to TestFlight

```bash
apps/mobile/scripts/release-ios.sh
```

It generates the iOS project, installs pods, archives signed, checks that the
app and both extensions carry the build number and their entitlements, and
uploads for internal TestFlight testing. It reads the same private config as
the phone-apps repository (`~/.config/phone-apps/release.env`: team, App Store
Connect key id, issuer id and key path) and releases only committed source.
`--check` stops after an unsigned archive and needs no account. The header of
the script lists the rest.

The archive is signed, not left for the export to sign as phone-apps does: an
unsigned archive loses the push and app-group entitlements of the app, widgets
and share sheet. Automatic signing of an archive needs one iPhone registered to
the team (plug it into the Mac once and tap Trust), and it signs through the
Apple ID signed into Xcode, because the App Store Connect key could not set up
push and the app group; the key still uploads. It needs CocoaPods
(`brew install cocoapods`). App Store Connect holds the app as "Capytal T3
Fork", with an internal tester group that receives every build. A build expires
in TestFlight after 90 days; the script prints a date to ship a fresh one by.

Each build also keeps Metro's source map, gzipped, beside the archive
(`main.jsbundle.map.gz`, named in `release.json`). A JavaScript stack from that
build maps back to source with it through `metro-symbolicate`, without
reinstalling the commit's exact packages; the script's header shows how.

### Phone errors reach your server

The phone saves every JavaScript error, fatal or not, to its own storage before
React Native can abort the app: its type, its call frames, build, time and the
screen it was on, and its message and its causes' messages with what can name a
person, a machine or a place cut out: quoted text, capitalized words inside a
sentence, folders, addresses and long numbers. Lowercase free text in a message
stays, so a message can still quote part of a draft; its frames keep file names
without folders. It sends each error only
to the environment whose screen raised it, since another paired server may be
someone else's; an error from a screen of no one environment (Home, Settings,
launch) goes only to a phone's sole paired environment and is dropped on a phone
with more. That server appends one JSON line per error to
`<base dir>/userdata/logs/mobile-errors.ndjson` (`~/.t3-fork/userdata/...` for the
fork desktop). The server stops adding lines at 20 MB. Nothing goes to an outside
service, so this does not follow **Send crash reports**.

Upstream's crash reporting (Expo Observe) only sends to its relay, which the fork
leaves off, and its saved events cannot be read from JavaScript, so this sits in
front of it rather than reusing it. Native crashes, which kill the app before
JavaScript runs, still reach only App Store Connect's TestFlight crash feedback.
In a release build an unhandled promise rejection is saved too, as non-fatal.

### Phone notifications

T3 Fork gets notifications without T3 Connect. Each paired computer sends them
straight to Apple, signed with an APNs key from your own Apple developer team,
and Apple delivers them to the phone wherever it is.

What reaches the phone:

- **Alert my phone**, a switch on each pinned agent (the thread's menu on the
  desktop; on the phone, the seat's and home tile's long press and the
  thread's options menu). A marked thread keeps its switch once unpinned, so
  it can still be turned off.
  A marked thread pushes the final reply of each run when it ends, as plain
  text with code blocks left out (a banner shows no Markdown), "The run
  failed." when one fails, and a push when it waits for an approval or an
  answer. Narration between tool calls and T3's own new-session note push
  nothing. The marks are `phoneAlertThreadIds` in that computer's server
  settings, so every client shows the same switch, and each switch changes
  only its own thread there (`phonePush.setThreadAlert`), so two clients
  never undo each other's toggles. A client without permission to change
  those settings does not show it.
- **Phone alerts for every thread** (desktop Settings, Notifications; off by
  default; like the key and phone rows, always this computer's server) adds
  upstream's alerts for every top-level thread: it needs an
  approval or an answer, it finished, or it failed. Crew, subagents and side
  chats stay quiet, as in [Quiet workers, quiet wakes](#quiet-workers-quiet-wakes).
- `notify_phone`, an MCP tool an agent calls for a briefing, reminder or nudge:
  a title, a body and the thread a tap opens, its own by default. It is
  `PhonePushService.notify`, so scheduled tasks reach it too. Outside MCP
  clients do not see it.

A tap opens the thread. While that thread is on screen, its push shows no
banner. That check is upstream's, fixed here for thread ids with `:` (such as
`mcp:` threads): navigation leaves `:` unescaped in the path while the push's
link escapes it (`threadDeepLinkOnScreen` in
`apps/mobile/src/features/agent-awareness/notificationPayload.ts`).

To set it up:

1. In the Apple Developer site, Certificates, IDs & Profiles, Keys, add a key
   with Apple Push Notifications service (APNs). Configure it for the
   Production environment, topic-specific, limited to
   `capytal.phoneapps.t3fork`. Download the `.p8` file (Apple offers it once)
   and keep it somewhere safe.
2. In the desktop's Settings, Notifications, **Phone push key**, choose
   **Set key…** and give the file's path, its Key ID (filled from the
   `AuthKey_<id>.p8` name) and your Team ID. The server reads the file and keeps
   the key in its secret store; the key never crosses the wire. **Remove**
   deletes it.
3. On the phone, Settings, Notifications, turn on **Phone alerts**. The phone
   hands its push token to every computer it is connected to, again on each
   reconnect and when Apple changes the token, and lists each computer's
   state.

The desktop lists the phones it sends to, with **Send test**. **Remove** drops a
phone you no longer use; a phone you still use comes back at its next
connection unless its **Phone alerts** switch is off. Turning that switch off,
or removing the computer from the phone, takes the phone off that computer.
A phone belongs to the connection that registered it: a read-only connection
cannot remove it or take its alerts, and revoking that connection stops its
pushes and drops it from the list.
Registration needs a direct or tailnet connection; delivery works anywhere. A
computer that is asleep or off sends nothing. Android is not supported (the
fork has no Firebase project).

Each upstream sync carries: the server sender in `apps/server/src/phonePush/`
(HTTP/2 to Apple, a provider token cached for 50 minutes, a device dropped when
Apple calls its token gone), the `phonePush.*` RPCs in
`packages/contracts/src/phonePush.ts`, `notify_phone` in
`apps/server/src/mcp/toolkits/phone/`, and the phone's own branch in
`apps/mobile/src/features/agent-awareness/environmentPushRegistration.ts` and
`apps/mobile/src/features/settings/PhoneAlertsSettingsScreen.tsx`. That branch
runs only in a build without T3 Connect, so upstream's relay path in
`remoteRegistration.ts` is untouched and works again if a `.env` is added.
`T3CODE_APNS_ORIGIN` points the sender at a stand-in for tests.

Upstream: none. It pushes only through its T3 Connect relay. The on-screen
check fix would suit upstream as is.

### Phone screen check

Phone changes break layout where nobody looks: a button slides under another, a
sheet cuts off its last row, a pill floats away from the box it belongs to. So
the phone has its own check. It pictures a fixed list of screens on the iPhone
17 simulator for two commits, against the same made-up server, outlines the
pixels that changed, and looks for three kinds of layout fault in every picture.

A phone worker runs it after its change, on the simulator T3's `device_open`
gives it (its `agentDevice.command` and `targetArgs`):

```bash
vp run mobile:screens run --before main --out <folder> \
  --agent-device "$agent_device_command" -- "${agent_device_target_args[@]}"
```

The after side is the checkout as it is, uncommitted edits included;
`--after <commit>` pictures a commit instead. `--only
workers/four-two-line,context/near-full` and `--themes light` narrow a run, and
`vp run mobile:screens list` prints every screen and state with what it guards.
The run takes the simulator lock (`~/.local/state/simulator.lock`) itself, so
phone checks take turns on the one simulator, and waits up to 20 minutes for it;
`--lock none` skips that when the caller holds it.
A full run takes about 9 minutes: per side, a 40-second seed, a bundle build
and 18 states in light and dark. It exits non-zero when a picture could not be
taken.

**The made-up phone.** Each side starts from a fresh throwaway server under
`.t3/screens` (`--home`), never `~/.t3`, listening on 127.0.0.1 only. It wipes
that folder only when it is empty or holds the tool's `.t3-screens-home` mark,
and refuses any other. `vp run mobile:screens seed` starts one alone, to look around by hand. It holds:

- Firstmate and Bosun, pinned, on a stand-in Claude CLI with three accounts
  whose weekly, Fable and 5-hour limits show under Usage, beside Codex and Grok
  limits from a stand-in limits hub, which banks Codex two resets, and
  Antigravity's Gemini and Claude/GPT allowances from a stand-in `agy`.
- Firstmate's long thread at 320K tokens: 80% of the 400K window the stand-in
  Claude reports, short of its 367K compact point, as Claude Code reports a
  1M model's window today. Its 4 workers have two-line titles in every status.
- Bosun's 12 workers in every status (held, approval, question, failed, done,
  labelled, woken, idle), a new session started while a turn runs, so the
  session note sits under "Working for", and one message queued behind it.
- FirstMate's model routing table: seven rules with one or two models each, a
  note, a rule that needs a yes, and reasons in the user's words.

Everything in it is made up; workers answer through the Replay provider. Limits
reset a fixed time after they are read, so Usage reads the same in every run.
At the start of each side the app's saved connections are wiped (its data and
the simulator's keychain, which is the only reset the keychain has). Before
launch the run writes into the app's own data: the showcase-scene file
(`Library/Caches/T3ShowcaseScene`), which shows the mic on a simulator with no
dictation, and the dev client's preferences that keep its menu and floating
Tools button off the screen.

**Two commits, one dev client when they can share it.** The run copies each
side's app files (`apps/mobile` and `packages`) into the checkout, runs
`mobile:install` on them and starts Metro. When the sides share native code, as
a JavaScript-only change does, that install does nothing and both load into the
same dev client. When a side's native code differs from the installed client,
that side gets a client built from its own native code, from the cache in
seconds or a build of several minutes, and `review.html` says so: old
JavaScript on a newer client draws "Unimplemented component" where a removed
native view was. When the run ends the checkout's own client goes back. The run
backs up every file it replaces under `.t3/screens-swap/` first and puts the
checkout back when the run ends, fails or is stopped, and the next run undoes
one that was killed. The server always runs the checkout's own code, and
`node_modules` stays the checkout's, so a side with its own `package.json` is
named in `review.html`. A side that does not start leaves a picture of its
screen in `logs/`.

Some changes do not count, and show as dashed boxes: text that differs only in
a time ("Working for 1m 12s"), anything that moved between two pictures of one
side taken a second apart, such as a spinner, and the status bar. Nor does an
element that landed one pixel away, as a system menu does from run to run, or a
speck of under 10 pixels, as a glass button's rim renders. Two runs of the same
code show no change.

**Layout checks.** For every picture, and in `mobile:audit capture`, the
screen's accessibility tree is checked for:

- `overlap`: two controls drawn over each other by more than 4 points, not
  counting a list row that scrolls under a fixed bar, a row over its own swipe
  actions, or anything under a modal's backdrop. A disabled control, such as
  Send in an empty box, counts where it shows past the control it overlaps; the
  tree does not say whether one wholly behind another is drawn at all.
- `cut-off`: something cut by its sheet, by a scroll area that cannot scroll,
  or by the screen edge. UIKit's own views, such as a sheet's grabber, are left
  out.
- `placeholder`: raw `{name}` text, a translation that lost its value.

**Output.** The run writes into `--out`; firstmate reads these by name and
column:

| File          | Contents                                                                                                                                                                          |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `review.html` | One section per screen, state and theme: before and after side by side, changed pixels outlined in red, layout findings in amber, new ones in bold red.                           |
| `changes.tsv` | `screen`, `state`, `theme`, `changed_pixels`, `before_png`, `after_png`. Paths are relative to the folder; `changed_pixels` is -1 when a side could not be pictured.              |
| `audit.json`  | The after side's layout findings, each with `screen`, `state`, `theme`, `kind`, `rect` (points), `label`, `detail` and `new_vs_main` (true when the before side did not have it). |
| `marks.tsv`   | Empty but for its header, `screen`, `state`, `theme`, `verdict`, `note`. The worker adds a row for each changed picture, verdict `meant` or `fixed`.                              |

Beside them: `shots/` (the pictures), `raw/` (the second pictures and
accessibility trees) and `logs/` (Metro and the dev client installs).

To add a screen, add a state to `scripts/mobile-screens/screens.ts`: a `go`
from Firstmate's thread and a `leave` back to it. Data it needs goes in
`fixture.ts` and `seed.ts` beside it.

### Pairing the phone

1. On the iPhone, open TestFlight and install T3 Fork.
2. On the Mac, in the fork desktop: Settings → Sharing & access → Authorized
   clients → Create link. It shows a QR code.
3. In T3 Fork, tap Add environment, then Scan QR code, and point it at the code.
   Or type the desktop's address and the link's code by hand.

The App Store app can stay installed and paired; each app is its own row under
Authorized clients.

Upstream: none.

## 6 and 12 months

The Usage page reaches back 6 and 12 months, not just 90 days, and draws every
period as stacked bars, so a long range stays readable.

![The Usage page's 12 months view: a year of daily cost as stacked bars, split by Claude Code, Grok Build, Codex and Pi](media/usage-12-months.png)

The Usage page has 6 months and 12 months periods on every client: on web and
desktop also as `Cmd+Shift+5` and `Cmd+Shift+6`, and on the phone as **6m** and
**12m** in the period switch. Every period draws one stacked bar per day or hour,
because upstream's overlapping lines turn into a smear over long ranges. The
chart's title names the period, such as "Daily cost over 6 months" or
"Processed tokens, last 24 hours". Both clients read the periods and the title
from `packages/client-runtime/src/usagePeriods.ts`. The server keeps parsed usage for 367 days, so usage stays
after Claude Code deletes old transcripts. History older than what is on disk or
in the saved usage today cannot be recovered; twelve months builds up from when
this build first scans.

How long the history is kept is upstream's server setting
`usageHistoryRetentionDays` (https://github.com/pingdotgg/t3code/pull/28111),
a number of days or `"unlimited"`, set in `settings.json`. The fork's part is
its default: 367 days instead of upstream's 92, in `ServerSettings` in
`packages/contracts/src/settings.ts`. Upstream's views still stop at 90 days and
draw lines; the 6- and 12-month views and the bars stay the fork's.

Upstream's fixes to its line chart are carried into the bar chart by hand on
syncs, since `UsageProviderChart.tsx` is the fork's own: ticks stay on whole
tokens or whole cents (`niceScale`'s `minStep` in
`packages/client-runtime/src/usageChart.ts`, the scale both clients' charts
share), and an hour that a spring-forward day repeats is dated on web and
desktop (`breakdownHourLabel` in `usageBreakdown.ts`).

Upstream's "N malformed or inconsistent usage record(s) were skipped" sentence
is not shown on the Usage page, web or mobile; the server still counts the
skipped records (`usageSourceMessages` in `packages/shared/src/usageFormatCopy.ts`).
Upstream's translated singular and plural wording for it (#42974) stays out
too, so its catalog entry is dropped on syncs.

On desktop and wide web windows, the Usage window's bottom edge drags its height
(from 384 px up to the window's room), and the height is kept with the page's
other choices. The handle is the fork's, an optional prop on upstream's `AppRouteModal`.

Upstream: partly ([#28111](https://github.com/pingdotgg/t3code/pull/28111)): it
keeps usage history as long as you set, but its views stop at 90 days and draw
lines.

## Mute a provider

Click a provider on the Usage page to leave it out of every figure; its row
stays, greyed, showing what it would have added.

![The Usage page's Cost tab over 30 days with Codex muted: its row in the Cost by provider box is greyed and shows Excluded, while the headline, the chart and the model table under it count Claude Code alone](media/usage-provider-filter.png)

The Usage screenshots in this and the next two sections predate the model
table's removal, the mirror chart and the Direct label; the text describes what
ships now.

On the Usage page, click a provider's icon or name in the provider box to mute
it; click again to bring it back. On the phone, tap its row in the open provider
card. The row looks like plain text until you hover
it. Muting grays the row, shows **Excluded** in place of its share and leaves it
in the list, showing what that provider would have added. Everything else drops
it: the headline, the other rows' shares, the chart and the other boxes. Rows
follow upstream's order by the selected metric (cost or tokens); a muted row
ranks by what it would have added, so muting it does not move it.

This is a second control on upstream's own filter, the provider menu in the
Usage header, and they share one saved setting. Keep that setting
(`hiddenProviders`) as the single source when syncing, and keep what the fork
adds: `excludedProviders` in `mergeSelectedUsage`
(`packages/client-runtime/src/state/usage.ts`, which web and mobile share), the
row extras in `apps/web/src/components/usage/UsagePage.tsx` and the row switch
in `UsageBreakdownBox.tsx`. Upstream's filter also hides a provider's Limits
cards, so a row muted here hides them too. On the phone the header's filter
menu lists the providers that have usage in the window under the environments
while Cost or Tokens shows (the fork's; upstream's phone has no provider
menu), and its button is filled while any is muted. The phone does not save a
mute: it lasts while the app is open and leaves the Limits view alone.

Upstream: partly: the provider menu in its Usage header filters the same way;
clicking a row is the fork's.

## Figures that read

On the Usage page the figures you compare sit in columns and fade by size, so
the big ones stand out, and upstream's Totals row is gone.

![The Usage page's Tokens tab over 7 days: the daily chart on the left; on the right the 1.97B headline with its sessions, the Tokens by provider box with Claude Code and Codex, their figures and shares in columns, and three other boxes folded to their colour bars; the model table sits under the chart](media/usage-figures.png)

The captain reads the Usage page for where the tokens went, so the Tokens and
Cost tabs on web and desktop put the figures he compares where the eye can
compare them:

- **No Totals row.** Upstream's row of five totals repeats the type bar. The
  Cost tab shows no cache savings figure, and **Cost by speed** is a
  breakdown box after direction (see
  [Breakdown boxes and the chart split](#breakdown-boxes-and-the-chart-split)).
- **The other figure rides along.** Under the headline the Tokens tab shows the
  sessions, and the Cost tab the sessions and the token total, with **API
  estimate** beside the cost total. Beside the token total sits its cache-read
  share ("91% cache reads", web and mobile): most processed tokens are the same
  context re-read each turn, so the total reads far above billed usage.
- **Figures fade by size.** The largest figure in a group is at full strength,
  the smallest at 70%, and the rest are placed between by order of magnitude,
  so billions stand apart from millions. On a breakdown box's rows a figure in
  the top fifth of that scale is bold; in the captain's words, "if it's in a
  league of its own, then it should be separated from the others". The scale
  never spans less than one order of magnitude, so three providers of similar
  size all stay bold rather than being stretched apart.
- **Figures sit in columns.** A breakdown box sets each row's figure and share
  in columns, so every figure, percent sign and colour square is directly above
  its like.
- **No model table.** Upstream's Model / Day table under the chart is gone; the
  boxes carry the breakdown.
- **The chart sits beside the boxes.** The chart takes the left two thirds at a
  fixed height taller than upstream's, with the headline and the breakdown
  boxes on the right. Its value labels sit on the right of the bars; upstream
  puts them on the left.
- **Whole dollars from $100.** The page's standing dollar figures drop cents
  from $100 up (`formatUsdShort`). The chart's tooltip keeps cents.

The phone follows the same rules: no Totals, Cost or By model sections, the
headline with its second line, and box rows whose figures fade and sit in
columns. A phone or narrow screen puts the headline, chart and boxes in one
column; a screen 600 points or wider puts the chart on the left, with the
period switch over the chart and the view switch over the boxes.

The phone's page is its own set of components, made for a phone and modelled
on the desktop page rather than adapted from upstream's phone sections: the
desktop's raised-segment switches for the view and the period, its chart
(gridlines, the scale on the right, at most five dates, mirror charts,
annotations), its headline, and its open card. What differs is what a finger
and a phone screen need: the desktop's folded colour bars become tabs over the
one card, the switches are touch areas 44 points tall while the card's rows are
squashed so the page fits one screen; touching or dragging across the chart shows a day's figures
where the desktop shows them on hover, and tapping the chart again clears
them; and the page's edges sit 16 points in, in line with the header's buttons.
The desktop's two header menus are the two parts of the phone's one filter
menu: environments, then providers. The phone does not have the desktop's model
prices dialog, keyboard shortcuts or saved choices: its view, period, open box
and muted providers last while the app is open.

For syncs, the fork's parts are: the headline's second line, the grid that
puts the chart beside the boxes, and the missing Totals section in
`apps/web/src/components/usage/UsagePage.tsx`; the box rows in
`UsageBreakdownBox.tsx`; the legend in `UsageShareBar.tsx` and the segment
order in `usageBreakdown.ts`; the value labels after the plot in
`UsageProviderChart.tsx`; the scale in
`packages/client-runtime/src/usageEmphasis.ts`; and
`formatUsdShort` and `formatCacheReadShare` in `packages/shared/src/usageFormat.ts`.
The phone's page is all the fork's, in `apps/mobile/src/features/usage/`:
`UsageRouteScreen.tsx` (the page), `UsageSwitch.tsx`, `UsageHeadline.tsx`,
`UsageOverview.tsx`, `UsageChart.tsx`, `UsageChartAnnotations.tsx`,
`UsageBreakdownTabs.tsx`, `UsageBreakdownCard.tsx` and `UsageShareBar.tsx`,
with their sizes and colours in `usageChartLayout.ts`, `usageBreakdownRows.ts`,
`usageMotion.ts` and `usageInk.ts`.

Its Limits view, and the Limits view on web and desktop, draw every provider
the same way: one card listing each account as a row of two lines, figures over
thin bars (`ProviderLimitsCard` in each app).
The lead limit, the weekly or a provider's first limit when it has none (Grok
Build's), takes the row's spare width, with its figure at the right and its
reset after the account's name; a provider's only account shows the reset
alone. Every other limit, such as Fable's share of the weekly, the 5-hour
session or Codex's monthly credit limit, is a side column as wide as the wider
of its heading and "100%", with its figure and bar muted and centred. Each side
column holds a hidden copy of its heading and "100%" (`SideWidth`), which keeps
the heading line and every row in line at any text size without measuring.
Bars are one colour with the even-pace tick across them (`ThinBar`); the card
has no pace words, refill notes or low-quota colours, and screen readers still
say the lead limit's pace. A ticket and a count before a figure (`ResetBadge`)
are the account's banked resets that refill that limit (which ones do is under
[Each limit row counts only the resets that refill it](#each-limit-row-counts-only-the-resets-that-refill-it)).
A side column keeps room for its widest badge only when some account in it has
one, through a hidden copy of that badge (`ResetRoom`), so a card without resets
is as narrow as before. Antigravity meters Gemini apart from Claude and GPT
models and names its limits "Gemini Models · Weekly", so its card lists each
allowance as rows of their own under the columns they share by name, the
allowance named in blue after the account (`limitAccountCard`). On the phone any limit
opens its account, which keeps that limit's reset time, the reset credits and,
for Grok Build, which models an allowance covers; on web and desktop it opens a
popover with the same and **Use reset**. Both say how long ago the account's
limits were read. Where there is room for two 384 pt columns, the cards flow
down columns, each packed under the one above so a short card leaves no gap
beside a tall one: CSS columns on web, `packLimitsColumns` over measured card
heights on a tablet. Upstream instead draws one pooled bar per limit
window with a segment per account.

<img src="media/phone-limits.png" width="300" alt="The phone's Limits page with made-up data: the Codex card with Weekly and 5h headings and two account rows, each with resets in after the name, a bold weekly figure over a long thin bar and a muted 5h figure over a short one; the Claude card with Weekly, Fable and 5h columns over three account rows; the Grok card's lone row showing only resets in 6d 17h and 100%"> <img src="media/phone-limits-dark.png" width="300" alt="The same page in dark mode">

<img src="media/desktop-limits.png" width="500" alt="The desktop Usage page on Limits with made-up data: Claude, Codex and two Antigravity cards (Gemini Models; Claude and GPT models) two across, each with a Weekly heading and side columns such as Fable and 5h; tickets with counts sit before the figures of the limits with banked resets"> <img src="media/desktop-limits-dark.png" width="500" alt="The same page in dark mode">

For syncs, that is the row table `limitAccountCard` in
`packages/shared/src/usageLimits.ts`, the headings `limitColumnLabel`, row
names `limitRowLabels` and spoken readings `limitCellSpokenLabel` in
`usageLimitsCopy.ts`, and in each app's
`UsageLimitsPooled.tsx` the cards, `AccountLimitRow`, `ThinBar`, `SideWidth`,
`ResetBadge` and `ResetRoom`. Web keeps upstream's `SegmentPopover` for a
limit's details. The fork deleted upstream's `PoolWindowCard`, `AccountChip`,
`PaceGap` and `AccountSegment` on the phone, `refillLabel` in
`UsageLimitsSection.tsx`, and the pooled bars on web (`PoolSection`,
`PoolWindowCard`, `PoolBar`, `PoolSegment`, `SegmentTriggers`,
`RedeemableSegment` and `LegendRow`), so upstream changes to them have nothing
to land on.
Codex and Grok are drawn in the theme's own text colour, as the desktop draws
them (`useProviderColors` in `usageProviders.ts`); upstream's fixed greys
in `providerColors.ts` now only colour the home-screen widget, which has no
theme to read.

Upstream: none.

## Breakdown boxes and the chart split

Beside the Usage chart sit five boxes, by provider, kind of work, device,
process and direction, and in the cost view a sixth, Cost by speed; the open
one is how the chart splits its bars, and a box's parent rows open into their
parts.

The captain reads the chart for where usage went, so the boxes beside it
(`BREAKDOWN_ORDER` in `packages/client-runtime/src/usageBreakdowns.ts`) are
also the chart's legend, on web, desktop and the phone.
Cost by speed shows only in the cost view and only when some usage ran faster
than standard (`shownBreakdowns`), since usage prices each speed but does not
count its tokens; its card carries the speed premium underneath. A view that
does not show the open box splits the chart by provider.
One box is open as a card and the others fold down to their colour bar;
clicking a folded bar opens that box and splits the chart its way. A card lists
its rows largest first, and the chart stacks the band largest over the window
on top, one order for every bar (`stackOrder`). A parent row (Phone, Computer,
a kind of work, Input) opens into its children (Orchestrated and Direct, a
group's projects and folders, the input token types), and only an opened
parent's band splits in the chart (`chartBands`). Each box owns its colours: a
parent one hue, its children neighbouring hues. The page remembers the open box
and opened rows (`usagePagePreferences.ts`).

Some boxes draw a mirror chart, one side rising from a centre line and the
other hanging below it (`lowerBandKeys` in `usageBreakdowns.ts`): device and kind of
work when they have exactly two rows, the larger above; process with Direct
above and Journal, Routines and Incidents below; direction with Input above and Output
below. Each mirrors only when both sides have usage; the other boxes stack.

A kind of work opens into its projects and folders. Members it hides
(`hiddenMembers`), or all but the ones it lists when **Only shown** is on in
Settings (`shownMembers`), get no row but still count to the group's total,
and show as an unlabelled grey end of its bar when it opens (`foldMembers` and
`openedBarBands` in `usageBreakdowns.ts`).

The phone has the same boxes under its chart, built by the same functions in
`usageBreakdowns.ts`, as a strip of tabs over one card rather than folded bars,
so the page fits one screen: tap a tab to show that breakdown and split the
chart its way, tap a parent row to open its children. Its rows are squashed
under 44 points so the provider breakdown fits with the chart. The phone draws the same mirror charts, from the same scale and stacking order
(`packages/client-runtime/src/usageChart.ts`). Its open box and opened rows are
not saved. Both clients take the colours from one palette in
`packages/client-runtime/src/usageSplitPalette.ts`; the box builders take a
paint function, and web draws the colours as oklch (`usageSplitCss.ts`) and
mobile as the same colours in hex, mixed from the theme's own text and
background colours (`usageInk.ts`).

The splits come from the server: each bucket carries `devices`, `work` and
`workMembers` amounts, and `usageSplitBands` and `usageMemberBands` in
`packages/shared/src/usageMerge.ts` merge them across servers, so web and
mobile read one model. For syncs, the fork's parts are web's
`UsageBreakdownBox.tsx` and the phone's `UsageBreakdownCard.tsx` and
`UsageBreakdownTabs.tsx`, `usageBreakdowns.ts`, the split modes in
`UsageProviderChart.tsx` and the phone's `UsageChart.tsx`, the bucket splits in
`apps/server/src/usage/usageAggregation.ts`, and the merge functions above.
Upstream's provider rows and type bar become the provider and direction boxes,
and on the phone also its Totals, Cost and By model sections; keep upstream's
own figures in them.

The process box splits usage into Journal (reason `journal`), Routines (`upkeep`
a claim or launch declared, basis `claim`), Incidents (reason `incident`:
FirstMate's handling of production alerts, and fixes it patched on its own; a
fix the captain approved or actioned stays Direct) and Direct, in amber:
everything else, FirstMate's own wakes included (`usageProcessOf` in
`packages/contracts/src/usage.ts`, each bucket's `processes`). Incidents is a
process only: its usage counts to the computer like any other agent work.

![The Usage page's Tokens tab with the Tokens by process box open, made-up data: the chart stacks each day's Journal, Routines and Other, the label and grey colour Direct had before, with the model table under the chart](media/usage-process-split.png)

Upstream: none; its chart splits by provider only.

## Accounts in your order

Every usage view lists a provider's accounts in the order Settings › Providers
lists them, so an account never jumps around as its reset times change.

Wherever usage lists a provider's accounts (the Usage page's Limits columns,
the sidebar readout, the composer's `/usage-limits` panel, and the mobile app's
Limits view and widget), they go in the order Settings › Providers lists the
provider instances: the default instance first, then the others as saved.
Accounts no listed instance reports, such as hub-only accounts, go after, by
name. Upstream's `collectLimitPools` (#10690) orders accounts by the soonest
reset of their first window kind, so the account with a live five-hour session
jumps to the left; the fork keeps accounts where the providers tab puts them.
Both keep one order for every window row, so columns stay aligned. The rule is
`sortByProvidersTab` and `LimitAccount.providerOrder` in
`packages/shared/src/usageLimits.ts`; syncs must carry it.
`collectProviderUsageLimits` takes upstream's `model` (which hub accounts serve
the thread's model) before the fork's `providerInstances`. Callers that list
accounts pass both. The thread details card reads one account, so it passes only
the model.

Upstream: none.

## Limits in the sidebar

The sidebar shows today's tokens and one small bar per account with what is left
of its week and a pace mark, so you see your usage without opening the Usage page.

The captain wants usage visible without opening the Usage page, so the web and
desktop sidebar shows a small readout between the thread list and the bottom
icons: one line per account the Limits view shows, with its provider's icon, a
thin bar in the account's accent colour and the percent left in that account's
own weekly window, or its first window when it has no weekly one. A provider
with several accounts (Claude and Claude2) gets one line each, because each
account resets on its own clock. A provider's lines follow the providers tab
(see [Accounts in your order](#accounts-in-your-order)). Model windows such as Weekly · Fable stay on
the page. Each bar carries the Usage page's pace mark: a small line, in a gap
cut from the bar, where the bar would end if usage kept pace with the time
elapsed in that account's window. The tooltip names each account (its display
name, else the provider) with its figure, how much of the window is left and
its reset time, and says what the line means; a click opens the Usage page on Limits. The
bars read the same provider statuses as the Limits view and fetch nothing. Above
them a Today line shows the tokens the Usage page counts for the local calendar
day, reread every five minutes without its price refresh, and hidden while the
page would ask for permission instead of showing a number. The readout shows
nothing until either arrives, and leaves out providers muted on the page. The
phone web sidebar shows it too; the mobile app does not.

Upstream code it touches, for syncs: `useLimitPresentations` is the Limits
view's environment and muted-provider filter, moved out of
`UsageLimitsSection` in `apps/web/src/components/usage/UsageLimits.tsx`, and
`saveUsagePagePreferences` now writes through `writeLocalStorageValue` so the
sidebar hears a mute in the same tab (`usagePagePreferences.ts`). The mount is
one line in `SidebarChromeFooter`. Code:
`apps/web/src/components/sidebar/SidebarUsageMini.tsx`, and `useTodayUsageTokens`
in `apps/web/src/state/usage.ts`.

Upstream: none. Open PR [#31597](https://github.com/pingdotgg/t3code/pull/31597)
(by an outside contributor, not merged) adds a different, opt-in usage popover
to the sidebar.

## Quota counts up

Settings › Threads › Usage limits › Show quota as used instead of left turns
every quota reading around: bars fill as quota is used, figures read "38%
used", and the pace line marks how much of the window has passed, so bar and
line still compare in one direction. It is off by default, which keeps
upstream's countdown.

The captain wanted to watch quota fill up rather than drain. It covers the web
and desktop sidebar bars, the Usage page cards and their popovers, the
composer's `/usage-limits` card, the thread details rows, and the phone's
Usage cards, account screen and `/usage-limits` card, with their tooltips and
spoken labels. Warning colours still follow what is left, so a nearly spent
limit stays red either way, and a pooled reset reads "−12%" instead of "+12%".
While it is on, those displays also say "quota" where they said "limit": the
Usage page's Limits tab reads Quotas, the cards' headings read "Usage quotas",
and their notices ("No quotas reported.") follow. Settings and messages about
hitting a limit keep the word. The home-screen widgets still count down.

The setting is the server setting `usageLimitsShowUsed`, one of upstream's
shared keys (`sharedSettings.ts`), so switching it on either client writes it to
every connected environment's `settings.json`, and a client counts up when any
connected environment has it on.
Carry forward: `usageLimitsShowUsed` in `ServerSettings` and
`ServerSettingsPatch` (`packages/contracts/src/settings.ts`) and in
`SHARED_SERVER_SETTING_KEYS`; `limitsShowUsed` and the null-tolerant overload of
upstream's `usageLimitDisplayPercent` in `packages/shared/src/usageLimits.ts`; `limitsShowUsedAtom` in
`createEnvironmentPresentationAtoms` with `useLimitsShowUsed` in each app's
`state/presentation.ts`; the `showUsed` option of `limitCellSpokenLabel` and
the `showUsed` argument of `limitsNotice` and `collectLimitNotices`
(`usageLimitsCopy.ts`); `metricOptionLabel` in the web's `usageShortcuts.ts`; the
switch rows in `SettingsPanels.tsx` (with its search entry and reset lists) and
in the phone's `ThreadSettingsSections.tsx`.

Upstream: since its nightly 20261210 (#49835) a per-device "Show usage consumed"
switch (Settings › Display on the web, Appearance on the phone) fills the bars and
figures the same way, as a client setting with the same key. The fork keeps its one
shared server setting and its own switch rows, and leaves out upstream's client key
(`ClientSettingsSchema`, the phone's `Preferences` and `usageLimitsShowUsedAtom`)
and both of its switch rows; upstream's display code reads `useLimitsShowUsed`
instead. Upstream's `usageLimitDisplayPercent` replaced the fork's own copy of it.
This holds for `apps/mobile` only: `apps/mobile-nitro`, which the fork does not
ship, keeps upstream's per-device key and its Appearance switch, and the shared
setting has no effect there.

## Archived usage

Usage includes copies of history from machines and accounts that no longer run
T3. The server setting `usageArchiveDirs` lists the archive folders. It
defaults to `["~/.t3-usage-archive"]` and can be changed in
`~/.t3-fork/userdata/settings.json`. Code: `apps/server/src/usage/usageArchive.ts`.

- Each folder directly under an archive folder is one host, and its name is
  the host label. Inside it, the copy keeps the original machine's layout, such
  as `<host>/home/.claude/projects`.
- These are read: Claude `projects/`, Codex `sessions/` and `archived_sessions/`
  (the live Codex reader reads both too, a candidate upstream change), Grok
  `.grok/sessions/`, and a T3 server's saved usage
  (the newest `usage-scan-cache*.json` in a folder, version 3 on).
  Saved usage still has usage whose transcripts were deleted. Version 3 caches
  are priced at standard speed. OpenCode, Pi and Antigravity copies are not
  read.
- Archive folders are copies the server owner placed there, so upstream's
  per-agent usage access does not gate them: they are read without asking.
- Archived usage is parsed and deduplicated like live history. Live
  directories are read first, so usage that is both live and archived counts
  once and stays credited to the live source.
- Archived folders join the live ones (`addArchivedDirs` in `UsageService.ts`)
  before upstream decides whether a provisional read can answer from saved
  usage, so an archived folder must be covered by a complete scan too.
- A remote that still runs T3 and is connected would be counted again next to
  its archive copy. Archive a host after T3 is removed from it.

Upstream: none.

## Phone vs computer split

The Usage page splits tokens and cost by where the work started: on your phone
or your computer, typed by you or started by an agent for you.

The captain wants to see the prompts he sent from his phone and the work they
started, so the Usage page on every client has a **Tokens by device** box
(Cost by device), and the Usage chart can split the same way:
the period's usage split between phone and computer, direct or orchestrated.
Usage with no phone evidence counts to the computer; in the captain's words,
"the computer is sort of its true back end … ever since we have T3 code
we're starting to add phone label to what would otherwise be computer". It is built from what T3 records (see
[Which device sent it](#which-device-sent-it))
and what agents claim.

- A prompt is a user-role message. A run belongs to its `userMessageId`,
  until a message typed on a phone or computer steers it: from then on the
  turn counts to that device.
- Stamped messages go by `origin`: `mcp` or `bot` is Agent; `mobile` or
  `tablet` devices, and the native app, are Phone; `desktop` is Computer;
  anything else is Unknown. Unstamped messages: `creationSource` `mobile` is
  Phone (labelled as from the phone app, before stamps); `createdBy` `agent`
  or `creationSource` `mcp`/`provider` is Agent; everything else (older web
  messages, server-made messages) is Unknown.
- An agent prompt (Agent or crew) follows its recorded cause (see
  [Work records its cause](#work-records-its-cause)):
  its own `causedBy`, else its thread's. If the chain reaches a Phone or
  Computer prompt within 8 hops, the prompt and its run count there, keeping
  the root's basis and adding `via` (`agent` or `crew`) for who sent it. A
  chain that ends at an uncaused prompt whose run is claimed (below) counts to
  the claim's device, so work a claimed turn caused inherits it. Any other root
  (an agent acting on its own, a server or unstamped prompt), a missing message
  or a cycle leaves the prompt where it was.
- Work is born labelled, and a typed message re-roots it. Every thread that is
  not a pinned coordinator is one piece of work with an origin over time
  (`workTimeline` in `apps/server/src/usage/UsageOrigins.ts`): its birth (the
  `usageOrigin` T3 bound at launch, else the device its `causedBy` reaches),
  then each message that moves it, in order: a prompt typed on it, a message
  carrying a bound `usageOrigin` (an agent sent it from a typed turn, or a
  script passed on a note typed outside T3, below), an
  older agent message whose own `causedBy` is a typed prompt, and a reply typed
  on its crew box (a coordinator message with `crewNote.kind` `reply`). The
  first run of a scheduled task in a thread of its own is that thread's birth.
  A work thread's turn counts by its own prompt when that moves the work (or a
  scheduled run's bound origin), else a run claim on it, else the work's
  origin when it started, else the recorded-cause rule above; a move that
  lands mid-turn splits the turn there. A coordinator's turn keeps the rules
  above. The captain's snooze and un-snooze notes are clicks
  (`crewNote.kind` `action`): one never counts as typed, and its turn counts
  where the crew thread's work counted then. Approvals send no message.
- T3 binds by value, through `UsageOrigins.originAt`: where a thread's work
  counted at a moment, read from the turn running then (or ended up to five
  minutes before), segment by segment, else, between turns, a work thread's
  origin or a coordinator's upkeep. `t3_thread_launch`, `delegate_task`,
  `create_threads` and `t3_thread_transfer`'s fork store it on each new thread
  as `usageOrigin` (reason `typed` stored as `inherited`), so a delegated child
  or a fork no longer copies its parent's birth; a provider's own subagent
  child drops its parent's `usageOrigin` and `causedBy` too.
  `t3_thread_launch` with `upkeep: true` (FirstMate's own upkeep, work a
  process set up on the computer runs, such as the bedtime routine) binds
  nothing and stores `computer`, basis `claim`, reason `upkeep`, also over a
  link; `journal: true` (work from a voice journal's items) stores `phone`,
  basis `claim`, reason `journal` the same way, and `incident: true`
  (incident response) stores `computer`, basis `claim`, reason `incident`.
  Each is refused beside `fromThread`, `causedBy` or another label. `t3_thread_send`
  and `t3_thread_send_attachments` store it on the message only when the
  sender's segment was started by a prompt typed in that turn or is a
  voice-journal or `typedIn` claim (`reroots`), so only typed input moves work.
  A caller outside threads that passes on a note a person typed outside T3
  (FirstMate delivering a review board note to its worker) gives
  `t3_thread_send` `typedIn: { userAgent }`, the browser it was typed in, never
  beside `fromThread` or `causedBy`. T3 places it with the rule that stamps a
  prompt typed in T3 (`inferDeviceType`): a phone or tablet is `phone`, any
  other browser `computer`, stored as basis `board`, reason `inherited`, as a
  reply typed on a crew box is; a bot's note is delivered with no origin. iPad
  Safari asks for the Mac site, so its notes count to the computer, as its
  typed prompts do. `schedule_task` stores the creating turn's origin in the fork
  table `usage_scheduled_task_bindings`, and an edit from a typed turn adds a
  binding that counts the task's runs from then on; earlier runs keep theirs,
  and a run older than the first binding counts to it. `t3_restart_request` binds like the others and keeps the value on
  the request; the restart note carries it, and each restart continuation
  carries where its cut turn counted (the request's value instead when that
  turn only counted as upkeep, or to no device, in a thread with no origin of
  its own). A value the server bound (`creationSource` `server`) labels its own
  turn and moves no work. Every stored origin keeps `root`, the typed prompt
  (`threadId`, `messageId`) that decided it, copied unchanged as work inherits;
  rules (a journal, upkeep, an incident, a terminal) have none, and Usage never adds tokens
  up by it. A value bound from a thread also keeps `boundAt`, the moment of
  that thread's work it was read at (a `fromThread` claim keeps it in
  `bound_json`); values stored before it have none. The calling thread is the MCP caller's own thread; a caller
  outside threads, such as FirstMate's scripts, names it as
  `fromThread: { threadId, at? }`, with `at` when a job that outlived its turn
  began. A thread's agent may name only itself, and never with `at`. Callers
  that name neither bind nothing, and a read failure or a bug in Usage never
  holds work back.
- Tokens are joined before aggregation: a transcript record's native
  `sessionId` finds the provider thread (`nativeThreadRef.nativeId`), and its
  timestamp the turn running then. A record outside its session's turns (a
  worker's background work running on) counts with its thread: its latest
  turn's label, or, when the work thread was moved after that turn started,
  where its work counts at the record's time. Origins split the
  kept records after dedupe and the model filter, counting a duplicate's merged
  copies once in upstream's `#accumulate` as its bucket does, so they add up to
  the page's totals.
- Agents claim what T3 can't trace with `t3_usage_claim`: a target of
  `sessionId` or `directory` (a session run outside T3, such as a pipeline),
  or `threadId` + `runId` (a turn whose prompt has no cause, such as a
  FirstMate wake; `threadId` alone names its turn running now, by the rule
  `originAt` uses), and a value of `causedBy` (counts like an agent prompt with
  that cause), `fromThread` (bound by value now, or at `at`, from where that
  thread's work counts, so a wake about a task follows the task after it is
  re-rooted; refused when that is no device; stored as the device plus
  `bound_json`, its basis, reason and the thread named, which places a
  coordinator's turn in that thread's kind of work, see Kinds of work) or
  `device` (counts straight to `phone`
  or `computer`, basis `claim`: FirstMate marks voice-journal work `phone`) or
  `process: "incident"` (FirstMate's incident response: an alert's wake, or a
  fix it patches unasked; stored as `computer` plus `bound_json` basis `claim`,
  reason `incident`, so work the turn causes inherits it as journal work does)
  or, on a turn, `typedIn` (FirstMate's own board round with a typed note: the
  device its browser names, by the `t3_thread_send` rule, stored as that device
  plus `bound_json` basis `board`, reason `inherited`; a bot is refused). A
  `typedIn` turn re-roots what it sends, as a typed turn does.
  A session claim may take `from` (an ISO time), for a session resumed for
  different work, such as FirstMate's supervision engine: a record counts to
  the session's latest claim started by then, and a record before every start
  traces as if unclaimed; a claim with no `from` covers the whole session.
  Claims live in the fork table `usage_claims`, one per target and start;
  claiming again replaces one unless `ifUnclaimed` keeps the first (answered
  with `kept`, so a wake drain never overwrites a journal claim), and
  `causedBy: null` removes it. A claimed turn counts there unless its own
  prompt already traces; a journal claim on such a turn keeps its device but
  makes its reason `journal`. An incident claim does not: a prompt the
  captain typed in that turn stays typed, so work he actions himself is Direct.
- A pinned coordinator's turn (FirstMate's thread, or a secondmate's) that
  no claim names and no person typed (a wake, a background command's update,
  a server prompt, a turn with no prompt) is its upkeep: it counts to the
  computer with reason `upkeep`, keeping its prompt's basis, and work it
  causes inherits that, so FirstMate claims no upkeep. Any claim names the
  turn, even one whose cause traces nowhere, and a typed prompt keeps its
  device. `t3_thread_read`'s `recentRuns` carry each run's
  `userMessageId`, a wake's notification included, so an agent can name a
  wake turn as `causedBy` for work it launches.
- A record in no T3 turn of its own session traces by claim, then by folder.
  A session or folder claim counts as above. Otherwise the
  record's working folder (`cwd`, kept by the scanner for Claude, Codex and Grok)
  decides: a folder named for a T3 session's native id (Claude's scratchpad),
  a thread's worktree, or a claimed folder, deepest first. A worktree counts to
  the latest turn started there by any thread, since slots are reused. A
  record of a T3 session never traces by folder.
- Usage still without a phone or computer settles in `settleOrigin` to the
  computer: `computer`/`default`, keeping `via` for agent work. Usage that can
  never trace says so in its basis: anything before
  `USAGE_ORIGINS_RECORDED_SINCE` (7 Nov 2026, when device stamps shipped) is
  `computer`/`beforeOrigins`, and archived history from other machines and
  account-only usage (a provider account's history, such as Cursor's) are
  `computer`/`archive`. The web folds every row that is not phone into the
  computer, so older servers' `unknown`, `agent` and `crew` rows count there
  too; usage in no origin row stays out of the bar.
- A day's labels are written down once (`UsageClose.ts`). After a Usage read,
  when the open tail (since "closed through", or since
  `USAGE_ORIGINS_RECORDED_SINCE` before the first close) is longer than 48
  hours, the server reads the UTC days it spans and labels every record and
  prompt older than 24 hours by the rules above, in fork tables:
  `usage_closed_session_labels` (a row each time a session's label changes,
  read at each record and at each of its turns' segments and ends, with the
  turn's run and whether it was typed), `usage_closed_prompt_labels` (one per
  prompt) and `usage_close` ("closed through"). Rows keep the label before
  settling plus the `device` it counts to. The close reads every record back
  through the new rows in the same transaction and rolls back, with a warning
  in the log, if any differs. Records of one session at one millisecond share
  a row, so they take the first one's label and are not compared.
  `t3 usage close --through <instant with offset> [--dry-run]` runs the same
  close now through a chosen time instead of waiting (`closeThrough` in
  `UsageService.ts`). It asks the running server, through
  `POST /api/usage/close` with the maintain scope, since only the server holds
  the transcript readers the close labels records from. It is refused for a
  time in the future or under 5 minutes ago (labels are still settling, the
  same window the label pass writes again) or at or before "closed through", backs up the closed
  tables to `usage-closes/` in the state folder before writing, and prints the
  span, the record, session-row and prompt counts and how the born labels
  compare; a dry run writes nothing. The daily close then continues from the
  new "closed through". From then on a record at or before "closed
  through" takes its session's latest row (then settles as below), and a
  prompt its row; only the open tail runs the rules above, so a later claim or
  code change never re-labels a closed day. Only an audited correction does:
  `t3 usage relabel --manifest <file> --dry-run|--apply` (`UsageRelabel.ts`)
  takes each closed row with its old and new label, is refused whole unless
  every row still holds its old one, backs up the closed tables to
  `usage-relabels/` in the state folder, and records the change set with every
  old value in `usage_relabels`, so `--undo <id>` restores it exactly. A dry
  run opens the database read-only; apply is safe beside a running server, and
  Usage reads closed rows on every read, so no cache needs clearing. A session with no row by then (a
  transcript found late) still runs them. `originAt` at a closed time answers
  from the thread's sessions' rows within a turn and its grace, and as upkeep
  for a coordinator between turns; a work thread between turns still reads its
  timeline, since a run claim on its last turn names only that run.
- Labels are also written at birth, alongside the close, which checks them
  (`UsageLabels.ts`, stage 1 of replacing the close; nothing reads them yet,
  so the page reads exactly as above). A reactor wakes on the events that
  decide a label (a thread created, a prompt, a run or provider turn starting
  or ending), at most once a minute, and every 5 minutes for sessions that
  registered since. Each pass relabels the threads where something happened
  since the last, by the rules above on the evidence there is: no session or
  folder claim, no folder guess, and a run claim only if it was made while the
  run ran. It writes fork tables in the close's shape:
  `usage_session_labels` (a row where each session's label starts and
  changes), `usage_work_labels` (a work thread's birth and each move),
  `usage_prompt_labels`, and `usage_label_cursor` (from when, and through
  when). A pass writes again the last 5 minutes before the previous one,
  since T3 can record a turn's start seconds after it began; older rows never
  change. A thread a pass could not write is written again by the next passes,
  from where it failed, until one succeeds (kept in memory, so a restart
  drops it). Naming a running turn with `t3_usage_claim` writes its thread's
  labels again from the turn's start; a name given after the run ended is
  refused there, so it changes no born label. Naming it again keeps the
  claim's first `claimed_at`, so a run named while it ran stays so. Writing catches up from the
  cursor on start, from projections rather than the event log (kept about a
  day), and begins, the first time, where the close's rows end. A session that
  registers again (resumed, or under another task) follows each registration
  from its start. When the close seals a span, it compares each record's and
  prompt's born label with its own and logs the differences counted by reason
  ("Usage labels written at birth match the close", or "differ"). Records of a
  session with no born label at all (a terminal session T3 never registered)
  are counted apart, as `unbornRecords`, not as differences.
- Every settled record also carries a `reason`, kept on the server: `typed`,
  `inherited`, `journal`, `upkeep`, `incident` or `terminal` when there is device
  evidence, else what is missing (`unregisteredSession`,
  `unmatchedRegistration` for a registered session whose thread or task
  matched no turn, `unnamedTurn`, `noCause`, `untracedCause`, `noPrompt`,
  `unknownDevice`, `serverPrompt`, `unstamped`, `beforeStamps`, `archive`,
  `accountOnly`; `lateRecord` is no longer produced), plus the claim kind
  (`run`, `session`, `directory`) that decided it, whether a registration or a
  folder matched it, and `cause` when a recorded `causedBy` (a thread's, a
  message's or a claim's) decided it rather than a stored value. The
  read-only MCP tool `t3_usage_reasons` (`days`, default 7, ending `untilDay`
  in `timeZone`) returns those tokens per provider, marks the no-evidence rows
  `byDefault` and totals them in `byDefaultTokens`, and fails rather than
  answer zero when origins cannot be read. `t3 usage reasons` prints the same
  figure from the shell (`--json` for the raw rows), signing in to the running
  server like `t3 thread`.
- The scan cache keeps each record's `cwd` from the fork's v16. Moving from v15
  re-parses live Claude and Codex transcripts changed since 28 Oct 2026, when T3
  turns began; older files keep their saved records, which cannot trace by
  folder. Upstream's own v16 (Codex baseline time) arrived the next night, so
  the fork reads it as v17 and a fork v16 Codex file re-parses once; upstream's
  v17 (Grok turns keyed by time) is the fork's v18, so Grok files from a fork
  v16 or v17 cache re-parse once. Grok lines carry no folder, so its reader
  decodes the session's group folder name (or reads the `.cwd` file Grok writes
  for a name over 255 bytes); the fork's v19 re-parses Grok files changed since
  28 Oct once to add it. Upstream's v18 (a Grok record's model-call count, for
  per-call context tiers) is the fork's v20: a record keeps its folder at the
  slot after the 1-hour cache writes and its call count after that, with a null
  folder when it has none, and Grok files from any older cache re-parse once. On
  syncs, an upstream cache bump becomes the fork's next number, never upstream's.
  An archived cache from upstream's own server is read by the fork's numbering,
  so its versions from 16 on can misread or drop records.

Each usage bucket carries `devices` (optional; the bucket split by device band,
`UsageDeviceBand` in `packages/contracts/src/usage.ts`), which the device
box and the chart's device split on web and mobile read. `devices: true` on
`UsageSummary` says the server labels devices; a server without it (one that
cannot read its T3 prompts, or predates the flag) has its usage read as
Computer · Direct, as clients read the `unlabelled` band. Code:
`apps/server/src/usage/UsageOrigins.ts` (classifier, cause chains, SQL, turn
index), `attributeOrigin` in `usageAggregation.ts`, `readOriginReasons` in
`UsageService.ts`, `usageSplitBands` in `packages/shared/src/usageMerge.ts`,
`apps/server/src/cli/usage.ts`, and `deviceBox` in
`packages/client-runtime/src/usageBreakdowns.ts`.

FirstMate half, in the FirstMate fork:
[Nightly usage-labels check](https://github.com/dascapytal1559/firstmate/blob/main/FORK.md#nightly-usage-labels-check).

Upstream: none.

## Kinds of work

Usage splits into groups you name, such as Trading or Tooling, each holding
projects, folders or both; a shared group spreads over the others.

The captain wants to see what his tokens buy by kind of work, not by provider,
so the server places every model call in a group by what it was for, else by
the folder its session ran in (`apps/server/src/usage/usageWork.ts`), in this
order:

1. A FirstMate coordinator's turn claimed with a work thread (below) counts as
   that thread's own folder does: its worktree, else its project's folder.
2. A session T3 ran for a thread (the thread's recorded
   `nativeThreadRef.nativeId`) counts to the thread's project, wherever it
   ran, so a scout run in FirstMate's worktree counts to its subject's project.
   A folder entry still wins its own folder when it is as close as the
   thread's project, so FirstMate's thread in its home stays in the shared
   group.
3. Any other session goes by its folder: a project covers its folder and the
   same places in its repository's worktrees, even removed ones T3 ran a thread
   in; a folder entry covers that folder only; the closest entry wins, a folder
   entry on a tie. A no-mistakes review counts to the repository it reviewed.
   Claude history with no folder is placed by its transcript folder's name,
   which Claude writes with `/` and `-` alike: a name longer than a project's
   counts to it unless a sibling folder of that name is on disk.
4. A project in no group, and usage in no project or with no folder, counts to
   the **default** group (`default: true`, the first such group) as a member:
   the project, or `noProject`. With no default it is Other. The captain's
   Engine is the specific group, so the default is Work: a new project never
   falls into Other.

A shared group, and with **Share Other** usage still in Other, is spread over
the other groups in each bar by their own share (`spreadSharedWork` in
`packages/shared/src/usageMerge.ts`), so the bars still add up; the export
keeps each call's own group. The open kind-of-work card says how much it
spread and over which groups (`workSpreadLine` in
`packages/client-runtime/src/usageBreakdowns.ts`, on web and the React Native
phone app; the Nitro phone app has no kind-of-work card), so usage no group
placed can never hide in the bars again.

**Coordinator claims.** A coordinator's supervision serves its workers, so a
turn that is about one worker counts with that worker's kind of work, and only
the rest is shared by the day's proportions. A coordinator ties a turn to a
worker with the run claim it already makes for the phone vs computer split:
`t3_usage_claim { threadId: <coordinator>, runId?, fromThread: { threadId:
<worker> } }`. T3 keeps the named thread in the claim's `bound_json`
(`threadId`), and a `causedBy` in another thread names that thread the same
way. Usage reads the claims of pinned coordinator threads only
(`$.coordinator`), on the provider turns of the claimed run, and ignores a
claim naming a coordinator, its own thread included. What the coordinator
does between turns, and turns no claim names (upkeep), stay where its folder
places them. FirstMate's contract: name the worker thread the turn is about,
once per turn; a turn that handles several workers counts whole to the one its
claim names (a wake drain's first bound wake, `ifUnclaimed`), and a turn about
none stays unclaimed. Claims made before T3 kept the thread name none.

Groups open
into their members unless turned off, and members can be hidden or given their
own colour (`memberColors`). A group can take its own colour too (`color`),
which its members without one take shades of (`workGroupColors` in
`packages/client-runtime/src/usageSplitPalette.ts`); the user
guide's [Kinds of work](../docs/user/usage.md#split-the-chart-by-provider-kind-of-work-device-process-direction-or-speed)
covers the settings.

The groups are server settings (`usageWorkGroups` with its `default`, `usageWorkShareOther`,
`usageWorkMemberLabel` in `packages/contracts/src/settings.ts`), edited in
**Settings → Providers → Kinds of work**
(`apps/web/src/components/settings/UsageWorkGroupsSettings.tsx`), so every
client sees the same ones. For syncs, keep those settings keys, the `work` and
`workMembers` bucket splits and `workGroups`, `workGroupColors`, `sharedWork`
and `workMembers` on `UsageSummary`, and the member names `usageWork.ts` builds.

Upstream: none.

## Usage export

`t3 usage export` prints every model call exactly as the Usage page counts it,
one JSON line each, so another program can keep T3's own figures.

So another program (the captain's life archive) can keep exactly T3's figures
without working them out again, `t3 usage export --since <day>` prints the
running server's usage as JSON lines, one per model call, as the Usage page
counts it: deduplicated, aliased, priced and labelled. `--until` (default
today) and `--time-zone` (default the server's) set the window. A line, with
made-up values:

```json
{
  "at": "2026-11-10T09:14:02.511Z",
  "provider": "claude",
  "model": "claude-opus-5-5",
  "sessionId": "5f0c…",
  "callId": "msg_01…:req_01…",
  "tokens": { "input": 12, "cacheRead": 184220, "cacheWrite": 3105, "output": 890 },
  "costUsd": 0.1342,
  "origin": {
    "device": "phone",
    "started": "orchestrated",
    "via": "agent",
    "basis": "stamp",
    "reason": "inherited",
    "process": "other",
    "cause": true,
    "promptThreadId": "thread-7"
  },
  "final": true,
  "group": "Coding"
}
```

- `costUsd` is null when no price is known; `origin` is null when the server
  cannot read its T3 prompts. `started` is `direct` when the device's own
  prompt started the work, `orchestrated` (with `via`) when an agent sent it.
  `basis` and `reason` are as in [Phone vs computer split](#phone-vs-computer-split);
  `process` is the process box's band, `journal`, `routines`, `incident` or
  `other` (Direct).
- `callId` names the model call the same way in every export, whichever
  transcript T3 read it from: a forked conversation, a deleted old file or a
  reader change can move a call to another `sessionId` or `at`, but not to
  another `callId`. It is the provider's own id for the call: for Claude the
  message and request ids; for other providers their own ids, some together
  with the session id. It is null when the provider names no id. Key a kept
  record by `(provider, callId)` when it has one, else by
  `(provider, sessionId, at)`.
- `group` is the kind of work the call counts to, null when it counts to none.
- `final` is true once the record's label is written down and will not change:
  a close writes down every record older than 24 hours (not a whole day), and a
  transcript found after its time was closed stays not final, since its label
  is still worked out live. Re-export days with records that are not final yet.
  Cost follows T3's price list, which can still change.
- The lines come from `GET /api/usage/export?since=&until=&timeZone=` with a
  session that has the same diagnostics read scope as the Usage page; the
  command signs in with a short-lived, read-only session of that scope. It is
  a route rather than an MCP tool because a week runs to tens of megabytes.

Code: `onRecord` and `toUsageExportRecord` in
`apps/server/src/usage/usageAggregation.ts`, `readRecords` in `UsageService.ts`,
`apps/server/src/usage/usageExportHttp.ts`, `UsageExportRecord` in
`packages/contracts/src/usage.ts`, and `apps/server/src/cli/usage.ts`.

Upstream: none.

## Chart annotations

Dated notes from a file of your own show on the Usage chart: a thin line drops
from the date to a dark chip with your label, under the chart. The small
signpost button right after the chart's title switches them off and on.

Put the file at `usage-annotations.json` in the server's data folder
(`~/.t3-fork/userdata/` for the desktop app). It is a list; each note has a
`date` (a calendar day in the chart's time zone), a `label`, and optionally
`"logo": "t3"`, which draws T3's logo after the label:

```json
[
  { "date": "2026-03-04", "label": "Launch" },
  { "date": "2026-05-20", "label": "New editor +", "logo": "t3" }
]
```

- A note shows on every period that covers its day; in Past 24h it sits on the
  hour holding that day's midnight. With several servers selected, each
  server's notes show, once each.
- Chips hang under the chart's dates, each on a line from its date's place at
  the foot of the bars (a mirror chart's centre line), in as many rows as they
  need to stay clear of each other.
- The server reads the file on each Usage request, so edits show on the next
  refresh. A missing file means no notes and no button; a file that is not
  such a list is ignored, with a warning in the server log.
- The notes stay on that server and reach only the clients it serves, inside
  the usage summary they already read with the diagnostics read scope. Nothing
  in the repo or a build carries them. The on/off choice is saved per browser;
  the phone's lasts while the app is open.

Code: `apps/server/src/usage/usageAnnotations.ts` (read in `readSummary` in
`UsageService.ts`), `UsageAnnotation` in `packages/contracts/src/usage.ts`,
`packages/client-runtime/src/usageAnnotations.ts` (placement, for both
clients), `UsageChartAnnotations` in `UsageProviderChart.tsx`, and the phone's
`UsageChartAnnotations.tsx`.

Upstream: none.

## Banked resets on a Mac

On a Mac, Claude accounts show their banked weekly and Fable resets and let you
redeem them, as Codex accounts already do, and each limit row offers only the
resets that refill it.

Upstream shows and redeems Claude's banked resets (weekly and Fable resets)
using the Claude Code login's access token, but reads that login only from
`<config folder>/.credentials.json`. On macOS, Claude Code keeps it in the
Keychain instead, so upstream skips macOS. It probably does that on purpose, to
avoid Keychain prompts and to avoid handling secrets there. The fork reads it on
macOS too, so Claude accounts there show banked resets the way Codex does.

- Each Claude provider instance reads only its own account's Keychain entry,
  through `/usr/bin/security find-generic-password`. It names the entry the
  way Claude Code does: `Claude Code-credentials`, plus `-` and the first 8 hex
  characters of the SHA-256 of `CLAUDE_SECURESTORAGE_CONFIG_DIR`, or else
  `CLAUDE_CONFIG_DIR`, whenever the CLI runs with one of them set. The account is `$USER`. The env used is the one the CLI
  itself gets (`makeClaudeEnvironment`).
- Only the access token is used. It stays in memory, and failures carry no
  output, so it never reaches a log, a file or a client. The login is never
  refreshed: a missing, denied, malformed or expired entry just means no
  resets show until Claude Code renews it. Redeeming is still a click.
- macOS may ask once per account to allow the read ("Always Allow").

When syncing, keep upstream's request, parsing and redemption code as is, apart
from the windows the fork also reads from that response (see
[Limits stay current](#limits-stay-current)). The fork's part is `claudeKeychainService` and `readKeychainAccessToken`, called
from the darwin branch of `readAccessToken` in
`apps/server/src/provider/claudeResetCredits.ts`, plus the `cliEnvironment`
that `ClaudeDriver.ts` passes to it. If Claude Code changes how it names the
entry, update `claudeKeychainService` to match. Open upstream PR
https://github.com/pingdotgg/t3code/pull/34099 reads the same Keychain entry
the same way; if it lands, take upstream's.

### Each limit row counts only the resets that refill it

Upstream offers each kind of reset (5-hour, weekly, Fable, full) as its own
option, but the Usage page badges every row with the account's total, so a
Fable-only reset shows on Session and Weekly too and can be redeemed from them.
The fork badges and offers a reset only on the rows it refills: Session gets
5-hour and full resets, Weekly gets weekly and full resets, and Weekly · Fable
(`seven_day_fable`) gets only Fable resets. A weekly row for any other model
Claude scopes (`seven_day_<model>`) gets none, so a second scoped model never
shows the Fable reset. The ticket on each limit, its accessibility label, the
popover's Use buttons (web) and the account screen's reset list (mobile) all
follow it.

Upstream likely means to do the same: open PR pingdotgg/t3code#33553 (for
issue #33509) badges each grant only on the windows Claude says it clears, but it
reworks the server's grant reading and predates the per-kind options. The fork
keeps upstream's reading and only adds a `kind` to each option (`kind` in
`ServerProviderResetCreditOption`, set in `claudeResetCreditsToContract`).
`resetCreditsForWindow` in `packages/shared/src/usageLimits.ts` maps kinds to
rows and treats an option with no known kind as refilling every row. If upstream
lands per-window resets, take its version and drop the fork's `kind`.

Upstream: partly: it shows and redeems Claude's banked resets everywhere but
macOS, and offers every reset on every row. Open PRs
[#34099](https://github.com/pingdotgg/t3code/pull/34099) (macOS) and
[#33553](https://github.com/pingdotgg/t3code/pull/33553) (resets per row), both
by outside contributors, not merged.

## Limits stay current

Usage limits show a fresh reading on every check, Refresh included, and say how
old the reading is wherever they appear.

Upstream reads Claude's 5-hour, weekly and per-model windows through the CLI
(`get_usage`) and caches that probe for 5 minutes, so Refresh on the Usage page
could show numbers up to 5 minutes old. Its periodic checks also pause while no
window is in front, and nothing says how old the numbers are. Anthropic computes
the numbers live on each read but limits how often it may be asked, so the fork
keeps the 5-minute interval and changes the rest:

- Claude's windows come from the `/api/oauth/usage` read that banked resets
  already make on every check (`readClaudeOauthUsage` in
  `apps/server/src/provider/claudeResetCredits.ts`, mapped by
  `claudeOauthUsageRateLimits` in `claudeUsageLimits.ts`). Every check,
  Refresh included, shows a fresh reading with no extra request. The CLI's
  cached reading is the fallback when that read fails, and still supplies
  monthly spend, which the read skips (`skip_spend=1`). The merge is
  `claudeUsageLimits` (`ClaudeProvider.ts`), used by the full check and by
  upstream's limits-only refresh (the Claude driver's `checkUsageLimits`,
  which the Usage page's Refresh and opening Usage run). The read opens
  Claude's sign-in, so it runs only once the person allows usage access for
  that Claude (upstream's per-agent permission); until then the CLI's reading
  shows.
- A client coming back to the foreground gets one check if the last one is
  older than the interval, and the interval restarts from it
  (`foregroundReturns` in `apps/server/src/background/BackgroundPolicy.ts`,
  passed through `ProviderHost`, handled by `refreshOnForegroundReturn` in
  `packages/provider-core/src/server/managedProvider.ts`).
- With no T3 window in use, the server still reads every instance's limits,
  and the limit hubs, on the same interval. Upstream runs that interval's check
  only while a window that wants provider status is visible and in use, to
  spare processes and requests nobody is looking at. That left every reading
  stale overnight while crews kept spending, which FirstMate's quota reads and
  any page opened later then showed. The read is limits-only and runs as host
  work: it pauses as upstream's other server-owned work does (asleep, too hot,
  locked, or on battery or low power when those settings ask), and skips while
  a window drives the full check, which reads limits too
  (`apps/server/src/usage/UsageLimitsHostRefresh.ts`, and the hub loop in
  `UsageLimitSources.ts`).
- Because that read stops while the screen is locked, FirstMate asks for a
  reading when it decides: the MCP tool `t3_usage_limits_refresh`
  (`maxAgeSeconds`, optional `instanceIds`) reads each instance whose saved
  reading is older, but never one under 30 seconds old, even while background
  work is paused. Calls at once share
  one read per instance; a read that brings no new reading keeps the old one
  with its old time, and is not tried again for a minute. Only outside clients
  are offered it, not agents in threads
  (`apps/server/src/usage/UsageLimitsOnDemand.ts`). Once FirstMate's records
  show a week with no decision made on old figures, the background reader
  above goes.
- An open limits view stays live on web, desktop and phone. Pace, the even-pace
  mark and reset countdowns follow the minute clock, which catches up the
  moment a window is shown or the app returns from the background
  (`wakeClocks` in `packages/client-runtime/src/clock.ts`). The page reads
  limits again on return and every five minutes while in use, at least four
  minutes apart (`refreshUsageLimits` in
  `packages/client-runtime/src/state/usage.ts`). Upstream fixes the page's
  clock when it opens, to save repaints.
- Web and desktop say how old the numbers are wherever they show limits: each
  limit's popover on the Usage page, the composer's usage panel, the thread details panel, and the sidebar bars'
  tooltip (`apps/web/src/components/usage/LimitsUpdated.tsx`). The mobile app
  is unchanged.

When syncing, if upstream changes the usage read or Claude changes the response,
check `claudeOauthUsageRateLimits` against a fresh body; its test holds a
recorded one. Keep `readOauthUsage` in `Drivers/ClaudeDriver.ts` behind
`usageAccess`. If upstream adds its own foreground check or reading age, take
upstream's and drop the fork's.

Upstream: none. Since its 0.1.14 nightly, opening Usage and its Refresh read
limits alone (`limitsOnly`), which replaced the fork's own limits-only refresh.

## Limits history

T3 keeps every usage-limits reading in a monthly log, so you can later see how
close each week came to its limit.

Providers only ever answer with the limits as they stand now, so the server
keeps a log of every reading it gets, to show later how close each week came to
its limit. Each time a provider's or a limit source's limits refresh, the
reading goes onto one file per UTC month beside the session register:
`~/.t3-fork/userdata/usage-limits/2026-11.jsonl`. A line, with made-up values:

```json
{
  "v": 1,
  "at": "2026-11-17T01:10:00.000Z",
  "provider": "claude",
  "instanceId": "claude",
  "account": "someone@example.com",
  "windows": [
    {
      "id": "five-hour",
      "kind": "session",
      "label": "5h",
      "usedPercent": 41,
      "resetsAt": "2026-11-17T05:00:00.000Z"
    },
    { "id": "seven-day", "kind": "weekly", "label": "Week", "usedPercent": 12 }
  ]
}
```

- A reading is written when a figure or a reset time moved, and at least hourly
  otherwise while readings come in, plus once per account each time T3 starts.
  A gap means no reading came in: T3 was not running, its provider refresh was
  off or held back in the background, or the account's limits were unavailable
  (those readings are left out). Accounts read through a limit source carry
  `source` (its label) instead of `instanceId`.
- The files are append-only, one per month, and are never pruned. They hold no
  credentials: no tokens and no credential fingerprint.

Code: `apps/server/src/usage/UsageLimitsLog.ts`.

Upstream: none.

## App-bundled tools

A provider CLI that lives inside a Mac app is left for that app to update, so T3
never offers an update that fails or changes the wrong copy.

On macOS, a provider CLI whose real path is inside an app bundle
(`*.app/Contents/...`) is left to that app. T3 shows no Update button for it and
never runs its updater. Upstream already does this for the usual app-bundled
Codex, through the standalone check on `CodexDriver`. The fork guard covers the
rest: providers whose native updater has no such check (Pi's `update --self`,
Claude) and package-manager layouts inside an app. Without it they offer an
update that fails or changes the wrong copy. This works like upstream's handling
of WinGet's Claude, in `packages/provider-core/src/server/maintenanceResolver.ts`.

Upstream: partly: it does this for the usual app-bundled Codex.

## `~` in tool paths

A provider path that starts with `~` works for every provider. Upstream's Pi
and ACP registry drivers use a configured path such as `~/.local/bin/pi` as
written. Processes launch without a shell, so the provider shows as not
installed. Here each of those drivers expands a leading `~` with
`expandHomePath` before probing, spawning, resolving maintenance or reporting
status, as Codex, Claude, Muse, OpenCode, fx, Kiro and Antigravity do upstream
(fx, Kiro and Antigravity since upstream #35171, which replaced the fork's own
change there). Grok Build (upstream's Cursor driver, renamed in #46363) never
runs its `binaryPath`, so it is unchanged. Upstream removed the Grok CLI driver
in #46363, and the fork's change to it went with it. When a sync finds upstream
expanding `~` in these drivers, keep upstream's. Open upstream PR
https://github.com/pingdotgg/t3code/pull/29330 does this for OpenCode and Pi,
not the ACP registry.

Upstream: partly ([#35171](https://github.com/pingdotgg/t3code/pull/35171), for
fx, Kiro and Antigravity). Open PR
[#29330](https://github.com/pingdotgg/t3code/pull/29330) (by a maintainer, not
merged) covers OpenCode and Pi.

## Agents kept alive

Idle agents can be kept running for good, or released after a time you choose,
instead of always being closed after 30 idle minutes.

The server setting `providerSessionIdleTimeoutMinutes` (whole minutes from 1 to
1440, default 30, `null` is Never) replaces the hardcoded 30-minute idle
release. It has no control in the app: edit
`~/.t3-fork/userdata/settings.json`, for example
`"providerSessionIdleTimeoutMinutes": null`. The running server picks the
change up, including for agents already idle. Firstmate's environment sets it
to Never. This is the server half of upstream
https://github.com/pingdotgg/t3code/pull/25624, without its web and mobile
controls. Upstream closed that PR on 17 Nov 2026 as not something it wants to
take on, so the setting stays the fork's. If upstream ships an equivalent, drop
this copy and keep upstream's.

Upstream's own default is now shorter: since #41174 it releases an idle session
after 2 minutes, or 30 for a provider that cannot resume natively. The fork
keeps this one setting for every provider, still 30 minutes by default, so that
shorter release does not apply here. Upstream's issue #41474 reports that the
2-minute release can kill a Claude `/compact`.

Upstream: none. This is the server half of
[#25624](https://github.com/pingdotgg/t3code/pull/25624), by an outside
contributor, which upstream closed unmerged on 17 Nov 2026.

## Upstream release note

The sidebar tells you when upstream T3 Code ships a new release, so you know
when to ask FirstMate to sync the fork.

<img src="media/upstream-release.jpg" width="361" alt="The sidebar update icon's popover: T3 Code v0.1.5 is out. This build is v0.1.4. Ask FirstMate to sync the fork. Release notes and Dismiss buttons.">

The fork has no update feed, so it never hears about upstream releases. When
`pingdotgg/t3code` publishes a stable release newer than this build, the
sidebar update icon shows "T3 Code vX.Y.Z is out", with links to the release
notes on GitHub and a Dismiss that holds until the next newer release. Nothing
downloads or installs; the captain asks FirstMate to sync the fork. It checks
at start-up and every 6 hours, keeps the last result when GitHub is
unreachable, and stays off whenever an update feed is configured or the
desktop updater is running. Code: `apps/web/src/state/upstreamRelease.ts` and
`apps/web/src/components/sidebar/SidebarUpstreamRelease.tsx`; a later "Ask
FirstMate to update" button belongs in that popover.

Upstream: none.

## Board

A Board tab in the side panel lets you sketch on screenshots and attach the
result to the chat.

![A chat beside its Board tab: a pasted Usage screenshot with a circle, an arrow and the note "Why the spike?"](media/board.png)

A quick annotation canvas that opens as a "Board" tab in a chat's right panel,
from the panel's launcher or "+" menu (W) or "Open board" in the command palette.
It is Excalidraw (MIT), loaded only when the tab shows. Screenshots pasted with
Cmd+V while focus is in the panel land in the middle of the view. The board is
saved in the client's IndexedDB, one board per client, shared by every chat's
Board tab. "Attach to chat" sends the selection, or the whole board, as a PNG to
the composer of the chat beside the panel, and "Copy" puts the same PNG on the
clipboard. The canvas is marked
`data-editable-canvas` and `role="application"` so its keys (tool letters, Cmd+Z,
Delete) are not taken by type-to-focus or thread undo. Code:
`apps/web/src/components/board/`.

Shared files it touches, for syncs: the `board` surface kind in `rightPanelStore.ts`
(and `closedViewStore.ts`), the launcher and "+" menu entries and tab title and icon
in `RightPanelTabs.tsx`, `RightPanelSurfaceContent.tsx`, `useRightPanelActions.ts`,
the props in `ChatView.tsx` and `PullRequestsPage.tsx`, a command palette item, the
selector in `lib/editableFocus.ts`, the Excalidraw font asset path in
`apps/web/vite.config.ts`, and licence notices. Excalidraw's canvas fonts are
served from the app because the desktop CSP blocks the CDN Excalidraw would
otherwise use. Excalidraw pins Radix Tabs 1.0.2, whose React peer range stops
at 18, and upstream's `strictPeerDependencies` refuses that, so an override in
`pnpm-workspace.yaml` moves it to a 1.1 release that accepts React 19. The
mobile app has no board.

Upstream: none.

## Crew in the sidebar

FirstMate and the workers it launches sit together at the top of the sidebar as
one tree, and each worker's card says what it is doing, such as "Testing" with a
timer.

<img src="media/firstmate-sidebar.png" width="256" alt="The sidebar: a one-line Firstmate card with its pin after the title and started 17m ago at the right, with three crewmate threads in a tree below it">

A FirstMate session and the worker threads it launches are grouped above the
sidebar inbox and kept out of Working. The main session is a one-line card like
every other ([One-line cards](#one-line-cards)). While it is idle, the status slot reads
"started 1d ago" instead of the last activity time, because age is what says a
long session is due for a fresh one; Working, Waiting and anything that needs
the user show as usual. The age is the thread's, since a `/clear` keeps the
thread. Its crewmates' cards never show a branch, since a worker's branch matters
little inside FirstMate; the hover card keeps it. They hang below it as a tree
that collapses to a count.
A pinned coordinator (see below) gets this card even with
no crew; without any coordinator the sidebar is unchanged.

The main session is always titled "Firstmate", because a generated title for
FirstMate says nothing new. T3 only knows the thread is FirstMate's once it is
pinned as coordinator, which FirstMate does during its first turn, after
upstream's title generation has started; so pinning sets the title and drops
the generation still in flight. A fresh session on it (`/clear`, or
`t3_thread_send` with `freshContext`) sets "Firstmate" again instead of generating;
upstream generates no title there anyway, so a rename by hand lasts until then.
A secondmate is crew of the main session and keeps upstream's titles, as does
every other thread. Upstream code it touches, for syncs: two guards in
`apps/server/src/orchestration-v2/Orchestrator.ts`, on `thread.metadata.update`
and on the initial title in `message.dispatch` (`isPrimaryCoordinator`).

No card in the sidebar, crew or not, has hover Snooze; the context menu still
has it, and snoozing takes a thread out of the group. Upstream shows Snooze on
hover so a thread is put away in one click; the captain asked for it off so a
stray click cannot put a standing agent's thread away ("We don't need the hover
to settle or snooze"; the fork has no Settle at all now, see
[No Settle](#no-settle-archive-is-firstmates)). Upstream's hover Snooze code
stays for syncs: the sidebar passes `hideHoverActions` to every row. No card has
hover Pin either; the right-click menu still pins and unpins, and a thread
already pinned keeps its pin, which unpins on click. The captain asked for it
off on workers ("Let's remove the hover to pin on the workers as well"), and
upstream then removed hover Pin from every card (#46452), so the fork's own
check went with it. The
crew cards drag only as chat context. A fresh
page load on the home route opens a coordinator whatever its run status,
the most recently updated if there are several, because a restart ends every
run. A thread's Lineage panel lists its Crew or Coordinator.

A coordinator can put a short status on a crewmate's card, such as "Testing" or
"Queued":
`t3_thread_update` with `action:'set_status_label'` and
`statusLabel` (32 characters at most), and `action:'clear_status_label'` to take
it off. The label sits where Working, Done or the age would, so the title stays plain.
Approval, Input, Request, Limited, Failed and Woke still show over it, because a
label can lag behind a thread that needs the user. A label is stored with the
thread (`statusLabel`), thread reads report it, forks drop it, and changing it
does not count as activity. Upstream decoders ignore the field; web, desktop and
T3 Fork show it. FirstMate's labels say whose move it is: "Waiting for captain",
"Testing", "Failed", "Waiting" and "Queued", and dated ones such as
"Waiting · 2 Dec", "Scheduled · 2 Dec" or "Snoozed · 2 Dec". "Waiting for
captain" reads orange, "Failed" reads red like T3's own Failed, and every other
label stays gray. Code: `resolveCrewStatusLabel` in
`packages/client-runtime/src/coordinatorGroup.ts` and, on web and desktop,
`crewStatusLabelColorClass` in
`apps/web/src/components/sidebar/coordinatorGroup.logic.ts`.

The label, not background work, says whether a crewmate is finished. Crew
threads keep upstream's background rule everywhere: only a task the agent waits
on with `t3_background_wait` holds a thread at Waiting, so a dev server or
monitor a worker left running does not. A worker that ends its turn to wait on
a validation run carries FirstMate's "Testing", and every other wait FirstMate
knows of has its own label, so an unlabelled worker between turns reads as
finished.

Five labels also show how long they have stood: "Waiting for captain",
"Testing", "Failed", "Waiting" and "Queued", matched exactly, such as "Queued
4h". Upstream only times a thread's own run, so a card has no clock for anything
else; a FirstMate worker is usually idle while it waits, so without one the card
cannot say how long a hand-over has sat queued or a run has taken. The timer
reads in one unit ("45s", "12m", "4h", "2d"), since a label can stand for days.
A label with a date, and any "Scheduled" or "Snoozed" label, shows no timer,
because it already says when, and neither does any other label. The thread
stores when its label was first set (`statusLabelSince`). Setting the same
label again keeps its time, and only a new label or clearing it resets it.
Code: `crewStatusLabelShowsElapsed` and `formatCrewLabelElapsed` in
`packages/client-runtime/src/coordinatorGroup.ts`, used by the crew label slot
in `apps/web/src/components/sidebar/SidebarThreadRow.tsx` and the phone's
`apps/mobile/src/features/threads/thread-list-v2-items.tsx`.

A crew thread names its coordinator at launch: `t3_thread_launch` takes an
optional `parentThreadId`, stored as the thread's `crewOf`. MCP thread reads
report it as `parentThreadId` with `relationshipToParent: "crew"`. It stays out
of the thread's `lineage`, which upstream-built clients such as the App Store
mobile app decode strictly; one unknown lineage value there stops their whole
thread list from syncing. Crew stored in lineage by earlier builds is read back
as `crewOf`. FirstMate passes its
main session's id, and a secondmate's workers pass the secondmate's, which
stays grouped with its own coordinator. The parent must be a thread the caller
can read; naming it grants nothing on it. Unlike `delegate_task` children, a
crewmate's Stop and archive stay independent of its coordinator. Threads
launched without a parent stay out of the group. Code:
`packages/client-runtime/src/coordinatorGroup.ts`, which web, desktop and the
phone share.

On the phone (T3 Fork) the crew is not grouped: FirstMate is an agent (a nav
seat, or a tile with a home) and its workers list among the other threads under
Workers, each with its crew label ([Phone without a home](#phone-without-a-home),
[Phone home](#phone-home)).

A server restart ends the coordinator's session, and nothing inside it can wake
it again. So after each start T3 sends a coordinator one note, attributed to
T3 Code. Its first line is `The T3 server restarted at <serverStartedAt>.`; when
no saved restart request was found the next says "No restart request was found.
It may have crashed, been restarted by hand, or followed a machine restart or an
app upgrade." Then come the crew that had a run cut (or "None of your crew threads had a run
interrupted."), and then that its session ended with whatever lived only in it,
such as background commands, waits and monitors, and to run its session-start
steps again, check what is still running, and report. A thread pinned with
`t3_thread_configure` `coordinator: true` (one per project; pinning moves it,
`false` unpins) gets the note after every start, even with no crew or while
busy, in which case it queues behind the running turn. An unpinned coordinator
gets it only while idle with unarchived crew, and once its project has a pinned
coordinator, only when the restart cut one of its crew's runs. Archived or
snoozed coordinators get none (an old settled mark changes nothing, as no
client shows it), and the project's continue-after-update
setting (`continueThreadsAfterServerUpdate`) turns notes off together with
restart continuation.

A coordinator whose own turn the restart cut is the exception. When T3 is about
to resume that turn, a separate note would start first and make T3 drop the
resume, so the pinned coordinator's resume message opens with the note instead,
followed by upstream's "Continue where you left off". If T3 declines that
resume when it comes to send it (a Stop the user asked for, a cut `/compact`,
the guard against a turn that keeps crashing the server, newer work on the
thread), the note goes out on its own. When T3 is not resuming the cut turn,
for example a run that was only waiting on background work nobody marked, the
note goes out on its own as usual. So a pinned coordinator gets exactly one
message per start that opens with the restart line, whether it was mid-turn or
idle; an unpinned one T3 resumes gets upstream's resume message alone.

When the work record has a seat registered ([Work record](#work-record)), the
seat's note is the record's restart pass instead, pinned or not. It says what T3
is continuing, what the pass nudged or found held, and what needs the seat, and
ends with "Nothing needs you" when nothing does. It waits for the seat's resumed
turn exactly as the pinned note does. Every other coordinator's note is
unchanged. While the record's program is not up yet, all of these notes wait
for it, for ten minutes at most.

`t3_restart_status`, and the restart request and cancel tools that return the
same status, report `serverStartedAt`: the ISO time the note quotes, set once
per server process. A coordinator compares it with the last one it handled to
tell a restart apart without reading process ids, which also works when it was
told nothing, such as with the setting off. Thread reads report `coordinator`,
and `orchestrator_capabilities` reports `coordinatorRestartNote`. Forks and
side chats drop the pin and the crew link, so forking FirstMate cannot make a
second coordinator. Code: `apps/server/src/orchestration-v2/CoordinatorRestartNote.ts`
and its two calls in `continueRestartedRun`
(`apps/server/src/orchestration-v2/RestartContinuation.ts`).

FirstMate halves, in the FirstMate fork:
[Workers listed as crew](https://github.com/dascapytal1559/firstmate/blob/main/FORK.md#workers-listed-as-crew),
[Readable titles](https://github.com/dascapytal1559/firstmate/blob/main/FORK.md#readable-titles),
[Card status](https://github.com/dascapytal1559/firstmate/blob/main/FORK.md#card-status).

Upstream: none.

## The branching animation

When FirstMate starts a worker, its branch draws down into the crew tree, and
when the worker is cleaned up the same motion plays backwards; an optional trace
light rides the branch.

<img src="media/crew-motion.jpg" width="640" alt="Six moments of a second worker joining the crew tree with the trace light on: a space opens under FirstMate, a blue light runs down the line just ahead of the branch it draws, and the card snaps in with a faint blue wash">

A worker's card used to appear under FirstMate in one frame. Now a space
opens, the branch draws down into it, and the card snaps in on a small spring.
When the worker's thread is archived or deleted, the same motion plays
backwards on a copy of the card: the card un-snaps, the branch un-draws, and the
space shuts. Several workers starting together enter 110 ms apart. Several
leaving together fold away as one tree, and the line never comes apart while
they do: when the last card leaves, the row above gets its trunk back for the
length of the exit, built from the tree's own element so it cannot sit a pixel
off (`createCrewTreeTrunk` in
`apps/web/src/components/sidebar/SidebarCrewTree.tsx`).

It plays once per thread, only for a thread created in the last six seconds by
its server's clock, and only for a row on screen, so a reload, a scroll or
opening the crew tree never replays it. With reduced motion the card fades in
over 180 ms and leaves at once. Every animation is a finite Web Animation that
ends by itself, and none of them changes the layout: they move, clip, fade or
recolour what is already laid out.

**Crew trace light** (Settings → Appearance, off by default,
`crewTraceLightEnabled`) adds an accent light on top without changing any of
that timing. On the way in it rides the tip of the branch as it draws, the
branch stays the accent colour for a moment and then cools, and the card gets
an accent wash. On the way out it rides the branch back up and carries on up
the line to FirstMate's card. Reduced motion drops the light too.

The timeline is one table that both directions read (`UNFOLD` in
`apps/web/src/components/sidebar/crewMotion/crewMotion.logic.ts`).
`crewMotion.ts` beside it sets the stage, `unfold.ts` is the motion and
`traceLight.ts` the light. The phone draws no crew tree, so it has neither the
motion nor the setting.

Upstream code it touches, for syncs:

- `apps/web/src/components/Sidebar.motion.ts`: the list motion's copy of a
  leaving row is now made by `copyRowForMotion`, which the crew motion also
  uses, and the list motion skips every such copy when it measures rows
  (`rowsOf`, where upstream checks its own `exiting` map). Without that, the
  next unrelated list change fades a worker's card back in where it used to
  be. A copy also loses `data-sidebar-row`, so keyboard navigation cannot land
  on one.
- `apps/web/src/components/Sidebar.tsx`: the list motion sits out a commit in
  which a crew motion started (`crewMotionClaimsListPass`), so rows never move
  twice.
- `apps/web/src/components/sidebar/SidebarThreadRow.tsx`: the
  `useCrewRowMotion` call, the `lineRef` it hands the crew gutter, and
  `data-crew-coordinator` on FirstMate's row.
- The setting: `crewTraceLightEnabled` in `ClientSettingsSchema` and
  `ClientSettingsPatch` (`packages/contracts/src/settings.ts`), its row in
  `AppearanceSettingsPanel.tsx`, its search entry in `settingsSearch.ts`, and
  its two lines in `SettingsPanels.tsx` (changed-settings label and reset).

Upstream: none.

## Reply box goes to FirstMate

On a worker's thread, the message box sends your words to FirstMate instead of
the worker, and shows how full the worker's context is.

<img src="media/crew-reply.jpg" width="560" alt="The box at the foot of a worker's thread, holding a typed reply, with the context ring and a Send to FirstMate button">

Upstream treats every thread as a conversation the user can join. FirstMate
steers its workers through its own inbox and a message it sends over MCP, so a
message typed into a worker cuts across that. A crew thread (the sidebar's crew
membership, snoozed too) has no composer: no model picker or branch
row, no way to type to the worker, and no way to unlock one.

In its place is a plain box whose words go to FirstMate, because the captain
reads a worker's report in its thread and wants to answer there: "if I'm ever
like reviewing a workers probe I could just reply right there". Sending puts
one ordinary user message in the worker's coordinator thread, queued behind a
running turn as the composer's Queue does, or starting a turn when the
coordinator is idle. The worker gets nothing. The message reads:

```
**Reply · <worker thread title>**
kept-thread: <worker thread id>

<the captain's words>
```

FirstMate reads the worker from the second line (`bin/fm-t3-worker-reply.sh`
in the FirstMate fork). `kept-thread` is the marker an earlier build sent and
that reader already knows, so it stays. Enter sends and Shift+Enter starts a
new line. The box takes text only, with no attachments, mentions or commands,
and keeps no draft when the user leaves the thread. It also carries the
[context window ring](#context-ring), for the worker's own window and
without Compact, since compacting a worker is FirstMate's call.

While the worker runs, a small Stop button sits above the box, and a Resume
button beside it (alone once the worker has stopped) whenever the composer's
Resume would show: an interrupted run to continue, or a queue held by Stop.
When the worker asks for an approval, the full composer comes back in place of
the box until it is answered, because feedback uses it. FirstMate's own thread and ordinary threads keep their
composer, and a thread gets it back once it leaves the crew (its coordinator or
itself archived). Since a queued message is edited in the composer, a worker's
queue offers every action but Edit, on web, desktop and the phone, even while an
approval shows the composer, and the phone offers no Edit on a worker's unsent
message while the box is there.

Nothing else fills a worker's hidden composer draft either, since an approval
would later show it and send it to the worker. On web and desktop the side panel
of a worker's thread offers no diff or file comment, no Annotate in the browser,
no Attach board to chat and no side chat's Add to chat; its PR tab and the
details card start a new thread as if no thread were open; messages have no Edit
from here; its sidebar row takes no file; and a captured window opens a new
thread. On the phone, a PR's Ask, Fix and Address feedback skip workers, and a
worker's thread offers no diff comment, no Add to chat from a zip, no terminal
Attach output and no Use template on an artifact template card while the box is
there. On both, a prompt link to a worker, named directly or through its PR, says
why it was not added; a link to a thread waits for the environment's live thread
list, since before it a worker reads as an ordinary thread. The user's own unsent words still come back to the draft when a
send failed. The server takes
messages for crew as before, so FirstMate's MCP messages arrive unchanged.

The phone (T3 Fork) has the same box in place of its composer, under the same
rules, sending the same message. It differs in three ways. It keeps its draft,
apart from the worker's composer draft, until it is sent. A quote cited from the
thread (select assistant text, then Cite, then the tick: [Cite on the phone](#cite-on-the-phone))
lands in it as a chip, with its optional comment, and travels as the same quote
link the composer sends, so FirstMate reads it as it would a quote from the
desktop. And as the phone
composer does, an empty box's button stops a running worker, or resumes it,
instead of sitting above the box.

<img src="media/crew-reply-phone.png" width="300" alt="The phone at the foot of a worker's thread: a quote chip showing its comment, then a typed reply, in the box with its send button">

Code: `crewComposerHidden` in `apps/web/src/components/ChatView.tsx`;
`CrewReply` and `CrewComposerGate` in `apps/web/src/components/chat/CrewReply.tsx`,
and `CrewRunControls.tsx` beside them; the message, shared with the phone, in
`packages/client-runtime/src/crewReply.ts`. Phone: `CrewReplyComposer` in
`apps/mobile/src/features/threads/CrewReplyComposer.tsx`, placed and given quotes
by `ThreadDetailScreen.tsx`, for the threads `useCrewReplyCoordinator.ts` beside it
picks. No queued Edit: `ChatView.tsx` passes `QueuedRunsControl` a null
`onEditQueuedRun`, which hides the pencil and stops the edit shortcut; on the
phone, `editOffered` in `ThreadQueueControl.tsx` and `pendingMessageEditBlocked`
in `ThreadDetailScreen.tsx`. No hidden draft: `ChatView.tsx` passes the side
panel and the details card a null `composerDraftTarget`, which each surface in
`RightPanelSurfaceContent.tsx` takes as nothing to add to, and turns off
`supportsConversationRollback`; `readIsCrewThread` (`apps/web/src/state/crewThread.ts`)
guards `linkedPrompt.ts` and `SnapShotCoordinator.tsx`; `crewThreadKeys` in
`Sidebar.tsx` the row drops. On the phone, `apps/mobile/src/state/crew-thread.ts`,
read by `usePullRequestThreads.ts`, `useReviewCommentSelectionController.ts`,
`AttachmentFileScreen.tsx`, `ThreadTerminalRouteScreen.tsx` and
`applyLinkedPromptToThreadDraft` (`prompt-link-actions.ts`, for every prompt
link), and `useArtifactTemplateInsertion.ts`, which `ThreadDetailScreen.tsx`
turns off while the box is there. An upstream action that adds to a thread's draft needs the
same check. For syncs: `CrewComposerGate` stands where
upstream's `<div className="relative">` wraps the composer, so the composer's
own lines keep upstream's indentation; on the phone, the box is one more branch
beside upstream's `ThreadComposer`.

FirstMate half, in the FirstMate fork:
[Reply on a worker's thread](https://github.com/dascapytal1559/firstmate/blob/main/FORK.md#reply-on-a-workers-thread).

Upstream: none.

## No Settle; Archive is FirstMate's

The captain has no Settle: threads stay in the list until FirstMate archives a
finished worker's. Scheduled and Parked stay pinned at the bottom of the
sidebar, and snoozing or parking a worker tells FirstMate.

<img src="media/scheduled-parked-sidebar.jpg" width="256" alt="The sidebar: the threads, then the Scheduled and Parked rows pinned at the bottom above the usage readout, each opened on three threads, with no Settled section">
<img src="media/thread-menu.jpg" width="330" alt="A thread card's right-click menu: Pin thread, Snooze, Rename thread and the rest down to Delete, with no Settle or Archive">

Upstream T3 Code puts a thread away by settling it into a Settled section at
the end of the sidebar ([#4026](https://github.com/pingdotgg/t3code/pull/4026)),
or by archiving it. The captain uses neither: "lets remove settled from t3code.
this means ios too". Asked by FirstMate what should replace Settle, he picked
nothing ("Yeah, this one."): "Remove Settle and give you nothing in its place.
Threads stay in the list until I archive a finished worker's. You'd lose your
own way to put a thread away." So on web, desktop and the phone (T3 Fork) no menu offers Settle,
Un-settle or Auto-settle behavior: not a card's context menu, a
multi-selection's menu, the chat header's, the command palette's thread
actions, or the phone's long-press menu, swipe and Arrange threads sheet; and
no web or desktop menu offers Archive thread. There
is no Settled section, shelf or settle undo notice, the chat shows no
"Settled · Un-settle" line, and the `thread.settle` shortcut (`Mod+Shift+S`)
is gone. A phone row whose thread can be snoozed swipes to Snooze, which opens
the snooze times, and a full swipe does nothing; a scheduled row swipes to
Wake and a parked one to Unpark.
FirstMate archives a worker's thread through MCP (`t3_thread_organize`) when it
cleans the worker up; Settings › Archived threads still lists and restores
archived threads. One exception remains from before: the phone still offers
upstream's Archive, beside Delete, under a card's More menu.

This reverses the 11/16 choice ("Settle, never archive": "Archive is something
you do, and what I do is I settle."), which itself reversed the 11/14 choice to
drop Settled and archive instead ("we're still not gonna need settled").

Upstream's settle state and API stay on the server. A thread can still carry a
settled mark: the five top-level threads the captain had settled, those MCP
settles (`t3_thread_organize` still offers it), and the server's own
auto-settle, which settles a thread when its pull request closes, and on merge
or after inactivity when Settings › Auto-settle has those on (his are off; that
section stays as the switch for the server's behavior). No client of ours shows
the mark: a settled thread lists wherever it would otherwise go (pinned, the
inbox, Working, Scheduled, Parked or the crew tree), opens from search and the command
palette like any other, drags and moves within Active (the client un-settles it
first, keeping its place, since the server refuses to reorder a settled thread:
`reorderActiveThread` in `useThreadActions.ts` and `moveThread` in the phone's
`useThreadListActions.ts`), and gets the restart note like any coordinator. The
server still gives the mark upstream's effects: settling closes the thread's
terminals and runs its project's settle scripts, storage cleanup can count it,
it is not resumed after a usage limit (the limit banner and the phone's card
say so), it takes no new pull request watch, and new activity clears it.

The server does not advertise `shellOlderSettled`, so snapshots keep every
unarchived thread; with it, clients that opt in leave older settled threads out
of the list, to page them into a Settled shelf that no longer exists. Upstream's
older-settled search and reads stay and go quiet.

The Scheduled and Parked rows, each with its count and chevron, are pinned to
the bottom of the thread list, just above the usage readout, Parked lowest, so
a long list scrolls under them instead of pushing them out of sight. Opening
one scrolls its rows into view.

The sidebar's shift guard, which drops a press on a row that just moved or
appeared without the user's input, leaves the pinned headers alone: they never
slides under the pointer, and its position as the guard reads it follows the
scroll, so a press on it after a scroll was dropped.

Code it touches, for syncs. Removed outright: upstream's Settle UI in
`Sidebar.tsx` (the Settled section, its older-settled paging, the
multi-selection Settle, settle drops and sweeps), `Sidebar.logic.ts` (the
`settled` section, settle drop plans and verbs), `Sidebar.drag.ts`,
`sidebar/SidebarListMarkers.tsx`, `sidebar/SidebarThreadRow.tsx` (hover Settle
and Un-settle, settled row and search-row styling), `threadActionMenu.logic.ts`,
`useThreadActionMenu.ts`, `useThreadActions.ts` (settle, un-settle and their
undo), `chat/useThreadLifecycle.tsx` (the Settled line and the shortcut),
`CommandPalette.tsx`, `CommandPaletteThreadActions.tsx`,
`ThreadStatusIndicators.tsx`, `showThreadUndoNotice.ts`,
`sidebar/SidebarThreadUndoNotice.tsx` and `settleAndAdvance.ts` (deleted) in
`apps/web/src`; the `thread.settle` keybinding in
`packages/contracts/src/keybindings.ts`, `packages/shared/src/keybindings.ts`
and `KeybindingsSettings.logic.ts`; the settle undo plan in
`packages/client-runtime/src/state/threadUndo.ts` and the settled inputs of
`isThreadWokeUnseen` and `coordinatorGroupSlot`; on the phone,
`threadListV2.ts`, `thread-list-v2-items.tsx`, `home/thread-swipe-actions.tsx`
(a row may have no swipe, and the main swipe button can open a menu),
`home/useThreadListActions.ts`, `ThreadArrangementSheet.tsx`, `threadOrder.ts`,
`HomeScreen.tsx`, `ThreadNavigationSidebar.tsx`, `ThreadDetailScreen.tsx`, the
pull request agent menus, and `state/olderSettledShelf.ts` (deleted; its thread
count moved to `state/project-has-threads.ts`). Upstream's tests of Settle are
dropped or trimmed to what the fork keeps: the settle-and-advance and settled
pagination cases in `Sidebar.browser.test.tsx` (#46745) go, as does
`state/olderSettledShelf.test.ts` on the phone, and the held-key and open-menu
shortcut cases in `chat/useThreadLifecycle.browser.test.tsx` cover Pin only. On
the phone, upstream's auto-settle menu and secondary settle swipe in
`thread-list-v2-items.tsx` and the "Settled" submenu in the pull request agent
menus stay out. Upstream's hover
on a boring sidebar folder row pairs Snooze with Settle (#46765); the fork keeps
the Snooze half (`variantAction === null` where upstream checks `"settle"`), and
`hideHoverActions` still hides it. Left out on the server:
`shellOlderSettled` in `ServerEnvironment.ts` and `ws.ts`. The fork's own parts:
no Archive thread in the web menus (`threadActionMenu.logic.ts`, with its
handler gone from `useThreadActionMenu.ts` and the Archive confirmation setting
from `SettingsPanels.tsx`); the Scheduled and Parked headers' sticky classes
and `toggleShelfAndReveal` in `Sidebar.tsx`; the drag projection in
`Sidebar.drag.ts`, which leaves the pinned headers where the browser put them;
and `readTops` in `Sidebar.shiftGuard.ts`, which skips sticky rows.

Since 0.1.14 upstream's phone has a multi-selection bar whose main button is
Settle, Un-settle or Archive. Here Pin leads (Unpin when every selected thread is pinned),
the More menu offers the other, and there is no bulk Settle, Un-settle or
Archive: `BulkPrimaryThreadAction` in
`packages/client-runtime/src/state/threadSelection.ts` and
`features/threads/ThreadListSelectionBar.tsx`. Upstream also moved the
phone's drag order into `client-runtime/src/state/threadOrder.ts`, whose move
targets include `"settled"`; the phone's `threadOrder.ts` narrows
`ThreadMoveDestination` to Pinned and Active. Upstream's trial phone app,
`apps/mobile-nitro` (not shipped by the fork), has the same Settle actions
removed so it builds against the fork's runtime; its Settled section and
Auto-settle settings remain.

Upstream's thread groups (Labs, off by default; #51000) come in without Settle:
a group heading's menu offers Pin and Unpin group, Snooze and Wake (Unpark in
Parked; no Pin there, since pinning wakes a snoozed thread) but no Settle or
Reopen group, and has no settled count or paging
(`sidebar/SidebarThreadGroup.tsx`, whose `canTriage` replaces upstream's
`canSettle`); group drops and the Working rule run over the fork's sections, where a
grouped thread stays with its group in Active rather than moving to Working
(upstream's #51571, applied to the fork's `partitionSidebarThreads`, which
calls upstream's `placePinnedGroups` itself because it does not use
`partitionThreadList`; the Sidebar browser test "sidebar thread groups" guards it),
and crew rows stay in the crew tree, never under a group heading. Upstream's
change that keeps a pinned thread's Active position when a settle is undone
(#50606, `threadUndo.ts`) stays out with the settle undo.
Upstream's rule that groups list above ungrouped threads (#51400) is copied by
hand into the same `partitionSidebarThreads` and into the phone's
`threadListV2.ts` for Active, Working, Scheduled and Parked; Pinned keeps the
order of its pins. Groups in Scheduled and Parked start collapsed (#51376).
The sidebar's right-click menu is upstream's `buildSidebarThreadMenuItems`
(`components/threadActionMenu.logic.ts`) without Settle, Un-settle and
Archive, and with the fork's Alert my phone and Read replies aloud after Pin.
Upstream keeps snooze-and-advance (#52810: snoozing from the title menu or the
command palette moves to the next thread) in `settleAndAdvance.ts` beside its
settle half; here only the snooze half exists, in `apps/web/src/snoozeAndAdvance.ts`.

### Snoozing a worker tells FirstMate

When the captain snoozes or wakes a crew thread (the membership the
[message box](#reply-box-goes-to-firstmate) uses), the server posts one
ordinary user message to its coordinator once the client's command commits,
sent the way that box sends: queued behind a running turn, or starting one when
the coordinator is idle; the worker gets nothing. FirstMate keeps its records
of the workers in step that way. The message reads:

```
**Snoozed · <worker thread title>**
kept-thread: <worker thread id>
thread-action: snoozed until <ISO 8601 UTC, seconds>
```

The action line is just `snoozed` when the snooze is indefinite, and a wake
sends `**Un-snoozed · …**` with `unsnoozed`. Every client command sends it,
from any client, the phone's included: snooze and wake, and a pin, which wakes
the thread it promotes. So the menus, a multi-selection (one message per
thread, as FirstMate's reader takes one worker per message), the chat's Wake
now, dragging a thread out of Scheduled or Parked, and Undo all send it. Only client
commands send it, so a snooze or archive made over MCP (FirstMate's own) or by
the server's sweeps (a snooze waking on time or on new activity) never echoes
back, and neither does waking a snooze that usage-limit recovery set, whose
start sent nothing either. Threads that are not crew, and FirstMate's own
thread, send nothing. A failed send is only logged; the snooze itself stands,
and a retried command sends no second note. Settling sent the same kind of
message (`**Settled · …**`, `**Un-settled · …**`) until Settle was removed.

Code: `dispatchWithCrewActionNote` in
`apps/server/src/orchestration-v2/CrewActionNote.ts`, called from the client
intake (`ThreadMessageIntake.dispatchCommand`).

FirstMate half, in the FirstMate fork:
[Reply on a worker's thread](https://github.com/dascapytal1559/firstmate/blob/main/FORK.md#reply-on-a-workers-thread).

Upstream: partly. Settle, Un-settle and the Settled section are upstream's
([#4026](https://github.com/pingdotgg/t3code/pull/4026)), and the fork takes
them out.

## Parked and Scheduled

Every snooze menu starts with Park: the thread waits with no return time until
you unpark it or something new happens on it. A snooze with a time is
scheduled. The sidebar and the phone list them apart: Scheduled, soonest wake
first, above Parked, where Snoozed used to be.

<img src="media/park-menu.jpg" width="420" alt="A thread's right-click Snooze submenu with Park first, above upstream's timed options and Custom…">

The captain wants to snooze a thread without picking a return time ("I want
the default snooze to be indefinite snooze"), and later named it: "parked =
indefinitely snoozed, park is just more natural for me to say. snoozed with a
time should be treated as 'scheduled'". Upstream added the same choice in its
0.1.14 nightly, stored the same way, as a wake time no clock reaches
(`9999-12-31T23:59:59.000Z`), but lists it last as Indefinitely. The fork
calls it Park and keeps it first in every snooze menu (the card's context
menu, a multi-selection's menu, the hover button upstream shows and the mobile
app's swipe menu), above upstream's presets and Custom…, which all stay
(`indefiniteSnoozePreset` in `resolveSnoozePresets`,
`packages/client-runtime/src/state/threadSettled.ts`). Settings › Snooze
options still edits only the timed presets.

Only the words change for a parked thread; the data stays a snooze
(`snoozedUntil`). A parked thread offers Unpark where a scheduled one offers
Wake: its row, menus and swipe offer Unpark, its chat says "Parked ·
Unpark", its failure toasts and Undo notice say park, and a usage-limit resume
armed on it says it resumes when you unpark it (checked before upstream's
past-tense "Reset" copy, in `UsageLimitRecoveryBanner.tsx` and the mobile
`UsageLimitRecoveryCard.tsx`). Its row keeps upstream's `∞` countdown. It stays
in Parked until someone unparks it, or until whatever already wakes a snoozed
thread wakes it: a new message, a question or approval it raises, a failure,
or pinning. Parked lists the latest parked first, as its threads share one
wake time.

The marker and its check live in `packages/contracts/src/indefiniteSnooze.ts`
(`INDEFINITE_SNOOZE_UNTIL`, `isIndefiniteSnooze`), where the server can use
them too; upstream keeps its copy in `threadSettled.ts`, which the fork removes
in favour of the contracts one. MCP's `t3_thread_organize` with
`action: "snooze"` and no `snoozedUntil` snoozes indefinitely (upstream refuses
it), and thread reads report an indefinite snooze as
`snoozed: true, snoozedUntil: null`. The note to FirstMate keeps its
`snoozed` action line, which FirstMate reads.

For syncs: keep Park first in `resolveSnoozePresets`, one definition of the
marker (the contracts one), and the MCP default and read in
`toolkits/thread/handlers.ts` and `threadSnooze` in `OrchestratorMcpService.ts`.
The split is `resolveSidebarThreadSection` in `Sidebar.logic.ts` and
`buildThreadListV2Items` in the phone's `threadListV2.ts`. Scheduled keeps
upstream's Snoozed open state (`t3code:sidebar:snoozed-expanded`, the phone's
`threadListSnoozedShelfExpanded`); Parked has its own
(`t3code:sidebar:parked-expanded`, `threadListParkedShelfExpanded`).

Upstream: partly. Since its 0.1.14 nightly it offers Indefinitely last in the
menu, with the same stored value, and lists every snooze in one Snoozed
section; it has no MCP default or `null` read.

## Quiet workers, quiet wakes

Only your own threads alert you: FirstMate's workers stay silent, and
FirstMate's thread sounds only when you started the turn or FirstMate says it
needs you.

T3's thread alerts are the sound, toast and desktop notification chosen under
Thread notifications in Settings (off by default), and the paired phone's
alerts. In the fork they come only from a top-level thread: one that is nobody's
crew, subagent or side chat.

A thread launched as crew (it has a `crewOf`) raises no alert of any kind and
is not published to the phone, in any project and however it is grouped:
snoozed, or after its coordinator is archived or gone. That covers its
approval, input and failed states as well as its turn ends, because its
coordinator answers for it: FirstMate watches its workers for a pending
question or approval and brings what needs the user to its own thread. A
subagent's or side chat's request shows on its parent, as upstream has it, so
it alerts only when that parent is top-level. A worker launched without a
parent is an ordinary thread to T3 and alerts as one.

On a pinned coordinator, a turn alerts at its end only when the user's own
message started it or was sent into it. Every other turn ends quietly:
background work reporting in, a delegated task finishing, T3's restart note, or
a message another agent sent. When such a turn needs the user, the agent calls
`t3_thread_update` with `action: "alert_when_done"` (no `threadId` means its own
thread) while the turn runs, and that turn's end then alerts as usual. The call
fails with `run_not_found` when the thread has no running turn, and it cannot
be taken back. The thread stores the turn as `alertRunId`, which does not count
as activity. Clients detect the action by `alert_when_done` in the tool's
`tools/list` `action` enum. Approval, input, request, failed and usage-limit
states alert on a coordinator as on any other top-level thread.

While the mode includes sound, **Sound for** chooses which alerts play it:
Every thread (the default) or FirstMate only. With FirstMate only, FirstMate's
main thread still sounds, and every other alert, including review guide runs,
still shows its toast or notification, silently. The phone's alerts are not
affected.

Upstream has no crew, so every listed thread is the user's own and alerts.
It also alerts whenever any thread's background work reports its end: a
terminal wake ("Command … finished") alerts at once, and a progress wake alerts
after a 5-second grace when no other turn follows (#32520), so the user hears
when unattended work finishes. The fork departs because a coordinator's
workers report to it, not to the user, and its own automatic turns are
supervision, not the user's work: FirstMate's thread runs thousands of turns,
most of them such wakes, and upstream would alert at the end of each. Other
top-level threads keep upstream's behaviour.

Code: `isTopLevelThread` and `latestRunEndsQuietly` in
`packages/shared/src/agentAwareness.ts`, used by the web and desktop gate
(`apps/web/src/components/ThreadNotificationCoordinator.tsx`) and the phone
relay; `isSupervisionRunForShell` and its SQL mirror `isSupervisionShellRun` in
`apps/server/src/orchestration-v2/ProjectionStore.ts`, which put
`latestRunSupervision` on the thread shell; `alert_when_done` in
`apps/server/src/mcp/ThreadMetadataMcpService.ts`; and the
`notificationSoundScope` client setting, read by `alertPlaysSound` in
`apps/web/src/threadNotifications.ts`.

FirstMate half, in the FirstMate fork:
[Alerts only when needed](https://github.com/dascapytal1559/firstmate/blob/main/FORK.md#alerts-only-when-needed).

Upstream: none.

## Tidy instruction line

FirstMate's fixed "instruction waiting" line to a worker shows as a short
**FirstMate · New instruction** card instead of the raw command.

When FirstMate has a new instruction for a worker, it sends the worker one
fixed line (`: Firstmate instruction waiting: list "$FM_TASK_INBOX"/*.msg …`,
written by `fm_task_inbox_doorbell_line` in FirstMate's
`bin/fm-task-inbox-lib.sh`). In the worker's thread that card now reads
**FirstMate · New instruction** instead of "Agent" and the raw line; expanding
it shows the line as sent. The queued-runs control labels a queued doorbell the
same way. The worker's next step, reading the inbox file, already shows the
instruction itself.

Upstream shows text another agent sent exactly as sent, folded to its first
line under the sender's thread title or "Agent", so the user sees what the
agent was told. The fork departs only for this one line: it is a mechanical
pointer with the same words every time, so showing it says nothing. Only the
display changes; the stored message and what the provider receives are
untouched. The match is the whole line, so a message that merely mentions it
is shown as usual. The mobile app's thread card and queue label it the same
way. Code: `resolveAgentMessageFold` in
`packages/client-runtime/src/userMessage.ts`, used by
`TimelineUserMessageRow.tsx` and `QueuedRunsControl.tsx` in
`apps/web/src/components/chat/`, and by `AgentMessageFoldHeader` in
`apps/mobile/src/features/threads/ThreadFeed.tsx` and `QueuedRunSender` in
`apps/mobile/src/features/threads/ThreadQueueControl.tsx`. If FirstMate changes
the line, change the pattern with it.

Upstream: none.

## A fresh start really ends the old one

Starting FirstMate fresh (`/clear`) always ends its old session, even a busy
one, so two FirstMates never run side by side.

Upstream closes the previous provider session on a fresh start (`/clear`, or
`t3_thread_send` with `freshContext`) only when it has no background work, and
leaves a busy one running: a queued fresh start leaves it up, and one sent to an
idle thread is refused. FirstMate's main session always has background work
(its worker monitor), so its old session kept running beside the new one. It
held FirstMate's session lock and went on dispatching and merging, and its
replies no longer reached the thread.

On a pinned coordinator that is not crew (`isPrimaryCoordinator`), a fresh start
now closes the previous session even when it is busy, ending its process and
background work before the new session's first turn. FirstMate's own records
carry anything it left mid-way to the new session. A fresh message still queues
behind a running turn as before. Every other thread, secondmates included,
keeps upstream's behaviour. Since 0.1.15 upstream itself ends a busy old
session on every queued fresh start that is not a scheduled run (#51118), which
covers FirstMate's queued `/clear`; upstream still leaves a busy old session
running on a scheduled task's queued fresh start, and refuses a fresh start
sent to an idle thread whose old session is busy. Code: `retiresBusySessions`
and its two uses in `apps/server/src/orchestration-v2/Orchestrator.ts` (the
queued start, beside upstream's rule, and `message.dispatch`).

FirstMate half, in the FirstMate fork:
[Fresh sessions take over](https://github.com/dascapytal1559/firstmate/blob/main/FORK.md#fresh-sessions-take-over).

Upstream: none.

## Auto clearing (cold clear)

A project can opt its threads into a fresh session once they go cold; the
history stays on screen.

Upstream never drops a thread's context on its own: a fresh session is the
user's `/clear` or a caller's `freshContext`, and for a large thread whose
prompt cache has expired it offers compaction, which keeps a summary. That suits
threads whose conversation is the only record of the work. A project can opt its
own threads in (**Settings → Projects → Fresh session after quiet**, or
`clearAfterQuiet` on `t3_project_update`): `"cache"` clears when Claude's prompt
cache has expired, and a number clears once the thread has been quiet that many
minutes, on any provider. `null` turns it off. It suits a standing agent such as
the life log, whose messages stand alone, or a search thread that needs no
earlier context after a few minutes. Crew, secondmate and delegated threads stay
out even then, since their context is another agent's work, and so do forks,
side chats and subagents, which hold their parent's context only in the session
a clear would drop. Every other thread keeps upstream's behaviour. A pinned
agent (FirstMate's main thread, Albert) with this set also starts the new
session itself once cold, without waiting for a message (see
[Agent context choices](#agent-context-choices)). FirstMate's main thread has no
rule of its own: it compacts before its cache expires unless its project says
otherwise (see [Project idle compaction](#project-idle-compaction)). For a
Claude thread this relies on Compact idle threads being set to Never.

The check runs when a run is about to start, at the two places a run starts, so
every client and route is covered, the stock phone app included. It starts the
run exactly as an armed `/clear` does, which also retires the old session; that
path opens a new native session on every provider. Cold on cache expiry means
the newest usage of the Claude session the run would resume reports a cache
expiry at or before now; a request served fully from cache reports none, so its
time plus one hour, Claude's longest cache lifetime, stands in. Only Claude
reports an expiry, so the cache choice never clears another provider's thread:
xAI documents no fixed cache lifetime for Grok, and OpenAI's depends on the
model and retention policy, which Codex does not report. Cold after quiet means
no run on the thread has started or ended for that many minutes. Either way it
applies only when the run stays on the same provider, and only to a session
whose newest usage is at least 130k (`NEW_SESSION_COLD_MIN_TOKENS`, beside
compaction's 200k floor): FirstMate starts a session at about 50k, so a new one
below that frees little. Only Claude and Codex report usage; a session on
another provider has no size to hold to the floor and clears as before. A
message from any client or over MCP, T3's restart note and a scheduled task
begin an exchange. These continue the old session instead: a steer (also one a provider declined or a
restart requeued, which keeps its follow-up mark on the queued run), anything
while a run is active or a question or approval is pending, `/compact`,
`/logout` and `/goal`, every other wake (background work, a delegated task or a
pull request watch reporting in, and any wake the old session buffered), the
continuations after a restart, a usage limit or a manual Continue, and any start
while the old session still has background work running. An armed `/clear`, or
a pending fork or merge-back, leaves the start as it is. Inputs on one thread
run one at a time, so two that arrive together give one fresh session, and the
second continues it. A cold scheduled task's session becomes the thread's
conversation, unlike a fresh-session schedule's side conversation. The divider
reads "New session · cache expired" or "New session · quiet 10 min", above a
message or the restart note. The quiet mark travels in its own field,
`freshContextQuietMinutes`, because clients reject a turn item whose
`freshContextReason` holds a value they do not know; a pinned agent's start
past its new-session point (see [Agent context choices](#agent-context-choices))
is `freshContextFull`, "New session · context full". The stock phone app drops
both marks, and the fork's phone app shows a plain "New session" for a quiet
clear. If Compact idle threads is turned on, its "When you return" compaction
runs first, reloads the session and leaves it warm, so a cache clear does not
happen.

**Start a new session** in a pinned agent's context window popover (and the
phone's context sheet) sends `thread.session.rotate`. That command becomes a short
system note, "T3 started a new session for this thread…",
whose run starts fresh as an armed `/clear` does however warm the cache. The new
session ends the old process, and FirstMate's worker monitoring with it, so the
note makes this turn FirstMate's real session start: if its startup summary
shows anything waiting under WAKE QUEUE, it runs `bin/fm-wake-drain.sh`, handles
what that shows and acknowledges it. It is refused while
the agent is busy (a run, a queued message, a question, a fork or merge-back, or
a pending restart); a turn that has ended but whose checkpoint is still being
saved is not busy, and the note queues behind the save. The note's run counts as supervision on any pinned agent, so
its end makes no sound, notification, toast or badge in any notification mode,
and the relay does not push it. **Compact context** steps back to a link below
it there. Other threads keep their popover.

Code: `coldClearRule` in `apps/server/src/orchestration-v2/ColdClear.ts` and
`startsFreshSession` in `SessionRotation.ts`, called where
`startNextQueuedRun` and `message.dispatch` start a run in `Orchestrator.ts`;
`dispatchSessionRotate` in `Orchestrator.ts`;
`freshContextReason` and `freshContextQuietMinutes` on user-message and
notification turn items in `packages/contracts/src/orchestrationV2.ts`; and
`FreshSessionRow` in `apps/web/src/components/chat/V2LifecycleRow.tsx`. The
project's setting is the `clear_after_quiet_json` column, added by
`apps/server/src/persistence/forkSchema.ts` like `agent_name`; it replaced
`cold_clear_min_tokens`, a size floor, and a project that had one set now
clears on cache expiry.

FirstMate half, in the FirstMate fork:
[Pointer to the previous dialog](https://github.com/dascapytal1559/firstmate/blob/main/FORK.md#pointer-to-the-previous-dialog).

Upstream: none. It offers compaction, which keeps a summary.

## Project idle compaction

A project can set its own **Compact idle threads** mode (**Settings → Projects
→ Compact idle threads**, or `idleCompaction` on `t3_project_update`):
`"default"`, `"onReturn"`, `"beforeCacheExpires"` or `"off"`. Upstream sets the
mode for the environment and lets each Claude instance override it; the fork
puts the project's choice first, so a thread resolves project, then instance,
then environment, and `"default"` (or no value) skips to the next. It exists
because a standing agent such as Albert moves between Claude accounts that other
agents share, so neither upstream level can turn compaction on for it alone.

FirstMate's main thread (`isPrimaryCoordinator`) compacts before its cache
expires whatever the instance and environment say, unless its own project picks
a mode, so the user's next message lands on a warm, smaller context, unattended
overnight included. The compaction keeps upstream's guards: it waits for the latest run
to complete, never runs while a question, a merge-back or background work the
turn started (a command, monitor or subagent) is pending, compacts at most once
per idle spell, and the orchestrator drops it if a run or a delegated result
lands before it starts. A server restart forgets a waiting timer, but T3's
restart note gives FirstMate a run whose end arms it again. Secondmates follow
the settings like any other thread. Only the server's before-expiry timer reads
this; the "When you return" chip and Claude's resume dialog follow the settings.

Every reader of the mode takes the project's: the server's before-expiry timer,
Claude's own resume dialog (through the turn's runtime policy, like
[Lean Claude startup](#lean-claude-startup)), and the web and phone "When you
return" chip. The minimum context and lead time are upstream's.

With [Auto clearing](#auto-clearing-cold-clear) the two settings do not
interact; each acts on its own clock. "Before the cache expires" sends
`/compact` while the cache is warm, so a thread with Fresh session after quiet
off keeps one compacted session indefinitely. With a clear also set, the
compaction comes first and counts as a run, so the thread clears only once it
goes cold again after it: when the compacted session's cache expires, or that
many quiet minutes after the compaction.

Code: `resolveIdleCompaction` in `packages/contracts/src/settings.ts`,
`threadIdleCompaction` in `packages/shared/src/agentContextPolicy.ts`,
`ProjectIdleCompaction` in `packages/contracts/src/project.ts`, the
`idle_compaction` column added by `apps/server/src/persistence/forkSchema.ts`,
and `IdleCompactionService.ts`.

Upstream: environment and per-instance modes only. Since its nightly 20261210
(0923c44090) a thread that a scheduled task continues compacts right after the
run, under any mode but `"off"`, when the next run would miss the cache; that
reads the same resolved mode, so a project set to `"off"` opts out.

## Agent context choices

A pinned agent's context window popover (and the phone's context sheet) shows
what happens when its context fills and when its cache goes cold, and sets it.
A pinned agent is a listed, pinned top-level thread that is not crew, such as
FirstMate's main thread or Albert's (`isPinnedAgentThread`). Other threads keep
their popover. The box adds no store of its own: it reads and writes the
agent's project settings, and says so under the choices.

- **When context fills**: Compact (Claude's own auto-compact, at the point the
  adapter reports) or New session (`clearBeforeAutoCompact`, **Settings →
  Projects → New session before auto-compact**).
- **When the cache goes cold**: Compact (Compact idle threads "Before the cache
  expires"), New session (Fresh session after quiet) or Nothing. Leaving
  Compact sets Compact idle threads to Never, so the "When you return" offer is
  off too; a quiet time already set stays.

A new session can only start between turns, so with New session the server
starts one at the end of a turn that leaves the context past Claude's
auto-compact point less a margin of 30k. With Claude's default 400k window that
point is 367k, so the new session starts past 337k. The margin is room for one
more turn: on FirstMate's thread 95% of turns past 150k grew the context by
under 26k (5,692 turns, December 2026). A turn T3 itself starts on a session
already past that point (a message, the restart note, a scheduled task) starts
fresh too, through the same check (`sessionRotationReason`) as the turn end and
the cold clear; the agent's own wakes begin inside Claude, so only their end is
caught.

The 5% of turns that grow more than 30k used to cross Claude's point, so New
session also moves Claude's point out: the runtime policy carries
`newSessionWhenContextFull`, and the Claude adapter sets
`CLAUDE_CODE_AUTO_COMPACT_WINDOW` to 467k for that agent, so Claude compacts at
434k, 97k past the new-session point (p99 turn growth is 64k). It does so only
where Claude would pick its own window: a window set on the instance, in a
settings file or in the env stays the user's. The new-session point stays at
337k under T3's window rather than following Claude's point out. Agents set to
Compact keep Claude's default.

The point is Claude Code's own answer. Claude Code compacts 33k short of its
auto-compact window, and since 2.1.334 that window for the 1M models is a size
its server tunes per model (400k on every current model, December 2026) and
pins at a session's first request, so no settings file shows it. Upstream's
adapter works the point out from the settings and env instead, and said 967k.
The fork's adapter asks Claude Code (`getContextUsage`) once per turn, when the
turn's first request reports usage, and reports its threshold, or
`autoCompactOff` when it says auto-compact is off, with the window it reports
as the context meter's 100%; a CLI that cannot answer keeps upstream's
settings-based point. Code: `claudeReportedCompactPoint` and
`askCompactPoint` in
[ClaudeAdapterV2.ts](../apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts).

Both new sessions send the same note as Start a new session, and start only
when idle compaction could: the latest run completed on the current session, no
question, approval, merge-back or background work it started is pending, no
message is queued, and the orchestrator drops the request if a run or delegated
result landed first. The request names the run it was decided on
(`whenIdleAfterRunId`): a run counts as complete before its turn-end checkpoint
capture commits, and commands see it as still working until then, so that run's
own capture is not work that landed, and the note queues behind it. A drop is
not recorded as the command's receipt, so the same command id can try again
(`OrchestratorIdleWorkLandedError`; idle compaction drops the same way).
Before both, every context-full new session was dropped this way and its retry
only replayed the drop. One rotation's note never starts another. The
cold-cache one fires when the cache expires, or after the quiet time, like the
at-message cold clear; when Compact idle threads also applies, compaction comes
first and the box shows Compact.

Code: `packages/shared/src/agentContextPolicy.ts` (threshold, what each choice
reads and writes), `SessionRotation.ts` and `SessionRotationService.ts` in
`apps/server/src/orchestration-v2/`, `AgentContextPolicySection.tsx` on web and
phone, and the `clear_before_auto_compact` column added by
`apps/server/src/persistence/forkSchema.ts`.

Upstream: none.

## Fresh start on a model change

A pinned agent can start a new session when its model or account changes,
instead of carrying its conversation over. The choice sits in the model picker:
**When you change model: Keep the conversation** (the default) or **Start
fresh**.

<img src="media/model-picker.jpg" width="556" alt="The model picker: one open section of Claude models, effort beside it, and a row above the footer reading When you change model, Keep the conversation or Start fresh">

Upstream hands the conversation to the new model: the same session on the same
account, a written summary on another. FirstMate's own records carry its work
to any session, so for it that only costs tokens. `clearOnModelChange` on the
project turns the new session on (the picker, **Settings → Projects → New
session when the model changes**, or `t3_project_update`). It reaches the
project's pinned agent threads only (`isPinnedAgentThread`), and the picker
shows the row only there. Changing only effort is not a model change.

The pick waits. `modelPick` on the thread holds it, and the thread's own
`modelSelection` stays what the live session runs, until a message or a
notification opens the new session. So picking back before then changes
nothing, and the pick survives a restart. The composer shows the `/clear`
notice while one waits; its ✕ picks the old model again. The new session is the
one `/clear` starts (`startsFreshSession`), with no summary and no replay, and
it ends the old session even when that is busy.

- **A turn is running**: it finishes on its own model. The next message queues
  for the new session instead of steering. Sending a queued message now, or a
  steer over MCP, still joins the running turn, on that turn's model.
- **Messages already queued**: they all run in the one new session. Input that
  belongs to the old conversation (a restart note, a usage-limit retry, a
  steer's follow-up) still runs in the old session and leaves the pick waiting
  (`keepsModelPick`).
- **Rolling back** past the change is refused, as past any new session.

Clients read the picked model through `threadNextModelSelection`, never
`modelSelection`, or they show the old model while a pick waits. `apps/mobile-nitro`
is not changed: it still shows the session's own model until a run starts on the
pick.

Code: `modelPickStartsFresh` in `packages/shared/src/agentContextPolicy.ts`,
`SessionRotation.ts` and the pick rules in `Orchestrator.ts`
(`apps/server/src/orchestration-v2/`), `ModelChangeSetting.tsx` and
`useWaitingModelPick.ts` on web, `ThreadSettingsSheet.tsx` and
`FreshSessionNotice.tsx` on the phone, and the `clear_on_model_change` column
added by `apps/server/src/persistence/forkSchema.ts`.

Upstream: none.

## One open section in the model picker

The model picker opens one section at a time, at the model in use, with less
space between rows.

Upstream folds each section on its own, so several stand open and the list grows
long. Here opening one closes the other: on the phone the providers, and the
backends inside one; on the desktop, where the rail picks the provider, the
backends and the older models behind **Show more**, which are a long list of
their own. On the phone older models are a filter, and stay one. Search and
Favorites stay flat, so the phone's Favorites heading no longer folds.

The heading you press stays where it is while rows above it fold, as long as the
list can scroll that far; otherwise the list ends at its top and the rows glide
there. The phone works out which it is before it folds anything: iOS would
scroll past the top to hold the heading, and a model refresh during the slide
back left a gap above the first one.

Rows are 28px on the desktop, 32px on narrow or touch screens, and keep the
44pt and 48dp touch sizes on the phone.

Code: `ModelPickerContent.tsx` and `modelPickerKeys.ts` in
`apps/web/src/components/chat/`, `ThreadSettingsSheet.tsx` and
`thread-settings-sheet-state.ts` in `apps/mobile/src/features/threads/`.

Upstream: none.

## Lean Claude startup

A project can start its Claude sessions lean (**Settings → Projects → Lean
Claude startup**, or `leanClaudeStartup` on `t3_project_update`): only T3's
own MCP server and the servers in the folder's own `.mcp.json`, and no skills
list. Each fresh session writes its own startup to the prompt cache, so for a
thread that starts fresh often (see [Auto clearing](#auto-clearing-cold-clear) above) this is a recurring
cost. On a copy of the life log's folder it cut a fresh session's first request
from 51.6k to 39.2k tokens, and what it writes to the cache from 18.9k to 6.5k;
the 32.7k before that is shared with every other T3 Claude session either way.

Everything it trims comes after that shared prefix, and keeping it shared is the
whole constraint: the tool block comes first in every request, so any change to
it means the first request reads nothing from cache and writes all of it. So:

- It passes `strictMcpConfig` with one MCP config T3 writes under its state
  directory (`claude-lean-mcp/`, owner-only) as `--mcp-config` (a path, so the
  folder's credentials stay out of argv): the folder's `.mcp.json` servers but
  those the user rejected for it (`disabledMcpjsonServers`), then the servers of
  the user's own `--mcp-config` launch argument, which win a shared name. That
  drops the user's other servers, plugins' servers and the claude.ai
  connectors. A folder server the user has not answered yet loads, since an
  explicit config skips Claude Code's approval prompt. A malformed `.mcp.json`
  is skipped with a warning.
- The setting and that config are part of the live process's reuse key, so
  turning it on or off, or a change to the config, starts a new Claude process.
- T3's own server stays: two of its tools load up front into the tool block.
  So do the MCP servers set in T3 for every agent (upstream's, since its 0.1.14
  nightly), which reach Claude the same way.
- The skills option keeps three skills, not none: Claude Code writes a hidden
  skill's text into any built-in tool whose description names it (with no
  skills the Workflow tool grows from about 5k to 23k characters). If a Claude
  Code update ties another tool to another skill, add it to
  `CLAUDE_LEAN_STARTUP_SKILLS`.

Only the Claude adapter reads the setting. Code:
`makeClaudeQueryOptions` and `leanClaudeStartup` in
`apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts`; the project
flows to it through `RuntimePolicy.ts`.

Upstream: none.

## Lean T3 instructions

A project can give its pinned coordinator a shorter set of T3's own
instructions (**Settings → Projects → Lean T3 instructions**, or
`leanT3Instructions` on `t3_project_update`). FirstMate's main thread uses it:
it never edits a project itself, its workers drive phones, its guard refuses T3
delegation, and it opens no pull requests. So the coordinator gets no folder
list, no device block, no delegation guidance (the `delegate_task` and native
subagent rules) and no pull-request linking. It keeps everything else: the
runtime note, the thread, environment and secret-request lines, visuals and
preview, and on Claude the background-wait and text-the-user notes.

Only the project's own coordinator (`coordinator` on the thread, with no
`crewOf`) gets it, so workers, side chats, subagents, delegated threads and a
crew coordinator such as a secondmate, which delegates, keep the full set. On
FirstMate's Claude thread it cut T3's added text from 10,933 to 3,712
characters. The setting is part of Claude's live process key, so a change
starts a new process.

It reaches every provider through the shared builders in
`packages/provider-core/src/server/runtimeInstructions.ts` and
`orchestrationInstructions.ts`, which read `leanT3Instructions` from the runtime
policy `RuntimePolicy.ts` resolves. Pi keeps the full set: its instructions are
baked into the extension it loads once.

Upstream: none.

## Folder MCP servers on Antigravity

An Antigravity thread gets the MCP servers in its folder's `.mcp.json` besides
T3's own, as a Claude thread does. Antigravity reads no project MCP config, so
without this an agent that works through a project server lost it on Gemini.

T3 reads the file in Claude Code's format (stdio, http and sse entries, headers,
`${VAR}` and `${VAR:-default}`) and passes its servers when the session starts,
loads, resumes or forks. An absent file means none; an invalid file or entry is
skipped with a warning that names no values; an entry cannot replace T3's own
`t3-code` server. Since its 0.1.14 nightly upstream drops http entries for an
ACP agent that does not advertise http MCP; Antigravity does, as T3's own server
reaches it over http. Code: `readProjectMcpServers` in
`packages/provider-acp/src/server/projectMcpServers.ts`, which other ACP drivers
can use, and `makeRuntime` in
`apps/server/src/orchestration-v2/Adapters/AntigravityAdapterV2.ts`.

Upstream: since its 0.1.14 nightly 20261203 (#47994) an Antigravity thread also
gets the global MCP servers in `~/.gemini/config/mcp_config.json`, linked into
T3's private Antigravity profile. A folder's `.mcp.json` is still the fork's.
Since its nightly 20261209.5980 (#51858) T3 leaves out a server that profile already
loads, so a folder server with the same name as a global one gives way to the
global one.

## T3's tools say what they are

T3's MCP server sends one line of `instructions`: these are T3's own controls for
threads, projects, previews and devices, to use instead of clicking T3's window.
Codex shows a server's `instructions` as its tool group's description. Without
them Codex listed T3's tools with no description, and in probes GPT-6.1 Terra
chose screen control over them.

One string in `layerMcpTransport`
(`apps/server/src/mcp/McpHttpServer.ts`) is the smallest departure: it uses the
option `McpServer.layerHttp` already has and changes no tool or schema. A sync
must keep it under 250 characters, where Codex cuts it off. Other providers that
read MCP instructions get the same line.

Upstream: none. Its server sets no `instructions`.

## macOS Automation for agents

The macOS app declares Apple Events use, so a Codex agent under T3 can use
Computer Use. macOS holds T3 responsible for what its agents start. Without the
declaration it refuses their Apple Events with no prompt, and Computer Use fails
with `bootstrapTimedOut`.

Agents under T3 can now raise macOS Automation prompts naming T3 Code (Fork), one
for each app they try to control. Allow only the apps you want agents to control.

The change is the Apple Events entitlement and `NSAppleEventsUsageDescription` in
`scripts/build-desktop-artifact.ts`. The entitlement is only written for signed
passkey builds. The fork's normal build is unsigned, and the local install step
then signs it with `codesign --force --deep`, which applies no entitlement and
no hardened runtime. The usage description is what makes the prompts work.

Upstream: the same change, merged as
[#33869](https://github.com/pingdotgg/t3code/pull/33869). The fork no longer
carries a difference here.

## Model routing

![The Model routing page with made-up rules: kinds of work down the left, each joined by a coloured line to its model on the right](media/model-routing.png)

A page of its own, like Usage or Work, that answers one question: which model
does this kind of work? Work runs down the left, each model appears once on the
right, and a line joins them. Pointing at a row or a model, or moving to it with
Tab, lights up its lines and quiets the rest. A row opens the rule in full: when
it applies, how hard the model thinks, since when, and why, in the user's own
words where there are any. A model opens every kind of work it does. A rule that
needs the user's yes says so with a lock.

It opens from the sidebar's icon row or "Open model routing" in the command
palette. On the phone it is under Settings, Agents, and in the command palette,
with the same map and details. It is read-only on both: FirstMate owns the table
and sends it, and the user changes it by asking FirstMate.

The table is the first connected environment's that has one; on the web the
primary environment's comes first. With none sent the page says so.

The record, for FirstMate's side: `t3_routing_set` replaces the whole table,
which T3 keeps as `routingRules` in this environment's server settings, so it
survives a restart and reaches every connected client on the settings stream.
Input and result are both `{ rules }`; `[]` clears it. The default rule goes
first. `packages/contracts/src/modelRouting.ts` is the shape of a rule: a short
name for the work, one to four models with their app and effort, and optionally
a note, whether it needs the user's yes, when it applies, why (`quoted` for the
user's own words) and since when. Like `t3_environment_preferences_update` the
tool needs a full-access client or a live full-access caller thread, and refuses
a linked environment's caller.

T3 decides what a model is called, its colour and its emblem from its id, and
the order of rows and models, so that lines do not cross. All of that is in
`packages/client-runtime/src/modelRouting.ts`, shared by the web and the phone;
a new model family needs an entry in its `MARKS`, and gets a plain ring until
then.

Code: that file, `apps/web/src/components/routing/` and
`apps/mobile/src/features/routing/`. Shared files it touches, for syncs: the
`routingRules` field in `ServerSettings` and `ServerSettingsPatch`
(`settings.ts`), the tool in `mcp/toolkits/environment/`, its row in
`t3McpToolPresentation.ts` and `agentContextBudget.json`; on the web, the
sidebar item in `SidebarChrome.tsx`, `mainAppLocation.ts`, a command palette
item and `--font-serif` in `index.css`; on the phone, the route and sheet in
`Stack.tsx`, `workspace-overlay-routes.ts`, `settings-page-targets.ts`, the row
in `SettingsRouteScreen.tsx`, a command palette item and `--font-serif` in
`global.css`.

This page replaced the Bridge, a right-panel tab that held the routing table and
the user's objectives (removed 13 December 2026). Saved panel state lists open
tabs by kind, so its removal raised the storage version of `rightPanelStore.ts`
to 18 and of `closedViewStore.ts` to 4, which drops a saved Bridge tab. When
upstream reaches those numbers, take the next one.

FirstMate half, in the FirstMate fork:
[Model routing page](https://github.com/dascapytal1559/firstmate/blob/main/FORK.md#model-routing-page).

Upstream: none.

## Clean restarts

A restart of T3 waits until every running turn has finished and holds new
messages until after it, so nobody's work is cut off.

Whoever restarts T3 (FirstMate installing a build) first registers the restart,
so no new turn starts and nobody's message is cut off. While it is pending:

- No turn starts on any thread. A send from the composer, `t3_thread_send` or
  any other path queues on its thread, held, even on an idle thread; a steer
  queues instead of joining the running turn, a restart send or `/goal`
  queues without stopping it, and a queue resumed by hand is held again.
  Messages already queued are held too. Nothing is dropped. A workspace launch
  still prepares its worktree and is held when it would start. The one refusal
  is a fork's first message, which needs the immediate start path; promoting a
  queued message to a steer, or sending one now, is refused too, saying it
  sends after the restart.
- Turns already running finish normally.
- The web app and the phone show a notice naming the reason, with Cancel
  restart; the composer's send button reads as Queue, and neither offers Send
  now or Resume queue.

The restart's holds are kept apart from Stop's and failures': a run held for
the restart has `queueHeld: true` and `restartHold: true`. Only the restart
releases those, and a Stop during the wait takes the hold over, so that queue
stays stopped afterwards. After the restart, server start releases every
restart hold and each thread's queue runs in order with nobody acting; a cancel
releases them the same way. A send that races a cancel can still commit a
restart hold after the release sweep, so whatever writes one (a command's
commit or the queued-run start's own hold) re-checks afterwards and releases
the thread's restart holds when no restart is pending (`releaseStrayRestartHolds`).

MCP tools, on the environment toolkit. Request and cancel need a full-access
client or live full-access caller thread, and refuse a linked environment's
caller, like `t3_routing_set`; status needs only orchestration access.

- `t3_restart_request` `{ reason, causedBy?, fromThread? }` sets the request
  (`reason`: trimmed, 1 to 500 characters, such as `install build 0.1.8`), or
  replaces its reason, cause and origin when one is pending. `causedBy` is the
  prompt whose work the restart installs, checked like `t3_thread_launch`'s;
  the caller's own thread, or `fromThread` from a caller outside threads, names
  the thread of that work instead, and T3 stores where it counts by value (see [Phone vs computer split](#phone-vs-computer-split)). `requestedBy` is
  the caller thread's title or the MCP client's label. Returns the status below.
- `t3_restart_status` `{}` returns `{ pending, reason, requestedAt, causedBy,
  activeTurns, drained, serverStartedAt }`. `activeTurns` counts threads with a
  turn in flight (preparing, starting, running or waiting on a person), in any
  project, including the caller's own; `drained` is `pending` and
  `activeTurns === 0`. `reason` and `requestedAt` (ISO 8601) are null when
  nothing is pending. `serverStartedAt` (ISO 8601) is when this server process
  started, so it changes across the restart the request waited for (see the
  restart note under [Crew in the sidebar](#crew-in-the-sidebar)).
- `t3_restart_cancel` `{}` clears the request and releases its holds. Returns
  the status.

T3 never restarts itself: the requester polls `t3_restart_status` from outside
any turn until `drained`, then quits and relaunches T3. The pending request is
saved to `<stateDir>/restart-request.json`, so the next server start reads what
the restart was for (`restartedFor`) and removes the file; a cancel removes it
too. The held runs persist in the projection until that start releases them.
The restart note carries the request's `causedBy`. A restart continuation
counts where the cut turn counted: to the prompt a person typed, or to that
prompt's `causedBy`; only a turn with neither, in a thread with no cause of its
own, takes the request's. Code: `RestartRequestFile.ts`, `cutRunCause` in
`RestartContinuation.ts`.

Clients read it on the `subscribeRestartRequest` stream (`{ request: {
reason, requestedBy, requestedAt, causedBy? } | null }`) and cancel with
`server.cancelRestartRequest`. The web app follows only its primary
environment; the phone follows each thread's own environment
(`apps/mobile/src/state/restart-request.ts`, `RestartPendingNotice.tsx`).
Before the phone hid Send now, its queue sheet offered it on an idle thread
during a hold, and the server re-held the message without a word, so taps did
nothing until the cancel; the server now refuses that start instead.

Code: `packages/contracts/src/restartRequest.ts`, the `restartHold` run field
in `orchestrationV2.ts`, the two RPCs in `rpc.ts` (with their scopes in
`clientRpcPermissions.ts`, `RpcAuthorization.ts` and `RpcInstrumentation.ts`)
and `ws.ts`. In `Orchestrator.ts`: the request state and `requestRestart`,
`cancelRestart`, `restartStatus` and `releaseRestartHolds`; the gate in
`startNextQueuedRun`, `dispatchMessage` (idle threads queue, steers and `/goal`
stops queue) and `prepared-run.release`; the steer-promotion and Send now refusals;
`withQueueHold` at the release sites (unattended release, user send,
preparation retry, Stop, queue resume). The recovery kinds in
`ProjectionStore.ts` (also listed in `apps/server/scripts/migrate-dev-db.ts`,
so a copied dev database drops threads a restart would resume), the hold strip
in `ProviderRuntimeRecoveryService.ts`, the startup release in
`serverRuntimeStartup.ts`, the tools in
`mcp/toolkits/environment/` with rows in `t3McpToolPresentation.ts` and the
larger `agentContextBudget.json`; on the web, `useRestartPendingBanner.tsx`
(a notice in the composer's banner stack, above the message box),
`useRestartPending.ts` and the `restartPending` prop
of `ComposerPrimaryActions.tsx`.

FirstMate halves, in the FirstMate fork:
[Clean T3 restarts](https://github.com/dascapytal1559/firstmate/blob/main/FORK.md#clean-t3-restarts),
[Restart recovery](https://github.com/dascapytal1559/firstmate/blob/main/FORK.md#restart-recovery).

Upstream: none.

## One-line cards

Each sidebar thread is one line: project
icon, title, pin, status; account badges read 1, 2, 3 instead of the account's
initials.

<img src="media/one-line-cards.png" width="256" alt="Five one-line sidebar cards: each starts with its project's icon (a dashed speech bubble for No project, letter tiles for the others), then the title, then its age">

The captain wants each top-level thread on one line. On web and desktop, a
sidebar card outside the FirstMate group is one line: the project's icon (the
dashed speech bubble for a No project thread), then the title (or the project's
agent name), the pin when it is pinned, its running-subagent, terminal, pull
request and issue badges, then the status or age. It shows neither the project name, the model, the
environment nor the branch; the hover card and the screen-reader label still
name the project and the model.

Since its 0.1.14 nightly upstream lets you arrange a card's items over three
lines (**Settings → Appearance → Sidebar thread rows**). The fork's one-line
card is now only the fork's default arrangement (`DEFAULT_STORED_LAYOUT` in
`packages/client-runtime/src/threadRowLayout.ts`), so arranging works as
upstream's does and resetting returns to one line. Upstream's default is its
two-line card: project line, title line, environment line. FirstMate's crew
always use a fixed two-line arrangement (`FIRSTMATE_SIDEBAR_ROW_LAYOUT`),
whatever is arranged in Settings: the project line over the title, the model at
the title's end, nothing below; a project with an agent name follows the
arranged card instead. FirstMate's own card follows the arranged card, so it is
one line without the model by default ("Let's move desktop first mate to one
line as well. Omitting the model icons."), less the pull request badge on the
desktop, because over a long-lived session that badge only counts
up every pull request ever linked to the thread ("Let's drop this pull request
icon from the firstmate card"); its crew keep theirs, and the hover card still
lists the coordinator's. Code: the `layout` choice in `SidebarThreadRow.tsx`,
which drops the item with `withoutSidebarRowItem`.

The pin follows the title on any card whose top line holds the title ("Move the
pin icon to after the thread title both desktop and mobile"), on web, desktop
and T3 Fork. Upstream puts it straight after the project icon, before the
title, where it sat before rows could be arranged. To keep it beside the title
text, the title keeps its natural width and an empty filler takes the free
space, as upstream's own Spacer item does, so the badges after it still sit at
the right. On the desktop the host-pressure warning moves with it. Code: `pinFollowsTitle` in
`apps/web/src/components/sidebar/SidebarThreadRow.tsx` and `afterTitle` on the
phone's `ThreadRowLines`. Until 30 Nov a card with a
branch or diff also kept a line naming its environment. Upstream's arranged
rows have no diff item, and an item placed on a line always shows when it has
something to show, so that rule is gone: place Environment or Branch on a lower
line to see them.

T3 Fork's thread cards are upstream's two-line card (`MOBILE_DEFAULT_STORED_LAYOUT`,
also in `threadRowLayout.ts`), as the captain asked for the Workers section
([Phone home](#phone-home)); only the pin after the title and the agent name
differ.

Every row draws only the account the thread runs on now. Upstream draws up to
two greyed earlier accounts in front of it from `providerInstanceHistory`, to
show that a thread was handed from one provider account to another; here that
history stays in the hover card.

The account badge shows a number, and that applies app-wide on web and desktop,
not just in the sidebar: the composer's model picker, model lists, subagent bar,
lineage and timeline rows all show it. The number is the account's place among
its provider's accounts in Settings › Providers (default first, then as saved,
the order usage limits follow), so Claude, Claude2 and Claude3 read 1, 2 and 3.
Upstream's badge shows the first two letters of the account's name, and every
"ClaudeN" reads CL. A provider with one account shows no number, and an account
accent colour still tints the badge (upstream's main way to tell accounts
apart). Disabled accounts keep their number, but removing an account renumbers
the ones after it, and each environment numbers its own. Screens that print the
account's name beside its icon (the Settings › Providers card, Usage) show the
accent dot without a number, since the name is already there.

Upstream code it touches, for syncs: the two default arrangements above; in
`apps/web/src/components/sidebar/SidebarThreadRow.tsx` the `layout` choice
before `titleStretches`, the project name item (which shows `projectLabel`),
the coordinator and crew labels at the top of `statusNode`, and
`SidebarModelIcon`, which replaces upstream's `SidebarProviderStack` (upstream
draws earlier providers as an overlapped icon stack; the fork's rows draw only
the current account); `accountNumber` on
`ProviderInstanceIcon`, which replaces upstream's `badgeContent`, and on
`ProviderInstanceEntry`, set by the entry helpers in
`apps/web/src/providerInstances.ts` (`numberProviderAccounts`); and each badge
caller passing `entry.accountNumber`. The numbering is `providerAccountNumbers`
in `packages/shared/src/usageLimits.ts`; it groups registry agents by agent
itself, so web and the phone number by one rule. T3 Fork's badges read the same
numbers through `resolveProviderInstanceBadges` in
`apps/mobile/src/lib/providerInstanceBadges.ts`, and its `ProviderInstanceIcon`
takes `accountNumber` in place of upstream's initials; it keeps upstream's rows.
Leave
`resolveThreadProviderStack` and `providerInstanceHistory` as upstream has them:
mobile and the hover card read them.

Upstream: none.

## Agent names on cards

A project can carry an agent name (**Settings → Projects → Agent name**, or
`agentName` on `t3_project_update`; `null` clears it) for a standing agent such
as a life log. Its thread cards on web, desktop and the fork's phone app (T3
Fork; the App Store's T3 Code is upstream's) then show the agent name as their heading in place of the thread title, with no project line,
and screen readers hear the agent name followed by the real title. On web and
desktop the hover card keeps the real title and project, and folder rows keep the
thread title. The phone shows it on every thread row (arranged and snoozed
rows) and on drafts and queued tasks in that project; it has no setting
for the name. The column (`agent_name`) is added by
`apps/server/src/persistence/forkSchema.ts` after upstream's migrations rather
than by a numbered migration, which would collide with upstream's next id. Code:
`resolveThreadCardHeading` in `packages/client-runtime/src/threadCardHeading.ts`,
which both apps call; on the phone through `resolveThreadListV2CardHeading` in
`apps/mobile/src/features/threads/threadListV2.ts`, with the arranged rows'
project line taken from `projectName` on `ThreadRowItemContent`
(`thread-list-v2-items.tsx`).

Upstream: none.

## No repeated project name

A card whose title is its project's name leaves out the repeated project label.

By default this matters only for FirstMate cards, the one place a card still
has a project line (see [One-line cards](#one-line-cards)), but it holds for
any arranged card that shows the project name. When a
thread's title matches its project's name (ignoring case and surrounding
spaces), as for a standing thread named after its project, the card leaves the
project label out of its first line, which keeps the project icon, pin, status
and time. The title line is unchanged, and the hover card and screen-reader label
still name the project. Web and desktop only. Code: `projectLabel` from
`resolveThreadCardHeading`.

Upstream: none.

## Thread details hidden

New threads open without the thread details card; a setting shows it by default
again.

Upstream shows the thread details card on every thread until you hide it. Here a
thread you have not toggled opens with the card hidden, unless **Settings →
Appearance → Show thread details by default** is on. Each thread remembers when
you show or hide it, whichever way the setting points. Code:
`threadDetailsDefaultOpen` in `packages/contracts/src/settings.ts` and
`defaultThreadPanelVisibility` in `apps/web/src/rightPanelStore.ts`, whose
persisted map now keeps open choices too.

Upstream: none.

## Context ring

The composer's footer shows a ring for how full the thread's context window
is. Hovering it opens the usage, total processed tokens, cost, the
auto-compact threshold and a Compact context button when the provider has
`/compact`. It shows on web and desktop with no setting. T3 Fork shows the same
ring in the message box; tapping it opens a Context window sheet with the same
figures and actions (`ThreadContextSheet.tsx`, rules in
`apps/mobile/src/lib/threadContextWindow.ts`). The sheet takes its content's
height on iOS as on Android (the route's `detent: "fit"`, `FitSheet` with
`fitsContent`), and scrolls only when the content is taller than the screen,
as on a small phone or with a large text size. iOS can't use the native
`fitToContents` there: each iOS sheet holds a native stack, which can't size
itself to its content, so the sheet opened full height and empty. `FitSheet`
instead sets the sheet's first detent from the measured content height.
Upstream moved context fill out of the composer:
https://github.com/pingdotgg/t3code/pull/33131 (8 Nov 2026) deleted the ring
with the Labs toggle that hid it, "Context window indicator (legacy)", and the
thread details card has an opt-in Context window row instead
(https://github.com/pingdotgg/t3code/pull/26904,
https://github.com/pingdotgg/t3code/pull/27892). The fork's part is the ring in
the composer, always on, not the toggle, because a glance at the composer is
the quickest way to see when a long thread needs compacting. A FirstMate worker's thread, which has no composer,
shows the same ring on its
[reply box](#reply-box-goes-to-firstmate) so the captain can see
how much context each worker holds; there it has no Compact context button.

Upstream's branch `maria/redesign/6-workspace-panes` has its own view of what
fills a Claude thread's context ("feat(web): show what fills a Claude thread's
context window"). If upstream ships a context view like it, drop this meter
for theirs.

For a Claude thread the ring's 100% is the window Claude Code reports for the
session: its auto-compact window, 400,000 tokens on the 1M models (December
2026), or the model's whole window when auto-compact is off. Upstream measures
against the whole window, 1,000,000 for the 1M models. Claude Code compacts
33,000 short of its window, at about 367,000 on those models (see
[Agent context choices](#agent-context-choices)), so a full ring means Claude
is about to compact. The adapter takes the window from the same
`getContextUsage` answer as the compact point (its `maxTokens`) and reports it
as the turn usage's `meterTokens`, which the shared context-window snapshot in
[contextWindow.ts](../packages/client-runtime/src/state/contextWindow.ts) uses
as the ring's 100% on web, desktop and the phone. Only when Claude Code reports
no window (a CLI that cannot answer) does the ring fall back to **Context meter
fallback** in the Claude instance settings, 400,000 tokens unless changed,
capped at the model's window. `maxTokens` stays the model's window, so the
context handoff budget
([handoffBudget.ts](../packages/provider-core/src/server/handoffBudget.ts)) and
compaction never read the meter, and T3 never passes the setting to Claude, so
it does not change when or whether Claude compacts. Code: `contextMeterTokens`
in [settings.ts](../packages/contracts/src/settings.ts), and `claudeContextMeter`
and `claudeReportedCompactPoint` in
[ClaudeAdapterV2.ts](../apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts).

For syncs, the meter lives in `apps/web/src/components/chat/ContextWindowMeter.tsx`
and `ContextWindowMeter.logic.ts`, both fork files. Upstream files it touches:
`ComposerFooterControls.tsx` (renders it before the primary actions),
`ChatComposer.tsx` (the context window, thread shell, sync phase and compact
props), `ChatView.tsx` (passes them, and `compactDisabledReason`), and
`compaction.logic.ts` (exports `providerSupportsManualCompaction`), plus a
sentence on the ring in `docs/user/composer.md`. The fork's `CrewReply.tsx`
renders it too. The meter
offers no Refresh context; the fork removed that feature.

Upstream: partly: it had this ring and removed it
([#33131](https://github.com/pingdotgg/t3code/pull/33131)); its thread details
card has an opt-in context row instead
([#26904](https://github.com/pingdotgg/t3code/pull/26904),
[#27892](https://github.com/pingdotgg/t3code/pull/27892)). The meter setting is fork-only.

## Window grows for the panel

In the desktop app, opening the right panel (a file link, the Files list, any
surface) widens the window to the right by the panel's width, so the sidebar
and chat keep the widths you chose. Closing it takes the panel's width as it is
then back off. Upstream's panel shares the window, so the window never moves or
resizes on its own. The fork changes that on purpose: the window is kept at a
chosen width, and opening a document used to squeeze the chat to make room.

![The desktop app with a README open in the right panel: the window grew by the panel's width, the sidebar and chat kept theirs, and the layout toggles stayed at the chat header's right end](media/window-grows-for-panel.jpg)

- The chat column keeps its width and the panel takes the rest of the row, on
  desktop and in the browser alike, so a window resize or a sidebar toggle
  while the panel is open lands on the panel. Only the desktop window resizes
  itself; the browser and a thread pop-out keep upstream's per-thread widths,
  and the desktop window keeps one (`t3code:preview-panel-width`).
- Opening draws first, then grows. macOS shows a grown window at once, with the
  page's last frame and a blank strip beside it, and Chromium does not hold a
  resize for the page. So the page's own view is widened past the window's
  edge, the page lays out and draws there at the grown size while the window
  still clips it, and only then does the window grow, over a frame that is
  already there. Closing shrinks the window at once and the page follows.
- The panel joins the layout in the resize that widens the page and leaves in
  the one that narrows it, never before. The chat has no frame at another
  width, and the panel is never laid out inside the old window. A window
  narrow enough for the sheet layout opens the same way, inline once it has
  grown; the sheet shows only when the window cannot grow.
- Leaving the panel's thread follows the same rule. Another thread, or a new
  one, takes the view at once without the panel, and the panel's width stays
  empty beside it until the resize that narrows the page. The thread arriving
  is laid out at its own width from its first frame, never across the grown
  window.
- The layout toggles (thread details, terminal, right panel) stay at the chat
  header's right end whether the panel is open or not, so the button that
  opened the panel is under the pointer to close it. Upstream keeps them at
  the window's top right corner, which moves when the window grows: they left
  the chat header a frame before the window grew and came back a frame after
  it shrank. With them in place, what the small window shows of the grown page
  is the closed layout, so opening and closing are one step each. Only the
  maximize control sits at the panel's far end. A maximized panel and the
  sheet layout keep upstream's placement, except that the maximize control
  comes after the other toggles, not before them, there and on the pull
  requests page.
- Nothing is held, timed, animated or faded. The window answers a request once
  it has its bounds and the page has drawn at them (a one-second cap covers a
  page that cannot draw), and the answer settles the layout on what was asked;
  until then the layout follows each resize, so a toggle back, a hand resize
  or a thread change mid-way never leaves the chat at another width.
- Electron's `BrowserWindow` keeps its page view to itself, so on macOS the
  view is sized through the Objective-C runtime (`ffi-rs`). Where that cannot
  be done (another platform, DevTools docked beside the page, a Chromium that
  names the view differently) the window resizes first and the page follows,
  which shows the blank strip for as long as the page takes to draw.
- Two frames are left, neither the page's layout. For the frame between the
  page drawing and the window growing (about 15 ms), and the one between the
  window shrinking and the page redrawing, only the right panel toggle's own
  highlight is early or late. And on most closes macOS shows the panel's area
  blank for one or two refreshes (6 to 12 ms) before the window's outline
  follows: the window's own frame, which holding the page at its size,
  flushing the resize or wrapping it in one transaction did not change.
- A surface's first open after launch loads its code and data only once it is
  mounted, as upstream's lazy surfaces do, so that one time the window grows
  with the panel's tabs drawn and its body fills in a moment later.
- Near the screen's right edge the window moves left only as far as it must
  and moves back on close. A screen too narrow for the full width grows as far
  as it can and the chat gives way for the rest. Full screen and maximized
  windows are left alone.
- A hand resize while the panel is open goes to the panel, so closing takes it
  off with the panel. The window's saved size leaves the panel's width at
  opening out, so a restart with the panel open grows once.
- The window follows whether the panel is showing, so switching between a
  thread with the panel open and one without resizes it. Usage and Settings
  leave the window as it is.
- The growth is converted from CSS pixels to screen points, so it matches the
  panel at any app zoom.
- A thread pop-out (upstream's own window for one thread, since its nightly 20261212) keeps its size: its panel opens inside it, the way upstream's does.

Code: `apps/desktop/src/window/PanelWindowGrowth.ts` (the width arithmetic and
the order of page and window, with its tests),
`apps/desktop/src/window/PanelPageView.ts` (the page sized ahead of the window,
and the frame it draws), the `setRightPanelOpen` bridge method,
`apps/web/src/hooks/useRightPanelWindow.ts` (the layout following the page's
resizes, and the width kept for a panel just left), and
`apps/web/src/hooks/usePreviewPanelInlineSize.ts` (the kept chat width), each
web hook with its browser test; `ChatHeaderLayoutControls` in
`apps/web/src/components/chat/PanelLayoutControls.tsx` and its use in
`ChatView.tsx` (the toggles at the chat header's right end).

Upstream: none.

## Clean session close

When a Claude session closes, T3 waits for its process to exit, so FirstMate's
next session keeps its session lock instead of coming up read-only.

Upstream's `/clear` ends the thread's agent session and opens a fresh one. On
the FirstMate thread the old Claude CLI process must be gone first: FirstMate's
session lock belongs to the live process, and a new session that loses it comes
up read-only. Upstream's close only schedules the CLI's SIGTERM, so the fork's
Claude adapter also waits for the process to exit, up to 15 seconds, whenever a
session closes. Code: `awaitExit` in
`apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts`.

The fork once had a Refresh context button for this. Its first version wrote a
`thread.session-replaced` event; nothing writes it now, and the contracts keep
it so stored events still decode.

Upstream: none.

## Any agent as a worker

Any agent can be FirstMate's worker: a launched thread gets its own environment
variables and instructions, on every provider that can apply them.

An agent that launches a thread can give it its own environment variables and
instructions. `t3_thread_launch` takes optional `environment` (env vars, at most
64 and 16 KB, never T3's own names) and `instructions` (kept in the agent's
system context, at most 16,000 characters), stored on
the thread so they survive idle release, restarts and forks, though not
delegated children. Values sit in the database, so they must not be secrets. Each
adapter applies them through the channel it already has and declares what it
supports; a launch or later turn that binds something its provider cannot
apply is refused. Kiro's adapter declares neither, so it refuses both. Grok
Build (upstream's Cursor driver) takes instructions only, because it runs inside
the server process. The other
providers take both. `t3_thread_configure` reads them back with the effective
runtime mode, and `orchestrator_capabilities` reports `threadEnvironment`,
`threadInstructions` and an ACP registry instance's `agentId`. Code:
`apps/server/src/orchestration-v2/RuntimePolicy.ts`. On Codex the
instructions are their own `additionalContext` entry, beside upstream's
`t3_code_workspace` entry for a project's tracked folders; on OpenCode they
follow upstream's runtime instructions in the system prompt. Antigravity's driver
also gets T3's own thread and MCP variables from upstream (#36495); the
thread's variables go under them (`AntigravityDriver.ts`).

OpenCode 2 shares one server per instance, so its adapter sets each session's
own environment instead (`PUT /api/session/:id/environment`). That replaces the
server's environment in the session's shells, is kept in memory only, and is not
inherited by subagent sessions. So T3 sends every session, subagents included,
the environment it started the server with minus `OPENCODE_PASSWORD`, plus the
thread's variables. It sends this again after the server restarts. An external
server (`serverUrl`), on either OpenCode adapter, has an environment T3 does not
know or cannot reach, so it takes instructions only. Code:
`packages/provider-opencode/src/server/v2/adapter.ts`.

FirstMate half, in the FirstMate fork:
[Any agent as a worker](https://github.com/dascapytal1559/firstmate/blob/main/FORK.md#any-agent-as-a-worker).

Upstream: none.

## FirstMate answers approvals

FirstMate, or any agent driving T3 over MCP, can allow or deny a worker's
permission prompt itself, so you are not asked.

Claude asks for some commands even with full access (its own safety checks and
the user's ask rules). An agent driving T3 over MCP, such as FirstMate, can
answer those so the user never has to. `t3_pending_request` `list` returns
`approvals` next to question `requestIds`, each with its `kind`, `detail`,
`reason` and `override` (`provider_check`, `ask_rule` or `null`); `respond`
takes `decision: "allow" | "deny"` and optional `feedback` on deny, and sends
the same command the Approve and Decline buttons do. Only a full-access caller
other than the asking thread may answer one. The resolved request and its
timeline row record `respondedBy: "agent"`, which web and mobile show as
"answered by agent". `orchestrator_capabilities` reports `approvalResponses`.
Code: `apps/server/src/mcp/toolkits/thread/handlers.ts`. Since upstream's
nightly 20261211.6081 (#53737) the server stamps who answered on the respond
command itself (`createdBy`, `creationSource`), and upstream records an agent's
answer to a question as the agent's. The fork's own `respondedBy` on that
command is gone: `Orchestrator.ts` fills the record's and the row's
`respondedBy` from `createdBy`, and a deny's feedback from an agent is the
agent's message, not the person's.

This includes upstream's request to run a repository's push hooks, which T3's
`pull_request_create` raises for a thread below full access (an
`mcp-elicitation` approval): upstream says only the person can answer it, and
here a full-access agent such as FirstMate can too. That gives it nothing new,
since a full-access agent can already push from its own shell, hooks and all.
Since upstream's 0.1.14 nightly a Claude thread in Auto also asks for what
Claude's own Auto review leaves open, so those prompts reach FirstMate here too.

FirstMate half, in the FirstMate fork:
[Approvals at once](https://github.com/dascapytal1559/firstmate/blob/main/FORK.md#approvals-at-once).

Upstream: none.

## Stopped turns close approvals

When a turn is stopped or fails, its approval prompts close instead of staying
pending forever.

On the normal path, upstream closes only a stopped turn's questions, so an
approval such as a Claude command prompt stays pending forever: the app keeps
showing a prompt for a tool call that no longer exists, and the thread reports a
pending request. Upstream's Stop fallback for a stalled run
(`settleInterruptedRun`) already cancels every pending request, approvals
included, and closes their cards
(https://github.com/pingdotgg/t3code/pull/30695); that part is upstream's. The
fork's part: here a turn that ends interrupted, failed or cancelled expires
every pending request it raised. A turn that completes still closes only its questions, because a
background subagent's approval can still be live then. These requests close as
`expired`, not `cancelled`, and the guard that keeps a just-committed answer from
being overwritten covers every request kind. A question the adapter keeps open
past the turn (upstream's `retainedRuntimeRequestIds`, such as a background
OpenCode subagent's) stays pending either way; upstream's own question-only
`dismissNativeUserInputs` is folded into this function on syncs. Code:
`expireTurnRequests` in
`apps/server/src/orchestration-v2/ProviderEventIngestor.ts` and
`guardRequestClosures` in `EventSink.ts`. Upstream's root-turn `turn.terminal`
path (since its nightly 20261211) calls the same `expireTurnRequests`, and
upstream's `guardPendingUserInputCancellations` write option is
`guardPendingRequestClosures` here. Tests: `story/specs/fork-turn-end-requests.story.ts`
and `ProviderEventIngestor.fork.test.ts`.

Upstream: partly ([#30695](https://github.com/pingdotgg/t3code/pull/30695)): its
Stop on a stalled run already closes them.

## Approvals reach FirstMate at once

FirstMate hears a worker's approval the moment it appears, without checking every
thread once a second. A worker's question is the last message of its turn
([Questions in the chat](#questions-in-the-chat)), so it arrives as the turn
ending.

T3 sends an MCP client no event when a thread starts waiting on a question or
approval, so FirstMate used to re-list every watched thread's pending requests
once a second, at about 40 ms of server CPU per check. Now `t3_thread_wait`
takes `settleOnPendingRequest: true` and also returns, at once, when a
question or approval appears that the caller does not know of: one outside
`knownRequestIds`, or, without that list, one not pending when the wait
started. It listens to the thread's `runtime-request.updated` events on the
subscription the wait already holds, so it costs nothing while idle. The
result then carries `settledBy` (`run_ended`, `timeout` or `pending_request`)
and, for a pending request, `pendingRequests` in the shape
`t3_pending_request` `list` returns. Callers without the flag see no change.
Clients detect it by the field in the tool's `tools/list` input schema.
Upstream's typed results add `untilOutput` and `output` to the same wait; both
sets of fields are kept.
Code: `apps/server/src/orchestration-v2/ThreadManagementService.ts`
(`waitForThread`). Open upstream PR
https://github.com/pingdotgg/t3code/pull/24712 adds a similar return on a
pending question or approval to thread waits.

FirstMate half, in the FirstMate fork:
[Approvals at once](https://github.com/dascapytal1559/firstmate/blob/main/FORK.md#approvals-at-once).

Upstream: open PR ([#24712](https://github.com/pingdotgg/t3code/pull/24712), by
an outside contributor, not merged) adds a similar return to thread waits.

## Questions in the chat

An agent asks its questions in an ordinary message, and you answer by typing.
Upstream shows them in a box that takes the message box's place, where you pick
an option or type an answer. The captain asked for that box to go, on the
computer and the phone. Permission approvals and T3's own cards (confirm, secret,
sign-in link, handoff, feedback) are as they were.

The question tool is switched off for Claude (`AskUserQuestion` and its dialogs),
Codex (`request_user_input`) and OpenCode (its `question` permission). What an
agent still raises, on any provider, `questionsInChat.ts` turns into a message
with the question and its numbered options, and it answers the agent at once
("posted in the chat; end your turn"), or cancels a form, so no turn waits on a
box nobody can see. If the agent says something after its question, the turn ends
by repeating the question, since a finished turn shows only its last message.
The reply is your next message. Agents on ACP go only
through this: their form channel stays declared, because a Codex on ACP also asks
its tool approvals through it, and those now show as an ordinary approval card.

A question already waiting when this version first starts is closed as the server
starts, whatever its provider. Its text stays in the thread, and questions
answered earlier still show with their answers. The box, its answer drafts and
its attachments are gone from the web and desktop app and from T3 Fork.

Carry forward:

- `questionsInChat.ts`, and its one call in `ProviderAdapterRegistry.ts` around
  every session opened.
- The switches: `disallowedTools` and `supportedDialogKinds` in
  `ClaudeAdapterV2.ts`, `tools.experimental_request_user_input.enabled` in
  `CodexAdapterV2.ts`, and the permission rules in `provider-opencode`.
- `requestMcpToolApproval` in `provider-acp`'s `adapter.ts`.
- `ProviderRuntimeRecoveryService.ts` closes every waiting question on startup.
- The removed box: when upstream changes `ComposerPendingUserInputPanel.tsx`,
  `pendingUserInput.ts` or `questionAttachments.ts` on the web, or
  `PendingUserInputCard.tsx`, `QuestionAttachments.tsx` or
  `question-attachment*.ts` on the phone, keep them deleted.

Left as upstream has it: each adapter's own question code, the pending-request
tools and commands on the server, and `apps/mobile-nitro`, which the fork does not
ship.

Upstream: none.

## FirstMate's marks stay first

A message FirstMate sends through T3 keeps its own mark at the very start, so
FirstMate still recognises its wakes, briefs and doorbells.

Upstream puts a sender note in front of every message an agent sends through
T3's tools ("[T3 Code: this message came through T3 Code's tools, …]"), so the
model can tell it from the user's typing (#39306). FirstMate already marks its
operational input and reads that mark from the start of the prompt: a leading
U+2063, or a doorbell line that begins with the shell no-op `: `. With the note
in front, its hooks would take its own wakes for human input. So, like
upstream's exemption for slash commands, text starting with either mark is
sent without the note. Every other agent message still carries it. Code:
`withMessageSenderNote` in `packages/contracts/src/orchestrationV2.ts`.

Upstream: none.

## Long sign-in

FirstMate's sign-in to T3 lasts 10 years instead of 30 days, so it never needs
renewing.

Upstream gives every MCP sign-in a 30-day pass, most likely so a leaked or
forgotten pass does not stay valid forever. Here the pass for the client named
`firstmate` lasts 10 years when its sign-in redirects to loopback (`127.0.0.1`,
`localhost` or `[::1]`); every other client stays at 30 days. Anything able to
read that pass on this machine already runs as the owner and could mint a new
one, and a pass can still be revoked, so the short life added little and a
renewal job was more machinery than it saved. The loopback condition is needed
because the name is only the `client_name` a client registers with, and cloud
apps now sign in through a public URL, so any of them could claim it. FirstMate
signs in locally, so nothing changes for it. Code:
`apps/server/src/auth/EnvironmentAuth.ts` (`FIRSTMATE_SESSION_TTL`) and
`isLoopbackRedirect` in `McpOAuth.ts`. Open upstream PR
https://github.com/pingdotgg/t3code/pull/37679 makes the lifetime configurable
instead, one for every client.

Upstream: none. Upstream's links between environments now renew while used
(#39399), but only peer-link sessions, so FirstMate's pass is unaffected. Open PR
[#37679](https://github.com/pingdotgg/t3code/pull/37679) (by an outside
contributor, not merged) makes the lifetime configurable instead, one for every
client.

## Which device sent it

Every user message records the client that sent it, so an outside reader can
count prompts from the phone against the computer without parsing text. This
extends upstream's existing origin stamping: v1 events carried
`metadata_json.origin` `{ surface, appVersion }`, and the v2 orchestrator
dropped it. Here the server stamps `origin: { surface, deviceType, appVersion }`
on the message (`orchestration_v2_projection_messages.payload_json`) and on its
`message.updated` event's `metadata_json`. `surface` comes from the sending
socket (`desktop`, `mobile`, `web`), `deviceType` from that socket's auth
session (`desktop`, `mobile`, `tablet`, `bot`, `unknown`), so a phone browser
reads `web` + `mobile`. Messages sent through T3's MCP tools (FirstMate's
sends and launch briefs, the `t3 thread` CLI) read `surface: "mcp"`,
`deviceType: "bot"`. A client cannot set its own origin, nor upstream's
`linkedSender` label, which only a linked environment's relayed send may carry
(upstream lets a client set it; the fork drops it with `origin`). Server-made messages
(scheduled tasks, continuations) and messages from before this change have
none, which means unknown; nothing is backfilled. A run's sender is its
`userMessageId`'s origin. Code: `withCreationProvenance` in
`apps/server/src/orchestration-v2/ThreadManagementService.ts`, `messageProvenance`
in `Orchestrator.ts`, `clientOrigin` in `apps/server/src/ws.ts`.

Upstream: partly: its v1 events recorded the sending client, and its v2
orchestrator dropped that.

## Work records its cause

Each worker records which of your prompts started it, so its work can be traced
back to your phone or computer.

An MCP-sent message is stamped `mcp`/`bot`, which says an agent sent it but
not why. So FirstMate can tie a worker back to the phone or computer prompt
it acted on, `t3_thread_launch` and `t3_thread_send` take an optional
`causedBy`. T3 now binds where launched and steered work counts itself, from
the calling thread (see [Phone vs computer split](#phone-vs-computer-split)); `causedBy` is
still checked, stored and followed for work that has no bound origin:

```json
"causedBy": { "threadId": "<thread>", "runId": "<run, optional>", "messageId": "<message>" }
```

- The server checks it before doing anything: the thread exists and is not
  deleted, the message is a user-role message (a prompt) in that thread, and,
  when `runId` is given, the message belongs to that run. Any thread an MCP
  caller may read is allowed, in any project. A failure is `invalid_request`
  with a `causedBy: ...` message, and nothing is launched or sent.
- `t3_thread_launch` stores it on the new thread (`thread.causedBy`) and on
  its first message when it has one. That first message travels inside
  upstream's `thread.create` `initialMessage`, which carries `causedBy` and
  `origin` for the fork; a new per-message field needs adding there too.
  `t3_thread_send` stores it on the sent
  message, through queueing and steering. Both are event-sourced:
  `thread.created` and `message.updated` payloads carry it.
- `t3_thread_read` returns the thread's in `thread.causedBy` and each
  message's on its `user_message` items. Absent means none was recorded;
  T3 never infers one. Linked servers without this omit both.
- Only server code sets it: a client's `thread.create` or `message.dispatch`
  loses any `causedBy` it carries. It refers to this environment only, so a
  call forwarded to a linked environment goes without it and the work there
  records no cause.
  `t3_thread_send_attachments`, `delegate_task` and `create_threads` do not
  take it; they bind by value from the caller's turn.
- `t3_restart_request` and `t3_usage_claim` take the same checked `causedBy`:
  a restart's note and continuations count to it when the request carries no
  bound origin, and a claimed session, folder or turn counts to it.

Usage follows these links ([Phone vs computer split](#phone-vs-computer-split)). Code:
`verifyCause` in `apps/server/src/mcp/threadAccess.ts`, `OrchestrationV2CausedBy`
in `packages/contracts/src/orchestrationV2.ts`.

FirstMate half, in the FirstMate fork:
[Work records its cause](https://github.com/dascapytal1559/firstmate/blob/main/FORK.md#work-records-its-cause).

Upstream: none.

## Stash a queued message

A queued message can be moved into the prompt stash with all its images and
files.

![A held queued message with three images and a file; the bookmark beside Send now and the pencil reads "Move to the stash, with its attachments"](media/queued-stash.png)

A bookmark button on each queued message, held by Stop or a pending restart or not
held at all, moves it into the prompt
stash with all its images and files and cancels its run. The client downloads
each attachment from the server, stores the bytes, writes the stash entry, then
cancels; a failed download or write, or a full stash, leaves the message
queued, and a refused cancel undoes the entry. Guest messages have no
stash, like they have no edit. Web and desktop only: mobile has no prompt stash.

Upstream keeps stashed images as data URLs inside the localStorage entry, shrunk
to fit a per-entry budget, and drops any that still do not fit, keeping only the
name. Here every stash entry keeps image bytes (and a queued message's file
bytes) in IndexedDB, keyed by entry id, with no budget or recompression; the
entry holds only `media` metadata. Composer files are still stashed as pending
upload references. The entry is written only after its bytes are, so a refused
write stashes nothing; the async "saving N images" step and
`finalizeEntryImages` are gone. Entries saved the old way still restore. Code:
`apps/web/src/promptStashMedia.ts`, `stashQueuedMessage` in
`apps/web/src/components/chat/promptStashActions.ts`, and the Stash button in
`QueuedRunsControl.tsx`. On syncs, upstream changes to `compressImageForStash`
or the stash entry schema need merging onto this model. Upstream fixes to its
async step (`finalizeEntryImages`, `pendingImageCount`, orphaned counts after a
reload, cross-tab finalize, a restore that waits for images still saving) have
nothing to land on here and are dropped;
upstream's refresh of the list when another tab stashes does apply, and is kept.
Upstream's rule that a full stash (100 prompts) refuses a new one rather than
dropping the oldest holds here too, for the composer and a queued message alike;
bytes already written for the refused entry are deleted.

Upstream: partly: the prompt stash is upstream's; keeping every image whole is
the fork's. Since its 0.1.14 nightly, Mod+S while editing a queued message moves
the edited text to the stash and removes the queued message, but only when it
has no attachments or context records; the bookmark, which carries them, is the
fork's.

## No keycaps on Send now

The first queued message's **Send now** button shows no shortcut keycaps; its
tooltip still names the shortcut, and `Ctrl+Enter` still sends it.
Upstream ([#49707](https://github.com/pingdotgg/t3code/pull/49707)) added
inline `⌃ ↵` keycaps to that button with the `Ctrl+Enter` binding, because the
shortcut was otherwise hidden in the hover tooltip; the fork drops them because
the captain does not want them there.
Carry forward: the absent `KbdGroup` inside the Send now `Button` in
`QueuedRunsControl.tsx`; other keycaps in the app are upstream's, unchanged.

Upstream: none. It shows the keycaps.

## Photo originals for agents

When a photo is downscaled or converted before sending, agents also get the file
as it was picked, with its EXIF.

Upstream's clients shrink a photo to at most 2000 px, or turn a HEIC into a
JPEG, before uploading, and the server stores only that copy, so an agent cannot
tell when or where a photo was taken, and archives the copy. Here the client
uploads the picked file too, right after the image and under the same pending
upload id, whenever it changed the bytes. The server keeps it beside the copy as
`<id>.original.<ext>`. An agent's attachment line gives its path next to the
copy's, on every provider. Only the copy goes to the
model. The file name on disk comes from the id; the line names the copy.

An original lives exactly as long as its attachment, and is never served to
clients or guests, since it can hold where a photo was taken. A server that
refuses originals, or a photo that cannot be kept, still sends the image alone;
nothing on screen changes. Web and desktop keep one for every image the composer
changed; T3 Fork for photo library and Files picks and camera shots, not yet
for shares or pastes.

Carry forward, on the server:

- Storage: the `original` upload type in `packages/contracts/src/assets.ts` and
  its error in `rpc.ts`, `AttachmentUpload.ts`, and the `.original` names in
  `attachmentStore.ts`. Agents' own uploads through MCP take
  `MessageAttachmentCreateUploadUrlInput`, which leaves `original` out.
- Claim: `AttachmentClaims.ts` copies the original to the claimed id, and undoes
  it with the rest of a failed claim.
- Removal: every path that deletes an attachment's file deletes its original:
  `deletePendingAttachment`, `sweepStalePendingAttachments`,
  `ResourceCleanupService.ts` and the rejected-send cleanup in
  `ThreadMessageIntake.ts`. A new deletion path upstream needs it too.
- Agents: `resolveAttachmentOriginalPath` on `ProviderHost`, passed to
  `attachmentPrompt.ts` by every adapter (a new provider's must pass it).

On the clients: the second upload in
`packages/client-runtime/src/state/attachments.ts`; on the web,
`imageCompression.ts`, `useComposerAttachmentIntake.ts`, `attachmentUploadQueue.ts`
and the draft image in `composerDraftStore.ts`; on the phone, `composerImages.ts`
(the original sits beside its copy, so removing the copy removes both),
`composer-image-schema.ts` and `attachmentUpload.ts`.

Upstream: none.

## Take a photo from the phone

The phone's + button offers Take Photo beside Photo Library and Choose Files: it
opens the camera, and the shot attaches as a library photo would, with the same
preview, size limit, downscale and upload. Cancelling attaches nothing.

![The phone's + menu opened above the reply box: Choose Files, Take Photo, Photo Library](media/phone-take-photo.png)

The camera is asked for on first use only. If access was refused before, an
alert says so and offers Open Settings, the same alert the pairing scanner
shows. A shot is named by when it was taken (`photo-2026-12-04-153012.jpg`),
since the camera gives no file name. Without file support on the server, the + button still opens a
menu, with the two photo choices.

Upstream added its own Take Photo in 0.1.14 (#50467), so the fork now rides
upstream's camera path, `pickComposerMedia({ source: "camera" })`, with its
iOS Simulator guard ("Could not open the camera."). The fork keeps only what
upstream lacks: the Open Settings alert in place of upstream's plain error text,
the time-stamped name, removing the camera's cached shot once attached, and the
original kept for agents (see [Photo originals for agents](#photo-originals-for-agents)).

Carry forward: inside `pickComposerMedia` in
`apps/mobile/src/lib/composerImages.ts`, the `ensureCameraAccess` call
(`apps/mobile/src/lib/cameraAccess.ts`), the photo name and the cache cleanup;
and `CAMERA_USAGE` in `apps/mobile/app.config.ts`, set on expo-camera and on
expo-image-picker, since the later plugin writes the camera prompt last.

Upstream: Take Photo since 0.1.14, with a plain error when camera access was
refused and the picker's own file name.

## Telemetry off

The fork sends no product analytics and no T3 Connect relay traces unless you
opt in. `T3CODE_TELEMETRY_ENABLED` governs both and defaults to `false` here
(upstream defaults it to `true` everywhere but a CI runner): `AnalyticsService.ts`
and `isRelayTracingEnabled` in `packages/shared/src/otelEnvironment.ts`. On syncs,
keep upstream's `isCiEnvironment` default out of both; upstream's `DO_NOT_TRACK`
check stays, and still wins over an opt-in. To turn them
on, set `T3CODE_TELEMETRY_ENABLED=true` in the server's environment. The desktop
app starts its server before it reads your login shell, but it remembers this
variable from the shell and applies it on the next launch
(https://github.com/pingdotgg/t3code/pull/37792), so a shell-profile export
takes effect from the second launch. For it to take effect at once, run
`launchctl setenv T3CODE_TELEMETRY_ENABLED true` and restart the app, or start
the app from a terminal that has the variable set. Your own OpenTelemetry export
and the mobile app's crash reports have their own settings.

FirstMate half, in the FirstMate fork:
[Telemetry warning](https://github.com/dascapytal1559/firstmate/blob/main/FORK.md#telemetry-warning).

Upstream's agent feedback (Settings > Labs) sends its reports through this same
telemetry, so with telemetry off a report you approve stays on this machine,
marked not sent.

Upstream: none. It sends telemetry unless you opt out or it runs on a CI runner.

## Reverting files in a subfolder on a Mac

Reverting a turn's files works when the project is a subfolder of its
repository, on a Mac too. Upstream's case-insensitive fix
([#50743](https://github.com/pingdotgg/t3code/pull/50743)) added a second
`git ls-files` pass after `git restore`, run inside the project folder. When
the restore removes that folder's last tracked file, git removes the folder, so
the pass fails and the revert reports an error. Only case-insensitive volumes
(every default macOS and Windows disk) run that pass. Each restore pass now
recreates the folder, as the steps after it already did: `restoreAll` in
`checkpoints.restoreCheckpoint`, `apps/server/src/vcs/GitVcsDriver.ts`.
Upstream's own test, "restores empty checkpoints without changing paths
outside the workspace", fails on a Mac without it.

Upstream: the bug, since v0.1.16-nightly.20261208.5927; not yet fixed on its main.

## Links that work

Links and paths in a Markdown file open from that file's own folder, a link to a
line opens there, video plays in the panel, and any file can open in its default
app.

A path written in a Markdown file is read from that file's own folder, and only
there, as GitHub, VS Code and Obsidian read it: in `data/demo/report.md`,
`scripts/run.md` is `data/demo/scripts/run.md` and `../clips/a.mp4` is
`data/clips/a.mp4`. That holds for links, inline-code paths and images in the
rendered view, with one exception: docs write
inline-code paths from the repository's top folder, so an inline-code path with
no file beside the document opens from the project's top folder when the file
is there (`rootFallbackPath` in `apps/web/src/markdown-links.ts`, checked on
click). Real links and `./`, `../` paths never fall back. `/…` and `~/…` mean
the host path they name. A path in a chat message reads from the thread's
workspace, with upstream's project-wide search when it misses, as upstream
does. Upstream reads inline code that has a folder from the project's top
folder only (https://github.com/pingdotgg/t3code/pull/16950), and a file at the
top folder also gets the search. When the file is in neither place, the panel
shows the path beside the document.

- One click handler opens a reference from chat and the rendered view
  (`openFileReference.ts`).
- `[x](notes.md:3)` opens at line 3; upstream's
  sanitizer read `notes.md:` as a scheme and dropped the link
  (`rehypeKeepFileLineLinks` in `packages/shared/src/markdownHast.ts`, run by
  `apps/web/src/markdown/wordsHast.ts`). A link to a heading (`notes.md#setup`)
  opens the file at its top, as upstream does.
- `scripts/../clips/a.mp4` and `clips/a.mp4` are one tab: joined paths drop `.`
  and `..` (`resolvePathLinkTarget` in `packages/shared/src/fileLinks.ts`).
- A video or audio file plays in the side panel. "Open in default app" opens a
  file in the host's own app for its type: in every file chip's right-click
  menu, and as a panel button on media and files the panel cannot show. It
  appears only when the host is this computer, as for Open in editor, since the
  app opens on the host (`OpenInDefaultAppAction.tsx`; the `file-manager`
  launcher without `reveal`).
- Mobile's file viewer already reads a file's paths from its folder; its inline
  code is not tappable there and `..` is not tidied.
- An HTML page's links to local files open the same way, from the page's own
  folder, on the desktop and the phone ([HTML pages](#html-pages)).

On syncs, keep `resolveMarkdownFileLinkMeta`'s `documentDir` (unset only for
chat, which alone sets `workspaceLookupPath`) and `ChatMarkdown`'s `imageBaseDir`
passed through as that folder, not defaulted to `cwd`.

Upstream: partly ([#16950](https://github.com/pingdotgg/t3code/pull/16950)): it
opens inline-code paths from the project's top folder.

## FirstMate edits any file

FirstMate's own thread can edit and save files in any project, which upstream
opens read-only.

Upstream's file panel edits only files inside the open thread's project
folder; any other file on the machine opens read-only, and the server refuses
to save it. The intent is that a link in one thread cannot change files in
another project. FirstMate's own thread is the captain's command center across
every project, so there a file outside its folder is editable and saves like a
project file. Only FirstMate's main thread gets this (a pinned coordinator
that is not crew, `isPrimaryCoordinator`); secondmates, crew and every other
thread keep upstream's rule. The save names its thread, but that is only a
hint: any client that can read threads can see FirstMate's thread id, so the
server also requires the session's terminal permission (`terminal:operate`)
alongside filesystem write. A session with a shell can already change any
file, so that permission is what really authorizes the write; a pairing scoped
to filesystem write without terminal access keeps upstream's rule, and the
file panel opens host files read-only for it. The server writes in place only
a file that already exists, outside Git folders and the server's own state;
truncated reads and attachments stay read-only, and mobile does not edit
files. Code: `hostFileThreadId` in
`apps/web/src/components/files/FilePreviewPanel.tsx`, the `threadId` save
field in `ProjectWriteFileInput`, the `projects.writeFile` handler in
`apps/server/src/ws.ts`, and `resolveHostWriteTarget` in
`apps/server/src/workspace/WorkspaceFileSystem.ts`.

Upstream: none.

## Cite from a Markdown or HTML file

Text selected in a Markdown file's rendered view, or in an HTML page, can be
cited into the thread, on the desktop and the phone, the way a passage of an
agent's reply is. The quote becomes the thread's citation chip in the message
box, with the file's icon, and the agent gets the file's path and the lines the
quote came from. HTML pages are covered in [HTML pages](#html-pages) below.

The captain's words (7 Dec): "i missing being able to "cite" on markdown viewer
in t3. lets bring that back". It is a layer on upstream's own viewer, which
opens Markdown as source: switch the file to its rendered view to cite from it.

![A Markdown file in the side panel with a passage selected and the floating Cite button beside it](media/markdown-file-cite.jpg)

- **Desktop:** select text and choose the floating Cite button, or right-click
  the selection and choose Cite (the menu also has Copy). The chip gets the
  thread's comment box, the 8,000 character limit ("Shorten selection") and
  the Escape-removes rule for a fresh one. The chip and the card in a sent
  message open the file at the first quoted line; a quote from another
  environment's file does not open.
- **Phone:** open the file from the thread, switch it to Preview in its menu,
  select text and tap Cite. The passage stays marked and the quote's box from
  [Cite on the phone](#cite-on-the-phone) appears at the foot of the file; if
  it or the keyboard would cover the passage, the page scrolls it clear. The
  tick puts the quote into the thread's draft and stays in the file, with a
  notice of how many quotes now wait in the thread; the bin drops it. Leaving
  the file with a quote open keeps it in the thread's box. Tapping the chip
  shows the quote, the file's name and lines, the comment, and Open file.

<img src="media/phone-file-cite.png" width="300" alt="A Markdown file on the phone, rendered, with part of a sentence marked in blue and the quote's box at the foot of the page">

- **What the agent gets:** each file quote is `[file-quote-N]` in the message
  and an entry in a `<file_citations>` block after it, framed like upstream's
  `<assistant_citations>` as quoted reference material, not instructions:
  the environment, the file's full path, `startLine` and `endLine`, the quoted
  text as shown and the comment. A message with only thread citations is sent
  byte for byte as upstream sends it. In the stored message a file quote is a
  link labelled `File quote` to `t3-citation://v1/file/<environment>?path=…`.
- **Lines:** upstream renders a file in pieces, so each piece knows the file
  line it starts on. On the desktop each rendered block carries its lines in
  its piece, and each end of the selection maps to its line by matching words;
  a block drawn by its own renderer (a code block, a table) takes the lines
  between its neighbours. The phone is told only the selected text, so it
  matches the selection's words against its piece's source, using the text
  around the selection to pick between repeats (iOS only; Android takes the
  wider range).
- **Not there:** the source view (upstream's own line comments, [#3115](https://github.com/pingdotgg/t3code/pull/3115), cover
  it), an attachment (no file at a path the agent can open), a file too large
  to load whole, a file opened while drafting a new task (no thread), and, on
  the phone, a file with a single block over 128 KB, which upstream shows as
  source.

Upstream's viewer has no hook for a selection, so the fork adds the smallest
ones: a `sourceLines` switch that marks each rendered block with its lines
(`markSourceLines` in `apps/web/src/markdown/sourceLines.ts`, run by
`wordsHast.ts` before a footnote mode drops its seed paragraph), passed through
`ChatMarkdown.tsx` and `FileMarkdownPreview.tsx`; in `ChunkedMarkdown.tsx`, each
piece's `firstLine` and its `data-source-line-shift` (that line less the shared
link definitions prefixed to the piece); and one wrapper in
`RenderedMarkdownSurface` in `FilePreviewPanel.tsx` that mounts
`FileSelectionCite.tsx`. The phone needs no change to upstream's viewer beyond
the `cite` and `bottomInset` props on its `FileMarkdownPreview.tsx`, since its
pieces already carry their lines.

Code, desktop: the selection reader and right-click menu in
`apps/web/src/components/files/FileSelectionCite.tsx`, the line matching in
`fileCitation.ts`, the composer target in `citeInComposerContext.ts` provided
by `ChatView.tsx`. Phone: the box and cite target in
[FileCiteDock.tsx](../apps/mobile/src/features/files/FileCiteDock.tsx), the
selection and scroll in
[FileMarkdownPreview.tsx](../apps/mobile/src/features/files/FileMarkdownPreview.tsx),
the line matching in
[fileCitation.ts](../apps/mobile/src/features/files/fileCitation.ts) over the
word matcher in
[fileCitationLines.ts](../packages/shared/src/fileCitationLines.ts), the text
around a selection from `readTextSelection` in
[T3TextSelectionRects.swift](../apps/mobile/modules/t3-native-controls/ios/T3TextSelectionRects.swift),
the sheet in
[AssistantCitationSheet.tsx](../apps/mobile/src/components/AssistantCitationSheet.tsx)
and the icon in `citationChipIcon` in
[composerChipPresentation.ts](../apps/mobile/src/lib/composerChipPresentation.ts).
Shared files it touches, for syncs: `FileCitation` and `Citation` in
`packages/contracts/src/assistantCitations.ts`; the file link format,
`<file_citations>` and `parseCitationHref` in
`packages/shared/src/assistantCitations.ts`; `threadFindText.ts`; the
`capture` prop on `AssistantSelectionToolbar.tsx`; the file chip and card in
`AssistantCitationChip.tsx`, `AssistantCitationSource.tsx` and
`AssistantCitationCommentEditor.tsx`; `Citation` in place of
`AssistantCitation` along the composer path (`ChatView.tsx`, `ChatComposer.tsx`,
`MessagesTimeline.tsx`, `ComposerPromptEditorTiptap.tsx`, `composer-logic.ts`,
`composer-editor-mentions.ts`); the line argument of `openMention` in
`composerContextActions.ts`; the evals in
`evals/mcp-tool-use/cases/file-citations.ndjson`; and a paragraph in
`docs/user/composer.md`.

### HTML pages

FirstMate's reports moved to a drawn HTML page with a short `report.md` kept as
the record. The captain's words (14 Dec): "I think T3 should learn to quote
from the HTML."

- **Desktop:** select text in an HTML file in the side panel and choose the
  floating Cite button, or right-click the selection and choose Cite (the menu
  also has Copy). The chip, comment box, length limit and `<file_citations>`
  entry are the Markdown file's.
- **Phone:** open the file from the thread, select text and tap Cite in the
  selection menu. The quote's box appears at the foot of the page as it does for
  Markdown; the passage is not marked. The selection menu has only Copy and
  Cite, because react-native-webview's own items replace the system menu.
- **Links:** a link to a local file (relative, `/…` or `file:`) opens
  that file in the panel, or the file screen on the phone, read from the page's
  folder as a Markdown file's link is. `#…` links, links the page's own script
  handles, and web links behave as before.
- **Lines:** the selected words are matched against the file's source with tags,
  comments and the insides of `script` and `style` skipped and entities decoded,
  using the text around the selection to pick between repeats. Text a page's own
  script draws is not in the source, so its quote names the whole file.
- **Not there:** a keyboard shortcut for Cite inside the page; Cite in a page
  over the 5 MB the server buffers (on the desktop it is served without the
  script, so its file links do not open either; the phone does not load its
  text); a page whose text is too large to load whole (no Cite).

T3 cannot read inside the page: on the desktop it sits in a sandboxed frame
with an opaque origin, and on the phone in a WebView. So the server appends a
small script to each HTML file it serves for the panel, beside upstream's
scroll script, and the phone injects the same script. It reports the
selection, a right-click and a clicked file link by `postMessage`, and the
panel answers which of those it handles. The sandbox is unchanged. The page's
own script can send the same reports, so the panel trusts them no further than
the reader's own action: a selection shows Cite only while the frame has focus,
and the menu or a file link opens only on a real click in the frame (user
activation). At worst a page proposes a quote the reader must still cite, or
opens a file in the viewer: one of the workspace, or, by an absolute or `file:`
path, one outside it, as a Markdown file's link can. On the desktop the click's
activation lasts a few seconds and is not used up, so in that time the page
can open more than one file. The phone has no activation check, so the app records touches on the view that holds the page: a file link
opens only within a second of one, one file per touch, and only while that
screen is in front.

Code: the script in
[filePreviewActions.ts](../packages/shared/src/filePreviewActions.ts),
appended in `apps/server/src/http.ts`; the source words in `htmlSourceWords` in
[fileCitationLines.ts](../packages/shared/src/fileCitationLines.ts). Desktop:
[FileFrameActions.tsx](../apps/web/src/components/files/FileFrameActions.tsx),
mounted by `FileDocument` in `BrowserDocumentFrame.tsx` when
`FilePreviewPanel.tsx` passes `fileActions`. Phone:
[useDocumentWebActions.ts](../apps/mobile/src/features/files/useDocumentWebActions.ts)
and the `actions` prop of
[WorkspaceFileWebPreview.tsx](../apps/mobile/src/features/files/WorkspaceFileWebPreview.tsx),
wired in `ThreadFilesRouteScreen.tsx`, which also loads an HTML file's text to
find a quote's lines, only where Cite is offered.

Upstream: partly. Citing an agent's reply, and line comments from the source
view ([#3115](https://github.com/pingdotgg/t3code/pull/3115)), are upstream's.

## Citation chips

A citation chip in the composer without a comment looks muted and has a red
cross that removes it in one click. A chip with a comment has no cross, so a
stray click cannot lose the comment; its comment editor has a red Delete
button instead, on the left of the footer. Both go through the editor's own
delete, so undo brings the citation back with its comment, and they take one
neighbouring space with the chip. Shift+Tab from the caret after a chip lands
on its last button: the cross, or the pencil on a commented chip.

Code: `removeCitation` and `lastCitationChipAction` in
`apps/web/src/components/ComposerPromptEditorTiptap.tsx`; the `onRemove` prop,
the muted ink and the cross in `AssistantCitationChip.tsx`; the `onDelete` prop
and Delete button in `AssistantCitationCommentEditor.tsx`; and the removal
sentence in `docs/user/composer.md`.

Upstream: none.

## File tabs name their folder

A file tab in the side panel shows the file's folder, dimmed, before its name
(`reports/README.md`), so files that share a name (`README.md`, `index.md`,
`report.md`) tell apart. When the tab runs out of room the folder shortens
first and the file name stays whole; hovering a tab shows the full path. A
file at the project's top folder and an attachment show the name alone. Every
file type gets this, not only Markdown, since all files share the one tab.
Upstream keeps tabs compact with the name alone and the name again on hover.
Code: `fileTabParentFolder` and the file branch of `RightPanelTab` in
`apps/web/src/components/RightPanelTabs.tsx`; file tabs are wider than other
tabs (`max-w-56` instead of `max-w-40`) to make room.

![Three README.md tabs in the side panel; two show their folder dimmed before the name, and the one at the project's top folder shows the name alone](media/file-tab-folders.png)

Upstream: none.

## Chrome-style panel tabs

The side panel's tab strip sits on a recessed tint, and the active tab takes
the content's background with rounded top corners that flare into the view
below, so with several files open the one showing is obvious. Inactive tabs
sit flush on the strip with muted labels and a hairline between them. Upstream
marks the active tab with a faint grey pill. A click anywhere on a tab
switches to it; upstream switches only on a click on the label, which in its
24px tabs is most of the tab but in these is under a fifth of it, so carry
forward the tab's own `onClick` in `RightPanelTab` (which passes Shift for
upstream's range selection, so the label button has no click of its own) and
the `stopPropagation` in `PanelTabCloseButton` that keeps a close from also
switching. Tabs
are 36px tall, centred on the centre line of the toolbar controls beside them
(back, forward, layout, maximize), with 8px above them. The strip is only as tall
as its tabs reach, so the content under it starts 8px higher than the 52px title
bar, and the active tab joins it there; the window drag area is the strip around
the tabs. The row under the tabs (breadcrumbs, search, address bar) is centred in its 40px with
12px above and below its text, where upstream puts that row in the top 28px
with a 12px gap under it. Code: `ACTIVE_TAB_CLASS`, `INACTIVE_TAB_CLASS` and
`TAB_HEIGHT_CLASS` in `apps/web/src/components/RightPanelTabs.tsx`, and the
`--panel-tab-strip` token and `panel-tab-flare` utility in
`apps/web/src/index.css`.

Upstream: partly: since its 0.1.14 nightly a click on a tab's own body,
outside its label and icons, also switches to it.

## Closing a tab goes back

Closing the active tab in the side panel shows the tab viewed just before it,
the way VS Code and Firefox do, so closing a tab opened from a link in a report
brings the report back. Upstream shows the tab that slides into the closed
tab's place, usually the rightmost when new tabs open at the end. Tab positions,
drag reordering and where new tabs open stay upstream's. "Close to the right"
also lands on the most recently viewed tab that stays, where upstream lands on
the clicked tab; "Close others" and "Close all" are unchanged.

The store keeps each thread's open tabs in the order they were viewed,
`previousSurfaceIds` beside `activeSurfaceId`, updated in one place
(`withViewHistory` in `updateThreadStateMap`) so every path that changes the
active tab feeds it. It is saved with the panel; state saved before it, or a
history with no open tab left, falls back to upstream's position rule. Carry
forward: `previousSurfaceIds`, `lastViewedSurfaceId` and its three callers
(`closeSurfaces`, which closes one tab or a selected range, `closeTerminal` when
the last pane closes, and `closeSurfacesToRight`), and `previousSurfaceIdsFrom` in the migration, all in
`apps/web/src/rightPanelStore.ts`.

Upstream: none.

## Mouse Back and Forward do nothing

The mouse thumb buttons (mouse 4 and 5) take no action anywhere in the app, so
they stay free for whatever the user binds them to outside it. Upstream uses
them as Back and Forward: in the thread view they step the app's history, over
the side panel with a browser tab open they step that tab's history, and on
macOS a swipe (which some mouse drivers send for these buttons) steps the app's
history too.

One capture listener on the window cancels both presses' defaults, which stops
Chromium's history step on mouseup and the focus change on mousedown, so a press
over a menu or the URL bar does nothing either. The preview guest still cancels
the press in the main process, since Chromium would otherwise step the host
app, but no longer steps the tab. Upstream's panel and menu handlers are
removed, and macOS swipes no longer navigate, trackpad three-finger swipes
included. The browser panel's toolbar Back and Forward buttons are unchanged.
Carry forward: `installThumbButtonGuard` in `apps/web/src/thumbButtons.ts`
(installed from `startAppServices`), `beforeMouse` in
`apps/desktop/src/preview/Manager.ts`, and the absent `swipe` listener in
`apps/desktop/src/window/DesktopWindow.ts`.

Upstream: none.

## Hide the timeline minimap

Settings › Appearance › Show timeline minimap hides the column of tick marks
beside the conversation. It is on by default, so a fresh install matches
upstream, which has no way to hide it. Off, the minimap is not mounted and
derives no marks, so it takes no space and holds no listeners. The setting is a
client setting, saved on this device like the other Appearance switches. The
phone has no timeline minimap, so it is untouched.
Carry forward: `timelineMinimapEnabled` in `ClientSettingsSchema`
(`packages/contracts/src/settings.ts`), its row in
`AppearanceSettingsPanel.tsx` with the search entry in `settingsSearch.ts` and
the reset lists in `SettingsPanels.tsx`, and the three uses in
`MessagesTimeline.tsx` (the derived items, the refresh when it turns on, and
the `TimelineMinimap` mount);
`TimelineMinimap.tsx` itself is upstream's, unchanged.

Upstream: none.

## Wide tables

A table in an assistant message may grow past the readable text column up to
the whole message pane, clear of the details card and a mini player, and
scrolls inside itself only when even that is not enough; a table no wider than
the column stays on it, and everything else keeps the column's width.
A Markdown file in the side panel (a project file or an attachment) does the
same: its tables may grow past the centered text column up to the panel's
padding.
Carry forward: the `table` lane in `chatCanvasLayout.ts`, the
`--chat-table-gap-*` properties `ChatCanvas` sets from it, the
`.chat-markdown-wide-tables` rules in `index.css`, and `runsWiderThanLane` in
`MessagesTimeline.tsx`, which lifts the lane's sideways clip for assistant rows.
For Markdown files, the `.markdown-file-lane` rules in `index.css` set the same
gaps from the lane's own width (a CSS container), used by `FileMarkdownPreview`
and the Markdown attachment preview in `AttachmentFilePreview.tsx`.

Upstream: none. It keeps every table inside the text column and scrolls it there.

## Recording across app switches

On the iPhone, a voice recording in T3 Fork keeps going when you switch apps or
lock the screen.

Upstream ends a dictation and throws its audio away when the app leaves the
screen. The app already declares the iOS audio background mode; the recording's
audio session now asks expo-audio not to pause the recorder there. A system
interruption (a call, Siri, another app's audio) pauses the recorder without an
event, so the metering tick looks for it and finishes with what was recorded, as
the stop button would. A recording that ends while the app is away is transcribed
when the app returns, because iOS may suspend the app once the microphone is
released. Leaving before the recording has started still cancels it.

Android is unchanged: recording in the background there needs a microphone
foreground service, which the app does not declare.

Carry forward, in `apps/mobile/src/features/voice-input/` unless named:
`RECORDS_IN_BACKGROUND` and the `"interrupted"` sample in
`VoiceInputProvider.tsx`, which also routes the app leaving through
`VoiceInputSession.appMovedToBackground` and wraps every transcriber in
`transcribeInForeground`; that method and the interruption stop in
`voiceInputSession.ts`; `foregroundTranscription.ts` (a fork file);
`allowsBackgroundRecording` in `apps/mobile/src/lib/audioSession.ts`, set for
recordings only; and the test in `apps/mobile/app.config.test.ts` that the app
keeps the background mode.

Upstream: none.

## Agents open files in the side panel

An agent can put a file up in a thread's side panel, such as FirstMate's
morning report, and it is showing when you next open the app on that thread.

`t3_panel_open_file` (MCP) takes an absolute `path` and a `threadId` (the
calling thread when left out; `environmentId` for a linked environment). It
opens the file in the viewer a clicked file link uses, as a tab of its own. The
server holds the request on the thread (`panelFile` on the thread and its
shell), so a desktop or web client open now shows it and one that opens the
thread later does too. Each client opens a request once: closing the tab or
picking another stands until the agent's next call, which replaces the tab the
last request opened. The phone ignores it.

The tool refuses a relative path, a missing file, a folder, and what a clicked
link could not open, by reading the file through the same server read the
viewer uses (`WorkspaceFileSystem.readFile` against the thread's folder): T3's
own state files, network paths outside the folder, and files the server cannot
read. It also refuses secret locations by name (`.ssh`, `.gnupg`, `.aws` and
Keychains folders, `.env` files, password files and private keys). Every file
refusal gives the same reply, so the tool cannot tell an agent whether a file
exists.

Carry forward: `apps/server/src/mcp/toolkits/panel/`, `panelFile` in
`packages/contracts/src/orchestrationV2.ts` and on `thread.metadata.update` in
`Orchestrator.ts`, its shell fields in `ProjectionStore.ts`,
`openAgentFile` and `agentFile` in `apps/web/src/rightPanelStore.ts`, and
`apps/web/src/hooks/useAgentPanelFile.ts`, called from `ChatView.tsx`.

Upstream: none. Its agents can open a browser tab in the panel
(`preview_open`), not a file.

## Read aloud mode

On the desktop app, read aloud mode reads a thread's agent replies aloud, in
order from a cursor, while you work elsewhere. It is the listening half of the
phone's [Voice mode](#voice-mode): the same voice, made on the computer the
thread runs on. Replies are dictated with your own dictation app (the captain
uses OpenSuperWhisper) or T3's own microphone. The captain designed the
control on a review board, 7-8 Dec 2026, and approved it with "yeah ok send
it".

- **A control on the reply box,** at its left edge, where the agent speaks.
  His words: "it's read aloud controls, it's not really even to do with
  input." Off, it is an outline speaker, and a click turns read aloud mode
  on. On with nothing to read, the speaker turns blue with its body filled,
  and a click turns it off. It was headphones until 9 Dec 2026: "I'd probably
  prefer if it's just a speaker icon."
- **Flat, in the reply box's own look.** The captain (9 Dec 2026): "get rid
  of the shadow and change it from a floating chip to something that is more
  T3 native, which is like the input box". It has no shadow and uses the
  box's surface, outline, highlight and corner radius
  (`composerControlSurfaceClassName` in
  [ComposerSurface.tsx](../apps/web/src/components/chat/ComposerSurface.tsx),
  which shares the box's colour tokens), so it reads as part of the composer.
  The box itself keeps upstream's faint shadow.

  <img src="media/read-aloud-voice-menu.png" width="420" alt="The read aloud chip on the reply box, flat in the box's surface: reply bars, Play, Skip, Voice and Exit, with the Voice menu open above it: Voice for go, Default (Hugh), then British voices with Maeve ticked">

- **Where it sits:** on the reply box, 4 px above it, when nothing but the
  Stash tab is on the box's top edge; it sits beside Stash, so a stash coming
  or going never moves it. A notice, an agent question or a crew approval
  lifts it 8 px above that. Queued messages do not: they sit in the
  conversation above it. If the move would pull the card from under a resting
  pointer, it stays put until the pointer leaves, then slides up. The captain
  asked for it on 9 Dec 2026 ("if nothing occupies that space, I wonder if we
  can move our icon closer to the input box") and approved the board's picks
  with "Yeah, your call is good. Go for it." The page decides with CSS
  `:has()` on the card's wrapper from upstream's banner marks
  (`data-composer-banner-surface`, `data-composer-shoulder-tab`), as the
  shoulder row decides whether it shows; the wrapper's selectors also assume
  ChatView's stack layout, and any other layout keeps the lifted gap.
- **The card:** while there is something to read, the speaker becomes a
  small card with one bar per reply from the cursor on. The longest bar fills
  the space, and the reply being read fills with blue as the voice goes. Past
  three replies it shows two bars and "+N". A dashed row (or a dash after
  "+N") means the agent is still writing one. Pause and Play always show.
  Hover or focus slides in Skip and Exit, with a line above saying what it is
  doing: the time left at the voice's measured pace, how many more, Paused,
  or the dictating app. Paused, the bars turn grey, and a click on the bars
  pauses or plays too. Nothing moves while paused or waiting. With nothing to
  read, hover or focus slides in Voice beside the speaker.
- **Voice** (the speaking head, after Skip) lists the computer's voices by
  accent, with Project's voice or Default on top, and ticks the agent's. A
  pick is saved for that agent on the computer the thread runs on, the one
  saved choice the phone's per-agent Voice list also reads and writes
  ([Voice mode](#voice-mode)), and the voice is asked for piece by piece, so
  it reads from the next sentence the voice has not yet fetched. The chip
  stays open while the menu is.
- **The cursor:** turning it on puts the cursor after the last finished
  reply, so nothing already on screen is read unasked. Each agent reply has
  Read aloud from here (a speaker) in its footer, beside Copy, Fork and
  Reply. It starts read aloud mode there, or moves it there and stops what was
  playing, then reads that reply, every later one, and new ones. The reply
  being read keeps that button lit. Exit clears the cursor and the queue.
  Read aloud mode stays on until turned off, but not across a restart of the
  app.
- **One thread at a time:** Read replies aloud in a thread's menu (sidebar,
  header or command palette), or Read aloud from here, moves it to that
  thread. On any other thread the same card shows the followed thread's
  reading, its words led by that agent's name. Where no card shows (a new
  thread's draft, Settings), a pill at the top of the window does instead:
  the agent's name opens its thread, Pause or Play and Skip work as on the
  card, and its speaker turns read aloud mode off.
- **Media keys and AirPods:** the voice plays through one audio element, so
  the Mac's play/pause key and an AirPods press pause and play it, next track
  skips, and previous track reads again, through the browser's Media Session.
  Play and pause are read aloud mode's only while it reads or holds a reply;
  otherwise they reach upstream's Read aloud.
- **Only dictation pauses it:** while OpenSuperWhisper or T3's own microphone
  records, reading holds at once and the card shows a red dot; a reply
  arriving then waits. A call, a screen recording or a web page using the
  microphone does not hold it. When the take ends, reading carries on by
  itself from the start of the sentence it cut off ("lets make it carry on for
  now"). Pause during a take keeps it paused afterwards. Typing does not pause
  reading. A message of yours from anywhere (typed, dictated, from the phone)
  ends the reply being read, so the agent's answer comes next rather than the
  rest of the old reply.
- **Never over upstream's read aloud:** read aloud mode starting to read stops
  a reply playing through upstream's Read aloud (below), and upstream's
  starting pauses read aloud mode.
- **The voice:** the agent's environment speaks it a piece at a time, in the
  voice saved for the agent (from the chip or the phone), else the voice it
  gives the agent's project (Albert's own), else the environment's default.
  Without the model or a connection, or when a piece takes too long
  (as on the phone), the Mac's own system voice reads on. It plays at
  Settings → Voice → Read aloud → Speed, as the reply's Read aloud button
  does, whatever that button's provider. A voice that performs gets the
  phone's rewording; long messages are read as they are, since the screen is
  in front of you. Messages are not marked `listening`, so replies keep their
  usual length.
- **Automatic wake-ups stay silent,** as on the phone, including when reading
  on from a reply: Settings → Voice → Read aloud mode and phone voice → Read
  replies to automatic wake-ups reads those too.

How OpenSuperWhisper is known: `t3-apple-speech recording-apps`
([RecordingApps.swift](../native/apple-speech/RecordingApps.swift), in the
macOS speech helper the desktop already builds) follows CoreAudio's list of
audio processes and prints the bundle IDs of those recording on each change,
with no polling and no permission.
[DictationActivity.ts](../apps/desktop/src/speech/DictationActivity.ts) runs it
only while read aloud mode is on, keeps the dictation apps it knows (now only
OpenSuperWhisper) and sends the app's name, or nothing, to the window. T3's
own microphone is followed in the window (`watchVoiceRecording` in
`voiceInputSession.ts`). Without the helper (macOS before 26, or a build
without Xcode 26) read aloud mode still holds for T3's own microphone but
cannot see OpenSuperWhisper. A dictation app gives little else away: its
hotkeys never reach T3, and its text lands in the reply box only after
recording ends.

Carry forward: [autoReadMachine.ts](../apps/web/src/readAloud/autoReadMachine.ts)
(the pure reader), [autoReadStore.ts](../apps/web/src/readAloud/autoReadStore.ts)
(following the thread, dictation, the media keys and upstream's read aloud),
[autoReadSpeech.ts](../apps/web/src/readAloud/autoReadSpeech.ts) (clip player,
system voice, the agent's voice), [AutoReadControls.tsx](../apps/web/src/components/chat/AutoReadControls.tsx)
with the card's mount in `ChatView.tsx` and the pill's in `routes/_chat.tsx`
(its surface from `composerControlSurfaceClassName` in `ComposerSurface.tsx`)
and `AppRouteModal.tsx`, the `reply-dashes` utility in `index.css`, and
`ReadAloudFromHereButton` in `TimelineAssistantRows.tsx`;
the `read-aloud-on`/`read-aloud-off` thread menu items in
`threadActionMenu.logic.ts`, `useThreadActionMenu.ts` and `Sidebar.tsx`, with
the `volume-2` icon in `contextMenuFallback.ts` and
`CommandPaletteThreadActions.tsx`; `readAloudWakeUps` in `ClientSettings`
with its row in `VoiceSettingsPanel.tsx` and search entry; the
`dictationActivity` bridge (`ipc.ts`, `preload.ts`, `channels.ts`,
`methods/appleSpeech.ts`); and the shared code in
[packages/client-runtime/src/read-aloud](../packages/client-runtime/src/read-aloud/),
which the phone's voice mode uses too, exported as
`@t3tools/client-runtime/read-aloud/voice`, since upstream's own read aloud
took `./read-aloud` for `src/readAloud.ts`.

Upstream: since 0.1.14 it has its own read aloud: you play a reply on demand,
with word highlighting, in the voice set under Settings → Voice → Read aloud
(off by default; a local model or a cloud voice). Nothing reads by itself.
Both stay: upstream's section sits above the fork's "Read aloud mode and phone
voice" section, and both use the environment's one ElevenLabs key
(`cloudSpeechCredentials.elevenlabs`). Each reply's footer can show both
buttons: upstream's Read aloud plays that reply alone, and the fork's Read
aloud from here reads on from it.

## Work record

One database holds the work: each task, every named reason it waits, and the
questions put to you. A small program of its own keeps it, beside T3 and not
inside it, so either can restart without the other. It is built to replace
FirstMate's Markdown backlog as the only record of work.

<img src="media/work-page.png" width="700" alt="The Work page: two tiles, Ready not started 4 and Oldest question waiting on you 7 days; a row of started and landed counts for the last 7 nights; then the open work in groups, Waiting on you first, then Running">

- **The record** is `work.sqlite` in the state folder, beside `statev2.sqlite`,
  with its own migration list. It is never part of T3's own database, so an
  upstream migration cannot touch it. Every change is one of a closed list of
  commands, written to an append-only event log with the door it came through
  and a request id; sending the same command with the same request id again
  returns the first result and changes nothing, and a different command under
  a used id is refused. A command the rules forbid is refused with the rule's
  name.
- **`t3-work`** is the only door that plans and closes work in this phase. The
  others write only what they see: a worker reports on its own attempt, and T3
  and the program's timer note threads, restarts and times as they pass. A
  command goes to the program over its socket; with the program away, the
  command writes the file itself, and the request id makes one that went both
  ways land once. Reads open the file read-only and never need the program.
  `--json` prints data on stdout; a refusal exits 2 and prints
  `{"refused":{"rule":…,"detail":…}}`; a failure exits 1. It stays a small
  bundle, because scripts call it often.
- **Experiments and reviews** are two kinds of task, because two facts must
  never share a date. An `experiment` is open while its rule is in force: it
  holds one line saying what is true now, your words for it, and each file it
  switches with what that file must contain or lack. A `review` is open while a
  judgement is owed: it has a day, and may repeat. Ending an experiment leaves
  its reviews owed. A start with no review planned is refused, and so is a
  start, change or end without your words; a change keeps the old line in the
  history. The engine stores the switches and never reads the files: FirstMate
  compares them. `t3-work experiments` lists what is on, what is owed and what
  is late.
- **Workers.** An attempt is one try at a task by one worker in one T3
  thread. It opens before the launch, so its id can be the launch's
  idempotency key; it binds the thread the launch returns, and closes with how
  it ended. A task has at most one open attempt, and so does a thread. A task
  that ever had a worker is never removed, so a launch key is never used
  twice. The coordinator's seat is one registered thread that is never a
  worker's. `t3-work attempts`, `t3-work seat` and `t3-work restarts` show
  them.
- **At each server start** the record's pass (`work/WorkRestartLive.ts`)
  checks the thread of each open attempt. T3 continues a cut turn itself, and
  holds one that is snoozed, settled, stopped or waiting on an answer; the pass
  leaves both alone. For a turn T3 has queued to continue, it waits until that
  continuation settles, then decides. A cut turn T3 cannot continue gets one
  nudge; a later start sends another only when the server stopped that one
  before its turn started, as T3 then cancels it. A turn T3 stopped continuing
  because restarts kept cutting it (T3's own count, read through
  `restartLoopStopped`), one whose nudge was cut too, and a thread that is gone
  open an `attempt-lost` request instead; one found lost
  after the seat's note went out reaches the seat as one more line. Killed
  background work needs nothing: T3 already puts its own note into the
  thread's next turn. The result goes into the seat's restart note and into
  `t3-work restarts`. The seat is the switch: with no seat registered the pass
  does nothing, so retiring it turns the pass off. A seat registered with
  `"wakes":"when-needed"` hears nothing from a start that found no worker lost
  or unbound.
- **When T3 is up before the program**, as after the Mac itself restarts, T3
  waits 2 seconds and then goes on starting. Only the record knows which thread
  is the seat, so every coordinator's restart note waits with the pass, which
  runs when the program answers. A turn T3 resumes meanwhile opens without its
  note, and the note follows as a message of its own. After ten minutes without
  the program the ordinary notes go out instead. None of this happens where no
  program is installed: T3 looks for both the record and the installed command.
- **The seat's conversations.** T3 tells the record which run started the
  conversation now in the seat's thread (`work/WorkSeatLive.ts`): the newest
  run that started fresh (`/clear`, a fresh send, a cold clear, a rotation, a
  full context) or that runs on another provider than the run before it. Each
  new one counts one more conversation, and so does registering the seat again,
  in another thread or as another agent; a restart that continues the seat's
  turn is the same one. T3 works this out from its own run records each time,
  and again at each change to the record, so a missed or repeated event cannot
  miscount and a conversation begun while the program was away is named once it
  is back. A request the seat takes on (`request.claim`) belongs to that
  conversation; once a newer one starts, `t3-work seat` lists it as nobody's,
  above what is due and what is open.
- **Due times.** A promise may have a due time and a follow-up must. A due time
  never moves: opening the same key again with another one is refused. The
  program's timer marks each request due as its time passes
  (`request.fall-due`, through the engine's door). T3 hears the change and
  sends the seat one message for it, queued after the seat's turn and after any
  continuation T3 has pending, and named by the request and the seat's thread,
  so telling it again sends nothing.
- **The next two are built but not connected.** FirstMate does not read
  workers' reports or answer a nudged worker yet, so `server.ts` leaves
  `WorkAttemptsLive.layer` out and offers `t3_work_report` to no thread, until
  the task `wm-phase3-fm-reports` connects both. Until then T3 describes no
  worker's thread, and the record takes a worker nobody described as held by T3
  (`unseen`), which never lapses. Only an attempt whose launch never named a
  thread does.
- **Workers report.** A worker tells the record where its task stands with the
  MCP tool `t3_work_report`: working (with a wait on something outside, until a
  time, or on you), blocked, needs a decision, done or failed, in one line. The
  record stamps it with the thread it came from, so a worker can only report
  its own attempt. Every state but working opens a `report` request, due at
  once, so the seat is woken as for a due time; a newer report takes the old
  one's place, and the same report again changes nothing. Threads bound to an
  open attempt see the tool. So does every thread while a launch the record
  has not bound yet is under 10 minutes old, because the new thread lists its
  tools before it is bound; the record refuses a report from a thread that is
  no worker's. Subagents and outside clients never see it. T3 keeps the list
  of workers in memory from the record's changes, so listing an agent's tools
  never waits on the record. An agent lists its tools once, so while an
  installed program has not answered yet every thread is offered it.
- **Who holds each attempt** is worked out when it is read, never stored, from
  what T3 last saw of the thread, the worker's latest report and the record's
  open requests and decisions: the worker (a turn running, or a wait on
  something outside), T3 (a continuation, a usage limit until its reset), the
  seat (a request names the attempt), you (an approval or question, a snooze,
  a decision, or a wait on you), or nobody. T3 records only what it sees
  (`attempt.observe`, from `work/WorkAttemptsLive.ts`, at each record change
  and each change to a worker's thread); a restart starts no new stretch of
  nobody, because an observation that changes the state starts from when the
  last one ended.
- **A lapse** is 10 minutes of nobody holding an attempt. The record's timer
  marks it (`attempt.lapse`). The first lapse of an idle thread nudges its
  worker once (a message named by the attempt and the stretch, so it is sent
  once); a second lapse, or one whose thread is archived, gone or never bound,
  opens an `attempt-lost` request instead. So does the lapse of a worker that
  last reported blocked, a decision, done or failed, since a nudge would only
  get the same report again. A report of a wait clears the nudge, so the quiet
  after the wait ends nudges again; a bare `working` does not, so a worker
  cannot answer every nudge and never reach the seat. A program that was away
  waits a minute before it finds a lapse, so T3 can first say what its workers
  did meanwhile. `t3-work attempts` and `t3-work seat` show who holds each
  attempt and its last report.
- **Late is computed, never stored.** A review is late once its day has ended
  with nothing recorded, whether or not anything ran. A schedule's day runs
  from 06:00 to the next 06:00 (`day.ts`), because checks run in the night,
  often after midnight; waits and questions still go by the calendar date. The
  next date is the first in the rhythm after the day it ran, so a retry cannot
  cancel the next night's check and missed days fold into one run.
- **`schedules` says nothing of reviews.** It says when a task is next due and
  how often, and hangs off the task, so other repeating work can use it without
  a second table for the same fact.
- **Import and export.** `t3-work import --backlog <file> [--archive <file>]`
  fills an empty record from FirstMate's `backlog.md` and `done-archive.md`,
  reading hold lines and recorded answers into typed fields. `t3-work export
  --to <folder>` writes both files back; an untouched import comes back byte
  for byte. That export is the way back to the Markdown backlog. It has no word
  for an experiment or a review, so they come out as work in flight and as a
  scout held until its day, with their facts in the notes.
- **The Work page** (sidebar and command palette, desktop and web; the phone
  has none) is read-only and updates when the record changes. With the program
  away it keeps what it last showed and says so. It shows three
  numbers: ready work nothing has started, the age of the oldest question
  waiting on you, and work started and landed on each of the last seven nights
  (22:00 to 08:00), leaving out experiments and reviews. Under them is the open
  work: waiting on you, running, ready, and waiting, each wait named. A started
  task with a named reason counts as waiting, not running.
- **Agents** read it with the MCP tool `t3_work_read`, which costs every agent
  a few hundred bytes of context; `t3_work_report` costs a worker about 1.3 KB
  more (`agentContextBudget.json` counts both).
- **Each morning** (06:00, as the schedules' day ends, and at start-up if the
  day's run is missing) the program checks the record against its own rules,
  writes the result as an event, and keeps a copy in `work-backups/` (the last
  14). A record written by a newer build is left alone: the program stays up,
  and every door answers with the reason.

**The program** (`apps/work`):

- The Mac's launcher keeps it running, as the job `local.t3-work-record`; the
  process list shows it as `T3 Work Record`. It answers on `work.sock` beside
  the record, a file only your user can open, and on no network port.
- `vp run --filter @t3tools/work build`, then `node apps/work/dist/t3-work.mjs
  install --base-dir <T3 home>`, installs it or updates it, and puts the
  command `t3-work` in the home's `bin`. Each build is complete in
  `<T3 home>/work/`, with its own copy of Node, so a T3 install cannot pull it
  away. T3 does not install it.
- An update stops the old build before it starts the new one, so two builds
  never hold the record at once; callers find it away for under 0.2 seconds. A
  build that does not come up is taken out and the one before it put back, and
  so is one whose install is stopped before it answers. A build that already
  moved the record to a newer format cannot be taken back that way: the copy
  made just before is in `work-backups/`.
- `t3-work status` says what is wrong and exits 1 when something is. `t3-work
  uninstall` takes out the job, the command and the builds, and leaves the
  record. It is not called `remove`, because `t3-work remove` removes a task.
- Its timer marks what falls due and what lapses: it wakes at the earlier of
  the two, at each change, and every 15 minutes for a command that wrote the
  file itself.
- **An answered write survives a sudden stop of the Mac.** SQLite waits for the
  disk itself, which costs about 4 ms a write.

**T3 is a caller like any other**, through `packages/work-client`.

- Both sides compare one version number as a connection opens, and a difference
  is refused with the name of the side to update. There is no support for an
  older caller. Raise the number when T3 starts to need a read, a command or a
  field the program did not have before.
- T3 asks by named reads, never by SQL, each on a connection of its own, and
  waits up to 2 seconds for a program that is restarting.
- One more connection stays open and hears that the record changed
  (`WorkRecord.changes`). It comes back with the program and counts its return
  as a change, so whatever hangs on it, the watchers and an open Work page,
  catches up without knowing the program was away.
- **The record answers a request id it has seen without acting again.** News
  that can be the same twice, such as a worker running again after it asked,
  needs a new id each time (`newRequestId`).
- A program that stops cleanly ends a caller's open calls by interrupting them,
  which looks like the caller's own interruption. Go through `WorkClient.call`,
  which turns that and a dropped connection into the same error.

Carry forward: the fork-only folders `apps/work/`, `packages/work-client/`,
`packages/work-engine/`, `apps/server/src/work/`,
`apps/server/src/mcp/toolkits/work/` and `apps/web/src/components/work/`, with
`packages/contracts/src/work.ts` and `apps/web/src/routes/_chat.work.tsx`. The
lines in upstream's files are the ones a merge can drop:

- contracts: the `./work` export in `package.json`, the line in `index.ts`,
  and `work.subscribe` (`WS_METHODS` and `WsWorkSubscribeRpc`) in `rpc.ts`;
- client runtime: `workSubscribe` in `rpc/client.ts` and `workPage` in
  `state/server.ts`;
- server: `WorkRestartLive.layer` and `WorkAttempts.layerUnoffered` with
  `WorkRecord.layer`, and `WorkSeatLive.layer`, in `server.ts`,
  `waitingOnAnswer` in `RestartContinuation.ts`, which the pass shares with
  T3's own continuation, the `work.subscribe` handler in `ws.ts`, its scope in
  `RpcAuthorization.ts` and its name in `RpcInstrumentation.ts`,
  `layerWorkToolkit` and the `workReport` scope in `McpHttpServer.ts`,
  `workersOnly` in `McpInvocationContext.ts` and in `McpToolAccess.ts`'s
  thread-only list, `t3_work_read` in `ClaudeAdapterV2.ts`'s read-only list,
  both tools in `packages/shared/src/t3McpToolPresentation.ts`, the tools'
  bytes in `agentContextBudget.json`, and the three `@t3tools/work*`
  dependencies in
  `apps/server/package.json`;
- upstream's tests: the `WorkRecord` and `WorkAttempts` mocks in three
  harnesses that build the server's services (`ws.test.ts`,
  `wireTransferBenchmark.integration.test.ts` and
  `AgentContextBudget.test.ts`), `WorkToolkit` in the toolkit list of
  `ClaudeAdapterV2.test.ts`, which holds the read-only list to the tools'
  own annotations, and the work report test in `McpHttpServer.test.ts`, which
  holds who is offered `t3_work_report`;
- web: `/work` in `isAppModalPage` (`sidebar/mainAppLocation.ts`), the Work
  item in `SidebarChrome.tsx`, `action:work` in `CommandPalette.tsx`, and the
  route in `routeTree.gen.ts`.

After each upstream merge, run `packages/work-engine`'s and `apps/work`'s tests,
`apps/server/src/work/WorkRecord.test.ts`,
`apps/server/src/orchestration-v2/story/specs/fork-work-restart.story.ts`,
`apps/server/src/provider/AgentContextBudget.test.ts`,
`apps/server/src/mcp/McpHttpServer.test.ts` and
`apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.test.ts`, then open
the Work page from the sidebar and from the command palette.

Upstream: none.

## Confirm card

Sending an email from the life archive needs your own confirm. A card in the
thread shows the whole email; **Confirm send** opens Face ID on the iPhone or
Touch ID on the Mac (the Mac's password with the lid shut), then ten seconds
count down with **Stop**.

<img src="media/confirm-card.png" width="700" alt="The confirm card in a thread: Send this email?, its From, To and Subject, the whole message as plain text, and the buttons Reject and Confirm send">

- **Setting a device up**, once for each iPhone or Mac: the card offers **Set
  up this iPhone to confirm**, then shows the command to run in the archive's
  folder on its computer, which asks for that computer's password. From then on
  the card has Confirm send. Asking an agent to set up this device shows the
  card with no email in it.
- **How a request reaches T3.** The archive's `mail_send` gives the agent an
  address, and the agent passes it to T3's `request_confirm` tool, which waits
  for the outcome up to an hour. The address is all the agent gives: everything
  on the card comes from the archive, so an agent cannot put its own words on
  it. The card outlives the agent's wait, for as long as the archive keeps the
  request (24 hours).
- **The card is a secret card with an address.** It is the `secret_request`
  turn item with one more field, `confirmUrl`, so "Input" in the sidebar, the
  phone's notification, saving and closing all come from upstream's secret
  card. No value is ever asked for, and `secrets.answerRequest` refuses it.
- **T3's server is only a relay.** A device asks through it
  (`confirmRequest.ask`), it reaches only the address on that card, follows no
  redirect, and passes the archive's answer on unread. The archive checks the
  signature, so a wrong or hostile server can refuse a send but never make one.
- **The key** is made inside the device's Secure Enclave and cannot leave it.
  The device keeps the Enclave's sealed copy (the web view's `localStorage` on
  the Mac, SecureStore on the phone), one per archive and environment. It is
  useless on another machine and to anyone who is not recognised. On the phone
  a changed face or a new one ends the key, and the card offers to set up again.
- **A new format** shows "Update the app", and nothing is signed.
- A browser tab and an Android phone show the email and Reject, and say to open
  T3 Code on an iPhone or a Mac. The Nitro phone app shows a line saying so. The
  Mac side needs macOS 26, as the speech helper built beside it does.
- On the Mac the prompt comes from a small helper whose file is named "T3 Code
  (Fork)", because macOS names the prompt after it.

Carry forward: the fork-only files
`packages/contracts/src/confirmRequest.ts`,
`packages/client-runtime/src/confirmRequest.ts` and its test,
`apps/server/src/confirm/`, `apps/server/src/mcp/toolkits/confirm/`,
`native/confirm-key/`, `apps/mobile/modules/t3-confirm-key/`,
`apps/mobile/src/native/confirmKey.ts`, the two `ConfirmRequestCard.tsx` (web
and phone) and `apps/desktop/src/ipc/methods/confirmKey.ts`. The lines in
upstream's files are the ones a merge can drop:

- contracts: the line in `index.ts`, `confirmUrl` on the `secret_request` item
  in `orchestrationV2.ts`, `confirmRequest.ask` in `rpc.ts`, and `confirmKey`
  on the desktop bridge in `ipc.ts`;
- client runtime: the `./confirm-request` export in `package.json` and
  `askConfirmRequest` in `state/server.ts`;
- shared: `request_confirm` in `turnFoldReplies.ts`, which keeps the card out of
  a folded turn;
- server: `confirmUrl` in `Orchestrator.ts`'s secret request, the refusal in
  `SecretRequests.ts`, the handler in `ws.ts`, its scope in
  `RpcAuthorization.ts` and its name in `RpcInstrumentation.ts`,
  `layerConfirmToolkit` in `McpHttpServer.ts`, and the tool's bytes in
  `agentContextBudget.json`;
- web and phones: the branch to `ConfirmRequestCard` in
  `TimelineV2EventRow.tsx` and `ThreadFeed.tsx`, and the line in the Nitro app's
  `AgentRequestCards.tsx`; on the phone also the Face ID text in `app.config.ts`
  and the Swift file in `fingerprint.config.js`;
- desktop: the second helper in `scripts/build-apple-speech.mjs`, the two
  channels, their handlers, and `confirmKey` in `preload.ts`.

After each upstream merge, run `packages/client-runtime/src/confirmRequest.test.ts`
and `packages/contracts/src/secretRequest.test.ts`.

Upstream: none.

## Version

The fork keeps upstream's version number. The desktop app sets up an SSH or
WSL remote by downloading upstream's `t3` release for its own version
(`apps/desktop/src/main.ts`), so a version upstream never released, such as
`0.1.5-fork.1`, has nothing to download. The app name, bundle id and
data folder tell the fork apart. A sync to an upstream nightly keeps the stable
version its source carries (upstream stamps nightly versions only when it
builds): a `-nightly.` version would turn the build into upstream's "T3 Code
(Nightly)", with its icons and update track. A sync to a stable tag stamps that
tag's version the way upstream's release does,
`node scripts/update-release-package-versions.ts <version>`, because the tag's
source still carries the previous release; left at it, the build would announce
the very release it contains.

## Build

```sh
node scripts/build-desktop-artifact.ts --platform mac --target dmg --arch arm64
```

The build is unsigned, so electron-builder skips code signing, and the local
install step signs the app afterwards. The build writes
`release/T3-Code-<version>-arm64.dmg` and a `.zip`. Leave
`T3CODE_DESKTOP_UPDATE_REPOSITORY` and `GITHUB_REPOSITORY` unset. With neither
set, the app has no update feed and cannot update itself into the official
app.
Settings → About → Update track (Stable or Nightly, from upstream 0.1.5) then
only saves the track for this app, which says to reinstall it yourself. It
still moves connected machines that run upstream's `t3` to that track.
