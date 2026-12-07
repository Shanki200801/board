# Setup

This takes about ten minutes. Everything runs in your own Cloudflare account. Replace `<your-subdomain>` below with your workers.dev subdomain.

## 1. Get the code

Either use the **Deploy to Cloudflare** button in the README (it forks the repo, creates the D1 database and rewrites `database_id` for you; skip to step 3, but note it does **not** apply migrations), or clone it:

```bash
git clone https://github.com/Shanki200801/board
cd board
npm ci
npx wrangler login
```

## 2. Create the database

```bash
npx wrangler d1 create board
```

Copy the `database_id` it prints into `wrangler.jsonc`, replacing the one under `d1_databases`.

The `database_id` committed in `wrangler.jsonc` belongs to the author's own database, so you must replace it with yours. The Deploy button does this automatically.

## 3. Apply migrations

```bash
npx wrangler d1 migrations apply board --remote
```

This creates the tables and the four seeded boards (Personal Projects, Work Projects, IRL Todos, Ideas).

## 4. Generate the tokens

`BOARD_API_TOKEN` is the bearer token daybot (or any client) uses. `MCP_TOKEN` (optional) is the bearer token AI agents use for `/mcp`. `SESSION_SECRET` signs your login cookie and must be at least 32 characters.

```bash
openssl rand -base64 32   # once per token
```

## 5. Google sign-in

board uses Google only to confirm you are the owner.

- **Reusing daybot's OAuth client** (recommended): in the Google Cloud console, open **APIs & Services → Credentials**, edit the client, and add an authorized redirect URI:
  `https://board.<your-subdomain>.workers.dev/auth/google/callback`
  Reuse the same client id and secret.
- **Creating a new client:** follow daybot's [Google setup guide](https://github.com/Shanki200801/daybot/blob/main/docs/setup-google.md). board needs only the `openid` and `email` scopes, no Calendar API, and the redirect URI above.

## 6. Set the secrets

Each command prompts for the value.

```bash
npx wrangler secret put OWNER_EMAIL           # the Google account allowed to sign in, e.g. you@example.com
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put SESSION_SECRET        # from step 4
npx wrangler secret put BOARD_API_TOKEN       # from step 4
npx wrangler secret put MCP_TOKEN             # from step 4; optional, enables /mcp for agents
```

## 7. Deploy

```bash
npx wrangler deploy
```

## 8. First sign-in

Open `https://board.<your-subdomain>.workers.dev/login`, choose **Sign in with Google**, and use the account you set as `OWNER_EMAIL`. You land on the Ideas board.

Check the API with:

```bash
curl -X POST https://board.<your-subdomain>.workers.dev/api/cards \
  -H "Authorization: Bearer <BOARD_API_TOKEN>" -H "content-type: application/json" \
  -d '{"text":"hello board","source":"curl"}'
```

Then connect daybot as described in the README.

## Local development

Run `cp .dev.vars.example .dev.vars` (the copy is gitignored) and fill in the values. The example looks like this:

```
OWNER_EMAIL=you@example.com
GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=your-client-secret
SESSION_SECRET=replace-with-at-least-32-random-characters
BOARD_API_TOKEN=replace-with-a-random-token
MCP_TOKEN=replace-with-another-random-token
```

Then `npx wrangler d1 migrations apply board --local` and `npx wrangler dev`. For local sign-in, add `http://localhost:8787/auth/google/callback` as a redirect URI too. Workers AI always runs remotely, so you need to be logged in to wrangler. Tests (`npx vitest run`) need no `.dev.vars`.

## Troubleshooting

- **401 from the API:** the token doesn't match. Check that the client sends `Authorization: Bearer <token>` and that it equals the `BOARD_API_TOKEN` secret. If you reset the secret, update daybot too.
- **Sign-in is refused ("Not yours"):** the Google account's verified email must equal `OWNER_EMAIL`.
- **Google says `redirect_uri_mismatch`:** the redirect URI in the Google console must match `https://board.<your-subdomain>.workers.dev/auth/google/callback` exactly.
- **"Google sign-in isn't set up yet":** `GOOGLE_CLIENT_ID` or `GOOGLE_CLIENT_SECRET` is missing.
- **Cards all land in Ideas (the API returns `sorted: false`):** Workers AI was unavailable or returned something unusable. The note is kept; move it by hand, or retry later.
