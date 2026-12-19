CREATE OR REPLACE FUNCTION public.enqueue_cafe_order_notification()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE event_kind text; event_title text; courier_name text;
BEGIN
 IF TG_OP='INSERT' THEN event_kind:='created';event_title:=CASE WHEN NEW.source_module='cafe' AND NEW.created_via='customer' AND NEW.payment_status='pending' AND NEW.payment_method IN ('qr','bank_transfer') THEN 'Ожидаем подтверждение оплаты' ELSE 'Заказ оформлен' END;
 ELSIF NEW.courier_telegram_id IS DISTINCT FROM OLD.courier_telegram_id OR NEW.delivery_status IS DISTINCT FROM OLD.delivery_status THEN
  event_kind:='delivery';
  SELECT first_name INTO courier_name FROM public.telegram_users WHERE telegram_id=NEW.courier_telegram_id;
  event_title:=CASE NEW.delivery_status WHEN 'courier_assigned' THEN 'Курьер принял ваш заказ'||coalesce(': '||nullif(courier_name,''),'') WHEN 'picked_up' THEN 'Курьер забрал заказ и направляется к вам' WHEN 'delivered' THEN 'Заказ доставлен' ELSE 'Ожидаем курьера' END;
 ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
  event_kind:='status';event_title:=CASE NEW.status WHEN 'confirmed' THEN 'Кафе приняло заказ' WHEN 'preparing' THEN 'Заказ готовится' WHEN 'ready' THEN 'Заказ готов' WHEN 'completed' THEN 'Заказ закрыт. Спасибо, что выбрали UMMA!' WHEN 'cancelled' THEN 'Заказ отменён' ELSE 'Статус заказа обновлён' END;
 ELSIF NEW.payment_status IS DISTINCT FROM OLD.payment_status THEN
  event_kind:='payment';event_title:=CASE NEW.payment_status WHEN 'paid' THEN 'Оплата подтверждена' WHEN 'refunded' THEN 'Возврат оплаты зарегистрирован' ELSE 'Статус оплаты обновлён' END;
 ELSIF NEW.total_vnd IS DISTINCT FROM OLD.total_vnd AND OLD.total_vnd>0 THEN event_kind:='items';event_title:='Состав или сумма заказа изменились';
 ELSE RETURN NEW;
 END IF;
 INSERT INTO umma_private.cafe_notifications(order_id,recipient,workspace,kind,title,send_to_bot)
 SELECT NEW.id,recipient,CASE WHEN recipient=NEW.customer_telegram_id THEN 'customer' WHEN recipient=NEW.courier_telegram_id THEN 'courier' ELSE 'staff' END,event_kind,'UMMA Cafe · Заказ №'||NEW.order_number||E'\n'||event_title,coalesce(recipient=NEW.customer_telegram_id,false)
 FROM (
  SELECT NEW.customer_telegram_id recipient UNION SELECT NEW.courier_telegram_id
  UNION SELECT s.telegram_id FROM public.cafe_staff s WHERE s.location_id=NEW.location_id AND s.is_active AND s.staff_role<>'courier'
  UNION SELECT u.telegram_id FROM public.telegram_users u WHERE u.role='super_admin' AND u.is_active
 ) recipients WHERE recipient IS NOT NULL
 AND (recipient IS NOT DISTINCT FROM NEW.customer_telegram_id OR NOT (
   NEW.source_module='cafe' AND NEW.created_via='customer' AND NEW.payment_status='pending' AND NEW.payment_method IN ('qr','bank_transfer')
 ))
 AND EXISTS(SELECT 1 FROM public.telegram_users u WHERE u.telegram_id=recipient AND u.is_active);
 RETURN NEW;
END $function$
;
