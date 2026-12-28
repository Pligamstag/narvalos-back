require('dotenv').config();

const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const http = require('http');
const { Server } = require('socket.io');

// Ne pas bloquer les requêtes sur la création automatique des index au
// démarrage (base neuve/resetée): les index se créent hors chemin critique.
mongoose.set('autoIndex', false);

const authRoutes = require('./routes/authRoutes');
const postRoutes = require('./routes/postRoutes');
const profileRoutes = require('./routes/profileRoutes');
const commentRoutes = require('./routes/commentRoutes');
const statsRoutes = require('./routes/statsRoutes');

const app = express();
const server = http.createServer(app);

const io = new Server(server, {
  cors: {
    origin: [
      'https://narvaloblog.netlify.app',
      'http://localhost:3000',
      'http://127.0.0.1:5500',
    ],
    methods: ['GET', 'POST']
  }
});

const PORT = process.env.PORT || 3000;

app.use(cors({
  origin: ['https://narvaloblog.netlify.app', 'http://localhost:3000', 'http://127.0.0.1:5500'],
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  credentials: true,
}));

app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true }));
// Ne jamais servir le dépôt backend en statique (fichiers serveur, config).

app.set('io', io);

// Santé toujours accessible, même base déconnectée. Le diagnostic vérifie
// une vraie lecture (ping + comptages), pas seulement l'état de connexion:
// « connected » avec des routes en 500 doit se voir ici, sans secret.
app.get('/api/health', async (req, res) => {
  const connected = mongoose.connection.readyState === 1;
  const out = { status: connected ? 'ok' : 'degraded', database: connected ? 'connected' : 'disconnected' };
  if (!connected) return res.json(out);
  out.dbName = mongoose.connection.name;
  try {
    await mongoose.connection.db.admin().ping();
    out.ping = 'ok';
    out.posts = await mongoose.connection.db.collection('posts').countDocuments({}, { maxTimeMS: 5000 });
    out.profiles = await mongoose.connection.db.collection('profiles').countDocuments({}, { maxTimeMS: 5000 });
  } catch (err) {
    out.status = 'degraded';
    out.queryError = { name: err.name, code: err.code || null, message: String(err.message || err).slice(0, 300) };
    console.error('❌ Health query error:', err);
  }
  res.json(out);
});

// Sans Mongo, répondre vite en 503 au lieu de laisser Mongoose bufferiser
// les requêtes jusqu'au timeout du front (écran « serveur met trop de temps »).
app.use('/api', (req, res, next) => {
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({ message: 'Base de données momentanément indisponible, réessaie dans quelques instants.' });
  }
  next();
});

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/posts', postRoutes);
app.use('/api/profiles', profileRoutes);
app.use('/api/comments', commentRoutes);
app.use('/api/stats', statsRoutes);

app.get('/', (req, res) => res.json({ status: 'ok', service: 'narvalos-back' }));
app.use('/api', (req, res) => res.status(404).json({ message: 'Route API introuvable.' }));

// WebSocket avec compteur online
let onlineUsers = 0;

io.on('connection', (socket) => {
  onlineUsers++;
  app.set('onlineUsers', onlineUsers);
  io.emit('online_count', onlineUsers);
  console.log(`✅ Utilisateur connecté (${onlineUsers} en ligne)`);

  socket.on('join_post', (postId) => {
    socket.join(`post_${postId}`);
  });

  socket.on('new_comment', (data) => {
    io.to(`post_${data.postId}`).emit('comment_added', data.comment);
  });

  socket.on('reaction', (data) => {
    io.to(`post_${data.postId}`).emit('reaction_update', data);
  });

  socket.on('disconnect', () => {
    onlineUsers = Math.max(0, onlineUsers - 1);
    app.set('onlineUsers', onlineUsers);
    io.emit('online_count', onlineUsers);
    console.log(`❌ Utilisateur déconnecté (${onlineUsers} en ligne)`);
  });
});

// Stocker onlineUsers dans app pour statsRoutes
app.set('onlineUsers', onlineUsers);

server.listen(PORT, () => console.log(`🚀 Les Narvalos sur http://localhost:${PORT}`));

let mongoConnecting = false;
function connectMongo() {
  if (!process.env.MONGO_URI) {
    console.error('❌ MONGO_URI manquante : définir la variable sur Render (Environment). API en mode dégradé, voir /api/health.');
    return;
  }
  if (mongoConnecting || mongoose.connection.readyState === 1) return;
  mongoConnecting = true;
  mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 })
    .then(() => console.log('✅ MongoDB connecté'))
    .catch(err => {
      console.error('❌ Erreur MongoDB:', err.message, '— nouvel essai dans 15 s');
      setTimeout(connectMongo, 15000);
    })
    .finally(() => { mongoConnecting = false; });
}
mongoose.connection.on('disconnected', () => {
  console.error('❌ MongoDB déconnecté — reconnexion dans 15 s');
  setTimeout(connectMongo, 15000);
});
connectMongo();
