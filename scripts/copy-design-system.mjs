// Copies design-system/{tokens,components}.css into public/design-system/ so the
// Worker's static assets can serve them. public/design-system/ is gitignored;
// design-system/ at the repo root stays the single source of truth.
import { cpSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'design-system');
mkdirSync(out, { recursive: true });
for (const file of ['tokens.css', 'components.css']) {
  cpSync(join(root, 'design-system', file), join(out, file));
}
console.log('design system copied to public/design-system/');
