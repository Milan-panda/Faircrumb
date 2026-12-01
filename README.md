# faircrumb

A responsive, installable expense-sharing PWA built from `faircrumb_architecture_blueprint.md`. React + TypeScript + Vite on the frontend; Supabase Auth, Postgres, Storage and Realtime on the backend. All amounts use integer paise; the first version supports INR.

## Run locally

Requires Node 22.12 or later.

```bash
pnpm install
cp .env.example .env.local
pnpm dev
```

Open the URL printed by Vite. Without Supabase credentials, select **Explore the demo**. Demo edits persist only in this browser and never upload to Supabase. To preview install/offline behavior, use `pnpm build && pnpm preview`; service workers require HTTPS outside localhost.

## Connect Supabase

1. Create a fresh Supabase project. Apply all SQL files in `supabase/migrations/` in filename order.
2. Enable email/password Auth and **Confirm email**. Disable anonymous sign-ins. Set the minimum password length to 12 and configure the confirmation email sender, Site URL and allowed redirect URLs for your app.
3. Set `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_WEB_PUSH_PUBLIC_KEY`, and `VITE_TELEGRAM_BOT_USERNAME` in `.env.local` using your project values. The Telegram username is public and does not include the leading `@`.
4. Restart Vite. Create an account with your name, email and password, then verify the email. You can add a username later in Settings.
5. Create a group, invite someone by email and copy the link to share. The recipient can also accept or decline in Notifications after verifying the invited address.

The migration enables RLS, denies direct mutations, generates audit history on the server, canonicalizes member identities, checks that all split totals balance, and checks revisions on every group write. Only group members can read group ledgers. Claims are hashed in a private schema, which is not exposed to browser clients.

Every group member can edit the shared ledger, including another member’s expenses; there are no separate administrator and member roles within a group. Expense edits and deletions are attributed to the acting member in server-generated group history.

## Deploy to Vercel

The included `vercel.json` configures Vite, dependency installation, the full production build (including the service worker), `dist` output, navigation fallback and service-worker revalidation.

1. Complete **Connect Supabase** above, including both migrations and Auth settings.
2. From this project directory, run `npx vercel@latest login`, then `npx vercel@latest`. Follow the prompts to create/link a Vercel project. The initial preview can run in demo mode until environment variables are configured. A Git repository is not required for CLI deployment.
3. In that project's Vercel dashboard, open **Settings → Environment Variables**. Add `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, and `VITE_WEB_PUSH_PUBLIC_KEY` for Production and Preview. Use the Supabase project's public publishable key, never a secret/service-role key. These values are compiled into the browser bundle.
4. Run `npx vercel@latest --prod` from this directory. Environment-variable changes require a new deployment; they do not change an existing bundle.
5. Set the resulting production HTTPS URL as the Supabase Authentication Site URL. If you later add a custom domain, update it to that domain.
6. Verify on the live URL: create a profile, set a password, sign in on a second device, create a group and expense, upload a receipt, and check changes appear on the other device. Install the PWA on a supported device and reopen it offline after an online visit.

For automatic deployment on future pushes, put this folder in a Git repository and connect it through Vercel's **Add New → Project** flow. Use framework **Vite**, build command `npm run build`, output directory `dist`, and Node **22.x** (22.12 or later). Add the same environment variables before deploying.

## Implemented

