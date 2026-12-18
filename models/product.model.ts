import mongoose, { Schema, Types } from "mongoose";


export interface ProductShape {
    name: string
    slug: string
    category: string
    shortDescription: string
    description: string
    thumbnailUrl: string
    previewImages?: string[] | undefined
    sellerId: string
    sellerName: string
    regularPrice: number
    discountPrice?: number | null | undefined
    tags?: string[] | undefined
    fileType: string
    fileSizeBytes: number
    storageKey: string
    status?: "pending" | "approved" | "rejected" | "archived" | undefined

    rejectionReason?: string | undefined
    ratingAverage?: number | undefined
    ratingCount?: number | undefined
    totalSales?: number | undefined
    isFeatured?: boolean | undefined
    lastUpdatedAt?: Date | undefined
    createdAt?: Date
    updatedAt?: Date
    _id?: Types.ObjectId

}

const productSchema = new Schema<ProductShape>(
    {
        name: {
            type: String,
            required: true,
            trim: true,
            maxlength: 120
        },
        slug: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true
        },
        category: {
            type: String,
            required: true,
            trim: true,
            index: true
        },
        shortDescription: {
            type: String,
            required: true,
            maxlength: 240
        },
        description: {
            type: String,
            required: true,
            maxlength: 12000
        },
        thumbnailUrl: {
            type: String,
            required: true
        },
        previewImages: {
            type: [String],
            default: []
        },
        sellerId: {
            type: String,
            required: true,
            index: true
        },
        sellerName: {
            type: String,
            required: true
        },
        regularPrice: {
            type: Number,
            required: true,
            min: 0
        },
        discountPrice: {
            type: Number,
            min: 0,
            default: null
        },
        tags: {
            type: [String],
            default: [],
            index: true
        },
        fileType: {
            type: String,
            required: true,
            lowercase: true
        },
        fileSizeBytes: {
            type: Number,
            required: true,
            min: 1
        },
        storageKey: {
            type: String,
            required: true,
            select: false
        },
        status: {
            type: String,
            enum: ["pending", "approved", "rejected", "archived"],
            default: "pending",
            index: true,
        },
        rejectionReason: {
            type: String,
            default: ""
        },
        ratingAverage: {
            type: Number,
            min: 0,
            max: 5,
            default: 0
        },
        ratingCount: {
            type: Number,
            min: 0,
            default: 0
        },
        totalSales: {
            type: Number,
            min: 0,
            default: 0,
            index: true
        },
        isFeatured: {
            type: Boolean,
            default: false,
            index: true
        },
        lastUpdatedAt: {
            type: Date,
            default: Date.now
        },
    },
    {
        timestamps: true,
        collection: "products",
        versionKey: false
    }
)


productSchema.index({ 
    status: 1, 
    category: 1, 
    createdAt: -1 
})
productSchema.index({ 
    status: 1, 
    regularPrice: 1, 
    ratingAverage: -1 
})
productSchema.index({ 
    status: 1, 
    totalSales: -1 
})
productSchema.index({
  name: "text",
  shortDescription: "text",
  description: "text",
  tags: "text",
  sellerName: "text",
})
productSchema.index({ 
    sellerId: 1, 
    status: 1, 
    createdAt: -1 
})

export const Product =
    (mongoose.models.Product as mongoose.Model<ProductShape> | undefined) ??
    mongoose.model<ProductShape>("Product", productSchema, "products")