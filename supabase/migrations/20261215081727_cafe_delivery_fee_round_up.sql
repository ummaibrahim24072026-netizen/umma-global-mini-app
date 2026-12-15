-- Keep the amounts already quoted to customers, including checkouts in progress.
alter table umma_private.cafe_green_quote_requests
  add column round_fee_up boolean not null default false;

alter table umma_private.cafe_green_quote_requests
  alter column customer_fee_vnd set expression as (
    case when round_fee_up then
      (ceil(green_cost_vnd::numeric * (10000 + markup_bps) / 10000000) * 1000)::integer
    else
      green_cost_vnd + round(green_cost_vnd::numeric * markup_bps / 10000)::integer
    end
  ),
  alter column round_fee_up set default true;

update umma_private.cafe_green_quote_requests
set round_fee_up = true
where confirmed_at is null and expires_at > now();
