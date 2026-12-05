import { z } from "zod";
import { radiusVisitSchema } from "./netted.js";

export const reviewTargetSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("aircraft"), key: z.string().regex(/^[0-9a-f]{6}$/) }),
  z.object({ kind: z.literal("encounter"), key: z.uuid().toLowerCase() }),
]);
export type ReviewTarget = z.infer<typeof reviewTargetSchema>;
export const reviewTargetKey = (target: ReviewTarget) => `${target.kind}:${target.key}`;
export const reviewStatusSchema = z.enum(["pending", "reviewed"]);
const tagSchema = z.string().trim().toLowerCase().min(1).max(32).regex(/^[^,\u0000-\u001f\u007f]+$/u);
export const reviewMetadataSchema = z.object({
  tags: z.array(tagSchema).max(10).transform((tags) => [...new Set(tags)]),
  note: z.string().trim().max(2000).refine((note) => !note.includes("\0")),
  status: reviewStatusSchema,
});
export type ReviewMetadata = z.input<typeof reviewMetadataSchema>;
export const reviewWriteSchema = z.intersection(reviewTargetSchema, z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("save") }),
  reviewMetadataSchema.extend({ operation: z.literal("edit") }),
]));
export const reviewFilterSchema = z.object({
  q: z.string().trim().max(100).refine((q) => !q.includes("\0")).optional(),
  tag: tagSchema.optional(),
  status: reviewStatusSchema.optional(),
  kind: z.enum(["aircraft", "encounter"]).optional(),
  page: z.coerce.number().int().min(0).max(10_000).default(0),
});
export type ReviewFilters = z.output<typeof reviewFilterSchema>;

export const reviewPageSchema = z.object({
  items: z.array(z.intersection(reviewTargetSchema, reviewMetadataSchema.extend({
    icao24: z.string().regex(/^[0-9a-f]{6}$/).nullable(),
    callsign: z.string().nullable(),
    registration: z.string().nullable(),
    visit: radiusVisitSchema.nullable(),
  }))),
  hasMore: z.boolean(),
});
export type ReviewItem = z.infer<typeof reviewPageSchema>["items"][number];
