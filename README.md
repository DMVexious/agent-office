# Agent Office

A small app for your own machines that tracks your Claude Code, Command Code and Hermes sessions. It shows:

- **Office tab, a pixel office:** each session is a worker. They type at a desk while working, raise a "?" when they need your permission, and take a break when idle. Subagents walk over and sit next to the desk that called them. You can decorate it, move the furniture and dress the workers (see "Decorating the office"), answer Claude Code's permission questions from it (see "Answering from the dashboard"), and when your local Extensa model is running, idle workers wander around and make small talk (see "Office small talk").
- **Stats and costs tab, for 1 day, 3 days, 7 days, a month or a year:** tokens, API-equivalent cost, sessions, active hours, prompts and subagent runs, split by project, agent and model, with a short recap.
- **Projects tab:** active, unfinished (uncommitted files or unpushed commits), stale, or clean, with TODO counts and the last commit.

<p align="center"><img src="docs/images/office.png" alt="The office: two machines, workers at their desks, helpers beside a desk, and a coworker making small talk" width="100%"></p>

<p align="center"><sub>The screenshots here use made-up demo sessions, not real work.</sub></p>

It has no dependencies to install. You only need **Node.js 22.13 or newer**.

## What it looks like

### The office, alive

Workers type while their session runs, raise a "?" when they need your OK, and walk off for a break when it is idle. Helpers (subagents) sit next to the desk that called them.

<p align="center"><img src="docs/images/office-alive.gif" alt="Workers typing at desks, two helpers beside a desk, and idle workers wandering with small talk" width="100%"></p>

### Click a worker and ask what it is doing

When your local model is running, click any worker and ask. It answers in character from its live status only (state, tool, project folder name and its helpers), never from your prompts or code.

<p align="center"><img src="docs/images/talk.gif" alt="Clicking a worker, picking a question, and the answer typing out in a dialog" width="80%"></p>

### Answer permission questions from the dashboard

<p align="center"><img src="docs/images/approvals.png" alt="A waiting-on-you card showing a Bash command with Allow once and Deny buttons" width="100%"></p>

### Stats and costs

<p align="center"><img src="docs/images/stats.png" alt="A line chart of tokens per day, a row of totals, and splits by project, agent and model" width="100%"></p>

### Projects

<p align="center"><img src="docs/images/projects.png" alt="A grid of projects marked active, unfinished or clean, with branch, TODO count and last commit" width="100%"></p>

### Make it yours

<p align="center"><img src="docs/images/decorate.png" alt="Theme, floor and furniture toggles, plus shirt colours and head accessories for each kind of worker" width="100%"></p>

## How it fits together

```
 MSI (Windows)                                   Raspberry Pi
 ┌───────────────────────────────┐               ┌──────────────────────────┐
 │ Claude Code ──hooks──┐        │               │ Hermes (state.db)        │
 │ ~/.claude transcripts├─▶ collector ─┐        │ Claude Code (if used)    │
 │ ~/.commandcode files ┘        │     │        │        │                 │
 │                               │     ▼        │    collector ──queue──┐  │
 │            hub + dashboard ◀──┴─────┴────────┼───────────────────────┘  │
 │            http://localhost:7777              │  (over Tailscale)        │
 └───────────────────────────────┘               └──────────────────────────┘
```

- **Collector** (one per machine): reads Claude Code's and Command Code's transcript files for tokens, listens to Claude Code hooks for live state, reads Hermes' database, and takes git snapshots of your projects. If the hub can't be reached (laptop asleep), it keeps everything in a queue and sends it later.
- **Hub** (one, on the MSI): stores everything in SQLite, serves the dashboard, shows Windows alerts and sends the nightly Telegram recap.
- Nothing else is sent anywhere, apart from the recap to your own Telegram bot once you set it up. Hooks pass on only the event name, session id, folder, tool name and subagent type, never your prompts or Claude's replies.

## Setup on the MSI (Windows)

