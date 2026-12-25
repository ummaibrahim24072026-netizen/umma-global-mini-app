-- Private proposal. Review schema/data and test in staging before any production change.
-- No historical rewrite. 2026-12 is preparation; Jan 1 2027 cutover is a target, not a certification.
BEGIN;
CREATE SCHEMA IF NOT EXISTS umma_private;
ALTER TABLE public.operating_expenses
 ADD COLUMN IF NOT EXISTS expense_request_id uuid UNIQUE,
 ADD COLUMN IF NOT EXISTS expense_subcategory text;
CREATE TABLE IF NOT EXISTS umma_private.umma_employee_hourly_rates(
 employee_assignment_id uuid NOT NULL REFERENCES public.cafe_staff(id),
 effective_from date NOT NULL,
 rate_vnd bigint NOT NULL CHECK(rate_vnd BETWEEN 1 AND 10000000),
 created_by bigint NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(employee_assignment_id,effective_from)
);
CREATE TABLE IF NOT EXISTS umma_private.umma_wage_details(
 expense_id uuid PRIMARY KEY REFERENCES public.operating_expenses(id),
 location_id uuid NOT NULL REFERENCES public.locations(id),
 employee_assignment_id uuid NOT NULL REFERENCES public.cafe_staff(id),
 expense_date date NOT NULL,
 wage_type text NOT NULL CHECK(wage_type IN ('hourly','fixed')),
 hourly_rate_vnd bigint CHECK(hourly_rate_vnd BETWEEN 1 AND 10000000),
 shift_start time, shift_end time,
 break_minutes integer CHECK(break_minutes>=0),
 work_minutes integer CHECK(work_minutes BETWEEN 1 AND 1439),
 shift_overnight boolean,
 CHECK((wage_type='hourly' AND hourly_rate_vnd IS NOT NULL AND shift_start IS NOT NULL AND shift_end IS NOT NULL AND break_minutes IS NOT NULL AND work_minutes IS NOT NULL AND shift_overnight IS NOT NULL)
 OR (wage_type='fixed' AND hourly_rate_vnd IS NULL AND shift_start IS NULL AND shift_end IS NULL AND break_minutes IS NULL AND work_minutes IS NULL AND shift_overnight IS NULL)),
 UNIQUE(location_id,employee_assignment_id,expense_date)
);
CREATE TABLE IF NOT EXISTS umma_private.umma_wage_corrections(
 request_id uuid PRIMARY KEY, expense_id uuid NOT NULL REFERENCES public.operating_expenses(id),
 previous_data jsonb NOT NULL, next_data jsonb NOT NULL, reason text NOT NULL,
 actor bigint NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE umma_private.umma_employee_hourly_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE umma_private.umma_wage_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE umma_private.umma_wage_corrections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON umma_private.umma_employee_hourly_rates,umma_private.umma_wage_details,umma_private.umma_wage_corrections FROM PUBLIC,anon,authenticated,service_role;
-- Only SECURITY DEFINER RPCs access private salary data; no direct service-role table grants.
CREATE OR REPLACE FUNCTION public.umma_finance_expenses(p_actor bigint,p_location uuid,p_action text,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 r public.operating_expenses%ROWTYPE; w umma_private.umma_wage_details%ROWTYPE; prior public.cafe_financial_entries%ROWTYPE;
 d date; f date; t date; cat text; subcat text; emp uuid; req uuid;
 amt bigint; descr text; ref text; memo text; method text; k text; ledger bigint;
 wage_rate bigint; start_time time; end_time time; pause integer; worked integer; overnight boolean;
 reason text; old_correction umma_private.umma_wage_corrections%ROWTYPE;
 payload jsonb; today date := (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.telegram_users u WHERE u.telegram_id=p_actor AND u.is_active AND u.role='super_admin') THEN
   RAISE EXCEPTION 'FINANCE_ACCESS';
 END IF;
 IF p_action='catalog' THEN
   RETURN jsonb_build_object('locations',coalesce((SELECT jsonb_agg(jsonb_build_object('id',l.id,'name',l.name) ORDER BY l.name)
     FROM public.locations l WHERE l.is_active),'[]'::jsonb));
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.locations l WHERE l.id=p_location AND l.is_active) THEN RAISE EXCEPTION 'FINANCE_LOCATION'; END IF;
 IF p_action='list' THEN
   f:=(p_data->>'from')::date; t:=(p_data->>'to')::date;
   IF f IS NULL OR t IS NULL OR f>t OR t>today OR t-f>30 THEN RAISE EXCEPTION 'FINANCE_INPUT'; END IF;
   RETURN jsonb_build_object('employees',coalesce((SELECT jsonb_agg(jsonb_build_object('id',s.id,'name',coalesce(nullif(trim(concat_ws(' ',u.first_name,u.last_name)),''),'Сотрудник')) ORDER BY u.first_name,u.last_name)
      FROM public.cafe_staff s JOIN public.telegram_users u ON u.telegram_id=s.telegram_id
      WHERE s.location_id=p_location AND s.is_active AND u.is_active),'[]'::jsonb),
    'expenses',coalesce((SELECT jsonb_agg(jsonb_build_object('id',e.id,'date',e.expense_date,'category',e.category,'subcategory',e.expense_subcategory,
       'description',e.description,'amount',e.amount_vnd,'paid',e.paid_amount_vnd,'paymentMismatch',
       coalesce(e.paid_amount_vnd,0)<>coalesce(j.paid,0) OR (e.payment_status='paid' AND coalesce(j.paid,0)<>e.amount_vnd),
       'employee',nullif(trim(concat_ws(' ',u.first_name,u.last_name)),''),
       'revision',coalesce(e.updated_at,e.created_at),'employeeId',wd.employee_assignment_id,'wageType',wd.wage_type,'hourlyRate',wd.hourly_rate_vnd,'start',left(wd.shift_start::text,5),'end',left(wd.shift_end::text,5),'breakMinutes',wd.break_minutes,'workMinutes',wd.work_minutes,'overnight',wd.shift_overnight) ORDER BY e.expense_date DESC,e.created_at DESC)
      FROM public.operating_expenses e LEFT JOIN umma_private.umma_wage_details wd ON wd.expense_id=e.id LEFT JOIN public.cafe_staff s ON s.id=wd.employee_assignment_id
      LEFT JOIN public.telegram_users u ON u.telegram_id=s.telegram_id
      LEFT JOIN LATERAL(SELECT sum(q.amount_vnd) AS paid FROM public.cafe_financial_entries q
        WHERE q.source_type='operating_expense' AND q.source_id=e.id AND q.transaction_type='expense' AND q.location_id=e.location_id) j ON true
      WHERE e.location_id=p_location AND e.expense_date BETWEEN f AND t),'[]'::jsonb));
 END IF;
 IF p_action IN ('rate','rateSet','wageCreate','wageCorrect','fixedWageCreate','fixedWageCorrect') THEN
   emp:=nullif(p_data->>'employeeId','')::uuid; d:=(p_data->>'date')::date;
   IF d IS NULL OR emp IS NULL OR NOT EXISTS(SELECT 1 FROM public.cafe_staff s JOIN public.telegram_users u ON u.telegram_id=s.telegram_id
          WHERE s.id=emp AND s.location_id=p_location AND s.is_active AND u.is_active)
   THEN RAISE EXCEPTION 'FINANCE_INPUT'; END IF;
   -- Serialize rate changes and wage creation for this employee assignment.
   PERFORM 1 FROM public.cafe_staff s WHERE s.id=emp FOR UPDATE;
   SELECT rate_vnd INTO wage_rate FROM umma_private.umma_employee_hourly_rates r0
     WHERE r0.employee_assignment_id=emp AND r0.effective_from<=d ORDER BY effective_from DESC LIMIT 1;
   IF p_action='rate' THEN RETURN jsonb_build_object('rate',wage_rate); END IF;
   IF p_action='rateSet' THEN
     amt:=(p_data->>'rate')::bigint;
     IF p_data->'confirmed' IS DISTINCT FROM 'true'::jsonb OR amt IS NULL OR amt<1 OR amt>10000000 THEN RAISE EXCEPTION 'FINANCE_INPUT'; END IF;
     SELECT rate_vnd INTO wage_rate FROM umma_private.umma_employee_hourly_rates WHERE employee_assignment_id=emp AND effective_from=d;
     IF FOUND THEN
       IF wage_rate<>amt THEN RAISE EXCEPTION 'FINANCE_CONFLICT'; END IF;
       RETURN jsonb_build_object('rate',wage_rate);
     END IF;
     IF EXISTS(SELECT 1 FROM public.operating_expenses e JOIN umma_private.umma_wage_details wd ON wd.expense_id=e.id WHERE wd.employee_assignment_id=emp AND e.expense_subcategory='daily_wage'
         AND e.expense_date>=d AND e.expense_date<coalesce((SELECT min(r0.effective_from) FROM umma_private.umma_employee_hourly_rates r0 WHERE r0.employee_assignment_id=emp AND r0.effective_from>d),'infinity'::date))
     THEN RAISE EXCEPTION 'FINANCE_CONFLICT'; END IF;
     INSERT INTO umma_private.umma_employee_hourly_rates(employee_assignment_id,effective_from,rate_vnd,created_by) VALUES(emp,d,amt,p_actor);
     RETURN jsonb_build_object('rate',amt);
   END IF;
   IF p_action IN ('fixedWageCreate','fixedWageCorrect') THEN
     req:=(p_data->>'requestId')::uuid; amt:=(p_data->>'amount')::bigint;
     IF req IS NULL OR amt IS NULL OR amt<1 OR amt>2147483647 OR wage_rate IS NOT NULL OR p_data->'confirmed' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'FINANCE_INPUT'; END IF;
     IF p_action='fixedWageCreate' THEN
       -- Replay remains valid after midnight, but a fresh record is today's actual earned amount only.
       SELECT * INTO r FROM public.operating_expenses WHERE expense_request_id=req;
       IF NOT FOUND THEN
         IF d<>today THEN RAISE EXCEPTION 'FINANCE_INPUT'; END IF;
         INSERT INTO public.operating_expenses(location_id,expense_date,category,description,amount_vnd,payment_status,paid_amount_vnd,created_by_telegram_id,expense_request_id,expense_subcategory)
         VALUES(p_location,d,'payroll','Фиксированная зарплата',amt,'unpaid',0,p_actor,req,'daily_wage')
         ON CONFLICT(expense_request_id) DO NOTHING RETURNING * INTO r;
         IF FOUND THEN
           INSERT INTO umma_private.umma_wage_details(expense_id,location_id,employee_assignment_id,expense_date,wage_type)
           VALUES(r.id,p_location,emp,d,'fixed');
         ELSE SELECT * INTO r FROM public.operating_expenses WHERE expense_request_id=req; END IF;
       END IF;
       SELECT * INTO w FROM umma_private.umma_wage_details WHERE expense_id=r.id;
       IF NOT FOUND OR w.wage_type<>'fixed' OR w.employee_assignment_id IS DISTINCT FROM emp OR r.location_id IS DISTINCT FROM p_location OR r.expense_date IS DISTINCT FROM d OR r.amount_vnd IS DISTINCT FROM amt THEN RAISE EXCEPTION 'FINANCE_CONFLICT'; END IF;
     ELSE
       reason:=trim(coalesce(p_data->>'reason',''));
       IF length(reason) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'FINANCE_INPUT'; END IF;
       SELECT * INTO r FROM public.operating_expenses WHERE id=(p_data->>'expenseId')::uuid AND location_id=p_location AND expense_date=d AND expense_subcategory='daily_wage' FOR UPDATE;
       IF NOT FOUND THEN RAISE EXCEPTION 'FINANCE_LOCATION'; END IF;
       SELECT * INTO w FROM umma_private.umma_wage_details WHERE expense_id=r.id AND employee_assignment_id=emp AND wage_type='fixed' FOR UPDATE;
       IF NOT FOUND THEN RAISE EXCEPTION 'FINANCE_LOCATION'; END IF;
       payload:=jsonb_build_object('wageType','fixed','amount',amt);
       SELECT * INTO old_correction FROM umma_private.umma_wage_corrections WHERE request_id=req;
       IF FOUND THEN
         IF old_correction.expense_id IS DISTINCT FROM r.id OR old_correction.next_data IS DISTINCT FROM payload OR old_correction.reason IS DISTINCT FROM reason THEN RAISE EXCEPTION 'FINANCE_CONFLICT'; END IF;
         RETURN jsonb_build_object('id',r.id,'amount',amt,'wageType','fixed');
       END IF;
       IF (p_data->>'revision')::timestamptz IS DISTINCT FROM coalesce(r.updated_at,r.created_at) THEN RAISE EXCEPTION 'FINANCE_CONFLICT'; END IF;
       IF coalesce(r.paid_amount_vnd,0)<>0 OR r.payment_status<>'unpaid' OR EXISTS(SELECT 1 FROM public.cafe_financial_entries WHERE source_type='operating_expense' AND source_id=r.id) THEN RAISE EXCEPTION 'FINANCE_RECONCILE'; END IF;
       INSERT INTO umma_private.umma_wage_corrections(request_id,expense_id,previous_data,next_data,reason,actor) VALUES(req,r.id,jsonb_build_object('wageType','fixed','amount',r.amount_vnd),payload,reason,p_actor);
       UPDATE public.operating_expenses SET amount_vnd=amt,updated_at=now() WHERE id=r.id;
     END IF;
     RETURN jsonb_build_object('id',r.id,'amount',amt,'wageType','fixed');
   END IF;
   req:=(p_data->>'requestId')::uuid;
   IF req IS NULL OR d>today OR wage_rate IS NULL OR coalesce(p_data->>'start','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      OR coalesce(p_data->>'end','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      OR p_data->'overnight' NOT IN ('true'::jsonb,'false'::jsonb) OR p_data->'overnight' IS NULL
   THEN RAISE EXCEPTION 'FINANCE_INPUT'; END IF;
   start_time:=(p_data->>'start')::time; end_time:=(p_data->>'end')::time;
   pause:=(p_data->>'breakMinutes')::integer; overnight:=(p_data->>'overnight')::boolean;
   IF pause IS NULL OR pause<0 OR start_time=end_time OR (end_time<start_time)<>overnight THEN RAISE EXCEPTION 'FINANCE_INPUT'; END IF;
   worked:=(extract(epoch FROM end_time-start_time)/60)::integer + CASE WHEN overnight THEN 1440 ELSE 0 END-pause;
   IF worked<=0 OR worked>=1440 OR (d+end_time+CASE WHEN overnight THEN interval '1 day' ELSE interval '0 day' END > now() AT TIME ZONE 'Asia/Ho_Chi_Minh') THEN RAISE EXCEPTION 'FINANCE_INPUT'; END IF;
   -- Whole-VND rounding, half up, calculated from integer minutes; never trust a client amount.
   amt:=(worked*wage_rate+30)/60;
   IF amt<1 OR amt>2147483647 THEN RAISE EXCEPTION 'FINANCE_INPUT'; END IF;
   IF p_action='wageCreate' THEN
     INSERT INTO public.operating_expenses(location_id,expense_date,category,description,amount_vnd,payment_status,paid_amount_vnd,created_by_telegram_id,expense_request_id,expense_subcategory)
     VALUES(p_location,d,'payroll','Почасовая зарплата',amt,'unpaid',0,p_actor,req,'daily_wage')
     ON CONFLICT(expense_request_id) DO NOTHING RETURNING * INTO r;
     IF FOUND THEN
       INSERT INTO umma_private.umma_wage_details(expense_id,location_id,employee_assignment_id,expense_date,wage_type,hourly_rate_vnd,shift_start,shift_end,break_minutes,work_minutes,shift_overnight)
       VALUES(r.id,p_location,emp,d,'hourly',wage_rate,start_time,end_time,pause,worked,overnight);
     ELSE
       SELECT * INTO r FROM public.operating_expenses WHERE expense_request_id=req;
     END IF;
     SELECT * INTO w FROM umma_private.umma_wage_details WHERE expense_id=r.id;
     IF NOT FOUND OR w.wage_type<>'hourly' OR r.location_id IS DISTINCT FROM p_location OR w.employee_assignment_id IS DISTINCT FROM emp OR r.expense_date IS DISTINCT FROM d OR w.hourly_rate_vnd IS DISTINCT FROM wage_rate
       OR w.shift_start IS DISTINCT FROM start_time OR w.shift_end IS DISTINCT FROM end_time OR w.break_minutes IS DISTINCT FROM pause OR w.shift_overnight IS DISTINCT FROM overnight THEN RAISE EXCEPTION 'FINANCE_CONFLICT'; END IF;
   ELSE
     reason:=trim(coalesce(p_data->>'reason',''));
     IF p_data->'confirmed' IS DISTINCT FROM 'true'::jsonb OR length(reason) NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'FINANCE_INPUT'; END IF;
     SELECT * INTO r FROM public.operating_expenses WHERE id=(p_data->>'expenseId')::uuid AND location_id=p_location AND expense_date=d AND expense_subcategory='daily_wage' FOR UPDATE;
     IF NOT FOUND THEN RAISE EXCEPTION 'FINANCE_LOCATION'; END IF;
     SELECT * INTO w FROM umma_private.umma_wage_details WHERE expense_id=r.id AND employee_assignment_id=emp AND wage_type='hourly' FOR UPDATE;
     IF NOT FOUND THEN RAISE EXCEPTION 'FINANCE_LOCATION'; END IF;
     IF w.hourly_rate_vnd IS DISTINCT FROM wage_rate THEN RAISE EXCEPTION 'FINANCE_CONFLICT'; END IF;
     payload:=jsonb_build_object('rate',wage_rate,'start',start_time,'end',end_time,'breakMinutes',pause,'overnight',overnight,'workMinutes',worked,'amount',amt);
     SELECT * INTO old_correction FROM umma_private.umma_wage_corrections WHERE request_id=req;
     IF FOUND THEN
       IF old_correction.expense_id IS DISTINCT FROM r.id OR old_correction.next_data IS DISTINCT FROM payload OR old_correction.reason IS DISTINCT FROM reason THEN RAISE EXCEPTION 'FINANCE_CONFLICT'; END IF;
       RETURN jsonb_build_object('id',r.id,'amount',amt,'workMinutes',worked,'rate',wage_rate);
     END IF;
     IF (p_data->>'revision')::timestamptz IS DISTINCT FROM coalesce(r.updated_at,r.created_at) THEN RAISE EXCEPTION 'FINANCE_CONFLICT'; END IF;
     IF coalesce(r.paid_amount_vnd,0)<>0 OR r.payment_status<>'unpaid' OR EXISTS(SELECT 1 FROM public.cafe_financial_entries WHERE source_type='operating_expense' AND source_id=r.id) THEN RAISE EXCEPTION 'FINANCE_RECONCILE'; END IF;
     INSERT INTO umma_private.umma_wage_corrections(request_id,expense_id,previous_data,next_data,reason,actor) VALUES(req,r.id,jsonb_build_object('rate',w.hourly_rate_vnd,'start',w.shift_start,'end',w.shift_end,'breakMinutes',w.break_minutes,'overnight',w.shift_overnight,'workMinutes',w.work_minutes,'amount',r.amount_vnd),payload,reason,p_actor);
     UPDATE umma_private.umma_wage_details SET shift_start=start_time,shift_end=end_time,break_minutes=pause,shift_overnight=overnight,work_minutes=worked WHERE expense_id=r.id;
     UPDATE public.operating_expenses SET amount_vnd=amt,updated_at=now() WHERE id=r.id;
   END IF;
   RETURN jsonb_build_object('id',r.id,'amount',amt,'workMinutes',worked,'rate',wage_rate);
 END IF;
 req:=(p_data->>'requestId')::uuid; amt:=(p_data->>'amount')::bigint;
 IF req IS NULL OR amt IS NULL OR amt<1 OR amt>2147483647 THEN RAISE EXCEPTION 'FINANCE_INPUT'; END IF;
 IF p_action='create' THEN
   d:=(p_data->>'date')::date; cat:=p_data->>'category'; subcat:=nullif(p_data->>'subcategory','');
   emp:=nullif(p_data->>'employeeId','')::uuid; descr:=trim(coalesce(p_data->>'description',''));
   ref:=nullif(trim(coalesce(p_data->>'reference','')),''); memo:=nullif(trim(coalesce(p_data->>'notes','')),'');
   IF d IS NULL OR d>today OR cat IS NULL OR cat NOT IN ('rent','utilities','payroll','delivery','maintenance','marketing','supplies','taxes','bank_fees','other')
     OR length(descr) NOT BETWEEN 1 AND 200 OR length(coalesce(ref,''))>200 OR length(coalesce(memo,''))>400
     OR (cat='utilities' AND coalesce(subcat,'') NOT IN ('electricity','water','other'))
     OR cat='payroll'
     OR (cat NOT IN ('payroll','utilities') AND subcat IS NOT NULL)
     OR (cat<>'payroll' AND emp IS NOT NULL)
     OR (emp IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.cafe_staff s JOIN public.telegram_users u ON u.telegram_id=s.telegram_id
         WHERE s.id=emp AND s.location_id=p_location AND s.is_active AND u.is_active))
   THEN RAISE EXCEPTION 'FINANCE_INPUT'; END IF;
   INSERT INTO public.operating_expenses(location_id,expense_date,category,description,amount_vnd,payment_status,paid_amount_vnd,receipt_reference,notes,created_by_telegram_id,expense_request_id,expense_subcategory)
   VALUES(p_location,d,cat,descr,amt,'unpaid',0,ref,memo,p_actor,req,subcat)
   ON CONFLICT(expense_request_id) DO NOTHING;
   SELECT * INTO r FROM public.operating_expenses WHERE expense_request_id=req;
   IF r.location_id IS DISTINCT FROM p_location OR r.expense_date IS DISTINCT FROM d OR r.category IS DISTINCT FROM cat
      OR r.description IS DISTINCT FROM descr OR r.amount_vnd IS DISTINCT FROM amt OR r.receipt_reference IS DISTINCT FROM ref
      OR r.notes IS DISTINCT FROM memo OR r.expense_subcategory IS DISTINCT FROM subcat
   THEN RAISE EXCEPTION 'FINANCE_CONFLICT'; END IF;
   RETURN jsonb_build_object('id',r.id);
 ELSIF p_action='pay' THEN
   method:=p_data->>'method'; ref:=trim(coalesce(p_data->>'reference',''));
   IF p_data->'actuallyPaid' IS DISTINCT FROM 'true'::jsonb OR method IS NULL OR method NOT IN ('cash','qr','bank_transfer','card','other') OR length(ref) NOT BETWEEN 1 AND 200
   THEN RAISE EXCEPTION 'FINANCE_INPUT'; END IF;
   SELECT * INTO r FROM public.operating_expenses WHERE id=(p_data->>'expenseId')::uuid AND location_id=p_location FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'FINANCE_LOCATION'; END IF;
   k:='expense-v1:'||req;
   SELECT * INTO prior FROM public.cafe_financial_entries WHERE idempotency_key=k;
   IF FOUND AND (prior.source_type IS DISTINCT FROM 'operating_expense' OR prior.source_id IS DISTINCT FROM r.id OR prior.location_id IS DISTINCT FROM p_location OR prior.amount_vnd IS DISTINCT FROM amt OR prior.payment_method IS DISTINCT FROM method OR prior.notes IS DISTINCT FROM ref)
   THEN RAISE EXCEPTION 'FINANCE_CONFLICT'; END IF;
   SELECT coalesce(sum(q.amount_vnd),0) INTO ledger FROM public.cafe_financial_entries q
   WHERE q.source_type='operating_expense' AND q.source_id=r.id AND q.transaction_type='expense' AND q.location_id=p_location;
   IF ledger<>coalesce(r.paid_amount_vnd,0) OR (r.payment_status='paid' AND ledger<>r.amount_vnd) THEN RAISE EXCEPTION 'FINANCE_RECONCILE'; END IF;
   IF prior.id IS NULL AND amt>r.amount_vnd-ledger THEN RAISE EXCEPTION 'FINANCE_CONFLICT'; END IF;
   PERFORM public.record_operating_expense_payment(r.id,p_actor,amt,method,k,ref);
   RETURN jsonb_build_object('id',r.id);
 ELSE RAISE EXCEPTION 'FINANCE_INPUT'; END IF;
EXCEPTION WHEN invalid_text_representation OR datetime_field_overflow OR invalid_datetime_format OR numeric_value_out_of_range THEN
 RAISE EXCEPTION 'FINANCE_INPUT';
END $$;
REVOKE ALL ON FUNCTION public.umma_finance_expenses(bigint,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.umma_finance_expenses(bigint,uuid,text,jsonb) TO service_role;
CREATE OR REPLACE FUNCTION public.record_operating_expense_payment(p_expense_id uuid, p_actor_telegram_id bigint, p_amount_vnd bigint, p_payment_method text, p_idempotency_key text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_expense public.operating_expenses%ROWTYPE;
  v_user public.telegram_users%ROWTYPE;
  v_entry public.cafe_financial_entries%ROWTYPE;
  v_new_paid bigint;
  v_status text;
BEGIN
  IF p_expense_id IS NULL OR p_actor_telegram_id IS NULL OR p_amount_vnd IS NULL OR p_amount_vnd <= 0
    OR p_payment_method NOT IN ('cash','qr','bank_transfer','card','other')
    OR nullif(trim(p_idempotency_key),'') IS NULL OR length(p_idempotency_key)>160 THEN
    RAISE EXCEPTION 'Invalid expense payment';
  END IF;
  SELECT * INTO v_user FROM public.telegram_users WHERE telegram_id=p_actor_telegram_id AND is_active=true;
  IF NOT FOUND THEN RAISE EXCEPTION 'Expense payment access denied'; END IF;
  SELECT * INTO v_expense FROM public.operating_expenses WHERE id=p_expense_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Expense not found'; END IF;
  IF NOT (v_user.role='super_admin' OR EXISTS (
    SELECT 1 FROM public.cafe_staff s WHERE s.telegram_id=p_actor_telegram_id
      AND s.location_id=v_expense.location_id AND s.staff_role='manager' AND s.is_active=true
  )) THEN RAISE EXCEPTION 'Expense payment access denied'; END IF;

  -- New records and payroll use only the owner-confirmed PWA payment flow.
  IF (v_expense.category='payroll' OR v_expense.expense_request_id IS NOT NULL)
     AND (v_user.role<>'super_admin' OR p_idempotency_key NOT LIKE 'expense-v1:%' OR nullif(trim(p_note),'') IS NULL) THEN
    RAISE EXCEPTION 'Expense payment access denied; use owner finance';
  END IF;

  SELECT * INTO v_entry FROM public.cafe_financial_entries WHERE idempotency_key=p_idempotency_key;
  IF FOUND THEN
    IF v_entry.source_type<>'operating_expense' OR v_entry.source_id<>v_expense.id OR v_entry.amount_vnd<>p_amount_vnd THEN
      RAISE EXCEPTION 'Idempotency key already used for another transaction';
    END IF;
    RETURN jsonb_build_object('ok',true,'duplicate',true,'expenseId',v_expense.id,'paidAmountVnd',v_expense.paid_amount_vnd,'paymentStatus',v_expense.payment_status);
  END IF;

  IF v_expense.paid_amount_vnd + p_amount_vnd > v_expense.amount_vnd THEN RAISE EXCEPTION 'Payment exceeds outstanding expense amount'; END IF;
  v_new_paid := v_expense.paid_amount_vnd + p_amount_vnd;
  v_status := CASE WHEN v_new_paid=v_expense.amount_vnd THEN 'paid' WHEN v_new_paid>0 THEN 'partially_paid' ELSE 'unpaid' END;

  INSERT INTO public.cafe_financial_entries(location_id,transaction_type,category,amount_vnd,payment_method,source_type,source_id,actor_telegram_id,idempotency_key,notes)
  VALUES(v_expense.location_id,'expense',v_expense.category,p_amount_vnd,p_payment_method,'operating_expense',v_expense.id,p_actor_telegram_id,p_idempotency_key,nullif(left(p_note,500),''));

  UPDATE public.operating_expenses SET paid_amount_vnd=v_new_paid,payment_status=v_status,
    payment_method=p_payment_method,updated_at=now() WHERE id=v_expense.id;
  RETURN jsonb_build_object('ok',true,'expenseId',v_expense.id,'paidAmountVnd',v_new_paid,'paymentStatus',v_status,'remainingVnd',v_expense.amount_vnd-v_new_paid);
END;
$function$;
REVOKE ALL ON FUNCTION public.record_operating_expense_payment(uuid,bigint,bigint,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_operating_expense_payment(uuid,bigint,bigint,text,text,text) TO service_role;
-- Legacy location managers may see non-payroll expense totals only.
CREATE OR REPLACE FUNCTION public.umma_legacy_nonpayroll_expense_totals(p_location_ids uuid[])
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('operatingExpensesVnd',coalesce(sum(e.amount_vnd),0),
 'paidExpensesVnd',coalesce(sum(e.paid_amount_vnd),0),'payrollRestricted',true)
 FROM public.operating_expenses e
 WHERE e.location_id=ANY(coalesce(p_location_ids,ARRAY[]::uuid[])) AND e.category<>'payroll';
$$;
REVOKE ALL ON FUNCTION public.umma_legacy_nonpayroll_expense_totals(uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.umma_legacy_nonpayroll_expense_totals(uuid[]) TO service_role;
COMMIT;
