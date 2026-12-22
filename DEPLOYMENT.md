# Hosting your own copy

Everything here is for one business running its own private copy.

## 1. What you need

| Account | Why | Cost |
|---|---|---|
| Vercel | Runs the app | Free "Hobby" plan, or Pro at about ₹1,760 a month (see the note below) |
| Neon (through Vercel) | The database | Free plan is enough for one business |
| Groq | The AI that reads messages and photos | Pay per use, roughly ₹0.06–0.15 per draft |
| Meta Business | WhatsApp (optional) | Replies inside 24 hours of a customer's message are free |

**Vercel plan note.** Vercel's free Hobby plan is meant for personal, non-commercial projects. An internal tool that helps run a business may count as commercial use under their terms. Pro is the safe choice; read their fair-use policy and decide.

## 2. Database

The app uses SQLite on your computer and Postgres (Neon) when hosted. Both come from one file, `prisma/schema.prisma`.

- `scripts/postgres-schema.mjs` writes the Postgres copy to `prisma/postgres/schema.prisma`.
- Changes to the hosted database are SQL files in `prisma/postgres/migrations/`. They run automatically on every deploy.
- The build stops if the hosted database and the schema disagree.

## 3. Settings (environment variables)

Set these in Vercel → Project → Settings → Environment Variables. Names and notes are in `.env.example`.

| Setting | Needed? |
|---|---|
| `DATABASE_URL`, `DATABASE_URL_UNPOOLED` | Yes. Added by the Neon integration. |
| `GROQ_API_KEY`, `LOOM_PROVIDER=auto` | Yes, for AI drafting. Without it the built-in rules are used. |
| `NEXT_PUBLIC_APP_NAME` | Optional. The name on the sign-in page. |
| `NEXT_PUBLIC_SITE_URL` | Yes. The address of your app. |
| `WHATSAPP_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` | Only for WhatsApp. |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` | Optional bot check on sign-in. |

Add a key without it appearing on screen:

```bash
vercel env add GROQ_API_KEY --environment production,preview --force
```

## 4. Deploy

```bash
vercel deploy
```

That makes a preview. When it looks right:

```bash
vercel deploy --prod
```

Then open `/signup` once to create your workspace. The page closes after that.

## 5. Connect WhatsApp

You use your own Meta account and your own number, so there is nothing to share with anyone else.

1. In Meta Business Manager, verify your business, create a WhatsApp Business Account, and create a Meta app with the WhatsApp product. Use a phone number that is not already registered on the WhatsApp app.
2. Create a permanent System User token with `whatsapp_business_messaging`. Add it as `WHATSAPP_TOKEN`. Add the app secret (Meta app → Settings → Basic) as `WHATSAPP_APP_SECRET`. Choose any long random string for `WHATSAPP_VERIFY_TOKEN`.
3. Redeploy so the app picks the settings up.
4. In the Meta app's WhatsApp → Configuration, set the webhook URL to `https://<your-app-address>/api/whatsapp/webhook`, enter the same verify token, and subscribe to **messages**.
5. In the app, open **Settings** and paste the number's **phone number ID** from Meta's API setup page.
6. Add each supervisor in **Settings → Team** with their WhatsApp number, so their floor updates are recognised.

What then happens to an incoming message:

- From a **buyer** with an order in it: a draft sale order appears for approval.
- From a **supervisor**, like "LOT-101 stitching 120": the lot's count is updated.
- From a **buyer** asking about their order: they get its status.
- Anything else is kept in the inbox.

Replies use fixed wording; the AI never writes free text to your buyers.

## 6. Monthly running cost (approximate, ₹)

| Item | Cost |
|---|---|
| Vercel | ₹0 on Hobby, about ₹1,760 on Pro |
| Neon database | ₹0 |
| Groq AI, a few hundred drafts a month | ₹50–300 |
| WhatsApp | ₹0–200 |
| **Total** | **about ₹50–500 on free plans, or about ₹2,000–2,300 with Vercel Pro** |

Prices change; check each provider's pricing page.

## 7. Updating later

```bash
npm test
```

```bash
vercel deploy
```

If you change `prisma/schema.prisma`, also add a migration under `prisma/postgres/migrations/` (the build will tell you if one is missing).

## Not built

- Emails (password reset is done by the owner in Settings).
- Two-step sign-in.
- Inventory, costing and invoicing. This covers orders, fabric buying and production tracking.
