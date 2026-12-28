/**
 * routes/commentRoutes.js
 * Commentaires en fil (façon Twitter/Discord) : commentaires + réponses
 * indentées + likes + suppression de ses propres messages.
 */
const express = require('express');
const mongoose = require('mongoose');
const Comment = require('../models/Comment');
const { protect, isAdminEmail } = require('../middleware/authMiddleware');

const router = express.Router();
const isId = id => mongoose.Types.ObjectId.isValid(id);

function cleanContent(req, res, max = 1000) {
  const content = String(req.body?.content || '').trim();
  if (!content) { res.status(400).json({ message: 'Écris quelque chose avant d’envoyer.' }); return null; }
  if (content.length > max) { res.status(400).json({ message: `Message trop long (${max} caractères max).` }); return null; }
  return content;
}

function authorFields(req) {
  return {
    author: req.admin.name || req.admin.username || req.admin.email.split('@')[0],
    email: req.admin.email,
    uid: req.admin.uid,
    authorId: req.admin.uid,
    authorAvatar: req.admin.avatar || null,
    isAdmin: !!req.admin.isAdmin,
  };
}

/* Vue publique : rôle admin dérivé de la liste blanche, email jamais exposé.
   Les anciens commentaires sont couverts car le rôle est recalculé à la lecture. */
function publicComment(c) {
  if (!c) return c;
  const { email, ...rest } = c;
  const admin = isAdminEmail(email);
  return { ...rest, isAdmin: admin, authorRole: admin ? 'admin' : null };
}

/* GET tous les commentaires d'un post, du plus ancien au plus récent,
   réponses attachées à leur commentaire parent. */
router.get('/:postId', async (req, res) => {
  if (!isId(req.params.postId)) return res.status(400).json({ message: 'Post introuvable.' });
  try {
    const all = await Comment.find({ postId: req.params.postId }).sort({ createdAt: 1 }).lean();
    const byId = new Map(all.map(c => [String(c._id), { ...c, legacyReplies: c.replies || [], replies: [] }]));
    const roots = [];
    for (const c of byId.values()) {
      const parent = c.parentId && byId.get(String(c.parentId));
      if (parent) parent.replies.push(c); else roots.push(c);
    }
    // Réponses héritées de l'ancien format embarqué
    for (const c of roots) {
      c.replies = [...c.legacyReplies.filter(r => r && r.content), ...c.replies];
      delete c.legacyReplies;
    }
    res.json(roots.map(c => ({ ...publicComment(c), replies: (c.replies || []).map(publicComment) })));
  } catch (err) {
    console.error('GET comments error:', err.message);
    res.status(500).json({ message: 'Impossible de charger les commentaires.' });
  }
});

/* POST créer un commentaire */
router.post('/:postId', protect, async (req, res) => {
  if (!isId(req.params.postId)) return res.status(400).json({ message: 'Post introuvable.' });
  const content = cleanContent(req, res);
  if (!content) return;
  try {
    const comment = await Comment.create({
      postId: req.params.postId, content, parentId: null, ...authorFields(req),
    });
    const populated = { ...publicComment(comment.toObject()), replies: [] };
    req.app.get('io')?.to(`post_${req.params.postId}`).emit('comment_added', populated);
    res.status(201).json(populated);
  } catch (err) {
    console.error('Comment error:', err.message);
    res.status(500).json({ message: 'Le commentaire n’a pas pu être envoyé. Réessaie dans un instant.' });
  }
});

/* POST répondre à un commentaire */
router.post('/:commentId/reply', protect, async (req, res) => {
  if (!isId(req.params.commentId)) return res.status(400).json({ message: 'Commentaire introuvable.' });
  const content = cleanContent(req, res);
  if (!content) return;
  try {
    const parent = await Comment.findById(req.params.commentId).lean();
    if (!parent) return res.status(404).json({ message: 'Commentaire parent introuvable.' });
    const reply = await Comment.create({
      postId: parent.postId, content,
      parentId: parent.parentId || parent._id, // fil à un seul niveau, lisible
      ...authorFields(req),
    });
    const out = publicComment(reply.toObject());
    req.app.get('io')?.to(`post_${parent.postId}`).emit('reply_added', {
      commentId: String(parent.parentId || parent._id), reply: out,
    });
    res.status(201).json(out);
  } catch (err) {
    console.error('Reply error:', err.message);
    res.status(500).json({ message: 'La réponse n’a pas pu être envoyée. Réessaie dans un instant.' });
  }
});

/* POST liker / déliker */
router.post('/:commentId/like', protect, async (req, res) => {
  if (!isId(req.params.commentId)) return res.status(400).json({ message: 'Commentaire introuvable.' });
  try {
    const comment = await Comment.findById(req.params.commentId);
    if (!comment) return res.status(404).json({ message: 'Commentaire introuvable.' });
    comment.likedBy = comment.likedBy || [];
    const hasLiked = comment.likedBy.includes(req.admin.uid);
    comment.likedBy = hasLiked
      ? comment.likedBy.filter(id => id !== req.admin.uid)
      : [...comment.likedBy, req.admin.uid];
    comment.likes = comment.likedBy.length;
    await comment.save();
    req.app.get('io')?.to(`post_${comment.postId}`).emit('comment_liked', {
      commentId: req.params.commentId, likes: comment.likes, uid: req.admin.uid, liked: !hasLiked,
    });
    res.json({ likes: comment.likes, liked: !hasLiked });
  } catch (err) {
    console.error('Like error:', err.message);
    res.status(500).json({ message: 'Le like n’a pas pu être enregistré.' });
  }
});

/* DELETE supprimer son commentaire (ou admin), réponses incluses */
router.delete('/:commentId', protect, async (req, res) => {
  if (!isId(req.params.commentId)) return res.status(400).json({ message: 'Commentaire introuvable.' });
  try {
    const comment = await Comment.findById(req.params.commentId);
    if (!comment) return res.status(404).json({ message: 'Commentaire introuvable.' });
    const isOwn = comment.uid === req.admin.uid || comment.authorId === req.admin.uid
      || comment.email === req.admin.email;
    if (!isOwn && !req.admin.isSuperAdmin) return res.status(403).json({ message: 'Tu ne peux supprimer que tes propres commentaires.' });
    await Comment.deleteMany({ parentId: req.params.commentId });
    await Comment.findByIdAndDelete(req.params.commentId);
    req.app.get('io')?.to(`post_${comment.postId}`).emit('comment_deleted', { commentId: req.params.commentId });
    res.json({ message: 'Commentaire supprimé.' });
  } catch (err) {
    console.error('Delete comment error:', err.message);
    res.status(500).json({ message: 'La suppression a échoué. Réessaie.' });
  }
});

module.exports = router;
