import { z } from "zod";

export const SourceSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("field"), field: z.string().min(1).max(100) }),
  z.object({ type: z.literal("text"), value: z.string().max(1000) }),
]);

export const MappingSchema = z.object({
  body: z.record(z.string(), SourceSchema),
  urlButton: SourceSchema.optional(),
  headerMediaUrl: z.string().url().optional(),
  headerMediaId: z.string().optional(),
});
