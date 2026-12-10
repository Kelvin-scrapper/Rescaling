const express = require('express');
const { authenticate } = require('../middleware/auth');
const { list, devices, performance } = require('../controllers/shiftsController');

const router = express.Router();

router.get('/', authenticate, list);
router.get('/devices', authenticate, devices);
router.get('/performance', authenticate, performance);

module.exports = router;
