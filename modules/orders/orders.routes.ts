import { Router } from "express";
import { requireAuth, allowRoles } from "../../middleware/auth.middleware.js";
import { MarketplaceRecord } from "../../models/marketplace-record.model.js";
import { AppError } from "../../shared/app-error.js";

export const ordersRouter = Router()

ordersRouter.get("/mine", requireAuth, allowRoles("buyer"), async (req, res) => {
    const orders = await MarketplaceRecord.find({
        kind: "order",
        buyerId: req.authUser!.id
    }).sort({
        createdAt: -1
    }).lean()

    res.json({
        success: true,
        data: orders
    })
})
ordersRouter.get("/seller", requireAuth, allowRoles("seller"), async (req, res) => {
    const orders = await MarketplaceRecord.find({
        kind: "order",
        status: "paid",
        "items.sellerId": req.authUser!.id
    }).sort({
        paidAt: -1
    }).lean()

    const rows = orders.flatMap((order) =>
        (order.items ?? []).filter((item: any) =>
            item.sellerId === req.authUser!.id).map((item: any) =>
            ({
                orderId: order.orderId,
                paidAt: order.paidAt,
                ...item
            })
            )
    )
    res.json({ success: true, data: rows })
})

ordersRouter.get("/:id", requireAuth, async (req, res) => {
    const orderId = req.params.id

    if (typeof orderId !== "string") throw new AppError(400, "Invalid order id.")

    const order = await MarketplaceRecord.findOne({
        kind: "order",
        orderId
    }).lean()

    if (!order) throw new AppError(404, "Order not found.")

    if (
        req.authUser!.role !== "admin" && order.buyerId !== req.authUser!.id && !(
            req.authUser!.role === "seller" && order.items?.some((item: any) =>
                item.sellerId === req.authUser!.id
            )
        )
    ) throw new AppError(403, "You cannot view this order.")
    res.json({ success: true, data: order })
})