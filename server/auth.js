import { scryptSync, randomBytes, timingSafeEqual, createHash } from 'node:crypto';

const TTL = 12 * 3600 * 1000;
const sha = (s) => createHash('sha256').update(s).digest('hex');

export function hashPassword(password) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${scryptSync(password, salt, 32).toString('hex')}`;
}

const DUMMY = hashPassword(randomBytes(8).toString('hex'));

export function checkPassword(password, stored) {
  // نحسب التجزئة حتى لو لم يوجد المستخدم كي لا يكشف زمن الرد أسماء الحسابات
  const [salt, hash] = (stored || DUMMY).split(':');
  const ok = timingSafeEqual(scryptSync(password, Buffer.from(salt, 'hex'), 32), Buffer.from(hash, 'hex'));
  return ok && Boolean(stored);
}

export function createSession(db, userId) {
  const token = randomBytes(32).toString('hex');
  db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
  db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(sha(token), userId, Date.now() + TTL);
  return token;
}

export function sessionUser(db, token) {
  if (!token) return null;
  return db.prepare(`SELECT u.id, u.username, u.role, u.location_id, l.name AS location
    FROM sessions s JOIN users u ON u.id=s.user_id JOIN locations l ON l.id=u.location_id
    WHERE s.token=? AND s.expires>?`).get(sha(token), Date.now()) || null;
}

export const endSession = (db, token) => db.prepare('DELETE FROM sessions WHERE token=?').run(sha(token));

export function setPassword(db, userId, password) {
  db.prepare('UPDATE users SET pass=? WHERE id=?').run(hashPassword(password), userId);
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(userId);
}
