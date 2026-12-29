import assert from 'node:assert/strict';
import test from 'node:test';
import { bulkMembershipMappingSchema } from './schema.js';

const validLocationId = 'a1111111-1111-4111-8111-111111111111';
const validPackageId = 'b2222222-2222-4222-8222-222222222222';

test('bulk membership mapping accepts an anonymous package group and target master', () => {
  const result = bulkMembershipMappingSchema.validate({
    locationId: validLocationId,
    sourceLocationId: null,
    legacyPackageLabel: 'Legacy package',
    mappingKind: 'package',
    packageId: validPackageId,
  });

  assert.equal(result.error, undefined);
  assert.equal(result.value.packageId, validPackageId);
});

test('bulk class mapping does not accept a package master', () => {
  const result = bulkMembershipMappingSchema.validate({
    locationId: validLocationId,
    sourceLocationId: null,
    legacyPackageLabel: 'Legacy class',
    mappingKind: 'class',
    packageId: validPackageId,
  });

  assert.ok(result.error);
});

test('bulk mapping rejects blank labels and unknown mapping kinds', () => {
  for (const values of [
    {
      locationId: validLocationId,
      sourceLocationId: null,
      legacyPackageLabel: '  ',
      mappingKind: 'package',
    },
    {
      locationId: validLocationId,
      sourceLocationId: null,
      legacyPackageLabel: 'Legacy package',
      mappingKind: 'customer',
    },
  ]) {
    assert.ok(bulkMembershipMappingSchema.validate(values).error);
  }
});
