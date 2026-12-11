import express from "express";
const router = express.Router();

import {
  BookEventTicketsByCustomer,
  createPaymentRoute,
  paymentSuccess,
  paymentFailed,
  razorpayVerifyPayment,
  razorpayWebhook,
} from "../../../controllers/CustomerController/EventBooking/index.js";

router.post("/bookTicket", BookEventTicketsByCustomer);

router.post("/create/payment", createPaymentRoute);

router.post("/payment/success", paymentSuccess);

router.post("/payment/failed", paymentFailed);

// Razorpay
router.post("/payment/razorpay/verify", razorpayVerifyPayment);
router.post("/payment/razorpay/webhook", razorpayWebhook);

export default router;
