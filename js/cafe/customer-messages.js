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
  const chat = window.ummaDeliveryChat;
  const archive = chat.archivePanel(document.getElementById('customerSavedChats'));
  const rows = new Map();
  const previews = new Map();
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
  const cafePreview = document.createElement('small');
  const cafeTime = document.createElement('time');
  if (cafeButton) {
    const title = document.createElement('strong');
    title.className = 'delivery-thread-title';
    for (const node of [...cafeButton.childNodes]) title.append(node);
    cafePreview.className = 'delivery-thread-preview';
    cafePreview.dir = 'auto';
    cafeButton.classList.add('delivery-thread-row');
    cafeButton.append(title, cafeTime, cafePreview, cafeBadge);
  }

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
    const [, , emptyHint, notice, permissionLabel, cafeNotice] = labels();
    const cafeCount = Number(cafeButton?.dataset.unread) || 0;
    if (cafeCount > (lastCafeCount ?? 0) && !document.getElementById('customerChatDialog')?.open) cafeAlert = true;
    if (!cafeCount || document.getElementById('customerChatDialog')?.open) cafeAlert = false;
    lastCafeCount = cafeCount;
    const orderIds = new Set(receipts.map(order => order.id));
    for (const [id, row] of rows) {
      if (orderIds.has(id)) continue;
      row.button.remove();
      rows.delete(id);
      previews.delete(id);
      counts.delete(id);
      readVersions.delete(id);
    }
    let courierCount = 0;
    let archiveCount = 0;
    let archiveUnread = 0;
    let activeCount = 0;
    const threads = receipts.map(order => ({
      ...order, ...previews.get(order.id), unread: counts.get(order.id) || 0
    })).sort(chat.sortThreads);
    for (const order of threads) {
      let row = rows.get(order.id);
      if (!row) {
        row = chat.chatRow(button => openCourier(order.id, button));
        rows.set(order.id, row);
      }
      row.update(order, 'courier');
      courierCount += order.unread;
      const archived = order.archived || Date.now() >= order.deadline;
      const parent = archived ? archive.list : courierList;
      const index = archived ? archiveCount++ : activeCount++;
      if (parent.children[index] !== row.button) parent.insertBefore(row.button, parent.children[index] || null);
      if (archived) archiveUnread += order.unread;
    }
    archive.update(archiveCount, archiveUnread);
    window.ummaOrderInbox?.updateCourierChats(threads);
    empty.textContent = receipts.length ? '' : emptyHint;
    empty.hidden = receipts.length > 0;
    setup.textContent = permissionLabel;
    setup.hidden = !window.ummaCustomerConnect?.canEnableNotifications?.();
    const cafeMessage = window.ummaCustomerConnect?.latestMessage?.();
    const orderUpdate = window.ummaOrderInbox?.latestOrderUpdate?.();
    const messageAt = Date.parse(cafeMessage?.at) || 0;
    const latestActivity = orderUpdate && Date.parse(orderUpdate.at) >= messageAt ? orderUpdate : cafeMessage;
    cafePreview.textContent = chat.previewText(latestActivity);
    cafeTime.dateTime = latestActivity?.at || '';
    cafeTime.textContent = latestActivity?.at ? chat.timeLabel(latestActivity.at) : '';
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
    window.ummaOrderAlerts?.setDeliveryOrders(receipts.filter(order => {
      const created = Date.parse(order.createdAt || order.created_at);
      return !Number.isFinite(created) || Date.now() - created < 30 * 86400000;
    }));
    try {
      await Promise.all(receipts.map(async order => {
        try {
          const version = readVersions.get(order.id);
          const cached = previews.get(order.id);
          if (cached?.archived && counts.has(order.id)) return;
          const preview = await chat.preview(order);
          previews.set(order.id, {...preview, deadline: chat.localDeadline(preview)});
          const unread = preview.unread;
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
  window.addEventListener('umma:delivery-chat-update', event => {
    const {orderId, context, lastMessage} = event.detail || {};
    if (context?.role === 'customer' && rows.has(orderId)) {
      const old = previews.get(orderId);
      const newest = lastMessage && (!old?.lastMessage || Date.parse(lastMessage.at) >= Date.parse(old.lastMessage.at))
        ? lastMessage : old?.lastMessage;
      previews.set(orderId, {...old, ...context, lastMessage: newest, deadline: chat.localDeadline(context)});
    }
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
  setInterval(() => { if (dialog.open) render(); void refresh(); }, 8000);
  render();
  void refresh();
})();
