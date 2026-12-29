const recommendationFixtures = [
  {
    key: 'bintaro-ayu-lestari',
    locationName: 'Gymnasium Bintaro',
    email: 'ayu.lestari.bintaro26@gmail.com',
  },
  {
    key: 'bintaro-dewi-anggraini',
    locationName: 'Gymnasium Bintaro',
    email: 'dewi.anggraini.demo@gmail.com',
  },
  {
    key: 'bintaro-rina-kusuma',
    locationName: 'Gymnasium Bintaro',
    email: 'rina.kusuma.demo@gmail.com',
  },
  {
    key: 'kemang-amelia-putri',
    locationName: 'Gymnasium Kemang',
    email: 'amelia.putri96@gmail.com',
  },
  {
    key: 'kemang-kevin-pratama',
    locationName: 'Gymnasium Kemang',
    email: 'kevin.pratama93@gmail.com',
  },
  {
    key: 'galaxy-bagas-saputra',
    locationName: 'Gymnasyum Galaxy',
    email: 'bagas.saputra91@gmail.com',
  },
  {
    key: 'galaxy-rendy-kurniawan',
    locationName: 'Gymnasyum Galaxy',
    email: 'rendy.kurniawan90@gmail.com',
  },
  {
    key: 'galaxy-tiara-maharani',
    locationName: 'Gymnasyum Galaxy',
    email: 'tiara.maharani97@gmail.com',
  },
];

const inactivityReasons = [
  'Belum ada riwayat kunjungan pada membership aktif.',
  '0 kunjungan dalam 30 hari terakhir.',
  'Tidak ada absensi dalam 14 hari terakhir.',
];

const readCandidate = async (client, fixture) => {
  const result = await client.query(
    `SELECT customer.id AS customer_id, customer.status AS customer_status,
       membership.status AS membership_status, membership.gym_location_id,
       membership.membership_end, location.name AS location_name,
       activity.last_visit, activity.visits_last_14_days,
       activity.visits_last_30_days,
       reminder_activity.no_response_count
     FROM customers customer
     JOIN customer_memberships membership
       ON membership.customer_id = customer.id
     JOIN gym_locations location
       ON location.id = membership.gym_location_id
     LEFT JOIN LATERAL (
       SELECT MAX(COALESCE(attendance.checked_in_at, attendance.created_at))
           FILTER (WHERE attendance.status IN ('present', 'late')) AS last_visit,
         COUNT(attendance.id) FILTER (
           WHERE attendance.status IN ('present', 'late')
             AND COALESCE(attendance.checked_in_at, attendance.created_at)
               >= NOW() - INTERVAL '14 days'
         )::int AS visits_last_14_days,
         COUNT(attendance.id) FILTER (
           WHERE attendance.status IN ('present', 'late')
             AND COALESCE(attendance.checked_in_at, attendance.created_at)
               >= NOW() - INTERVAL '30 days'
         )::int AS visits_last_30_days
       FROM attendances attendance
       JOIN schedules schedule
         ON schedule.id = attendance.schedule_id
         AND schedule.gym_location_id = membership.gym_location_id
       WHERE attendance.customer_id = customer.id
     ) activity ON TRUE
     LEFT JOIN LATERAL (
       SELECT COUNT(*)::int AS no_response_count
       FROM reminders reminder
       WHERE reminder.customer_id = customer.id
         AND reminder.gym_location_id = membership.gym_location_id
         AND reminder.status = 'no_response'
     ) reminder_activity ON TRUE
     WHERE LOWER(customer.email) = LOWER($1)
       AND location.name = $2
     ORDER BY
       CASE WHEN customer.status = 'active' THEN 0 ELSE 1 END,
       CASE WHEN membership.status = 'active' THEN 0 ELSE 1 END,
       membership.created_at DESC, membership.id DESC
     LIMIT 1`,
    [fixture.email, fixture.locationName],
  );
  return result.rows[0] || null;
};

const createRecommendation = async (client, fixture, candidate, reason) => {
  const sourceSnapshot = {
    classificationMethod: 'rule-based',
    fixtureSource: 'local-followup-recommendations',
    localFixtureKey: fixture.key,
    membershipEnd: candidate.membership_end,
    lastVisit: candidate.last_visit,
    visitsLast14Days: candidate.visits_last_14_days,
    visitsLast30Days: candidate.visits_last_30_days,
    noResponseCount: candidate.no_response_count,
  };
  await client.query(
    `INSERT INTO followup_recommendations
       (customer_id, status, priority, reason, recommended_action,
        source_snapshot, gym_location_id)
     VALUES ($1, 'pending', 'medium', $2,
       'Evaluasi pelanggan yang tidak aktif', $3::jsonb, $4)`,
    [
      candidate.customer_id,
      reason,
      JSON.stringify(sourceSnapshot),
      candidate.gym_location_id,
    ],
  );
};

export const seedFollowupRecommendationFixtures = async (client) => {
  await client.query(
    `SELECT pg_advisory_xact_lock(
       hashtext('gymnasium-local-followup-recommendation-fixtures')
     )`,
  );

  const summary = {
    created: 0,
    unchanged: 0,
    skippedExisting: 0,
    locations: {},
  };

  for (let index = 0; index < recommendationFixtures.length; index += 1) {
    const fixture = recommendationFixtures[index];
    const candidate = await readCandidate(client, fixture);
    if (!candidate) {
      throw new Error(
        `Expected a member record in ${fixture.locationName} for fixture ${fixture.key}.`,
      );
    }
    summary.locations[fixture.locationName] = (
      summary.locations[fixture.locationName] || 0
    ) + 1;

    const existingFixture = await client.query(
      `SELECT id, status
       FROM followup_recommendations
       WHERE customer_id = $1 AND gym_location_id = $2
         AND source_snapshot ->> 'localFixtureKey' = $3
       ORDER BY created_at DESC
       LIMIT 1`,
      [candidate.customer_id, candidate.gym_location_id, fixture.key],
    );
    if (existingFixture.rowCount) {
      summary.unchanged += 1;
      continue;
    }

    const existingPending = await client.query(
      `SELECT id
       FROM followup_recommendations
       WHERE customer_id = $1 AND gym_location_id = $2
         AND status = 'pending'
       LIMIT 1`,
      [candidate.customer_id, candidate.gym_location_id],
    );
    const recentlyReviewed = await client.query(
      `SELECT id
       FROM followup_recommendations
       WHERE customer_id = $1 AND gym_location_id = $2
         AND status <> 'pending'
         AND created_at >= NOW() - INTERVAL '30 days'
       LIMIT 1`,
      [candidate.customer_id, candidate.gym_location_id],
    );

    if (existingPending.rowCount || recentlyReviewed.rowCount) {
      summary.skippedExisting += 1;
      continue;
    }
    if (
      candidate.customer_status !== 'active'
      || candidate.membership_status !== 'active'
    ) {
      throw new Error(
        `Fixture ${fixture.key} requires an active customer membership.`,
      );
    }
    if (
      Number(candidate.visits_last_14_days) !== 0
      || Number(candidate.visits_last_30_days) !== 0
    ) {
      throw new Error(
        `Fixture ${fixture.key} does not match the no-visit rule; refusing to seed a stale recommendation.`,
      );
    }

    const reason = inactivityReasons[index % inactivityReasons.length];
    await createRecommendation(client, fixture, candidate, reason);
    summary.created += 1;
  }

  return summary;
};
