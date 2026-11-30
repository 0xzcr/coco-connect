---
name: coco-room
description: Open a coco room. Use when the user runs /coco-room or $coco-room (optionally with --users N, like "/coco-room --users 2"), or just says "open a room", "start a coco room" or "open a room for 3 people".
argument-hint: "[--users N]"
---

# Open a coco room

1. If the request says how many people (`--users N`, `-u N`, or "for N people", counting everyone,
   the user included), pass `users: N` to the coco `pair` tool. A room holds 2 to 8 people; if N
   is outside that, say so and stop.
2. Otherwise call `pair` without `users`. coco then shows the user a short form in this app: how
   many people, their name in the room, and what they're working on. Don't ask these yourself.
3. In Codex, also pass `project`: the absolute path of the folder you're working in.
4. If `pair` says the user closed the form, no room was opened: say so in one line.
5. Otherwise show the user the code and the host address exactly as `pair` returned them, and how
   many people the room holds. Tell them to read the code and address to their teammates, who can
   join from Claude Code or Codex by saying "join coco code <code> at <address>".

Then follow the `coco` skill for working in the room.
