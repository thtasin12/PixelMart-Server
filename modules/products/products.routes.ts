import { Router } from "express";
import { z } from "zod";
import { Types } from "mongoose";

import { MarketplaceRecord } from "../../models/marketplace-record.model.js";
import { Product } from "../../models/product.model.js";

import {
  requireAuth,
  allowRoles,
} from "../../middleware/auth.middleware.js";

import { AppError } from "../../shared/app-error.js";
import { getStoredObjectInfo } from "../../config/storage.js";

export const productsRouter = Router();

const slugify = (value: string) =>
  value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")

const categories = [
  "UI Kits",
  "Website Templates",
  "Source Code",
  "Graphics",
  "Illustrations",
  "E-books",
  "Presentation Templates",
  "Fonts",
  "Audio & Video",
]

const querySchema = z.object({
  q: z.string().trim().max(100).optional(),
  category: z.string().optional(),
  minPrice: z.coerce.number().min(0).optional(),
  maxPrice: z.coerce.number().min(0).optional(),
  minRating: z.coerce.number().min(0).max(5).optional(),
  fileType: z.string().optional(),

  sort: z
    .enum([
      "newest",
      "price_asc",
      "price_desc",
      "best_selling",
    ])
    .default("newest"),

  page: z.coerce.number().int().min(1).default(1),

  limit: z.coerce.number().int().min(1).max(48).default(12),
})

const productInput = z.object({
  name: z.string().trim().min(3).max(120),

  category: z.enum(categories),

  shortDescription: z
    .string()
    .trim()
    .min(10)
    .max(240),

  description: z
    .string()
    .trim()
    .min(30)
    .max(12000),

  thumbnailUrl: z.string().url(),

  previewImages: z
    .array(z.string().url())
    .max(8)
    .default([]),

  regularPrice: z.number().min(0).max(10000),

  discountPrice: z.number().min(0).optional(),

  tags: z
    .array(z.string().trim().min(1).max(30))
    .max(15),

  fileType: z.string().trim().min(1).max(20),

  fileSizeBytes: z
    .number()
    .int()
    .positive()
    .max(250 * 1024 * 1024),

  storageKey: z
    .string()
    .startsWith("private/products/"),
});

productsRouter.get("/categories", async (_req, res) => {
  const stored = await MarketplaceRecord.find({
    kind: "category",
    active: true,
  })
    .select("name slug")
    .sort({ name: 1 })
    .lean()

  res.json({
    success: true,
    data: stored.length
      ? stored
      : categories.map((name) => ({
          name,
          slug: slugify(name),
          active: true,
        })),
  })
})

productsRouter.get("/featured", async (_req, res) => {
  const products = await Product.find({
    status: "approved",
  })
    .sort({
      isFeatured: -1,
      createdAt: -1,
    })
    .limit(6)
    .select("-storageKey")
    .lean()

  res.json({
    success: true,
    data: products,
  })
})

productsRouter.get("/trending", async (_req, res) => {
  const products = await Product.find({
    status: "approved",
  })
    .sort({
      totalSales: -1,
      ratingAverage: -1,
    })
    .limit(8)
    .select("-storageKey")
    .lean()

  res.json({
    success: true,
    data: products,
  })
})

productsRouter.get("/", async (req, res) => {
  const filters = querySchema.parse(req.query)

  const filter: Record<string, unknown> = {
    status: "approved",
  }

  const requestedCategory = filters.category

  if (requestedCategory) {
    const normalizedCategory =
      requestedCategory.toLowerCase()

    const matchedCategory = categories.find(
      (name) =>
        slugify(name) === requestedCategory ||
        name.toLowerCase() === normalizedCategory
    )

    filter.category = matchedCategory ?? requestedCategory;
  }

  if (filters.fileType) {
    filter.fileType = filters.fileType.toLowerCase()
  }

  if (filters.minRating !== undefined) {
    filter.ratingAverage = {
      $gte: filters.minRating,
    }
  }

  if (
    filters.minPrice !== undefined ||
    filters.maxPrice !== undefined
  ) {
    const clauses: Record<string, unknown>[] = []

    if (filters.minPrice !== undefined) {
      clauses.push({
        $gte: [
          {
            $ifNull: [
              "$discountPrice",
              "$regularPrice",
            ],
          },
          filters.minPrice,
        ],
      })
    }

    if (filters.maxPrice !== undefined) {
      clauses.push({
        $lte: [
          {
            $ifNull: [
              "$discountPrice",
              "$regularPrice",
            ],
          },
          filters.maxPrice,
        ],
      })
    }

    filter.$expr =
      clauses.length === 1
        ? clauses[0]
        : { $and: clauses };
  }

  if (filters.q) {
    const safe = filters.q.replace(
      /[.*+?^${}()|[\]\\]/g,
      "\\$&"
    )

    filter.$or = [
      "name",
      "shortDescription",
      "description",
      "tags",
      "sellerName",
    ].map((field) => ({
      [field]: {
        $regex: safe,
        $options: "i",
      },
    }))
  }

  const skip = (filters.page - 1) * filters.limit

  const queryPromise = filters.sort === "price_asc" || filters.sort === "price_desc"
      ? Product.aggregate([
          {
            $match: filter as any,
          },
          {
            $addFields: {
              effectivePrice: {
                $ifNull: [
                  "$discountPrice",
                  "$regularPrice",
                ],
              },
            },
          },
          {
            $sort: {
              effectivePrice:
                filters.sort === "price_asc" ? 1 : -1,
              _id: 1,
            },
          },
          {
            $skip: skip,
          },
          {
            $limit: filters.limit,
          },
          {
            $project: {
              storageKey: 0,
            },
          },
        ])
      : Product.find(filter as any)
          .sort(
            filters.sort === "best_selling"
              ? {
                  totalSales: -1,
                  ratingAverage: -1,
                }
              : {
                  createdAt: -1,
                }
          )
          .skip(skip)
          .limit(filters.limit)
          .select("-storageKey")
          .lean()

  const [items, total] = await Promise.all([
    queryPromise,
    Product.countDocuments(filter as any),
  ])

  res.json({
    success: true,
    data: items,
    pagination: {
      total,
      page: filters.page,
      limit: filters.limit,
      totalPages: Math.ceil(
        total / filters.limit
      ),
    },
  })
})

