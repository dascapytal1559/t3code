# Usage and limits

Open **Usage** from the sidebar or the command palette, or press `mod+u` on web and
desktop when the terminal is not focused. Press it again to close Usage. Customize **Usage: Toggle** in
**Settings → Keybindings**.

On mobile, choose **Usage** in the workspace navigation.

## Understand your usage

**Usage** combines Codex, Claude Code, Grok, Grok Build, OpenCode, Antigravity, Pi, and Muse Code history
from your connected environments. It shows token use and estimated API-equivalent cost, split by
token type and by speed. These estimates are not your subscription bill.
**Premium** is what Fast and Ultrafast requests cost above standard rates. Cost that cannot be
split, such as a provider-reported cost for a model without public rates, shows as **Other**.

Totals depend on the history available on each server. **Grok** is xAI's Grok CLI, added as the
ACP Registry's Grok Build agent; Usage reads its sessions in `~/.grok/sessions`. History from the
retired Grok Build ACP integration ran the same CLI, so it counts toward the same Grok total, and
instances previously granted usage access keep counting. Grok turns without a saved
completed-turn record are missing from the totals.
Text generation (thread titles, commit messages, PR text, branch names and review guides) is not in
the totals for Codex or Claude Code 2.0.63 and newer, because those runs save no session history.

T3 Code reads an agent's local history only for agents you have turned on and allowed. The first
time you open Usage, it asks which agents to include; change your answer per agent in
**Settings → Providers → Usage access** (web/desktop). Folders listed in `usageArchiveDirs` are
copies you placed there, so they are read without asking. Grok, Grok Build, OpenCode Go and
Antigravity limits, Claude reset credits, Claude's live limit reading, and matching Claude limits to
your account read the agent's sign-in, so they also wait for this permission; until then Claude's
limits come from the CLI alone.

The server keeps scanned usage history for 367 days by default, enough for the 12 months view.
Claude Code deletes its own transcripts after 30 days, so for older Claude usage this history is the
only record left. To change how long it is kept, set `usageHistoryRetentionDays` in
`<T3 home>/userdata/settings.json` to a number of days, or to `"unlimited"`. Lowering the value
prunes older history on the next refresh, and raising it again does not bring pruned history back.
While `settings.json` cannot be read, nothing is pruned.

OpenCode reads its SQLite database and older JSON history. Antigravity reads local conversation
databases, including T3-managed profiles. Set `OPENCODE_DATA_DIR` or `ANTIGRAVITY_DATA_DIR` on the
server to read a different data directory; comma-separated paths read multiple directories.

Grok Build reads account usage from Cursor's API for the account you signed in with in T3 or set as
`CURSOR_API_KEY`. This includes headless T3 sessions and desktop usage across machines; the same
account counts once across connected environments. T3 does not estimate missing tokens from
conversation text.

Usage includes the history of each account you have turned on and allowed. Custom homes follow
the account's home setting or its `CODEX_HOME`, `CLAUDE_CONFIG_DIR`, or `GROK_HOME` environment
variable. Pi reads `~/.pi/agent/sessions`, or the `sessions` directory under
`PI_CODING_AGENT_DIR`. Set `PI_CODING_AGENT_SESSION_DIR` to read a different session directory.
To include sessions saved through `--session-dir` or Pi's `sessionDir` setting, set this environment
variable to the same directory. Pi includes recorded tool and summary costs under `Tools/summaries`.
Muse Code reads native session history, including child sessions, from the home reported by the
configured Muse CLI. Its environment settings, including `XDG_DATA_HOME`, apply. Models without
known prices still contribute tokens and appear as unpriced; set custom prices to estimate their cost.
Use absolute paths or `~/` paths in the account's environment settings; relative environment paths
depend on each project's working directory and cannot be reliably discovered by Usage. Accounts
sharing a history directory count once.

The server saves its first hostname in `<T3 home>/usage-host-id`, so a recreated container keeps
its usage identity when T3 home is persisted. Set `T3CODE_HOST_ID` to choose the identity
explicitly.

When your app and server support different providers, usage totals may cover only the providers
your app understands. Update the app to include newly supported providers.

