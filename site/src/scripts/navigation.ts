function setSub(toggle: HTMLButtonElement, open: boolean): void {
  toggle.setAttribute('aria-expanded', String(open));
  const sub = document.getElementById(toggle.getAttribute('aria-controls') ?? '');
  if (sub) sub.hidden = !open;
}

/** Mobile full-screen menu that slides in from the right, plus the "Verein" submenu. */
export function initMenu(): void {
  const button = document.querySelector<HTMLButtonElement>('#menu-button');
  const panel = document.querySelector<HTMLElement>('#main-nav');
  const close = panel?.querySelector<HTMLButtonElement>('.pnl-close');
  if (!button || !panel || !close) return;

  const toggles = [...document.querySelectorAll<HTMLButtonElement>('.sub-toggle')];
  const closeSubs = () => toggles.forEach((toggle) => setSub(toggle, false));

  for (const toggle of toggles) {
    setSub(toggle, false);
    toggle.addEventListener('click', () => {
      const open = toggle.getAttribute('aria-expanded') === 'true';
      closeSubs();
      setSub(toggle, !open);
    });
    toggle.parentElement?.addEventListener('focusout', (event) => {
      const next = event.relatedTarget;
      if (next instanceof Node && !toggle.parentElement?.contains(next)) setSub(toggle, false);
    });
  }

  const mobile = window.matchMedia('(max-width: 1179.98px)');
  const isOpen = () => button.getAttribute('aria-expanded') === 'true';
  const setMenu = (open: boolean, restoreFocus = false) => {
    button.setAttribute('aria-expanded', String(open));
    panel.classList.toggle('open', open);
    document.body.style.overflow = open ? 'hidden' : '';
    if (open) {
      close.focus({ preventScroll: true });
    } else {
      closeSubs();
      if (restoreFocus) button.focus();
    }
  };

  button.addEventListener('click', () => setMenu(!isOpen()));
  close.addEventListener('click', () => setMenu(false, true));
  panel.addEventListener('click', (event) => {
    if (
      event.target instanceof Element &&
      event.target.closest('a') &&
      isOpen() &&
      mobile.matches
    ) {
      setMenu(false, true);
    }
  });
  // Keep keyboard focus inside the open full-screen menu.
  panel.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab' || !isOpen() || !mobile.matches) return;
    const focusable = [
      ...panel.querySelectorAll<HTMLElement>('a[href], button:not([disabled])'),
    ].filter((element) => element.getClientRects().length > 0);
    const first = focusable[0];
    const last = focusable.at(-1);
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
  mobile.addEventListener('change', () => {
    if (!mobile.matches && isOpen()) setMenu(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const openToggle = toggles.find((toggle) => toggle.getAttribute('aria-expanded') === 'true');
    if (openToggle) {
      setSub(openToggle, false);
      openToggle.focus();
    } else if (isOpen() && mobile.matches) {
      setMenu(false, true);
    }
  });
  document.addEventListener('click', (event) => {
    for (const toggle of toggles) {
      if (event.target instanceof Node && !toggle.parentElement?.contains(event.target)) {
        setSub(toggle, false);
      }
    }
  });
}

/** "Nach oben" appears after 600 px of scrolling and moves focus back to the logo link. */
export function initBackToTop(): void {
  const link = document.querySelector<HTMLAnchorElement>('.to-top');
  if (!link) return;
  const update = () => link.classList.toggle('is-away', window.scrollY < 600);
  update();
  window.addEventListener('scroll', update, { passive: true });
  link.addEventListener('click', (event) => {
    event.preventDefault();
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
    document.querySelector<HTMLAnchorElement>('a.home')?.focus({ preventScroll: true });
  });
}
