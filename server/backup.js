import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const src = process.env.DB_PATH || fileURLToPath(new URL('../data/inventory.db', import.meta.url));
if (!existsSync(src)) { console.error(`لا توجد قاعدة بيانات في ${src}`); process.exit(1); }
const dir = fileURLToPath(new URL('../backups/', import.meta.url));
mkdirSync(dir, { recursive: true });
const out = `${dir}inventory-${new Date().toISOString().replace(/[:.]/g, '-')}.db`;
new DatabaseSync(src).prepare('VACUUM INTO ?').run(out);
console.log(`تم حفظ النسخة: ${out}`);
