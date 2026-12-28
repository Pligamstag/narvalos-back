/**
 * middleware/userMiddleware.js
 * Membre connecté : tout compte Firebase vérifié (signature contrôlée).
 * Le rôle admin reste réservé à la liste blanche, voir authMiddleware.
 */
const { protectUser } = require('./authMiddleware');
module.exports = { protectUser };
