import mongoose, { Schema, Types } from "mongoose";

export type MarketplaceRecordKind =
    | "order"
    | "sellerApplication"
    | "review"
    | "category"
    | "auditEvent"

export interface MarketplaceOrderItem {
    productId: Types.ObjectId | string
    name: string
    quantity: number
    unitPrice: number
    regularPrice: number
    discountAmount: number
    sellerId: string
    sellerName: string
    commission: number
    netAmount: number
    [key: string]: unknown
}

export interface MarketplaceRecordShape {
    kind: MarketplaceRecordKind
    userId?: string
    buyerId?: string
    buyerName?: string
    buyerEmail?: string
    sellerId?: string
    productId?: Types.ObjectId
    orderId?: string
    status?: string
    storeName?: string
    storeDescription?: string
    rejectionReason?: string
    rating?: number
    comment?: string
    productSnapshot?: unknown
    items?: MarketplaceOrderItem[]
    regularSubtotal?: number
    discountTotal?: number
    subtotal?: number
    commission?: number
    netAmount?: number
    currency?: string
    paymentProvider?: "stripe"
    paymentReviewStatus?: "none" | "manual_review"
    stripeSessionId?: string
    stripePaymentIntentId?: string
    paymentValidation?: unknown
    paidAt?: Date
    processedWebhookIds?: string[]
    name?: string
    slug?: string
    active?: boolean
    metadata?: unknown
    createdAt?: Date
    updatedAt?: Date
    [key: string]: unknown
}

const marketplaceRecordSchema = new Schema<MarketplaceRecordShape>(
    {
        kind: {
            type: String,
            enum: ["order", "sellerApplication", "review", "category", "auditEvent"],
            required: true,
            index: true,
        },
        userId: { 
            type: String, 
            index: true 
        },
        buyerId: { 
            type: String, 
            index: true 
        },
        buyerName: String,
        buyerEmail: { 
            type: String, 
            index: true 
        },
        sellerId: { 
            type: String, 
            index: true 
        },
        productId: { 
            type: Schema.Types.ObjectId, 
            index: true 
        },
        orderId: { 
            type: String, 
            index: true 
        },
        status: { 
            type: String, 
            index: true 
        },
        storeName: String,
        storeDescription: String,
        rejectionReason: String,
        rating: { 
            type: Number, 
            min: 1, 
            max: 5 
        },
        comment: { 
            type: String, 
            maxlength: 2000 
        },
        productSnapshot: Schema.Types.Mixed,
        items: { 
            type: [Schema.Types.Mixed], 
            default: undefined 
        },
        regularSubtotal: { 
            type: Number, 
            min: 0 
        },
        discountTotal: { 
            type: Number, 
            min: 0 
        },
        subtotal: { 
            type: Number, 
            min: 0 
        },
        commission: { 
            type: Number, 
            min: 0 
        },
        netAmount: { 
            type: Number, 
            min: 0 
        },
        currency: { 
            type: String, 
            default: "BDT" 
        },
        paymentProvider: { 
            type: String, 
            enum: ["stripe"], 
            default: "stripe" 
        },
        paymentReviewStatus: { 
            type: String, 
            enum: ["none", "manual_review"], 
            default: "none" 
        },
        stripeSessionId: { 
            type: String, 
            index: true, 
            sparse: true,
            select: false 
        },
        stripePaymentIntentId: { 
            type: String, 
            index: true, 
            sparse: true,
            select: false 
        },
        paymentValidation: { 
            type: Schema.Types.Mixed, 
            select: false 
        },
        paidAt: Date,
        processedWebhookIds: { 
            type: [String], 
            default: [] 
        },
        name: String,
        slug: String,
        active: Boolean,
        metadata: Schema.Types.Mixed,
    },
    {
        timestamps: true,
        collection: "marketplacerecords",
        versionKey: false,
        strict: false,
    },
)


export const MarketplaceRecord = (mongoose.models.MarketplaceRecord as mongoose.Model<MarketplaceRecordShape> | undefined) ??
    mongoose.model<MarketplaceRecordShape>(
        "MarketplaceRecord",
        marketplaceRecordSchema,
        "marketplacerecords",
    )