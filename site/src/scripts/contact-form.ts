import { MAIL_DOMAIN } from '../lib/site.ts';

/**
 * The contact form has no backend: it opens the visitor's mail program with the chosen role
 * address and the message. "Formular nutzen" on a role card preselects that role.
 */
export function initContactForm(): void {
  const form = document.querySelector<HTMLFormElement>('#contact-form');
  const role = document.querySelector<HTMLSelectElement>('#form-role');
  const message = document.querySelector<HTMLTextAreaElement>('#form-message');
  const counter = document.querySelector<HTMLElement>('#form-count');
  if (!form || !role || !message || !counter) return;

  const updateCount = () => {
    counter.textContent = `${message.value.length} / ${message.maxLength}`;
  };
  message.addEventListener('input', updateCount);
  updateCount();

  for (const link of document.querySelectorAll<HTMLAnchorElement>('a[data-role]')) {
    link.addEventListener('click', () => {
      role.value = link.dataset.role ?? '';
    });
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    const body = encodeURIComponent(message.value);
    window.location.href = `mailto:${role.value}@${MAIL_DOMAIN}${body ? `?body=${body}` : ''}`;
  });
}
