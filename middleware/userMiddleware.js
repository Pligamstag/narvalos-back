/**
 * middleware/userMiddleware.js
 * Utilisateurs connectés autorisés uniquement (liste blanche Narvalo).
 * Vérifie la signature du token Firebase, pas seulement son contenu.
 */
const { verifyFirebaseToken, ALLOWED_EMAILS } = require('./authMiddleware');

const protectUser = async (req, res, next) => {
  const token = req.headers.authorization?.startsWith('Bearer ')
    ? req.headers.authorization.slice(7) : null;
  if (!token) return res.status(401).json({ message: 'Connecte-toi pour continuer.' });
  let decoded;
  try { decoded = await verifyFirebaseToken(token); } catch { decoded = null; }
  if (!decoded?.email) return res.status(401).json({ message: 'Token invalide ou session expirée. Reconnecte-toi.' });
  const email = decoded.email.toLowerCase();
  if (!ALLOWED_EMAILS.includes(email)) {
    return res.status(403).json({ message: "Accès refusé. Ce compte n'est pas autorisé sur Narvalo." });
  }
  req.user = {
    email: decoded.email,
    name: decoded.name || email.split('@')[0],
    uid: decoded.user_id || decoded.sub,
  };
  next();
};

module.exports = { protectUser };
