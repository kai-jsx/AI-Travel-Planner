import { z } from "zod";

export const TripRequestSchema = z
  .object({
    destination: z.string().min(2),
    days: z.number().int().min(1).max(14),
    budget: z.enum(["budget", "mid", "luxury"]),
    interests: z.array(z.string().min(1).max(60)).max(12).default([]),
    pace: z.enum(["relaxed", "balanced", "packed"]),
    remarks: z.string().max(600).default(""),
  })
  .refine((t) => t.interests.length > 0 || t.remarks.trim().length > 0, {
    message: "Add at least one interest or a remark.",
  });

export const ActivitySchema = z.object({
  time: z.string().describe("Start time in 24h format, e.g. '09:30'"),
  placeName: z.string().describe("Must match a name from the provided shortlist exactly"),
  durationMinutes: z.number().int(),
  description: z.string(),
  estimatedCost: z.string(),
});

export const ItinerarySchema = z.object({
  destination: z.string(),
  days: z.array(
    z.object({
      dayNumber: z.number().int(),
      theme: z.string(),
      activities: z.array(ActivitySchema),
    }),
  ),
});

export type TripRequest = z.infer<typeof TripRequestSchema>;
export type Itinerary = z.infer<typeof ItinerarySchema>;