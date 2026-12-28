/**
 * utils/adminProfile.js
 * Source unique du profil admin : le document Profile configuré dans
 * l'Admin et affiché dans L'équipe. Les commentaires, réponses et auteurs
 * de posts sont recalculés à la lecture depuis ce profil, donc un
 * changement de nom, pseudo, photo ou citation dans l'Admin se reflète
 * partout, y compris sur les anciens commentaires.
 * Le lien compte admin <-> profil est le username, égal à la partie du
 * mail avant le @ (convention déjà utilisée par l'Admin et L'équipe).
 * Les emails ne sont jamais exposés dans les réponses publiques.
 */
const Profile = require('../models/Profile');
const { isAdminEmail } = require('../middleware/authMiddleware');

const usernameFromEmail = email => String(email || '').split('@')[0].toLowerCase();

/* Même logique d'affichage que L'équipe (auteurs.js / displayName.js). */
function displayNameForProfile(p) {
  if (!p) return '?';
  const fn = p.firstName || '';
  const ps = p.pseudo || '';
  const dm = p.displayMode || 'firstName';
  const show = p.showFirstName !== false;
  if (!show && ps) return ps;
  if (!show) return p.username || '?';
  if (dm === 'pseudo' && ps) return ps;
  if (dm === 'both' && fn && ps) return fn + ' \u00b7 @' + ps;
  if (fn) return fn;
  if (ps) return ps;
  return p.username || '?';
}

function apiBase(req) {
  if (process.env.PUBLIC_API_URL) return process.env.PUBLIC_API_URL.replace(/\/$/, '');
  const proto = req?.headers?.['x-forwarded-proto'] || req?.protocol || 'https';
  const host = req?.headers?.['x-forwarded-host'] || req?.headers?.host;
  return host ? `${proto}://${host}` : '';
}

/* Photo servie par une URL dédiée et versionnée plutôt que recopiée en
   base64 dans chaque commentaire (les avatars uploadés peuvent peser
   plusieurs Mo). La version change à chaque sauvegarde du profil. */
function avatarUrl(req, profile) {
  const avatar = String(profile?.avatar || '').trim();
  if (!avatar) return null;
  if (/^https?:\/\//i.test(avatar) && !avatar.includes('/api/profiles/')) return avatar;
  const version = profile.updatedAt ? new Date(profile.updatedAt).getTime() : 0;
  return `${apiBase(req)}/api/profiles/${encodeURIComponent(profile.username)}/avatar?v=${version}`;
}

function publicAdminProfile(profile, req) {
  if (!profile) return null;
  const p = typeof profile.toObject === 'function' ? profile.toObject() : profile;
  return {
    username: p.username,
    firstName: p.firstName || '',
    pseudo: p.pseudo || '',
    displayName: displayNameForProfile(p),
    avatar: avatarUrl(req, p),
    quote: p.quote || '',
    bio: p.bio || '',
    displayMode: p.displayMode || 'firstName',
    showFirstName: p.showFirstName !== false,
    isAdmin: true,
  };
}

/* Charge en une requête les profils des admins parmi les emails donnés.
   Retourne une Map email -> profil. */
async function loadAdminProfilesByEmail(emails) {
  const adminEmails = [...new Set((emails || [])
    .map(e => String(e || '').toLowerCase())
    .filter(e => e && isAdminEmail(e)))];
  const map = new Map();
  if (!adminEmails.length) return map;
  const usernames = adminEmails.map(usernameFromEmail);
  const profiles = await Profile.find({ username: { $in: usernames } }).lean();
  const byUsername = new Map(profiles.map(p => [p.username, p]));
  for (const email of adminEmails) {
    const profile = byUsername.get(usernameFromEmail(email));
    if (profile) map.set(email, profile);
  }
  return map;
}

function applyProfile(out, profile, req) {
  const pub = publicAdminProfile(profile, req);
  out.author = pub.displayName;
  out.authorAvatar = pub.avatar;
  out.authorUsername = pub.username;
  out.authorFirstName = pub.firstName;
  out.authorPseudo = pub.pseudo;
  out.authorQuote = pub.quote;
  out.authorBio = pub.bio;
  out.authorProfile = pub;
  return out;
}

/* Commentaire/réponse public : profil admin recalculé à la lecture,
   email retiré, membre inconnu inchangé (profil simple). */
function enrichComment(comment, profilesByEmail, req) {
  if (!comment) return comment;
  const obj = typeof comment.toObject === 'function' ? comment.toObject() : { ...comment };
  const { email, ...rest } = obj;
  const admin = isAdminEmail(email);
  const out = { ...rest, isAdmin: admin, authorRole: admin ? 'admin' : null, authorProfile: null };
  const profile = admin ? profilesByEmail?.get(String(email || '').toLowerCase()) : null;
  if (profile) applyProfile(out, profile, req);
  return out;
}

/* Post public : même source unique pour l'auteur. */
function enrichPost(post, profilesByEmail, req) {
  if (!post) return post;
  const obj = typeof post.toObject === 'function' ? post.toObject() : { ...post };
  const { authorEmail, ...rest } = obj;
  const admin = isAdminEmail(authorEmail);
  const out = { ...rest, authorIsAdmin: admin, authorRole: admin ? 'admin' : null, authorProfile: null };
  const profile = admin ? profilesByEmail?.get(String(authorEmail || '').toLowerCase()) : null;
  if (profile) applyProfile(out, profile, req);
  return out;
}

module.exports = {
  usernameFromEmail,
  displayNameForProfile,
  avatarUrl,
  publicAdminProfile,
  loadAdminProfilesByEmail,
  enrichComment,
  enrichPost,
};
