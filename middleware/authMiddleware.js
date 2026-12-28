/** Vérifie la signature des tokens Firebase (RS256, certificats Google). */
const crypto = require('crypto');
const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'narvalo-blog';
const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || 'samyfoot51@gmail.com,vyrdox@gmail.com,lulumix30@kitoy.me,zaynebdeschassagnes@gmail.com')
  .split(',').map(e => e.trim().toLowerCase()).filter(Boolean);
let certCache = { at: 0, certs: null };
async function getCerts() {
  if (certCache.certs && Date.now() - certCache.at < 3600000) return certCache.certs;
  const res = await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com');
  if (!res.ok) throw new Error('certs');
  certCache = { at: Date.now(), certs: await res.json() };
  return certCache.certs;
}
const b64 = s => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));
async function verifyFirebaseToken(token) {
  const parts = token.split('.'); if (parts.length !== 3) return null;
  const header = b64(parts[0]), payload = b64(parts[1]);
  if (header.alg !== 'RS256' || !header.kid) return null;
  if (payload.aud !== PROJECT_ID || payload.iss !== `https://securetoken.google.com/${PROJECT_ID}`) return null;
  if (!payload.exp || payload.exp < Date.now() / 1000 || !payload.email) return null;
  const cert = (await getCerts())[header.kid]; if (!cert) return null;
  const ok = crypto.verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]),
    crypto.createPublicKey(cert), Buffer.from(parts[2], 'base64url'));
  return ok ? payload : null;
}
const protect = async (req, res, next) => {
  const token = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : null;
  if (!token) return res.status(401).json({ message: 'Non autorisé.' });
  let decoded;
  try { decoded = await verifyFirebaseToken(token); } catch { decoded = null; }
  if (!decoded) return res.status(401).json({ message: 'Token invalide ou session expirée. Reconnecte-toi.' });
  const email = decoded.email.toLowerCase();
  if (!ADMIN_EMAILS.includes(email)) return res.status(403).json({ message: "Accès refusé. Tu n'es pas admin." });
  req.admin = { email: decoded.email, username: email.split('@')[0], uid: decoded.user_id || decoded.sub };
  next();
};
module.exports = { protect };
