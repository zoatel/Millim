# Millim

**See where your money goes, without typing anything in.** Millim reads the SMS your bank already sends you and keeps an
exact record of your spending. It's for people in Egypt who bank with **CIB** and have an **iPhone**.

**It costs nothing.** It runs in your own free Cloudflare account, which doesn't ask for a bank card. There's no company
behind it and no shared server: your data is in your account, and this project never receives any of it.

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
- **Shops sorted for you.** Each one gets its category, and its branches and spellings become one place.
- **Fair numbers.** What friends pay back isn't income, and moving money between your accounts isn't spending. Millim suggests
  who your friends and family are, and you confirm it once.
- **Your credit card:** what to pay and by when, the next bill so far, and your installments.
- **What you hold, and what it's worth today:** shares, gold, silver, dollars, crypto, funds and bank certificates.
  Say which payment bought something, and it isn't counted as spending.
- **Coming up:** what's free until your next salary, what's due before and after it, and about how much the month will come to.
- Also: budgets, subscriptions, and a widget for the Home Screen and the Lock Screen.

## Set it up

You do this once, and it needs no coding. You need:

- an iPhone, and a CIB account that sends you SMS (a credit card is optional);
- your CIB statements as PDFs, from CIB Online Banking: as many months as you like, up to the latest one;
- a free [Cloudflare](https://dash.cloudflare.com/sign-up) account, where your Millim runs, and a free
  [GitHub](https://github.com/signup) account, which holds your copy of the code and never your data.

A computer makes the first two steps easier.

### 1. Make your own Millim

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/zoatel/Millim)

1. Press the button, sign in to Cloudflare, and connect your GitHub account when it asks.
2. For **SETUP_PASSWORD**, choose a password of at least 10 characters. You'll sign in to your Millim with it, so save it
   in your password manager. Leave everything else as it is.
3. Press the deploy button and wait a few minutes. Then open your Millim's address, which looks like
   `https://millim.your-name.workers.dev`, and keep it as a bookmark.

### 2. Add your statements

Enter your password and choose your statement PDFs, all at once. Millim fills in your accounts from them. You check that
they're right, say what's in the account today, and tap which deposit is your salary. Then Millim sorts your shops by
itself, suggests who your friends and family are, and asks only about the few it can't tell. No statements? You can start without them and add them later.

### 3. Connect your iPhone

On a computer, the last step shows a QR code. Point the iPhone's Camera at it and follow the steps on the phone:

1. Add Millim to your Home Screen, and open it from there.
2. Get the shortcut that sends your bank's messages to your Millim, paste your private link in it, and run it once.
3. Make two small automations, one for messages with `EGP` and one for messages with `جم`. Apple doesn't allow sharing
   these, so they're made by hand.

[docs/iphone-setup.md](docs/iphone-setup.md) has every step, with the widget, a Sunday summary, and what to do when no
notification comes.

## Your data

**What leaves your phone:** every SMS that contains "EGP" or "جم" goes to your own Millim, also one from a friend. Only the
bank's are saved. Codes, ads and chats are thrown away.

**Where it's kept:** in a database in your own Cloudflare account, and nowhere else.

- **Statements** are read on your device. The PDF isn't uploaded; only its transactions are saved.
- **Signing in:** each device gets its own key, and five wrong passwords lock signing in for 15 minutes. **Settings →
  Signed-in devices** lists them, and signs any of them out.
- **Prices,** if you add investments, come from TradingView, and what shops in Egypt pay for gold from
  [Gramaty](https://gramaty.app/prices). Only the names of what you hold are sent, never how much of it you have.
- **People's names** from your transfers never leave your Millim. Your own device works out who's who.
- **Reports:** nothing is reported by itself. **Settings → Help improve Millim** writes a report of what couldn't be read, with
  only the bank's own words in it: no names, numbers or amounts. You read it, and you decide whether to send it.
- **New versions:** the app looks at a public file here on GitHub, at most once a day. Nothing about you is sent.
- Millim can't move money. It never asks for your bank password, so never enter it anywhere here.

**Keep a copy.** **Settings → Download a copy** saves everything in one file, and **Restore a copy** puts it back, also in a
new Millim. The file isn't encrypted, so keep it somewhere private. Your password, signed-in devices and the shortcut's link
aren't in it: in a new Millim, connect your iPhone again.

## Updating

When there's a new version, Millim says so beside **Settings**, in the list of screens. Tap **New version of Millim** to see what's in it,
then **Update**. Nothing changes until you tap, and your data stays as it is.

The first time, it asks for a private link that lets it start its own update. It takes a minute, also on a phone:

1. In [Cloudflare](https://dash.cloudflare.com/?to=/:account/workers-and-pages), open **Workers & Pages** and choose your Millim.
2. Go to **Settings → Builds → Deploy Hooks**. Name it `Update`, choose the branch `main`, and create it.
3. Copy the link and paste it in Millim. It's kept in your own database, and all it can do is build your Millim again.

The widget is the one thing that doesn't update by itself: copy its code again from **Settings → iPhone shortcut**.

<details>
<summary><b>If you made your Millim before 28 December 2026,</b> it needs one change first.</summary>

In Cloudflare, go to your Millim's **Settings → Builds** and change the **deploy command** to this:

```bash
curl -fsSL https://raw.githubusercontent.com/zoatel/Millim/main/scripts/deploy.mjs | node --input-type=module
```

Save it, then open **Deployments → View build history**, and choose **Retry build** on the latest one. From then on, you can
update from Settings.
</details>

## When something doesn't work

- **The address doesn't open right after deploying.** A new address can take a few minutes. Then look at **Deployments → View
  build history** in Cloudflare: if the build failed, open it to see why, and choose **Retry build**.
- **You forgot the password.** In Cloudflare, open your Millim's **Settings → Variables and Secrets**, give `SETUP_PASSWORD`
  a new value, and deploy. Your data and signed-in devices stay.
- **You lost your phone.** On any other device signed in to your Millim, open **Settings → Signed-in devices → Lost a
  phone?** Everything else is signed out, and the lost phone's widget and shortcut stop. What was already on its screen stays
  there until it's online again. No other device? Sign in on a computer with your password first. If the password was saved on
  the lost phone, change it too, as above.
- **No notification after a payment.** See [the iPhone guide](docs/iphone-setup.md#when-something-doesnt-work).
- **A statement is refused.** Millim says why: it only uses one that matches the bank's own totals. Download it again from
  CIB Online Banking. If it's refused again, tap **Help Millim read this** under the file, and send the report.
- **A balance is wrong.** Type the one in the CIB app in **Settings → Fix a balance**.
- **Millim can't read a message, or gets something wrong.** The message is saved all the same. Open **Settings → Help improve
  Millim**, and paste the report in [a new issue](https://github.com/zoatel/Millim/issues/new). **Issues are public:** send the
  report, never the message or the statement itself.

## If you stop using it

Download a copy first if you want to keep your history. Then delete:

1. **On the iPhone:** the automations in Shortcuts, the **Millim SMS** shortcut, the widget and its script in Scriptable, and
   the Home Screen icon.
2. **In Cloudflare:** in **Workers & Pages**, your Millim (**Settings**, then **Delete** at the bottom). In **D1 SQL
   database**, `millim-db` (**Settings**, then **Delete**). That one is your data, and it can't be undone.
3. **On GitHub:** your copy of the code (**Settings**, at the bottom).

## What it can't do yet

- Only CIB, with one current account and one credit card. It has been tested with a few kinds of accounts, and with
  statements in English.
- Only iPhone. An Android phone can use the web app, but can't send it messages.

## For developers

A Cloudflare Worker with a D1 database, and a small Preact web app. The accounting is plain TypeScript, with no AI in it.

AI does one thing: it sorts shops, with Cloudflare Workers AI in your own account, inside the free plan. Two models are asked,
and a third where they disagree: an answer is used when two of them agree, and the rest is asked. They get the names of shops, never
amounts, dates or people. You can turn it off in **Settings → Sort new places** (`src/categorize/ai.ts` has the rules).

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

If you change the code of your own copy, add a build variable `MILLIM_UPDATE` with the value `off` in Cloudflare. Otherwise the
newest version replaces your changes when it builds.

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
