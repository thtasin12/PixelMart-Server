import { Router } from "express";
import { z } from "zod";

import { authDb } from "../../config/mongo-client.js";
import { requireAuth } from "../../middleware/auth.middleware.js";
import { AppError } from "../../shared/app-error.js";
import { canonicalUserId, userIdentityFilter } from "../../shared/user-identity.js";

export const profileRouter = Router();

const usersCollection = authDb.collection<any>("user");

const PROFILE_PROJECTION = {
  _id: 1,
  id: 1,
  name: 1,
  email: 1,
  image: 1,
  phone: 1,
  bio: 1,
  storeName: 1,
  role: 1,
  accountStatus: 1,
  createdAt: 1,
  updatedAt: 1,
} as const;

const baseProfileSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Full name must be at least 2 characters.")
    .max(80, "Full name must be at most 80 characters.")
    .optional(),
  image: z
    .string()
    .trim()
    .refine((value) => {
      if (value === "") return true;
      try {
        const parsed = new URL(value);
        return parsed.protocol === "https:" || parsed.protocol === "http:";
      } catch {
        return false;
      }
    }, "Avatar must be a valid http:// or https:// URL.")
    .optional(),
  phone: z
    .string()
    .trim()
    .max(30, "Phone number must be at most 30 characters.")
    .optional(),
  bio: z
    .string()
    .trim()
    .max(500, "Bio must be at most 500 characters.")
    .optional(),
});

const profileSchema = baseProfileSchema.strict();

const sellerProfileSchema = baseProfileSchema
  .extend({
    storeName: z
      .string()
      .trim()
      .min(2, "Store name must be at least 2 characters.")
      .max(80, "Store name must be at most 80 characters.")
      .optional(),
  })
  .strict();

function publicProfile(user: any) {
  const role = user.role ?? "buyer";

  return {
    id: canonicalUserId(user),
    name: typeof user.name === "string" ? user.name : "",
    email: typeof user.email === "string" ? user.email : "",
    image: typeof user.image === "string" ? user.image : "",
    phone: typeof user.phone === "string" ? user.phone : "",
    bio: typeof user.bio === "string" ? user.bio : "",
    role,
    accountStatus:
      typeof user.accountStatus === "string" && user.accountStatus
        ? user.accountStatus
        : "active",
    createdAt: user.createdAt ?? null,
    updatedAt: user.updatedAt ?? null,
    ...(role === "seller"
      ? { storeName: typeof user.storeName === "string" ? user.storeName : "" }
      : {}),
  };
}

// GET /api/v1/profile/me
profileRouter.get("/me", requireAuth, async (req, res) => {
  const user = await usersCollection.findOne(
    userIdentityFilter(req.authUser!.id),
    { projection: PROFILE_PROJECTION }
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
  const existingUser = await usersCollection.findOne(
    userIdentityFilter(req.authUser!.id),
    { projection: PROFILE_PROJECTION }
  );

  if (!existingUser) {
    throw new AppError(404, "User profile not found.");
  }

  const isSeller =
    req.authUser!.role === "seller" && existingUser.role === "seller";
  const patch = (isSeller ? sellerProfileSchema : profileSchema).parse(req.body);

  if (!Object.keys(patch).length) {
    throw new AppError(400, "No profile fields provided.");
  }

  const safeSet: Record<string, unknown> = {
    updatedAt: new Date(),
  };

  if (patch.name !== undefined) safeSet.name = patch.name;
  if (patch.image !== undefined) safeSet.image = patch.image;
  if (patch.phone !== undefined) safeSet.phone = patch.phone;
  if (patch.bio !== undefined) safeSet.bio = patch.bio;
  if ("storeName" in patch && patch.storeName !== undefined) {
    safeSet.storeName = patch.storeName;
  }

  const result = await usersCollection.updateOne(
    { _id: existingUser._id },
    { $set: safeSet }
  );

  if (!result.matchedCount) {
    throw new AppError(404, "User profile not found.");
  }

  const user = await usersCollection.findOne(
    { _id: existingUser._id },
    { projection: PROFILE_PROJECTION }
  );

  if (!user) {
    throw new AppError(404, "User profile not found.");
  }

  res.json({
    success: true,
    message: "Profile updated successfully.",
    data: publicProfile(user),
  });
});
