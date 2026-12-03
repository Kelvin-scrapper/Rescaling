const express = require('express');
const { authenticate } = require('../middleware/auth');
const { empty, emptyDay, out, cards } = require('../controllers/camerasController');

const router = express.Router();

router.get('/empty', authenticate, empty);
router.get('/empty/:day', authenticate, emptyDay);
router.get('/out', authenticate, out);
router.get('/cards', authenticate, cards);

module.exports = router;
