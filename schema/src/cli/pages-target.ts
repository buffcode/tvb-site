import { pagesTarget } from '../pages.ts';

const flag = (value: boolean) => (value ? '1' : '0');

const [ref = '', host = '', productionNoindex = '0'] = process.argv.slice(2);
const target = pagesTarget({ ref, host, productionNoindex: productionNoindex === '1' });

if (!target || !host) {
  console.error(
    `Kein Deploy-Ziel für ${ref || '(leer)'}: nur main und draft/<name> werden gebaut.`,
  );
  process.exitCode = 1;
} else {
  process.stdout.write(
    `branch=${target.branch}\nsite_url=${target.siteUrl}\npreview=${flag(target.preview)}\nnoindex=${flag(target.noindex)}\n`,
  );
}
