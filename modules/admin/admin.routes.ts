
import { Router } from "express";
import { ObjectId } from "mongodb";
import { z } from "zod";

import {
  authDb,
  mongoClient,
} from "../../config/mongo-client.js";

import {
  requireAuth,
  allowRoles,
} from "../../middleware/auth.middleware.js";

import { Product } from "../../models/product.model.js";
import { MarketplaceRecord } from "../../models/marketplace-record.model.js";
import { AppError } from "../../shared/app-error.js";
import {
  canonicalUserId,
  isHexObjectId,
  sessionUserIdFilter,
  userIdentityFilter,
} from "../../shared/user-identity.js";

export const adminRouter = Router();

const usersCollection = authDb.collection<any>("user");
const sessionsCollection = authDb.collection<any>("session");
const recordsCollection = authDb.collection<any>("marketplacerecords");

// ========================================
// 1. Safe User Update Helper
// ========================================

async function updateUserSafely(
  userId: string,
  actorId: string,
  patch: {
    role?: "admin" | "seller" | "buyer";
    accountStatus?: "active" | "blocked";
  },
): Promise<{ id: string }> {
  const session = mongoClient.startSession();
  let updatedCanonicalId = "";

  try {
    await session.withTransaction(async () => {
      // Shared guard document serializes admin mutations.
      await recordsCollection.updateOne(
        {
          _id: new ObjectId("000000000000000000000001"),
        },
        {
          $inc: { version: 1 },
          $setOnInsert: {
            kind: "auditEvent",
            name: "__admin_mutation_guard__",
          },
        },
        {
          upsert: true,
          session,
        },
      );

      const target = await usersCollection.findOne(
        userIdentityFilter(userId),
        { session },
      );

      if (!target) {
        throw new AppError(404, "User not found.");
      }

      updatedCanonicalId = canonicalUserId(target);

      if (updatedCanonicalId === actorId) {
        if (patch.role !== undefined && patch.role !== "admin") {
          throw new AppError(
            400,
            "You cannot demote your own active admin account.",
          );
        }

        if (patch.accountStatus === "blocked") {
          throw new AppError(
            400,
            "You cannot block your own admin account.",
          );
        }
      }

      const removesActiveAdmin =
        target.role === "admin" &&
        (
          (patch.role !== undefined && patch.role !== "admin") ||
          patch.accountStatus === "blocked"
        );

      if (removesActiveAdmin) {
        const activeAdmins = await usersCollection.countDocuments(
          {
            role: "admin",
            accountStatus: { $ne: "blocked" },
          },
          { session },
        );

        if (activeAdmins <= 1) {
          throw new AppError(
            409,
            "The only active admin cannot be demoted or blocked.",
          );
        }
      }

      const updateResult = await usersCollection.updateOne(
        { _id: target._id },
        {
          $set: {
            ...patch,
            updatedAt: new Date(),
          },
        },
        { session },
      );

      if (updateResult.matchedCount !== 1) {
        throw new AppError(404, "User could not be updated.");
      }

      if (
        patch.accountStatus === "blocked" ||
        (patch.role !== undefined && patch.role !== target.role)
      ) {
        await sessionsCollection.deleteMany(
          sessionUserIdFilter(target._id),
          { session },
        );
      }
    });
  } finally {
    await session.endSession();
  }

  return { id: updatedCanonicalId };
}

// ========================================
// 3. Admin Authentication
// ========================================

adminRouter.use(
  requireAuth,
  allowRoles("admin"),
);

// ========================================
// 4. Admin Overview
// ========================================