On web and desktop, use the environment dropdown to filter costs, tokens, and limits. All
environments are selected by default. The dropdown shows which environments are still scanning;
results appear as each one responds, and figures still updating are dimmed. Grok Build shows its last
saved totals first, then updates them when Cursor's API responds.

If recent work is missing or a new model shows no cost, refresh to rescan session history and
update model pricing.

The **By device** breakdown splits usage between **Phone** and **Computer**.
Each device splits into **Direct** (prompts you typed) and **Orchestrated** (prompts an agent sent
on behalf of one you typed). A run counts toward
the message that started it, until you type again while it runs. Work an agent launches, and a
scheduled task it creates, counts where the agent's turn counted at that moment. That work then
counts there until you type about it again: a message you type that reaches it, such as
a reply on a worker's box or a FirstMate message sent from a turn you typed, moves it to the
device you typed on. Snoozing and approving are clicks and move nothing. Phone includes
tablets. Sessions an agent runs outside T3, such as a CLI run in its worktree, count with the
agent's turn. A coordinator's own turns that nobody typed, such as FirstMate's wakes and
background checks, count to the computer as upkeep unless FirstMate says what they were about.
Usage with no sign of the phone counts to the computer, including agent work with
no recorded cause. To see how much of the computer's share is there only by default, and why, run
`t3 usage reasons`. Once usage is more than a day old, its origin is final: the server writes it
down within a day or two and reads it back from then on, so nothing done later changes it. To
write it down sooner, run `t3 usage close --through <time>` with the time's offset, such as
`2026-11-19T15:00:00+11:00` (at least 5 minutes ago); add `--dry-run` first to see what it would
write.

## Split the chart by provider, kind of work, device, process, direction or speed

Beside the chart on **Usage** are five breakdowns of the same window: **by provider**, **by
kind of work**, **by device**, **by process** and **by direction**. When some
usage ran at Fast or Ultrafast, the cost view adds a sixth, **Cost by speed**: Standard, Fast and
Ultrafast, with the premium the faster speeds cost under its card. It is cost only, so switching to
Tokens while it is open splits the chart by provider. One of them is open as a card, and the chart splits
its bars the same way; the others fold down to their colour bar. Click a folded bar to open it in
the chart. The card lists each part with its figure and share; the chart stacks its largest band over the window
on top, so every bar stacks the same way. **By device** and **by kind of work**
draw as a mirror when they split in two: the larger part above a centre line, the other below.
**By process** draws **Direct** above the line and the processes below it, and **by direction**
draws **Input** above and **Output** below. Cost
and Tokens work in every other breakdown, and hovering a bar names
each band. On a phone the breakdowns are tabs under the chart: tap a tab to show that breakdown
and split the chart its way, and tap a row with an arrow to open its parts. Touch the chart, or drag across it, to read a day's
figures; tap the same day again to put them away.

**By provider** lists each provider; click a provider's name (on a phone, tap its row) to leave it
out of the totals, and again to bring it back. On a phone the filter button at the top lists the
providers too, under the environments.

**By device** shows **Phone** and **Computer**, by the origin described above. Click either to
open it into **Orchestrated** and **Direct**: work agents sent for a prompt typed there, and the
prompts typed there themselves. Only the opened device's band splits in the chart. A coordinator's
upkeep counts to the computer, direct or orchestrated by how its turn started. Usage from before T3
recorded the sending device (7 Nov 2026), archived history and usage from a server too old to label
it count as **Computer** · **Direct**.

**By process** shows what FirstMate was doing: **Journal** is filing your voice journals and the
work launched from a journal's items; **Routines** is the upkeep FirstMate launches for a routine,
such as the bedtime routine's tool updates and nightly reviews; **Incidents** is FirstMate handling
production alerts (acknowledging, checking feeds, reading logs, closing or escalating) and the fixes
it patches on its own, while a fix you approve or make yourself stays **Direct**; **Direct** is everything else,
including FirstMate's own wakes and checks. A journal you type into FirstMate yourself still counts
to the device you typed on, as journal work. Usage from before FirstMate labelled its journals is
**Direct**.

**By kind of work** splits usage into groups you name in **Settings → Providers → Kinds of work**.
They start as Trading, Tooling and Projects with nothing in them. Groups are saved on the
environment, so every client sees the same ones. A group holds projects, folders, or both. Click a
group to open it into its projects and folders; each opens and closes on its own, and the page
remembers what you leave open.

