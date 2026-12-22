export type PriceLineInput = {
  regularPrice: number
  discountPrice?: number | null
  quantity?: number
};

export type PriceLine = {
  regularPrice: number
  unitPrice: number
  discountAmount: number
  quantity: number
  lineTotal: number
  regularLineTotal: number
}

export type OrderTotals = {
  regularSubtotal: number
  discountTotal: number
  subtotal: number
}

export function money(value: number): number {
  if (!Number.isFinite(value)) throw new Error("Price must be a finite number.")
  return Math.round((value + Number.EPSILON) * 100) / 100
}

export function calculatePriceLine(input: PriceLineInput): PriceLine {
  const regularPrice = money(input.regularPrice)

  const quantity = input.quantity ?? 1

  if (regularPrice < 0) throw new Error("Regular price cannot be negative.")

  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
    throw new Error("Quantity must be an integer between 1 and 20.")
  }

  const discountPrice = input.discountPrice == null ? null : money(input.discountPrice)

  if (discountPrice !== null && (discountPrice < 0 || discountPrice > regularPrice)) {
    throw new Error("Discount price must be between zero and the regular price.")
  }
  const unitPrice = discountPrice ?? regularPrice
  const discountAmount = money(regularPrice - unitPrice)
  return {
    regularPrice,
    unitPrice,
    discountAmount,
    quantity,
    lineTotal: money(unitPrice * quantity),
    regularLineTotal: money(regularPrice * quantity),
  }
}

export function calculateOrderTotals(lines: PriceLine[]): OrderTotals {
  return lines.reduce<OrderTotals>((total, line) => ({
    regularSubtotal: money(total.regularSubtotal + line.regularLineTotal),
    discountTotal: money(total.discountTotal + line.discountAmount * line.quantity),
    subtotal: money(total.subtotal + line.lineTotal)
  }), { 
    regularSubtotal: 0, 
    discountTotal: 0, subtotal: 0 
  })
}

export function splitPlatformCommission(amount: number): { 
  gross: number 
  commission: number 
  net: number 
} {
  const gross = money(amount)

  if (gross < 0) throw new Error("Gross sale cannot be negative.")
  const commission = money(gross * 0.1)
  return { 
    gross, 
    commission, 
    net: money(gross - commission) 
  }
}
