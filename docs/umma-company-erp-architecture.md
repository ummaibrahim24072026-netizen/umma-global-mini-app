# Company-finance implementation

Owner-only management reporting for multi-location deployments. Sales channels are attributed by cafe location or Market warehouse identifier rather than duplicating orders on a shared physical address. Local-day period, confirmed receipts, refunds, order counts, payment channels and posted physical-location expenses are kept distinct. Unmapped credits and wholesale payments are flagged separately. Missing business-unit sources are marked disconnected; no source generates fictional operations. The owner navigates independent procurement, raw material, recipe, production and finished-goods views.

The SQL proposal is read-only and service-role-only after owner authentication. Deployment sequence: reviewed SQL proposal, Edge Function, frontend. Verify in isolated PostgreSQL and browser fixtures prior to approval.

For future multi-unit installations, a verified business-unit registry can classify internal and external counterparties. Internal transfers are tracked separately from external customer revenue; consolidated reporting eliminates matched intra-entity amounts and unrealized internal markup. A separate immutable document system must manage dispatch, receipt exceptions, inventory valuation and reversals. These sources are intentionally not simulated in live reporting until configured.
