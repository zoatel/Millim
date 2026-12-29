# The ready-made shortcut: making and publishing it

New users tap "Get the shortcut" in Millim, paste their private link, and have the four actions built for them. The shortcut
is one iCloud link, the same for everyone. It holds no address and no key: the link is an import question.

Apple only accepts shortcuts signed by an iPhone or a Mac, so it has to be made on one of them.

## Make it (on an iPhone, once)

1. Make **Millim SMS** as in `docs/iphone-setup.md`, "Making the shortcut by hand", with your own link. Run it: "Millim is connected ✓".
2. Open the shortcut's details (ⓘ) and tap **Setup** → **Add New Question**.
   - Choose the **Text** action.
   - Question: `Paste your private link from Millim (Settings, iPhone shortcut)`.
   - Default answer: leave it empty.
3. Tap **Share → Copy iCloud Link**.

An import question clears its field in the shared copy. **Check that before publishing the link:**
`node scripts/check_shortcut.ts <iCloud link>` reads the shared copy and says whether anything private is inside.

Apple signs the shared copy for about 13 months, and the script shows until when. Share it again before that date.

## Publish it

Put the link in `SHORTCUT` in `web/src/setupParts.tsx`, then build and deploy. While it's empty, Millim shows the steps to make
the shortcut by hand.

**After changing the shortcut,** share it again: an iCloud link keeps the version it was made from. People who already
have it aren't updated, so keep `POST /api/sms/<key>` with `{ text }`, and the reply's `message`, working for good.
