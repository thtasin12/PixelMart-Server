import { Router } from "express";
import { randomUUID } from "node:crypto";
import { Types } from "mongoose";
import { z } from "zod";
import { env } from "../../config/env.js";
import { requireAuth, allowRoles } from "../../middleware/auth.middleware.js";
import { Product } from "../../models/product.model.js";
import { MarketplaceRecord } from "../../models/marketplace-record.model.js";
import { AppError } from "../../shared/app-error.js";
import { finalizeSslPayment, initiateSslPayment, markSslPaymentOutcome } from "./sslcommerz.service.js";
import { calculateOrderTotals, calculatePriceLine, splitPlatformCommission } from "../../shared/pricing.js";

export const paymentsRouter = Router()

const checkoutSchema = z.object({
    productIds: z.array(z.string().refine(Types.ObjectId.isValid)).min(1).max(20),
    customerPhone: z.string().trim().min(8).max(20),

    address: z.string().trim().min(5).max(150),
    city: z.string().trim().min(2).max(50),

    postCode: z.string().trim().min(3).max(12),
    country: z.string().trim().min(2).max(50).default("Bangladesh"),
})

paymentsRouter.post("/checkout", requireAuth, allowRoles("buyer"), async (req, res) => {
    const body = checkoutSchema.parse(req.body)

    const uniqueIds = [...new Set(body.productIds)]

    const products = await Product.find({ _id: { $in: uniqueIds }, status: "approved" }).select("-storageKey").lean()

    if (products.length !== uniqueIds.length) throw new AppError(400, "One or more products are unavailable.")

    const alreadyOwned = await MarketplaceRecord.findOne({
        kind: "order",
        buyerId: req.authUser!.id,
        status: "paid",
        "items.productId": {
            $in: products.map((product) => product._id)
        }
    }).lean()

    if (alreadyOwned) throw new AppError(
        409,
        "Your selection includes a product you already purchased."
    )

    const lines = products.map((product) => calculatePriceLine({
        regularPrice: product.regularPrice,
        discountPrice: product.discountPrice ?? null,
    }))

    const totals = calculateOrderTotals(lines)

    const items = products.map((product, index) => {
        const line = lines[index]!
        const share = splitPlatformCommission(line.unitPrice)

        return {
            productId: product._id, name: product.name, quantity: line.quantity, unitPrice: line.unitPrice,
            regularPrice: line.regularPrice, discountAmount: line.discountAmount,
            sellerId: product.sellerId, sellerName: product.sellerName,
            commission: share.commission, netAmount: share.net,
        }
    })
    const {
        regularSubtotal,
        discountTotal,
        subtotal
    } = totals

    if (subtotal < 10) throw new AppError(
        400,
        "The total order amount must be at least BDT 10 for SSLCommerz checkout."
    )

    const orderId = `PM${Date.now().toString(36).toUpperCase()}${randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase()}`.slice(0, 30)

    const order = await MarketplaceRecord.create({
        kind: "order",
        orderId,
        buyerId: req.authUser!.id,
        buyerName: req.authUser!.name,
        buyerEmail: req.authUser!.email,
        status: "pending", items,
        regularSubtotal,
        discountTotal,
        subtotal,
        commission: Number((subtotal * 0.1).toFixed(2)),
        netAmount: Number((subtotal * 0.9).toFixed(2)),
        currency: env.SSLCOMMERZ_CURRENCY,
        paymentProvider: "sslcommerz",
    })

    try {
        const payment = await initiateSslPayment({
            orderId, amount: subtotal, currency: env.SSLCOMMERZ_CURRENCY,
            customerName: req.authUser!.name, customerEmail: req.authUser!.email,
            customerPhone: body.customerPhone, address: body.address, city: body.city,
            postCode: body.postCode, country: body.country,
        })

        await MarketplaceRecord.updateOne({
            _id: order._id
        }, {
            $set: {
                sslTranId: orderId,
                sslSessionKey: payment.sessionKey
            }
        })

        res.status(201).json({ 
            success: true, 
            data: { 
                orderId, 
                gatewayUrl: payment.gatewayUrl, 
                paymentProvider: "sslcommerz" 
            } 
        })
    } catch (error) {
        await MarketplaceRecord.updateOne({ 
            _id: order._id, 
            status: "pending" 
        }, { 
            $set: { 
                status: "failed" 
            } 
        })
        throw error
    }
})

async function handleSuccess(req: import("express").Request, res: import("express").Response): Promise<void> {
    try {
        const result = await finalizeSslPayment(req.body as Record<string, unknown>)

        const route = result.paid ? "success" : "failed"

        res.redirect(303, `${env.PUBLIC_APP_URL}/checkout/${route}?orderId=${encodeURIComponent(result.orderId)}`)
    } catch {
        const tranId = typeof req.body?.tran_id === "string" ? req.body.tran_id : ""

        res.redirect(303, `${env.PUBLIC_APP_URL}/checkout/failed${tranId ? `?orderId=${encodeURIComponent(tranId)}` : ""}`)
    }
}

paymentsRouter.post("/sslcommerz/success", handleSuccess)

paymentsRouter.post("/sslcommerz/ipn", async (req, res, next) => {
    try {
        await finalizeSslPayment(req.body as Record<string, unknown>)
        res.status(200).send("OK")
    } catch (error) {
        next(error)
    }
})

paymentsRouter.post("/sslcommerz/fail", async (req, res) => {
    const tranId = typeof req.body?.tran_id === "string" ? req.body.tran_id : ""
    await markSslPaymentOutcome(tranId, "failed")

    res.redirect(303, `${env.PUBLIC_APP_URL}/checkout/failed${tranId ? `?orderId=${encodeURIComponent(tranId)}` : ""}`)
})

paymentsRouter.post("/sslcommerz/cancel", async (req, res) => {
    const tranId = typeof req.body?.tran_id === "string" ? req.body.tran_id : ""

    await markSslPaymentOutcome(tranId, "cancelled")
    res.redirect(303, `${env.PUBLIC_APP_URL}/checkout/cancelled${tranId ? `?orderId=${encodeURIComponent(tranId)}` : ""}`)
})

paymentsRouter.get("/orders/:orderId/status", requireAuth, async (req, res) => {
    const orderId = req.params.orderId

    if (typeof orderId !== "string") throw new AppError(400, "Invalid order id.")

    const order = await MarketplaceRecord.findOne({ kind: "order", orderId, buyerId: req.authUser!.id }).select("orderId status subtotal currency paidAt createdAt paymentReviewStatus").lean()
    if (!order) throw new AppError(404, "Order not found.")
    res.json({ success: true, data: order })
})
