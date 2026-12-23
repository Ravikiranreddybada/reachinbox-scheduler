import { z } from 'zod';

export const idParam = z.object({ id: z.string().cuid() });
export const idList = z.object({ ids: z.array(z.string().cuid()).min(1).max(5000) });
export const pageQuery = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
};
export const skipTake = ({ page, limit }: { page: number; limit: number }) => ({
  skip: (page - 1) * limit,
  take: limit,
});
