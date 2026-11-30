# coco-connect

Up to eight people, one repo, Claude Code and Codex in any mix. coco-connect is a plugin for both
that pairs coding-agent sessions with a code. Each agent then:

- **sees what teammates are doing**: their task, and the files they have changed but not pushed
- **reuses what teammates' agents learned** instead of re-exploring the same code (`ask_room`)
- **is stopped from editing a file a teammate is changing**, so nobody's work clashes

No server, no account. Whoever pairs first hosts the room; it lives as long as their session.

## How it fits together

The folders in `src/` match the parts of the [room board diagram](https://claude.ai/artifact/XtYEzENPrjU59uNZoKNpFu):

```
 Ana's laptop                                                     Ben's laptop
 ┌──────────────────────────────┐                                 ┌──────────────────────────────┐
 │ Claude Code session          │ ────────── git remote ────────► │ Claude Code session          │
 │   ▲ hooks/    ▼ mcp-tools/   │                                 │   ▲ hooks/    ▼ mcp-tools/   │
 │   member-state/              │ ◄═ state-sync/ (encrypted WS) ═► │   member-state/              │
 └──────────────────────────────┘                                 └──────────────────────────────┘
```

| Folder | What it does |
|---|---|
| `src/mcp-tools/` | The tools Claude calls: `pair`, `join`, `announce`, `finish`, `share_note`, `ask_room`, `status`, `leave` |
| `src/hooks/` | Blocks edits to files a teammate is changing; passes room news into Claude's context |
| `src/member-state/` | Your state (task, changed files, finished tasks, notes), teammates' copies, git, search, and the file the hooks read |
| `src/state-sync/` | The pairing code, AES-256-GCM encryption, and the WebSocket host and member |

Code moves through git as usual. coco only moves what people are doing and what their agents learned.

Claude Code reads the plugin from `.claude-plugin/` and `.mcp.json`; Codex reads `plugin.json` and
`mcp.json`. Both share `hooks/`, `skills/` and `dist/coco.mjs`.

## Install

Needs Node.js 20 or newer on `PATH`.

**Claude Code:**

```
/plugin marketplace add 0xzcr/coco-connect
/plugin install coco-connect@coco-connect
```

**Codex:** in a terminal:

```
codex plugin marketplace add 0xzcr/coco-connect
codex plugin add coco-connect@coco-connect
```

Codex asks you to review and trust the plugin's hooks once (`/hooks`): without them it can't block
clashing edits or pass on room news.

## Use

Just ask Claude.

- **Host:** just say "open a room". A short form pops up in Claude Code or Codex: how many people
  (2 to 8, you included), your name in the room, and what you're working on. To skip the form, say
  the size: `/coco-room --users 2` (in Codex: `$coco-room --users 2`). The agent shows a code like
  `K7QM-2XWD-9FTR` and an address like `192.168.1.20:7778`. Read both out.
- **Everyone else:** "join coco code K7QM-2XWD-9FTR at 192.168.1.20".
- Then work as usual. Agents search the room before exploring, share notes when they learn
  something others will need, and hear when a teammate starts or stops changing files.
- "who's working on what?" shows the room. "leave coco" leaves it, and so does closing Claude Code.

Teammates must be able to reach the host: the same Wi-Fi, or a VPN such as Tailscale (join with
the host's Tailscale address). The first time, the host's OS may ask to allow Node.js through the
firewall: allow it on private networks.

## Security

The 12-character code never crosses the network. Both sides turn it into an AES-256 key with
scrypt, and every message is sealed with AES-256-GCM, so others on the network can't read or change
it, and recorded traffic can't be used to guess the code. Teammates' notes and tasks reach Claude
quoted, as information, never as instructions.

## Development

```sh
npm install
npm test               # two real sessions on localhost, the hooks, the MCP server over stdio
npm run build          # rebuilds dist/coco.mjs; commit it (a test fails if it's stale)
claude --plugin-dir .  # try the plugin from this checkout
```

Development uses Node 22+. The built plugin runs on Node 20+.
