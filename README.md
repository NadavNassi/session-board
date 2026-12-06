# session-board

A Claude Code mod that adds a live **Sessions** pane: one card for every running Claude Code session on your machine, each with its status and Claude's current task list.

Each card shows:

- the session's folder and git branch
- its status: busy, waiting on you (and for what), idle, or stale after an hour without activity
- last activity, context-window usage and a short session id
- Claude's tasks: the one in progress highlighted, pending ones listed, completed ones collapsed behind a toggle
- a **Message** button that sends a short message to that session

The pane opens on its own when a session starts (in a terminal at least ~110 columns wide); `/sessions` opens it any time.

## Install

At the prompt of a terminal Claude Code session:

```
/plugin install session-board --marketplace NadavNassi/session-board
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in every session).

From a shell:

```
claude plugin install session-board --marketplace NadavNassi/session-board
```

In the desktop app: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `NadavNassi/session-board`, then **Add plugin**.

## How it works

Mods can't list other sessions directly, so each session running the mod publishes its own card to the mod's store, which all sessions on the machine share, and sends a heartbeat every 30 seconds. The pane reads the store every 3 seconds. A session that exits removes its card; one that stops sending heartbeats for 2 minutes is removed by the others.

**Only sessions with the mod loaded appear.** Installing at user scope covers every new session. Tasks Claude created before the mod loaded show up from their next change.

## License

MIT
