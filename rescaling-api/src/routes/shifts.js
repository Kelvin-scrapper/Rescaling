const express = require('express');
const { authenticate } = require('../middleware/auth');
const { list } = require('../controllers/shiftsController');

const router = express.Router();

router.get('/', authenticate, list);

module.exports = router;
