import { boolean, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core'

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

// 头脑风暴：一场活动挂在某个现场分队轮次下。framework 决定栏目骨架，sections 存本场实际问句（可被主持人修改）
// stage 是活动阶段；visibility 只控制队员端“看”的范围，不改变“写”只限本队的规则
export const brainstormSessions = pgTable('brainstorm_sessions', {
  id: text('id').primaryKey(),
  userId: text('userId').notNull().default('default-event'),
  roundId: text('round_id').notNull(),
  framework: text('framework').notNull(),
  visibility: text('visibility').notNull().default('team_only'),
  sections: jsonb('sections').notNull().default([]),
  stage: text('stage').notNull().default('collecting'),
  durationSeconds: integer('duration_seconds').notNull().default(480),
  voteEnabled: boolean('vote_enabled').notNull().default(true),
  startedAt: timestamp('started_at', { withTimezone: true }),
  endedAt: timestamp('ended_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

export const brainstormIdeas = pgTable('brainstorm_ideas', {
  id: text('id').primaryKey(),
  userId: text('userId').notNull().default('default-event'),
  roundId: text('round_id').notNull(),
  sessionId: text('session_id').notNull(),
  teamId: text('team_id').notNull(),
  sectionKey: text('section_key').notNull().default(''),
  authorPersonId: text('author_person_id').notNull(),
  content: text('content').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
})

// 一人对一条想法只能投一票（scope 区分队内/全场两阶段）
export const brainstormVotes = pgTable('brainstorm_votes', {
  id: text('id').primaryKey(),
  userId: text('userId').notNull().default('default-event'),
  sessionId: text('session_id').notNull(),
  ideaId: text('idea_id').notNull(),
  voterPersonId: text('voter_person_id').notNull(),
  scope: text('scope').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => [uniqueIndex('brainstorm_votes_idea_voter_unique').on(table.ideaId, table.voterPersonId)])
