(() => {
  const template = id => document.getElementById(id).content.firstElementChild.cloneNode(true);
  const price = sum => sum.toLocaleString('ru-RU') + '\u00a0₽';
  const sheet = document.getElementById('order');
  const bar = document.querySelector('.order-bar');
  const bag = bar.querySelector('.bag-btn');
  const list = sheet.querySelector('.order-items');
  const total = sheet.querySelector('.total');
  const key = 'gurman-pickup-list-v1';
  const items = [];
  let saved;
  try {
    saved = JSON.parse(sessionStorage.getItem(key));
  } catch {
    // The menu still works when storage is disabled.
  }

  function enablePhotos(card, name) {
    const images = [...card.querySelectorAll('.dish-photo img')];
    images.forEach(img => {
      const holder = img.parentElement;
      const fallback = () => holder.replaceWith(template('no-photo'));
      if (img.complete && !img.naturalWidth) {
        fallback();
        return;
      }
      img.addEventListener('error', fallback, { once: true });
      if (!window.showPhotos) return;
      const zoom = template('zoom');
      zoom.setAttribute('aria-label', 'Увеличить. ' + img.alt);
      zoom.addEventListener('click', () => {
        const available = images.filter(photo => photo.isConnected);
        const photos = available.map(photo => ({ src: photo.src, alt: photo.alt }));
        window.showPhotos(name, photos, available.indexOf(img));
      });
      zoom.prepend(img);
      holder.append(zoom);
    });
  }

  function counter(item) {
    const element = template('counter');
    const [minus, plus] = element.querySelectorAll('button');
    const label = item.name + ', ' + item.weight;
    minus.setAttribute('aria-label', 'Убрать порцию. ' + label);
    plus.setAttribute('aria-label', 'Добавить порцию. ' + label);
    minus.addEventListener('click', () => change(item, -1));
    plus.addEventListener('click', () => change(item, 1));
    return element;
  }

  function showQuantity(element, amount) {
    const [minus, count, plus] = element.children;
    if (!amount && document.activeElement === minus) plus.focus({ preventScroll: true });
    minus.hidden = count.hidden = !amount;
    count.textContent = amount;
    plus.disabled = amount === 99;
    element.classList.toggle('chosen', !!amount);
  }

  function showTotals() {
    let count = 0;
    let sum = 0;
    for (const item of items) {
      count += item.quantity;
      sum += item.quantity * item.price;
    }
    bar.classList.toggle('has-order', !!count);
    bag.hidden = total.hidden = !count;
    bag.setAttribute('aria-label', 'Мой заказ. Количество порций ' + count + ', итого ' + price(sum));
    bag.querySelector('b').textContent = count;
    bag.querySelector('.bag-sum').textContent = total.querySelector('strong').textContent = price(sum);
    sheet.querySelector('p').textContent = count
      ? 'Назовите выбранные блюда по телефону и договоритесь, когда забрать заказ.'
      : 'Список пока пуст. Добавьте блюда из меню.';
  }

  function change(item, delta) {
    item.quantity = Math.min(99, Math.max(0, item.quantity + delta));
    showQuantity(item.counter, item.quantity);
    if (item.row) {
      if (item.quantity) {
        showQuantity(item.row.querySelector('.counter'), item.quantity);
        item.row.querySelector('strong').textContent = price(item.quantity * item.price);
      } else {
        const next = item.row.nextElementSibling || item.row.previousElementSibling;
        item.row.remove();
        item.row = null;
        (next || sheet.querySelector('.checkout')).querySelector('button').focus({ preventScroll: true });
      }
    }
    showTotals();
    try {
      const order = items.filter(i => i.quantity).map(i => [i.id, i.quantity]);
      sessionStorage.setItem(key, JSON.stringify(Object.fromEntries(order)));
    } catch {
      // Continue with the in-memory order.
    }
  }

  // Read live menu values from the same markup that the Figma release updates.
  document.querySelectorAll('.dish').forEach(card => {
    const name = card.querySelector('h3').textContent;
    enablePhotos(card, name);
    if (!sheet.showModal) return;
    card.querySelectorAll('.dish-prices').forEach(portion => {
      const weight = portion.querySelector('dt').textContent;
      const id = (card.dataset.dish || name) + '/' + weight;
      const item = {
        id, name, weight,
        price: Number(portion.querySelector('data').value),
        image: (portion.closest('figure') || card).querySelector('img'),
        quantity: Number.isInteger(saved?.[id]) && saved[id] > 0 && saved[id] < 100 ? saved[id] : 0
      };
      item.counter = counter(item);
      showQuantity(item.counter, item.quantity);
      portion.querySelector('dd').append(item.counter);
      items.push(item);
    });
  });

  showTotals();
  document.querySelector('[data-share="delivery"]').hidden = false;
  bag.addEventListener('click', () => {
    list.replaceChildren();
    for (const item of items) {
      if (!item.quantity) continue;
      const row = template('order-item');
      if (item.image?.isConnected) {
        const photo = document.createElement('img');
        photo.src = item.image.src;
        photo.alt = '';
        row.prepend(photo);
      }
      row.querySelector('h3').textContent = item.name;
      row.querySelector('span').textContent = item.weight + ' · ' + price(item.price);
      row.querySelector('strong').textContent = price(item.price * item.quantity);
      const buttons = counter(item);
      showQuantity(buttons, item.quantity);
      row.querySelector('.order-row').prepend(buttons);
      list.append(row);
      item.row = row;
    }
    sheet.showModal();
    sheet.scrollTop = 0;
  });
  sheet.querySelector('.sheet-head button').addEventListener('click', () => sheet.close());
  sheet.querySelector('.checkout button').addEventListener('click', () => sheet.close());
  sheet.addEventListener('click', event => {
    if (event.target === sheet && event.clientX < sheet.getBoundingClientRect().left) sheet.close();
  });
  sheet.addEventListener('close', () => {
    for (const item of items) item.row = null;
    list.replaceChildren();
  });
})();
