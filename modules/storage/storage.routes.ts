import { Router, type RequestHandler } from "express";
import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import multer from "multer";
import { Types } from "mongoose";

import {
  requireAuth,
  allowRoles,
} from "../../middleware/auth.middleware.js";

import { AppError } from "../../shared/app-error.js";

import {
  getStoredObjectInfo,
  resolveStorageKey,
  storageRoot,
  storageProvider,
} from "../../config/storage.js";

import { Product } from "../../models/product.model.js";
import { MarketplaceRecord } from "../../models/marketplace-record.model.js";

export const storageRouter = Router();

const MAX_FILE_SIZE = 250 * 1024 * 1024;

const allowedFileTypes: Record<string, string[]> = {
  zip: [
    "application/zip",
    "application/x-zip-compressed",
    "application/octet-stream",
  ],
  pdf: ["application/pdf"],
  png: ["image/png"],
  jpg: ["image/jpeg"],
  jpeg: ["image/jpeg"],
  webp: ["image/webp"],
  svg: ["image/svg+xml"],
};

function getSafeExtension(originalName: string): string {
  const extension = path.extname(originalName)
    .slice(1)
    .toLowerCase();

  if (!Object.hasOwn(allowedFileTypes, extension)) {
    throw new AppError(
      400,
      "Allowed file types: ZIP, PDF, PNG, JPG, WEBP and SVG."
    );
  }

  return extension;
}

// Create seller-specific private directories and random filenames.
const diskStorage = multer.diskStorage({
  destination(req, _file, callback) {
    const sellerId = req.authUser?.id;

    if (
      !sellerId ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(sellerId)
    ) {
      callback(
        new AppError(401, "A valid seller session is required."),
        ""
      );
      return;
    }

    const destination = path.join(
      storageRoot,
      "private",
      "products",
      sellerId
    );

    mkdir(destination, { recursive: true })
      .then(() => callback(null, destination))
      .catch((error: unknown) =>
        callback(error as Error, "")
      );
  },

  filename(_req, file, callback) {
    try {
      const extension = getSafeExtension(file.originalname);

      callback(
        null,
        `${randomUUID()}.${extension}`
      );
    } catch (error) {
      callback(error as Error, "");
    }
  },
});

// Validate file size, extension and MIME type.
const receiveProductFile = multer({
  storage: diskStorage,
  limits: {
    fileSize: MAX_FILE_SIZE,
    files: 1,
  },

  fileFilter(_req, file, callback) {
    try {
      const extension = getSafeExtension(file.originalname);
      const allowed = allowedFileTypes[extension];

      if (!allowed || !allowed.includes(file.mimetype)) {
        callback(
          new AppError(
            400,
            "The uploaded file extension and content type do not match."
          )
        );
        return;
      }

      callback(null, true);
    } catch (error) {
      callback(error as Error);
    }
  },
});

const requireLocalStorage: RequestHandler = (
  _req,
  _res,
  next
) => {
  if (storageProvider !== "local") {
    next(
      new AppError(
        503,
        "Set STORAGE_PROVIDER=local for local development storage."
      )
    );
    return;
  }

  next();
};

// SELLER: upload a file to private local storage.
storageRouter.post(
  "/upload",
  requireAuth,
  allowRoles("seller"),
  requireLocalStorage,
  receiveProductFile.single("file"),

  async (req, res) => {
    const uploadedFile = req.file;

    if (!uploadedFile) {
      throw new AppError(
        400,
        "Choose a product file to upload."
      );
    }

    const storageKey = path
      .relative(storageRoot, uploadedFile.path)
      .split(path.sep)
      .join("/");

    res.status(201).json({
      success: true,
      data: {
        storageKey,
        fileSizeBytes: uploadedFile.size,
        fileType: getSafeExtension(
          uploadedFile.originalname
        ),
      },
    });
  }
);

// BUYER: download only after verified payment.
storageRouter.get(
  "/download/:productId",
  requireAuth,
  allowRoles("buyer"),
  requireLocalStorage,

  async (req, res, next) => {
    const productId = req.params.productId;

    if (
      typeof productId !== "string" ||
      !Types.ObjectId.isValid(productId)
    ) {
      throw new AppError(400, "Invalid product id.");
    }

    const product = await Product.findOne({
      _id: new Types.ObjectId(productId),
      status: "approved",
    })
      .select("+storageKey name fileType fileSizeBytes")
      .lean();

    if (!product) {
      throw new AppError(404, "Product not found.");
    }

    // Verify the logged-in buyer has a successful paid order.
    const purchase = await MarketplaceRecord.findOne({
      kind: "order",
      buyerId: req.authUser!.id,
      status: "paid",
      "items.productId": product._id,
    })
      .sort({ paidAt: -1 })
      .lean();

    if (!purchase) {
      throw new AppError(
        403,
        "Purchase this product before downloading it."
      );
    }

    const absolutePath = resolveStorageKey(
      product.storageKey
    );

    const fileInfo = await getStoredObjectInfo(
      product.storageKey
    );

    const fileNameBase =
      product.name
        .replace(/[^a-z0-9-_ ]/gi, "")
        .trim() || "digital-product";

    const extension =
      product.fileType.replace(/[^a-z0-9]/gi, "") || "bin";

    const downloadName = `${fileNameBase}.${extension}`;

    // Update the download activity.
    await MarketplaceRecord.updateOne(
      { _id: purchase._id },
      {
        $set: {
          "items.$[item].lastDownloadedAt": new Date(),
        },
      },
      {
        arrayFilters: [
          { "item.productId": product._id },
        ],
      }
    );

    res.attachment(downloadName);
    res.type("application/octet-stream");
    res.setHeader(
      "Content-Length",
      String(fileInfo.size)
    );

    // Stream the file instead of loading it into memory.
    const stream = createReadStream(absolutePath);

    stream.on("error", (error) => {
      if (!res.headersSent) {
        next(
          new AppError(
            404,
            "The purchased file is temporarily unavailable."
          )
        );
      } else {
        res.destroy(error);
      }
    });

    stream.pipe(res);
  }
);
