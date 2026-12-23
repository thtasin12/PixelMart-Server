import mongoose from "mongoose";
import Stripe from "stripe";
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import { MarketplaceRecord } from "../../models/marketplace-record.model.js";
import { Product } from "../../models/product.model.js";
import { AppError } from "../../shared/app-error.js";

let stripeClient: Stripe | null = null;

export function isStripeConfigured(): boolean {
  return Boolean(env.STRIPE_SECRET_KEY);
}

export function isStripeWebhookConfigured(): boolean {
  return Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET);
}

function getStripeClient(): Stripe {
  if (!env.STRIPE_SECRET_KEY) {
    throw new AppError(
      503,
      "Stripe secret key is not configured.",
      "PAYMENT_NOT_CONFIGURED",
    );
  }

  if (!stripeClient) {
    stripeClient = new Stripe(env.STRIPE_SECRET_KEY, {
      typescript: true,
    });
  }

  return stripeClient;
}

export function toStripeMinorUnits(amount: number): number {
  if (!Number.isFinite(amount) || amount < 0) {
    throw new AppError(400, "Invalid payment amount.");
  }

  return Math.round((amount + Number.EPSILON) * 100);
}

function extractPaymentIntentId(
  value: string | Stripe.PaymentIntent | null | undefined,
): string {
  if (!value) return "";
  return typeof value === "string" ? value : value.id;
}

function extractOrderIdFromSession(session: Stripe.Checkout.Session): string {
  const fromMetadata = session.metadata?.orderId;
  if (typeof fromMetadata === "string" && fromMetadata.trim()) {
    return fromMetadata.trim();
  }

  if (
    typeof session.client_reference_id === "string" &&
    session.client_reference_id.trim()
  ) {
    return session.client_reference_id.trim();
  }

  return "";
}

function mapStripeError(error: unknown, fallbackMessage: string): AppError {
  if (error instanceof AppError) {
    return error;
  }

  if (error instanceof Stripe.errors.StripeInvalidRequestError) {
    return new AppError(400, error.message || fallbackMessage, "STRIPE_INVALID_REQUEST");
  }

  if (error instanceof Stripe.errors.StripeAuthenticationError) {
    logger.error({ err: error }, "Stripe authentication failed");
    return new AppError(
      503,
      "Stripe credentials could not be authenticated.",
      "STRIPE_AUTH_ERROR",
    );
  }

  if (error instanceof Stripe.errors.StripeError) {
    logger.error({ err: error, code: error.code, type: error.type }, "Stripe API error");
    return new AppError(502, fallbackMessage, error.code ?? "STRIPE_ERROR");
  }

  logger.error({ err: error }, "Unexpected Stripe integration error");
  return new AppError(502, fallbackMessage, "STRIPE_ERROR");
}

