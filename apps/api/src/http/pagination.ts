import { z } from 'zod';
import { HttpError } from './errors.js';

const itemId = z.object({ id: z.string().cuid() });
/** The ID in a path. A value that cannot be an ID names nothing, so the answer is 404, not 400. */
export const idParam = {
  parse(params: unknown): { id: string } {
    const result = itemId.safeParse(params);
    if (!result.success) throw new HttpError(404, 'This page or item does not exist.', 'NOT_FOUND');
    return result.data;
  },
};
export const idList = z.object({ ids: z.array(z.string().cuid()).min(1).max(5000) });
export const pageQuery = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
};
export const skipTake = ({ page, limit }: { page: number; limit: number }) => ({
  skip: (page - 1) * limit,
  take: limit,
});
