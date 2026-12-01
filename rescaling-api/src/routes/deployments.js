const express = require('express');
const { authenticate } = require('../middleware/auth');
const { days, matrix, summary, summaries, log } = require('../controllers/deploymentsController');

const router = express.Router();

router.get('/days', authenticate, days);
router.get('/matrix', authenticate, matrix);
router.get('/summary', authenticate, summary);
router.get('/summaries', authenticate, summaries);
router.get('/log', authenticate, log);

module.exports = router;
