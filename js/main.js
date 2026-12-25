(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const reduceMotion = window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : { matches: false };

  /* Мобильное меню */
  const menuBtn = $('.menu-toggle');
  const nav = $('#primary-nav');
  if (menuBtn && nav) {
    const closeMenu = (restoreFocus = false) => {
      if (!nav.classList.contains('is-open')) return;
      menuBtn.setAttribute('aria-expanded', 'false');
      menuBtn.setAttribute('aria-label', 'Открыть меню');
      nav.classList.remove('is-open');
      if (restoreFocus) menuBtn.focus();
    };
    menuBtn.addEventListener('click', () => {
      const open = menuBtn.getAttribute('aria-expanded') !== 'true';
      menuBtn.setAttribute('aria-expanded', String(open));
      menuBtn.setAttribute('aria-label', open ? 'Закрыть меню' : 'Открыть меню');
      nav.classList.toggle('is-open', open);
    });
    $$('a', nav).forEach(link => link.addEventListener('click', () => closeMenu()));
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') closeMenu(true);
    });
    document.addEventListener('click', e => {
      if (!nav.contains(e.target) && !menuBtn.contains(e.target)) closeMenu();
    });
    const desktop = window.matchMedia && window.matchMedia('(min-width: 781px)');
    if (desktop) {
      const onBreakpoint = () => { if (desktop.matches) closeMenu(); };
      if (desktop.addEventListener) desktop.addEventListener('change', onBreakpoint);
      else if (desktop.addListener) desktop.addListener(onBreakpoint);
    }
  }

  /* Вкладки */
  const tabs = $$('.tab[aria-controls]');
  if (tabs.length) {
    const activate = (index, focus = false) => {
      tabs.forEach((t, i) => {
        const active = i === index;
        t.classList.toggle('is-active', active);
        t.setAttribute('aria-selected', String(active));
        t.tabIndex = active ? 0 : -1;
        const panel = document.getElementById(t.getAttribute('aria-controls'));
        if (panel) {
          panel.hidden = !active;
          panel.classList.toggle('is-active', active);
        }
      });
      if (focus) tabs[index].focus();
    };
    const initial = Math.max(0, tabs.findIndex(t => t.getAttribute('aria-selected') === 'true'));
    activate(initial);
    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => activate(index));
      tab.addEventListener('keydown', e => {
        let next = -1;
        if (e.key === 'ArrowRight') next = (index + 1) % tabs.length;
        else if (e.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
        else if (e.key === 'Home') next = 0;
        else if (e.key === 'End') next = tabs.length - 1;
        if (next < 0) return;
        e.preventDefault();
        activate(next, true);
      });
    });
  }

  /* Подсветка текущего раздела */
  const navLinks = $$('.primary-nav a[href^="#"]');
  const sections = navLinks
    .map(a => {
      const id = a.hash.slice(1);
      return id ? document.getElementById(id) : null;
    })
    .filter(Boolean);
  if ('IntersectionObserver' in window && sections.length) {
    let currentId = null;
    const updateCurrent = () => {
      const line = window.innerHeight * 0.3;
      let active = null;
      for (const section of sections) {
        if (section.getBoundingClientRect().top > line) break;
        active = section;
      }
      const nextId = active ? active.id : null;
      if (nextId === currentId) return;
      currentId = nextId;
      navLinks.forEach(a => a.classList.toggle('is-current', currentId !== null && a.hash === '#' + currentId));
    };
    let scheduled = false;
    const observer = new IntersectionObserver(() => {
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => { scheduled = false; updateCurrent(); });
    }, { rootMargin: '-30% 0px -65% 0px' });
    sections.forEach(s => observer.observe(s));
    updateCurrent();
  }

  /* Кнопка «наверх» */
  const topBtn = $('.floating-top');
  if (topBtn) {
    let visible = false;
    let ticking = false;
    const update = () => {
      const shouldShow = window.scrollY >= 500;
      if (shouldShow === visible) return;
      visible = shouldShow;
      topBtn.hidden = !visible;
    };
    window.addEventListener('scroll', () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => { ticking = false; update(); });
    }, { passive: true });
    update();
    topBtn.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: reduceMotion.matches ? 'instant' : 'smooth' });
    });
  }

  /* Викторина */
  const form = $('#quiz-form');
  const result = $('#quiz-result');
  if (form && result) {
    const questions = $$('.question', form);
    const checkedAnswer = q => $('input[type="radio"]:checked', q);
    const clearFeedback = () => questions.forEach(q => q.classList.remove('is-right', 'is-wrong'));
    form.addEventListener('submit', e => {
      e.preventDefault();
      if (!questions.length) return;
      const answers = questions.map(checkedAnswer);
      const answered = answers.filter(Boolean).length;
      if (answered < questions.length) {
        clearFeedback();
        result.textContent = `Отвечено ${answered} из ${questions.length}. Пожалуйста, ответьте на все вопросы.`;
        return;
      }
      let score = 0;
      questions.forEach((q, i) => {
        const correct = q.dataset.answer != null && answers[i].value === q.dataset.answer;
        if (correct) score++;
        q.classList.toggle('is-right', correct);
        q.classList.toggle('is-wrong', !correct);
      });
      const total = questions.length;
      const grade = score === total ? 'Отлично! Вы знаете материал безупречно.' :
        score >= Math.ceil(total * 0.6) ? 'Хороший результат! Почти всё верно.' :
          'Попробуйте ещё раз — материалы сайта помогут.';
      result.textContent = `Правильных ответов: ${score} из ${total}. ${grade}`;
    });
    form.addEventListener('reset', () => {
      clearFeedback();
      result.textContent = '';
    });
  }
})();
