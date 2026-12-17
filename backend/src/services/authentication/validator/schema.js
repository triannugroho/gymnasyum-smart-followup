import Joi from 'joi';

const loginSchema = Joi.object({
  email: Joi.string().email().required(),
  password: Joi.string().required(),
});

const registerCustomerSchema = Joi.object({
  name: Joi.string().trim().min(2).max(100).required(),
  email: Joi.string().trim().email().max(150).lowercase().required(),
  portalLinkCode: Joi.string().pattern(/^\d{12}$/).optional(),
  gymLocationId: Joi.string()
    .guid({ version: ['uuidv4', 'uuidv5'] })
    .required(),
  password: Joi.string()
    .min(8)
    .max(128)
    .required(),
  whatsappNumber: Joi.string()
    .trim()
    .pattern(/^\+?[0-9\s().-]{8,24}$/)
    .custom((value, helpers) => {
      const digitCount = value.replace(/\D/g, '').length;
      if (digitCount < 8 || digitCount > 15) {
        return helpers.error('string.whatsappNumber');
      }
      return value;
    })
    .messages({
      'string.whatsappNumber': 'Nomor WhatsApp harus berisi 8 sampai 15 digit.',
    })
    .required(),
});

export {
  loginSchema,
  registerCustomerSchema,
};