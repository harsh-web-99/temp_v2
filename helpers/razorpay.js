import crypto from "crypto";
import Razorpay from "razorpay";
import { isProduction } from "../config/index.js";

// PAYMENT_GATEWAY=razorpay switches the website booking flow to Razorpay.
// Anything else keeps PayU, so the switch can be flipped back without a deploy of code.
const getPaymentGateway = () =>
  String(process.env.PAYMENT_GATEWAY || "").toLowerCase() === "razorpay"
    ? "razorpay"
    : "payu";

// LIVE keys when IS_PRODUCTION == "true", TEST keys otherwise (same rule as PayU)
const getRazorpayCredentials = () => {
  const live = isProduction == "true";
  const keyId = live
    ? process.env.RAZORPAY_LIVE_KEY_ID
    : process.env.RAZORPAY_TEST_KEY_ID;
  const keySecret = live
    ? process.env.RAZORPAY_LIVE_KEY_SECRET
    : process.env.RAZORPAY_TEST_KEY_SECRET;

  if (!keyId || !keySecret) {
    throw new Error("Razorpay configuration missing");
  }
  return { keyId, keySecret };
};

let razorpayClient = null;
const getRazorpayClient = () => {
  if (!razorpayClient) {
    const { keyId, keySecret } = getRazorpayCredentials();
    razorpayClient = new Razorpay({ key_id: keyId, key_secret: keySecret });
  }
  return razorpayClient;
};

// Razorpay works in integer paise. Booking totals are stored unrounded (e.g. 1034.3646),
// so the same rounding is used when creating the order and when checking the paid amount.
const toPaise = (amountInRupees) => Math.round(Number(amountInRupees) * 100);

const safeEqualHex = (a, b) => {
  const left = String(a || "").toLowerCase();
  const right = String(b || "").toLowerCase();
  return (
    left.length === right.length &&
    left.length > 0 &&
    crypto.timingSafeEqual(Buffer.from(left), Buffer.from(right))
  );
};

// Checkout success signature: HMAC-SHA256("<order_id>|<payment_id>", key_secret)
const isValidCheckoutSignature = ({ orderId, paymentId, signature }) => {
  if (!orderId || !paymentId || !signature) return false;
  const { keySecret } = getRazorpayCredentials();
  const expected = crypto
    .createHmac("sha256", keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
  return safeEqualHex(signature, expected);
};

// Webhook signature: HMAC-SHA256(raw request body, webhook secret)
const isValidWebhookSignature = (rawBody, signature) => {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret || !rawBody || !signature) return false;
  const expected = crypto
    .createHmac("sha256", secret)
    .update(rawBody)
    .digest("hex");
  return safeEqualHex(signature, expected);
};

export {
  getPaymentGateway,
  getRazorpayCredentials,
  getRazorpayClient,
  toPaise,
  isValidCheckoutSignature,
  isValidWebhookSignature,
};
