import { Router } from "express";
import { requireAuth } from "../../middleware/auth.middleware.js";
import { Product } from "../../models/product.model.js";
import { MarketplaceRecord } from "../../models/marketplace-record.model.js";

export const dashboardRouter = Router()

dashboardRouter.use(requireAuth)

dashboardRouter.get("/overview", async (req, res) => {
    const user = req.authUser!

    if (user.role === "admin") return res.status(200).json({
        success: true,
        data: {
            role: "admin",
            message: "Use /api/v1/admin/overview for platform analytics."
        }
    })
    if (user.role === "seller") {
        const [products, productSummary, sales, monthly, bestSellers] = await Promise.all([
            Product.aggregate([{
                $match: { sellerId: user.id }
            },
            {
                $group: {
                    _id: "$status",
                    count: { $sum: 1 }
                }
            }
            ]),
            Product.aggregate([{
                $match: { sellerId: user.id }
            },
            {
                $group: {
                    _id: null,
                    total: { $sum: 1 },
                    averageRating: { $avg: "$ratingAverage" },
                    approved: {
                        $sum: {
                            $cond: [{
                                $eq: ["$status", "approved"]
                            }, 1, 0]
                        }
                    },
                    pending: {
                        $sum: {
                            $cond: [{
                                $eq: ["$status", "pending"]
                            }, 1, 0]
                        }
                    },
                    rejected: {
                        $sum: {
                            $cond: [{
                                $eq: ["$status", "rejected"]
                            }, 1, 0]
                        }
                    }
                }
            }]),
            MarketplaceRecord.aggregate([{
                $match: {
                    kind: "order",
                    status: "paid",
                    "items.sellerId": user.id
                }
            },
            {
                $unwind: "$items"
            },
            {
                $match: { "items.sellerId": user.id }
            },
            {
                $group: {
                    _id: null,
                    gross: {
                        $sum: "$items.unitPrice"
                    },
                    commission: {
                        $sum: "$items.commission"
                    },
                    net: {
                        $sum: "$items.netAmount"
                    },
                    sales: { $sum: 1 }
                }
            }
            ]),
            MarketplaceRecord.aggregate([{
                $match: {
                    kind: "order",
                    status: "paid",
                    "items.sellerId": user.id
                }
            },
            {
                $unwind: "$items"
            },
            {
                $match: { "items.sellerId": user.id }
            },
            {
                $group: {
                    _id: {
                        $dateToString: {
                            format: "%Y-%m",
                            date: "$paidAt"
                        }
                    },
                    gross: {
                        $sum: "$items.unitPrice"
                    },
                    commission: {
                        $sum: "$items.commission"
                    },
                    net: { $sum: "$items.netAmount" },
                    sales: { $sum: 1 }
                }
            },
            {
                $sort: { _id: 1 }
            }
            ]),

            Product.find({
                sellerId: user.id,
                status: "approved"
            }).sort({
                totalSales: -1,
                ratingAverage: -1
            }).limit(5).select("name slug totalSales ratingAverage").lean(),
        ])

        return res.json({
            success: true,
            data: {
                role: "seller",
                products,
                productSummary: productSummary[0] ?? {
                    total: 0,
                    averageRating: 0,
                    approved: 0,
                    pending: 0,
                    rejected: 0
                },
                sales: sales[0] ?? {
                    gross: 0,
                    commission: 0,
                    net: 0,
                    sales: 0
                },
                monthly,
                bestSellers
            }
        })
    }

    const [orders, reviews, spent, recentOrders, recentDownloads] = await Promise.all([
        MarketplaceRecord.countDocuments({
            kind: "order",
            buyerId: user.id,
            status: "paid"
        }),
        MarketplaceRecord.countDocuments({
            kind: "review",
            buyerId: user.id
        }),

        MarketplaceRecord.aggregate([{
            $match: {
                kind: "order",
                buyerId: user.id,
                status: "paid"
            }
        },
        {
            $group: {
                _id: null,
                total: {
                    $sum: "$subtotal"
                },
                downloads: {
                    $sum: {
                        $size: "$items"
                    }
                }
            }
        }
        ]),

        MarketplaceRecord.find({
            kind: "order",
            buyerId: user.id
        }).sort({
            createdAt: -1
        }).limit(5).lean(),

        MarketplaceRecord.aggregate([
            {
                $match: {
                    kind: "order",
                    buyerId: user.id,
                    status: "paid"
                }
            },
            {
                $unwind: "$items"
            },
            {
                $match: {
                    "items.lastDownloadedAt": { $type: "date" }
                }
            },
            {
                $sort: {
                    "items.lastDownloadedAt": -1
                }
            },
            { $limit: 5 },

            {
                $project: {
                    _id: 0,
                    orderId: 1,
                    productId: "$items.productId",
                    name: "$items.name",
                    lastDownloadedAt: "$items.lastDownloadedAt"
                }
            }
        ])
    ])

    res.json({ 
        success: true, 
        data: { 
            role: "buyer", 
            totalPurchases: orders, 
            totalReviews: reviews, 
            amountSpent: spent[0]?.total ?? 0, 
            downloadableProducts: spent[0]?.downloads ?? 0, 
            recentOrders, 
            recentDownloads 
        } 
    })
})
