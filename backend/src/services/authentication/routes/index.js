import { Router } from 'express';
import {
  login,
  customerLogin,
  registerCustomer,
  me,
  logout,
  refresh,
} from '../controller/authentication-controller.js';
import authentication from '../../../middleware/authentication.js';
import {
  loginSchema,
  registerCustomerSchema,
} from '../validator/schema.js';

const router = Router();

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

const validate = (schema) => (req, res, next) => {
  const { error, value } = schema.validate(req.body);

  if (error) return next(error);

  req.validated = value;
  next();
};

router.post('/login', validate(loginSchema), login);
router.post('/customer/login', validate(loginSchema), customerLogin);
router.post('/register', validate(registerCustomerSchema), registerCustomer);
router.post('/refresh', refresh);
router.post('/logout', authentication, logout);
router.get('/me', authentication, me);

export default router;