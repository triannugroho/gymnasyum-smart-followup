const allowedSpvLocationNames = [
  'Gymnasium Bintaro',
  'Gymnasium Kemang',
  'Gymnasyum Galaxy',
];

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const getRequestedLocationId = (req) => {
  const headerLocationId = req.get('x-gym-location-id');
  const queryLocationIds = [
    req.query?.location_id,
    req.query?.gym_location_id,
  ].filter((locationId) => locationId !== undefined);
  const requestedLocationIds = [
    ...(headerLocationId === undefined ? [] : [headerLocationId]),
    ...queryLocationIds,
  ];

  if (
    requestedLocationIds.some(
      (locationId) => typeof locationId !== 'string'
        || !uuidPattern.test(locationId),
    )
  ) {
    return { error: 'ID cabang aktif tidak valid.' };
  }

  if (new Set(requestedLocationIds).size > 1) {
    return { error: 'Permintaan memilih lebih dari satu cabang.' };
  }

  return {
    locationId: requestedLocationIds[0] || req.user.gym_location_id,
  };
};

export const resolveLocationScope = async (req, query) => {
  const { gym_location_id: defaultLocationId, gym_location_status: defaultStatus } =
    req.user;

  if (!defaultLocationId || defaultStatus !== 'active') {
    return {
      error: 'Akun belum ditugaskan ke cabang aktif. Hubungi Admin.',
      status: 403,
    };
  }

  const requested = getRequestedLocationId(req);
  if (requested.error) {
    return { error: requested.error, status: 400 };
  }
  if (!requested.locationId) {
    return {
      error: 'Akun belum ditugaskan ke cabang aktif. Hubungi Admin.',
      status: 403,
    };
  }

  const result = await query(
    `SELECT id, name, status
     FROM public.gym_locations
     WHERE id = $1
       AND status = 'active'
       AND name = ANY($2::text[])`,
    [requested.locationId, allowedSpvLocationNames],
  );
  const location = result.rows[0];
  if (!location) {
    return {
      error: 'Cabang tidak aktif atau tidak tersedia untuk akses SPV.',
      status: 403,
    };
  }

  return { location };
};