adminRouter.get("/overview", async (_req, res) => {
  const [
    users,
    sellers,
    buyers,
    products,
    pendingProducts,
    pendingSellerApplications,
    orders,
    revenue,
    monthly,
    registrations,
    categories,
  ] = await Promise.all([
    usersCollection.countDocuments({}),

    usersCollection.countDocuments({
      role: "seller",
    }),

    usersCollection.countDocuments({
      role: "buyer",
    }),

    Product.countDocuments({}),

    Product.countDocuments({
      status: "pending",
    }),

    MarketplaceRecord.countDocuments({
      kind: "sellerApplication",
      status: "pending",
    }),

    MarketplaceRecord.countDocuments({
      kind: "order",
    }),

    MarketplaceRecord.aggregate([
      {
        $match: {
          kind: "order",
          status: "paid",
        },
      },
      {
        $group: {
          _id: null,
          total: { $sum: "$subtotal" },
        },
      },
    ]),

    MarketplaceRecord.aggregate([
      {
        $match: {
          kind: "order",
          status: "paid",
          paidAt: {
            $gte: new Date(
              Date.now() - 180 * 86400000,
            ),
          },
        },
      },
      {
        $group: {
          _id: {
            $dateToString: {
              format: "%Y-%m",
              date: "$paidAt",
            },
          },
          revenue: { $sum: "$subtotal" },
          orders: { $sum: 1 },
        },
      },
      {
        $sort: { _id: 1 },
      },
    ]),

    usersCollection.aggregate([
      {
        $match: {
          createdAt: {
            $gte: new Date(
              Date.now() - 180 * 86400000,
            ),
          },
        },
      },
      {
        $group: {
          _id: {
            $dateToString: {
              format: "%Y-%m",
              date: "$createdAt",
            },
          },
          registrations: { $sum: 1 },
        },
      },
      {
        $sort: { _id: 1 },
      },
    ]).toArray(),

    Product.aggregate([
      {
        $match: {
          status: "approved",
        },
      },
      {
        $group: {
          _id: "$category",
          products: { $sum: 1 },
        },
      },
      {
        $sort: { products: -1 },
      },
    ]),
  ]);

  res.json({
    success: true,
    data: {
      users,
      sellers,
      buyers,
      products,
      pendingProducts,
      pendingSellerApplications,
      orders,
      grossRevenue: revenue[0]?.total ?? 0,
      monthly,
      registrations,
      categories,
    },
  });
});

// ========================================
// 5. Product Management
// ========================================

adminRouter.get("/products", async (req, res) => {
  const status =
    typeof req.query.status === "string"
      ? req.query.status
      : undefined;

  const filter = status ? { status } : {};

  const items = await Product.find(filter as any)
    .sort({ createdAt: -1 })
    .select("-storageKey")
    .limit(100)
    .lean();

  res.json({
    success: true,
    data: items,
  });
});

// ========================================
// 6. Product Moderation
// ========================================

adminRouter.patch(
  "/products/:id/moderate",
  async (req, res) => {
    const productId = req.params.id;

    if (typeof productId !== "string") {
      throw new AppError(400, "Invalid product id.");
    }

    const body = z.object({
      action: z.enum([
        "approve",
        "reject",
        "archive",
      ]),
      reason: z.string().trim().max(500).optional(),
    }).parse(req.body);

    if (body.action === "reject" && !body.reason) {
      throw new AppError(
        400,
        "A rejection reason is required.",
      );
    }

    const status =
      body.action === "approve"
        ? "approved"
        : body.action === "reject"
          ? "rejected"
          : "archived";

    const product = await Product.findByIdAndUpdate(
      productId,
      {
        $set: {
          status,
          rejectionReason: body.reason ?? "",
        },
      },
      { new: true },
    ).select("-storageKey");

    if (!product) {
      throw new AppError(404, "Product not found.");
    }

    res.json({
      success: true,
      data: product,
    });
  },
);

// ========================================
// 7. Delete Product
// ========================================

adminRouter.delete(
  "/products/:id",
  async (req, res) => {
    const productId = req.params.id;

    if (typeof productId !== "string") {
      throw new AppError(400, "Invalid product id.");
    }

    const product = await Product.findById(productId)
      .select("_id totalSales")
      .lean();

    if (!product) {
      throw new AppError(404, "Product not found.");
    }

    if ((product.totalSales ?? 0) > 0) {
      throw new AppError(
        409,
        "A product with completed sales cannot be permanently deleted. Archive it instead to preserve purchase history.",
      );
    }

    await Product.deleteOne({
      _id: product._id,
    });

    res.json({
      success: true,
      data: {
        deleted: true,
      },
    });
  },
);

// ========================================
// 8. Seller Applications
// ========================================

adminRouter.get(
  "/seller-applications",
  async (_req, res) => {
    const applications = await MarketplaceRecord.find({
      kind: "sellerApplication",
    })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();

    res.json({
      success: true,
      data: applications,
    });
  },
);

// ========================================
// 9. Approve / Reject Seller Application
// ========================================

