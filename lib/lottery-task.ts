import { eq } from 'drizzle-orm'
import { db } from '@/lib/db'
import { lotteryTasks } from '@/lib/db/schema'

export const DEFAULT_LOTTERY_TASK_ID = 'default-event'

export async function getLotteryTaskId(request: Request) {
  const taskId = new URL(request.url).searchParams.get('taskId') ?? DEFAULT_LOTTERY_TASK_ID
  if (!taskId || taskId.length > 120) return null

  const [task] = await db.select({ id: lotteryTasks.id }).from(lotteryTasks).where(eq(lotteryTasks.id, taskId)).limit(1)
  return task?.id ?? null
}
