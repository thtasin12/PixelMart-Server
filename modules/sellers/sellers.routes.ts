import { Router } from "express";
import { z } from "zod";
import { MarketplaceRecord } from "../../models/marketplace-record.model.js";

import { Product } from "../../models/product.model.js";
import { authDb } from "../../config/mongo-client.js";

import { requireAuth, allowRoles } from "../../middleware/auth.middleware.js";
import { AppError } from "../../shared/app-error.js";
import { canonicalUserId, userIdentityFilter } from "../../shared/user-identity.js";

const HTML_PAGE_EXT_REGEX = /\.(html?|php|aspx?|jsp)$/i

function sanitizePublicImageUrl(value: unknown): string {
    if (typeof value !== "string") return ""
    const trimmed = value.trim()
    if (!trimmed) return ""
    try {
        const parsed = new URL(trimmed)
        if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return ""
        if (HTML_PAGE_EXT_REGEX.test(parsed.pathname)) return ""
        return parsed.toString()
    } catch {
        return ""
    }
}

export const sellersRouter = Router()

const usersCollection = authDb.collection<any>("user")

const applicationSchema = z.object({
    storeName: z.string().trim().min(2).max(80),
    storeDescription: z.string().trim().min(30).max(1200),
    portfolioUrl: z.string().url().optional().or(z.literal("")),
    socialUrl: z.string().url().optional().or(z.literal(""))
})

sellersRouter.post("/applications", requireAuth, allowRoles("buyer"), async (req, res) => {
    const data = applicationSchema.parse(req.body)

    const existing = await MarketplaceRecord.findOne({
        kind: "sellerApplication",
        userId: req.authUser!.id
    }).sort({
        createdAt: -1
    }).lean()

    if (existing?.status === "pending" || existing?.status === "approved") throw new AppError(409, "You already have an active seller application.")

    const application = await MarketplaceRecord.create({
        kind: "sellerApplication",
        userId: req.authUser!.id,
        status: "pending", ...data
    })

    res.status(201).json({
        success: true,
        data: application
    })
})

sellersRouter.get("/applications/me", requireAuth, async (req, res) => {
    const application = await MarketplaceRecord.findOne({
        kind: "sellerApplication",
        userId: req.authUser!.id
    }).sort({
        createdAt: -1
    }).lean()

    res.json({ success: true, data: application })
})

sellersRouter.get("/creators/featured", async (_req, res) => {
    const creators = await usersCollection.find(
        {
            role: "seller",
            accountStatus: { $ne: "blocked" }
        },
        {
            projection: {
                name: 1,
                image: 1,
                storeName: 1,
                createdAt: 1
            }
        },
    ).limit(30).toArray()

    const productCounts = await Product.aggregate([
        {
            $match: {
                status: "approved",
                sellerId: {
                    $in: creators.map((creator) => String(creator._id))
                }
            }
        },
        { 
            $group: { 
                _id: "$sellerId", 
                publishedProductCount: { 
                    $sum: 1 
                }, 
                totalSales: { 
                    $sum: "$totalSales" 
                } 
            } 
        },
        { 
            $sort: { 
                totalSales: -1, 
                publishedProductCount: -1 
            } 
        },
    ])

    const countBySeller = new Map(productCounts.map((entry) => [entry._id, entry]))

    const data = creators.map((creator) => ({
        id: String(creator._id),
        name: String(creator.name ?? "Independent creator"),
        storeName: String(creator.storeName ?? creator.name ?? "Creator store"),
        image: sanitizePublicImageUrl(creator.image),
        publishedProductCount: countBySeller.get(String(creator._id))?.publishedProductCount ?? 0,
        totalSales: countBySeller.get(String(creator._id))?.totalSales ?? 0,
    })).filter((creator) => creator.publishedProductCount > 0)
        .sort((a, b) => b.totalSales - a.totalSales || b.publishedProductCount - a.publishedProductCount)
        .slice(0, 6)
    res.json({ 
        success: true, data 
    })
})

sellersRouter.get("/creators/:sellerId", async (req, res) => {
    const sellerId = req.params.sellerId
    if (typeof sellerId !== "string" || sellerId.length < 8 || sellerId.length > 128) throw new AppError(400, "Invalid creator id.")

    const seller = await usersCollection.findOne(
        {
            ...userIdentityFilter(sellerId),
            role: "seller",
            accountStatus: {
                $ne: "blocked"
            }
        },
        {
            projection: {
                _id: 1,
                id: 1,
                name: 1,
                image: 1,
                storeName: 1,
                bio: 1,
                createdAt: 1
            }
        },
    )

    if (!seller) throw new AppError(404, "Creator profile not found.")

    const resolvedSellerId = canonicalUserId(seller)
    const sellerIdCandidates = [...new Set([sellerId, String(seller._id), resolvedSellerId].filter(Boolean))]

    const products = await Product.find({
        sellerId: { $in: sellerIdCandidates },
        status: "approved"
    }).sort({
        createdAt: -1
    }).select("-storageKey").limit(48).lean()

    res.json({
        success: true,
        data: {
            id: resolvedSellerId,
            name: seller.name,
            image: sanitizePublicImageUrl(seller.image),
            storeName: seller.storeName ?? seller.name,
            bio: seller.bio ?? "",
            createdAt: seller.createdAt,
            productCount: products.length,
            products
        }
    })
})