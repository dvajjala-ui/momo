import { sqliteTable, text, integer, index } from 'drizzle-orm/sqlite-core';
export const profiles = sqliteTable('profiles', {
  id: text('id').primaryKey(),
  nickname: text('nickname').notNull(),
  avatar: integer('avatar').notNull().default(0),
  photo: text('photo'),
  age: integer('age'),
  gender: text('gender'),
  lastMessage: integer('last_message').notNull().default(0),
  lastUpload: integer('last_upload').notNull().default(0),
  dmOptIn: integer('dm_opt_in').notNull().default(0),
  created: integer('created').notNull(),
});
export const invites = sqliteTable('invites', {
  userId: text('user_id').primaryKey(),
  phone: text('phone').notNull(),
  city: text('city').notNull(),
  foodTheme: text('food_theme').notNull().default('momo'),
  letterStyle: text('letter_style').notNull().default('notebook'),
  eventId: text('event_id'),
  consent: text('consent').notNull(),
  status: text('status').notNull().default('requested'),
  created: integer('created').notNull(),
});
export const events = sqliteTable('events', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  date: text('date').notNull(),
  venue: text('venue').notNull(),
  cost: text('cost').notNull(),
  description: text('description').notNull(),
  category: text('category').notNull(),
  wishId: text('wish_id'),
  capacity: integer('capacity'),
  endDate: text('end_date'),
  created: integer('created').notNull(),
});
export const messages = sqliteTable(
  'messages',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    room: text('room').notNull(),
    body: text('body').notNull(),
    created: integer('created').notNull(),
  },
  (t) => [index('idx_messages_room_created').on(t.room, t.created)],
);
// message_id holds the reported message id, or the wish id when kind='wish'.
export const reports = sqliteTable('reports', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  messageId: text('message_id').notNull(),
  kind: text('kind').notNull().default('message'),
  reason: text('reason').notNull(),
  created: integer('created').notNull(),
});
export const gallery = sqliteTable('gallery', {
  id: text('id').primaryKey(),
  caption: text('caption').notNull(),
  category: text('category').notNull(),
  created: integer('created').notNull(),
});
export const blocks = sqliteTable(
  'blocks',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    blockedId: text('blocked_id').notNull(),
  },
  (t) => [index('idx_blocks_user').on(t.userId)],
);
export const deliveries = sqliteTable(
  'deliveries',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    eventId: text('event_id').notNull(),
    messageId: text('message_id'),
    status: text('status').notNull(),
    error: text('error'),
    created: integer('created').notNull(),
    updated: integer('updated').notNull(),
  },
  (t) => [
    index('idx_deliveries_message').on(t.messageId),
    index('idx_deliveries_user_created').on(t.userId, t.created),
  ],
);
// "Make a wish": a member proposes a plan and a gang forms around it.
export const wishes = sqliteTable(
  'wishes',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    title: text('title').notNull(),
    whenText: text('when_text').notNull(),
    area: text('area').notNull(),
    spots: integer('spots').notNull(),
    status: text('status').notNull().default('open'),
    created: integer('created').notNull(),
  },
  (t) => [index('idx_wishes_created').on(t.created), index('idx_wishes_user').on(t.userId)],
);
export const wishJoins = sqliteTable(
  'wish_joins',
  {
    id: text('id').primaryKey(),
    wishId: text('wish_id').notNull(),
    userId: text('user_id').notNull(),
    created: integer('created').notNull(),
  },
  (t) => [index('idx_wish_joins_wish').on(t.wishId), index('idx_wish_joins_user').on(t.userId)],
);
// Device sessions, used only where no trusted sign-in gateway exists (the Vercel deployment).
export const sessions = sqliteTable(
  'sessions',
  {
    tokenHash: text('token_hash').primaryKey(),
    userId: text('user_id').notNull(),
    host: integer('host').notNull().default(0),
    created: integer('created').notNull(),
  },
  (t) => [index('idx_sessions_user').on(t.userId)],
);

// One current phone proof per account. Challenges are hashed and single use.
export const phoneVerifications = sqliteTable(
  'phone_verifications',
  {
    userId: text('user_id').primaryKey(),
    phone: text('phone').notNull(),
    codeHash: text('code_hash'),
    expires: integer('expires').notNull(),
    created: integer('created').notNull(),
    verifiedAt: integer('verified_at'),
  },
  (t) => [index('idx_phone_verifications_code').on(t.codeHash, t.phone)],
);

