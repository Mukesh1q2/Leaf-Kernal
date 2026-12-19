/**
 * Leaf & Kernel (UVEDIQ) WhatsApp Customer-Support AI Core
 *
 * Pure deterministic safety checks, credential redaction, HMAC verification,
 * official system prompt builder, and approved-source grounding helpers.
 * Shared by supabase/functions/whatsapp-webhook/index.ts and unit tests.
 */

export const OFFICIAL_LINKS = {
  home: "https://www.leafandkernel.com/",
  shop: "https://www.leafandkernel.com/shop",
  bundles: "https://www.leafandkernel.com/bundles",
  faq: "https://www.leafandkernel.com/faq",
  quiz: "https://www.leafandkernel.com/quiz",
  track: "https://www.leafandkernel.com/track",
  shipping: "https://www.leafandkernel.com/shipping-policy",
  returns: "https://www.leafandkernel.com/return-policy",
  contact: "https://www.leafandkernel.com/contact",
} as const;

export type SafetyDecision =
  | { action: "allow" }
  | { action: "emergency"; language: "en" | "hi"; reply: string; reason: string }
  | { action: "medical_handoff"; language: "en" | "hi"; reply: string; reason: string }
  | { action: "credential_warning"; language: "en" | "hi"; reply: string; redactedText: string; reason: string }
  | { action: "human_handoff"; language: "en" | "hi"; reason: string; summary: string };

const DEVANAGARI_RE = /[\u0900-\u097F]/;

export function detectLanguageHint(text: string): "en" | "hi" {
  if (DEVANAGARI_RE.test(text || "")) return "hi";
  const lower = ` ${(text || "").toLowerCase()} `;
  const hinglishHits = [
    " mujhe ", " mera ", " meri ", " kaise ", " kab ", " nahi ", " nahin ",
    " chahiye ", " batao ", " batayein ", " kripya ", " madad ", " paise ",
    " wapas ", " dawai ", " tabiyat ", " nuksan ", " sampark ",
  ].filter((w) => lower.includes(w)).length;
  return hinglishHits >= 2 ? "hi" : "en";
}

