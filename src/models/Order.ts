import { Schema, model } from "mongoose";

const orderItemSchema = new Schema({
  productId: { type: Schema.Types.ObjectId, ref: "Product", required: true },
  variantId: { type: Schema.Types.ObjectId, ref: "ProductVariant", required: true },
  title: { type: String, required: true },
  sku: { type: String, required: true },
  variantLabel: String,
  quantity: { type: Number, required: true, min: 1 },
  unitPrice: { type: Number, required: true, min: 0 },
  lineTotal: { type: Number, required: true, min: 0 }
}, { _id: false });

const orderSchema = new Schema({
  workspaceId: { type: Schema.Types.ObjectId, ref: "Workspace", required: true, index: true },
  shopId: { type: Schema.Types.ObjectId, ref: "Shop", index: true },
  orderNumber: { type: String, required: true },
  customerId: { type: Schema.Types.ObjectId, ref: "Customer", index: true },
  customer: {
    name: { type: String, required: true, trim: true, maxlength: 160 },
    phone: { type: String, required: true, trim: true, maxlength: 40 },
    email: { type: String, trim: true, lowercase: true, maxlength: 254 }
  },
  delivery: {
    address: { type: String, trim: true, maxlength: 1000 },
    zone: { type: String, trim: true, maxlength: 120 },
    fee: { type: Number, min: 0, default: 0 },
    zoneId: { type: Schema.Types.ObjectId, ref: "DeliveryZone" },
    trackingReference: { type: String, trim: true, maxlength: 160 },
    provider: { type: String, enum: ["internal", "courier", "pickup", "other"] },
    riderName: { type: String, trim: true, maxlength: 160 },
    riderPhone: { type: String, trim: true, maxlength: 40 },
    status: { type: String, enum: ["pending", "ready", "assigned", "dispatched", "in_transit", "delivered", "failed", "returned"], default: "pending", index: true },
    dispatchedAt: Date,
    deliveredAt: Date,
    timeline: [{
      status: { type: String, enum: ["pending", "ready", "assigned", "dispatched", "in_transit", "delivered", "failed", "returned"], required: true },
      note: { type: String, trim: true, maxlength: 500 },
      actorId: { type: Schema.Types.ObjectId, ref: "User" },
      actorType: { type: String, enum: ["user", "system"], default: "user" },
      occurredAt: { type: Date, default: Date.now }
    }]
  },
  items: { type: [orderItemSchema], required: true },
  subtotal: { type: Number, required: true, min: 0 },
  deliveryFee: { type: Number, required: true, min: 0, default: 0 },
  total: { type: Number, required: true, min: 0 },
  currency: { type: String, default: "KES", uppercase: true },
  paymentMethod: { type: String, enum: ["mpesa", "card", "cash_on_delivery"], required: true },
  paymentStatus: { type: String, enum: ["unpaid", "pending", "paid", "failed", "refunded"], default: "unpaid", index: true },
  status: { type: String, enum: ["new", "processing", "ready", "dispatched", "delivered", "on_hold", "cancelled"], default: "new", index: true },
  notes: { type: String, maxlength: 5000 },
  createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  updatedBy: { type: Schema.Types.ObjectId, ref: "User" }
}, { timestamps: true, versionKey: false });

orderSchema.index({ workspaceId: 1, orderNumber: 1 }, { unique: true });
orderSchema.index({ workspaceId: 1, createdAt: -1 });
export const Order = model("Order", orderSchema);
