(() => {
  const goal = (name, params) => {
    if (typeof window.ym === 'function') window.ym(113656126, 'reachGoal', name, params);
  };
  document.addEventListener('click', event => {
    const link = event.target.closest('[data-goal]');
    if (!link) return;
    const params = {};
    for (const key of ['place', 'menu', 'via']) {
      if (link.dataset[key]) params[key] = link.dataset[key];
    }
    goal(link.dataset.goal, params);
  }, true);

  const contacts = document.getElementById('contacts');
  if (contacts && 'IntersectionObserver' in window) {
    const seen = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        goal('contacts_seen');
        seen.disconnect();
      }
    }, { threshold: 0.3 });
    seen.observe(contacts);
  }

  function icon(name) {
    return '<svg class="lucide" aria-hidden="true"><use href="/assets/icons.svg#' + name + '"/></svg>';
  }

  function dialog(name, markup) {
    const el = document.createElement('dialog');
    el.className = name;
    el.innerHTML = markup;
    el.querySelector('[data-close]').addEventListener('click', () => el.close());
    el.addEventListener('click', event => { if (event.target === el) el.close(); });
    return el;
  }

  const share = dialog('sheet share-sheet',
    '<div class="sheet-head"><h2 class="sheet-title" id="share-title">Поделиться меню</h2>' +
    '<button data-close class="circle" aria-label="Закрыть">' + icon('x') + '</button></div>' +
    '<div class="sheet-body"><div class="share-list">' +
    '<a target="_blank" rel="noopener" data-goal="menu_share" data-via="telegram">' + icon('send') + 'Telegram</a>' +
    '<a target="_blank" rel="noopener" data-goal="menu_share" data-via="max">' + icon('message-circle') + 'MAX</a>' +
    '<button data-goal="menu_share" data-via="copy" aria-live="polite"></button>' +
    '<input aria-label="Ссылка на меню" readonly hidden></div></div>');
  share.setAttribute('aria-labelledby', 'share-title');
  const copy = share.querySelector('[data-via="copy"]');
  const input = share.querySelector('input');
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(input.value);
      copy.innerHTML = icon('check') + 'Ссылка скопирована';
    } catch {
      input.hidden = false;
      input.focus();
      input.select();
    }
  });
  document.querySelectorAll('[data-share]').forEach(button => {
    button.hidden = false;
    button.addEventListener('click', () => {
      const menu = button.dataset.share;
      const banquet = menu === 'banquet';
      const title = (banquet ? 'Банкетное меню' : 'Меню навынос') + ' · Гурман';
      const path = banquet ? document.querySelector('[data-reader="banquet"]').getAttribute('href') : '/delivery/';
      const url = new URL(path, document.querySelector('link[rel="canonical"]').href).href;
      const enc = encodeURIComponent;
      share.querySelector('[data-via="telegram"]').href = 'https://t.me/share/url?url=' + enc(url) + '&text=' + enc(title);
      share.querySelector('[data-via="max"]').href = 'https://max.ru/:share?text=' + enc(title + '\n' + url);
      for (const item of share.querySelectorAll('[data-via]')) item.dataset.menu = menu;
      input.hidden = true;
      input.value = url;
      copy.innerHTML = icon('copy') + 'Скопировать ссылку';
      document.body.append(share);
      share.showModal();
    });
  });

  window.onSwipe = (el, move) => {
    let point;
    el.addEventListener('touchstart', event => {
      point = event.touches.length === 1 ? event.touches[0] : null;
    }, { passive: true });
    el.addEventListener('touchend', event => {
      if (!point) return;
      const dx = event.changedTouches[0].clientX - point.clientX;
      const dy = event.changedTouches[0].clientY - point.clientY;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.6) move(dx < 0 ? 1 : -1);
      point = null;
    }, { passive: true });
  };

  const viewer = dialog('viewer',
    '<div class="viewer-body"><div class="view-top"><span id="view-title"></span><div>' +
    '<a download target="_blank" rel="noopener" data-goal="menu_download" data-place="reader">' + icon('download') + 'PDF</a>' +
    '<button class="circle" data-zoom aria-label="Увеличить">' + icon('zoom-in') + '</button>' +
    '<button class="circle" data-close autofocus aria-label="Закрыть просмотр">' + icon('x') + '</button></div></div>' +
    '<div class="view-image"><p role="status" class="view-status"></p>' +
    '<button class="image-zoom" aria-label="Рассмотреть крупнее"><img alt=""></button></div>' +
    '<div class="view-bottom"><span aria-live="polite"></span>' +
    '<div class="view-pages"><span aria-live="polite"></span><div class="turn">' +
    '<button aria-label="Назад" class="circle">' + icon('arrow-left') + '</button>' +
    '<button aria-label="Вперёд" class="circle">' + icon('arrow-right') + '</button></div></div></div></div>');
  viewer.setAttribute('aria-labelledby', 'view-title');
  const find = selector => viewer.querySelector(selector);
  const surface = find('.view-image');
  const message = find('.view-status');
  const zoom = find('[data-zoom]');
  const frame = find('.image-zoom');
  const image = find('img');
  const pages = find('.view-pages');
  const download = find('a');
  // A photo can be opened before the reader, when no PDF action is visible.
  download.href = document.querySelector('[data-reader]').href;
  const caption = find('.view-bottom > span');
  let list = [], page = 0, pending;

  function setZoom(on) {
    surface.classList.toggle('zoomed', on);
    surface.scrollTop = surface.scrollLeft = 0;
    zoom.innerHTML = icon(on ? 'zoom-out' : 'zoom-in');
    zoom.setAttribute('aria-label', on ? 'Уменьшить' : 'Увеличить');
    frame.setAttribute('aria-label', on ? 'Вернуть масштаб' : 'Рассмотреть крупнее');
  }

  function status(text) {
    message.textContent = text;
    message.hidden = !text;
    frame.hidden = zoom.hidden = !!text;
  }

  function show(index) {
    if (!list.length) return;
    page = (index + list.length) % list.length;
    const item = list[page];
    setZoom(false);
    status('');
    pages.hidden = list.length < 2;
    find('.view-pages span').textContent = (page + 1) + ' / ' + list.length;
    if (download.hidden) caption.textContent = item.alt;
    image.alt = item.alt;
    image.src = item.src;
  }

  function openViewer(title, link) {
    find('#view-title').textContent = title;
    surface.classList.toggle('view-paper', !!link);
    download.hidden = !link;
    pages.hidden = true;
    caption.replaceChildren();
    list = [];
    if (link) {
      download.href = link.href;
      download.dataset.menu = link.dataset.reader;
      const original = document.createElement('a');
      original.href = link.href;
      original.target = '_blank';
      original.rel = 'noopener';
      original.dataset.goal = 'menu_open';
      original.dataset.menu = link.dataset.reader;
      original.dataset.place = 'reader';
      original.innerHTML = icon('file-text') + 'Открыть PDF';
      caption.append(original);
    }
    document.body.append(viewer);
    viewer.showModal();
  }

  window.showPhotos = (title, items, index = 0) => {
    openViewer(title);
    list = items;
    show(index);
  };

  function move(step) { show(page + step); }
  image.addEventListener('error', () => {
    if (viewer.open) status(download.hidden ? 'Не удалось загрузить фото.' : 'Не удалось загрузить страницу. Откройте оригинал PDF.');
  });
  viewer.addEventListener('close', () => {
    if (viewer.open) return;
    pending?.abort();
    image.removeAttribute('src');
    list = [];
  });
  [zoom, frame].forEach(button => button.addEventListener('click', () => setZoom(!surface.classList.contains('zoomed'))));
  find('.turn button:first-child').onclick = () => move(-1);
  find('.turn button:last-child').onclick = () => move(1);
  viewer.addEventListener('keydown', event => {
    if (event.key === 'ArrowLeft') move(-1);
    if (event.key === 'ArrowRight') move(1);
  });
  surface.addEventListener('click', event => { if (event.target === surface) viewer.close(); });
  window.onSwipe(surface, step => { if (!surface.classList.contains('zoomed')) move(step); });

  for (const link of document.querySelectorAll('[data-reader]')) {
    link.addEventListener('click', async event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !viewer.showModal) return;
      event.preventDefault();
      const type = link.dataset.reader;
      const version = new URL(link.href).searchParams.get('v');
      const base = '/files/pages/' + type;
      openViewer(type === 'banquet' ? 'Банкетное меню' : 'Меню навынос', link);
      status('Загружаем меню…');
      pending = new AbortController();
      const { signal } = pending;
      try {
        const response = await fetch(base + '.json?v=' + version, { signal });
        if (!response.ok) throw Error('Missing menu');
        const info = await response.json();
        if (info.version !== version || !Number.isInteger(info.pages) || info.pages < 1) throw Error('Invalid menu');
        if (signal.aborted) return;
        list = Array.from({ length: info.pages }, (_, i) => ({
          src: base + '-' + (i + 1) + '.jpg?v=' + version, alt: 'Страница ' + (i + 1)
        }));
        show(0);
      } catch {
        if (!signal.aborted) status('Предпросмотр недоступен. Откройте оригинал PDF.');
      }
    });
  }
})();
