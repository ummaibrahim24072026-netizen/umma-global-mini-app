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
    if (!input || input.deliveryPhone) return;
    // Public checkout and profile share a real two-part field; keep the older
    // staff/Telegram markup compatible without changing its layout.
    const splitRow = input.closest('.delivery-phone-row');
    const split = Boolean(splitRow);
    const select = splitRow?.querySelector('select') || document.createElement('select');
    select.className = 'delivery-phone-country';
    if (!split) {
      const area = input.closest('label');
      const row = document.createElement('div');
      row.className = 'delivery-phone-row';
      area.before(row);
      row.append(select, area);
    }

    function render() {
      const locale = document.documentElement.lang || 'en';
      let display;
      try { display = new Intl.DisplayNames([locale], {type:'region'}); }
      catch { display = new Intl.DisplayNames(['en'], {type:'region'}); }
      const selected = select.value || 'VN';
      const names = getCountries().map(code => [code, display.of(code) || code])
        .sort((a, b) => a[1].localeCompare(b[1], locale));
      select.replaceChildren(...names.map(([code, name]) =>
        new Option('+' + getCountryCallingCode(code) + ' · ' + name, code)));
      select.value = selected;
      select.setAttribute('aria-label', label('Код страны телефона', 'Phone country code', 'Mã quốc gia của số điện thoại'));
      input.placeholder = split ? label('Номер телефона', 'Phone number', 'Số điện thoại') : '+' + getCountryCallingCode(selected);
    }

    const clearError = () => input.setCustomValidity('');
    function syncCountry() {
      const explicit = /^\s*(\+|00)/.test(input.value);
      if (!explicit && !split) return;
      const phone = normalize(input.value, select.value);
      if (!phone) return;
      // Autofill sometimes drops the '+' from a complete international number.
      // Strip a calling code only when the parser confirms the identical E.164 number.
      if (!explicit && input.value.replace(/\D/g,'') !== phone.countryCallingCode + phone.nationalNumber) return;
      if (phone.country) select.value = phone.country;
      if (split && phone.country) input.value = phone.nationalNumber;
      if (!split) input.placeholder = '+' + getCountryCallingCode(select.value);
    }

    function setPhoneValue(value, country = 'VN') {
      clearError();
      select.value = getCountries().includes(country) ? country : 'VN';
      input.value = String(value || '').trim();
      const phone = normalize(input.value, select.value);
      if (phone && split && phone.country) {
        select.value = phone.country;
        input.value = phone.nationalNumber;
      } else syncCountry();
    }
    input.setPhoneValue = setPhoneValue;
    input.normalizedPhone = () => {
      const phone = normalize(input.value, select.value);
      return phone && (!split || phone.country) ? phone.number : null;
    };
    input.addEventListener('input', () => { clearError(); syncCountry(); });
    select.addEventListener('change', () => {
      clearError();
      if (!split) input.placeholder = '+' + getCountryCallingCode(select.value);
      // A country change is also a user edit for profile save and delivery prefill.
      input.dispatchEvent(new Event('input', {bubbles:true}));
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
      const number = input.normalizedPhone();
      if (number) return number;
      const hint = label('Проверьте код страны и номер телефона.', 'Check the country code and phone number.', 'Kiểm tra mã quốc gia và số điện thoại.');
      input.setCustomValidity(hint);
      input.reportValidity();
      throw Error(hint);
    };
  }

  window.ummaDeliveryPhone = {normalize};
  for (const id of ['deliveryPhone', 'profileDeliveryPhone', 'cafeCustomerPhone', 'posDeliveryPhone']) attach(document.getElementById(id));
})();
