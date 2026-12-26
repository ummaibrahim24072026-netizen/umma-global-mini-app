/* UMMA CAFE — KITCHEN ORDER BOARD */
(() => {
  "use strict";
  const PROOF_URL="https://zwzojugspldexyyljwpr.supabase.co/functions/v1/cafe-transfer-proof";
  const API = "https://zwzojugspldexyyljwpr.supabase.co/functions/v1/cafe-kitchen";
  const byId = id => document.getElementById(id);
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;" })[c]);
  const money = value => new Intl.NumberFormat("vi-VN", { style:"currency", currency:"VND", maximumFractionDigits:0 }).format(Number(value) || 0);
  const statusNames = { pending:"Ожидает подтверждения", confirmed:"Подтверждён", preparing:"Готовится", ready:"Готов", completed:"Выдан", cancelled:"Отменён" };
  const nextStep = { pending:{status:"preparing",label:"Принять и готовить"}, confirmed:{status:"preparing",label:"Начать готовить"}, preparing:{status:"ready",label:"Заказ готов"}, ready:{status:"completed",label:"Заказ выдан"} };
  let orders = [], couriers = [], locations = [], actorTelegramId = null, filter = "active", busy = false, staffRole = "", staffLocationIds = [], staffMenu = [], staffCart = new Map(), editingBillId = null;

  const statusActions = new Map();
  let ordersLoading = false, ordersRevision = 0, boardLocation;

  function syncStatusButtons() {
    document.querySelectorAll("[data-order-id][data-new-status]").forEach(button => {
      const label = statusActions.get(button.dataset.orderId);
      if (!label) {
        if (button.dataset.statusLabel !== undefined) {
          button.disabled = false;
          button.textContent = button.dataset.statusLabel;
          delete button.dataset.statusLabel;
          button.removeAttribute("aria-busy");
        }
        return;
      }
      if (button.dataset.statusLabel === undefined) button.dataset.statusLabel = button.textContent;
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      if (button.dataset.newStatus !== "cancelled") button.textContent = label;
    });
  }

  function isAllowed() {
    return ["super_admin", "admin", "employee"].includes(window.ummaRole);
  }
  function showMessage(text, visible = true) {
    const el = byId("cafeKitchenMessage");
    if (el) { el.textContent = text; el.hidden = !visible; delete el.dataset.courierEmpty; }
  }
  function showConnection(text = "") {
    const status = byId("webBoardConnection");
    if (status) {
      status.textContent = text;
      status.hidden = !text;
    }
  }
  window.addEventListener("offline", () => showConnection("Нет интернета. Показаны последние полученные заказы."));
  function formatDate(value) {
    try { return new Intl.DateTimeFormat("ru-RU", { day:"2-digit", month:"2-digit", hour:"2-digit", minute:"2-digit" }).format(new Date(value)); }
    catch { return ""; }
  }

  const rubleAmount=order=>order.rub_payment_kopecks==null?'':new Intl.NumberFormat('ru',{style:'currency',currency:'RUB'}).format(Number(order.rub_payment_kopecks)/100);
  const receivedPayment=order=>'Подтвердить получение оплаты по заказу №'+order.order_number+' на '+(rubleAmount(order)||money(order.total_vnd))+'?';
  function paymentProofButton(order) {
    return order.canAcceptPayments===true && ['qr','bank_transfer'].includes(order.payment_method)
      ? '<button type="button" class="kitchen-action" data-proof-order="'+esc(order.id)+'">Чеки оплаты</button>' : '';
  }
  function showPaymentProofs(proofs,orderNumber) {
    const dialog=document.createElement('dialog');dialog.className='cafe-payment-sheet';const heading=orderNumber==null?'Чеки оплаты':'Чек клиента · №'+orderNumber;dialog.setAttribute('aria-label',heading);
    const header=document.createElement('header'),title=document.createElement('h2'),close=document.createElement('button');title.textContent=heading;close.type='button';close.className='cafe-payment-close';close.textContent='×';close.setAttribute('aria-label','Закрыть чеки');close.onclick=()=>dialog.close();header.append(title,close);dialog.append(header);
    const notice=document.createElement('p');notice.className='cafe-payment-notice';notice.textContent='Проверьте фактическое поступление и сумму в банке. Затем подтвердите оплату в заказе.';dialog.append(notice);
    for(const proof of proofs){
      const text=document.createElement('p');text.textContent=({pending:'На проверке',confirmed:'Проверен',rejected:'Отклонён'}[proof.status]||'Чек')+' · '+formatDate(proof.createdAt);dialog.append(text);
      try{
        if(!proof.url)throw Error('Receipt file unavailable');
        const url=new URL(proof.url);
        if(url.origin!=='https://zwzojugspldexyyljwpr.supabase.co'||!url.pathname.startsWith('/storage/v1/object/sign/cafe-transfer-proofs/'))throw Error('Receipt file unavailable');
        if(proof.mimeType!=='application/pdf'){
          const image=document.createElement('img');image.src=url.href;image.alt='Чек перевода';image.referrerPolicy='no-referrer';image.style.cssText='display:block;max-width:100%;max-height:65dvh;object-fit:contain;border-radius:12px';image.onerror=()=>{image.hidden=true;};dialog.append(image);
        }
        const link=document.createElement('a');link.href=url.href;link.rel='noopener noreferrer';link.target='_blank';link.textContent=proof.mimeType==='application/pdf'?'Скачать чек PDF':'Открыть оригинал чека';dialog.append(link);
      }catch{
        const message=document.createElement('p');message.textContent='Вложение недоступно. Откройте чеки ещё раз.';dialog.append(message);
      }
    }
    dialog.addEventListener('click',event=>{if(event.target===dialog)dialog.close();});dialog.addEventListener('close',()=>dialog.remove());document.body.append(dialog);dialog.showModal();
  }
  const waitingBatch=o=>o.preorder_waiting===true&&!["completed","cancelled"].includes(o.status);
  const cashOnDelivery=o=>o.order_type==="delivery"&&o.payment_method==="cash"&&o.payment_timing==="on_delivery"&&o.requires_prepayment!==true;
  const awaitingCounterPayment=o=>(o.requires_prepayment===true||(o.created_via==="customer"&&!cashOnDelivery(o)))&&o.payment_status!=="paid"&&!["completed","cancelled"].includes(o.status);
  const awaitingWebPayment=o=>awaitingCounterPayment(o)&&o.created_via==="customer"&&o.chat_available===false;
  const isKitchenQueue=()=>document.body.dataset.workspace==="kitchen";
  const isNewOrder=o=>["pending","confirmed"].includes(o.status)&&!awaitingCounterPayment(o);
  const kitchenStatuses={pending:"Новый",confirmed:"Новый",preparing:"Готовится"};
  const kitchenEmptyMessage="На кухне пока нет заказов.";
  const hiddenFromPreparation=o=>{
    if(isKitchenQueue())return !Object.hasOwn(kitchenStatuses,o.status)||awaitingCounterPayment(o);
    return awaitingCounterPayment(o)&&(
      ((o.staffRole||staffRole)==="kitchen"&&o.canAcceptPayments!==true)||
      (document.body.dataset.workspace==="orders"&&awaitingWebPayment(o))
    );
  };
  const preparationAlerts=()=>orders.filter(o=>!hiddenFromPreparation(o)&&!(
    ["orders","pos","cashOrders"].includes(document.body.dataset.workspace)&&awaitingWebPayment(o)
  ));
  const counterPaymentButton=o=>o.canAcceptPayments===true&&awaitingCounterPayment(o)?'<button type="button" class="kitchen-action" data-order-id="'+esc(o.id)+'" data-payment-status="paid">'+(o.payment_method==="cash"?"Принять наличные · Оплачено":"Подтвердить поступление оплаты")+'</button>':"";
  function orderItemPhoto(item) {
    const photo = item.product && window.ummaCafeProductPhoto?.(item.product);
    return photo ? '<img class="work-order-item-photo" src="' + esc(photo) +
      '" width="44" height="44" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">' : "";
  }

  byId("cafeKitchenOrders")?.addEventListener("error", event => {
    if (event.target.matches(".work-order-item-photo")) event.target.hidden = true;
  }, true);

  function renderAppOrderBadge(activeOrders) {
    const badge = byId("counterOrderCount");
    if (!badge || courierWorkspace || !document.body.classList.contains("work-counter-alerts")) return;
    const locationId = byId("posLocation").value;
    const count = activeOrders.filter(order => order.location_id === locationId && order.created_via === "customer").length;
    badge.hidden = count === 0;
    badge.textContent = String(count);
  }

  function comboComposition(item) {
    if (!item.combo_components?.length) return "";
    const number = new Intl.NumberFormat("ru", {maximumFractionDigits: 3});
    const units = {g:"г", ml:"мл", pcs:"шт."};
    return '<br><small>' + item.combo_components.map(component => {
      const measure = component.amount != null
        ? number.format(component.amount * item.quantity) + " " + units[component.unit]
        : number.format(component.weightG * item.quantity) + " г";
      return esc(component.name_ru + " · " + measure +
        (component.pieceCount ? " (" + number.format(component.pieceCount * item.quantity) + " шт.)" : ""));
    }).join('<br>') + '</small>';
  }

  function renderPreparationCard(order, items, type, notice, action) {
    const batch = waitingBatch(order);
    const status = batch ? "Ждёт партию" : kitchenStatuses[order.status] || statusNames[order.status] || order.status;
    const table = order.order_type === "dine_in" && tableNumberForOrder(order) !== null;
    const lastReady = Date.parse(order.lastReadyAt);
    const outstanding = table && order.created_via === "staff" && order.payment_timing === "later" && Number.isFinite(lastReady)
      ? items.filter(item => !item.created_at || Date.parse(item.created_at) >= lastReady) : items;
    const itemHtml = outstanding.map(item => '<li><span class="work-order-item-name">' + orderItemPhoto(item) +
      '<span>' + esc(item.product_name_ru) + comboComposition(item) + '</span></span><strong class="kitchen-item-quantity">× ' +
      esc(item.quantity) + '</strong></li>').join("");
    const note = order.customer_note ? '<p class="kitchen-prep-note"><strong>Комментарий</strong> ' + esc(order.customer_note) + '</p>' : "";
    const schedule = order.special_request_scheduled_at
      ? '<p class="kitchen-prep-note">'+esc(window.ummaAssortmentCopy?.text('scheduled')||'')+' · '+esc(formatDate(order.special_request_scheduled_at))+'</p>' : '';
    const batchTime = batch ? '<p class="kitchen-prep-note">Предзаказ · партия к ' + esc(formatDate(order.preorder_expected_at)) + '</p>' : "";
    const actor = order.status === "preparing" && order.preparationActor
      ? '<p class="kitchen-prep-actor">Готовит ' + esc(order.preparationActor) + '</p>' : "";
    return '<article data-kitchen-order="' + esc(order.id) + '" class="kitchen-order-card status-' + esc(order.status) + '">' +
      notice + '<div class="kitchen-order-top"><div><span class="kitchen-order-number">Заказ №' + esc(order.order_number) +
      '</span><small>' + esc(formatDate(order.created_at)) + '</small></div><span class="kitchen-status" data-order-type="' +
      esc(order.order_type) + '">' + esc(table ? order.customer_name : type) + '</span></div><p class="kitchen-prep-status">' + esc(status) +
      '</p>' + schedule + batchTime + (outstanding.length < items.length ? '<p class="kitchen-prep-note">Дозаказ</p>' : '') +
      '<ul class="kitchen-order-items">' + itemHtml + '</ul>' + note + actor +
      (action ? '<div class="kitchen-order-actions">' + action + '</div>' : "") + '</article>';
  }

  function refreshOwnerOrderAges(root) {
    const now = Date.now();
    for (const age of root.querySelectorAll('[data-owner-order-created]')) {
      const elapsed = Math.floor((now - Date.parse(age.dataset.ownerOrderCreated)) / 60000);
      if (!(elapsed >= 0)) continue;
      const duration = elapsed < 60 ? elapsed + " мин" : Math.floor(elapsed / 60) + " ч " + (elapsed % 60) + " мин";
      age.textContent = elapsed === 0 ? "Только что" : duration + " с заказа";
    }
  }

  function render() {
    const root = byId("cafeKitchenOrders");
    if (!root) return;
    const contactIds = orders.filter(o => o.delivery_contact_available === true &&
      Number(o.courier_telegram_id) === Number(actorTelegramId) &&
      ["courier_assigned","picked_up"].includes(o.delivery_status) && !["completed","cancelled"].includes(o.status)).map(o => o.id);
    window.ummaDeliveryContact?.syncCourierOrders(contactIds);
    const kitchenQueue=isKitchenQueue();
    const finished = order => ["completed","cancelled"].includes(order.status) || (courierWorkspace && order.delivery_status==="delivered" && order.payment_status==="paid");
    let shown = filter === "active" ? orders.filter(o => !finished(o)) : filter === "closed" ? orders.filter(finished) : orders;
    shown=shown.filter(o=>!hiddenFromPreparation(o)&&(!boardLocation||o.location_id===boardLocation));
    renderAppOrderBadge(orders.filter(order=>!finished(order)));
    const cashBoard=document.body.dataset.workspace==="cashOrders";
    const ownerOrders=document.body.classList.contains("work-owner")&&document.body.dataset.workspace==="orders";
    if (filter === "payment") shown=shown.filter(cashBoard
      ? o=>o.canAcceptPayments===true&&o.payment_status==="pending"&&!finished(o)&&o.payment_timing!=="on_delivery"
      : awaitingCounterPayment);
    if (cashBoard) {
      const number = byId("webCashSearch")?.value.replace(/^\s*№?\s*/, "").trim();
      if (number) shown=shown.filter(o=>String(o.order_number).startsWith(number));
    }
    if (filter === "new") shown=shown.filter(o=>isNewOrder(o));
    if (filter === "preparing") shown=shown.filter(o=>o.status==="preparing"&&!awaitingCounterPayment(o));
    if (filter === "ready") shown=shown.filter(o=>o.status==="ready");
    if (filter === "delivery") shown=shown.filter(o=>!finished(o)&&o.order_type==="delivery"&&o.delivery_status==="picked_up");
    const webSummary=byId("webOrderSummary");
    if(webSummary){
      webSummary.hidden=kitchenQueue||courierWorkspace||cashBoard;
      const visible=orders.filter(o=>(!boardLocation||o.location_id===boardLocation)&&!finished(o)&&!hiddenFromPreparation(o));
      const totals={payment:visible.filter(awaitingCounterPayment).length,preparing:visible.filter(o=>o.status==="preparing"&&!awaitingCounterPayment(o)).length,ready:visible.filter(o=>o.status==="ready").length};
      webSummary.querySelectorAll('[data-work-total]').forEach(el=>el.textContent=String(totals[el.dataset.workTotal]||0));
    }
    if(kitchenQueue){
      const rank=order=>waitingBatch(order)?2:order.status==="preparing"?1:0;
      shown.sort((a,b)=>rank(a)-rank(b)||Date.parse(a.created_at)-Date.parse(b.created_at));
    }else{
      shown.sort((a,b)=>Number(awaitingCounterPayment(b))-Number(awaitingCounterPayment(a)));
    }
    const webCourier = courierWorkspace && !!byId("webOverview");
    if (!shown.length) {
      root.innerHTML = "";
      if (webCourier) {
        showMessage(filter==="closed"?"Завершённые доставки появятся здесь.":"Возьмите заказ во вкладке «Новые».", !root.hidden);
        const message=byId("cafeKitchenMessage");
        if(message)message.dataset.courierEmpty="true";
        return;
      }
      showMessage(kitchenQueue?kitchenEmptyMessage:(filter==="payment"?(byId("webCashSearch")?.value.trim()?"Заказ с таким номером не найден.":"Нет заказов, ожидающих оплаты."):filter==="active"?"Активных заказов пока нет.":"Заказов пока нет."));
      return;
    }
    if (webCourier && byId("cafeKitchenMessage")?.dataset.courierEmpty) showMessage("", false);
    if ([kitchenEmptyMessage, "Активных заказов пока нет.", "Заказов пока нет.", "Нет заказов, ожидающих оплаты.", "Заказ с таким номером не найден."].includes(byId("cafeKitchenMessage")?.textContent)) showMessage("", false);
    const html = shown.map(order => {
      const notice=window.ummaKitchenLive?.notice(order)||"";
      const items = Array.isArray(order.cafe_order_items) ? order.cafe_order_items : [];
      const next = nextStep[order.status];
      const orderStaffRole = order.staffRole || staffRole;
      const allowedForRole = orderStaffRole !== "courier" && ["manager", "cashier", "waiter", "kitchen"].includes(orderStaffRole);
      const grabActive = order.grab_delivery && order.grab_delivery.canUseManual !== true;
      const green = window.ummaGreenSm?.handles(order);
      const completionAllowed = order.payment_status === "paid" && (order.order_type !== "delivery" || (green || order.delivery_status === "delivered"));
      const webBoard = !!byId("webOverview");
      const counterRole = ["manager", "cashier", "waiter"].includes(orderStaffRole);
      const ownPreparation = order.status !== "preparing" || !order.accepted_by_telegram_id ||
        String(order.accepted_by_telegram_id) === String(actorTelegramId);
      const canIssue = webBoard && counterRole && !waitingBatch(order) && ownPreparation &&
        order.payment_status === "paid" && ["dine_in", "pickup"].includes(order.order_type) &&
        ["pending", "confirmed", "preparing"].includes(order.status);
      const quickIssue = canIssue ? '<button type="button" class="kitchen-action" data-order-id="' +
        esc(order.id) + '" data-new-status="completed">Выдать</button>' : "";
      const kitchenCompletion = !kitchenQueue && (!webBoard || orderStaffRole !== "kitchen");
      const action = next && !(green && next.status === "completed") && (!webBoard || (ownPreparation && (next.status !== "completed" || kitchenCompletion))) && !waitingBatch(order) && allowedForRole && !awaitingCounterPayment(order) && (next.status !== "completed" || completionAllowed) ? '<button type="button" class="kitchen-action" data-order-id="' + esc(order.id) + '" data-new-status="' + next.status + '">' + (green && next.status === 'completed' ? 'Подтвердить доставку' : webBoard ? ({preparing:kitchenQueue?'Принять':'Взять в работу',ready:'Готово',completed:'Выдать'}[next.status] || next.label) : next.label) + '</button>' : "";
      const canCancel = order.payment_status!=="paid" && !["completed","cancelled"].includes(order.status) &&
        ["manager", "cashier", "waiter", "kitchen"].includes(orderStaffRole);
      const cancel = canCancel ? '<button type="button" class="kitchen-cancel" data-order-id="' + esc(order.id) + '" data-new-status="cancelled">Отменить</button>' : "";
      const type = { pickup:"С собой", dine_in: webBoard ? "На месте" : "В кафе", delivery:"Доставка" }[order.order_type] || order.order_type;
      if(kitchenQueue) return renderPreparationCard(order, items, type, notice, action);
      const itemHtml = items.map(item => '<li><span class="work-order-item-name">' + orderItemPhoto(item) + '<span>' + esc(item.product_name_ru) + (item.ready_stock_state==='planned'?' · готовится к '+esc(new Intl.DateTimeFormat('ru',{timeZone:'Asia/Ho_Chi_Minh',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date(item.preorder_ready_at))):'') + ' × ' + Number(item.quantity) + '</span></span><strong>' + money(item.line_total_vnd) + '</strong></li>').join("");
      const paymentMethod = rubleAmount(order)?"Сбер · "+rubleAmount(order):{ cash:"Наличные", qr:"QR-платёж", bank_transfer:"Банковский перевод", card:"Карта" }[order.payment_method] || order.payment_method;
      const paymentStatus = order.payment_status === "paid" ? "Оплачено" : order.payment_status === "refunded" ? "Возвращено" : "Ожидает оплаты";
      const deliveryNames = { waiting_courier:"Ожидает курьера", courier_assigned:"Курьер назначен", picked_up:"У курьера", delivered:"Доставлено" };
      const deliveryNext = { waiting_courier:{status:"courier_assigned",label:"Назначить курьера"}, courier_assigned:{status:"picked_up",label:"Курьер забрал"}, picked_up:{status:"delivered",label:"Подтвердить доставку"} };
      const canManageDelivery = ["manager","cashier","waiter"].includes(orderStaffRole) ||
        (orderStaffRole === "courier" && ["courier_assigned","picked_up"].includes(order.delivery_status));
      let deliveryAction = !grabActive && !grabActive && !green && !waitingBatch(order) && order.order_type === "delivery" && canManageDelivery && deliveryNext[order.delivery_status] &&
        !(["manager","cashier","waiter"].includes(orderStaffRole) && order.delivery_status === "waiting_courier")
        && !(orderStaffRole === "courier" && Number(order.courier_telegram_id) !== Number(actorTelegramId))
        && (order.delivery_status !== "courier_assigned" || order.status === "ready")
        && !["completed","cancelled"].includes(order.status)
        ? '<button type="button" class="kitchen-action" data-order-id="' + esc(order.id) + '" data-delivery-status="' + deliveryNext[order.delivery_status].status + '">' + deliveryNext[order.delivery_status].label + '</button>' : "";
      const requiredKind=order.delivery_status==="courier_assigned"?"pickup":order.delivery_status==="picked_up"?"handover":null;
      const proofs=Array.isArray(order.deliveryProofs)?order.deliveryProofs:[];
      if(deliveryAction&&requiredKind&&!proofs.some(p=>p.kind===requiredKind&&Number(p.courier_telegram_id)===Number(order.courier_telegram_id))){
        deliveryAction=orderStaffRole==="courier"?'<button type="button" class="kitchen-action" data-order-id="'+esc(order.id)+'" data-delivery-photo="'+requiredKind+'">'+(requiredKind==="pickup"?(webCourier?'Забрать заказ · сделать фото':'Забрать · фото и GPS'):(webCourier?'Вручить заказ · сделать фото':'Товар передал · фото'))+'</button>':'<span>Ожидается фото от курьера</span>';
      }
      if(orderStaffRole==="courier"&&deliveryAction&&!deliveryAction.includes("data-delivery-photo")){deliveryAction=deliveryAction.replace("Курьер забрал","Забрать").replace("Подтвердить доставку","Вручить");}
      const evidenceActions=["manager","courier"].includes(orderStaffRole)&&proofs.length?'<details class="courier-evidence"><summary>Фото доставки</summary>'+proofs.map(p=>'<button type="button" class="kitchen-action" data-view-proof="'+esc(p.id)+'">Фото '+(p.kind==="pickup"?'получения':'вручения')+'</button>').join("")+'</details>':"";
      const availableCouriers = couriers.filter(c => String(c.location_id) === String(order.location_id));
      const pickup=locations.find(l=>String(l.id)===String(order.location_id));
      const grabAction = allowedForRole ? window.ummaGrabTracking?.staffCard(order.grab_delivery) || "" : "";
      const greenAction = !grabActive && green && allowedForRole && (!webBoard || counterRole) ? window.ummaGreenSm.card(order, pickup) : "";
      const goingToCafe=orderStaffRole==="courier"&&order.delivery_status==="courier_assigned";
      const routeAddress=goingToCafe?(pickup?.latitude!=null&&pickup?.longitude!=null?"Точка доставки: "+pickup.latitude+","+pickup.longitude:pickup?.address||pickup?.name||""):order.delivery_address;
      const routeAction = !green && orderStaffRole !== "courier" && order.order_type === "delivery" && routeAddress
        ? '<button type="button" class="kitchen-action" data-show-route="true" data-route-address="' + esc(routeAddress) + '" data-route-order-number="' + esc(order.order_number) + '">Маршрут к клиенту</button>' : "";
      const courierRoute = orderStaffRole === "courier" && Number(order.courier_telegram_id) === Number(actorTelegramId)
        && ["courier_assigned", "picked_up"].includes(order.delivery_status) && !["completed", "cancelled"].includes(order.status)
        && order.order_type === "delivery" && routeAddress
        ? '<button type="button" class="kitchen-action" data-show-route="true" data-route-address="' + esc(routeAddress) + '" data-route-order-number="' + esc(order.order_number) + '"' + (webCourier?' data-route-order-id="'+esc(order.id)+'" data-route-stage="'+esc(order.delivery_status)+'" data-route-tracking="'+(!goingToCafe)+'" data-route-label="'+esc(goingToCafe?pickup?.address||pickup?.name||"":routeAddress)+'"':'') + '>' + (goingToCafe?'Маршрут к кафе':'Маршрут к клиенту') + '</button>' : "";
      const courierAssignAction = (!webBoard || counterRole) && !grabActive && !green && !waitingBatch(order) && order.order_type === "delivery" && ["manager","cashier","waiter","kitchen"].includes(orderStaffRole) && ["waiting_courier"].includes(order.delivery_status) && !["completed","cancelled"].includes(order.status)
        ? '<div class="kitchen-courier-assignment"><select aria-label="Выбрать курьера" data-courier-select="' + esc(order.id) + '" class="kitchen-courier-select"><option value="">Выберите курьера</option>' + availableCouriers.map(c => '<option value="' + esc(c.telegram_id) + '"' + (Number(c.telegram_id)===Number(order.courier_telegram_id)?' selected':'') + '>' + esc(c.name) + '</option>').join("") + '</select><button type="button" class="kitchen-action" data-assign-courier="' + esc(order.id) + '"' + (availableCouriers.length?'':' disabled') + '>Предложить курьеру</button></div>' : "";
      const grabCod = cashOnDelivery(order) && order.dispatch_mode === "manual";
      const canManagePayment = !grabCod && order.canAcceptPayments === true && ["manager","cashier","waiter","kitchen","courier"].includes(orderStaffRole) && !["completed","cancelled"].includes(order.status)
        && (orderStaffRole !== "courier" || (Number(order.courier_telegram_id) === Number(actorTelegramId) && ["picked_up","delivered"].includes(order.delivery_status) && cashOnDelivery(order)));
      const paymentAction = canManagePayment && order.payment_status !== "paid"
        ? '<button type="button" class="kitchen-action" data-order-id="' + esc(order.id) + '" data-payment-status="paid">' + (orderStaffRole==="courier"?'Принять оплату · '+money(order.total_vnd):'Подтвердить оплату') + '</button>'
        : "";
      const refundAction=orderStaffRole==="manager"&&order.payment_status==="paid"?'<button type="button" class="kitchen-cancel" data-refund-order="'+esc(order.id)+'">Возврат и отмена</button>':"";
      const courierPayment = orderStaffRole === "courier" ? paymentAction : "";
      const contact = contactIds.includes(order.id)
        ? '<button type="button" class="kitchen-action courier-call" data-courier-contact="'+esc(order.id)+'">Связаться с клиентом</button>'
        : "";
      if (webCourier && orderStaffRole === "courier") {
        const closed=finished(order);
        const complete=order.delivery_status==="delivered";
        const waitingForPickup=!closed&&goingToCafe&&(order.status!=="ready"||waitingBatch(order));
        const pickupStage=waitingBatch(order)?"Ожидает готовности партии":
          order.status==="preparing"?"Заказ готовится":"Ожидает сборки";
        const stage=closed?(order.status==="cancelled"?"Отменён":"Доставлен")
          :complete?"Подтвердите оплату":goingToCafe?(waitingForPickup?pickupStage:"Готов к выдаче"):"Доставьте клиенту";
        const pickupHint=closed||!goingToCafe?"":
          waitingForPickup?"Когда кухня или стойка отметит заказ готовым, кнопка получения станет доступна.":
            "Сверьте состав заказа и сфотографируйте его при получении.";
        const primaryAction=waitingForPickup
          ? '<button type="button" class="kitchen-action courier-pickup-wait" disabled>Забрать заказ · сделать фото</button>'
          : deliveryAction||courierPayment;
        const address=goingToCafe?pickup?.address||pickup?.name||"Кафе UMMA":
          order.delivery_address?.replace(/\s*Точка доставки:\s*-?[\d.]+,\s*-?[\d.]+\s*$/i,"").trim()||"Точка клиента на карте";
        const collectCash=order.payment_status==="pending"&&cashOnDelivery(order);
        const takeCashFirst=collectCash&&!!courierPayment;
        const tracking=!closed&&order.delivery_status==="picked_up"
          ? '<div class="courier-live"><small role="status" data-tracking-status="'+esc(order.id)+'">Передача позиции клиенту</small><button type="button" class="kitchen-action" data-share-delivery="'+esc(order.id)+'">'+
            (window.ummaCourierTracking?.isSharing(order.id)?'Остановить передачу позиции':'Передавать позицию клиенту')+'</button></div>' : "";
        const payment=order.payment_status==="paid"?"Оплачено":order.payment_status==="refunded"?"Оплата возвращена"
          :collectCash?(complete?"Наличные за заказ: ":"Получить наличными: ")+money(order.total_vnd):"Оплата через кафе";
        const requestedCash=Number(order.requested_cash_vnd);
        const due=Number(order.total_vnd);
        const changeNote=collectCash&&!closed&&requestedCash>=due&&requestedCash>0
          ? requestedCash===due?"Без сдачи":"Подготовьте сдачу "+money(requestedCash-due)+" с "+money(requestedCash)
          : "";
        const progress=closed||complete?"":
          '<ol class="courier-work-progress" aria-label="Этапы доставки"><li '+
          (goingToCafe?'aria-current="step"':'class="is-done"')+'>Забрать в кафе</li><li'+
          (goingToCafe?'':' aria-current="step"')+'>Вручить клиенту</li></ol>';
        const list=items.length?'<details class="courier-order-content"><summary>Состав заказа</summary><ul class="kitchen-order-items">'+itemHtml+'</ul></details>':"";
        return '<article data-kitchen-order="'+esc(order.id)+'" data-payment-state="'+esc(order.payment_status)+'" class="kitchen-order-card courier-work-card">'+
          '<div class="courier-work-heading"><h2>Заказ №'+esc(order.order_number)+'</h2><span class="courier-ready '+(!waitingForPickup&&(order.status==="ready"||complete)?'is-ready':'')+'">'+esc(stage)+'</span></div>'+progress+
          '<div class="courier-work-destination"><small>'+ (goingToCafe?"Адрес кафе":"Адрес клиента")+'</small><strong>'+esc(address)+'</strong>'+
          (!goingToCafe&&order.customer_note?.replace(/(?:^|\n)Web ·[^\n]*$/,"").trim()?'<p>'+esc(order.customer_note.replace(/(?:^|\n)Web ·[^\n]*$/,"").trim())+'</p>':"")+'</div>'+
          '<p class="courier-work-payment" data-cash="'+collectCash+'">'+esc(payment)+(changeNote?'<br><strong>'+esc(changeNote)+'</strong>':'')+'</p>'+
          (pickupHint?'<p class="courier-pickup-hint">'+esc(pickupHint)+'</p>':'')+
          '<div class="kitchen-order-actions">'+(takeCashFirst?courierPayment:primaryAction)+courierRoute+contact+
          '<small class="courier-step-feedback" role="status" aria-live="polite" data-courier-step-status="'+esc(order.id)+'"></small></div>'+tracking+list+evidenceActions+'</article>';
      }
      const history=orderStaffRole==="manager"&&byId("webOverview")?'<button type="button" data-manager-history="'+esc(order.id)+'">История заказа</button>':"";
      const secondaryIssue = ownerOrders && action ? quickIssue : "";
      const secondary = cashBoard ? cancel + correctionButton(order) : secondaryIssue + history + correctionButton(order) + paymentProofButton(order) + cancel + (orderStaffRole === "courier" || awaitingCounterPayment(order) ? "" : paymentAction) + routeAction + courierAssignAction + refundAction + evidenceActions;
      const secondaryMenu = secondary ? '<details class="kitchen-secondary-actions"><summary>Другие действия</summary><div class="kitchen-order-actions">' + secondary + '</div></details>' : "";
      const courierHelp=orderStaffRole!=="courier"||["completed","cancelled"].includes(order.status)?"":'<section class="courier-task-guide"><ol aria-label="Этапы доставки">'+["Принять","Забрать","Доставить"].map((label,i)=>'<li '+(i===({courier_assigned:1,picked_up:2,delivered:3}[order.delivery_status]||0)?'aria-current="step"':'')+'>'+label+'</li>').join("")+'</ol><strong>'+esc(goingToCafe?"Забрать: "+(pickup?.name||"Кафе UMMA"):"Доставить: "+(order.delivery_address||"Уточните адрес у клиента"))+'</strong>'+(goingToCafe?'<p>'+esc(pickup?.address||"")+'</p><p>'+(order.status==="ready"?"Заказ готов. Сверьте блюда и сделайте фото при получении.":"Заказ ещё готовится. Дождитесь статуса «Готов».")+'</p>':'')+'<p class="courier-cash-guide">'+esc(order.payment_status==="paid"?"Оплачено · деньги за заказ получать не нужно":order.payment_timing==="on_delivery"?"Получить наличными: "+money(order.total_vnd):"Оплата через кафе · уточните оплату перед передачей")+'</p></section>';
      const courierStage=orderStaffRole!=="courier"?"":'<div class="courier-order-stage">'+esc({courier_assigned:"Забрать из кафе",picked_up:"Доставить клиенту",delivered:order.payment_status==="paid"?"Доставка завершена":"Получить оплату"}[order.delivery_status]||"Доставка")+'</div>';
      const details = [
        waitingBatch(order)?'<strong class="ready-plan-summary">Предзаказ · партия готовится к '+esc(new Intl.DateTimeFormat('ru',{timeZone:'Asia/Ho_Chi_Minh',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date(order.preorder_expected_at)))+' · Нячанг. Сначала примите партию в плане готовки.</strong>':'',
        order.customer_name ? '<span>👤 ' + esc(order.customer_name) + '</span>' : "",
        order.customer_phone ? '<span class="order-phone">☎ ' + esc(order.customer_phone) + '</span>' : "",
        byId("webPos") && ["staff","customer"].includes(order.created_via)
          ? '<span class="order-origin">' + (order.created_via==="staff" ? "У стойки" : "Из приложения") + '</span>' : "",
        '<span class="order-type">📦 ' + esc(window.ummaDeliveryProviders?.provider(order)?'Выдача курьеру '+window.ummaDeliveryProviders.providers[window.ummaDeliveryProviders.provider(order)].name:type) + '</span>',
        webBoard && orderStaffRole === "kitchen" ? '<span>' + esc({
          dine_in:"Подготовить к подаче",pickup:"Упаковать для самовывоза",delivery:"Упаковать и проверить комплектность"
        }[order.order_type] || "") + '</span>' : "",
        '<span class="order-payment">💳 ' + esc(paymentMethod) + ' · ' + esc(paymentStatus) + '</span>',
        order.order_type === "delivery" ? '<span class="order-delivery-state">🛵 ' + esc(green && order.delivery_status !== "delivered" ? "Green SM · доставка за счёт кафе" : deliveryNames[order.delivery_status] || "Ожидает курьера") + '</span>' : "",
        order.payment_timing ? '<span class="order-payment-timing">🕒 '+esc({now:"Оплата до передачи заказа",later:"Оплата после трапезы",on_delivery:"Наличные курьеру при получении"}[order.payment_timing]||order.payment_timing)+'</span>' : "",
        order.delivery_address ? '<span class="order-address">📍 ' + esc(order.delivery_address) + '</span>' : "",
        order.accepted_by_telegram_id ? '<span class="kitchen-order-actor">' +
          esc((order.preparation_station === "kitchen" ? "Кухня" : order.preparation_station === "counter" ? "Стойка" : "Ответственный") +
            ' · ' + (order.preparationActor || order.accepted_by_telegram_id)) + (order.accepted_at ? ' · ' + esc(formatDate(order.accepted_at)) : '') + '</span>' : "",
        order.customer_note ? '<span>💬 ' + esc(order.customer_note) + '</span>' : ""
      ].filter(Boolean).join("");
      const messageAction=order.created_via==="customer"&&webBoard&&counterRole&&!byId("counterMessagesTab")?.hidden?'<button type="button" class="kitchen-action" data-order-chat="'+esc(order.id)+'">Написать клиенту</button>':"";
      const primaryActions=cashBoard ? paymentProofButton(order)+(counterPaymentButton(order)||paymentAction)
        : counterPaymentButton(order) + (waitingBatch(order)?'<small>Сборка после приёма готовой партии. Оплата доступна заранее.</small>':awaitingCounterPayment(order)?'<small>Приготовление и сборка начнутся после оплаты.</small>':'') + grabAction + greenAction + action + (secondaryIssue ? "" : quickIssue) + (webBoard ? window.ummaGreenSm?.transfer(order,actorTelegramId)||"" : "");
      const orderAge = ownerOrders && !finished(order) ? ' data-owner-order-created="' + esc(order.created_at) + '"' : "";
      return '<article data-kitchen-order="' + esc(order.id) + '" data-payment-state="'+esc(order.payment_status)+'" class="kitchen-order-card status-' + esc(order.status) + '">' + notice + courierStage + courierHelp + '<div class="kitchen-order-top"><div><span class="kitchen-order-number">Заказ №' + esc(order.order_number) + '</span><small' + orderAge + '>' + esc(formatDate(order.created_at)) + '</small></div><span class="kitchen-status">' + esc(waitingBatch(order)?"Предзаказ · ждёт партию":awaitingCounterPayment(order)?"Ожидает оплаты у кассира":statusNames[order.status] || order.status) + '</span></div><div class="kitchen-order-details">' + details + '</div><ul class="kitchen-order-items">' + itemHtml + '</ul><div class="kitchen-order-total"><span>Итого</span><strong>' + money(order.total_vnd) + '</strong></div><div class="kitchen-order-actions">' + primaryActions + messageAction + contact + courierRoute + deliveryAction + courierPayment + '<small role="status" aria-live="polite" data-courier-step-status="' + esc(order.id) + '"></small>' + secondaryMenu + '</div></article>';
    }).join("");
    // Keep unchanged cards and their buttons mounted during background polling.
    const template = document.createElement("template");
    template.innerHTML = html;
    const existing = new Map([...root.children].map(card => [card.dataset.kitchenOrder, card]));
    let position = 0;
    for (const next of [...template.content.children]) {
      const previous = existing.get(next.dataset.kitchenOrder);
      existing.delete(next.dataset.kitchenOrder);
      const markup = next.outerHTML;
      const card = previous && previous._kitchenMarkup === markup ? previous : next;
      card._kitchenMarkup = markup;
      if (previous && card !== previous) previous.replaceWith(card);
      if (root.children[position] !== card) root.insertBefore(card, root.children[position] || null);
      position++;
    }
    for (const card of existing.values()) card.remove();
    if (ownerOrders) refreshOwnerOrderAges(root);
    syncStatusButtons();
  }

  async function api(payload) {
    const initData = (window.ummaStaffAuth?.credential()||window.Telegram?.WebApp?.initData);
    if (!initData) throw new Error("Откройте приложение через Telegram");
    if(["addItems","refundOrder"].includes(payload.action)){
      const response=await window.ummaCafeRequests.request(API,{...payload,initData});
      const result=await response.json();
      if(!response.ok||!result.ok)throw new Error(result.error||"Ошибка дозаказа");
      return result;
    }
    const response = await fetch(API, {
      method:"POST", headers:{"Content-Type":"application/json"},cache:"no-store",signal:window.AbortSignal?.timeout?.(12000),
      body:JSON.stringify({ ...payload, initData })
    });
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error(result.error || "Ошибка запроса");
    return result;
  }

  let courierWorkspace = false;
  let refreshQueued=false;
  let lastOrdersFingerprint = null;
  async function loadOrders(options = {}) {
    if (options?.afterMutation) { ordersRevision++; lastOrdersFingerprint = null; }
    if (busy || statusActions.size) {refreshQueued=true;return;}
    if (ordersLoading) { if(options?.afterMutation || !options?.silent) refreshQueued=true; return; }
    const revision = ordersRevision;
    const silent = options?.silent === true;
    ordersLoading = true;
    if (!silent) showMessage("Загружаем заказы…");
    try {
      const requestedWorkspace=courierWorkspace;
      const result = await api({ action:"list",workspace:requestedWorkspace?"courier":"staff" });
      if(requestedWorkspace!==courierWorkspace || revision!==ordersRevision || busy || statusActions.size){refreshQueued=true;return;}
      showConnection();
      if (!silent) showMessage("", false);
      staffLocationIds = Array.isArray(result.locationIds) ? result.locationIds : [];
      couriers = Array.isArray(result.couriers) ? result.couriers : [];
      locations = Array.isArray(result.locations) ? result.locations : [];
      window.ummaLocationPins = locations;
      actorTelegramId = result.actorTelegramId ?? null;
      const incomingOrders = Array.isArray(result.orders) ? result.orders : [];
      window.ummaCourierWorkflow?.renderOffers(result.courierOffers||[],result.staffRole,result.dispatchBoard);
      staffRole = result.staffRole || (window.ummaRole === "super_admin" ? "manager" : "");
      const fingerprint = JSON.stringify(incomingOrders);
      const changed = fingerprint !== lastOrdersFingerprint;
      orders = incomingOrders;
      if (changed) {
        lastOrdersFingerprint = fingerprint;
        window.ummaKitchenLive?.update(preparationAlerts(), courierWorkspace);
        render();
        renderOpenBills();
        renderStaffActiveOrders();
        renderStaffClosedOrders();
      } else if (document.body.classList.contains("work-owner") && document.body.dataset.workspace === "orders") {
        refreshOwnerOrderAges(byId("cafeKitchenOrders"));
      }
      window.ummaCourierTracking?.syncOrders(orders, courierWorkspace && !!byId("webOverview") ? actorTelegramId : null);
      window.UmmaCourierMap?.syncOrders?.(orders);
    } catch (error) {
      if (!silent) showMessage(error instanceof Error ? error.message : "Не удалось загрузить заказы");
      else if (!byId("webBoardConnection")) console.warn("Kitchen background refresh failed:", error);
      showConnection("Заказы пока не обновились. Повторим попытку автоматически.");

    } finally { ordersLoading = false;if(refreshQueued && !busy && !statusActions.size){refreshQueued=false;Promise.resolve().then(()=>loadOrders({silent:true}));} }
  }

  async function updateStatus(orderId, status, note) {
    if (statusActions.has(orderId)) return;
    if (busy) { showMessage("Сохраняем предыдущее действие. Дождитесь подтверждения."); return; }
    if (!isAllowed()) { if (typeof showToast === "function") showToast("Доступ запрещён"); return; }
    const current=orders.find(order=>String(order.id)===String(orderId));
    if (!current) return;
    statusActions.set(orderId, status === "preparing" ? "Принимаем…" : status === "ready" ? "Подтверждаем готовность…" : "Сохраняем…");
    ordersRevision++;
    syncStatusButtons();
    showMessage("", false);
    const applyStatus = next => {
      current.status = next;
      lastOrdersFingerprint = null;
      render(); renderStaffActiveOrders(); syncStatusButtons();
    };
    try {
      if(status==="preparing" && current?.status==="pending" && !byId("webOverview")){
        await api({ action:"updateStatus", orderId, status:"confirmed" });
        applyStatus("confirmed");
        try {
          await api({ action:"updateStatus", orderId, status:"preparing" });
        } catch (startError) {
          throw new Error("Заказ принят, но начало приготовления не подтверждено. Нажмите «Начать готовить» ещё раз. "+(startError instanceof Error?startError.message:""));
        }
      } else {
        await api({ action:"updateStatus", orderId, status, ...(note ? {note} : {}) });
      }
      applyStatus(status);
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "Не удалось обновить статус");
    } finally {
      statusActions.delete(orderId);
      // Apply confirmed server state immediately; reconciliation does not block buttons.
      render(); renderStaffActiveOrders(); syncStatusButtons();
      refreshQueued = false;
      void loadOrders({silent:true});
    }
  }
  async function refreshAfterUpdate() {
    ordersRevision++;
    const result = await api({ action:"list",workspace:courierWorkspace?"courier":"staff" });
    window.ummaCourierWorkflow?.renderOffers(result.courierOffers||[],result.staffRole,result.dispatchBoard);
    orders = Array.isArray(result.orders) ? result.orders : [];
    couriers = Array.isArray(result.couriers) ? result.couriers : [];
    locations = Array.isArray(result.locations) ? result.locations : [];
    window.ummaLocationPins = locations;
    actorTelegramId = result.actorTelegramId ?? null;
    window.ummaKitchenLive?.update(preparationAlerts(), courierWorkspace);
    render();
    window.ummaCourierTracking?.syncOrders(orders, courierWorkspace && !!byId("webOverview") ? actorTelegramId : null);
    window.UmmaCourierMap?.syncOrders?.(orders);
    renderOpenBills();
    renderStaffActiveOrders();
    renderStaffClosedOrders();
    updateTableAvailability();
  }

  function open(asCourier = false, initialFilter = "active", locationId) {
    const kitchenQueue=isKitchenQueue();
    const ownerOrders=document.body.classList.contains("work-owner")&&document.body.dataset.workspace==="orders";
    const cashBoard=!kitchenQueue&&!ownerOrders&&initialFilter==="payment";
    boardLocation=locationId;
    ordersRevision++;
    if(byId("webCashSearchLabel")){
      byId("webCashSearchLabel").hidden=!cashBoard;
      byId("webCashSearch").value="";
    }
    courierWorkspace=asCourier === true;lastOrdersFingerprint=null;filter=kitchenQueue?"active":initialFilter;
    byId("cafeKitchenPage")?.classList.toggle("courier-workspace",courierWorkspace);
    const desk=window.ummaCourierDesk;
    if(byId("cafeKitchenOrders"))byId("cafeKitchenOrders").hidden=false;
    const filters=document.querySelector(".cafe-kitchen-filters");if(filters)filters.hidden=kitchenQueue||cashBoard||(courierWorkspace&&!!desk);
    const tools=document.querySelector(".kitchen-board-tools");
    const toolsLabel=tools?.querySelector("summary");
    if(toolsLabel)toolsLabel.textContent=courierWorkspace?"Ещё":cashBoard?"Действия кассы":ownerOrders?"Действия":"Настройки кухни";
    if(byId("webOverview")&&tools){
      const tabletButton=byId("kitchenTabletToggle");
      const actions=tools.querySelector(".work-board-tools-actions");
      tools.hidden=kitchenQueue;
      if(kitchenQueue){
        tools.open=false;
        if(tabletButton)tools.after(tabletButton);
      }else if(tabletButton&&actions){
        actions.insertBefore(tabletButton,byId("cafeCashToggle"));
      }
    }
    const archiveFilter=document.querySelector('.cafe-kitchen-filters [data-kitchen-filter="closed"]:not(#courierClosedFilter)');
    if(archiveFilter)archiveFilter.textContent=ownerOrders?"Закрытые":"Завершённые";
    const closedFilter=byId("courierClosedFilter");if(closedFilter)closedFilter.hidden=!courierWorkspace;
    const allFilter=document.querySelector('[data-kitchen-filter="all"]');if(allFilter)allFilter.hidden=courierWorkspace;
    document.querySelectorAll('[data-kitchen-filter]').forEach(button=>{
      const name=button.dataset.kitchenFilter;
      button.classList.toggle("is-active",name===filter);
      button.setAttribute("aria-pressed",String(name===filter));
    });
    if(byId("courierOwnerSetup"))byId("courierOwnerSetup").hidden=!courierWorkspace||window.ummaRole!=="super_admin";
    if(byId("selfCourierControls"))byId("selfCourierControls").hidden=!courierWorkspace||window.ummaRole!=="super_admin";
    for(const id of ["cafeCashToggle","kitchenTabletToggle","cafeKitchenToOrders"])if(byId(id))byId(id).hidden=courierWorkspace||(cashBoard&&id!=="cafeCashToggle");
    if(byId("kitchenOrderAudio"))byId("kitchenOrderAudio").hidden=courierWorkspace||cashBoard;
    if(byId("webOverview")&&(kitchenQueue||!document.body.classList.contains("work-cash-access"))&&byId("cafeCashToggle"))byId("cafeCashToggle").hidden=true;
    if(byId("cafeCashPanel"))byId("cafeCashPanel").hidden=true;
    const cashToggle=byId("cafeCashToggle");
    if(cashToggle){cashToggle.setAttribute("aria-expanded","false");cashToggle.textContent="💰 Касса и смена";}
    const webCourier=courierWorkspace&&!!byId("webOverview");
    const hint=byId("workBoardHint");if(hint){hint.hidden=kitchenQueue||webCourier;hint.textContent=courierWorkspace?"Выйдите на линию → примите доставку → следуйте шагам заказа":cashBoard?"Выберите заказ и подтвердите фактическую оплату.":"Откройте заказ, проверьте блюда и отметьте следующий этап.";}
    const title=byId("cafeKitchenPage")?.querySelector("h1");if(title)title.textContent=webCourier?"Доставки":courierWorkspace?"Курьер · Мои доставки":cashBoard?"Заказы к оплате":ownerOrders?"Заказы":kitchenQueue?"Кухня":document.body.classList.contains("work-waiter")?"Заказы гостей":"Заказы кухни";
    if (!isAllowed()) { if (typeof showToast === "function") showToast("Доступ запрещён"); return; }
    const home = document.querySelector(".app > main");
    const admin = byId("adminPage"), users = byId("adminUsersPage"), cafe = byId("cafePage"), kitchen = byId("cafeKitchenPage"), waiter = byId("cafeWaiterPage"), staffAdmin = byId("cafeStaffAdminPage"), inventory = byId("cafeInventoryPage"), locations = byId("locationAdminPage");
    const nav = document.querySelector(".bottom-nav");
    if (home) home.style.display = "none";
    if (admin) admin.hidden = true;
    if (users) users.hidden = true;
    if (cafe) cafe.hidden = true;
    if (staffAdmin) staffAdmin.hidden = true;
    if (waiter) waiter.hidden = true;
    if (kitchen) kitchen.hidden = false;
    if (nav) nav.style.display = "none";
    orders=[];render();window.ummaCourierWorkflow?.renderOffers([],courierWorkspace?"courier":"manager");
    loadOrders();
    window.ummaKitchenLive?.start();
    if(courierWorkspace)loadSelfCourier();
    else if(!byId("webOverview"))loadCash();
    else if(!byId("cafeCashToggle")?.hidden){
      cashLocationId=boardLocation||"";
      ensureCashPanel();
    }
    window.scrollTo({ top:0, behavior:"smooth" });
  }

  async function loadSelfCourier() {
    if(window.ummaRole!=="super_admin")return;
    const status=byId("selfCourierStatus"),select=byId("selfCourierLocation");
    try {
      const [settings,list]=await Promise.all([api({action:"selfCourier"}),api({action:"list",workspace:"courier"})]);
      const previous=select.value;
      select.innerHTML=(list.locations||[]).filter(l=>l.location_type==="cafe"&&l.is_active).map(l=>'<option value="'+esc(l.id)+'">'+esc(l.name)+'</option>').join("");
      if([...select.options].some(o=>o.value===previous))select.value=previous;
      const update=()=>{const active=settings.availability.some(a=>a.location_id===select.value&&a.courier_available);status.textContent=active?"Вы доступны как курьер в этом кафе":"Вы пока недоступны как курьер в этом кафе";};
      select.onchange=update;update();
    }catch(error){status.textContent=error.message;}
  }
  async function setSelfCourier(enabled) {
    const buttons=[byId("selfCourierEnable"),byId("selfCourierDisable")];buttons.forEach(b=>b.disabled=true);
    try{await api({action:"selfCourier",locationId:byId("selfCourierLocation").value,enabled});await loadSelfCourier();await loadOrders();}
    catch(error){byId("selfCourierStatus").textContent=error.message;}
    finally{buttons.forEach(b=>b.disabled=false);}
  }
  byId("staffCourierEntryButton")?.addEventListener("click",()=>open(true));
  byId("selfCourierEnable")?.addEventListener("click",()=>setSelfCourier(true));
  byId("selfCourierDisable")?.addEventListener("click",()=>setSelfCourier(false));

  async function openWaiterPage() {
    courierWorkspace=false;window.ummaKitchenLive?.start();
    if (!isAllowed()) { if (typeof showToast === "function") showToast("Доступ запрещён"); return; }
    const home = document.querySelector(".app > main");
    const admin = byId("adminPage"), users = byId("adminUsersPage"), cafe = byId("cafePage"), kitchen = byId("cafeKitchenPage"), waiter = byId("cafeWaiterPage"), staffAdmin = byId("cafeStaffAdminPage");
    const nav = document.querySelector(".bottom-nav");
    if (home) home.style.display = "none";
    if (admin) admin.hidden = true;
    if (users) users.hidden = true;
    if (cafe) cafe.hidden = true;
    if (kitchen) kitchen.hidden = true;
    if (staffAdmin) staffAdmin.hidden = true;
    if (waiter) waiter.hidden = false;
    if (nav) nav.style.display = "none";
    showMessage("Загружаем приём заказов…");
    try {
      const result = await api({action:"list"});
      staffLocationIds = Array.isArray(result.locationIds) ? result.locationIds : [];
      staffRole = result.staffRole || "";
      const isSuperAdmin = window.ummaRole === "super_admin";
      if (!isSuperAdmin && staffRole === "courier") {
        if (waiter) waiter.hidden = true;
        open();
        return;
      }
      orders = Array.isArray(result.orders) ? result.orders : [];
      locations = Array.isArray(result.locations) ? result.locations : [];
      const locationLabel=byId("staffOrderLocationLabel"), locationSelect=byId("staffOrderLocation");
      if (locationLabel && locationSelect) {
        locationLabel.hidden = !isSuperAdmin;
        locationSelect.innerHTML = '<option value="">Выберите кафе</option>' + locations.filter(x=>["cafe","restaurant"].includes(x.location_type)).map(x=>'<option value="'+esc(x.id)+'">'+esc(x.name)+(x.city?' · '+esc(x.city):'')+'</option>').join("");
        if (isSuperAdmin && locations.some(x=>String(x.id)===String(staffLocationIds[0]))) locationSelect.value=staffLocationIds[0];
      }
      if (!staffMenu.length) await loadStaffMenu();
      renderOpenBills();
      renderStaffActiveOrders();
      showStaffWorkspace("order");
      showMessage("", false);
    } catch (e) {
      showMessage(e instanceof Error ? e.message : "Не удалось открыть рабочее место");
    }
    window.scrollTo({top:0,behavior:"smooth"});
  }
  // The kitchen never creates a second order form. All order actions live in one guest workspace.
  byId("cafeKitchenToOrders")?.addEventListener("click",()=>{
    openWaiterPage().then(()=>showStaffWorkspace("active"));
  });
  byId("adminKitchenButton")?.addEventListener("click", open);
  byId("staffEntryButton")?.addEventListener("click",()=>openWaiterPage().then(()=>showStaffWorkspace("order")));
  byId("staffKitchenEntryButton")?.addEventListener("click",open);
  byId("cafeWaiterBack")?.addEventListener("click", () => {
    const waiter=byId("cafeWaiterPage"), home=document.querySelector(".app > main"), nav=document.querySelector(".bottom-nav");
    if(waiter) waiter.hidden=true;
    if(home) home.style.display="";
    if(nav) nav.style.display="";
    if(typeof setActiveNav==="function") setActiveNav("home");
    window.scrollTo({top:0,behavior:"smooth"});
  });
  byId("cafeWaiterKitchen")?.addEventListener("click", open);
  byId("cafeWaiterRefresh")?.addEventListener("click", loadStaffMenu);
  byId("cafeKitchenBack")?.addEventListener("click", () => {
    if (byId("cafeKitchenPage")) byId("cafeKitchenPage").hidden = true;
    if (window.ummaRole === "super_admin" && typeof openAdminPanel === "function") {
      openAdminPanel();
      return;
    }
    const home = document.querySelector(".app > main");
    const nav = document.querySelector(".bottom-nav");
    if (home) home.style.display = "";
    if (nav) nav.style.display = "";
    if (typeof setActiveNav === "function") setActiveNav("home");
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
  byId("webCashSearch")?.addEventListener("input", render);
  byId("cafeKitchenRefresh")?.addEventListener("click", () => {
    loadOrders();
    if(!byId("cafeCashToggle")?.hidden && !byId("cafeCashPanel")?.hidden)loadCash();
  });
  document.querySelectorAll("[data-kitchen-filter]").forEach(button => button.addEventListener("click", () => {
    if(isKitchenQueue())return;
    filter = button.getAttribute("data-kitchen-filter") || "active";
    document.querySelectorAll("[data-kitchen-filter]").forEach(other => {
      other.classList.toggle("is-active", other === button);
      other.setAttribute("aria-pressed",String(other===button));
    });
    render();
  }));
  async function assignCourier(orderId) {
    if (busy || statusActions.size) { showMessage("Сохраняем изменение заказа. Дождитесь подтверждения."); return; }
    const select = Array.from(document.querySelectorAll("[data-courier-select]")).find(el => el.getAttribute("data-courier-select") === orderId);
    const courierTelegramId = Number(select?.value);
    if (!Number.isSafeInteger(courierTelegramId) || courierTelegramId <= 0) { showMessage("Сначала выберите курьера."); return; }
    if (!confirm("Назначить выбранного курьера на этот заказ?")) return;
    busy = true; showMessage("Назначаем курьера…");
    try { await api({action:"assignCourier",orderId,courierTelegramId}); await refreshAfterUpdate(); showMessage("Предложение отправлено курьеру. Назначение произойдёт после его подтверждения."); }
    catch(error) { showMessage(error instanceof Error ? error.message : "Не удалось назначить курьера"); }
    finally { busy = false; render(); }
  }
  byId("cafeKitchenOrders")?.addEventListener("click", event => {
    const target=event.target;
    if (!(target instanceof Element)) return;
    const button=target.closest("[data-assign-courier]");
    if (button) assignCourier(button.getAttribute("data-assign-courier"));
  });
  async function updateDelivery(orderId, deliveryStatus, button) {
    if (busy || statusActions.size) { showMessage("Сохраняем изменение заказа. Дождитесь подтверждения."); return; }
    busy = true;
    if(button){button.disabled=true;button.textContent="Сохраняем…";button.setAttribute("aria-busy","true");}
    showMessage("Обновляем доставку…");
    try {
      await api({ action:"updateDelivery", orderId, deliveryStatus });
      await refreshAfterUpdate();
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "Не удалось обновить доставку");
    } finally { busy = false; render(); }
  }
  function workDialog(title, content) {
    const dialog=document.createElement("dialog");
    dialog.className="work-order-dialog";
    dialog.setAttribute("aria-label",title);
    const heading=document.createElement("h2");
    heading.textContent=title;
    const close=document.createElement("button");
    close.type="button"; close.textContent="Закрыть"; close.onclick=()=>dialog.close();
    dialog.append(heading,content,close);
    dialog.addEventListener("close",()=>dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
    return dialog;
  }
  function correctableItems(order) {
    return (order.cafe_order_items || []).filter(item =>
      item.product_id && item.ready_stock_state === "sold" && !item.combo_components);
  }
  function correctionButton(order) {
    return order.canCorrectOrder && correctableItems(order).length
      ? '<button type="button" class="kitchen-action" data-correct-order="' + esc(order.id) + '">Заменить позицию</button>'
      : "";
  }
  function openOrderCorrection(order) {
    const items = correctableItems(order);
    const form = document.createElement("form");
    form.className = "cafe-order-form";
    form.innerHTML = '<label>Позиция в заказе<select name="line" required></select></label>'
      + '<label>Замена по той же цене<select name="replacement" required></select></label>'
      + '<label>Причина<textarea name="reason" required minlength="3" maxlength="500" rows="2"></textarea></label>'
      + '<button class="primary" type="submit" disabled>Сохранить замену</button><p role="status"></p>';
    const line = form.elements.line, replacement = form.elements.replacement, reason = form.elements.reason;
    const submit = form.querySelector('[type="submit"]'), status = form.querySelector('[role="status"]');
    for (const item of items) {
      line.add(new Option(item.product_name_ru + " × " + item.quantity + " · " + money(item.unit_price_vnd), item.id));
    }
    const dialog = workDialog("Корректировка заказа №" + order.order_number, form);
    const payload = item => ({action:"orderCorrection",orderId:order.id,lineId:item.id,expectedProductId:item.product_id});
    async function loadReplacements() {
      const item = items.find(entry => entry.id === line.value);
      line.disabled = replacement.disabled = submit.disabled = true;
      replacement.replaceChildren();
      status.textContent = "Загружаем позиции…";
      try {
        const result = await api(payload(item));
        for (const product of result.products) replacement.add(new Option(product.name, product.id));
        replacement.disabled = submit.disabled = !replacement.options.length;
        status.textContent = replacement.options.length ? "" : "Нет готовых позиций по этой цене.";
      } catch (error) {
        status.textContent = error.message;
      } finally {
        line.disabled = false;
      }
    }
    line.onchange = loadReplacements;
    form.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      const item = items.find(entry => entry.id === line.value);
      const replacementId = replacement.value;
      line.disabled = replacement.disabled = submit.disabled = true;
      status.textContent = "Сохраняем замену…";
      try {
        await api({...payload(item),replacementId,reason:reason.value.trim()});
        dialog.close();
        await refreshAfterUpdate();
      } catch (error) {
        status.textContent = error.message;
        line.disabled = replacement.disabled = submit.disabled = false;
      }
    };
    void loadReplacements();
  }
  document.addEventListener("click", event => {
    const button = event.target.closest?.("[data-correct-order]");
    if (!button) return;
    const order = orders.find(entry => entry.id === button.dataset.correctOrder);
    if (order?.canCorrectOrder) openOrderCorrection(order);
  });
  function openCancellation(orderId) {
    const order=orders.find(o=>o.id===orderId);
    if(!order)return;
    const form=document.createElement("form");
    form.innerHTML='<label>Причина отмены<textarea required maxlength="500" rows="3"></textarea></label><button class="primary" type="submit">Отменить заказ</button>';
    const dialog=workDialog("Отмена заказа №"+order.order_number,form);
    form.onsubmit=event=>{
      event.preventDefault();
      const input=form.querySelector("textarea"), note=input.value.trim();
      if(!note){input.focus();return;}
      dialog.close();
      void updateStatus(orderId,"cancelled",note);
    };
  }
  async function openManagerHistory(orderId) {
    const order=orders.find(o=>o.id===orderId);
    if(!order)return;
    const content=document.createElement("div");
    content.textContent="Загружаем историю…";
    workDialog("История заказа №"+order.order_number,content);
    try {
      const {events}=await api({action:"managerOrderHistory",orderId});
      const list=document.createElement("ol");
      for(const event of events){
        const item=document.createElement("li");
        item.textContent=formatDate(event.created_at)+" · "+(statusNames[event.to_status]||event.to_status)+(event.note?" · "+event.note:"");
        list.append(item);
      }
      if(events.length)content.replaceChildren(list);
      else content.textContent="Изменений статуса пока нет.";
    }catch(error){content.textContent=error.message;}
  }
  byId("cafeKitchenOrders")?.addEventListener("click",event=>{
    const button=event.target.closest?.("[data-manager-history]");
    if(button)void openManagerHistory(button.dataset.managerHistory);
  });
  function openCashPayment(order) {
    let modal=byId("cashPaymentModal");
    if(!modal){
      modal=document.createElement("div"); modal.id="cashPaymentModal"; modal.className="umma-cash-modal";
      modal.style.cssText="position:fixed;inset:0;z-index:10000;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;padding:16px";
      modal.innerHTML='<section style="width:min(100%,420px);background:var(--umma-brand-white);color:var(--umma-brand-ink);border-radius:18px;padding:20px"><h2 style="margin:0 0 8px">Приём наличных</h2><p id="cashPayDue" style="margin:0 0 14px"></p><label style="display:block;font-weight:600">Сколько денег дал клиент? (VND)<input id="cashPayTendered" type="number" min="0" step="1000" inputmode="numeric" placeholder="Например, 200000" style="display:block;width:100%;box-sizing:border-box;padding:14px;font-size:20px;border:1px solid var(--umma-brand-line);border-radius:10px;margin-top:6px"></label><div style="margin:14px 0;padding:14px;background:var(--umma-brand-pale);border-radius:12px"><small>Сдача клиенту</small><div id="cashPayChange" style="font-size:26px;font-weight:800">—</div><small id="cashPayHint"></small></div><div style="display:flex;gap:8px"><button id="cashPayCancel" type="button" style="flex:1;padding:12px;border:1px solid var(--umma-brand-line);border-radius:10px;background:var(--umma-brand-white)">Отмена</button><button id="cashPayConfirm" type="button" disabled style="flex:1;padding:12px;border:0;border-radius:10px;background:var(--umma-brand-strong);color:var(--umma-brand-white);font-weight:700">Деньги получены · Оплачено</button></div></section>';
      document.body.appendChild(modal);
    }
    const due=Number(order.total_vnd)||0, input=byId("cashPayTendered"), change=byId("cashPayChange"), hint=byId("cashPayHint"), confirm=byId("cashPayConfirm");
    byId("cashPayDue").textContent="Заказ №"+order.order_number+" · к оплате "+money(due);
    input.value=""; change.textContent="—"; hint.textContent="Введите сумму, которую фактически передал клиент."; confirm.disabled=true; modal.style.display="flex";
    const recalc=()=>{const val=input.value.trim()===""?NaN:Number(input.value), valid=Number.isSafeInteger(val)&&val>=due;change.textContent=Number.isSafeInteger(val)&&val>=0?money(Math.max(0,val-due)):"—";hint.textContent=!Number.isSafeInteger(val)||val<0?"Введите корректную сумму.":val<due?"Не хватает: "+money(due-val):"Передайте клиенту указанную сдачу.";confirm.disabled=!valid;};
    input.oninput=recalc; recalc(); input.focus();
    byId("cashPayCancel").onclick=()=>{modal.style.display="none";};
    confirm.onclick=async()=>{if(confirm.disabled)return;const tendered=Number(input.value);const changeAmount=tendered-due;confirm.disabled=true;modal.style.display="none";await updatePayment(order.id,"paid",tendered,changeAmount,"cash");};
  }
  function showRefund(order){
    const dialog=document.createElement("dialog");dialog.className="cafe-refund-dialog";
    dialog.innerHTML='<form class="cafe-order-form"><h3>Полный возврат · заказ №'+esc(order.order_number)+'</h3><p>Сумма: '+(rubleAmount(order)||money(order.total_vnd))+'. Эта операция записывает уже выполненный возврат и отменяет заказ. Деньги автоматически не переводятся. Для наличных откройте свою смену.</p><label>Причина<textarea name="reason" minlength="3" maxlength="500" required></textarea></label><label class="cafe-refund-confirm"><input type="checkbox" name="payout" required>Я фактически вернул гостю всю указанную сумму</label><div class="kitchen-order-actions"><button type="button" data-close-refund>Назад</button><button type="submit" class="kitchen-cancel">Записать возврат и отменить заказ</button></div><p role="status"></p></form>';
    document.body.append(dialog);dialog.showModal();
    dialog.querySelector('[data-close-refund]').onclick=()=>{dialog.close();dialog.remove();};
    dialog.querySelector('form').onsubmit=async event=>{event.preventDefault();const button=dialog.querySelector('[type="submit"]');if(button.disabled)return;button.disabled=true;
      try{await api({action:"refundOrder",orderId:order.id,reason:dialog.querySelector('[name="reason"]').value.trim(),payoutConfirmed:dialog.querySelector('[name="payout"]').checked});dialog.close();dialog.remove();await refreshAfterUpdate();}
      catch(error){dialog.querySelector('[role="status"]').textContent=error.message;button.disabled=false;}
    };
  }
  document.addEventListener('click',event=>{const button=event.target.closest('[data-refund-order]');if(!button)return;const order=orders.find(o=>String(o.id)===button.getAttribute('data-refund-order'));if(order)showRefund(order);});
  async function updatePayment(orderId, paymentStatus, tenderedAmountVnd=null, changeGivenVnd=null, paymentMethod="") {
    if (busy || statusActions.size) { showMessage("Сохраняем изменение заказа. Дождитесь подтверждения."); return; }
    busy = true;
    showMessage("Обновляем оплату…");
    try {
      const result=await api({ action:"updatePayment", orderId, paymentStatus, tenderedAmountVnd, changeGivenVnd, paymentMethod });
      applyCourierState(orderId,result.order||{paymentStatus});
      await refreshAfterUpdate();
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "Не удалось обновить оплату");
    } finally { busy = false; render(); renderOpenBills(); }
  }
  byId("cafeKitchenOrders")?.addEventListener("click", event => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const paymentButton = target.closest("[data-order-id][data-payment-status]");
    if (paymentButton) {
      const order=orders.find(o=>String(o.id)===paymentButton.getAttribute("data-order-id"));
      if(paymentButton.getAttribute("data-payment-status")==="paid" && order && order.payment_method==="cash"){openCashPayment(order);}
      else if(order&&((!byId("webOverview")&&!rubleAmount(order))||window.confirm(receivedPayment(order))))updatePayment(paymentButton.getAttribute("data-order-id"), paymentButton.getAttribute("data-payment-status"));
      return;
    }
    const deliveryButton = target.closest("[data-order-id][data-delivery-status]");
    if (deliveryButton) { updateDelivery(deliveryButton.getAttribute("data-order-id"), deliveryButton.getAttribute("data-delivery-status"), deliveryButton); return; }
    const button = target.closest("[data-order-id][data-new-status]");
    if (button) {
      const orderId=button.dataset.orderId, status=button.dataset.newStatus;
      if(status==="cancelled"&&byId("webOverview"))openCancellation(orderId);
      else updateStatus(orderId,status);
    }
  });

 
  // Cash collection and end-of-shift handover panel.
  let cashData = null;
  let cashLocationId = "";
  function ensureCashPanel() {
    const page = byId("cafeKitchenPage");
    if (!page || byId("cafeCashPanel")) return;
    const section = document.createElement("section");
    section.id = "cafeCashPanel";
    section.hidden = true;
    section.style.cssText = "margin:16px 0;padding:16px;border:1px solid var(--umma-brand-line);border-radius:16px;background:var(--umma-brand-white);color:var(--umma-brand-ink)";
    section.innerHTML = '<h2 style="margin:0 0 8px">Касса и сдача смены</h2><p style="margin:0 0 12px;color:var(--umma-brand-muted)">Оплата заказа и передача наличных учитываются отдельно.</p><label style="display:block;margin-bottom:12px">Кафе<select id="cashLocationSelect" style="display:block;width:100%;padding:12px;border:1px solid var(--umma-brand-line);border-radius:10px;margin-top:5px"></select></label><div id="cashSummary" style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;margin-bottom:14px"></div><div id="cashShiftControls"></div><form id="cashHandoverForm" style="display:grid;gap:10px;padding:12px;background:var(--umma-brand-canvas);border-radius:12px"><h3 style="margin:0">Передать наличные</h3><label>Получатель<select id="cashReceiver" required style="display:block;width:100%;padding:12px;border:1px solid var(--umma-brand-line);border-radius:10px;margin-top:5px"></select></label><label>Сумма (VND)<input id="cashAmount" type="number" min="1" step="1000" required placeholder="Например, 500000" style="display:block;width:100%;padding:12px;border:1px solid var(--umma-brand-line);border-radius:10px;margin-top:5px"></label><label>Комментарий (необязательно)<input id="cashNote" maxlength="500" placeholder="Например, сдача вечерней смены" style="display:block;width:100%;padding:12px;border:1px solid var(--umma-brand-line);border-radius:10px;margin-top:5px"></label><button type="submit" style="padding:12px;border:0;border-radius:10px;background:var(--umma-brand-strong);color:white;font-weight:700">Передать на подтверждение</button></form><p id="cashMessage" hidden style="padding:10px;background:var(--umma-brand-pale);border-radius:8px"></p><h3 style="margin:18px 0 8px">Передачи денег</h3><div id="cashHandovers"></div><h3 style="margin:18px 0 8px">Принятые оплаты за последние 24 часа</h3><div id="cashReceipts"></div>';
    const ordersRoot = byId("cafeKitchenOrders");
    if (ordersRoot) ordersRoot.insertAdjacentElement("afterend", section); else page.append(section);
    const cashToggle = byId("cafeCashToggle");
    cashToggle?.addEventListener("click", () => {
      section.hidden = !section.hidden;
      cashToggle.setAttribute("aria-expanded", String(!section.hidden));
      cashToggle.textContent = section.hidden ? "💰 Касса и смена" : "↑ Скрыть кассу и смену";
      if (!section.hidden) {
        if(byId("webOverview"))void loadCash();
        section.scrollIntoView({behavior:"smooth",block:"start"});
      }
    });
    byId("cashLocationSelect")?.addEventListener("change", () => { cashLocationId = byId("cashLocationSelect").value; loadCash(); });
    byId("cashHandoverForm")?.addEventListener("submit", createCashHandover);
    section.addEventListener("click", event => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const action = target.closest("[data-handover-action]");
      if (action) respondCashHandover(action.getAttribute("data-handover-id"), action.getAttribute("data-handover-action") === "accept");
    });
  }
  function cashMessage(message) { const el=byId("cashMessage"); if(el){el.textContent=message;el.hidden=!message;} }
  async function loadCash() {
    ensureCashPanel();
    const root=byId("cashHandovers"); if(!root) return;
    root.textContent="Загружаем кассовые данные…";
    try {
      const result=await api({action:"cashList",locationId:cashLocationId||undefined});
      cashData=result; cashLocationId=result.locationId||cashLocationId;
      const loc=byId("cashLocationSelect");
      if(loc){
        const options=(result.locations||[]).map(x=>'<option value="'+esc(x.id)+'" '+(x.id===cashLocationId?'selected':'')+'>'+esc(x.name)+'</option>').join("");
        loc.innerHTML=options; loc.value=cashLocationId; loc.hidden=(result.locations||[]).length<2;
      }
      const staff=result.staff||[];
      const roleNames={manager:"Администратор",cashier:"Кассир",waiter:"Официант",kitchen:"Кухня",courier:"Курьер"};
      const receivers=staff.filter(x=>Number(x.telegram_id)!==Number(result.actorTelegramId)&&["manager","cashier"].includes(x.staff_role));
      const select=byId("cashReceiver");
      if(select) select.innerHTML='<option value="">Выберите получателя</option>'+receivers.map(x=>'<option value="'+esc(x.telegram_id)+'">'+esc(roleNames[x.staff_role]||x.staff_role)+' · ID '+esc(x.telegram_id)+'</option>').join("");
      const shifts=result.shifts||[];
      const myShift=shifts.find(x=>Number(x.staff_telegram_id)===Number(result.actorTelegramId));
      const shiftRoot=byId("cashShiftControls");
      if(shiftRoot){
        if(myShift){
          shiftRoot.innerHTML='<div style="padding:12px;border:1px solid var(--umma-brand-line);border-radius:12px;background:var(--umma-brand-pale);margin-bottom:14px"><strong>Смена открыта</strong><div style="margin:6px 0">Начальная касса: '+money(myShift.opening_cash_vnd)+'</div><small>Открыта: '+esc(formatDate(myShift.opened_at))+'</small><form id="cashCloseShiftForm" style="display:grid;gap:8px;margin-top:10px"><label>Фактическая сумма в кассе (VND)<input id="cashCountedAmount" type="number" min="0" step="1000" required style="display:block;width:100%;padding:10px;border:1px solid var(--umma-brand-line);border-radius:8px;margin-top:4px"></label><label>Комментарий к расхождению<input id="cashCloseNote" maxlength="1000" placeholder="Необязательно" style="display:block;width:100%;padding:10px;border:1px solid var(--umma-brand-line);border-radius:8px;margin-top:4px"></label><button type="submit" style="padding:12px;border:0;border-radius:10px;background:#a94736;color:white;font-weight:700">Закрыть смену и сверить кассу</button></form></div>';
          byId("cashCloseShiftForm")?.addEventListener("submit",closeCashShift);
        }else{
          shiftRoot.innerHTML='<form id="cashOpenShiftForm" style="display:grid;gap:8px;padding:12px;background:var(--umma-brand-pale);border:1px solid var(--umma-brand-line);border-radius:12px;margin-bottom:14px"><h3 style="margin:0">Открытие смены</h3><label>Наличные в кассе на начало (VND)<input id="cashOpeningAmount" type="number" min="0" step="1000" value="0" required style="display:block;width:100%;padding:10px;border:1px solid var(--umma-brand-line);border-radius:8px;margin-top:4px"></label><button type="submit" style="padding:12px;border:0;border-radius:10px;background:var(--umma-brand-strong);color:white;font-weight:700">Открыть смену</button></form>';
          byId("cashOpenShiftForm")?.addEventListener("submit",openCashShift);
        }
      }
      const allReceipts=(result.receipts||[]);
      const ledgerReceipts=allReceipts;
      const total=result.cashSummary?.total24hVnd;
      const cashTotal=result.cashSummary?.cash24hVnd;
      const pendingCount=result.cashSummary?.pendingHandovers;
      const summary=byId("cashSummary");
      if(summary) summary.innerHTML=[
        ["Оплаты минус возвраты за 24 ч.",total==null?"Недоступно":money(total)],["Наличные за 24 ч.",cashTotal==null?"Недоступно":money(cashTotal)],["Ожидают подтверждения",pendingCount==null?"Недоступно":String(pendingCount)],["Возвраты за 24 ч.",money(result.cashSummary?.refund24hVnd||0)],["Кафе",esc(result.cafeName||"")]
      ].map(x=>'<div style="padding:10px;background:var(--umma-brand-canvas);border-radius:10px"><small style="display:block;color:var(--umma-brand-muted)">'+x[0]+'</small><strong>'+x[1]+'</strong></div>').join("");
      const refundRoot=byId("cashRefunds");if(refundRoot)refundRoot.innerHTML=(result.refunds||[]).map(f=>'<p><strong>Возврат '+money(f.amount_vnd)+'</strong> · '+esc(formatDate(f.refunded_at))+'<br>'+esc(f.reason)+'</p>').join("")||"<p>Возвратов пока нет.</p>";
      const handovers=result.handovers||[];
      root.innerHTML=handovers.length?handovers.map(h=>{
        const outgoing=Number(h.from_telegram_id)===Number(result.actorTelegramId);
        const incoming=Number(h.to_telegram_id)===Number(result.actorTelegramId);
        const status={pending:"Ожидает подтверждения",accepted:"Принято",rejected:"Отклонено",cancelled:"Отменено"}[h.handover_status]||h.handover_status;
        const controls=h.handover_status==="pending"&&incoming?'<div style="display:flex;gap:8px;margin-top:8px"><button type="button" data-handover-id="'+esc(h.id)+'" data-handover-action="accept" style="padding:9px;border:0;border-radius:8px;background:var(--umma-brand-strong);color:var(--umma-brand-white)">Подтвердить приём</button><button type="button" data-handover-id="'+esc(h.id)+'" data-handover-action="reject" style="padding:9px;border:0;border-radius:8px">Отклонить</button></div>':"";
        return '<article style="padding:12px;border:1px solid var(--umma-brand-line);border-radius:10px;margin-bottom:8px"><strong>'+money(h.amount_vnd)+'</strong><div style="font-size:13px;margin-top:4px">'+(outgoing?'Вы передаёте получателю':'Отправитель → получатель')+' · '+esc(formatDate(h.created_at))+'</div><small>'+esc(status)+(h.note?' · '+esc(h.note):"")+'</small>'+controls+'</article>';
      }).join(""):"<p>Передач денег пока нет.</p>";
      const receiptsRoot=byId("cashReceipts");
      if(receiptsRoot) receiptsRoot.innerHTML=ledgerReceipts.length?'<p style="font-size:12px;color:var(--umma-brand-muted)">Последние подтверждённые оплаты (до 100 записей). Сводка выше учитывает последние 24 часа.</p>'+ledgerReceipts.slice(0,100).map(x=>'<div style="display:flex;justify-content:space-between;gap:8px;padding:10px 0;border-bottom:1px solid var(--umma-brand-line)"><span><strong>'+(x.order_number?'Заказ №'+esc(x.order_number):'Оплата заказа')+'</strong> · '+esc(({cash:'Наличные',qr:'QR-платёж',bank_transfer:'Банковский перевод',card:'Карта'}[x.payment_method]||x.payment_method))+'<small style="display:block;color:var(--umma-brand-muted)">'+esc(formatDate(x.collected_at))+' · Принял: '+esc(x.collector||('Сотрудник ID '+x.collected_by_telegram_id))+'</small>'+(x.receipt_status!=="confirmed"?'<small style="display:block;color:#9b3028">Статус: '+esc(x.receipt_status)+'</small>':'')+(x.payment_method==="cash"&&x.tendered_amount_vnd!=null?'<small style="display:block;color:var(--umma-brand-muted)">Получено: '+money(x.tendered_amount_vnd)+' · Сдача: '+money(x.change_given_vnd||0)+'</small>':'')+'</span><strong>'+money(x.amount_vnd)+'</strong></div>').join(""):"<p>Подтверждённых оплат пока нет.</p>";
    } catch(e) { root.textContent=e instanceof Error?e.message:"Не удалось загрузить кассовые данные"; }
  }
  async function openCashShift(event) {
    event.preventDefault();
    const amount=Number(byId("cashOpeningAmount")?.value);
    if(!Number.isSafeInteger(amount)||amount<0){cashMessage("Укажите корректную начальную сумму.");return;}
    try { await api({action:"openShift",locationId:cashLocationId,openingCashVnd:amount}); cashMessage("Смена открыта."); await loadCash(); }
    catch(e){cashMessage(e instanceof Error?e.message:"Не удалось открыть смену");}
  }
  async function closeCashShift(event) {
    event.preventDefault();
    const amount=Number(byId("cashCountedAmount")?.value);
    const shift=(cashData?.shifts||[]).find(x=>Number(x.staff_telegram_id)===Number(cashData?.actorTelegramId));
    if(!shift||!Number.isSafeInteger(amount)||amount<0){cashMessage("Укажите фактическую сумму в кассе.");return;}
    try {
      const result=await api({action:"closeShift",shiftId:shift.id,countedCashVnd:amount,note:byId("cashCloseNote")?.value||""});
      const closed=result.shift||{};
      cashMessage("Смена закрыта. Расчётная касса: "+money(closed.expected_cash_vnd)+"; фактически: "+money(closed.counted_cash_vnd)+"; расхождение: "+money(closed.variance_vnd)+".");
      await loadCash();
    } catch(e){cashMessage(e instanceof Error?e.message:"Не удалось закрыть смену");}
  }

  async function createCashHandover(event) {
    event.preventDefault();
    const receiver=byId("cashReceiver")?.value, amount=Number(byId("cashAmount")?.value);
    if(!receiver||!Number.isSafeInteger(amount)||amount<=0){cashMessage("Выберите получателя и укажите корректную сумму.");return;}
    try {
      await api({action:"createHandover",locationId:cashLocationId,toTelegramId:Number(receiver),amountVnd:amount,note:byId("cashNote")?.value.trim()||""});
      byId("cashAmount").value=""; byId("cashNote").value=""; cashMessage("Передача создана. Получатель должен подтвердить фактический приём."); await loadCash();
    } catch(e) { cashMessage(e instanceof Error?e.message:"Не удалось создать передачу"); }
  }
  async function respondCashHandover(id,accept) {
    try { await api({action:"respondHandover",handoverId:id,accept}); cashMessage(accept?"Приём денег подтверждён.":"Передача отклонена."); await loadCash(); }
    catch(e) { cashMessage(e instanceof Error?e.message:"Не удалось обработать передачу"); }
  }

  const STAFF_MENU_URL = "https://zwzojugspldexyyljwpr.supabase.co/functions/v1/cafe-menu";
  const STAFF_ORDER_URL = "https://zwzojugspldexyyljwpr.supabase.co/functions/v1/create-cafe-order";
  const staffMoney = value => new Intl.NumberFormat("vi-VN", {style:"currency",currency:"VND",maximumFractionDigits:0}).format(Number(value)||0);
  const staffName = p => p.name_ru || p.name_en || p.name_vi || "Блюдо";
  function renderStaffCart() {
    const root=byId("staffOrderCart"), total=byId("staffOrderTotal"), submit=byId("staffOrderSubmit");
    if(!root||!total) return;
    const items=[...staffCart.values()];
    root.innerHTML=items.length ? items.map(x=>'<div class="cafe-cart-row"><div><strong>'+esc(staffName(x.product))+'</strong><small>'+staffMoney(x.product.price_vnd)+' × '+x.quantity+'</small></div><div class="cafe-cart-controls"><button type="button" data-staff-change="-1" data-product-id="'+esc(x.product.id)+'">−</button><strong>'+x.quantity+'</strong><button type="button" data-staff-change="1" data-product-id="'+esc(x.product.id)+'">+</button></div></div>').join("") : '<p class="cafe-empty-cart">Добавьте блюда из меню.</p>';
    total.textContent=staffMoney(items.reduce((sum,x)=>sum+Number(x.product.price_vnd)*x.quantity,0));
    updateStaffMenuSelection();
    refreshStaffCashFields();
    const summary=byId("staffOrderSummary");
    if(summary)summary.hidden=!items.length;
    if(submit) submit.disabled=!items.length || busy;
  }
  function updateStaffMenuSelection() {
    const root=byId("staffOrderMenu"); if(!root) return;
    root.querySelectorAll("[data-staff-product]").forEach(card=>{
      const id=card.getAttribute("data-staff-product"), item=staffCart.get(id);
      const qty=card.querySelector("[data-staff-quantity]");
      const minus=card.querySelector("[data-staff-minus]");
      const button=card.querySelector("[data-staff-add]");
      card.classList.toggle("staff-product-selected",!!item);
      if(qty){qty.textContent=item?String(item.quantity):"";qty.hidden=!item;}
      if(minus){minus.hidden=!item;minus.setAttribute("aria-label","Уменьшить количество "+(card.querySelector("h3")?.textContent||"товара"));}
      if(button){button.setAttribute("aria-label",item?"Добавить ещё "+staffName(item.product):"Добавить "+(card.querySelector("h3")?.textContent||"товар"));button.textContent="+";}
    });
  }
  async function loadStaffMenu() {
    const root=byId("staffOrderMenu"); if(!root) return;
    root.innerHTML='<div class="cafe-message">Загружаем меню…</div>';
    try {
      const response=await fetch(STAFF_MENU_URL), result=await response.json();
      if(!response.ok||!result.ok) throw new Error(result.error||"Не удалось загрузить меню");
      staffMenu=Array.isArray(result.products)?result.products:[];
      root.innerHTML=staffMenu.map(p=>'<article class="cafe-product" data-staff-product="'+esc(p.id)+'"><h3>'+esc(staffName(p))+'</h3><div class="cafe-product-bottom"><span class="cafe-product-price">'+staffMoney(p.price_vnd)+'</span><div class="staff-product-qty-controls"><button type="button" class="staff-product-minus" data-staff-minus data-staff-change="-1" data-product-id="'+esc(p.id)+'" aria-label="Уменьшить количество" hidden>−</button><span class="staff-product-quantity" data-staff-quantity hidden></span><button type="button" class="cafe-add staff-product-plus" data-staff-add="'+esc(p.id)+'" aria-label="Добавить '+esc(staffName(p))+'">+</button></div></div></article>').join("");
      updateStaffMenuSelection();
    } catch(e) { root.textContent=e instanceof Error?e.message:"Ошибка загрузки меню"; }
  }
  byId("staffOrderToggle")?.addEventListener("click", async()=>{
    const wrap=byId("staffOrderFormWrap"); if(!wrap) return;
    wrap.hidden=!wrap.hidden;
    if(!wrap.hidden){clearPreviousOrderFeedback();if(!staffMenu.length)await loadStaffMenu();}
  });
  function showStaffWorkspace(view) {
    const form=byId("staffOrderFormWrap"), active=byId("staffActiveOrdersWrap"), closed=byId("staffClosedOrdersWrap");
    const tabs=[["waiterOrderToggle","order"],["staffActiveOrdersToggle","active"],["staffClosedOrdersToggle","closed"]];
    if(form)form.hidden=view!=="order";
    if(active)active.hidden=view!=="active";
    if(closed)closed.hidden=view!=="closed";
    tabs.forEach(([id,name])=>{
      const tab=byId(id);if(!tab)return;
      const selected=view===name;
      tab.classList.toggle("is-active",selected);
      tab.setAttribute("aria-selected",String(selected));
    });
    if(view==="active"){renderOpenBills();renderStaffActiveOrders();}
    if(view==="closed")renderStaffClosedOrders();
  }
  function clearPreviousOrderFeedback() {
    const message=byId("staffOrderMessage");
    if(message){message.textContent="";message.hidden=true;}
    const cash=byId("staffCashReceived");
    if(cash)cash.value="";
    refreshStaffCashFields();
  }
  byId("waiterOrderToggle")?.addEventListener("click",async()=>{
    clearPreviousOrderFeedback();
    showStaffWorkspace("order");
    const root=byId("staffOrderMenu");
    if(root&&!staffMenu.length)await loadStaffMenu();
    if(root&&!staffMenu.length&&!root.textContent.trim())root.textContent="Меню пока пустое. Нажмите «Обновить меню» или проверьте товары в каталоге кафе.";
  });
  byId("staffActiveOrdersToggle")?.addEventListener("click",()=>showStaffWorkspace("active"));
  byId("staffClosedOrdersToggle")?.addEventListener("click",()=>showStaffWorkspace("closed"));
  document.addEventListener("click",async event=>{
    const target=event.target; if(!(target instanceof Element)) return;
    const add=target.closest("[data-staff-add]");
    const change=target.closest("[data-staff-change]");
    const addToBill=target.closest("[data-add-to-bill]");
    const settleBill=target.closest("[data-settle-bill]");
    const proofButton=target.closest("[data-proof-order]");
    if(proofButton){
      const orderId=proofButton.getAttribute("data-proof-order");
      const order=orders.find(o=>String(o.id)===String(orderId));
      const initData=(window.ummaStaffAuth?.credential()||window.Telegram?.WebApp?.initData);
      if(!initData){showMessage("Откройте приложение через Telegram");return;}
      proofButton.disabled=true;
      try{
        const res=await fetch(PROOF_URL,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"list",initData,orderId})});
        const data=await res.json();if(!res.ok||!data.ok)throw new Error(data.error||"Не удалось загрузить чек");
        const proofs=data.proofs||[];
        if(!proofs.length){showMessage("По этому заказу пока нет чеков оплаты.");return;}
        showPaymentProofs(proofs);
      }catch(e){showMessage(e.message||"Ошибка проверки чека");}finally{proofButton.disabled=false;}
      return;
    }
    const staffAction=target.closest("#staffActiveOrders [data-order-id][data-new-status], #staffActiveOrders [data-order-id][data-payment-status]");
    if(staffAction){
      const orderId=staffAction.getAttribute("data-order-id");
      const newStatus=staffAction.getAttribute("data-new-status");
      if(newStatus){updateStatus(orderId,newStatus);return;}
      const paymentStatus=staffAction.getAttribute("data-payment-status");
      if(paymentStatus){
        const order=orders.find(o=>String(o.id)===String(orderId));
        if(paymentStatus==="paid"&&order?.payment_method==="cash")openCashPayment(order);
        else if(order&&window.confirm(receivedPayment(order)))updatePayment(orderId,paymentStatus,Number(order.total_vnd)||0,0,order.payment_method||"qr");
        return;
      }
    }
    if(settleBill) {
      const order=orders.find(o=>String(o.id)===String(settleBill.getAttribute("data-settle-bill")));
      if(!order)return;
      if(order.payment_method==="cash") openCashPayment(order);
      else if(window.confirm("Подтвердить, что оплата по счёту №"+order.order_number+" на "+money(order.total_vnd)+" действительно получена?")) updatePayment(order.id,"paid",Number(order.total_vnd)||0,0,order.payment_method||"qr");
    } else if(addToBill) {
      const wrap=byId("staffOrderFormWrap"); if(wrap){wrap.hidden=false;wrap.style.display="block";}
      clearPreviousOrderFeedback();
      setStaffOrderMode(addToBill.getAttribute("data-add-to-bill"));
      byId("waiterOrderToggle").textContent="− Скрыть форму заказа";
      byId("staffOrderMenu")?.scrollIntoView({behavior:"smooth",block:"start"});
    } else if(add) {
      const product=staffMenu.find(p=>String(p.id)===add.getAttribute("data-staff-add")); if(!product)return;
      const current=staffCart.get(product.id); staffCart.set(product.id,{product,quantity:Math.min(99,(current?.quantity||0)+1)}); renderStaffCart();
    } else if(change) {
      const id=change.getAttribute("data-product-id"), current=staffCart.get(id); if(!current)return;
      const quantity=current.quantity+Number(change.getAttribute("data-staff-change"));
      if(quantity<=0)staffCart.delete(id);else staffCart.set(id,{...current,quantity});
      renderStaffCart();
    }
  });
  function selectedStaffCafeId(){
    return String(byId("staffOrderLocation")?.value||staffLocationIds[0]||"");
  }
  function tableNumberForOrder(order){
    const name=String(order.customer_name||"").trim();
    const match=/^Стол\s*№?\s*([1-6])$/i.exec(name);
    return match?Number(match[1]):null;
  }
  function openBillForTable(tableNumber,source=orders){
    const locationId=selectedStaffCafeId();
    return source.filter(order=>order.order_type==="dine_in"
      &&tableNumberForOrder(order)===Number(tableNumber)
      &&order.payment_status!=="paid"
      &&!["completed","cancelled"].includes(order.status)
      &&(!locationId||String(order.location_id)===locationId))
      .sort((a,b)=>new Date(b.created_at)-new Date(a.created_at))[0]||null;
  }
  function updateTableAvailability(){
    document.querySelectorAll("[data-staff-table]").forEach(button=>{
      const bill=openBillForTable(button.getAttribute("data-staff-table"));
      button.classList.toggle("has-open-bill",!!bill);
      button.title=bill?"Открытый счёт №"+bill.order_number+" — добавить блюда":"Свободен — новый заказ";
    });
  }
  function selectStaffService(type,tableNumber=null){
    const select=byId("staffOrderType"),guest=byId("staffOrderCustomerName");
    if(!select||!guest)return;
    setStaffOrderMode(null);
    select.value=type;
    if(byId("staffPaymentTiming"))byId("staffPaymentTiming").value=type==="delivery"?"on_delivery":"now";
    if(type==="delivery"&&byId("staffOrderPayment"))byId("staffOrderPayment").value="courier";
    guest.value=type==="dine_in"?"Стол №"+tableNumber:"";
    const existingBill=type==="dine_in"?openBillForTable(tableNumber):null;
    setStaffOrderMode(existingBill?.id||null);
    const guestLabel=byId("staffOrderGuestLabel");
    if(guestLabel)guestLabel.firstChild.textContent=type==="dine_in"?"Стол":"Имя гостя";
    guest.placeholder=type==="dine_in"?"Стол №"+tableNumber:"Например, Ахмад";
    const hint=byId("staffTableSelectionHint");
    if(hint)hint.textContent=type==="dine_in"?(existingBill?"Стол №"+tableNumber+" занят. Дозаказ в счёт №"+existingBill.order_number+".":"Стол №"+tableNumber+" свободен. Новый заказ."):type==="pickup"?"С собой: добавьте блюда и укажите имя гостя.":"Доставка: добавьте блюда, имя и адрес.";
    document.querySelectorAll("[data-staff-table],[data-staff-service]").forEach(button=>{
      const selected=type==="dine_in"?button.getAttribute("data-staff-table")===String(tableNumber):button.getAttribute("data-staff-service")===type;
      button.classList.toggle("is-selected",selected);
      button.setAttribute("aria-pressed",String(selected));
    });
    select.dispatchEvent(new Event("change",{bubbles:true}));
  }
  document.addEventListener("click",event=>{
    const table=event.target.closest?.("[data-staff-table]");
    if(table){selectStaffService("dine_in",table.getAttribute("data-staff-table"));return;}
    const service=event.target.closest?.("[data-staff-service]");
    if(service)selectStaffService(service.getAttribute("data-staff-service"));
  });
  byId("staffOrderType")?.addEventListener("change",()=>{
    const type=byId("staffOrderType").value;
    if(byId("staffOrderAddressLabel"))byId("staffOrderAddressLabel").hidden=type!=="delivery";
    if(byId("staffCourierDispatchLabel"))byId("staffCourierDispatchLabel").hidden=type!=="delivery";
    if(!editingBillId){
      const guest=byId("staffOrderCustomerName");
      if(type!=="dine_in"&&guest?.value.startsWith("Стол №"))guest.value="";
      const label=byId("staffOrderGuestLabel");if(label)label.firstChild.textContent=type==="dine_in"?"Стол или имя гостя":"Имя гостя";
      document.querySelectorAll("[data-staff-table],[data-staff-service]").forEach(button=>{
        const selected=type!=="dine_in"&&button.getAttribute("data-staff-service")===type;
        if(selected){button.classList.add("is-selected");button.setAttribute("aria-pressed","true");}
        else if(type!=="dine_in"){button.classList.remove("is-selected");button.setAttribute("aria-pressed","false");}
      });
    }
    if(byId("staffPaymentTiming"))byId("staffPaymentTiming").value=type==="delivery"?"on_delivery":"now";
    if(type==="delivery"&&byId("staffOrderPayment"))byId("staffOrderPayment").value="courier";
    syncStaffPaymentOptions();
  });
  function renderOpenBills() {
    // Open bills are already represented by active order cards.
    const root=byId("staffOpenBills");
    if(root)root.innerHTML="";
  }
  const selfServiceEnabled=()=>locations.some(l=>String(l.id)===selectedStaffCafeId()&&l.self_service_enabled===true);
  function syncSelfServiceCheckout(){
    const enabled=selfServiceEnabled();
    const picker=byId('staffTablePicker'),type=byId('staffOrderType'),timing=byId('staffPaymentTiming');
    if(picker)picker.hidden=enabled;
    if(enabled){const label=byId('staffOrderGuestLabel'),hint=byId('staffPaymentTimingHint');if(label?.firstChild)label.firstChild.textContent='Имя гостя (необязательно)';if(hint)hint.textContent=type?.value==='delivery'?'Выберите способ оплаты доставки.':'Приготовление после подтверждения оплаты. Выдача по номеру заказа.';}
    const dine=type?.querySelector('option[value="dine_in"]'),later=timing?.querySelector('option[value="later"]');
    if(dine){dine.hidden=enabled;dine.disabled=enabled&&!editingBillId;}
    if(later)later.hidden=enabled;
    if(enabled&&!editingBillId){if(type?.value==='dine_in')type.value='pickup';if(timing?.value==='later')timing.value='now';}
  }
  function renderStaffActiveOrders() {
    const root=byId("staffActiveOrders");if(!root)return;
    const active=orders.filter(o=>!["completed","cancelled"].includes(o.status)&&!hiddenFromPreparation(o)).sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
    syncSelfServiceCheckout();
    updateTableAvailability();
    root.innerHTML=active.length?active.map(o=>{
      const items=Array.isArray(o.cafe_order_items)?o.cafe_order_items:[];
      const itemList=items.map(i=>'<li>'+esc(i.product_name_ru)+' × '+Number(i.quantity)+'</li>').join("");
      const payment=o.payment_status==="paid"?"Оплачено":"Ожидает оплаты";
      const type={dine_in:"В кафе",pickup:"С собой",delivery:"Доставка"}[o.order_type]||o.order_type;
      const next=nextStep[o.status],role=o.staffRole||staffRole;
      const canAdvance=next&&!awaitingCounterPayment(o)&&["manager","waiter","cashier","kitchen"].includes(role)&&(next.status!=="completed"||(o.payment_status==="paid"&&(o.order_type!=="delivery"||o.delivery_status==="delivered")));
      const step=canAdvance?'<button type="button" class="kitchen-action" data-order-id="'+esc(o.id)+'" data-new-status="'+next.status+'">'+next.label+'</button>':"";
      const add=o.order_type==="dine_in"&&o.payment_status!=="paid"?'<button type="button" class="kitchen-action" data-add-to-bill="'+esc(o.id)+'">＋ Добавить блюда</button>':"";
      const settle=o.order_type==="dine_in"&&o.payment_status!=="paid"?'<button type="button" class="kitchen-action" data-settle-bill="'+esc(o.id)+'">Перейти к оплате</button>':"";
      return '<article class="staff-active-order"><div class="staff-active-order-head"><strong>Заказ №'+esc(o.order_number)+'</strong><small>'+esc(formatDate(o.created_at))+' · '+esc(type)+'</small></div><div class="staff-active-order-meta"><span class="staff-status-pill">'+esc(awaitingCounterPayment(o)?"Ожидает оплаты у кассира":statusNames[o.status]||o.status)+'</span><span class="staff-payment-pill '+(o.payment_status==="paid"?"is-paid":"is-unpaid")+'">'+esc((rubleAmount(o)?'Сбер · '+rubleAmount(o):{cash:'Наличные',qr:'QR-платёж',bank_transfer:'Банковский перевод',card:'Карта'}[o.payment_method]||o.payment_method||''))+' · '+payment+'</span></div><ul class="staff-active-order-items">'+itemList+'</ul>'+'<div class="staff-active-order-total"><span>Итого</span><strong>'+money(o.total_vnd)+'</strong></div><div class="staff-order-actions-inline">'+counterPaymentButton(o)+paymentProofButton(o)+add+settle+step+'</div></article>';
    }).join(""):'<p class="cafe-empty-cart">Активных заказов пока нет.</p>';
  }
  function renderStaffClosedOrders() {
    const root=byId("staffClosedOrders");if(!root)return;
    const closed=orders.filter(o=>["completed","cancelled"].includes(o.status))
      .sort((a,b)=>new Date(b.created_at)-new Date(a.created_at));
    root.innerHTML=closed.length?closed.map(o=>{
      const items=Array.isArray(o.cafe_order_items)?o.cafe_order_items:[];
      const itemList=items.map(i=>'<li>'+esc(i.product_name_ru)+' × '+Number(i.quantity)+'</li>').join("");
      const type={dine_in:"В кафе",pickup:"С собой",delivery:"Доставка"}[o.order_type]||o.order_type||"";
      const status=o.status==="completed"?"Завершён":"Отменён";
      const payment=o.payment_status==="paid"?"Оплачено":o.payment_status==="refunded"?"Возвращено":"Не оплачено";
      return '<article class="staff-active-order"><div class="staff-active-order-head"><strong>Заказ №'+esc(o.order_number)+'</strong><small>'+esc(formatDate(o.created_at))+' · '+esc(type)+'</small></div><div class="staff-active-order-meta"><span class="staff-status-pill">'+status+'</span><span class="staff-payment-pill '+(o.payment_status==="paid"?"is-paid":"is-unpaid")+'">'+esc((rubleAmount(o)?'Сбер · '+rubleAmount(o):{cash:'Наличные',qr:'QR-платёж',bank_transfer:'Банковский перевод',card:'Карта'}[o.payment_method]||o.payment_method||''))+' · '+payment+'</span></div><ul class="staff-active-order-items">'+itemList+'</ul><div class="staff-active-order-total"><span>Итого</span><strong>'+money(o.total_vnd)+'</strong></div>'+correctionButton(o)+'</article>';
    }).join(""):'<p class="cafe-empty-cart">Закрытых заказов пока нет.</p>';
  }
  function syncStaffPaymentOptions(source=null){
    const type=byId("staffOrderType")?.value||"dine_in",timing=byId("staffPaymentTiming"),method=byId("staffOrderPayment");
    if(timing){const later=timing.querySelector('option[value="later"]'),delivery=timing.querySelector('option[value="on_delivery"]');if(later)later.disabled=type!=="dine_in";if(delivery)delivery.hidden=type!=="delivery";
      if(type!=="dine_in"&&timing.value==="later")timing.value="now";
      if(type!=="delivery"&&timing.value==="on_delivery")timing.value="now";
    }
    if(method){const courier=method.querySelector('option[value="courier"]');if(courier)courier.hidden=type!=="delivery";
      if(type!=="delivery"&&method.value==="courier")method.value="cash";
      if(type==="delivery"&&timing){
        if(source==="timing"){if(timing.value==="on_delivery")method.value="courier";else if(method.value==="courier")method.value="cash";}
        else if(method.value==="courier")timing.value="on_delivery";
        else if(source==="method"&&timing.value==="on_delivery")timing.value="now";
      }
    }
    const atDelivery=timing?.value==="on_delivery";
    const nowOption=timing?.querySelector('option[value="now"]');if(nowOption)nowOption.textContent="Сейчас, до передачи заказа";
    const submit=byId("staffOrderSubmit");if(submit&&!editingBillId)submit.textContent=atDelivery?"Оформить доставку — оплата при получении":timing?.value==="later"?"Открыть счёт и отправить заказ":"Оформить заказ и подтвердить полученную оплату";
    const fields=byId("staffPaymentNowFields");if(fields)fields.hidden=!!editingBillId||timing?.value==="later";
    const hint=byId("staffPaymentTimingHint");if(hint)hint.textContent=atDelivery?"Сейчас деньги не принимаются. Курьер подтвердит наличные после вручения заказа.":timing?.value==="later"?"Общий счёт оплачивается после трапезы.":"Подтверждайте оплату только после фактического получения денег. Перевод на карту требует отдельной проверки поступления.";
    refreshStaffCashFields();
  }
  function setStaffOrderMode(billId=null) {
    editingBillId=billId;
    const notice=byId("staffOrderModeNotice");
    const type=byId("staffOrderType"), timing=byId("staffPaymentTiming");
    const paymentFields=byId("staffPaymentNowFields");
    const submit=byId("staffOrderSubmit");
    const bill=orders.find(o=>String(o.id)===String(billId));
    if(type){type.value=bill?"dine_in":type.value;type.disabled=!!bill;}
    if(timing){timing.value=bill?"later":(timing.value||"now");timing.disabled=!!bill;}
    if(paymentFields)paymentFields.hidden=!!bill || timing?.value==="later";
    if(notice){notice.hidden=!bill;notice.textContent=bill?"Добавление в счёт №"+bill.order_number+". Новый заказ не создаётся; сумма общего счёта пересчитается автоматически.":"";}
    if(submit)submit.textContent=bill?"Добавить позиции в счёт №"+bill.order_number:(timing?.value==="later"?"Открыть счёт и отправить заказ":"Оформить заказ и подтвердить оплату");
    syncStaffPaymentOptions();
  }
  function staffOrderAmount() {
    return [...staffCart.values()].reduce((sum,item)=>sum+Number(item.product.price_vnd)*item.quantity,0);
  }
  function refreshStaffCashFields() {
    const method=byId("staffOrderPayment")?.value||"cash";
    const fields=byId("staffCashPaymentFields");
    const input=byId("staffCashReceived");
    const dueEl=byId("staffCashDue"), changeEl=byId("staffCashChange"), hint=byId("staffCashHint");
    const due=staffOrderAmount();
    if(fields) fields.hidden=method!=="cash" || byId("staffPaymentTiming")?.value==="later";
    if(dueEl) dueEl.textContent=staffMoney(due);
    if(byId("staffPaymentTiming")?.value==="later" || editingBillId) return;
    if(method!=="cash") return;
    const raw=input?.value.trim()||"";
    const received=raw===""?NaN:Number(raw);
    const valid=Number.isSafeInteger(received)&&received>=due;
    if(changeEl) changeEl.textContent=Number.isSafeInteger(received)&&received>=0?staffMoney(Math.max(0,received-due)):"—";
    if(hint) hint.textContent=!Number.isSafeInteger(received)||received<0?"Введите сумму наличных, полученных от гостя.":received<due?"Не хватает: "+staffMoney(due-received):"Сдача рассчитана автоматически.";
  }
  byId("staffOrderPayment")?.addEventListener("change",()=>{syncStaffPaymentOptions("method");setStaffOrderMode(editingBillId);});
  byId("staffPaymentTiming")?.addEventListener("change",()=>{syncStaffPaymentOptions("timing");setStaffOrderMode(editingBillId);});
  byId("staffCashReceived")?.addEventListener("input",refreshStaffCashFields);
  let staffOrderSubmitting = false;
  byId("staffOrderForm")?.addEventListener("submit",async event=>{
    event.preventDefault();
    if (staffOrderSubmitting) return;
    const message=byId("staffOrderMessage");
    if(!staffCart.size){if(message){message.textContent="Добавьте хотя бы одно блюдо.";message.hidden=false;}return;}
    const selectedLocation=window.ummaRole==="super_admin"?(byId("staffOrderLocation")?.value||""):staffLocationIds[0];
    if(!selectedLocation){if(message){message.textContent=window.ummaRole==="super_admin"?"Выберите кафе / филиал.":"Не удалось определить кафе сотрудника. Обновите заказы.";message.hidden=false;}return;}
    const initData=(window.ummaStaffAuth?.credential()||window.Telegram?.WebApp?.initData);
    if(!initData){if(message){message.textContent="Откройте приложение через Telegram.";message.hidden=false;}return;}
    const type=byId("staffOrderType").value;
    const guestName=byId("staffOrderCustomerName")?.value.trim()||(selfServiceEnabled()&&type==="pickup"?"Гость":"");
    if(!editingBillId&&!guestName){
      if(message){message.textContent=type==="dine_in"?"Выберите стол 1–6.":"Укажите имя гостя для заказа с собой или доставки.";message.hidden=false;}
      byId("staffOrderCustomerName")?.focus();return;
    }
    const address=byId("staffOrderAddress")?.value.trim()||"";
    const paymentMethod=byId("staffOrderPayment").value;
    const paymentTiming=type==="delivery"&&paymentMethod==="courier"?"on_delivery":(byId("staffPaymentTiming")?.value||"now");
    if(type!=="dine_in"&&paymentTiming==="later"){if(message){message.textContent="Оплата позже разрешена только для заказа в кафе.";message.hidden=false;}return;}
    if(paymentMethod==="courier"&&type!=="delivery"){if(message){message.textContent="Оплата курьеру доступна только для доставки.";message.hidden=false;}return;}
    const orderTotal=staffOrderAmount();
    const receivedRaw=byId("staffCashReceived")?.value.trim()||"";
    const tendered=paymentMethod==="cash"?(receivedRaw===""?NaN:Number(receivedRaw)):orderTotal;
    if(editingBillId && paymentTiming!=="later"){if(message){message.textContent="Для открытого счёта выберите оплату позже.";message.hidden=false;}return;}
    if(!editingBillId && type==="delivery"&&!address){if(message){message.textContent="Укажите адрес доставки.";message.hidden=false;}return;}
    if(!editingBillId && paymentTiming==="now" && paymentMethod==="cash"&&(!Number.isSafeInteger(tendered)||tendered<orderTotal)){if(message){message.textContent="Укажите полученную наличную сумму не меньше "+staffMoney(orderTotal)+". Сдача рассчитается автоматически.";message.hidden=false;}byId("staffCashReceived")?.focus();return;}
    const changeAmount=paymentMethod==="cash"?tendered-orderTotal:0;
    staffOrderSubmitting = true;
    const submit=byId("staffOrderSubmit"); if(submit){submit.disabled=true;submit.textContent=editingBillId?"Добавляем позиции…":paymentTiming==="later"?"Открываем счёт…":paymentMethod==="courier"?"Оформляем доставку…":"Оформляем и подтверждаем оплату…";}
    if(message)message.hidden=true;
    try{
      const items=[...staffCart.values()].map(x=>({productId:x.product.id,quantity:x.quantity}));
      // Refresh before creating a dine-in order: another tablet may have
      // opened this table since it was selected.
      if(!editingBillId&&type==="dine_in"){
        const match=/^Стол\s*№?\s*([1-6])$/i.exec(guestName);
        if(match){
          const fresh=await api({action:"list"});
          const bill=openBillForTable(Number(match[1]),Array.isArray(fresh.orders)?fresh.orders:[]);
          if(bill){
            orders=Array.isArray(fresh.orders)?fresh.orders:orders;
            setStaffOrderMode(bill.id);
            if(message){message.textContent="Стол №"+match[1]+" уже имеет неоплаченный счёт №"+bill.order_number+". Новые блюда добавляются к нему.";message.hidden=false;}
          }
        }
      }
      if(editingBillId){
        const added=await api({action:"addItems",orderId:editingBillId,items});
        if(message){message.textContent="Добавлено в общий счёт №"+added.orderNumber+". Новый итог: "+staffMoney(added.totalVnd)+". Оплата остаётся после трапезы.";message.hidden=false;}
      } else {
        const response=await window.ummaCafeRequests.request(STAFF_ORDER_URL,{
          initData,staffOrder:true,locationId:selectedLocation,items,orderType:type,paymentMethod:paymentMethod==="courier"?"cash":paymentMethod,paymentTiming,
          customerName:guestName,
          customerPhone:"",
          dispatchMode:byId("staffCourierDispatch")?.value||"nearest",deliveryAddress:address,customerNote:byId("staffOrderNote").value.trim()
        });
        const result=await response.json(); if(!response.ok||!result.ok||!result.order)throw new Error(result.error||"Не удалось оформить заказ");
        const order=result.order;
        if(paymentTiming==="now"&&paymentMethod!=="courier"&&paymentMethod!=="bank_transfer"&&paymentMethod!=="qr"){
          try {
            await api({action:"updatePayment",orderId:order.id,paymentStatus:"paid",tenderedAmountVnd:paymentMethod==="cash"?tendered:orderTotal,changeGivenVnd:changeAmount,paymentMethod});
          } catch(paymentError) {
            // Creation has committed. Retrying this cart would create a second sale.
            staffCart.clear();byId("staffOrderForm").reset();setStaffOrderMode(null);renderStaffCart();
            if(message){message.textContent="Заказ №"+order.orderNumber+" создан, но подтверждение оплаты не прошло: "+(paymentError instanceof Error?paymentError.message:"ошибка оплаты")+". Не оформляйте повторный заказ; проверьте его в рабочей панели.";message.hidden=false;}
            await loadOrders(); return;
          }
          if(message){message.textContent="Оплата подтверждена. Заказ №"+order.orderNumber+" передан на кухню. Сумма: "+staffMoney(order.totalVnd)+(paymentMethod==="cash"?" · Получено: "+staffMoney(tendered)+" · Сдача: "+staffMoney(changeAmount):" · Оплата: "+({qr:"QR-код",bank_transfer:"перевод на карту",cash:"наличные"}[paymentMethod]||paymentMethod));message.hidden=false;}
        } else if(paymentMethod==="qr"){
          if(message){message.textContent="Заказ №"+order.orderNumber+" создан. Покажите QR на клиентском экране и подтвердите оплату после поступления денег.";message.hidden=false;}
        } else if(paymentMethod==="bank_transfer"){
          if(message){message.textContent="Заказ №"+order.orderNumber+" создан. Перевод на карту ожидает скриншот и подтверждение поступления средств. Не отмечайте заказ оплаченным заранее.";message.hidden=false;}
        } else if(paymentMethod==="courier"){
          if(message){message.textContent="Заказ №"+order.orderNumber+" оформлен. Оплата курьеру при вручении; платёж пока не подтверждён.";message.hidden=false;}
        } else {
          if(message){message.textContent="Открыт счёт №"+order.orderNumber+" на "+staffMoney(order.totalVnd)+". Оплата будет после трапезы. Все последующие блюда добавляйте в этот счёт.";message.hidden=false;}
        }
      }
      staffCart.clear();byId("staffOrderForm").reset();
      document.querySelectorAll("[data-staff-table],[data-staff-service]").forEach(button=>{button.classList.remove("is-selected");button.setAttribute("aria-pressed","false");});
      const tableHint=byId("staffTableSelectionHint");if(tableHint)tableHint.textContent="Нажмите стол или «С собой», затем добавляйте блюда.";if(byId("staffOrderAddressLabel"))byId("staffOrderAddressLabel").hidden=true;setStaffOrderMode(null);renderStaffCart();await loadOrders();
    }catch(e){if(message){message.textContent=e instanceof Error?e.message:"Ошибка оформления заказа";message.hidden=false;}}
    finally{staffOrderSubmitting = false; if(submit){submit.disabled=!staffCart.size;submit.textContent=editingBillId?"Добавить позиции в счёт":(byId("staffOrderPayment")?.value==="courier"?"Оформить доставку — оплата при получении":byId("staffPaymentTiming")?.value==="later"?"Открыть счёт и отправить заказ":"Оформить заказ и подтвердить оплату");}}
  });
  document.addEventListener("umma:cafe-operation-recovered",async event=>{
    if(event.detail.payload.action==="refundOrder"){document.querySelectorAll('.cafe-refund-dialog').forEach(dialog=>dialog.remove());await loadOrders();await loadCash();showMessage("Возврат записан. Повторно выдавать деньги гостю не нужно.");return;}
    if(!event.detail.payload.staffOrder&&event.detail.payload.action!=="addItems")return;
    staffCart.clear();byId("staffOrderForm")?.reset();setStaffOrderMode(null);renderStaffCart();
    const message=byId("staffOrderMessage"),result=event.detail.result;
    if(message){message.hidden=false;message.textContent="Результат прежнего запроса восстановлен. Заказ №"+(result.order?.orderNumber||result.orderNumber)+". Проверьте состав и оплату в активных заказах.";}
    await loadOrders();
  });
  renderStaffCart();
  setStaffOrderMode(null);

  document.addEventListener("umma:cafe-events",()=>{if(!document.hidden&&byId("cafeCashPanel")?.hidden===false)loadCash();});
  function applyCourierState(orderId,state,proof=null) {
    const order=orders.find(o=>String(o.id)===String(orderId));if(!order)return;
    ordersRevision++;lastOrdersFingerprint=null;
    if(state.deliveryStatus)order.delivery_status=state.deliveryStatus;
    if(state.paymentStatus)order.payment_status=state.paymentStatus;
    if(state.status)order.status=state.status;
    if(proof && !order.deliveryProofs?.some(p=>p.id===proof.id))order.deliveryProofs=[...(order.deliveryProofs||[]),proof];
    render();
    window.ummaCourierTracking?.syncOrders(orders, courierWorkspace && !!byId("webOverview") ? actorTelegramId : null);
    window.UmmaCourierMap?.syncOrders?.(orders);renderStaffActiveOrders();renderStaffClosedOrders();
  }
  window.ummaKitchen = { getLocationId: selectedStaffCafeId, open, refresh:loadOrders, rerender:render, applyCourierState, showPaymentProofs };
})();
