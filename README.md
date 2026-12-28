# Millim

**See where your money goes, without typing anything in.** Millim reads the SMS your bank already sends you and keeps an
exact record of your spending. It's for people in Egypt who bank with **CIB** and have an **iPhone**.

It runs on your own free Cloudflare account. There's no company behind it and no shared server: your data is in your
account, and nobody else can see it.

<p>
  <img src="docs/images/overview.png" width="24%" alt="Overview: spent so far this month, against a usual month">
  <img src="docs/images/activity.png" width="24%" alt="Activity: each purchase by day">
  <img src="docs/images/history.png" width="24%" alt="History: every month as a bar">
  <img src="docs/images/setup.png" width="24%" alt="Setup: bank statements read and checked against the bank's totals">
</p>

*The pictures show a made-up person.*

- **Every purchase, as it happens.** A notification says what you spent and how the month is going.
- **Your history from day one.** Add your CIB statements and Millim checks every line against the bank's own totals.
- **The charges the bank doesn't text you about:** fees, interest, your salary, the card bill.
- **Fair numbers.** What friends pay back isn't income, and moving money between your accounts isn't spending.
- A credit card page: what to pay and by when, the next bill so far, and your installments, checked against the statement.
- Also: budgets, subscriptions, shares on the Egyptian Exchange, and a widget.

## Set it up

You need:

- an iPhone, and a CIB account that sends you SMS (a credit card is optional);
- your CIB statements as PDFs, from CIB Online Banking: as many months as you like, up to the latest one;
- a free [Cloudflare](https://dash.cloudflare.com/sign-up) account and a free [GitHub](https://github.com/signup) account.
  Cloudflare is where your Millim runs. GitHub keeps your copy of the code, never your data.

A computer makes the first two steps easier.

### 1. Make your own Millim

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/zoatel/Millim)

1. Press the button, sign in to Cloudflare, and connect your GitHub account when it asks.
2. For **SETUP_PASSWORD**, choose a password of at least 10 characters. You'll use it to sign in to your Millim, so save it
   in your password manager. Leave everything else as it is.
3. Press the deploy button and wait until it finishes. Then open your Millim's address, which looks like
   `https://millim.your-name.workers.dev`.

### 2. Add your statements

Enter your password, then choose your statement PDFs, all at once. Millim fills in your accounts from them, and you check
that they're right. Then it asks what the places you pay most are, one tap each. No statements? You can start without them, and add them later.

### 3. Connect your iPhone

At the end, Millim shows a QR code. Point the iPhone's Camera at it and follow the steps on the phone:

1. Add Millim to your Home Screen, and open it from there.
2. Get the shortcut that sends your bank's messages to your Millim, paste your private link in it, and run it once.
3. Make two small automations, one for messages with `EGP` and one for messages with `جم`. Apple doesn't allow sharing
   these, so they're made by hand.

The full guide, with the widget and a Sunday summary, is in [docs/iphone-setup.md](docs/iphone-setup.md).

## Your data

- **Where it is:** in a database in your own Cloudflare account. This project never receives anything.
- **Statements** are read on your device. The PDF isn't uploaded; only its transactions are saved.
- **Messages:** the automations send your Millim every SMS that contains "EGP" or "جم". Codes, ads and chats are thrown
  away, not saved.
- **Signing in:** each device gets its own key, and five wrong passwords lock signing in for 15 minutes.
- **Share prices,** if you add shares, come from TradingView. Only the names of the shares are sent.
- **New versions:** the app looks at a public file here on GitHub, at most once a day. Nothing about you is sent.
- Millim can't move money. It never asks for your bank password, so never enter it anywhere here.

## Keeping a copy

**Settings → Download a copy** saves everything in one file: messages, history, statements, places, people and settings.
**Settings → Restore a copy** puts it back, and so does the first setup step of a new Millim, for example on another
Cloudflare account. Messages that arrived after the copy was made are kept.

The file isn't encrypted, so keep it somewhere private. Your password, signed-in devices and the shortcut's private link are
never in it: after moving to a new Millim, connect your iPhone again.

## Updating

When there's a new version, Millim says so in **More** and **Settings**. Tap **New version of Millim** to see what's in it,
then **Update**. Nothing updates until you tap. Your data stays as it is.

The first time, it asks for a private link that lets it start its own update. It takes a minute, also on a phone:

1. In [Cloudflare](https://dash.cloudflare.com/?to=/:account/workers-and-pages), open **Workers & Pages** and choose your Millim.
2. Go to **Settings → Builds → Deploy Hooks**. Name it `Update`, choose the branch `main`, and create it.
3. Copy the link and paste it in Millim. It's kept in your own database, and all it can do is build your Millim again.

Cloudflare then fetches the newest version from this repository and deploys it to your address, with your database.

**If you made your Millim before 28 December 2026,** it can't do this yet. Once, in Cloudflare, go to your Millim's
**Settings → Builds** and change the **deploy command** to this:

```bash
curl -fsSL https://raw.githubusercontent.com/zoatel/Millim/main/scripts/deploy.mjs | node --input-type=module
```

Save it, then open **Deployments → View build history**, and choose **Retry build** on the latest one. From then on, you can
update from Settings.

**If you change the code yourself,** add a build variable `MILLIM_UPDATE` with the value `off`. Otherwise the newest version
replaces your changes when Cloudflare builds.

## What it can't do yet

- Only CIB, and only iPhone. An Android phone can use the web app, but can't send it messages.
- It has been tested with a few kinds of CIB accounts and with English statements. If a statement doesn't add up, Millim
  says so and doesn't use it.
- If a message isn't understood, please [open an issue](https://github.com/zoatel/Millim/issues). **Issues are public:**
  change the names, card numbers and amounts first, and never attach a statement.

## For developers

A Cloudflare Worker with a D1 database, and a small Preact web app. The accounting is plain TypeScript, with no AI in it.

| Folder | What's in it |
|---|---|
| `src/` | Reading messages and statements, and the ledger |
| `worker/` | The API; the list of routes is at the top of the file |
| `web/` | The web app, built into `public/app.js` |
| `test/` | Tests, with made-up data only |

You need Node 22.18 or newer.

```bash
npm install
npm test                 # the ledger, messages and statements
npm run check:fresh      # walks through a brand-new Millim on a throwaway local copy
npm run build:web        # after changing web/
```

To install without the button:

```bash
npx wrangler login
npx wrangler d1 create millim-db              # put the id it prints in wrangler.jsonc
npm run deploy
npx wrangler secret put SETUP_PASSWORD
```

## Licence

[MIT](LICENSE). The other projects inside are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Millim isn't made by, connected to or approved by CIB. It comes with no warranty: for anything important, trust your bank's
own numbers.
