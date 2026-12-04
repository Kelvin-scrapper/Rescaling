const express = require('express');
const { authenticate } = require('../middleware/auth');
const { list, devices } = require('../controllers/shiftsController');

const router = express.Router();

router.get('/', authenticate, list);
router.get('/devices', authenticate, devices);

module.exports = router;