**By direction** splits usage into **Input** and **Output**. Click **Input** to open it into
cache reads, cache writes and uncached input. In cost, cost no category accounts for is **Other**.

### Choose what a kind of work opens into

In **Settings → Providers → Kinds of work**:

- The colour swatch, per group, gives the group a colour of its own on the Usage page, and its
  projects and folders without their own colour take shades of it; **Reset** returns the group to
  the palette's colour for its place in the list.
- **Members**, per group, lets the group open into its projects and folders. It is on unless you
  turn it off; a shared group never opens.
- **Shown**, per project or folder, gives it a row of its own when its group opens. The projects
  and folders you hide get no row, but still count to the group's total and show as an unlabelled
  grey end of its bar when it opens.
- The colour swatch, per project or folder, gives its row a colour of its own on the Usage page;
  **Reset** returns it to its group's shades. The colour moves with the member to another group.
- **Only shown**, per group, gives rows only to the members you mark **Shown**, so a group of many
  projects can show just a few; a project you add later starts hidden there. Switching it keeps the
  same rows.
- **Name members by** names them by **Project name** or by **Repository**, the repository's folder
  name. Two projects of one repository show as one.

### How usage finds its group

A model call in a T3 thread's session counts to that thread's project, wherever the session ran. A
folder entry still takes its own folder when it is as close as the thread's project. Any other call
is placed by the folder its session ran in:

1. A **project** covers its folder and subfolders, and the same places in the repository's
   worktrees, wherever they live. A worktree T3 ran a thread in still counts after it is removed,
   and a no-mistakes review counts to the repository it reviewed.
2. A **folder** entry covers that folder and its subfolders only, not worktrees elsewhere. Type an
   absolute path on the environment's machine, or start it with `~/` for the server's home.
3. When several entries cover a call's folder, the **closest** wins: the one with the fewest
   folder levels between it and where the call ran. A folder entry wins a tie with a project. A
   project in no group still takes its own folder.
4. Older Claude and Codex history with no folder of its own is placed by its session's folder.

Usage in a project with no group, in no project, or with no folder at all counts to the group with
**Default** on, under the project it ran in or **No project**. With no default group, it is
**Other**. Only one group can be the default. Make the default your broadest kind of work, so a
project you add later never disappears into Other.

A coordinator, such as FirstMate, can claim one of its turns for the worker it is about, with
`t3_usage_claim` and `fromThread` naming the worker's thread. That turn then counts with the
worker's kind of work instead of the coordinator's.

### Shared groups and sharing Other

Turn on **Shared** for a group whose work serves all the others, such as a coordinator. A shared
group gets no band. In each bar, its usage is split across the groups that are not shared, in
proportion to their own usage in that bar, so every bar and the total still add up and the ratio
between the other groups does not change. Tokens and cost are each split by their own measure. When
a bar has no usage in those groups, the window's proportions are used instead; when the window has
none either, the usage stays **Other**.

