import { z } from "zod";

export const SessionViewsSchema = z.object({
  trackingStartedAt: z.number(),
  views: z.record(z.string(), z.number()),
});

export const SessionViewSchema = z.object({
  sessionId: z.string(),
  viewedAt: z.number(),
});

export const SessionViewParamsSchema = z.object({
  sessionId: z.string().min(1).max(200),
});

export type SessionViews = z.infer<typeof SessionViewsSchema>;
export type SessionView = z.infer<typeof SessionViewSchema>;
