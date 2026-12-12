import type { Context } from 'hono';
import type { AppBindings } from '../types';

/** 统一校验失败响应格式：`/api/v1` 公开与后台路由共用。 */
export function validationError(
  c: Context<{ Bindings: AppBindings }>,
  error: { issues: Array<{ path: PropertyKey[]; message: string }> },
) {
  return c.json(
    {
      error: 'validation_failed',
      issues: error.issues.map((issue) => ({
        path: issue.path.map(String).join('.'),
        message: issue.message,
      })),
    },
    400,
  );
}
