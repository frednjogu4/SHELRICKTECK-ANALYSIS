# Owner-set trading cost (round trip per lot)

Owner request, 20 Dec 2026. Module: `bridge/ownerfees.py`. Policy id: `owner-fees-v1`.

## Why

Every protected entry checks that the trade is still worth it after costs. These entries are manual orders, Market execution, the Sniper desk and Exness automation. The check needs the broker's **round-trip commission per 1.00 lot** in the account currency.

If that figure is unknown, the bridge refuses with `FEE_UNCONFIGURED` and never assumes zero. Until now the figure could only come from `AURUM_MT5_ROUND_TRIP_FEE_PER_LOT`, typed into `bridge\START_PROTECTED_LOCAL.bat` on every start. So the normal `START_ALL_LOCAL.bat` always left *Enable automatic DEMO execution* refused.

## How to set it (once per account)

1. Start with `START_ALL_LOCAL.bat` and open `http://127.0.0.1:8788/app`.
2. Connect the Exness account (DEMO or REAL).
3. Open **Sniper Entry**, switch to **AUTO** and find **Execution → Trading cost**.
4. Enter the cost per 1.00 lot for a full open and close, then press **Save trading cost**.
5. Type the phrase shown, for example `SET FEE 0` or `SET FEE 7`.

What value to enter:

- **Use the MT5 history first.** If the account has closed trades in the last 90 days, the card shows what MT5 actually charged per lot (median and highest). It is a suggestion only and is never applied by itself.
- **Commission-free accounts: enter `0`.** Exness lists Standard and Pro accounts without commission. Enter `0` only after you have checked your account type in the Exness Personal Area.
- **Raw Spread and Zero accounts: enter the full round-trip amount** per lot (both sides).

## Rules

- **Per account.** The value is saved per account (login + server, stored only as a SHA-256 key). A different account is never assumed to cost the same.
- **Range.** 0 to 100 per lot, rounded to 2 decimals. An explicit `0` is kept as zero; an unset value stays unknown.
- **Who can change it.** Only the PC-local app can change it, and only with the exact typed phrase. Hosted pages and the phone cannot.
- **Private journal.** Every change is appended to `bridge/owner_fees.jsonl`, which is hash-chained and created with mode 0600. The file is git-ignored, never bundled, and preserved by updates and backups.
- **Damaged journal.** A damaged or edited journal makes the cost unknown, so entries stay blocked and changes are refused. Archive the file after review, then set the cost again.
- **Environment wins.** If the bridge was started with `AURUM_MT5_ROUND_TRIP_FEE_PER_LOT` (`START_PROTECTED_LOCAL.bat`), that value is used, the card shows it read-only, and saving is refused with `FEE_SET_BY_ENVIRONMENT`.
- **Estimates only.** Slippage, gaps, variable fees and swaps can exceed the cost. The slippage reserve (`AURUM_MT5_QUALITY_SLIPPAGE_POINTS`, default 2 points) is unchanged.

## Bridge command

`fee_config` requires the bridge token and a verified account session.

- Read: `{}` returns `configured`, `fee_per_lot`, `source` (`environment` / `saved` / `not set`), `currency`, `observed`, `recent_changes` and `journal_error`.
- Save: `{set: {value, confirm_phrase: "SET FEE <value>"}}`. It returns `SAVED`, or one of `LOCAL_APP_REQUIRED`, `ACCOUNT_REQUIRED`, `FEE_INVALID`, `CONFIRM_PHRASE_REQUIRED`, `FEE_JOURNAL_DAMAGED` or `FEE_SET_BY_ENVIRONMENT`.

Tests: `tests/test_owner_fees.py` and `tests/platform/sniper-desk.test.mjs` (D9, D9b). Both use temporary journals only.