// Email is a separate, optional invitation channel. Existing phone requests stay intact.
export const emailInvites = sqliteTable(
  'email_invites',
  {
    userId: text('user_id').primaryKey(),
    email: text('email').notNull(),
    city: text('city').notNull(),
    eventId: text('event_id'),
    consent: text('consent').notNull(),
    status: text('status').notNull().default('requested'),
    foodTheme: text('food_theme').notNull().default('momo'),
    letterStyle: text('letter_style').notNull().default('notebook'),
    revision: text('revision').notNull(),
    created: integer('created').notNull(),
    updated: integer('updated').notNull(),
    verifiedAt: integer('verified_at'),
    verifyHash: text('verify_hash'),
    verifyExpires: integer('verify_expires'),
  },
  (t) => [index('idx_email_invites_verify').on(t.verifyHash)],
);
// id hashes email + event, so the same inbox cannot receive duplicate invitations via multiple seats.
export const emailDeliveries = sqliteTable(
  'email_deliveries',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    eventId: text('event_id').notNull(),
    revision: text('revision').notNull(),
    unsubscribeHash: text('unsubscribe_hash'),
    messageId: text('message_id'),
    status: text('status').notNull(),
    error: text('error'),
    created: integer('created').notNull(),
    updated: integer('updated').notNull(),
  },
  (t) => [
    index('idx_email_deliveries_user').on(t.userId),
    index('idx_email_deliveries_unsubscribe').on(t.unsubscribeHash),
  ],
);
// Short-lived, hashed recipient budgets also apply across newly-created device seats.
export const emailBudgets = sqliteTable('email_budgets', {
  id: text('id').primaryKey(),
  count: integer('count').notNull(),
  last: integer('last').notNull(),
});

// Host moderation and in-person attendance. These never make a member's contact
// details visible to another member.
export const memberControls = sqliteTable('member_controls', {
  userId: text('user_id').primaryKey(),
  status: text('status').notNull().default('active'),
  reason: text('reason'),
  updated: integer('updated').notNull(),
});
export const eventAttendance = sqliteTable(
  'event_attendance',
  {
    id: text('id').primaryKey(),
    eventId: text('event_id').notNull(),
    userId: text('user_id').notNull(),
    confirmedBy: text('confirmed_by').notNull(),
    attendedAt: integer('attended_at').notNull(),
  },
  (t) => [index('idx_attendance_user').on(t.userId), index('idx_attendance_event').on(t.eventId)],
);
export const directThreads = sqliteTable(
  'direct_threads',
  {
    id: text('id').primaryKey(),
    userA: text('user_a').notNull(),
    userB: text('user_b').notNull(),
    created: integer('created').notNull(),
  },
  (t) => [index('idx_direct_a').on(t.userA), index('idx_direct_b').on(t.userB)],
);
export const adminAudit = sqliteTable(
  'admin_audit',
  {
    id: text('id').primaryKey(),
    actorId: text('actor_id').notNull(),
    action: text('action').notNull(),
    subjectId: text('subject_id').notNull(),
    note: text('note'),
    created: integer('created').notNull(),
  },
  (t) => [index('idx_admin_audit_created').on(t.created)],
);
// Shared across all chat rooms: burst budget and durable retry receipts.
export const chatSendLimits = sqliteTable('chat_send_limits', {
  userId: text('user_id').primaryKey(),
  windowStart: integer('window_start').notNull(),
  sent: integer('sent').notNull(),
  lastId: text('last_id').notNull(),
});
export const chatSendReceipts = sqliteTable(
  'chat_send_receipts',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    bodyHash: text('body_hash').notNull(),
    created: integer('created').notNull(),
  },
  (t) => [index('idx_chat_receipts_user').on(t.userId)],
);

// Durable pilot access and owner-operated communication.
export const nicknameClaims = sqliteTable('nickname_claims', {
  nicknameKey: text('nickname_key').primaryKey(),
  userId: text('user_id').notNull().unique(),
});
export const hostMessages = sqliteTable(
  'host_messages',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    body: text('body').notNull(),
    created: integer('created').notNull(),
    readAt: integer('read_at'),
  },
  (t) => [index('idx_host_messages_user_created').on(t.userId, t.created)],
);
export const sidekickApplications = sqliteTable('sidekick_applications', {
  userId: text('user_id').primaryKey(),
  email: text('email').notNull(),
  city: text('city').notNull(),
  helpWith: text('help_with').notNull(),
  about: text('about').notNull(),
  status: text('status').notNull().default('new'),
  created: integer('created').notNull(),
  updated: integer('updated').notNull(),
});
export const hostLoginLimits = sqliteTable('host_login_limits', {
  id: text('id').primaryKey(),
  windowStart: integer('window_start').notNull(),
  attempts: integer('attempts').notNull(),
});
