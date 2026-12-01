const express = require('express');
const { authenticate } = require('../middleware/auth');
const { list, show } = require('../controllers/operatorsController');

const router = express.Router();

router.get('/', authenticate, list);
router.get('/:id', authenticate, show);

module.exports = router;
