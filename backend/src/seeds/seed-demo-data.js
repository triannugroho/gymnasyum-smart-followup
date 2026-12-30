import 'dotenv/config';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import '../config/environment.js';
import { resolveDatabaseProvisioningConfig } from '../config/database-provisioning-config.js';
import RecommendationService from '../services/followups/services/recommendation-service.js';
import ReminderSchedulerService from '../services/reminders/services/reminder-scheduler-service.js';
import { normalizeCustomerPhone } from '../utils/customer-phone.js';
import { seedFollowupRecommendationFixtures } from './followup-recommendation-fixtures.js';
import { demoMembers as demoMemberFixtures } from './demo-members.js';
import {
  getProvenanceContext,
  runWithProvenanceContext,
  setLocalProvenanceContext,
} from '../utils/provenance-context.js';

const primaryDatabaseName = 'gymnasyum_db';
const primaryDatabaseConfirmationVariable = 'GYMNASIUM_PRIMARY_DATABASE_CONFIRM';
const officialGymLocations = [
  { name: 'Gymnasyum Bintaro', slug: 'bintaro' },
  { name: 'Gymnasyum Kemang', slug: 'kemang' },
  { name: 'Gymnasyum Galaxy', slug: 'galaxy' },
];
const demoVenueNames = [
  'Gymnasyum Bintaro',
  'Gymnasyum Kemang',
  'Gymnasyum Galaxy',
];
const legacyVenueNames = [
  { oldName: 'Demo Studio Bintaro', newName: 'Gymnasyum Bintaro' },
  { oldName: 'Demo Studio Kemang', newName: 'Gymnasyum Kemang' },
  { oldName: 'Demo Studio Galaxy', newName: 'Gymnasyum Galaxy' },
];
const legacyGymLocationNames = [
  { oldName: 'Gymnasium Bintaro', newName: 'Gymnasyum Bintaro' },
  { oldName: 'Gymnasium Kemang', newName: 'Gymnasyum Kemang' },
  { oldName: 'Gymnasium Galaxy', newName: 'Gymnasyum Galaxy' },
];

const legacyDemoMembers = [
  { name: 'Nanda Putri', phone: '081273846195', lastVisitDays: null, recentVisits: 0, endDays: 90, pendingReminders: 2 },
  { name: 'Aditya Pratama', phone: '081364918276', lastVisitDays: 45, recentVisits: 0, endDays: 90 },
  { name: 'Citra Maharani', phone: '082157394608', lastVisitDays: 60, recentVisits: 0, endDays: 90 },
  { name: 'Rizky Ramadhan', phone: '082286427153', lastVisitDays: 1, recentVisits: 1, endDays: 90, pendingReminders: 2 },
  { name: 'Maya Lestari', phone: '085149682731', lastVisitDays: 3, recentVisits: 2, endDays: 2 },
  { name: 'Dimas Wicaksono', phone: '085273159486', lastVisitDays: 45, recentVisits: 0, endDays: -5 },
  { name: 'Intan Permata', phone: '085726845913', lastVisitDays: 21, recentVisits: 1, endDays: 90 },
  { name: 'Fajar Nugroho', phone: '088193746205', lastVisitDays: 7, recentVisits: 1, endDays: 90 },
  { name: 'Salsabila Anindya', phone: '081259473068', lastVisitDays: 3, recentVisits: 2, endDays: 10 },
  { name: 'Bagas Firmansyah', phone: '081382614759', lastVisitDays: 3, recentVisits: 2, endDays: 90, pendingReminders: 1 },
  { name: 'Nadia Oktaviani', phone: '082134968275', lastVisitDays: null, recentVisits: 0, endDays: 30, newMember: true },
  { name: 'Reza Kurniawan', phone: '082271583946', lastVisitDays: null, recentVisits: 0, endDays: 30, newMember: true },
  { name: 'Ayu Puspitasari', phone: '085168439271', lastVisitDays: 25, recentVisits: 1, endDays: 90 },
  { name: 'Farhan Maulana', phone: '085239275814', lastVisitDays: 3, recentVisits: 2, endDays: 25 },
  { name: 'Tiara Anggraini', phone: '085794162385', lastVisitDays: 6, recentVisits: 2, endDays: 25 },
  { name: 'Ilham Setiawan', phone: '088152637492', lastVisitDays: 1, recentVisits: 2, endDays: 25 },
  { name: 'Vina Kartika', phone: '081286742931', lastVisitDays: 3, recentVisits: 2, endDays: 25 },
  { name: 'Yoga Pratama', phone: '081327596843', lastVisitDays: 6, recentVisits: 2, endDays: 25 },
  { name: 'Putri Amelia', phone: '082194821576', lastVisitDays: 1, recentVisits: 2, endDays: 25 },
  { name: 'Arif Hidayat', phone: '082243679182', lastVisitDays: 3, recentVisits: 2, endDays: 25 },
  { name: 'Laila Safitri', phone: '085182953647', lastVisitDays: 6, recentVisits: 2, endDays: 25 },
  { name: 'Kevin Mahendra', phone: '085264718359', lastVisitDays: 1, recentVisits: 2, endDays: 25 },
  { name: 'Dwi Handayani', phone: '085731589624', lastVisitDays: 3, recentVisits: 2, endDays: 25 },
  { name: 'Rangga Saputra', phone: '088179425168', lastVisitDays: 6, recentVisits: 2, endDays: 25 },
  { name: 'Rani Kusuma', phone: '081234697528', lastVisitDays: 1, recentVisits: 2, endDays: 25 },
  { name: 'Aldi Firmansyah', phone: '081395832147', lastVisitDays: 3, recentVisits: 2, endDays: 25 },
  {
    name: 'Shinta Maharani',
    phone: '082162748395',
    lastVisitDays: 6,
    recentVisits: 2,
    endDays: 25,
    contactPermission: false,
  },
];
const getDemoMemberEmail = (member) => {
  const [firstName, ...remainingName] = member.name.toLowerCase().split(' ');
  const sameFirstNameCount = legacyDemoMembers.filter(
    (candidate) => candidate.name.split(' ')[0].toLowerCase() === firstName,
  ).length;
  const emailName = sameFirstNameCount > 1
    ? `${firstName}.${remainingName.join('.')}`
    : firstName;
  return `${emailName}@gmail.com`;
};
const legacyDemoMemberEmails = legacyDemoMembers.map(getDemoMemberEmail);
const demoMembers = demoMemberFixtures;
const demoMemberEmails = demoMembers.map(({ email }) => email.toLowerCase());
const isWomenOnlyClass = (className) => (
  typeof className === 'string'
  && /\bwom[ae]n[-\s]+only\b/i.test(className)
);
const demoFollowupSubjects = [
  'Follow-up perpanjangan paket membership',
  'Konfirmasi jadwal sesi perdana',
  'Penawaran upgrade ke paket 12 sesi',
  'Cek progres latihan member',
  'Pengingat kunjungan gym pekan ini',
  'Konfirmasi kelanjutan program latihan',
  'Penawaran sesi personal training',
  'Follow-up masa aktif membership',
];

const historicalScheduleOffsets = [
  90, 75, 60, 45, 30, 27, 24, 21, 18, 15, 12, 9, 6, 3, 1,
];
const historicalLegacyScheduleTitles = [
  'Functional Fitness',
  'Full Body Workout',
  'Cardio Burn Class',
  'HIIT Training',
  'Strength & Conditioning',
  'Morning Strength Training',
  'Beginner Fitness Class',
  'Core & Mobility',
  'Power Circuit',
  'Total Body Conditioning',
  'Athletic Performance',
  'Endurance Training',
  'Lower Body Strength',
  'Upper Body Workout',
  'Bootcamp Circuit',
];
const timestampDaysAgo = (days, hours = 10) => {
  const date = new Date();
  date.setDate(date.getDate() - days);
  date.setHours(hours, 0, 0, 0);
  return date;
};
const timestampDaysAhead = (days, hours = 10) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  date.setHours(hours, 0, 0, 0);
  return date;
};
const dateDaysFromNow = (days) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
};
const seedMessage = (memberNumber, code) => (
  `[DEMO-SEED] ${code} for demo member ${String(memberNumber).padStart(2, '0')}`
);

const requireVerifiedDemoDatabase = async (client) => {
  const result = await client.query(
    `SELECT current_database() AS database,
       session_user::text AS session_user,
       current_user::text AS current_user,
       inet_server_addr()::text AS server_address,
       inet_server_port() AS server_port,
       (inet_server_addr() <<= '127.0.0.0/8'::inet
         OR inet_server_addr() <<= '::1/128'::inet) AS local_server`,
  );
  const { database } = result.rows[0];
  if (
    database !== primaryDatabaseName
    || process.env[primaryDatabaseConfirmationVariable] !== primaryDatabaseName
    || process.env.PGHOST !== 'localhost'
    || process.env.PGPORT !== '5432'
    || result.rows[0].server_port !== 5432
    || !result.rows[0].local_server
    || result.rows[0].session_user !== 'gymnasium_migrator'
    || result.rows[0].current_user !== 'gymnasium_owner'
  ) {
    throw new Error(
      `Demo seed refused. Require explicit confirmation for ${primaryDatabaseName} on localhost:5432 and a loopback connection. Connected database: ${database}.`,
    );
  }
  return result.rows[0];
};

const ensureGymLocations = async (client) => {
  for (const { oldName, newName } of legacyGymLocationNames) {
    await client.query(
      `UPDATE gym_locations old_location
       SET name = $2, updated_at = NOW()
       WHERE old_location.name = $1
         AND NOT EXISTS (
           SELECT 1 FROM gym_locations current_location
           WHERE current_location.name = $2
         )`,
      [oldName, newName],
    );
    const remainingLegacyLocation = await client.query(
      `SELECT EXISTS (
         SELECT 1 FROM gym_locations WHERE name = $1
       ) AS exists`,
      [oldName],
    );
    if (remainingLegacyLocation.rows[0].exists) {
      throw new Error(
        `Both legacy and official gym locations exist for ${newName}; reconcile them before seeding.`,
      );
    }
  }
  for (const location of officialGymLocations) {
    await client.query(
      `INSERT INTO gym_locations (name)
       VALUES ($1)
       ON CONFLICT (name) DO NOTHING`,
      [location.name],
    );
  }
  const result = await client.query(
    `SELECT id, name
     FROM gym_locations
     WHERE name = ANY($1::text[]) AND status = 'active'`,
    [officialGymLocations.map(({ name }) => name)],
  );
  if (result.rowCount !== officialGymLocations.length) {
    throw new Error('All three official active gym locations are required for demo data.');
  }
  return officialGymLocations.map((location) => ({
    ...location,
    id: result.rows.find((row) => row.name === location.name).id,
  }));
};

