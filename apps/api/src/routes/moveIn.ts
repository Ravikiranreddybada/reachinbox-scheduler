import { Router } from 'express';
import { z } from 'zod';
import { KINDS } from '../domain/moveIn.js';
import { asyncHandler } from '../http/asyncHandler.js';
import { previewFile, runMoveIn } from '../services/moveIn.js';

/** Move-in assistant (#15): bring leads, suppressions and blocked domains from another tool. */
const router = Router();
const FILE = z.string().min(1).max(1_500_000);
const kind = z.enum(KINDS);

router.post(
  '/preview',
  asyncHandler(async (req, res) => {
    const body = z.object({ kind, csv: FILE }).parse(req.body);
    res.json(previewFile(body.kind, body.csv));
  }),
);

router.post(
  '/run',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        kind,
        csv: FILE,
        mapping: z.record(z.string().max(200), z.string().max(40)),
        listName: z.string().trim().min(1).max(120).optional(),
      })
      .parse(req.body);
    res.status(201).json(await runMoveIn(req.userId!, body));
  }),
);

export default router;