1. Install Node.js LTS from nodejs.org if `node --version` shows less than 22.13.
2. Put this folder somewhere permanent, for example `C:\agent-office`.
3. In PowerShell, from that folder, look at what the installer will change, then run it:
   ```
   node setup\install.js --dry-run
   node setup\install.js --machine MSI
   ```
   It adds 9 async hooks to `%USERPROFILE%\.claude\settings.json` and sets `cleanupPeriodDays` to 365 there, so Claude Code keeps a year of transcripts instead of 30 days (a backup is saved next to it). It also copies five example personas into `%USERPROFILE%\.claude\agents\` without overwriting yours, and writes `%USERPROFILE%\.agent-office\collector.json` and `hub.json`.
4. Start it:
   ```
   powershell -ExecutionPolicy Bypass -File setup\windows\start-office.ps1
   ```
   The dashboard opens at http://localhost:7777. To start it at every sign-in, run `setup\windows\add-to-startup.ps1` the same way.
5. Restart any open Claude Code sessions so they pick up the hooks. Older sessions still show up from their transcripts, just without the live "?" and tool bubbles.

## Keep a year of history now

Claude Code deletes transcripts older than 30 days. To stop that today, before setting up anything else, run this once from the agent-office folder:

```
node setup\install.js --history-only
```

It only sets `cleanupPeriodDays` to 365 in `%USERPROFILE%\.claude\settings.json` (a backup is saved first; add `--dry-run` to look first). A longer value you already set is kept. Files already deleted can't come back. A project's own `.claude\settings.json` can still set a shorter value for that project.

## Setup on the Raspberry Pi (over Tailscale)

The Pi's collector reads Hermes (and Claude Code, if you use it there) and sends to the hub on the MSI over Tailscale, with a shared token. While the MSI is off or asleep, the Pi keeps everything in a queue and sends it later. Run steps 1 to 4 in PowerShell on the MSI, from the agent-office folder.

1. **Find the two Tailscale addresses.**
   ```
   tailscale ip -4        # the MSI's address, like 100.101.102.103
   tailscale status       # find the Pi's name or 100.x address in the list
   ```
2. **Make a token and share the hub.** Run `node setup\install.js --new-token`, put the result in `%USERPROFILE%\.agent-office\collector.json` as `"token": "..."`, then restart with:
   ```
   powershell -ExecutionPolicy Bypass -File setup\windows\start-office.ps1 -ShareWithPi
   ```
   (If you use the startup shortcut, run `setup\windows\add-to-startup.ps1 -ShareWithPi` too.)
3. **Let the Pi through the firewall, from Tailscale only.** Once, in PowerShell opened as administrator:
   ```
   New-NetFirewallRule -DisplayName "Agent Office (Tailscale)" -Direction Inbound -Protocol TCP -LocalPort 7777 -RemoteAddress 100.64.0.0/10 -Action Allow
   ```
   100.64.0.0/10 is the range Tailscale addresses come from, so other networks still can't reach port 7777.
4. **Copy the folder to the Pi.** Windows has `scp` built in. Use your Pi user name and the Pi's Tailscale name or address:
   ```
   scp -r C:\agent-office pi@<pi-name>:~/
   ssh pi@<pi-name>
   ```
5. **On the Pi: Node 22.13 or newer.** Check with `node --version`. If it's missing or older, and `uname -m` prints `aarch64` (64-bit Raspberry Pi OS):
   ```
   curl -fsSL https://deb.nodesource.com/setup_lts.x | sudo -E bash -
   sudo apt-get install -y nodejs
   ```
   On a 32-bit system (`armv7l`), NodeSource doesn't help; install Node with nvm instead. The service in step 7 uses whichever `node` you ran the installer with.
6. **On the Pi: look at Hermes, then configure.**
   ```
   cd ~/agent-office
   node collector/collector.js --inspect-hermes
   node setup/install.js --machine pi --hub http://<MSI tailscale IP>:7777 --token <token> --no-hooks --no-agents --systemd
   ```
   Leave out `--no-hooks --no-agents` if you run Claude Code on the Pi too (that also gives the Pi a year of history). `--systemd` writes `~/.config/systemd/user/agent-office-collector.service` with the right paths.
7. **On the Pi: start it and keep it running.**
   ```
   systemctl --user daemon-reload && systemctl --user enable --now agent-office-collector
   sudo loginctl enable-linger $USER
   ```
8. **Check it.** `journalctl --user -u agent-office-collector -f` should show `machine "pi" -> hub http://100...`. From the Pi, `curl http://<MSI tailscale IP>:7777/api/live` should print JSON. The Pi's room in the office fills in within a minute. If curl can't connect, check step 3 and that the hub was started with `-ShareWithPi`.

If you'd rather have the dashboard and the nightly recap always on, run the hub on the Pi instead (`setup/pi/agent-office-hub.service`, token in `~/.agent-office/hub.env` as `AGENT_OFFICE_TOKEN=...`) and point the MSI's collector at the Pi. Windows alerts only show when the hub runs on Windows.

## Alerts when a worker needs your OK

When a Claude Code session (on the MSI or the Pi) stops to ask for permission, the hub shows a Windows notification: "Claude Code needs your OK", with the project and the tool. Clicking it opens the dashboard. One wait gives one notification, and old events that arrive late from the Pi's queue don't make one.

It uses Windows PowerShell's built-in notification support, so nothing is installed. Settings, in `%USERPROFILE%\.agent-office\hub.json`:

