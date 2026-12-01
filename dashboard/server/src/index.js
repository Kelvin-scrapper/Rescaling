const path = require('path');
const fs = require('fs');
const express = require('express');
const helmet = require('helmet');
const config = require('./config');
const { migrate } = require('./db');
const { startScheduler } = require('./sync');
const { loginHandler, requireAuth } = require('./auth');
const routes = require('./routes');

async function main() {
  await migrate();

  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(express.json());

  app.get('/healthz', (req, res) => res.send('ok'));
  app.post('/api/login', loginHandler);
  app.use('/api', requireAuth, routes);

  // Serve the built React app
  const clientDist = path.join(__dirname, '..', '..', 'client', 'dist');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get(/^(?!\/api).*/, (req, res) => res.sendFile(path.join(clientDist, 'index.html')));
  }

  app.listen(config.port, () => console.log(`Dashboard on http://localhost:${config.port}`));
  if (process.env.DISABLE_SYNC !== '1') startScheduler();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
