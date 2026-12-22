import { Router } from "express";
import { createHmac, timingSafeEqual } from "node:crypto";
import mongoose from "mongoose";
import { z } from "zod";
import { env } from "../config/env.js";
import { Order } from "../models/Order.js";
import { Payment, PaymentEvent } from "../models/Payment.js";
import { InventoryBalance } from "../models/InventoryBalance.js";
import { InventoryTransaction } from "../models/InventoryTransaction.js";
import { notifyWorkspace } from "../services/notifications.js";

export const paymentWebhookRouter = Router();

paymentWebhookRouter.post("/:provider", async (req, res, next) => {
  if (!env.PAYMENTS_WEBHOOK_SECRET) {
    res.status(503).json({ error: "Payment webhooks are not configured" }); return;
  }
  const signature = req.header("x-eyra-signature") ?? "";
  const rawBody = (req as typeof req & { rawBody?: Buffer }).rawBody;
  if (!rawBody || !signature) { res.status(401).json({ error: "Missing signed webhook payload" }); return; }
  const expected = createHmac("sha256", env.PAYMENTS_WEBHOOK_SECRET).update(rawBody).digest();
  let supplied: Buffer;
  try { supplied = Buffer.from(signature, "hex"); } catch { res.status(401).json({ error: "Invalid signature" }); return; }
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    res.status(401).json({ error: "Invalid webhook signature" }); return;
  }
  const provider = req.params.provider;
  if (!["mpesa", "paystack"].includes(provider)) { res.status(404).json({ error: "Unsupported provider" }); return; }
  const parsed = z.object({
    eventId: z.string().min(1).max(180),
    orderId: z.string().refine(mongoose.isValidObjectId),
    paymentReference: z.string().max(180).optional(),
    status: z.enum(["successful", "failed"]),
    amount: z.number().finite().nonnegative(),
    currency: z.string().length(3).default("KES")
  }).safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Invalid payment event", details: parsed.error.flatten() }); return; }
  const session = await mongoose.startSession();
  try {
    let response: unknown;
    await session.withTransaction(async () => {
      await PaymentEvent.create([{ provider, eventId: parsed.data.eventId }], { session });
      const payment = await Payment.findOne({
        orderId: parsed.data.orderId, provider,
        ...(parsed.data.paymentReference ? { providerReference: parsed.data.paymentReference } : {})
      }).session(session);
      if (!payment) throw Object.assign(new Error("Matching payment record not found"), { status: 404 });
      const order = await Order.findOne({ _id: payment.orderId, workspaceId: payment.workspaceId }).session(session);
      if (!order) throw Object.assign(new Error("Matching order not found"), { status: 404 });
      if (payment.status === "successful") {
        response = { accepted: true, duplicatePayment: true, orderId: order.id };
        return;
      }
      if (Math.abs(payment.amount - parsed.data.amount) > 0.001 || payment.currency !== parsed.data.currency.toUpperCase()) {
        throw Object.assign(new Error("Payment amount or currency does not match the order"), { status: 409 });
      }
      payment.status = parsed.data.status;
      payment.providerReference = parsed.data.paymentReference ?? payment.providerReference;
      payment.rawProviderEvent = { eventId: parsed.data.eventId, status: parsed.data.status };
      if (parsed.data.status === "successful") payment.confirmedAt = new Date();
      else payment.failureReason = "Provider reported payment failure";
      await payment.save({ session });
      if (parsed.data.status === "successful") {
        order.paymentStatus = "paid";
        for (const item of order.items) {
          const balance = await InventoryBalance.findOne({ workspaceId: order.workspaceId, variantId: item.variantId }).session(session);
          if (!balance || balance.quantityReserved < item.quantity || balance.quantityOnHand < item.quantity) {
            throw Object.assign(new Error("Reserved inventory is inconsistent; payment recorded transaction rolled back"), { status: 409 });
          }
          balance.quantityReserved -= item.quantity;
          balance.quantityOnHand -= item.quantity;
          await balance.save({ session });
          await InventoryTransaction.create([{
            workspaceId: order.workspaceId, variantId: item.variantId, type: "sale",
            quantityChange: -item.quantity, quantityAfter: balance.quantityOnHand,
            reason: "Confirmed payment for order", reference: order.orderNumber, actor: "provider"
          }], { session });
        }
      } else {
        order.paymentStatus = "failed";
        for (const item of order.items) {
          const balance = await InventoryBalance.findOne({ workspaceId: order.workspaceId, variantId: item.variantId }).session(session);
          if (balance) {
            balance.quantityReserved = Math.max(0, balance.quantityReserved - item.quantity);
            await balance.save({ session });
            await InventoryTransaction.create([{
              workspaceId: order.workspaceId, variantId: item.variantId, type: "release",
              quantityChange: 0, quantityAfter: balance.quantityOnHand,
              reason: "Release reservation after failed payment", reference: order.orderNumber, actor: "provider"
            }], { session });
          }
        }
      }
      await order.save({ session });
      await notifyWorkspace({
        workspaceId: order.workspaceId,
        category: "payments",
        type: parsed.data.status === "successful" ? "payment.confirmed" : "payment.failed",
        title: parsed.data.status === "successful" ? "Payment confirmed" : "Payment failed",
        body: parsed.data.status === "successful"
          ? `Payment for order ${order.orderNumber} has been confirmed.`
          : `Payment for order ${order.orderNumber} failed. Review the payment before taking further action.`,
        data: { orderId: order._id.toString(), orderNumber: order.orderNumber, paymentId: payment._id.toString(), provider },
        session
      });
      response = { accepted: true, paymentStatus: payment.status, orderId: order.id };
    });
    res.json(response);
  } catch (error) {
    if ((error as { code?: number }).code === 11000) {
      res.json({ accepted: true, duplicateEvent: true }); return;
    }
    const status = (error as { status?: number }).status;
    if (status) { res.status(status).json({ error: (error as Error).message }); return; }
    next(error);
  } finally { await session.endSession(); }
});