- Responsive dashboard, groups and member profiles, email and password accounts with optional usernames.
- Persistent System/Light/Dark appearance, pre-render theme resolution, subtle theme dissolve, native dialog motion and reduced-motion support.
- Shared default splits per group, recoverable expense drafts, partial-payment review, participant-only payment undo and deleted-expense restoration.
- Ghost creation with private claim tokens; local demo with sample groups.
- Equal, exact, percentage, shares and itemized proportional extras/discount splits; multiple payers and selectable participants.
- Split amounts use integer paise. Weighted rounding distributes leftover paise by largest fractional remainder, with ties broken by participant profile ID.
- Add/edit/delete expenses, server-generated edit and deletion audit history.
- Per-group debt simplification, manual settlement records, UPI deep links when a payee has a UPI ID.
- Instant expense search, category filters, friend balances and activity feed.
- Consumption, cash-flow and group analytics; category donut, daily bars, member comparison and six-month trend.
- CSV export, JSON backup, and browser Print / Save as PDF.
- Private receipt uploads (JPG/PNG/WebP/PDF, up to 5 MB) with group-scoped Storage policies and signed viewing links.
- Web manifest, install support, cached app shell, offline ledger persistence and queued group writes.
- Revision conflict detection; export local data before explicitly discarding local changes to reload cloud data.

## Validation

```bash
pnpm test
pnpm test:db
pnpm build
pnpm test:pwa
pnpm dlx react-doctor@latest . --verbose
```

See `DEVELOPMENT_LOG.md` for commands, decisions, actual validation results and outstanding setup. `docs/PRODUCT_REVIEW.md` records the competitor/research audit and implemented improvements.

Appearance is available from the sun/moon button on onboarding and in the app header. Settings → Appearance offers System, Light and Dark. Reduced motion is respected; browsers without View Transitions use an in-place color dissolve. Drafts and theme preferences are saved on the current device; drafts are not uploaded until you save an expense. Group → Split defaults sets future split ratios. Activity → Restore expense recovers the latest deleted version.

## Boundaries and next steps

- This implementation stores one validated JSON document per group rather than the blueprint's normalized tables. It is suited to small friend groups; a group, including audit history, is capped at 1 MB, with up to 100 members. Migrate to normalized expenses/splits and an append-only operation queue for larger ledgers.
- Concurrent changes to the same group cause a visible conflict. The conflict screen compares expense IDs and can merge both copies, with the local version winning when the same expense changed on both devices. Group documents still sync as a whole and remain capped at 1 MB. Offline sync runs while the app is open.
- Receipt OCR, multi-currency conversion, cross-group netting and OS push notifications are not included. Recurring personal expenses are supported with an end date; pause and per-occurrence editing are not. Account deletion is blocked while activity is linked. Group membership starts with an email invitation. UPI links initiate external payments; faircrumb cannot verify payment completion.
- CSV rows contain paid and owed shares. Printed reports use the browser's PDF destination, not a dedicated PDF renderer. The service worker only caches the app shell; it never intercepts Supabase API requests. Receipts require connectivity and are not included as binary files in JSON backups.
- Passwords are managed by Supabase Auth. The browser retains auth sessions and local ledger data; use your own device and protect it. Signing out retains the per-profile cache so pending data can be recovered on that device.
- Local verification used existing installed package copies through ignored symlinks because this session could not access the package registry. On another machine run `pnpm install` normally. No lockfile was generated; the validated direct dependency versions are listed in `DEVELOPMENT_LOG.md`.
- A hosted Supabase project and HTTPS hosting must be configured before real multi-user or installed-device verification. No project credentials or deployment target were supplied, so nothing has been deployed or remotely provisioned.

## Authentication email limits

If password setup reports **email rate limit exceeded**, the Supabase project has exhausted an Auth email-sending allowance. This cannot be reset in the frontend. Check for a previously sent confirmation email and use its link without requesting another. If none arrived, wait for the server quota to reset or configure custom SMTP under Supabase Authentication, then review its Rate Limits settings.