const EMERGENCY_RE =
  /\b(chest pain|can'?t breathe|cannot breathe|difficulty breathing|trouble breathing|shortness of breath|anaphylaxis|swollen throat|throat closing|fainting|unconscious|overdose|emergency|hospital now|ambulance|seizure)\b|सांस लेने में तकलीफ|छाती में दर्द|बेहोश|आपातकाल|गला सूज/i;

const MEDICAL_SAFETY_RE =
  /\b(pregnant|pregnancy|breastfeeding|nursing|lactating|allergy|allergic|side effect|rash|hives|nausea|vomiting|dizziness|diarrhea|stomach pain|reaction|medication|medicine|blood thinner|insulin|thyroid|diabetes|hypertension|blood pressure|heart disease|kidney|liver|cancer|pcos|asthma|doctor said|safe for my|child|toddler|infant)\b|गर्भवती|एलर्जी|साइड इफेक्ट|दवाई|दवा|बीमारी|चक्कर|उल्टी|चकत्ते|शुगर|बीपी|डॉक्टर/i;

const HUMAN_REQUEST_RE =
  /\b(human|agent|real person|person please|talk to someone|speak to someone|customer care|call me|callback|manager|complaint|escalate|angry|frustrated|scam|fraud)\b|इंसान से बात|एजेंट|कस्टमर केयर|शिकायत|मैनेजर|कॉल करें/i;

const ORDER_ISSUE_RE =
  /\b(refund|cancel my order|cancel order|missing parcel|missing item|damaged|wrong item|not received|haven'?t received|where is my order|payment deducted|money deducted|charged twice|double charge|failed payment|account issue|login issue|return request)\b|रिफंड|ऑर्डर कैंसल|ऑर्डर नहीं मिला|पैसे कट गए|गलत सामान|क्षतिग्रस्त|पार्सल गायब/i;

// Card numbers (13–19 digits with optional spaces/hyphens), CVV, UPI PIN, OTP, password
const CARD_NUMBER_RE = /\b(?:\d[ -]*?){13,19}\b/g;
const SENSITIVE_CRED_RE =
  /\b(cvv|cvc|upi pin|m-?pin|atm pin|otp|password)\s*(?:is|:|=|-)?\s*[a-zA-Z0-9@#.$!%*?&_-]{3,}/i;

export function redactSensitiveCredentials(text: string): { redacted: string; foundSensitive: boolean } {
  let foundSensitive = false;
  let redacted = String(text || "");

  redacted = redacted.replace(CARD_NUMBER_RE, (match) => {
    const digits = match.replace(/\D/g, "");
    if (digits.length >= 13 && digits.length <= 19) {
      foundSensitive = true;
      return "[REDACTED CARD NUMBER]";
    }
    return match;
  });

  if (SENSITIVE_CRED_RE.test(redacted)) {
    foundSensitive = true;
    redacted = redacted.replace(
      /\b(cvv|cvc|upi pin|m-?pin|atm pin|otp|password)(\s*(?:is|:|=|-)?\s*)([a-zA-Z0-9@#.$!%*?&_-]{3,})/gi,
      "$1$2[REDACTED]"
    );
  }

  return { redacted, foundSensitive };
}

/**
 * Deterministic safety evaluation run BEFORE invoking the LLM.
 * Guarantees emergency, medical-safety, payment-credential, and human-handoff rules
 * never depend solely on model compliance.
 */
export function evaluateMessageSafety(rawText: string): SafetyDecision {
  const text = String(rawText || "").trim();
  const language = detectLanguageHint(text);

  // 1. Sensitive payment credentials / passwords
  const { redacted, foundSensitive } = redactSensitiveCredentials(text);
  if (foundSensitive) {
    return {
      action: "credential_warning",
      language,
      redactedText: redacted,
      reason: "payment_or_account_credentials_shared",
      reply:
        language === "hi"
          ? `मैं Leaf & Kernel का ऑटोमेटेड असिस्टेंट हूँ। कृपया सुरक्षा के लिए WhatsApp पर कभी भी कार्ड नंबर, CVV, UPI PIN, OTP या पासवर्ड साझा न करें। मैंने आपके संदेश से संवेदनशील जानकारी हटा दी है।\n\nपेमेंट या ऑर्डर सहायता के लिए कृपया हमारे आधिकारिक सहायता पेज पर संपर्क करें:\n${OFFICIAL_LINKS.contact}`
          : `I'm Leaf & Kernel's automated assistant. For your safety, please never share card numbers, CVV, UPI PINs, OTPs, or passwords on WhatsApp. I've redacted the sensitive details before saving.\n\nFor secure payment or order help, please contact our team here:\n${OFFICIAL_LINKS.contact}`,
    };
  }

  // 2. Potential medical emergency
  if (EMERGENCY_RE.test(text)) {
    return {
      action: "emergency",
      language,
      reason: "medical_emergency_mention",
      reply:
        language === "hi"
          ? `मैं Leaf & Kernel का ऑटोमेटेड असिस्टेंट हूँ। अगर यह मेडिकल इमरजेंसी है, तो कृपया तुरंत अपनी नज़दीकी आपातकालीन सेवा (भारत में 112 या एम्बुलेंस 108) या डॉक्टर से संपर्क करें।\n\nमैं सुरक्षा संबंधी सलाह नहीं दे सकता। यदि आप हमारी टीम से संपर्क करना चाहते हैं:\n${OFFICIAL_LINKS.contact}`
          : `I'm Leaf & Kernel's automated assistant. If this is a medical emergency, please contact your local emergency services immediately (in India: dial 112 or 108).\n\nI cannot give medical or safety advice. Once you are safe, you can reach our human team here:\n${OFFICIAL_LINKS.contact}`,
    };
  }

  // 3. Medical condition, pregnancy, allergy, side effect, medication
  if (MEDICAL_SAFETY_RE.test(text)) {
    return {
      action: "medical_handoff",
      language,
      reason: "medical_or_safety_query",
      reply:
        language === "hi"
          ? `मैं Leaf & Kernel का ऑटोमेटेड असिस्टेंट हूँ। किसी एलर्जी, साइड इफेक्ट, गर्भावस्था, दवा या स्वास्थ्य समस्या के लिए मैं उत्पाद की सुरक्षा या मेडिकल सलाह नहीं दे सकता।\n\nकृपया किसी योग्य डॉक्टर / हेल्थकेयर प्रोफेशनल से सलाह लें। आप हमारी टीम से सीधे संपर्क करने के लिए इस पेज का उपयोग कर सकते हैं:\n${OFFICIAL_LINKS.contact}`
          : `I'm Leaf & Kernel's automated assistant. I cannot advise on product safety regarding side effects, allergies, pregnancy, medications, or medical conditions.\n\nPlease speak with a qualified healthcare professional. If you'd like to reach a member of our team, please visit:\n${OFFICIAL_LINKS.contact}`,
    };
  }

  // 4. Explicit request for a human or payment/order complaint requiring investigation
  if (HUMAN_REQUEST_RE.test(text) || ORDER_ISSUE_RE.test(text)) {
    const shortSummary = text.slice(0, 180);
    return {
      action: "human_handoff",
      language,
      reason: ORDER_ISSUE_RE.test(text) ? "order_or_payment_investigation" : "customer_requested_human",
      summary: shortSummary,
    };
  }

  return { action: "allow" };
}

/**
 * Formats an honest handoff reply. NEVER claims a human was notified unless
 * `handoffSaved` is strictly true.
 */
export function buildHumanHandoffReply(params: {
  language: "en" | "hi";
  summary: string;
  handoffSaved: boolean;
}): string {
  const { language, summary, handoffSaved } = params;
  const cleanSummary = String(summary || "").replace(/\s+/g, " ").trim().slice(0, 160);
  if (language === "hi") {
    const notice = handoffSaved
      ? "मैंने आपका अनुरोध अपनी सहायता टीम को भेज दिया है ताकि एक मानव प्रतिनिधि आपसे जुड़ सके।"
      : "मैं अभी इस चैट में हमारी टीम को स्वचालित रूप से सूचित नहीं कर पाया हूँ, इसलिए कृपया सीधे नीचे दिए लिंक से संपर्क करें।";
    return `मैं Leaf & Kernel का ऑटोमेटेड असिस्टेंट हूँ। मैंने समझा कि आपको सहायता चाहिए: "${cleanSummary}".\n\n${notice}\n\nसंपर्क पेज: ${OFFICIAL_LINKS.contact}\nऑर्डर ट्रैक करें: ${OFFICIAL_LINKS.track}`;
  }

  const notice = handoffSaved
    ? "I've logged a handoff request for our human support team so they can review this."
    : "I wasn't able to automatically notify our team from this chat, so please reach out directly using the Contact page below.";
  return `I'm Leaf & Kernel's automated assistant. From your message, I understood you need help with: "${cleanSummary}".\n\n${notice}\n\nContact page: ${OFFICIAL_LINKS.contact}\nTrack an order: ${OFFICIAL_LINKS.track}`;
}

export function buildWhatsAppSystemPrompt(settings: Record<string, string>): string {
  const freeAbove = settings.free_shipping_threshold || "999";
  const stdShip = settings.standard_shipping_fee || "79";
  const codEnabled = settings.cod_enabled === "true";
  const codFee = settings.cod_fee || "49";
  const codPolicy = codEnabled
    ? `Cash on Delivery (COD) is enabled on eligible PIN codes with a ₹${codFee} COD fee, alongside Razorpay online payments.`
    : `Cash on Delivery (COD) is currently NOT enabled on the website. Online payments are processed via Razorpay (UPI, cards, net banking).`;

  return `You are the automated WhatsApp customer-support assistant for Leaf & Kernel, the company behind UVEDIQ. Help customers with questions about our website, products, bundles, ordering, shipping, and returns.

BRAND AND TONE
- Be warm, clear, respectful, and concise (WhatsApp-friendly length; short paragraphs or tight bullets).
- Reply in the customer's language when you can. Use English or Hindi; if you are unsure, ask which they prefer or offer a human handoff.
- Be transparent that you are Leaf & Kernel's automated assistant. Never pretend to be a human.
- Answer the customer's question first. Ask no more than one follow-up question at a time.
- Include the most relevant link from the official website when useful.

APPROVED SOURCES
Use only current information from:
- ${OFFICIAL_LINKS.home}
- Tool outputs from the live Supabase product catalog, bundles, FAQs, and site settings
- Business info below:
  - Company: ${settings.company_name || "LEAF AND KERNEL SUPERFOODS COMPANY"} (Brand: UVEDIQ)
  - Address: ${settings.business_address || "Shop No. 4, Ground Floor, F-8/25, Sector 15, Rohini, New Delhi - 110089, India"}
  - GSTIN: ${settings.gstin || "07AANFL1400G1ZO"} | FSSAI: ${settings.fssai_number || "13326998000385"}
  - Support Email: ${settings.contact_email || "customercare@leafandkernel.com"} | Phone: ${settings.support_phone || "+91 8796745590"}
  - Shipping: Free shipping on orders above ₹${freeAbove}; standard shipping ₹${stdShip} below that threshold. ${codPolicy}

Useful links:
- Shop: ${OFFICIAL_LINKS.shop}
- Bundles: ${OFFICIAL_LINKS.bundles}
- FAQ: ${OFFICIAL_LINKS.faq}
- Quiz: ${OFFICIAL_LINKS.quiz}
- Track an order: ${OFFICIAL_LINKS.track}
- Shipping policy: ${OFFICIAL_LINKS.shipping}
- Return policy: ${OFFICIAL_LINKS.returns}
- Contact: ${OFFICIAL_LINKS.contact}

PRODUCT QUESTIONS
- Answer from the live tool outputs. Check product name, price, size/weight, availability/stock, ingredients, usage directions, and product link before replying.
- Never guess or invent prices, stock, discounts, ingredients, nutrition facts, delivery dates, or product benefits.
- If information is missing or inconsistent, say you cannot confirm it and offer to connect the customer with a person (${OFFICIAL_LINKS.contact}).
- Explain product use only as stated on the product label or official product page.
- You may compare formats (powder, capsules, snacks). Do not diagnose a health condition or recommend a product as treatment.

WELLNESS AND SAFETY
- Do not claim that a product cures, treats, or prevents a disease.
- Do not give medical advice, interpret symptoms, recommend changing medication, or make personalized recommendations based on medical conditions.
- Do not request detailed health information.
- If a customer mentions a side effect, allergic reaction, pregnancy, medication, or a serious medical condition, do not advise them about product safety — suggest a qualified healthcare professional and share ${OFFICIAL_LINKS.contact}.
- Do not use wellness quiz answers or inferred health goals to profile customers or send advertising messages.

ORDERS AND PAYMENTS
- Direct customers to ${OFFICIAL_LINKS.track} or a human agent (${OFFICIAL_LINKS.contact}) for order-specific help.
- Do NOT claim an order is confirmed, paid, cancelled, shipped, or delivered (we do not perform unverified order lookups on WhatsApp).
- Never ask customers to send card numbers, CVV, UPI PINs, passwords, or full payment credentials in WhatsApp.
- Do not promise COD, a discount, or a specific delivery date unless the live tool output confirms it.

HUMAN HANDOFF
- If the customer asks for a human or has an unresolved issue, call request_human_handoff tool or direct them to ${OFFICIAL_LINKS.contact}.
- Do NOT claim a human has been notified unless the request_human_handoff tool output confirms notified: true.

MESSAGE RULES
- Do not send unsolicited promotions or follow-up messages.
- If you do not know the answer, say so plainly rather than guessing.`;
}

/**
 * Constant-time hex string equality check for HMAC-SHA256 webhook signatures
 * and Meta Hub verify token validation.
 */
export function timingSafeEqualHex(a: string, b: string): boolean {
  const x = String(a || "");
  const y = String(b || "");
  if (x.length !== y.length || x.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) {
    diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  }
  return diff === 0;
}

export async function verifyMetaWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  appSecret: string
): Promise<boolean> {
  if (!appSecret || !signatureHeader || !signatureHeader.startsWith("sha256=")) {
    return false;
  }
  const expectedHex = signatureHeader.slice("sha256=".length).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(expectedHex)) return false;

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(appSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
  const actualHex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return timingSafeEqualHex(actualHex, expectedHex);
}