productsRouter.get(
  "/seller/mine",
  requireAuth,
  allowRoles("seller"),
  async (req, res) => {
    const items = await Product.find({
      sellerId: req.authUser!.id,
    })
      .sort({
        createdAt: -1,
      })
      .select("-storageKey")
      .lean()

    res.json({
      success: true,
      data: items,
    })
  }
)

productsRouter.get("/by-ids", async (req, res) => {
  const ids = typeof req.query.ids === "string" ? req.query.ids
          .split(",")
          .filter(Boolean)
          .slice(0, 20)
      : []

  if (
    !ids.length ||
    ids.some((id) => !Types.ObjectId.isValid(id))
  ) {
    throw new AppError(
      400,
      "Provide a valid list of product ids."
    )
  }

  const products = await Product.find({
    _id: {
      $in: ids,
    },
    status: "approved",
  })
    .select("-storageKey")
    .lean()

  res.json({
    success: true,
    data: products,
  })
})

productsRouter.get("/:slug", async (req, res) => {
  const slug = req.params.slug

  if (typeof slug !== "string") {
    throw new AppError(400, "Invalid product slug.")
  }

  const product = await Product.findOne({
    slug,
    status: "approved",
  })
    .select("-storageKey")
    .lean()

  if (!product) {
    throw new AppError(404, "Product not found.")
  }

  res.json({
    success: true,
    data: product,
  })
})

productsRouter.post(
  "/",
  requireAuth,
  allowRoles("seller"),
  async (req, res) => {
    const input = productInput.parse(req.body)

    if (
      input.discountPrice !== undefined &&
      input.discountPrice > input.regularPrice
    ) {
      throw new AppError(
        400,
        "Discount price cannot exceed regular price."
      )
    }

    const expectedPrefix = `private/products/${req.authUser!.id}/`

    if (!input.storageKey.startsWith(expectedPrefix)) {
      throw new AppError(
        403,
        "This uploaded file does not belong to your seller account."
      )
    }

    const storedObject = await getStoredObjectInfo(
      input.storageKey
    )

    if (storedObject.size !== input.fileSizeBytes) {
      throw new AppError(
        400,
        "Uploaded file size does not match the submitted product file."
      )
    }

    const baseSlug = slugify(input.name) || "digital-product"

    const slug = `${baseSlug}-${Date.now().toString(36)}`

    const product = await Product.create({
      ...input,

      discountPrice: input.discountPrice ?? null,

      slug,

      sellerId: req.authUser!.id,

      sellerName: req.authUser!.name,

      status: "pending",
    })

    const safeProduct = product.toObject()

    Reflect.deleteProperty(
      safeProduct,
      "storageKey"
    )

    res.status(201).json({
      success: true,
      data: safeProduct,
    })
  }
)

productsRouter.patch(
  "/:id",
  requireAuth,
  allowRoles("seller"),
  async (req, res) => {
    const productId = req.params.id;

    if (
      typeof productId !== "string" ||
      !Types.ObjectId.isValid(productId)
    ) {
      throw new AppError(400, "Invalid product id.")
    }

    const patch = productInput
      .partial()
      .omit({
        storageKey: true,
      })
      .parse(req.body)

    const product = await Product.findOneAndUpdate(
      {
        _id: new Types.ObjectId(productId),
        sellerId: req.authUser!.id,
      },
      {
        $set: {
          ...patch,
          status: "pending",
          rejectionReason: "",
          lastUpdatedAt: new Date(),
        },
      },
      {
        new: true,
        runValidators: true,
      }
    ).select("-storageKey");

    if (!product) {
      throw new AppError(
        404,
        "Product not found or not owned by you."
      )
    }

    res.json({
      success: true,
      data: product,
    })
  }
)

productsRouter.delete(
  "/:id",
  requireAuth,
  allowRoles("seller"),
  async (req, res) => {
    const productId = req.params.id

    if (
      typeof productId !== "string" ||
      !Types.ObjectId.isValid(productId)
    ) {
      throw new AppError(400, "Invalid product id.")
    }

    const product = await Product.findOneAndUpdate(
      {
        _id: new Types.ObjectId(productId),
        sellerId: req.authUser!.id,
      },
      {
        $set: {
          status: "archived",
        },
      },
      {
        new: true,
      }
    ).select("_id status");

    if (!product) {
      throw new AppError(
        404,
        "Product not found or not owned by you."
      )
    }

    res.json({
      success: true,
      data: product,
    })
  }
)
