(() => {
  "use strict";
  const groupLabels = {drink:"Напитки", sauce:"Соусы", filling:"Начинка", other:"Выберите вариант"};
  const unitLabels = {g:"г",ml:"мл",pcs:"шт."};
  const hasStock = option => Number(option.availablePortions) >= Number(option.portions);
  let nextRadioScope = 0;

  function menuConfiguration(config, selection) {
    const variants = config.groups.filter(group => ["drink", "sauce"].includes(group.kind)).flatMap(group => group.options);
    const variantIds = new Set(variants.map(option => option.productId));
    return {...config, extras:config.extras.filter(extra =>
      extra.visibleInMenu === true || selection?.extras[extra.id] || variantIds.has(extra.productId) || config.fixed.some(option =>
        option.productId === extra.productId && (
          option.unit === "pcs" || option.pieceCount || (option.unit === extra.unit && option.amount === extra.amount)
        )
      )
    )};
  }

  function defaults(config) {
    return {
      choices:Object.fromEntries(config.groups.map(group => {
        const preferred = group.options.find(option => option.id === group.defaultId && hasStock(option));
        return [group.id, (preferred || group.options.find(hasStock) || group.options[0]).id];
      })),
      extras:{},
    };
  }

  function restoreSelection(config, previous) {
    const standard = defaults(config);
    if (!previous) return standard;
    return {
      choices:Object.fromEntries(config.groups.map(group => {
        const selected = previous.choices[group.id];
        return [group.id, group.options.some(option => option.id === selected) ? selected : standard.choices[group.id]];
      })),
      extras:Object.fromEntries(config.extras.filter(option => previous.extras[option.id])
        .map(option => [option.id, previous.extras[option.id]])),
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
      if (!option || !Number.isInteger(quantity) || quantity < 1 || (!option.repeatable && quantity > (option.maxQuantity || 1))) return null;
      if (option.exclusiveGroup) {
        if (quantity!==1 || exclusiveGroups.has(option.exclusiveGroup)) return null;
        exclusiveGroups.add(option.exclusiveGroup);
      }
      extrasVnd += option.surchargeVnd * quantity;
      components.push({...option, extra:true, quantity, amount:option.amount * quantity, portions:option.portions * quantity,
        pieceCount:option.pieceCount ? option.pieceCount * quantity : null});
    }
    if (!Number.isSafeInteger(subtotal + extrasVnd) || subtotal + extrasVnd > 100000000) return null;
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
    const approximate = option.approximateWeight === true && option.unit === "g" ? "≈ " : "";
    return view.name(option) + " · " + approximate + view.number(option.amount) + " " + view.t(unitLabels[option.unit]) +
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
    return '<span class="storefront-combo-thumb"><img src="' + view.escape(photo) +
      '" alt="" loading="lazy" decoding="async"></span>';
  }

  function includedContents(options, view) {
    if (!options.length) return '';
    return '<div class="storefront-combo-included">' +
      (view.customer ? '<h3>' + view.escape(view.t("В составе комбо")) + '</h3>' : '') +
      '<ul class="storefront-combo-contents">' + options.map(option =>
        '<li>' + optionPhoto(option, view) + '<span>' + view.escape(option.caption ?? label(option, view)) + '</span></li>').join('') +
      '</ul></div>';
  }

  function groupControl(group, selection, view, radioScope) {
    const {escape, t, money} = view;
    const heading = escape((group.name_ru && view.name(group)) || t(groupLabels[group.kind]));
    const groupId = escape(group.id);
    const options = group.options.map(option => {
      const id = escape(option.id);
      const disabled = hasStock(option) ? '' : ' disabled';
      const selected = selection.choices[group.id] === option.id;
      const surcharge = Number(option.surchargeVnd || 0);
      const caption = escape((option.caption ?? label(option, view)) + (surcharge ? ' +' + money(surcharge) : ''));
      if (!view.customer) {
        return '<option value="' + id + '"' + disabled + (selected ? ' selected' : '') + '>' + caption + '</option>';
      }
      return '<label class="storefront-combo-choice"><input type="radio" name="combo-' + radioScope + '-' + groupId +
        '" data-combo-choice="' + groupId + '" value="' + id + '"' + (group.required ? ' required' : '') + disabled + (selected ? ' checked' : '') + '>' +
        optionPhoto(option, view) + '<span>' + caption + '</span></label>';
    }).join('');
    return view.customer
      ? '<fieldset class="storefront-combo-choices"><legend>' + heading + '</legend>' + options + '</fieldset>'
      : '<p class="storefront-combo-field"><label>' + heading +
        ' <select data-combo-choice="' + groupId + '">' + options + '</select></label></p>';
  }

  function extraControl(option, count, view) {
    const {escape, money} = view;
    const name = option.caption ?? label(option, view);
    const caption = name + ' +' + money(option.surchargeVnd);
    const id = escape(option.id);
    const photo = optionPhoto(option, view);
    if (option.repeatable || view.customer) {
      const text = view.customer ? '<span class="storefront-combo-extra-caption"><span>' + escape(name) +
        '</span><strong>+' + escape(money(option.surchargeVnd)) + '</strong></span>' : '<span>' + escape(caption) + '</span>';
      return '<div class="storefront-combo-repeatable"><span class="storefront-combo-extra-label">' +
        photo + text + '</span>' +
        '<div class="storefront-combo-stepper" role="group" aria-label="' + escape(caption) + '">' +
        '<button type="button" data-combo-step="-1" aria-label="' + escape('− ' + name) + '">−</button>' +
        '<output data-combo-extra="' + id + '">' + count + '</output>' +
        '<button type="button" data-combo-step="1" aria-label="' + escape('+ ' + name) + '">+</button></div></div>';
    }
    return '<p class="storefront-combo-field"><label><span class="storefront-combo-extra-label">' + photo +
      '<span>' + escape(caption) + '</span></span><select data-combo-extra="' + id + '"' +
      (hasStock(option) ? '' : ' disabled') + '>' +
      Array.from({length:(option.maxQuantity || 1) + 1}, (_, quantity) =>
        '<option value="' + quantity + '"' + (count === quantity ? ' selected' : '') +
        '>' + escape(view.number(quantity)) + '</option>').join('') + '</select></label></p>';
  }

  function extrasPanel(content, view, open) {
    return '<details class="storefront-combo-extras"' + (open ? ' open' : '') + '><summary>' +
      view.escape(view.t("Дополнения")) + '</summary>' + content + '</details>';
  }

  const eggLineKey = (id, extras) => extras ? id + '~egg:' + extras : id;
  function eggServing(base, extras) {
    if (!base || !extras) return base;
    const units = base.eggUnitsPerPortion + extras;
    return {...base, id:eggLineKey(base.id, extras), productId:base.id, eggExtraCount:extras,
      name_ru:base.name_ru + ' · доп. яиц: ' + extras,
      name_en:base.name_en + ' · extra eggs: ' + extras,
      name_vi:base.name_vi + ' · thêm trứng: ' + extras,
      eggUnitsPerPortion:units, available:Math.floor(base.eggStockAvailable / units),
      price_vnd:base.price_vnd + extras * 10000, unlisted:true};
  }

  function mountEggExtras(container, {caption, surchargeVnd, photoUrl}, view, initial, availability, onChange) {
    const option = {id:'egg-extra', caption, surchargeVnd, photoUrl, repeatable:true};
    container.innerHTML = extrasPanel(extraControl(option, initial?.count || 0, view), view, initial?.open ?? true);
    const panel = container.querySelector('details');
    const output = container.querySelector('output');
    const [minus, plus] = container.querySelectorAll('button');
    const count = () => Number(output.value);
    function sync() {
      const {max, locked} = availability();
      output.value = String(Math.min(count(), max));
      minus.disabled = locked || count() === 0;
      plus.disabled = locked || count() >= max;
      onChange(count(), max, locked);
    }
    minus.onclick = () => { output.value = String(count() - 1); sync(); };
    plus.onclick = () => { output.value = String(count() + 1); sync(); };
    sync();
    return {sync, read:()=>({count:count(), open:panel.open})};
  }

  function canAddExtra(option, currentQuote) {
    if (!currentQuote || currentQuote.price_vnd + option.surchargeVnd > 100000000) return false;
    const used = currentQuote.comboComponents
      .filter(component => component.productId === option.productId)
      .reduce((sum, component) => sum + Math.round(component.portions * 1000), 0);
    return used + Math.round(option.portions * 1000) <= Math.round(option.availablePortions * 1000);
  }

  function mount(container, config, selection, view, save) {
    const {escape, t, money} = view;
    const radioScope = ++nextRadioScope;
    const priceMarkup = '<div data-combo-price aria-live="polite"></div>';
    container.innerHTML = (view.customer && !view.inline ? priceMarkup : '') +
      (view.showIncluded === false ? '' : includedContents(config.fixed, view)) +
      config.groups.map(group => groupControl(group, selection, view, radioScope)).join('') +
      (config.extras.length ? extrasPanel(
        config.extras.map(option => extraControl(option, selection.extras[option.id] || 0, view)).join(''),
        view, view.extrasOpen ?? Boolean(Object.keys(selection.extras).length)) : '') +
      (view.customer && !view.inline ? '' : priceMarkup) + '<button type="button" class="primary" data-combo-submit></button>';
    const price = container.querySelector('[data-combo-price]');
    const button = container.querySelector('[data-combo-submit]');
    const steppers = [...container.querySelectorAll('.storefront-combo-stepper')].map(control => {
      const output = control.querySelector('output');
      const [minus, plus] = control.querySelectorAll('button');
      const option = config.extras.find(row => row.id === output.dataset.comboExtra);
      return {output, minus, plus, option};
    });
    let draft, currentQuote;
    for (const {output, minus, plus} of steppers) {
      minus.onclick = () => { output.value = Number(output.value) - 1; update(); };
      plus.onclick = () => { output.value = Number(output.value) + 1; update(); };
    }
    function update() {
      draft = {
        choices:Object.fromEntries([...container.querySelectorAll('select[data-combo-choice], input[data-combo-choice]:checked')]
          .map(input => [input.dataset.comboChoice, input.value])),
        extras:Object.fromEntries([...container.querySelectorAll('[data-combo-extra]')].filter(select => Number(select.value))
          .map(select => [select.dataset.comboExtra, Number(select.value)])),
      };
      currentQuote = quote(config,draft);
      view.onSelection?.(draft, currentQuote);
      for (const {output, minus, plus, option} of steppers) {
        minus.disabled = Number(output.value) === 0;
        const count = Number(output.value);
        const limit = option.exclusiveGroup ? 1 : option.repeatable ? Infinity : option.maxQuantity || 1;
        const conflicting = option.exclusiveGroup && config.extras.some(other =>
          other.id !== option.id && other.exclusiveGroup === option.exclusiveGroup && draft.extras[other.id]);
        plus.disabled = count >= limit || Boolean(conflicting) || !canAddExtra(option, currentQuote);
      }
      const available = currentQuote?.available > 0;
      const saving = currentQuote?.savingVnd > 0
        ? '<p class="storefront-combo-saving">' + escape(t("Выгода {amount}", {amount:money(currentQuote.savingVnd)})) + '</p>' : '';
      const total = currentQuote ? '<strong>' + escape(money(currentQuote.price_vnd)) + '</strong>' : '';
      price.innerHTML = (view.inline ? '' : view.customer ? total + saving : currentQuote ? summary(currentQuote,view) : '') +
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

  window.ummaCafeCombo = {defaults, menuConfiguration, restoreSelection, quote, lineKey, label, summary, mount, includedContents, groupControl, extraControl, extrasPanel, eggLineKey, eggServing, mountEggExtras};
})();