adminRouter.patch(
  "/seller-applications/:id",
  async (req, res) => {
    const applicationId = req.params.id;

    if (typeof applicationId !== "string" || !isHexObjectId(applicationId)) {
      throw new AppError(400, "Invalid application id.");
    }

    const body = z.object({
      action: z.enum(["approve", "reject"]),
      reason: z.string().trim().max(500).optional(),
    }).parse(req.body);

    if (body.action === "reject" && !body.reason) {
      throw new AppError(400, "A rejection reason is required.");
    }

    const applicationObjectId = new ObjectId(applicationId);
    const session = mongoClient.startSession();
    let responsePayload: {
      application: Record<string, unknown>;
      message: string;
    } | null = null;

    try {
      await session.withTransaction(async () => {
        const application = await recordsCollection.findOne(
          {
            _id: applicationObjectId,
            kind: "sellerApplication",
          },
          { session },
        );

        if (!application) {
          throw new AppError(404, "Seller application not found.");
        }

        // ====================================
        // Approve Seller (atomic)
        // ====================================

        if (body.action === "approve") {
          if (application.status === "rejected") {
            throw new AppError(
              409,
              "This application was rejected. The user must submit a new application.",
            );
          }

          const applicantId =
            typeof application.userId === "string"
              ? application.userId.trim()
              : application.userId !== undefined && application.userId !== null
                ? String(application.userId).trim()
                : "";

          if (!applicantId) {
            throw new AppError(
              400,
              "Seller application has no associated user.",
            );
          }

          const applicant = await usersCollection.findOne(
            userIdentityFilter(applicantId),
            {
              session,
              projection: {
                _id: 1,
                id: 1,
                role: 1,
                accountStatus: 1,
                storeName: 1,
              },
            },
          );

          if (!applicant) {
            throw new AppError(
              404,
              "Applicant account not found. Seller role was not activated.",
            );
          }

          if (applicant.role === "admin") {
            throw new AppError(
              409,
              "Admin accounts cannot be changed by seller application approval.",
            );
          }

          if (applicant.accountStatus === "blocked") {
            throw new AppError(
              409,
              "Blocked accounts cannot be approved as sellers.",
            );
          }

          // Handle already-approved applications safely and idempotently.
          if (application.status === "approved") {
            if (applicant.role === "seller") {
              responsePayload = {
                application,
                message: "Seller application is already approved.",
              };
              return;
            }

            throw new AppError(
              409,
              "This application is already marked approved, but the account does not have the seller role. Update the user explicitly in User Management.",
            );
          }

          if (application.status !== "pending") {
            throw new AppError(
              409,
              "Only pending applications can be approved.",
            );
          }

          if (applicant.role !== "buyer" && applicant.role !== "seller") {
            throw new AppError(
              409,
              "Applicant account has an unsupported role and cannot be promoted.",
            );
          }

          const now = new Date();
          const userUpdate = await usersCollection.updateOne(
            {
              _id: applicant._id,
              role: { $ne: "admin" },
            },
            {
              $set: {
                role: "seller",
                accountStatus: "active",
                storeName: application.storeName,
                updatedAt: now,
              },
            },
            { session },
          );

          if (userUpdate.matchedCount !== 1) {
            throw new AppError(
              409,
              "Applicant account could not be promoted to seller.",
            );
          }

          const appUpdate = await recordsCollection.updateOne(
            {
              _id: application._id,
              kind: "sellerApplication",
              status: "pending",
            },
            {
              $set: {
                status: "approved",
                rejectionReason: "",
                updatedAt: now,
              },
            },
            { session },
          );

          if (appUpdate.matchedCount !== 1) {
            throw new AppError(
              409,
              "Seller application status changed while approving. Please refresh and try again.",
            );
          }

          // Invalidate old buyer sessions so the user reloads with the seller role.
          if (applicant.role === "buyer") {
            await sessionsCollection.deleteMany(
              sessionUserIdFilter(applicant._id),
              { session },
            );
          }

          responsePayload = {
            application: {
              ...application,
              status: "approved",
              rejectionReason: "",
              updatedAt: now,
            },
            message:
              "Seller application approved. The user must log in again to access the Seller Dashboard.",
          };

          return;
        }

        // ====================================
        // Reject Seller (atomic)
        // ====================================

        if (application.status !== "pending") {
          throw new AppError(
            409,
            "Only pending applications can be rejected.",
          );
        }

        const now = new Date();
        const rejectUpdate = await recordsCollection.updateOne(
          {
            _id: application._id,
            kind: "sellerApplication",
            status: "pending",
          },
          {
            $set: {
              status: "rejected",
              rejectionReason: body.reason ?? "",
              updatedAt: now,
            },
          },
          { session },
        );

        if (rejectUpdate.matchedCount !== 1) {
          throw new AppError(
            409,
            "Seller application status changed while rejecting. Please refresh and try again.",
          );
        }

        responsePayload = {
          application: {
            ...application,
            status: "rejected",
            rejectionReason: body.reason ?? "",
            updatedAt: now,
          },
          message: "Seller application rejected.",
        };
      });
    } finally {
      await session.endSession();
    }

    if (!responsePayload) {
      throw new AppError(500, "Seller application action did not complete.");
    }

    res.json({
      success: true,
      data: responsePayload,
    });
  },
);

