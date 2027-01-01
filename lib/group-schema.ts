import { z } from "zod";

export const groupSchema = z.object({
  name: z.string("Give the group a name").trim().min(1, "Give the group a name").max(80, "That name is too long"),
  description: z.string().trim().max(300, "Keep the note under 300 characters").nullable().optional().transform(v => v || null),
  userIds: z.array(z.string().max(64), "Add at least one person").min(1, "Add at least one person").max(100, "A group can have at most 100 people").transform(v => [...new Set(v)]),
});
