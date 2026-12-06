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
| `POST /api/cards` | `{ text, source, external_id? }` → `201 { card, sorted }`. `sorted=false` means the AI failed and the card went to the default board. A repeated `external_id` returns `200` with the existing card, so callers can retry safely. |
| `PATCH /api/cards/:id` | `{ board_id?, column?, archived? }` → `200 { card }`. A board change is recorded as a correction. |
| `GET /api/boards` | → `200 { boards: [{ id, name }] }` |
| `GET /api/digest` | → `200 { doing: card[] (max 10), todo: [{ board, count }] }` |

A `card` is `{ id, board_id, board, column, title, body, tags, url }`. Card ids are 8 characters and board ids at most 8, so a Telegram button like `board:mv:<card>:<board>` fits in the 64-byte callback limit.

Errors come back as `{ "error": "..." }` with a status of `400` (bad request), `401` (missing or wrong token), `404` (unknown card or board), `405` (wrong method) or `413` (body too large).

```bash
curl -X POST https://board.<your-subdomain>.workers.dev/api/cards \
  -H "Authorization: Bearer $BOARD_API_TOKEN" \
  -H "content-type: application/json" \
  -d '{"text":"buy a new bike lock","source":"curl"}'
```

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
