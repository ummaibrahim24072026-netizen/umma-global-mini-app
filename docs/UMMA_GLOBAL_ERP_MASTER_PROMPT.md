# UMMA GLOBAL ERP — master implementation prompt

Act as architect and developer of UMMA GLOBAL's international multi-location ERP. Extend the existing PWA, Supabase, and GitHub project; do not build a replacement application.

## Business architecture
- Global administration → country/legal entity → city → central kitchen → owned outlets, franchise outlets and market warehouses.
- Keep jurisdiction, local currency, time zone, and ownership separate. A central kitchen may supply multiple outlets. A franchise sale is not an internal stock transfer.
- Reuse the existing locations, stock items, balances, movements, production, recipes, cafe sales, market stock, B2B, and verified staff session modules. Establish one canonical stock ledger and explicitly reconcile projections; avoid parallel stock or financial truth.

## Core work
1. Location hierarchy and readiness: inventory count and reconciliation, linking prepared items to menu with correct units, approved versioned recipes, local staff permissions, and inactive launch state.
2. Procurement: supplier, invoice, actual weights and documented unit costs; stock receipt only once; tax, discounts, transport, lot, expiry, Halal evidence.
3. Central production: approved recipe, input reservations, actual yield, waste and cost; transactional posting; audit trail.
4. Replenishment: outlet submits requested quantities → kitchen approval → pick/produce → dispatch → in-transit ledger → actual acceptance; handle partial receipt, discrepancies, expiry, returns, cancellation before dispatch. Separate internal transfer and franchise invoice flows; no duplicate posting.
5. Sales: existing cafe counter, checkout, market, UmaPay and courier workflows continue to function. Outlet-specific availability and prices; transfer costs without double-counting internal revenue.
6. Franchise accounting: contracts, wholesale price snapshots, invoice, payments, receivables, returns, legal entity / currency and tax controls. Do not hardcode jurisdiction tax rates.
7. Owner dashboard: filter by country, city, legal entity, kitchen, outlet and time interval. Provide sales, COGS, operating expenses, inventory valuation, profit, stock losses, receivables, goods in transit, overdue requests, checks and missing data. Label incomplete estimates.
8. Security: verified staff session, server-side permissions, RLS and least privilege. Owner approves corrections and prices. Transactional idempotency, concurrency protection and immutable audit history. No client service keys.
9. UI: turquoise #00B8C8, gold, white; mobile-first; Russian, Vietnamese, English. No polling for reports that can be requested on demand. No disruption to customer checkout or kitchen during staged release.

## Rollout gates
- Audit existing functions and guards before changing tables. Never infer physical quantity from an electronic balance alone.
- Register second outlet inactive using confirmed name/address/coordinates and manager. Never publish before verified launch.
- Confirm opening counts and costs; map units and menu SKUs. Enable stock enforcement only after reconciling reservations and testing orders.
- Test request, approval, shipment, transit, partial acceptance, discrepancy and return; verify ledger conservation and no duplicate posting; independent staff sessions must not see other outlets.
- Test existing checkout, payment, delivery and market regressions; observe network traffic and response time.
- Release backend then client with versioning and a rollback path. Keep untested features in a branch; do not claim deployment before verification.

## Phase 1 delivered in this change
- Read-only owner-authorized readiness RPC and on-demand owner-manager UI.
- Reuses existing operational records; it neither creates locations nor updates stock, sales, or payments.
- Required next: real opening-stock reconciliation, explicit location/organization assignments, supply request and dispatch workflow integrated with existing stock guards and owner ledgers, then franchise invoices.

## Ownership and operating periods
- The physical outlet has a permanent code, brand and location; its legal operator is separately versioned by effective dates. Owned and franchised outlets both have independent operational accounts. No operator is assigned by default to a planned point.
- Use internal inventory transfers only between locations of the same legal operator. Supply between distinct legal operators is recorded as a commercial transaction with supplier sale/receivable and buyer purchase/payable; apply local accounting and tax requirements. The franchisee's retail revenue and expenses are not UMMA GLOBAL's own revenue and expenses.
- Central management may view network performance with authorized, audited access, without exposing another outlet's books to franchisees. Local roles, payment beneficiary and cashier responsibility must be scoped to operator and outlet.
- A transfer to or from a franchise closes the old operator period using a handover document and opens the new period with the matching reference, reconciled stock, cash, debts and responsibilities. Never reassign past financial postings; keep operator-period identity on each future posting. Customer-facing identity remains unchanged.
- Commercial terms, royalties, stock pricing and operator identity require explicit authorization, not defaults. No activation of an unassigned outlet.
- Database foundation: erp_legal_operators, erp_outlet_operator_periods, erp_outlet_ownership; protected owner read-only reporting, immutable history and non-overlapping periods. This does not yet implement financial posting, staff access switching or a transfer UI.
