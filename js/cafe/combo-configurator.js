(() => {
  "use strict";
  const groupLabels = {drink:"Напитки", sauce:"Соусы", filling:"Начинка", other:"Выберите вариант"};
  const unitLabels = {g:"г",ml:"мл",pcs:"шт."};
  const hasStock = option => Number(option.availablePortions) >= Number(option.portions);

  function defaults(config) {
    return {
      choices:Object.fromEntries(config.groups.map(group => {
        const preferred = group.options.find(option => option.id === group.defaultId && hasStock(option));
        return [group.id, (preferred || group.options.find(hasStock) || group.options[0]).id];
      })),
      extras:{},
    };
  }

  function quote(config, selection) {
    if (!selection || !config) return null;
    const components = [...config.fixed];
    for (const group of config.groups) {
      const option = group.options.find(row => row.id === selection.choices[group.id]);
      if (!option) return null;
      components.push(option);
    }
    const reference = components.reduce((sum, option) => sum + Number(option.priceVnd), 0);
    const surcharge = components.reduce((sum, option) => sum + Number(option.surchargeVnd || 0), 0);
    const discountBasisPoints = Math.round(Number(config.discount) * 100);
    const discounted = Math.round((reference - surcharge) * (10000 - discountBasisPoints) / 10000);
    const subtotal = config.mode === "percent" ? discounted + surcharge : Number(config.basePriceVnd) + surcharge;
    if (!Number.isSafeInteger(subtotal) || subtotal < 1) return null;
    let extrasVnd = 0;
    const exclusiveGroups = new Set();
    for (const [id, quantity] of Object.entries(selection.extras)) {
      const option = config.extras.find(row => row.id === id);
      if (!option || !Number.isInteger(quantity) || quantity < 1 || quantity > (option.maxQuantity || 1)) return null;
      if (option.exclusiveGroup) {
        if (quantity!==1 || exclusiveGroups.has(option.exclusiveGroup)) return null;
        exclusiveGroups.add(option.exclusiveGroup);
      }
      extrasVnd += option.surchargeVnd * quantity;
      components.push({...option, extra:true, quantity, amount:option.amount * quantity, portions:option.portions * quantity,
        pieceCount:option.pieceCount ? option.pieceCount * quantity : null});
    }
    const demand = new Map();
    for (const option of components) {
      const portions = Math.round(option.portions * 1000);
      const available = Math.round(option.availablePortions * 1000);
      const previous = demand.get(option.productId);
      demand.set(option.productId, {
        portions:(previous?.portions || 0) + portions,
        available:Math.min(previous?.available ?? available, available),
      });
    }
    const available = Math.min(99, ...[...demand.values()].map(row => Math.floor(row.available / row.portions)));
    const savingVnd = Math.max(0, reference - subtotal);
    return {comboComponents:components, available, price_vnd:subtotal + extrasVnd, separatePriceVnd:reference,
      savingVnd, savingPercent:reference > 0 ? Math.round(savingVnd * 1000 / reference) / 10 : 0,
      comboBaseVnd:subtotal, extrasVnd};
  }

  function lineKey(productId,selection) {
    const pairs = object => Object.entries(object).sort(([left],[right]) => left.localeCompare(right));
    return productId + "~combo~" + encodeURIComponent(JSON.stringify([pairs(selection.choices),pairs(selection.extras)]));
  }

  function label(option, view) {
    return view.name(option) + " · " + view.number(option.amount) + " " + view.t(unitLabels[option.unit]) +
      (option.pieceCount && option.unit !== "pcs" ? " (" + view.number(option.pieceCount) + " " + view.t("шт.") + ")" : "");
  }

  function summary(value, view) {
    const reference = view.escape(view.money(value.separatePriceVnd));
    return '<div class="storefront-combo-pricing"><div><span>' + view.escape(view.t("Стоимость тех же порций")) +
      '</span>' + (value.savingVnd > 0 ? '<s>' + reference + '</s>' : '<strong>' + reference + '</strong>') + '</div>' +
      '<div><span>' + view.escape(view.t("Цена комбо")) + '</span><strong>' + view.escape(view.money(value.comboBaseVnd)) + '</strong></div>' +
      (value.savingVnd > 0 ? '<p class="storefront-combo-saving">' +
       view.escape(view.t("Выгода {amount}",{amount:view.money(value.savingVnd)}) + " (" + view.number(value.savingPercent) + "%)") + '</p>' : '') +
      (value.extrasVnd ? '<div><span>' + view.escape(view.t("Дополнения")) + '</span><strong>' + view.escape(view.money(value.extrasVnd)) +
       '</strong></div>' : '') + '</div>';
  }

  function optionPhoto(option, view) {
    const photo = view.photo?.(option);
    if (!photo) return '';
    const crop = photo.crop ? ' storefront-combo-thumb-' + view.escape(photo.crop) : '';
    return '<span class="storefront-combo-thumb' + crop + '"><img src="' +
      view.escape(photo.src) + '" alt="" loading="lazy" decoding="async"></span>';
  }

  function groupControl(group, selection, view) {
    const {escape, t, money} = view;
    const heading = escape(t(groupLabels[group.kind]));
    const groupId = escape(group.id);
    const options = group.options.map(option => {
      const id = escape(option.id);
      const disabled = hasStock(option) ? '' : ' disabled';
      const selected = selection.choices[group.id] === option.id;
      const surcharge = Number(option.surchargeVnd || 0);
      const caption = escape(label(option, view) + (surcharge ? ' +' + money(surcharge) : ''));
      if (!view.customer) {
        return '<option value="' + id + '"' + disabled + (selected ? ' selected' : '') + '>' + caption + '</option>';
      }
      return '<label class="storefront-combo-choice"><input type="radio" name="combo-' + groupId +
        '" data-combo-choice="' + groupId + '" value="' + id + '"' + disabled + (selected ? ' checked' : '') + '>' +
        optionPhoto(option, view) + '<span>' + caption + '</span></label>';
    }).join('');
    return view.customer
      ? '<fieldset class="storefront-combo-choices"><legend>' + heading + '</legend>' + options + '</fieldset>'
      : '<p class="storefront-combo-field"><label>' + heading +
        ' <select data-combo-choice="' + groupId + '">' + options + '</select></label></p>';
  }

  function mount(container, config, selection, view, save) {
    const {escape, t, money} = view;
    const priceMarkup = '<div data-combo-price aria-live="polite"></div>';
    container.innerHTML = (view.customer ? priceMarkup : '') +
      (config.fixed.length ? '<div class="storefront-combo-included">' +
      (view.customer ? '<h3>' + escape(t("В составе комбо")) + '</h3>' : '') +
      '<ul class="storefront-combo-contents">' + config.fixed.map(option =>
        '<li>' + optionPhoto(option, view) + '<span>' + escape(label(option, view)) + '</span></li>').join('') +
      '</ul></div>' : '') +
      config.groups.map(group => groupControl(group, selection, view)).join('') +
      (config.extras.length ? '<details class="storefront-combo-extras"' + (Object.keys(selection.extras).length ? ' open' : '') + '><summary>' +
        escape(t("Дополнения")) + '</summary>' + config.extras.map(option =>
          '<p class="storefront-combo-field"><label><span class="storefront-combo-extra-label">' +
          optionPhoto(option, view) + '<span>' + escape(label(option, view) + ' +' + money(option.surchargeVnd)) + '</span></span>' +
          ' <select data-combo-extra="' + escape(option.id) + '"' + (hasStock(option) ? '' : ' disabled') + '>' +
          Array.from({length:(option.maxQuantity || 1) + 1}, (_, quantity) =>
           '<option value="' + quantity + '"' + ((selection.extras[option.id] || 0) === quantity ? ' selected' : '') +
            '>' + escape(view.number(quantity)) + '</option>').join('') + '</select></label></p>').join('') + '</details>' : '') +
      (view.customer ? '' : priceMarkup) + '<button type="button" class="primary" data-combo-submit></button>';
    const price = container.querySelector('[data-combo-price]');
    const button = container.querySelector('[data-combo-submit]');
    let draft, currentQuote;
    function update() {
      draft = {
        choices:Object.fromEntries([...container.querySelectorAll('select[data-combo-choice], input[data-combo-choice]:checked')]
          .map(input => [input.dataset.comboChoice, input.value])),
        extras:Object.fromEntries([...container.querySelectorAll('[data-combo-extra]')].filter(select => Number(select.value))
          .map(select => [select.dataset.comboExtra, Number(select.value)])),
      };
      currentQuote = quote(config,draft);
      const available = currentQuote?.available > 0;
      const saving = currentQuote?.savingVnd > 0
        ? '<p class="storefront-combo-saving">' + escape(t("Выгода {amount}", {amount:money(currentQuote.savingVnd)})) + '</p>' : '';
      const total = currentQuote ? '<strong>' + escape(money(currentQuote.price_vnd)) + '</strong>' : '';
      price.innerHTML = (view.customer ? total + saving : currentQuote ? summary(currentQuote,view) : '') +
         (available ? '' : '<p>' + escape(t("Товар недоступен")) + '</p>');
      button.disabled = !available;
      button.textContent = t(view.action || "В корзину") + (currentQuote ? ' · ' + money(currentQuote.price_vnd) : '');
    }
    container.onchange = update;
    button.onclick = () => {
      if (!button.disabled) save(draft,currentQuote);
    };
    update();
    return ()=>draft;
  }

  window.ummaCafeCombo = {defaults, quote, lineKey, label, summary, mount};
})();
