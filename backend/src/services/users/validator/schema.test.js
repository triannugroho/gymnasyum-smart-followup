import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.PGPASSWORD_APP ||= 'test-only-no-connection';

const { default: UserRepositories } = await import(
  '../repositories/user-repositories.js'
);
const { updateOwnProfile } = await import('../controller/user-controller.js');
const { updateOwnProfileSchema } = await import('./schema.js');

const callUpdateOwnProfile = async (validated) => {
  const result = { statusCode: null, body: null };
  const res = {
    status(statusCode) {
      result.statusCode = statusCode;
      return this;
    },
    json(body) {
      result.body = body;
      return this;
    },
  };
  await updateOwnProfile({
    user: { id: 'customer-id', role: 'customer' },
    validated,
  }, res, (error) => {
    throw error;
  });
  return result;
};

test('profile updates save optional details and normalize empty strings to null', async () => {
  const originalFindByEmail = UserRepositories.findByEmail;
  const originalUpdateOwnProfile = UserRepositories.updateOwnProfile;
  let savedProfile;

  UserRepositories.findByEmail = async () => null;
  UserRepositories.updateOwnProfile = async (id, profile) => {
    assert.equal(id, 'customer-id');
    savedProfile = profile;
    return profile;
  };

  try {
    const { value, error } = updateOwnProfileSchema.validate({
      name: 'Nama Customer',
      email: 'customer@example.com',
      whatsappNumber: '081234567890',
      gender: 'female',
      address: '  Jalan Gym  ',
      emergency_contact_name: '',
      emergency_contact_phone: '  ',
    });

    assert.equal(error, undefined);
    const result = await callUpdateOwnProfile(value);

    assert.equal(result.statusCode, 200);
    assert.equal(savedProfile.gender, 'female');
    assert.equal(savedProfile.address, 'Jalan Gym');
    assert.equal(savedProfile.emergency_contact_name, null);
    assert.equal(savedProfile.emergency_contact_phone, null);
  } finally {
    UserRepositories.findByEmail = originalFindByEmail;
    UserRepositories.updateOwnProfile = originalUpdateOwnProfile;
  }
});

test('customer profile updates require a WhatsApp number', async () => {
  const { value, error } = updateOwnProfileSchema.validate({
    name: 'Nama Customer',
    email: 'customer@example.com',
  });

  assert.equal(error, undefined);
  const result = await callUpdateOwnProfile(value);

  assert.equal(result.statusCode, 400);
  assert.equal(result.body.message, 'Nomor WhatsApp wajib diisi.');
});
