const express = require('express');
const session = require('express-session');
const cookieParser = require('cookie-parser');
const { doubleCsrf } = require('csrf-csrf');
const db = require('./db');
const bcrypt = require('bcrypt');


const app = express();
const PORT = 3000;

app.set('view engine', 'ejs');
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));
app.use(session({
  secret: 'supersecretkey',
  resave: false,
  saveUninitialized: false
}));
app.use(cookieParser());

const { generateCsrfToken, doubleCsrfProtection } = doubleCsrf({
  getSecret: () => 'csrf-secret-key-change-this',
  getSessionIdentifier: (req) => req.session.id,
  cookieName: 'csrf-token',
  cookieOptions: { sameSite: 'strict', secure: false },
  getCsrfTokenFromRequest: (req) => req.body?.['csrf-token'],
});
app.use(doubleCsrfProtection);

app.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

// Signup page
app.get('/signup', (req, res) => {
  req.session.csrfInitialized = true;
  const csrfToken = generateCsrfToken(req, res);
  res.render('signup', { csrfToken });
});

// Signup form submission
app.post('/signup', (req, res) => {
  const { username, password } = req.body;
  const hashedPassword = bcrypt.hashSync(password, 10);
  db.prepare('INSERT INTO users (username, password) VALUES (?, ?)').run(username, hashedPassword);
  res.redirect('/login');
});

// Login page
app.get('/login', (req, res) => {
  req.session.csrfInitialized = true;
  const csrfToken = generateCsrfToken(req, res);
  res.render('login', { csrfToken });
});

// Login form submission
app.post('/login', (req, res) => {
  const { username, password } = req.body;
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);

  if (user && bcrypt.compareSync(password, user.password)) {
    req.session.regenerate((err) => {
      if (err) return res.send('Something went wrong. Please try again.');
      req.session.userId = user.id;
      req.session.isAdmin = user.is_admin;
      res.redirect('/dashboard');
    });
  } else {
    res.send('Invalid username or password. <a href="/login">Try again</a>');
  }
});

// Logout
app.get('/logout', (req, res) => {
  req.session.destroy(() => {
    res.redirect('/login');
  });
});

// Dashboard - requires login
app.get('/dashboard', (req, res) => {
  if (!req.session.userId) return res.redirect('/login');
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.userId);
  const csrfToken = generateCsrfToken(req, res);
  res.render('dashboard', { user, result: req.query.result, amount: req.query.amount, csrfToken });
});

const settleBet = db.transaction((userId, betAmount, choice, won) => {
  const delta = won ? betAmount : -betAmount;
  const result = db.prepare(
    'UPDATE users SET balance = balance + ? WHERE id = ? AND balance >= ?'
  ).run(delta, userId, betAmount);

  if (result.changes === 0) return false;

  db.prepare('INSERT INTO bets (user_id, amount, choice, result, timestamp) VALUES (?, ?, ?, ?, ?)')
    .run(userId, betAmount, choice, won ? 'win' : 'loss', new Date().toISOString());
  return true;
});

// Place a bet
app.post('/bet', (req, res) => {
  if (!req.session.userId) return res.redirect('/login');

  const { choice, amount } = req.body;
  const betAmount = Number(amount);

  if (!Number.isInteger(betAmount) || betAmount <= 0) {
    return res.send('Invalid bet amount. <a href="/dashboard">Back to Dashboard</a>');
  }

  const outcome = Math.random() < 0.5 ? 'heads' : 'tails';
  const won = outcome === choice;

  if (!settleBet(req.session.userId, betAmount, choice, won)) {
    return res.send('Insufficient balance for this bet. <a href="/dashboard">Back to Dashboard</a>');
  }

  res.redirect(`/dashboard?result=${won ? 'win' : 'loss'}&amount=${betAmount}`);
});

// Bet history
app.get('/history', (req, res) => {
  if (!req.session.userId) return res.redirect('/login');
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.userId);

  const filter = req.query.result;
  let bets;
  if (filter === 'win' || filter === 'loss') {
    bets = db.prepare('SELECT * FROM bets WHERE user_id = ? AND result = ?')
      .all(req.session.userId, filter);
  } else {
    bets = db.prepare('SELECT * FROM bets WHERE user_id = ?').all(req.session.userId);
  }

  res.render('history', { bets, user });
});

// Admin panel
app.get('/admin', (req, res) => {
  if (!req.session.userId) return res.redirect('/login');
  if (!req.session.isAdmin) return res.send('Access denied. Admins only.');
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.userId);
  const users = db.prepare('SELECT * FROM users').all();
  const csrfToken = generateCsrfToken(req, res);
  res.render('admin', { users, user, csrfToken });
});

// Admin: update a user's balance
app.post('/admin/update-balance', (req, res) => {
  if (!req.session.userId || !req.session.isAdmin) {
    return res.send('Access denied.');
  }
  const { userId, newBalance } = req.body;
  db.prepare('UPDATE users SET balance = ? WHERE id = ?').run(parseInt(newBalance), userId);
  res.redirect('/admin');
});

app.get('/profile/edit', (req, res) => {
  if (!req.session.userId) return res.redirect('/login');
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.userId);
  const csrfToken = generateCsrfToken(req, res);
  res.render('edit-profile', { user, csrfToken });
});

app.post('/profile/edit', (req, res) => {
  if (!req.session.userId) return res.redirect('/login');
  const { bio } = req.body;
  db.prepare('UPDATE users SET bio = ? WHERE id = ?').run(bio, req.session.userId);
  res.redirect(`/profile/${req.session.userId}`);
});

// View a user's profile
app.get('/profile/:id', (req, res) => {
  if (!req.session.userId) return res.redirect('/login');

  const requestedId = parseInt(req.params.id);

  if (requestedId !== req.session.userId && !req.session.isAdmin) {
    return res.status(403).send('Access denied. You can only view your own profile.');
  }

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(requestedId);
  res.render('profile', { user });
});

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});