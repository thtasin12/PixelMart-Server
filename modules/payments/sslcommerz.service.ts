import mongoose from "mongoose";
import { env } from "../../config/env.js";
import { MarketplaceRecord } from "../../models/marketplace-record.model.js";
import { Product } from "../../models/product.model.js";
import { AppError } from "../../shared/app-error.js";

type SslInitiationResponse = {
  status?: string
  failedreason?: string
  GatewayPageURL?: string
  sessionkey?: string
}
type SslValidationResponse = {
  status?: string
  tran_id?: string
  val_id?: string
  amount?: string
  currency?: string
  bank_tran_id?: string
  card_type?: string
  validated_on?: string
  APIConnect?: string
  risk_level?: string | number
}

function sslBaseUrl(): string {
  return env.SSLCOMMERZ_IS_LIVE ? "https://securepay.sslcommerz.com" : "https://sandbox.sslcommerz.com"
}

export function isSslCommerzConfigured(): boolean {
  return Boolean(env.SSLCOMMERZ_STORE_ID && env.SSLCOMMERZ_STORE_PASSWORD)
}

export async function initiateSslPayment(input: {
  orderId: string
  amount: number
  currency: string
  customerName: string
  customerEmail: string
  customerPhone: string
  address: string
  city: string
  postCode: string
  country: string
}): Promise<{
  gatewayUrl: string
  sessionKey: string
}> {
  if (!isSslCommerzConfigured()) throw new AppError(
    503, 
    "SSLCommerz sandbox/live credentials are not configured."
  )
  if (input.amount < 10 || input.amount > 500000) throw new AppError(400, "SSLCommerz supports amounts from 10.00 to 500000.00 for this integration.")

  const params = new URLSearchParams({
    store_id: env.SSLCOMMERZ_STORE_ID,
    store_passwd: env.SSLCOMMERZ_STORE_PASSWORD,
    total_amount: input.amount.toFixed(2),
    currency: input.currency,
    tran_id: input.orderId,
    product_category: "digital_products",
    product_name: "PixelMart digital products",
    product_profile: "general",
    success_url: `${env.PUBLIC_API_URL}/api/v1/payments/sslcommerz/success`,
    fail_url: `${env.PUBLIC_API_URL}/api/v1/payments/sslcommerz/fail`,
    cancel_url: `${env.PUBLIC_API_URL}/api/v1/payments/sslcommerz/cancel`,
    ipn_url: `${env.PUBLIC_API_URL}/api/v1/payments/sslcommerz/ipn`,
    cus_name: input.customerName,
    cus_email: input.customerEmail,
    cus_add1: input.address,
    cus_city: input.city,
    cus_postcode: input.postCode,
    cus_country: input.country,
    cus_phone: input.customerPhone,
    shipping_method: "NO",
    num_of_item: "1",
    value_a: input.orderId,
  })

  const response = await fetch(`${sslBaseUrl()}/gwprocess/v4/api.php`, {
    method: "POST",
    headers: { 
      "Content-Type": "application/x-www-form-urlencoded" 
    },
    body: params,
    signal: AbortSignal.timeout(20_000),
  })

  if (!response.ok) throw new AppError(502, "Could not connect to SSLCommerz. Please try again.")

  const payload = await response.json() as SslInitiationResponse

  if (payload.status !== "SUCCESS" || !payload.GatewayPageURL || !payload.sessionkey) {
    throw new AppError(
      502, 
      payload.failedreason || "SSLCommerz could not create a payment session."
    )
  }
  return { 
    gatewayUrl: payload.GatewayPageURL, 
    sessionKey: payload.sessionkey 
  }
}

async function validateAtSslCommerz(valId: string): Promise<SslValidationResponse> {

  if (!isSslCommerzConfigured()) throw new AppError(
    503, 
    "SSLCommerz is not configured."
  )

  const params = new URLSearchParams({
    val_id: valId,
    store_id: env.SSLCOMMERZ_STORE_ID,
    store_passwd: env.SSLCOMMERZ_STORE_PASSWORD,
    v: "1",
    format: "json",
  })
  const response = await fetch(`${sslBaseUrl()}/validator/api/validationserverAPI.php?${params}`, {
    method: "GET",
    signal: AbortSignal.timeout(15_000),
  })
  if (!response.ok) throw new AppError(
    502, 
    "Could not validate the SSLCommerz transaction."
  )
  return await response.json() as SslValidationResponse
}

