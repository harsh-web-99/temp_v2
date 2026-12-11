import EventBookings from "../models/EventBookings.js";
import { BookingStatus } from "../helpers/Enum.js";
import { getRazorpayClient, toPaise } from "../helpers/razorpay.js";
import { sendBookingSmsMailtoUser } from "./EventBookingServices.js";

// Result codes returned by confirmRazorpayPayment
const ConfirmResult = {
  Confirmed: "CONFIRMED", // this call moved the booking InProcess -> Booked
  AlreadyBooked: "ALREADY_BOOKED", // an earlier call (verify / webhook) already did it
  BookingNotFound: "BOOKING_NOT_FOUND",
  AmountMismatch: "AMOUNT_MISMATCH",
  NotInProcess: "NOT_IN_PROCESS", // booking was Failed/Cancelled/released
};

// payment is a Razorpay payment entity (from the API or from a webhook payload).
// Safe to call any number of times for the same payment: only one call confirms the
// booking and sends the SMS/email.
const confirmRazorpayPayment = async (payment) => {
  const orderId = payment?.order_id;
  const paymentId = payment?.id;

  const booking = await EventBookings.findOne({ razorpay_order_id: orderId });
  if (!booking) {
    console.error(
      `Razorpay payment ${paymentId} (order ${orderId}) has no booking - customer was charged, needs manual check / refund`,
    );
    return { result: ConfirmResult.BookingNotFound };
  }

  if (Number(payment.amount) !== toPaise(booking.TotalAmount)) {
    console.error(
      `Razorpay amount ${payment.amount} paise does not match booking ${booking.Booking_id} (${toPaise(booking.TotalAmount)} paise) for payment ${paymentId}`,
    );
    return { result: ConfirmResult.AmountMismatch, booking };
  }

  const bankRef =
    payment.acquirer_data?.rrn ||
    payment.acquirer_data?.bank_transaction_id ||
    payment.acquirer_data?.auth_code;

  const updatedBooking = await EventBookings.findOneAndUpdate(
    { _id: booking._id, status: BookingStatus.InProcess },
    {
      status: BookingStatus.Booked,
      razorpay_payment_id: paymentId,
      mode: payment.method,
      unmappedstatus: payment.status,
      payment_source: "razorpay",
      net_amount_debit: String(Number(payment.amount) / 100),
      error: null,
      error_Message: null,
      ...(bankRef && { bank_ref_num: String(bankRef) }),
      ...(payment.created_at && {
        addedon: new Date(payment.created_at * 1000).toISOString(),
      }),
    },
  );

  if (updatedBooking) {
    console.log(
      `Razorpay payment ${paymentId}: booking ${booking.Booking_id} marked Booked`,
    );
    try {
      await sendBookingSmsMailtoUser(booking.Booking_id);
    } catch (error) {
      // The booking is paid and confirmed; a failed SMS/email must not undo that
      console.error(
        `Booking ${booking.Booking_id} confirmed but SMS/email failed:`,
        error,
      );
    }
    return { result: ConfirmResult.Confirmed, booking };
  }

  if (booking.status === BookingStatus.Booked) {
    return { result: ConfirmResult.AlreadyBooked, booking };
  }

  console.error(
    `Razorpay payment ${paymentId} succeeded but booking ${booking.Booking_id} has status ${booking.status} - customer was charged, needs manual check / refund`,
  );
  return { result: ConfirmResult.NotInProcess, booking };
};

// Used by the cron before it releases an unpaid booking: asks Razorpay whether the
// order actually received a payment. Returns the paid payment entity or null.
const findSuccessfulPaymentForOrder = async (orderId) => {
  const client = getRazorpayClient();
  const { items = [] } = await client.orders.fetchPayments(orderId);
  return items.find((p) => p.status === "captured") || null;
};

export { ConfirmResult, confirmRazorpayPayment, findSuccessfulPaymentForOrder };
