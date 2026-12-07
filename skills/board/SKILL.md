---
name: board
description: Manage the user's personal kanban "board" (boards, cards, statuses Todo/Doing/Done) through the `board` MCP server. Use whenever the user asks to add, capture, track, list, find, move, start, finish, describe, tag, rename or archive a task, card, todo, idea or board, or to log progress on work in their board; also when they say "put it on my board", "what am I doing", or "mark X done".
---

# Board

The user's kanban lives in a Cloudflare Worker and is reached through the `board` MCP server (tools `mcp__board__*` in Claude Code). Each board has three statuses: **Todo → Doing → Done**.

## Tools

| Want to | Tool |
|---|---|
| See boards, their ids and what belongs on each | `list_boards` |
| See one board's cards by status | `get_board` |
| Find cards (by board, status, text) | `list_cards` |
| Read a card's full description | `get_card` |
| Add a card | `create_card` |
| Edit title, description, tags, status, or move boards | `update_card` |
| Archive / restore a card | `archive_card` (`archived: false` restores) |
| New board | `create_board` |
| Rename / re-describe / recolor a board | `update_board` |
| Archive / restore a board | `archive_board` |

## How to work

1. **Look up ids first.** Call `list_boards` before using a `board_id`, and `list_cards` (with `query`) to find a card's id. Never guess ids.
2. **Placing a card.** If the user names a board or it's obvious, pass `board_id`. Otherwise leave `board_id` out and let the AI sorter choose. Give a short title (an imperative phrase is best) and put detail in `description`.
3. **Status words.** "start / working on" → `Doing`; "done / finished / shipped" → `Done`; "backlog / later / todo" → `Todo`. Change status with `update_card`.
4. **Descriptions are Markdown and get replaced whole.** To add to one, call `get_card` first and send the old text plus your addition. The same goes for `tags`: send the full list.
5. **Moving between boards** (`update_card` with `board_id`) teaches the sorter, so only do it when the card really belongs elsewhere.
6. **Archiving hides things.** Finished work goes to `Done`, not the archive. Archive only when the user asks, and say what you archived. The `ideas` board is the default and can't be archived.
7. **Board descriptions drive auto-sorting.** When creating a board, write a specific description of what belongs on it.
8. **Don't flood it.** One card per real task. Check with `list_cards` `query` before you create something that may already exist.
9. **Report back briefly.** Give the card title, board, status and the card `url`.

## If the tools aren't available

The server isn't connected. Ask the user to run:

```bash
claude mcp add --transport http --scope user board https://board.shashank200801.workers.dev/mcp \
  --header "Authorization: Bearer $(cat ~/.config/board/mcp_token)"
```
