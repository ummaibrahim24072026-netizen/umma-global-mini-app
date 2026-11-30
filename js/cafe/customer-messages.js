(() => {
  'use strict';
  const dialog = document.getElementById('customerMessages');
  const trigger = document.getElementById('customerMessagesButton');
  const totalBadge = trigger.querySelector('.messages-unread');
  const cafeButton = document.querySelector('#customerConnectHost button');
  const orderButton = document.querySelector('#orderInboxHost button');
  const courierList = document.getElementById('customerCourierChats');
  const empty = document.getElementById('customerCourierEmpty');
  const setup = document.getElementById('customerMessageAlerts');
  const feedback = document.getElementById('customerMessageAlertsStatus');
  const alert = document.getElementById('customerCourierAlert');
  const rows = new Map();
  const counts = new Map();
  let currentAlert = '';
  let lastCafeCount;
  let cafeAlert = false;
  const readVersions = new Map();
  let refreshing = false;
  let lastWorkerBadge;

  const copy = {
    ru: ['Чат с курьером', 'Заказ №', 'Здесь появится чат с курьером по вашему заказу', 'Новое сообщение курьера · заказ №', 'Включить уведомления о сообщениях', 'Новое сообщение от UMMA'],
    en: ['Chat with the courier', 'Order #', 'Your order’s courier chat will appear here', 'New courier message · order #', 'Enable message notifications', 'New message from UMMA'],
    vi: ['Chat với tài xế', 'Đơn #', 'Cuộc trò chuyện với tài xế sẽ xuất hiện ở đây', 'Tin nhắn mới từ tài xế · đơn #', 'Bật thông báo tin nhắn', 'Tin nhắn mới từ UMMA']
  };
  const labels = () => copy[document.documentElement.lang.split('-')[0]] || copy.en;
  const orders = () => window.ummaCourierReceipts?.() || [];
  const badge = () => Object.assign(document.createElement('span'), {className: 'messages-unread'});
  const cafeBadge = badge();
  cafeButton?.append(cafeBadge);

  function showCount(element, count) {
    element.textContent = count ? String(count) : '';
    element.hidden = count === 0;
  }

  function openHub() {
    if (!dialog.open) dialog.show();
    window.dispatchEvent(new Event('umma:chat-visibility'));
  }

  function openCourier(id, opener) {
    window.dispatchEvent(new Event('umma:courier-chat-open'));
    const order = orders().find(receipt => receipt.id === id);
    openHub();
    if (!order) return;
    if (currentAlert === id) currentAlert = '';
    cafeAlert = false;
    window.ummaDeliveryChat.open(order.id, opener || rows.get(id)?.button || trigger, order.requestKey);
    render();
  }

  function render() {
    const receipts = orders();
    const [title, orderLabel, emptyHint, notice, permissionLabel, cafeNotice] = labels();
    const cafeCount = Number(cafeButton?.dataset.unread) || 0;
    if (cafeCount > (lastCafeCount ?? 0) && !document.getElementById('customerChatDialog')?.open) cafeAlert = true;
    if (!cafeCount || document.getElementById('customerChatDialog')?.open) cafeAlert = false;
    lastCafeCount = cafeCount;
    const orderIds = new Set(receipts.map(order => order.id));
    for (const [id, row] of rows) {
      if (orderIds.has(id)) continue;
      row.button.remove();
      rows.delete(id);
      counts.delete(id);
      readVersions.delete(id);
    }
    let courierCount = 0;
    receipts.forEach((order, index) => {
      let row = rows.get(order.id);
      if (!row) {
        const button = document.createElement('button');
        button.type = 'button';
        const label = document.createElement('span');
        const badgeElement = badge();
        button.append(label, badgeElement);
        button.onclick = () => openCourier(order.id, button);
        row = {button, label, badgeElement};
        rows.set(order.id, row);
      }
      row.label.textContent = title + ' · ' + orderLabel + order.orderNumber;
      const count = counts.get(order.id) || 0;
      showCount(row.badgeElement, count);
      courierCount += count;
      if (courierList.children[index] !== row.button) {
        courierList.insertBefore(row.button, courierList.children[index] || null);
      }
    });
    empty.textContent = title + ' · ' + emptyHint;
    empty.hidden = receipts.length > 0;
    setup.textContent = permissionLabel;
    setup.hidden = !window.ummaCustomerConnect?.canEnableNotifications?.();
    const orderCount = Number(orderButton?.dataset.unread) || 0;
    showCount(cafeBadge, cafeCount + orderCount);
    showCount(totalBadge, cafeCount + orderCount + courierCount);
    const worker = navigator.serviceWorker?.controller;
    if (worker && lastWorkerBadge !== courierCount && receipts.every(({id}) => counts.has(id))) {
      worker.postMessage({type: 'UMMA_COURIER_BADGE', count: courierCount});
      lastWorkerBadge = courierCount;
    }
    const latest = receipts.find(order => order.id === currentAlert && counts.get(order.id));
    alert.hidden = (!latest && !cafeAlert) || dialog.open || window.ummaDeliveryChat.isOpen() ||
      !!document.getElementById('customerChatDialog')?.open;
    if (!alert.hidden) alert.textContent = latest ? notice + latest.orderNumber : cafeNotice;
  }

  async function refresh() {
    if (refreshing || document.hidden) return;
    refreshing = true;
    const receipts = orders();
    window.ummaOrderAlerts?.setDeliveryOrders(receipts);
    try {
      await Promise.all(receipts.map(async order => {
        try {
          const version = readVersions.get(order.id);
          const unread = await window.ummaDeliveryChat.unread(order);
          if (version !== readVersions.get(order.id)) return;
          const previous = counts.get(order.id) || 0;
          counts.set(order.id, unread);
          if (unread > previous && !window.ummaDeliveryChat.isOrderOpen(order.id)) {
            currentAlert = order.id;
            window.ummaOrderAlerts?.sound();
          }
        } catch {}
      }));
    } finally {
      refreshing = false;
      render();
    }
  }

  trigger.onclick = () => {
    openHub();
    render();
    void refresh();
  };
  alert.onclick = () => {
    if (currentAlert && counts.get(currentAlert)) openCourier(currentAlert);
    else {
      openHub();
      cafeButton?.click();
    }
  };
  setup.onclick = () => window.ummaCustomerConnect?.enableNotifications(feedback);
  window.addEventListener('umma:messages-count', render);
  window.addEventListener('umma:chat-visibility', render);
  window.addEventListener('umma-menu:languagechange', render);
  window.addEventListener('umma:order-feed-change', refresh);
  window.addEventListener('pageshow', refresh);
  window.addEventListener('online', refresh);
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('umma:courier-chat-read', event => {
    const {orderId} = event.detail;
    readVersions.set(orderId,(readVersions.get(orderId)||0)+1);
    counts.set(orderId, 0);
    if (currentAlert === orderId) currentAlert = '';
    render();
  });
  dialog.addEventListener('close', render);
  navigator.serviceWorker?.addEventListener('message', event => {
    if (event.data?.type === 'UMMA_COURIER_PUSH') void refresh();
    if (event.data?.type === 'UMMA_OPEN_COURIER') openCourier(event.data.orderId);
  });
  navigator.serviceWorker?.addEventListener('controllerchange', () => {
    lastWorkerBadge = undefined;
    render();
  });
  const url = new URL(location.href);
  if (url.searchParams.has('courierChat')) {
    const orderId = url.searchParams.get('courierChat');
    url.searchParams.delete('courierChat');
    history.replaceState(history.state, '', url);
    openCourier(orderId);
  }
  setInterval(refresh, 8000);
  render();
  void refresh();
})();
