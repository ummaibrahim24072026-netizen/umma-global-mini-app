-- Synthetic fixtures matching current production schema constraints for five affected tables.
-- Supplier target stub and delivery-zone function stub; no real production records.
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE SCHEMA umma_private;
CREATE TABLE public.suppliers(id uuid primary key);
CREATE FUNCTION public.cafe_valid_delivery_zone(jsonb) RETURNS boolean LANGUAGE SQL IMMUTABLE AS $$ SELECT $1 IS NULL $$;
CREATE TABLE public."telegram_users"(
"id" uuid NOT NULL DEFAULT gen_random_uuid(),
"telegram_id" bigint NOT NULL,
"first_name" text,
"last_name" text,
"username" text,
"language_code" text,
"photo_url" text,
"is_active" boolean NOT NULL DEFAULT true,
"created_at" timestamp with time zone NOT NULL DEFAULT now(),
"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
"last_seen_at" timestamp with time zone NOT NULL DEFAULT now(),
"role" text NOT NULL DEFAULT 'user'::text
);
CREATE TABLE public."locations"(
"id" uuid NOT NULL DEFAULT gen_random_uuid(),
"name" text NOT NULL,
"location_type" text NOT NULL,
"address" text,
"city" text,
"country" text DEFAULT 'Vietnam'::text,
"latitude" numeric,
"longitude" numeric,
"phone" text,
"is_active" boolean NOT NULL DEFAULT true,
"created_at" timestamp with time zone NOT NULL DEFAULT now(),
"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
"delivery_zone" jsonb,
"shared_dispatch_enabled" boolean NOT NULL DEFAULT false,
"self_service_enabled" boolean NOT NULL DEFAULT false,
"ready_stock_enabled" boolean NOT NULL DEFAULT true,
"cafe_stock_checks_paused" boolean NOT NULL DEFAULT false
);
CREATE TABLE public."cafe_staff"(
"id" uuid NOT NULL DEFAULT gen_random_uuid(),
"telegram_id" bigint NOT NULL,
"location_id" uuid NOT NULL,
"staff_role" text NOT NULL,
"is_active" boolean NOT NULL DEFAULT true,
"created_at" timestamp with time zone NOT NULL DEFAULT now(),
"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
"created_by_telegram_id" bigint,
"can_accept_payments" boolean NOT NULL DEFAULT true,
"courier_available" boolean NOT NULL DEFAULT false,
"can_handle_customer_inbox" boolean NOT NULL DEFAULT false
);
CREATE TABLE public."operating_expenses"(
"id" uuid NOT NULL DEFAULT gen_random_uuid(),
"location_id" uuid NOT NULL,
"expense_date" date NOT NULL DEFAULT CURRENT_DATE,
"category" text NOT NULL,
"description" text NOT NULL,
"amount_vnd" bigint NOT NULL,
"payment_status" text NOT NULL DEFAULT 'paid'::text,
"payment_method" text,
"supplier_id" uuid,
"receipt_reference" text,
"notes" text,
"created_by_telegram_id" bigint NOT NULL,
"created_at" timestamp with time zone NOT NULL DEFAULT now(),
"updated_at" timestamp with time zone NOT NULL DEFAULT now(),
"paid_amount_vnd" bigint NOT NULL DEFAULT 0
);
CREATE TABLE public."cafe_financial_entries"(
"id" uuid NOT NULL DEFAULT gen_random_uuid(),
"location_id" uuid NOT NULL,
"transaction_type" text NOT NULL,
"category" text NOT NULL,
"amount_vnd" bigint NOT NULL,
"payment_method" text NOT NULL,
"source_type" text NOT NULL,
"source_id" uuid,
"transaction_at" timestamp with time zone NOT NULL DEFAULT now(),
"actor_telegram_id" bigint,
"idempotency_key" text,
"notes" text,
"created_at" timestamp with time zone NOT NULL DEFAULT now()
);
ALTER TABLE public."cafe_financial_entries" ADD CONSTRAINT "cafe_financial_entries_amount_vnd_check" CHECK ((amount_vnd > 0));
ALTER TABLE public."cafe_financial_entries" ADD CONSTRAINT "cafe_financial_entries_idempotency_key_key" UNIQUE (idempotency_key);
ALTER TABLE public."cafe_financial_entries" ADD CONSTRAINT "cafe_financial_entries_payment_method_check" CHECK ((payment_method = ANY (ARRAY['cash'::text, 'qr'::text, 'bank_transfer'::text, 'card'::text, 'other'::text])));
ALTER TABLE public."cafe_financial_entries" ADD CONSTRAINT "cafe_financial_entries_pkey" PRIMARY KEY (id);
ALTER TABLE public."cafe_financial_entries" ADD CONSTRAINT "cafe_financial_entries_source_type_check" CHECK ((source_type = ANY (ARRAY['order_payment'::text, 'purchase_payment'::text, 'operating_expense'::text, 'refund'::text, 'cash_handover'::text, 'manual_adjustment'::text])));
ALTER TABLE public."cafe_financial_entries" ADD CONSTRAINT "cafe_financial_entries_transaction_type_check" CHECK ((transaction_type = ANY (ARRAY['income'::text, 'expense'::text, 'transfer'::text])));
ALTER TABLE public."cafe_staff" ADD CONSTRAINT "cafe_staff_pkey" PRIMARY KEY (id);
ALTER TABLE public."cafe_staff" ADD CONSTRAINT "cafe_staff_staff_role_check" CHECK ((staff_role = ANY (ARRAY['manager'::text, 'cashier'::text, 'waiter'::text, 'kitchen'::text, 'courier'::text])));
ALTER TABLE public."cafe_staff" ADD CONSTRAINT "cafe_staff_telegram_id_location_id_key" UNIQUE (telegram_id, location_id);
ALTER TABLE public."locations" ADD CONSTRAINT "locations_delivery_zone_valid" CHECK (cafe_valid_delivery_zone(delivery_zone));
ALTER TABLE public."locations" ADD CONSTRAINT "locations_location_type_check" CHECK ((location_type = ANY (ARRAY['cafe'::text, 'warehouse'::text, 'market'::text, 'restaurant'::text, 'other'::text])));
ALTER TABLE public."locations" ADD CONSTRAINT "locations_pkey" PRIMARY KEY (id);
ALTER TABLE public."operating_expenses" ADD CONSTRAINT "operating_expenses_amount_vnd_check" CHECK ((amount_vnd > 0));
ALTER TABLE public."operating_expenses" ADD CONSTRAINT "operating_expenses_category_check" CHECK ((category = ANY (ARRAY['rent'::text, 'utilities'::text, 'payroll'::text, 'delivery'::text, 'maintenance'::text, 'marketing'::text, 'supplies'::text, 'taxes'::text, 'bank_fees'::text, 'other'::text])));
ALTER TABLE public."operating_expenses" ADD CONSTRAINT "operating_expenses_description_check" CHECK ((length(TRIM(BOTH FROM description)) > 0));
ALTER TABLE public."operating_expenses" ADD CONSTRAINT "operating_expenses_paid_amount_check" CHECK (((paid_amount_vnd >= 0) AND (paid_amount_vnd <= amount_vnd)));
ALTER TABLE public."operating_expenses" ADD CONSTRAINT "operating_expenses_payment_method_check" CHECK (((payment_method IS NULL) OR (payment_method = ANY (ARRAY['cash'::text, 'qr'::text, 'bank_transfer'::text, 'card'::text, 'other'::text]))));
ALTER TABLE public."operating_expenses" ADD CONSTRAINT "operating_expenses_payment_status_check" CHECK ((payment_status = ANY (ARRAY['unpaid'::text, 'paid'::text, 'partially_paid'::text])));
ALTER TABLE public."operating_expenses" ADD CONSTRAINT "operating_expenses_pkey" PRIMARY KEY (id);
ALTER TABLE public."telegram_users" ADD CONSTRAINT "telegram_users_pkey" PRIMARY KEY (id);
ALTER TABLE public."telegram_users" ADD CONSTRAINT "telegram_users_role_check" CHECK ((role = ANY (ARRAY['user'::text, 'entrepreneur'::text, 'employee'::text, 'admin'::text, 'super_admin'::text])));
ALTER TABLE public."telegram_users" ADD CONSTRAINT "telegram_users_telegram_id_key" UNIQUE (telegram_id);
ALTER TABLE public."cafe_financial_entries" ADD CONSTRAINT "cafe_financial_entries_actor_telegram_id_fkey" FOREIGN KEY (actor_telegram_id) REFERENCES telegram_users(telegram_id) ON DELETE SET NULL;
ALTER TABLE public."cafe_financial_entries" ADD CONSTRAINT "cafe_financial_entries_location_id_fkey" FOREIGN KEY (location_id) REFERENCES locations(id) ON DELETE RESTRICT;
ALTER TABLE public."cafe_staff" ADD CONSTRAINT "cafe_staff_created_by_telegram_id_fkey" FOREIGN KEY (created_by_telegram_id) REFERENCES telegram_users(telegram_id) ON DELETE SET NULL;
ALTER TABLE public."cafe_staff" ADD CONSTRAINT "cafe_staff_location_id_fkey" FOREIGN KEY (location_id) REFERENCES locations(id) ON DELETE CASCADE;
ALTER TABLE public."cafe_staff" ADD CONSTRAINT "cafe_staff_telegram_id_fkey" FOREIGN KEY (telegram_id) REFERENCES telegram_users(telegram_id) ON DELETE CASCADE;
ALTER TABLE public."operating_expenses" ADD CONSTRAINT "operating_expenses_created_by_telegram_id_fkey" FOREIGN KEY (created_by_telegram_id) REFERENCES telegram_users(telegram_id) ON DELETE RESTRICT;
ALTER TABLE public."operating_expenses" ADD CONSTRAINT "operating_expenses_location_id_fkey" FOREIGN KEY (location_id) REFERENCES locations(id) ON DELETE RESTRICT;
ALTER TABLE public."operating_expenses" ADD CONSTRAINT "operating_expenses_supplier_id_fkey" FOREIGN KEY (supplier_id) REFERENCES suppliers(id) ON DELETE RESTRICT;
ALTER TABLE public.operating_expenses ENABLE ROW LEVEL SECURITY; ALTER TABLE public.cafe_financial_entries ENABLE ROW LEVEL SECURITY; ALTER TABLE public.telegram_users ENABLE ROW LEVEL SECURITY; ALTER TABLE public.cafe_staff ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.operating_expenses,public.cafe_financial_entries,public.telegram_users,public.cafe_staff TO service_role;
GRANT ALL ON public.telegram_users TO anon,authenticated;
INSERT INTO public.locations(id,name,location_type,is_active) VALUES('10000000-0000-4000-8000-000000000001','Synthetic A','cafe',true),('10000000-0000-4000-8000-000000000002','Synthetic B','warehouse',true);
INSERT INTO public.telegram_users(telegram_id,first_name,last_name,is_active,role) VALUES(1,'Owner','Test',true,'super_admin'),(2,'Employee','Test',true,'employee'),(3,'Manager','Test',true,'employee');
INSERT INTO public.cafe_staff(id,telegram_id,location_id,is_active,staff_role) VALUES('20000000-0000-4000-8000-000000000001',2,'10000000-0000-4000-8000-000000000001',true,'cashier'),('20000000-0000-4000-8000-000000000002',3,'10000000-0000-4000-8000-000000000001',true,'manager');

