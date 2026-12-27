# iPhone setup

You need the Shortcuts app, which is built in. The widget is optional and needs **Scriptable** (free, App Store).

Your Millim address is where your copy of Millim runs, for example `https://millim.yourname.workers.dev`. Below it's written
`https://YOUR-APP`: put your own address in its place.

Do this on the iPhone, so that you can copy and paste. If Millim is open on a computer, its **Settings → iPhone shortcut**
shows a QR code: point the iPhone's Camera at it.

**First, put Millim on your Home Screen.** The page that opens shows how: tap **•••**, then **Share** (before iOS 26, just
**Share**), choose **Add to Home Screen**, and tap **Add**. Open Millim from there. After the QR code it's already signed in;
otherwise, enter your password. Do it within 10 minutes: that's how long the code works.

---

## 1. Copy your private link

Open Millim on the iPhone, go to **Settings → iPhone shortcut**, and tap **Copy** next to **Your private link**.

The link can deliver messages to your Millim and nothing else: nobody can open your Millim with it. Still, keep it to
yourself. If someone else sees it, tap **Make a new link** there, and the old one stops working.

---

## 2. The "Millim SMS" shortcut

It sends each bank SMS to your Millim and shows the reply as a notification.

In Millim, tap **Get the shortcut**, then **Add Shortcut**, and paste your link when it asks.

**To make it by hand instead:** in **Shortcuts**, tap **+**, name it **Millim SMS**, and add these actions in order:

1. **Text**: paste your link.
2. **Get Contents of URL**
   - URL: the **Text** from action 1.
   - Tap **Show More**. Method: **POST**. Request Body: **JSON**.
   - Add one field: type **Text**, key `text`, value **Shortcut Input** (Select Variable → Shortcut Input).
3. **Get Dictionary Value**: get **Value** for key `message` in **Contents of URL**.
4. **If** → **Dictionary Value** → **has any value**.
   - Inside the If, add **Show Notification**, and set its text to **Dictionary Value**.
   - Leave **Otherwise** empty. Codes (OTP), ads, chats and duplicates come back with no `message`, so they stay silent.

**Then run it once:** tap **Millim SMS**, and choose **Always Allow** when the iPhone asks. You should get the notification
**"Millim is connected ✓"**. Don't skip this: an automation can't work until you've allowed it.

---

## 3. Two automations (one per keyword)

CIB writes amounts as "EGP" in some messages and "جم" in others (InstaPay), so you need one automation for each.
iOS has no way to share automations, so these are made by hand.

For each keyword:

1. **Shortcuts → Automation tab → + → Message**.
2. **Message Contains** → `EGP`. Leave Sender empty.
3. Choose **Run Immediately**, and turn **off** "Notify When Run".
4. **Next** → choose **Millim SMS**.
   - If you made a blank automation instead: add **Run Shortcut** → **Millim SMS**, tap the arrow, and set **Input** to
     **Shortcut Input**.

Then repeat with `جم`.

If a message contains both words, both automations run. The server keeps only the first copy and stays silent for the second.

**Test it:** ask someone to send you a message containing `Millim test EGP`, or make a small purchase. You should get a
notification within a few seconds.

**What gets sent:** every message with one of these words is passed to your own Millim, also one from a friend. Messages that
aren't from the bank (chats, ads, codes) are thrown away and never saved.

---

## 4. The widget (Scriptable)

1. In Millim, open **Settings → iPhone shortcut → Add the widget**, and tap **Copy** next to **Widget code**. Your Millim's own
   address is already in it.
2. In **Scriptable**, tap **+**, paste, and rename the script to **Millim**.
3. Back in Millim, copy the **Token**. In Scriptable, tap ▶︎ and choose **Use copied token**. The script checks it with the
   server and saves it in the iOS Keychain, not in the script. The token opens your Millim, so don't save it in Notes.
4. Add it to the Home Screen: long-press → **Edit Home Screen → + → Scriptable**. Pick Small, Medium or Large → tap the widget → **Script: Millim**.
5. For the Lock Screen: long-press it → **Customize → Lock Screen → widgets → Scriptable** (rectangular, circular or inline) → **Script: Millim**.

**What the widget shows:**
- **The big number:** what you've spent this month.
- **The bar:** that spending against your usual month (without one-offs), or your monthly budget if you set one.
- **The thin tick:** where a typical month would be by today.
- **Bar color:** green means at or under pace, amber means up to 25% over, red means more than that.

It refreshes about every 15 minutes, whenever iOS allows. If you're offline it shows the last data it got.

---

## If something goes wrong

- **No notification after a purchase.**
  - Run **Millim SMS** from the Shortcuts app. If "Millim is connected ✓" doesn't appear, the problem is in the shortcut (the link or the notification steps).
  - If it does appear, the automations are the problem. Check that both are on and set to **Run Immediately**.
- **"This link no longer works":** copy your link again (step 1) and put it in the shortcut's first action.
- **The widget says "unauthorized":** run the **Millim** script in Scriptable → **Change token** → paste it again.
- **The SMS is never lost.** The server saves it before doing anything else, even when a notification fails.

---

## 5. The web app on your Home Screen

If you skipped this at the start: in Safari, open Millim, go to **Settings → Add to your Home Screen**, and follow the steps.
It opens full-screen, like an app, already signed in.

Tapping the widget also opens it. 

---

## 6. The Sunday summary (one more automation)

A notification every Sunday evening with your week:

> This week: 2,400 EGP · 600 more than a usual week
> Most on: Food & Drinks 900 · Transport 500 · Groceries 450
> March: 7,800 of 9,000

1. **Shortcuts → Automation → + → Time of Day**: set **20:00**, choose **Weekly**, and select only **Sunday**. Choose **Run Immediately**.
2. **New Blank Automation**, then add:
   1. **Get Contents of URL**
      - URL: `https://YOUR-APP/api/weekly`
      - **Show More** → Method **GET** → header `Authorization` = `Bearer ` + your token (copy it as in step 4).
   2. **Get Dictionary Value**: **Value** for key `message` in **Contents of URL**.
   3. **Show Notification**: set its text to **Dictionary Value**.

To test it, tap the automation and choose **Run**.
