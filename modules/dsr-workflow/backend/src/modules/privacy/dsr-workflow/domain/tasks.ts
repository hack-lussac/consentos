import { Errors } from './types.js';

export type TaskStatus = 'OPEN' | 'IN_PROGRESS' | 'BLOCKED' | 'COMPLETED' | 'CANCELLED';

export const TASK_TRANSITIONS: Record<TaskStatus, readonly TaskStatus[]> = {
  OPEN: ['IN_PROGRESS', 'BLOCKED', 'COMPLETED', 'CANCELLED'],
  IN_PROGRESS: ['BLOCKED', 'COMPLETED', 'CANCELLED', 'OPEN'],
  BLOCKED: ['IN_PROGRESS', 'CANCELLED', 'OPEN'],
  COMPLETED: ['IN_PROGRESS'], // reopen
  CANCELLED: [],
};

export function assertTaskTransition(from: TaskStatus, to: TaskStatus) {
  if (from === to) return;
  if (!TASK_TRANSITIONS[from].includes(to)) throw Errors.invalidTransition(from, to);
}
