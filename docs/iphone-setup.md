# iPhone setup

Everything here is also in Millim, step by step, under **Settings → iPhone shortcut**. This page adds the details, the widget,
the Sunday summary, and what to do when something doesn't work.

Do it on the iPhone, so that you can copy and paste. If Millim is open on a computer, that same screen shows a QR code: point
the iPhone's Camera at it. It works once, for 10 minutes.

## 1. Millim on your Home Screen

The page that opens shows how: tap **•••**, then **Share** (before iOS 26, just **Share**), choose **Add to Home Screen**, and tap
**Add**. Then open Millim from there. After the QR code it's already signed in; otherwise, enter your password.

You skipped it? In Safari, open Millim and go to **Settings → Add to your Home Screen**.

## 2. The shortcut

It sends each bank SMS to your Millim and shows the answer as a notification.

1. In Millim, open **Settings → iPhone shortcut** and tap **Copy** next to **Your private link**.
2. Tap **Get the shortcut**, then **Add Shortcut**, and paste the link when it asks.
3. **Run it once:** tap **Run it**, and choose **Always Allow** when the iPhone asks. You should get **"Millim is connected ✓"**.
   Don't skip this: the automations can't work until you've allowed it.

Keep the link to yourself. Nobody can open your Millim with it, but each reply to a message says what you've spent this month.
If someone else sees it, tap **Make a new link**, and put the new one in the shortcut.

<details>
<summary>Making the shortcut by hand</summary>

In **Shortcuts**, tap **+**, name it **Millim SMS**, and add these actions in order:

1. **Text**: paste your link.
2. **Get Contents of URL**
   - URL: the **Text** from action 1.
   - Tap **Show More**. Method: **POST**. Request Body: **JSON**.
   - Add one field: type **Text**, key `text`, value **Shortcut Input** (Select Variable → Shortcut Input).
3. **Get Dictionary Value**: get **Value** for key `message` in **Contents of URL**.
4. **If** → **Dictionary Value** → **has any value**.
   - Inside the If, add **Show Notification**, and set its text to **Dictionary Value**.
   - Leave **Otherwise** empty. Codes, ads, chats and duplicates come back with no `message`, so they stay silent.
</details>

## 3. Two automations

CIB writes amounts as "EGP" in some messages and "جم" in others, so you need one automation for each. For `EGP`, and then
again for `جم`:

1. In **Shortcuts**, open **Automation**, tap **+**, then **Message**.
2. **Message Contains**: the word. Leave Sender empty.
3. Choose **Run Immediately**, and turn **off** "Notify When Run". Tap **Next**.
4. Choose **Millim SMS**. If it asks for an input, choose **Shortcut Input**.

**Test it:** ask someone to send you a message with `Millim test EGP`, or make a small purchase. A notification comes within a
few seconds.

A message with both words runs both automations. Millim counts it once.

## 4. The widget (optional)

It needs **Scriptable**, a free app from the App Store.

1. In Millim, open **Settings → iPhone shortcut → Add the widget**, and tap **Copy** next to **Widget code**.
2. In Scriptable, tap **+**, paste, and rename the script to **Millim**.
3. Back in Millim, copy the **Token**. In Scriptable, run the script and choose **Use copied token**. The token opens your Millim, so
   don't save it anywhere else: the widget keeps it in the iPhone's Keychain.
4. **On the Home Screen:** hold an empty place, tap **Edit → Add Widget → Scriptable**, and pick a size. Then hold the widget, tap **Edit
   Widget**, and choose **Millim** as the script.
5. **On the Lock Screen:** hold it, tap **Customize**, then the space for widgets, and choose **Scriptable**. Tap the widget and choose
   **Millim**.

**What it shows:** what you've spent this month, on a bar that stands for your usual month, or for your budget if you set one. The
thin tick is where that would be by today. Blue is fine, amber is up to 25% over, and red is more, or over your
budget. Before there's a usual month
or a budget, it shows only the number.

It asks for new numbers about every 15 minutes, when the iPhone allows it. Without a connection it shows the last ones, and
when they're from. Tapping it opens Millim in Safari, where you sign in once.

The widget doesn't update itself. When a new version of Millim changes it, copy its code again (steps 1 and 2, into the same script).

## 5. The Sunday summary (optional)

A notification every Sunday evening:

> This week: 2,400 EGP · 600 more than a usual week<br>
> Most on: Food & Drinks 900 · Transport 500 · Groceries 450

1. In **Shortcuts**, open **Automation**, tap **+**, then **Time of Day**: **20:00**, **Weekly**, only **Sunday**, **Run Immediately**.
2. Choose **New Blank Automation**, and add:
   1. **Get Contents of URL**: your Millim's address, with `/api/weekly` right after it (`https://…workers.dev`, then
      `/api/weekly`). Under **Show More**, add a header: `Authorization`, with the value `Bearer `
      and then your token (from **Add the widget**).
   2. **Get Dictionary Value**: **Value** for key `message` in **Contents of URL**.
   3. **Show Notification**: set its text to **Dictionary Value**.

To test it, open the automation and run it.

## When something doesn't work

- **No notification after a payment.** Run **Millim SMS** in Shortcuts.
  - "Millim is connected ✓" appears: the shortcut works, so look at the two automations. Both must be on, set to **Run
    Immediately**, and use **Millim SMS**.
  - Nothing appears: check that Shortcuts may send notifications (iPhone **Settings → Notifications → Shortcuts**), and that the
    link in the shortcut is the one in Millim.
- **"This link no longer works".** Copy the link from **Settings → iPhone shortcut** again, and put it in the shortcut's first action.
- **"Card ••1234 isn't set up".** Add those digits in Millim's **Settings**, under **Current account** or **Credit card**. The payment
  is already saved, and counts as soon as you do.
- **"This message wasn't saved", or your phone was offline.** Copy the bank's message, and paste it as the text of a message to
  yourself: the automation sends it again. It's counted once, on the day written in it.
- **The widget says "Open Scriptable".** Run the **Millim** script there. It says what's wrong and asks for a new token if it needs one.
- **The widget shows old numbers.** It says when they're from, and why. The iPhone decides when a widget may refresh, so give it
  some minutes with a connection.
