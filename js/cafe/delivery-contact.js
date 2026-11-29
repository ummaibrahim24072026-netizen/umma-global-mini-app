(() => {
  'use strict';
  const appLanguage = () => (window.ummaMenuI18n || window.ummaI18n)?.language || document.documentElement.lang;
  const text = (ru, en, vi) => ({ru, en, vi})[appLanguage()] || en;
  const staffCredential = () => window.ummaStaffAuth?.credential() || window.Telegram?.WebApp?.initData;
  let guestReceipt = null;
  let openContact;

  const calls = window.ummaConnectCalls?.({
    delivery: true,
    language: appLanguage,
    identity: () => {
      if (window.ummaMenuI18n) {
        const receipt = guestReceipt?.();
        return receipt ? {orderId: receipt.id, requestKey: receipt.requestKey} : null;
      }
      const initData = staffCredential();
      return initData ? {initData} : null;
    }
  });

  function button(label, action, className = 'kitchen-action') {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = className;
    element.textContent = label;
    element.onclick = action;
    return element;
  }

  function callCourier(orderId) {
    calls?.startAudio({orderId, name: text('Курьер UMMA', 'UMMA courier', 'Tài xế UMMA')});
  }

  function close() {
    if (!openContact) return;
    const {dialog, opener} = openContact;
    openContact = null;
    dialog.remove();
    opener.focus();
  }

  function externalLinks(phone) {
    const normalized = window.ummaDeliveryPhone.normalize(phone);
    if (!normalized) return [];
    const number = normalized.number.slice(1);
    return [
      [text('По телефону', 'Phone call', 'Gọi điện'), 'tel:' + normalized.number],
      ['WhatsApp', 'https://wa.me/' + number],
      ['Telegram', 'https://t.me/+' + number],
      ['Zalo', 'https://zalo.me/' + (normalized.country === 'VN' ? '0' + normalized.nationalNumber : number)]
    ];
  }

  async function showContact(opener) {
    close();
    const orderId = opener.dataset.courierContact;
    const dialog = document.createElement('dialog');
    dialog.className = 'delivery-contact-dialog';
    dialog.setAttribute('aria-labelledby', 'delivery-contact-title');
    const header = document.createElement('header');
    const title = document.createElement('h2');
    title.id = 'delivery-contact-title';
    title.textContent = text('Связаться с клиентом', 'Contact customer', 'Liên hệ khách hàng');
    const dismiss = button('×', close);
    dismiss.setAttribute('aria-label', text('Закрыть', 'Close', 'Đóng'));
    header.append(title, dismiss);
    const content = document.createElement('div');
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    status.textContent = text('Загружаем контакты…', 'Loading contact options…', 'Đang tải cách liên hệ…');
    content.append(status);
    dialog.append(header, content);
    dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
    dialog.addEventListener('close', () => { if (openContact?.dialog === dialog) close(); });
    document.body.append(dialog);
    openContact = {dialog, opener, orderId};
    dialog.showModal();
    try {
      const result = await window.ummaDeliveryChat.contact(orderId);
      if (openContact?.dialog !== dialog) return;
      const links = externalLinks(result.phone);
      content.replaceChildren();
      if (result.chat) {
        const internal = document.createElement('div');
        internal.className = 'delivery-contact-options';
        internal.append(button(text('Чат и голосовые', 'Chat and voice messages', 'Chat và tin nhắn thoại'), () => {
          close();
          window.ummaDeliveryChat.open(orderId, opener);
        }));
        if (calls) internal.append(button(text('Звонок в UMMA', 'Call in UMMA', 'Gọi trong UMMA'), () => {
          close();
          calls.startAudio({orderId, name: text('Клиент', 'Customer', 'Khách hàng')});
        }));
        content.append(internal);
      }
      if (links.length) {
        const options = document.createElement('div');
        options.className = 'delivery-contact-options';
        for (const [label, href] of links) {
          const link = document.createElement('a');
          link.className = 'kitchen-action';
          link.textContent = label;
          link.href = href;
          if (href.startsWith('https:')) {
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
          }
          options.append(link);
        }
        const hint = document.createElement('p');
        hint.textContent = text('Мессенджер откроет чат, если номер клиента в нём доступен.',
          'The messenger can open a chat if the customer’s number is reachable there.',
          'Ứng dụng sẽ mở chat nếu tìm được khách hàng qua số điện thoại.');
        content.append(options, hint);
      } else if (!result.chat) {
        status.textContent = text('Для этого заказа нет доступных контактов.', 'No contact options for this order.', 'Đơn hàng này chưa có thông tin liên hệ.');
        content.append(status);
      }
    } catch {
      status.textContent = text('Контакты недоступны. Проверьте статус доставки и попробуйте ещё раз.',
        'Contact options are unavailable. Check the delivery status and try again.',
        'Chưa thể mở thông tin liên hệ. Kiểm tra trạng thái giao hàng và thử lại.');
    }
  }

  document.addEventListener('click', event => {
    const opener = event.target.closest?.('[data-courier-contact]');
    if (opener) void showContact(opener);
    const call = event.target.closest?.('[data-delivery-call]');
    if (call) callCourier(call.dataset.deliveryCall);
  });
  window.addEventListener('pagehide', close);

  window.ummaDeliveryContact = {
    callAvailable: Boolean(calls),
    guestIdentity(provider) { guestReceipt = provider; },
    callCourier,
    externalLinks,
    syncCourierOrders(activeIds) {
      if (openContact && !activeIds.includes(openContact.orderId)) close();
      window.ummaDeliveryChat?.syncCourierOrders(activeIds);
    }
  };
})();
