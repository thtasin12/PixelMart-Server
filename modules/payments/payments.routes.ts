import { Router, type Request, type Response } from "express";
import { randomUUID } from "node:crypto";
import { Types } from "mongoose";
import { z } from "zod";
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import { requireAuth, allowRoles } from "../../middleware/auth.middleware.js";
import { Product } from "../../models/product.model.js";
import { MarketplaceRecord } from "../../models/marketplace-record.model.js";
import { AppError } from "../../shared/app-error.js";
import {
  cancelPendingStripeOrder,
  constructStripeWebhookEvent,
  createStripeCheckoutSession,
  isStripeConfigured,
  processStripeWebhookEvent,
  syncPendingOrderWithStripe,
} from "./stripe.service.js";
import {
  calculateOrderTotals,
  calculatePriceLine,
  splitPlatformCommission,
} from "../../shared/pricing.js";

export const paymentsRouter = Router();

const orderIdSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]{6,64}$/, "Invalid order id.");

const checkoutSchema = z.object({
  productIds: z.array(z.string().refine(Types.ObjectId.isValid)).min(1).max(20),
  customerPhone: z.string().trim().min(8).max(20),
  address: z.string().trim().min(5).max(150),
  city: z.string().trim().min(2).max(50),
  postCode: z.string().trim().min(3).max(12),
  country: z.string().trim().min(2).max(50).default("Bangladesh"),
});

export async function stripeWebhookHandler(
  req: Request,
  res: Response,
): Promise<void> {
  try {
    const signature = req.get("stripe-signature");
    const event = constructStripeWebhookEvent(req.body as Buffer, signature);
    const result = await processStripeWebhookEvent(event);

    res.status(200).json({
      received: true,
      handled: result.handled,
      ...(result.duplicate ? { duplicate: true } : {}),
      ...(result.ignored ? { ignored: true } : {}),
    });
  } catch (error) {
    if (error instanceof AppError) {
      res.status(error.statusCode).json({
        success: false,
        message: error.message,
        code: error.code,
      });
      return;
    }

    logger.error({ err: error }, "Unhandled Stripe webhook error");
    res.status(500).json({
      success: false,
      message: "Webhook processing failed.",
    });
  }
}

paymentsRouter.post(
  "/checkout",
  requireAuth,
  allowRoles("buyer"),
  async (req, res) => {
    const body = checkoutSchema.parse(req.body);

    if (!isStripeConfigured()) {
      throw new AppError(
        503,
        "Stripe payment credentials are not configured.",
        "PAYMENT_NOT_CONFIGURED",
      );
    }

    const uniqueIds = [...new Set(body.productIds)];

    const products = await Product.find({
      _id: { $in: uniqueIds },
      status: "approved",
    })
      .select("-storageKey")
      .lean();

    if (products.length !== uniqueIds.length) {
      throw new AppError(400, "One or more products are unavailable.");
    }

    const alreadyOwned = await MarketplaceRecord.findOne({
      kind: "order",
      buyerId: req.authUser!.id,
      status: "paid",
      "items.productId": {
        $in: products.map((product) => product._id),
      },
    }).lean();

    if (alreadyOwned) {
      throw new AppError(
        409,
        "Your selection includes a product you already purchased.",
      );
    }

    const lines = products.map((product) =>
      calculatePriceLine({
        regularPrice: product.regularPrice,
        discountPrice: product.discountPrice ?? null,
      }),
    );

    const totals = calculateOrderTotals(lines);

    const items = products.map((product, index) => {
      const line = lines[index]!;
      const share = splitPlatformCommission(line.unitPrice);

      return {
        productId: product._id,
        name: product.name,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        regularPrice: line.regularPrice,
        discountAmount: line.discountAmount,
        sellerId: product.sellerId,
        sellerName: product.sellerName,
        commission: share.commission,
        netAmount: share.net,
      };
    });

    const { regularSubtotal, discountTotal, subtotal } = totals;

    if (subtotal <= 0) {
      throw new AppError(400, "The total order amount must be greater than zero.");
    }

    const orderId =
      `PM${Date.now().toString(36).toUpperCase()}${randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase()}`.slice(
        0,
        30,
      );

    const order = await MarketplaceRecord.create({
      kind: "order",
      orderId,
      buyerId: req.authUser!.id,
      buyerName: req.authUser!.name,
      buyerEmail: req.authUser!.email,
      status: "pending",
      items,
      regularSubtotal,
      discountTotal,
      subtotal,
      commission: Number((subtotal * 0.1).toFixed(2)),
      netAmount: Number((subtotal * 0.9).toFixed(2)),
      currency: env.STRIPE_CURRENCY,
      paymentProvider: "stripe",
    });

    try {
      const payment = await createStripeCheckoutSession({
        orderId,
        buyerId: req.authUser!.id,
        customerEmail: req.authUser!.email,
        currency: env.STRIPE_CURRENCY,
        expectedTotal: subtotal,
        items: items.map((item) => ({
          productId: String(item.productId),
          name: item.name,
          unitPrice: item.unitPrice,
          quantity: item.quantity,
        })),
      });

      await MarketplaceRecord.updateOne(
        { _id: order._id },
        {
          $set: {
            stripeSessionId: payment.sessionId,
          },
        },
      );

      res.status(201).json({
        success: true,
        data: {
          orderId,
          checkoutUrl: payment.checkoutUrl,
          paymentProvider: "stripe",
        },
      });
    } catch (error) {
      await MarketplaceRecord.updateOne(
        { _id: order._id, status: "pending" },
        { $set: { status: "failed" } },
      );
      throw error;
    }
  },
);

