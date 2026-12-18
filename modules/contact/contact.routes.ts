import { Router } from "express";
import { z } from "zod";
import { MarketplaceRecord } from "../../models/marketplace-record.model.js";

export const contactRouter = Router()
const contactSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(160),
  subject: z.string().trim().min(3).max(120),
  message: z.string().trim().min(10).max(3000),
})

contactRouter.post("/", async (req, res) => {
  const body = contactSchema.parse(req.body)
  await MarketplaceRecord.create({
    kind: "auditEvent",
    metadata: {
      eventType: "contact_message",
      name: body.name,
      email: body.email.toLowerCase(),
      subject: body.subject,
      message: body.message,
      receivedAt: new Date(),
    },
  });
  res.status(201).json({ success: true, message: "Your message has been received. PixelMart support will review it." });
})
