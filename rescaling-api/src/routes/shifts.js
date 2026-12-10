const express = require('express');
const { authenticate } = require('../middleware/auth');
const { list, devices, performance, operatorPerformance } = require('../controllers/shiftsController');

const router = express.Router();

router.get('/', authenticate, list);
router.get('/devices', authenticate, devices);
router.get('/performance', authenticate, performance);
router.get('/performance/operators/:id', authenticate, operatorPerformance);

module.exports = router;
