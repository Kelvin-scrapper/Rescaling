const express = require('express');
const { authenticate, requireRole } = require('../middleware/auth');
const { list, create, update, logs } = require('../controllers/usersController');

const router = express.Router();
const admin = [authenticate, requireRole('Admin')];

router.get('/', ...admin, list);
router.post('/', ...admin, create);
router.get('/logs', ...admin, logs);
router.patch('/:id', ...admin, update);

module.exports = router;