// ========================================
// 10. User Management
// ========================================

adminRouter.get("/users", async (req, res) => {
  const page = Math.max(
    1,
    Number(req.query.page) || 1,
  );

  const limit = Math.min(
    50,
    Math.max(1, Number(req.query.limit) || 20),
  );

  const [
    items,
    total,
  ] = await Promise.all([
    usersCollection.find(
      {},
      {
        projection: {
          name: 1,
          email: 1,
          role: 1,
          accountStatus: 1,
          createdAt: 1,
          image: 1,
        },
      },
    )
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .toArray(),

    usersCollection.countDocuments({}),
  ]);

  res.json({
    success: true,
    data: items,
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    },
  });
});

// ========================================
// 11. Change User Role
// ========================================

adminRouter.patch(
  "/users/:id/role",
  async (req, res) => {
    const targetUserId = req.params.id;

    if (typeof targetUserId !== "string") {
      throw new AppError(400, "Invalid user id.");
    }

    const { role } = z.object({
      role: z.enum(["admin", "seller", "buyer"]),
    }).parse(req.body);

    if (
      targetUserId === req.authUser!.id &&
      role !== "admin"
    ) {
      throw new AppError(
        400,
        "You cannot demote your own active admin account.",
      );
    }

    const updated = await updateUserSafely(targetUserId, req.authUser!.id, {
      role,
    });

    res.json({
      success: true,
      data: {
        id: updated.id,
        role,
      },
    });
  },
);

// ========================================
// 12. Block / Activate User
// ========================================

adminRouter.patch(
  "/users/:id/status",
  async (req, res) => {
    const targetUserId = req.params.id;

    if (typeof targetUserId !== "string") {
      throw new AppError(400, "Invalid user id.");
    }

    const { accountStatus } = z.object({
      accountStatus: z.enum(["active", "blocked"]),
    }).parse(req.body);

    if (targetUserId === req.authUser!.id) {
      throw new AppError(
        400,
        "You cannot block your own admin account.",
      );
    }

    const updated = await updateUserSafely(targetUserId, req.authUser!.id, {
      accountStatus,
    });

    res.json({
      success: true,
      data: {
        id: updated.id,
        accountStatus,
      },
    });
  },
);

// ========================================
// 13. Order Management
// ========================================

adminRouter.get("/orders", async (req, res) => {
  const q =
    typeof req.query.q === "string"
      ? req.query.q.trim().slice(0, 100)
      : "";

  const status =
    typeof req.query.status === "string"
      ? req.query.status
      : "";

  const filter: Record<string, unknown> = {
    kind: "order",
  };

  if (
    [
      "pending",
      "paid",
      "failed",
      "cancelled",
    ].includes(status)
  ) {
    filter.status = status;
  }

  if (q) {
    const escaped = q.replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&",
    );

    const buyers = await usersCollection.find(
      {
        email: {
          $regex: escaped,
          $options: "i",
        },
      },
      {
        projection: {
          _id: 1,
        },
      },
    )
      .limit(100)
      .toArray();

    filter.$or = [
      {
        orderId: {
          $regex: escaped,
          $options: "i",
        },
      },
      {
        buyerId: {
          $in: buyers.map((buyer: any) =>
            String(buyer._id),
          ),
        },
      },
    ];
  }

  const orders = await MarketplaceRecord.find(
    filter as any,
  )
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();

  res.json({
    success: true,
    data: orders.map((order) => ({
      ...order,
      buyer: {
        id: order.buyerId,
        name: order.buyerName ?? "",
        email: order.buyerEmail ?? "",
      },
    })),
  });
});