export async function finalizeSslPayment(payload: Record<string, unknown>): Promise<{ 
  orderId: string
  paid: boolean 
}> {
  const tranId = typeof payload.tran_id === "string" ? payload.tran_id : ""

  const valId = typeof payload.val_id === "string" ? payload.val_id : ""

  if (!tranId || !valId) throw new AppError(400, "SSLCommerz callback is missing transaction validation fields.");

  const order = await MarketplaceRecord.findOne({ 
    kind: "order", 
    orderId: tranId 
  }).lean()

  if (!order) throw new AppError(
    404, 
    "Payment order not found."
  )
  if (order.status === "paid") return { 
    orderId: tranId, 
    paid: true 
  }

  const validation = await validateAtSslCommerz(valId)

  const validatedStatus = (validation.status === "VALID" || validation.status === "VALIDATED") && validation.APIConnect === "DONE" && validation.val_id === valId

  const amountMatches = Math.round(Number(validation.amount) * 100) === Math.round(Number(order.subtotal) * 100)

  const currencyMatches = validation.currency?.toUpperCase() === String(order.currency).toUpperCase()

  const transactionMatches = validation.tran_id === order.orderId

  if (!validatedStatus || !amountMatches || !currencyMatches || !transactionMatches) {
    throw new AppError(400, 
      "SSLCommerz validation did not match this order. Payment was not marked as paid.", "PAYMENT_VALIDATION_FAILED"
    )
  }

  if (Number(validation.risk_level ?? 0) === 1) {
    await MarketplaceRecord.updateOne(
      { 
        kind: "order", 
        orderId: tranId, 
        status: "pending" 
      },
      {
        $set: {
          paymentReviewStatus: "manual_review",
          sslValId: validation.val_id ?? valId,
          paymentValidation: {
            status: validation.status,
            currency: validation.currency,
            validatedOn: validation.validated_on ?? null,
            riskLevel: 1,
          },
        }
      },
    )
    return { 
      orderId: tranId, 
      paid: false 
    }
  }

  const session = await mongoose.startSession()
  try {
    await session.withTransaction(async () => {
      const updated = await MarketplaceRecord.findOneAndUpdate(
        { 
          kind: "order", 
          orderId: tranId, 
          status: { 
            $in: ["pending", "failed", "cancelled"] 
          } 
        },
        {
          $set: {
            status: "paid", 
            paymentReviewStatus: "none", 
            paidAt: new Date(), 
            sslValId: validation.val_id ?? valId,
            sslBankTranId: validation.bank_tran_id ?? "",
            paymentValidation: { 
              status: validation.status, 
              currency: validation.currency, 
              validatedOn: validation.validated_on ?? null, 
              cardType: validation.card_type ?? null 
            },
          }
        },
        { 
          new: true, 
          session 
        },
      )
      if (!updated) return

      for (const item of updated.items ?? []) {
        await Product.updateOne({ 
          _id: item.productId 
        }, { 
          $inc: { 
            totalSales: item.quantity ?? 1 
          } 
        }, { 
          session 
        })
      }
    })
  } finally {
    await session.endSession()
  }
  const finalOrder = await MarketplaceRecord.findOne({ 
    kind: "order", 
    orderId: tranId 
  }).select("status").lean()
  return { 
    orderId: tranId, 
    paid: finalOrder?.status === "paid" 
  }
}

export async function markSslPaymentOutcome(tranId: string, status: "failed" | "cancelled"): Promise<void> {
  if (!tranId) return

  await MarketplaceRecord.updateOne(
    { 
      kind: "order", 
      orderId: tranId, 
      status: { 
        $in: ["pending", "failed", "cancelled"] 
      }, 
      paymentReviewStatus: { 
        $ne: "manual_review" 
      } 
    },
    { 
      $set: { 
        status 
      } 
    },
  )
}