export async function createStripeCheckoutSession(input: {
  orderId: string;
  buyerId: string;
  customerEmail: string;
  currency: string;
  expectedTotal: number;
  items: Array<{
    productId: string;
    name: string;
    unitPrice: number;
    quantity: number;
  }>;
}): Promise<{
  sessionId: string;
  checkoutUrl: string;
}> {
  const stripe = getStripeClient();
  const normalizedCurrency = input.currency.trim().toLowerCase();
  const expectedMinorUnits = toStripeMinorUnits(input.expectedTotal);

  if (expectedMinorUnits <= 0 || input.items.length === 0) {
    throw new AppError(400, "Order total must be greater than zero.");
  }

  const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = input.items.map(
    (item) => {
      const unitAmount = toStripeMinorUnits(item.unitPrice);

      if (unitAmount < 0) {
        throw new AppError(400, "Product price cannot be negative.");
      }

      if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 20) {
        throw new AppError(400, "Invalid item quantity.");
      }

      return {
        quantity: item.quantity,
        price_data: {
          currency: normalizedCurrency,
          unit_amount: unitAmount,
          product_data: {
            name: item.name.slice(0, 120),
            metadata: {
              productId: item.productId,
            },
          },
        },
      };
    },
  );

  const lineTotalMinorUnits = lineItems.reduce(
    (sum, item) => sum + (item.price_data?.unit_amount ?? 0) * (item.quantity ?? 1),
    0,
  );

  if (lineTotalMinorUnits !== expectedMinorUnits) {
    throw new AppError(
      400,
      "Order line totals did not match the calculated total.",
      "AMOUNT_MISMATCH",
    );
  }

  const appUrl = env.PUBLIC_APP_URL.replace(/\/$/, "");

  try {
    const session = await stripe.checkout.sessions.create(
      {
        mode: "payment",
        client_reference_id: input.orderId,
        customer_email: input.customerEmail,
        line_items: lineItems,
        metadata: {
          orderId: input.orderId,
          buyerId: input.buyerId,
        },
        payment_intent_data: {
          metadata: {
            orderId: input.orderId,
            buyerId: input.buyerId,
          },
        },
        success_url: `${appUrl}/checkout/success?orderId=${encodeURIComponent(input.orderId)}&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${appUrl}/checkout/cancelled?orderId=${encodeURIComponent(input.orderId)}&session_id={CHECKOUT_SESSION_ID}`,
      },
      {
        idempotencyKey: `checkout:${input.orderId}`,
      },
    );

    if (!session.url) {
      throw new AppError(
        502,
        "Stripe did not return a Checkout URL.",
        "STRIPE_MISSING_URL",
      );
    }

    return {
      sessionId: session.id,
      checkoutUrl: session.url,
    };
  } catch (error) {
    throw mapStripeError(error, "Could not create a Stripe Checkout Session.");
  }
}

export function constructStripeWebhookEvent(
  rawBody: Buffer,
  signature: string | undefined,
): Stripe.Event {
  if (!isStripeWebhookConfigured()) {
    throw new AppError(
      503,
      "Stripe webhook is not configured.",
      "WEBHOOK_NOT_CONFIGURED",
    );
  }

  if (!signature || typeof signature !== "string") {
    throw new AppError(
      400,
      "Missing Stripe-Signature header.",
      "MISSING_WEBHOOK_SIGNATURE",
    );
  }

  if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
    throw new AppError(
      400,
      "Raw webhook request body is required.",
      "INVALID_WEBHOOK_BODY",
    );
  }

  const stripe = getStripeClient();

  try {
    return stripe.webhooks.constructEvent(
      rawBody,
      signature,
      env.STRIPE_WEBHOOK_SECRET,
    );
  } catch (error) {
    if (error instanceof Stripe.errors.StripeSignatureVerificationError) {
      throw new AppError(
        400,
        "Invalid Stripe webhook signature.",
        "INVALID_WEBHOOK_SIGNATURE",
      );
    }

    throw mapStripeError(error, "Could not verify Stripe webhook event.");
  }
}

async function flagOrderManualReview(input: {
  orderId: string;
  eventId?: string;
  eventType: string;
  sessionId?: string;
  paymentIntentId?: string;
  reason: string;
  currency?: string | null;
}): Promise<void> {
  const update: Record<string, unknown> = {
    $set: {
      paymentReviewStatus: "manual_review",
      paymentValidation: {
        status: "validation_mismatch",
        eventType: input.eventType,
        currency: input.currency?.toUpperCase() ?? null,
        validatedOn: new Date().toISOString(),
        riskLevel: 1,
        failureReason: input.reason,
        sessionId: input.sessionId ?? null,
      },
    },
  };

  if (input.paymentIntentId) {
    (update.$set as Record<string, unknown>).stripePaymentIntentId =
      input.paymentIntentId;
  }

  if (input.eventId) {
    update.$addToSet = { processedWebhookIds: input.eventId };
  }

  await MarketplaceRecord.updateOne(
    {
      kind: "order",
      orderId: input.orderId,
      status: { $ne: "paid" },
    },
    update,
  );
}