// ========================================
// 14. Payment Management
// ========================================

adminRouter.get("/payments", async (req, res) => {
  const q =
    typeof req.query.q === "string"
      ? req.query.q.trim().slice(0, 100)
      : "";

  const status =
    typeof req.query.status === "string"
      ? req.query.status
      : "";

  const filter: Record<string, unknown> = {
    kind: "order",
  };

  if (status === "manual_review") {
    filter.paymentReviewStatus = "manual_review";
  } else if (
    [
      "pending",
      "paid",
      "failed",
      "cancelled",
    ].includes(status)
  ) {
    filter.status = status;
  }

  if (q) {
    const escaped = q.replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&",
    );

    filter.$or = [
      {
        stripeSessionId: {
          $regex: escaped,
          $options: "i",
        },
      },
      {
        stripePaymentIntentId: {
          $regex: escaped,
          $options: "i",
        },
      },
      {
        orderId: {
          $regex: escaped,
          $options: "i",
        },
      },
    ];
  }

  const payments = await MarketplaceRecord.find(
    filter as any,
  )
    .select(
      "orderId buyerId buyerName buyerEmail status subtotal currency paymentProvider +stripeSessionId +stripePaymentIntentId paymentReviewStatus paidAt createdAt +paymentValidation",
    )
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();

  const safePayments = payments.map((payment) => {
    const validation =
      payment.paymentValidation &&
        typeof payment.paymentValidation === "object"
        ? payment.paymentValidation as Record<string, unknown>
        : {};

    const {
      paymentValidation: _privateValidation,
      ...safePayment
    } = payment;

    return {
      ...safePayment,

      buyer: {
        id: payment.buyerId,
        name: payment.buyerName ?? "",
        email: payment.buyerEmail ?? "",
      },

      validationDetails: {
        status:
          typeof validation.status === "string"
            ? validation.status
            : "Not validated",

        currency:
          typeof validation.currency === "string"
            ? validation.currency
            : payment.currency,

        validatedOn:
          validation.validatedOn ?? null,

        riskLevel:
          validation.riskLevel ?? null,
      },
    };
  });

  res.json({
    success: true,
    data: safePayments,
  });
});

// ========================================
// 15. Review Management
// ========================================

adminRouter.get("/reviews", async (_req, res) => {
  const reviews = await MarketplaceRecord.find({
    kind: "review",
  })
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();

  res.json({
    success: true,
    data: reviews,
  });
});

// ========================================
// 16. Delete Review
// ========================================

adminRouter.delete(
  "/reviews/:id",
  async (req, res) => {
    const { reason } = z.object({
      reason: z.string().trim().min(5).max(500),
    }).parse(req.body);

    const reviewId = req.params.id;

    if (
      typeof reviewId !== "string" ||
      !ObjectId.isValid(reviewId)
    ) {
      throw new AppError(400, "Invalid review id.");
    }

    const review = await MarketplaceRecord.findOne({
      _id: reviewId,
      kind: "review",
    }).lean();

    if (!review) {
      throw new AppError(404, "Review not found.");
    }

    await MarketplaceRecord.deleteOne({
      _id: review._id,
      kind: "review",
    });

    if (review.productId) {
      const rating = await MarketplaceRecord.aggregate([
        {
          $match: {
            kind: "review",
            productId: review.productId,
          },
        },
        {
          $group: {
            _id: null,
            average: { $avg: "$rating" },
            count: { $sum: 1 },
          },
        },
      ]);

      await Product.updateOne(
        {
          _id: review.productId,
        },
        {
          $set: {
            ratingAverage: Number(
              (rating[0]?.average ?? 0).toFixed(2),
            ),
            ratingCount: rating[0]?.count ?? 0,
          },
        },
      );
    }

    await MarketplaceRecord.create({
      kind: "auditEvent",
      userId: req.authUser!.id,
      metadata: {
        action: "review_removed",
        reviewId: String(review._id),
        reason,
      },
    });

    res.json({
      success: true,
      data: {
        deleted: true,
      },
    });
  },
);