```json
"alerts": { "windows": true, "whenIdle": false }
```

Set `whenIdle` to true to also hear when a session finishes and waits for your next message. Windows Focus or Do Not Disturb hides these like any other notification. Restart the office after changing `hub.json`.

## Nightly recap on Telegram

Each evening the hub sends you a short message: sessions, projects worked on, tokens, API-equivalent cost, prompts and tool calls, subagent runs, the day's last commit per project, and anything still waiting for your OK. The default is 21:30, Asia/Shanghai time. If the MSI was off then, it sends as soon as the hub is back the same day.

1. In Telegram, message **@BotFather**, send `/newbot` and follow its steps. It gives you a bot token. (Hermes's existing bot token also works for sending, but then skip step 3 and get your chat id another way, because `--find-chat` would interrupt Hermes.)
2. Open `%USERPROFILE%\.agent-office\hub.json` and paste the token into `"botToken"`. Keep this file to yourself: the token controls the bot.
3. Send your new bot any message, then run `node hub\recap.js --find-chat` and put the number it prints into `"chatId"`.
4. Look at today's recap with `node hub\recap.js --preview`, send a test with `node hub\recap.js --send-now`, then restart the office so the hub picks up the settings.

```json
"telegram": { "botToken": "...", "chatId": "...", "recapTime": "21:30", "timeZone": "Asia/Shanghai", "includeTitles": false }
```

Change `timeZone` to any IANA name, like `Asia/Jakarta`. Session titles (the first words of your prompts) stay out of the recap unless you set `includeTitles` to true.

## Personas and accessories

Every agent and subagent gets its own character.

| Who | Look |
|---|---|
| Claude Code | clay shirt, headphones |
| Command Code | green shirt, cap |
| Hermes (Pi) | purple shirt, white hair, headset |
| Explorer (Explore subagent) | cyan, binoculars |
| Planner (Plan subagent) | blue, glasses |
| Helper (general-purpose) | yellow, cap |
| Your own subagents | from their `.md` file |

Accessories: headset, headphones, glasses, cap, beanie, hardhat, beret, binoculars, bowtie, visor, bandana, crown.

For your own subagents, the office reads the agent file in `~/.claude/agents/` or a project's `.claude/agents/`. Claude Code's `color` sets the shirt, and three extra lines set the rest (Claude Code ignores them):

```yaml
---
name: code-reviewer
description: Reviews a change for bugs before it's committed.
color: red
office-accessory: crown      # any accessory above
office-hair: black           # brown, black, blonde, ginger, white, or a #hex colour
office-shirt: "#3aa0ff"      # overrides color
---
```

The five examples in `setup/agents/` are code-reviewer, test-runner, docs-writer, debugger and pi-keeper. Call one with `@agent-code-reviewer`, or let Claude pick it from its description. Built-in looks live in `shared/personas.json`.

## Decorating the office

Press **Decorate** above the office to pick a theme (night, day, retro), a floor, which furniture and decorations to show (window, clock, posters, whiteboard, bookshelf, server rack, plants, beanbags, floor lamp, arcade machine, fish tank, office cat, coffee corner, string lights, rug), and each worker's shirt colour and hat or accessory.

Press **Move furniture** to drag things around with a mouse or a finger. On a keyboard, Tab to a piece and use the arrow keys (Shift moves further). Press **Done moving** when you're finished. **Put furniture back where it started** undoes all moves.

Changes are saved on the hub in `%USERPROFILE%\.agent-office\office.json`, so every screen shows the same office. From a phone or another computer, changes need the control key (see below); without it they're kept in that browser only.

## Answering from the dashboard

Claude Code can ask the dashboard instead of only the terminal when it wants permission for a tool. It's off until you turn it on, because it changes `settings.json`:

```
node setup\install.js --web-approvals
```

This adds one more hook (`hooks/approve.js`) for Claude Code's permission question. When a dashboard that can answer is open, the question shows in a **Waiting on you** card on the Office tab with the tool, the project and the command or file, and you press **Allow once** or **Deny**. If nobody answers within 45 seconds, Claude Code asks in the terminal as usual. If no dashboard that can answer is open, it asks in the terminal straight away, with no wait. If the hub or collector isn't running, the same.

- One thing to know: while a dashboard is open, a question you'd rather answer in the terminal shows there only after the wait runs out. Change the wait with `"webControl": { "waitSeconds": 20 }` in `hub.json`, or turn it off with `"approvals": false`.
- **Allow once** allows that one call. It doesn't add a rule, so the next call asks again.
- On the MSI itself, the dashboard can answer without any setup. From a phone or another computer over Tailscale, paste the control key once in the **Answer from this screen** card. The key is in `%USERPROFILE%\.agent-office\control-key` on the MSI; anyone with it can approve tool use, so keep it to yourself. To change it, delete the file and restart the office.
- The hub only accepts these answers from the dashboard's own page, opened by `localhost`, the machine's name, a Tailscale name or an IP address, so another website open in your browser can't answer for you.
- Take it out again with `node setup\install.js --no-web-approvals`.

Sending new messages to a running session from the web isn't part of this. Claude Code doesn't offer a supported way to do that for a normal terminal session yet.

## Office small talk

When your local model is running, idle workers get up from their desks, wander around the room and now and then say something in a speech bubble. The office chip at the top names the model. When it's off, they stand by the coffee as before and nothing is sent anywhere.

The hub looks on the MSI itself for a model whose name contains "extensa" or "heretic", on port 8087 first (your Extensa server's OpenAI-style API at `http://127.0.0.1:8087/v1`), then the usual local ports: Ollama (11434), LM Studio (1234), llama.cpp or text-generation-webui (8080, 5000, 5001) and vLLM (8000). A server inside WSL is reached through `localhost` from Windows, as long as WSL's localhost forwarding is on (it is by default). To check, open http://127.0.0.1:8087/health in a browser on Windows. If that doesn't load, start the server in WSL listening on `0.0.0.0`, find WSL's address with `wsl hostname -I`, and set `"url": "http://<that address>:8087"` below. If yours runs somewhere else, or under another name, set it in `hub.json`:

```json
"chatter": { "url": "http://localhost:8080", "match": "extensa|heretic", "everySeconds": 40 }
```

The model is told only a worker's name (Claude Code, Hermes...), whether it's working, waiting or on a break, and the project folder's name. Never your prompts, code or Claude's replies. `"enabled": false` turns it off.

## What's tracked from where

| Agent | Tokens and cost | Live state |
|---|---|---|
| Claude Code (Windows, Pi) | transcripts in `~/.claude/projects` | hooks |
| Hermes on the Pi | its `state.db`, shown per platform (for example "hermes (telegram)") | new messages in the last minutes |
| Command Code (`cmdc`) | its transcripts in `~/.commandcode/projects` | new messages in the last minutes |
| Claude Duet | not available | shown as "no data source yet" |

Costs are what the same tokens would cost on the Claude API, from `shared/prices.json`. On a Pro plan you don't pay these; they show how much work was done. Hermes on a non-Claude model shows tokens only.

Claude Code deletes transcripts after 30 days by default; the installer raises that to a year (see "Keep a year of history now"). The hub also keeps its own copy of the numbers from the day you start it, so the office keeps counting even after files are deleted.

Command Code: the reader follows the session format in Command Code's docs and its published package (version 1.96.1): one JSONL file per session with token counts and its own cost estimate on each reply. Claude models are priced from `shared/prices.json`; other models use Command Code's own estimate. If a later version changes the format, run `node collector/collector.js --inspect-command-code` and share what it prints. It shows file names, line types and key names only, never what was said.

WSL: if you use Claude Code inside WSL too, run a second collector there with `--machine MSI-WSL`.

## Updating

Once this folder is a clone of the private GitHub repo, one command updates it and restarts the office. On the MSI:

```
powershell -ExecutionPolicy Bypass -File setup\windows\update-office.ps1
```

On the Pi:

```
sh setup/pi/update-office.sh
```

Each pulls the latest code, re-applies the hooks (keeping choices like web approvals, with a backup of `settings.json` before any change) and restarts. Your settings, keys and history in `~/.agent-office` aren't touched.

## Commands

- `npm run hub`, `npm run collector`: run either one in a terminal.
- `npm test`: installer checks in a temp folder, then an end-to-end check with made-up sessions, approvals and a stand-in model on ports 7790, 7788, 7792 and 7793. It touches nothing of yours.
- `node hub/recap.js --preview`, `--send-now`, `--find-chat`: the Telegram recap (see above).
- `node collector/collector.js --inspect-hermes`, `--inspect-command-code`: show what the collector can read.
- `node setup/install.js --history-only`: only keep a year of Claude Code history.
- `node setup/install.js --uninstall`: takes the hooks back out of `settings.json`.

Settings for the hub come from environment variables: `PORT` (7777), `HOST` (127.0.0.1), `AGENT_OFFICE_DB` (`~/.agent-office/hub.db`), `AGENT_OFFICE_TOKEN`, and from `~/.agent-office/hub.json` (alerts, Telegram, `webControl` and `chatter`). `AGENT_OFFICE_HOME` moves the whole `~/.agent-office` folder.
