import { Router } from "express";
import { z } from "zod";
import { Types } from "mongoose";
import { requireAuth, allowRoles } from "../../middleware/auth.middleware.js";
import { Product } from "../../models/product.model.js";
import { MarketplaceRecord } from "../../models/marketplace-record.model.js";
import { AppError } from "../../shared/app-error.js";

export const reviewsRouter = Router()

async function refreshProductRating(productId: unknown): Promise<void> {
    if (!productId) return

    const result = await MarketplaceRecord.aggregate([
        {
            $match: {
                kind: "review",
                productId
            }
        },
        {
            $group: {
                _id: null,
                average: {
                    $avg: "$rating"
                },
                count: { $sum: 1 }
            }
        },
    ])

    await Product.updateOne({ _id: productId }, {
        $set: {
            ratingAverage: Number((result[0]?.average ?? 0).toFixed(2)), ratingCount: result[0]?.count ?? 0
        }
    })
}
const reviewSchema = z.object({
    productId: z.string().refine(Types.ObjectId.isValid),
    rating: z.number().int().min(1).max(5),
    comment: z.string().trim().min(5).max(2000)
})
reviewsRouter.get("/mine", requireAuth, allowRoles("buyer"), async (req, res) => {
    const reviews = await MarketplaceRecord.find({ kind: "review", buyerId: req.authUser!.id }).sort({ createdAt: -1 }).lean();
    res.json({ success: true, data: reviews });
})

reviewsRouter.get("/seller", requireAuth, allowRoles("seller"), async (req, res) => {
    const reviews = await MarketplaceRecord.find({
        kind: "review",
        sellerId: req.authUser!.id
    }).sort({ createdAt: -1 }).lean()
    res.json({
        success: true,
        data: reviews
    })
})

reviewsRouter.get("/featured", async (_req, res) => {
    const reviews = await MarketplaceRecord.find({ kind: "review" }).sort({ createdAt: -1 }).limit(4).lean()

    res.json({
        success: true,
        data: reviews
    })
})

reviewsRouter.get("/product/:productId", async (req, res) => {
    const reviews = await MarketplaceRecord.find({ kind: "review", productId: req.params.productId }).sort({ createdAt: -1 }).limit(50).lean()
    res.json({
        success: true,
        data: reviews
    })
})
reviewsRouter.post("/", requireAuth, allowRoles("buyer"), async (req, res) => {
    const data = reviewSchema.parse(req.body)

    const product = await Product.findOne({ 
        _id: data.productId, 
        status: "approved" 
    }).lean()

    if (!product) throw new AppError(404, "Approved product not found.")

    if (product.sellerId === req.authUser!.id) throw new AppError(403, "Sellers cannot review their own products.")

    const purchased = await MarketplaceRecord.exists({ 
        kind: "order", 
        buyerId: req.authUser!.id, 
        status: "paid", 
        "items.productId": new Types.ObjectId(data.productId) 
    })

    if (!purchased) throw new AppError(403, "Only verified purchasers can review this product.")

    const existing = await MarketplaceRecord.findOne({ 
        kind: "review", 
        buyerId: req.authUser!.id, 
        productId: new Types.ObjectId(data.productId) 
    })

    if (existing) throw new AppError(409, "You have already reviewed this product. Update your existing review.")

    const review = await MarketplaceRecord.create({ 
        kind: "review", 
        buyerId: req.authUser!.id, 
        userId: req.authUser!.id, 
        productId: new Types.ObjectId(data.productId), 
        sellerId: product.sellerId, 
        rating: data.rating, 
        comment: data.comment, 
        metadata: { 
            reviewerName: req.authUser!.name, 
            productName: product.name, 
            productSlug: product.slug 
        } 
    })

    const reviews = await MarketplaceRecord.find({ 
        kind: "review", 
        productId: product._id 
    }).select("rating").lean()

    const ratingAverage = reviews.reduce((total, item) => total + (item.rating ?? 0), 0) / Math.max(1, reviews.length)

    await Product.updateOne({ 
        _id: product._id 
    }, 
    { 
        $set: { 
            ratingAverage: Number(ratingAverage.toFixed(2)), ratingCount: reviews.length 
        } 
    })
    res.status(201).json({ 
        success: true, 
        data: review 
    })
})

reviewsRouter.patch("/:id", requireAuth, allowRoles("buyer"), async (req, res) => {
    const data = z.object({ 
        rating: z.number().int().min(1).max(5), 
        comment: z.string().trim().min(5).max(2000) 
    }).parse(req.body)

    const reviewId = req.params.id

    if (typeof reviewId !== "string" || !Types.ObjectId.isValid(reviewId)) throw new AppError(400, "Invalid review id.")

    const updated = await MarketplaceRecord.findOneAndUpdate({ 
        _id: reviewId, 
        kind: "review", 
        buyerId: req.authUser!.id 
    }, 
    { 
        $set: data 
    }, { new: true }).lean()

    if (!updated) throw new AppError(
        404, 
        "Your review was not found."
    )

    await refreshProductRating(updated.productId)

    res.json({ success: true, data: updated })
})

reviewsRouter.delete("/:id", requireAuth, allowRoles("buyer"), async (req, res) => {
    const reviewId = req.params.id

    if (typeof reviewId !== "string" || !Types.ObjectId.isValid(reviewId)) throw new AppError(400, "Invalid review id.")

    const deleted = await MarketplaceRecord.findOne({ 
        _id: reviewId, 
        kind: "review", 
        buyerId: req.authUser!.id 
    }).lean()
    if (!deleted) throw new AppError(404, "Your review was not found.")

    await MarketplaceRecord.deleteOne({ 
        _id: deleted._id, 
        kind: "review", 
        buyerId: req.authUser!.id 
    })
    await refreshProductRating(deleted.productId)

    res.json({ 
        success: true, 
        data: { deleted: true } 
    })
})