export async function fulfillOrderFromStripeSession(
  stripeSession: Stripe.Checkout.Session,
  source: { eventId?: string; eventType: string },
): Promise<{
  orderId: string;
  paid: boolean;
  duplicate?: boolean;
  ignored?: boolean;
  mismatch?: boolean;
}> {
  const orderId = extractOrderIdFromSession(stripeSession);

  if (!orderId) {
    logger.warn(
      { sessionId: stripeSession.id, eventType: source.eventType },
      "Stripe Checkout Session is missing orderId reference",
    );
    return { orderId: "", paid: false, ignored: true };
  }

  const order = await MarketplaceRecord.findOne({
    kind: "order",
    orderId,
  })
    .select("+stripeSessionId +stripePaymentIntentId")
    .lean();

  if (!order) {
    logger.warn(
      { orderId, sessionId: stripeSession.id, eventType: source.eventType },
      "Order not found for Stripe Checkout Session",
    );
    return { orderId, paid: false, ignored: true };
  }

  if (source.eventId && order.processedWebhookIds?.includes(source.eventId)) {
    return { orderId, paid: order.status === "paid", duplicate: true };
  }

  const paymentIntentId = extractPaymentIntentId(stripeSession.payment_intent);

  if (order.status === "paid") {
    if (source.eventId) {
      await MarketplaceRecord.updateOne(
        { _id: order._id },
        {
          $addToSet: { processedWebhookIds: source.eventId },
          ...(paymentIntentId && !order.stripePaymentIntentId
            ? { $set: { stripePaymentIntentId: paymentIntentId } }
            : {}),
        },
      );
    }
    return { orderId, paid: true, duplicate: true };
  }

  if (stripeSession.mode !== "payment") {
    await flagOrderManualReview({
      orderId,
      eventId: source.eventId,
      eventType: source.eventType,
      sessionId: stripeSession.id,
      paymentIntentId,
      currency: stripeSession.currency,
      reason: "Unexpected Stripe Checkout Session mode.",
    });
    return { orderId, paid: false, mismatch: true };
  }

  if (stripeSession.payment_status !== "paid") {
    if (source.eventId) {
      await MarketplaceRecord.updateOne(
        { _id: order._id },
        {
          $addToSet: { processedWebhookIds: source.eventId },
          ...(paymentIntentId
            ? { $set: { stripePaymentIntentId: paymentIntentId } }
            : {}),
        },
      );
    }
    return { orderId, paid: false };
  }

  const expectedAmount = toStripeMinorUnits(Number(order.subtotal));
  const actualAmount = stripeSession.amount_total;
  const expectedCurrency = String(order.currency ?? "").toUpperCase();
  const actualCurrency = String(stripeSession.currency ?? "").toUpperCase();
  const sessionMatches =
    !order.stripeSessionId || order.stripeSessionId === stripeSession.id;
  const buyerMatches =
    !stripeSession.metadata?.buyerId ||
    stripeSession.metadata.buyerId === order.buyerId;

  if (
    actualAmount !== expectedAmount ||
    actualCurrency !== expectedCurrency ||
    !sessionMatches ||
    !buyerMatches
  ) {
    logger.error(
      {
        orderId,
        sessionId: stripeSession.id,
        expectedAmount,
        actualAmount,
        expectedCurrency,
        actualCurrency,
        sessionMatches,
        buyerMatches,
      },
      "Stripe Checkout Session validation mismatch; flagging order for manual review",
    );

    await flagOrderManualReview({
      orderId,
      eventId: source.eventId,
      eventType: source.eventType,
      sessionId: stripeSession.id,
      paymentIntentId,
      currency: stripeSession.currency,
      reason: "Stripe payment details did not match the server order record.",
    });

    return { orderId, paid: false, mismatch: true };
  }

  const dbSession = await mongoose.startSession();
  try {
    await dbSession.withTransaction(async () => {
      const filter: Record<string, unknown> = {
        kind: "order",
        orderId,
        status: { $in: ["pending", "failed", "cancelled"] },
      };

      if (source.eventId) {
        filter.processedWebhookIds = { $ne: source.eventId };
      }

      const update: Record<string, unknown> = {
        $set: {
          status: "paid",
          paymentProvider: "stripe",
          paymentReviewStatus: "none",
          paidAt: new Date(),
          stripeSessionId: stripeSession.id,
          ...(paymentIntentId ? { stripePaymentIntentId: paymentIntentId } : {}),
          paymentValidation: {
            status: stripeSession.payment_status,
            eventType: source.eventType,
            currency: actualCurrency,
            validatedOn: new Date().toISOString(),
            riskLevel: 0,
          },
        },
      };

      if (source.eventId) {
        update.$addToSet = { processedWebhookIds: source.eventId };
      }

      const updated = await MarketplaceRecord.findOneAndUpdate(filter, update, {
        new: true,
        session: dbSession,
      });

      if (!updated) {
        return;
      }

      for (const item of updated.items ?? []) {
        await Product.updateOne(
          { _id: item.productId },
          { $inc: { totalSales: item.quantity ?? 1 } },
          { session: dbSession },
        );
      }
    });
  } finally {
    await dbSession.endSession();
  }

  const finalOrder = await MarketplaceRecord.findOne({
    kind: "order",
    orderId,
  })
    .select("status")
    .lean();

  if (source.eventId) {
    await MarketplaceRecord.updateOne(
      { kind: "order", orderId },
      { $addToSet: { processedWebhookIds: source.eventId } },
    );
  }

  return {
    orderId,
    paid: finalOrder?.status === "paid",
  };
}