**Share Other** spreads usage in no group across the groups the same way, so the chart has no Other
band. It is off by default, and with a default group there is nothing left to share. When the
kind-of-work card is open and any usage was spread, a line under it says how much, from which
groups, and that it was split by each day's ratio of the others, such as Work : Engine. Exported
records keep
each call's own group in `group`, and in `member` the project or folder entry in it that placed the
call: its `key` (the project's id, or `folder:` and the folder entry as you typed it), its `name` as
**Name members by** names it, and `hidden: true` when it gets no row of its own. Like the Usage
page, which shows members with one name as one row, `member` is `null` for usage in no group, and
for a shared group or one with **Members** off.

### Example: a coordinator and its workers

A coordinator agent runs in its repository's main folder, `~/work/coordinator`, and plans work
for other projects. Its workers change the coordinator's own repository in worktrees under
`~/worktrees/`. To count the workers' changes as tooling, and spread the coordinator's own
planning across everything it plans, set:

- **Tooling**: the `coordinator` project, so worker worktrees count here.
- **Product**: the projects the coordinator plans for.
- **Coordination**: the folder `~/work/coordinator`, **Shared** on. Its folder entry and the
  project are equally close to the main folder, so the folder entry takes the coordinator's own
  sessions, while worktrees outside that folder stay with the project.

The same groups in `<T3 home>/userdata/settings.json`, with each project's id:

```json
{
  "usageWorkGroups": [
    { "name": "Tooling", "projectIds": ["<coordinator project id>"] },
    { "name": "Product", "projectIds": ["<app project id>", "<site project id>"] },
    { "name": "Coordination", "projectIds": [], "folders": ["~/work/coordinator"], "shared": true }
  ],
  "usageWorkShareOther": true
}
```

## Count agent sessions T3 does not run

A session-start hook makes every Claude, Codex, and Grok session on the server's machine register
itself in `<T3 home>/userdata/session-register` (the T3 home is `~/.t3` unless you set
`T3CODE_HOME`). A session started by a T3 agent, such as a review or a child CLI run, then counts
to the turn its thread was running when it started, wherever it ran. If you move that agent's work
to your other device while the session runs, by typing to it, the session's later usage moves too.
A session started with no T3
thread or FirstMate task behind it, such as one you start in a terminal, counts to **Computer**.
Sessions T3 runs itself are unaffected. Registration needs no running server and never delays or
fails a session.

The hook is a small shell script that the desktop app and the `t3` package do not include.
Download `session-register-hook.sh` from the `apps/server/scripts` folder of the T3 Code repository
your server runs, save it somewhere it will stay, such as `~/.t3/session-register-hook.sh`, and
make it executable (`chmod +x`). It takes the tool's name and the register folder. In the
examples, replace `<hook>` with its full path and `<register>` with the folder, for example
`$HOME/.t3/userdata/session-register`.

- **Claude Code:** add it to `~/.claude/settings.json`, and to the `settings.json` of each profile
  you run with `CLAUDE_CONFIG_DIR`:

  ```json
  {
    "hooks": {
      "SessionStart": [
        { "hooks": [{ "type": "command", "command": "<hook> claude <register>", "timeout": 5 }] }
      ]
    }
  }
  ```

- **Codex:** turn on `hooks = true` under `[features]` in `~/.codex/config.toml`, then add the
  same block to `~/.codex/hooks.json` with `codex` in place of `claude`. Codex may ask you to
  approve a new hook before it runs.
- **Grok:** Grok also runs the hooks in `~/.claude/settings.json`, and the hook records those
  sessions as Grok's. If you skipped that file, save the same block with `grok` in place of
  `claude` as `~/.grok/hooks/t3-session-register.json`.

To check a tool, start a session in it and look for a new line in the register folder's file for
the current month.

## Set custom model prices

On web or desktop, open the environment dropdown on **Usage**, then choose **Model prices** to add,
edit, or reset a model's estimated price. **Apply to** starts with your current Usage filter;
choose all environments or select individual destinations. Enter the exact model ID and USD
rates per million input and output tokens. You can enter any model ID, including models
without public pricing.

Cache read and cache write rates are optional and use the input rate when blank. Enter `0` for
tokens that are free. Saved prices replace automatic pricing for all of that environment's
history and are shared with clients connected to it. When environments have different prices,
cells show **Mixed**. Edit rates directly in the table, then choose **Save changes** to apply all
edited rows. Untouched cells keep each environment's rate. Select one environment to inspect its
prices. **Reset to automatic** marks a model's override for removal when you save; you can undo
it before saving.

To count one model as another, such as a preview model under its released name, enter the target
model ID under **Map to**. The mapped model no longer appears on **Usage**: its tokens and cost
move to the target model and use the target's price. Clear **Map to** or reset the row to show
the model on its own again.

Each destination reports whether the change saved. Offline or unavailable environments are
marked **Not saved**. Reconnect them and choose **Retry failed saves** to finish the same change
without writing again to environments that already saved. Changes are not queued after you close
the dialog.

## Show only some models

To count only some models, or to leave some out, add `usageModelFilter` to the server's
`settings.json` in its `userdata` directory, such as `~/.t3/userdata/settings.json`:

```json
{
  "usageModelFilter": {
    "include": [{ "provider": "claude", "model": "orbit-1" }, { "model": "orbit-2" }],
    "exclude": [{ "model": "drift-9" }]
  }
}
```

`include` keeps only the listed models and `exclude` leaves the listed models out. `provider` is
one of `claude`, `codex`, `cursor`, `grok`, `opencode`, `antigravity`, `pi`, or `muse`; omit it
to match a model ID from any provider. Use the model ID that Usage shows without **Map to**, such
as a provider-prefixed ID for Pi. Filters apply before **Map to**, so a model you leave out is not
counted under its mapped name. Usage applies each environment's own filter. Remove the setting to
show every model again.

If the setting is invalid, Usage ignores it and shows every model, and the next save of any other
setting removes it from `settings.json`.

## Track subscription limits

**Usage → Limits** gives every provider a card that lists each subscription account it can see
as a row, so several Codex or Claude accounts across your enabled environments and hubs sit one
under the other. The long bar is the account's weekly limit, or the provider's main limit when it
has no weekly one, with how much is left at its right and when it resets after the account's name.
A provider with one account shows only the reset. The short, paler bars to the right are its other
limits, such as Fable's share of the weekly or the 5-hour session, each under its own heading. A
gap means the account does not report that limit. The line across a bar marks even pace: how much
would be left now if you spread the limit evenly over its window. Claude's monthly spend is not
shown here. Antigravity counts Gemini models apart from Claude and GPT models, so its card lists
each as a row of its own.

To see quota counting up instead, turn on **Settings → Threads → Usage limits → Show quota as used
instead of left**. Bars then fill as you use quota, figures read as used, and the pace line marks how
much of the window has passed, and the usage screens say quotas where they said limits, so
**Usage → Limits** reads **Usage → Quotas**. The switch is saved on every connected machine, so it
applies on desktop, web and phone alike. Home-screen widgets still show what is left.

Tap a bar, or on web and desktop hover or click it, for that limit's reset time, the account's plan,
where it is signed in, and its banked reset credits, with **Use reset** to spend one. On a phone, a
Claude account with extra usage also shows how much of its monthly spending limit is used.
Claude resets are not available when the server runs on macOS, where Claude keeps its login in the
Keychain.

The same account signed in on more than one environment, or reported by a hub as well, counts once.
Filter with the environment dropdown to see what a single machine has.

When a Claude or Codex account has no overall weekly quota left, its session shows 0% left. The next refill depends on both reset times: an exhausted session must also reset,
and a partly spent session may only regain its unused portion when the week resets. Missing or
stale reset times have no refill estimate; refresh Limits for a new reading. Claude's
model-specific weekly allowances keep their reported values.

Limits stays current while it is open. Pace and reset times move with the clock, and the selected
connected environments are checked when you open Limits, when you come back to it, and every five
minutes while you use it. Automatic checks of an environment start at least four minutes apart,
including after a failed check. If a window still looks stale, refresh Limits to re-check every
provider and hub. A limit's details
say how long ago its account's limits were read.

Pick `/usage-limits` from the composer's command menu, or send it as a message, to check the
current model's limits without leaving the conversation. The result opens above the composer and
closes when you dismiss it or send your next message. It uses the same snapshot as **Usage → Limits**, so it does not run the agent or refresh
anything. The command is offered only for providers that appear under **Usage → Limits**.

To keep them in view on web and desktop, turn on **Usage limits** in **Settings → Appearance → Thread details**, or right-click the thread details card.
The bottom of the thread details card then shows how much is left in each limit window of the
current provider account. Some windows, such as a weekly Opus limit, count only one model. Hover a
row to see when it resets and your pace. Turn on **Context window** to also show the thread's
context use against the model's limit. A tick on the bar marks where the provider compacts
automatically, when it reports that point. Drag the grip at an item's left edge to move it on the card.

OpenCode 2 servers that report usage, including external ones, show Go allowances and Console
budgets for the connected workspace. A local OpenCode also reports its Go session, weekly, and
monthly allowance from your own key. Those local limits need an OpenCode Go API key, or an OpenCode Console connected
in OpenCode with an API key. A Console browser sign-in alone does not report them. You can also add
your Go API key as `OPENCODE_API_KEY` in the OpenCode instance's **Environment variables**, then
refresh provider status. Grok Build reports
its monthly allowance, including separate Auto and API usage, for `CURSOR_AUTH_TOKEN` when it is set,
otherwise for the account you signed in with in T3 or set as `CURSOR_API_KEY`. On a phone, tap one
of those allowances to see which models it covers.
Sign-in and API keys report limits only with Cursor's default API endpoint. If you configure a custom
Cursor endpoint, use an explicit `CURSOR_AUTH_TOKEN` for limits.

Grok reports the weekly or monthly allowance of the account you signed in to with `grok login`.
Grok signed in with an API key (`XAI_API_KEY`), or set up with a custom sign-in or endpoint in its
config, reports no limits. When Grok's sign-in has expired, its limits show as unavailable until
Grok runs again. The same account read through a CLIProxyAPI hub counts once.

Antigravity's Google sign-ins report the Gemini and Claude/GPT 5-hour and weekly limits through
`agy usage`, which needs Antigravity 1.5.22 or newer. The same Google account is not matched across
environments, so it can appear once per environment.

Muse Code reports its session and weekly windows and its tier once the Muse CLI has run in a thread.
Until then it shows no limits. Readings are not kept across a server restart.

API-key accounts may not report subscription limits. This also applies to Claude connections
using a proxy through `ANTHROPIC_AUTH_TOKEN`.

## Connect a CLIProxyAPI hub

To see pooled accounts, open **Settings → Providers → Usage providers → Add hub**. Choose the
environment that will connect to the hub and enter its URL and management key.

The hub's Codex, Claude and xAI (shown as Grok) accounts appear under **Usage → Limits**;
accounts for other providers, including Antigravity, are not read. Codex accounts show banked reset credits; select an
account and choose **Use reset** to redeem one. No hub plugin is required.

This connection supplies usage information; configure
the provider separately to send agent requests through the hub. A thread uses the hub's limits and
reset times only when its provider's endpoint has the same address as the hub, for example
`http://127.0.0.1:8317` for both. Remove the hub from the same settings section when you no longer
need it.

## Connect an HTTP quota source

In **Settings → Providers → Usage providers → Add HTTP source**, choose the environment that can
reach your quota server and enter the full endpoint URL. If the endpoint requires authentication,
supply a bearer token. The selected T3 environment sends a read-only GET with
`Accept: application/json` and shows the result in **Usage → Limits**.

Return JSON in this format, with stable IDs for accounts and their windows.

```json
{
  "version": 1,
  "accounts": [
    {
      "id": "primary",
      "label": "My coding plan",
      "providerInstanceId": "work-codex",
      "windows": [
        {
          "id": "monthly",
          "kind": "monthly",
          "label": "Monthly budget",
          "usedPercent": 35,
          "resetsAt": "2026-12-01T00:00:00Z"
        }
      ]
    }
  ]
}
```

Set `kind` to `session`, `weekly`, `monthly`, or `other`. Use a percentage from 0 to 100 and
omit `resetsAt` when the reset time is unknown. Your quota server handles the upstream provider
credentials and APIs. Set the optional `providerInstanceId` to the exact instance ID configured for that environment
in **Settings → Providers**. The account’s quota windows then appear in the
thread details usage card on web and desktop when that instance is selected. Accounts without
a binding still appear in **Usage → Limits**.

## Subscription usage widget

Add **Subscription usage** from your iOS or Android widget gallery to see remaining Codex and
Claude quotas. Tap it to open **Usage → Limits**; on Android this works while T3 is running in
the background, otherwise open the app from the launcher. On iOS, use **Edit Widget** to choose
Session, Weekly, or both for each provider. Reopen T3 to refresh expired readings.

## Keyboard shortcuts

On web and desktop, open Usage from the command palette. While on Usage,
press `C`, `T`, or `L` for Cost, Tokens, or Limits while not typing in a field.
Use `Ctrl+Shift+1` through `Ctrl+Shift+6` (`Cmd+Shift+1`–`6` on macOS) for the past
24 hours, 7 days, 30 days, 90 days, 6 months, or 12 months. Period shortcuts do nothing on Limits.
Press `↑` or `↓` to open the previous or next breakdown card.
Press `Escape` to return to the previous page. Customize these shortcuts in
**Settings → Keybindings**.
