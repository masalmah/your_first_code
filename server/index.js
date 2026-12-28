import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { createApp } from './app.js';
import { init, demo, DEMO_PASSWORD } from './seed.js';

const isDemo = process.argv.includes('--demo');
const path = isDemo ? ':memory:' : process.env.DB_PATH || fileURLToPath(new URL('../data/inventory.db', import.meta.url));
// كلمات مرور النسخة التجريبية معروفة، لذلك لا تُفتح على الشبكة
const host = isDemo ? '127.0.0.1' : process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 3000);

const db = openDb(path);
if (isDemo) {
  demo(db);
  console.log(`نسخة تجريبية (لا تُحفظ بياناتها) — admin أو shop1..shop10 وكلمة المرور: ${DEMO_PASSWORD}`);
} else {
  const pass = init(db, process.env.ADMIN_PASSWORD);
  if (pass && !process.env.ADMIN_PASSWORD) console.log(`أول تشغيل — المستخدم: admin  كلمة المرور: ${pass}\nلن تظهر مرة أخرى؛ غيّرها من الإعدادات.`);
}
createApp(db, { secureCookie: process.env.SECURE_COOKIE === '1' }).listen(port, host, () => console.log(`يعمل على http://${host}:${port}`));
