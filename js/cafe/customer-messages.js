(() => {
  'use strict';
  const trigger = document.getElementById('customerMessagesButton');
  const totalBadge = trigger.querySelector('.messages-unread');
  const cafeButton = document.querySelector('#customerConnectHost button');
  const orderButton = document.querySelector('#orderInboxHost button');
  const alert = document.getElementById('customerCourierAlert');
  const chat = window.ummaDeliveryChat;
  const previews = new Map();
  const counts = new Map();
  let currentAlert = '';
  let lastCafeCount;
  let cafeAlert = false;
  const readVersions = new Map();
  let refreshing = false;
  let lastWorkerBadge;

  const copy = {
    ru: ['Новое сообщение курьера · заказ №', 'Новое сообщение от UMMA'],
    en: ['New courier message · order #', 'New message from UMMA'],
    vi: ['Tin nhắn mới từ tài xế · đơn #', 'Tin nhắn mới từ UMMA']
  };
  const labels = () => copy[document.documentElement.lang.split('-')[0]] || copy.en;
  const orders = () => window.ummaCourierReceipts?.() || [];

  function showCount(element, count) {
    element.textContent = count ? String(count) : '';
    element.hidden = count === 0;
  }

  function openCafe() {
    window.dispatchEvent(new Event('umma:open-cafe-chat'));
    void window.ummaCustomerConnect?.open();
  }

  function openCourier(id) {
    const order = orders().find(receipt => receipt.id === id);
    if (!order) { openCafe(); return; }
    window.dispatchEvent(new Event('umma:courier-chat-open'));
    if (currentAlert === id) currentAlert = '';
    cafeAlert = false;
    chat.open(order.id, trigger, order.requestKey);
    window.dispatchEvent(new Event('umma:chat-visibility'));
    render();
  }

  function render() {
    const receipts = orders();
    const [notice, cafeNotice] = labels();
    const cafeCount = Number(cafeButton?.dataset.unread) || 0;
    if (cafeCount > (lastCafeCount ?? 0) && !document.getElementById('customerChatDialog')?.open) cafeAlert = true;
    if (!cafeCount || document.getElementById('customerChatDialog')?.open) cafeAlert = false;
    lastCafeCount = cafeCount;
    const orderIds = new Set(receipts.map(order => order.id));
    for (const id of previews.keys()) {
      if (orderIds.has(id)) continue;
      previews.delete(id);
      counts.delete(id);
      readVersions.delete(id);
    }
    const threads = receipts.map(({id}) => ({
      id, lastMessage: previews.get(id)?.lastMessage, unread: counts.get(id) || 0
    }));
    const courierCount = threads.reduce((total, thread) => total + thread.unread, 0);
    window.ummaOrderInbox?.updateCourierChats(threads);
    const orderCount = Number(orderButton?.dataset.unread) || 0;
    showCount(totalBadge, cafeCount + orderCount + courierCount);
    const worker = navigator.serviceWorker?.controller;
    if (worker && lastWorkerBadge !== courierCount && receipts.every(({id}) => counts.has(id))) {
      worker.postMessage({type: 'UMMA_COURIER_BADGE', count: courierCount});
      lastWorkerBadge = courierCount;
    }
    const latest = receipts.find(order => order.id === currentAlert && counts.get(order.id));
    alert.hidden = (!latest && !cafeAlert) || chat.isOpen() ||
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
          previews.set(order.id, preview);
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
    openCafe();
    void refresh();
  };
  alert.onclick = () => {
    if (currentAlert && counts.get(currentAlert)) openCourier(currentAlert);
    else openCafe();
  };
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
    if (context?.role === 'customer' && orders().some(order => order.id === orderId)) {
      const old = previews.get(orderId);
      const newest = lastMessage && (!old?.lastMessage || Date.parse(lastMessage.at) >= Date.parse(old.lastMessage.at))
        ? lastMessage : old?.lastMessage;
      previews.set(orderId, {...old, ...context, lastMessage: newest});
    }
    render();
  });
  window.addEventListener('umma:delivery-chat-close', render);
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
