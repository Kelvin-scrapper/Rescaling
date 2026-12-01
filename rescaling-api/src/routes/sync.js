const express = require('express');
const { authenticate, requireRole } = require('../middleware/auth');
const { status, runNow } = require('../controllers/syncController');

const router = express.Router();

router.get('/status', authenticate, status);
router.post('/', authenticate, requireRole('Admin'), runNow);

module.exports = router;
