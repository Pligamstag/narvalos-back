const express = require('express');
const Profile = require('../models/Profile');
const { protect } = require('../middleware/authMiddleware');
const { displayNameForProfile } = require('../utils/adminProfile');
const router = express.Router();

router.get('/', async (req, res) => {
  try {
    const profiles = await Profile.find().select('-__v').lean();
    res.json(profiles.map(p => ({ ...p, displayName: displayNameForProfile(p), isAdmin: true })));
  } catch (err) { console.error('Profiles error:', err); res.status(500).json({ message: 'Erreur.' }); }
});

/* Photo de profil servie en image (évite de recopier le base64 partout).
   URL versionnée par updatedAt côté commentaires/posts. */
router.get('/:username/avatar', async (req, res) => {
  try {
    const p = await Profile.findOne({ username: req.params.username.toLowerCase() }).select('avatar updatedAt').lean();
    const avatar = String(p?.avatar || '').trim();
    if (!avatar) return res.status(404).json({ message: 'Pas de photo.' });
    if (/^https?:\/\//i.test(avatar) && !avatar.includes('/api/profiles/')) return res.redirect(302, avatar);
    const match = avatar.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/);
    if (!match) return res.status(404).json({ message: 'Pas de photo.' });
    const buffer = Buffer.from(match[2], 'base64');
    res.set('Content-Type', match[1]);
    res.set('Cache-Control', req.query.v ? 'public, max-age=31536000, immutable' : 'no-cache');
    if (p.updatedAt) res.set('ETag', '"' + new Date(p.updatedAt).getTime() + '"');
    res.send(buffer);
  } catch (err) { console.error('Avatar error:', err); res.status(500).json({ message: 'Erreur.' }); }
});

router.get('/:username', async (req, res) => {
  try {
    const p = await Profile.findOne({ username: req.params.username.toLowerCase() }).lean();
    if (!p) return res.status(404).json({ message: 'Introuvable.' });
    res.json({ ...p, displayName: displayNameForProfile(p), isAdmin: true });
  } catch (err) { console.error('Profiles error:', err); res.status(500).json({ message: 'Erreur.' }); }
});

router.put('/me', protect, async (req, res) => {
  const {
    firstName, pseudo, bio, quote, avatar,
    nationality, origin, dreamCountry,
    passions, links, username,
    displayMode, showFirstName
  } = req.body;
  try {
    // Username verrouillé sur le compte admin : c'est le lien unique
    // entre Admin, L'équipe, commentaires et auteur de post.
    const uname = req.admin.username.toLowerCase();
    const p = await Profile.findOneAndUpdate(
      { username: uname },
      { firstName, pseudo, bio, quote, avatar, nationality, origin, dreamCountry, passions, links, displayMode, showFirstName, username: uname },
      { new: true, upsert: true, runValidators: false }
    );
    res.json(p);
  } catch (err) { console.error('Profiles error:', err); res.status(500).json({ message: 'Erreur.' }); }
});

router.delete('/:username', protect, async (req, res) => {
  try {
    const deleted = await Profile.findOneAndDelete({ username: req.params.username.toLowerCase() });
    if (!deleted) return res.status(404).json({ message: 'Profil introuvable.' });
    res.json({ message: `Profil "${req.params.username}" supprime.` });
  } catch (err) { console.error('Profiles error:', err); res.status(500).json({ message: 'Erreur.' }); }
});


module.exports = router;
