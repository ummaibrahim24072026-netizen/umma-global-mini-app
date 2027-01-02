(() => {
  'use strict';

  const methods = [
    ['qr', 'QR Vietcombank'],
    ['cash', 'Наличные'],
    ['transfer', 'Переводы'],
    ['usdt', 'USDT'],
    ['other', 'Другие'],
  ];
  const methodNames = new Map([
    ...methods,
    ['cash', 'Наличные на стойке'],
    ['courier', 'Наличные курьеру'],
  ]);
  const paymentsPerPage = 12;
  const ownerMode = () => document.body.classList.contains('work-owner');
  const paymentGroup = method => method === 'courier' && !ownerMode() ? 'cash' : methodNames.has(method) ? method : 'other';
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
    const methodList = byId('webSalesMethods');
    const search = byId('webSalesSearch');
    const allPayments = byId('webSalesAll');
    const payments = byId('webSalesPayments');
    const more = byId('webSalesMore');
    const cashCard = byId('webDailyCash');
    const cashEdit = byId('webDailyCashEdit');
    const cashForm = byId('webDailyCashForm');
    const cashStatus = byId('webDailyCashStatus');
    const cashFields = [...cashCard.querySelectorAll('[data-cash-value]')];
    let selection, inFlight, displayedKey, reportSignature, currentReport;
    let cashBalance, cashContext, cashDraft;
    const cashState = byId('webDailyCashState');
    const cashWarning = byId('webDailyCashSavedWarning');
    const cashSmall = byId('webDailyCashConfirmSmall');
    const cashSmallMessage = byId('webDailyCashSmallMessage');
    const opening = cashForm.elements.openingVnd;
    const evening = [cashForm.elements.closingVnd, cashForm.elements.carryVnd];
    const correct = byId('drawerCorrect');
    const counterCash = () => sum((currentReport?.payments || []).filter(row =>
      row.method === 'cash' && (!row.currency || row.currency === 'VND')));
    const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '') + money(Math.abs(n));
    function previewDrawer({openingVnd, closingVnd, carryVnd}) {
      const lines = [];
      if (openingVnd != null && closingVnd != null)
        lines.push('Разница с расчётом  ' + signed(closingVnd - openingVnd - counterCash()));
      if (closingVnd != null && carryVnd != null)
        lines.push(carryVnd > closingVnd ? 'Остаток превышает наличные' : 'К инкассации  ' + money(closingVnd - carryVnd));
      byId('drawerPreview').textContent = lines.join('\n');
    }
    const smallVnd = n => Number.isInteger(n) && n > 0 && n < 1000;
    const cashValues = () => Object.fromEntries(cashFields.map(field => {
      const name = field.dataset.cashValue;
      const input = cashForm.elements.namedItem(name);
      return [name, input.value === '' ? null : input.valueAsNumber];
    }));
    const amountPreview = () => {
      const values = cashValues();
      for (const [name, value] of Object.entries(values)) {
        const out = cashForm.querySelector('[data-cash-preview="' + name + '"]');
        out.textContent = Number.isInteger(value) && value >= 0 ? money(value) : 'Не указано';
      }
      previewDrawer(values);
      const small = Object.values(values).filter(smallVnd);
      cashSmall.hidden = !small.length;
      cashSmallMessage.textContent = small.length ? 'Проверьте сумму меньше 1 000 ₫: ' + small.map(money).join(', ') + '.' : '';
      if (!small.length) cashForm.elements.confirmSmall.checked = false;
      return values;
    };
    cashForm.addEventListener('input', event => {
      if (event.target.name !== 'confirmSmall') {cashForm.elements.confirmSmall.checked = false; amountPreview();}
    });
    let cashSaving = false;
    const placed = byId('ownerPlacedOrders'), placedFilter = byId('ownerPlacedFilter'), placedMethod = byId('ownerPlacedMethod'), placedSearch=byId('ownerPlacedSearch'), placedList=byId('ownerPlacedList'), placedMore=byId('ownerPlacedMore');
    let placedShown=10;
    function renderPlaced(){
      if(!placed || !ownerMode() || !currentReport)return;
      placed.hidden=false;
      byId('ownerPlacedValue').textContent=currentReport.orders?.order_value==null?'—':money(currentReport.orders.order_value);
      if(!Array.isArray(currentReport.orderRows)){
        byId('ownerPlacedStatus').textContent='Подробный список пока недоступен. Подтверждённые оплаты показаны ниже.';
        placedList.replaceChildren();placedMore.hidden=true;return;
      }
      const q=placedSearch.value.trim().replace(/^№\s*/,'');
      const method=placedMethod.value, filter=placedFilter.value;
      const orderState=r=>r.status==='cancelled'?'cancelled':r.payment_status;
      const rows=currentReport.orderRows.filter(r=>(filter==='all'||filter===orderState(r))&&
        (method==='all'||(r.receipts||[]).some(p=>p.method===method))&&(!q||String(r.order_number).includes(q)));
      const open=new Set([...placedList.querySelectorAll('details[open]')].map(d=>d.dataset.orderId));
      placedList.replaceChildren(...rows.slice(0,placedShown).map(r=>{
        const d=node('details',null,'work-sales-entry'); d.dataset.orderId=r.order_id;d.open=open.has(r.order_id);
        const head=node('summary'), left=node('span','№'+r.order_number,'work-sales-entry-order');
        const label={paid:'Оплачен',pending:'Ждёт оплаты',cancelled:'Отменён',refunded:'Возврат'}[orderState(r)]||'Статус требует проверки';
        const names=[...new Set((r.receipts||[]).map(p=>methodNames.get(p.method)||'Другой способ'))];
        left.append(node('small',[paymentTime.format(new Date(r.at)),label,...names].join(' · ')));
        head.append(left,node('strong',money(r.total_vnd)));d.append(head);
        d.append(node('p','Подтверждённые оплаты: '+money(sum(r.receipts||[]))));
        for(const receipt of r.receipts||[])d.append(node('p',(methodNames.get(receipt.method)||'Другой способ')+' · '+money(receipt.amount_vnd)));
        if(Number(r.refunded_vnd)>0)d.append(node('p','Возвращено: '+money(r.refunded_vnd)));
        if(r.items?.length){const items=node('ul');items.append(...r.items.map(i=>node('li',i.quantity+' × '+i.name+' · '+money(i.total))));d.append(items);}
        return d;
      }));
      byId('ownerPlacedStatus').textContent=rows.length?'Найдено: '+rows.length:'Нет заказов по выбранным фильтрам.';
      placedMore.hidden=rows.length<=placedShown;
    }
    if(placed){placedFilter.onchange=placedMethod.onchange=placedSearch.oninput=()=>{placedShown=10;renderPlaced();};
      placedMore.onclick=()=>{placedShown+=10;renderPlaced();};}
    let activeMethod = 'all';
    let shown = paymentsPerPage;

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

    function paymentEntry(row, refund = false) {
      const details = node('details', null, 'work-sales-entry');
      details.dataset.paymentId = row.id ?? row.order_id;
      const summary = node('summary');
      const title = node('span', '№' + row.order_number, 'work-sales-entry-order');
      const metadata = [paymentTime.format(new Date(row.at))];
      if (!refund) metadata.push(methodNames.get(row.method) ?? 'Другой способ');
      if (row.bank) metadata.push(row.bank);
      if (row.currency && row.original_amount != null)
        metadata.push(number.format(row.original_amount) + ' ' + row.currency);
      title.append(node('small', metadata.join(' · ')));
      summary.append(title, node('strong', money(row.amount_vnd)));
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
      if (!row.items?.length && !row.reason && !row.has_proof)
        details.append(node('p', 'Состав заказа недоступен.'));
      return details;
    }

    function showRefunds(rows, range) {
      byId('webSalesDetailsTitle').textContent = 'Возвраты';
      byId('webSalesDetailsPeriod').textContent = periodLabel(range);
      byId('webSalesDetailsList').replaceChildren(...rows.map(row => paymentEntry(row, true)));
      dialog.showModal();
    }

    function updateMethodButtons() {
      allPayments.setAttribute('aria-pressed', String(activeMethod === 'all'));
      methodList.querySelectorAll('[data-method]').forEach(button => {
        button.setAttribute('aria-pressed', String(button.dataset.method === activeMethod));
      });
    }

    function renderPayments({append = false} = {}) {
      if (!currentReport) return;
      const query = search.value.trim().replace(/^№\s*/, '');
      const rows = currentReport.payments.filter(row =>
        (activeMethod === 'all' || paymentGroup(row.method) === activeMethod) &&
        (!query || String(row.order_number).includes(query)));
      const open = new Set([...payments.querySelectorAll('details[open]')].map(entry => entry.dataset.paymentId));
      const first = append ? payments.childElementCount : 0;
      const entries = rows.slice(first, shown).map(row => {
        const entry = paymentEntry(row);
        entry.open = open.has(entry.dataset.paymentId);
        return entry;
      });
      if (append) payments.append(...entries);
      else payments.replaceChildren(...entries);
      more.hidden = rows.length <= shown;
      byId('webSalesPaymentStatus').textContent = rows.length
        ? ''
        : query ? 'Оплаченный заказ с таким номером не найден.' : 'За этот период оплат нет.';
    }

    function selectMethod(method) {
      if (method === activeMethod) return;
      activeMethod = method;
      shown = paymentsPerPage;
      updateMethodButtons();
      renderPayments();
    }

    methodList.onclick = event => {
      const button = event.target.closest('[data-method]');
      if (button) {
        selectMethod(button.dataset.method);
        const history=payments.closest('details.owner-payment-history');
        if (history) {history.open=true;if(document.body.classList.contains('work-owner'))history.scrollIntoView?.({block:'start',behavior:'smooth'});}
      }
    };
    allPayments.onclick = () => selectMethod('all');
    search.oninput = () => {
      shown = paymentsPerPage;
      renderPayments();
    };
    more.onclick = () => {
      const previousCount = payments.childElementCount;
      shown += paymentsPerPage;
      renderPayments({append: true});
      payments.children[previousCount]?.querySelector('summary')?.focus();
    };

    function closeCashForm() {
      cashDraft = undefined;
      cashForm.hidden = true;
      cashEdit.setAttribute('aria-expanded', 'false');
    }

    function renderCash(balance, range) {
      cashBalance = balance;
      cashCard.hidden = range.from !== range.to || !balance;
      cashEdit.hidden = !balance?.canEdit;
      const closed = balance?.closingVnd != null;
      const started = !!balance?.revision;
      correct.hidden = !balance?.canEdit || !started || closed;
      cashEdit.textContent = closed ? 'Исправить суммы' : started ? 'Закрыть смену' : 'Открыть смену';
      if (balance) {
        const suggested = !started && balance.openingVnd != null;
        const expected = started ? balance.openingVnd + counterCash() : null;
        byId('drawerDay').textContent = periodLabel(range);
        byId('drawerOpening').textContent = suggested ? 'Остаток со вчера' : 'На начало дня';
        byId('drawerLabel').textContent = closed ? 'Пересчитано до инкассации' :
          started ? 'По расчёту · начало + продажи' : 'Принято за день · VND';
        byId('drawerTotal').textContent = money(closed ? balance.closingVnd : expected ?? counterCash());
        cashState.textContent = closed ? 'Смена закрыта' : started ? 'Смена открыта' :
          suggested ? 'Начало смены ещё не подтверждено. Сверьте остаток со вчера.' : 'Смена не открыта. Укажите остаток до продаж.';
        const delta = byId('drawerDelta');
        if (closed) {
          byId('drawerExpected').textContent = money(expected);
          delta.textContent = signed(balance.closingVnd - expected);
          delta.parentElement.classList.toggle('drawer-check', balance.closingVnd !== expected);
        }
        byId('drawerOpening').parentElement.hidden = balance.openingVnd == null;
        for (const row of cashCard.querySelectorAll('[data-closed-row]')) row.hidden = !closed;
        if (cashDraft) previewDrawer(cashValues());
        const suspicious = [balance.openingVnd,balance.closingVnd,balance.carryVnd].filter(smallVnd);
        cashWarning.hidden = !suspicious.length;
        cashWarning.textContent = suspicious.length ? 'Указано менее 1 000 ₫ (' + suspicious.map(money).join(', ') + '). Убедитесь, что это донги, а не тысячи.' : '';
        const rows = currentReport?.payments || [];
        const native = row => !row.currency || row.currency === 'VND';
        byId('webDailyCashCounter').textContent = money(counterCash());
        byId('webDailyCashCourier').textContent = money(sum(rows.filter(row => row.method === 'courier' && native(row))));
        byId('webDailyCashRemoved').textContent = balance.closingVnd != null && balance.carryVnd != null ? money(balance.closingVnd - balance.carryVnd) : '—';
      }

      for (const field of cashFields) {
        const value = balance?.[field.dataset.cashValue];
        field.textContent = value == null ? '—' : money(value);
      }
    }

    cashEdit.onclick = () => editDrawer(false);
    correct.onclick = () => editDrawer(true);
    function editDrawer(correctOpening) {
      if (cashSaving || !cashBalance?.canEdit) return;
      if (cashDraft) {
        closeCashForm();
        return;
      }
      const closed = cashBalance.closingVnd != null;
      const closing = !closed && !!cashBalance.revision && !correctOpening;
      opening.parentElement.hidden = closing;
      for (const input of evening) {
        input.parentElement.hidden = !closed && !closing;
        input.required = closed || closing;
      }
      cashForm.querySelector('[type=submit]').textContent = closing ? 'Подтвердить закрытие' :
        cashBalance.revision ? 'Сохранить изменения' : 'Подтвердить открытие';
      cashDraft = {...cashContext, revision: cashBalance.revision};
      for (const field of cashFields) {
        const name = field.dataset.cashValue;
        cashForm.elements.namedItem(name).value = cashBalance[name] ?? '';
      }
      cashStatus.textContent = '';
      cashForm.elements.confirmSmall.checked = false;
      amountPreview();
      cashForm.hidden = false;
      cashEdit.setAttribute('aria-expanded', 'true');
      (closing ? evening[0] : opening).focus();
    };

    byId('webDailyCashCancel').onclick = () => {
      closeCashForm();
      cashStatus.textContent = '';
      cashEdit.focus();
    };

    cashForm.onsubmit = async event => {
      event.preventDefault();
      if (!cashDraft || cashSaving || !cashForm.reportValidity()) return;
      const values = amountPreview();
      if (Object.values(values).some(smallVnd) && !cashForm.elements.confirmSmall.checked) {
        cashStatus.textContent = 'Подтвердите небольшую сумму в донгах или исправьте её.';
        cashForm.elements.confirmSmall.focus();
        return;
      }
      if ((values.closingVnd === null) !== (values.carryVnd === null) || values.carryVnd > values.closingVnd) {
        cashStatus.textContent = 'Укажите обе вечерние суммы. Остаток на завтра должен быть не больше суммы на конец дня.';
        return;
      }
      if (locationId() !== cashDraft.id || (period.value !== 'custom' &&
          cashDraft.range.from !== localDay(period.value === 'yesterday' ? -1 : 0))) {
        closeCashForm();
        void refresh();
        return;
      }
      const draft = cashDraft;
      cashSaving = true;
      cashEdit.disabled = true;
      [...cashForm.elements].forEach(element => { element.disabled = true; });
      cashStatus.textContent = 'Сохраняем…';
      try {
        const data = await api('saveDailyCash', {
          locationId: draft.id, ...draft.range, ...values, revision: draft.revision,
        }, 'cafe-manager-sales');
        if (cashDraft !== draft) return;
        inFlight = undefined;
        reportSignature = undefined;
        renderCash(data.dailyCash, draft.range);
        closeCashForm();
        cashStatus.textContent = 'Суммы сохранены.';
        setTimeout(() => { if (cashStatus.textContent === 'Суммы сохранены.') cashStatus.textContent = ''; }, 3000);
      } catch (error) {
        if (cashDraft !== draft) return;
        cashStatus.textContent = error.message;
        if (error.status === 409) {
          inFlight = undefined;
          closeCashForm();
          void refresh();
        }
      } finally {
        cashSaving = false;
        cashEdit.disabled = false;
        [...cashForm.elements].forEach(element => { element.disabled = false; });
        if (cashContext?.key === draft.key && cashForm.hidden && visible()) cashEdit.focus();
      }
    };

    function render(data, range) {
      currentReport = data;
      const gross = sum(data.payments);
      const returned = sum(data.refunds);
      byId('webSalesDay').textContent = periodLabel(range);
      byId('webSalesGross').textContent = money(gross);
      byId('webSalesPaidCount').textContent = 'Оплачено: ' + ordersLabel(orderCount(data.payments));
      const totalRow=report.querySelector('.work-sales-secondary [data-sales-order=total]')?.closest('div');
      if(totalRow)totalRow.hidden=false;
      byId('webSalesRefundTotals').hidden = !data.refunds.length;
      byId('webSalesRefunds').textContent = 'Возвраты ' + money(returned);
      byId('webSalesRefunds').onclick = () => showRefunds(data.refunds, range);
      byId('webSalesNet').textContent = money(gross - returned);
      report.querySelectorAll('[data-sales-order]').forEach(field => {
        field.textContent = data.orders[field.dataset.salesOrder] ?? '—';
      });
      const focusedMethod = methodList.contains(document.activeElement) ? document.activeElement.closest('[data-method]')?.dataset.method : null;
      const displayedMethods = ownerMode() ? [['qr','QR Vietcombank'],['cash','Наличные на стойке'],['transfer','Переводы без QR'],['courier','Наличные курьеру'],['usdt','USDT'],['other','Другие']] : methods;
      methodList.replaceChildren(...displayedMethods.flatMap(([key, label]) => {
        const rows = data.payments.filter(row => paymentGroup(row.method) === key);
        if (['other','courier'].includes(key) && !rows.length && activeMethod !== key) return [];
        const button = node('button', null, 'work-sales-method');
        button.type = 'button';
        button.dataset.method = key;
        button.setAttribute('aria-controls', 'webSalesPayments');
        button.append(node('span', label), node('strong', money(sum(rows))), node('small', ordersLabel(orderCount(rows))));
        return [button];
      }));
      updateMethodButtons();
      if (focusedMethod)
        methodList.querySelector('[data-method="' + focusedMethod + '"]')?.focus({preventScroll: true});
      renderCash(data.dailyCash, range);
      renderPlaced();
      renderPayments();
      report.hidden = false;
    }

    async function refresh() {
      const id = locationId();
      if (!visible() || !id || document.hidden) return;
      const day = localDay(period.value === 'yesterday' ? -1 : 0);
      const range = period.value === 'custom' && selection ? selection : {from: day, to: day};
      drawerDate.max = localDay();
      drawerDate.value = range.from === range.to ? range.from : '';
      const key = [id, range.from, range.to].join('/');
      if (inFlight?.key === key) return;
      const request = {key};
      inFlight = request;
      if (cashContext?.key !== key) {
        cashContext = {key, id, range};
        closeCashForm();
        cashStatus.textContent = '';
      }
      if (displayedKey !== key) {
        report.hidden = true;
        if (dialog.open) dialog.close();
        status.textContent = 'Загружаем продажи…';
      }
      try {
        const data = await api('report', {locationId: id, ...range}, 'cafe-manager-sales');
        if (inFlight !== request || locationId() !== id || !visible()) return;
        const signature = JSON.stringify(data);
        if (displayedKey !== key) {
          shown = paymentsPerPage;
          search.value = '';
          if(placed){placedShown=10;placedFilter.value=placedMethod.value='all';placedSearch.value='';}
          activeMethod = 'all';
        }
        if (displayedKey !== key || reportSignature !== signature) render(data, range);
        reportSignature = signature;
        displayedKey = key;
        status.textContent = '';
      } catch (error) {
        if (inFlight !== request || locationId() !== id || !visible()) return;
        if ([401, 403].includes(error.status)) {
          closeCashForm();
          displayedKey = undefined;
          report.hidden = true;
          if (dialog.open) dialog.close();
        }
        status.textContent = (displayedKey === key ? 'Показаны последние полученные данные. ' : '') + error.message;
      } finally {
        if (inFlight === request) inFlight = undefined;
      }
    }

    const drawerDate = byId('drawerDate');
    drawerDate.onchange = () => {
      const day = drawerDate.value;
      if (!day || day > localDay()) {
        drawerDate.value = cashContext?.range.from || localDay();
        return;
      }
      setRange({from: day, to: day});
      void refresh();
    };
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
    // Owner home always refers to today's Nha Trang calendar day, independently of report period.
    // Read-only, visible-tab only; no extra poll of full report on each 15-second order refresh.
    const home = byId('ownerHome');
    let homeKey, homeFlight, homeLoadedAt = 0, homeAttemptAt = 0;
    function setHomeValues(values = {}) {
      if (!home) return;
      for (const field of home.querySelectorAll('[data-owner-money]')) {
        const key = field.dataset.ownerMoney;
        const value = values[key];
        field.textContent = value == null ? '—' : ['orders','paid'].includes(key) ? String(value) : money(value);
      }
      for (const key of ['courier','other']) {
        home.querySelector('[data-owner-pay-row="'+key+'"]').hidden = !values[key];
      }
      const refundRow = byId('ownerRefundRow');
      refundRow.hidden = values.gross == null || values.gross === values.net;
      for (const segment of home.querySelectorAll('[data-owner-bar]')) {
        const share = values.gross > 0 ? Math.max(0,values[segment.dataset.ownerBar]||0)/values.gross : 0;
        segment.style.flexGrow = String(share);
        segment.hidden = share === 0;
      }
      byId('ownerPaymentBar').hidden = !(values.gross > 0);
    }
    function clearHome() {
      homeKey = undefined; homeFlight = undefined; homeLoadedAt = 0; homeAttemptAt = 0;
      setHomeValues();
      if(home)byId('ownerFinanceStatus').textContent = 'Загрузка финансов…';
    }
    async function refreshHome({force=false}={}) {
      if (!home || home.hidden || document.hidden || !document.body.classList.contains('work-owner')) return;
      const id = locationId(), day = localDay();
      if (!id) return;
      const key = id + '/' + day;
      byId('ownerDayLabel').textContent = 'Сегодня · ' + dateLabel.format(new Date(day));
      if (homeKey !== key) {clearHome();homeKey=key;}
      if (homeFlight || (!force && Date.now()-homeLoadedAt < 90000) || (!force && Date.now()-homeAttemptAt < 30000)) return;
      const request = {key};homeFlight = request;homeAttemptAt=Date.now();
      try {
        const data = await api('report', {locationId:id,from:day,to:day}, 'cafe-manager-sales');
        if (homeFlight !== request || locationId() !== id || localDay() !== day || home.hidden) return;
        const rows = data.payments;
        if (!Array.isArray(rows) || !Array.isArray(data.refunds) || !Number.isFinite(Number(data.orders?.total)))
          throw Error('Не удалось прочитать финансовую сводку.');
        const gross = sum(rows);
        const values = {gross,net:gross-sum(data.refunds),paid:orderCount(rows),
          qr:0,cash:0,transfer:0,courier:0,other:0};
        for(const row of rows) {
          const method = ['qr','cash','transfer','courier'].includes(row.method) ? row.method : 'other';
          values[method] += Number(row.amount_vnd);
        }
        values.bank=values.qr+values.transfer;
        if(Object.values(values).some(value=>!Number.isFinite(value)))throw Error('Не удалось прочитать финансовую сводку.');
        setHomeValues(values);
        homeLoadedAt=Date.now();
        byId('ownerFinanceStatus').textContent='Обновлено в '+new Intl.DateTimeFormat('ru-RU',{timeZone:zone,hour:'2-digit',minute:'2-digit'}).format(new Date());
      } catch(error) {
        if (homeFlight!==request || locationId()!==id || home.hidden) return;
        if ([401,403].includes(error.status)) {setHomeValues();homeLoadedAt=0;}
        byId('ownerFinanceStatus').textContent = homeLoadedAt ? 'Не обновлено · последние полученные данные' : 'Финансы недоступны · нажмите «Обновить»';
        // Avoid tight retries even when the service is temporarily unavailable.

      } finally {if (homeFlight===request)homeFlight=undefined;}
    }
    function setRange(range){
      if(!range?.from||!range?.to)return;
      selection={from:range.from,to:range.to};
      period.value=range.from===range.to&&range.from===localDay()?'today':range.from===range.to&&range.from===localDay(-1)?'yesterday':'custom';
      dates.hidden=period.value!=='custom';
      start.value=range.from;end.value=range.to;
    }
    return {refresh,refreshHome,clearHome,setRange};
  };
})();
