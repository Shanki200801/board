# board

An AI-sorted personal kanban that runs on your own Cloudflare account, for free. Send it a note (from the sibling Telegram bot [daybot](https://github.com/Shanki200801/daybot), or any HTTP client) and Workers AI files it onto the right board. Only you can sign in.

**Live:** [board.shashank200801.workers.dev](https://board.shashank200801.workers.dev): the author's own instance. Sign-in is limited to its owner, so you'll see the login page; deploy your own copy below.

It comes with four boards, each with Todo, Doing and Done columns:

| Board | For |
|---|---|
| Personal Projects | Side projects, code and things you're building for yourself |
| Work Projects | Tasks and ideas for your job |
| IRL Todos | Errands, chores and real-world things to do |
| Ideas | Thoughts, someday-maybes and anything else (the default) |

## Features

- **AI sorting that learns from your moves.** New notes are sorted by Workers AI using each board's description. When you move a card to another board, the move is remembered and shown to the AI as an example next time.
- **Drag and drop on touch and desktop**, with a "Move to…" menu as a fallback.
- **Search** across card titles and bodies.
- **Light and dark** themes.
- No framework and no client build step: server-rendered HTML plus one small JS file.

## Deploy

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/Shanki200801/board)

The button forks the repo, creates the D1 database and deploys the Worker. Then follow [docs/setup.md](docs/setup.md) to apply migrations, set the secrets and sign in. Prefer the command line? The same guide has the manual `wrangler` steps.

## API

All calls are JSON and need `Authorization: Bearer <BOARD_API_TOKEN>`.

| Call | Body → result |
|---|---|
| `POST /api/cards` | `{ text, source?, external_id?, board_id?, column?, title?, body?, tags? }` → `201 { card, sorted }`. Without `board_id` Workers AI picks the board; `sorted=false` means the AI failed and the card went to the default board. With `board_id` the AI is skipped. A repeated `external_id` returns `200` with the existing card, so callers can retry safely. |
| `GET /api/cards` | `?board_id=&column=&q=&include_archived=true&limit=` → `200 { cards: card[] }` (newest-updated first, max 200) |
| `GET /api/cards/:id` | → `200 { card }` |
| `PATCH /api/cards/:id` | `{ board_id?, column?, archived?, title?, body?, tags? }` → `200 { card }`. A board change is recorded as a correction. |
| `GET /api/boards` | → `200 { boards: [{ id, name, description, color, columns }] }` |
| `POST /api/boards` | `{ name, description?, color? }` → `201 { board }` |
| `PATCH /api/boards/:id` | `{ name?, description?, color?, archived? }` → `200 { board }`. The `ideas` board can't be archived. |
| `GET /api/digest` | → `200 { doing: card[] (max 10), todo: [{ board, count }] }` |

A `card` is `{ id, board_id, board, column, title, body, tags, url, archived, created_at, updated_at }`. Card ids are 8 characters and board ids at most 8, so a Telegram button like `board:mv:<card>:<board>` fits in the 64-byte callback limit.

Errors come back as `{ "error": "..." }` with a status of `400` (bad request), `401` (missing or wrong token), `404` (unknown card or board), `405` (wrong method), `409` (board name taken) or `413` (body too large).

```bash
curl -X POST https://board.<your-subdomain>.workers.dev/api/cards \
  -H "Authorization: Bearer $BOARD_API_TOKEN" \
  -H "content-type: application/json" \
  -d '{"text":"buy a new bike lock","source":"curl"}'
```

## MCP (for AI agents)

`POST /mcp` is a [Model Context Protocol](https://modelcontextprotocol.io) server (stateless Streamable HTTP) so agents can drive the board. It needs `Authorization: Bearer <MCP_TOKEN>`, a secret separate from `BOARD_API_TOKEN`, so you can revoke either without breaking the other.

Tools: `list_boards`, `get_board`, `create_board`, `update_board`, `archive_board`, `list_cards`, `get_card`, `create_card`, `update_card`, `archive_card`. MCP calls a card's body its `description` and its column its `status` (Todo, Doing, Done).

```bash
# Claude Code
claude mcp add --transport http --scope user board https://board.<your-subdomain>.workers.dev/mcp \
  --header "Authorization: Bearer $MCP_TOKEN"
```

```jsonc
// opencode.json
{ "mcp": { "board": { "type": "remote", "url": "https://board.<your-subdomain>.workers.dev/mcp",
  "headers": { "Authorization": "Bearer {env:BOARD_MCP_TOKEN}" } } } }
```

[`skills/board/SKILL.md`](skills/board/SKILL.md) is an agent skill that teaches when and how to use these tools. Copy or symlink it into `~/.claude/skills/board/` (Claude Code) or your agent's skills folder.

## Connect daybot

On daybot's setup page, open the **Board** module and set:

- **url**: `https://board.<your-subdomain>.workers.dev`
- **token**: the same value as this Worker's `BOARD_API_TOKEN`

`url` and `token` are always required; without both, daybot does not use the board. Free-text messages to daybot then land on the board, and its morning digest gets a Board section.

**If both Workers are in the same Cloudflare account, a service binding is required.** Cloudflare blocks a Worker from fetching another Worker's `workers.dev` URL on the same account (it answers with a bare `404`, which daybot reports as "board unreachable"). Add a `services` entry to **daybot's** `wrangler.jsonc` and redeploy daybot (daybot's repo already ships it):

```jsonc
"services": [{ "binding": "BOARD", "service": "board" }]
```

## Privacy

Each board instance is private to the person who deploys it. It runs in that person's own Cloudflare account and nobody else operates it.

- **Storage:** cards and settings live in your own D1 database. Nothing is sent to the authors of board.
- **AI:** the text of a note is sent to Workers AI in your own Cloudflare account to pick a board and a title. If it's unavailable, the card goes to Ideas unsorted.
- **Sign-in:** Google sign-in asks only for your email, to check that you are the owner (`OWNER_EMAIL`). Anyone else is refused.
- **No analytics, no tracking, no third-party scripts.**
- **Removal:** delete the Worker and its D1 database to erase everything.

## Development

```bash
npm ci
npx vitest run     # tests need no secrets
npx wrangler dev   # reads secrets from .dev.vars (see docs/setup.md)
```

## License

MIT
