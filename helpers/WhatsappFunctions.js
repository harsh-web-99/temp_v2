import https from "https";

// Template names as approved in Interakt (Templates → Active)
const WhatsappTemplates = {
  Otp: "otp",
  BookingConfirmation: "ticket_confirmation_a5",
  BookingCancellation: "booking_cancellation",
  TicketRedeemed: "ticket_redeemed_confirmation",
};

// WhatsApp rejects template values that are empty or contain new lines / tabs
const toTemplateValue = (value) =>
  String(value ?? "")
    .replace(/\s+/g, " ")
    .trim() || "-";

// ── AiSensy ──────────────────────────────────────────────────────────────────
// WHATSAPP_PROVIDER=aisensy sends through AiSensy API campaigns. Anything else keeps
// Interakt. AiSensy is only used for a message when AISENSY_API_KEY and that message's
// campaign name (env var below) are both set; otherwise it falls back to Interakt, so a
// missing setting never means a customer gets no message.
const AisensyCampaignEnv = {
  Otp: "AISENSY_CAMPAIGN_OTP",
  BookingConfirmation: "AISENSY_CAMPAIGN_BOOKING_CONFIRMATION",
  BookingCancellation: "AISENSY_CAMPAIGN_BOOKING_CANCELLATION",
  TicketRedeemed: "AISENSY_CAMPAIGN_TICKET_REDEMPTION",
};

const getWhatsappProvider = () =>
  String(process.env.WHATSAPP_PROVIDER || "").toLowerCase() === "aisensy"
    ? "aisensy"
    : "interakt";

// userName is required by AiSensy (string, max 256). The booking code does not pass the
// customer's name down to the WhatsApp layer, so a fixed label is used.
const AISENSY_USER_NAME = "Eventing Club Customer";

// destination takes the country code; templateParams must be strings and match the
// number of variables in the campaign's template.
const buildAisensyPayload = (
  mobileNumber,
  campaignName,
  bodyValues = [],
  extraPayload = {},
) => ({
  apiKey: process.env.AISENSY_API_KEY,
  campaignName,
  destination: `+91${mobileNumber}`,
  userName: AISENSY_USER_NAME,
  templateParams: bodyValues.map(toTemplateValue),
  ...extraPayload,
});

// Returns true if the message was handed to AiSensy, false if AiSensy is not the
// provider / not configured for this message (caller then uses Interakt).
const sendViaAisensy = (
  mobileNumber,
  campaignEnvName,
  bodyValues = [],
  extraPayload = {},
) => {
  if (getWhatsappProvider() !== "aisensy") return false;

  const campaignName = process.env[campaignEnvName];
  if (!process.env.AISENSY_API_KEY || !campaignName) {
    console.error(
      `WHATSAPP_PROVIDER=aisensy but AISENSY_API_KEY or ${campaignEnvName} is not set, using Interakt for this message`,
    );
    return false;
  }

  const maskedNumber = `******${String(mobileNumber).slice(-4)}`;
  const payload = JSON.stringify(
    buildAisensyPayload(mobileNumber, campaignName, bodyValues, extraPayload),
  );

  const req = https.request(
    {
      method: "POST",
      hostname: "backend.aisensy.com",
      port: null,
      path: "/campaign/t1/api/v2",
      headers: {
        "content-type": "application/json",
        "content-length": Buffer.byteLength(payload),
      },
    },
    function (res) {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const body = Buffer.concat(chunks).toString();
        // 200 only means AiSensy accepted and queued it; delivery shows in its campaign report
        console.log(
          `AiSensy WhatsApp ${campaignName} to ${maskedNumber} response (${res.statusCode}):`,
          body,
        );
      });
    },
  );

  req.on("error", function (e) {
    console.error(
      `AiSensy WhatsApp ${campaignName} to ${maskedNumber} request failed:`,
      e.message,
    );
  });

  req.write(payload);
  req.end();
  return true;
};

