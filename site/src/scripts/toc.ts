/**
 * "Auf dieser Seite": always open on desktop (the summary is inert there), collapsed on mobile
 * and closed again after a jump. Marks the section currently in view.
 */
export function initToc(): void {
  const box = document.querySelector<HTMLDetailsElement>('#toc-box');
  const summary = box?.querySelector('summary');
  if (!box || !summary) return;

  const desktop = window.matchMedia('(min-width: 1024px)');
  box.open = desktop.matches;
  desktop.addEventListener('change', () => {
    box.open = desktop.matches;
  });
  summary.addEventListener('click', (event) => {
    if (desktop.matches) event.preventDefault();
  });

  const links = [...box.querySelectorAll<HTMLAnchorElement>('a[href^="#"]')];
  const targets = links.map((link) => document.getElementById(link.hash.slice(1)));
  const spy = () => {
    const line = window.innerHeight * 0.3;
    let current = -1;
    targets.forEach((target, index) => {
      if (target && target.getBoundingClientRect().top <= line) current = index;
    });
    links.forEach((link, index) => {
      link.classList.toggle('is-here', index === current);
      if (index === current) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    });
  };
  spy();
  window.addEventListener('scroll', spy, { passive: true });
  for (const link of links) {
    link.addEventListener('click', () => {
      if (!desktop.matches) box.open = false;
    });
  }
}
