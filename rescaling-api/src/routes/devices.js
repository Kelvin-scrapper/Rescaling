const express = require('express');
const { authenticate } = require('../middleware/auth');
const { search, show } = require('../controllers/devicesController');

const router = express.Router();

router.get('/', authenticate, search);
router.get('/:serial', authenticate, show);

module.exports = router;