Supabase documents a built-in allowance of 2 Auth emails per hour per project, with built-in delivery restricted to organization team addresses. Custom SMTP is needed for normal user delivery; provider limits still apply. See [Auth rate limits](https://supabase.com/docs/guides/auth/rate-limits) and [custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp). Configure the correct Site URL and redirect allowlist as well. The app neither retries Auth email requests automatically nor resends while Supabase reports a pending email change.

## Install on a phone

A mobile install card appears on the welcome screen and in the app. The header's **Install** button stays available if you dismiss the card; Settings also includes an install action. Supported browsers open their native install prompt. On iPhone/iPad the app shows Safari Share → Add to Home Screen instructions, including Open as Web App where offered. In-app browsers should open the page in a regular browser first.

The promotion hides in standalone/installed mode. A browser install prompt is single-use, is opened only by a user action, and is not replayed after dismissal. Native installation depends on the browser and serving the production site over HTTPS (localhost is the development exception). `pnpm dev` on a plain HTTP LAN IP will not necessarily offer native PWA installation; use an HTTPS deployment to test from a phone.

## Rebrand compatibility

The product is now **faircrumb**. Existing browser-storage keys, Supabase migration filenames and legacy synthetic login addresses retain their original namespace intentionally, so existing sessions, groups, queued writes, drafts and theme preferences continue working. The PWA keeps its original manifest ID, start URL and worker URL; its name/icons and app-shell cache namespace are updated. Activation removes obsolete caches from both namespaces. No database migration or account recreation is required for the rename. The workspace directory remains unchanged.

Use `pnpm icons` to regenerate the original faircrumb SVG and PNG icons. Existing home-screen labels/icons can take time to refresh depending on the browser/OS; secure your account before reinstalling if you choose to refresh a saved home-screen entry.

## Account setup status

Sign-up collects a password before sending the confirmation email. After verification, Settings displays **Account secured** and lets you change the password or set an optional username.

## Admin

See [the server-only Admin setup guide](docs/ADMIN_SETUP.md) for user, group and audit access. New installations use email accounts and email invitations.

### Invitations

Group members create a copyable invitation link for an email address and share it themselves. New and existing users can open the link after signing in with that verified email. The invitation also appears in Notifications, including after independent signup. The recipient chooses Accept or Decline. Links expire after seven days, and the sender can revoke them or generate replacements.

Invite links can prefill the recipient email before signup, and revoked or expired links explain their status while still allowing account creation. On an existing Supabase project, apply `supabase/migrations/202612010001_email_invite_preview.sql` before deploying this invite flow. The raw link token is kept on the inviter’s device so it can be copied or shared again; if that device no longer has it, create a replacement link, which revokes the prior active link.

### Personal spending

Open **Personal** to record private expenses and income alongside your shares of group bills. Add and edit bank, cash, and credit card accounts, then link income and expenses to an account. Account balances include the opening balance, linked transactions, and transfers. Use **Transfer** to move money between accounts or **Pay card** to record a payment from a bank or cash account to a credit card; both appear in the transaction list but do not count as income or spending. Accounts with linked transactions cannot be deleted until those links are removed. Select a month to see spending, income less spending, and category budgets. Set category limits for that month or export its transactions as CSV. Personal changes are saved to a per-profile device cache and queued for retry after reconnecting. Group bills come directly from the shared ledger. Settlements and bills excluded from insights stay out of spending totals.

Recurring expenses appear once a month on the original day or the last day of shorter months. Edits apply to the entire series. Set an end date to stop future occurrences while retaining earlier ones. Private changes require a cloud connection, and demo entries stay on the current device.

Account tracking requires `supabase/migrations/202611300001_personal_accounts.sql`. Fresh installations apply it with the other migrations in filename order. Existing Supabase projects should apply this migration once before deploying the account-enabled frontend. Settings can export groups and Personal data to a JSON backup and merge a backup into the same profile. Matching IDs keep the current record; missing records are restored. Online backups read all Personal data from Supabase; offline backups include Personal data cached on that device.

### Expense notifications

The header bell shows unread updates, including on mobile. New expenses create one backend notification per included participant other than the author; zero-share/nonpaying members and settlements are excluded. Users can view expenses and mark individual or all updates as read. Updates arrive through Supabase Realtime while the app is open and are fetched again on reconnect/focus, with a periodic fallback. Offline expense notifications are created after successful sync. Edits, restored expenses and sync retries do not create duplicate notifications. Existing historical expenses are not backfilled.

Apply `supabase/migrations/202610250003_notifications.sql` once in Supabase SQL Editor (after earlier migrations), then deploy the updated frontend. The migration enables the notifications table in `supabase_realtime` and enforces recipient-only access. The inbox displays the latest 100 updates and its unread count includes all unread records.

Web Push alerts are opt-in per device in **Settings → Push notifications**. They are sent only to other included group members; the person adding the expense, settlements, and zero-share members are excluded. The browser must support Push API and notifications, and the app must be served over HTTPS (localhost is suitable for local development). Each device subscription is private to its profile and expired subscriptions are removed after delivery fails.

Before applying `supabase/migrations/202612010003_web_push_notifications.sql`, generate a VAPID key pair (for example, `npx web-push generate-vapid-keys`) and a separate random webhook secret (`openssl rand -hex 32`). Keep the VAPID private key and webhook secret server-side. Enable Supabase Vault if it is not already enabled, then store the project URL and webhook secret using the SQL Editor:

```sql
select vault.create_secret('https://YOUR_PROJECT_REF.supabase.co', 'project_url');
select vault.create_secret('YOUR_RANDOM_WEBHOOK_SECRET', 'push_webhook_secret');
```

Apply the new migration, then deploy the Edge Function and set its server secrets:

```bash
supabase functions deploy push-notifications
supabase secrets set --env-file supabase/.env.push.local
```

Use your own generated values in the SQL and environment file, and replace the example VAPID subject with a contact email you control. Set `VITE_WEB_PUSH_PUBLIC_KEY` to the same VAPID public key in `.env.local` and the frontend hosting environment, then rebuild/redeploy the frontend. Users can enable push separately on each browser or installed device. For Vercel, set this environment variable before deploying so it is included in the client build.

### Telegram bot

The Telegram integration supports private chats with the faircrumb bot. Users link a signed-in, email-verified faircrumb account from **Settings → Telegram** with a one-time code. The bot provides `/balance`, `/accounts`, `/groups`, `/add`, `/cancel`, and `/unlink`. Group and Personal expenses require a final confirmation before saving. Telegram-created group expenses use the shared ledger, create audit history, and notify included members.

1. In Telegram, open **@BotFather**, run `/newbot`, and save the bot token. Set the bot username as `VITE_TELEGRAM_BOT_USERNAME` in `.env.local` and your frontend hosting environment.
2. Copy `supabase/.env.telegram.local.example` to `supabase/.env.telegram.local`. Add the BotFather token as `TELEGRAM_BOT_TOKEN`; generate `TELEGRAM_WEBHOOK_SECRET` with `openssl rand -hex 32`. Keep this file private and uncommitted.
3. Apply `supabase/migrations/202612010004_telegram_bot.sql` after the earlier migrations.
4. Deploy the function and secrets (add `--project-ref YOUR_PROJECT_REF` if the CLI project is not linked):

   ```bash
   supabase functions deploy telegram-bot
   supabase secrets set --env-file supabase/.env.telegram.local
   ```

5. Register Telegram’s webhook using the same token and secret:

   ```bash
   set -a
   . supabase/.env.telegram.local
   set +a
   curl --fail --silent --show-error "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/setWebhook" \
     --data-urlencode "url=https://YOUR_PROJECT_REF.supabase.co/functions/v1/telegram-bot" \
     --data-urlencode "secret_token=${TELEGRAM_WEBHOOK_SECRET}"
   ```

6. Rebuild/redeploy the frontend. Users can then create a link code in faircrumb Settings and open the bot from the private link shown there.
7. Register Telegram's command picker from the configured token file with `node scripts/register-telegram-commands.mjs`. This exposes `/start`, `/help`, `/balance`, `/accounts`, `/groups`, `/add`, `/cancel`, and `/unlink` when users type `/` in the bot chat.
