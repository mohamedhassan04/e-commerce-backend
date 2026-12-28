import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { Users } from 'src/modules/users/entities/user.entity';

export const GetUser = createParamDecorator<string>(
  (data: string, context: ExecutionContext): Users => {
    const request = context.switchToHttp().getRequest();
    const user = request?.user?.id as Users;
    return user;
  },
);

/**
 * Extracts the authenticated user's UUID from the value returned by `@GetUser()`.
 *
 * The JWT strategy stores the signed `sub` claim (an object `{ id, email }`)
 * on `request.user.id`, so depending on the token `@GetUser()` may resolve to
 * a plain UUID string or to that nested object. Use this helper whenever the
 * raw user id is needed (e.g. for `created_by_id` / `user_id` columns).
 */
export const resolveRequestUserId = (user: unknown): string | undefined => {
  let current: unknown = user;
  for (let depth = 0; depth < 3; depth++) {
    if (typeof current === 'string') {
      return current.trim() || undefined;
    }
    if (!current || typeof current !== 'object' || !('id' in current)) {
      return undefined;
    }
    current = (current as { id?: unknown }).id;
  }
  return typeof current === 'string' && current.trim()
    ? current.trim()
    : undefined;
};
