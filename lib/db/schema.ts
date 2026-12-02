import { boolean, integer, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'

export const lotteryTasks = pgTable('lottery_tasks', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex('lottery_tasks_name_unique').on(table.name)])

export const lotteryPeople = pgTable('lottery_people', {
  id: text('id').primaryKey(),
  userId: text('userId').notNull().default('default-event'),
  name: text('name').notNull(),
  displayName: text('display_name'),
  group: text('group_name').notNull(),
  description: text('description'),
  avatarUrl: text('avatar_url'),
  excluded: boolean('excluded').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const lotteryGroups = pgTable('lottery_groups', {
  id: text('id').primaryKey(),
  userId: text('userId').notNull().default('default-event'),
  name: text('name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex('lottery_groups_user_name_unique').on(table.userId, table.name)])

export const lotteryDraws = pgTable('lottery_draws', {
  id: text('id').primaryKey(),
  userId: text('userId').notNull().default('default-event'),
  personId: text('person_id').notNull(),
  personName: text('person_name').notNull(),
  group: text('group_name').notNull(),
  drawnAt: timestamp('drawn_at', { withTimezone: true }).notNull().defaultNow(),
})

// 现场分队：轮次 → 小队 → 队员，与抽奖用的部门分组（lottery_groups）完全独立
export const lotteryTeamRounds = pgTable('lottery_team_rounds', {
  id: text('id').primaryKey(),
  userId: text('userId').notNull().default('default-event'),
  label: text('label').notNull(),
  teamCount: integer('team_count').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const lotteryTeams = pgTable('lottery_teams', {
  id: text('id').primaryKey(),
  userId: text('userId').notNull().default('default-event'),
  roundId: text('round_id').notNull(),
  name: text('name').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex('lottery_teams_round_sort_unique').on(table.roundId, table.sortOrder)])

export const lotteryTeamMembers = pgTable('lottery_team_members', {
  id: text('id').primaryKey(),
  userId: text('userId').notNull().default('default-event'),
  roundId: text('round_id').notNull(),
  teamId: text('team_id').notNull(),
  personId: text('person_id').notNull(),
  personName: text('person_name').notNull(),
  isLeader: boolean('is_leader').notNull().default(false),
  locked: boolean('locked').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex('lottery_team_members_round_person_unique').on(table.roundId, table.personId)])
