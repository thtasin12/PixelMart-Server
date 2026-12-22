import { Router } from "express";
import { z } from "zod";

import { authDb } from "../../config/mongo-client.js";
import { requireAuth } from "../../middleware/auth.middleware.js";
import { AppError } from "../../shared/app-error.js";
import { canonicalUserId, userIdentityFilter } from "../../shared/user-identity.js";

export const profileRouter = Router();

const usersCollection = authDb.collection<any>("user");

const profileSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  image: z.string().trim().url().or(z.literal("")).optional(),
  phone: z.string().trim().max(30).optional(),
  bio: z.string().trim().max(500).optional(),
}).strict();

function publicProfile(user: any) {
  return {
    id: canonicalUserId(user),
    name: user.name ?? "",
    email: user.email ?? "",
    image: user.image ?? "",
    phone: user.phone ?? "",
    bio: user.bio ?? "",
    role: user.role ?? "buyer",
    accountStatus: user.accountStatus ?? "active",
    createdAt: user.createdAt ?? null,
  };
}

// GET /api/v1/profile/me
profileRouter.get("/me", requireAuth, async (req, res) => {
  const user = await usersCollection.findOne(
    userIdentityFilter(req.authUser!.id)
  );

  if (!user) {
    throw new AppError(404, "User profile not found.");
  }

  res.json({
    success: true,
    data: publicProfile(user),
  });
});

// PATCH /api/v1/profile/me
profileRouter.patch("/me", requireAuth, async (req, res) => {
  const patch = profileSchema.parse(req.body);

  if (!Object.keys(patch).length) {
    throw new AppError(400, "No profile fields provided.");
  }

  const result = await usersCollection.updateOne(
    userIdentityFilter(req.authUser!.id),
    {
      $set: {
        ...patch,
        updatedAt: new Date(),
      },
    }
  );

  if (!result.matchedCount) {
    throw new AppError(404, "User profile not found.");
  }

  const user = await usersCollection.findOne(
    userIdentityFilter(req.authUser!.id)
  );

  if (!user) {
    throw new AppError(404, "User profile not found.");
  }

  res.json({
    success: true,
    data: publicProfile(user),
  });
});