paymentsRouter.get(
  "/orders/:orderId/status",
  requireAuth,
  async (req, res) => {
    const orderId = orderIdSchema.parse(req.params.orderId);

    let order = await MarketplaceRecord.findOne({
      kind: "order",
      orderId,
      buyerId: req.authUser!.id,
    })
      .select(
        "orderId status subtotal currency paidAt createdAt paymentReviewStatus +stripeSessionId",
      )
      .lean();

    if (!order) {
      throw new AppError(404, "Order not found.");
    }

    if (
      order.status === "pending" &&
      order.paymentReviewStatus !== "manual_review" &&
      order.stripeSessionId
    ) {
      await syncPendingOrderWithStripe(order.orderId!, order.stripeSessionId);

      order = await MarketplaceRecord.findOne({
        kind: "order",
        orderId,
        buyerId: req.authUser!.id,
      })
        .select(
          "orderId status subtotal currency paidAt createdAt paymentReviewStatus",
        )
        .lean();

      if (!order) {
        throw new AppError(404, "Order not found.");
      }
    }

    res.json({
      success: true,
      data: {
        orderId: order.orderId,
        status: order.status,
        subtotal: order.subtotal,
        currency: order.currency,
        paidAt: order.paidAt,
        createdAt: order.createdAt,
        paymentReviewStatus: order.paymentReviewStatus,
      },
    });
  },
);

paymentsRouter.post(
  "/orders/:orderId/cancel",
  requireAuth,
  allowRoles("buyer"),
  async (req, res) => {
    const orderId = orderIdSchema.parse(req.params.orderId);

    const order = await MarketplaceRecord.findOne({
      kind: "order",
      orderId,
      buyerId: req.authUser!.id,
    })
      .select("orderId status paymentReviewStatus +stripeSessionId")
      .lean();

    if (!order) {
      throw new AppError(404, "Order not found.");
    }

    if (
      order.status === "pending" &&
      order.paymentReviewStatus !== "manual_review"
    ) {
      await cancelPendingStripeOrder(order.orderId!, order.stripeSessionId);
    }

    const updated = await MarketplaceRecord.findOne({
      kind: "order",
      orderId,
      buyerId: req.authUser!.id,
    })
      .select(
        "orderId status subtotal currency paidAt createdAt paymentReviewStatus",
      )
      .lean();

    if (!updated) {
      throw new AppError(404, "Order not found.");
    }

    res.json({
      success: true,
      data: updated,
    });
  },
);
