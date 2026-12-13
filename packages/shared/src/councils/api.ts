import { z } from 'zod';
import { requiredText } from '../schema/council.js';
import { CouncilIdSchema } from '../schema/ids.js';

/**
 * `POST /api/councils/:id/clone`: copies a council the user can see (a template or one of
 * their own) into a new council they own. Both fields are optional; the server picks a free
 * id from the name (or `<id>-copy`) and names the copy "<name> (copy)".
 */
export const CloneCouncilBodySchema = z.strictObject({
  id: CouncilIdSchema.optional(),
  name: requiredText('Council name', 80).optional(),
});
export type CloneCouncilBody = z.infer<typeof CloneCouncilBodySchema>;
