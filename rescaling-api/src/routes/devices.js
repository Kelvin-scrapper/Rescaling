const express = require('express');
const { authenticate } = require('../middleware/auth');
const { search, show, clips, clipBars } = require('../controllers/devicesController');

const { clipStream } = require('../utils/clipStream');

const router = express.Router();

// Signed link (see utils/clipStream.js), so no login header: <video> can't send one.
router.get('/clip-stream', clipStream);

router.get('/', authenticate, search);
router.get('/clipbars', authenticate, clipBars);
router.get('/:serial/clips', authenticate, clips);
router.get('/:serial', authenticate, show);

module.exports = router;
