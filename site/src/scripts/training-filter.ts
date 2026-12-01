interface RowFilter {
  department: string;
  age: string;
  day: string;
}

/** Filters the training table by department, age group and weekday; shows a count. */
export function initTrainingFilter(): void {
  const form = document.querySelector<HTMLFormElement>('#training-filter');
  const data = document.querySelector('#training-rows')?.textContent;
  const rows = [...document.querySelectorAll<HTMLTableRowElement>('#training-table tbody tr')];
  const status = document.querySelector<HTMLElement>('#training-status');
  const empty = document.querySelector<HTMLElement>('#training-empty');
  const table = document.querySelector<HTMLElement>('#training-table');
  if (!form || !data || !status || !empty || !table) return;
  const filters = JSON.parse(data) as RowFilter[];

  const apply = () => {
    const values = new FormData(form);
    const wanted = (name: string) => String(values.get(name) ?? '');
    let shown = 0;
    rows.forEach((row, index) => {
      const filter = filters[index];
      const visible =
        filter !== undefined &&
        (!wanted('department') || filter.department === wanted('department')) &&
        (!wanted('age') || filter.age === wanted('age')) &&
        (!wanted('day') || filter.day === wanted('day'));
      row.hidden = !visible;
      if (visible) shown += 1;
    });
    status.textContent = `${shown} von ${rows.length} Trainingszeiten`;
    empty.hidden = shown > 0;
    table.hidden = shown === 0;
  };

  form.addEventListener('change', apply);
  // "reset" fires before the fields are cleared.
  form.addEventListener('reset', () => setTimeout(apply));
  apply();
}
