/**
 * models/Admin.js
 * Modèle Mongoose pour les administrateurs.
 * Les mots de passe sont hashés avec bcrypt.
 *
 */

const mongoose = require('mongoose');
const bcrypt   = require('bcryptjs');

const AdminSchema = new mongoose.Schema({
  username:  { type: String, required: true, unique: true, trim: true },
  password:  { type: String, required: true },              // Hashé
  createdAt: { type: Date,   default: Date.now },
}, { versionKey: false });

// ── Hash automatique avant sauvegarde ──
AdminSchema.pre('save', async function (next) {
  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, 12);
  next();
});

// ── Méthode de comparaison de mot de passe ──
AdminSchema.methods.comparePassword = function (candidate) {
  return bcrypt.compare(candidate, this.password);
};


module.exports = mongoose.model('Admin', AdminSchema);
