(() => {
  'use strict';
  const {getCountries, getCountryCallingCode, parsePhoneNumberFromString} = window.libphonenumber;
  const normalize = (value, country = 'VN') => {
    const raw = String(value || '').trim().replace(/^00/, '+');
    if (!/^[+\d\s().-]+$/.test(raw)) return null;
    const phone = parsePhoneNumberFromString(raw, {defaultCountry: country, extract: false});
    return phone?.isValid() ? phone : null;
  };
  const label = (ru, en, vi) => ({ru, en, vi})[(window.ummaMenuI18n || window.ummaI18n)?.language || document.documentElement.lang] || en;

  function attach(input) {
    if (!input) return;
    const select = document.createElement('select');
    select.className = 'delivery-phone-country';
    const area = input.closest('label');
    const row = document.createElement('div');
    row.className = 'delivery-phone-row';
    area.before(row);
    row.append(select, area);

    function render() {
      const locale = document.documentElement.lang || 'en';
      const display = new Intl.DisplayNames([locale], {type: 'region'});
      const selected = select.value || 'VN';
      const names = getCountries().map(code => [code, display.of(code)])
        .sort((a, b) => a[1].localeCompare(b[1], locale));
      select.replaceChildren(...names.map(([code, name]) =>
        new Option(name + ' (+' + getCountryCallingCode(code) + ')', code, code === 'VN')));
      select.value = selected;
      select.setAttribute('aria-label', label('Код страны телефона', 'Phone country code', 'Mã quốc gia của số điện thoại'));
      input.placeholder = '+' + getCountryCallingCode(selected);
    }

    function syncCountry() {
      if (!/^\s*(\+|00)/.test(input.value)) return;
      const code = normalize(input.value)?.country;
      if (code) {
        select.value = code;
        input.placeholder = '+' + getCountryCallingCode(code);
      }
    }

    const clearError = () => input.setCustomValidity('');
    input.addEventListener('input', () => { clearError(); syncCountry(); });
    select.addEventListener('change', () => {
      clearError();
      input.placeholder = '+' + getCountryCallingCode(select.value);
      input.focus();
    });
    window.addEventListener('umma-menu:languagechange', render);
    window.addEventListener('umma:languagechange', render);
    const syncDisabled = () => { select.disabled = input.disabled; };
    new MutationObserver(syncDisabled).observe(input, {attributes: true, attributeFilter: ['disabled']});
    syncDisabled();
    render();
    syncCountry();
    input.deliveryPhone = () => {
      if (!input.value.trim() && !input.required) return '';
      const phone = normalize(input.value, select.value);
      if (phone) return phone.number;
      const hint = label('Проверьте код страны и номер телефона.', 'Check the country code and phone number.', 'Kiểm tra mã quốc gia và số điện thoại.');
      input.setCustomValidity(hint);
      input.reportValidity();
      throw Error(hint);
    };
  }

  window.ummaDeliveryPhone = {normalize};
  for (const id of ['deliveryPhone', 'cafeCustomerPhone', 'posDeliveryPhone']) attach(document.getElementById(id));
})();
