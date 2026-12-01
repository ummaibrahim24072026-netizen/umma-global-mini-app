(() => {
  'use strict';

  const methods = [
    ['cash', 'Наличные на стойке'],
    ['courier', 'Наличные курьеру'],
    ['qr', 'QR Vietcombank'],
    ['transfer', 'Банковские переводы'],
    ['usdt', 'USDT'],
    ['other', 'Другие способы'],
  ];
  const zone = 'Asia/Ho_Chi_Minh';
  const calendar = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
  });
  const dateLabel = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeZone: zone });
  const paymentTime = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: zone,
  });
  const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 6 });
  const localDay = (delta = 0) => {
    const parts = Object.fromEntries(calendar.formatToParts(Date.now() + delta * 86400000).map(({type, value}) => [type, value]));
    return [parts.year, parts.month, parts.day].join('-');
  };
  const periodLabel = ({from, to}) => from === to
    ? dateLabel.format(new Date(from))
    : dateLabel.formatRange(new Date(from), new Date(to));
  const sum = rows => rows.reduce((total, row) => total + Number(row.amount_vnd), 0);
  const orderCount = rows => new Set(rows.map(row => row.order_id)).size;
  const ordersLabel = count => count + ' ' + ({one: 'заказ', few: 'заказа', many: 'заказов'})[plural.select(count)];
  const plural = new Intl.PluralRules('ru-RU');

  function node(tag, value, className) {
    const element = document.createElement(tag);
    if (value != null) element.textContent = value;
    if (className) element.className = className;
    return element;
  }

  window.ummaCafeSales = function ({api, money, locationId, visible}) {
    const byId = id => document.getElementById(id);
    const period = byId('webSalesPeriod');
    const dates = byId('webSalesDates');
    const {start, end} = dates.elements;
    const status = byId('webSalesStatus');
    const report = byId('webSalesReport');
    const dialog = byId('webSalesDetails');
    let selection, inFlight, displayedKey;

    async function showProof(button, order) {
      button.disabled = true;
      const result = node('div');
      result.setAttribute('role', 'status');
      button.after(result);
      try {
        const {proofs} = await api('list', {orderId: order.order_id}, 'cafe-transfer-proof');
        const links = (proofs || []).filter(proof => {
          if (!proof.url) return false;
          try { return new URL(proof.url).origin === 'https://zwzojugspldexyyljwpr.supabase.co'; }
          catch { return false; }
        }).map((proof, index) => {
          const link = node('a', 'Открыть чек' + (proofs.length > 1 ? ' ' + (index + 1) : ''));
          link.href = proof.url;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          return link;
        });
        result.replaceChildren(...links);
        if (!links.length) result.textContent = 'Чек недоступен.';
      } catch (error) {
        result.textContent = error.message;
        button.disabled = false;
        button.onclick = () => {
          result.remove();
          void showProof(button, order);
        };
      }
    }

    function showDetails(label, rows, range) {
      byId('webSalesDetailsTitle').textContent = label;
      byId('webSalesDetailsPeriod').textContent = periodLabel(range);
      const entries = rows.map(row => {
        const details = node('details', null, 'work-sales-entry');
        const summary = node('summary', 'Заказ №' + row.order_number);
        summary.append(node('strong', money(row.amount_vnd)));
        const metadata = [paymentTime.format(new Date(row.at)), row.bank];
        if (row.currency && row.original_amount != null) {
          metadata.push(number.format(row.original_amount) + ' ' + row.currency);
        }
        summary.append(node('small', metadata.filter(Boolean).join(' · ')));
        details.append(summary);
        if (row.reason) details.append(node('p', 'Причина возврата — ' + row.reason));
        if (row.items?.length) {
          const items = node('ul');
          items.append(...row.items.map(item => node('li', item.quantity + ' × ' + item.name + ' · ' + money(item.total))));
          details.append(items);
        }
        if (row.has_proof) {
          const proof = node('button', 'Показать чек');
          proof.type = 'button';
          proof.onclick = () => void showProof(proof, row);
          details.append(proof);
        }
        if (!row.items?.length && !row.reason && !row.has_proof) {
          details.append(node('p', 'Состав заказа недоступен.'));
        }
        return details;
      });
      byId('webSalesDetailsList').replaceChildren(...(entries.length ? entries : [node('p', 'За этот период поступлений нет.')]));
      dialog.showModal();
    }

    function render(data, range) {
      const gross = sum(data.payments);
      const returned = sum(data.refunds);
      byId('webSalesDay').textContent = periodLabel(range) + ' · время Нячанга';
      byId('webSalesGross').textContent = money(gross);
      byId('webSalesRefundTotals').hidden = !data.refunds.length;
      byId('webSalesRefunds').textContent = 'Возвраты ' + money(returned);
      byId('webSalesRefunds').onclick = () => showDetails('Возвраты', data.refunds, range);
      byId('webSalesNet').textContent = money(gross - returned);
      report.querySelectorAll('[data-sales-order]').forEach(field => {
        field.textContent = data.orders[field.dataset.salesOrder];
      });
      const methodList = byId('webSalesMethods');
      const focusedMethod = methodList.contains(document.activeElement) ? document.activeElement.dataset.method : null;
      methodList.replaceChildren(...methods.flatMap(([key, label]) => {
        const rows = data.payments.filter(row => row.method === key);
        if (key === 'other' && !rows.length) return [];
        const button = node('button', null, 'work-sales-method');
        button.type = 'button';
        button.dataset.method = key;
        button.setAttribute('aria-haspopup', 'dialog');
        const title = node('span', label);
        title.append(node('small', ordersLabel(orderCount(rows))));
        button.append(title, node('strong', money(sum(rows))));
        button.onclick = () => showDetails(label, rows, range);
        return [button];
      }));
      if (focusedMethod) methodList.querySelector('[data-method="' + focusedMethod + '"]')?.focus({preventScroll: true});
      report.hidden = false;
    }

    async function refresh() {
      const id = locationId();
      if (!visible() || !id || document.hidden) return;
      const day = localDay(period.value === 'yesterday' ? -1 : 0);
      const range = period.value === 'custom' && selection ? selection : {from: day, to: day};
      const key = [id, range.from, range.to].join('/');
      if (inFlight?.key === key) return;
      const request = {key};
      inFlight = request;
      if (displayedKey !== key) {
        report.hidden = true;
        if (dialog.open) dialog.close();
        status.textContent = 'Загружаем продажи…';
      }
      try {
        const data = await api('report', {locationId: id, ...range}, 'cafe-manager-sales');
        if (inFlight !== request || locationId() !== id || !visible()) return;
        render(data, range);
        displayedKey = key;
        status.textContent = '';
      } catch (error) {
        if (inFlight !== request || locationId() !== id || !visible()) return;
        if ([401, 403].includes(error.status)) {
          displayedKey = undefined;
          report.hidden = true;
          if (dialog.open) dialog.close();
        }
        status.textContent = (displayedKey === key ? 'Показаны последние полученные данные. ' : '') + error.message;
      } finally {
        if (inFlight === request) inFlight = undefined;
      }
    }

    period.onchange = () => {
      dates.hidden = period.value !== 'custom';
      if (!dates.hidden) {
        const today = localDay();
        start.max = end.max = today;
        start.value = selection?.from || today;
        end.value = selection?.to || today;
        start.focus();
        return;
      }
      void refresh();
    };
    dates.onsubmit = event => {
      event.preventDefault();
      const from = start.value;
      const to = end.value;
      if (!from || !to || from > to || Date.parse(to) - Date.parse(from) > 30 * 86400000) {
        status.textContent = 'Выберите диапазон до 31 дня. Дата начала должна быть раньше даты окончания или совпадать с ней.';
        return;
      }
      selection = {from, to};
      void refresh();
    };
    return {refresh};
  };
})();