const selectExistingDemoUsers = async (client, gymLocations) => {
  const result = await client.query(
    `SELECT id, role, gym_location_id AS "gymLocationId"
     FROM users
     WHERE is_active = TRUE
     ORDER BY id`,
  );
  const users = result.rows;
  const admin = users.find((user) => user.role === 'admin');
  if (!admin) {
    throw new Error('Demo data requires an existing active Admin account.');
  }
  return [
    admin,
    ...users.filter((user) => (
      ['spv', 'staff'].includes(user.role)
      && gymLocations.some((location) => location.id === user.gymLocationId)
    )),
  ];
};

const ensureScheduleMasters = async (client) => {
  for (const { oldName, newName } of legacyVenueNames) {
    const legacyVenues = await client.query(
      `SELECT id, archived_at AS "archivedAt"
       FROM schedule_locations
       WHERE name = $1
       ORDER BY archived_at NULLS FIRST, id
       FOR UPDATE`,
      [oldName],
    );
    const officialVenue = await client.query(
      `SELECT id FROM schedule_locations
       WHERE name = $1 AND archived_at IS NULL
       ORDER BY id LIMIT 1 FOR UPDATE`,
      [newName],
    );
    if (officialVenue.rowCount && legacyVenues.rowCount) {
      await client.query(
        `UPDATE schedules
         SET location_id = $1, location = $2, updated_at = NOW()
         WHERE location_id = ANY($3::uuid[])`,
        [officialVenue.rows[0].id, newName, legacyVenues.rows.map(({ id }) => id)],
      );
      await client.query(
        `UPDATE schedule_locations
         SET name = $2, archived_at = COALESCE(archived_at, NOW()),
             updated_at = NOW()
         WHERE id = ANY($1::uuid[])`,
        [legacyVenues.rows.map(({ id }) => id), newName],
      );
    } else if (!officialVenue.rowCount && legacyVenues.rowCount) {
      const activeLegacyVenue = legacyVenues.rows.find(
        (venue) => venue.archivedAt === null,
      );
      const venueToRename = activeLegacyVenue || legacyVenues.rows[0];
      await client.query(
        `UPDATE schedule_locations
         SET name = $1, updated_at = NOW()
         WHERE name = $2`,
        [newName, oldName],
      );
      await client.query(
        `UPDATE schedules
         SET location = $1, updated_at = NOW()
         WHERE location_id = $2 AND location = $3`,
        [newName, venueToRename.id, oldName],
      );
    }
    await client.query(
      `UPDATE schedules SET location = $2, updated_at = NOW()
       WHERE location = $1`,
      [oldName, newName],
    );
  }

  for (const name of demoVenueNames) {
    await client.query(
      `INSERT INTO schedule_locations (name)
       VALUES ($1)
       ON CONFLICT (name) WHERE archived_at IS NULL DO NOTHING`,
      [name],
    );
  }
  const packages = await client.query(
    `SELECT id, name, usage_type
     FROM schedule_packages
     WHERE archived_at IS NULL
     ORDER BY name`,
  );
  const venues = await client.query(
    `SELECT id FROM schedule_locations
     WHERE name = ANY($1::text[]) AND archived_at IS NULL`,
    [demoVenueNames],
  );
  if (!packages.rowCount || venues.rowCount !== demoVenueNames.length) {
    throw new Error('Schedule demo data requires package and venue master data.');
  }
};

const getBranchScheduleMasters = async (
  client,
  gymLocationId,
  venueName,
) => {
  const classes = await client.query(
    `SELECT class.id, class.name
     FROM gym_location_classes mapping
     JOIN schedule_classes class ON class.id = mapping.class_id
     WHERE mapping.gym_location_id = $1
       AND mapping.is_available = TRUE
       AND class.archived_at IS NULL
     ORDER BY class.name`,
    [gymLocationId],
  );
  const packages = await client.query(
    `SELECT package.id, package.name, package.usage_type
     FROM gym_location_packages mapping
     JOIN schedule_packages package ON package.id = mapping.package_id
     WHERE mapping.gym_location_id = $1
       AND mapping.is_available = TRUE
       AND package.archived_at IS NULL
     ORDER BY package.name`,
    [gymLocationId],
  );
  const trainers = await client.query(
    `SELECT trainer.id, trainer.name
     FROM gym_location_trainers mapping
     JOIN schedule_trainers trainer ON trainer.id = mapping.trainer_id
     WHERE mapping.gym_location_id = $1
       AND trainer.gym_location_id = $1
       AND mapping.is_available = TRUE
       AND trainer.is_active = TRUE
       AND trainer.archived_at IS NULL
     ORDER BY trainer.name`,
    [gymLocationId],
  );
  const venue = await client.query(
    `SELECT id, name
     FROM schedule_locations
     WHERE name = $1 AND archived_at IS NULL
     ORDER BY id LIMIT 1`,
    [venueName],
  );
  if (!classes.rowCount || !packages.rowCount) {
    throw new Error(
      `Schedule demo data requires existing class and package mappings for branch ${gymLocationId}.`,
    );
  }
  return {
    classes: classes.rows,
    packages: packages.rows,
    trainers: trainers.rows,
    venue: venue.rows[0] || null,
  };
};

