# Budget v3: setup

Do these in order. Nothing in the app breaks if you skip step 1: the new screens work on their own. Step 1 only adds safer syncing and the payments_clean tab.

## 1. Update the hub script

1. Open the "Life apps hub" Google Sheet, then Extensions, then Apps Script.
2. Open Code.gs. Select all and delete.
3. Open hub/Code.gs from the repo (branch budget-v3 until it is merged), copy everything and paste it in.
4. Tap Save.
5. Tap Deploy, then Manage deployments, then the pencil.
6. Under Version choose "New version", then Deploy. The address stays the same.
7. Back in the sheet, reload it. In the Life apps menu tap "Run the check". The hub version should read 2026-12-06a.
8. Optional: Life apps menu, "Rebuild payments_clean (Budget)". A read-only tab called payments_clean appears in the Budget sheet: live payments, newest first. It rebuilds itself whenever payments change.

Rollback: Manage deployments, pencil, choose the previous version, Deploy.

## 2. Open the app

Close Budget fully and open it twice (the first open loads the new files). More should now show "Back up now".

## 3. Set up the Visa card

1. More, then Envelopes and accounts, then the Visa account.
2. Set Type to Credit card.
3. Credit limit: 11000.
4. Statement day: leave empty for the 24th (the day before payday), or type the real day your bank cuts the statement.
5. Save.

The Visa row on Month now shows Owed, and Next month starts at includes what lands on the card.

## 4. Mark envelopes (optional)

Open an envelope, then Settings. For Car and anything the tidy up helper must not touch, set "Tidy up before payday" to No.

## 5. Planned purchases

Open Planned Purchases, tap an item, and set its Kind: Instalment (fixed date, never delayed), Something to buy, or Money coming in. Tamara and Tabby names are treated as instalments until you choose. For something you will pay by card, tick "Paid by card".

## 6. Back up

More, then Back up now saves a JSON file of every table on the phone. Do it once before the first payday on v3.
