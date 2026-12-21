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

## City logistics: common warehouse, central kitchen, Cafe and Market darkstores
- Each city has a currency and timezone, permanent physical nodes and independently assigned operational roles. A single physical node may host multiple roles; do not create duplicate location IDs or inventory for co-located activities.
- Primary routing: main warehouse → central kitchen (ingredients and production supplies); main warehouse → Market darkstores (retail merchandise and supplies); central kitchen → Cafe outlets (prepared products).
- Darkstores are fulfillment locations, not just menu filters. Give each its own allocated lots, quantities, availability, picking, reservations, expiries and delivery dispatch. The Market catalog can be shared, but availability is calculated for the selected darkstore. Cafe availability is likewise selected per outlet.
- Central warehouse is responsible for receiving from suppliers, lot tracing, Halal evidence and actual destination transfers. Separate cafe consumption from saleable Market stock; shared ingredients have one physical balance and explicit allocation, never two simultaneous balances. Same physical node functions may use internal allocation/area movements rather than creating transport stock.
- Confirm country/city, physical address, role and legal operator before shipment; route classification distinguishes internal transfer, internal area allocation and commercial supply between different legal operators. Draft requests do not move or reserve goods. Dispatch and partial acceptance must conserve stock transactionally and preserve batch/cost identity; franchise purchases use agreed pricing, invoices and liabilities.
- Country/city hierarchy must support multiple darkstores, outlets and kitchen capacity without imposing hard-coded city names. Customers choose nearest eligible active fulfillment node with actual available stock, supported delivery coverage, and correct payment beneficiary. Never split an order or substitute a node silently.
- In Nha Trang the existing Market warehouse is technically linked to the first cafe location; the separate logical warehouse location needs physical-role confirmation. Paramount remains planned; do not create fake opening stock, darkstores or activate public sales. After physical stocktake, reconcile and allocate inventory, then assign locations/roles and legal operators.
- Implemented backend planning: city hubs, node roles, permitted route rules, owner-only topology and advisory legal/route classification. Actual inter-location shipment, Market routing, franchise financial posting, and user-facing city controls remain release gates.

## Conversion of a company-operated Cafe or Market darkstore into a franchise
- Keep permanent physical node and customer-facing brand/code. Open a proposed handover case before changing the legal operator. Preserve the old operator's revenue, liabilities, stock, invoices and employee history.
- Version independently negotiated terms: legal franchisee, agreement reference/term/effective transition time, contractual currency, rent amount/cadence/recipient, royalty none/fixed/percentage/hybrid with explicit calculation basis and cadence, one-time entry fee, deposit amount/holder/purpose/refund rules, payment and wholesale supply terms.
- Unknown values are null, explicitly waived amounts are zero. Never assume rates, currency, contract or legal entity from city or current ownership.
- Royalties should use the explicitly agreed turnover basis; define treatment of refunds, discounts, taxes, delivery charges and periods. Security deposits are tracked separately from earned revenue and may be refundable under agreed terms. Rent paid to an external landlord is not automatically franchise income.
- Before activation, verify executed agreements, property/lease arrangements, effective date, physical stock and cash handover, outstanding balances, merchant payment beneficiary, scoped staff/access reset, and settlement documentation. After verification, close old operator period and open new period with matching handover reference. Future transaction attribution and billing must use the applicable signed terms and operator period, never latest draft values.
- Implemented owner-only draft and append-only term versions, with missing-field checks, explicit zero, optimistic concurrency and disabled transfer/billing. No real operator or prices have been assigned by this feature. The future signed agreement, operator activation and financial posting workflows need separate authorization and tests.

## Owner-approved royalty policy (2026-12-21)
Apply percentage royalties to the total sales turnover of each franchise point (HALAL UMMA and UMMA MARKET) across all sales channels and payment methods, without deduction of operating expenses, including payroll, rent, goods procurement, utility costs or commissions. Security deposits, loans and owner contributions are not sales. Count each sale once, not each collection/payment event. Final agreements must explicitly define refunds, taxes, delivery charges and settlement cadence. Individual percentage rates remain unapproved; do not seed a 5% example or automatically bill. Paramount draft records this basis only.