const sendWhatsappTemplate = (
  mobileNumber,
  templateName,
  bodyValues = [],
  buttonValues,
) => {
  if (!process.env.INTERAKT_API_KEY) {
    console.error(
      `INTERAKT_API_KEY not set in .env, WhatsApp ${templateName} not sent`,
    );
    return;
  }

  // Only the last 4 digits are logged
  const maskedNumber = `******${String(mobileNumber).slice(-4)}`;

  const template = {
    name: templateName,
    languageCode: "en",
    bodyValues: bodyValues.map(toTemplateValue),
  };
  if (buttonValues) template.buttonValues = buttonValues;

  const payload = JSON.stringify({
    countryCode: "+91",
    phoneNumber: String(mobileNumber),
    type: "Template",
    template,
  });

  const options = {
    method: "POST",
    hostname: "api.interakt.ai",
    port: null,
    path: "/v1/public/message/",
    headers: {
      Authorization: `Basic ${process.env.INTERAKT_API_KEY}`,
      "content-type": "application/json",
      // Interakt rejects bodies sent without a length (chunked) as "Invalid Request"
      "content-length": Buffer.byteLength(payload),
    },
  };

  const req = https.request(options, function (res) {
    const chunks = [];

    res.on("data", function (chunk) {
      chunks.push(chunk);
    });

    res.on("end", function () {
      const body = Buffer.concat(chunks);
      console.log(
        `Interakt WhatsApp ${templateName} to ${maskedNumber} response (${res.statusCode}):`,
        body.toString(),
      );
    });
  });

  req.on("error", function (e) {
    console.error(
      `Interakt WhatsApp ${templateName} to ${maskedNumber} request failed:`,
      e.message,
    );
  });

  req.write(payload);
  req.end();
};

// "{{1}} is your verification code." + Copy code button
const sendOtpWhatsapp = (mobileNumber, OTP) => {
  // AiSensy login_otp is an authentication template: the code goes in the body AND in
  // the Copy-code button (WhatsApp's standard button-parameter format). OTP uses
  // AiSensy only when AISENSY_CAMPAIGN_OTP is set; otherwise it stays on Interakt.
  if (
    sendViaAisensy(mobileNumber, AisensyCampaignEnv.Otp, [OTP], {
      buttons: [
        {
          type: "button",
          sub_type: "url",
          index: "0",
          parameters: [{ type: "text", text: String(OTP) }],
        },
      ],
    })
  )
    return;
  sendWhatsappTemplate(mobileNumber, WhatsappTemplates.Otp, [OTP], {
    0: [String(OTP)],
  });
};

// Event {{1}}, Date {{2}}, Booking ID {{3}}, {{4}} — {{5}} Ticket(s), e-tickets link {{6}}
const sendBookingWhatsapp = (
  mobileNumber,
  EventName,
  EventDateTime,
  BookingId,
  TicketName,
  TicketQuantity,
  TicketUrl,
) => {
  const values = [
    EventName,
    EventDateTime,
    BookingId,
    TicketName,
    TicketQuantity,
    TicketUrl,
  ];
  if (sendViaAisensy(mobileNumber, AisensyCampaignEnv.BookingConfirmation, values))
    return;
  sendWhatsappTemplate(
    mobileNumber,
    WhatsappTemplates.BookingConfirmation,
    values,
  );
};

// {{1}} event name, Booking ID {{2}}
const sendCancelEventBookingWhatsapp = (mobileNumber, EventName, BookingId) => {
  const values = [EventName, BookingId];
  if (sendViaAisensy(mobileNumber, AisensyCampaignEnv.BookingCancellation, values))
    return;
  sendWhatsappTemplate(
    mobileNumber,
    WhatsappTemplates.BookingCancellation,
    values,
  );
};

// Tickets for {{1}} redeemed, Booking ID {{2}}
const sendTicketRedeemptionWhatsapp = (mobileNumber, EventName, BookingId) => {
  const values = [EventName, BookingId];
  if (sendViaAisensy(mobileNumber, AisensyCampaignEnv.TicketRedeemed, values))
    return;
  sendWhatsappTemplate(mobileNumber, WhatsappTemplates.TicketRedeemed, values);
};

export {
  sendOtpWhatsapp,
  sendBookingWhatsapp,
  sendCancelEventBookingWhatsapp,
  sendTicketRedeemptionWhatsapp,
};
