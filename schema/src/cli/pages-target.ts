import { pagesTarget } from '../pages.ts';

const flag = (value: boolean) => (value ? '1' : '0');

const [ref = '', host = '', productionIndex] = process.argv.slice(2);
// Fails closed: production is indexed only when the variable is exactly `0`.
const target = pagesTarget({ ref, host, productionNoindex: productionIndex !== '0' });

if (!host) {
  console.error('PAGES_HOST fehlt: Repo-Variable PAGES_HOST in tvb-content setzen.');
  process.exitCode = 1;
} else if (!target) {
  console.error(
    `Kein Deploy-Ziel für ${ref || '(leer)'}: nur main und draft/<name> werden gebaut.`,
  );
  process.exitCode = 1;
} else {
  process.stdout.write(
    `branch=${target.branch}\nsite_url=${target.siteUrl}\npreview=${flag(target.preview)}\nnoindex=${flag(target.noindex)}\n`,
  );
}
