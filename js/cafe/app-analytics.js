(() => {
  'use strict';
  const panel = document.getElementById('webAppAnalytics');
  const byId = id => document.getElementById(id);
  const period = byId('webAppAnalyticsDays');
  const status = byId('webAppAnalyticsStatus');
  const details = byId('webAppAnalyticsDetails');
  const number = new Intl.NumberFormat('ru');
  const date = new Intl.DateTimeFormat('ru', {day: 'numeric', month: 'short', timeZone: 'Asia/Ho_Chi_Minh'});
  const time = new Intl.DateTimeFormat('ru', {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Ho_Chi_Minh'});
  const groups = {
    dish: 'Открывали карточки', cart: 'Добавляли в корзину',
    category: 'Категории меню', menu: 'Подборки меню', app: 'Разделы приложения'
  };
  const actions = {dish: 'Открыл карточку', cart: 'Добавил в корзину', category: 'Выбрал категорию', menu: 'Открыл подборку', app: 'Открыл раздел'};
  const labels = {
    breakfast: 'Завтраки', soups: 'Супы', mains: 'Горячее', grill: 'Шашлык', salads: 'Салаты',
    bakery: 'Выпечка', desserts: 'Десерты', drinks: 'Напитки', sauces: 'Соусы', other: 'На каждый день',
    combo: 'Комбо', special: 'Готовим для вас', lunch: 'Обеды', dinner: 'Ужины', daily: 'На каждый день',
    'dish-day': 'Блюдо дня', family: 'Для семьи', cooking: 'Сегодня готовим', custom: 'На заказ',
    cafe: 'Кафе', market: 'Маркет', b2b: 'Бизнес', islam: 'Ислам', quran: 'Коран', rent: 'Аренда'
  };
  let active = false;
  let request = 0;
  let loading = false;
  const label = event => ['dish', 'cart'].includes(event.kind) ? event.label : labels[event.target] || event.label;
  function node(tag, text) {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function render(report) {
    const [today] = report.daily;
    const installationCount = key => report.installations ? number.format(report.installations[key]) : '—';
    byId('webAppInstallsTotal').textContent = installationCount('total');
    byId('webAppInstallsPeriod').textContent = installationCount('period');
    for (const field of panel.querySelectorAll('[data-audience-today]')) {
      field.textContent = number.format(today[field.dataset.audienceToday]);
    }
    byId('webAppAnalyticsUnique').textContent = 'Уникальных за период · ' + number.format(report.uniqueVisitors);
    byId('webAppAnalyticsDaily').replaceChildren(...report.daily.map(day => {
      const row = node('tr');
      const heading = node('th', date.format(new Date(day.day)));
      heading.scope = 'row';
      row.append(heading, ...['total', 'new', 'returning', 'regular'].map(key => node('td', number.format(day[key]))));
      return row;
    }));

    const interestGroups = Object.entries(groups).flatMap(([kind, caption]) => {
      const items = report.interests.filter(item => item.kind === kind);
      if (!items.length) return [];
      const card = node('div');
      const list = node('ol');
      list.append(...items.map(item => node('li', label(item) + ' · ' + number.format(item.visitors))));
      card.append(node('h4', caption), list);
      return [card];
    });
    byId('webAppAnalyticsInterests').replaceChildren(...(interestGroups.length ? interestGroups :
      [node('p', 'За выбранный период пока нет данных о просмотрах или добавлениях в корзину.')]));

    const visitorList = byId('webAppAnalyticsVisitors');
    const expanded = new Set([...visitorList.querySelectorAll('details[open]')].map(entry => entry.dataset.visitor));
    const visitors = report.activity.map(person => {
      const entry = node('details');
      entry.dataset.visitor = person.id;
      entry.open = expanded.has(person.id);
      const heading = (person.name || 'Гость') + ' · ' + person.id.slice(0, 8);
      const list = node('ul');
      list.append(...person.events.map(event =>
        node('li', time.format(new Date(event.last_seen_at)) + ' · ' + actions[event.kind] + ' — ' + label(event))));
      const installed = person.installed_at ? ' · Добавил на главный экран' : '';
      entry.append(node('summary', heading + installed),
        node('p', 'Первый визит ' + date.format(new Date(person.first_seen)) +
          ' · Дней с визитами за последние 30 дней: ' + number.format(person.days_active)));
      if (person.installed_at) {
        entry.append(node('p', 'Добавление подтверждено ' + time.format(new Date(person.installed_at))));
      }
      if (person.events.length) entry.append(list);
      return entry;
    });
    visitorList.replaceChildren(...(visitors.length ? visitors :
      [node('p', 'За выбранный период пока нет активности посетителей.')]));
    details.hidden = false;
  }

  async function refresh() {
    if (!active || panel.hidden || document.hidden) return;
    const credential = window.ummaStaffAuth.credential();
    if (!credential) return;
    const revision = ++request;
    const days = Number(period.value);
    loading = true;
    if (details.hidden) status.textContent = 'Загружаем статистику…';
    try {
      const response = await fetch('https://zwzojugspldexyyljwpr.supabase.co/functions/v1/cafe-connect', {
        method: 'POST', headers: {'content-type': 'application/json'},
        body: JSON.stringify({action: 'staffAppAnalytics', initData: credential, days}),
        cache: 'no-store', signal: AbortSignal.timeout(20000)
      });
      const report = await response.json();
      if (!response.ok || !report.ok) throw Error('Analytics unavailable');
      if (revision !== request) return;
      render(report);
      status.textContent = '';
    } catch {
      if (revision === request) status.textContent = 'Не удалось обновить статистику. Нажмите «Обновить» для повторной загрузки.';
    } finally {
      if (revision === request) loading = false;
    }
  }
  document.addEventListener('umma:staff-ready', event => {
    panel.hidden = event.detail?.user?.role !== 'super_admin';
    details.hidden = true;
    byId('webAppInstallsTotal').textContent = '—';
    byId('webAppInstallsPeriod').textContent = '—';
    ++request;
    loading = false;
  });
  document.addEventListener('umma:staff-tab', event => {
    active = event.detail === 'overview' && (!document.body.classList.contains('work-owner') || byId('webOverview').dataset.ownerPage === 'analytics');
    if (active && !loading) void refresh();
  });
  period.addEventListener('change', () => {
    details.hidden = true;
    byId('webAppInstallsPeriod').textContent = '—';
    void refresh();
  });
  byId('webOverviewRefresh').addEventListener('click', refresh);
  document.addEventListener('visibilitychange', () => { if (!loading) void refresh(); });
  window.addEventListener('online', () => { if (!loading) void refresh(); });
  window.setInterval(() => { if (!loading) void refresh(); }, 60000);
})();
