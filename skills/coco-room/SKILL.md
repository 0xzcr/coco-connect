---
name: coco-room
description: Open a coco room for a set number of people. Use when the user runs /coco-room or $coco-room, optionally with --users N (for example "/coco-room --users 2"), or asks to open a coco room for N people.
argument-hint: "[--users N]"
---

# Open a coco room

1. Find the room size in the user's request: `--users N`, `-u N`, or "for N people". It counts
   everyone in the room, the user included. With no size given, leave `users` out (the room holds 4).
2. If N isn't a whole number from 2 to 8, say that a room holds 2 to 8 people and stop.
3. Call the coco `pair` tool with `users: N`. In Codex, also pass `project`: the absolute path of
   the folder you're working in.
4. Show the user the code and the host address exactly as `pair` returned them, and how many
   people the room holds. Tell them to read the code and address to their teammates, who can join
   from Claude Code or Codex by saying "join coco code <code> at <address>".

Then follow the `coco` skill for working in the room.