export async function markOrderOutcomeFromStripe(input: {
  orderId: string;
  status: "failed" | "cancelled";
  eventId?: string;
  eventType: string;
  validationStatus: string;
  paymentIntentId?: string;
  failureReason?: string;
  currency?: string | null;
}): Promise<void> {
  if (!input.orderId) return;

  const filter: Record<string, unknown> = {
    kind: "order",
    orderId: input.orderId,
    status: { $in: ["pending", "failed", "cancelled"] },
    paymentReviewStatus: { $ne: "manual_review" },
  };

  if (input.eventId) {
    filter.processedWebhookIds = { $ne: input.eventId };
  }

  const update: Record<string, unknown> = {
    $set: {
      status: input.status,
      ...(input.paymentIntentId
        ? { stripePaymentIntentId: input.paymentIntentId }
        : {}),
      paymentValidation: {
        status: input.validationStatus,
        eventType: input.eventType,
        currency: input.currency?.toUpperCase() ?? null,
        validatedOn: new Date().toISOString(),
        ...(input.failureReason ? { failureReason: input.failureReason } : {}),
      },
    },
  };

  if (input.eventId) {
    update.$addToSet = { processedWebhookIds: input.eventId };
  }

  await MarketplaceRecord.updateOne(filter, update);

  if (input.eventId) {
    await MarketplaceRecord.updateOne(
      { kind: "order", orderId: input.orderId },
      { $addToSet: { processedWebhookIds: input.eventId } },
    );
  }
}