const upsertCustomerMembership = async (client, membership) => {
  const existing = await client.query(
    `SELECT id
     FROM customer_memberships
     WHERE customer_id = $1 AND gym_location_id = $2
     ORDER BY created_at, id
     LIMIT 1
     FOR UPDATE`,
    [membership.customerId, membership.gymLocationId],
  );
  if (existing.rowCount) {
    await client.query(
      `UPDATE customer_memberships
       SET membership_package_id = $1, membership_class_id = NULL,
           package_name_snapshot = NULL, membership_start = $2,
           membership_end = $3, contact_permission = $4, pic_id = $5,
           status = $6, created_by = $7, updated_at = NOW()
       WHERE id = $8`,
      [
        membership.packageId,
        membership.membershipStart,
        membership.membershipEnd,
        membership.contactPermission,
        membership.picId,
        membership.status,
        membership.createdBy,
        existing.rows[0].id,
      ],
    );
    return;
  }
  await client.query(
    `INSERT INTO customer_memberships
       (customer_id, gym_location_id, membership_package_id,
        membership_start, membership_end, contact_permission, pic_id,
        status, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      membership.customerId,
      membership.gymLocationId,
      membership.packageId,
      membership.membershipStart,
      membership.membershipEnd,
      membership.contactPermission,
      membership.picId,
      membership.status,
      membership.createdBy,
    ],
  );
};

const findOrCreateSchedule = async (client, adminId, schedule) => {
  const existing = await client.query(
    `SELECT id
     FROM schedules
     WHERE created_by = $3
       AND gym_location_id = $7
       AND deleted_at IS NULL
       AND starts_at = $8
       AND (
         (
           type = $4
           AND class_id IS NOT DISTINCT FROM $5::uuid
           AND package_id IS NOT DISTINCT FROM $6::uuid
           AND customer_id IS NOT DISTINCT FROM $9::uuid
         )
         OR (title = $1 AND customer_id IS NOT DISTINCT FROM $9::uuid)
         OR (title = $2 AND customer_id IS NOT DISTINCT FROM $9::uuid)
       )
     ORDER BY CASE
       WHEN title = $2 AND customer_id IS NOT DISTINCT FROM $9::uuid THEN 0
       WHEN type = $4
         AND class_id IS NOT DISTINCT FROM $5::uuid
         AND package_id IS NOT DISTINCT FROM $6::uuid
       THEN 1
       WHEN title = $1 AND customer_id IS NOT DISTINCT FROM $9::uuid THEN 2
       ELSE 3
     END, created_at, id
     LIMIT 1
     FOR UPDATE`,
    [
      schedule.title,
      schedule.legacyTitle || schedule.title,
      adminId,
      schedule.type,
      schedule.classId || null,
      schedule.packageId || null,
      schedule.gymLocationId,
      schedule.startsAt,
      schedule.customerId || null,
    ],
  );
  if (existing.rowCount) {
    await client.query(
      `UPDATE schedules
       SET title = $1, description = $2, type = $3, customer_id = $4,
           trainer_name = $5, location = $6, starts_at = $7, ends_at = $8,
           capacity = $9, status = $10, reminder_2h_enabled = $11, class_id = $12,
           package_id = $13, trainer_id = $14, location_id = $15,
           gym_location_id = $16, updated_at = NOW()
       WHERE id = $17`,
      [
        schedule.title,
        schedule.description,
        schedule.type,
        schedule.customerId,
        schedule.trainerName,
        schedule.location,
        schedule.startsAt,
        schedule.endsAt,
        schedule.capacity ?? (schedule.type === 'group_class' ? 20 : 1),
        schedule.status,
        schedule.reminder2hEnabled,
        schedule.classId,
        schedule.packageId,
        schedule.trainerId,
        schedule.locationId,
        schedule.gymLocationId,
        existing.rows[0].id,
      ],
    );
    return existing.rows[0].id;
  }

  const result = await client.query(
    `INSERT INTO schedules
       (title, description, type, customer_id, trainer_name, location,
        starts_at, ends_at, capacity, status, reminder_2h_enabled, created_by,
        class_id, package_id, trainer_id, location_id, gym_location_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
     RETURNING id`,
    [
      schedule.title,
      schedule.description,
      schedule.type,
      schedule.customerId,
      schedule.trainerName,
      schedule.location,
      schedule.startsAt,
      schedule.endsAt,
      schedule.capacity ?? (schedule.type === 'group_class' ? 20 : 1),
      schedule.status,
      schedule.reminder2hEnabled,
      adminId,
      schedule.classId,
      schedule.packageId,
      schedule.trainerId,
      schedule.locationId,
      schedule.gymLocationId,
    ],
  );
  return result.rows[0].id;
};

const addScheduleMember = async (client, scheduleId, customerId) => {
  const membershipResult = await client.query(
    `SELECT membership.id
     FROM schedules schedule
     LEFT JOIN schedule_classes schedule_class
       ON schedule_class.id = schedule.class_id
     JOIN customers customer
       ON customer.id = $2
     JOIN customer_memberships membership
       ON membership.customer_id = $2
       AND membership.gym_location_id = schedule.gym_location_id
       AND membership.status = 'active'
       AND (
         membership.membership_start IS NULL
         OR membership.membership_start
           <= (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date
       )
       AND membership.membership_end
         >= (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date
       AND (
         membership.session_usage_started_at IS NULL
         OR schedule.starts_at >= membership.session_usage_started_at
       )
     JOIN schedule_packages package
       ON package.id = membership.membership_package_id
       AND package.usage_type = schedule.type
     LEFT JOIN LATERAL (
       SELECT COUNT(DISTINCT attendance.id)::int AS sessions
       FROM schedule_members used_member
       JOIN schedules used_schedule
         ON used_schedule.id = used_member.schedule_id
       JOIN attendances attendance
         ON attendance.schedule_id = used_member.schedule_id
         AND attendance.customer_id = used_member.customer_id
         AND attendance.status IN ('present', 'late')
       WHERE used_member.membership_id = membership.id
         AND used_member.customer_id = customer.id
         AND used_schedule.gym_location_id = membership.gym_location_id
         AND (
           membership.membership_start IS NULL
           OR membership.membership_start
             <= (used_schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date
         )
         AND membership.membership_end
           >= (used_schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date
         AND (
           membership.session_usage_started_at IS NULL
           OR (
             used_schedule.starts_at >= membership.session_usage_started_at
             AND COALESCE(
               attendance.checked_in_at,
               attendance.created_at
             ) >= membership.session_usage_started_at
           )
         )
     ) usage ON TRUE
     LEFT JOIN LATERAL (
       SELECT COUNT(DISTINCT booked_schedule.id)::int AS sessions
       FROM schedules booked_schedule
       JOIN schedule_members booked_member
         ON booked_member.schedule_id = booked_schedule.id
         AND booked_member.customer_id = customer.id
         AND booked_member.membership_id = membership.id
         AND booked_member.removed_at IS NULL
       WHERE booked_schedule.status = 'scheduled'
         AND booked_schedule.deleted_at IS NULL
         AND booked_schedule.starts_at > NOW()
         AND booked_schedule.id <> schedule.id
     ) booked ON TRUE
     WHERE schedule.id = $1
       AND (
         schedule.type <> 'group_class'
         OR membership.membership_class_id IS NULL
         OR membership.membership_class_id = schedule.class_id
       )
       AND (
         schedule.package_id IS NULL
         OR EXISTS (
           SELECT 1
           FROM schedule_packages scheduled_package
           WHERE scheduled_package.id = schedule.package_id
             AND scheduled_package.usage_type = package.usage_type
         )
       )
       AND (
         COALESCE(membership.session_quota, package.session_quota) IS NULL
           OR schedule.starts_at <= NOW()
         OR COALESCE(usage.sessions, 0) + COALESCE(booked.sessions, 0) < COALESCE(
             membership.session_quota,
             package.session_quota
         )
       )
       AND NOT (
         schedule.type = 'group_class'
         AND LOWER(COALESCE(customer.gender, '')) <> 'female'
         AND (
             LOWER(schedule_class.name) LIKE '%women only%'
             OR LOWER(schedule_class.name) LIKE '%woman only%'
             OR LOWER(schedule_class.name) LIKE '%women-only%'
             OR LOWER(schedule_class.name) LIKE '%woman-only%'
         )
       )
       AND NOT EXISTS (
         SELECT 1
         FROM schedules occupied
         WHERE occupied.status = 'scheduled'
             AND occupied.deleted_at IS NULL
             AND occupied.id <> schedule.id
             AND schedule.starts_at > NOW()
             AND occupied.starts_at < schedule.ends_at
             AND occupied.ends_at > schedule.starts_at
             AND (
               (
                 occupied.type = 'personal_training'
                 AND occupied.customer_id = customer.id
               )
               OR EXISTS (
                 SELECT 1
                 FROM schedule_members occupied_member
                 WHERE occupied_member.schedule_id = occupied.id
                   AND occupied_member.customer_id = customer.id
                   AND occupied_member.removed_at IS NULL
               )
             )
       )
     ORDER BY COALESCE(usage.sessions, 0) + COALESCE(booked.sessions, 0),
       (membership.membership_package_id = schedule.package_id) DESC,
       membership.membership_end DESC,
       membership.created_at DESC,
       membership.id DESC
     LIMIT 1`,
    [scheduleId, customerId],
  );
  if (!membershipResult.rowCount) {
    throw new Error(
      `No membership matches fixture schedule ${scheduleId} for customer ${customerId}.`,
    );
  }
  await client.query(
    `INSERT INTO schedule_members (schedule_id, customer_id, membership_id)
     VALUES ($1, $2, $3)
     ON CONFLICT (schedule_id, customer_id) WHERE removed_at IS NULL
     DO UPDATE SET removed_at = NULL,
       membership_id = EXCLUDED.membership_id`,
    [scheduleId, customerId, membershipResult.rows[0].id],
  );
};

const isFixtureBooking = (schedule) => (
  schedule.sourceType === 'fixture'
  && schedule.participantSourceType === 'fixture'
);

const removeFixtureBooking = async (client, memberId, schedule) => {
  const memberLink = await client.query(
    `UPDATE schedule_members
     SET removed_at = NOW()
     WHERE schedule_id = $1
       AND customer_id = $2
       AND removed_at IS NULL
       AND source_type = 'fixture'`,
    [schedule.id, memberId],
  );
  const scheduleLink = await client.query(
    `UPDATE schedules
     SET customer_id = NULL,
         status = CASE
           WHEN type = 'personal_training'
             AND NOT EXISTS (
               SELECT 1
               FROM schedule_members member
               WHERE member.schedule_id = schedules.id
                 AND member.removed_at IS NULL
             )
           THEN 'cancelled'
           ELSE status
         END,
         updated_at = NOW()
     WHERE id = $1
       AND customer_id = $2
       AND source_type = 'fixture'
     RETURNING id, status`,
    [schedule.id, memberId],
  );
  if (!memberLink.rowCount && !scheduleLink.rowCount) {
    throw new Error(`Could not remove stale demo booking ${schedule.id}.`);
  }
  for (const row of scheduleLink.rows) {
    if (row.status === 'cancelled') {
      await ReminderSchedulerService.reconcileScheduleReminders(
        client,
        row.id,
      );
    }
  }
};

const addAttendance = async (
  client,
  { scheduleId, customerId, staffId, status, checkedInAt },
) => {
  await client.query(
    `INSERT INTO attendances
       (schedule_id, customer_id, status, checked_in_at, notes, recorded_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (schedule_id, customer_id)
     DO UPDATE SET status = EXCLUDED.status,
       checked_in_at = EXCLUDED.checked_in_at,
       notes = EXCLUDED.notes,
       recorded_by = EXCLUDED.recorded_by,
       updated_at = NOW()`,
    [
      scheduleId,
      customerId,
      status,
      checkedInAt,
      'Demo seed attendance record.',
      staffId,
    ],
  );
};

const addReminder = async (client, {
  customerId,
  gymLocationId,
  scheduleId = null,
  memberNumber,
  code,
  type = 'followup',
  status = 'scheduled',
  scheduledAt,
  leadMinutes = 1440,
  approvalStatus = 'approved',
  assignedTo,
  adminId,
}) => {
  if (status !== 'scheduled') {
    throw new Error('Demo reminders must remain unsent and scheduled.');
  }
  const message = seedMessage(memberNumber, code);
  const existing = await client.query(
    `SELECT id
     FROM reminders
     WHERE customer_id = $1 AND message = $2
     ORDER BY created_at, id
     LIMIT 1
     FOR UPDATE`,
    [customerId, message],
  );
  const values = [
    scheduleId,
    gymLocationId,
    type,
    message,
    scheduledAt,
    adminId,
    leadMinutes,
    approvalStatus,
    assignedTo,
    approvalStatus === 'approved' ? adminId : null,
    approvalStatus === 'approved' ? new Date() : null,
    customerId,
  ];

  if (existing.rowCount) {
    await client.query(
      `UPDATE reminders
       SET schedule_id = $1, gym_location_id = $2, type = $3,
           channel = 'whatsapp', message = $4, status = 'scheduled',
           scheduled_at = $5, sent_at = NULL, responded_at = NULL,
           created_by = $6, lead_minutes = $7, approval_status = $8,
           assigned_to = $9, approved_by = $10, approved_at = $11,
           sent_by = NULL, updated_at = NOW()
       WHERE customer_id = $12 AND message = $4`,
      [
        ...values.slice(0, 11),
        customerId,
      ],
    );
    return existing.rows[0].id;
  }

  const result = await client.query(
    `INSERT INTO reminders
       (customer_id, schedule_id, type, channel, message, status, scheduled_at,
        created_by, lead_minutes, approval_status, assigned_to, approved_by,
        approved_at, gym_location_id)
     VALUES ($12, $1, $3, 'whatsapp', $4, 'scheduled', $5, $6, $7, $8,
             $9, $10, $11, $2)
     RETURNING id`,
    values,
  );
  return result.rows[0].id;
};

const addReminderHistory = async (
  client,
  {
    reminderId,
    customerId,
    gymLocationId,
    adminId,
    message,
    approvalStatus,
  },
) => {
  await client.query(
    `INSERT INTO reminder_events
       (reminder_id, customer_id, event_type, new_status, approval_status,
        message_snapshot, note, performed_by, gym_location_id)
     SELECT $1, $2, 'created', 'scheduled', $3, $4,
       'Demo seed reminder created; no delivery is implied.', $5, $6
     WHERE NOT EXISTS (
       SELECT 1
       FROM reminder_events
       WHERE reminder_id = $1 AND event_type = 'created'
         AND note = 'Demo seed reminder created; no delivery is implied.'
     )`,
    [
      reminderId,
      customerId,
      approvalStatus,
      message,
      adminId,
      gymLocationId,
    ],
  );
};

const ensureFollowup = async (client, {
  customerId,
  memberIndex,
  status = 'pending',
  staffId,
  adminId,
  gymLocationId,
}) => {
  const subject = demoFollowupSubjects[memberIndex % demoFollowupSubjects.length];
  const legacySubject = `[DEMO-SEED] Follow-up ${String(memberIndex + 1).padStart(2, '0')}`;
  const followupStatus = status === 'sent' ? 'no_response' : status;
  if (!['pending', 'no_response', 'completed'].includes(followupStatus)) {
    throw new Error(`Unsupported demo follow-up state: ${status}.`);
  }
  const existing = await client.query(
    `SELECT id
     FROM followups
     WHERE customer_id = $1 AND subject = ANY($2::text[]) AND created_by = $3
     LIMIT 1
     FOR UPDATE`,
    [customerId, [subject, legacySubject], adminId],
  );
  if (existing.rowCount) {
    await client.query(
      `UPDATE followups
       SET subject = $1,
           status = $2::text,
           completed_at = CASE WHEN $2::text = 'completed' THEN COALESCE(completed_at, NOW()) ELSE NULL END,
           assigned_to = $3, gym_location_id = $4,
           updated_at = NOW()
       WHERE id = $5`,
      [subject, followupStatus, staffId, gymLocationId, existing.rows[0].id],
    );
  } else {
    const insertResult = await client.query(
      `INSERT INTO followups
         (customer_id, subject, description, status, priority, due_at,
          completed_at, assigned_to, created_by, gym_location_id)
      VALUES ($1, $2, $3, $4::text, $5, $6,
         CASE WHEN $4::text = 'completed' THEN NOW() ELSE NULL END, $7, $8, $9)
       RETURNING id`,
      [
        customerId,
        subject,
        'Demo follow-up state; no message is sent by the seed.',
        followupStatus,
        memberIndex % 2 === 0 ? 'high' : 'normal',
        timestampDaysAhead(2),
        staffId,
        adminId,
        gymLocationId,
      ],
    );
    existing.rows[0] = insertResult.rows[0];
  }
  const followupId = existing.rows[0].id;
  if (staffId) {
    await client.query(
      `INSERT INTO followup_events
         (customer_id, followup_id, pic_id, event_type, new_status, note,
          performed_by, gym_location_id)
       SELECT $1, $2, $3, 'assigned', $4,
         'Demo follow-up task assigned to same-branch Staff.', $5, $6
       WHERE NOT EXISTS (
         SELECT 1 FROM followup_events
         WHERE followup_id = $2
           AND event_type = 'assigned'
           AND note = 'Demo follow-up task assigned to same-branch Staff.'
       )`,
      [customerId, followupId, staffId, followupStatus, adminId, gymLocationId],
    );
  }
  if (status === 'sent' || status === 'completed') {
    await client.query(
      `INSERT INTO followup_events
         (customer_id, followup_id, pic_id, event_type, channel, note,
          result, performed_by, gym_location_id)
       SELECT $1, $2, $3, 'activity', 'WhatsApp', $4, $5, $6, $7
       WHERE NOT EXISTS (
         SELECT 1
         FROM followup_events
         WHERE followup_id = $2
           AND event_type = 'activity'
           AND channel = 'WhatsApp'
           AND result = $5
       )`,
      [
        customerId,
        followupId,
        staffId,
        '[DEMO-SEED] Simulated WhatsApp delivery state; no message was sent.',
        'Pengiriman WhatsApp manual dikonfirmasi oleh PIC.',
        adminId,
        gymLocationId,
      ],
    );
  }
  if (status === 'completed') {
    await client.query(
      `INSERT INTO followup_events
         (customer_id, followup_id, pic_id, event_type, previous_status,
          new_status, note, performed_by, gym_location_id)
       SELECT $1, $2, $3, 'status', 'no_response', 'completed', $4, $5, $6
       WHERE NOT EXISTS (
         SELECT 1 FROM followup_events
         WHERE followup_id = $2
           AND event_type = 'status'
           AND new_status = 'completed'
           AND note = $4
       )`,
      [
        customerId,
        followupId,
        staffId,
        'Balasan pelanggan diterima dan dikonfirmasi oleh PIC.',
        adminId,
        gymLocationId,
      ],
    );
  }
  return followupId;
};

const requireDatabaseReady = async (client) => {
  const result = await client.query(
    `SELECT current_database() AS database,
       to_regclass('public.customers') IS NOT NULL AS customers_table,
       to_regprocedure(
         'public.register_customer_account(text,text,text,text,uuid)'
       ) IS NOT NULL AS customer_registration_function,
       EXISTS (
         SELECT 1
         FROM pg_catalog.pg_attribute
         WHERE attrelid = 'public.customers'::pg_catalog.regclass
           AND attname = 'user_id'
           AND attnum > 0
           AND NOT attisdropped
       ) AS customer_portal_linking_column,
       to_regclass('public.gym_locations') IS NOT NULL AS gym_locations_table,
       to_regclass('public.customer_memberships') IS NOT NULL AS customer_memberships_table,
       to_regclass('public.gym_location_classes') IS NOT NULL AS gym_location_classes_table,
       to_regclass('public.gym_location_packages') IS NOT NULL AS gym_location_packages_table,
       to_regclass('public.gym_location_trainers') IS NOT NULL AS gym_location_trainers_table,
       to_regclass('public.schedules') IS NOT NULL AS schedules_table,
       to_regclass('public.schedule_classes') IS NOT NULL AS schedule_classes_table,
       to_regclass('public.schedule_packages') IS NOT NULL AS schedule_packages_table,
       to_regclass('public.schedule_trainers') IS NOT NULL AS schedule_trainers_table,
       to_regclass('public.schedule_locations') IS NOT NULL AS schedule_locations_table,
       to_regclass('public.schedule_members') IS NOT NULL AS schedule_members_table,
       to_regclass('public.attendances') IS NOT NULL AS attendances_table,
       to_regclass('public.reminders') IS NOT NULL AS reminders_table,
       to_regclass('public.followups') IS NOT NULL AS followups_table,
       to_regclass('public.followup_events') IS NOT NULL AS followup_events_table,
       to_regclass('public.reminder_events') IS NOT NULL AS reminder_events_table,
       to_regclass('public.staff_notifications') IS NOT NULL AS staff_notifications_table,
       to_regclass('public.followup_recommendations') IS NOT NULL AS recommendations_table`,
  );
  const missingTables = Object.entries(result.rows[0])
    .filter(([key, exists]) => key.endsWith('_table') && !exists)
    .map(([key]) => key.replace('_table', ''));
  if (
    missingTables.length
    || !result.rows[0].customer_registration_function
    || !result.rows[0].customer_portal_linking_column
  ) {
    throw new Error(
      `Required database objects are missing (${[
        ...missingTables,
        ...(!result.rows[0].customer_registration_function
          ? ['register_customer_account']
          : []),
        ...(!result.rows[0].customer_portal_linking_column
          ? ['customers.user_id']
          : []),
      ].join(', ') || 'none'}). Run the existing migrations before seeding demo data.`,
    );
  }
};

const seedDemoData = async () => {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Demo data seed is disabled in production.');
  }
  const config = resolveDatabaseProvisioningConfig(process.env);
  const connectionUrl = new URL(config.provisionerUrl);
  if (
    config.database !== primaryDatabaseName
    || connectionUrl.hostname !== 'localhost'
    || Number(connectionUrl.port) !== 5432
    || process.env.PGHOST !== 'localhost'
    || process.env.PGPORT !== '5432'
    || process.env.PGDATABASE !== primaryDatabaseName
    || process.env[primaryDatabaseConfirmationVariable] !== primaryDatabaseName
  ) {
    throw new Error(
      `Demo seed refused. Require explicit confirmation for ${primaryDatabaseName} on localhost:5432.`,
    );
  }
  connectionUrl.pathname = `/${primaryDatabaseName}`;
  connectionUrl.username = 'gymnasium_migrator';
  connectionUrl.password = config.rolePasswords.migrator;
  const client = new pg.Client({
    connectionString: connectionUrl.toString(),
    connectionTimeoutMillis: 10000,
  });
  let transactionOpen = false;
  let hasLock = false;
  let batchId;
  try {
    await client.connect();
    const target = await client.query(
      `SELECT current_database() AS database,
         session_user::text AS session_user,
         inet_server_addr()::text AS server_address,
         inet_server_port() AS server_port,
         (
           inet_server_addr() <<= '127.0.0.0/8'::inet
           OR inet_server_addr() <<= '::1/128'::inet
         ) AS local_server`,
    );
    if (
      target.rows[0].database !== primaryDatabaseName
      || target.rows[0].session_user !== 'gymnasium_migrator'
      || target.rows[0].server_port !== 5432
      || !target.rows[0].local_server
    ) {
      throw new Error('Connected database identity did not match the local target.');
    }
    await client.query('SET ROLE gymnasium_owner');
    const role = await client.query('SELECT current_user::text AS current_user');
    if (role.rows[0].current_user !== 'gymnasium_owner') {
      throw new Error('Could not establish gymnasium_owner for the fixture transaction.');
    }
    const databaseInfo = await requireVerifiedDemoDatabase(client);
    await requireDatabaseReady(client);
    console.log(JSON.stringify({
      message: 'Verified explicitly confirmed primary target; beginning demo fixture seed.',
      database: databaseInfo.database,
      serverAddress: databaseInfo.server_address,
      serverPort: databaseInfo.server_port,
    }, null, 2));
    await client.query(
      `SELECT pg_advisory_lock(hashtext('gymnasium-smart-followup-demo-seed'))`,
    );
    hasLock = true;
    await client.query('BEGIN');
    transactionOpen = true;
    const manifestSha256 = createHash('sha256')
      .update(readFileSync(fileURLToPath(import.meta.url)))
      .digest('hex');
    const correlationId = getProvenanceContext().correlation_id;
    batchId = randomUUID();
    await client.query(
      `INSERT INTO data_ingestion_batches (
         id, source_type, source_reference, manifest_sha256, actor_type,
         correlation_id, status, started_at, attempt_count
       )
       VALUES ($1, 'fixture', 'seed-demo-data', $2, 'service', $3,
         'queued', NULL, 1)`,
      [batchId, manifestSha256, correlationId],
    );
    await client.query(
      `INSERT INTO data_ingestion_batch_attempts (batch_id, attempt_no, status)
       VALUES ($1, 1, 'running')`,
      [batchId],
    );
    await client.query(
      `UPDATE data_ingestion_batches
       SET status = 'running', started_at = clock_timestamp()
       WHERE id = $1`,
      [batchId],
    );
    await client.query('COMMIT');
    transactionOpen = false;

    await client.query('BEGIN');
    transactionOpen = true;
    await setLocalProvenanceContext(client, {
      source_type: 'fixture',
      actor_type: 'service',
      ingestion_batch_id: batchId,
      correlation_id: correlationId,
      provenance_contract_version: 2,
    });

    const gymLocations = await ensureGymLocations(client);
    const users = await selectExistingDemoUsers(client, gymLocations);
    const adminId = users.find((user) => user.role === 'admin').id;
    const staffForLocation = (gymLocationId) => users.find(
      (user) => user.role === 'staff' && user.gymLocationId === gymLocationId,
    )?.id || null;
    await ensureScheduleMasters(client);
    const scheduleMastersByLocation = new Map();
    const requiredGroupClassCategories = historicalScheduleOffsets.length + 2;
    for (const location of gymLocations) {
      const branchMasters = await getBranchScheduleMasters(
        client,
        location.id,
        location.name,
      );
      branchMasters.groupClassPackages = branchMasters.packages.filter(
        (item) => item.usage_type === 'group_class',
      );
      if (
        !branchMasters.venue
        ||
        !branchMasters.groupClassPackages.length
        || !branchMasters.packages.some(
          (item) => item.name === 'Personal Training 8 sesi Junior Coach',
        )
        || !branchMasters.packages.some((item) => item.usage_type === 'open_gym')
      ) {
        throw new Error(
          `Demo customer data requires group-class, personal-training, and open-gym package mappings for ${location.name}.`,
        );
      }
      branchMasters.groupClassCategories = branchMasters.classes.flatMap((classItem) => (
        branchMasters.groupClassPackages.map((packageItem) => ({
          classId: classItem.id,
          className: classItem.name,
          packageId: packageItem.id,
        }))
      ));
      if (branchMasters.groupClassCategories.length < requiredGroupClassCategories) {
        throw new Error(
          `Schedule demo data requires at least ${requiredGroupClassCategories} mapped class/package combinations for ${location.name}.`,
        );
      }
      scheduleMastersByLocation.set(location.id, branchMasters);
    }
    const packageForMember = (memberNumber, gymLocationId) => {
      const { groupClassPackages, packages } = scheduleMastersByLocation.get(gymLocationId);
      if (memberNumber === 14) {
        return packages.find(
          (item) => item.name === 'Personal Training 8 sesi Junior Coach',
        );
      }
      if (memberNumber === 27) {
        return packages.find((item) => item.usage_type === 'open_gym');
      }
      return groupClassPackages[(memberNumber - 1) % groupClassPackages.length];
    };

    const members = [];
    for (let index = 0; index < demoMembers.length; index += 1) {
      const member = demoMembers[index];
      const memberNumber = index + 1;
      const location = gymLocations.find(
        ({ slug }) => slug === member.location.toLowerCase(),
      );
      if (!location) {
        throw new Error(`Demo member ${member.name} has an invalid branch fixture.`);
      }
      const staffId = staffForLocation(location.id);
      const membershipPicId = index === 2 ? null : staffId;
      const contactPermission = member.contactPermission !== false;
      const membershipStart = dateDaysFromNow(member.newMember ? -3 : -180);
      const membershipEnd = dateDaysFromNow(member.endDays);
      const email = member.email.toLowerCase();
      const phone = normalizeCustomerPhone(member.phone);
      const existingEmailCustomer = await client.query(
        'SELECT id, name, phone, user_id FROM customers WHERE email = $1 FOR UPDATE',
        [email],
      );

      if (
        existingEmailCustomer.rowCount
        && (
          existingEmailCustomer.rows[0].name !== member.name
          || normalizeCustomerPhone(existingEmailCustomer.rows[0].phone) !== phone
        )
      ) {
        throw new Error(
          `Cannot seed demo customer ${member.name}: ${email} is already assigned to another customer.`,
        );
      }
      if (
        existingEmailCustomer.rowCount
        && !existingEmailCustomer.rows[0].user_id
      ) {
        throw new Error(
          `Demo customer ${member.name} has no Customer Portal account; run the complete local demo seed first.`,
        );
      }

      const membershipPackage = packageForMember(memberNumber, location.id);
      const gender = memberNumber % 2 ? 'female' : 'male';
      const customer = await client.query(
        `INSERT INTO customers
           (name, email, phone, gender, address, notes, membership_package,
            membership_package_id, membership_class_id, membership_start,
            membership_end, contact_permission, pic_id, status, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL, $9, $10, $11, $12, 'active', $13)
         ON CONFLICT (email) DO UPDATE
         SET name = EXCLUDED.name, phone = EXCLUDED.phone,
             gender = EXCLUDED.gender,
             membership_package = EXCLUDED.membership_package,
             membership_package_id = EXCLUDED.membership_package_id,
             membership_start = EXCLUDED.membership_start,
             membership_end = EXCLUDED.membership_end,
             contact_permission = EXCLUDED.contact_permission,
             pic_id = EXCLUDED.pic_id,
             status = 'active', updated_at = NOW()
         RETURNING id, membership_package_id`,
        [
          member.name,
          email,
          phone,
          gender,
          `Demo address ${String(memberNumber).padStart(2, '0')}`,
          'Fictional demo member; seeded for local product demonstration.',
          membershipPackage.name,
          membershipPackage.id,
          membershipStart,
          membershipEnd,
          contactPermission,
          staffId,
          adminId,
        ],
      );
      await upsertCustomerMembership(client, {
        customerId: customer.rows[0].id,
        gymLocationId: location.id,
        packageId: membershipPackage.id,
        membershipStart,
        membershipEnd,
        contactPermission,
        picId: membershipPicId,
        status: member.endDays < 0 ? 'inactive' : 'active',
        createdBy: adminId,
      });
      const membershipResult = await client.query(
        `SELECT membership_package.usage_type,
           COALESCE(membership.session_quota, membership_package.session_quota)
             AS session_quota,
           membership.membership_class_id,
             membership.trainer_id AS membership_trainer_id,
           membership.membership_start,
           membership.membership_end,
           (
             membership_package.id IS NOT NULL
             AND customer.status = 'active'
             AND (
               membership.membership_start IS NULL
               OR membership.membership_start
                 <= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
             )
             AND membership.membership_end
               >= (NOW() AT TIME ZONE 'Asia/Jakarta')::date
             AND membership.status = 'active'
           ) AS membership_current
         FROM customers customer
         JOIN customer_memberships membership
           ON membership.customer_id = customer.id
           AND membership.gym_location_id = $2
         LEFT JOIN schedule_packages membership_package
           ON membership_package.id = membership.membership_package_id
         WHERE customer.id = $1`,
        [customer.rows[0].id, location.id],
      );
      const membership = membershipResult.rows[0];
      const existingScheduleResult = await client.query(
        `SELECT DISTINCT schedule.id,
           schedule.starts_at AS "startsAt",
           schedule.ends_at AS "endsAt",
           schedule.gym_location_id AS "gymLocationId",
           schedule.customer_id AS "customerId",
           schedule.type,
           schedule.class_id AS "classId",
           schedule_class.name AS "className",
           schedule.package_id AS "packageId",
           schedule_package.usage_type AS "packageType",
           schedule.source_type AS "sourceType",
           CASE
             WHEN schedule.customer_id = $1 THEN schedule.source_type
             ELSE schedule_member.source_type
           END AS "participantSourceType"
         FROM schedules schedule
         LEFT JOIN schedule_members schedule_member
           ON schedule_member.schedule_id = schedule.id
           AND schedule_member.customer_id = $1
           AND schedule_member.removed_at IS NULL
         LEFT JOIN schedule_classes schedule_class
           ON schedule_class.id = schedule.class_id
         LEFT JOIN schedule_packages schedule_package
           ON schedule_package.id = schedule.package_id
         WHERE schedule.status = 'scheduled'
           AND schedule.deleted_at IS NULL
           AND schedule.ends_at > NOW()
           AND (
             $2::date IS NULL
             OR (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date >= $2
           )
           AND (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date <= $3
           AND (
             schedule.customer_id = $1
             OR EXISTS (
               SELECT 1
               FROM schedule_members schedule_member
               WHERE schedule_member.schedule_id = schedule.id
                 AND schedule_member.customer_id = $1
                 AND schedule_member.removed_at IS NULL
             )
           )
         ORDER BY schedule.starts_at`,
        [
          customer.rows[0].id,
          membership.membership_start,
          membership.membership_end,
        ],
      );
      const nonDemoAttendanceResult = await client.query(
        `SELECT COUNT(DISTINCT attendance.id)::int AS count
         FROM attendances attendance
         JOIN schedules schedule ON schedule.id = attendance.schedule_id
         WHERE attendance.customer_id = $1
           AND attendance.status IN ('present', 'late')
           AND schedule.gym_location_id = $2
           AND COALESCE(schedule.description, '') NOT LIKE '[DEMO-SEED]%'
           AND (
             (
               $5 = 'group_class'
               AND schedule.type = 'group_class'
               AND ($6::uuid IS NULL OR schedule.class_id = $6)
             )
             OR (
               $5 = 'personal_training'
               AND schedule.type = 'personal_training'
             )
           )
           AND (
             schedule.package_id IS NULL
             OR EXISTS (
               SELECT 1
               FROM schedule_packages attended_package
               WHERE attended_package.id = schedule.package_id
                 AND attended_package.usage_type = $5
             )
           )
           AND (
             $3::date IS NULL
             OR (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date >= $3
           )
           AND (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date <= $4`,
        [
          customer.rows[0].id,
          location.id,
          membership.membership_start,
          membership.membership_end,
          membership.usage_type,
          membership.membership_class_id,
        ],
      );
      const sessionQuota = membership.session_quota === null
        ? null
        : Number(membership.session_quota);
      const completedSessions = nonDemoAttendanceResult.rows[0].count;
      const existingUpcomingSchedules = existingScheduleResult.rows;
      const existingEligibleBookings = existingUpcomingSchedules.filter(
        (schedule) => (
          schedule.gymLocationId === location.id
          && schedule.type === membership.usage_type
          && (
            schedule.packageId == null
            || schedule.packageType === membership.usage_type
          )
          && (
            membership.usage_type !== 'personal_training'
            || schedule.packageId == null
            || schedule.packageId === customer.rows[0].membership_package_id
          )
          && (
            membership.usage_type !== 'group_class'
            || (
              (
                membership.membership_class_id === null
                || schedule.classId === membership.membership_class_id
              )
              && (
                !isWomenOnlyClass(schedule.className)
                || gender === 'female'
              )
            )
          )
        ),
      );
      const desiredUpcomingCount = ['group_class', 'personal_training']
        .includes(membership.usage_type)
        ? Math.min(2, sessionQuota === null
          ? 2
          : Math.max(0, sessionQuota - completedSessions))
        : 0;
      const historyAttendanceLimit = sessionQuota === null
        ? Number.POSITIVE_INFINITY
        : Math.max(
          0,
          sessionQuota
            - completedSessions
            - Math.max(desiredUpcomingCount, existingEligibleBookings.length),
        );
      members.push({
        ...member,
        id: customer.rows[0].id,
        gender,
        membership_package_id: customer.rows[0].membership_package_id,
        membership_package_type: membership.usage_type,
        membership_class_id: membership.membership_class_id,
        membership_trainer_id: membership.membership_trainer_id,
        membership_start: membership.membership_start,
        membership_end: membership.membership_end,
        session_quota: sessionQuota,
        completedSessions,
        historyAttendanceLimit,
        desiredUpcomingCount,
        upcomingSchedules: existingUpcomingSchedules,
        currentUpcomingBookings: existingEligibleBookings,
        membership_current: membership.membership_current,
        gymLocationId: location.id,
        gymLocationName: location.name,
        staffId,
        index,
        memberNumber,
        email,
      });
    }

    const historicalSchedules = [];
    const demoScheduleIds = [];
    for (const gymLocation of gymLocations) {
      const { trainers, groupClassCategories, venue } = scheduleMastersByLocation.get(
        gymLocation.id,
      );
      for (let index = 0; index < historicalScheduleOffsets.length; index += 1) {
        const offset = historicalScheduleOffsets[index];
        const startsAt = timestampDaysAgo(offset, 18);
        const category = groupClassCategories[index];
        const trainer = trainers.length ? trainers[index % trainers.length] : null;
        const scheduleId = await findOrCreateSchedule(client, adminId, {
          title: category.className,
          legacyTitle: historicalLegacyScheduleTitles[index],
          description: `Group class at ${venue.name}.`,
          type: 'group_class',
          customerId: null,
          classId: category.classId,
          packageId: category.packageId,
          trainerId: trainer?.id || null,
          trainerName: trainer?.name || null,
          locationId: venue.id,
          location: venue.name,
          gymLocationId: gymLocation.id,
          startsAt,
          endsAt: new Date(startsAt.getTime() + 60 * 60 * 1000),
          status: 'completed',
          reminder2hEnabled: false,
        });
        historicalSchedules.push({
          id: scheduleId,
          offset,
          index,
          startsAt,
          classId: category.classId,
          className: category.className,
          gymLocationId: gymLocation.id,
        });
        demoScheduleIds.push(scheduleId);
      }
    }

    for (const member of members) {
      if (
        member.membership_package_type !== 'group_class'
        || !member.membership_current
      ) continue;
      const recentOffsets = historicalScheduleOffsets
        .filter((offset) => offset <= 30 && member.lastVisitDays !== null
          && offset >= member.lastVisitDays)
        .sort((a, b) => a - b)
        .slice(0, member.recentVisits);

      let demoAttendanceCount = 0;
      for (const schedule of historicalSchedules) {
        if (
          schedule.gymLocationId !== member.gymLocationId
          || (
            member.membership_class_id
            && schedule.classId !== member.membership_class_id
          )
          || (
            isWomenOnlyClass(schedule.className)
            && member.gender !== 'female'
          )
        ) continue;
        const membershipAge = member.newMember ? 3 : 180;
        if (schedule.offset > membershipAge) continue;
        await addScheduleMember(client, schedule.id, member.id);

        let attendanceStatus = 'absent';
        if (member.lastVisitDays !== null) {
          if (schedule.offset > 30) {
            const isLastVisit = schedule.offset === member.lastVisitDays;
            const periodicVisit = schedule.offset > member.lastVisitDays
              && (schedule.index + member.index) % 3 !== 0;
            if (isLastVisit || periodicVisit) attendanceStatus = 'present';
          } else if (recentOffsets.includes(schedule.offset)) {
            attendanceStatus = schedule.index % 4 === 0 ? 'late' : 'present';
          }
        }
        if (['present', 'late'].includes(attendanceStatus)) {
          if (demoAttendanceCount >= member.historyAttendanceLimit) {
            attendanceStatus = 'absent';
          } else {
            demoAttendanceCount += 1;
          }
        }
        const checkedInAt = ['present', 'late'].includes(attendanceStatus)
          ? new Date(schedule.startsAt.getTime() + 10 * 60 * 1000)
          : null;
        await addAttendance(client, {
          scheduleId: schedule.id,
          customerId: member.id,
          staffId: member.staffId,
          status: attendanceStatus,
          checkedInAt,
        });
      }
    }

    for (const member of members) {
      if (!member.membership_current) continue;
      const attendanceResult = await client.query(
        `SELECT COUNT(DISTINCT attendance.id)::int AS count
         FROM attendances attendance
         JOIN schedules schedule
           ON schedule.id = attendance.schedule_id
         WHERE attendance.customer_id = $1
           AND attendance.status IN ('present', 'late')
           AND schedule.gym_location_id = $2
           AND (
             (
               $3 = 'group_class'
               AND schedule.type = 'group_class'
               AND ($4::uuid IS NULL OR schedule.class_id = $4)
             )
             OR (
               $3 = 'personal_training'
               AND schedule.type = 'personal_training'
             )
           )
           AND (
             schedule.package_id IS NULL
             OR EXISTS (
               SELECT 1
               FROM schedule_packages attended_package
               WHERE attended_package.id = schedule.package_id
                 AND attended_package.usage_type = $3
             )
           )
           AND (
             $5::date IS NULL
             OR (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date >= $5
           )
           AND (schedule.starts_at AT TIME ZONE 'Asia/Jakarta')::date <= $6`,
        [
          member.id,
          member.gymLocationId,
          member.membership_package_type,
          member.membership_class_id,
          member.membership_start,
          member.membership_end,
        ],
      );
      member.completedSessions = attendanceResult.rows[0].count;
    }

    const upcomingGroupSchedules = [];
    for (const [locationIndex, gymLocation] of gymLocations.entries()) {
      const { trainers, groupClassCategories, venue } = scheduleMastersByLocation.get(
        gymLocation.id,
      );
      const upcomingGroupOneStart = timestampDaysAhead(2, 9);
      const upcomingGroupOneCategory = groupClassCategories[historicalScheduleOffsets.length];
      const upcomingGroupOneTrainer = trainers.length
        ? trainers[(locationIndex + 1) % trainers.length]
        : null;
      const upcomingGroupOneVenue = venue;
      const upcomingGroupOneId = await findOrCreateSchedule(client, adminId, {
        title: upcomingGroupOneCategory.className,
        legacyTitle: 'Morning Mobility Flow',
        description: `Guided mobility class at ${upcomingGroupOneVenue.name}.`,
        type: 'group_class',
        customerId: null,
        classId: upcomingGroupOneCategory.classId,
        packageId: upcomingGroupOneCategory.packageId,
        trainerId: upcomingGroupOneTrainer?.id || null,
        trainerName: upcomingGroupOneTrainer?.name || null,
        locationId: upcomingGroupOneVenue.id,
        location: upcomingGroupOneVenue.name,
        gymLocationId: gymLocation.id,
        startsAt: upcomingGroupOneStart,
        endsAt: new Date(upcomingGroupOneStart.getTime() + 60 * 60 * 1000),
        status: 'scheduled',
        reminder2hEnabled: true,
      });
      const upcomingGroupTwoStart = timestampDaysAhead(4, 17);
      const upcomingGroupTwoCategory = groupClassCategories[
        historicalScheduleOffsets.length + 1
      ];
      const upcomingGroupTwoTrainer = trainers.length
        ? trainers[(locationIndex + 2) % trainers.length]
        : null;
      const upcomingGroupTwoVenue = venue;
      const upcomingGroupTwoId = await findOrCreateSchedule(client, adminId, {
        title: upcomingGroupTwoCategory.className,
        legacyTitle: 'Evening Cardio Circuit',
        description: `Instructor-led class at ${upcomingGroupTwoVenue.name}.`,
        type: 'group_class',
        customerId: null,
        classId: upcomingGroupTwoCategory.classId,
        packageId: upcomingGroupTwoCategory.packageId,
        trainerId: upcomingGroupTwoTrainer?.id || null,
        trainerName: upcomingGroupTwoTrainer?.name || null,
        locationId: upcomingGroupTwoVenue.id,
        location: upcomingGroupTwoVenue.name,
        gymLocationId: gymLocation.id,
        startsAt: upcomingGroupTwoStart,
        endsAt: new Date(upcomingGroupTwoStart.getTime() + 60 * 60 * 1000),
        status: 'scheduled',
        reminder2hEnabled: false,
      });
      upcomingGroupSchedules.push(
        {
          id: upcomingGroupOneId,
          gymLocationId: gymLocation.id,
          startsAt: upcomingGroupOneStart,
          leadMinutes: 1440,
          code: `schedule-24h-${gymLocation.slug}`,
        },
        {
          id: upcomingGroupTwoId,
          gymLocationId: gymLocation.id,
          startsAt: upcomingGroupTwoStart,
          leadMinutes: 120,
          code: `schedule-2h-${gymLocation.slug}`,
        },
      );
      demoScheduleIds.push(upcomingGroupOneId, upcomingGroupTwoId);
      const upcomingMembers = members.filter((member) => (
        member.gymLocationId === gymLocation.id
        && member.membership_package_type === 'group_class'
        && member.membership_current
      ));
      for (const member of upcomingMembers) {
        const candidates = [
          {
            id: upcomingGroupOneId,
            startsAt: upcomingGroupOneStart,
            endsAt: new Date(upcomingGroupOneStart.getTime() + 60 * 60 * 1000),
            gymLocationId: gymLocation.id,
            type: 'group_class',
            classId: upcomingGroupOneCategory.classId,
            className: upcomingGroupOneCategory.className,
            packageId: upcomingGroupOneCategory.packageId,
            packageType: 'group_class',
            sourceType: 'fixture',
            participantSourceType: 'fixture',
          },
          {
            id: upcomingGroupTwoId,
            startsAt: upcomingGroupTwoStart,
            endsAt: new Date(upcomingGroupTwoStart.getTime() + 60 * 60 * 1000),
            gymLocationId: gymLocation.id,
            type: 'group_class',
            classId: upcomingGroupTwoCategory.classId,
            className: upcomingGroupTwoCategory.className,
            packageId: upcomingGroupTwoCategory.packageId,
            packageType: 'group_class',
            sourceType: 'fixture',
            participantSourceType: 'fixture',
          },
        ];
        const targetCount = Math.min(
          2,
          member.session_quota === null
            ? 2
            : Math.max(0, member.session_quota - member.completedSessions),
        );
        let upcomingCount = member.currentUpcomingBookings.length;
        for (const candidate of candidates) {
          if (
            isWomenOnlyClass(candidate.className)
            && member.gender !== 'female'
          ) continue;
          if (
            member.membership_class_id
            && candidate.classId !== member.membership_class_id
          ) continue;
          const alreadyBooked = member.currentUpcomingBookings.some(
            (schedule) => schedule.id === candidate.id,
          );
          if (!alreadyBooked && upcomingCount >= targetCount) continue;
          const overlapsAnotherSchedule = member.upcomingSchedules.some(
            (schedule) => schedule.id !== candidate.id
              && new Date(candidate.startsAt) < new Date(schedule.endsAt)
              && new Date(candidate.endsAt) > new Date(schedule.startsAt),
          );
          if (overlapsAnotherSchedule) continue;
          await addScheduleMember(client, candidate.id, member.id);
          if (!alreadyBooked) {
            member.upcomingSchedules.push(candidate);
            member.currentUpcomingBookings.push(candidate);
            upcomingCount += 1;
          }
        }
      }
    }

    const personalTrainingSchedules = [];
    const personalTrainingSlots = [
      { daysAhead: 3, hour: 11 },
      { daysAhead: 5, hour: 13 },
    ];
    for (const member of members.filter((candidate) => (
      candidate.membership_package_type === 'personal_training'
      && candidate.membership_current
    ))) {
      const personalTrainingMasters = scheduleMastersByLocation.get(
        member.gymLocationId,
      );
      const personalTrainingPackage = personalTrainingMasters.packages.find(
        (item) => item.id === member.membership_package_id,
      );
      if (!personalTrainingPackage) {
        throw new Error(`Active PT package is not mapped for ${member.name}.`);
      }
      const trainer = personalTrainingMasters.trainers.find(
        (item) => item.id === member.membership_trainer_id,
      ) || personalTrainingMasters.trainers[0] || null;
      const targetCount = Math.min(
        personalTrainingSlots.length,
        member.session_quota === null
          ? personalTrainingSlots.length
          : Math.max(0, member.session_quota - member.completedSessions),
      );
      let upcomingCount = member.currentUpcomingBookings.length;
      for (const [index, slot] of personalTrainingSlots.entries()) {
        const startsAt = timestampDaysAhead(slot.daysAhead, slot.hour);
        const endsAt = new Date(startsAt.getTime() + 60 * 60 * 1000);
        if (upcomingCount >= targetCount) break;
        const overlapsExisting = member.upcomingSchedules.some(
          (schedule) => startsAt < new Date(schedule.endsAt)
            && endsAt > new Date(schedule.startsAt),
        );
        if (overlapsExisting) continue;
        const personalTrainingId = await findOrCreateSchedule(client, adminId, {
          title: personalTrainingPackage.name,
          legacyTitle: `Personal Training Session - ${member.memberNumber}`,
          description: `One-on-one session for member ${member.memberNumber}.`,
          type: 'personal_training',
          customerId: member.id,
          classId: null,
          packageId: personalTrainingPackage.id,
          trainerId: trainer?.id || null,
          trainerName: trainer?.name || null,
          locationId: personalTrainingMasters.venue.id,
          location: personalTrainingMasters.venue.name,
          gymLocationId: member.gymLocationId,
          startsAt,
          endsAt,
          status: 'scheduled',
          reminder2hEnabled: index === 0,
        });
        await addScheduleMember(client, personalTrainingId, member.id);
        const upcomingPersonalTraining = {
          id: personalTrainingId,
          startsAt,
          endsAt,
          gymLocationId: member.gymLocationId,
          type: 'personal_training',
          classId: null,
          packageId: personalTrainingPackage.id,
          packageType: 'personal_training',
          sourceType: 'fixture',
          participantSourceType: 'fixture',
        };
        member.upcomingSchedules.push(upcomingPersonalTraining);
        member.currentUpcomingBookings.push({
          ...upcomingPersonalTraining,
          startsAt,
          endsAt,
        });
        upcomingCount += 1;
        demoScheduleIds.push(personalTrainingId);
        const scheduleReminder = {
          member,
          scheduleId: personalTrainingId,
          gymLocationId: member.gymLocationId,
          startsAt,
          leadMinutes: 120,
          code: `personal-training-${index + 1}-${member.memberNumber}`,
        };
        personalTrainingSchedules.push(scheduleReminder);
      }
    }

    for (const member of members) {
      const remainingSessions = member.session_quota === null
        ? Number.POSITIVE_INFINITY
        : Math.max(0, member.session_quota - member.completedSessions);
      const orderedBookings = [...member.currentUpcomingBookings].sort(
        (left, right) => (
          Number(isFixtureBooking(left)) - Number(isFixtureBooking(right))
          || new Date(left.startsAt) - new Date(right.startsAt)
        ),
      );
      const retainedBookings = [];
      for (const schedule of orderedBookings) {
        if (retainedBookings.length < remainingSessions) {
          retainedBookings.push(schedule);
          continue;
        }
        if (!isFixtureBooking(schedule)) {
          throw new Error(
            `A non-fixture booking exceeds the active package quota for ${member.id}.`,
          );
        }
        await removeFixtureBooking(client, member.id, schedule);
      }
      const retainedIds = new Set(
        retainedBookings.map(({ id }) => id),
      );
      const removedIds = new Set(
        orderedBookings
          .filter((schedule) => !retainedIds.has(schedule.id))
          .map(({ id }) => id),
      );
      member.currentUpcomingBookings = retainedBookings;
      member.upcomingSchedules = member.upcomingSchedules.filter(
        (schedule) => !removedIds.has(schedule.id),
      );
      for (let index = personalTrainingSchedules.length - 1; index >= 0; index -= 1) {
        const schedule = personalTrainingSchedules[index];
        if (
          schedule.member.id === member.id
          && removedIds.has(schedule.scheduleId)
        ) {
          personalTrainingSchedules.splice(index, 1);
        }
      }
    }

    const createdReminders = [];
    for (const member of members) {
      const count = member.pendingReminders || 0;
      for (let reminderIndex = 0; reminderIndex < count; reminderIndex += 1) {
        const scheduledAt = timestampDaysAhead(7 + reminderIndex, 9);
        const reminderId = await addReminder(client, {
          customerId: member.id,
          gymLocationId: member.gymLocationId,
          memberNumber: member.memberNumber,
          code: `followup-review-${reminderIndex + 1}`,
          scheduledAt,
          approvalStatus: 'pending',
          assignedTo: member.staffId,
          adminId,
        });
        createdReminders.push({
          id: reminderId,
          customerId: member.id,
          gymLocationId: member.gymLocationId,
          message: seedMessage(member.memberNumber, `followup-review-${reminderIndex + 1}`),
          approvalStatus: 'pending',
        });
      }
    }

    const reminderExamples = [
      { memberIndex: 10, code: 'followup-pending', daysAhead: 1 },
      { memberIndex: 19, code: 'followup-pending', daysAhead: 2 },
    ];
    for (const example of reminderExamples) {
      const member = members[example.memberIndex];
      const scheduledAt = timestampDaysAhead(example.daysAhead, 9);
      const reminderId = await addReminder(client, {
        customerId: member.id,
        gymLocationId: member.gymLocationId,
        memberNumber: member.memberNumber,
        code: example.code,
        scheduledAt,
        approvalStatus: 'pending',
        assignedTo: member.staffId,
        adminId,
      });
      if (!createdReminders.some((item) => item.id === reminderId)) {
        createdReminders.push({
          id: reminderId,
          customerId: member.id,
          gymLocationId: member.gymLocationId,
          message: seedMessage(member.memberNumber, example.code),
          approvalStatus: 'pending',
        });
      }
    }

    const scheduleReminders = [];
    for (const schedule of upcomingGroupSchedules) {
      const member = members.find((candidate) => (
        candidate.gymLocationId === schedule.gymLocationId
        && candidate.upcomingSchedules.some(
          (upcomingSchedule) => upcomingSchedule.id === schedule.id,
        )
      ));
      if (member) scheduleReminders.push({ ...schedule, member });
    }
    scheduleReminders.push(...personalTrainingSchedules);
    for (const item of scheduleReminders) {
      const reminderId = await addReminder(client, {
        customerId: item.member.id,
        scheduleId: item.id || item.scheduleId,
        gymLocationId: item.gymLocationId || item.member.gymLocationId,
        memberNumber: item.member.memberNumber,
        code: item.code,
        type: 'schedule',
        scheduledAt: new Date(item.startsAt.getTime() - item.leadMinutes * 60_000),
        leadMinutes: item.leadMinutes,
        approvalStatus: 'pending',
        assignedTo: item.member.staffId,
        adminId,
      });
      if (!createdReminders.some((reminder) => reminder.id === reminderId)) {
        createdReminders.push({
          id: reminderId,
          customerId: item.member.id,
          gymLocationId: item.member.gymLocationId,
          message: seedMessage(item.member.memberNumber, item.code),
          approvalStatus: 'pending',
        });
      }
    }

    for (const reminder of createdReminders) {
      const history = await client.query(
        `SELECT EXISTS(
           SELECT 1 FROM reminder_events WHERE reminder_id = $1
         ) AS exists`,
        [reminder.id],
      );
      if (!history.rows[0].exists) {
        await addReminderHistory(client, {
          reminderId: reminder.id,
          customerId: reminder.customerId,
          gymLocationId: reminder.gymLocationId,
          adminId,
          message: reminder.message,
          approvalStatus: reminder.approvalStatus,
        });
      }
    }

    const customerIds = members.map((member) => member.id);
    await RecommendationService.generateRecommendations(client, customerIds);
    await seedFollowupRecommendationFixtures(client);
    for (const member of members.filter((item) => item.followupState)) {
      await ensureFollowup(client, {
        customerId: member.id,
        memberIndex: member.index,
        status: member.followupState,
        staffId: member.staffId,
        adminId,
        gymLocationId: member.gymLocationId,
      });
    }
    const notificationDate = dateDaysFromNow(0);
    for (const user of users.filter((item) => item.role !== 'admin')) {
      await client.query(
        `INSERT INTO staff_notifications
           (user_id, notification_type, notification_date, title, payload,
            gym_location_id)
         VALUES ($1, 'daily_digest', $2, $3, $4::jsonb, $5)
         ON CONFLICT (user_id, notification_type, notification_date) DO NOTHING`,
        [
          user.id,
          notificationDate,
          '[DEMO-SEED] Follow-up daily digest',
          JSON.stringify({ demoSeed: true }),
          user.gymLocationId,
        ],
      );
    }

    const legacyScheduleDescriptions = await client.query(
      `UPDATE schedules schedule
       SET description = CASE
         WHEN schedule.type = 'group_class' THEN CONCAT(
           COALESCE(
             (SELECT class.name
              FROM schedule_classes class
              WHERE class.id = schedule.class_id),
             NULLIF(schedule.title, ''),
             'Group fitness'
           ),
           ' session at ',
           COALESCE(NULLIF(schedule.location, ''), 'the gym'),
           '.'
         )
         WHEN schedule.type = 'personal_training' THEN CONCAT(
           'Personal training session at ',
           COALESCE(NULLIF(schedule.location, ''), 'the gym'),
           '.'
         )
         ELSE TRIM(
           LEADING ' '
           FROM SUBSTRING(
             schedule.description
             FROM CHAR_LENGTH('[DEMO-SEED]') + 1
           )
         )
       END,
       updated_at = NOW()
       WHERE schedule.source_type = 'fixture'
         AND schedule.description LIKE '[DEMO-SEED]%'`,
    );
    const remainingLegacyScheduleDescriptions = await client.query(
      `SELECT COUNT(*)::int AS count
       FROM schedules
       WHERE description LIKE '[DEMO-SEED]%'`,
    );
    if (Number(remainingLegacyScheduleDescriptions.rows[0].count) !== 0) {
      throw new Error('Legacy demo prefixes remain in schedule descriptions.');
    }

    const verification = await client.query(
      `WITH demo_customers AS (
         SELECT id FROM customers
         WHERE email = ANY($2::text[])
       ), demo_followups AS (
         SELECT id, customer_id, gym_location_id, assigned_to
         FROM followups
         WHERE customer_id IN (SELECT id FROM demo_customers)
           AND subject = ANY($3::text[])
       ), demo_reminders AS (
         SELECT id, customer_id, gym_location_id, schedule_id, status
         FROM reminders
         WHERE customer_id IN (SELECT id FROM demo_customers)
           AND message LIKE '[DEMO-SEED]%'
       ), demo_schedules AS (
         SELECT id, gym_location_id
         FROM schedules
         WHERE id = ANY($1::uuid[])
       )
       SELECT
         current_database() AS database,
         (SELECT COUNT(*)::int FROM demo_customers) AS customers,
         (SELECT COUNT(*)::int
          FROM demo_customers demo_customer
          JOIN customers customer ON customer.id = demo_customer.id
          JOIN users account ON account.id = customer.user_id
          WHERE account.role = 'customer' AND account.is_active) AS portal_accounts,
         (SELECT COUNT(*)::int
          FROM customer_memberships membership
          WHERE membership.customer_id IN (SELECT id FROM demo_customers))
           AS memberships,
         (SELECT COUNT(*)::int FROM demo_schedules) AS schedules,
         (SELECT COUNT(*)::int FROM attendances attendance
          JOIN demo_schedules schedule ON schedule.id = attendance.schedule_id)
           AS attendances,
         (SELECT COUNT(*)::int
          FROM attendances attendance
          JOIN demo_schedules schedule ON schedule.id = attendance.schedule_id
          WHERE NOT EXISTS (
            SELECT 1 FROM schedule_members member
            WHERE member.schedule_id = attendance.schedule_id
              AND member.customer_id = attendance.customer_id
              AND member.removed_at IS NULL
          )) AS attendance_without_schedule_membership,
         (SELECT COUNT(*)::int FROM demo_reminders) AS reminders,
         (SELECT COUNT(*)::int FROM demo_followups) AS followups,
         (SELECT COUNT(*)::int FROM followup_recommendations recommendation
          WHERE recommendation.customer_id IN (SELECT id FROM demo_customers))
           AS recommendations,
         (SELECT COUNT(*)::int FROM staff_notifications notification
          WHERE notification.title LIKE '[DEMO-SEED]%') AS notifications,
         (SELECT COUNT(*)::int FROM customer_memberships membership
          WHERE membership.customer_id IN (SELECT id FROM demo_customers)
            AND membership.gym_location_id IS NULL) AS memberships_without_location,
         (SELECT COUNT(*)::int FROM demo_schedules
          WHERE gym_location_id IS NULL) AS schedules_without_location,
         (SELECT COUNT(*)::int FROM demo_reminders
          WHERE gym_location_id IS NULL
             OR (schedule_id IS NOT NULL AND gym_location_id IS DISTINCT FROM (
               SELECT schedule.gym_location_id FROM schedules schedule
               WHERE schedule.id = demo_reminders.schedule_id
             ))) AS reminders_with_invalid_location,
         (SELECT COUNT(*)::int FROM demo_followups followup
          WHERE followup.gym_location_id IS NULL
             OR NOT EXISTS (
               SELECT 1 FROM customer_memberships membership
               WHERE membership.customer_id = followup.customer_id
                 AND membership.gym_location_id = followup.gym_location_id
             )) AS followups_with_invalid_location,
         (SELECT COUNT(*)::int FROM followup_recommendations recommendation
          WHERE recommendation.customer_id IN (SELECT id FROM demo_customers)
            AND (
              recommendation.gym_location_id IS NULL
              OR NOT EXISTS (
                SELECT 1 FROM customer_memberships membership
                WHERE membership.customer_id = recommendation.customer_id
                  AND membership.gym_location_id = recommendation.gym_location_id
              )
            )) AS recommendations_with_invalid_location,
         (SELECT COUNT(*)::int FROM followup_events event
          WHERE event.customer_id IN (SELECT id FROM demo_customers)
            AND (
              event.gym_location_id IS NULL
              OR (
                event.followup_id IS NOT NULL
                AND event.gym_location_id IS DISTINCT FROM (
                  SELECT followup.gym_location_id FROM followups followup
                  WHERE followup.id = event.followup_id
                )
              )
            )) AS followup_events_with_invalid_location,
         (SELECT COUNT(*)::int FROM reminder_events event
          WHERE event.customer_id IN (SELECT id FROM demo_customers)
            AND (
              event.gym_location_id IS NULL
              OR event.gym_location_id IS DISTINCT FROM (
                SELECT reminder.gym_location_id FROM reminders reminder
                WHERE reminder.id = event.reminder_id
              )
            )) AS reminder_events_with_invalid_location,
         (SELECT COUNT(*)::int FROM staff_notifications notification
          JOIN users account ON account.id = notification.user_id
          WHERE notification.title LIKE '[DEMO-SEED]%'
            AND notification.gym_location_id IS DISTINCT FROM account.gym_location_id)
           AS notifications_with_invalid_location,
         (SELECT COUNT(*)::int FROM demo_followups followup
          JOIN users pic ON pic.id = followup.assigned_to
          WHERE pic.role = 'staff'
            AND pic.gym_location_id IS DISTINCT FROM followup.gym_location_id)
           AS cross_branch_staff_assignments,
         (SELECT COUNT(*)::int FROM demo_reminders reminder
          WHERE reminder.status <> 'scheduled'
             OR EXISTS (
               SELECT 1 FROM reminder_events event
               WHERE event.reminder_id = reminder.id
                 AND event.event_type IN ('sent', 'responded', 'no_response')
             )) AS reminder_delivery_events_from_seed,
         (SELECT COUNT(*)::int FROM followup_events event
          WHERE event.customer_id IN (SELECT id FROM demo_customers)
            AND event.event_type = 'activity'
            AND event.channel = 'WhatsApp'
            AND event.note = '[DEMO-SEED] Simulated WhatsApp delivery state; no message was sent.'
            AND event.result = 'Pengiriman WhatsApp manual dikonfirmasi oleh PIC.')
           AS simulated_followup_events,
         (SELECT COUNT(*)::int
          FROM customers
          WHERE email = ANY($4::text[])) AS retained_legacy_demo_customers`,
      [
        demoScheduleIds,
        demoMemberEmails,
        demoFollowupSubjects,
        legacyDemoMemberEmails,
      ],
    );
    const invalidFixtureCounts = Object.entries(verification.rows[0])
      .filter(([key]) => (
        key.includes('invalid')
        || key.includes('without_location')
        || key.includes('without_schedule')
        || key.includes('cross_branch')
        || key.includes('from_seed')
      ))
      .filter(([, value]) => Number(value) !== 0);
    if (
      Number(verification.rows[0].customers) !== demoMembers.length
      || Number(verification.rows[0].portal_accounts) !== demoMembers.length
      || Number(verification.rows[0].memberships) !== demoMembers.length
      || Number(verification.rows[0].simulated_followup_events)
        !== demoMembers.filter(
          ({ followupState }) => ['sent', 'completed'].includes(followupState),
        ).length
      || invalidFixtureCounts.length
    ) {
      throw new Error(
        `Demo fixture verification failed: ${JSON.stringify({
          customers: verification.rows[0].customers,
          memberships: verification.rows[0].memberships,
          invalidFixtureCounts,
        })}`,
      );
    }
    const priorityResult = await client.query(
      `SELECT recommendation.priority, COUNT(*)::int AS count
       FROM followup_recommendations recommendation
       JOIN customers customer ON customer.id = recommendation.customer_id
       WHERE customer.email = ANY($1::text[])
       GROUP BY recommendation.priority
       ORDER BY CASE recommendation.priority
         WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END`,
      [demoMemberEmails],
    );
    const branchSummary = await client.query(
      `SELECT location.name,
         (
           SELECT COUNT(*)::int
           FROM customers customer
           JOIN customer_memberships membership
             ON membership.customer_id = customer.id
            AND membership.gym_location_id = location.id
           WHERE customer.email = ANY($2::text[])
         ) AS customers,
         (
           SELECT COUNT(*)::int
           FROM schedules schedule
           WHERE schedule.gym_location_id = location.id
             AND schedule.status = 'scheduled'
             AND schedule.starts_at > NOW()
         ) AS upcoming_schedules,
         (
           SELECT COUNT(*)::int
           FROM attendances attendance
           JOIN customers customer ON customer.id = attendance.customer_id
           WHERE customer.email = ANY($2::text[])
             AND EXISTS (
               SELECT 1 FROM customer_memberships membership
               WHERE membership.customer_id = customer.id
                 AND membership.gym_location_id = location.id
             )
         ) AS attendances,
         (
           SELECT COUNT(*)::int
           FROM reminders reminder
           JOIN customers customer ON customer.id = reminder.customer_id
           WHERE reminder.gym_location_id = location.id
             AND reminder.status = 'scheduled'
             AND customer.email = ANY($2::text[])
         ) AS scheduled_reminders,
         (
           SELECT COUNT(*)::int
           FROM followups followup
           JOIN customers customer ON customer.id = followup.customer_id
           WHERE followup.gym_location_id = location.id
             AND followup.subject = ANY($3::text[])
             AND customer.email = ANY($2::text[])
         ) AS followups,
         (
           SELECT COUNT(*)::int
           FROM followups followup
           JOIN customers customer ON customer.id = followup.customer_id
           WHERE followup.gym_location_id = location.id
             AND followup.status = 'no_response'
             AND followup.subject = ANY($3::text[])
             AND customer.email = ANY($2::text[])
         ) AS waiting_reply,
         (
           SELECT COUNT(*)::int
           FROM followups followup
           JOIN customers customer ON customer.id = followup.customer_id
           WHERE followup.gym_location_id = location.id
             AND followup.status = 'completed'
             AND followup.subject = ANY($3::text[])
             AND customer.email = ANY($2::text[])
         ) AS completed_followups
       FROM gym_locations location
       WHERE location.name = ANY($1::text[])
       ORDER BY location.name`,
      [
        officialGymLocations.map(({ name }) => name),
        demoMemberEmails,
        demoFollowupSubjects,
      ],
    );
    const effects = await client.query(
      `SELECT COUNT(*)::bigint AS processed_count,
         COUNT(*) FILTER (WHERE status IN ('applied', 'no_change'))::bigint AS success_count
       FROM data_ingestion_batch_effects
       WHERE batch_id = $1`,
      [batchId],
    );
    const processedCount = Number(effects.rows[0].processed_count);
    const successCount = Number(effects.rows[0].success_count);
    await client.query(
      `UPDATE data_ingestion_batch_attempts
       SET status = 'succeeded',
           completed_at = clock_timestamp(),
           processed_count = $2,
           success_count = $3,
           failed_count = 0
       WHERE batch_id = $1 AND attempt_no = 1`,
      [batchId, processedCount, successCount],
    );
    await client.query(
      `UPDATE data_ingestion_batches
       SET status = 'succeeded',
           completed_at = clock_timestamp(),
           processed_count = $2,
           success_count = $3,
           failed_count = 0
       WHERE id = $1`,
      [batchId, processedCount, successCount],
    );
    await client.query('COMMIT');
    transactionOpen = false;
    console.log(JSON.stringify({
      message: 'Demo data committed and verified in the explicitly confirmed primary database.',
      serverAddress: databaseInfo.server_address,
      serverPort: databaseInfo.server_port,
      legacyScheduleDescriptionsCleaned: legacyScheduleDescriptions.rowCount,
      ...verification.rows[0],
      priorityDistribution: priorityResult.rows,
      branchSummary: branchSummary.rows,
    }, null, 2));
  } catch (error) {
    if (transactionOpen) await client.query('ROLLBACK');
    if (batchId) {
      try {
        await client.query('BEGIN');
        await client.query(
          `UPDATE data_ingestion_batch_attempts
           SET status = 'failed',
               completed_at = clock_timestamp(),
               failure_reason_code = $2,
               processed_count = 0,
               success_count = 0,
               failed_count = 0
           WHERE batch_id = $1 AND attempt_no = 1`,
          [
            batchId,
            typeof error.code === 'string' ? error.code.slice(0, 64) : 'fixture_error',
          ],
        );
        await client.query(
          `UPDATE data_ingestion_batches
           SET status = 'failed',
               completed_at = clock_timestamp(),
               processed_count = 0,
               success_count = 0,
               failed_count = 0
           WHERE id = $1`,
          [batchId],
        );
        await client.query('COMMIT');
      } catch (recordError) {
        try {
          await client.query('ROLLBACK');
        } catch (rollbackError) {
          console.error('Failed to roll back fixture failure record:', rollbackError);
        }
        console.error('Failed to record fixture batch failure:', recordError);
      }
    }
    throw error;
  } finally {
    try {
      if (hasLock) {
        await client.query(
          `SELECT pg_advisory_unlock(hashtext('gymnasium-smart-followup-demo-seed'))`,
        );
      }
    } finally {
      await client.end();
    }
  }
};

runWithProvenanceContext(
  {
    source_type: 'fixture',
    actor_type: 'service',
    provenance_contract_version: 2,
  },
  seedDemoData,
).catch((error) => {
  console.error(`Demo data seeding failed: ${error.message}`);
  process.exitCode = 1;
});
