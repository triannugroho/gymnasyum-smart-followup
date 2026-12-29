const normalizeCustomerPhone = (phone) => {
  const digits = String(phone ?? '').replace(/\D/g, '');
  return digits.startsWith('0') ? `62${digits.slice(1)}` : digits;
};

const isValidCustomerPhone = (phone) => /^\d{8,15}$/.test(phone);

export {
  normalizeCustomerPhone,
  isValidCustomerPhone,
};