export async function processStripeWebhookEvent(
  event: Stripe.Event,
): Promise<{
  handled: boolean;
  duplicate?: boolean;
  ignored?: boolean;
}> {
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded": {
      const session = event.data.object as Stripe.Checkout.Session;
      const result = await fulfillOrderFromStripeSession(session, {
        eventId: event.id,
        eventType: event.type,
      });
      return {
        handled: !result.ignored,
        duplicate: result.duplicate,
        ignored: result.ignored,
      };
    }

    case "checkout.session.async_payment_failed": {
      const session = event.data.object as Stripe.Checkout.Session;
      const orderId = extractOrderIdFromSession(session);
      if (!orderId) return { handled: false, ignored: true };

      await markOrderOutcomeFromStripe({
        orderId,
        status: "failed",
        eventId: event.id,
        eventType: event.type,
        validationStatus: "async_payment_failed",
        paymentIntentId: extractPaymentIntentId(session.payment_intent),
        currency: session.currency,
        failureReason: "Asynchronous Stripe payment failed.",
      });
      return { handled: true };
    }

    case "checkout.session.expired": {
      const session = event.data.object as Stripe.Checkout.Session;
      const orderId = extractOrderIdFromSession(session);
      if (!orderId) return { handled: false, ignored: true };

      await markOrderOutcomeFromStripe({
        orderId,
        status: "cancelled",
        eventId: event.id,
        eventType: event.type,
        validationStatus: "expired",
        paymentIntentId: extractPaymentIntentId(session.payment_intent),
        currency: session.currency,
        failureReason: "Stripe Checkout Session expired.",
      });
      return { handled: true };
    }

    case "payment_intent.payment_failed": {
      const paymentIntent = event.data.object as Stripe.PaymentIntent;
      let orderId =
        typeof paymentIntent.metadata?.orderId === "string"
          ? paymentIntent.metadata.orderId.trim()
          : "";

      if (!orderId) {
        const order = await MarketplaceRecord.findOne({
          kind: "order",
          stripePaymentIntentId: paymentIntent.id,
        })
          .select("orderId")
          .lean();
        orderId = order?.orderId ?? "";
      }

      if (!orderId) {
        return { handled: false, ignored: true };
      }

      await markOrderOutcomeFromStripe({
        orderId,
        status: "failed",
        eventId: event.id,
        eventType: event.type,
        validationStatus: "payment_failed",
        paymentIntentId: paymentIntent.id,
        currency: paymentIntent.currency,
        failureReason:
          paymentIntent.last_payment_error?.message ?? "Payment failed at Stripe.",
      });
      return { handled: true };
    }

    default:
      return { handled: false, ignored: true };
  }
}

export async function syncPendingOrderWithStripe(
  orderId: string,
  stripeSessionId: string,
): Promise<void> {
  if (!isStripeConfigured() || !stripeSessionId) {
    return;
  }

  try {
    const stripe = getStripeClient();
    const session = await stripe.checkout.sessions.retrieve(stripeSessionId);

    if (session.payment_status === "paid") {
      await fulfillOrderFromStripeSession(session, {
        eventType: "status_sync",
      });
      return;
    }

    if (session.status === "expired") {
      await markOrderOutcomeFromStripe({
        orderId,
        status: "cancelled",
        eventType: "status_sync",
        validationStatus: "expired",
        paymentIntentId: extractPaymentIntentId(session.payment_intent),
        currency: session.currency,
        failureReason: "Stripe Checkout Session expired.",
      });
    }
  } catch (error) {
    logger.warn(
      { err: error, orderId, stripeSessionId },
      "Could not sync pending order status with Stripe",
    );
  }
}

export async function cancelPendingStripeOrder(
  orderId: string,
  stripeSessionId?: string,
): Promise<"paid" | "cancelled" | "unchanged"> {
  if (!stripeSessionId || !isStripeConfigured()) {
    await markOrderOutcomeFromStripe({
      orderId,
      status: "cancelled",
      eventType: "buyer_cancel",
      validationStatus: "cancelled",
      failureReason: "Checkout was cancelled by the buyer.",
    });
    return "cancelled";
  }

  const stripe = getStripeClient();

  try {
    const session = await stripe.checkout.sessions.retrieve(stripeSessionId);

    if (session.payment_status === "paid") {
      const fulfilled = await fulfillOrderFromStripeSession(session, {
        eventType: "cancel_verify_paid",
      });
      return fulfilled.paid ? "paid" : "unchanged";
    }

    if (session.status === "open") {
      await stripe.checkout.sessions.expire(stripeSessionId);
    }

    await markOrderOutcomeFromStripe({
      orderId,
      status: "cancelled",
      eventType: "buyer_cancel",
      validationStatus: session.status === "expired" ? "expired" : "cancelled",
      paymentIntentId: extractPaymentIntentId(session.payment_intent),
      currency: session.currency,
      failureReason: "Checkout was cancelled by the buyer.",
    });
    return "cancelled";
  } catch (error) {
    throw mapStripeError(error, "Could not cancel the Stripe Checkout Session.");
  }
}
