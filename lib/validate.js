import { z } from "zod";

/**
 * Normalizes Pakistani mobile numbers (+923XXXXXXXXX / 923XXXXXXXXX / 03XX-XXXXXXX) to 03XXXXXXXXX.
 */
export function normalizePakPhone(raw) {
  let digits = String(raw || "").replace(/[\s()-]/g, "");
  if (digits.startsWith("+92")) digits = "0" + digits.slice(3);
  else if (digits.startsWith("92") && digits.length === 12) digits = "0" + digits.slice(2);
  return digits;
}

export const pakPhoneSchema = z
  .string()
  .trim()
  .transform(normalizePakPhone)
  .refine((v) => /^03\d{9}$/.test(v), "Enter a valid Pakistani mobile number (e.g. 0300-1234567)");

export const signupSchema = z.object({
  email: z.string().trim().email("Valid email is required").max(160),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
  fullName: z.string().trim().min(2, "Full name is required").max(120),
  phone: pakPhoneSchema.optional().or(z.literal("")),
  city: z.string().trim().max(80).optional().default(""),
  address: z.string().trim().max(300).optional().default("")
});

export const loginSchema = z.object({
  email: z.string().trim().email("Valid email is required"),
  password: z.string().min(1, "Password is required").max(128)
});

export const recoverSchema = z.object({
  email: z.string().trim().email("Valid email is required")
});

export const profileUpdateSchema = z.object({
  fullName: z.string().trim().min(2, "Full name must be at least 2 characters").max(120),
  phone: pakPhoneSchema.optional().or(z.literal("")),
  city: z.string().trim().max(80).optional().default(""),
  address: z.string().trim().max(300).optional().default("")
});

export const categorySchema = z.object({
  slug: z.string().trim().min(2).max(80).regex(/^[a-z0-9-]+$/i, "Slug must be alphanumeric with hyphens"),
  name: z.string().trim().min(2).max(120),
  departmentCode: z.string().trim().max(16).optional().default("D02"),
  description: z.string().trim().max(600).optional().default(""),
  imageUrl: z.string().trim().max(500).optional().default(""),
  sortOrder: z.coerce.number().int().min(0).max(9999).optional().default(0),
  isActive: z.boolean().optional().default(true)
});

export const productVariantInputSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(160),
  sku: z.string().trim().min(1).max(80),
  pricePkr: z.coerce.number().int().min(0).max(5_000_000),
  imageUrl: z.string().trim().max(500).optional().default(""),
  stockQty: z.coerce.number().int().min(0).max(100_000).default(0)
});

export const productSchema = z.object({
  categoryId: z.string().uuid("Valid categoryId is required"),
  sku: z.string().trim().min(2).max(80),
  slug: z.string().trim().min(2).max(140).regex(/^[a-z0-9-]+$/i, "Slug must be alphanumeric with hyphens"),
  brand: z.string().trim().min(1).max(100),
  model: z.string().trim().min(1).max(120),
  name: z.string().trim().min(2).max(200),
  description: z.string().trim().max(2000).optional().default(""),
  pricePkr: z.coerce.number().int().min(0).max(5_000_000),
  compareAtPricePkr: z.coerce.number().int().min(0).max(5_000_000).nullable().optional(),
  stockQty: z.coerce.number().int().min(0).max(100_000).default(0),
  lowStockThreshold: z.coerce.number().int().min(0).max(10_000).default(5),
  isFeatured: z.boolean().optional().default(false),
  isActive: z.boolean().optional().default(true),
  imageUrl: z.string().trim().max(500).optional().default(""),
  variants: z.array(productVariantInputSchema).optional().default([])
});

export const productPatchSchema = productSchema.partial();

export const cartMutationSchema = z.object({
  productId: z.string().uuid().optional(),
  productSlug: z.string().trim().max(160).optional(),
  variantId: z.string().uuid().nullable().optional(),
  variantName: z.string().trim().max(160).optional().default(""),
  itemKey: z.string().trim().min(1).max(220),
  name: z.string().trim().min(1).max(220),
  dept: z.string().trim().max(16).optional().default("D02"),
  sub: z.string().trim().max(140).optional().default(""),
  detail: z.string().trim().max(220).optional().default(""),
  photo: z.string().trim().max(500).optional().default(""),
  unitPricePkr: z.coerce.number().int().min(0).max(5_000_000).optional().default(0),
  quantity: z.coerce.number().int().min(1).max(99)
});

export const cartBulkSyncSchema = z.object({
  items: z.array(cartMutationSchema).max(100)
});

export const orderItemInputSchema = z.object({
  productId: z.string().uuid().nullable().optional(),
  variantId: z.string().uuid().nullable().optional(),
  sku: z.string().trim().max(80).optional().default(""),
  name: z.string().trim().min(1).max(220),
  variantName: z.string().trim().max(160).optional().default(""),
  dept: z.string().trim().max(16).optional().default("D02"),
  sub: z.string().trim().max(140).optional().default(""),
  photo: z.string().trim().max(500).optional().default(""),
  quantity: z.coerce.number().int().min(1).max(99),
  // Client price is accepted only as a fallback hint for legacy local-only catalog items;
  // whenever productId/variantId exists in DB, server overwrites with DB price.
  unitPricePkr: z.coerce.number().int().min(0).max(5_000_000).optional().default(0)
});

export const createOrderSchema = z.object({
  customerName: z.string().trim().min(3, "Please enter your full name"),
  customerEmail: z.string().trim().email("Valid email is required").optional().or(z.literal("")),
  customerPhone: pakPhoneSchema,
  city: z.string().trim().min(2, "Please enter your city").max(80),
  address: z.string().trim().min(10, "Please enter your complete street address").max(320),
  notes: z.string().trim().max(500).optional().default(""),
  paymentMethod: z.enum(["cod", "jazzcash", "easypaisa", "raast", "stripe"]),
  items: z.array(orderItemInputSchema).min(1, "Cart cannot be empty").max(50)
});

export const orderStatusPatchSchema = z.object({
  orderStatus: z.enum(["pending", "confirmed", "processing", "shipped", "delivered", "cancelled", "refunded"]).optional(),
  paymentStatus: z.enum(["unpaid", "pending", "paid", "failed", "refunded", "partially_refunded"]).optional(),
  notes: z.string().trim().max(500).optional()
});

export const refundRequestSchema = z.object({
  orderId: z.string().uuid("Valid orderId is required"),
  amountPkr: z.coerce.number().int().min(1).max(5_000_000).optional(),
  reason: z.enum(["duplicate", "fraudulent", "requested_by_customer"]).optional().default("requested_by_customer")
});

export const imageUploadSchema = z.object({
  fileName: z.string().trim().min(1).max(160),
  contentType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  base64Data: z.string().min(16).max(6 * 1024 * 1024) // ~4.5 MB raw binary max
});

/**
 * Formats Zod validation issues into a clean field-error map and message.
 */
export function parseBody(schema, input) {
  const result = schema.safeParse(input);
  if (result.success) return { ok: true, data: result.data };
  const issues = result.error.issues.map((i) => ({
    field: i.path.join(".") || "body",
    message: i.message
  }));
  return {
    ok: false,
    message: issues[0]?.message || "Validation failed",
    issues
  };
}
