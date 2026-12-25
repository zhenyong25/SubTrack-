# Referral codes

The **Referrals** tab keeps invite codes and links from apps such as banks, brokers, delivery and ride-hailing apps, so they can be shared with friends quickly.

Each entry has an app name, a code, an invite link or both, what a friend gets, an optional category, an optional expiry date and private notes. Pasting a URL into the code field moves it to the link field.

The logo is looked up in this order:

1. a built-in list of common referral apps, such as brokers, wallets, delivery, travel, telco and crypto apps (services/referralLogo.ts)
2. the subscription service catalog
3. the bank list
4. the site the invite link points to (link shorteners and app-store links are ignored)

If none of these finds a logo, the card shows a coloured letter tile. To add an app, add a line to KNOWN_APPS.

## Sharing

- **Copy** on a code or link copies only that value.
- **Copy details** copies one app's block: name, code, link, reward and expiry date.
- Select several cards, or use **Select shown** (it skips expired codes), then **Share selected**. You can also use **Share** on one card. The share dialog builds one message with an editable subject, opening line and sign-off. From there you can:
  - copy the message
  - open an email draft in the default mail app (`mailto:`)
  - open a Gmail compose window
  - open WhatsApp
  - use the device share sheet where the browser supports it
- Private notes are never included in shared text. The dialog warns about expired codes, and about messages long enough that some mail apps may cut off the draft.
- The subject, opening line and sign-off are a per-device preference stored at `subtrack_referral_message_v1`.

## Setup and persistence

For Supabase-backed accounts, run **supabase_referral_codes_schema.sql** in the same project as the app. It creates an owner-protected `referral_codes` table with RLS. Saves upsert on the record id, so a retried save never duplicates a code.

Without Supabase configuration, codes persist in localStorage at `subtrack_referral_codes_v1`. Clear app data removes both the local and the cloud records.

Validation: `npm run test:referrals`.
