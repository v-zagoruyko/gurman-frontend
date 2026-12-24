(() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const navigation = document.querySelector('#navigation');
  document.querySelector('.burger').addEventListener('click', () => navigation.showModal());
  navigation.addEventListener('click', event => {
    if (event.target === navigation || event.target.closest('button, a')) navigation.close();
  });

  function bindArrows(container, move) {
    for (const button of container.querySelectorAll('[data-step]')) {
      button.addEventListener('click', () => move(Number(button.dataset.step)));
    }
  }

  function photos(selector) {
    return Array.from(document.querySelectorAll(selector), img => ({ src: img.src, alt: img.alt }));
  }

  const hero = document.querySelector('.hero');
  const scenery = hero.querySelector('.scenery');
  const meter = hero.querySelector('.meter');
  const halls = photos('.scenery img, .room-photo img');
  let index = 0;
  function changeSlide(step) {
    index = (index + step + halls.length) % halls.length;
    if (!scenery.children[index]) {
      // Reuse the hall photos, avoiding three eager full-screen downloads.
      for (let i = 1; i < halls.length; i++) {
        const slide = document.createElement('div');
        slide.className = 'slide';
        slide.setAttribute('aria-hidden', 'true');
        slide.append(Object.assign(new Image(), halls[i]));
        scenery.append(slide);
      }
    }
    [...scenery.children].forEach((slide, i) => {
      slide.classList.toggle('current', i === index);
      slide.setAttribute('aria-hidden', i !== index);
    });
    meter.firstChild.textContent = String(index + 1).padStart(2, '0');
    meter.querySelector('i').style.transform = 'translateX(' + index * 100 + '%)';
  }
  bindArrows(hero, changeSlide);
  window.onSwipe(hero, changeSlide);

  const rail = document.querySelector('.rail');
  bindArrows(document.querySelector('.gallery'), step => {
    const gap = parseFloat(getComputedStyle(rail).gap);
    const end = rail.scrollWidth - rail.clientWidth;
    let left = rail.scrollLeft + step * (rail.firstElementChild.offsetWidth + gap);
    if (step < 0 && rail.scrollLeft < 5) left = end;
    if (step > 0 && rail.scrollLeft > end - 5) left = 0;
    rail.scrollTo({ left, behavior: reduced.matches ? 'instant' : 'smooth' });
  });

  function lightbox(selector, title, list, offset = 0) {
    document.querySelectorAll(selector).forEach((button, i) => {
      button.addEventListener('click', () => window.showPhotos(title, list, i + offset));
    });
  }
  lightbox('.plate', 'С мангала', photos('.plate img'));
  lightbox('.room-photo', 'Банкетные залы', halls, 1);
  lightbox('.rail button', 'За праздничным столом', photos('.rail img'));

  if (!reduced.matches && 'IntersectionObserver' in window) {
    const reveal = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('entered');
        reveal.unobserve(entry.target);
      });
    }, { rootMargin: '0px 0px -35px' });
    document.querySelectorAll('.reveal').forEach(el => reveal.observe(el));
  }
})();
