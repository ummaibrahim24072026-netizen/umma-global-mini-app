# Daily cash and finance reconciliation (draft)

The financial concepts are distinct: order receipts, physical VND in a till,
foreign cash, money collected by a courier, bank settlements, and accounting
profit. Do not treat one as another.

## Operator workflow
1. Open the business day in Asia/Ho_Chi_Minh. Suggest the previous day's
   confirmed carry; record the counted opening balance and any explained
   difference. Never silently rewrite an already saved day.
2. Record each cash inflow/outflow exactly once, with source, currency, location,
   actor, timestamp, and reason. Separate VND counter receipts from cash in
   a courier's custody; a verified handover moves custody, not revenue.
3. Calculate expected VND = confirmed opening + VND counter receipts +
   confirmed cash deposits/handoffs - recorded cash refunds - cash expenses -
   recorded withdrawals - VND change given for foreign currency. Prevent double
   counting where receipts already represent net VND revenue.
4. Count actual physical cash before end-of-day withdrawal. Show actual minus
   expected and require explanation of material differences; if any input is
   missing, display "not reconciled" instead of a zero difference or shortfall.
5. Confirm the amount retained for the next business day after withdrawal.
   Record actual withdrawal as its own transaction; carry is a balance, not
   revenue or an expense. Do not change a closed day without owner authorization
   and an audit trail. A later carry mismatch must be explained.
6. Separate receipts by payment method, actual bank reconciliation, inventory
   cost, operating expense and profit. Never present estimated product costs
   or missing expenses as a verified net profit.

## Current draft scope
The interface presents the three existing fields with explicit VND examples,
full formatted amount previews and confirmation for values between 1 and 999.
It shows VND order payments at the counter and at the courier separately, and
the arithmetic closing-to-carry difference. These are informational only.
The existing save contract, authorization, calendar, data and price logic are
unchanged. Measurements remain distinct from approved recipes and stock postings.

## Next design requiring owner approval
A complete cash movement journal and reconciliation RPC must provide per-day,
per-location idempotency; reversals instead of deletion; role grants, signed
cash handovers, and separate FX custody/change handling; a close transaction
that locks the daily balance and related movements; read-only reporting and
owner-only corrections with reason and revision history. Existing dates with
unrecorded movements must be marked incomplete, never backfilled by inference.
Define treatment of expenses paid outside the till, overnight/manual opening
corrections, multiple tills/locations, courier cash collected across midnight,
and no-activity closed days before migration.

## Acceptance tests
- Opening carry and manual discrepancy, zero and missing vs actual numeric zero.
- Full VND input versus thousands, confirmation of genuine small input.
- Correct method split for QR, local cash, foreign cash and courier cash.
- Receipt replay, handover replay, cancelled and refunded orders; no double count.
- Two independent staff sessions: one close, one approved correction; no lost
  or duplicated movement, no access to other cafe.
- Prior-day correction after next day is saved; alert and link, never silently
  rewrite the subsequent opening.
- Pending recipe output saved without stock changes; actual output and input
  conversion, approval and inventory posting separately; missing costs block
  an assertion of complete profit.
